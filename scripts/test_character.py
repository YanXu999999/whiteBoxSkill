#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""level-whitebox：新工程自带的第三人称测试角色（P0-3）。

一个能走、跑、跳、看、冲刺、蹲的第三人称测试角色：用引擎自带模板的 Mannequin 外观 +
一个很小的 C++ 角色 / 游戏模式模块（随新工程自动生成并编译）。数值来自 metrics，
对账脚本读角色 CDO 与组件模板，逐项列出与 metrics 差多少。它只是跑关测试角色，以后
可以随时换成你自己的角色（`check --class <你的蓝图类路径>` 只读，不改你的资产）。

用法：
    # 安装 / 重装（幂等）：复制 C++ 源码 + Mannequin 内容，写配置与输入映射，编译
    python scripts/test_character.py install --project-dir D:/YourProject \\
        [--engine-root D:/Epic/UE_5.9] [--metrics-json <metrics.json>] [--no-build]
    # 对账（默认对自带测试角色；也可以传自己的角色类路径，只读）
    python scripts/test_character.py check --project-dir D:/YourProject
    python scripts/test_character.py check --project-dir D:/YourProject \\
        --class /Game/ThirdPerson/Blueprints/BP_ThirdPersonCharacter.BP_ThirdPersonCharacter_C --kind custom
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

TEMPLATE_DIR = HERE / "character_template"
DEFAULT_METRICS_FILE = "BuildWhiteboxTool/cdo-metrics.json"
CONFIG_REL = "BuildWhiteboxTool/level-whitebox.config.json"


def sanitize_module_name(project_dir: Path) -> str:
    raw = project_dir.name or "WBProject"
    name = re.sub(r"[^A-Za-z0-9_]", "_", raw)
    if not name or not name[0].isalpha():
        name = "WB" + name
    return name


def _read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8-sig")


def _metrics_from_file(path: Path) -> Dict[str, Any]:
    import ruler_spec
    metrics, _origin = ruler_spec.load_metrics_file(str(path))
    return ruler_spec.normalize_metrics(metrics)


def default_metrics() -> Dict[str, Any]:
    import ruler_spec
    return dict(ruler_spec.DEFAULT_METRICS)


def load_metrics_for_install(project_dir: Path, metrics_json: str = "") -> Dict[str, Any]:
    """--metrics-json > 工程里已有的 cdo-metrics.json > 与 ruler_spec 一致的默认 metrics。"""
    if metrics_json:
        path = Path(metrics_json)
        if not path.exists():
            raise RuntimeError("--metrics-json 不存在：%s" % path)
        return _metrics_from_file(path)
    existing = project_dir / DEFAULT_METRICS_FILE
    if existing.exists():
        return _metrics_from_file(existing)
    return default_metrics()


def metrics_header(metrics: Dict[str, Any]) -> str:
    names = [
        ("WB_TEST_CAPSULE_RADIUS", "capsuleRadius"),
        ("WB_TEST_CAPSULE_HALF_HEIGHT", "capsuleHalfHeight"),
        ("WB_TEST_WALK_SPEED", "walkSpeed"),
        ("WB_TEST_RUN_SPEED", "runSpeed"),
        ("WB_TEST_JUMP_Z", "jumpZ"),
        ("WB_TEST_GRAVITY", "gravity"),
        ("WB_TEST_APEX_HANG_TIME", "apexHangTime"),
        ("WB_TEST_MAX_STEP", "maxStep"),
        ("WB_TEST_MAX_SLOPE_DEG", "maxSlopeDeg"),
        ("WB_TEST_CAMERA_ARM", "cameraArm"),
    ]
    lines = [
        "// 由 scripts/test_character.py 按 BuildWhiteboxTool/cdo-metrics.json 生成，不要手改。",
        "// 改 metrics 后重跑：python scripts/test_character.py install --project-dir <工程> --metrics-json <文件>",
        "#pragma once",
        "",
    ]
    for macro, key in names:
        lines.append("#define %s %sf" % (macro, repr(float(metrics[key]))))
    lines.append("")
    return "\n".join(lines)


def _write_generated(root: Path, text: str) -> None:
    root.write_text(text, encoding="utf-8", newline="\n")


def _copy_mannequin(engine_root: Path, project_dir: Path) -> Optional[Path]:
    src = engine_root / "Templates" / "TemplateResources" / "Standard" / "Mannequin" / "Content"
    if not src.is_dir():
        return None
    dst = project_dir / "Content" / "Mannequin"
    shutil.copytree(src, dst, dirs_exist_ok=True)
    return dst


def _patch_uproject(project_dir: Path, module: str) -> Path:
    files = sorted(project_dir.glob("*.uproject"))
    if not files:
        raise RuntimeError("工程里没有 .uproject：%s" % project_dir)
    path = files[0]
    data = json.loads(_read_text(path))
    modules = data.setdefault("Modules", [])
    entry = next((m for m in modules if isinstance(m, dict) and m.get("Name") == module), None)
    if entry is None:
        modules.append({"Name": module, "Type": "Runtime", "LoadingPhase": "Default"})
    _write_generated(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    return path


def _ensure_ini_line(text: str, section: str, key: str, value: str) -> str:
    """在 [section] 里把 key=value 设成 value；没有就补上（不会重复）。"""
    lines = text.splitlines()
    section_index = next((i for i, line in enumerate(lines) if line.strip() == section), None)
    if section_index is None:
        if lines and lines[-1].strip():
            lines.append("")
        lines += [section, "%s=%s" % (key, value)]
        return "\n".join(lines) + "\n"
    end = next((i for i in range(section_index + 1, len(lines)) if lines[i].lstrip().startswith("[")),
               len(lines))
    for i in range(section_index + 1, end):
        if lines[i].split("=", 1)[0].strip() == key:
            lines[i] = "%s=%s" % (key, value)
            return "\n".join(lines) + "\n"
    lines.insert(end, "%s=%s" % (key, value))
    return "\n".join(lines) + "\n"


INPUT_MAPPINGS = [
    '+AxisMappings=(AxisName="MoveForward",Scale=1.000000,Key=W)',
    '+AxisMappings=(AxisName="MoveForward",Scale=-1.000000,Key=S)',
    '+AxisMappings=(AxisName="MoveRight",Scale=1.000000,Key=D)',
    '+AxisMappings=(AxisName="MoveRight",Scale=-1.000000,Key=A)',
    '+AxisMappings=(AxisName="Turn",Scale=1.000000,Key=MouseX)',
    '+AxisMappings=(AxisName="LookUp",Scale=-1.000000,Key=MouseY)',
    '+ActionMappings=(ActionName="Jump",bShift=False,bCtrl=False,bAlt=False,bCmd=False,Key=SpaceBar)',
    '+ActionMappings=(ActionName="Sprint",bShift=False,bCtrl=False,bAlt=False,bCmd=False,Key=LeftShift)',
    '+ActionMappings=(ActionName="Crouch",bShift=False,bCtrl=False,bAlt=False,bCmd=False,Key=LeftControl)',
]
INPUT_BEGIN = "; >>> level-whitebox 测试角色输入（可删；重装不会重复）"
INPUT_END = "; <<< level-whitebox 测试角色输入"


def _patch_input_ini(project_dir: Path) -> Path:
    path = project_dir / "Config" / "DefaultInput.ini"
    text = _read_text(path) if path.exists() else "[/Script/Engine.InputSettings]\n"
    # 旧式 BindAxis / BindAction 绑定：PlayerInput / InputComponent 都用引擎基础类
    text = _ensure_ini_line(text, "[/Script/Engine.InputSettings]",
                            "DefaultPlayerInputClass", "/Script/Engine.PlayerInput")
    text = _ensure_ini_line(text, "[/Script/Engine.InputSettings]",
                            "DefaultInputComponentClass", "/Script/Engine.InputComponent")
    # 先删掉上次写入的整块，再追加：重复安装结果一样
    if INPUT_BEGIN in text:
        head, _, rest = text.partition(INPUT_BEGIN)
        _, _, tail = rest.partition(INPUT_END)
        text = head.rstrip("\n") + "\n" + tail.lstrip("\n")
    block = "\n" + INPUT_BEGIN + "\n" + "\n".join(INPUT_MAPPINGS) + "\n" + INPUT_END + "\n"
    _write_generated(path, text.rstrip("\n") + "\n" + block)
    return path


def _patch_engine_ini(project_dir: Path, module: str) -> Path:
    path = project_dir / "Config" / "DefaultEngine.ini"
    text = _read_text(path) if path.exists() else ""
    text = _ensure_ini_line(text, "[/Script/EngineSettings.GameMapsSettings]", "GlobalDefaultGameMode",
                            "/Script/%s.WBTestGameMode" % module)
    _write_generated(path, text)
    return path


def install_test_character(project_dir: Path, engine_root: Path, metrics_json: str = "",
                           build: bool = True) -> Dict[str, Any]:
    """把测试角色装进工程（幂等）；返回 module / metrics / 各路径。"""
    project_dir = Path(project_dir).expanduser().resolve()
    engine_root = Path(engine_root).expanduser().resolve()
    if not project_dir.is_dir():
        raise RuntimeError("工程目录不存在：%s" % project_dir)
    if not str(project_dir).isascii():
        raise RuntimeError(
            "工程路径里有中文 / 非英文字符：%s。UE 的 C++ 编译和 Python 脚本加载都不支持这种路径，"
            "请把工程放在纯英文路径（例如 D:/YourProject）再装测试角色。" % project_dir)
    template_source = engine_root / "Templates" / "TemplateResources" / "Standard" / "Mannequin" / "Content"
    if not template_source.is_dir():
        raise RuntimeError("引擎里没有第三人称模板的 Mannequin 内容：%s" % template_source)
    metrics = load_metrics_for_install(project_dir, metrics_json)
    metrics_file = project_dir / DEFAULT_METRICS_FILE
    metrics_file.parent.mkdir(parents=True, exist_ok=True)
    metrics_file.write_text(json.dumps({
        "schema": "level-whitebox/metrics/1",
        "source": "scripts/test_character.py install（测试角色 3C 数值）",
        "metrics": metrics,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    module = sanitize_module_name(project_dir)
    source_root = project_dir / "Source"
    module_dir = source_root / module
    module_dir.mkdir(parents=True, exist_ok=True)
    replacement = {"__WB_MODULE__": module}
    for name, dst_name in (("Game.Target.cs.tpl", module + ".Target.cs"),
                           ("Editor.Target.cs.tpl", module + "Editor.Target.cs")):
        text = (TEMPLATE_DIR / name).read_text(encoding="utf-8")
        for key, value in replacement.items():
            text = text.replace(key, value)
        _write_generated(source_root / dst_name, text)
    for name, dst_name in (("Module.Build.cs.tpl", module + ".Build.cs"),
                           ("Module.cpp.tpl", module + ".cpp")):
        text = (TEMPLATE_DIR / name).read_text(encoding="utf-8")
        for key, value in replacement.items():
            text = text.replace(key, value)
        _write_generated(module_dir / dst_name, text)
    for name in ("WBTestCharacter.h", "WBTestCharacter.cpp", "WBTestGameMode.h", "WBTestGameMode.cpp"):
        _write_generated(module_dir / name, (TEMPLATE_DIR / name).read_text(encoding="utf-8"))
    _write_generated(module_dir / "WBTestCharacterMetrics.h", metrics_header(metrics))

    uproject = _patch_uproject(project_dir, module)
    _patch_engine_ini(project_dir, module)
    _patch_input_ini(project_dir)
    content = _copy_mannequin(engine_root, project_dir)

    config_path = project_dir / CONFIG_REL
    if config_path.exists():
        config = json.loads(_read_text(config_path))
        config["testCharacterClass"] = "/Script/%s.WBTestCharacter" % module
        config["characterSource"] = "test"
        config["characterMetrics"] = DEFAULT_METRICS_FILE
        _write_generated(config_path, json.dumps(config, ensure_ascii=False, indent=2) + "\n")

    result: Dict[str, Any] = {
        "module": module,
        "uproject": str(uproject),
        "source": str(module_dir),
        "content": str(content) if content else "",
        "metrics": metrics,
        "build": "skipped",
    }
    if build:
        result["build"] = build_test_character(project_dir, engine_root, module)
    return result


def build_test_character(project_dir: Path, engine_root: Path, module: str) -> str:
    build_bat = engine_root / "Engine" / "Build" / "BatchFiles" / "Build.bat"
    if not build_bat.is_file():
        raise RuntimeError("找不到引擎的 Build.bat：%s" % build_bat)
    uproject = sorted(project_dir.glob("*.uproject"))[0]
    cmd = ["cmd", "/c", str(build_bat), "%sEditor" % module, "Win64", "Development",
           "-Project=%s" % uproject, "-WaitMutex", "-FromMsBuild"]
    proc = subprocess.run(cmd, cwd=str(project_dir), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        tail = "\n".join((proc.stdout or "").splitlines()[-25:])
        raise RuntimeError("测试角色编译失败（exit %s）。常见原因：没装 C++ 编译工具链 / 引擎路径不对。\n%s"
                           % (proc.returncode, tail))
    dll = project_dir / "Binaries" / "Win64" / ("UnrealEditor-%s.dll" % module)
    if not dll.exists():
        raise RuntimeError("编译命令成功返回，但没找到 %s" % dll)
    return str(dll)


# --------------------------------------------------------------------------
# 对账（调用 UE 内的 character_check.py；可只读用户自己的角色）
# --------------------------------------------------------------------------

def _read_config(project_dir: Path) -> Dict[str, Any]:
    path = project_dir / CONFIG_REL
    if not path.exists():
        return {}
    return json.loads(_read_text(path))


def editor_command_path(project_dir: Path, explicit: str = "") -> Path:
    if explicit:
        return Path(explicit)
    config = _read_config(Path(project_dir))
    root = str(config.get("engineRoot") or "")
    candidate = Path(root) / "Engine" / "Binaries" / "Win64" / "UnrealEditor-Cmd.exe"
    if root and candidate.is_file():
        return candidate
    raise RuntimeError("找不到 UnrealEditor-Cmd.exe：在配置里填 engineRoot，或用 --editor-cmd 指定")


def run_character_check(project_dir: Path, *, character_class: str = "", kind: str = "",
                        editor_cmd: str = "", print_only: bool = False) -> int:
    project_dir = Path(project_dir).expanduser().resolve()
    config = _read_config(project_dir)
    if not character_class:
        character_class = str(config.get("testCharacterClass") or "")
    if not character_class:
        raise RuntimeError("不知道要对账哪个角色类：配置里没有 testCharacterClass，用 --class 指定")
    if not kind:
        kind = "custom" if character_class != str(config.get("testCharacterClass") or "") else "test"
    editor = editor_command_path(project_dir, editor_cmd)
    uproject = sorted(project_dir.glob("*.uproject"))[0]
    cmd = [str(editor), str(uproject), "-run=pythonscript",
           "-script=%s" % (HERE / "character_check.py").as_posix(),
           "-unattended", "-nosplash", "-nop4"]
    env = os.environ.copy()
    env.update({
        "LW_CHARACTER_CLASS": character_class,
        "LW_CHARACTER_KIND": kind,
        "LW_CONFIG": str(project_dir / CONFIG_REL),
        "LW_METRICS_PATH": str(config.get("characterMetrics") or DEFAULT_METRICS_FILE),
        "LW_CHARACTER_REPORT_DIR": str(project_dir / "BuildWhiteboxTool"),
    })
    if print_only:
        print(" ".join(cmd))
        return 0
    try:
        proc = subprocess.run(cmd, cwd=str(project_dir), env=env)
    except OSError as exc:
        raise RuntimeError("启动不了 UnrealEditor-Cmd：%s" % exc)
    report = project_dir / "BuildWhiteboxTool" / "角色对账.json"
    if report.exists():
        data = json.loads(report.read_text(encoding="utf-8-sig"))
        print("角色对账：%s（%s）" % ("通过" if data.get("ok") else "未通过", data.get("status", "")))
        for field in data.get("fields") or []:
            if field.get("status") != "ok":
                print("  - %s：%s（要求 %s，实际 %s）" % (
                    field.get("field"), field.get("status"), field.get("expected"), field.get("actual")))
        print("报告：%s" % report)
    if proc.returncode != 0:
        print("角色对账命令返回 %d（差异 / 不可读字段见上面的报告）。" % proc.returncode, file=sys.stderr)
        return 1
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="level-whitebox：第三人称测试角色（安装 / 对账）")
    sub = ap.add_subparsers(dest="command", required=True)
    inst = sub.add_parser("install", help="把自带测试角色装进工程并编译（幂等）")
    inst.add_argument("--project-dir", required=True)
    inst.add_argument("--engine-root", default=os.environ.get("UE_ENGINE_ROOT", ""))
    inst.add_argument("--metrics-json", default="", help="用这份 metrics 生成角色数值（默认用工程已有 cdo-metrics.json，否则用默认 3C）")
    inst.add_argument("--no-build", action="store_true", help="只写源码与配置，不编译")
    chk = sub.add_parser("check", help="读角色 CDO 与 metrics 对账（只读，不改角色资产）")
    chk.add_argument("--project-dir", required=True)
    chk.add_argument("--class", dest="character_class", default="", help="角色蓝图 / 原生类路径；不传用自带测试角色")
    chk.add_argument("--kind", choices=("test", "custom"), default="")
    chk.add_argument("--editor-cmd", default="")
    chk.add_argument("--print-only", action="store_true", help="只打印会执行的 UE 命令")
    args = ap.parse_args(argv)

    try:
        if args.command == "install":
            project_dir = Path(args.project_dir).expanduser().resolve()
            config = _read_config(project_dir)
            engine_root = args.engine_root or str(config.get("engineRoot") or "")
            if not engine_root:
                print("需要 --engine-root（或配置里的 engineRoot / 环境变量 UE_ENGINE_ROOT）", file=sys.stderr)
                return 2
            result = install_test_character(project_dir, Path(engine_root), args.metrics_json,
                                            build=not args.no_build)
            print("测试角色已装入：模块 %s（%s）" % (result["module"], result["build"]))
            for key in ("uproject", "source", "content"):
                print("  %s: %s" % (key, result[key]))
            print("下一步：python scripts/test_character.py check --project-dir %s" % args.project_dir)
            return 0
        return run_character_check(Path(args.project_dir), character_class=args.character_class,
                                   kind=args.kind, editor_cmd=args.editor_cmd,
                                   print_only=args.print_only)
    except RuntimeError as exc:
        print("失败：%s" % exc, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

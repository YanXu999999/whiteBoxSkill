#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""level-whitebox: 新建一个可用的 UE 5.9 白盒工程（P0-1 一键就绪）。

做的事：
  1. 从引擎的 TP_BlankBP 模板复制 Config（不碰用户已有工程）。
  2. 写 <工程名>.uproject（启用 BlockoutToolsPlugin / PythonScriptPlugin / ModelingToolsEditorMode）。
  3. 找到与当前引擎 BuildId 一致的 Blockout Tools 并放进 <工程>/Plugins/BlockoutTools
     （引擎 Marketplace 那份可能按旧 BuildId 编译；也接受 --blockout-source 指定一份已重编副本）。
  4. 把本 skill 的 scripts/ 复制到 <工程>/BuildWhiteboxTool/scripts/skill（纯 ASCII 路径，UE 才能加载）。
  5. 调用 env_check.py --level-id，写对环境报告和配置（levelJson / levelPath 正确，不再写死 L01）。

用法：
    python scripts/new_project.py --project-dir D:/YourProject --level-id levelB \\
        --engine-root D:/Epic/UE_5.9
可选：--blockout-source <已有的 BlockoutTools 插件目录>　--template TP_BlankBP
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import env_check  # noqa: E402

REQUIRED_PLUGINS = [
    {"Name": "ModelingToolsEditorMode", "Enabled": True, "TargetAllowList": ["Editor"]},
    {"Name": "BlockoutToolsPlugin", "Enabled": True},
    {"Name": "PythonScriptPlugin", "Enabled": True},
]


def read_engine_version_tuple(root: Path):
    v = env_check.read_engine_version(root)
    if v is None:
        return None
    return "%d.%d" % (v[0], v[1])


def project_file_payload(engine_association: str) -> Dict[str, Any]:
    return {
        "FileVersion": 3,
        "EngineAssociation": engine_association,
        "Category": "",
        "Description": "",
        "Modules": [],
        "Plugins": REQUIRED_PLUGINS,
    }


def blockout_candidates(engine_root: Path, project_dir: Path, explicit: Optional[str] = None) -> List[Path]:
    """按优先级列 Blockout Tools 候选目录。"""
    out: List[Path] = []
    if explicit:
        p = Path(explicit).expanduser()
        return [p.parent if p.is_file() and p.suffix.lower() == ".uplugin" else p]
    pp = project_dir / "Plugins"
    if pp.exists():
        out += [p for p in sorted(pp.glob("*Blockout*")) if p.is_dir()]
    market = engine_root / "Engine" / "Plugins" / "Marketplace"
    if market.exists():
        out += [p for p in sorted(market.glob("*Blockout*")) if p.is_dir()]
    # 同机其他工程里可能放着已为当前引擎重编过的副本（本项目外的只读复制）
    base = engine_root.parent
    if base.exists():
        for p in sorted(base.glob("*/Plugins/*Blockout*")):
            if p.is_dir() and p.resolve() not in [c.resolve() for c in out]:
                out.append(p)
    return out


def pick_blockout_source(engine_root: Path, project_dir: Path, explicit: Optional[str] = None) -> Path:
    """选一份 BuildId 与当前引擎一致的插件；找不到就报清楚。"""
    engine_build = env_check.read_engine_changelist(engine_root)
    cand = blockout_candidates(engine_root, project_dir, explicit)
    seen: List[str] = []
    for c in cand:
        bid = env_check.plugin_build_id(c)
        seen.append(f"{c} (BuildId {bid or '?'})")
        if engine_build and bid == engine_build:
            return c
    raise RuntimeError(
        "找不到与当前 UE 引擎（BuildId %s）匹配的 Blockout Tools。\n已找过：\n  %s\n"
        "请用 --blockout-source 指定一份为当前引擎重编过的 BlockoutTools 目录（含 .uplugin 的那层），"
        "或先在编辑器里为当前引擎装好它。" % (engine_build or "?", "\n  ".join(seen) if seen else "（无候选）"))


def ensure_blockout_tools(engine_root: Path, project_dir: Path, explicit: Optional[str] = None) -> Path:
    src = pick_blockout_source(engine_root, project_dir, explicit)
    dst = project_dir / "Plugins" / src.name
    if dst.exists():
        shutil.rmtree(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(src, dst, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    return dst


def copy_scripts(project_dir: Path) -> Path:
    dst = project_dir / "BuildWhiteboxTool" / "scripts" / "skill"
    if dst.exists():
        shutil.rmtree(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(HERE, dst, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    return dst


def create_project(project_dir: Path, level_id: str, engine_root: Path,
                   template_name: str = "TP_BlankBP",
                   blockout_source: Optional[str] = None,
                   character: str = "test", metrics_json: str = "",
                   build: bool = True) -> Dict[str, Any]:
    """建工程；默认连带装上自带第三人称测试角色（character="none" 可跳过）。"""
    project_dir = project_dir.expanduser().resolve()
    engine_root = engine_root.expanduser().resolve()
    if project_dir.exists() and any(project_dir.iterdir()):
        raise RuntimeError("目标目录不是空目录，拒绝覆盖：%s" % project_dir)
    if not engine_root.exists():
        raise RuntimeError("引擎目录不存在：%s" % engine_root)
    association = read_engine_version_tuple(engine_root)
    if association is None:
        raise RuntimeError("读不到引擎 Build.version，不能确定 .uproject 的 EngineAssociation：%s" % engine_root)
    template = engine_root / "Templates" / template_name
    if not (template / "Config").exists():
        raise RuntimeError("找不到 UE 模板 %s（需要 %s/Config）" % (template_name, template))
    project_dir.mkdir(parents=True, exist_ok=True)
    shutil.copytree(template / "Config", project_dir / "Config", dirs_exist_ok=True)
    if (template / "Media").exists():
        shutil.copytree(template / "Media", project_dir / "Media", dirs_exist_ok=True)
    upname = project_dir.name
    uproject = project_dir / (upname + ".uproject")
    uproject.write_text(json.dumps(project_file_payload(association), ensure_ascii=False, indent=2) + "\n",
                        encoding="utf-8")
    (project_dir / "design").mkdir(exist_ok=True)
    (project_dir / "BuildWhiteboxTool").mkdir(exist_ok=True)
    scripts_dst = copy_scripts(project_dir)
    blockout_dst = ensure_blockout_tools(engine_root, project_dir, blockout_source)
    cfg = project_dir / "BuildWhiteboxTool" / "level-whitebox.config.json"
    env_report = project_dir / "BuildWhiteboxTool" / "环境报告.md"
    args = [sys.executable, "-X", "utf8", str(HERE / "env_check.py"),
            "--project", str(project_dir), "--engine-root", str(engine_root),
            "--level-id", level_id,
            "--write-config", str(cfg), "--out", str(env_report), "--skip-mcp"]
    proc = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                          errors="replace")
    if proc.returncode != 0:
        raise RuntimeError("环境检查未通过（exit %s）：\n%s" % (proc.returncode, (proc.stdout or "")[-2000:]))
    result = {"projectDir": str(project_dir), "uproject": str(uproject), "levelId": level_id,
              "blockoutSource": str(blockout_dst), "scripts": str(scripts_dst), "config": str(cfg),
              "envReport": str(env_report)}
    if character == "test":
        try:
            import test_character
            installed = test_character.install_test_character(
                project_dir, engine_root, metrics_json, build=build)
            result["testCharacter"] = installed.get("module", "")
            result["testCharacterBuild"] = installed.get("build", "")
        except Exception as exc:
            raise RuntimeError(
                "工程与配置已建好，但测试角色没装上：%s\n"
                "修好后单独重跑：python scripts/test_character.py install --project-dir \"%s\" "
                "--engine-root \"%s\"（或新建时加 --character none 先跳过测试角色）"
                % (exc, project_dir, engine_root))
    return result


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="level-whitebox：一键新建 UE 5.9 白盒工程")
    ap.add_argument("--project-dir", required=True, help="新工程目录（必须不存在或为空）")
    ap.add_argument("--level-id", required=True, help="关卡编号（写进 levelJson / levelPath）")
    ap.add_argument("--engine-root", default=os.environ.get("UE_ENGINE_ROOT"),
                    help="UE 5.9 引擎根目录，默认读环境变量 UE_ENGINE_ROOT")
    ap.add_argument("--template", default="TP_BlankBP", help="引擎模板名，默认 TP_BlankBP")
    ap.add_argument("--blockout-source", help="一份已为当前引擎重编过的 BlockoutTools 插件目录")
    ap.add_argument("--character", choices=("test", "none"), default="test",
                    help="test（默认）= 自带第三人称测试角色；none = 先不装角色（以后可用 "
                         "test_character.py install 再装；草稿 / 正式项目要换成自己的角色）")
    ap.add_argument("--metrics-json", default="",
                    help="测试角色 / 标尺用的 3C 数值文件；不传用默认 metrics（42/96、600/900、420、-1960、0.2、45、44°、300）")
    ap.add_argument("--no-build", action="store_true", help="装了测试角色源码但先不编译")
    args = ap.parse_args(argv)
    if not args.engine_root:
        print("需要 --engine-root（或环境变量 UE_ENGINE_ROOT）", file=sys.stderr)
        return 2
    try:
        result = create_project(Path(args.project_dir), args.level_id, Path(args.engine_root),
                                args.template, args.blockout_source, args.character,
                                args.metrics_json, not args.no_build)
    except Exception as exc:
        print("新建工程失败：%s" % exc, file=sys.stderr)
        return 1
    print("新工程已就绪：")
    for k, v in result.items():
        print("  %s: %s" % (k, v))
    print("下一步：用 UnrealEditor 打开 %s，或在对话里让 skill 从阶段 1 / 启动闸门开始。" % result["uproject"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

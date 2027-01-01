#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""环境探测：确认 UE 工程、Blockout Tools、内置 Python、Unreal MCP 与写权限是否满足白盒流程。

用法：
    python env_check.py --project "D:/YourProject"
    python env_check.py --project project.uproject --engine-root "D:/Epic/UE_5.9"
    python env_check.py --project ... --write-config "项目/BuildWhiteboxTool/level-whitebox.config.json"
    python env_check.py --project ... --mcp-url http://127.0.0.1:8001/mcp --skip-mcp

退出码：0 = 必需项全部通过；1 = 有阻断项；2 = 参数错误。

通过项里有两类是「可降级」的：Python 脚本路径与 MCP 路径只要有一条通就能进阶段 10，
所以 MCP 连不上只记 warn，不当阻断项。
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# 同目录的 mcp_probe 复用同一套 JSON-RPC 逻辑，避免两份实现漂移
sys.path.insert(0, str(Path(__file__).resolve().parent))

REQUIRED_PLUGINS = ("BlockoutToolsPlugin", "PythonScriptPlugin")
RECOMMENDED_PLUGINS = ("ModelingToolsEditorMode",)
MCP_PLUGINS = ("ModelContextProtocol", "AllToolsets")
DEFAULT_MCP_URL = "http://127.0.0.1:8000/mcp"

DEFAULT_CONFIG = {
    "configVersion": 1,
    "projectDir": "",
    "engineRoot": "",
    "engineVersion": "",
    "levelJson": "BuildWhiteboxTool/L01_Level.json",
  "buildPackage": "",
    "levelPath": "/Game/Whitebox/L_WB_L01",
    "blockoutRoot": "/BlockoutToolsPlugin/Blueprints",
    "naming": {
        "labelTemplate": "{area}_{kind}_{id}",
        "folderTemplate": "WB/{area}/{kind}",
    },
    "tag": "LW_GEN",
    "deleteBeforeGenerate": True,
    "snapCm": 10,
    "mechanismLevelPath": "/Game/Whitebox/机关",
    "mechanismProject": "",
    "mechanismRoot": "/Game/Whitebox/Mechanisms",
    "mcpUrl": DEFAULT_MCP_URL,
}


@dataclass
class Check:
    name: str
    status: str          # ok / warn / fail
    detail: str
    required: bool = True


@dataclass
class Report:
    checks: List[Check] = field(default_factory=list)

    def add(self, name: str, status: str, detail: str, required: bool = True) -> None:
        self.checks.append(Check(name, status, detail, required))

    @property
    def failed(self) -> bool:
        return any(c.status == "fail" and c.required for c in self.checks)

    @property
    def warnings(self) -> int:
        return sum(1 for c in self.checks if c.status == "warn")


def find_uproject(target: Path) -> Optional[Path]:
    if target.is_file() and target.suffix.lower() == ".uproject":
        return target
    if target.is_dir():
        candidates = sorted(target.glob("*.uproject"))
        if candidates:
            return candidates[0]
    return None


def read_registry_engine(version: str) -> Optional[str]:
    if platform.system() != "Windows" or not version:
        return None
    try:
        import winreg  # type: ignore

        key = rf"SOFTWARE\EpicGames\Unreal Engine\{version}"
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, key) as handle:
            value, _ = winreg.QueryValueEx(handle, "InstalledDirectory")
            return str(value)
    except Exception:
        return None


def detect_engine_root(explicit: Optional[str], association: str, project_dir: Path) -> tuple[Optional[Path], str]:
    """返回 (引擎根目录, 来源说明)。"""
    if explicit:
        return Path(explicit), "参数 --engine-root"
    env_root = os.environ.get("UE_ENGINE_ROOT") or os.environ.get("UE_ROOT")
    if env_root:
        return Path(env_root), "环境变量 UE_ENGINE_ROOT"
    from_registry = read_registry_engine(association)
    if from_registry:
        return Path(from_registry), "注册表 EpicGames"
    # 常见便携安装布局：<盘符>:/UnrealEngine/UE_<version>
    if association:
        candidates = [
            project_dir.parent / f"UE_{association}",
            project_dir.parent.parent / f"UE_{association}",
        ]
        for candidate in candidates:
            if (candidate / "Engine" / "Binaries" / "Win64" / "UnrealEditor.exe").exists():
                return candidate, "工程相邻目录推断"
    return None, "未找到"


def check_project(project: Path, report: Report) -> Dict[str, Any]:
    uproject = find_uproject(project)
    if uproject is None:
        report.add("UE 工程", "fail", f"{project} 下没有找到 .uproject")
        return {}
    report.add("UE 工程", "ok", str(uproject))
    try:
        data = json.loads(uproject.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        report.add("uproject 解析", "fail", f"无法解析：{exc}")
        return {}
    association = str(data.get("EngineAssociation", "") or "")
    if association:
        report.add("引擎关联", "ok", f"EngineAssociation = {association}")
    else:
        report.add("引擎关联", "warn", "uproject 未写 EngineAssociation，需要显式给 --engine-root", required=False)

    plugins = {p.get("Name"): p for p in (data.get("Plugins") or []) if isinstance(p, dict)}
    for name in REQUIRED_PLUGINS:
        entry = plugins.get(name)
        if entry and entry.get("Enabled", True):
            report.add(f"插件 {name}", "ok", "已在 .uproject 启用")
        else:
            report.add(f"插件 {name}", "fail",
                       "未启用。请在编辑器中启用 Blockout Tools 插件（市场免费），或写进 .uproject 的 Plugins")
    for name in RECOMMENDED_PLUGINS:
        entry = plugins.get(name)
        if entry and entry.get("Enabled", True):
            report.add(f"插件 {name}", "ok", "已启用")
        else:
            report.add(f"插件 {name}", "warn",
                       "未启用。生成白盒需要 PythonScriptPlugin；可在编辑器中启用或手写进 .uproject",
                       required=False)

    # 写权限
    try:
        with tempfile.NamedTemporaryFile("w", dir=str(uproject.parent), prefix=".lw-write-", delete=True) as fh:
            fh.write("ok")
        report.add("工程写权限", "ok", str(uproject.parent))
    except OSError as exc:
        report.add("工程写权限", "fail", f"无法写入工程目录：{exc}")

    # 已有地图
    maps = sorted((uproject.parent / "Content").rglob("*.umap")) if (uproject.parent / "Content").exists() else []
    if maps:
        sample = "、".join(str(m.relative_to(uproject.parent)) for m in maps[:5])
        report.add("已有地图", "ok", f"{len(maps)} 张，例如 {sample}")
    else:
        report.add("已有地图", "warn", "Content 下没有 .umap，脚本会新建关卡", required=False)

    return {"uproject": uproject, "project_dir": uproject.parent, "association": association, "data": data}


def read_engine_version(root: Path) -> Optional[Tuple[int, int, int]]:
    """从 Engine/Build/Build.version 读 (major, minor, patch)，读不到返回 None。"""
    try:
        data = json.loads((root / "Engine" / "Build" / "Build.version").read_text(encoding="utf-8-sig"))
        return (
            int(data.get("MajorVersion", 0)),
            int(data.get("MinorVersion", 0)),
            int(data.get("PatchVersion", 0)),
        )
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return None


def read_engine_changelist(root: Path) -> Optional[str]:
    """引擎 Build.version 的 Changelist（与 Blockout Tools 的 UnrealEditor.modules BuildId 对得上）。"""
    try:
        data = json.loads((root / "Engine" / "Build" / "Build.version").read_text(encoding="utf-8-sig"))
        value = data.get("Changelist")
        return str(int(value)) if value not in (None, "") else None
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return None


def find_engine_python(root: Optional[Path]) -> Optional[Path]:
    """UE 5.9 把内置 Python 放在 Python3/<版本>/Win64/python.exe；也兼容旧的 Python3/Win64/python.exe。"""
    if root is None:
        return None
    base = root / "Engine" / "Binaries" / "ThirdParty" / "Python3"
    if not base.exists():
        return None
    candidates: List[Path] = []
    old = base / "Win64" / "python.exe"
    if old.exists():
        candidates.append(old)
    candidates += sorted(base.glob("*/Win64/python.exe"))
    return candidates[-1] if candidates else None


def plugin_build_id(plugin_dir: Path) -> Optional[str]:
    """读插件 Binaries/Win64/UnrealEditor.modules 的 BuildId；读不到返回 None。"""
    manifest = plugin_dir / "Binaries" / "Win64" / "UnrealEditor.modules"
    try:
        data = json.loads(manifest.read_text(encoding="utf-8-sig"))
        value = data.get("BuildId")
        return str(value) if value not in (None, "") else None
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return None


def find_engine_plugin(root: Optional[Path], name: str) -> Optional[Path]:
    """在引擎的 Engine/Plugins 下找 <name>.uplugin；找不到或没给引擎目录都返回 None。"""
    if root is None:
        return None
    plugins = root / "Engine" / "Plugins"
    if not plugins.exists():
        return None
    try:
        return next(plugins.rglob(f"{name}.uplugin"), None)
    except OSError:
        return None


def check_mcp_plugins(entry_map: Dict[str, Dict[str, Any]], engine_root: Optional[Path],
                      report: Report) -> None:
    """Unreal MCP 是 5.9 默认启用的实验性功能：工程没写进 .uproject 也正常，引擎自带即可。"""
    for name in MCP_PLUGINS:
        entry = entry_map.get(name)
        if entry and entry.get("Enabled", True):
            report.add(f"插件 {name}", "ok", "已在 .uproject 启用")
            continue
        found = find_engine_plugin(engine_root, name)
        if found is not None:
            report.add(f"插件 {name}", "ok", f"引擎自带（默认启用）：{found}", required=False)
        else:
            report.add(f"插件 {name}", "warn",
                       "未在 .uproject 启用、引擎里也没找到。UE 5.9 应自带 Unreal MCP（ModelContextProtocol）与 AllToolsets，"
                       "确认装的是 5.9+ 并在 Plugins 里启用",
                       required=False)


def check_association(association: str, detected_label: Optional[str], report: Report) -> None:
    """工程 EngineAssociation 与实际引擎不一致时提醒（能打开，但会弹版本提示）。"""
    if not association or not detected_label:
        return
    major_minor = ".".join(detected_label.split(".")[:2])
    if association == major_minor:
        return
    report.add("工程引擎关联", "warn",
               f"EngineAssociation = {association}，实际引擎 {detected_label}。"
               "打开工程时会提示用哪个引擎，建议把 .uproject 的 EngineAssociation 改成实际版本（不改也能打开）",
               required=False)


def check_mcp_server(url: str, timeout: float, report: Report) -> None:
    """连一次 MCP 服务器。连不上只记 warn：Python 路径仍可用。"""
    try:
        from mcp_probe import probe  # 同目录
    except Exception as exc:  # pragma: no cover - 目录被拆走才会触发
        report.add("Unreal MCP 服务器", "warn", f"找不到 scripts/mcp_probe.py：{exc}", required=False)
        return
    result = probe(url, timeout=timeout)
    if result.get("ok"):
        server = result.get("server") or {}
        instance = result.get("instance") or {}
        detail = f"{url} ｜ {server.get('name', '?')} {server.get('version', '')}".rstrip()
        if instance:
            detail += f" ｜ UE {instance.get('engineVersion', '?')} / {instance.get('projectName', '?')}"
        report.add("Unreal MCP 服务器", "ok", detail)
    else:
        report.add("Unreal MCP 服务器", "warn",
                   f"{str(result.get('error')).rstrip('。')}。编辑器没开、插件被关时属正常；"
                   "阶段 10 会走 Python 脚本路径，详见 references/ue-mcp-tools.md §7",
                   required=False)


def check_engine(root: Optional[Path], source: str, report: Report,
                 project_dir: Optional[Path] = None) -> None:
    if root is None:
        report.add("UE 引擎", "fail",
                   "未找到引擎目录。传 --engine-root，或设置环境变量 UE_ENGINE_ROOT，或让注册表里有该版本")
        return
    root = root.resolve()
    editor = root / "Engine" / "Binaries" / "Win64" / "UnrealEditor.exe"
    cmd = root / "Engine" / "Binaries" / "Win64" / "UnrealEditor-Cmd.exe"
    if editor.exists():
        report.add("UE 引擎", "ok", f"{root}（来源：{source}）")
    else:
        report.add("UE 引擎", "fail", f"{root} 下没有 UnrealEditor.exe，路径可能不对")
        return
    report.add("UnrealEditor-Cmd", "ok" if cmd.exists() else "warn",
               str(cmd) if cmd.exists() else "缺少 UnrealEditor-Cmd.exe，无法 headless 运行（不影响编辑器内执行）",
               required=False)

    version = read_engine_version(root)
    if version is None:
        report.add("引擎版本", "warn", "读不到 Engine/Build/Build.version，按 unpinned 处理", required=False)
    else:
        label = ".".join(str(part) for part in version)
        if version[:2] >= (5, 9):
            report.add("引擎版本", "ok", f"{label}（本 skill 口径）")
        elif version[:2] >= (5, 7):
            report.add("引擎版本", "warn",
                       f"{label}：低于 5.9。MCP 工具集可能不可用，阶段 10 只能走 Python 路径或先升级",
                       required=False)
        else:
            report.add("引擎版本", "fail", f"{label}：本 skill 按 UE 5.9+ 口径，引擎过旧")

    py_dir = root / "Engine" / "Plugins" / "Experimental" / "PythonScriptPlugin"
    report.add("内置 PythonScriptPlugin", "ok" if py_dir.exists() else "fail",
               str(py_dir) if py_dir.exists() else "引擎里找不到 PythonScriptPlugin，5.9 应自带")

    third_party_python = find_engine_python(root)
    report.add("引擎自带 Python", "ok" if third_party_python else "warn",
               str(third_party_python) if third_party_python else "未找到，编辑器内执行脚本可能不可用",
               required=False)

    # Blockout Tools：引擎 Marketplace（按引擎版本装）或工程 Plugins（随工程带）都可能。
    # UE 会优先加载工程级插件，所以先列工程 Plugins；再看引擎自带的。
    candidates: List[Path] = []
    if project_dir is not None:
        project_plugins = project_dir / "Plugins"
        if project_plugins.exists():
            candidates += [p for p in project_plugins.glob("*Blockout*") if p.is_dir()]
    marketplace = root / "Engine" / "Plugins" / "Marketplace"
    if marketplace.exists():
        candidates += [p for p in marketplace.glob("*Blockout*") if p.is_dir()]
    blockout = candidates
    if blockout:
        report.add("Blockout Tools 插件内容", "ok", str(blockout[0]))
        chosen_build = plugin_build_id(blockout[0])
        engine_build = read_engine_changelist(root)
        if chosen_build and engine_build:
            if chosen_build == engine_build:
                report.add("Blockout Tools 编译版本", "ok", f"BuildId {chosen_build} 与引擎一致")
            else:
                report.add(
                    "Blockout Tools 编译版本", "fail",
                    f"这份插件是按 BuildId {chosen_build} 编译的，当前引擎是 {engine_build}，UE 会直接拒绝加载。"
                    f"把为当前引擎重编过的 BlockoutTools 放到 <工程>/Plugins/BlockoutTools，"
                    f"或对这个插件重新编译/用 Fab 为当前引擎重装。旧构建不能跨引擎 BuildId 复用。")
    else:
        detail = ("引擎 Marketplace 与工程 Plugins 下都没有 Blockout Tools。"
                  "Marketplace 插件按引擎版本安装——换引擎后要用 Fab / 启动器为当前引擎重装一次")
        elsewhere = []
        for sibling in sorted(root.parent.glob("UE_5*")):
            if sibling == root or not sibling.is_dir():
                continue
            marketplace = sibling / "Engine" / "Plugins" / "Marketplace"
            if not marketplace.exists():
                continue
            for found in marketplace.glob("*Blockout*"):
                elsewhere.append(f"{sibling.name}: {found.name}")
        if elsewhere:
            detail += f"。其他引擎版本里找到旧构建（{'; '.join(elsewhere[:3])}），不能跨版本复用"
        report.add("Blockout Tools 插件内容", "fail", detail)
    if blockout:
        blueprints = blockout[0] / "Content" / "Blueprints"
        needed = ["Blockout_Box", "Blockout_Ramp", "Blockout_Stairs_Linear", "Blockout_Doorway"]
        missing = [n for n in needed if not (blueprints / f"{n}.uasset").exists()]
        report.add("Blockout 蓝图资产", "ok" if not missing else "fail",
                   "关键资产齐全" if not missing else f"缺少：{', '.join(missing)}")


def check_host(report: Report) -> None:
    system = platform.system()
    if system == "Windows":
        report.add("操作系统", "ok", f"{system} {platform.release()}")
    else:
        report.add("操作系统", "warn", f"{system}：目前只在 Windows 上验证过", required=False)
    major, minor = sys.version_info[:2]
    status = "ok" if (major, minor) >= (3, 9) else "fail"
    report.add("宿主 Python", status, f"{sys.version.split()[0]}（脚本需要 3.9+）")


def build_config(project_dir: Path, engine_root: Optional[Path], association: str,
                 mcp_url: str = DEFAULT_MCP_URL,
                 engine_version: Optional[str] = None,
                 level_id: Optional[str] = None) -> Dict[str, Any]:
    config = json.loads(json.dumps(DEFAULT_CONFIG))
    config["projectDir"] = str(project_dir).replace("\\", "/")
    config["engineRoot"] = str(engine_root).replace("\\", "/") if engine_root else ""
    config["engineVersion"] = engine_version or association
    config["mcpUrl"] = mcp_url
    if level_id:
        config["levelJson"] = f"BuildWhiteboxTool/{level_id}_Level.json"
        config["levelPath"] = f"/Game/Whitebox/L_WB_{level_id}"
        # 2026-12-19：新工程的标尺默认走贴图文字（中文地面文字在 TextRender 下没有字形）。
        # 只在带 --level-id（新建工程 / 显式重建配置）时写入；旧工程已有配置不补这个字段，
        # gen_ruler_level 读不到时仍走旧的 TextRender 路径。
        config["rulerLevelPath"] = "/Game/Whitebox/标尺"
        config["rulerSpec"] = "BuildWhiteboxTool/标尺/标尺_Ruler.json"
        config["rulerTextMode"] = "texture"
    # 机关 / 装置已在 2026-12-17 停用：新写出的配置不再带这三个字段（旧配置里已有的由 merge_config 保留，兼容老工程）。
    for obsolete in ("mechanismLevelPath", "mechanismProject", "mechanismRoot"):
        config.pop(obsolete, None)
    return config


def merge_config(path: Path, fresh: Dict[str, Any], keep_existing: Tuple[str, ...] = ()) -> Dict[str, Any]:
    """把新探测结果写回时保留用户手工填过的字段。

    探测得到的非空值优先；新配置里为空、而旧配置里有值的字段保留旧值。
    keep_existing 里的字段总是保留旧配置已有的值（例如未传 --level-id 时不要把
    已经改好的 levelJson / levelPath 覆盖回 L01 的默认值）。
    """
    merged = json.loads(json.dumps(fresh))
    if not path.exists():
        return merged
    try:
        existing = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return merged
    if not isinstance(existing, dict):
        return merged
    for key, value in existing.items():
        if key not in merged:
            merged[key] = value
        elif isinstance(merged[key], dict) and isinstance(value, dict):
            for sub_key, sub_value in value.items():
                merged[key].setdefault(sub_key, sub_value)
        elif merged[key] in ("", None) and value not in ("", None):
            merged[key] = value
    for key in keep_existing:
        if key in existing and existing[key] not in ("", None):
            merged[key] = existing[key]
    return merged


def render_markdown(report: Report, config: Optional[Dict[str, Any]] = None) -> str:
    lines = ["# 环境探测报告", ""]
    for check in report.checks:
        icon = {"ok": "✅", "warn": "⚠️", "fail": "❌"}[check.status]
        lines.append(f"- {icon} **{check.name}**：{check.detail}")
    lines.append("")
    lines.append("## 结论")
    if report.failed:
        lines.append("存在阻断项，先按上面的 ❌ 修复，再进入白盒阶段。")
    else:
        lines.append("必需项全部通过，可以进入下一阶段。")
    mcp = next((c for c in report.checks if c.name == "Unreal MCP 服务器"), None)
    if mcp is not None and not report.failed:
        lines.append("")
        if mcp.status == "ok":
            lines.append("阶段 10 走 **MCP 路径**：agent 直接调编辑器工具（先 `list_toolsets` 再 `describe_toolset`）。")
        else:
            lines.append("阶段 10 走 **Python 脚本路径**（MCP 未连通）：编辑器内跑 `scripts/gen_ue_blockout.py`。")
    if config:
        lines.append("")
        lines.append("## 建议配置")
        lines.append("```json")
        lines.append(json.dumps(config, ensure_ascii=False, indent=2))
        lines.append("```")
    return "\n".join(lines)


def _configure_stdout() -> None:
    if sys.stdout.isatty():
        return
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        try:
            reconfigure(encoding="utf-8")
        except Exception:
            pass


def main(argv: Optional[List[str]] = None) -> int:
    _configure_stdout()
    parser = argparse.ArgumentParser(description="探测 UE 白盒环境")
    parser.add_argument("--project", required=True, help=".uproject 或其所在目录")
    parser.add_argument("--engine-root", help="UE 引擎根目录，例如 D:/Epic/UE_5.9")
    parser.add_argument("--write-config", help="把建议配置写到该路径（通常 <工程>/BuildWhiteboxTool/level-whitebox.config.json）")
    parser.add_argument("--level-id", help="关卡编号（如 levelA）；给了就把它写进 levelJson / levelPath，不再用 L01 默认值")
    parser.add_argument("--mcp-url", default=DEFAULT_MCP_URL, help=f"Unreal MCP 服务器地址，默认 {DEFAULT_MCP_URL}")
    parser.add_argument("--mcp-timeout", type=float, default=3.0, help="MCP 探测超时秒数，默认 3")
    parser.add_argument("--skip-mcp", action="store_true", help="不探测 MCP 服务器（编辑器没开时可以跳过）")
    parser.add_argument("--out", help="把 Markdown 报告写到该路径")
    parser.add_argument("--json", action="store_true", help="以 JSON 输出检查结果")
    args = parser.parse_args(argv)

    target = Path(args.project).expanduser()
    if not target.exists():
        print(f"路径不存在：{target}", file=sys.stderr)
        return 2

    report = Report()
    check_host(report)
    info = check_project(target, report)
    project_dir = info.get("project_dir") if info else None
    association = info.get("association", "") if info else ""
    engine_root, source = detect_engine_root(args.engine_root, association, project_dir or target)
    check_engine(engine_root, source, report, project_dir)

    plugins = {p.get("Name"): p for p in ((info.get("data") or {}).get("Plugins") or [])
               if isinstance(p, dict)} if info else {}
    check_mcp_plugins(plugins, engine_root, report)
    if not args.skip_mcp:
        check_mcp_server(args.mcp_url, args.mcp_timeout, report)

    detected = read_engine_version(engine_root) if engine_root else None
    detected_label = ".".join(str(part) for part in detected) if detected else None
    check_association(association, detected_label, report)
    config = build_config(project_dir, engine_root, association, args.mcp_url,
                          detected_label, args.level_id) if project_dir else None
    if args.write_config and config:
        path = Path(args.write_config)
        path.parent.mkdir(parents=True, exist_ok=True)
        merged = merge_config(path, config,
                              keep_existing=() if args.level_id else ("levelJson", "levelPath"))
        path.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"已写入配置：{path}")

    markdown = render_markdown(report, config)
    if args.out:
        Path(args.out).write_text(markdown + "\n", encoding="utf-8")

    if args.json:
        payload = {
            "ok": not report.failed,
            "checks": [c.__dict__ for c in report.checks],
            "config": config,
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(markdown)

    return 1 if report.failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

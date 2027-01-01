#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""level-whitebox：标尺一条命令备齐（P0-2）。

把「3C 数值 → 标尺规格 → 中文贴图文字 → 工程配置 → 引擎命令（默认带上无头渲染参数）」
串成一条命令；加 `--run` 就连生成 + 回读一起跑。需要用户动手的只剩：去 PIE 跑十站、
在 `标尺_测站表.md` 的实测列里填结果（脚本永远不代填）。

用法（在 skill 目录下）：
    # 只备齐 + 打印引擎命令（推荐先看一遍）
    python scripts/ruler_pipeline.py --project-dir D:/YourProject
    # 一条命令跑到底：规格 → 贴图 → 配置 → 引擎生成 → 回读校验
    python scripts/ruler_pipeline.py --project-dir D:/YourProject --run
    # 沿用上次实测通过的标尺校准（显式带入本次；不写进全局默认）
    python scripts/ruler_pipeline.py --project-dir D:/YourProject \\
        --from-spec D:/OldProject/BuildWhiteboxTool/标尺/标尺_Ruler.json --run
    # 按整关自然光的 day / night 已验证参数生成并回读（标尺关是自然光唯一验收场；不传 = 现行默认太阳）
    python scripts/ruler_pipeline.py --project-dir D:/YourProject --sunlight night --run

退出码：0 = 成功（未加 --run 时表示已备齐）；1 = 某一步失败；2 = 输入缺失 / 用法错误。
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import ruler_spec  # noqa: E402

CONFIG_REL = "BuildWhiteboxTool/level-whitebox.config.json"
DEFAULT_SPEC_REL = "BuildWhiteboxTool/标尺/标尺_Ruler.json"
DEFAULT_MD_REL = "design/标尺_测站表.md"
DEFAULT_TEXT_REL = "BuildWhiteboxTool/标尺/text"
DEFAULT_RULER_PATH = "/Game/Whitebox/标尺"
RENDER_FLAG = "-AllowCommandletRendering"


class PipelineError(RuntimeError):
    """某一步失败；step 是给人看的一步名，message 用白话说清哪一步、为什么、怎么办。"""

    def __init__(self, step: str, message: str, hint: str = ""):
        self.step = step
        self.message = message
        self.hint = hint
        super().__init__("%s：%s" % (step, message))


def _print(message: str = "") -> None:
    print(message, flush=True)


def load_project_config(project_dir: Path) -> Dict[str, Any]:
    path = project_dir / CONFIG_REL
    if not path.exists():
        raise PipelineError(
            "读工程配置",
            "找不到 %s" % path,
            "先在工程里跑 scripts/env_check.py --write-config（新工程用 new_project.py 会自动写）。")
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        raise PipelineError("读工程配置", "%s 读不出来：%s" % (path, exc))
    if not isinstance(data, dict):
        raise PipelineError("读工程配置", "%s 不是配置对象" % path)
    return data


def _project_facing(config: Dict[str, Any], project_dir: Path, rel_default: str, key: str) -> Path:
    raw = str(config.get(key) or rel_default).replace("\\", "/")
    path = Path(raw)
    return path if path.is_absolute() else project_dir / path


def find_metrics(project_dir: Path, config: Dict[str, Any], explicit: str = "") -> Path:
    """3C 数值来源：--metrics-json > BuildWhiteboxTool/cdo-metrics.json > levelJson 的 metrics。"""
    if explicit:
        path = Path(explicit)
        if not path.exists():
            raise PipelineError("找 3C 数值", "指定的 --metrics-json 不存在：%s" % path)
        return path
    cdo = project_dir / "BuildWhiteboxTool" / "cdo-metrics.json"
    if cdo.exists():
        return cdo
    level_json = str(config.get("levelJson") or "")
    if level_json:
        candidate = project_dir / level_json
        if candidate.exists():
            return candidate
    raise PipelineError(
        "找 3C 数值",
        "工程里没有 BuildWhiteboxTool/cdo-metrics.json，levelJson 也还没写 metrics。",
        "先用 scripts/configure_test_character.py 把测试角色对账并写 cdo-metrics.json，"
        "或用 --metrics-json 指一份 metrics 文件。")


def _spec_argv(args: argparse.Namespace, metrics_path: Path, spec_path: Path, md_path: Path) -> List[str]:
    argv = ["--metrics-json", str(metrics_path), "--out", str(spec_path), "--md", str(md_path),
            "--quiet", "--layout", args.layout]
    if args.from_spec:
        argv += ["--from-spec", str(args.from_spec)]
    if args.door_scale is not None:
        argv += ["--door-scale", str(args.door_scale)]
    if args.door_width_scale is not None:
        argv += ["--door-width-scale", str(args.door_width_scale)]
    if args.door_height_scale is not None:
        argv += ["--door-height-scale", str(args.door_height_scale)]
    if args.blocked_height_cm is not None:
        argv += ["--blocked-height-cm", str(args.blocked_height_cm)]
    return argv


def _verify_text_manifest(spec: Dict[str, Any], text_dir: Path) -> int:
    manifest_path = text_dir / "manifest.json"
    if not manifest_path.exists():
        raise PipelineError("贴图文字", "没有生成 manifest.json：%s" % manifest_path)
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise PipelineError("贴图文字", "manifest.json 读不出来：%s" % exc)
    items = manifest.get("manifest") or []
    expected = spec.get("labels") or []
    if len(items) != len(expected):
        raise PipelineError(
            "贴图文字",
            "贴图数量 %d 与规格的 %d 条文字对不上。" % (len(items), len(expected)),
            "删掉 %s 后重跑本命令（旧图残留会造成数量不一致）。" % text_dir)
    missing = [item.get("id") for item in items
               if not Path(str(item.get("path") or "")).exists()]
    if missing:
        raise PipelineError("贴图文字", "这些文字的 PNG 不存在：%s" % "、".join(map(str, missing)))
    return len(items)


def _commands(project_dir: Path, config: Dict[str, Any], editor_cmd: str = "") -> Dict[str, List[str]]:
    """生成 / 回读 / 游戏进程截图三条引擎命令。生成命令固定带 -AllowCommandletRendering。"""
    uprojects = sorted(project_dir.glob("*.uproject"))
    if not uprojects:
        raise PipelineError("找工程文件", "%s 里没有 .uproject" % project_dir)
    uproject = uprojects[0]
    editor = editor_cmd
    if not editor:
        root = str(config.get("engineRoot") or "").replace("\\", "/")
        if root:
            candidate = Path(root) / "Engine" / "Binaries" / "Win64" / "UnrealEditor-Cmd.exe"
            if candidate.exists():
                editor = str(candidate)
    if not editor:
        raise PipelineError(
            "找引擎",
            "不知道 UnrealEditor-Cmd.exe 在哪（配置里没有 engineRoot，或那个路径下没有它）。",
            "在 level-whitebox.config.json 填上 engineRoot，或用 --editor-cmd 指定。")
    gen_script = (HERE / "gen_ruler_level.py").as_posix()
    check_script = (HERE / "ruler_check.py").as_posix()
    shots_script = (HERE / "sunlight_shots.py").as_posix()
    base = [editor, str(uproject), "-run=pythonscript", "-unattended", "-nosplash", "-nop4"]
    generate = base + ["-script=" + gen_script, RENDER_FLAG]
    check = base + ["-script=" + check_script]
    # 第三种形态：独立游戏进程（有 game viewport、每帧 tick，天光实时捕获与玩家一致），不是 commandlet。
    level = str(config.get("rulerLevelPath") or DEFAULT_RULER_PATH)
    shots = [editor, str(uproject), "-game", "-RenderOffScreen", "-ResX=1280", "-ResY=720",
             "-unattended", "-nosplash", "-nop4", "-map=" + level, "-ExecCmds=py " + shots_script]
    return {"generate": generate, "check": check, "shots": shots}


def _quote(cmd: List[str]) -> str:
    out = []
    for part in cmd:
        if any(ch in part for ch in ' "\t'):
            out.append('"%s"' % part.replace('"', '\\"'))
        else:
            out.append(part)
    return " ".join(out)


def prepare(project_dir: Path, *, metrics_json: str = "", spec_out: str = "", md_out: str = "",
            font: str = r"C:/Windows/Fonts/simhei.ttf", layout: str = "exhibits",
            from_spec: str = "", door_scale: Optional[float] = None,
            door_width_scale: Optional[float] = None, door_height_scale: Optional[float] = None,
            blocked_height_cm: Optional[float] = None, quiet: bool = False) -> Dict[str, Any]:
    """备齐规格 + 贴图文字 + 配置，返回命令与产物路径。不执行引擎。"""
    project_dir = Path(project_dir).expanduser().resolve()
    if not project_dir.is_dir():
        raise PipelineError("找工程目录", "工程目录不存在：%s" % project_dir)
    config = load_project_config(project_dir)

    spec_path = Path(spec_out) if spec_out else _project_facing(config, project_dir, DEFAULT_SPEC_REL, "rulerSpec")
    md_path = Path(md_out) if md_out else (project_dir / DEFAULT_MD_REL)
    if not spec_path.is_absolute():
        spec_path = (project_dir / spec_path).resolve()
    if not md_path.is_absolute():
        md_path = (project_dir / md_path).resolve()
    text_dir = spec_path.parent / "text"
    metrics_path = find_metrics(project_dir, config, metrics_json)

    # 1) 规格
    ns = argparse.Namespace(layout=layout, from_spec=from_spec or "", door_scale=door_scale,
                            door_width_scale=door_width_scale, door_height_scale=door_height_scale,
                            blocked_height_cm=blocked_height_cm)
    try:
        spec_argv = _spec_argv(ns, metrics_path, spec_path, md_path)
    except Exception as exc:  # pragma: no cover - 纯防御
        raise PipelineError("生成规格", str(exc))
    if not quiet:
        _print("[1/4] 生成标尺规格：%s" % metrics_path)
    code = ruler_spec.main(spec_argv)
    if code != 0:
        raise PipelineError(
            "生成规格",
            "ruler_spec 返回 %d（上面是具体问题）。" % code,
            "按上面的提示改 metrics / 布局参数后重跑；没有写出可用的规格。")
    spec = json.loads(spec_path.read_text(encoding="utf-8-sig"))
    if spec.get("checks"):
        raise PipelineError("生成规格", "规格自检还有 %d 个问题，不能交给引擎。" % len(spec["checks"]))
    if not quiet:
        _print("       %d 站 / %d 构件 / %d 条地面文字 → %s" % (
            len(spec.get("stations") or []), len(spec.get("shapes") or []),
            len(spec.get("labels") or []), spec_path))

    # 2) 贴图文字（清掉旧 PNG / manifest，避免旧图残留）
    if not quiet:
        _print("[2/4] 渲染中文贴图文字 → %s" % text_dir)
    try:
        import render_ruler_labels  # 只有这一步才需要 Pillow
    except (ImportError, SystemExit):
        raise PipelineError("贴图文字", "没装 Pillow，渲不了中文贴图文字。",
                            "pip install pillow 后重跑本命令。")
    text_dir.mkdir(parents=True, exist_ok=True)
    for old in list(text_dir.glob("*.png")) + [text_dir / "manifest.json"]:
        if old.exists():
            old.unlink()
    try:
        rcode = render_ruler_labels.main(["--spec", str(spec_path), "--out-dir", str(text_dir),
                                           "--font", font])
    except SystemExit as exc:  # render 脚本用退出码表示失败
        rcode = exc.code if isinstance(exc.code, int) else 1
    except Exception as exc:
        raise PipelineError("贴图文字", "渲染时出错：%s" % exc)
    if rcode != 0:
        raise PipelineError(
            "贴图文字",
            "render_ruler_labels 返回 %s（常见原因：字体文件不存在 / 没装 Pillow）。" % rcode,
            "用 --font 指一个系统里的中文 TTF/OTF，或 pip install pillow 后重跑。")
    count = _verify_text_manifest(spec, text_dir)
    if not quiet:
        _print("       %d 张 PNG + manifest.json" % count)

    # 3) 配置：贴图文字模式（本次是显式选用这条流水线，所以写进工程配置）
    try:
        spec_rel = spec_path.relative_to(project_dir).as_posix()
    except ValueError:
        spec_rel = spec_path.as_posix()
    config["rulerSpec"] = spec_rel
    config.setdefault("rulerLevelPath", DEFAULT_RULER_PATH)
    config["rulerTextMode"] = "texture"
    config_path = project_dir / CONFIG_REL
    config_path.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if not quiet:
        _print("[3/4] 工程配置：rulerTextMode=texture，rulerSpec=%s" % spec_rel)

    # 4) 引擎命令（生成命令固定带渲染参数）
    commands = _commands(project_dir, config)
    if not quiet:
        _print("[4/4] 引擎命令已备好（生成命令带 %s）" % RENDER_FLAG)
        _print("   生成：%s" % _quote(commands["generate"]))
        _print("   回读：%s" % _quote(commands["check"]))
    return {
        "projectDir": str(project_dir),
        "config": str(config_path),
        "metrics": str(metrics_path),
        "spec": str(spec_path),
        "markdown": str(md_path),
        "textDir": str(text_dir),
        "labels": count,
        "commands": commands,
    }


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="level-whitebox：标尺一条命令备齐（规格→贴图→配置→引擎命令）")
    ap.add_argument("--project-dir", required=True, help="UE 工程目录（里面有 BuildWhiteboxTool）")
    ap.add_argument("--metrics-json", default="", help="3C 数值文件；不传先找 BuildWhiteboxTool/cdo-metrics.json")
    ap.add_argument("--spec-out", default="", help="标尺_Ruler.json 输出路径（默认读配置的 rulerSpec）")
    ap.add_argument("--md-out", default="", help="标尺_测站表.md 输出路径（默认 design/标尺_测站表.md）")
    ap.add_argument("--font", default=r"C:/Windows/Fonts/simhei.ttf", help="中文 TTF/OTF")
    ap.add_argument("--layout", choices=("exhibits", "corridor"), default="exhibits")
    ap.add_argument("--from-spec", default="", help="上次实测通过的 标尺_Ruler.json（显式带入校准）")
    ap.add_argument("--door-scale", type=float, default=None)
    ap.add_argument("--door-width-scale", type=float, default=None)
    ap.add_argument("--door-height-scale", type=float, default=None)
    ap.add_argument("--blocked-height-cm", type=float, default=None)
    ap.add_argument("--editor-cmd", default="", help="UnrealEditor-Cmd.exe 路径；不传用配置的 engineRoot 拼")
    ap.add_argument("--run", action="store_true", help="真的执行引擎生成 → 回读校验")
    ap.add_argument("--skip-check", action="store_true", help="--run 时只生成，不跑回读")
    ap.add_argument("--sunlight", choices=("day", "night"), default="",
                    help="标尺自然光预设 day / night（读工程级已验证参数 自然光.json；不传 = 现行默认太阳）；"
                         "只作用于本次 --run 的生成 + 回读两步")
    ap.add_argument("--sunlight-shots", action="store_true",
                    help="自然光验收：day + night 各跑一遍生成 → 回读 → 独立游戏进程截图，"
                         "再统计并写合并报告（自然光验收报告.md / .json）；需与 --run 一起用")
    ap.add_argument("--sunlight-threshold", type=float, default=None,
                    help="验收用死黑亮度阈值（仅 --sunlight-shots）；不传时报告只出分布、不判红 / 不判通过")
    ap.add_argument("--sunlight-max-black-ratio", type=float, default=None,
                    help="允许的死黑像素占比 0–1（仅 --sunlight-shots；传 --sunlight-threshold 后未传按 0）")
    ap.add_argument("--sunlight-candidate-thresholds", default="",
                    help="候选档位，逗号分隔（仅 --sunlight-shots；默认 0.02,0.04,0.06,0.08,0.10）")
    ap.add_argument("--quiet", action="store_true")
    return ap.parse_args(argv)


def main(argv: Optional[List[str]] = None) -> int:
    args = parse_args(argv)
    project_dir = Path(args.project_dir).expanduser().resolve()
    if args.sunlight_shots and not args.run:
        print("失败（参数）：--sunlight-shots 需要和 --run 一起用（会跑 day + night 两遍生成、回读、截图、统计）。",
              file=sys.stderr)
        return 2
    if args.sunlight_shots and args.sunlight:
        print("失败（参数）：--sunlight-shots 固定跑 day + night 两遍，不要同时传 --sunlight。",
              file=sys.stderr)
        return 2
    try:
        result = prepare(
            project_dir, metrics_json=args.metrics_json, spec_out=args.spec_out, md_out=args.md_out,
            font=args.font, layout=args.layout, from_spec=args.from_spec, door_scale=args.door_scale,
            door_width_scale=args.door_width_scale, door_height_scale=args.door_height_scale,
            blocked_height_cm=args.blocked_height_cm, quiet=args.quiet)
        if args.run:
            config = load_project_config(project_dir)
            commands = _commands(project_dir, config, args.editor_cmd)
            if args.sunlight_shots:
                shots_dir = Path(result["spec"]).parent / "sunlight-shots"
                steps = []
                for preset in ("day", "night"):
                    env = dict(os.environ)
                    env["LW_RULER_SUNLIGHT"] = preset
                    env["LW_PROJECT_DIR"] = str(project_dir)
                    env["LW_RULER_SHOTS_OUT"] = str(shots_dir)
                    steps.append(("引擎生成标尺（%s）" % preset, commands["generate"], env))
                    if not args.skip_check:
                        steps.append(("回读校验标尺（%s）" % preset, commands["check"], env))
                    steps.append(("游戏进程截图（%s）" % preset, commands["shots"], env))
                stats_cmd = [sys.executable, str(HERE / "sunlight_stats.py"), "--project-dir", str(project_dir),
                             "--shots-dir", str(shots_dir)]
                if args.sunlight_threshold is not None:
                    stats_cmd += ["--threshold", str(args.sunlight_threshold)]
                if args.sunlight_max_black_ratio is not None:
                    stats_cmd += ["--max-black-ratio", str(args.sunlight_max_black_ratio)]
                if args.sunlight_candidate_thresholds:
                    stats_cmd += ["--candidate-thresholds", args.sunlight_candidate_thresholds]
                if args.quiet:
                    stats_cmd.append("--quiet")
                steps.append(("自然光验收统计", stats_cmd, None))
                if not args.quiet:
                    _print("[run] 自然光验收：day + night 两遍，共 %d 步（生成 / 回读 / 游戏进程截图 + 统计）" % len(steps))
                for index, (label, cmd, env) in enumerate(steps, start=1):
                    if not args.quiet:
                        _print("[run %d/%d] %s …" % (index, len(steps), label))
                    try:
                        if env is None:
                            proc = subprocess.run(cmd, cwd=str(project_dir))
                        else:
                            proc = subprocess.run(cmd, cwd=str(project_dir), env=env)
                    except OSError as exc:
                        raise PipelineError(label, "启动不了进程：%s" % exc,
                                            "检查 --editor-cmd / 配置里的 engineRoot，以及 python 是否可用。")
                    if proc.returncode != 0:
                        hint = ("看上面的统计输出：退出码 4 = 纯黑硬自检未过（q1<=0，天光没进画面），先停下回报。"
                                if label == "自然光验收统计" else
                                "看上面引擎日志与工程里 BuildWhiteboxTool/标尺/ 下的报告（每次失败都会覆盖旧的通过状态）。")
                        raise PipelineError(label, "进程返回 %d。" % proc.returncode, hint)
                if not args.quiet:
                    _print("生成 + 回读 + 自然光截图 + 统计已执行。报告在 %s" % Path(result["spec"]).parent)
                return 0
            steps = [("引擎生成标尺", commands["generate"])]
            if not args.skip_check:
                steps.append(("回读校验标尺", commands["check"]))
            # 自然光预设经环境变量传给两个引擎步骤（生成按它摆位 / 写参数，回读按它比对）
            run_env = None
            if args.sunlight:
                run_env = dict(os.environ)
                run_env["LW_RULER_SUNLIGHT"] = args.sunlight
                if not args.quiet:
                    _print("[run] 标尺自然光预设：%s（LW_RULER_SUNLIGHT）" % args.sunlight)
            for index, (label, cmd) in enumerate(steps, start=1):
                if not args.quiet:
                    _print("[run %d/%d] %s …" % (index, len(steps), label))
                try:
                    if run_env is None:
                        proc = subprocess.run(cmd, cwd=str(project_dir))
                    else:
                        proc = subprocess.run(cmd, cwd=str(project_dir), env=run_env)
                except OSError as exc:
                    raise PipelineError(label, "启动不了 UnrealEditor-Cmd：%s" % exc,
                                        "检查 --editor-cmd / 配置里的 engineRoot 是否正确。")
                if proc.returncode != 0:
                    raise PipelineError(
                        label,
                        "引擎返回 %d。" % proc.returncode,
                        "看上面引擎日志与工程里 BuildWhiteboxTool/标尺/ 下的报告（每次失败都会覆盖旧的通过状态）。")
            if not args.quiet:
                _print("生成 + 回读已执行。报告在 %s" % Path(result["spec"]).parent)
        else:
            if not args.quiet:
                _print("")
                _print("已备齐。下一步二选一：")
                _print("  1) 加 --run 重跑本命令：自动带上 %s 并执行生成 + 回读。" % RENDER_FLAG)
                _print("  2) 手动执行上面的「生成」「回读」两条命令（生成那条不要漏掉 %s）。" % RENDER_FLAG)
        if not args.quiet:
            _print("之后：在 PIE 里亲自跑完十站；标尺_测站表.md 的实测列仍是「未实测」，由你回填。")
        return 0
    except PipelineError as exc:
        print("失败（%s）：%s" % (exc.step, exc.message), file=sys.stderr)
        if exc.hint:
            print("下一步：%s" % exc.hint, file=sys.stderr)
        return 1 if exc.step not in ("找工程配置", "找工程目录", "找 3C 数值", "找工程文件", "找引擎") else 2
    except Exception as exc:  # 不把 traceback 甩给策划
        print("失败（标尺流水线）：%s" % exc, file=sys.stderr)
        print("下一步：把上面的原因告诉维护者，或先确认工程目录 / 3C 数值是否齐全。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

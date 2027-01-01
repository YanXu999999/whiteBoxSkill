#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把一个「概念图 3D UI 立牌」C++ 类装进 UE 工程的模块并编译。

用法：
    python scripts/install_ue_concept_card.py --project-dir D:/YourProject
    python scripts/install_ue_concept_card.py --project-dir ... --no-build

做的三件事（幂等）：
1. 把 scripts/ue_templates/WBConceptCardActor.h / .cpp 拷进工程 Source/<模块>/；
2. 用工程配置里的 engineRoot 找引擎 Build.bat，编 <模块>Editor Win64 Development；
3. 确认 Binaries/Win64/UnrealEditor-<模块>.dll 存在。

装好以后 `gen_ue_blockout.py` 会按 /Script/<模块>.WBConceptCardActor 找到它，把
`birdseye.markers[]` 里的 kind=concept（白盒「概念图」）生成成 3D UI：
· 只有图片本身、无碰撞、不挡路、不受灯光影响（LabelText_M 父材质：Unlit + Emissive + Opacity）；
· 在游戏里每帧只绕竖轴（Yaw）转向玩家镜头，Pitch / Roll = 0，始终竖直；
· 纹理 / 尺寸 / 底部高度由构建包 concepts[] 传入。
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Dict

HERE = Path(__file__).resolve().parent
TEMPLATE_DIR = HERE / "ue_templates"
TEMPLATE_FILES = ("WBConceptCardActor.h", "WBConceptCardActor.cpp")


def read_config(project_dir: Path) -> Dict:
    path = project_dir / "BuildWhiteboxTool" / "level-whitebox.config.json"
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8-sig"))
        except Exception:
            pass
    return {}


def find_uproject(project_dir: Path) -> Path:
    candidates = sorted(project_dir.glob("*.uproject"))
    if not candidates:
        raise RuntimeError("找不到 .uproject：%s" % project_dir)
    return candidates[0]


def module_names(uproject: Path) -> list:
    data = json.loads(uproject.read_text(encoding="utf-8-sig"))
    names = []
    for item in data.get("Modules") or []:
        if isinstance(item, dict) and item.get("Name"):
            names.append(str(item["Name"]))
    return names


def find_module(project_dir: Path) -> Dict[str, str]:
    """返回 {module, uproject, source_dir, build_cs}。"""
    uproject = find_uproject(project_dir)
    for name in module_names(uproject):
        src_dir = project_dir / "Source" / name
        build_cs = src_dir / ("%s.Build.cs" % name)
        if build_cs.is_file():
            return {"module": name, "uproject": str(uproject), "source_dir": str(src_dir), "build_cs": str(build_cs)}
    # 兜底：Source 下只有一个模块时直接认
    found = list((project_dir / "Source").glob("*/*.Build.cs"))
    if len(found) == 1:
        src_dir = found[0].parent
        return {"module": src_dir.name, "uproject": str(uproject), "source_dir": str(src_dir), "build_cs": str(found[0])}
    raise RuntimeError("找不到可用的 C++ 模块（Source/<模块>/<模块>.Build.cs）：%s" % project_dir)


def install(project_dir: Path, engine_root: str = "", build: bool = True) -> Dict:
    project_dir = project_dir.resolve()
    info = find_module(project_dir)
    src_dir = Path(info["source_dir"])
    copied = []
    for name in TEMPLATE_FILES:
        source = TEMPLATE_DIR / name
        if not source.is_file():
            raise RuntimeError("模板缺失：%s" % source)
        target = src_dir / name
        target.write_text(source.read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
        copied.append(str(target))
    info["copied"] = copied
    info["build"] = "skipped"
    if not build:
        return info

    cfg = read_config(project_dir)
    root = engine_root or str(cfg.get("engineRoot") or "D:/Epic/UE_5.9")
    build_bat = Path(root) / "Engine" / "Build" / "BatchFiles" / "Build.bat"
    if not build_bat.is_file():
        raise RuntimeError("找不到引擎 Build.bat：%s（用 --engine-root 指定）" % build_bat)
    cmd = ["cmd", "/c", str(build_bat), "%sEditor" % info["module"], "Win64", "Development",
           "-Project=%s" % info["uproject"], "-WaitMutex", "-FromMsBuild"]
    proc = subprocess.run(cmd, cwd=str(project_dir), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        tail = "\n".join((proc.stdout or "").splitlines()[-30:])
        raise RuntimeError("编译失败（exit %s）：\n%s" % (proc.returncode, tail))
    dll = project_dir / "Binaries" / "Win64" / ("UnrealEditor-%s.dll" % info["module"])
    if not dll.exists():
        raise RuntimeError("编译命令成功返回，但没找到 %s" % dll)
    info["build"] = "ok"
    info["dll"] = str(dll)
    return info


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="level-whitebox：安装并编译 概念图 3D UI 立牌 C++ 类")
    ap.add_argument("--project-dir", required=True)
    ap.add_argument("--engine-root", default="", help="UE 引擎根目录；不传用工程配置里的 engineRoot")
    ap.add_argument("--no-build", action="store_true", help="只拷源码，不编译")
    args = ap.parse_args(argv)
    try:
        info = install(Path(args.project_dir), args.engine_root, not args.no_build)
    except Exception as exc:
        print("安装失败：%s" % exc, file=sys.stderr)
        return 1
    print("模块：%s" % info["module"])
    for target in info["copied"]:
        print("已写：%s" % target)
    print("编译：%s%s" % (info["build"], (" · " + info.get("dll", "")) if info.get("dll") else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

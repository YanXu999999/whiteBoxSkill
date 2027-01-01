#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""新建关卡（首次建 level.json 的地方）：落一份最小关卡数据，并自动带上内置机关。

内置机关（机关_门01 / 机关_移动平台01 / 机关_踏步电梯01 / 机关_攀爬01 / 机关_传送点01）的
定义与模型随 skill 仓库走（builtin-prototypes/），**不依赖外部母版原型库**：母版路径为空、
目录不存在或清单读不到都不影响。

做的事：
  1. 工程目录下还没有 <编号>_Level.json 就写一份最小骨架；已经存在就不覆盖（只补内置机关）。
  2. 把 5 个内置机关领成工程副本：<工程>/BuildWhiteboxTool/原型库/工程副本/BI01–BI05
     （数据结构同「加入本关」领来的副本；固定 BI 编号，不占 PC00x）。
  3. 在本关 prototypes.needs[] 自动登记 5 张机关设计卡并绑定上面这些副本。
     7 项设计内容仍留空「待补」，由用户拍板（不替用户写设计）。
  4. 重复运行幂等：已有副本 / 已绑卡的都不重复建。

用法：
    python scripts/new_level.py --project-dir <工程目录> --level-id <关卡编号> [--name <关卡名>] [--json]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import prototype_library as pl  # noqa: E402

LEVEL_SCHEMA = "level-whitebox/1"

# 3C / 尺寸口径（硬规则 5：所有尺寸从 metrics 推导）：与真实关卡（tests/fixtures/L01_Level.json）同一张表。
# 新关卡缺这一段会让所有按 metrics 推导尺寸的地方退回兜底值，所以建骨架时就要写全。
BUILTIN_METRICS = {
    "capsuleRadius": 42,
    "capsuleHalfHeight": 96,
    "walkSpeed": 600,
    "runSpeed": 900,
    "jumpZ": 420,
    "gravity": -1960,
    "maxStep": 45,
    "maxSlopeDeg": 44,
    "cameraArm": 300,
    "cameraOffset": [0, 0, 64],
}


def level_file_for(project_dir: str, level_id: str) -> Path:
    """新关卡落在既有位置：<工程>/BuildWhiteboxTool/<编号>_Level.json。"""
    return Path(project_dir) / "BuildWhiteboxTool" / f"{level_id}_Level.json"


def new_level_doc(level_id: str, name: str = "") -> Dict[str, Any]:
    """最小关卡骨架：没有区域、没有构件、没有标记；只有内置机关的设计卡。"""
    return {
        "schema": LEVEL_SCHEMA,
        "meta": {"levelId": level_id, "name": name or level_id, "version": 1},
        "metrics": {**BUILTIN_METRICS, "cameraOffset": list(BUILTIN_METRICS["cameraOffset"])},
        "areas": [],
        "birdseye": {"shapes": [], "tools": [], "markers": []},
        "prototypes": {"needs": [], "placements": []},
    }


def create_level(project_dir: str, level_id: str, name: str = "") -> Dict[str, Any]:
    """新建关卡：写最小骨架（已有则不动）+ 自动登记内置机关副本与设计卡。"""
    level_id = str(level_id or "").strip()
    if not level_id:
        raise pl.ProtoError("先给关卡编号（--level-id）")
    if any(ch in level_id for ch in '\\/:*?"<>|'):
        raise pl.ProtoError(f"关卡编号里不能有路径符号：{level_id}")
    project = Path(project_dir).expanduser().resolve()
    file = level_file_for(str(project), level_id)
    created = False
    if file.is_file():
        doc = pl.read_json(file)
        if not isinstance(doc, dict):
            raise pl.ProtoError(f"关卡数据读不出来（不是对象）：{file}")
    else:
        doc = new_level_doc(level_id, name)
        created = True
    before = json.dumps(doc.get("prototypes"), ensure_ascii=False, sort_keys=True)
    seed = pl.seed_builtin_prototypes(str(project), doc)
    if not seed.get("ok"):
        raise pl.ProtoError(str(seed.get("error") or "内置机关没有落好"))
    changed = created or json.dumps(doc.get("prototypes"), ensure_ascii=False, sort_keys=True) != before
    if changed:
        pl.write_json(file, doc)
    return {"ok": True, "levelFile": str(file), "created": created,
            "copies": seed["copies"], "needs": seed["needs"]}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="新建关卡：写最小 level.json 并自动带上内置机关")
    ap.add_argument("--project-dir", required=True, help="工程目录（含或将要含 BuildWhiteboxTool/）")
    ap.add_argument("--level-id", required=True, help="关卡编号（写成 BuildWhiteboxTool/<编号>_Level.json）")
    ap.add_argument("--name", default="", help="关卡名（只在新建时写进 meta.name，默认同编号）")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出结果")
    args = ap.parse_args(argv)
    try:
        out = create_level(args.project_dir, args.level_id, args.name)
    except pl.ProtoError as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(out, ensure_ascii=False, indent=2))
    else:
        print(("已新建关卡：" if out["created"] else "关卡已存在，只补内置机关：") + out["levelFile"])
        for row in out["needs"]:
            print(f'  机关设计卡 {row["needId"]} {row["name"]} ← 工程副本 {row["copyId"]}'
                  + ("" if row.get("created") else "（已有，沿用）"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""机关线（2026-12-20 定稿）：把构建包 `mechanisms[]` 生成到真实关卡。

- 阶段 10：`--mode static` → 静态外形（按 initialState 带碰撞，不跑逻辑、不能操作）。
- 阶段 14：`--mode active` → 同一位置换成能交互、能运转的同一个机关（可 `--area A2` 只做一区）。

机关原型（母版 `approved` 条目）要有 `actorClass`：引擎里能跑的机关类路径，
例如 `/Game/Whitebox/Mechanisms/BP_Lift.BP_Lift_C`。

原型蓝图约定（入册时写进说明；没有会 warn，不算通过）：
  - BlueprintCallable `ApplyMechanismPlacement(initial_state, params_json, is_static)`
    或可写属性 `initial_state` / `params` / `mechanism_static`。
  - BlueprintCallable `GetMechanismPlacement()` → JSON 字符串（checker 回读用）。
args:
  python scripts/gen_ue_mechanisms.py --level <level.json> [--package <构建包.json>]
      --mode static|active [--area A2] [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

TAG_BASE = "LW_GEN_MECH"
MODE_LABELS = {"static": "阶段10静态外形（不跑逻辑）", "active": "阶段14可交互运转"}
TOL_CM = 5.0
TOL_YAW = 0.5


def build_plan(package, mode="static", area_id=""):
    """构建包 → 这一批要生成的机关落点（纯函数，不依赖引擎）。"""
    if mode not in MODE_LABELS:
        raise ValueError("mode 只能是 static / active")
    rows = []
    for item in (package or {}).get("mechanisms") or []:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        if area_id and str(item.get("areaId") or "") != str(area_id):
            continue
        pos = item.get("pos") if isinstance(item.get("pos"), list) and len(item.get("pos")) == 3 else [0, 0, 0]
        tags = [TAG_BASE, f"{TAG_BASE}_{str(mode).upper()}"]
        if item.get("areaId"):
            tags.append(f"{TAG_BASE}_AREA_{item['areaId']}")
        rows.append({
            "id": str(item["id"]),
            "label": f"MECH_{item['id']}",
            "tags": tags,
            "actorClass": str(item.get("actorClass") or ""),
            "pos": [float(v) for v in pos],
            "yaw": float(item.get("yaw") or 0),
            "initialState": str(item.get("initialState") or ""),
            "params": dict(item.get("params") or {}),
            "controls": list(item.get("controls") or []),
            "areaId": str(item.get("areaId") or ""),
            "mode": mode,
        })
    rows.sort(key=lambda r: r["id"])
    return rows


def _load_package(level_path, package_path=""):
    level_file = Path(level_path)
    if not package_path:
        package_path = str(level_file.with_name(level_file.name.replace("_Level.json", "_构建包.json")))
    data = json.loads(Path(package_path).read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or not isinstance(data.get("mechanisms"), list):
        raise RuntimeError("构建包里没有 mechanisms[]：先跑 build_package.py")
    return data


def _unreal():
    try:
        import unreal  # type: ignore
        return unreal
    except Exception:
        return None


def _all_actors(unreal):
    subsys = None
    try:
        subsys = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    except Exception:
        subsys = None
    if subsys is not None and hasattr(subsys, "get_all_level_actors"):
        return list(subsys.get_all_level_actors())
    return list(unreal.EditorLevelLibrary.get_all_level_actors())


def _destroy(unreal, actor):
    subsys = None
    try:
        subsys = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    except Exception:
        subsys = None
    try:
        if subsys is not None and hasattr(subsys, "destroy_actor"):
            subsys.destroy_actor(actor)
        else:
            unreal.EditorLevelLibrary.destroy_actor(actor)
    except Exception:
        pass


def _actor_tags(actor):
    try:
        return [str(t) for t in actor.tags]
    except Exception:
        return []


def clear_scope(unreal, mode, area_id=""):
    """只清这一批：static 清全关机关；active + area 只清该区机关（不碰别区 / 白盒构件）。"""
    removed = 0
    for actor in _all_actors(unreal):
        tags = _actor_tags(actor)
        if TAG_BASE not in tags:
            continue
        if mode == "active" and area_id and f"{TAG_BASE}_AREA_{area_id}" not in tags:
            continue
        _destroy(unreal, actor)
        removed += 1
    return removed


def spawn_plan(unreal, plan):
    """按 plan 生成机关 actor；返回实际生成的行。调用前确保在编辑器 / 关卡已打开。"""
    made = []
    for row in plan:
        if not row["actorClass"]:
            unreal.log_warning(f"机关 {row['id']} 没有 actorClass，跳过")
            continue
        cls = None
        try:
            cls = unreal.load_class(None, row["actorClass"])
        except Exception:
            cls = None
        if cls is None:
            unreal.log_warning(f"机关 {row['id']} 的 actorClass 载不进来：{row['actorClass']}")
            continue
        loc = unreal.Vector(row["pos"][0] * 100.0, row["pos"][1] * 100.0, row["pos"][2] * 100.0)
        rot = unreal.Rotator(0.0, 0.0, row["yaw"])
        try:
            subsys = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
            actor = subsys.spawn_actor_from_class(cls, loc, rot)
            if actor is None:
                continue
            actor.set_actor_label(row["label"])
            for tag in row["tags"]:
                actor.tags.append(unreal.Name(tag))
            try:
                actor.set_folder_path("WB/Mechanisms")
            except Exception:
                pass
            params_json = json.dumps(row["params"], ensure_ascii=False)
            is_static = row["mode"] == "static"
            applied = False
            fn = getattr(actor, "apply_mechanism_placement", None)
            if callable(fn):
                try:
                    fn(row["initialState"], params_json, is_static)
                    applied = True
                except Exception:
                    applied = False
            if not applied:
                for name, value in (("initial_state", row["initialState"]), ("mechanism_static", is_static)):
                    try:
                        actor.set_editor_property(name, value)
                        applied = True
                    except Exception:
                        pass
                try:
                    actor.set_editor_property("params", params_json)
                    applied = True
                except Exception:
                    pass
            made.append({"id": row["id"], "label": row["label"], "applied": applied})
        except Exception as exc:
            unreal.log_warning(f"机关 {row['id']} 生成失败：{exc}")
    return made


def main(argv=None):
    parser = argparse.ArgumentParser(description="机关线：构建包 mechanisms[] → 真实关卡")
    parser.add_argument("--level", required=True, help="level.json 路径")
    parser.add_argument("--package", default="", help="构建包路径（默认同目录 <编号>_构建包.json）")
    parser.add_argument("--mode", choices=("static", "active"), default="static")
    parser.add_argument("--area", default="")
    parser.add_argument("--dry-run", action="store_true", help="只打印计划，不进引擎")
    args = parser.parse_args(argv)
    package = _load_package(args.level, args.package)
    plan = build_plan(package, args.mode, args.area)
    if args.dry_run:
        print(json.dumps({"mode": args.mode, "area": args.area, "count": len(plan), "plan": plan},
                         ensure_ascii=False, indent=2))
        return 0
    unreal = _unreal()
    if unreal is None:
        print("只能在 UE 编辑器 Python 环境里跑（或加 --dry-run 看计划）", file=sys.stderr)
        return 2
    removed = clear_scope(unreal, args.mode, args.area)
    made = spawn_plan(unreal, plan)
    log = f"机关 {MODE_LABELS[args.mode]}：清掉 {removed} 个，生成 {len(made)} / {len(plan)}"
    unreal.log(log)
    print(log)
    return 0 if len(made) == len(plan) else 1


if __name__ == "__main__":
    raise SystemExit(main())

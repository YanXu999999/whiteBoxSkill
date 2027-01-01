#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""机关线 · 自动核对（引擎内回读）：逐处四件事 ——
在不在、类对不对、位置朝向对不对、这一处参数和初始状态写没写进去。

输出：`<level.json 同目录>/<编号>_机关核对报告.json` 与 `.md`。
`status = "passed"` 只在有机关且每一处都 ok 时写；任何一处不过 → `failed`。
「你实测通过」不在这里写——那只有用户能说。

纯函数 `evaluate(package, actuals)` 可离线测试（actuals 形如
`{id, className, pos:[x,y,z] (m), yaw, initialState, params}`）。
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path

TAG_BASE = "LW_GEN_MECH"
LABEL_PREFIX = "MECH_"
TOL_M = 0.05
TOL_YAW = 0.5
SCHEMA = "level-whitebox-mechanism-check/1"


def _now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _class_token(path):
    text = str(path or "").replace("\\", "/").strip()
    if not text:
        return ""
    return text.split("/")[-1].split(".")[0].lower()


def _angle_diff(a, b):
    d = (float(a) - float(b)) % 360.0
    return min(d, 360.0 - d)


def _params_equal(actual, expected):
    """期望的每一个参数都要原样写进去；实际多返回的默认值（例如门的可选
    单向／钥匙／权限条件）不算错——它们不在 paramSpecs 里，但原型会回读。"""
    actual = actual if isinstance(actual, dict) else {}
    expected = expected if isinstance(expected, dict) else {}
    for key in expected:
        if key not in actual:
            return False
        try:
            if abs(float(actual[key]) - float(expected[key])) > 1e-6:
                return False
        except (TypeError, ValueError):
            if str(actual[key]) != str(expected[key]):
                return False
    return True


def check_one(expected, actual):
    """返回这一处的问题清单（空 = 四项全过）。"""
    issues = []
    if not actual:
        return ["不在：真实关卡里没找到这一处机关"]
    if not _class_token(expected.get("actorClass")):
        issues.append("期望的原型没有登记 actorClass")
    elif _class_token(expected.get("actorClass")) != _class_token(actual.get("className")):
        issues.append(f"类不对：期望 {expected.get('actorClass')}，实际 {actual.get('className') or '空'}")
    ep = expected.get("pos") or [0, 0, 0]
    ap = actual.get("pos") or [0, 0, 0]
    try:
        dist = math.sqrt(sum((float(ep[i]) - float(ap[i])) ** 2 for i in range(3)))
    except (TypeError, ValueError, IndexError):
        dist = 9999.0
    if not (dist <= TOL_M):
        issues.append(f"位置不对：偏差 {dist:.3f} m（容差 {TOL_M} m）")
    if _angle_diff(actual.get("yaw") or 0, expected.get("yaw") or 0) > TOL_YAW:
        issues.append(f"朝向不对：期望 {expected.get('yaw')}°，实际 {actual.get('yaw')}°")
    if str(actual.get("initialState") or "") != str(expected.get("initialState") or ""):
        issues.append(f"初始状态没写进去：期望 {expected.get('initialState')!r}，实际 {actual.get('initialState')!r}")
    if not _params_equal(actual.get("params"), expected.get("params")):
        issues.append(f"参数没写进去：期望 {expected.get('params')}，实际 {actual.get('params')}")
    return issues


def evaluate(package, actuals):
    """package 的 mechanisms[] 对 actuals（id → 回读行）逐处核对，返回报告 dict。"""
    expected = [m for m in ((package or {}).get("mechanisms") or []) if isinstance(m, dict) and m.get("id")]
    by_id = {str(a.get("id")): a for a in (actuals or []) if isinstance(a, dict) and a.get("id")}
    rows = []
    for m in sorted(expected, key=lambda x: str(x.get("id"))):
        issues = check_one(m, by_id.get(str(m.get("id"))))
        rows.append({"id": str(m.get("id")), "needId": str(m.get("needId") or ""),
                     "ok": not issues, "issues": issues})
    ok = bool(rows) and all(r["ok"] for r in rows)
    return {
        "schema": SCHEMA,
        "at": _now(),
        "count": len(rows),
        "ok": ok,
        "status": ("passed" if ok else "failed"),
        "placements": rows,
    }


def report_markdown(level_id, report):
    lines = [f"# {level_id} 机关核对报告", "",
             f"- 结论：{'通过' if report.get('ok') else '失败'}（{report.get('count', 0)} 处）",
             f"- 时间：{report.get('at', '')}",
             "", "| 落点 | 设计卡 | 结果 | 问题 |", "|---|---|---|---|"]
    for row in report.get("placements") or []:
        lines.append("| %s | %s | %s | %s |" % (
            row.get("id", ""), row.get("needId", ""), "通过" if row.get("ok") else "未过",
            "；".join(row.get("issues") or []) or ""))
    lines += ["", "> 自动核对只判「已进关卡」：在不在、类对不对、位置朝向对不对、参数和初始状态写没写进去。",
              "> 「你实测通过」和整关「人工测试通过」只有你能说。"]
    return "\n".join(lines) + "\n"


def _unreal():
    try:
        import unreal  # type: ignore
        return unreal
    except Exception:
        return None


def _read_actuals(unreal):
    out = []
    try:
        subsys = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        actors = list(subsys.get_all_level_actors()) if subsys else list(unreal.EditorLevelLibrary.get_all_level_actors())
    except Exception:
        actors = list(unreal.EditorLevelLibrary.get_all_level_actors())
    for actor in actors:
        try:
            label = str(actor.get_actor_label() or "")
        except Exception:
            label = ""
        if not label.startswith(LABEL_PREFIX):
            continue
        pid = label[len(LABEL_PREFIX):]
        cls = ""
        try:
            cls = str(actor.get_class().get_path_name())
        except Exception:
            pass
        pos = [0.0, 0.0, 0.0]
        yaw = 0.0
        try:
            loc = actor.get_actor_location()
            pos = [loc.x / 100.0, loc.y / 100.0, loc.z / 100.0]
            yaw = float(actor.get_actor_rotation().yaw)
        except Exception:
            pass
        payload = {}
        fn = getattr(actor, "get_mechanism_placement", None)
        if callable(fn):
            try:
                raw = fn()
                payload = json.loads(raw) if isinstance(raw, (str, bytes)) else (raw or {})
            except Exception:
                payload = {}
        out.append({"id": pid, "label": label, "className": cls, "pos": pos, "yaw": yaw,
                    "initialState": payload.get("initialState", payload.get("initial_state", "")),
                    "params": payload.get("params") or {}})
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description="机关线：真实关卡逐处自动核对")
    parser.add_argument("--level", required=True, help="level.json 路径")
    parser.add_argument("--package", default="")
    parser.add_argument("--out", default="")
    parser.add_argument("--dry-run", action="store_true", help="只读计划（不进引擎）")
    args = parser.parse_args(argv)
    level = Path(args.level)
    pkg_path = Path(args.package) if args.package else level.with_name(level.name.replace("_Level.json", "_构建包.json"))
    package = json.loads(pkg_path.read_text(encoding="utf-8-sig"))
    if args.dry_run:
        actuals_path = level.with_name(level.name.replace("_Level.json", "_机关回读.json"))
        actuals = json.loads(actuals_path.read_text(encoding="utf-8-sig")) if actuals_path.is_file() else []
        print(json.dumps(evaluate(package, actuals), ensure_ascii=False, indent=2))
        return 0
    unreal = _unreal()
    if unreal is None:
        print("只能在 UE 编辑器 Python 环境里跑（或 --dry-run 对离线回读文件核对）", file=sys.stderr)
        return 2
    level_id = str((package.get("levelId") or level.stem.replace("_Level", "")))
    report = evaluate(package, _read_actuals(unreal))
    report["levelId"] = level_id
    out = Path(args.out) if args.out else level.with_name(f"{level_id}_机关核对报告.json")
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    out.with_suffix(".md").write_text(report_markdown(level_id, report), encoding="utf-8")
    print(f"机关核对：{report['status']}（{sum(1 for r in report['placements'] if r['ok'])}/{report['count']}）→ {out}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

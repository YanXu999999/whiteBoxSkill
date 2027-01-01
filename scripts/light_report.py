# -*- coding: utf-8 -*-
"""光源全量校验汇总（只读，离机可跑；TASK-061 批 3）。

输入：
- 构建包（顶层 lights[]，build_package.py 产出）
- 引擎回读报告 <关卡号>_光源报告.json（gen_ue_blockout.py 产出）
- 可选：引擎实测 JSON（verify_full.py 产出，含碰撞射线与壁灯贴墙读数）

产出：光源总数与分类计数（模型 / 点光源 / 碰撞盒）、每盏照射范围（rangeM / attenuation_radius）、
总影响面（水平投影圆并集面积 + 包围盒，算法写进报告）、不挡路 / 不穿墙的实测摘要。
只报当前数量与照射范围，不写建议上限、不写帧率（TASK-061 §6.6，用户 Q2）。
光源报告保持独立文件，不并入白盒总报告（Q3）。

运行：
    python scripts/light_report.py --package <构建包.json> --light-report <光源报告.json> \
        [--verify <全量实测.json>] --out <汇总.json> [--md <汇总.md>]
"""

import argparse
import json
import math
import os
import time

SCHEMA = "level-light-full-report/1"
DEFAULT_GRID_STEP_M = 0.1


def load_json(path):
    with open(path, "r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def to_float(value, default=None):
    if value is None:
        return default
    if isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    cur = ""
    for ch in text:
        if ch.isdigit() or ch in ".-":
            cur += ch
        elif cur:
            break
    try:
        return float(cur)
    except Exception:
        return default


def range_m_from_package(item):
    light = item.get("light") or {}
    value = light.get("rangeM")
    if value is None:
        # 光源报告里把构建包的光参数放在 package.light.rangeM
        pkg = item.get("package") or {}
        value = (pkg.get("light") or {}).get("rangeM")
    return to_float(value)


def attenuation_m_from_report(item):
    point = item.get("pointLight") or {}
    readback = point.get("readback") or {}
    value = to_float(readback.get("attenuation_radius"))
    if value is None:
        return None
    return round(value / 100.0, 3)


def point_location_m(item):
    """引擎回读的点光源水平坐标（m），回退到构建包落点。"""
    point = item.get("pointLight") or {}
    loc = point.get("locationCm")
    if isinstance(loc, (list, tuple)) and len(loc) >= 2:
        return [round(float(loc[0]) / 100.0, 3), round(float(loc[1]) / 100.0, 3),
                round(float(loc[2]) / 100.0, 3)]
    pkg = item.get("package") or {}
    pos = pkg.get("pos") or item.get("pos")
    if isinstance(pos, (list, tuple)) and len(pos) >= 2:
        return [round(float(pos[0]), 3), round(float(pos[1]), 3),
                round(float(pos[2]) if len(pos) > 2 else 0.0, 3)]
    return None


def circle_union_area(centers, step_m=DEFAULT_GRID_STEP_M):
    """水平投影（XY）圆并集面积：格点中心采样（算法口径写进报告）。

    centers: [(x_m, y_m, r_m), ...]
    返回 {unionAreaM2, boundingBoxM, boundingSizeM, gridStepM, gridCells, hitCells, ...}。
    """
    valid = [(float(x), float(y), float(r)) for (x, y, r) in centers if r and r > 0]
    if not valid:
        return {"unionAreaM2": 0.0, "boundingBoxM": None, "boundingSizeM": None,
                "gridStepM": step_m, "gridCells": 0, "hitCells": 0, "circleCount": 0}
    min_x = min(x - r for x, y, r in valid)
    max_x = max(x + r for x, y, r in valid)
    min_y = min(y - r for x, y, r in valid)
    max_y = max(y + r for x, y, r in valid)
    cols = max(1, int(math.ceil((max_x - min_x) / step_m)))
    rows = max(1, int(math.ceil((max_y - min_y) / step_m)))
    hit_cells = 0
    for j in range(rows):
        y = min_y + (j + 0.5) * step_m
        active = []
        for cx, cy, r in valid:
            dy = y - cy
            if abs(dy) <= r:
                active.append((cx, r * r - dy * dy))
        if not active:
            continue
        for i in range(cols):
            x = min_x + (i + 0.5) * step_m
            for cx, remain in active:
                dx = x - cx
                if dx * dx <= remain:
                    hit_cells += 1
                    break
    area = round(hit_cells * step_m * step_m, 3)
    return {
        "unionAreaM2": area,
        "boundingBoxM": [round(min_x, 3), round(min_y, 3), round(max_x, 3), round(max_y, 3)],
        "boundingSizeM": [round(max_x - min_x, 3), round(max_y - min_y, 3)],
        "gridStepM": step_m,
        "gridCells": cols * rows,
        "hitCells": hit_cells,
        "circleCount": len(valid),
    }


FOOTPRINT_ALGORITHM = (
    "水平投影（XY 平面）圆并集：每盏灯以引擎回读点光源的水平坐标 (x, y) 为圆心、"
    "照射范围 rangeM（与 attenuation_radius/100 同口径）为半径画圆；在全部圆的外接矩形内"
    "按 0.1 m 步长取每个格子的中心点，落在任一个圆内（含边界）即计入；并集面积 = 命中格点数 × 格点面积。"
    "边界离散误差约 ±（0.1 m × 并集边界总长的一半）；同时给出并集外接矩形与单圆面积之和（重叠部分重复计入，仅作参照）。"
)


def build_report(package, light_report, verify=None, package_path=None, report_path=None,
                 verify_path=None, grid_step_m=DEFAULT_GRID_STEP_M):
    pkg_lights = package.get("lights") or []
    rep_lights = light_report.get("lights") or []
    by_id = {str(item.get("id")): item for item in rep_lights}
    issues = []
    rows = []
    centers = []
    models = 0
    point_lights = 0
    collision_boxes = 0
    for item in rep_lights:
        label_actor = item.get("modelActor") or {}
        label_point = item.get("pointLight") or {}
        label_box = item.get("collision") or {}
        model_label = label_actor.get("label") or ("LIGHT_" + str(item.get("id") or ""))
        point_label = label_point.get("label") or ("LIGHT_src_" + str(item.get("id") or ""))
        box_label = label_box.get("label")
        if model_label.startswith("LIGHT_") and not model_label.startswith("LIGHT_src_") \
                and not model_label.startswith("LIGHT_col_"):
            models += 1
        if point_label.startswith("LIGHT_src_"):
            point_lights += 1
        if box_label and str(box_label).startswith("LIGHT_col_"):
            collision_boxes += 1
    for item in pkg_lights:
        lid = str(item.get("id") or "")
        rep = by_id.get(lid) or {}
        light = item.get("light") or {}
        range_m = range_m_from_package(item)
        if range_m is None:
            range_m = range_m_from_package({"package": rep})
        att_m = attenuation_m_from_report(rep)
        if range_m is not None and att_m is not None and abs(range_m - att_m) > 0.01:
            issues.append({"id": lid, "code": "RANGE_MISMATCH",
                           "message": "构建包 rangeM=%s 与引擎回读 attenuation_radius=%s m 不一致" % (range_m, att_m)})
        loc = point_location_m(rep)
        if loc is not None and range_m:
            centers.append((loc[0], loc[1], range_m))
        point_readback = (rep.get("pointLight") or {}).get("readback") or {}
        rows.append({
            "id": lid,
            "type": item.get("type"),
            "style": item.get("style"),
            "model": item.get("model"),
            "mount": item.get("mount"),
            "blocks": bool(item.get("blocks")),
            "rot": item.get("rot"),
            "mountHeightM": item.get("mountHeightM"),
            "posM": item.get("pos") or ((rep.get("package") or {}).get("pos")),
            "intensityCd": light.get("intensityCd") or ((rep.get("package") or {}).get("light") or {}).get("intensityCd"),
            "color": light.get("color") or ((rep.get("package") or {}).get("light") or {}).get("color"),
            "rangeM": range_m,
            "attenuationRadiusM": att_m,
            "rangeMatchesEngine": (range_m is not None and att_m is not None and abs(range_m - att_m) <= 0.01),
            "pointLightLocationM": loc,
            "engineReadbackOk": bool(rep.get("ok")),
            "glowMaterial": (rep.get("modelActor") or {}).get("glowMaterial"),
        })
    package_lights = len(pkg_lights)
    generated = light_report.get("generated")
    if generated is not None and int(generated) != package_lights:
        issues.append({"code": "GENERATED_MISMATCH", "id": None,
                       "message": "构建包 %d 盏，引擎生成 %s 盏（packageLights=%s）" % (
                           package_lights, generated, light_report.get("packageLights"))})
    if len(rep_lights) != package_lights:
        issues.append({"code": "READBACK_COUNT_MISMATCH", "id": None,
                       "message": "构建包 %d 盏，回读报告 %d 条" % (package_lights, len(rep_lights))})
    for err in (light_report.get("errors") or []):
        issues.append({"code": "LIGHT_REPORT_ERROR", "id": None, "message": str(err)})
    footprint = circle_union_area(centers, grid_step_m)
    radii = [r for r in (row["rangeM"] for row in rows) if r is not None]
    footprint["algorithm"] = FOOTPRINT_ALGORITHM
    footprint["radiusSumAreaM2"] = round(sum(math.pi * r * r for r in radii), 3)
    footprint["radiusMinM"] = min(radii) if radii else None
    footprint["radiusMaxM"] = max(radii) if radii else None
    report = {
        "schema": SCHEMA,
        "levelId": package.get("levelId") or light_report.get("levelId") or "L",
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime()),
        "sources": {"package": package_path, "lightReport": report_path, "verify": verify_path},
        "counts": {
            "packageLights": package_lights,
            "packageHash": package.get("packageHash") or light_report.get("packageHash"),
            "generated": generated,
            "readbackLights": len(rep_lights),
            "lightTaggedActors": models + point_lights + collision_boxes,
            "models": models,
            "pointLights": point_lights,
            "collisionBoxes": collision_boxes,
        },
        "rangeSummary": {"minM": min(radii) if radii else None, "maxM": max(radii) if radii else None,
                         "count": len(radii)},
        "totalFootprint": footprint,
        "lights": rows,
        "issues": issues,
    }
    if verify is not None:
        report["verify"] = summarize_verify(verify, verify_path)
    return report


def summarize_verify(verify, verify_path=None):
    collisions = verify.get("collision") or []
    coll_pass = [c for c in collisions if c.get("pass")]
    coll_fail = [c for c in collisions if not c.get("pass")]
    wall_checks = []
    for row in (verify.get("lights") or []):
        if row.get("mount") != "wall":
            continue
        model = row.get("modelActor") or {}
        bounds = model.get("bounds") or {}
        bottom = (bounds.get("min") or [None, None, None])[2] if bounds else None
        expected = row.get("expectedLocationCm") or [None, None, None]
        checks = row.get("checks") or {}
        wall_checks.append({
            "id": row.get("id"),
            "model": row.get("model"),
            "bottomZcm": bottom,
            "expectedBottomZcm": expected[2] if len(expected) > 2 else None,
            "faceDeltaCm": model.get("wallFaceDeltaCm"),
            "penetrationCm": model.get("wallPenetrationCm"),
            "wallMountHeight": checks.get("wallMountHeight"),
            "wallTouchesFace": checks.get("wallTouchesFace"),
            "wallNoPenetration": checks.get("wallNoPenetration"),
            "pass": bool(checks.get("wallMountHeight")) and bool(checks.get("wallTouchesFace"))
                    and bool(checks.get("wallNoPenetration")),
        })
    return {
        "source": verify_path,
        "traceAvailable": verify.get("traceAvailable"),
        "errors": verify.get("errors") or [],
        "inventory": verify.get("inventory"),
        "lightsVerified": verify.get("verified"),
        "lightsPassed": verify.get("passed"),
        "lightFails": [{"id": r.get("id"), "checks": r.get("checks")}
                       for r in (verify.get("lights") or []) if not r.get("pass")],
        "noBlocking": {
            "method": "SystemLibrary.line_trace_single 碰撞射线（沿用 TASK-060 verify_lights.py 做法：blocks=true 穿盒命中 LIGHT_col_<id> + 旁侧不命中；壁灯离地 1.0 m 与安装高度射向墙面不命中光源 actor）",
            "total": len(collisions),
            "passed": len(coll_pass),
            "failed": len(coll_fail),
            "fails": coll_fail,
            "checks": collisions,
        },
        "wallMount": {
            "method": "模型 get_actor_bounds(False) 底面高度 vs pos.z+mountHeightM（容差 2.5 cm）；沿 yaw 法线轴贴墙侧极值 vs 墙面得 faceDeltaCm / penetrationCm（容差 1.5 cm）",
            "total": len(wall_checks),
            "passed": len([c for c in wall_checks if c["pass"]]),
            "failed": len([c for c in wall_checks if not c["pass"]]),
            "checks": wall_checks,
        },
    }


def render_markdown(report):
    counts = report["counts"]
    fp = report["totalFootprint"]
    lines = [
        "# %s 光源全量校验报告" % report.get("levelId"),
        "",
        "- 光源：构建包 %s 盏 / 引擎生成 %s / 回读 %d 条" % (
            counts.get("packageLights"), counts.get("generated"), counts.get("readbackLights")),
        "- 分类计数：模型 %d / 点光源 %d / 碰撞盒 %d（带 `LW_GEN_LIGHT` tag 的 actor 共 %d）" % (
            counts.get("models", 0), counts.get("pointLights", 0),
            counts.get("collisionBoxes", 0), counts.get("lightTaggedActors", 0)),
        "- 照射范围：%s–%s m（共 %d 盏）" % (
            report["rangeSummary"].get("minM"), report["rangeSummary"].get("maxM"),
            report["rangeSummary"].get("count", 0)),
        "- 总影响面（水平投影圆并集）：%.3f m²；并集包围盒 %s m；单圆面积之和（重叠重复计）%.3f m²" % (
            fp.get("unionAreaM2") or 0.0, fp.get("boundingBoxM"), fp.get("radiusSumAreaM2") or 0.0),
        "- 算法：%s" % fp.get("algorithm"),
        "",
    ]
    verify = report.get("verify")
    if verify:
        nb = verify["noBlocking"]
        wm = verify["wallMount"]
        lines += [
            "## 不挡路（碰撞射线）",
            "",
            "- 射线 API 可用：%s；检查 %d 条，通过 %d，失败 %d" % (
                verify.get("traceAvailable"), nb["total"], nb["passed"], nb["failed"]),
            "",
            "## 不穿墙（壁灯贴墙）",
            "",
            "- 壁灯 %d 盏：通过 %d，失败 %d" % (wm["total"], wm["passed"], wm["failed"]),
            "",
            "| 灯 | 底面 Z cm | 期望底面 Z cm | faceDeltaCm | penetrationCm | 通过 |",
            "|---|---|---|---|---|---|",
        ]
        for row in wm["checks"]:
            lines.append("| %s | %s | %s | %s | %s | %s |" % (
                row["id"], row["bottomZcm"], row["expectedBottomZcm"], row["faceDeltaCm"],
                row["penetrationCm"], "是" if row["pass"] else "否"))
        lines.append("")
    if report.get("issues"):
        lines += ["## 一致性问题", ""]
        for issue in report["issues"]:
            lines.append("- [%s] %s" % (issue.get("code"), issue.get("message")))
        lines.append("")
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description="光源全量校验只读汇总（数量 / 照射范围 / 总影响面）")
    parser.add_argument("--package", required=True)
    parser.add_argument("--light-report", required=True, dest="light_report")
    parser.add_argument("--verify", default=None)
    parser.add_argument("--out", required=True)
    parser.add_argument("--md", default=None)
    parser.add_argument("--grid-step-m", type=float, default=DEFAULT_GRID_STEP_M, dest="grid_step_m")
    args = parser.parse_args(argv)
    package = load_json(args.package)
    light_report = load_json(args.light_report)
    verify = load_json(args.verify) if args.verify else None
    report = build_report(package, light_report, verify,
                          package_path=os.path.abspath(args.package),
                          report_path=os.path.abspath(args.light_report),
                          verify_path=os.path.abspath(args.verify) if args.verify else None,
                          grid_step_m=args.grid_step_m)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)
    if args.md:
        with open(args.md, "w", encoding="utf-8") as handle:
            handle.write(render_markdown(report))
    return 0 if not report["issues"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

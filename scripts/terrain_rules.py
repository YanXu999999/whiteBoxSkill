#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""地形生成规则：水域读取 / 水域让位 / 瀑布（自动补山与山体让位已退役）。

纯函数实现（只用标准库，不读时间 / 随机数 / 环境），同一份输入必然产出同一份结果。

口径（详见 references/data-model.md §3.7）：
- 地面：不做；空地不铺、不生成任何东西。
- 山体：山体由工作台山体工具直接生成（shape 自带视觉网格 + 碰撞代理），规则侧**不再**补山 /
  选山 / 让位（外圈自动补山与山体让位记录已退役）；水域让位仍只考虑构件。
- 水域只读 waterBodies[]，不推断、不自动创建；「有桥跨过但没有水域标记」只在清单里提示。
- 冲突优先级：构件 > 水域。被压的一方让位，每处产出一条 yield 记录，
  且只写进生成结果，不写回 level.json 的既有字段。
- 瀑布：river / canal 的 path 相邻两点水位差 > 0.5 m 处出一条记录。

用法：
    python terrain_rules.py tests/fixtures/L01_Level.json
    python terrain_rules.py level.json --out terrain_result.json
"""

from __future__ import annotations

import argparse
import copy
import json
import math
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

WATERFALL_DROP = 0.5             # 相邻两点水位差 > 0.5 m 判瀑布
EPS = 1e-9
AREA_EPS = 1e-6

Point = Tuple[float, float]


# --------------------------------------------------------------------------
# 基础数值 / 多边形工具
# --------------------------------------------------------------------------

def _finite_number(value: Any) -> bool:
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(float(value)))


def _signed_area(points: Sequence[Point]) -> float:
    total = 0.0
    n = len(points)
    for i in range(n):
        x1, y1 = points[i]
        x2, y2 = points[(i + 1) % n]
        total += x1 * y2 - x2 * y1
    return total / 2.0


def _polygon_area(polygon: Sequence[Point]) -> float:
    return abs(_signed_area(polygon))


def _cross(ax: float, ay: float, bx: float, by: float) -> float:
    return ax * by - ay * bx


def _ccw(polygon: Sequence[Sequence[float]]) -> List[Point]:
    pts = [(float(p[0]), float(p[1])) for p in polygon]
    if _signed_area(pts) < 0:
        pts.reverse()
    return pts


def _same_pt(a: Sequence[float], b: Sequence[float]) -> bool:
    return abs(a[0] - b[0]) <= EPS and abs(a[1] - b[1]) <= EPS


def _same_pt3(a: Sequence[float], b: Sequence[float]) -> bool:
    return abs(a[0] - b[0]) <= EPS and abs(a[1] - b[1]) <= EPS and abs(a[2] - b[2]) <= EPS


def _valid_polygon(raw: Any) -> Optional[List[Point]]:
    if not isinstance(raw, (list, tuple)) or len(raw) < 3:
        return None
    pts: List[Point] = []
    for p in raw:
        if not isinstance(p, (list, tuple)) or len(p) < 2:
            return None
        if not (_finite_number(p[0]) and _finite_number(p[1])):
            return None
        pts.append((float(p[0]), float(p[1])))
    if _polygon_area(pts) <= AREA_EPS:
        return None
    return _clean_poly(pts)


def _valid_path(raw: Any) -> Optional[List[Tuple[float, float, float]]]:
    if not isinstance(raw, (list, tuple)) or len(raw) < 2:
        return None
    pts: List[Tuple[float, float, float]] = []
    for p in raw:
        if not isinstance(p, (list, tuple)) or len(p) < 3:
            return None
        if not all(_finite_number(v) for v in p[:3]):
            return None
        pts.append((float(p[0]), float(p[1]), float(p[2])))
    return pts


def _dedupe_poly(polygon: Iterable[Point]) -> List[Point]:
    cleaned: List[Point] = []
    for p in polygon:
        if not cleaned or not _same_pt(p, cleaned[-1]):
            cleaned.append(p)
    if len(cleaned) > 1 and _same_pt(cleaned[0], cleaned[-1]):
        cleaned.pop()
    return cleaned


def _clean_poly(polygon: Iterable[Point]) -> List[Point]:
    """去重复点、去共线点（只保留真正的拐点），让差集结果保持干净。"""
    pts = _dedupe_poly(polygon)
    if len(pts) < 3:
        return pts
    changed = True
    while changed and len(pts) >= 3:
        changed = False
        out: List[Point] = []
        n = len(pts)
        for i in range(n):
            a = pts[(i - 1) % n]
            b = pts[i]
            c = pts[(i + 1) % n]
            cr = _cross(b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1])
            if abs(cr) <= 1e-9:
                changed = True
                continue
            out.append(b)
        if len(out) < 3:
            return []
        pts = out
    return pts


def _out_poly(polygon: Sequence[Point]) -> List[List[float]]:
    """输出多边形：去重 / 去共线后按 6 位小数舍入，再对舍入结果过一遍有效性检查（L1）。

    舍入后不足 3 点、顶点重复或面积 <= AREA_EPS 的退化结果返回空数组，由调用方丢弃该条目。
    """
    rounded = [[round(p[0], 6), round(p[1], 6)] for p in _clean_poly(polygon)]
    cleaned = _clean_poly([(p[0], p[1]) for p in rounded])
    if len(cleaned) < 3:
        return []
    if _polygon_area(cleaned) <= AREA_EPS:
        return []
    return [[round(p[0], 6), round(p[1], 6)] for p in cleaned]


def _out_path(path: Sequence[Sequence[float]]) -> List[List[float]]:
    return [[round(p[0], 6), round(p[1], 6), round(p[2], 6)] for p in path]


def _point_in_polygon(x: float, y: float, polygon: Sequence[Point]) -> bool:
    """射线法（奇偶规则），顶点都在多边形上时按边界不算内部。"""
    inside = False
    n = len(polygon)
    j = n - 1
    for i in range(n):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        if (yi > y) != (yj > y):
            x_cross = (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi
            if x < x_cross:
                inside = not inside
        j = i
    return inside


def _on_segment(a: Point, b: Point, c: Point) -> bool:
    return (min(a[0], b[0]) - EPS <= c[0] <= max(a[0], b[0]) + EPS
            and min(a[1], b[1]) - EPS <= c[1] <= max(a[1], b[1]) + EPS)


def _segments_intersect(p: Point, q: Point, r: Point, s: Point) -> bool:
    d1 = _cross(q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1])
    d2 = _cross(q[0] - p[0], q[1] - p[1], s[0] - p[0], s[1] - p[1])
    d3 = _cross(s[0] - r[0], s[1] - r[1], p[0] - r[0], p[1] - r[1])
    d4 = _cross(s[0] - r[0], s[1] - r[1], q[0] - r[0], q[1] - r[1])
    if (((d1 > EPS and d2 < -EPS) or (d1 < -EPS and d2 > EPS))
            and ((d3 > EPS and d4 < -EPS) or (d3 < -EPS and d4 > EPS))):
        return True
    if abs(d1) <= EPS and _on_segment(p, q, r):
        return True
    if abs(d2) <= EPS and _on_segment(p, q, s):
        return True
    if abs(d3) <= EPS and _on_segment(r, s, p):
        return True
    if abs(d4) <= EPS and _on_segment(r, s, q):
        return True
    return False


def _polygons_edges(polygon: Sequence[Point]) -> Iterable[Tuple[Point, Point]]:
    n = len(polygon)
    for i in range(n):
        yield polygon[i], polygon[(i + 1) % n]


def _path_intersects_polygon(path: Sequence[Sequence[float]], polygon: Sequence[Point]) -> bool:
    """折线（忽略 z）与多边形是否相交（点在多边形内或线段与边相交）。"""
    if not path or not polygon:
        return False
    for p in path:
        if _point_in_polygon(float(p[0]), float(p[1]), polygon):
            return True
    for i in range(len(path) - 1):
        p = (float(path[i][0]), float(path[i][1]))
        q = (float(path[i + 1][0]), float(path[i + 1][1]))
        for a, b in _polygons_edges(polygon):
            if _segments_intersect(p, q, a, b):
                return True
    return False


# --------------------------------------------------------------------------
# 凸多边形裁剪 / 差集（纯标准库）
# --------------------------------------------------------------------------

def _clip_halfplane(poly: Sequence[Point], a: Point, b: Point, keep_left: bool = True) -> List[Point]:
    """Sutherland-Hodgman 半平面裁剪：保留有向边 a→b 的左侧（keep_left）或右侧。"""
    if len(poly) < 3:
        return []
    dx, dy = b[0] - a[0], b[1] - a[1]

    def side(p: Point) -> float:
        value = _cross(dx, dy, p[0] - a[0], p[1] - a[1])
        return value if keep_left else -value

    out: List[Point] = []
    n = len(poly)
    for i in range(n):
        p = poly[i]
        q = poly[(i + 1) % n]
        sp = side(p)
        sq = side(q)
        pin = sp >= -EPS
        qin = sq >= -EPS
        if pin:
            out.append(p)
        if pin != qin:
            denom = sp - sq
            if abs(denom) > EPS:
                t = sp / denom
                out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return _clean_poly(out)


def _is_convex_ccw(polygon: Sequence[Point]) -> bool:
    n = len(polygon)
    if n < 3:
        return False
    sign = 0
    for i in range(n):
        a = polygon[i]
        b = polygon[(i + 1) % n]
        c = polygon[(i + 2) % n]
        cr = _cross(b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1])
        if abs(cr) <= EPS:
            continue
        s = 1 if cr > 0 else -1
        if sign == 0:
            sign = s
        elif sign != s:
            return False
    return sign != 0 or _polygon_area(polygon) > AREA_EPS


def _point_in_triangle(p: Point, a: Point, b: Point, c: Point) -> bool:
    d1 = _cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1])
    d2 = _cross(c[0] - b[0], c[1] - b[1], p[0] - b[0], p[1] - b[1])
    d3 = _cross(a[0] - c[0], a[1] - c[1], p[0] - c[0], p[1] - c[1])
    has_neg = d1 < -EPS or d2 < -EPS or d3 < -EPS
    has_pos = d1 > EPS or d2 > EPS or d3 > EPS
    return not (has_neg and has_pos)


def _convex_pieces(polygon: Sequence[Sequence[float]]) -> List[List[Point]]:
    pts = _clean_poly(_ccw(polygon))
    if len(pts) < 3 or _polygon_area(pts) <= AREA_EPS:
        return []
    if _is_convex_ccw(pts):
        return [pts]
    # 耳切法三角剖分
    work = list(pts)
    triangles: List[List[Point]] = []
    guard = 0
    limit = len(work) * len(work) + 32
    while len(work) > 3 and guard < limit:
        guard += 1
        ear_found = False
        n = len(work)
        for i in range(n):
            a = work[(i - 1) % n]
            b = work[i]
            c = work[(i + 1) % n]
            cr = _cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1])
            if cr <= EPS:
                continue
            bad = False
            for j, p in enumerate(work):
                if j in ((i - 1) % n, i, (i + 1) % n):
                    continue
                if _same_pt(p, a) or _same_pt(p, b) or _same_pt(p, c):
                    continue
                if _point_in_triangle(p, a, b, c):
                    bad = True
                    break
            if bad:
                continue
            triangles.append([a, b, c])
            work.pop(i)
            ear_found = True
            break
        if not ear_found:
            break
    if len(work) == 3:
        triangles.append(work)
    elif len(work) > 3:
        # 兜底扇形（自交 / 退化多边形不该走到这里）
        for i in range(1, len(work) - 1):
            triangles.append([work[0], work[i], work[i + 1]])
    return [t for t in triangles if _polygon_area(t) > AREA_EPS]


def _intersect_convex(subject: List[Point], clip: List[Point]) -> List[Point]:
    out = subject
    n = len(clip)
    for i in range(n):
        out = _clip_halfplane(out, clip[i], clip[(i + 1) % n], keep_left=True)
        if len(out) < 3:
            return []
    return out


def intersection_area(a: Sequence[Sequence[float]], b: Sequence[Sequence[float]]) -> float:
    """两个简单多边形（可非凸）的相交面积（精确分解，不丢非凸部分）。"""
    pa = _convex_pieces(a)
    pb = _convex_pieces(b)
    total = 0.0
    for ta in pa:
        for tb in pb:
            inter = _intersect_convex(ta, tb)
            if len(inter) >= 3:
                total += _polygon_area(inter)
    return total


def _diff_convex(subject: List[Point], clip: List[Point]) -> List[List[Point]]:
    """凸多边形 subject 减去凸多边形 clip 的精确分解（输出若干互不重叠的凸多边形）。"""
    out: List[List[Point]] = []
    remaining = subject
    n = len(clip)
    for i in range(n):
        a = clip[i]
        b = clip[(i + 1) % n]
        outside = _clip_halfplane(remaining, a, b, keep_left=False)
        if len(outside) >= 3 and _polygon_area(outside) > AREA_EPS:
            out.append(outside)
        remaining = _clip_halfplane(remaining, a, b, keep_left=True)
        if len(remaining) < 3 or _polygon_area(remaining) <= AREA_EPS:
            remaining = []
            break
    return out


def polygon_difference(subject: Sequence[Sequence[float]],
                       subtractor: Sequence[Sequence[float]]) -> List[List[Point]]:
    """subject 减去 subtractor：返回差集分解后的凸多边形列表（面积 > AREA_EPS）。"""
    sub_pieces = _convex_pieces(subject)
    clip_pieces = _convex_pieces(subtractor)
    if not sub_pieces or not clip_pieces:
        return [[_ccw(subject)]] if _polygon_area(_ccw(subject)) > AREA_EPS and not clip_pieces else []
    result = list(sub_pieces)
    for clip in clip_pieces:
        nxt: List[List[Point]] = []
        for piece in result:
            nxt.extend(_diff_convex(piece, clip))
        result = nxt
    return [p for p in result if _polygon_area(p) > AREA_EPS]


def subtract_polygon(pieces: Sequence[Sequence[Point]],
                     subtractor: Sequence[Sequence[float]]) -> List[List[Point]]:
    out: List[List[Point]] = []
    for piece in pieces:
        out.extend(polygon_difference(piece, subtractor))
    return out


# --------------------------------------------------------------------------
# 文档读取（只读；不改动传入的 doc）
# --------------------------------------------------------------------------

def _terrain_dict(doc: Dict[str, Any]) -> Dict[str, Any]:
    terrain = doc.get("terrain")
    return terrain if isinstance(terrain, dict) else {}


def _shape_aabb(shape: Dict[str, Any]) -> Optional[Tuple[float, float, float, float, float, float]]:
    aabb = shape.get("aabb")
    if not (isinstance(aabb, (list, tuple)) and len(aabb) >= 6
            and all(_finite_number(v) for v in aabb[:6])):
        return None
    x0, x1, y0, y1, z0, z1 = (float(v) for v in aabb[:6])
    if x1 < x0:
        x0, x1 = x1, x0
    if y1 < y0:
        y0, y1 = y1, y0
    if z1 < z0:
        z0, z1 = z1, z0
    if x1 - x0 <= AREA_EPS or y1 - y0 <= AREA_EPS:
        return None
    return x0, x1, y0, y1, z0, z1


def shape_footprints(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    """构件水平投影（非 cut / 非 mountain；按 shape.aabb 的 XY），保持 shapes 原有顺序。

    山不算构件（TASK-058 §6-5）：山不参与场景边界、不让位、不压别的山。
    """
    birdseye = doc.get("birdseye") if isinstance(doc.get("birdseye"), dict) else {}
    shapes = birdseye.get("shapes") if isinstance(birdseye.get("shapes"), list) else []
    out: List[Dict[str, Any]] = []
    for shape in shapes:
        if not isinstance(shape, dict):
            continue
        if shape.get("kind") in ("cut", "mountain"):
            continue
        box = _shape_aabb(shape)
        if box is None:
            continue
        x0, x1, y0, y1, _z0, _z1 = box
        out.append({
            "id": str(shape.get("id") or ""),
            "kind": str(shape.get("kind") or ""),
            "bounds": (x0, x1, y0, y1),
            "polygon": [(x0, y0), (x1, y0), (x1, y1), (x0, y1)],
        })
    return out


def raw_water_bodies(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    """只读 waterBodies[]（原样深拷贝；不推断、不自动创建）。"""
    raw = doc.get("waterBodies")
    if not isinstance(raw, list):
        return []
    return [copy.deepcopy(entry) for entry in raw if isinstance(entry, dict)]


# --------------------------------------------------------------------------
# 清单 / 水域提示
# --------------------------------------------------------------------------

def suspected_water_hints(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    """「有桥跨过但没有水域标记」：只出提示，不生成水（§7-4）。"""
    water = raw_water_bodies(doc)
    hints: List[Dict[str, Any]] = []
    for fp in shape_footprints(doc):
        if fp["kind"] != "bridge":
            continue
        box = fp["bounds"]
        rect = [(box[0], box[2]), (box[1], box[2]), (box[1], box[3]), (box[0], box[3])]
        covered = False
        for body in water:
            kind = body.get("kind")
            if kind in ("pool", "sea"):
                poly = _valid_polygon(body.get("polygon"))
                if poly and intersection_area(rect, poly) > AREA_EPS:
                    covered = True
                    break
            elif kind in ("river", "canal"):
                path = _valid_path(body.get("path"))
                if path and _path_intersects_polygon(path, rect):
                    covered = True
                    break
        if not covered:
            hints.append({
                "shapeId": fp["id"],
                "kind": "bridge",
                "bounds": [round(box[0], 6), round(box[1], 6), round(box[2], 6), round(box[3], 6)],
                "note": "有桥跨过但没有水域标记：只提示，不生成水（水只读 waterBodies[]）",
            })
    return hints


def build_checklist(doc: Dict[str, Any]) -> Dict[str, Any]:
    """生成前的清单数据：疑似水域提示 + 已有让位记录（自动补山候选已退役）。"""
    existing_yields: List[Any] = []
    yields_raw = _terrain_dict(doc).get("yields")
    if isinstance(yields_raw, list):
        existing_yields = copy.deepcopy(yields_raw)
    return {
        "waterHints": suspected_water_hints(doc),
        "yields": existing_yields,
    }


# --------------------------------------------------------------------------
# 水域让位 / 瀑布
# --------------------------------------------------------------------------

def _segment_rect_interval(p0: Sequence[float], p1: Sequence[float],
                           xmin: float, xmax: float, ymin: float, ymax: float
                           ) -> Optional[Tuple[float, float]]:
    """Liang-Barsky：线段 p0→p1 落在轴对齐矩形内的参数区间 [t0, t1]（无正长度返回 None）。"""
    x0, y0 = float(p0[0]), float(p0[1])
    dx = float(p1[0]) - x0
    dy = float(p1[1]) - y0
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, x0 - xmin), (dx, xmax - x0), (-dy, y0 - ymin), (dy, ymax - y0)):
        if abs(p) <= EPS:
            if q < -EPS:
                return None
            continue
        r = q / p
        if p < 0:
            if r > t1 + EPS:
                return None
            if r > t0:
                t0 = r
        else:
            if r < t0 - EPS:
                return None
            if r < t1:
                t1 = r
    if t1 - t0 <= EPS:
        return None
    return max(0.0, t0), min(1.0, t1)


def _merge_intervals(intervals: Sequence[Tuple[float, float]]) -> List[Tuple[float, float]]:
    if not intervals:
        return []
    ordered = sorted(intervals)
    merged = [ordered[0]]
    for a, b in ordered[1:]:
        last_a, last_b = merged[-1]
        if a <= last_b + EPS:
            merged[-1] = (last_a, max(last_b, b))
        else:
            merged.append((a, b))
    return merged


def _complement_intervals(intervals: Sequence[Tuple[float, float]]) -> List[Tuple[float, float]]:
    out: List[Tuple[float, float]] = []
    cursor = 0.0
    for a, b in intervals:
        if a - cursor > EPS:
            out.append((cursor, a))
        cursor = max(cursor, b)
    if 1.0 - cursor > EPS:
        out.append((cursor, 1.0))
    return out


def _interp3(p0: Sequence[float], p1: Sequence[float], t: float) -> Tuple[float, float, float]:
    return (p0[0] + (p1[0] - p0[0]) * t,
            p0[1] + (p1[1] - p0[1]) * t,
            p0[2] + (p1[2] - p0[2]) * t)


def _path_length(path: Sequence[Sequence[float]]) -> float:
    total = 0.0
    for i in range(len(path) - 1):
        total += math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1])
    return total


def split_path_by_rects(path: Sequence[Sequence[float]],
                        rects: Sequence[Tuple[str, Tuple[float, float, float, float]]]
                        ) -> Tuple[List[List[Tuple[float, float, float]]], Dict[str, float]]:
    """河 / 渠折线被构件矩形压住后挖掉被压段：返回（剩余折线段列表，每个构件移除的段长）。"""
    removed: Dict[str, float] = {}
    pieces: List[List[Tuple[float, float, float]]] = []
    current: List[Tuple[float, float, float]] = []

    def add_point(point: Tuple[float, float, float]) -> None:
        if not current or not _same_pt3(current[-1], point):
            current.append(point)

    def flush() -> None:
        nonlocal current
        if len(current) >= 2 and _path_length(current) > EPS:
            pieces.append(current)
        current = []

    for i in range(len(path) - 1):
        p0 = path[i]
        p1 = path[i + 1]
        seg_len = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        intervals: List[Tuple[float, float]] = []
        for shape_id, (xmin, xmax, ymin, ymax) in rects:
            iv = _segment_rect_interval(p0, p1, xmin, xmax, ymin, ymax)
            if iv is None:
                continue
            intervals.append(iv)
            removed[shape_id] = removed.get(shape_id, 0.0) + (iv[1] - iv[0]) * seg_len
        outside = _complement_intervals(_merge_intervals(intervals))
        if not outside:
            flush()
            continue
        for a, b in outside:
            pa = _interp3(p0, p1, a)
            pb = _interp3(p0, p1, b)
            if a <= EPS and current and _same_pt3(current[-1], pa):
                add_point(pb)
            else:
                flush()
                current = [pa, pb]
        if outside[-1][1] < 1.0 - EPS:
            flush()
    flush()

    cleaned: List[List[Tuple[float, float, float]]] = []
    for piece in pieces:
        deduped = [piece[0]]
        for p in piece[1:]:
            if not _same_pt3(deduped[-1], p):
                deduped.append(p)
        if len(deduped) >= 2 and _path_length(deduped) > EPS:
            cleaned.append(deduped)
    return cleaned, removed


def water_geometry_and_yields(water_bodies: Sequence[Dict[str, Any]],
                              footprints: Sequence[Dict[str, Any]]
                              ) -> Tuple[Dict[str, Dict[str, Any]], List[Dict[str, Any]]]:
    """水域让位于构件（构件 > 水域）：池 / 海挖掉被压部分，河 / 渠截断分段。"""
    geometry: Dict[str, Dict[str, Any]] = {}
    yields: List[Dict[str, Any]] = []
    for body in water_bodies:
        if not isinstance(body, dict):
            continue
        wid = str(body.get("id") or "")
        kind = body.get("kind")
        if kind in ("pool", "sea"):
            polygon = _valid_polygon(body.get("polygon"))
            level = body.get("level")
            if not polygon or not _finite_number(level):
                continue
            pieces: List[List[Point]] = [polygon]
            for fp in footprints:
                if not pieces:
                    break
                overlap = sum(intersection_area(piece, fp["polygon"]) for piece in pieces)
                if overlap <= AREA_EPS:
                    continue
                yields.append({
                    "waterBodyId": wid,
                    "byShapeId": fp["id"],
                    "yieldedArea": round(overlap, 6),
                    "note": f"水域 {wid} 让位于构件 {fp['id']}：挖掉被压部分",
                })
                pieces = subtract_polygon(pieces, fp["polygon"])
            geometry[wid] = {
                "kind": kind,
                "polygons": [_out_poly(p) for p in pieces if _polygon_area(p) > AREA_EPS],
            }
        elif kind in ("river", "canal"):
            path = _valid_path(body.get("path"))
            raw_width = body.get("width")
            if not path or not _finite_number(raw_width) or float(raw_width) <= 0:
                continue
            rects = [(fp["id"], fp["bounds"]) for fp in footprints]
            paths, removed = split_path_by_rects(path, rects)
            width = float(raw_width)
            for fp in footprints:
                removed_len = removed.get(fp["id"], 0.0)
                if removed_len <= EPS:
                    continue
                yields.append({
                    "waterBodyId": wid,
                    "byShapeId": fp["id"],
                    "yieldedArea": round(removed_len * width, 6),
                    "note": (f"水域 {wid} 被构件 {fp['id']} 压住：河被截断为 {len(paths)} 段"
                             f"（移除段长 {round(removed_len, 6)} m）"),
                })
            geometry[wid] = {
                "kind": kind,
                "paths": [_out_path(p) for p in paths],
            }
    return geometry, yields


def compute_waterfalls(water_bodies: Sequence[Dict[str, Any]],
                       geometry: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    """瀑布：river / canal 有效 path 相邻两点水位差 > 0.5 m（§6-5 / §7-5 重算）。"""

    def half_away_3(value: float) -> float:
        """TASK-063：落点保留 3 位小数，四舍五入 / half away from zero（与 JS 副本逐位一致，不用 round()）。"""
        scaled = float(value) * 1000.0
        rounded = math.ceil(scaled - 0.5) if scaled < 0 else math.floor(scaled + 0.5)
        out = rounded / 1000.0
        return 0.0 if out == 0 else out

    falls: List[Dict[str, Any]] = []
    for body in water_bodies:
        if not isinstance(body, dict):
            continue
        wid = str(body.get("id") or "")
        if body.get("kind") not in ("river", "canal"):
            continue
        entry = geometry.get(wid)
        if not entry:
            continue
        width = float(body.get("width")) if (_finite_number(body.get("width"))
                                              and float(body.get("width")) > 0) else 0.0
        for path in entry.get("paths", []):
            for i in range(len(path) - 1):
                diff = abs(float(path[i][2]) - float(path[i + 1][2]))
                if diff > WATERFALL_DROP + EPS:
                    falls.append({
                        "waterBodyId": wid,
                        "atPoint": i,
                        "drop": round(diff, 6),
                        "width": round(width, 6),
                        "point": [
                            half_away_3((float(path[i][0]) + float(path[i + 1][0])) / 2.0),
                            half_away_3((float(path[i][1]) + float(path[i + 1][1])) / 2.0),
                        ],
                    })
    return falls


# --------------------------------------------------------------------------
# 生成（水域 / 瀑布；山体生成已退役）
# --------------------------------------------------------------------------

def generate(doc: Dict[str, Any], checklist: Dict[str, Any]) -> Dict[str, Any]:
    """以清单为输入生成地形结果（纯函数：不修改 doc；不写回 level.json）。

    自动补山 / 山体让位已退役：只返回水域与瀑布（waterBodies / waterGeometry / waterfalls）、
    水域让位记录 terrain.yields、清单里的 waterHints 与原有 yields 记录。
    """
    if not isinstance(checklist, dict) or not isinstance(checklist.get("waterHints"), list):
        raise ValueError("generate(doc, checklist) 需要 build_checklist(doc) 产出的清单作为输入")

    footprints = shape_footprints(doc)
    water_bodies = raw_water_bodies(doc)
    geometry, water_yields = water_geometry_and_yields(water_bodies, footprints)
    yields: List[Dict[str, Any]] = copy.deepcopy(checklist.get("yields") or [])
    yields.extend(water_yields)

    return {
        "terrain": {"yields": yields},
        "waterBodies": water_bodies,
        "waterGeometry": geometry,
        "waterfalls": compute_waterfalls(water_bodies, geometry),
        "hints": copy.deepcopy(checklist.get("waterHints") or []),
    }


def run(doc: Dict[str, Any]) -> Dict[str, Any]:
    """清单 → 生成：主入口（CLI 用）。"""
    checklist = build_checklist(doc)
    return generate(doc, checklist)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="地形生成规则：水域 / 瀑布 / 水域让位（自动补山已退役；只出结果，不写 level.json）")
    parser.add_argument("level", help="level.json 路径")
    parser.add_argument("--out", help="把结果 JSON 写到文件（缺省打印到 stdout）")
    parser.add_argument("--checklist", action="store_true",
                        help="只输出 build_checklist(doc) 的清单 JSON（只读，不生成）")
    args = parser.parse_args(argv)
    with open(args.level, "r", encoding="utf-8-sig") as fh:
        doc = json.load(fh)
    result = build_checklist(doc) if args.checklist else run(doc)
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())

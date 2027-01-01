# -*- coding: utf-8 -*-
"""地形（山 / 水 / 瀑布）引擎侧期望值（TASK-066 批 2b-2）。

唯一真值：把构建包水域集合（waterBodies / waterGeometry / waterfalls）换算成
引擎侧 actor 的期望（标签 / 文件夹 / 位置 / 属性 / 颜色），生成与冒烟都从这里取，
禁止各自再实现一套。纯 Python，**不 import unreal**；只依赖标准库 + terrain_rules
（取 WATERFALL_DROP / EPS，与规则同阈值）。

山体（3c 起）不再是地形类 actor：山体几何走构建包 primitives[]（mesh + collision），
由 gen_ue_blockout 的网格路径生成（可见网格 NoCollision + 隐形 BlockAll 代理）。

口径见 tasks/TASK-066 §6 与 references/blockout-ue.md §12。
"""

from __future__ import annotations

import json
import math
import os
from typing import Any, Dict, List, Optional, Sequence, Tuple

import terrain_rules

TERRAIN_TAG = "LW_GEN_TERRAIN"
CLS_WATER = "WBTerrainWater"
CLS_WATERFALL = "WBTerrainWaterfall"
FOLDER_WATER = "WB/TERRAIN/WATER"
FOLDER_FALL = "WB/TERRAIN/FALL"

WATER_HEX = "#3d6f9e"
WATERFALL_HEX = "#2f5d8a"
FALL_OFFSET_CM = 2.0
FALL_MATCH_TOL_M = 1e-3
SEG_LEN_EPS_M = 1e-6
DROP_SELFCHECK_TOL_M = 1e-4


# --------------------------------------------------------------------------
# 数值 / 颜色
# --------------------------------------------------------------------------

def _is_finite(value: Any) -> bool:
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(float(value)))


def hex_to_linear(hex_str: Any) -> Tuple[float, float, float]:
    """#rrggbb（sRGB）→ 线性 (r, g, b)；格式不对抛 ValueError。"""
    text = str(hex_str or "").strip()
    if text.startswith("#"):
        text = text[1:]
    if len(text) != 6:
        raise ValueError("颜色不是 #rrggbb：%r" % (hex_str,))
    try:
        channels = [int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    except ValueError:
        raise ValueError("颜色不是 #rrggbb：%r" % (hex_str,))
    out = []
    for c in channels:
        if c <= 0.04045:
            out.append(c / 12.92)
        else:
            out.append(((c + 0.055) / 1.055) ** 2.4)
    return (out[0], out[1], out[2])


def _valid_polygon_points(raw: Any) -> Optional[List[Tuple[float, float]]]:
    if not isinstance(raw, (list, tuple)) or len(raw) < 3:
        return None
    pts: List[Tuple[float, float]] = []
    for p in raw:
        if not isinstance(p, (list, tuple)) or len(p) < 2:
            return None
        if not (_is_finite(p[0]) and _is_finite(p[1])):
            return None
        pts.append((float(p[0]), float(p[1])))
    return pts


def _valid_path_points(raw: Any) -> Optional[List[Tuple[float, float, float]]]:
    if not isinstance(raw, (list, tuple)) or len(raw) < 2:
        return None
    pts: List[Tuple[float, float, float]] = []
    for p in raw:
        if not isinstance(p, (list, tuple)) or len(p) < 3:
            return None
        if not (_is_finite(p[0]) and _is_finite(p[1]) and _is_finite(p[2])):
            return None
        pts.append((float(p[0]), float(p[1]), float(p[2])))
    return pts


# --------------------------------------------------------------------------
# 读取构建包水域集合
# --------------------------------------------------------------------------

def _package_list(raw: Dict[str, Any], key: str) -> List[Dict[str, Any]]:
    if key not in raw:
        return []
    value = raw.get(key)
    if not isinstance(value, list) or any(not isinstance(item, dict) for item in value):
        raise ValueError("构建包 %s 必须是对象数组" % key)
    return value


def load_terrain(level_doc: Any) -> Optional[Dict[str, Any]]:
    """按 level_doc["_path"] 重开构建包，取地形四集合（+ legend）。

    level_doc 不是构建包来源（level.json）→ 返回 None（地形段整段跳过）。
    四集合类型不合法 → 抛 ValueError（不静默输出缺地形的包）。
    """
    if not isinstance(level_doc, dict) or level_doc.get("_source") != "package":
        return None
    path = level_doc.get("_path") or ""
    if not path or not os.path.exists(path):
        raise ValueError("构建包路径不存在，无法读取地形：%s" % path)
    with open(path, "r", encoding="utf-8-sig") as handle:
        raw = json.load(handle)
    if not isinstance(raw, dict):
        raise ValueError("构建包根不是对象：%s" % path)

    water_bodies = _package_list(raw, "waterBodies")
    waterfalls = _package_list(raw, "waterfalls")

    if "waterGeometry" not in raw:
        geometry: Dict[str, Any] = {}
    else:
        geometry_raw = raw.get("waterGeometry")
        if not isinstance(geometry_raw, dict) or any(not isinstance(v, dict) for v in geometry_raw.values()):
            raise ValueError("构建包 waterGeometry 必须是对象，且每个值是对象")
        geometry = geometry_raw

    legend = raw.get("legend") if isinstance(raw.get("legend"), dict) else {}
    return {
        "waterBodies": water_bodies,
        "waterGeometry": geometry,
        "waterfalls": waterfalls,
        "legend": legend,
    }


# --------------------------------------------------------------------------
# 河面落差段中点改写 / 瀑布定位（§6.4 / §6.5）
# --------------------------------------------------------------------------

def rewrite_river_path(path: Sequence[Sequence[float]]) -> List[List[float]]:
    """河面折线落差段中点改写：插入 (mx, my, z_i) + (mx, my, z_{i+1})，纯垂直段原样。"""
    points = [[float(p[0]), float(p[1]), float(p[2])] for p in (path or [])]
    if len(points) < 2:
        return points
    out: List[List[float]] = []
    for i in range(len(points) - 1):
        a = points[i]
        b = points[i + 1]
        out.append(list(a))
        dz = abs(a[2] - b[2])
        len2d = math.hypot(b[0] - a[0], b[1] - a[1])
        if dz > terrain_rules.WATERFALL_DROP + terrain_rules.EPS and len2d > SEG_LEN_EPS_M:
            mx = (a[0] + b[0]) / 2.0
            my = (a[1] + b[1]) / 2.0
            out.append([mx, my, a[2]])
            out.append([mx, my, b[2]])
    out.append(list(points[-1]))
    return out


def _unit_2d(dx: float, dy: float) -> Optional[Tuple[float, float]]:
    length = math.hypot(dx, dy)
    if length <= SEG_LEN_EPS_M:
        return None
    return (dx / length, dy / length)


def _fall_direction(paths: Sequence[Sequence[Sequence[float]]], path_index: int,
                    seg_index: int) -> Tuple[float, float]:
    """瀑布朝向：斜落差取段方向；纯垂直按「紧邻上一段 → 紧邻下一段 → (1,0,0)」。"""
    path = paths[path_index]
    up = path[seg_index]
    down = path[seg_index + 1]
    unit = _unit_2d(float(down[0]) - float(up[0]), float(down[1]) - float(up[1]))
    if unit is not None:
        return unit
    if seg_index > 0:
        prev_up = path[seg_index - 1]
        prev_down = path[seg_index]
        unit = _unit_2d(float(prev_down[0]) - float(prev_up[0]),
                        float(prev_down[1]) - float(prev_up[1]))
        if unit is not None:
            return unit
    if seg_index + 1 < len(path) - 1:
        next_up = path[seg_index + 1]
        next_down = path[seg_index + 2]
        unit = _unit_2d(float(next_down[0]) - float(next_up[0]),
                        float(next_down[1]) - float(next_up[1]))
        if unit is not None:
            return unit
    return (1.0, 0.0)


def locate_drop(paths: Sequence[Sequence[Sequence[float]]], point: Sequence[float]) -> Optional[Dict[str, Any]]:
    """在**改写前**的 paths 里找 x / y 中点与 point 相差 ≤ 1e-3 m 的第一段。找不到返回 None。"""
    if not isinstance(paths, (list, tuple)):
        return None
    if not isinstance(point, (list, tuple)) or len(point) < 2:
        return None
    if not (_is_finite(point[0]) and _is_finite(point[1])):
        return None
    px, py = float(point[0]), float(point[1])
    for path_index, path in enumerate(paths):
        if not isinstance(path, (list, tuple)) or len(path) < 2:
            continue
        for seg_index in range(len(path) - 1):
            up = path[seg_index]
            down = path[seg_index + 1]
            if not isinstance(up, (list, tuple)) or not isinstance(down, (list, tuple)):
                continue
            if len(up) < 3 or len(down) < 3:
                continue
            if not all(_is_finite(v) for v in (up[0], up[1], up[2], down[0], down[1], down[2])):
                continue
            mx = (float(up[0]) + float(down[0])) / 2.0
            my = (float(up[1]) + float(down[1])) / 2.0
            if abs(mx - px) <= FALL_MATCH_TOL_M and abs(my - py) <= FALL_MATCH_TOL_M:
                direction = _fall_direction(paths, path_index, seg_index)
                return {
                    "pathIndex": path_index,
                    "segIndex": seg_index,
                    "up": [float(up[0]), float(up[1]), float(up[2])],
                    "down": [float(down[0]), float(down[1]), float(down[2])],
                    "zUp": float(up[2]),
                    "zDown": float(down[2]),
                    "direction": [direction[0], direction[1]],
                }
    return None


# --------------------------------------------------------------------------
# 期望 specs
# --------------------------------------------------------------------------

def water_specs(terrain: Optional[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, str]]]:
    specs: List[Dict[str, Any]] = []
    problems: List[Dict[str, str]] = []
    terrain = terrain if isinstance(terrain, dict) else {}
    geometry = terrain.get("waterGeometry") if isinstance(terrain.get("waterGeometry"), dict) else {}
    tint = list(hex_to_linear(WATER_HEX))
    seen = set()
    for body in terrain.get("waterBodies") or []:
        if not isinstance(body, dict):
            problems.append({"label": "TERRAIN_WATER_", "reason": "水域条目不是对象"})
            continue
        wid = str(body.get("id") or "")
        if wid in seen:
            problems.append({"label": "TERRAIN_WATER_%s" % wid,
                             "reason": "waterBodies 里 id 重复，只用第一条"})
            continue
        seen.add(wid)
        geo = geometry.get(wid)
        if not isinstance(geo, dict):
            # 规则跳过的非法水域 / 被构件整块吃掉：不生成，也不算问题（§6.3）
            continue
        kind = str(body.get("kind") or "")
        if kind in ("pool", "sea"):
            level = body.get("level")
            if not _is_finite(level):
                problems.append({"label": "TERRAIN_WATER_%s" % wid, "reason": "池 / 海缺合法 level"})
                continue
            polygons = geo.get("polygons")
            if polygons is None:
                polygons = []
            if not isinstance(polygons, list):
                problems.append({"label": "TERRAIN_WATER_%s" % wid,
                                 "reason": "waterGeometry 的 polygons 不是数组"})
                continue
            for index, raw in enumerate(polygons, start=1):
                label = "TERRAIN_WATER_%s_%d" % (wid, index)
                pts = _valid_polygon_points(raw)
                if pts is None:
                    problems.append({"label": label, "reason": "多边形点数 < 3 或坐标不合法"})
                    continue
                specs.append({
                    "label": label,
                    "cls": CLS_WATER,
                    "folder": FOLDER_WATER,
                    "location_cm": [0.0, 0.0, 0.0],
                    "props": {
                        "Footprint": [[p[0] * 100.0, p[1] * 100.0, 0.0] for p in pts],
                        "LevelZ": float(level) * 100.0,
                        "bIsLinear": False,
                    },
                    "tint_linear": list(tint),
                })
        elif kind in ("river", "canal"):
            width = body.get("width")
            if not _is_finite(width) or float(width) <= 0:
                problems.append({"label": "TERRAIN_WATER_%s" % wid, "reason": "河 / 渠缺合法 width"})
                continue
            paths = geo.get("paths")
            if paths is None:
                paths = []
            if not isinstance(paths, list):
                problems.append({"label": "TERRAIN_WATER_%s" % wid,
                                 "reason": "waterGeometry 的 paths 不是数组"})
                continue
            for index, raw in enumerate(paths, start=1):
                label = "TERRAIN_WATER_%s_%d" % (wid, index)
                pts = _valid_path_points(raw)
                if pts is None:
                    problems.append({"label": label, "reason": "折线点数 < 2 或坐标不合法"})
                    continue
                rewritten = rewrite_river_path(pts)
                specs.append({
                    "label": label,
                    "cls": CLS_WATER,
                    "folder": FOLDER_WATER,
                    "location_cm": [0.0, 0.0, 0.0],
                    "props": {
                        "Footprint": [[p[0] * 100.0, p[1] * 100.0, p[2] * 100.0] for p in rewritten],
                        "Width": float(width) * 100.0,
                        "bIsLinear": True,
                    },
                    "tint_linear": list(tint),
                })
        else:
            problems.append({"label": "TERRAIN_WATER_%s" % wid, "reason": "未知水域 kind：%r" % kind})
    for wid in sorted(k for k in geometry.keys() if k not in seen):
        problems.append({"label": "TERRAIN_WATER_%s" % wid,
                         "reason": "waterGeometry 里有该 id，但 waterBodies 里找不到对应记录"})
    return specs, problems


def waterfall_specs(terrain: Optional[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, str]]]:
    specs: List[Dict[str, Any]] = []
    problems: List[Dict[str, str]] = []
    terrain = terrain if isinstance(terrain, dict) else {}
    geometry = terrain.get("waterGeometry") if isinstance(terrain.get("waterGeometry"), dict) else {}
    tint = list(hex_to_linear(WATERFALL_HEX))
    counters: Dict[str, int] = {}
    for item in terrain.get("waterfalls") or []:
        if not isinstance(item, dict):
            problems.append({"label": "TERRAIN_FALL_", "reason": "瀑布条目不是对象"})
            continue
        wid = str(item.get("waterBodyId") or "")
        counters[wid] = counters.get(wid, 0) + 1
        label = "TERRAIN_FALL_%s_%d" % (wid, counters[wid])
        geo = geometry.get(wid)
        if not isinstance(geo, dict):
            problems.append({"label": label, "reason": "waterGeometry 里没有该水体，无法定位落差段"})
            continue
        paths = geo.get("paths")
        if not isinstance(paths, list):
            problems.append({"label": label, "reason": "该水体在 waterGeometry 里没有 paths，无法定位"})
            continue
        point = item.get("point")
        if (not isinstance(point, (list, tuple)) or len(point) < 2
                or not (_is_finite(point[0]) and _is_finite(point[1]))):
            problems.append({"label": label, "reason": "point 不合法"})
            continue
        loc = locate_drop(paths, point)
        if loc is None:
            problems.append({"label": label,
                             "reason": "在 waterGeometry[%s].paths 里找不到匹配落差段（point=%s）"
                                       % (wid, [point[0], point[1]])})
            continue
        drop = item.get("drop")
        width = item.get("width")
        if not _is_finite(drop) or float(drop) < 0:
            problems.append({"label": label, "reason": "drop 不合法"})
            continue
        if not _is_finite(width) or float(width) <= 0:
            problems.append({"label": label, "reason": "width 不合法"})
            continue
        actual_drop = abs(loc["zUp"] - loc["zDown"])
        if abs(float(drop) - actual_drop) > DROP_SELFCHECK_TOL_M:
            problems.append({"label": label,
                             "reason": "drop=%.6f 与 |z_up − z_down|=%.6f 不一致"
                                       % (float(drop), actual_drop)})
            continue
        direction = loc["direction"]
        specs.append({
            "label": label,
            "cls": CLS_WATERFALL,
            "folder": FOLDER_FALL,
            "location_cm": [
                float(point[0]) * 100.0 + direction[0] * FALL_OFFSET_CM,
                float(point[1]) * 100.0 + direction[1] * FALL_OFFSET_CM,
                loc["zUp"] * 100.0,
            ],
            "props": {
                "Width": float(width) * 100.0,
                "FallHeight": float(drop) * 100.0,
                "FallDirection": [direction[0], direction[1], 0.0],
            },
            "tint_linear": list(tint),
        })
    return specs, problems

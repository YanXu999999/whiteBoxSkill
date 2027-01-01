# -*- coding: utf-8 -*-
"""把 level.json 归一化成**引擎无关的构建包**：图元 + 声明坐标轴 + 哈希。

为什么要有这一层：
- UE 与 Unity 各写一套"读 level.json 再摆方块"的逻辑，必然漂移；
- 构建包是唯一交接物：两个适配器读同一份，报告里带同一个哈希，出问题能对上。

输出（默认与 level.json 同目录）：`<编号>_构建包.json`
纯函数、确定性：同样输入同样字节；`packageHash` 覆盖图元、占位与遭遇（TASK-044 §6.1），用于比对"建的是不是这份"。

用法：
    python scripts/build_package.py <level.json> [--out <构建包.json>] [--tag LW_GEN_L0]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

# TASK-064 §6-7：terrain_rules 与 build_package.py 同目录；tests 直接 import build_package 时
# 可能尚未把 scripts/ 放进 sys.path，这里兜底把脚本所在目录加入。
_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

import content_registry as content
import light_types as ltypes
import terrain_rules

SCHEMA = "level-whitebox-build/1"

# 整关自然光（2026-12-27，口径见 references/data-model.md §3.22）：顶层 sunlight 可选对象。
# 与 validate_layout.py 的 SUNLIGHT_* 常量同口径（各自独立定义，不互相 import）。
SUNLIGHT_MODES = ("uniform", "natural")
SUNLIGHT_PRESETS = ("day", "night", "custom")
SUNLIGHT_PARAM_KEYS = ("sunAzimuthDeg", "sunElevationDeg", "skyIntensity", "skyColor",
                       "exposureBias", "ambientFloor")  # 六字段必填（custom）
SUNLIGHT_OPTIONAL_KEYS = ("floorLight", "sunIntensity", "sunColor")  # 可选（仅 custom；缺省不写 = 现行行为）
SUNLIGHT_RANGES = {
    "sunAzimuthDeg": (0.0, 360.0),   # 度，0 = +X、逆时针为正（与 facing / UE yaw 同号）
    "sunElevationDeg": (0.0, 90.0),  # 度，0 = 地平线、90 = 头顶
    "skyIntensity": (0.0, None),     # 天光强度，>= 0，不设上限
    "exposureBias": (-10.0, 10.0),   # 曝光偏置，EV
    "ambientFloor": (0.0, 1.0),      # 整关级环境光下限，相对值
    "floorLight": (0.0, None),       # 天光下半球底色倍数，>= 0，不设上限（0 = 现行行为）
    "sunIntensity": (0.0, None),     # 太阳方向光强度，>= 0，不设上限（缺省不写 = 引擎默认）
}

SHAPE_KINDS = (
    "floor", "wall", "ramp", "stair", "platform",
    "bridge", "doorway", "window", "railing", "prop",
    "door", "cylinder", "cone", "cube", "porch", "ledge", "cut", "mountain", "ceiling",
)

# 与 references/blockout-ue.md §5 同口径的兜底色（level.json 没写 legend 时用）。
# 常用白盒方案：结构走中性灰、明度编码通行性（能走的亮、挡人的暗），
# 颜色只留给门洞 / 窗（青）与装饰门（灰褐，不可交互；能开合的门走机关线）/ 门廊，坡道 / 楼梯一档暖沙色。
DEFAULT_LEGEND = {
    "floor": "#dedbd3",
    "wall": "#737d88",
    "doorway": "#3f8f9c",
    "window": "#79a8b8",
    "ramp": "#d2c2a5",
    "stair": "#b3a384",
    "platform": "#eae7e1",
    "bridge": "#c6cfd8",
    "railing": "#5a636d",
    "prop": "#49515a",
    "door": "#8a7b6e",
    "cylinder": "#6b757f",
    "cone": "#555e68",
    "cube": "#616b75",
    "porch": "#8a7a64",
    "ledge": "#cdc8bf",
    "cut": "#e07a5f",
    # 山 = 中性暗灰（挡人的暗；与 validate_layout / levelplan / 工作台同色）
    "mountain": "#4b5158",
    "ceiling": "#aab1ba",
}

# 顶面能站人的类型；其余按阻挡处理
WALKABLE = {"floor", "platform", "bridge", "stair", "ramp", "ledge"}

# --------------------------------------------------------------------------
# 占位（机关 / 敌人 / 场景）
# --------------------------------------------------------------------------
# 三类占位由 markers 派生：不改 level.json，只是把语义标记翻译成引擎能摆的体块。
# 类表唯一源 = scripts/content-classes.json（Python / JS 同一份，跨语言测试锁死）；
# 这里只是把它派生成老名字，避免下游 import 断掉。分档颜色仍留在本文件下方（§11-2）。
_REGISTRY_ROWS = content.rows()

PLACEHOLDER_CLASS = {
    str(kind): str(row.get("class"))
    for row in _REGISTRY_ROWS
    for kind in (row.get("kinds") or [])
    if row.get("class") != content.NONE_CLASS
}

# 类 → 体块：shape + 米制尺寸（底面贴 pos.z，中心 = pos.z + dz/2）
PLACEHOLDER_STYLE = {
    str(row.get("class")): {
        "shape": str(row.get("shape")),
        "size": [float(v) for v in (row.get("size") or [])],
    }
    for row in _REGISTRY_ROWS
    if row.get("class") not in (content.NONE_CLASS, content.OTHER_CLASS)
}

# 类兜底色
PLACEHOLDER_COLOR = {
    str(row.get("class")): str(row.get("color"))
    for row in _REGISTRY_ROWS
    if row.get("class") not in (content.NONE_CLASS, content.OTHER_CLASS) and row.get("color")
}

# 敌人六档（红 → 暗灰蓝）；与 design-doc.md §9 内容图例同序
ENEMY_TIER_COLOR = {
    "core_boss": "#d32f2f",
    "boss": "#e2562b",
    "elite": "#ef7a1a",
    "strong": "#f2c026",
    "normal": "#9aa7b8",
    "weak": "#5b6b85",
}

# 收集物四档：灰蓝 / 蓝 / 金 / 绿
COLLECT_TIER_COLOR = {
    "misc": "#8fa6bd",
    "important": "#3f8fe0",
    "core": "#e8c14c",
    "key": "#3ddc84",
}

def placeholder_class(kind: Any) -> str:
    """kind → 占位类名；注册表里的 none 与空 kind 返回 ""，未注册类型返回 "other"。"""
    return content.placeholder_class_for(kind)


def placeholder_color(marker: Dict[str, Any], klass: str) -> str:
    """占位的颜色：先看 marker 自己的 kind / tier / reachable，再退回类兜底色。"""
    kind = str(marker.get("kind") or "")
    tier = str(marker.get("tier") or "")
    if klass == "enemy":
        return ENEMY_TIER_COLOR.get(tier, PLACEHOLDER_COLOR["enemy"])
    if kind == "collect":
        return COLLECT_TIER_COLOR.get(tier, PLACEHOLDER_COLOR["scene"])
    return content.color_for(klass) or ""


def placeholder_spec() -> Dict[str, Any]:
    """跨语言对账用的整表（JSON 友好）。测试拿 workbench 的表和这份比。"""
    return {
        "classes": dict(PLACEHOLDER_CLASS),
        "style": {k: {"shape": v["shape"], "size": list(v["size"])} for k, v in PLACEHOLDER_STYLE.items()},
        "color": dict(PLACEHOLDER_COLOR),
        "enemyTier": dict(ENEMY_TIER_COLOR),
        "enemyTierSizes": content.tier_sizes_of("enemy"),
        "collectTier": dict(COLLECT_TIER_COLOR),
    }


def _positive_triple(value: Any) -> Optional[List[float]]:
    """合法的 [w,d,h]（三项都是正有限数）原样转 float；否则 None。"""
    if not isinstance(value, (list, tuple)) or len(value) != 3:
        return None
    try:
        nums = [float(v) for v in value]
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(n) and n > 0 for n in nums):
        return None
    return nums


def placeholder_size(marker: Dict[str, Any], klass: str, style: Optional[Dict[str, Any]] = None) -> List[float]:
    """占位尺寸回退链（§6.3）：marker.size → 注册表按档位 tierSizes → 类级 size。

    坏值静默回退下一级（报错归校验器，构建包不做判断）；缺 tier 也回退到类级尺寸，
    所以缺字段不会导致「不出占位」。
    """
    if klass == "enemy" and str(marker.get("tier") or "") != "trigger_summon":
        heights = {"t0": 0.8, "t1": 1.6, "t2": 3.0, "t3": 5.0, "t4": 7.0,
                   "t5": 11.0, "t6": 22.0, "t7": 50.0, "t8": 100.0}
        aspects = {"weak": 0.8, "normal": 0.65, "strong": 0.9, "elite": 0.55,
                   "boss": 0.9, "core_boss": 1.55}
        h = heights.get(str(marker.get("bodySize") or "t1"), 1.6)
        wide = max(0.2, h * aspects.get(str(marker.get("tier") or ""), 0.75))
        return [round(wide, 3), round(wide, 3), h]
    own = _positive_triple(marker.get("size"))
    if own is not None:
        return own
    # ------------------------------------------------------------------
    # 批 5（TASK-053 §6 / §12-A4）：六类新内容的占位体积跟数据走，不用类级固定尺寸。
    # 与 workbench/src/shared/model.js 的 batch5PlaceholderSize 同一套公式（跨语言测试对账）。
    # 读不到 / 坏值一律回退类级 size —— 构建包不做判断，报错归校验器。
    # ------------------------------------------------------------------
    attrs = marker.get("attrs") if isinstance(marker.get("attrs"), dict) else {}
    base = (style or content.style_for(klass)).get("size") or [0, 0, 0]
    tier = content.tier_size_for(klass, marker.get("tier"))
    if tier is not None:
        return list(tier)
    return [float(v) for v in base]



def placeholders(doc: Dict[str, Any], tag: str) -> List[Dict[str, Any]]:
    """markers → 三类占位（机关 / 敌人 / 场景）。确定性：按 (区域, 类, id) 排。"""
    markers = ((doc.get("birdseye") or {}).get("markers") or [])
    out: List[Dict[str, Any]] = []
    for marker in markers:
        if not isinstance(marker, dict):
            continue
        if marker.get("kind") == "encounter" and marker.get("tier") == "trigger_summon":
            continue
        klass = placeholder_class(marker.get("kind"))
        if not klass:
            continue
        pos = marker.get("pos")
        if not isinstance(pos, (list, tuple)) or len(pos) != 3:
            continue
        try:
            x, y, z = (_round(v) for v in pos)
        except (TypeError, ValueError):
            continue
        style = content.style_for(klass)
        size = placeholder_size(marker, klass, style)
        mid = str(marker.get("id") or "")
        area_id = str(marker.get("areaId") or "")
        # 未注册类型：类名走 other，label 保留 marker 的 kind 原文（§7 第 2 步）
        label_class = str(marker.get("kind") or "") if klass == content.OTHER_CLASS else klass
        item = {
            "id": mid,
            "class": klass,
            "kind": str(marker.get("kind") or ""),
            "areaId": area_id,
            "pos": [x, y, z],
            "size": [float(v) for v in size],
            "center": [x, y, _round(z + float(size[2]) / 2)],
            "shape": style["shape"],
            "color": placeholder_color(marker, klass),
            "collide": content.collide_for(klass),
            "tag": tag,
            "label": f"{area_id}_PH_{label_class}_{mid}".strip("_"),
        }
        # 语义字段照抄，引擎只用来写标签/日志，不参与几何
        for key in ("ref", "tier", "role", "ctype", "stage", "count", "activePassive", "bodySize", "summonTriggerId"):
            if key == "count" and marker.get("kind") == "encounter":
                continue
            if marker.get(key) not in (None, ""):
                item[key] = marker[key]
        out.append(item)
    out.sort(key=lambda item: (item["areaId"], item["class"], item["id"]))
    return out


def _num(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _round(value: Any, digits: int = 3) -> float:
    out = round(_num(value), digits)
    return 0.0 if out == 0 else out


def _hex(value: Any) -> Optional[str]:
    if isinstance(value, str) and len(value) == 7 and value.startswith("#"):
        return value.lower()
    if isinstance(value, (list, tuple)) and len(value) == 3:
        try:
            # 与前端 Math.round 同口径：四舍五入（half-up），不用 Python 的银行家舍入，
            # 否则同一个颜色在工作台与构建包里会差 1/255。
            parts = [max(0, min(255, int(math.floor(float(c) * 255 + 0.5)))) for c in value]
        except (TypeError, ValueError):
            return None
        return "#%02x%02x%02x" % tuple(parts)
    return None


def legend_map(doc: Dict[str, Any]) -> Dict[str, str]:
    out = dict(DEFAULT_LEGEND)
    legend = doc.get("legend") or {}
    if isinstance(legend, dict):
        for kind, entry in legend.items():
            if not isinstance(entry, dict):
                continue
            color = _hex(entry.get("color"))
            if color:
                out[str(kind)] = color
    return out


def metrics_meters(doc: Dict[str, Any]) -> Dict[str, float]:
    m = doc.get("metrics") or {}
    half = _num(m.get("capsuleHalfHeight"), 96.0) / 100.0
    return {
        "capsuleRadius": _round(_num(m.get("capsuleRadius"), 42.0) / 100.0),
        "capsuleHalfHeight": _round(half),
        "capsuleHeight": _round(half * 2),
        "walkSpeed": _round(_num(m.get("walkSpeed"), 600.0) / 100.0),
        "runSpeed": _round(_num(m.get("runSpeed"), 900.0) / 100.0),
        "jumpZ": _round(_num(m.get("jumpZ"), 420.0) / 100.0),
        "gravity": _round(_num(m.get("gravity"), -1960.0) / 100.0),
        "maxStep": _round(_num(m.get("maxStep"), 45.0) / 100.0),
        "maxSlopeDeg": _round(_num(m.get("maxSlopeDeg"), 44.0)),
    }


def valid_aabb(value: Any) -> bool:
    if not isinstance(value, (list, tuple)) or len(value) != 6:
        return False
    try:
        nums = [float(v) for v in value]
    except (TypeError, ValueError):
        return False
    if not all(abs(n) != float("inf") for n in nums):
        return False
    return nums[0] < nums[1] and nums[2] < nums[3] and nums[4] < nums[5]


def _area_of_shape(shape: Dict[str, Any], areas: Iterable[Dict[str, Any]], aabb: List[float]) -> str:
    area_id = shape.get("areaId")
    if isinstance(area_id, str) and area_id:
        return area_id
    cx = (aabb[0] + aabb[1]) / 2
    cy = (aabb[2] + aabb[3]) / 2
    for area in areas:
        box = area.get("aabb")
        if not valid_aabb(box):
            continue
        if box[0] <= cx <= box[1] and box[2] <= cy <= box[3]:
            return str(area.get("id") or "")
    return ""


CEILING_THICKNESS = 0.2

_DEG = math.pi / 180.0


def _norm_deg(value: Any) -> float:
    """角度归一到 (-180, 180]（度）；与 workbench/src/shared/rotation.js normDeg 同口径。"""
    deg = _num(value)
    if not math.isfinite(deg):
        deg = 0.0
    out = ((deg % 360.0) + 360.0) % 360.0
    if out > 180.0:
        out -= 360.0
    if out <= -180.0:
        out += 360.0
    rounded = round(out, 3)
    return 0.0 if rounded == 0 else rounded


def _mat_mul(a: List[List[float]], b: List[List[float]]) -> List[List[float]]:
    """3x3 矩阵乘法（行主序），与 room-tilt.js multiplyMatrices 同口径。"""
    return [[a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c]
             for c in range(3)] for r in range(3)]


def _rotation_from_obb_angles(yaw: float = 0.0, pitch: float = 0.0,
                              roll: float = 0.0) -> List[List[float]]:
    """(yaw, pitch, roll) 度 → 3x3；与 obb.js / room-tilt.js 的 R = Rz(yaw)·Ry(−pitch)·Rx(roll) 同口径。"""
    cy, sy = math.cos(yaw * _DEG), math.sin(yaw * _DEG)
    cp, sp = math.cos(pitch * _DEG), math.sin(pitch * _DEG)
    cr, sr = math.cos(roll * _DEG), math.sin(roll * _DEG)
    u = [cy * cp, sy * cp, sp]
    v0 = [-sy, cy, 0.0]
    w0 = [-cy * sp, -sy * sp, cp]
    v = [v0[0] * cr + w0[0] * sr, v0[1] * cr + w0[1] * sr, v0[2] * cr + w0[2] * sr]
    w = [w0[0] * cr - v0[0] * sr, w0[1] * cr - v0[1] * sr, w0[2] * cr - v0[2] * sr]
    return [
        [u[0], v[0], w[0]],
        [u[1], v[1], w[1]],
        [u[2], v[2], w[2]],
    ]


def _matrix_to_obb_angles(matrix: List[List[float]]) -> Optional[Dict[str, float]]:
    """3x3 → {yaw, pitch, roll}（度，r3）；与 room-tilt.js matrixToObbAngles 同口径（含 ±90° 万向锁）。"""
    if not isinstance(matrix, list) or len(matrix) != 3:
        return None
    for row in matrix:
        if not isinstance(row, list) or len(row) < 3:
            return None
        for value in row[:3]:
            if not math.isfinite(float(value)):
                return None
    # 列向量 = 本地 u / v / w。
    u = [float(matrix[0][0]), float(matrix[1][0]), float(matrix[2][0])]
    v = [float(matrix[0][1]), float(matrix[1][1]), float(matrix[2][1])]
    ulen = math.sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2])
    if not (ulen > 1e-9):
        return None
    u = [value / ulen for value in u]
    sp = max(-1.0, min(1.0, u[2]))
    cos_pitch = math.sqrt(max(0.0, 1.0 - sp * sp))
    pitch = math.asin(sp) / _DEG
    if cos_pitch < 1e-6:
        # 万向锁：u 指向 ±Z，yaw 与 roll 只能定一个；取 yaw = 0，用 v 解 roll。
        sign = 1 if sp >= 0 else -1
        roll = math.atan2(-v[0], v[1]) / _DEG if sign > 0 else math.atan2(v[0], v[1]) / _DEG
        return {"yaw": 0.0, "pitch": float(sign * 90), "roll": _norm_deg(round(roll, 3))}
    yaw_deg = math.atan2(u[1], u[0]) / _DEG
    yaw = yaw_deg * _DEG
    cy, sy = math.cos(yaw), math.sin(yaw)
    v0 = [-sy, cy, 0.0]
    w0 = [-cy * sp, -sy * sp, cos_pitch]
    cr = v[0] * v0[0] + v[1] * v0[1] + v[2] * v0[2]
    sr = v[0] * w0[0] + v[1] * w0[1] + v[2] * w0[2]
    roll = math.atan2(sr, cr) / _DEG
    pitch_rounded = round(pitch, 3)
    return {
        "yaw": _norm_deg(round(yaw_deg, 3)),
        "pitch": 0.0 if pitch_rounded == 0 else pitch_rounded,
        "roll": _norm_deg(round(roll, 3)),
    }


def _rotate_point_about_pivot(matrix: List[List[float]], point: List[float],
                              pivot: List[float]) -> List[float]:
    """绕 pivot 的刚体旋转：pivot + M · (point − pivot)。"""
    delta = [point[i] - pivot[i] for i in range(3)]
    turned = [matrix[r][0] * delta[0] + matrix[r][1] * delta[1] + matrix[r][2] * delta[2]
              for r in range(3)]
    return [turned[i] + pivot[i] for i in range(3)]


_OBB_CORNER_SIGNS = (
    (-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
    (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1),
)


def _obb_world_aabb(obb: Dict[str, Any]) -> List[float]:
    """obb 的世界轴对齐包围盒；与 validate_layout.py 的 _obb_aabb 同一公式。"""
    center = [float(value) for value in obb["center"]]
    half = [float(value) / 2.0 for value in obb["size"]]
    yaw = math.radians(float(obb["yaw"]))
    pitch = math.radians(float(obb["pitch"]))
    roll = math.radians(float(obb.get("roll") or 0.0))
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    u = (cy * cp, sy * cp, sp)
    v0 = (-sy, cy, 0.0)
    w0 = (-cy * sp, -sy * sp, cp)
    cr, sr = math.cos(roll), math.sin(roll)
    axes = (
        u,
        (v0[0] * cr + w0[0] * sr, v0[1] * cr + w0[1] * sr, v0[2] * cr + w0[2] * sr),
        (w0[0] * cr - v0[0] * sr, w0[1] * cr - v0[1] * sr, w0[2] * cr - v0[2] * sr),
    )
    xs, ys, zs = [], [], []
    for su, sv, sw in _OBB_CORNER_SIGNS:
        xs.append(center[0] + su * half[0] * axes[0][0] + sv * half[1] * axes[1][0] + sw * half[2] * axes[2][0])
        ys.append(center[1] + su * half[0] * axes[0][1] + sv * half[1] * axes[1][1] + sw * half[2] * axes[2][1])
        zs.append(center[2] + su * half[0] * axes[0][2] + sv * half[1] * axes[1][2] + sw * half[2] * axes[2][2])
    return [min(xs), max(xs), min(ys), max(ys), min(zs), max(zs)]


def _tilted_ceiling_obb(tool: Dict[str, Any], ttype: str, z: float, wall: float,
                        bottom: float, top: float, pitch: float, roll: float
                        ) -> Optional[Tuple[Dict[str, Any], List[float]]]:
    """带 pitch/roll 的 room / polyroom 天花板：按 room-tilt.js 的 Q 绕 pivot 刚体旋转。

    返回 (obb, aabb)；几何不足以构造未倾斜盒子时返回 None。
    """
    mid_z = (bottom + top) / 2.0
    if ttype == "room":
        center = tool.get("center")
        width = _num(tool.get("width"))
        depth = _num(tool.get("depth"))
        has_box = (isinstance(center, (list, tuple)) and len(center) >= 2
                   and _is_finite(center[0]) and _is_finite(center[1])
                   and _is_finite(tool.get("width")) and _is_finite(tool.get("depth"))
                   and width > 0 and depth > 0)
        if has_box:
            cx, cy = _num(center[0]), _num(center[1])
            yaw = _norm_deg(tool.get("yaw")) if _is_finite(tool.get("yaw")) else 0.0
        else:
            # 与 planBoxOf 一致：缺 center/width/depth 时退回 footprint，此时盒子的 yaw = 0。
            fp = tool.get("footprint")
            if not (isinstance(fp, list) and len(fp) == 4 and all(_is_finite(v) for v in fp)
                    and fp[0] < fp[1] and fp[2] < fp[3]):
                return None
            x0, x1, y0, y1 = (_num(v) for v in fp)
            cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
            width, depth = x1 - x0, y1 - y0
            yaw = 0.0
    else:
        polygon = tool.get("polygon")
        pts = [(float(p[0]), float(p[1])) for p in polygon
               if isinstance(p, (list, tuple)) and len(p) >= 2 and _is_finite(p[0]) and _is_finite(p[1])] \
            if isinstance(polygon, list) else []
        if len(pts) < 3:
            return None
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
        if not (x1 > x0 and y1 > y0):
            return None
        cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        width, depth = x1 - x0, y1 - y0
        yaw = 0.0
    size = [_round(width), _round(depth), CEILING_THICKNESS]
    if not all(value > 0 for value in size):
        return None
    pivot = [cx, cy, z + wall / 2.0]
    r = _rotation_from_obb_angles(yaw, pitch, roll)
    if abs(yaw) < 1e-12:
        q = r
    else:
        q = _mat_mul(r, _rotation_from_obb_angles(-yaw, 0.0, 0.0))
    center = _rotate_point_about_pivot(q, [cx, cy, mid_z], pivot)
    angles = _matrix_to_obb_angles(_mat_mul(q, _rotation_from_obb_angles(yaw, 0.0, 0.0)))
    if angles is None:
        return None
    obb: Dict[str, Any] = {
        "center": [_round(center[0]), _round(center[1]), _round(center[2])],
        "size": size,
        "yaw": angles["yaw"],
        "pitch": angles["pitch"],
    }
    if abs(angles["roll"]) > 1e-9:
        obb["roll"] = angles["roll"]
    aabb = [_round(value) for value in _obb_world_aabb(obb)]
    return obb, aabb


def adjusted_ceiling_mesh(doc: Dict[str, Any], tool_id: str, wall_height: float) -> Optional[Dict[str, Any]]:
    """局部调整过的房间：天花板 = 地面顶面（含连接面）整体抬高 wall_height 的同形网格。

    doc 里的 shapes 是工作台物化后的（含地板挖洞）；这里从同一份地面网格生成，
    顶面三角（非连接面）只取法线朝上的；连接面整面复制，再加 0.2 m 板厚。
    """
    if not isinstance(wall_height, (int, float)) or wall_height <= 0:
        return None
    shapes = ((doc.get("birdseye") or {}).get("shapes") or [])
    # 只对斜坡状的连接面做遮挡判断：若它整片（按中心）藏在更高的 floor:base/up 顶面下面，
    # 从房间向天花板看会多出一片横穿的三角面，不复制。竖直连接面不动（它们接墙顶 / 竖向落差）。
    top_parts: List[Any] = []
    for s in shapes:
        if not isinstance(s, dict) or s.get("tool") != tool_id or s.get("kind") != "floor":
            continue
        if str(s.get("part") or "").startswith("floor:link:"):
            continue
        sm = s.get("mesh") if isinstance(s.get("mesh"), dict) else None
        sp = s.get("plan") if isinstance(s.get("plan"), list) else None
        if not sm or not sp or len(sp) < 3:
            continue
        zs = [float(p[2]) for p in (sm.get("v") or []) if isinstance(p, (list, tuple)) and len(p) >= 3]
        if zs:
            top_parts.append((sp, max(zs)))

    def _point_in_plan(x: float, y: float, poly: Any) -> bool:
        hit = False
        n = len(poly)
        for i in range(n):
            xi, yi = float(poly[i][0]), float(poly[i][1])
            xj, yj = float(poly[(i + 1) % n][0]), float(poly[(i + 1) % n][1])
            if ((yi > y) != (yj > y)) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                hit = not hit
        return hit

    vv: List[List[float]] = []
    tt: List[List[int]] = []
    for s in shapes:
        if not isinstance(s, dict) or s.get("tool") != tool_id or s.get("kind") != "floor":
            continue
        mesh = s.get("mesh")
        if not isinstance(mesh, dict):
            continue
        mv = mesh.get("v") if isinstance(mesh.get("v"), list) else []
        mt = mesh.get("t") if isinstance(mesh.get("t"), list) else []
        is_link = str(s.get("part") or "").startswith("floor:link:")
        for tri in mt:
            if not (isinstance(tri, (list, tuple)) and len(tri) == 3):
                continue
            try:
                a, b, c = (mv[int(i)] for i in tri)
            except Exception:
                continue
            nz = (float(b[0]) - float(a[0])) * (float(c[1]) - float(a[1])) \
                - (float(b[1]) - float(a[1])) * (float(c[0]) - float(a[0]))
            if not is_link and nz <= 1e-9:
                continue
            if is_link and nz > 1e-9:
                cx = (float(a[0]) + float(b[0]) + float(c[0])) / 3
                cy = (float(a[1]) + float(b[1]) + float(c[1])) / 3
                cz = (float(a[2]) + float(b[2]) + float(c[2])) / 3
                if any(zm > cz + 1e-6 and _point_in_plan(cx, cy, pg) for pg, zm in top_parts):
                    continue
            base = len(vv)
            for p in (a, b, c):
                vv.append([_round(p[0]), _round(p[1]), _round(float(p[2]) + wall_height)])
            # 这里的朝向要和「工作台 → UE」的三角翻面配合：底面先按正向存，导出翻面后才朝下。
            tt.append([base, base + 1, base + 2])
            top = len(vv)
            for p in (a, b, c):
                vv.append([_round(p[0]), _round(p[1]), _round(float(p[2]) + wall_height + CEILING_THICKNESS)])
            tt.append([top, top + 2, top + 1])
    if not tt:
        return None
    xs = [p[0] for p in vv]
    ys = [p[1] for p in vv]
    zs = [p[2] for p in vv]
    return {"v": vv, "t": tt, "aabb": [_round(min(xs)), _round(max(xs)), _round(min(ys)), _round(max(ys)), _round(min(zs)), _round(max(zs))]}


def ceiling_primitives(doc: Dict[str, Any], tag: str = "LW_GEN_L0") -> List[Dict[str, Any]]:
    """按每个房间（room / polyroom 工具）在墙顶生成一块天花板；工作台不手搭，只在构建包里出现。

    口径（2026-12-16 用户拍板）：
    - 每个房间一块，底 = 房间地面 + 墙高，厚 0.2 m（向上）；
    - 矩形房间按房间自身朝向（yaw）贴合，写成 ceiling 件；转过角度的带 obb；
    - 自定义房间按外轮廓的外接矩形封顶（一块，不切片）。
    - 带 pitch / roll 的房间：天花板按 room-tilt.js 的 Q 绕房间 pivot 一起转（2026-12-19）。
    老工程没有 tools[] 时不生成；天花板不写回 level.json。
    """
    areas = [a for a in (doc.get("areas") or []) if isinstance(a, dict)]
    tools = ((doc.get("birdseye") or {}).get("tools") or [])
    colors = legend_map(doc)
    out: List[Dict[str, Any]] = []
    for tool in tools:
        if not isinstance(tool, dict):
            continue
        ttype = tool.get("type")
        if ttype not in ("room", "polyroom"):
            continue
        tid = str(tool.get("id") or "")
        if not tid:
            continue
        z = _num(tool.get("z"))
        wall = _num(tool.get("wallHeight"))
        if not (wall > 0):
            continue
        if isinstance(tool.get("localAdjustments"), list) and tool.get("localAdjustments"):
            local_mesh = adjusted_ceiling_mesh(doc, tid, wall)
            if local_mesh:
                box = local_mesh["aabb"]
                area_id = tool.get("areaId")
                if not isinstance(area_id, str) or not area_id:
                    area_id = _area_of_shape({}, areas, box)
                entry = {
                    "id": "CEIL_" + tid,
                    "kind": "ceiling",
                    "areaId": area_id,
                    "aabb": box,
                    "center": [_round((box[0] + box[1]) / 2), _round((box[2] + box[3]) / 2), _round((box[4] + box[5]) / 2)],
                    "size": [_round(box[1] - box[0]), _round(box[3] - box[2]), _round(box[5] - box[4])],
                    "rot": 0,
                    "color": colors.get("ceiling", DEFAULT_LEGEND["ceiling"]),
                    "walkable": False,
                    "label": "{area}_ceiling_{id}".format(area=area_id or "NA", id="CEIL_" + tid),
                    "tag": tag,
                    "generated": True,
                    "roomTool": tid,
                    "mesh": {"v": local_mesh["v"], "t": local_mesh["t"]},
                }
                out.append(entry)
                continue
        bottom = _round(z + wall)
        top = _round(bottom + CEILING_THICKNESS)
        if top <= bottom:
            continue
        obb: Optional[Dict[str, Any]] = None
        box: Optional[List[float]] = None
        # 倾斜 / 翻滚：只有真的带角度才走新分支；0 / 缺省仍走老路径，逐值不变。
        pitch = _norm_deg(tool.get("pitch"))
        roll = _norm_deg(tool.get("roll"))
        tilted = abs(pitch) > 1e-9 or abs(roll) > 1e-9
        if tilted:
            got = _tilted_ceiling_obb(tool, ttype, z, wall, bottom, top, pitch, roll)
            if got is not None:
                obb, box = got
        elif ttype == "room":
            fp = tool.get("footprint")
            yaw = _num(tool.get("yaw"))
            center = tool.get("center")
            width = _num(tool.get("width"))
            depth = _num(tool.get("depth"))
            if isinstance(fp, list) and len(fp) == 4 and all(_is_finite(v) for v in fp) \
                    and fp[0] < fp[1] and fp[2] < fp[3]:
                box = [_round(fp[0]), _round(fp[1]), _round(fp[2]), _round(fp[3]), bottom, top]
            if abs(yaw) > 1e-9 and isinstance(center, list) and len(center) >= 2 \
                    and width > 0 and depth > 0:
                cx, cy = _num(center[0]), _num(center[1])
                rad = math.radians(yaw)
                hx = abs(math.cos(rad)) * width / 2.0 + abs(math.sin(rad)) * depth / 2.0
                hy = abs(math.sin(rad)) * width / 2.0 + abs(math.cos(rad)) * depth / 2.0
                box = [_round(cx - hx), _round(cx + hx), _round(cy - hy), _round(cy + hy), bottom, top]
                obb = {
                    "center": [_round(cx), _round(cy), _round((bottom + top) / 2.0)],
                    "size": [_round(width), _round(depth), CEILING_THICKNESS],
                    "yaw": _round(yaw), "pitch": 0,
                }
            elif box is None and isinstance(center, list) and len(center) >= 2 and width > 0 and depth > 0:
                cx, cy = _num(center[0]), _num(center[1])
                box = [_round(cx - width / 2), _round(cx + width / 2),
                       _round(cy - depth / 2), _round(cy + depth / 2), bottom, top]
        else:
            polygon = tool.get("polygon")
            pts = [(float(p[0]), float(p[1])) for p in polygon
                   if isinstance(p, (list, tuple)) and len(p) >= 2 and _is_finite(p[0]) and _is_finite(p[1])] \
                if isinstance(polygon, list) else []
            if len(pts) >= 3:
                xs = [p[0] for p in pts]
                ys = [p[1] for p in pts]
                box = [_round(min(xs)), _round(max(xs)), _round(min(ys)), _round(max(ys)), bottom, top]
        if box is None or not valid_aabb(box):
            continue
        area_id = tool.get("areaId")
        if not isinstance(area_id, str) or not area_id:
            area_id = _area_of_shape({}, areas, box)
        entry: Dict[str, Any] = {
            "id": "CEIL_" + tid,
            "kind": "ceiling",
            "areaId": area_id,
            "aabb": box,
            "center": [_round((box[0] + box[1]) / 2), _round((box[2] + box[3]) / 2), _round((box[4] + box[5]) / 2)],
            "size": [_round(box[1] - box[0]), _round(box[3] - box[2]), _round(box[5] - box[4])],
            "rot": 0,
            "color": colors.get("ceiling", DEFAULT_LEGEND["ceiling"]),
            "walkable": False,
            "label": "{area}_ceiling_{id}".format(area=area_id or "NA", id="CEIL_" + tid),
            "tag": tag,
            "generated": True,
            "roomTool": tid,
        }
        if isinstance(obb, dict):
            entry["obb"] = obb
        out.append(entry)
    out.sort(key=lambda item: (item["areaId"], item["kind"], item["id"]))
    return out


def _is_finite(value: Any) -> bool:
    try:
        return math.isfinite(float(value))
    except (TypeError, ValueError):
        return False


# 3c：山体元数据白名单（shape.mountain → 构建包 primitives[].mountain）。
MOUNTAIN_META_KEYS = ("landform", "height", "seed", "finalized", "rocks", "canyonGap",
                      "cuts", "baseZ", "top", "paramsHash", "stats")


def _clean_mesh(raw: Any) -> Optional[Dict[str, Any]]:
    """三角网格归整：合法有限顶点 + 下标不越界的三角面；空 / 非法返回 None。"""
    if not isinstance(raw, dict):
        return None
    raw_v = raw.get("v") if isinstance(raw.get("v"), list) else []
    raw_t = raw.get("t") if isinstance(raw.get("t"), list) else []
    verts = []
    for p in raw_v:
        if isinstance(p, (list, tuple)) and len(p) >= 3 and all(_is_finite(v) for v in p[:3]):
            verts.append([_round(p[0]), _round(p[1]), _round(p[2])])
    tris = []
    for tri in raw_t:
        if isinstance(tri, (list, tuple)) and len(tri) == 3:
            try:
                i, j, k = (int(v) for v in tri)
            except (TypeError, ValueError):
                continue
            if 0 <= i < len(verts) and 0 <= j < len(verts) and 0 <= k < len(verts):
                tris.append([i, j, k])
    if verts and tris:
        return {"v": verts, "t": tris}
    return None


def primitives(doc: Dict[str, Any], tag: str) -> List[Dict[str, Any]]:
    areas = [a for a in (doc.get("areas") or []) if isinstance(a, dict)]
    shapes = ((doc.get("birdseye") or {}).get("shapes") or [])
    colors = legend_map(doc)
    out: List[Dict[str, Any]] = []
    for shape in shapes:
        if not isinstance(shape, dict):
            continue
        aabb = shape.get("aabb")
        if not valid_aabb(aabb):
            continue
        box = [_round(v) for v in aabb]
        kind = str(shape.get("kind") or "prop")
        # 剔除（cut）是工作台里的编辑标记：它挖掉的几何已经不在墙 / 栏杆里，
        # 标记本身不进构建包、UE 也不建（构建包与引擎只认剔除后的普通几何）。
        if kind == "cut":
            continue
        if kind not in SHAPE_KINDS:
            kind = "prop"
        area_id = _area_of_shape(shape, areas, box)
        sid = str(shape.get("id") or "")
        entry = {
            "id": sid,
            "kind": kind,
            "areaId": area_id,
            "aabb": box,
            "center": [_round((box[0] + box[1]) / 2), _round((box[2] + box[3]) / 2), _round((box[4] + box[5]) / 2)],
            "size": [_round(box[1] - box[0]), _round(box[3] - box[2]), _round(box[5] - box[4])],
            "rot": int(_num(shape.get("rot"), 0)) if _num(shape.get("rot"), 0) in (0, 90, 180, 270) else 0,
            "color": colors.get(kind, DEFAULT_LEGEND["prop"]),
            "walkable": kind in WALKABLE,
            "label": f"{area_id}_{kind}_{sid}".strip("_"),
            "tag": tag,
        }
        # obb 只在 shape 带它时透传；rot 规则不变。
        obb = shape.get("obb")
        if isinstance(obb, dict):
            entry["obb"] = obb
        # 2026-12-26：贴合轮廓的地面 / 局部调整面片用三角网格描述；构建包原样带上，
        # 2D 外轮廓（plan）也带上，UE 生成端据此走新的网格地面路径。
        mesh = _clean_mesh(shape.get("mesh"))
        if mesh is not None:
            entry["mesh"] = mesh
        # 3c：山体碰撞代理网格（部件网格 + 55° 帐篷顶盖）也原样带上；UE 用隐形 BlockAll actor。
        collision = _clean_mesh(shape.get("collision"))
        if collision is not None:
            entry["collision"] = collision
        plan = shape.get("plan")
        if isinstance(plan, list) and len(plan) >= 3:
            pts = []
            for p in plan:
                if isinstance(p, (list, tuple)) and len(p) >= 2 and _is_finite(p[0]) and _is_finite(p[1]):
                    pts.append([_round(p[0]), _round(p[1])])
            if len(pts) >= 3:
                entry["plan"] = pts
        # 3c：山体元数据（landform / height / seed / finalized / rocks / canyonGap / cuts /
        # baseZ / top / paramsHash / stats）原样深拷贝进包；字段不增、不减、不改名。
        mountain = shape.get("mountain")
        if isinstance(mountain, dict):
            meta = {}
            for key in MOUNTAIN_META_KEYS:
                if key in mountain:
                    meta[key] = json.loads(json.dumps(mountain[key], ensure_ascii=False))
            if meta:
                entry["mountain"] = meta
        # 楼梯每段的实际踏步级数（2026-12-17）：工作台 3D 预览与 UE NumberOfSteps 共用。
        steps = shape.get("stairSteps")
        if isinstance(steps, (int, float)) and not isinstance(steps, bool) and steps > 0:
            entry["stairSteps"] = int(round(steps))
        out.append(entry)
    out.sort(key=lambda item: (item["areaId"], item["kind"], item["id"]))
    return out


def encounters(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    """遭遇战已于 2026-12-28 取消；旧 encounters 不再进入构建包（保留空数组字段兼容旧调用）。"""
    return []


def monster_groups(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = doc.get("monsterGroups")
    if not isinstance(raw, list):
        return []
    out = [json.loads(json.dumps(item, ensure_ascii=False)) for item in raw if isinstance(item, dict)]
    out.sort(key=lambda item: str(item.get("id") or ""))
    return out


def monster_designs(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = doc.get("monsterDesigns")
    if not isinstance(raw, list):
        return []
    out = [json.loads(json.dumps(item, ensure_ascii=False)) for item in raw if isinstance(item, dict)]
    out.sort(key=lambda item: str(item.get("name") or ""))
    return out


def _project_copies(project_dir: Optional[str]) -> Dict[str, Dict[str, Any]]:
    """读本工程的机关原型副本（`BuildWhiteboxTool/原型库/工程原型.json`）；没有就空表。"""
    if not project_dir:
        return {}
    path = Path(project_dir) / "BuildWhiteboxTool" / "原型库" / "工程原型.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {}
    rows = data.get("copies") if isinstance(data, dict) else None
    return {str(c.get("id")): c for c in (rows or []) if isinstance(c, dict) and c.get("id")}


def mechanisms(doc: Dict[str, Any], project_dir: Optional[str] = None) -> List[Dict[str, Any]]:
    """机关线（2026-12-20 定稿）：`prototypes.placements[]` → 引擎侧机关落点清单。

    只看 `basic` / `gameplay` 的机关设计卡；`ability` 不在这里。字段见 data-model §3.21.4。
    没有机关落点时返回 []（老包不出现这个键，哈希逐字不变）。
    """
    block = doc.get("prototypes") if isinstance(doc.get("prototypes"), dict) else {}
    needs = {str(n.get("id")): n for n in (block.get("needs") or []) if isinstance(n, dict) and n.get("id")}
    copies = _project_copies(project_dir)
    out: List[Dict[str, Any]] = []
    for p in block.get("placements") or []:
        if not isinstance(p, dict) or not p.get("id"):
            continue
        need = needs.get(str(p.get("needId") or ""))
        if not need or need.get("kind") not in ("basic", "gameplay"):
            continue
        copy = copies.get(str(p.get("copyId") or "")) or {}
        local = copy.get("local") if isinstance(copy.get("local"), dict) else {}
        design = need.get("design") if isinstance(need.get("design"), dict) else {}
        pos = p.get("pos") if isinstance(p.get("pos"), list) and len(p.get("pos")) == 3 else [0, 0, 0]
        params = p.get("params") if isinstance(p.get("params"), dict) else {}
        controls = p.get("controls") if isinstance(p.get("controls"), list) else []
        out.append({
            "id": str(p.get("id")),
            "needId": str(need.get("id")),
            "needKind": str(need.get("kind") or ""),
            "needName": str(need.get("name") or ""),
            "copyId": str(p.get("copyId") or ""),
            "name": str(local.get("name") or need.get("name") or ""),
            "actorClass": str(local.get("actorClass") or ""),
            "partId": str(p.get("partId") or ""),
            "areaId": str(design.get("areaId") or ""),
            "pos": [round(float(v), 3) for v in pos],
            "yaw": _round(_num(p.get("yaw"), 0.0), 3),
            "initialState": str(p.get("initialState") or ""),
            "params": {str(k): v for k, v in params.items()},
            "controls": [str(x) for x in controls if str(x)],
        })
    out.sort(key=lambda item: item["id"])
    return out


def lights(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    """TASK-059 §6.7：照明设施（kind=light）→ 顶层 lights[]。

    与 triggerZones[] 同待遇：平行顶层集合，不注册进 content-classes.json。
    类型 / 样式默认光参数由 light-types.json 唯一真值提供；attrs 里的 lintensity / lcolor /
    lrange 覆盖默认。类型 / 样式不合法（校验器报错）的条目不进构建包（无法确定模型与 mount）。
    元素字段：id / type / style / model / pos / rot / mount / mountHeightM / blocks / light
    （intensityCd / color / rangeM）/ host（仅壁灯，贴墙信息或 None）。确定性：按 id 排。
    """
    markers = ((doc.get("birdseye") or {}).get("markers") or [])
    out: List[Dict[str, Any]] = []
    for marker in markers:
        if not isinstance(marker, dict) or marker.get("kind") != "light":
            continue
        pos = marker.get("pos")
        if not isinstance(pos, (list, tuple)) or len(pos) != 3:
            continue
        try:
            x, y, z = (_round(v) for v in pos)
        except (TypeError, ValueError):
            continue
        attrs = marker.get("attrs") if isinstance(marker.get("attrs"), dict) else {}
        resolved = ltypes.resolve(attrs.get("ltype"), attrs.get("lstyle"), attrs)
        if resolved is None:
            continue
        item: Dict[str, Any] = {
            "id": str(marker.get("id") or ""),
            "type": resolved["type"],
            "style": resolved["style"],
            "model": resolved["model"],
            "pos": [x, y, z],
            "rot": _round(_num(attrs.get("rot"), 0.0)),
            "mount": resolved["mount"],
            "mountHeightM": _round(resolved["mountHeightM"]),
            "blocks": resolved["blocks"],
            "light": {
                "intensityCd": _round(resolved["light"]["intensityCd"]),
                "color": [int(v) for v in resolved["light"]["color"]],
                "rangeM": _round(resolved["light"]["rangeM"]),
            },
        }
        if resolved["mount"] == "wall":
            item["host"] = ltypes.parse_host(attrs.get("host"))
        out.append(item)
    out.sort(key=lambda item: str(item.get("id") or ""))
    return out


def _image_px_size(path: Any) -> Optional[Tuple[int, int]]:
    """只读图片文件头拿 (宽, 高) 像素：PNG / JPEG / BMP / WebP；不认识返回 None。

    不改图片、不依赖 Pillow；用来按原图比例算 3D UI 立牌的高度（宽由用户给）。
    """
    try:
        data = Path(path).read_bytes()
    except Exception:
        return None
    try:
        if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
            return (int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big"))
        if data[:2] == b"\xff\xd8":
            i = 2
            while i + 4 <= len(data):
                if data[i] != 0xFF:
                    i += 1
                    continue
                while i < len(data) and data[i] == 0xFF:
                    i += 1
                if i >= len(data):
                    break
                marker = data[i]
                i += 1
                if marker in (0xD8, 0xD9):
                    continue
                if i + 2 > len(data):
                    break
                size = int.from_bytes(data[i:i + 2], "big")
                if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    if i + 7 <= len(data):
                        return (int.from_bytes(data[i + 5:i + 7], "big"), int.from_bytes(data[i + 3:i + 5], "big"))
                if size < 2:
                    break
                i += size
        if data[:2] == b"BM" and len(data) >= 26:
            return (int.from_bytes(data[18:22], "little"), abs(int.from_bytes(data[22:26], "little", signed=True)))
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and len(data) >= 30:
            chunk = data[12:16]
            if chunk == b"VP8X":
                return (1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little"))
            if chunk == b"VP8 " and len(data) >= 30:
                return (int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF)
            if chunk == b"VP8L" and len(data) >= 25:
                b = data[21:25]
                return (1 + (((b[1] & 0x3F) << 8) | b[0]), 1 + (((b[3] & 0x0F) << 10) | (b[2] << 2) | ((b[1] >> 6) & 3)))
    except Exception:
        return None
    return None


def concepts(doc: Dict[str, Any], project_dir: Optional[str] = None) -> List[Dict[str, Any]]:
    """白盒「概念图」标记（kind=concept）→ 顶层 concepts[]（UE 概念图 3D UI 的输入）。

    数据来自 `birdseye.markers[]` 的 kind=concept 与 `bubble.nodes[].concept.image`：
    - pos（米）＝工作台白盒放置点（立牌底边中点落在这里）；
    - widthM / liftM / yaw = attrs.concept_width / concept_lift / concept_yaw（默认 2 / 1 / 0）；
    - heightM 按原图比例从 widthM 算；图片找不到 / 气泡已删 → missing=true，仍带条目（UE 显示缺图卡片）；
    - image 是 level.json 里的相对路径（相对 BuildWhiteboxTool/），不写机器绝对路径，包可迁移。
    """
    nodes = ((doc.get("bubble") or {}).get("nodes") or [])
    by_id = {str(node.get("id")): node for node in nodes if isinstance(node, dict)}
    markers = ((doc.get("birdseye") or {}).get("markers") or [])
    level_dir = (Path(project_dir) / "BuildWhiteboxTool") if project_dir else None
    out: List[Dict[str, Any]] = []
    for marker in markers:
        if not isinstance(marker, dict) or marker.get("kind") != "concept":
            continue
        pos = marker.get("pos")
        if not isinstance(pos, (list, tuple)) or len(pos) != 3:
            continue
        try:
            px, py, pz = (_num(v) for v in pos)
        except (TypeError, ValueError):
            continue
        attrs = marker.get("attrs") if isinstance(marker.get("attrs"), dict) else {}
        bid = str(attrs.get("concept_bubble") or "")
        node = by_id.get(bid)
        con = node.get("concept") if isinstance(node, dict) and isinstance(node.get("concept"), dict) else {}
        image = str(con.get("image") or "")
        width_m = _num(attrs.get("concept_width"), 2.0)
        if width_m <= 0:
            width_m = 2.0
        lift_m = _num(attrs.get("concept_lift"), 1.0)
        yaw = _num(attrs.get("concept_yaw"), 0.0)
        missing = node is None or not image
        aspect = 16.0 / 9.0
        if not missing and level_dir is not None:
            try:
                image_path = Path(image)
                if not image_path.is_absolute():
                    image_path = level_dir / image_path
                if not image_path.is_file():
                    missing = True
                else:
                    size = _image_px_size(image_path)
                    if size and size[0] > 0 and size[1] > 0:
                        aspect = float(size[0]) / float(size[1])
            except Exception:
                missing = True
        out.append({
            "id": str(marker.get("id") or ""),
            "areaId": str(marker.get("areaId") or ""),
            "pos": [_round(px), _round(py), _round(pz)],
            "bubbleId": bid,
            "label": str(node.get("label") or "") if isinstance(node, dict) else "",
            "image": image,
            "missing": bool(missing),
            "widthM": _round(width_m),
            "heightM": _round(width_m / aspect),
            "liftM": _round(lift_m),
            "yaw": _round(yaw),
        })
    out.sort(key=lambda item: item["id"])
    return out


def _sunlight_param(key: str, value: Any) -> Any:
    """sunlight 单个显式参数的取值校验与归一；非法返回 None（坏值不写入构建包）。

    skyColor / sunColor 与 light_types._color 同口径：三项 0–255 的数字，四舍五入取整。
    其余字段是有限数且在 SUNLIGHT_RANGES 内，按 _round 归一。
    """
    if key in ("skyColor", "sunColor"):
        if not isinstance(value, (list, tuple)) or len(value) != 3:
            return None
        out: List[int] = []
        for item in value:
            if isinstance(item, bool) or not isinstance(item, (int, float)):
                return None
            number = float(item)
            if not math.isfinite(number) or number < 0 or number > 255:
                return None
            out.append(int(round(number)))
        return out
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number):
        return None
    low, high = SUNLIGHT_RANGES[key]
    if number < low or (high is not None and number > high):
        return None
    return _round(number)


def sunlight(doc: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """整关自然光（2026-12-27，data-model.md §3.22）→ 顶层 sunlight（非空才进包 / 哈希）。

    - 关卡没写 sunlight / 不是对象 / 空对象 → None（老关卡不进包、packageHash 逐字不变）；
    - mode / preset 坏值按「坏值忽略用默认」：uniform / day；
    - preset = day / night：继承工程级已验证参数，verified=true；六个显式字段（+ 可选 floorLight /
      sunIntensity / sunColor）一律忽略、不进包；
    - preset = custom：本关覆盖，verified=false；六个显式字段逐个校验，合法才写进 params
      （缺失 / 越界不写入，由 validate_layout.py 报 P1）；可选 floorLight / sunIntensity / sunColor 同样合法才写；
      一个合法字段都没有时不写 params。
    """
    raw = doc.get("sunlight")
    if not isinstance(raw, dict) or not raw:
        return None
    mode = raw.get("mode") if raw.get("mode") in SUNLIGHT_MODES else "uniform"
    preset = raw.get("preset") if raw.get("preset") in SUNLIGHT_PRESETS else "day"
    item: Dict[str, Any] = {
        "mode": mode,
        "preset": preset,
        "verified": preset != "custom",
    }
    if preset == "custom":
        params: Dict[str, Any] = {}
        for key in SUNLIGHT_PARAM_KEYS + SUNLIGHT_OPTIONAL_KEYS:
            normalized = _sunlight_param(key, raw.get(key))
            if normalized is not None:
                params[key] = normalized
        if params:
            item["params"] = params
    return item


def terrain_water(doc: Dict[str, Any]) -> Tuple[List[Dict[str, Any]], Dict[str, Any], List[Dict[str, Any]]]:
    """TASK-064 §12：水域三份数据都原样深拷贝、不补任何字段。

    - waterBodies[]：输入文档顶层 waterBodies[] 原样（元素按 id 排序）；
    - waterGeometry：terrain_rules.generate 返回的 dict 原样（键 = waterBodyId，按字典序插入；
      值只有 kind + polygons / paths，不补 id / waterBodyId）；
    - waterfalls[]：generate 返回的 list 原样（含 point），按 waterBodyId 再 atPoint 排序。

    仅当 waterBodies 是非空数组时才调 build_checklist + generate，且只取 waterGeometry /
    waterfalls；缺失或空数组完全不调用规则。返回结构不合法（waterGeometry 不是 dict 或值不是
    dict、waterfalls 不是 list 或元素不是 dict）直接抛 ValueError，不静默输出缺地形的包；
    规则自身抛异常照常上抛。非法水域被规则跳过不算错误（该键不出现在 waterGeometry 里）。
    """
    raw = doc.get("waterBodies")
    if not isinstance(raw, list) or not raw:
        return [], {}, []
    bodies = [json.loads(json.dumps(item, ensure_ascii=False)) for item in raw
              if isinstance(item, dict)]
    bodies.sort(key=lambda item: str(item.get("id") or ""))
    checklist = terrain_rules.build_checklist(doc)
    result = terrain_rules.generate(doc, checklist)
    if not isinstance(result, dict):
        raise ValueError("terrain_rules.generate 返回值不是 dict")
    geometry = result.get("waterGeometry")
    if not isinstance(geometry, dict) or any(not isinstance(v, dict) for v in geometry.values()):
        raise ValueError("terrain_rules.generate 的 waterGeometry 必须是 dict 且每个值是 dict")
    falls_raw = result.get("waterfalls")
    if not isinstance(falls_raw, list) or any(not isinstance(item, dict) for item in falls_raw):
        raise ValueError("terrain_rules.generate 的 waterfalls 必须是 list 且元素是 dict")
    water_geometry = {
        str(key): json.loads(json.dumps(geometry[key], ensure_ascii=False))
        for key in sorted(geometry.keys(), key=str)
    }
    waterfalls = [json.loads(json.dumps(item, ensure_ascii=False)) for item in falls_raw]
    waterfalls.sort(key=lambda item: (str(item.get("waterBodyId") or ""), _num(item.get("atPoint"), 0.0)))
    return bodies, water_geometry, waterfalls


def package_hash(payload: Dict[str, Any]) -> str:
    covered = {
        "primitives": payload.get("primitives") or [],
        "placeholders": payload.get("placeholders") or [],
        "encounters": payload.get("encounters") or [],
        "triggerZones": payload.get("triggerZones") or [],
    }
    # 老工程（没有房间工具）没有 ceilings：不进哈希，老包哈希逐字不变（2026-12-16）。
    if payload.get("ceilings"):
        covered["ceilings"] = payload["ceilings"]
    # 照明设施（TASK-059 §6.7）：照 ceilings 的做法 —— 空数组 / 缺省不进哈希，老关卡哈希逐字不变。
    if payload.get("lights"):
        covered["lights"] = payload["lights"]
    # 地形集合（TASK-064 §12-3）：照 ceilings / lights 的做法 —— 非空才纳入哈希，
    # 老关卡（无水）哈希逐字不变。山体几何改走 primitives[]（带 collision + mountain 元数据）。
    for key in ("waterBodies", "waterGeometry", "waterfalls"):
        if payload.get(key):
            covered[key] = payload[key]
    if payload.get("mechanisms"):
        covered["mechanisms"] = payload["mechanisms"]
    # 概念图 3D UI（2026-12-22）：同 ceilings / lights 的做法，非空才进哈希，老关卡逐字不变。
    if payload.get("concepts"):
        covered["concepts"] = payload["concepts"]
    # 整关自然光（2026-12-27）：同 ceilings / lights / concepts 的做法 —— 缺省 / 空不进哈希，老关卡逐字不变。
    if payload.get("sunlight"):
        covered["sunlight"] = payload["sunlight"]
    if payload.get("monsterGroups"):
        covered["monsterGroups"] = payload["monsterGroups"]
    if payload.get("monsterDesigns"):
        covered["monsterDesigns"] = payload["monsterDesigns"]
    canonical = json.dumps(covered, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def build(doc: Dict[str, Any], source_sha: str = "", tag: str = "LW_GEN_L0",
          project_dir: Optional[str] = None) -> Dict[str, Any]:
    meta = doc.get("meta") or {}
    items = primitives(doc, tag)
    by_kind: Dict[str, int] = {}
    for item in items:
        by_kind[item["kind"]] = by_kind.get(item["kind"], 0) + 1
    phs = placeholders(doc, tag)
    by_class: Dict[str, int] = {}
    for item in phs:
        by_class[item["class"]] = by_class.get(item["class"], 0) + 1
    encs = encounters(doc)
    monster_grps = monster_groups(doc)
    monster_designs_out = monster_designs(doc)
    # 天花板（2026-12-16）：不在 level.json / 工作台里画，输出到引擎前按每个房间生成。
    ceilings = ceiling_primitives(doc, tag)
    # 触发区（TASK-051 §6.1 / §12-A1）：顶层集合原样透传（深拷贝），按 id 排序保证确定性，
    # 缺省 = 空数组。只带出数据，不改任何既有块的字段顺序 / 命名 / 语义。
    zones_raw = doc.get("triggerZones")
    zones = ([json.loads(json.dumps(item, ensure_ascii=False)) for item in zones_raw
              if isinstance(item, dict)] if isinstance(zones_raw, list) else [])
    zones.sort(key=lambda item: str(item.get("id") or ""))
    # 照明设施（TASK-059 §6.7）：平行顶层集合；老关卡为 []，空数组不进 packageHash。
    lamps = lights(doc)
    # 水域 / 几何 / 瀑布（TASK-064 §12）：仅当 waterBodies 是非空数组时才调用地形规则。
    # 山体几何走 primitives[]（3c 起 payload.mountains 退役）：见 primitives()。
    water_bodies, water_geo, waterfalls = terrain_water(doc)
    # 机关线（2026-12-20）：非空才进包、才进哈希（老关卡哈希逐字不变）。
    mechs = mechanisms(doc, project_dir)
    # 白盒「概念图」→ UE 3D UI 的输入；非空才进包 / 哈希，老关卡逐字不变。
    concept_cards = concepts(doc, project_dir)
    # 整关自然光（2026-12-27）：非空才进包 / 哈希，缺省或空则老关卡逐字不变。
    sun = sunlight(doc)
    payload = {
        "schema": SCHEMA,
        "levelId": str(meta.get("levelId") or ""),
        "name": str(meta.get("name") or ""),
        "sourceVersion": int(_num(meta.get("version"), 0)),
        "sourceSha256": source_sha,
        "units": "m",
        "handedness": "left",
        "axes": {"forward": "X", "right": "Y", "up": "Z"},
        "metrics": metrics_meters(doc),
        "legend": legend_map(doc),
        "primitives": items,
        "placeholders": phs,
        "encounters": encs,
        "triggerZones": zones,
        "lights": lamps,
        "stats": {
            "primitives": len(items),
            "byKind": dict(sorted(by_kind.items())),
            "placeholders": len(phs),
            "byClass": dict(sorted(by_class.items())),
        },
    }
    if lamps:
        payload["stats"]["lights"] = len(lamps)
    if ceilings:
        payload["ceilings"] = ceilings
        payload["stats"]["ceilings"] = len(ceilings)
    # 地形集合（TASK-064 §6.5）：非空才进包、才加 stats 计数；空 / 缺省不加，老包字节不变。
    # 山体不再有顶层 mountains / stats.mountains（几何与元数据在 primitives[] 的山体条目里）。
    if water_bodies:
        payload["waterBodies"] = water_bodies
        payload["stats"]["waterBodies"] = len(water_bodies)
    if water_geo:
        payload["waterGeometry"] = water_geo
        payload["stats"]["waterGeometry"] = len(water_geo)
    if waterfalls:
        payload["waterfalls"] = waterfalls
        payload["stats"]["waterfalls"] = len(waterfalls)
    if mechs:
        payload["mechanisms"] = mechs
        payload["stats"]["mechanisms"] = len(mechs)
    if concept_cards:
        payload["concepts"] = concept_cards
        payload["stats"]["concepts"] = len(concept_cards)
    if sun:
        payload["sunlight"] = sun
        payload["stats"]["sunlight"] = 1
    if monster_grps:
        payload["monsterGroups"] = monster_grps
        payload["stats"]["monsterGroups"] = len(monster_grps)
    if monster_designs_out:
        payload["monsterDesigns"] = monster_designs_out
        payload["stats"]["monsterDesigns"] = len(monster_designs_out)
    payload["packageHash"] = package_hash(payload)
    return payload


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="level.json → 引擎无关构建包")
    parser.add_argument("level", help="level.json 路径")
    parser.add_argument("--out", help="输出路径（默认与 level.json 同目录，<编号>_构建包.json）")
    parser.add_argument("--tag", default="LW_GEN_L0", help="生成标签（默认 LW_GEN_L0）")
    parser.add_argument("--format", choices=("text", "json"), default="text")
    args = parser.parse_args(argv)

    source = Path(args.level)
    raw = source.read_bytes()
    doc = json.loads(raw.decode("utf-8-sig"))
    project_dir = source.parent.parent if source.parent.name == "BuildWhiteboxTool" else None
    payload = build(doc, hashlib.sha256(raw).hexdigest(), args.tag, project_dir=project_dir)

    level_id = payload["levelId"] or source.stem.replace("_Level", "")
    out = Path(args.out) if args.out else source.with_name(f"{level_id}_构建包.json")
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 报告里单列「未注册类」：只进 stdout（文本 / --format json），不进 payload（否则旧包字节会变）
    unregistered = content.unregistered_markers(doc)
    if args.format == "json":
        print(json.dumps({"out": str(out), "packageHash": payload["packageHash"],
                          "stats": payload["stats"], "unregistered": unregistered},
                         ensure_ascii=False))
    else:
        kinds = " / ".join(f"{k} {v}" for k, v in payload["stats"]["byKind"].items())
        classes = " / ".join(f"{k} {v}" for k, v in payload["stats"]["byClass"].items()) or "无"
        print(f"构建包：{out}")
        print(f"图元 {payload['stats']['primitives']}（{kinds}）")
        print(f"占位 {payload['stats']['placeholders']}（{classes}）")
        print(f"哈希 {payload['packageHash'][:16]}…")
        if unregistered:
            listed = " / ".join(f"{item['id']}({item['kind']})" for item in unregistered)
            print(f"未注册类 {len(unregistered)}（{listed}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())

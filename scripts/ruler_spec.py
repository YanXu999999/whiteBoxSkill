#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""level-whitebox：3C 标尺关卡规格（metrics → 十个测站）。

把 3C 换算成工程里能跑、能量、能回填的测试关卡：
- 几何用**米**（AABB，与 `birdseye.shapes` 同构，可直接喂给 `gen_ue_blockout.place_shape`）；
- 标注与判定用**厘米 / 度**；
- 左 → 右十个测站，顺序与名称固定（见 `STATION_ORDER`）。
- **命令行默认是 `ruler-level` skill 要求的展台阵列（exhibits）；旧的走廊布局必须显式 `--layout corridor`。**
  （低层 `build_spec()` 的默认仍是旧的走廊，给单测/旧调用用；用户走 CLI 就不会拿到走廊。）

不依赖 UE、不依赖第三方库，可单测、可 CI。

用法：
    # 1) 生成规格（派生文件，不要手改）
    python scripts/ruler_spec.py --metrics-json <工程>/BuildWhiteboxTool/cdo-metrics.json \\
        --out <工程>/BuildWhiteboxTool/标尺/标尺_Ruler.json \\
        --md  <工程>/design/标尺_测站表.md

    # 2) 也可以从已有的 level.json 取 metrics
    python scripts/ruler_spec.py --level-json <工程>/BuildWhiteboxTool/L01_Level.json --out ...

    # 3) 阶段 4 标尺与阶段 5 锁稿前校验：level.json 的 metrics 与标尺一致
    python scripts/ruler_spec.py --check <工程>/BuildWhiteboxTool/L01_Level.json \\
        --spec <工程>/BuildWhiteboxTool/标尺/标尺_Ruler.json

退出码：0 = 通过；1 = 规格或一致性问题；2 = 读文件失败。
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

SCHEMA = "level-whitebox/ruler/1"

# 与 `validate_layout.DEFAULT_METRICS` 保持一致；`runSpeed` 缺省时用 `walkSpeed`。
DEFAULT_METRICS = {
    "capsuleRadius": 42.0,
    "capsuleHalfHeight": 96.0,
    "walkSpeed": 600.0,
    "runSpeed": 900.0,
    "jumpZ": 420.0,
    "gravity": -1960.0,
    "apexHangTime": 0.2,
    "maxStep": 45.0,
    "maxSlopeDeg": 44.0,
    "cameraArm": 300.0,
}
METRIC_UNITS = {
    "capsuleRadius": "cm", "capsuleHalfHeight": "cm",
    "walkSpeed": "cm/s", "runSpeed": "cm/s", "jumpZ": "cm/s",
    "gravity": "cm/s^2", "apexHangTime": "s", "maxStep": "cm", "maxSlopeDeg": "度", "cameraArm": "cm",
}

# 测站顺序固定：左 → 右。id、名称、机制、判定语义改动会让参考文档与实测记录对不上。
STATION_ORDER = (
    ("R01", "门", "door"),
    ("R02", "可跳跃栏杆", "jumpable_railing"),
    ("R03", "可跳上台阶", "jumpable_step"),
    ("R04", "可上坡度", "climbable_slope"),
    ("R05", "不可跳跃栏杆/窗口", "blocked_railing_window"),
    ("R06", "不可跳上台阶", "blocked_step"),
    ("R07", "不可上坡度", "blocked_slope"),
    ("R08", "最长可跳跃距离", "max_jump_distance"),
    ("R09", "室内天花板", "ceiling"),
    ("R10", "无障碍落差", "free_step"),
)
STATION_ORDER_INDEX = {sid: index for index, (sid, _name, _mech) in enumerate(STATION_ORDER)}

# 显示站序（与现网标尺关卡一致，默认）：可 / 不可成对相邻。
# 站 id 不变（构件 label 仍是 R05_s01 等），显示编号与摆放位置按此序重排。
PAIRS_ORDER = ["R01", "R02", "R05", "R03", "R06", "R04", "R07", "R08", "R09", "R10"]

# 「不可」=「可」× 1.3：作为后续白盒的设计标准，两者必须有明显视觉差异。
BLOCKED_RATIO = 1.3
# R09 室内净高：基准 = 1.5 × 角色包络高（192 → 288 cm），再乘 CEILING_RAISE_SCALE 抬高。
# 真机跑标尺后用户拍板：基准净高太矮，抬到 1.5 倍（288 → 432 cm）；改倍数重跑规格 + 建关即可。
CEILING_BODY_SCALE = 1.5
CEILING_RAISE_SCALE = 1.5
# 高度差下限（cm）与坡度差下限（度）：让「可 / 不可」肉眼可分。
MIN_HEIGHT_GAP_CM = 20.0
MIN_SLOPE_GAP_DEG = 10.0

# 布局（米）
PITCH_M = 14.0
FLOOR_HALF_Y_M = 6.0
FLOOR_THICK_M = 0.4
PLATFORM_HALF_Y_M = 2.5
WALL_TOP_M = 3.2
SLOPE_RISE_M = 2.0
SLOPE_PLATEAU_M = 1.5

# 基础操作展台（exhibits 布局才有）：不是测站，不参与站序/站距校验，也不占十站编号。
# 蹲伏净高 = 蹲姿胶囊总高（CrouchedHalfHeight 60 × 2 = 120 cm）+ 5 cm 余量；
# 这是角色实测值，不是 metrics 派生值，换角色时要跟着改。
CROUCH_EXHIBIT_ID = "X01"
CROUCH_EXHIBIT_NAME = "蹲伏展台"
CROUCH_CROUCHED_HEIGHT_CM = 120.0
CROUCH_CLEARANCE_MARGIN_CM = 5.0
CROUCH_CLEARANCE_CM = CROUCH_CROUCHED_HEIGHT_CM + CROUCH_CLEARANCE_MARGIN_CM
CROUCH_WALL_HEIGHT_M = 2.2
CROUCH_WALL_THICK_M = 0.5
ROOM_INNER_M = 6.0
ROOM_WALL_M = 0.3
PIT_BOTTOM_M = -2.0
LABEL_Y_M = -4.3
LABEL_Z_M = 0.06
LABEL_SIZE = 44.0
# R05 窗洞表现尺寸（固定值，不参与判定）：判定只由窗台高决定。
WINDOW_WIDTH_M = 1.5
WINDOW_HEIGHT_M = 1.5
WINDOW_CENTER_Y_M = 1.2
# 平铺地面文字的旋转。UE Python 的 `unreal.Rotator` 构造参数顺序是 (roll, pitch, yaw)。
# 真机实测（UE 5.9.0）：原点、左/下对齐时文字占 YZ 平面，文字“右”= -Y、“上”= +Z；
# (pitch=90, yaw=180) 把文字放平朝上，且“右”= +Y、“上”= +X——沿 +X 跑动时正读。
# 若真机上读出来是镜像（说明文字正面在 -X 一侧），把 pitch 改成 -90 后重跑。
LABEL_PITCH_DEG = 90.0
LABEL_YAW_DEG = 180.0
LABEL_ROLL_DEG = 0.0

LEGEND = {
    # 与主图例同一套常用白盒配色：可走面近白、阻挡暗灰、坡道 / 楼梯暖沙
    "floor": {"color": [0.871, 0.859, 0.827], "label": "可走面"},
    "platform": {"color": [0.918, 0.906, 0.882], "label": "抬高面"},
    "wall": {"color": [0.451, 0.490, 0.533], "label": "阻挡"},
    "ramp": {"color": [0.824, 0.761, 0.647], "label": "坡道"},
    "stair": {"color": [0.702, 0.639, 0.518], "label": "楼梯"},
}

TOL_METRIC = {
    "capsuleRadius": 0.5, "capsuleHalfHeight": 0.5,
    "walkSpeed": 0.5, "runSpeed": 0.5, "jumpZ": 0.5,
    "gravity": 1.0, "apexHangTime": 0.01, "maxStep": 0.5, "maxSlopeDeg": 0.1, "cameraArm": 0.5,
}


# --------------------------------------------------------------------------
# 基础
# --------------------------------------------------------------------------

def _num(value: Any, fallback: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return float(fallback)


def _round(value: float, digits: int = 3) -> float:
    return round(float(value) + 0.0, digits)


def _floor5(value: float) -> float:
    """向下取整到 5 cm：保证「可」站在上限之内。"""
    return math.floor(value / 5.0) * 5.0


def _ceil5(value: float) -> float:
    """向上取整到 5 cm：保证「不可」站明确超出上限。"""
    return math.ceil(value / 5.0) * 5.0


def normalize_metrics(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """补齐默认值；`runSpeed` 缺失或非正时按 `walkSpeed` 计（工程没有冲刺）。"""
    raw = raw or {}
    metrics: Dict[str, Any] = {}
    for key, default in DEFAULT_METRICS.items():
        metrics[key] = _num(raw.get(key), default)
    for key in ("capsuleRadius", "capsuleHalfHeight", "walkSpeed", "jumpZ", "maxStep", "maxSlopeDeg"):
        if metrics[key] <= 0:
            raise ValueError("metrics.%s 必须为正数，实际 %r" % (key, raw.get(key)))
    if metrics["gravity"] >= 0:
        metrics["gravity"] = -abs(metrics["gravity"]) or DEFAULT_METRICS["gravity"]
    if metrics["apexHangTime"] < 0:
        raise ValueError("metrics.apexHangTime 不能为负，实际 %r" % raw.get("apexHangTime"))
    if _num(raw.get("runSpeed"), 0.0) <= 0:
        metrics["runSpeed"] = metrics["walkSpeed"]
    return metrics


def derive_metrics(metrics: Dict[str, Any]) -> Dict[str, float]:
    gravity = abs(_num(metrics.get("gravity"), DEFAULT_METRICS["gravity"])) or 1.0
    jump_z = _num(metrics.get("jumpZ"), DEFAULT_METRICS["jumpZ"])
    apex_hang = max(0.0, _num(metrics.get("apexHangTime"), DEFAULT_METRICS["apexHangTime"]))
    # 顶点零重力窗：窗宽 apexHangTime、关于自然顶点对称，窗内继续上飘，既加跳高也加滞空。
    jump_height = jump_z ** 2 / (2.0 * gravity) + gravity * apex_hang ** 2 / 2.0
    air_time = jump_z / gravity + apex_hang + math.sqrt(2.0 * jump_height / gravity)
    speed = _num(metrics.get("runSpeed"), _num(metrics.get("walkSpeed"), DEFAULT_METRICS["walkSpeed"]))
    return {
        "characterHeight": round(2.0 * _num(metrics.get("capsuleHalfHeight")), 2),
        "jumpHeight": round(jump_height, 2),
        "airTime": round(air_time, 4),
        "jumpDistance": round(air_time * speed, 2),
        "travelSpeed": round(speed, 2),
    }


def station_values(metrics: Dict[str, Any], derived: Dict[str, float],
                   door_width_scale: float = 1.0,
                   door_height_scale: float = 1.0,
                   blocked_min_height_cm: float = 0.0) -> Dict[str, Any]:
    """十站的关键量（厘米 / 度），全部从 metrics 推。门洞宽/高可分别放大；不可跳类可强制抬高。"""
    radius = _num(metrics["capsuleRadius"])
    half_height = _num(metrics["capsuleHalfHeight"])
    body = 2.0 * half_height
    jump_height = derived["jumpHeight"]
    jump_distance = derived["jumpDistance"]
    max_slope = _num(metrics["maxSlopeDeg"])

    rail_ok = _floor5(jump_height)
    rail_no = max(_ceil5(rail_ok * BLOCKED_RATIO), rail_ok + MIN_HEIGHT_GAP_CM)
    if blocked_min_height_cm > 0:
        # 实测「可」跳不过时按用户拍板抬高「不可」，并保留原始推导值便于追溯
        rail_no = max(rail_no, _ceil5(blocked_min_height_cm))
    slope_ok = float(math.floor(max_slope))
    slope_no = max(float(math.ceil(slope_ok * BLOCKED_RATIO)), slope_ok + MIN_SLOPE_GAP_DEG)

    return {
        "door": {
            "widthCm": _round((2.0 * radius + 20.0) * door_width_scale, 1),
            "heightCm": _round((body + 10.0) * door_height_scale, 1),
            "baseWidthCm": _round(2.0 * radius + 20.0, 1),
            "baseHeightCm": _round(body + 10.0, 1),
            "widthScale": _round(door_width_scale, 3),
            "heightScale": _round(door_height_scale, 3),
        },
        "jumpableRailing": {
            "heightCm": rail_ok,
            "basis": "jumpHeight %0.2f → 向下取整到 5 cm" % jump_height,
        },
        "jumpableStep": {
            "heightCm": rail_ok,
            "basis": "jumpHeight %0.2f → 向下取整到 5 cm" % jump_height,
        },
        "climbableSlope": {
            "slopeDeg": slope_ok,
            "riseM": SLOPE_RISE_M,
            # 水平距离按整厘米向上取整：Blockout_Ramp 的 RampSize 会被蓝图四舍五入到整厘米，
            # mm 级设置直接被吃掉（真机实测：207.2 → 207）；且 UE IsWalkable 严格比较、无容差，
            # 取整不足会把实际坡角抬过上限（207 cm → 44.0008° > 44°，「可上」站走不上）。
            "runM": math.ceil(SLOPE_RISE_M / math.tan(math.radians(slope_ok)) * 100.0) / 100.0,
            "basis": "maxSlopeDeg %0.2f → 向下取整到 1°；水平距离向上取整到 1 cm（RampSize 按整厘米量化，实际坡角 ≤ 上限）" % max_slope,
        },
        "blockedRailingWindow": {
            "heightCm": rail_no,
            "baseHeightCm": max(_ceil5(rail_ok * BLOCKED_RATIO), rail_ok + MIN_HEIGHT_GAP_CM),
            "basis": ("可跳上限 %0.0f × 1.3 → 向上取整到 5 cm" % rail_ok)
                     + (("；实测可跳过，按用户拍板抬到 %0.0f cm" % blocked_min_height_cm)
                        if blocked_min_height_cm > 0 else ""),
        },
        "blockedStep": {
            "heightCm": rail_no,
            "baseHeightCm": max(_ceil5(rail_ok * BLOCKED_RATIO), rail_ok + MIN_HEIGHT_GAP_CM),
            "basis": ("可跳上限 %0.0f × 1.3 → 向上取整到 5 cm" % rail_ok)
                     + (("；实测可跳过，按用户拍板抬到 %0.0f cm" % blocked_min_height_cm)
                        if blocked_min_height_cm > 0 else ""),
        },
        "blockedSlope": {
            "slopeDeg": slope_no,
            "riseM": SLOPE_RISE_M,
            # 水平距离按整厘米向下取整：保证实际坡角 ≥ 声明值，「不可」明确越界（RampSize 整厘米量化）。
            "runM": math.floor(SLOPE_RISE_M / math.tan(math.radians(slope_no)) * 100.0) / 100.0,
            "basis": "可上坡度 %0.0f° × 1.3 → 向上取整到 1°；水平距离向下取整到 1 cm（实际坡角 ≥ 声明值）" % slope_ok,
        },
        "maxJumpDistance": {
            "gapCm": _round(jump_distance, 1),
            "safeCm": _round(jump_distance * 0.7, 1),
            "airTime": derived["airTime"],
            "speed": derived["travelSpeed"],
            "speedBasis": derived.get("speedBasis", ""),
            "basis": "airTime %0.4f s × %0.0f cm/s（%s）" % (
                derived["airTime"], derived["travelSpeed"], derived.get("speedBasis", "")),
        },
        "ceiling": {
            "innerHeightCm": _round(CEILING_BODY_SCALE * CEILING_RAISE_SCALE * body, 1),
            "baseInnerHeightCm": _round(CEILING_BODY_SCALE * body, 1),
            "raiseScale": CEILING_RAISE_SCALE,
            "basis": "1.5 × 角色包络高 %0.0f → ×%g（用户拍板抬高）" % (body, CEILING_RAISE_SCALE),
        },
        "freeStep": {
            "heightCm": _floor5(_num(metrics["maxStep"])),
            "basis": "maxStep %0.2f → 向下取整到 5 cm" % _num(metrics["maxStep"]),
        },
    }


# --------------------------------------------------------------------------
# 几何
# --------------------------------------------------------------------------

def _box(sid: str, kind: str, x0: float, x1: float, y0: float, y1: float,
         z0: float, z1: float, station_id: str, note: str = "", rot: int = 0) -> Dict[str, Any]:
    return {
        "id": sid,
        "kind": kind,
        # stationId 给标尺自己的报告用；areaId 与 level.json 的 birdseye.shapes 同构，
        # gen_ue_blockout.place_shape 按 areaId 生成 actor 标签。
        "stationId": station_id,
        "areaId": station_id,
        "aabb": [_round(x0), _round(x1), _round(y0), _round(y1), _round(z0), _round(z1)],
        "rot": int(rot),
        "note": note,
    }


def _ramp_run(values: Dict[str, Any], key: str) -> float:
    return values[key]["runM"]


def _slope_shapes(station_id: str, xc: float, slope: Dict[str, Any], seq: int) -> List[Dict[str, Any]]:
    """一段上坡 + 平台 + 一段下坡（回到 z=0），让玩家能继续走到下一站。"""
    run = slope["runM"]
    rise = slope["riseM"]
    x_start = xc - 2.0
    up = _box("%s_s%02d" % (station_id, seq), "ramp", x_start, x_start + run,
              -PLATFORM_HALF_Y_M, PLATFORM_HALF_Y_M, 0.0, rise, station_id,
              "上坡 %0.0f°（升 %.1f m / 水平 %.2f m）" % (slope["slopeDeg"], rise, run))
    plateau_end = x_start + run + SLOPE_PLATEAU_M
    plateau = _box("%s_s%02d" % (station_id, seq + 1), "floor", x_start + run, plateau_end,
                   -PLATFORM_HALF_Y_M, PLATFORM_HALF_Y_M, 0.0, rise, station_id, "坡顶平台")
    down = _box("%s_s%02d" % (station_id, seq + 2), "ramp", plateau_end, plateau_end + run,
                -PLATFORM_HALF_Y_M, PLATFORM_HALF_Y_M, 0.0, rise, station_id,
                "下坡（rot=180，回到 z=0）", rot=180)
    return [up, plateau, down]


def _apply_layout(spec: Dict[str, Any], axis: str, base_z: float, terrain: bool) -> Dict[str, Any]:
    """落布：z 整体下移、可选 90° 旋到 +Y、可选在走道下画地形。"""
    layout = spec.setdefault("layout", {})
    for shape in spec.get("shapes") or []:
        box = shape.get("aabb")
        if isinstance(box, list) and len(box) == 6 and abs(base_z) > 1e-9:
            box[4] = _round(box[4] + base_z)
            box[5] = _round(box[5] + base_z)
    for label in spec.get("labels") or []:
        if abs(base_z) > 1e-9:
            label["z"] = _round(_num(label.get("z")) + base_z)
    spawn = layout.setdefault("spawn", {})
    # 出生点永远比走道顶面高 1 m：base_z 是走道顶面，spawn 用绝对标高。
    spawn["z"] = _round(base_z + 1.0)
    if str(axis).lower() == "y":
        for shape in spec.get("shapes") or []:
            box = shape.get("aabb")
            if isinstance(box, list) and len(box) == 6:
                shape["aabb"] = [box[2], box[3], box[0], box[1], box[4], box[5]]
        for label in spec.get("labels") or []:
            lx, ly = _num(label.get("x")), _num(label.get("y"))
            label["x"], label["y"] = _round(ly), _round(lx)
            label["yaw"] = _round((_num(label.get("yaw")) + 90.0) % 360.0, 1)
        for station in spec.get("stations") or []:
            station["x"], station["y"] = 0.0, _round(_num(station.get("x")))
        spawn["x"], spawn["y"] = _round(_num(spawn.get("y"))), _round(_num(spawn.get("x")))
        spawn["yaw"] = 90.0
        layout["axis"] = "y"
        layout["curve"] = "沿 +Y 从左到右，间距 %0.0f m" % PITCH_M
        layout.setdefault("labelRotation", {})["yaw"] = 270.0
    else:
        layout["axis"] = "x"
    layout["baseZ"] = _round(base_z)
    layout["terrain"] = {"enabled": bool(terrain), "z": _round(base_z - 1.0), "sizeM": 300}
    return spec


def _crouch_exhibit(yc: float, pad_m: float, base_z: float,
                    door_width_cm: float) -> Dict[str, Any]:
    """蹲伏展台（非测站）：一块 20×20 展台 + 一道净高 125 cm 的矮门墙。

    门洞宽度沿用 R01 的净宽（默认 2r+20 再乘门洞放大系数），高度 = 蹲姿胶囊总高 + 5 cm。
    站立（192 cm 包络）过不去、蹲下可过，用来验证「蹲」这个基础操作本身。
    """
    half_pad = pad_m / 2.0
    half_open = door_width_cm / 200.0
    wall_y0 = yc - CROUCH_WALL_THICK_M / 2.0
    wall_y1 = yc + CROUCH_WALL_THICK_M / 2.0
    z_open = base_z + CROUCH_CLEARANCE_CM / 100.0
    z_top = base_z + CROUCH_WALL_HEIGHT_M
    sid = CROUCH_EXHIBIT_ID
    shapes = [
        _box(sid + "_pad", "floor", -half_pad, half_pad, yc - half_pad, yc + half_pad,
             base_z - FLOOR_THICK_M, base_z, sid, "展台地面"),
        _box(sid + "_s01", "wall", -PLATFORM_HALF_Y_M, -half_open, wall_y0, wall_y1,
             base_z, z_top, sid, "左门垛"),
        _box(sid + "_s02", "wall", half_open, PLATFORM_HALF_Y_M, wall_y0, wall_y1,
             base_z, z_top, sid, "右门垛"),
        _box(sid + "_s03", "wall", -half_open, half_open, wall_y0, wall_y1,
             z_open, z_top, sid, "门楣（净高 %.0f）" % CROUCH_CLEARANCE_CM),
    ]
    lines = [
        "%s（非测站）" % CROUCH_EXHIBIT_NAME,
        "净高 %s / 净宽 %s cm" % (_fmt(CROUCH_CLEARANCE_CM), _fmt(round(door_width_cm))),
        "按住左 Ctrl 蹲下，松开站起；站立 192 过不去",
    ]
    label = {
        "id": sid + "_t01",
        "stationId": sid,
        "text": "\n".join(lines),
        "lines": lines,
        "x": _round(-half_pad - 2.0),
        "y": _round(yc),
        "z": _round(base_z + 0.06),
        "size": LABEL_SIZE,
        "pitch": LABEL_PITCH_DEG,
        "yaw": LABEL_YAW_DEG,
        "roll": LABEL_ROLL_DEG,
    }
    values = {
        "id": sid,
        "name": CROUCH_EXHIBIT_NAME,
        "clearanceCm": _round(CROUCH_CLEARANCE_CM),
        "crouchedHeightCm": _round(CROUCH_CROUCHED_HEIGHT_CM),
        "marginCm": _round(CROUCH_CLEARANCE_MARGIN_CM),
        "doorWidthCm": _round(door_width_cm),
        "wallHeightCm": _round(CROUCH_WALL_HEIGHT_M * 100.0),
        "wallThicknessCm": _round(CROUCH_WALL_THICK_M * 100.0),
        "verdict": "蹲下可通过（净高 %s）；站立不可通过（包络 %s）" % (
            _fmt(CROUCH_CLEARANCE_CM), _fmt(round(2.0 * 96.0))),
        "basis": "蹲姿胶囊总高 %s + 余量 %s" % (
            _fmt(CROUCH_CROUCHED_HEIGHT_CM), _fmt(CROUCH_CLEARANCE_MARGIN_CM)),
        "labelId": label["id"],
        "shapeIds": [shape["id"] for shape in shapes],
    }
    return {"shapes": shapes, "label": label, "values": values}


def _apply_exhibits(spec: Dict[str, Any], pad_m: float, gap_m: float, base_z: float,
                    order: Optional[List[str]] = None) -> Dict[str, Any]:
    """展台布局：每站一块 20×20 地面，沿 +Y 一字排开，区与区之间留空；文字放各站前缘（西侧）。"""
    pitch = pad_m + gap_m
    layout = spec.setdefault("layout", {})
    by_station: Dict[str, List[Dict[str, Any]]] = {}
    for shape in spec.get("shapes") or []:
        by_station.setdefault(str(shape.get("stationId")), []).append(shape)
    labels = spec.get("labels") or []
    label_by_station = {str(label.get("stationId")): label for label in labels}
    shapes: List[Dict[str, Any]] = []
    all_stations = spec.get("stations") or []
    station_by_id = {str(station.get("id")): station for station in all_stations}
    order_ids = [str(sid) for sid in (order or list(station_by_id)) if str(sid) in station_by_id]
    order_ids += [sid for sid in station_by_id if sid not in order_ids]
    stations = [station_by_id[sid] for sid in order_ids]
    spec["stations"] = stations
    gap = _num((spec.get("values") or {}).get("maxJumpDistance", {}).get("gapCm")) / 100.0

    for index, station in enumerate(stations):
        sid = str(station.get("id"))
        yc = index * pitch
        dx = -PITCH_M * STATION_ORDER_INDEX.get(sid, index)
        # R08 的旧构件（坑底/回程坡）在展台模式下改成两块地面 + 起落线
        station_shapes = [] if sid == "R08" else by_station.get(sid, [])
        for shape in station_shapes:
            box = shape.get("aabb")
            if isinstance(box, list) and len(box) == 6:
                box[0] = _round(box[0] + dx)
                box[1] = _round(box[1] + dx)
                box[2] = _round(box[2] + yc)
                box[3] = _round(box[3] + yc)
                box[4] = _round(box[4] + base_z)
                box[5] = _round(box[5] + base_z)
            shapes.append(shape)
        half_pad = pad_m / 2.0
        if sid == "R08":
            half_gap = gap / 2.0
            shapes.append(_box(sid + "_pad_w", "floor", -half_pad, -half_gap, yc - half_pad, yc + half_pad,
                               base_z - 0.4, base_z, sid, "展台地面（西，跳距起跳侧）"))
            shapes.append(_box(sid + "_pad_e", "floor", half_gap, half_pad, yc - half_pad, yc + half_pad,
                               base_z - 0.4, base_z, sid, "展台地面（东，落地侧）"))
            shapes.append(_box(sid + "_line_takeoff", "prop", -half_gap - 0.06, -half_gap + 0.06,
                               yc - 3.0, yc + 3.0, base_z, base_z + 0.03, sid, "起跳线"))
            shapes.append(_box(sid + "_line_land", "prop", half_gap - 0.06, half_gap + 0.06,
                               yc - 3.0, yc + 3.0, base_z, base_z + 0.03, sid, "落地线"))
        else:
            shapes.append(_box(sid + "_pad", "floor", -half_pad, half_pad, yc - half_pad, yc + half_pad,
                               base_z - 0.4, base_z, sid, "展台地面"))
        label = label_by_station.get(sid)
        if label is not None:
            label["x"] = _round(-half_pad - 2.0)
            label["y"] = _round(yc)
            label["z"] = _round(base_z + 0.06)
            label["yaw"] = 180.0
            # 按新顺序重排编号（站 id 不变，编号按摆放顺序走）
            lines = list(label.get("lines") or [])
            if lines:
                lines[0] = "%02d %s" % (index + 1, station.get("name", ""))
                label["lines"] = lines
                label["text"] = "\n".join(lines)
        station["x"], station["y"] = 0.0, _round(yc)
        station["index"] = index + 1

    intro = label_by_station.get("R00")
    if intro is not None:
        intro["x"] = _round(-pad_m / 2.0 - 2.0)
        intro["y"] = _round(-pad_m)
        intro["z"] = _round(base_z + 0.06)
        intro["yaw"] = 180.0

    # 蹲伏展台：排在最后一块展台；不是测站，不占十站编号。
    exhibit_y = len(stations) * pitch
    door_width = _num(((spec.get("values") or {}).get("door") or {}).get("widthCm"),
                      2.0 * _num((spec.get("metrics") or {}).get("capsuleRadius")) + 20.0)
    exhibit = _crouch_exhibit(exhibit_y, pad_m, base_z, door_width)
    shapes.extend(exhibit["shapes"])
    labels.append(exhibit["label"])
    spec.setdefault("values", {})["crouchExhibit"] = exhibit["values"]
    layout["exhibitCount"] = 1
    layout["exhibits"] = [{
        "id": CROUCH_EXHIBIT_ID,
        "name": CROUCH_EXHIBIT_NAME,
        "y": _round(exhibit_y),
        "labelId": exhibit["label"]["id"],
        "shapeIds": exhibit["values"]["shapeIds"],
    }]
    spec.setdefault("notes", []).append(
        "蹲伏展台（X01）是基础操作展台，不是测站：不占十站编号，不参与站序与站距校验。")

    spec["shapes"] = shapes
    spec.setdefault("layout", {})["axis"] = "y"
    layout["mode"] = "exhibits"
    layout["padM"] = _round(pad_m)
    layout["gapM"] = _round(gap_m)
    layout["pitchM"] = _round(pitch)
    layout["stationOrder"] = order_ids
    layout["baseZ"] = _round(base_z)
    layout["curve"] = "10 块测站展台 + 1 块蹲伏展台沿 +Y 一字排开，区间留 %0.0f m 空；每块 %0.0f×%0.0f m，面朝 -X 通道" % (gap_m, pad_m, pad_m)
    layout["terrain"] = {"enabled": True, "z": _round(base_z - 0.01), "sizeM": 400}
    spawn = layout.setdefault("spawn", {})
    spawn.update({"x": _round(-pad_m / 2.0 - 3.0), "y": _round(-pad_m / 2.0 - 4.0),
                  "z": _round(base_z + 1.0), "yaw": 0.0})
    return spec


def _apply_corridor_order(spec: Dict[str, Any], order_ids: List[str]) -> Dict[str, Any]:
    """走廊布局按显示站序重排：站 id 不变，X 位置与地面编号跟随摆放顺序。
    在 _apply_layout 之前调用（基础 X 坐标系），轴旋转交给 _apply_layout。"""
    station_by_id = {str(s.get("id")): s for s in spec.get("stations") or []}
    order_ids = [sid for sid in order_ids if sid in station_by_id]
    order_ids += [sid for sid in station_by_id if sid not in order_ids]
    stations = [station_by_id[sid] for sid in order_ids]
    spec["stations"] = stations
    dx_by_sid: Dict[str, float] = {}
    for index, station in enumerate(stations):
        sid = str(station.get("id"))
        dx = PITCH_M * (index - STATION_ORDER_INDEX.get(sid, index))
        dx_by_sid[sid] = dx
        station["x"] = _round(_num(station.get("x")) + dx)
        station["index"] = index + 1
    for shape in spec.get("shapes") or []:
        dx = dx_by_sid.get(str(shape.get("stationId")))
        if dx:
            box = shape.get("aabb")
            if isinstance(box, list) and len(box) == 6:
                box[0] = _round(box[0] + dx)
                box[1] = _round(box[1] + dx)
    for label in spec.get("labels") or []:
        sid = str(label.get("stationId"))
        if sid not in dx_by_sid:
            continue
        label["x"] = _round(_num(label.get("x")) + dx_by_sid[sid])
        lines = list(label.get("lines") or [])
        if lines:
            lines[0] = "%02d %s" % (station_by_id[sid]["index"], station_by_id[sid].get("name", ""))
            label["lines"] = lines
            label["text"] = "\n".join(lines)
    spec.setdefault("layout", {})["stationOrder"] = order_ids
    return spec


CALIBRATION_FIELDS = (
    ("doorWidthScale", "门洞净宽缩放"),
    ("doorHeightScale", "门洞净高缩放"),
    ("blockedMinHeightCm", "「不可跳」类最低高度（cm）"),
)


def read_calibration_from_spec(path: str) -> Dict[str, Any]:
    """从一份「上次实测通过」的标尺规格里取门槛校准（只取这三个显式校准字段）。

    取的是**缩放/抬档值**本身（不按新 metrics 重算），其余门槛仍由本次 metrics 推。
    旧规格没有这三个字段（或值为 0/1）时按无校准处理。
    """
    doc = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if not isinstance(doc, dict) or not isinstance(doc.get("layout"), dict):
        raise ValueError("不是标尺规格（缺 layout）：%s" % path)
    layout = doc["layout"]
    return {
        "source": str(path),
        "doorWidthScale": _num(layout.get("doorWidthScale"), 1.0) or 1.0,
        "doorHeightScale": _num(layout.get("doorHeightScale"), 1.0) or 1.0,
        "blockedMinHeightCm": max(0.0, _num(layout.get("blockedMinHeightCm"), 0.0)),
    }


def build_spec(metrics: Optional[Dict[str, Any]] = None, source: str = "",
               speed_source: str = "", axis: str = "x", base_z: float = 0.0,
               terrain: bool = False, layout_mode: str = "corridor",
               pad_m: float = 20.0, gap_m: float = 4.0, order_mode: str = "pairs",
               door_width_scale: float = 1.0, door_height_scale: float = 1.0,
               door_scale: Optional[float] = None,
               blocked_min_height_cm: float = 0.0,
               calibration: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """metrics → 标尺关卡规格（纯数据，可直接写 JSON）。

    calibration 只是「本次带入的校准来源记录」（来自哪份旧规格、哪些字段沿用了），
    实际生效值仍通过 door_width_scale / door_height_scale / blocked_min_height_cm 传入。
    """
    normalized = normalize_metrics(metrics)
    derived = derive_metrics(normalized)
    if not speed_source:
        speed_source = "runSpeed" if normalized["runSpeed"] > normalized["walkSpeed"] + 0.01 else "walkSpeed"
    derived["speedBasis"] = "runSpeed" if speed_source == "runSpeed" else "walkSpeed（无冲刺）"
    if door_scale is not None:
        door_width_scale = door_height_scale = float(door_scale)
    values = station_values(normalized, derived, door_width_scale, door_height_scale,
                            blocked_min_height_cm)

    shapes: List[Dict[str, Any]] = []
    labels: List[Dict[str, Any]] = []
    stations: List[Dict[str, Any]] = []

    xs = [PITCH_M * index for index in range(len(STATION_ORDER))]
    pit_index = next(i for i, (_, _, mech) in enumerate(STATION_ORDER) if mech == "max_jump_distance")
    pit_x = xs[pit_index]
    pit_gap_m = values["maxJumpDistance"]["gapCm"] / 100.0

    # 地面：跳过跳距坑，拆成东西两块。
    shapes.append(_box("R00_s01", "floor", xs[0] - 10.0, pit_x,
                       -FLOOR_HALF_Y_M, FLOOR_HALF_Y_M, -FLOOR_THICK_M, 0.0,
                       "R00", "主走道（西）"))
    shapes.append(_box("R00_s02", "floor", pit_x + pit_gap_m, xs[-1] + 8.0,
                       -FLOOR_HALF_Y_M, FLOOR_HALF_Y_M, -FLOOR_THICK_M, 0.0,
                       "R00", "主走道（东）"))
    # 边界墙：防止测试时走出走道掉进虚空；高度盖住跳距坑（坑底 -2 m）。
    shapes.append(_box("R00_s03", "wall", xs[0] - 10.0, xs[-1] + 8.0,
                       -FLOOR_HALF_Y_M - 0.3, -FLOOR_HALF_Y_M, PIT_BOTTOM_M - 0.5, 3.0,
                       "R00", "边界墙（南）"))
    shapes.append(_box("R00_s04", "wall", xs[0] - 10.0, xs[-1] + 8.0,
                       FLOOR_HALF_Y_M, FLOOR_HALF_Y_M + 0.3, PIT_BOTTOM_M - 0.5, 3.0,
                       "R00", "边界墙（北）"))

    for index, (sid, name, mechanism) in enumerate(STATION_ORDER):
        xc = xs[index]
        st_shapes: List[Dict[str, Any]] = []
        values_for_station: Dict[str, Any] = {}

        if mechanism == "door":
            door = values["door"]
            half_w = door["widthCm"] / 100.0 / 2.0
            height = door["heightCm"] / 100.0
            wall_top = max(WALL_TOP_M, height + 0.5)
            x0, x1 = xc - 0.3, xc + 0.3
            st_shapes = [
                _box(sid + "_s01", "wall", x0, x1, -PLATFORM_HALF_Y_M, -half_w, 0.0, wall_top, sid, "门垛（左）"),
                _box(sid + "_s02", "wall", x0, x1, half_w, PLATFORM_HALF_Y_M, 0.0, wall_top, sid, "门垛（右）"),
                _box(sid + "_s03", "wall", x0, x1, -half_w, half_w, height, wall_top, sid, "门楣"),
            ]
            values_for_station = dict(door)
            verdict = "可通行（最小门洞）"

        elif mechanism == "jumpable_railing":
            h = values["jumpableRailing"]["heightCm"] / 100.0
            st_shapes = [_box(sid + "_s01", "wall", xc - 0.1, xc + 0.1,
                              -PLATFORM_HALF_Y_M, PLATFORM_HALF_Y_M, 0.0, h, sid,
                              "可跳越栏杆（3C 上限）")]
            values_for_station = dict(values["jumpableRailing"])
            verdict = "可跳越（上限）"

        elif mechanism == "jumpable_step":
            h = values["jumpableStep"]["heightCm"] / 100.0
            st_shapes = [_box(sid + "_s01", "platform", xc, xc + 6.0,
                              -PLATFORM_HALF_Y_M, PLATFORM_HALF_Y_M, 0.0, h, sid,
                              "可跳上台阶（3C 上限）")]
            values_for_station = dict(values["jumpableStep"])
            verdict = "可跳上（上限）"

        elif mechanism == "climbable_slope":
            st_shapes = _slope_shapes(sid, xc, values["climbableSlope"], 1)
            values_for_station = dict(values["climbableSlope"])
            verdict = "可上（maxSlopeDeg）"

        elif mechanism == "blocked_railing_window":
            blocked = values["blockedRailingWindow"]
            h = blocked["heightCm"] / 100.0
            sill, top = h, h + WINDOW_HEIGHT_M
            x0, x1 = xc - 0.3, xc + 0.3
            wy0 = WINDOW_CENTER_Y_M - WINDOW_WIDTH_M / 2.0
            wy1 = WINDOW_CENTER_Y_M + WINDOW_WIDTH_M / 2.0
            st_shapes = [
                _box(sid + "_s01", "wall", xc - 0.1, xc + 0.1,
                     -PLATFORM_HALF_Y_M, 0.0, 0.0, h, sid, "不可跳越栏杆"),
                _box(sid + "_s02", "wall", x0, x1, 0.0, wy0, 0.0, 3.0, sid, "窗墙（左垛）"),
                _box(sid + "_s03", "wall", x0, x1, wy1, PLATFORM_HALF_Y_M, 0.0, 3.0, sid, "窗墙（右垛）"),
                _box(sid + "_s04", "wall", x0, x1, wy0, wy1, 0.0, sill, sid, "窗台"),
                _box(sid + "_s05", "wall", x0, x1, wy0, wy1, top, 3.0, sid, "窗楣"),
            ]
            values_for_station = dict(blocked)
            values_for_station["windowSillCm"] = blocked["heightCm"]
            values_for_station["windowTopCm"] = _round(blocked["heightCm"] + WINDOW_HEIGHT_M * 100.0, 1)
            verdict = "不可跳越（上限 ×1.3）"

        elif mechanism == "blocked_step":
            h = values["blockedStep"]["heightCm"] / 100.0
            st_shapes = [_box(sid + "_s01", "platform", xc, xc + 6.0,
                              -PLATFORM_HALF_Y_M, PLATFORM_HALF_Y_M, 0.0, h, sid,
                              "不可跳上台阶（上限 ×1.3）")]
            values_for_station = dict(values["blockedStep"])
            verdict = "不可跳上（上限 ×1.3）"

        elif mechanism == "blocked_slope":
            st_shapes = _slope_shapes(sid, xc, values["blockedSlope"], 1)
            values_for_station = dict(values["blockedSlope"])
            verdict = "不可上（上限 ×1.3）"

        elif mechanism == "max_jump_distance":
            jump = values["maxJumpDistance"]
            if terrain:
                # 有地形时坑底就是地形面（比走道低 1 m），只保留一段回程坡。
                st_shapes = [
                    _box(sid + "_s01", "ramp", xc + 0.5, xc + pit_gap_m, 3.0, 5.0,
                         -1.0, 0.0, sid, "坑内回程坡（接地形，落差 1 m）"),
                ]
            else:
                st_shapes = [
                    _box(sid + "_s01", "floor", xc, xc + pit_gap_m, -FLOOR_HALF_Y_M, FLOOR_HALF_Y_M,
                         PIT_BOTTOM_M - FLOOR_THICK_M, PIT_BOTTOM_M, sid, "坑底（掉下去可走回）"),
                    _box(sid + "_s02", "ramp", xc + 0.5, xc + pit_gap_m, 3.0, 5.0,
                         PIT_BOTTOM_M, 0.0, sid, "坑内回程坡"),
                ]
            values_for_station = dict(jump)
            verdict = "理论极限（0.7 安全跨距 %0.0f cm）" % jump["safeCm"]

        elif mechanism == "ceiling":
            ceiling = values["ceiling"]
            h = ceiling["innerHeightCm"] / 100.0
            half = ROOM_INNER_M / 2.0
            wall = ROOM_WALL_M
            door_w = values["door"]["widthCm"] / 100.0
            door_h = values["door"]["heightCm"] / 100.0
            room_top = max(3.0, door_h + 0.5, h + 0.5)
            st_shapes = [
                _box(sid + "_s01", "wall", xc - half - wall, xc - half, -half, -door_w / 2, 0.0, room_top, sid, "门侧墙（西，左）"),
                _box(sid + "_s02", "wall", xc - half - wall, xc - half, door_w / 2, half, 0.0, room_top, sid, "门侧墙（西，右）"),
                _box(sid + "_s03", "wall", xc - half - wall, xc - half, -door_w / 2, door_w / 2, door_h, room_top, sid, "门楣（西）"),
                _box(sid + "_s04", "wall", xc + half, xc + half + wall, -half, half, 0.0, room_top, sid, "东墙"),
                _box(sid + "_s05", "wall", xc - half - wall, xc + half + wall, half, half + wall, 0.0, room_top, sid, "北墙"),
                _box(sid + "_s06", "wall", xc - half - wall, xc + half + wall, -half - wall, -half, 0.0, room_top, sid, "南墙"),
                _box(sid + "_s07", "platform", xc - half, xc + half, -half, half, h, room_top, sid,
                     "天花板（净高 %.0f cm = 1.5 × 基准 %.0f）" % (
                         ceiling["innerHeightCm"], ceiling.get("baseInnerHeightCm", ceiling["innerHeightCm"]))),
            ]
            values_for_station = dict(ceiling)
            verdict = "最小室内净高"

        elif mechanism == "free_step":
            h = values["freeStep"]["heightCm"] / 100.0
            st_shapes = [_box(sid + "_s01", "platform", xc, xc + 6.0,
                              -PLATFORM_HALF_Y_M, PLATFORM_HALF_Y_M, 0.0, h, sid,
                              "无障碍落差（maxStep，走上去不跳）")]
            values_for_station = dict(values["freeStep"])
            verdict = "可走上（不用跳）"

        else:  # pragma: no cover - STATION_ORDER 固定，不会到这里
            raise ValueError("未知测站机制：%s" % mechanism)

        shapes.extend(st_shapes)
        label_x = xc if mechanism != "max_jump_distance" else xc - 2.5
        lines = _label_lines(index + 1, name, mechanism, values_for_station, verdict)
        label = {
            "id": sid + "_t01",
            "stationId": sid,
            "text": "\n".join(lines),
            "lines": lines,
            "x": _round(label_x),
            "y": LABEL_Y_M,
            "z": LABEL_Z_M,
            "size": LABEL_SIZE,
            "pitch": LABEL_PITCH_DEG,
            "yaw": LABEL_YAW_DEG,
            "roll": LABEL_ROLL_DEG,
        }
        labels.append(label)

        stations.append({
            "id": sid,
            "index": index + 1,
            "name": name,
            "mechanism": mechanism,
            "x": _round(xc),
            "verdict": verdict,
            "values": values_for_station,
            "labelId": label["id"],
            "shapeIds": [shape["id"] for shape in st_shapes],
        })

    labels.insert(0, {
        "id": "R00_t01",
        "stationId": "R00",
        "text": "3C 标尺\n10 站\n从起点沿路跑，逐站验证",
        "lines": ["3C 标尺", "10 站", "从起点沿路跑，逐站验证"],
        "x": _round(xs[0] - 8.0),
        "y": LABEL_Y_M,
        "z": LABEL_Z_M,
        "size": LABEL_SIZE + 8.0,
        "pitch": LABEL_PITCH_DEG,
        "yaw": LABEL_YAW_DEG,
        "roll": LABEL_ROLL_DEG,
    })

    spec = {
        "schema": SCHEMA,
        "source": source,
        "units": {"geometry": "m", "values": "cm", "slope": "deg"},
        "metrics": normalized,
        "derived": derived,
        "values": values,
        "layout": {
            "pitchM": PITCH_M,
            "corridorHalfWidthM": FLOOR_HALF_Y_M,
            "platformHalfWidthM": PLATFORM_HALF_Y_M,
            "labelY": LABEL_Y_M,
            "labelZ": LABEL_Z_M,
            "labelSize": LABEL_SIZE,
            "labelRotation": {"pitch": LABEL_PITCH_DEG, "yaw": LABEL_YAW_DEG, "roll": LABEL_ROLL_DEG},
            "spawn": {"x": _round(xs[0] - 8.0), "y": 0.0, "z": 0.05, "yaw": 0.0},
            "stationCount": len(STATION_ORDER),
            "doorWidthScale": _round(door_width_scale, 3),
            "doorHeightScale": _round(door_height_scale, 3),
            "blockedMinHeightCm": _round(blocked_min_height_cm, 1),
            "curve": "沿 +X 从左到右，间距 %0.0f m" % PITCH_M,
        },
        "legend": LEGEND,
        "stations": stations,
        "shapes": shapes,
        "labels": labels,
        "checks": [],
        "notes": [
            "几何单位米，数值单位厘米；AABB 与 level.json 的 birdseye.shapes 同构。",
            "「可」= 3C 上限，「不可」= 可 × 1.3：作为后续白盒的设计标准。",
            "地面文字是 TextRenderActor，平铺（pitch %g），真机回读确认朝向。" % LABEL_PITCH_DEG,
        ],
    }
    if str(layout_mode).lower() == "exhibits":
        if str(order_mode).lower() == "pairs":
            order = list(PAIRS_ORDER)
        else:
            order = [sid for sid, _name, _mech in STATION_ORDER]
        _apply_exhibits(spec, pad_m, gap_m, base_z, order)
    else:
        if str(order_mode).lower() == "pairs":
            _apply_corridor_order(spec, list(PAIRS_ORDER))
        _apply_layout(spec, axis, base_z, terrain)
    if calibration:
        effective = {
            "doorWidthScale": _round(door_width_scale, 3),
            "doorHeightScale": _round(door_height_scale, 3),
            "blockedMinHeightCm": _round(blocked_min_height_cm, 1),
        }
        spec["layout"]["calibration"] = {
            "fromSpec": str(calibration.get("source") or ""),
            "inheritedFields": list(calibration.get("inheritedFields") or []),
            "overriddenByCli": list(calibration.get("overriddenByCli") or []),
            "effective": effective,
        }
        applied = list(calibration.get("inheritedFields") or [])
        if applied:
            spec["notes"].append(
                "门槛校准沿用自 %s（%s）；其余门槛按本次 metrics 重算。校准是本次显式带入的，"
                "换角色要按实测重新确认。" % (
                    calibration.get("source") or "旧规格",
                    "、".join("%s=%g" % (key, effective[key]) for key in applied)))
    spec["checks"] = validate_spec(spec)
    return spec


def _station_axis(spec: Dict[str, Any]) -> str:
    return str((spec.get("layout") or {}).get("axis") or "x").lower()


def _label_lines(index: int, name: str, mechanism: str, values: Dict[str, Any], verdict: str) -> List[str]:
    title = "%02d %s" % (index, name)
    if mechanism == "door":
        detail = "净宽 %d / 净高 %d cm" % (round(values["widthCm"]), round(values["heightCm"]))
    elif mechanism in ("jumpable_railing", "jumpable_step"):
        detail = "高度 %d cm（3C 上限）" % round(values["heightCm"])
    elif mechanism == "climbable_slope":
        detail = "%d°  升 %.1f m / 水平 %.2f m" % (round(values["slopeDeg"]), values["riseM"], values["runM"])
    elif mechanism == "blocked_railing_window":
        detail = "栏杆 %d / 窗台 %d cm" % (round(values["heightCm"]), round(values["windowSillCm"]))
    elif mechanism == "blocked_step":
        detail = "高度 %d cm（上限 ×1.3）" % round(values["heightCm"])
    elif mechanism == "blocked_slope":
        detail = "%d°  升 %.1f m / 水平 %.2f m" % (round(values["slopeDeg"]), values["riseM"], values["runM"])
    elif mechanism == "max_jump_distance":
        detail = "%d cm（%.2f s × %d cm/s）" % (round(values["gapCm"]), values["airTime"], round(values["speed"]))
    elif mechanism == "ceiling":
        detail = "净高 %d cm（基准 %d × %g）" % (
            round(values["innerHeightCm"]),
            round(values.get("baseInnerHeightCm") or values["innerHeightCm"]),
            values.get("raiseScale") or 1.0)
    elif mechanism == "free_step":
        detail = "落差 %d cm（maxStep）" % round(values["heightCm"])
    else:  # pragma: no cover
        detail = ""
    return [title, detail, verdict]


# --------------------------------------------------------------------------
# 校验
# --------------------------------------------------------------------------

def _issue(code: str, message: str, ref: str = "") -> Dict[str, str]:
    return {"code": code, "level": "P0", "message": message, "refId": ref}


def _aabb_valid(box: Sequence[float]) -> bool:
    return len(box) == 6 and box[0] < box[1] and box[2] < box[3] and box[4] < box[5]


def _overlap_volume(a: Sequence[float], b: Sequence[float]) -> float:
    dx = min(a[1], b[1]) - max(a[0], b[0])
    dy = min(a[3], b[3]) - max(a[2], b[2])
    dz = min(a[5], b[5]) - max(a[4], b[4])
    if dx <= 0 or dy <= 0 or dz <= 0:
        return 0.0
    return dx * dy * dz


def validate_spec(spec: Dict[str, Any]) -> List[Dict[str, str]]:
    """规格自检：顺序、可/不可差异、标签、几何。返回问题列表（空 = 通过）。"""
    issues: List[Dict[str, str]] = []
    stations = spec.get("stations") or []
    shapes = spec.get("shapes") or []
    labels = spec.get("labels") or []
    values = spec.get("values") or {}

    expected_ids = list((spec.get("layout") or {}).get("stationOrder")
                        or [item[0] for item in STATION_ORDER])
    got_ids = [station.get("id") for station in stations]
    if got_ids != expected_ids:
        issues.append(_issue("STATION_ORDER", "测站顺序应为 %s，实际 %s" % (expected_ids, got_ids)))

    axis_coord = "y" if _station_axis(spec) == "y" else "x"
    pitch = _num((spec.get("layout") or {}).get("pitchM"), PITCH_M)
    xs = [station.get(axis_coord, 0.0) for station in stations]
    for index in range(1, len(xs)):
        if xs[index] - xs[index - 1] <= 0:
            issues.append(_issue("STATION_X", "测站 %s 不在 %s 的 %s+ 一侧"
                                 % (got_ids[index], got_ids[index - 1], axis_coord)))
        elif abs((xs[index] - xs[index - 1]) - pitch) > 0.01:
            issues.append(_issue("STATION_PITCH", "测站 %s 与上一站间距 %0.2f m，应为 %0.0f m"
                                 % (got_ids[index], xs[index] - xs[index - 1], pitch)))

    # 可 / 不可 的差异：≥ 1.3 倍，且绝对差够肉眼分辨。
    pairs = (
        ("jumpableRailing", "blockedRailingWindow"),
        ("jumpableStep", "blockedStep"),
        ("climbableSlope", "blockedSlope"),
    )
    for ok_key, no_key in pairs:
        ok_value = values.get(ok_key) or {}
        no_value = values.get(no_key) or {}
        if ok_key == "climbableSlope":
            ok, no = ok_value.get("slopeDeg", 0.0), no_value.get("slopeDeg", 0.0)
            if no < ok * BLOCKED_RATIO - 0.001:
                issues.append(_issue("BLOCKED_RATIO", "%s %s°.1f < %s × 1.3" % (no_key, no, ok_key)))
            if no - ok < MIN_SLOPE_GAP_DEG:
                issues.append(_issue("BLOCKED_GAP", "%s 与 %s 只差 %.1f°，应 ≥ %0.0f°"
                                     % (no_key, ok_key, no - ok, MIN_SLOPE_GAP_DEG)))
        else:
            ok, no = ok_value.get("heightCm", 0.0), no_value.get("heightCm", 0.0)
            if no < ok * BLOCKED_RATIO - 0.001:
                issues.append(_issue("BLOCKED_RATIO", "%s %s cm < %s %s cm × 1.3" % (no_key, no, ok_key, ok)))
            if no - ok < MIN_HEIGHT_GAP_CM:
                issues.append(_issue("BLOCKED_GAP", "%s 与 %s 只差 %.0f cm，应 ≥ %0.0f cm"
                                     % (no_key, ok_key, no - ok, MIN_HEIGHT_GAP_CM)))

    # 坡道实际角度（rise/run）必须守住「可 ≤ 上限、不可 ≥ 声明值」：
    # UE IsWalkable 无容差，水平距离取整把实际角抬过上限会让「可上」站走不上（真机踩过）。
    metrics = spec.get("metrics") or {}
    climb = values.get("climbableSlope") or {}
    blocked = values.get("blockedSlope") or {}
    if _num(climb.get("riseM")) > 0 and _num(climb.get("runM")) > 0:
        actual = math.degrees(math.atan2(climb["riseM"], climb["runM"]))
        limit = _num(metrics.get("maxSlopeDeg"))
        if actual > limit + 1e-6:
            issues.append(_issue("SLOPE_OVER_LIMIT",
                                 "可上坡度实际 %.4f° > maxSlopeDeg %.2f°（水平距离取整越限，角色走不上）"
                                 % (actual, limit), "climbableSlope"))
    if _num(blocked.get("riseM")) > 0 and _num(blocked.get("runM")) > 0:
        actual = math.degrees(math.atan2(blocked["riseM"], blocked["runM"]))
        declared = _num(blocked.get("slopeDeg"))
        if actual < declared - 1e-6:
            issues.append(_issue("SLOPE_UNDER_DECLARED",
                                 "不可上坡度实际 %.4f° < 声明 %.2f°（水平距离取整不足）"
                                 % (actual, declared), "blockedSlope"))

    door = values.get("door") or {}
    layout = spec.get("layout") or {}
    width_scale = _num(layout.get("doorWidthScale"), 1.0) or 1.0
    height_scale = _num(layout.get("doorHeightScale"), 1.0) or 1.0
    min_w = (2.0 * _num(metrics.get("capsuleRadius")) + 20.0) * width_scale
    min_h = (2.0 * _num(metrics.get("capsuleHalfHeight")) + 10.0) * height_scale
    if abs(door.get("widthCm", 0.0) - min_w) > 0.51:
        issues.append(_issue("DOOR_WIDTH", "门净宽 %s cm 应为 2r+20 = %.1f cm" % (door.get("widthCm"), min_w)))
    if abs(door.get("heightCm", 0.0) - min_h) > 0.51:
        issues.append(_issue("DOOR_HEIGHT", "门净高 %s cm 应为 2h+10 = %.1f cm" % (door.get("heightCm"), min_h)))

    # 标签：每站一条，文字要带数字；不能落在坑里。
    label_station_ids = {label.get("stationId") for label in labels}
    for station in stations:
        if station.get("id") not in label_station_ids:
            issues.append(_issue("LABEL_MISSING", "测站 %s 没有地面标注" % station.get("id"), station.get("id", "")))
    for label in labels:
        text = str(label.get("text", ""))
        if not any(char.isdigit() for char in text):
            issues.append(_issue("LABEL_NO_VALUE", "标注 %s 没有数字" % label.get("id"), label.get("id", "")))
        if not _aabb_valid([_num(label.get("x")) - 0.01, _num(label.get("x")) + 0.01,
                            _num(label.get("y")) - 0.01, _num(label.get("y")) + 0.01,
                            _num(label.get("z")) - 0.01, _num(label.get("z")) + 0.01]):
            issues.append(_issue("LABEL_POS", "标注 %s 位置非法" % label.get("id"), label.get("id", "")))

    # 几何：合法、不重叠（相接不算重叠）。
    seen: Dict[str, Dict[str, Any]] = {}
    for shape in shapes:
        sid = str(shape.get("id"))
        box = shape.get("aabb")
        if not isinstance(box, (list, tuple)) or not _aabb_valid(box):
            issues.append(_issue("SHAPE_BAD_AABB", "构件 %s 的 aabb 非法" % sid, sid))
            continue
        if sid in seen:
            issues.append(_issue("SHAPE_DUP", "构件 id 重复：%s" % sid, sid))
            continue
        seen[sid] = shape
    shape_list = list(seen.values())
    for i in range(len(shape_list)):
        for j in range(i + 1, len(shape_list)):
            volume = _overlap_volume(shape_list[i]["aabb"], shape_list[j]["aabb"])
            if volume > 0.05:
                issues.append(_issue("SHAPE_OVERLAP", "构件 %s 与 %s 重叠 %.2f m³"
                                     % (shape_list[i]["id"], shape_list[j]["id"], volume),
                                     str(shape_list[i]["id"])))

    # 跳距坑：两段地面之间的净空 = jumpDistance，误差 ≤ 1 cm。
    floor_shapes = [shape for shape in shape_list if shape.get("kind") == "floor" and shape.get("stationId") == "R00"]
    if len(floor_shapes) == 2:
        if axis_coord == "y":
            floor_shapes.sort(key=lambda shape: shape["aabb"][2])
            gap_cm = (floor_shapes[1]["aabb"][2] - floor_shapes[0]["aabb"][3]) * 100.0
        else:
            floor_shapes.sort(key=lambda shape: shape["aabb"][0])
            gap_cm = (floor_shapes[1]["aabb"][0] - floor_shapes[0]["aabb"][1]) * 100.0
        target = (values.get("maxJumpDistance") or {}).get("gapCm", 0.0)
        if abs(gap_cm - target) > 1.0:
            issues.append(_issue("JUMP_GAP", "跳距坑净空 %.1f cm，应为 %.1f cm" % (gap_cm, target)))

    return issues


# --------------------------------------------------------------------------
# 一致性（标尺 vs level.json）
# --------------------------------------------------------------------------

def compare_metrics(spec: Dict[str, Any], level_metrics: Dict[str, Any]) -> List[Dict[str, str]]:
    """level.json 的 metrics 必须与标尺一致；不一致会让白盒尺寸与实测对不上。"""
    issues: List[Dict[str, str]] = []
    spec_metrics = spec.get("metrics") or {}
    for key, tolerance in TOL_METRIC.items():
        if key == "runSpeed" and key not in (level_metrics or {}):
            continue
        if key not in (level_metrics or {}):
            continue
        expected = _num(spec_metrics.get(key))
        actual = _num(level_metrics.get(key), expected)
        if abs(actual - expected) > tolerance:
            issues.append(_issue("METRICS_DRIFT",
                                 "metrics.%s：level.json %.2f ≠ 标尺 %.2f（容差 %g）"
                                 % (key, actual, expected, tolerance), key))
    return issues


# --------------------------------------------------------------------------
# 输出
# --------------------------------------------------------------------------

def _read_manual_columns(text: str):
    """读旧测站表里手填的两列：当前数据 / 实测。B5：重出规格时原样带回。"""
    stations: Dict[str, tuple] = {}
    exhibits: Dict[str, tuple] = {}
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if len(cells) == 7 and cells[0].isdigit():
            stations[cells[0]] = (cells[5], cells[6])
        elif len(cells) == 5 and cells[0] not in ("展台", "---") and set(cells[0]) - set("-: ") :
            exhibits[cells[0]] = (cells[3], cells[4])
    return stations, exhibits


def render_markdown(spec: Dict[str, Any], previous_md: str = "") -> str:
    metrics = spec.get("metrics") or {}
    derived = spec.get("derived") or {}
    values = spec.get("values") or {}
    manual_stations, manual_exhibits = _read_manual_columns(previous_md)
    lines = [
        "# 3C 标尺关卡（%d 站）" % len(spec.get("stations") or []),
        "",
        "> 派生文件：由 `scripts/ruler_spec.py` 从 `metrics` 生成；`当前数据` / `实测` 两列手填会被保留，其余手改会被覆盖。",
        "",
        "## 1. 3C 与派生量",
        "",
        "| 字段 | 值 | 单位 |",
        "|---|---|---|",
    ]
    for key in ("capsuleRadius", "capsuleHalfHeight", "walkSpeed", "runSpeed", "jumpZ",
                "gravity", "apexHangTime", "maxStep", "maxSlopeDeg", "cameraArm"):
        lines.append("| `%s` | %s | %s |" % (key, _fmt(metrics.get(key)), METRIC_UNITS.get(key, "")))
    lines += [
        "",
        "| 派生量 | 值 | 说明 |",
        "|---|---|---|",
        "| 角色包络高 | %s cm | 2 × capsuleHalfHeight |" % _fmt(derived.get("characterHeight")),
        "| 跳高 `jumpHeight` | %s cm | jumpZ² / (2×\\|gravity\\|) + \\|gravity\\|×apexHangTime²/2 |" % _fmt(derived.get("jumpHeight")),
        "| 滞空 `airTime` | %s s | jumpZ/\\|gravity\\| + apexHangTime + √(2×jumpHeight/\\|gravity\\|) |" % _fmt(derived.get("airTime")),
        "| 跳距 `jumpDistance` | %s cm | airTime × 移动速度 |" % _fmt(derived.get("jumpDistance")),
        "",
        "## 2. 测站（左 → 右）",
        "",
        "| # | 测站 | 关键量 | 推导 | 判定 | 当前数据 | 实测 |",
        "|---|---|---|---|---|---|---|",
    ]
    for station in spec.get("stations") or []:
        values_for = station.get("values") or {}
        manual = manual_stations.get(str(station.get("index")), ("", ""))
        lines.append("| %d | %s | %s | %s | %s | %s | %s |" % (
            station.get("index"), station.get("name"),
            _station_value_text(station.get("mechanism"), values_for),
            _station_basis(station.get("mechanism"), values_for),
            station.get("verdict"),
            manual[0], manual[1],
        ))
    exhibit = values.get("crouchExhibit") or {}
    section = 3
    if exhibit:
        manual = manual_exhibits.get(str(exhibit.get("name") or ""), ("", ""))
        lines += [
            "",
            "## %d. 展台（非测站）" % section,
            "",
            "| 展台 | 关键量 | 判定 | 当前数据 | 实测 |",
            "|---|---|---|---|---|",
            "| %s | 净高 %s / 净宽 %s cm | %s | %s | %s |" % (
                exhibit.get("name"),
                _fmt(exhibit.get("clearanceCm")),
                _fmt(exhibit.get("doorWidthCm")),
                exhibit.get("verdict"),
                manual[0], manual[1],
            ),
            "",
            "> 展台是基础操作验证位，不占十站编号，不参与站序与站距校验；蹲伏净高 = 蹲姿胶囊总高 + 余量。",
        ]
        section += 1
    lines += [
        "",
        "## %d. 初步验收记录" % section,
        "",
        "验收只看**整关是否通过初步验收**，不要求逐站填数值。两列各管一件事：",
        "",
        "- `当前数据`：引擎里这一站现在实际是什么样（可能被手改过，不等于上面的关键量）。",
        "  用户说「更新标尺数据」时，跑 `ruler_check.py` 回读引擎、把实态值回填这一列；不跑就不填。",
        "- `实测`：只填 `通过` / `未通过`；没验过的站写 `未实测`，不许先填 `通过`。",
        "",
        "`metrics` 要改的，先拍板再重跑本文件与 `gen_ruler_level.py`。",
        "",
        "## %d. 站位与文字" % (section + 1),
        "",
        "- 站间距 %s m，沿 +X 从左到右；主走道 y ∈ ±%s m。" % (
            _fmt(spec.get("layout", {}).get("pitchM")), _fmt(spec.get("layout", {}).get("corridorHalfWidthM"))),
        "- 地面文字：%s cm 字高，pitch %s°（平铺），位置 y=%s m。" % (
            _fmt(spec.get("layout", {}).get("labelSize")),
            _fmt((spec.get("layout", {}).get("labelRotation") or {}).get("pitch")),
            _fmt(spec.get("layout", {}).get("labelY"))),
        "- 跳距坑：净空 %s cm，坑内 %s m 回程坡，掉下去能走回来。" % (
            _fmt(values.get("maxJumpDistance", {}).get("gapCm")), _fmt(abs(PIT_BOTTOM_M))),
        "",
    ]
    return "\n".join(lines)


def _fmt(value: Any) -> str:
    if isinstance(value, float):
        text = ("%0.2f" % value).rstrip("0").rstrip(".")
        return text or "0"
    return "" if value is None else str(value)


def _station_value_text(mechanism: str, values: Dict[str, Any]) -> str:
    if mechanism == "door":
        return "净宽 %s / 净高 %s cm" % (_fmt(values.get("widthCm")), _fmt(values.get("heightCm")))
    if mechanism in ("jumpable_railing", "jumpable_step", "blocked_step", "free_step"):
        return "高 %s cm" % _fmt(values.get("heightCm"))
    if mechanism in ("climbable_slope", "blocked_slope"):
        return "%s°（升 %s m / 水平 %s m）" % (_fmt(values.get("slopeDeg")), _fmt(values.get("riseM")), _fmt(values.get("runM")))
    if mechanism == "blocked_railing_window":
        return "栏杆 %s / 窗台 %s cm" % (_fmt(values.get("heightCm")), _fmt(values.get("windowSillCm")))
    if mechanism == "max_jump_distance":
        return "净空 %s cm" % _fmt(values.get("gapCm"))
    if mechanism == "ceiling":
        return "净高 %s cm" % _fmt(values.get("innerHeightCm"))
    return ""


def _station_basis(mechanism: str, values: Dict[str, Any]) -> str:
    if mechanism == "door":
        return "2r+20 / 2h+10"
    if mechanism == "ceiling":
        return "1.5 × 角色包络高 × %g（拍板抬高）" % (values.get("raiseScale") or 1.0)
    if mechanism == "max_jump_distance":
        return "airTime × %s cm/s（安全 %s cm）" % (_fmt(values.get("speed")), _fmt(values.get("safeCm")))
    return values.get("basis", "")


def write_outputs(spec: Dict[str, Any], out_json: str = "", out_md: str = "") -> Dict[str, str]:
    written: Dict[str, str] = {}
    payload = json.dumps(spec, ensure_ascii=False, indent=2) + "\n"
    if out_json:
        target = Path(out_json)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(payload, encoding="utf-8")
        written["json"] = str(target)
    if out_md:
        target = Path(out_md)
        target.parent.mkdir(parents=True, exist_ok=True)
        previous = target.read_text(encoding="utf-8") if target.exists() else ""
        target.write_text(render_markdown(spec, previous), encoding="utf-8")
        written["md"] = str(target)
    return written


def load_metrics_file(path: str) -> Tuple[Dict[str, Any], str]:
    """读 3C 文件（`cdo-metrics.json` / `level.json` / 纯 metrics）。返回 (metrics, 来源说明)。"""
    doc = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if isinstance(doc, dict) and isinstance(doc.get("metrics"), dict):
        return doc["metrics"], "level.json: %s" % path
    if isinstance(doc, dict):
        return doc, "metrics: %s" % path
    raise ValueError("无法从 %s 读 metrics" % path)


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="3C 标尺关卡规格（metrics → 十站）")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--metrics-json", help="3C 文件（cdo-metrics.json 或纯 metrics 对象）")
    source.add_argument("--level-json", help="level.json（取其中的 metrics）")
    parser.add_argument("--out", help="输出 标尺_Ruler.json")
    parser.add_argument("--md", help="输出 标尺_测站表.md")
    parser.add_argument("--check", help="校验该 level.json 的 metrics 与标尺规格一致")
    parser.add_argument("--spec", help="--check 用的标尺规格（默认与 --out 同目录的 标尺_Ruler.json）")
    parser.add_argument("--quiet", action="store_true", help="只输出结论")
    parser.add_argument("--axis", choices=("x", "y"), default="x",
                        help="测站排布轴：x（旧走廊默认，沿 +X）或 y（沿 +Y，横向摆放；展台布局固定用 y）")
    parser.add_argument("--base-z", type=float, default=None,
                        help="走道 / 展台顶面标高（米）；不传时展台默认 -0.01（地形再低 1 cm），走廊默认 0")
    parser.add_argument("--terrain", action="store_true",
                        help="旧走廊布局在走道下方 1 m 画地形；展台布局自带 400×400 m 地形平地，不靠这个开关")
    parser.add_argument("--layout", choices=("corridor", "exhibits"), default="exhibits",
                        help="exhibits=默认 / 规则要求的展台阵列（十块 20×20 m 展台沿 +Y 一排、蹲伏展台 X01、400×400 m 地形）；corridor=旧版连续走道（只在明确要旧布局时用）")
    parser.add_argument("--pad", type=float, default=20.0, help="exhibits 布局的展台边长（米）")
    parser.add_argument("--gap", type=float, default=4.0, help="exhibits 布局的区间隙（米）")
    parser.add_argument("--order", choices=("id", "pairs"), default="pairs",
                        help="pairs=可/不可成对相邻（默认，与现网标尺一致：门→可跳栏杆+不可跳栏杆→可跳台阶+不可跳台阶→可坡+不可坡→跳距→天花板→落差）；id=按站号排（旧序）")
    parser.add_argument("--door-scale", type=float, default=None,
                        help="门洞宽高同时放大（默认 1）")
    parser.add_argument("--door-width-scale", type=float, default=None,
                        help="只放大门洞净宽（覆盖 --door-scale），如 1.8")
    parser.add_argument("--door-height-scale", type=float, default=None,
                        help="只放大门洞净高（覆盖 --door-scale），如 1.5")
    parser.add_argument("--blocked-height-cm", type=float, default=None,
                        help="把「不可跳」类（栏杆/台阶）最低抬到该高度（cm），不传 = 按 3C 推（可×1.3）")
    parser.add_argument("--from-spec", default="",
                        help="从一份上次实测通过的 标尺_Ruler.json 带入门槛校准"
                             "（门洞宽/高缩放、不可跳抬档）；不传 = 全部按本次 metrics 的公式推。"
                             "单独传的 --door-width-scale / --door-height-scale / --door-scale /"
                             " --blocked-height-cm 优先于旧规格")
    args = parser.parse_args(argv)

    if args.check:
        spec_path = args.spec
        if not spec_path:
            print("--check 需要 --spec", file=sys.stderr)
            return 2
        try:
            spec = json.loads(Path(spec_path).read_text(encoding="utf-8-sig"))
            level = json.loads(Path(args.check).read_text(encoding="utf-8-sig"))
        except OSError as exc:
            print("读文件失败：%s" % exc, file=sys.stderr)
            return 2
        issues = compare_metrics(spec, level.get("metrics") or {})
        if issues:
            for issue in issues:
                print("[%s] %s" % (issue["code"], issue["message"]), file=sys.stderr)
            return 1
        if not args.quiet:
            print("标尺与 level.json 的 metrics 一致（%s）" % args.check)
        return 0

    metrics: Dict[str, Any] = {}
    origin = "默认值（假设）"
    speed_source = ""
    if args.metrics_json:
        try:
            metrics, origin = load_metrics_file(args.metrics_json)
        except (OSError, ValueError) as exc:
            print("读 metrics 失败：%s" % exc, file=sys.stderr)
            return 2
    elif args.level_json:
        try:
            metrics, origin = load_metrics_file(args.level_json)
        except (OSError, ValueError) as exc:
            print("读 level.json 失败：%s" % exc, file=sys.stderr)
            return 2
    if isinstance(metrics, dict) and metrics:
        speed_source = "runSpeed" if _num(metrics.get("runSpeed"), 0.0) > 0 else "walkSpeed"

    base_z = args.base_z
    if base_z is None:
        base_z = -0.01 if args.layout == "exhibits" else 0.0

    # 门槛校准：显式 CLI > 上次实测通过的旧规格 > 公式默认。三个缩放/抬档值是「每关带入」的，
    # 不写成任何角色的全局默认；其余门槛继续全部由本次 metrics 推。
    calibration = None
    width_scale = args.door_width_scale
    height_scale = args.door_height_scale
    blocked_height = args.blocked_height_cm
    door_scale = args.door_scale
    if args.from_spec:
        try:
            cal = read_calibration_from_spec(args.from_spec)
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            print("读旧标尺规格（--from-spec）失败：%s" % exc, file=sys.stderr)
            return 2
        calibration = {"source": cal["source"], "inheritedFields": [], "overriddenByCli": []}
        for key, _label in CALIBRATION_FIELDS:
            cli_given = (door_scale is not None if key.startswith("door") else False) or \
                        (width_scale is not None if key == "doorWidthScale" else False) or \
                        (height_scale is not None if key == "doorHeightScale" else False) or \
                        (blocked_height is not None if key == "blockedMinHeightCm" else False)
            if cli_given:
                calibration["overriddenByCli"].append(key)
            else:
                calibration["inheritedFields"].append(key)
        if width_scale is None:
            width_scale = cal["doorWidthScale"]
        if height_scale is None:
            height_scale = cal["doorHeightScale"]
        if blocked_height is None:
            blocked_height = cal["blockedMinHeightCm"]

    try:
        spec = build_spec(metrics, source=origin, speed_source=speed_source,
                          axis=args.axis, base_z=base_z, terrain=args.terrain,
                          layout_mode=args.layout, pad_m=args.pad, gap_m=args.gap,
                          order_mode=args.order,
                          door_width_scale=width_scale if width_scale is not None else 1.0,
                          door_height_scale=height_scale if height_scale is not None else 1.0,
                          door_scale=door_scale,
                          blocked_min_height_cm=blocked_height if blocked_height is not None else 0.0,
                          calibration=calibration)
    except ValueError as exc:
        print("生成规格失败：%s" % exc, file=sys.stderr)
        return 1

    issues = spec.get("checks") or []
    written = write_outputs(spec, args.out or "", args.md or "")
    if issues:
        for issue in issues:
            print("[%s] %s" % (issue["code"], issue["message"]), file=sys.stderr)
        return 1
    if not args.quiet:
        print("标尺规格：%d 站 / %d 构件 / %d 条地面文字" % (
            len(spec["stations"]), len(spec["shapes"]), len(spec["labels"])))
        for key, path in written.items():
            print("已写入 %s" % path)
    return 0


if __name__ == "__main__":
    sys.exit(main())

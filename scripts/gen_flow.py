#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 level.json 的 flow 输出成真正的流程图文件（可指定路径）。

支持格式（按 --out 的扩展名推断）：
    .drawio  可编辑流程图（draw.io / diagrams.net / DrawAI 画布）
    .svg     矢量图，直接看或贴文档
    .mmd     Mermaid 源码
    .md      Markdown + Mermaid 代码块

用法：
    python gen_flow.py level.json --out "D:/Docs/关卡流程图.drawio"
    python gen_flow.py level.json --out flow.svg
    python gen_flow.py level.json --out flow.mmd
    python gen_flow.py level.json --out flow.md
    python gen_flow.py level.json --out flow          # 无扩展名 → .drawio

约定（图例见 references/data-model.md §3.5.1）：
- 段落开头/结尾/交界画圆形（role: start/junction/end）；链式 N 个段落 → N+1 个圆；
- 节点标注不写 N1/N10 编号，第二行 = 时长 · 强度 · 区域 · 区域 Z 高度范围；
- 连线线型只看路线等级：实线=主要路线、虚线=次要路线、点线=特殊路线；
- 箭头看方向：单向单箭头、双向双箭头；回环/捷径不再另画反向边；
- **不按锁上色**：流程图只按路线等级着色（锁图在阶段 12 落点）。

布局：
- order（新默认，新面试关卡以及没写 flow.layout 的 CLI 输出）：order-first 纵向流程图，
  主线在最左列下行、分支向右开列、汇合自动回主线列；连线是自算的正交避障折线，
  显式写入 drawio 折点，交叉自动留缝、重叠自动并行错开；主题自适应（light-dark）；
  实现见 flow_order.py（旧布局保持原样）；
- spatial（旧默认，flow.layout="spatial" 时仍走这条路）：节点位置 = 该节拍所属区域在关卡平面上的位置（areas.aabb 的 XY 中心），
  flow.nodes[].ui.xy（世界坐标，米）可微调；同区域多节点用黄金角螺旋散开；
  任意两节点强制间距 ≥ 一个节点宽或高；分组框之间 ≥ 40 px；
  空间重叠 / 非常接近的区域合并进同一个分组框，框标题写成员区域与 z 范围（给后续开发）；
  SVG 连线从节点边界出发、正交折线避障、按路线配色加粗；
  drawio 与 SVG 同一套几何（折点写进 points、端点用 exit/entry 固定）；
  导出前按全部元素（节点 / 分组框 / 折点 / 边标签）的并集平移，任何元素不出画布；
  没有可用 areas 时退化 layered；
- layered：纵向主线，同层分支左右排开；
- radial：单 Hub 箱庭/回环，Hub 居中、只沿实线（route=main）分层，虚线/点线只画弦；
- sections：多段紧凑箱庭（奥德赛式），按段落边界圆节点切段，每段一个局部中心 + 紧凑扇环，
  段间用圆节点衔接；局部中心自动用蓝框高亮。

输出是派生文件，不要手改；改流程请改 level.json 或用 levelplan.html。
"""

from __future__ import annotations

import argparse
import colorsys
import heapq
import math
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple
from xml.sax.saxutils import escape, quoteattr

sys.path.insert(0, str(Path(__file__).resolve().parent))
import validate_layout as vl  # noqa: E402

NODE_W = 230
NODE_H = 66
CIRCLE_D = 104
GAP_X = 46
GAP_Y = 58
MARGIN = 40

# spatial 布局参数：世界（米）→ 画布（像素），见 layout_spatial
SPATIAL_WORLD_PAD_M = 10.0          # 世界范围各向外扩（米）
SPATIAL_SCALE_REF_PX = 3600.0       # 世界宽度映射的参考像素宽
SPATIAL_SCALE_MIN = 0.6             # 像素/米 下限
SPATIAL_SCALE_MAX = 12.0            # 像素/米 上限：低于 12 时 20 m 宽的区域装不下一个 230 px 节点，
                                    # 只能靠纵向拉伸补救（H01 这类紧凑箱庭会被拉成 4.2 倍高、留大片空白）
SPATIAL_GOLDEN_ANGLE_DEG = 137.508  # 同区域节点散开的黄金角
SPATIAL_SIBLING_RADIUS_PX = 70.0    # 散开半径基数（像素）
SPATIAL_SIBLING_STEP_PX = 26.0      # 散开半径步长（像素）
SPATIAL_NODE_GAP_X_PX = float(NODE_W)   # 强制间距：任意两节点 gap_x ≥ 一个节点宽（230）
SPATIAL_NODE_GAP_Y_PX = float(NODE_H)   # 强制间距：或 gap_y ≥ 一个节点高（66），满足其一即可
SPATIAL_RELAX_ROUNDS = 300          # 强制间距迭代轮数（每轮向锚点回拉）
SPATIAL_SETTLE_ROUNDS = 120         # 收尾纯间距保证轮数（只推不拉）
SPATIAL_ANCHOR_PULL = 0.03          # 每轮向锚点回拉的比例
SPATIAL_CLUSTER_CENTER_RATIO = 0.5  # 区域聚类②：中心距 ≤ 0.5 × min(两区域对角线长) 视为“非常接近”
SPATIAL_GROUP_PAD_PX = 26.0         # 分组框：组内节点矩形并集的内边距
SPATIAL_GROUP_HEADER_PX = 34.0      # 分组框：顶部标题区高度
SPATIAL_TITLE_OBSTACLE_PAD_PX = 3.0  # 标题矩形做软障碍时外扩
SPATIAL_SCORE_CROSS_TITLE = 400.0   # 每条线段穿过一个标题矩形的惩罚
SPATIAL_GROUP_GAP_PX = 40.0         # 分组框之间的最小间距
SPATIAL_GROUP_GAP_BUFFER_PX = 8.0   # 框间距内部余量（抵消后续节点间距收口的轻微回退）

SPATIAL_GROUP_RELAX_CYCLES = 24     # 节点强制间距 / 分组框间距交替收敛轮数
SPATIAL_SPACING_GUARANTEE_ROUNDS = 200  # 强制间距收口单轮上限（多约束拉扯时确定性排开）
SPATIAL_VERTICAL_FACTORS = (1.0, 1.35, 1.8, 2.4, 3.2, 4.2)
# ↑ Y 轴“像素/米”依次放大：密集区在默认尺度下排不满强制间距时，逐级拉高纵向比例再试，
#   让节点在原区域内展开；首个零违例的比例胜出（画布只会因此变大，不会被节点推到画布外）

# spatial SVG 连线：端点从节点边界出发 + 正交折线避障（见 _route_spatial_edge）
SPATIAL_ENDPOINT_TANGENT_PX = 14.0  # 端点沿边界切线偏移（按边下标 -1/0/+1 倍，避免同节点多线重叠）
SPATIAL_EDGE_LEAD_PX = 26.0         # 端线段（离开/进入节点）的最小垂直长度
SPATIAL_EDGE_PORT_CORNER_MARGIN_PX = 12.0  # 落点距矩形角的最小距离
SPATIAL_SCORE_LEAD_VIOLATION = 500.0  # 端线段不垂直/太短/贴角时的高分惩罚
SPATIAL_OBSTACLE_PAD_PX = 8.0       # 避障时非端点节点矩形外扩（像素）
SPATIAL_EDGE_PAD_PX = SPATIAL_OBSTACLE_PAD_PX  # 旧名别名
SPATIAL_CHANNEL_OFFSETS_PX = (30.0, 60.0, 100.0, 150.0)  # Z 形通道偏移（正负各一组）
SPATIAL_OUTER_RING_PAD_PX = 4.0     # 外圈绕行：节点包围盒再外扩的余量
# 路由评分权重（长边先路由，后面这条只看与已路由边的冲突）
SPATIAL_SCORE_CROSS_NODE = 1000.0   # 每穿过一个非端点节点
SPATIAL_SCORE_CROSS_EDGE = 180.0    # 每与已路由线段交叉一次
SPATIAL_PORTS_PER_SIDE_MAX = 2      # 单节点单侧最多接边数
SPATIAL_DEGREE_PORT_EXCEPTION = 3   # 节点度数 >8 时单侧允许上限（4 侧×2=8 容量不足）
SPATIAL_BOX_AVOID_PAD_PX = 4.0      # 非成员边避让分组框时的外扩
SPATIAL_SCORE_BOX_CROSS = 300.0     # 每段穿入「非成员分组框」的惩罚
SPATIAL_LONG_EDGE_PX = 600.0        # 长边阈值：候选允许走外圈
SPATIAL_SCORE_OUTER_BONUS = -500.0  # 长边外圈候选奖励（强引导走外围）
SPATIAL_SCORE_COLLINEAR_PX = 3.0    # 每 px 共线重叠
SPATIAL_SCORE_PARALLEL_NEAR = 60.0  # 每对近距平行
SPATIAL_SCORE_DIAGONAL = 25.0       # 每段斜线
SPATIAL_SCORE_FOLD = 12.0           # 每个折点
SPATIAL_SCORE_LENGTH = 0.05         # 每 px 总长
SPATIAL_COLLINEAR_TOL_PX = 2.0      # 同一直线判定容差
SPATIAL_PARALLEL_NEAR_PX = 8.0      # 近距平行阈值
SPATIAL_PARALLEL_MIN_OVERLAP_PX = 20.0  # 近距平行要求的最小投影重叠
SPATIAL_CLEANUP_DELTAS_PX = (12.0, -12.0, 24.0, -24.0)  # 收尾分道平移量
SPATIAL_CLEANUP_MAX_PASSES = 12     # 收尾分道最大轮数
SPATIAL_COLLINEAR_CLEANUP_PX = 20.0  # 收尾分道触发阈值
SPATIAL_GRID_STEP_PX = 16.0         # A* 兜底网格步长（像素）
SPATIAL_GRID_TURN_COST = 40.0       # A* 每 90° 转弯惩罚（约 2.5 格）
SPATIAL_ASTAR_MAX_CELLS = 60000     # A* 网格规模上限（防大图卡死）
SPATIAL_ASTAR_MAX_EXPANSIONS = 160000  # A* 扩展次数上限
SPATIAL_ROUTE_COLORS = {"main": "#79aaff", "secondary": "#f5b83d", "special": "#d46fd4",
                        "undetermined": "#8b93a3"}   # undetermined：灰色，地位未定
SPATIAL_ROUTE_WIDTHS = {"main": 2.6, "secondary": 1.7, "special": 1.7, "undetermined": 1.4}
SPATIAL_ROUTE_OPACITY = {"main": 1.0, "secondary": 0.72, "special": 0.72, "undetermined": 0.6}
SPATIAL_ROUTE_DASH = {"main": "", "secondary": "5 4", "special": "2 4", "undetermined": "2 3"}
# 同型线交叠：同一路线等级的两条线压在一起时按明度分档（第 1 条原色 / 第 2 条加亮 / 第 3 条压暗）。
# 先靠路由避让消掉交叠，避不掉才分档；明度只表示"同型的第几条"，不改线型与含义。
SPATIAL_ROUTE_TIER_LIGHTNESS = (0.0, 0.12, -0.12)
SPATIAL_OVERLAP_NEAR_PX = 14.0        # 两条同型线间距 ≤ 该值视为"压在一起"
SPATIAL_OVERLAP_MIN_PX = 24.0         # 重叠长度 ≥ 该值才换明度档
SPATIAL_SCORE_INTRA_CROSS = 300.0   # 组内边：交叉权重
SPATIAL_SCORE_INTRA_FOLD = 40.0     # 组内边：折点权重
SPATIAL_LABEL_MIN_EDGE_PX = 100.0   # 边总长 ≥ 该值才画边标签
SPATIAL_LABEL_FILL = "#151a24"      # 边标签 pill 底色
SPATIAL_LABEL_FILL_OPACITY = 0.92
SPATIAL_LABEL_TEXT_COLOR = "#c9d4e6"
SPATIAL_LABEL_FONT_PX = 10.5
SPATIAL_LABEL_HEIGHT_PX = 16.0
SPATIAL_GROUP_FILL = "#ffffff"      # 分组框：白色低透明填充 + 虚线描边
SPATIAL_GROUP_FILL_OPACITY = 0.035
SPATIAL_GROUP_STROKE = "#ffffff"
SPATIAL_GROUP_STROKE_OPACITY = 0.18
SPATIAL_GROUP_STROKE_WIDTH = 1.6
SPATIAL_GROUP_DASH = "6 4"
SPATIAL_GROUP_TITLE_COLOR = "#9fb0c8"
SPATIAL_GROUP_TITLE_FONT_PX = 12.5

ROLE_CIRCLE = ("start", "junction", "end")
ROLE_LABELS = {"start": "开始", "junction": "交界", "end": "结束"}

ROUTE_ORDER = ("main", "secondary", "special")
UNDETERMINED_ROUTE = "undetermined"   # 地位未定：只标可通行，尚未定主次
ROUTE_DASH = {"main": "", "secondary": "6 4", "special": "2 4", "undetermined": "2 3"}
ROUTE_LEGEND = {
    "main": "主要路线（实线）",
    "secondary": "次要路线（虚线）",
    "special": "特殊路线（点线，需跳跃/钥匙等）",
    "undetermined": "地位未定（只标可通行，尚未定主次）",
}
UNDETERMINED_LEGEND_LINE = "灰色细点线=地位未定（只标可通行，尚未定主次）"


def has_undetermined_edges(doc: dict) -> bool:
    """有未定边时才加图例行；没有未定边的旧关卡图例逐字不变。"""
    for edge in ((doc or {}).get("flow") or {}).get("edges") or []:
        if isinstance(edge, dict) and edge.get("route") == UNDETERMINED_ROUTE:
            return True
    return False
DIRECTIONS = ("one-way", "two-way")
DIRECTION_LEGEND = {"one-way": "单向箭头：只能顺箭头走", "two-way": "双箭头：可双向通行"}
LEGACY_KIND = {
    "main": ("main", "one-way"),
    "branch": ("secondary", "one-way"),
    "optional": ("special", "one-way"),
    "return": ("secondary", "two-way"),
}

LEGEND_LINES = [
    "图例：实线=主要路线；虚线=次要路线；点线=特殊路线（需跳跃、需特定钥匙等）",
    "箭头：单向箭头=只能顺箭头走；双箭头=可双向通行；圆=段落开头/结尾/交界；方框=节拍",
    "锁钥：流程图不按锁上色（锁图在阶段 12 落点），颜色只表示路线等级",
]
HEIGHT_LEGEND = "高度：节点标注末尾 = 区域 Z 范围（如 z 0~8m，圆节点/节拍都有），用来判断空间关系；节点手填高度时改写 高30m"
LEGEND_TEXT = "　".join(LEGEND_LINES + [HEIGHT_LEGEND])
# spatial 布局专属图例：说明节点位置来自区域平面位置（其它布局不出现）
SPATIAL_LEGEND_TEXT = (
    "节点位置＝区域在关卡平面上的位置（areas.aabb）；"
    "框＝空间重叠/非常接近的区域组，标题给出区域与 z 范围；"
    "节点间距 ≥ 一个节点宽或高；ui.xy 可微调")


def legend_text_for(doc: dict) -> str:
    """纯文本图例：有未定边时补一句「灰色细点线=地位未定」。"""
    if has_undetermined_edges(doc):
        return LEGEND_TEXT + "　" + UNDETERMINED_LEGEND_LINE
    return LEGEND_TEXT

# 锁色调色板常量（阶段 12 锁图可复用；阶段 8 流程图不按锁上色，palette 恒为空）
ACCESS_PALETTE = [
    {"name": "金", "fill": "#3a2d12", "stroke": "#e0b34a", "font": "#ffe6a8"},
    {"name": "青", "fill": "#10343a", "stroke": "#45b8c6", "font": "#b8edf5"},
    {"name": "紫", "fill": "#2c1f3a", "stroke": "#b08cf0", "font": "#e3d4ff"},
    {"name": "绿", "fill": "#16321f", "stroke": "#6fbf73", "font": "#c3f0c9"},
    {"name": "玫红", "fill": "#3a1f30", "stroke": "#e0709a", "font": "#f5c8dc"},
    {"name": "橙", "fill": "#3a2612", "stroke": "#e08a4a", "font": "#ffd6b0"},
]
ACCESS_UNBOUND = {"name": "中性", "fill": "#2b2a24", "stroke": "#c9c1a8", "font": "#f0ead2"}

COLORS = {
    "nodeFill": "#1a1f27",
    "nodeStroke": "#4a5568",
    "nodeFont": "#e6e8ee",
    "metaFont": "#9aa4b2",
    "hubFill": "#1b2433",
    "hubStroke": "#4c8dff",
    "roleFill": "#232a36",
    "roleStroke": "#7d8a9e",
    "roleFont": "#dfe5ef",
    "edge": "#7a8699",
    "legend": "#8b93a3",
}

# 画布底色：draw.io 的 light-dark(浅色方案, 深色方案) 写法，两边都写 #111318。
# 只写 #111318 的话，draw.io 深色模式会按"深色反成浅色"把它显示成浅灰（导出图仍是深色），
# 内嵌编辑器里的底板就和导出对不上；写死同一个值 = 浅色 / 深色编辑器、导出 SVG 都是同一块深底。
# 概括图 gen_plan.py 用同一个常量（两段字符串必须一致，改一处要同步另一处）。
DRAWIO_BG = "light-dark(#111318, #111318)"


# --------------------------------------------------------------------------
# 流程数据里的样式语义（与 data-model §3.5.1 一致）
# --------------------------------------------------------------------------

def is_boundary(node: dict) -> bool:
    """段落开头/结尾/交界 → 画圆形。"""
    return node.get("role") in ROLE_CIRCLE


def node_size(node: dict) -> Tuple[float, float]:
    return (CIRCLE_D, CIRCLE_D) if is_boundary(node) else (NODE_W, NODE_H)


def _area_box(area) -> Optional[List[float]]:
    if not isinstance(area, dict):
        return None
    box = area.get("aabb")
    if not isinstance(box, (list, tuple)) or len(box) != 6:
        return None
    try:
        return [float(v) for v in box]
    except (TypeError, ValueError):
        return None


def _coerce_area_box(value) -> Optional[List[float]]:
    """接受区域 dict 或 6 元 AABB，统一成 [xmin,xmax,ymin,ymax,zmin,zmax]；非法返回 None。"""
    if isinstance(value, dict):
        return _area_box(value)
    if isinstance(value, (list, tuple)) and len(value) == 6:
        try:
            return [float(v) for v in value]
        except (TypeError, ValueError):
            return None
    return None


def _areas_overlap_xy(a, b) -> bool:
    """两个区域 AABB 的 XY 投影交集面积 > 0 才算重叠；仅边界相切不算。

    参数可以是区域 dict（取 aabb）或 6 元 AABB 列表；AABB 缺失/非法时不视为重叠。
    """
    box_a = _coerce_area_box(a)
    box_b = _coerce_area_box(b)
    if box_a is None or box_b is None:
        return False
    if not vl.valid_aabb(box_a) or not vl.valid_aabb(box_b):
        return False
    overlap_x = min(box_a[1], box_b[1]) - max(box_a[0], box_b[0])
    overlap_y = min(box_a[3], box_b[3]) - max(box_a[2], box_b[2])
    return overlap_x > 0.0 and overlap_y > 0.0


def area_z_label(areas: Dict[str, dict], area_id) -> str:
    """区域高度：取 areas.aabb 的 Z 范围，写成 z 0~8m，用来判断空间关系。"""
    box = _area_box((areas or {}).get(area_id))
    if not box:
        return ""
    return "z %s~%sm" % (_short_num(box[4]), _short_num(box[5]))


def node_height_label(node: dict) -> str:
    """节点手填高度（米）：区间 `0~8` → `高0~8m`；单值 → `高10m`；没填返回空串。

    有手填高度时优先用它，不再写区域 Z 范围——一个节点只留一个高度，免得两种口径打架。
    """
    low = (node or {}).get("heightMin")
    high = (node or {}).get("heightMax")
    if isinstance(low, (int, float)) and not isinstance(low, bool) \
            and isinstance(high, (int, float)) and not isinstance(high, bool) \
            and low <= high:
        if low == high:
            return "高%sm" % _short_num(low)
        return "高%s~%sm" % (_short_num(low), _short_num(high))
    height = (node or {}).get("height")
    if isinstance(height, bool) or not isinstance(height, (int, float)):
        return ""
    if height <= 0:
        return ""
    return "高%sm" % _short_num(height)


def access_palette(doc: dict) -> Dict[str, object]:
    """流程图**不按锁上色**：锁图在阶段 12 落点，阶段 8 只按路线等级着色。

    保留空结构给图例/边渲染的同一套判断逻辑用（locks 为空 → 不画锁色图例）。
    """
    return {"locks": [], "lock_color": {}, "key_color": {}}


def access_color(node: dict, palette: Dict[str, object]) -> Optional[dict]:
    info = vl.access_info(node)
    if not info:
        return None
    kind = info.get("kind")
    if kind == "key":
        index = palette["key_color"].get(str(info.get("id") or ""))
    elif kind == "lock":
        index = palette["lock_color"].get(node.get("id"))
    else:
        return None
    if index is None:
        return ACCESS_UNBOUND
    return ACCESS_PALETTE[index % len(ACCESS_PALETTE)]


def node_colors(node: dict, hub: str = "", palette: Optional[Dict[str, object]] = None,
                centers: Optional[set] = None) -> Tuple[str, str, str]:
    """返回 (fill, stroke, font)：不下发锁色（palette 恒空），Hub / 段内局部中心用蓝框高亮。"""
    color = access_color(node, palette) if palette else None
    if color:
        return color["fill"], color["stroke"], color["font"]
    highlighted = (hub and node.get("id") == hub) or (centers and node.get("id") in centers)
    if highlighted and not is_boundary(node):
        return COLORS["hubFill"], COLORS["hubStroke"], COLORS["nodeFont"]
    if is_boundary(node):
        return COLORS["roleFill"], COLORS["roleStroke"], COLORS["roleFont"]
    return COLORS["nodeFill"], COLORS["nodeStroke"], COLORS["nodeFont"]


def node_label(node: dict) -> str:
    label = node.get("label")
    if label:
        return str(label)
    role = node.get("role")
    if role in ROLE_LABELS:
        return ROLE_LABELS[role]
    return str(node.get("id") or "")


def access_meta(node: dict) -> str:
    """节点第二行的锁钥信息：钥匙 A / 需 A+B。"""
    info = vl.access_info(node)
    if not info:
        return ""
    if info.get("kind") == "key":
        key_id = str(info.get("id") or "").strip()
        return "钥匙 %s" % key_id if key_id else "钥匙"
    if info.get("kind") == "lock":
        requires = [str(k) for k in (info.get("requires") or []) if str(k)]
        return "需 %s" % "+".join(requires) if requires else "需 ?"
    return ""


def node_caption(node: dict, areas: Optional[Dict[str, dict]] = None) -> Tuple[str, str]:
    """节点标注：名称 + 第二行信息。**不写 N1/N10 这类节点编号。**"""
    label = node_label(node)
    z_label = area_z_label(areas or {}, node.get("areaId"))
    height_label = node_height_label(node)
    if is_boundary(node):
        # 圆节点：名称 + 区域高度（判断空间关系），不写时长/强度；手填高度优先
        return label, height_label or z_label
    meta = []
    acc = access_meta(node)
    if acc:
        meta.append(acc)
    seconds = node.get("seconds")
    if seconds:
        meta.append("%ss" % _short_num(seconds))
    if node.get("intensity"):
        meta.append("强度%s" % node["intensity"])
    if node.get("areaId"):
        meta.append(str(node["areaId"]))
    if height_label:
        meta.append(height_label)
    elif z_label:
        meta.append(z_label)
    return label, " · ".join(meta)


def route_of(edge: dict) -> str:
    route = edge.get("route")
    if route not in ROUTE_DASH and edge.get("kind") in LEGACY_KIND:
        return LEGACY_KIND[edge["kind"]][0]
    return route if route in ROUTE_DASH else "main"


def direction_of(edge: dict) -> str:
    direction = edge.get("direction")
    if direction not in DIRECTIONS and edge.get("kind") in LEGACY_KIND:
        return LEGACY_KIND[edge["kind"]][1]
    return direction if direction in DIRECTIONS else "one-way"


def dash_of(edge: dict) -> str:
    return ROUTE_DASH[route_of(edge)]


def _short_num(value) -> str:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return str(value)
    if number.is_integer():
        return str(int(number))
    return ("%.1f" % number).rstrip("0").rstrip(".")


# --------------------------------------------------------------------------
# 布局
# --------------------------------------------------------------------------

def layout(doc: dict, mode: str = "layered") -> Dict[str, Tuple[float, float]]:
    if mode == "order":
        import flow_order
        return flow_order.layout(doc)
    if mode == "radial":
        return layout_radial(doc)
    if mode == "sections":
        return layout_sections(doc)
    if mode == "spatial":
        return layout_spatial(doc)
    return layout_layered(doc)


def _section_parts(doc: dict):
    """按段落边界圆节点把 flow.nodes 切成若干段（依赖节点数组顺序）。

    结构约定：[start, 段1..., junction, 段2..., junction, 段3..., end]
    返回 (sections, end_boundary)；结构不合法时返回 None。
    """
    flow = doc.get("flow") or {}
    nodes = flow.get("nodes") or []
    boundaries = [n for n in nodes if is_boundary(n)]
    if len(boundaries) < 2:
        return None
    sequences: List[List[dict]] = []
    current: List[dict] = []
    for node in nodes:
        if is_boundary(node):
            sequences.append(current)
            current = []
        else:
            current.append(node)
    sequences.append(current)
    if len(sequences) != len(boundaries) + 1 or sequences[0]:
        return None
    sections = []
    for index, boundary in enumerate(boundaries[:-1]):
        members = sequences[index + 1]
        if not members:
            return None
        sections.append({"boundary": boundary, "members": members})
    return sections, boundaries[-1]


def _section_center(members: List[dict], edges: List[dict]) -> dict:
    """局部中心：优先 rest 类型，其次连接数最多，再按数组顺序。"""
    ids = [n.get("id") for n in members]
    degree = {nid: 0 for nid in ids}
    for edge in edges:
        if edge.get("from") in degree:
            degree[edge["from"]] += 1
        if edge.get("to") in degree:
            degree[edge["to"]] += 1
    ranked = sorted(
        enumerate(members),
        key=lambda pair: (
            0 if pair[1].get("type") == "rest" else 1,
            -degree.get(pair[1].get("id"), 0),
            pair[0],
        ),
    )
    return ranked[0][1]


def section_centers(doc: dict) -> set:
    """sections 布局下每段的局部中心 node id 集合（用于高亮）。"""
    parsed = _section_parts(doc)
    if parsed is None:
        return set()
    sections, _ = parsed
    edges = (doc.get("flow") or {}).get("edges") or []
    return {_section_center(sec["members"], edges).get("id") for sec in sections}


def _section_ring(members: List[dict], center_node: dict, in_node, out_node):
    """段内节点挂在局部中心的环上：入口贴顶、出口贴底，其余左右两弧铺开。

    返回 (ring_nodes, radius, angles)：半径随节点数变大，保证节点不互相压住。
    """
    ring: List[dict] = []
    if in_node is not None and in_node is not center_node:
        ring.append(in_node)
    for node in members:
        if node is center_node or node is in_node or node is out_node:
            continue
        ring.append(node)
    if out_node is not None and out_node is not center_node and out_node not in ring:
        ring.append(out_node)
    if in_node in ring and ring[0] is not in_node:
        ring.remove(in_node)
        ring.insert(0, in_node)
    if out_node in ring and out_node is not in_node and ring[-1] is not out_node:
        ring.remove(out_node)
        ring.append(out_node)

    count = len(ring)
    angles: Dict[str, float] = {}
    if count == 0:
        return ring, 230.0, angles
    if count == 1:
        angles[ring[0].get("id")] = -90.0
        return ring, 230.0, angles
    if in_node is not None and out_node is not None and in_node is not out_node and count >= 4:
        rest = ring[1:-1]
        right_nodes = rest[0::2]
        left_nodes = rest[1::2]
        right_gap = 180.0 / (len(right_nodes) + 1)
        for i, node in enumerate([in_node] + right_nodes + [out_node]):
            angles[node.get("id")] = -90.0 + i * right_gap
        gap = right_gap
        if left_nodes:
            left_gap = 180.0 / (len(left_nodes) + 1)
            for j, node in enumerate(left_nodes):
                angles[node.get("id")] = 90.0 + (j + 1) * left_gap
            gap = max(gap, left_gap)
        radius = (NODE_W + 40.0) / (2.0 * math.sin(math.radians(gap) / 2.0))
        return ring, max(230.0, radius), angles
    # 回退：整圈平均铺开
    for i, node in enumerate(ring):
        angles[node.get("id")] = -90.0 + i * (360.0 / count)
    radius = (NODE_W + 40.0) / (2.0 * math.sin(math.pi / count))
    return ring, max(230.0, radius), angles


def layout_sections(doc: dict) -> Dict[str, Tuple[float, float]]:
    """多段紧凑箱庭：每段一个局部中心 + 紧凑环，段间用圆节点衔接（纵向串联）。

    与 radial 的单 Hub 不同，这里每段各有自己的中心——适合「奥德赛式」多中心紧凑箱庭；
    每段节点数不同 → 环半径不同 → 段落大小/节奏一眼可分。
    """
    parsed = _section_parts(doc)
    if parsed is None:
        return layout_layered(doc)
    sections, end_boundary = parsed
    edges = (doc.get("flow") or {}).get("edges") or []
    by_id = {n.get("id"): n for n in (doc.get("flow") or {}).get("nodes") or [] if n.get("id")}

    prepared = []
    for index, section in enumerate(sections):
        members = section["members"]
        center_node = _section_center(members, edges)
        before = section["boundary"].get("id")
        after_id = (sections[index + 1]["boundary"].get("id")
                    if index + 1 < len(sections) else end_boundary.get("id"))
        in_node = out_node = None
        for edge in edges:
            if edge.get("from") == before and edge.get("to") in by_id and by_id[edge["to"]] in members:
                in_node = by_id[edge["to"]]
            if edge.get("to") == after_id and edge.get("from") in by_id and by_id[edge["from"]] in members:
                out_node = by_id[edge["from"]]
        ring, radius, angles = _section_ring(members, center_node, in_node, out_node)
        prepared.append({
            "section": section,
            "center": center_node,
            "ring": ring,
            "radius": radius,
            "angles": angles,
            "offset": radius + NODE_H / 2.0 + CIRCLE_D / 2.0 + 20.0,
        })

    max_radius = max(item["radius"] for item in prepared) if prepared else 230.0
    center_x = MARGIN + max_radius + NODE_W / 2.0 + 20.0
    positions: Dict[str, Tuple[float, float]] = {}
    cy = MARGIN + prepared[0]["offset"] if prepared else MARGIN
    previous_offset = 0.0
    for index, item in enumerate(prepared):
        if index > 0:
            cy = cy + previous_offset + item["offset"] + 30.0
        previous_offset = item["offset"]
        boundary = item["section"]["boundary"]
        positions[boundary.get("id")] = (center_x - CIRCLE_D / 2.0, cy - item["offset"] - CIRCLE_D / 2.0)
        positions[item["center"].get("id")] = (center_x - NODE_W / 2.0, cy - NODE_H / 2.0)
        for node in item["ring"]:
            rad = math.radians(item["angles"][node.get("id")])
            nx = center_x + item["radius"] * math.cos(rad)
            ny = cy + item["radius"] * math.sin(rad)
            positions[node.get("id")] = (nx - NODE_W / 2.0, ny - NODE_H / 2.0)

    last = prepared[-1] if prepared else None
    end_y = (cy + last["offset"]) if last else MARGIN
    positions[end_boundary.get("id")] = (center_x - CIRCLE_D / 2.0, end_y - CIRCLE_D / 2.0)

    min_x = min(x for x, _ in positions.values())
    min_y = min(y for _, y in positions.values())
    return {nid: (x - min_x + MARGIN, y - min_y + MARGIN) for nid, (x, y) in positions.items()}


def layout_layered(doc: dict) -> Dict[str, Tuple[float, float]]:
    nodes = (doc.get("flow") or {}).get("nodes") or []
    edges = (doc.get("flow") or {}).get("edges") or []
    by_id = {n.get("id"): n for n in nodes if n.get("id")}
    outgoing: Dict[str, List[str]] = {nid: [] for nid in by_id}
    incoming_count: Dict[str, int] = {nid: 0 for nid in by_id}
    for edge in edges:
        src, dst = edge.get("from"), edge.get("to")
        if src in by_id and dst in by_id:
            outgoing[src].append(dst)
            incoming_count[dst] += 1

    rank: Dict[str, int] = {}
    stack = set()

    def visit(nid: str, depth: int) -> None:
        # 回边不参与分层；已用更深深度访问过就不再展开（有环图不会无限递归）
        if depth > 60 or nid in stack:
            return
        if rank.get(nid, -1) >= depth:
            return
        rank[nid] = depth
        stack.add(nid)
        for nxt in outgoing.get(nid, []):
            visit(nxt, depth + 1)
        stack.discard(nid)

    for nid in by_id:
        if incoming_count.get(nid, 0) == 0:
            visit(nid, 0)
    for nid in by_id:
        if nid not in rank:
            visit(nid, 0)

    # 跨级连线（rank 间隔 > 1）会从中间节点身上穿过：把这些中间节点挪到侧列
    side_ranks = set()
    for edge in edges:
        src, dst = edge.get("from"), edge.get("to")
        if src in rank and dst in rank:
            low, high = sorted((rank[src], rank[dst]))
            if high - low > 1:
                for r in range(low + 1, high):
                    side_ranks.add(r)

    rank_members: Dict[int, List[str]] = {}
    for node in nodes:
        nid = node.get("id")
        if nid in by_id and nid in rank:
            rank_members.setdefault(rank[nid], []).append(nid)

    row_height = {
        r: max(node_size(by_id[nid])[1] for nid in members)
        for r, members in rank_members.items()
    }
    row_y: Dict[int, float] = {}
    cursor = float(MARGIN)
    for r in sorted(rank_members):
        row_y[r] = cursor
        cursor += row_height[r] + GAP_Y

    positions: Dict[str, Tuple[float, float]] = {}
    for r, members in rank_members.items():
        base_col = 1 if r in side_ranks else 0
        for index, nid in enumerate(members):
            w, h = node_size(by_id[nid])
            col = base_col + index
            x = MARGIN + col * (NODE_W + GAP_X) + (NODE_W - w) / 2.0
            y = row_y[r] + (row_height[r] - h) / 2.0
            positions[nid] = (x, y)
    return positions


def layout_radial(doc: dict) -> Dict[str, Tuple[float, float]]:
    """箱庭结构：Hub 居中，按 BFS 层级排环；只沿实线分层，虚线/点线只画弦。"""
    flow = doc.get("flow") or {}
    nodes = flow.get("nodes") or []
    edges = flow.get("edges") or []
    by_id = {n.get("id"): n for n in nodes if n.get("id")}
    if not by_id:
        return {}

    forward: Dict[str, List[str]] = {nid: [] for nid in by_id}
    degree: Dict[str, int] = {nid: 0 for nid in by_id}
    for edge in edges:
        src, dst = edge.get("from"), edge.get("to")
        if src in by_id and dst in by_id and src != dst:
            degree[src] += 1
            degree[dst] += 1
            # 环 / 捷径 / 暗道不参与分层，否则会把深层节点直接拉回 Hub 层
            if route_of(edge) == "main":
                forward[src].append(dst)

    hub = flow.get("hub")
    if hub not in by_id:
        hub = max(by_id, key=lambda nid: degree.get(nid, 0))

    layer: Dict[str, int] = {hub: 0}
    queue = [hub]
    while queue:
        current = queue.pop(0)
        for nxt in forward.get(current, []):
            if nxt not in layer:
                layer[nxt] = layer[current] + 1
                queue.append(nxt)
    for nid in by_id:
        layer.setdefault(nid, 1)

    groups: Dict[int, List[str]] = {}
    special: List[str] = []
    for nid, depth in layer.items():
        # 段落开头/结尾的圆节点不进环，贴着相邻节点画在最外圈
        if by_id[nid].get("role") in ("start", "end"):
            special.append(nid)
            continue
        groups.setdefault(depth, []).append(nid)

    centers: Dict[str, Tuple[float, float]] = {hub: (0.0, 0.0)}
    meta: Dict[str, Tuple[float, float]] = {hub: (0.0, 0.0)}   # nid -> (半径, 方位角)
    ring_base = 340.0
    ring_step = 300.0
    for depth in sorted(groups):
        if depth == 0:
            continue
        members = groups[depth]
        # 圆周长要放得下所有节点
        min_radius = len(members) * (NODE_W + 36) / (2 * math.pi)
        radius = max(ring_base + (depth - 1) * ring_step, min_radius)
        angles = []
        for index, nid in enumerate(members):
            hint = ((by_id[nid].get("ui") or {}).get("angle"))
            if hint is None:
                angles.append(-90.0 + index * (360.0 / len(members)))
            else:
                angles.append(float(hint))
        for nid, angle in zip(members, angles):
            rad = math.radians(angle)
            centers[nid] = (radius * math.cos(rad), radius * math.sin(rad))
            meta[nid] = (radius, angle)

    # 入口 / 出口圆节点：挂在相邻节点的同一方位、再往外一圈
    neighbors: Dict[str, str] = {}
    for edge in edges:
        src, dst = edge.get("from"), edge.get("to")
        if src in by_id and dst in by_id:
            if src in special and src not in neighbors:
                neighbors[src] = dst
            if dst in special and dst not in neighbors:
                neighbors[dst] = src
    default_angle = {"start": 180.0, "end": -90.0}
    for nid in special:
        role = by_id[nid].get("role")
        neighbor = neighbors.get(nid, "")
        hint = (by_id[nid].get("ui") or {}).get("angle")
        if hint is not None:
            angle = float(hint)
        elif neighbor in meta:
            angle = meta[neighbor][1]
        else:
            angle = default_angle.get(role, -90.0)
        base_radius = meta[neighbor][0] if neighbor in meta else 0.0
        radius = max(ring_base, base_radius + 170.0)
        rad = math.radians(angle)
        centers[nid] = (radius * math.cos(rad), radius * math.sin(rad))
        meta[nid] = (radius, angle)

    positions: Dict[str, Tuple[float, float]] = {}
    for nid, (cx, cy) in centers.items():
        w, h = node_size(by_id[nid])
        positions[nid] = (cx - w / 2.0, cy - h / 2.0)

    min_x = min(x for x, _ in positions.values())
    min_y = min(y for _, y in positions.values())
    return {nid: (x - min_x + MARGIN, y - min_y + MARGIN) for nid, (x, y) in positions.items()}


def _node_anchor_xy(node: dict) -> Optional[Tuple[float, float]]:
    """节点锚点覆盖：flow.nodes[].ui.xy = [x, y]，世界坐标（米）。"""
    ui = node.get("ui")
    if not isinstance(ui, dict):
        return None
    xy = ui.get("xy")
    if not isinstance(xy, (list, tuple)) or len(xy) < 2:
        return None
    try:
        x, y = float(xy[0]), float(xy[1])
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(x) and math.isfinite(y)):
        return None
    return (x, y)


def _spatial_area_boxes(doc: dict) -> List[List[float]]:
    """所有合法区域 AABB；aabb 非法（缺字段 / min≥max）的区域跳过。"""
    boxes: List[List[float]] = []
    for area in doc.get("areas") or []:
        box = _area_box(area)
        if box is not None and vl.valid_aabb(box):
            boxes.append(box)
    return boxes


def _clamp(value: float, low: float, high: float) -> float:
    if high <= low:
        return low
    return max(low, min(high, value))


def _spatial_world(doc: dict) -> Optional[Tuple[float, float, float, float, float]]:
    """spatial 的世界→画布映射参数：(min_x, max_x, min_y, max_y, scale)。

    世界范围 = 所有合法区域 AABB 的 XY 并集，各向外扩 SPATIAL_WORLD_PAD_M；
    scale = clamp(参考像素宽 / 世界宽度, 下限, 上限) 像素/米。没有可用区域时返回 None。
    """
    boxes = _spatial_area_boxes(doc)
    if not boxes:
        return None
    world_min_x = min(min(box[0], box[1]) for box in boxes) - SPATIAL_WORLD_PAD_M
    world_max_x = max(max(box[0], box[1]) for box in boxes) + SPATIAL_WORLD_PAD_M
    world_min_y = min(min(box[2], box[3]) for box in boxes) - SPATIAL_WORLD_PAD_M
    world_max_y = max(max(box[2], box[3]) for box in boxes) + SPATIAL_WORLD_PAD_M
    world_w = world_max_x - world_min_x
    world_h = world_max_y - world_min_y
    if world_w <= 0.0 or world_h <= 0.0:
        return None
    scale = _clamp(SPATIAL_SCALE_REF_PX / world_w, SPATIAL_SCALE_MIN, SPATIAL_SCALE_MAX)
    return (world_min_x, world_max_x, world_min_y, world_max_y, scale)


def _spatial_to_canvas(world, wx: float, wy: float,
                       scale_y: Optional[float] = None) -> Tuple[float, float]:
    """世界坐标（米）→ 画布坐标：X 线性映射加 MARGIN，Y 翻转（北在上）。

    scale_y 缺省沿用世界尺度。节点在纵向挤不下时，spatial 布局会按比例放大 Y 轴
    （只改“像素/米”，南北相对顺序不变），让密集区展得开，而不是把节点推出画布。
    """
    world_min_x, world_max_x, world_min_y, world_max_y, scale = world
    return (MARGIN + (wx - world_min_x) * scale,
            MARGIN + (world_max_y - wy) * (scale if scale_y is None else scale_y))


def _area_diagonal(box) -> float:
    return math.hypot(box[1] - box[0], box[3] - box[2])


def _area_center_xy(box) -> Tuple[float, float]:
    return ((box[0] + box[1]) / 2.0, (box[2] + box[3]) / 2.0)


def _spatial_area_clusters(doc: dict) -> Dict[object, object]:
    """区域粒度 union-find：返回 area_id → 组根 id（根取组内最早出现的区域 id）。

    两个区域合并的条件：① AABB 的 XY 投影交集面积 > 0；或
    ② 中心距 ≤ SPATIAL_CLUSTER_CENTER_RATIO × min(两区域对角线长)。
    仅相邻 / 相切（交集为 0 且中心距大）不合并。
    """
    areas = []
    for area in doc.get("areas") or []:
        box = _coerce_area_box(area)
        if box is None or not vl.valid_aabb(box):
            continue
        areas.append((area.get("id"), box))
    parent = {area_id: area_id for area_id, _ in areas}

    def find(area_id):
        while parent[area_id] != area_id:
            parent[area_id] = parent[parent[area_id]]
            area_id = parent[area_id]
        return area_id

    def union(left, right):
        root_left, root_right = find(left), find(right)
        if root_left != root_right:
            parent[root_right] = root_left

    for i in range(len(areas)):
        for j in range(i + 1, len(areas)):
            left_id, left_box = areas[i]
            right_id, right_box = areas[j]
            if _areas_overlap_xy(left_box, right_box):
                union(left_id, right_id)
                continue
            left_center = _area_center_xy(left_box)
            right_center = _area_center_xy(right_box)
            distance = math.hypot(left_center[0] - right_center[0],
                                  left_center[1] - right_center[1])
            limit = SPATIAL_CLUSTER_CENTER_RATIO * min(_area_diagonal(left_box),
                                                       _area_diagonal(right_box))
            if distance <= limit:
                union(left_id, right_id)
    return {area_id: find(area_id) for area_id, _ in areas}


def _area_title(area: dict) -> str:
    """分组框标题里的单个区域：`A2 血坛广场 z 0~26m`（z 给后续开发用）。"""
    area_id = str(area.get("id") or "")
    name = str(area.get("name") or "").strip()
    label = ("%s %s" % (area_id, name)).strip() if name else area_id
    box = _coerce_area_box(area)
    if box is not None and vl.valid_aabb(box):
        return "%s z %s~%sm" % (label, _short_num(box[4]), _short_num(box[5]))
    return label


def _spatial_groups(doc: dict, nodes: List[dict]) -> List[dict]:
    """spatial 分组：重叠 / 非常接近的区域并组；没有可用 areaId/AABB 的节点各自单独成组。

    返回确定性顺序（按节点出现顺序）；每组 {"area_ids", "areas", "nodes", "title"}。
    """
    area_by_id: Dict[object, dict] = {}
    area_order: List[object] = []
    for area in doc.get("areas") or []:
        box = _coerce_area_box(area)
        if box is None or not vl.valid_aabb(box):
            continue
        area_id = area.get("id")
        area_by_id[area_id] = area
        area_order.append(area_id)
    clusters = _spatial_area_clusters(doc)
    group_by_root: Dict[object, dict] = {}
    ordered_roots: List[object] = []
    singleton_index = 0
    for node in nodes:
        area_id = node.get("areaId")
        if area_id in area_by_id and area_id in clusters:
            root = clusters[area_id]
            group = group_by_root.get(root)
            if group is None:
                group = {"area_ids": [], "areas": [], "nodes": []}
                group_by_root[root] = group
                ordered_roots.append(root)
            if area_id not in group["area_ids"]:
                group["area_ids"].append(area_id)
            group["nodes"].append(node)
        else:
            singleton_index += 1
            root = ("node", singleton_index)
            group_by_root[root] = {"area_ids": [], "areas": [], "nodes": [node]}
            ordered_roots.append(root)
    groups = []
    for root in ordered_roots:
        group = group_by_root[root]
        group["areas"] = [area_by_id[area_id]
                          for area_id in sorted(group["area_ids"],
                                                key=lambda item: area_order.index(item))]
        title_parts = [_area_title(area) for area in group["areas"]]
        if not title_parts:
            title_parts = [node_label(node) for node in group["nodes"]]
        group["title"] = " ／ ".join(title_parts)
        groups.append(group)
    return groups


def _spatial_group_boxes(doc: dict, nodes: List[dict], positions) -> List[dict]:
    """每个分组的框 = 组内节点矩形并集 + padding；顶部再加 header 标题区。"""
    boxes = []
    for group in _spatial_groups(doc, nodes):
        rects = []
        for node in group["nodes"]:
            nid = node.get("id")
            if nid not in positions:
                continue
            w, h = node_size(node)
            x, y = positions[nid]
            rects.append((x, y, w, h))
        if not rects:
            continue
        min_x = min(rect[0] for rect in rects)
        min_y = min(rect[1] for rect in rects)
        max_x = max(rect[0] + rect[2] for rect in rects)
        max_y = max(rect[1] + rect[3] for rect in rects)
        box = (min_x - SPATIAL_GROUP_PAD_PX,
               min_y - SPATIAL_GROUP_PAD_PX - SPATIAL_GROUP_HEADER_PX,
               (max_x - min_x) + 2.0 * SPATIAL_GROUP_PAD_PX,
               (max_y - min_y) + 2.0 * SPATIAL_GROUP_PAD_PX + SPATIAL_GROUP_HEADER_PX)
        title = _truncate_group_title(group["title"], box[2])
        title_width = _text_width(title) * SPATIAL_GROUP_TITLE_FONT_PX / 11.0
        title_rect = (box[0] + 8.0, box[1] + 6.0, title_width + 6.0, 18.0)
        boxes.append({"group": group, "box": box, "title": group["title"],
                      "title_text": title, "title_rect": title_rect})
    return boxes


def _spatial_title_rects(boxes: List[dict]) -> List[Tuple[float, float, float, float]]:
    """分组框标题占位矩形（x+8,y+6,文本宽+6,18）。"""
    return [tuple(item["title_rect"]) for item in boxes
            if item.get("title_rect") is not None]


def _spatial_radial_targets(nodes, edges, anchors, targets, groups):
    """组内径向排布：度数最大的节点做局部中心，其余按对外连接方向均匀排到环上。"""
    node_index = {node.get("id"): index for index, node in enumerate(nodes)}
    adjacency: Dict[object, List[object]] = {}
    for edge in edges:
        src, dst = edge.get("from"), edge.get("to")
        if src in node_index and dst in node_index:
            adjacency.setdefault(src, []).append(dst)
            adjacency.setdefault(dst, []).append(src)
    overrides: Dict[int, Tuple[float, float]] = {}
    for group in groups:
        member_ids = [node.get("id") for node in group["nodes"]
                      if node.get("id") in node_index]
        if len(member_ids) < 3:
            continue
        members = set(member_ids)
        degree = {nid: sum(1 for other in adjacency.get(nid, [])
                           if other in members) for nid in member_ids}
        center_id = max(member_ids, key=lambda nid: (degree[nid], -node_index[nid]))
        center_index = node_index[center_id]
        member_indices = [node_index[nid] for nid in member_ids]
        center_target = (sum(targets[index][0] for index in member_indices) /
                         len(member_indices),
                         sum(targets[index][1] for index in member_indices) /
                         len(member_indices))
        others = [nid for nid in member_ids if nid != center_id]

        def external_angle(nid):
            vectors = []
            base_index = node_index[nid]
            for other in adjacency.get(nid, []):
                if other in members or other not in node_index:
                    continue
                other_index = node_index[other]
                dx = anchors[other_index][0] - anchors[base_index][0]
                dy = anchors[other_index][1] - anchors[base_index][1]
                length = math.hypot(dx, dy)
                if length > 1e-9:
                    vectors.append((dx / length, dy / length))
            if not vectors:
                return None
            sx = sum(vector[0] for vector in vectors)
            sy = sum(vector[1] for vector in vectors)
            if abs(sx) < 1e-9 and abs(sy) < 1e-9:
                return None
            return math.atan2(sy, sx)

        angles = [(nid, external_angle(nid)) for nid in others]
        angled = sorted([(nid, angle) for nid, angle in angles if angle is not None],
                        key=lambda item: (item[1], node_index[item[0]]))
        no_angle = [nid for nid, angle in angles if angle is None]
        ordered = [nid for nid, _ in angled] + no_angle
        base_angle = angled[0][1] if angled else -math.pi / 2.0
        count = len(ordered)
        center_size = node_size(nodes[center_index])
        others_sizes = [node_size(nodes[node_index[nid]]) for nid in ordered]
        max_dim = max([max(center_size)] + [max(size) for size in others_sizes])
        # 相邻节点弦长至少能容纳节点硬间距，再换算成环半径（交回强制间距松弛兜底）
        needed_chord = max(260.0, max_dim * 1.1)
        if count > 1:
            radius = needed_chord / (2.0 * math.sin(math.pi / count))
        else:
            radius = 0.0
        radius = _clamp(radius, 220.0, 720.0)
        overrides[center_index] = center_target
        for order, nid in enumerate(ordered):
            angle = base_angle + 2.0 * math.pi * order / count
            overrides[node_index[nid]] = (
                center_target[0] + radius * math.cos(angle),
                center_target[1] + radius * math.sin(angle))
    return overrides


def _spatial_layout_pass(doc: dict, world,
                         scale_y: float) -> Optional[Dict[str, Tuple[float, float]]]:
    """按给定纵向比例算一遍 spatial 布局；密集区排不满强制间距时带违例返回。

    1. 世界范围 = 所有 areas.aabb 的 XY 并集外扩 10 m；世界→画布
       scale_x = clamp(3600 / 世界宽度_m, 0.6, 6.0) 像素/米，scale_y 由 layout_spatial
       按需放大（只改纵向像素/米，不改南北顺序），X 加 MARGIN、Y 翻转；
    2. 锚点 = ui.xy（世界坐标，米）优先，否则区域 AABB 的 XY 中心；同区域多个节点
       按 flow.nodes 数组顺序做黄金角螺旋散开（angle=i*137.508°，radius=70+26*sqrt(i) 像素，
       第一个节点留在锚点上）；
    3. 强制间距：任意两节点矩形必须 gap_x ≥ NODE_W 或 gap_y ≥ NODE_H；不满足时沿
       “修正量更小的轴”各推开一半，迭代 300 轮 + 每轮向锚点回拉 3%，clamp 在画布内
       （给分组框 padding / header 留边）；收尾再跑纯推开阶段补足回拉残差；
    4. 分组：重叠 / 中心距 ≤ 0.5×min(对角线) 的区域 union-find 并组（无区域节点自成一
       组）；组内节点整体平移到成员锚点均值附近，保持组内相对布局；
    5. 组间框距 < 40 px 时沿较小轴整体平移该组，迭代 60 轮并 clamp；框只包裹，不参与避障；
    6. 返回 {node_id: (x, y)}，x/y 与 layout_layered 一致，是节点左上角。

    画布上界固定在“世界画布”内：节点被夹住，不会把画布撑大（旧版上界放开，一串节点
    被单调推出去几千像素，图中间留出大片空白）。
    没有可用 areas，或某个节点找不到空间锚点时返回 None，由 layout_spatial 退回 layered。
    """
    flow = doc.get("flow") or {}
    nodes = [node for node in (flow.get("nodes") or []) if node.get("id")]
    world_min_x, world_max_x, world_min_y, world_max_y, scale = world
    scale_y = float(scale_y)
    # 世界画布 = 映射后的世界矩形外扩 MARGIN；框的 padding / header 也要落在画布里
    canvas_w = (world_max_x - world_min_x) * scale + 2.0 * MARGIN
    canvas_h = (world_max_y - world_min_y) * scale_y + 2.0 * MARGIN

    def to_canvas(wx: float, wy: float) -> Tuple[float, float]:
        return _spatial_to_canvas(world, wx, wy, scale_y)

    area_centers: Dict[object, Tuple[float, float]] = {}
    for area in doc.get("areas") or []:
        box = _coerce_area_box(area)
        if box is None or not vl.valid_aabb(box):
            continue
        area_centers[area.get("id")] = _area_center_xy(box)

    # 先解析所有节点的空间锚点：ui.xy 覆盖优先，其次区域 AABB 的 XY 中心；
    # 两者都没有 → 没有可用空间信息，整张图退回 layered（不猜一个世界中心位置）
    anchors: List[Tuple[float, float]] = []
    for node in nodes:
        anchor = _node_anchor_xy(node)
        if anchor is None:
            anchor = area_centers.get(node.get("areaId"))
        if anchor is None:
            return None
        anchors.append(anchor)
    mapped_anchors = [to_canvas(anchor[0], anchor[1])
                      for anchor in anchors]

    targets: List[List[float]] = []
    area_index: Dict[object, int] = {}
    for node, anchor in zip(nodes, anchors):
        area_id = node.get("areaId")
        index = area_index.get(area_id, 0)
        area_index[area_id] = index + 1
        cx, cy = to_canvas(anchor[0], anchor[1])
        if index > 0:
            # 同区域多节点按数组顺序做黄金角螺旋散开，避免一开始就叠在一起
            angle = math.radians(index * SPATIAL_GOLDEN_ANGLE_DEG)
            radius = SPATIAL_SIBLING_RADIUS_PX + SPATIAL_SIBLING_STEP_PX * math.sqrt(index)
            cx += radius * math.cos(angle)
            cy += radius * math.sin(angle)
        targets.append([cx, cy])

    groups = _spatial_groups(doc, nodes)
    radial_targets = _spatial_radial_targets(
        nodes, flow.get("edges") or [], anchors, targets, groups)
    for index, point in radial_targets.items():
        targets[index] = [point[0], point[1]]

    sizes = [node_size(node) for node in nodes]
    centers = [list(target) for target in targets]
    count = len(nodes)

    def node_bounds(index):
        # 上下界都夹在世界画布内（上下各留出分组框 padding / header）：
        # 画布不再随内容无限长大，排不开时由 layout_spatial 拉高纵向比例再试。
        w, h = sizes[index]
        lo_x = SPATIAL_GROUP_PAD_PX
        lo_y = SPATIAL_GROUP_PAD_PX + SPATIAL_GROUP_HEADER_PX
        hi_x = max(lo_x, canvas_w - SPATIAL_GROUP_PAD_PX - w)
        hi_y = max(lo_y, canvas_h - SPATIAL_GROUP_PAD_PX - h)
        return lo_x, hi_x, lo_y, hi_y

    def clamp_node(index: int) -> None:
        w, h = sizes[index]
        lo_x, hi_x, lo_y, hi_y = node_bounds(index)
        x = _clamp(centers[index][0] - w / 2.0, lo_x, hi_x)
        y = _clamp(centers[index][1] - h / 2.0, lo_y, hi_y)
        centers[index][0] = x + w / 2.0
        centers[index][1] = y + h / 2.0

    def axis_sign(value: float, i: int, j: int) -> float:
        if value > 0.0:
            return 1.0
        if value < 0.0:
            return -1.0
        return 1.0 if (i + j) % 2 == 0 else -1.0

    def push_pair(i: int, j: int, strength: float = 0.5) -> float:
        """强制间距：gap_x ≥ NODE_W 或 gap_y ≥ NODE_H，沿修正量更小的轴各推开。

        strength=0.5 时各推一半；收尾纯推开阶段用更大 strength 打破多约束互相拉扯。
        """
        wi, hi = sizes[i]
        wj, hj = sizes[j]
        dx = centers[j][0] - centers[i][0]
        dy = centers[j][1] - centers[i][1]
        gap_x = abs(dx) - (wi + wj) / 2.0
        gap_y = abs(dy) - (hi + hj) / 2.0
        if gap_x >= SPATIAL_NODE_GAP_X_PX or gap_y >= SPATIAL_NODE_GAP_Y_PX:
            return 0.0
        correction_x = SPATIAL_NODE_GAP_X_PX - gap_x
        correction_y = SPATIAL_NODE_GAP_Y_PX - gap_y
        if correction_y <= correction_x:
            sign = axis_sign(dy, i, j)
            step = correction_y * strength
            centers[i][1] -= sign * step
            centers[j][1] += sign * step
            moved = correction_y
        else:
            sign = axis_sign(dx, i, j)
            step = correction_x * strength
            centers[i][0] -= sign * step
            centers[j][0] += sign * step
            moved = correction_x
        clamp_node(i)
        clamp_node(j)
        return moved

    def relax(rounds: int, pull: bool, strength: float = 0.5) -> None:
        for _ in range(rounds):
            moved = 0.0
            for i in range(count):
                for j in range(i + 1, count):
                    moved += push_pair(i, j, strength)
            if pull:
                for index in range(count):
                    centers[index][0] += (targets[index][0] - centers[index][0]) * SPATIAL_ANCHOR_PULL
                    centers[index][1] += (targets[index][1] - centers[index][1]) * SPATIAL_ANCHOR_PULL
                    clamp_node(index)
            elif moved <= 1e-9:
                break   # 纯推开阶段：一整轮没有需要推开的节点对 → 已收敛

    relax(SPATIAL_RELAX_ROUNDS, True)
    # 收尾纯推开：补足“回拉 + 夹紧”后仍差一点的强制间距；多约束互相拉扯时用稍大的推力
    relax(SPATIAL_SETTLE_ROUNDS, False, strength=0.65)

    # ---- 分组：框只负责归类 / 包裹，组内相对布局由上面的径向目标决定 ----
    node_index = {node.get("id"): index for index, node in enumerate(nodes)}
    group_indices: List[List[int]] = []
    for group in groups:
        group_indices.append([node_index[node.get("id")] for node in group["nodes"]
                              if node.get("id") in node_index])

    def group_rect(indices: List[int]):
        left = min(centers[i][0] - sizes[i][0] / 2.0 for i in indices)
        top = min(centers[i][1] - sizes[i][1] / 2.0 for i in indices)
        right = max(centers[i][0] + sizes[i][0] / 2.0 for i in indices)
        bottom = max(centers[i][1] + sizes[i][1] / 2.0 for i in indices)
        return (left, top, right - left, bottom - top)

    def group_box(indices: List[int]):
        left, top, width, height = group_rect(indices)
        return (left - SPATIAL_GROUP_PAD_PX,
                top - SPATIAL_GROUP_PAD_PX - SPATIAL_GROUP_HEADER_PX,
                width + 2.0 * SPATIAL_GROUP_PAD_PX,
                height + 2.0 * SPATIAL_GROUP_PAD_PX + SPATIAL_GROUP_HEADER_PX)

    def apply_group_shift(indices: List[int], shift_x: float, shift_y: float):
        """整体平移一组节点；平移量 clamp 到“所有节点不出画布”的范围。返回实际平移量。"""
        if not indices:
            return 0.0, 0.0
        dx_lo = max(node_bounds(i)[0] - (centers[i][0] - sizes[i][0] / 2.0) for i in indices)
        dx_hi = min(node_bounds(i)[1] - (centers[i][0] - sizes[i][0] / 2.0) for i in indices)
        dy_lo = max(node_bounds(i)[2] - (centers[i][1] - sizes[i][1] / 2.0) for i in indices)
        dy_hi = min(node_bounds(i)[3] - (centers[i][1] - sizes[i][1] / 2.0) for i in indices)
        real_x = _clamp(shift_x, dx_lo, dx_hi)
        real_y = _clamp(shift_y, dy_lo, dy_hi)
        for i in indices:
            centers[i][0] += real_x
            centers[i][1] += real_y
        return real_x, real_y

    # 组内节点整体平移到“成员锚点均值”附近（锚点含 ui.xy 覆盖，保证微调不被抹掉）
    for indices in group_indices:
        if not indices:
            continue
        left, top, width, height = group_rect(indices)
        current_center = (left + width / 2.0, top + height / 2.0)
        target_center = (
            sum(mapped_anchors[i][0] for i in indices) / len(indices),
            sum(mapped_anchors[i][1] for i in indices) / len(indices))
        apply_group_shift(indices, target_center[0] - current_center[0],
                          target_center[1] - current_center[1])
    # 平移后跨组的节点对可能又挤到一起：只推不拉，补足强制间距
    relax(SPATIAL_SETTLE_ROUNDS, False, strength=0.65)

    def nudge(index: int, axis: int, delta: float) -> float:
        """把节点沿某轴推 delta（推完立即夹在画布内），返回实际位移。"""
        before = centers[index][axis]
        centers[index][axis] += delta
        clamp_node(index)
        return centers[index][axis] - before

    def guarantee_spacing_once() -> bool:
        """强制间距收口：靠得太近的两节点沿“修正量更小的轴”各推开一半。

        对称推——旧版只把下面 / 右边那个往前推，密集处一串节点被单调推出画布，
        图中间留出大片空白。某侧贴住画布边界被夹掉的部分，补给另一侧。
        """
        moved = False
        for i in range(count):
            for j in range(i + 1, count):
                wi, hi = sizes[i]
                wj, hj = sizes[j]
                dx = centers[j][0] - centers[i][0]
                dy = centers[j][1] - centers[i][1]
                gap_x = abs(dx) - (wi + wj) / 2.0
                gap_y = abs(dy) - (hi + hj) / 2.0
                if gap_x >= SPATIAL_NODE_GAP_X_PX or gap_y >= SPATIAL_NODE_GAP_Y_PX:
                    continue
                correction_x = SPATIAL_NODE_GAP_X_PX - gap_x
                correction_y = SPATIAL_NODE_GAP_Y_PX - gap_y
                if correction_y <= correction_x:
                    axis, sign, need = 1, axis_sign(dy, i, j), correction_y
                else:
                    axis, sign, need = 0, axis_sign(dx, i, j), correction_x
                centers[i][axis] -= sign * need / 2.0
                centers[j][axis] += sign * need / 2.0
                clamp_node(i)
                clamp_node(j)
                # 夹掉的部分补给还有余量的一侧（贴边不动就换另一侧）
                if axis == 1:
                    rest = (SPATIAL_NODE_GAP_Y_PX -
                            (abs(centers[j][1] - centers[i][1]) - (hi + hj) / 2.0))
                else:
                    rest = (SPATIAL_NODE_GAP_X_PX -
                            (abs(centers[j][0] - centers[i][0]) - (wi + wj) / 2.0))
                if rest > 1e-9:
                    rest -= nudge(j, axis, sign * rest) * sign
                if rest > 1e-9:
                    nudge(i, axis, -sign * rest)
                moved = True
        return moved

    def resolve_group_boxes_once() -> float:
        """分组框间距 < 40 px 时沿较小轴整体平移该组（组内相对布局不变）。"""
        moved = 0.0
        for a in range(len(group_indices)):
            for b in range(a + 1, len(group_indices)):
                if not group_indices[a] or not group_indices[b]:
                    continue
                boxes = [group_box(indices) for indices in group_indices]
                ax, ay, aw, ah = boxes[a]
                bx, by, bw, bh = boxes[b]
                gap_x = max(ax, bx) - min(ax + aw, bx + bw)
                gap_y = max(ay, by) - min(ay + ah, by + bh)
                target_gap = SPATIAL_GROUP_GAP_PX + SPATIAL_GROUP_GAP_BUFFER_PX
                if gap_x >= target_gap or gap_y >= target_gap:
                    continue
                correction_x = target_gap - gap_x
                correction_y = target_gap - gap_y
                if correction_y <= correction_x:
                    sign = axis_sign((by + bh / 2.0) - (ay + ah / 2.0), a, b)
                    actual_a = apply_group_shift(group_indices[a], 0.0,
                                                 -sign * correction_y / 2.0)
                    actual_b = apply_group_shift(group_indices[b], 0.0,
                                                 sign * correction_y / 2.0)
                else:
                    sign = axis_sign((bx + bw / 2.0) - (ax + aw / 2.0), a, b)
                    actual_a = apply_group_shift(group_indices[a],
                                                 -sign * correction_x / 2.0, 0.0)
                    actual_b = apply_group_shift(group_indices[b],
                                                 sign * correction_x / 2.0, 0.0)
                moved += (abs(actual_a[0]) + abs(actual_a[1]) +
                          abs(actual_b[0]) + abs(actual_b[1]))
        return moved

    def settle_spacing_guarantee() -> None:
        for _ in range(SPATIAL_SPACING_GUARANTEE_ROUNDS):
            if not guarantee_spacing_once():
                break

    # 强制间距与分组框间距会互相影响：交替收敛，最后再补一次节点间距收口
    for _ in range(SPATIAL_GROUP_RELAX_CYCLES):
        settle_spacing_guarantee()
        if resolve_group_boxes_once() <= 1e-6:
            break
    settle_spacing_guarantee()

    positions: Dict[str, Tuple[float, float]] = {}
    for index, node in enumerate(nodes):
        clamp_node(index)
        w, h = sizes[index]
        positions[node.get("id")] = (centers[index][0] - w / 2.0,
                                     centers[index][1] - h / 2.0)
    return positions


def _spatial_spacing_violations(doc: dict,
                                positions: Dict[str, Tuple[float, float]],
                                tol: float = 2.0) -> int:
    """统计不满足“gap_x ≥ NODE_W 或 gap_y ≥ NODE_H”的节点对数（与契约测试同口径）。"""
    rects = []
    for node in (doc.get("flow") or {}).get("nodes") or []:
        nid = node.get("id")
        if nid not in positions:
            continue
        w, h = node_size(node)
        x, y = positions[nid]
        rects.append((x, y, w, h))
    violations = 0
    for i in range(len(rects)):
        ax, ay, aw, ah = rects[i]
        for j in range(i + 1, len(rects)):
            bx, by, bw, bh = rects[j]
            gap_x = max(ax, bx) - min(ax + aw, bx + bw)
            gap_y = max(ay, by) - min(ay + ah, by + bh)
            if (gap_x < SPATIAL_NODE_GAP_X_PX - tol and
                    gap_y < SPATIAL_NODE_GAP_Y_PX - tol):
                violations += 1
    return violations


def _spatial_group_gap_violations(doc: dict,
                                  positions: Dict[str, Tuple[float, float]],
                                  tol: float = 2.0) -> int:
    """统计间距不足“分组框之间 40 px”的框对数（框 = 节点并集 + padding + header）。

    节点强制间距与框间距是两套约束：只盯节点会挑到“节点都排得开、框却叠在一起”的
    纵向比例（H01 这类紧凑箱庭的典型症状）。两套约束都要进比例评分。
    """
    nodes = [node for node in (doc.get("flow") or {}).get("nodes") or [] if node.get("id")]
    boxes = [item["box"] for item in _spatial_group_boxes(doc, nodes, positions)]
    violations = 0
    for i in range(len(boxes)):
        ax, ay, aw, ah = boxes[i]
        for j in range(i + 1, len(boxes)):
            bx, by, bw, bh = boxes[j]
            gap_x = max(ax, bx) - min(ax + aw, bx + bw)
            gap_y = max(ay, by) - min(ay + ah, by + bh)
            if (gap_x < SPATIAL_GROUP_GAP_PX - tol and
                    gap_y < SPATIAL_GROUP_GAP_PX - tol):
                violations += 1
    return violations


def layout_spatial(doc: dict) -> Dict[str, Tuple[float, float]]:
    """空间布局：节点位置 = 该节拍所属区域在关卡平面上的位置 + 强制间距 + 分组框。

    纵向比例从 1 倍起逐级放大（SPATIAL_VERTICAL_FACTORS）：默认尺度下密集区排不满
    强制间距时，把 Y 轴“像素/米”拉高再排一遍——节点仍在各自区域附近，只是南北方向
    展得更开，画布不会因为一串节点被推出界而中间留白。评分同时看两套约束：
    节点间距（gap_x ≥ 230 或 gap_y ≥ 66）与分组框间距（≥ 40 px）；首个两者都零违例的
    比例胜出；全都排不开时取违例总数最少的一版（同分取较小比例，少破坏平面关系）。

    没有可用 areas，或某个节点找不到空间锚点时退回 layout_layered。
    """
    world = _spatial_world(doc)
    if world is None:
        return layout_layered(doc)
    best: Optional[Dict[str, Tuple[float, float]]] = None
    best_violations: Optional[int] = None
    for factor in SPATIAL_VERTICAL_FACTORS:
        positions = _spatial_layout_pass(doc, world, world[4] * factor)
        if positions is None:
            return layout_layered(doc)
        spacing = _spatial_spacing_violations(doc, positions)
        group_gap = _spatial_group_gap_violations(doc, positions)
        violations = spacing + group_gap
        if best_violations is None or violations < best_violations:
            best, best_violations = positions, violations
        if violations == 0:
            return positions
    return best if best is not None else layout_layered(doc)


def canvas_size(doc: dict, positions: Dict[str, Tuple[float, float]],
                mode: str = "layered") -> Tuple[float, float]:
    if mode == "order":
        import flow_order
        return flow_order.canvas_size(doc)
    if not positions:
        return (480, 240)
    nodes = (doc.get("flow") or {}).get("nodes") or []
    by_id = {n.get("id"): n for n in nodes if n.get("id")}
    max_x = 0.0
    max_y = 0.0
    for nid, (x, y) in positions.items():
        w, h = node_size(by_id.get(nid) or {})
        max_x = max(max_x, x + w)
        max_y = max(max_y, y + h)
    spatial_mode = (mode == "spatial" or
                    str((doc.get("flow") or {}).get("layout") or "") == "spatial")
    if spatial_mode and _spatial_world(doc) is not None:
        # 分组框的 padding / header 也要计入画布，保证框不被裁切
        for item in _spatial_group_boxes(doc, [n for n in nodes if n.get("id")],
                                         positions):
            bx, by, bw, bh = item["box"]
            max_x = max(max_x, bx + bw)
            max_y = max(max_y, by + bh)
    return (max_x + MARGIN, max_y + MARGIN)


# --------------------------------------------------------------------------
# 图例
# --------------------------------------------------------------------------

def _text_width(text: str) -> float:
    """粗估文字宽度（中文按 11 px/字，用于排图例）。"""
    width = 0.0
    for ch in text:
        width += 11.0 if ord(ch) > 0x2E80 else 6.2
    return width


def _legend_rows(doc: dict, mode: str = "layered") -> List[List[dict]]:
    rows: List[List[dict]] = []
    route_items = [
        {"kind": "line", "dash": ROUTE_DASH[key], "start_arrow": False, "end_arrow": True,
         "text": ROUTE_LEGEND[key],
         "color": SPATIAL_ROUTE_COLORS[key] if mode == "spatial" else COLORS["edge"]}
        for key in ROUTE_ORDER
    ]
    if has_undetermined_edges(doc):
        # 只有确实有未定边才多一行；没有未定边的关卡图例逐字不变
        route_items.append(
            {"kind": "line", "dash": ROUTE_DASH[UNDETERMINED_ROUTE],
             "start_arrow": False, "end_arrow": True,
             "text": UNDETERMINED_LEGEND_LINE,
             "color": SPATIAL_ROUTE_COLORS[UNDETERMINED_ROUTE]})
    rows.append(route_items)

    direction_items = [
        {"kind": "line", "dash": "", "start_arrow": True, "end_arrow": True,
         "text": "双箭头：可双向通行"},
        {"kind": "line", "dash": "", "start_arrow": False, "end_arrow": True,
         "text": "单向箭头：只能顺箭头走"},
    ]
    shape_items = [
        {"kind": "swatch", "shape": "circle", "fill": COLORS["roleFill"],
         "stroke": COLORS["roleStroke"], "text": "圆形：段落开头/结尾/交界"},
        {"kind": "swatch", "shape": "rect", "fill": COLORS["nodeFill"],
         "stroke": COLORS["nodeStroke"], "text": "矩形：节拍节点"},
        {"kind": "swatch", "shape": "rect", "fill": COLORS["hubFill"],
         "stroke": COLORS["hubStroke"], "text": "蓝框：Hub / 段内局部中心"},
    ]
    rows.append(direction_items + shape_items)

    # 锁色图例：palette 恒空 → 只显示「不按锁上色」说明（阶段 12 锁图另出）
    palette = access_palette(doc)
    color_items = []
    for lock in palette["locks"]:
        color = ACCESS_PALETTE[lock["index"] % len(ACCESS_PALETTE)]
        requires = lock["requires"]
        text = "%s：需 %s" % (node_label(lock["node"]), "+".join(requires) if requires else "?")
        color_items.append({"kind": "swatch", "shape": "rect", "fill": color["fill"],
                            "stroke": color["stroke"], "text": text})
    if not color_items:
        color_items.append({"kind": "swatch", "shape": "rect", "fill": COLORS["nodeFill"],
                            "stroke": COLORS["nodeStroke"], "text": "流程图不按锁上色（锁图在阶段 12）"})
    for start in range(0, len(color_items), 3):
        rows.append(color_items[start:start + 3])
    rows.append([{"kind": "text", "text": HEIGHT_LEGEND}])
    if mode == "spatial":
        rows.append([{"kind": "text",
                      "text": "分组框：白色虚线框=空间重叠/非常接近的区域组；"
                              "标题=区域 id/名称 + z 范围（供后续开发）"}])
        rows.append([{"kind": "text",
                      "text": "连线配色：main 蓝实线 / secondary 黄虚线 / special 紫点线；"
                              "端点在节点边界、正交避障"}])
        rows.append([{"kind": "text",
                      "text": "同型线交叠：同一路线等级的两条线压在一起时改用明度分档"
                              "（第 1 条原色 / 第 2 条加亮 / 第 3 条压暗），线型与含义不变"}])
        rows.append([{"kind": "text", "text": SPATIAL_LEGEND_TEXT}])
    return rows


def _legend_metrics(doc: dict, mode: str = "layered") -> Tuple[List[List[dict]], float, float]:
    rows = _legend_rows(doc, mode)
    row_widths = []
    for row in rows:
        width = 0.0
        for item in row:
            if item["kind"] == "line":
                width += 46 + 8 + _text_width(item["text"])
            elif item["kind"] == "swatch":
                width += 20 + 8 + _text_width(item["text"])
            else:
                width += _text_width(item["text"])
        width += 26 * max(0, len(row) - 1)
        row_widths.append(width)
    return rows, max(row_widths), 26.0 * len(rows) + 16.0


def _legend_svg(doc: dict, width: float, top: float, mode: str = "layered") -> List[str]:
    rows, row_width, height = _legend_metrics(doc, mode)
    parts = ['<g font-size="11" fill="%s">' % COLORS["legend"]]
    y = top + 16
    for row in rows:
        x = 24.0
        for item in row:
            if item["kind"] == "line":
                dash_attr = ' stroke-dasharray="%s"' % item["dash"] if item["dash"] else ""
                markers = ""
                if item["end_arrow"]:
                    markers += ' marker-end="url(#arrow)"'
                if item["start_arrow"]:
                    markers += ' marker-start="url(#arrow)"'
                color = item.get("color") or COLORS["edge"]
                parts.append(
                    '<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" '
                    'stroke-width="2"%s%s/>' % (
                        x, y, x + 40, y, color, dash_attr, markers))
                parts.append('<text x="%.1f" y="%.1f">%s</text>' % (
                    x + 48, y + 4, escape(item["text"])))
                x += 46 + 8 + _text_width(item["text"]) + 26
            elif item["kind"] == "text":
                parts.append('<text x="%.1f" y="%.1f">%s</text>' % (
                    x, y + 4, escape(item["text"])))
                x += _text_width(item["text"]) + 26
            else:
                if item["shape"] == "circle":
                    parts.append('<circle cx="%.1f" cy="%.1f" r="7" fill="%s" stroke="%s" '
                                 'stroke-width="1.4"/>' % (
                                     x + 8, y, item["fill"], item["stroke"]))
                else:
                    parts.append('<rect x="%.1f" y="%.1f" width="18" height="14" rx="3" '
                                 'fill="%s" stroke="%s" stroke-width="1.2"/>' % (
                                     x, y - 7, item["fill"], item["stroke"]))
                parts.append('<text x="%.1f" y="%.1f">%s</text>' % (
                    x + 28, y + 4, escape(item["text"])))
                x += 20 + 8 + _text_width(item["text"]) + 26
        y += 26
    parts.append("</g>")
    return parts


# --------------------------------------------------------------------------
# draw.io
# --------------------------------------------------------------------------

def _drawio_node_value(node: dict, areas: Dict[str, dict]) -> str:
    label, meta = node_caption(node, areas)
    safe_label = escape(label).replace('"', "&quot;")
    if not meta:
        return safe_label
    safe_meta = escape(meta).replace('"', "&quot;")
    # 内存里的 value 用 HTML（draw.io 的 html=1 语义）；写进 XML 属性时统一用 quoteattr 转义。
    # 注意：value 里不要出现未转义的双引号，否则 quoteattr 会改用单引号属性，部分解析器读不了。
    return (safe_label + "<br>" +
            "<font style='font-size:11px;color:%s'>" % COLORS["metaFont"] + safe_meta + "</font>")


def _drawio_node_style(node: dict, hub: str, palette: Dict[str, object], centers: set) -> str:
    fill, stroke, font = node_colors(node, hub, palette, centers)
    if is_boundary(node):
        return ("ellipse;whiteSpace=wrap;html=1;fillColor=%s;strokeColor=%s;fontColor=%s;"
                "fontSize=12;align=center;verticalAlign=middle;strokeWidth=1.6;" % (fill, stroke, font))
    highlighted = (hub and node.get("id") == hub) or (node.get("id") in centers)
    return ("rounded=1;whiteSpace=wrap;html=1;fillColor=%s;strokeColor=%s;fontColor=%s;"
            "fontSize=12;arcSize=12;align=left;spacingLeft=10;strokeWidth=%s;" % (
                fill, stroke, font, "2" if highlighted else "1.2"))


def _drawio_edge_style(edge: dict, mode: str) -> str:
    is_undetermined = route_of(edge) == UNDETERMINED_ROUTE
    stroke = SPATIAL_ROUTE_COLORS[UNDETERMINED_ROUTE] if is_undetermined else COLORS["edge"]
    if mode in ("radial", "sections"):
        style = ("edgeStyle=none;html=1;strokeColor=%s;endArrow=block;endFill=1;"
                 "fontSize=10;fontColor=%s;" % (stroke, COLORS["legend"]))
    elif mode == "spatial":
        # 节点位置来自区域平面位置，端口不再固定；让 draw.io 自己正交绕开节点
        style = ("edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;strokeColor=%s;"
                 "endArrow=block;endFill=1;fontSize=10;fontColor=%s;" % (
                     stroke, COLORS["legend"]))
    else:
        style = ("edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;strokeColor=%s;"
                 "endArrow=block;endFill=1;fontSize=10;fontColor=%s;"
                 "exitX=0.5;exitY=1;entryX=0.5;entryY=0;" % (stroke, COLORS["legend"]))
    if is_undetermined:
        style += "strokeWidth=%s;opacity=60;" % _short_num(SPATIAL_ROUTE_WIDTHS[UNDETERMINED_ROUTE])
    if direction_of(edge) == "two-way":
        style += "startArrow=block;startFill=1;"
    dash = dash_of(edge)
    if dash:
        style += "dashed=1;dashPattern=%s;" % dash
    return style


def to_drawio(doc: dict, mode: str = "layered") -> str:
    if mode == "order":
        import flow_order
        return flow_order.to_drawio(doc)
    flow = doc.get("flow") or {}
    nodes = flow.get("nodes") or []
    edges = flow.get("edges") or []
    areas = {a.get("id"): a for a in (doc.get("areas") or []) if isinstance(a, dict)}
    palette = access_palette(doc)
    centers = section_centers(doc) if mode == "sections" else set()
    positions = layout(doc, mode)
    width, height = canvas_size(doc, positions, mode)
    title = (doc.get("meta") or {}).get("name") or (doc.get("meta") or {}).get("levelId") or "flow"
    hub = flow.get("hub") or ""
    hub_label = ""
    for node in nodes:
        if hub and node.get("id") == hub:
            hub_label = node_label(node)
            break

    if mode == "spatial":
        positions, spatial_node_rects, spatial_routes, spatial_boxes, spatial_labels, extent = (
            _spatial_export_payload(doc, nodes, edges, positions))
        width = max(width, extent[0])
        height = max(height, extent[1])
    else:
        spatial_node_rects, spatial_routes, spatial_boxes = {}, {}, []
        spatial_labels = {}

    # 分组框作为普通 vertex 导出（与 SVG 同几何）
    box_cells = []
    for box_index, item in enumerate(spatial_boxes):
        bx, by, bw, bh = item["box"]
        box_title = _truncate_group_title(item["title"], bw)
        box_style = ("rounded=1;dashed=1;fillColor=none;strokeColor=#5b6b85;"
                     "verticalAlign=top;align=left;spacingLeft=8;spacingTop=6;"
                     "fontColor=#9fb0c8;fontSize=12.5;")
        box_cells.append(
            '        <mxCell id="g%d" value=%s style=%s vertex="1" parent="1">\n'
            '          <mxGeometry x="%.1f" y="%.1f" width="%.1f" height="%.1f" as="geometry" />\n'
            "        </mxCell>" % (
                box_index, quoteattr(escape(box_title).replace('"', "&quot;")),
                quoteattr(box_style), bx, by, bw, bh))

    node_cells = []
    for node in nodes:
        nid = node.get("id")
        if nid not in positions:
            continue
        x, y = positions[nid]
        w, h = node_size(node)
        node_cells.append(
            '        <mxCell id="node-%s" value=%s style=%s vertex="1" parent="1">\n'
            '          <mxGeometry x="%.1f" y="%.1f" width="%.1f" height="%.1f" as="geometry" />\n'
            "        </mxCell>" % (
                escape(str(nid)), quoteattr(_drawio_node_value(node, areas)),
                quoteattr(_drawio_node_style(node, hub, palette, centers)), x, y, w, h)
        )

    edge_cells = []
    for index, edge in enumerate(edges):
        src, dst = edge.get("from"), edge.get("to")
        if src not in positions or dst not in positions:
            continue
        label = str(edge.get("label") or "")
        if mode != "spatial":
            edge_cells.append(
                '        <mxCell id="edge-%d" value=%s style=%s edge="1" parent="1" '
                'source="node-%s" target="node-%s">\n'
                '          <mxGeometry relative="1" as="geometry" />\n'
                "        </mxCell>" % (
                    index, quoteattr(escape(label).replace('"', "&quot;")),
                    quoteattr(_drawio_edge_style(edge, mode)),
                    escape(str(src)), escape(str(dst)))
            )
            continue
        route = spatial_routes.get(index)
        src_rect = spatial_node_rects.get(src)
        dst_rect = spatial_node_rects.get(dst)
        if route is None or src_rect is None or dst_rect is None:
            continue
        points = route["points"]
        route_key = route_of(edge)
        color = route_tier_color(route_key, route.get("tier") or 0)
        width_value = SPATIAL_ROUTE_WIDTHS[route_key]
        exit_x = _clamp((points[0][0] - src_rect[0]) / src_rect[2], 0.0, 1.0)
        exit_y = _clamp((points[0][1] - src_rect[1]) / src_rect[3], 0.0, 1.0)
        entry_x = _clamp((points[-1][0] - dst_rect[0]) / dst_rect[2], 0.0, 1.0)
        entry_y = _clamp((points[-1][1] - dst_rect[1]) / dst_rect[3], 0.0, 1.0)
        opacity_token = ""
        if route_key == UNDETERMINED_ROUTE:
            opacity_token = "opacity=60;"
        elif route_key != "main":
            opacity_token = "opacity=72;"
        edge_style = (
            "edgeStyle=none;rounded=0;html=1;strokeColor=%s;strokeWidth=%s;%s"
            "endArrow=block;endSize=8;endFill=1;"
            "labelBackgroundColor=#151a24;fontColor=#c9d4e6;fontSize=10;"
            "labelBorderColor=none;"
            "exitX=%.4f;exitY=%.4f;entryX=%.4f;entryY=%.4f;"
            "exitDx=0;exitDy=0;entryDx=0;entryDy=0;") % (
                color, _short_num(width_value), opacity_token,
                exit_x, exit_y, entry_x, entry_y)
        if direction_of(edge) == "two-way":
            edge_style += "startArrow=block;startSize=8;startFill=1;"
        dash = dash_of(edge)
        if dash:
            edge_style += "dashed=1;dashPattern=%s;" % dash
        interior = points[1:-1]
        if interior:
            point_xml = "\n".join(
                '            <mxPoint x="%.1f" y="%.1f" />' % (point[0], point[1])
                for point in interior)
            geometry_xml = (
                '          <mxGeometry relative="1" as="geometry">\n'
                '            <Array as="points">\n'
                "%s\n"
                "            </Array>\n"
                "          </mxGeometry>" % point_xml)
        else:
            geometry_xml = (
                '          <mxGeometry relative="1" as="geometry">\n'
                '            <Array as="points" />\n'
                "          </mxGeometry>")
        edge_label = (spatial_labels.get(index) or {}).get("text") or ""
        edge_cells.append(
            '        <mxCell id="edge-%d" value=%s style=%s edge="1" parent="1" '
            'source="node-%s" target="node-%s">\n'
            "%s\n"
            "        </mxCell>" % (
                index, quoteattr(escape(edge_label).replace('"', "&quot;")),
                quoteattr(edge_style), escape(str(src)), escape(str(dst)),
                geometry_xml))
    # draw.io 后出现的 cell 画在上层：spatial 分组框→边→节点，让节点压住连线；
    # 其它布局保持原有顺序（先节点后边），避免动到 demo 输出。
    if mode == "spatial":
        cells = box_cells + edge_cells + node_cells
    else:
        cells = node_cells + edge_cells
    legend_prefix = ("Hub：%s　" % hub_label) if hub_label else ""
    legend_lines = [legend_prefix + LEGEND_LINES[0]] + LEGEND_LINES[1:]
    if has_undetermined_edges(doc):
        legend_lines.insert(1, UNDETERMINED_LEGEND_LINE)   # drawio 图例：有未定边才补这一行
    for lock in palette["locks"]:
        color = ACCESS_PALETTE[lock["index"] % len(ACCESS_PALETTE)]
        requires = lock["requires"]
        legend_lines.append("锁钥色：%s=%s（需 %s）" % (
            color["name"], node_label(lock["node"]), "+".join(requires) if requires else "?"))
    legend_lines.append(HEIGHT_LEGEND)
    if mode == "spatial":
        legend_lines.append("分组框：白色虚线框=空间重叠/非常接近的区域组；"
                            "标题=区域 id/名称 + z 范围（供后续开发）")
        legend_lines.append("连线配色：main 蓝 / secondary 黄虚线 / special 紫点线；"
                            "端点在节点边界、正交避障")
        legend_lines.append("同型线交叠：同一路线等级的两条线压在一起时改用明度分档"
                            "（第 1 条原色 / 第 2 条加亮 / 第 3 条压暗），线型与含义不变")
        legend_lines.append(SPATIAL_LEGEND_TEXT)
    page_height = height - 8 + 18 * len(legend_lines) + 16
    if mode == "spatial":
        # 双保险：部分 draw.io 编辑器不读 mxGraphModel.background，再放一个锁定背景矩形
        # 作为 root 之后的第一个 cell（位于所有 box/edge/node 之下）。
        bg_cell = (
            '        <mxCell id="bg" value="" style="rounded=0;fillColor=%s;'
            'strokeColor=none;locked=1;movable=0;resizable=0;deletable=0;connectable=0;'
            'pointerEvents=0;" vertex="1" parent="1">\n'
            '          <mxGeometry x="0" y="0" width="%d" height="%d" as="geometry" />\n'
            "        </mxCell>" % (DRAWIO_BG, int(width), int(page_height))
        )
        cells = [bg_cell] + cells
    for index, line in enumerate(legend_lines):
        cells.append(
            '        <mxCell id="legend-note-%d" value=%s style="text;html=1;fontSize=11;'
            'fontColor=%s;align=left;verticalAlign=top;whiteSpace=wrap;" vertex="1" parent="1">\n'
            '          <mxGeometry x="40" y="%.1f" width="%.1f" height="16" as="geometry" />\n'
            "        </mxCell>" % (
                index, quoteattr(escape(line).replace('"', "&quot;")), COLORS["legend"],
                height - 8 + index * 18, max(460.0, width - 80))
        )

    # 画布底色跟导出 SVG 一致，且深浅色编辑器都显示同一块深底（见 DRAWIO_BG）
    background_attr = ' background="%s"' % DRAWIO_BG
    return (
        '<mxfile host="app.diagrams.net" modified="%s" agent="level-whitebox" version="24.0.0" data-lw-version="%s" type="device">\n'
        '  <diagram id="flow" name="%s">\n'
        '    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" '
        'arrows="1" fold="1" page="1" pageScale="1" pageWidth="%d" pageHeight="%d" math="0" shadow="0"%s>\n'
        "      <root>\n"
        '        <mxCell id="0" />\n'
        '        <mxCell id="1" parent="0" />\n'
        "%s\n"
        "      </root>\n"
        "    </mxGraphModel>\n"
        "  </diagram>\n"
        "</mxfile>\n"
    ) % (
        "2026-01-01T00:00:00.000Z",
        str((doc.get("meta") or {}).get("version") or 1),
        escape(title),
        int(width), int(page_height),
        background_attr,
        "\n".join(cells),
    )


# --------------------------------------------------------------------------
# SVG
# --------------------------------------------------------------------------

def _svg_node(node: dict, x: float, y: float, hub: str,
              areas: Dict[str, dict], palette: Dict[str, object], centers: set) -> List[str]:
    w, h = node_size(node)
    label, meta = node_caption(node, areas)
    fill, stroke, font = node_colors(node, hub, palette, centers)
    parts = ['<g><title>%s</title>' % escape(label)]
    if is_boundary(node):
        parts.append('<circle cx="%.1f" cy="%.1f" r="%.1f" fill="%s" stroke="%s" '
                     'stroke-width="1.6"/>' % (x + w / 2.0, y + h / 2.0, w / 2.0, fill, stroke))
        if meta:
            parts.append('<text x="%.1f" y="%.1f" fill="%s" font-size="12.5" font-weight="600" '
                         'text-anchor="middle">%s</text>' % (
                             x + w / 2.0, y + h / 2.0 - 1.0, font, escape(label)))
            parts.append('<text x="%.1f" y="%.1f" fill="%s" font-size="10" '
                         'text-anchor="middle">%s</text>' % (
                             x + w / 2.0, y + h / 2.0 + 16.0, COLORS["metaFont"], escape(meta)))
        else:
            parts.append('<text x="%.1f" y="%.1f" fill="%s" font-size="13" font-weight="600" '
                         'text-anchor="middle">%s</text>' % (
                             x + w / 2.0, y + h / 2.0 + 4.5, font, escape(label)))
    else:
        highlighted = (hub and node.get("id") == hub) or (node.get("id") in centers)
        parts.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="10" fill="%s" '
                     'stroke="%s" stroke-width="%s"/>' % (
                         x, y, w, h, fill, stroke, "2" if highlighted else "1.2"))
        parts.append('<text x="%.1f" y="%.1f" fill="%s" font-size="12.5" font-weight="600">%s</text>' % (
            x + 10, y + 24, font, escape(label)))
        if meta:
            parts.append('<text x="%.1f" y="%.1f" fill="%s" font-size="11">%s</text>' % (
                x + 10, y + 44, COLORS["metaFont"], escape(meta)))
    parts.append("</g>")
    return parts


def _rect_center(rect: Tuple[float, float, float, float]) -> Tuple[float, float]:
    return (rect[0] + rect[2] / 2.0, rect[1] + rect[3] / 2.0)


def _rects_intersect(a, b) -> bool:
    """两个 (x, y, w, h) 矩形是否真的相交（仅边界相切不算）。"""
    return (a[0] < b[0] + b[2] and b[0] < a[0] + a[2]
            and a[1] < b[1] + b[3] and b[1] < a[1] + a[3])


def _point_strictly_inside(point, rect, pad: float = 1.0) -> bool:
    """点是否落在矩形内部（pad 可收缩矩形，用来保留边界容差）。"""
    x, y = point
    rx, ry, rw, rh = rect
    return rx + pad < x < rx + rw - pad and ry + pad < y < ry + rh - pad


def _segment_rect_clip(p, q, rect) -> Optional[Tuple[float, float]]:
    """Liang-Barsky：线段 p→q 落在矩形内的参数区间 (t0, t1)；无交集返回 None。"""
    x0, y0 = p
    x1, y1 = q
    dx, dy = x1 - x0, y1 - y0
    t0, t1 = 0.0, 1.0
    for edge_p, edge_q in ((-dx, x0 - rect[0]), (dx, rect[0] + rect[2] - x0),
                           (-dy, y0 - rect[1]), (dy, rect[1] + rect[3] - y0)):
        if abs(edge_p) < 1e-12:
            if edge_q < 0.0:
                return None
            continue
        ratio = edge_q / edge_p
        if edge_p < 0.0:
            if ratio > t1:
                return None
            if ratio > t0:
                t0 = ratio
        else:
            if ratio < t0:
                return None
            if ratio < t1:
                t1 = ratio
    if t0 > t1:
        return None
    return (t0, t1)


def _segment_intersects_rect(p, q, rect) -> bool:
    """线段是否真正穿过矩形（只贴边不算穿越）。"""
    clip = _segment_rect_clip(p, q, rect)
    if clip is None:
        return False
    t0, t1 = clip
    if t1 - t0 <= 1e-9:
        return False
    mid = (p[0] + (q[0] - p[0]) * (t0 + t1) / 2.0,
           p[1] + (q[1] - p[1]) * (t0 + t1) / 2.0)
    rx, ry, rw, rh = rect
    return rx + 1e-6 < mid[0] < rx + rw - 1e-6 and ry + 1e-6 < mid[1] < ry + rh - 1e-6


def _cross_value(o, a, b) -> float:
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def _segments_cross(a, b, c, d) -> bool:
    """两条线段是否真正交叉（共用端点 / 仅相切不算）。"""
    eps = 1e-9
    d1 = _cross_value(c, d, a)
    d2 = _cross_value(c, d, b)
    d3 = _cross_value(a, b, c)
    d4 = _cross_value(a, b, d)
    return (((d1 > eps and d2 < -eps) or (d1 < -eps and d2 > eps)) and
            ((d3 > eps and d4 < -eps) or (d3 < -eps and d4 > eps)))


def _dedupe_points(points):
    cleaned = []
    for point in points:
        if (not cleaned or
                math.hypot(point[0] - cleaned[-1][0], point[1] - cleaned[-1][1]) > 1e-9):
            cleaned.append(point)
    return cleaned


def _polyline_segments(points):
    return [(points[i], points[i + 1]) for i in range(len(points) - 1)]


def _polyline_length(points) -> float:
    return sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in _polyline_segments(points))


def _polyline_folds(points) -> int:
    """折点数：方向真正发生变化的内点。"""
    folds = 0
    previous = None
    for a, b in _polyline_segments(points):
        dx = round(b[0] - a[0], 9)
        dy = round(b[1] - a[1], 9)
        if abs(dx) < 1e-9 and abs(dy) < 1e-9:
            continue
        direction = (0 if abs(dx) < 1e-9 else (1 if dx > 0 else -1),
                     0 if abs(dy) < 1e-9 else (1 if dy > 0 else -1))
        if previous is not None and direction != previous:
            folds += 1
        previous = direction
    return folds


def _rect_boundary_tangent(rect, target):
    """矩形中心朝 target 方向的边界交点 + 该边的切向单位向量。"""
    cx, cy = _rect_center(rect)
    dx = target[0] - cx
    dy = target[1] - cy
    hw = rect[2] / 2.0
    hh = rect[3] / 2.0
    if abs(dx) < 1e-9 and abs(dy) < 1e-9:
        return (cx, cy), (1.0, 0.0)
    tx = hw / abs(dx) if abs(dx) > 1e-12 else float("inf")
    ty = hh / abs(dy) if abs(dy) > 1e-12 else float("inf")
    if tx <= ty:
        sign = 1.0 if dx > 0 else -1.0
        point = (cx + sign * hw, cy + dy * tx)
        normal = (sign, 0.0)
    else:
        sign = 1.0 if dy > 0 else -1.0
        point = (cx + dx * ty, cy + sign * hh)
        normal = (0.0, sign)
    return point, (-normal[1], normal[0])


def _spatial_lead_length(index: int) -> float:
    """端线段长度固定 ≥26px（再长会顶到分组框标题区）。"""
    return SPATIAL_EDGE_LEAD_PX


def _spatial_port(rect, target, offset: float,
                  lead_length: float = SPATIAL_EDGE_LEAD_PX):
    """节点边界落点 + 垂直端线段后的引线点 + 外法线。

    落点沿边界切线偏移 offset，并保证距矩形两个角 ≥ SPATIAL_EDGE_PORT_CORNER_MARGIN_PX，
    引线点 = 落点沿外法线走 lead_length，端线段因此天然垂直边界、无折点。
    """
    point, tangent = _rect_boundary_tangent(rect, target)
    normal = (tangent[1], -tangent[0])   # 外法线
    margin = SPATIAL_EDGE_PORT_CORNER_MARGIN_PX
    if abs(tangent[1]) > 0.5:            # 竖直边：落点沿 y 微调
        low = rect[1] + margin
        high = rect[1] + rect[3] - margin
        y = _clamp(point[1] + tangent[1] * offset, low, high)
        anchor = (point[0], y)
    else:                                 # 水平边：落点沿 x 微调
        low = rect[0] + margin
        high = rect[0] + rect[2] - margin
        x = _clamp(point[0] + tangent[0] * offset, low, high)
        anchor = (x, point[1])
    lead = (anchor[0] + normal[0] * lead_length,
            anchor[1] + normal[1] * lead_length)
    return anchor, lead, normal


def _point_corner_distance(point, rect) -> float:
    corners = ((rect[0], rect[1]), (rect[0] + rect[2], rect[1]),
               (rect[0], rect[1] + rect[3]), (rect[0] + rect[2], rect[1] + rect[3]))
    return min(math.hypot(point[0] - corner[0], point[1] - corner[1])
               for corner in corners)


def _spatial_lead_penalty(points, start_anchor, start_rect, end_anchor, end_rect) -> float:
    """端线段硬规则检查：垂直边界、长度 ≥ lead、落点不贴角；违例每条 +500。"""
    if (start_anchor is None or end_anchor is None or
            start_rect is None or end_rect is None or len(points) < 3):
        return 0.0
    penalty = 0.0
    # 首段：锚点 → 引线点
    first = (points[1][0] - points[0][0], points[1][1] - points[0][1])
    first_length = math.hypot(first[0], first[1])
    start_normal = _rect_side_normal(start_rect, start_anchor)
    if (first_length < SPATIAL_EDGE_LEAD_PX - 1e-6 or
            abs(first[0] * start_normal[1] - first[1] * start_normal[0]) > 0.01 or
            first[0] * start_normal[0] + first[1] * start_normal[1] <= 0.0 or
            _point_corner_distance(start_anchor, start_rect) <
            SPATIAL_EDGE_PORT_CORNER_MARGIN_PX - 1e-6):
        penalty += SPATIAL_SCORE_LEAD_VIOLATION
    # 末段：引线点 → 目标锚点（方向指向节点内部）
    last = (points[-1][0] - points[-2][0], points[-1][1] - points[-2][1])
    last_length = math.hypot(last[0], last[1])
    end_normal = _rect_side_normal(end_rect, end_anchor)
    if (last_length < SPATIAL_EDGE_LEAD_PX - 1e-6 or
            abs(last[0] * end_normal[1] - last[1] * end_normal[0]) > 0.01 or
            last[0] * end_normal[0] + last[1] * end_normal[1] >= 0.0 or
            _point_corner_distance(end_anchor, end_rect) <
            SPATIAL_EDGE_PORT_CORNER_MARGIN_PX - 1e-6):
        penalty += SPATIAL_SCORE_LEAD_VIOLATION
    return penalty


def _rect_side_normal(rect, point) -> Tuple[float, float]:
    """判断边界点落在哪条边，返回该边外法线（轴对齐）。"""
    eps = 1e-6
    if abs(point[0] - rect[0]) <= eps:
        return (-1.0, 0.0)
    if abs(point[0] - (rect[0] + rect[2])) <= eps:
        return (1.0, 0.0)
    if abs(point[1] - rect[1]) <= eps:
        return (0.0, -1.0)
    return (0.0, 1.0)


def _spatial_endpoint(rect, target, offset: float) -> Tuple[float, float]:
    """节点边界上的连线端点：边界交点沿该边切线偏移 offset（夹在边的范围内）。"""
    point, tangent = _rect_boundary_tangent(rect, target)
    x = point[0] + tangent[0] * offset
    y = point[1] + tangent[1] * offset
    if abs(tangent[1]) > 0.5:      # 竖直边：沿边夹 y
        y = _clamp(y, rect[1] + 1.0, rect[1] + rect[3] - 1.0)
    else:                           # 水平边：沿边夹 x
        x = _clamp(x, rect[0] + 1.0, rect[0] + rect[2] - 1.0)
    return (x, y)


def _segment_orientation(a, b, eps: float = 1e-9) -> str:
    """线段方向：h 水平 / v 竖直 / d 斜线。"""
    dx = b[0] - a[0]
    dy = b[1] - a[1]
    if abs(dy) <= eps:
        return "h"
    if abs(dx) <= eps:
        return "v"
    return "d"


def _segment_bbox(a, b):
    return (min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]))


def _segment_pair_terms(a, b, c, d):
    """两条线段的 (交叉, 共线重叠长度, 近距平行)：一次算完，评分用。"""
    # 包围盒快速排除：交叉 / 近距平行都不可能
    a_min_x, a_min_y, a_max_x, a_max_y = _segment_bbox(a, b)
    c_min_x, c_min_y, c_max_x, c_max_y = _segment_bbox(c, d)
    if (a_max_x + SPATIAL_PARALLEL_NEAR_PX < c_min_x or
            c_max_x + SPATIAL_PARALLEL_NEAR_PX < a_min_x or
            a_max_y + SPATIAL_PARALLEL_NEAR_PX < c_min_y or
            c_max_y + SPATIAL_PARALLEL_NEAR_PX < a_min_y):
        return False, 0.0, False
    crossing = _segments_cross(a, b, c, d)
    overlap = 0.0
    near_parallel = False
    orientation = _segment_orientation(a, b)
    if orientation in ("h", "v") and orientation == _segment_orientation(c, d):
        if orientation == "h":
            distance = abs(a[1] - c[1])
            low_1 = min(a[0], b[0])
            high_1 = max(a[0], b[0])
            low_2 = min(c[0], d[0])
            high_2 = max(c[0], d[0])
        else:
            distance = abs(a[0] - c[0])
            low_1 = min(a[1], b[1])
            high_1 = max(a[1], b[1])
            low_2 = min(c[1], d[1])
            high_2 = max(c[1], d[1])
        projection = min(high_1, high_2) - max(low_1, low_2)
        if projection > 0.0:
            if distance <= SPATIAL_COLLINEAR_TOL_PX:
                overlap = projection
            elif (distance <= SPATIAL_PARALLEL_NEAR_PX and
                  projection >= SPATIAL_PARALLEL_MIN_OVERLAP_PX):
                near_parallel = True
    return crossing, overlap, near_parallel


SPATIAL_SIDE_NORMALS = {"N": (0.0, -1.0), "E": (1.0, 0.0),
                         "S": (0.0, 1.0), "W": (-1.0, 0.0)}
SPATIAL_SIDE_ORDER = ("N", "E", "S", "W")


def _spatial_side_for_direction(dx: float, dy: float) -> str:
    """接边另一端的方向 → N/E/S/W（屏幕坐标，y 向下）。"""
    if abs(dx) >= abs(dy):
        return "E" if dx > 0 else "W"
    return "S" if dy > 0 else "N"


def _spatial_route_candidates_tagged(s, t, index: int, ring):
    """候选 + 是否外圈绕行（长边给外圈候选奖励时用）。"""
    tagged = []
    if abs(t[0] - s[0]) <= 1e-6 or abs(t[1] - s[1]) <= 1e-6:
        tagged.append(([s, t], False))
    tagged.append(([s, (t[0], s[1]), t], False))
    tagged.append(([s, (s[0], t[1]), t], False))
    mid_x = (s[0] + t[0]) / 2.0
    mid_y = (s[1] + t[1]) / 2.0
    for offset in SPATIAL_CHANNEL_OFFSETS_PX:
        for sign in (1.0, -1.0):
            channel_x = mid_x + sign * offset
            tagged.append(([s, (channel_x, s[1]), (channel_x, t[1]), t], False))
    for offset in SPATIAL_CHANNEL_OFFSETS_PX:
        for sign in (1.0, -1.0):
            channel_y = mid_y + sign * offset
            tagged.append(([s, (s[0], channel_y), (t[0], channel_y), t], False))
    ring_left, ring_top, ring_right, ring_bottom = ring
    for points in ([s, (s[0], ring_top), (t[0], ring_top), t],
                   [s, (s[0], ring_bottom), (t[0], ring_bottom), t],
                   [s, (ring_left, s[1]), (ring_left, t[1]), t],
                   [s, (ring_right, s[1]), (ring_right, t[1]), t]):
        tagged.append((points, True))
    return tagged


def _spatial_route_candidates(s, t, index: int, ring):
    """正交折线候选：轴对齐直连（仅两端对齐时）→ 2 个 L → Z 形通道 ×16 → 外圈绕行 ×4。"""
    return [points for points, _ in _spatial_route_candidates_tagged(s, t, index, ring)]


def _count_box_hits(points, box_obstacles) -> int:
    """统计穿入非成员分组框的线段数（每条线段每框计 1）。"""
    if not box_obstacles:
        return 0
    hits = 0
    for a, b in _polyline_segments(points):
        for rect in box_obstacles:
            if _segment_intersects_rect(a, b, rect):
                hits += 1
    return hits


def _count_title_hits(points, title_obstacles) -> int:
    """统计穿标题矩形的（线段, 标题）对数。"""
    if not title_obstacles:
        return 0
    hits = 0
    for a, b in _polyline_segments(points):
        for rect in title_obstacles:
            if _segment_intersects_rect(a, b, rect):
                hits += 1
    return hits


def _score_spatial_route(points, obstacles, used_segments, title_obstacles=(),
                        box_obstacles=(), intra_group=False):
    """候选评分：1000*穿节点 + 180*交叉 + 400*穿标题 + 300*穿非成员分组框
    + 3*共线重叠 px + 60*近距平行对 + 25*斜段 + 12*折点 + 0.05*总长。"""
    segments = _polyline_segments(points)
    crossed_nodes = 0
    for rect in obstacles:
        if any(_segment_intersects_rect(a, b, rect) for a, b in segments):
            crossed_nodes += 1
    title_hits = _count_title_hits(points, title_obstacles)
    box_hits = _count_box_hits(points, box_obstacles)
    crossings = 0
    collinear_px = 0.0
    near_parallel_pairs = 0
    for a, b in segments:
        for c, d in used_segments:
            crossing, overlap, near_parallel = _segment_pair_terms(a, b, c, d)
            if crossing:
                crossings += 1
            collinear_px += overlap
            if near_parallel:
                near_parallel_pairs += 1
    diagonal = sum(1 for a, b in segments
                   if _segment_orientation(a, b) == "d")
    cross_coeff = (SPATIAL_SCORE_INTRA_CROSS if intra_group
                   else SPATIAL_SCORE_CROSS_EDGE)
    fold_coeff = (SPATIAL_SCORE_INTRA_FOLD if intra_group
                  else SPATIAL_SCORE_FOLD)
    score = (SPATIAL_SCORE_CROSS_NODE * crossed_nodes +
             cross_coeff * crossings +
             SPATIAL_SCORE_CROSS_TITLE * title_hits +
             SPATIAL_SCORE_BOX_CROSS * box_hits +
             SPATIAL_SCORE_COLLINEAR_PX * collinear_px +
             SPATIAL_SCORE_PARALLEL_NEAR * near_parallel_pairs +
             SPATIAL_SCORE_DIAGONAL * diagonal +
             fold_coeff * _polyline_folds(points) +
             SPATIAL_SCORE_LENGTH * _polyline_length(points))
    return score, crossed_nodes


def _simplify_polyline(points):
    """去掉重复点与共线中间点（保留首尾），把 A* 网格路径压成折线。"""
    points = _dedupe_points(points)
    if len(points) <= 2:
        return points
    simplified = [points[0]]
    for i in range(1, len(points) - 1):
        prev = simplified[-1]
        cur = points[i]
        nxt = points[i + 1]
        cross = ((cur[0] - prev[0]) * (nxt[1] - cur[1]) -
                 (cur[1] - prev[1]) * (nxt[0] - cur[0]))
        if abs(cross) < 1e-9:
            continue
        simplified.append(cur)
    simplified.append(points[-1])
    return simplified


def _nearest_free_cells(point, blocked, obstacles, origin_x, origin_y, cols, rows):
    """point 附近可通行、且与 point 连线不穿障碍的网格点（确定性排序，最多 4 个）。"""
    step = SPATIAL_GRID_STEP_PX
    cx = int(round((point[0] - origin_x) / step))
    cy = int(round((point[1] - origin_y) / step))
    candidates = []
    for iy in range(max(0, cy - 2), min(rows, cy + 3)):
        for ix in range(max(0, cx - 2), min(cols, cx + 3)):
            if blocked[iy][ix]:
                continue
            center = (origin_x + ix * step, origin_y + iy * step)
            candidates.append((math.hypot(center[0] - point[0],
                                          center[1] - point[1]), iy, ix, center))
    candidates.sort(key=lambda item: (item[0], item[1], item[2]))
    cells = []
    for _, iy, ix, center in candidates:
        if any(_segment_intersects_rect(point, center, rect) for rect in obstacles):
            continue
        cells.append((ix, iy, center))
        if len(cells) >= 4:
            break
    return cells


def _astar_route(s, t, obstacles):
    """网格 A* 兜底：16px 网格、四邻域、转弯 +40；返回折线点（含 s/t）或 None。

    网格用确定性开放集（f 相同取先入），同一份 doc 输出完全一致。
    """
    step = SPATIAL_GRID_STEP_PX
    xs = [s[0], t[0]]
    ys = [s[1], t[1]]
    for rect in obstacles:
        xs.extend((rect[0], rect[0] + rect[2]))
        ys.extend((rect[1], rect[1] + rect[3]))
    pad = 2.0 * step
    origin_x = math.floor((min(xs) - pad) / step) * step
    origin_y = math.floor((min(ys) - pad) / step) * step
    cols = int(math.ceil((max(xs) + pad - origin_x) / step)) + 1
    rows = int(math.ceil((max(ys) + pad - origin_y) / step)) + 1
    if cols < 2 or rows < 2 or cols * rows > SPATIAL_ASTAR_MAX_CELLS:
        return None
    blocked = [[False] * cols for _ in range(rows)]
    for rect in obstacles:
        ix0 = max(0, int(math.floor((rect[0] - origin_x) / step)))
        ix1 = min(cols - 1, int(math.ceil((rect[0] + rect[2] - origin_x) / step)))
        iy0 = max(0, int(math.floor((rect[1] - origin_y) / step)))
        iy1 = min(rows - 1, int(math.ceil((rect[1] + rect[3] - origin_y) / step)))
        for iy in range(iy0, iy1 + 1):
            py = origin_y + iy * step
            for ix in range(ix0, ix1 + 1):
                px = origin_x + ix * step
                if _point_strictly_inside((px, py), rect, 1e-6):
                    blocked[iy][ix] = True
    starts = _nearest_free_cells(s, blocked, obstacles, origin_x, origin_y, cols, rows)
    goals = _nearest_free_cells(t, blocked, obstacles, origin_x, origin_y, cols, rows)
    if not starts or not goals:
        return None
    goal_set = {(ix, iy) for ix, iy, _ in goals}
    dirs = ((1, 0), (-1, 0), (0, 1), (0, -1))
    counter = 0
    open_heap = []
    came_from = {}
    g_score = {}
    for ix, iy, center in starts:
        state = (ix, iy, 4)      # 4 = 起始无方向
        g_score[state] = 0.0
        h = abs(center[0] - t[0]) + abs(center[1] - t[1])
        heapq.heappush(open_heap, (h, counter, 0.0, ix, iy, 4))
        counter += 1
    final_state = None
    expansions = 0
    while open_heap:
        _, _, g, ix, iy, direction = heapq.heappop(open_heap)
        state = (ix, iy, direction)
        if g > g_score.get(state, float("inf")) + 1e-12:
            continue
        if (ix, iy) in goal_set:
            final_state = state
            break
        expansions += 1
        if expansions > SPATIAL_ASTAR_MAX_EXPANSIONS:
            return None
        px = origin_x + ix * step
        py = origin_y + iy * step
        for ndir, (dx, dy) in enumerate(dirs):
            nx = ix + dx
            ny = iy + dy
            if nx < 0 or ny < 0 or nx >= cols or ny >= rows or blocked[ny][nx]:
                continue
            turn = SPATIAL_GRID_TURN_COST if direction != 4 and direction != ndir else 0.0
            ng = g + step + turn
            nstate = (nx, ny, ndir)
            if ng >= g_score.get(nstate, float("inf")) - 1e-12:
                continue
            g_score[nstate] = ng
            came_from[nstate] = state
            nx_px = origin_x + nx * step
            ny_px = origin_y + ny * step
            h = abs(nx_px - t[0]) + abs(ny_px - t[1])
            heapq.heappush(open_heap, (ng + h, counter, ng, nx, ny, ndir))
            counter += 1
    if final_state is None:
        return None
    cells = []
    state = final_state
    while state is not None:
        cells.append((origin_x + state[0] * step, origin_y + state[1] * step))
        state = came_from.get(state)
    cells.reverse()
    first = cells[0]
    last = cells[-1]
    # 起终点是节点边界锚点，不一定落在网格点上：补一个正交小折点，避免斜线段
    starter_options = [None, (first[0], s[1]), (s[0], first[1])]
    ender_options = [None, (last[0], t[1]), (t[0], last[1])]
    for starter in starter_options:
        for ender in ender_options:
            raw = [s]
            if starter is not None:
                raw.append(starter)
            raw.extend(cells)
            if ender is not None:
                raw.append(ender)
            raw.append(t)
            path = _simplify_polyline(raw)
            if len(path) < 2:
                continue
            if any(_segment_orientation(a, b) == "d"
                   for a, b in _polyline_segments(path)):
                continue
            if any(_segment_intersects_rect(a, b, rect)
                   for a, b in _polyline_segments(path) for rect in obstacles):
                continue
            return path
    return None


def _assemble_route_points(start_anchor, route_points, end_anchor):
    """锚点 → 引线点 → 通道折线 → 引线点 → 锚点：端线段固定垂直边界、中间才允许折。"""
    points = [tuple(point) for point in route_points]
    if start_anchor is not None:
        points = [tuple(start_anchor)] + points
    if end_anchor is not None:
        points = points + [tuple(end_anchor)]
    return _dedupe_points(points)


def _route_spatial_edge(index: int, s, t, obstacles, used_segments, ring,
                        start_anchor=None, end_anchor=None,
                        start_rect=None, end_rect=None, title_obstacles=(),
                        box_obstacles=(), prefer_outer=False,
                        intra_group=False):
    """给一条 spatial 边选正交折线：先评分候选，全穿节点时用网格 A* 兜底。

    有锚点时评分按“锚点→引线→…→引线→锚点”的完整折线算，端线段违例额外 +500。
    """

    def evaluate(route_points, is_outer=False):
        full = _assemble_route_points(start_anchor, route_points, end_anchor)
        score, crossed = _score_spatial_route(
            full, obstacles, used_segments, title_obstacles, box_obstacles,
            intra_group)
        score += _spatial_lead_penalty(full, start_anchor, start_rect,
                                       end_anchor, end_rect)
        if prefer_outer and is_outer:
            score += SPATIAL_SCORE_OUTER_BONUS
        return score, crossed, full

    best = None
    for candidate, is_outer in _spatial_route_candidates_tagged(s, t, index, ring):
        points = _dedupe_points(candidate)
        if len(points) < 2:
            continue
        if any(_segment_orientation(a, b) == "d"
               for a, b in _polyline_segments(points)):
            continue
        score, crossed, full = evaluate(points, is_outer)
        if best is None or score < best[0] - 1e-12:
            best = (score, crossed, full)
    if best is None or best[1] > 0:
        astar_path = _astar_route(s, t, list(obstacles) + list(box_obstacles))
        if astar_path is not None:
            _, _, full = evaluate(astar_path)
            return full
        # A* 也失败：退回“穿节点最少的正交候选”，保证没有斜线段
        if best is not None:
            return best[2]
        return _assemble_route_points(start_anchor, [s, t], end_anchor)
    return best[2]


def _jog_route_segment(points, segment_index: int, delta: float):
    """把折线某一段垂直平移 delta，并用两个正交小折点接回原端点（端线段也能分道）。"""
    if segment_index < 0 or segment_index >= len(points) - 1:
        return None
    a, b = points[segment_index], points[segment_index + 1]
    orientation = _segment_orientation(a, b)
    if orientation not in ("h", "v"):
        return None
    jogged = [list(point) for point in points]
    if orientation == "h":
        shifted_a = (a[0], a[1] + delta)
        shifted_b = (b[0], b[1] + delta)
    else:
        shifted_a = (a[0] + delta, a[1])
        shifted_b = (b[0] + delta, b[1])
    replacement = [tuple(a), shifted_a, shifted_b, tuple(b)]
    new_points = jogged[: segment_index + 1] + [list(p) for p in replacement[1:]] + jogged[segment_index + 2:]
    result = _simplify_polyline([tuple(point) for point in new_points])
    if len(result) < 2:
        return None
    if any(_segment_orientation(a2, b2) == "d"
           for a2, b2 in _polyline_segments(result)):
        return None
    return result


def _shift_route_segment(points, segment_index: int, delta: float):
    """把折线里一段内部线段整体垂直平移 delta（相邻段仍保持正交），返回新折线或 None。"""
    if segment_index <= 0 or segment_index >= len(points) - 2:
        return None
    a, b = points[segment_index], points[segment_index + 1]
    orientation = _segment_orientation(a, b)
    if orientation not in ("h", "v"):
        return None
    shifted = [list(point) for point in points]
    if orientation == "v":
        shifted[segment_index][0] += delta
        shifted[segment_index + 1][0] += delta
    else:
        shifted[segment_index][1] += delta
        shifted[segment_index + 1][1] += delta
    simplified = _simplify_polyline([tuple(point) for point in shifted])
    if len(simplified) < 2:
        return None
    if any(_segment_orientation(a2, b2) == "d"
           for a2, b2 in _polyline_segments(simplified)):
        return None
    return simplified


def _route_segment_entries(routes):
    entries = []
    for index, route in routes.items():
        for segment_index, (a, b) in enumerate(_polyline_segments(route["points"])):
            entries.append((route["order"], index, segment_index, a, b))
    return entries


def _route_quality_conflicts(routes):
    """列出不同边之间的共线重叠 / 近距平行线段对（收尾分道与统计用）。"""
    entries = _route_segment_entries(routes)
    collinear = []
    near_parallel = []
    for i in range(len(entries)):
        for j in range(i + 1, len(entries)):
            order_a, index_a, _, a, b = entries[i]
            order_b, index_b, _, c, d = entries[j]
            if index_a == index_b:
                continue
            _, overlap, near = _segment_pair_terms(a, b, c, d)
            if overlap > 0.0:
                collinear.append((overlap, order_a, order_b, index_a, index_b))
            if near:
                near_parallel.append((order_a, order_b, index_a, index_b))
    return collinear, near_parallel


def _route_collinear_conflicts(routes):
    return _route_quality_conflicts(routes)[0]


def _hsl_shift_color(color: str, delta: float) -> str:
    """按 HSL 明度平移颜色：只改明度，色相与饱和度不动。"""
    text = str(color or "").lstrip("#")
    if len(text) != 6:
        return color
    try:
        rgb = [int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    except ValueError:
        return color
    hue, lightness, saturation = colorsys.rgb_to_hls(*rgb)
    lightness = max(0.0, min(1.0, lightness + delta))
    red, green, blue = colorsys.hls_to_rgb(hue, lightness, saturation)
    return "#%02x%02x%02x" % (round(red * 255), round(green * 255), round(blue * 255))


def route_tier_color(route_key: str, tier: int) -> str:
    """同型线明度档：0 原色、1 加亮、2 压暗；超出只沿用最后一档。"""
    base = SPATIAL_ROUTE_COLORS.get(route_key, COLORS["edge"])
    if route_key == UNDETERMINED_ROUTE:
        return base   # 未定边不分档：恒用灰色基色
    index = max(0, min(int(tier), len(SPATIAL_ROUTE_TIER_LIGHTNESS) - 1))
    return _hsl_shift_color(base, SPATIAL_ROUTE_TIER_LIGHTNESS[index])


def _segment_overlap_length(a, b, c, d) -> float:
    """同向（水平/垂直）两线段的重叠长度；间距超过阈值不算交叠。"""
    orientation = _segment_orientation(a, b)
    if orientation not in ("h", "v") or orientation != _segment_orientation(c, d):
        return 0.0
    if orientation == "h":
        distance = abs(a[1] - c[1])
        low_1, high_1 = min(a[0], b[0]), max(a[0], b[0])
        low_2, high_2 = min(c[0], d[0]), max(c[0], d[0])
    else:
        distance = abs(a[0] - c[0])
        low_1, high_1 = min(a[1], b[1]), max(a[1], b[1])
        low_2, high_2 = min(c[1], d[1]), max(c[1], d[1])
    if distance > SPATIAL_OVERLAP_NEAR_PX:
        return 0.0
    return max(0.0, min(high_1, high_2) - max(low_1, low_2))


def _routes_overlap_length(route_a, route_b) -> float:
    """只统计通道段（去掉两端端线段）的重叠；共用同一节点端口的两条线不算压线。"""
    segments_a = _polyline_segments(route_a["points"])[1:-1]
    segments_b = _polyline_segments(route_b["points"])[1:-1]
    total = 0.0
    for a, b in segments_a:
        for c, d in segments_b:
            total += _segment_overlap_length(a, b, c, d)
    return total


def _same_node_pair(route_a, route_b) -> bool:
    """两条边的起终点相同（同向或反向）→ 一定画在同一段路上。"""
    edge_a = route_a.get("edge") or {}
    edge_b = route_b.get("edge") or {}
    pair_a = {str(edge_a.get("from")), str(edge_a.get("to"))}
    pair_b = {str(edge_b.get("from")), str(edge_b.get("to"))}
    return pair_a == pair_b


def spatial_route_tiers(edges, routes) -> Dict[int, int]:
    """同一路线等级的边按交叠情况分档（同型线交叠 → 换明度）。

    档位按边的数据顺序（逐条比较已定档的同型边、统计压住的条数）确定，
    保证同一份 level.json 每次出图结果一致；不交叠的边恒为 0（原色）。
    """
    groups: Dict[str, List[int]] = {}
    for index, route in routes.items():
        edge = route.get("edge") or {}
        route_key = route_of(edge)
        if route_key == UNDETERMINED_ROUTE:
            continue   # 未定边不参与同型线明度分档
        groups.setdefault(route_key, []).append(index)
    tiers: Dict[int, int] = {index: 0 for index in routes}
    for indexes in groups.values():
        indexes.sort()
        for position, index in enumerate(indexes):
            stacked = sum(
                1 for earlier in indexes[:position]
                if _same_node_pair(routes[earlier], routes[index]) or
                _routes_overlap_length(routes[earlier], routes[index]) >= SPATIAL_OVERLAP_MIN_PX)
            tiers[index] = min(stacked, len(SPATIAL_ROUTE_TIER_LIGHTNESS) - 1)
    return tiers


def _spatial_route_metrics(routes) -> dict:
    """路由质量指标：共线重叠总长/对数、近距平行对数、斜段数、折点数、总长。"""
    entries = _route_segment_entries(routes)
    collinear_total = 0.0
    collinear_pairs = 0
    near_parallel_pairs = 0
    for i in range(len(entries)):
        for j in range(i + 1, len(entries)):
            _, index_a, _, a, b = entries[i]
            _, index_b, _, c, d = entries[j]
            if index_a == index_b:
                continue
            _, overlap, near_parallel = _segment_pair_terms(a, b, c, d)
            if overlap > 0.0:
                collinear_total += overlap
                collinear_pairs += 1
            if near_parallel:
                near_parallel_pairs += 1
    diagonal = 0
    folds = 0
    length = 0.0
    for route in routes.values():
        points = route["points"]
        diagonal += sum(1 for a, b in _polyline_segments(points)
                        if _segment_orientation(a, b) == "d")
        folds += _polyline_folds(points)
        length += route["length"]
    return {
        "collinear_total_px": collinear_total,
        "collinear_pairs": collinear_pairs,
        "near_parallel_pairs": near_parallel_pairs,
        "diagonal_segments": diagonal,
        "folds": folds,
        "length_px": length,
    }


def _spatial_crossing_edge_counts(routes) -> Dict[int, int]:
    """每条边与其它边的线段交叉次数（同一条边自己的段不算）。"""
    entries = _route_segment_entries(routes)
    counts: Dict[int, int] = {index: 0 for index in routes}
    for i in range(len(entries)):
        order_a, index_a, _, a, b = entries[i]
        for j in range(i + 1, len(entries)):
            order_b, index_b, _, c, d = entries[j]
            if index_a == index_b:
                continue
            if _segment_pair_terms(a, b, c, d)[0]:
                counts[index_a] = counts.get(index_a, 0) + 1
                counts[index_b] = counts.get(index_b, 0) + 1
    return counts


def _spatial_crossing_pairs(routes) -> int:
    counts = _spatial_crossing_edge_counts(routes)
    return sum(counts.values()) // 2


def _spatial_box_crossings(routes, boxes) -> Dict[int, List[int]]:
    """每个分组框被哪些非成员边穿过（线段与框矩形相交即算）。"""
    crossings: Dict[int, List[int]] = {}
    for box_index, box in enumerate(boxes):
        members = {node.get("id") for node in
                   (box.get("group") or {}).get("nodes") or []}
        rect = box["box"]
        for index, route in routes.items():
            if route["src"] in members or route["dst"] in members:
                continue
            if any(_segment_intersects_rect(a, b, rect)
                   for a, b in zip(route["points"], route["points"][1:])):
                crossings.setdefault(box_index, []).append(index)
    for box_index in crossings:
        crossings[box_index] = sorted(crossings[box_index])
    return crossings


def _edge_crossing_count(points, routes, target) -> int:
    """候选路径与其它已路由边的线段交叉次数（用于收尾直选低交叉候选）。"""
    segments = _polyline_segments(points)
    count = 0
    for index, other in routes.items():
        if index == target:
            continue
        other_segments = _polyline_segments(other["points"])
        for a, b in segments:
            for c, d in other_segments:
                if _segment_pair_terms(a, b, c, d)[0]:
                    count += 1
    return count


def _spatial_global_quality(routes, boxes):
    """收尾优化目标：框超限 → 交叉对 → 共线总长 → 近距对（越小越好）。"""
    box_crossings = _spatial_box_crossings(routes, boxes)
    per_box_excess = sum(max(0, len(edges) - 1) for edges in box_crossings.values())
    total = sum(len(edges) for edges in box_crossings.values())
    total_excess = max(0, total - 2)
    collinear_conflicts, near_conflicts = _route_quality_conflicts(routes)
    return (per_box_excess + total_excess,
            _spatial_crossing_pairs(routes),
            sum(item[0] for item in collinear_conflicts),
            len(near_conflicts))


def _spatial_side_counts(routes) -> Dict[Tuple[object, str], int]:
    counts: Dict[Tuple[object, str], int] = {}
    for route in routes.values():
        for side, node_id in ((route.get("start_side"), route["src"]),
                              (route.get("end_side"), route["dst"])):
            if side:
                counts[(node_id, side)] = counts.get((node_id, side), 0) + 1
    return counts


def _box_avoidance_rects(boxes, src, dst):
    """非成员边要避让的分组框内部矩形（外扩 4px）。"""
    rects = []
    pad = SPATIAL_BOX_AVOID_PAD_PX
    for box in boxes:
        member_ids = {node.get("id") for node in
                      (box.get("group") or {}).get("nodes") or []}
        if src in member_ids or dst in member_ids:
            continue
        x, y, w, h = box["box"]
        rects.append((x - pad, y - pad, w + 2.0 * pad, h + 2.0 * pad))
    return rects


def _route_spatial_edges(edges, node_rects, title_obstacles=(), boxes=()):
    """按两端直线距离升序逐条路由（短边先走，长边让位），再做收尾分道。"""
    routes = {}
    if node_rects:
        ring_pad = SPATIAL_OBSTACLE_PAD_PX + SPATIAL_OUTER_RING_PAD_PX
        ring = (
            min(rect[0] for rect in node_rects.values()) - ring_pad,
            min(rect[1] for rect in node_rects.values()) - ring_pad,
            max(rect[0] + rect[2] for rect in node_rects.values()) + ring_pad,
            max(rect[1] + rect[3] for rect in node_rects.values()) + ring_pad,
        )
    else:
        ring = (0.0, 0.0, 0.0, 0.0)
    # 第一步：按接边另一端的方向分侧（单侧 ≤2），同侧落点再沿边界均匀分布
    pending = []
    node_endpoints: Dict[object, List[dict]] = {}
    for index, edge in enumerate(edges):
        src, dst = edge.get("from"), edge.get("to")
        src_rect = node_rects.get(src)
        dst_rect = node_rects.get(dst)
        if src_rect is None or dst_rect is None:
            continue
        dst_center = _rect_center(dst_rect)
        src_center = _rect_center(src_rect)
        lead_length = _spatial_lead_length(index)
        obstacles = []
        for nid, rect in node_rects.items():
            if nid in (src, dst):
                continue
            obstacles.append((rect[0] - SPATIAL_OBSTACLE_PAD_PX,
                              rect[1] - SPATIAL_OBSTACLE_PAD_PX,
                              rect[2] + 2.0 * SPATIAL_OBSTACLE_PAD_PX,
                              rect[3] + 2.0 * SPATIAL_OBSTACLE_PAD_PX))
        intra_group = any(
            src in {node.get("id") for node in (box.get("group") or {}).get("nodes") or []}
            and dst in {node.get("id") for node in (box.get("group") or {}).get("nodes") or []}
            for box in boxes)
        item = {
            "index": index, "edge": edge, "src": src, "dst": dst,
            "obstacles": obstacles,
            "intra_group": intra_group,
            "box_obstacles": _box_avoidance_rects(boxes, src, dst),
            "start_rect": src_rect, "end_rect": dst_rect,
            "lead_length": lead_length,
        }
        pending.append(item)
        for role, node_id, rect, other_center in (
                ("start", src, src_rect, dst_center),
                ("end", dst, dst_rect, src_center)):
            center = _rect_center(rect)
            dx = other_center[0] - center[0]
            dy = other_center[1] - center[1]
            endpoint = {
                "item": item, "role": role, "rect": rect,
                "center": center, "dx": dx, "dy": dy,
                "desired_side": _spatial_side_for_direction(dx, dy),
                "index": index, "lead_length": lead_length,
            }
            node_endpoints.setdefault(node_id, []).append(endpoint)
    margin = SPATIAL_EDGE_PORT_CORNER_MARGIN_PX
    for endpoints in node_endpoints.values():
        per_side_max = (SPATIAL_DEGREE_PORT_EXCEPTION if len(endpoints) > 8
                        else SPATIAL_PORTS_PER_SIDE_MAX)
        groups = {side: [] for side in SPATIAL_SIDE_ORDER}
        overflow = []
        for endpoint in sorted(
                endpoints, key=lambda item: (item["index"],
                                             0 if item["role"] == "start" else 1)):
            side = endpoint["desired_side"]
            if len(groups[side]) < per_side_max:
                groups[side].append(endpoint)
            else:
                overflow.append(endpoint)
        for endpoint in overflow:
            length = math.hypot(endpoint["dx"], endpoint["dy"]) or 1.0
            best_side = None
            best_cost = None
            for side in SPATIAL_SIDE_ORDER:
                if len(groups[side]) >= per_side_max:
                    continue
                nx, ny = SPATIAL_SIDE_NORMALS[side]
                dot = (endpoint["dx"] * nx + endpoint["dy"] * ny) / length
                cost = (1.0 - dot, SPATIAL_SIDE_ORDER.index(side))
                if best_cost is None or cost < best_cost:
                    best_cost = cost
                    best_side = side
            if best_side is None:   # 度数 >8：按最空的一侧强制落户
                best_side = min(SPATIAL_SIDE_ORDER,
                                key=lambda side: (len(groups[side]),
                                                  SPATIAL_SIDE_ORDER.index(side)))
            groups[best_side].append(endpoint)
        for side in SPATIAL_SIDE_ORDER:
            group = groups[side]
            if not group:
                continue
            rect = group[0]["rect"]
            normal = SPATIAL_SIDE_NORMALS[side]
            if side in ("N", "S"):
                fixed = rect[1] if side == "N" else rect[1] + rect[3]
                low = rect[0] + margin
                high = rect[0] + rect[2] - margin
                for endpoint in group:
                    if abs(endpoint["dy"]) > 1e-9:
                        coord = (endpoint["center"][0] +
                                 endpoint["dx"] * (fixed - endpoint["center"][1]) /
                                 endpoint["dy"])
                    else:
                        coord = endpoint["center"][0]
                    endpoint["desired"] = _clamp(coord, low, high)
            else:
                fixed = rect[0] if side == "W" else rect[0] + rect[2]
                low = rect[1] + margin
                high = rect[1] + rect[3] - margin
                for endpoint in group:
                    if abs(endpoint["dx"]) > 1e-9:
                        coord = (endpoint["center"][1] +
                                 endpoint["dy"] * (fixed - endpoint["center"][0]) /
                                 endpoint["dx"])
                    else:
                        coord = endpoint["center"][1]
                    endpoint["desired"] = _clamp(coord, low, high)
            group.sort(key=lambda endpoint: (endpoint["desired"], endpoint["index"]))
            count = len(group)
            if count == 1:
                positions = [group[0]["desired"]]
            else:
                available = max(0.0, high - low)
                spacing = min(SPATIAL_ENDPOINT_TANGENT_PX, available / (count - 1))
                mean_desired = sum(endpoint["desired"] for endpoint in group) / count
                start = _clamp(mean_desired - spacing * (count - 1) / 2.0,
                               low, high - spacing * (count - 1))
                positions = [start + spacing * pos for pos in range(count)]
            for endpoint, position in zip(group, positions):
                if side in ("N", "S"):
                    anchor = (position, fixed)
                else:
                    anchor = (fixed, position)
                lead = (anchor[0] + normal[0] * endpoint["lead_length"],
                        anchor[1] + normal[1] * endpoint["lead_length"])
                item = endpoint["item"]
                if endpoint["role"] == "start":
                    item["start_anchor"] = anchor
                    item["s"] = lead
                    item["start_outward"] = normal
                    item["start_side"] = side
                else:
                    item["end_anchor"] = anchor
                    item["t"] = lead
                    item["end_outward"] = normal
                    item["end_side"] = side

    for item in pending:
        item["distance"] = math.hypot(
            item["end_anchor"][0] - item["start_anchor"][0],
            item["end_anchor"][1] - item["start_anchor"][1])
    # 短边先路由（长边后走、承担绕行），已路由线段进占用表
    pending.sort(key=lambda item: (item["distance"], item["index"]))
    used_segments: List[Tuple[Tuple[float, float], Tuple[float, float]]] = []
    for order, item in enumerate(pending):
        points = _route_spatial_edge(
            item["index"], item["s"], item["t"], item["obstacles"],
            used_segments, ring,
            start_anchor=item["start_anchor"], end_anchor=item["end_anchor"],
            start_rect=item["start_rect"], end_rect=item["end_rect"],
            title_obstacles=title_obstacles,
            box_obstacles=item["box_obstacles"],
            prefer_outer=item["distance"] > SPATIAL_LONG_EDGE_PX,
            intra_group=item["intra_group"])
        route_length = _polyline_length(points)
        routes[item["index"]] = {
            "edge": item["edge"],
            "src": item["src"],
            "dst": item["dst"],
            "s": item["s"],
            "t": item["t"],
            "obstacles": item["obstacles"],
            "box_obstacles": item["box_obstacles"],
            "start_anchor": item["start_anchor"],
            "end_anchor": item["end_anchor"],
            "start_outward": item["start_outward"],
            "end_outward": item["end_outward"],
            "start_rect": item["start_rect"],
            "end_rect": item["end_rect"],
            "start_side": item["start_side"],
            "end_side": item["end_side"],
            "intra_group": item["intra_group"],
            "lead_length": item["lead_length"],
            "points": points,
            "length": route_length,
            "label_length": max(0.0, route_length - 2.0 * item["lead_length"]),
            "order": order,
        }
        used_segments.extend(_polyline_segments(points))

    def score_full(route, points, used_other):
        score, crossed = _score_spatial_route(
            points, route["obstacles"], used_other, title_obstacles,
            route["box_obstacles"])
        score += _spatial_lead_penalty(points, route["start_anchor"], route["start_rect"],
                                       route["end_anchor"], route["end_rect"])
        return score, crossed

    def try_reroute(target: int) -> bool:
        """用“其它边固定”的打分重挑一条边：候选 + 通道平移 + 端点沿线微调（分道）。"""
        route = routes[target]
        used_other: List[Tuple[Tuple[float, float], Tuple[float, float]]] = []
        for index, other in routes.items():
            if index != target:
                used_other.extend(_polyline_segments(other["points"]))
        candidates = []
        seen_points = set()

        def add_candidate(full_points, s, t, start_anchor, end_anchor):
            if len(full_points) < 2:
                return
            if any(_segment_orientation(a, b) == "d"
                   for a, b in _polyline_segments(full_points)):
                return
            key = tuple((round(point[0], 6), round(point[1], 6))
                        for point in full_points)
            if key in seen_points:
                return
            seen_points.add(key)
            candidates.append({
                "points": full_points, "s": s, "t": t,
                "start_anchor": start_anchor, "end_anchor": end_anchor,
            })

        # 端点/落点由端口分配统一保证，收尾只改通道，不动端线段
        start_anchor, s = route["start_anchor"], route["s"]
        end_anchor, t = route["end_anchor"], route["t"]
        for candidate in _spatial_route_candidates(s, t, target, ring):
            lead_points = _dedupe_points(candidate)
            add_candidate(_assemble_route_points(start_anchor, lead_points, end_anchor),
                          s, t, start_anchor, end_anchor)
        lead_points = route["points"][1:-1]   # 引线点之间的通道折线
        for segment_index in range(1, len(lead_points) - 2):
            for delta in SPATIAL_CLEANUP_DELTAS_PX:
                shifted = _shift_route_segment(lead_points, segment_index, delta)
                if shifted is not None:
                    add_candidate(_assemble_route_points(
                        route["start_anchor"], shifted, route["end_anchor"]),
                        route["s"], route["t"],
                        route["start_anchor"], route["end_anchor"])
        # 端线段固定不动；引线点之后的段可用正交小折点让位
        for segment_index in range(len(lead_points) - 1):
            for delta in SPATIAL_CLEANUP_DELTAS_PX:
                jogged = _jog_route_segment(lead_points, segment_index, delta)
                if jogged is not None:
                    add_candidate(_assemble_route_points(
                        route["start_anchor"], jogged, route["end_anchor"]),
                        route["s"], route["t"],
                        route["start_anchor"], route["end_anchor"])
        current_title = _count_title_hits(route["points"], title_obstacles)
        current_boxes = _count_box_hits(route["points"], route["box_obstacles"])
        best_key = tuple((round(point[0], 6), round(point[1], 6))
                         for point in route["points"])
        best_s, best_t = route["s"], route["t"]
        best_start_anchor = route["start_anchor"]
        best_end_anchor = route["end_anchor"]
        best_score, best_crossed = score_full(route, route["points"], used_other)
        for candidate in candidates:
            points = candidate["points"]
            if _count_title_hits(points, title_obstacles) > current_title:
                continue
            if _count_box_hits(points, route["box_obstacles"]) > current_boxes:
                continue
            score, crossed = score_full(route, points, used_other)
            if crossed > best_crossed:
                continue
            if crossed == 0 and best_crossed > 0:
                best_key = tuple((round(point[0], 6), round(point[1], 6))
                                 for point in points)
                best_s, best_t = candidate["s"], candidate["t"]
                best_start_anchor = candidate["start_anchor"]
                best_end_anchor = candidate["end_anchor"]
                best_score, best_crossed = score, crossed
                continue
            if score < best_score - 1e-9:
                best_key = tuple((round(point[0], 6), round(point[1], 6))
                                 for point in points)
                best_s, best_t = candidate["s"], candidate["t"]
                best_start_anchor = candidate["start_anchor"]
                best_end_anchor = candidate["end_anchor"]
                best_score, best_crossed = score, crossed
        old_key = tuple((round(point[0], 6), round(point[1], 6))
                        for point in route["points"])
        if (best_key == old_key and best_s == route["s"] and best_t == route["t"] and
                best_start_anchor == route["start_anchor"] and
                best_end_anchor == route["end_anchor"]):
            return False
        routes[target]["points"] = [tuple(point) for point in best_key]
        routes[target]["s"] = best_s
        routes[target]["t"] = best_t
        routes[target]["start_anchor"] = best_start_anchor
        routes[target]["end_anchor"] = best_end_anchor
        routes[target]["length"] = _polyline_length(routes[target]["points"])
        routes[target]["label_length"] = max(
            0.0, routes[target]["length"] - 2.0 * routes[target]["lead_length"])
        return True

    # 收尾分道：仍有 >20px 共线重叠（或近距平行）时，把后路由的边通道整体平移重打分
    for _ in range(SPATIAL_CLEANUP_MAX_PASSES):
        collinear, near_parallel = _route_quality_conflicts(routes)
        big_collinear = [item for item in collinear
                         if item[0] > SPATIAL_COLLINEAR_CLEANUP_PX]
        targets = []
        if big_collinear:
            # 只平移“后路由”的那条边，避免两条边互相把对方挤回去
            for overlap, order_a, order_b, index_a, index_b in sorted(
                    big_collinear, key=lambda item: (-item[0], -max(item[1], item[2]))):
                later = index_a if order_a >= order_b else index_b
                if later not in targets:
                    targets.append(later)
        elif near_parallel:
            for order_a, order_b, index_a, index_b in near_parallel:
                later = index_a if order_a >= order_b else index_b
                if later not in targets:
                    targets.append(later)
        else:
            break
        changed = False
        for target in targets:
            changed = try_reroute(target) or changed
        if not changed:
            break

    # 收尾：仍有近距平行时，按“全局近距对/共线总长优先”的准则给后路由边做 jog 分道
    def _near_and_collinear():
        collinear_conflicts, near_conflicts = _route_quality_conflicts(routes)
        return len(near_conflicts), sum(item[0] for item in collinear_conflicts)

    for _ in range(SPATIAL_CLEANUP_MAX_PASSES):
        near_count, collinear_total = _near_and_collinear()
        if near_count == 0:
            break
        _, near_conflicts = _route_quality_conflicts(routes)
        targets = []
        for order_a, order_b, index_a, index_b in near_conflicts:
            later = index_a if order_a >= order_b else index_b
            if later not in targets:
                targets.append(later)
        improved = False
        for target in targets:
            route = routes[target]
            lead_points = route["points"][1:-1]
            candidate_points = []
            for candidate in _spatial_route_candidates(
                    route["s"], route["t"], target, ring):
                candidate_points.append(_dedupe_points(candidate))
            for segment_index in range(1, len(lead_points) - 2):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    shifted = _shift_route_segment(lead_points, segment_index, delta)
                    if shifted is not None:
                        candidate_points.append(shifted)
            for segment_index in range(len(lead_points) - 1):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    jogged = _jog_route_segment(lead_points, segment_index, delta)
                    if jogged is not None:
                        candidate_points.append(jogged)
            current_points = route["points"]
            used_other = [segment for index, other in routes.items()
                          if index != target
                          for segment in _polyline_segments(other["points"])]
            _, current_crossed = _score_spatial_route(
                current_points, route["obstacles"], used_other, title_obstacles,
                route["box_obstacles"])
            current_title = _count_title_hits(current_points, title_obstacles)
            current_boxes = _count_box_hits(current_points, route["box_obstacles"])
            best = None
            for lead_candidate in candidate_points:
                full = _assemble_route_points(
                    route["start_anchor"], lead_candidate, route["end_anchor"])
                if len(full) < 2:
                    continue
                if any(_segment_orientation(a, b) == "d"
                       for a, b in _polyline_segments(full)):
                    continue
                score, crossed = _score_spatial_route(
                    full, route["obstacles"], used_other, title_obstacles,
                    route["box_obstacles"])
                if crossed > current_crossed:
                    continue
                title_hits = _count_title_hits(full, title_obstacles)
                if title_hits > current_title:
                    continue
                if _count_box_hits(full, route["box_obstacles"]) > current_boxes:
                    continue
                routes[target]["points"] = full
                new_near, new_collinear = _near_and_collinear()
                routes[target]["points"] = current_points
                if new_near >= near_count:
                    continue
                if new_collinear > max(collinear_total, 80.0) + 1.0:
                    continue
                key = (new_near, new_collinear, title_hits, score)
                if best is None or key < best[0]:
                    best = (key, full)
            if best is not None:
                routes[target]["points"] = best[1]
                routes[target]["length"] = _polyline_length(best[1])
                routes[target]["label_length"] = max(
                    0.0, routes[target]["length"] - 2.0 * routes[target]["lead_length"])
                improved = True
        if not improved:
            break

    # 标题避让收尾：仍穿标题的边尝试绕行（候选 + jog；A* 时把标题也当硬障碍）
    for _ in range(SPATIAL_CLEANUP_MAX_PASSES):
        hit_edges = []
        for index, route in routes.items():
            hits = _count_title_hits(route["points"], title_obstacles)
            if hits > 0:
                hit_edges.append((index, hits))
        if not hit_edges:
            break
        changed = False
        for target, current_hits in hit_edges:
            route = routes[target]
            used_other = [segment for index, other in routes.items()
                          if index != target
                          for segment in _polyline_segments(other["points"])]
            current_points = route["points"]
            current_score, current_crossed = _score_spatial_route(
                current_points, route["obstacles"], used_other, title_obstacles)
            lead_points = route["points"][1:-1]
            candidate_points = [_dedupe_points(candidate) for candidate
                                in _spatial_route_candidates(
                                    route["s"], route["t"], target, ring)]
            for segment_index in range(1, len(lead_points) - 2):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    shifted = _shift_route_segment(lead_points, segment_index, delta)
                    if shifted is not None:
                        candidate_points.append(shifted)
            for segment_index in range(len(lead_points) - 1):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    jogged = _jog_route_segment(lead_points, segment_index, delta)
                    if jogged is not None:
                        candidate_points.append(jogged)
            astar_path = _astar_route(
                route["s"], route["t"],
                list(route["obstacles"]) + list(title_obstacles) +
                list(route["box_obstacles"]))
            if astar_path is not None:
                candidate_points.append(astar_path)
            best_key = (current_hits, current_score)
            best_points = None
            for lead_candidate in candidate_points:
                full = _assemble_route_points(
                    route["start_anchor"], lead_candidate, route["end_anchor"])
                if len(full) < 2:
                    continue
                if any(_segment_orientation(a, b) == "d"
                       for a, b in _polyline_segments(full)):
                    continue
                hits = _count_title_hits(full, title_obstacles)
                if hits >= current_hits:
                    continue
                score, crossed = _score_spatial_route(
                    full, route["obstacles"], used_other, title_obstacles)
                if crossed > current_crossed:
                    continue
                key = (hits, score)
                if key < best_key:
                    best_key = key
                    best_points = full
            if best_points is not None:
                routes[target]["points"] = best_points
                routes[target]["length"] = _polyline_length(best_points)
                routes[target]["label_length"] = max(
                    0.0, routes[target]["length"] - 2.0 * routes[target]["lead_length"])
                changed = True
        if not changed:
            break

    # 标题避让完成后，再做一轮共线/近距收尾（try_reroute 已保证不再压标题）
    for _ in range(SPATIAL_CLEANUP_MAX_PASSES):
        collinear, near_parallel = _route_quality_conflicts(routes)
        big_collinear = [item for item in collinear if item[0] > 0.5]
        targets = []
        if big_collinear:
            for overlap, order_a, order_b, index_a, index_b in sorted(
                    big_collinear, key=lambda item: (-item[0], -max(item[1], item[2]))):
                later = index_a if order_a >= order_b else index_b
                if later not in targets:
                    targets.append(later)
        elif near_parallel:
            for order_a, order_b, index_a, index_b in near_parallel:
                later = index_a if order_a >= order_b else index_b
                if later not in targets:
                    targets.append(later)
        else:
            break
        changed = False
        for target in targets:
            changed = try_reroute(target) or changed
        if not changed:
            break

    # 最后的综合收尾：框超限 → 交叉对 → 共线 → 近距，逐项变好才接受
    current_quality = _spatial_global_quality(routes, boxes)
    for _ in range(SPATIAL_CLEANUP_MAX_PASSES):
        collinear_conflicts, near_conflicts = _route_quality_conflicts(routes)
        box_crossings = _spatial_box_crossings(routes, boxes)
        crossing_edges = _spatial_crossing_edge_counts(routes)
        targets = []

        def add_target(index):
            if index in routes and index not in targets:
                targets.append(index)

        for edges in box_crossings.values():
            if len(edges) > 1:
                for index in sorted(edges, key=lambda item: -routes[item]["order"]):
                    add_target(index)
        for index, count in sorted(crossing_edges.items(),
                                   key=lambda item: (-item[1],
                                                     -routes[item[0]]["order"])):
            if count > 0:
                add_target(index)
        for overlap, order_a, order_b, index_a, index_b in sorted(
                collinear_conflicts, key=lambda item: -item[0]):
            add_target(index_a if order_a >= order_b else index_b)
        for order_a, order_b, index_a, index_b in near_conflicts:
            add_target(index_a if order_a >= order_b else index_b)
        if not targets:
            break
        improved = False
        for target in targets:
            route = routes[target]
            current_points = route["points"]
            current_title = _count_title_hits(current_points, title_obstacles)
            current_boxes = _count_box_hits(current_points, route["box_obstacles"])
            used_other = [segment for index, other in routes.items()
                          if index != target
                          for segment in _polyline_segments(other["points"])]
            _, current_crossed = _score_spatial_route(
                current_points, route["obstacles"], used_other, title_obstacles,
                route["box_obstacles"])
            lead_points = route["points"][1:-1]
            candidate_points = [_dedupe_points(candidate) for candidate
                                in _spatial_route_candidates(
                                    route["s"], route["t"], target, ring)]
            for segment_index in range(1, len(lead_points) - 2):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    shifted = _shift_route_segment(lead_points, segment_index, delta)
                    if shifted is not None:
                        candidate_points.append(shifted)
            for segment_index in range(len(lead_points) - 1):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    jogged = _jog_route_segment(lead_points, segment_index, delta)
                    if jogged is not None:
                        candidate_points.append(jogged)
            if current_boxes > 0 or crossing_edges.get(target, 0) >= 2:
                astar_path = _astar_route(
                    route["s"], route["t"],
                    list(route["obstacles"]) + list(route["box_obstacles"]) +
                    list(title_obstacles))
                if astar_path is not None:
                    candidate_points.append(astar_path)
            box_priority = current_quality[0] > 0
            best_key = None
            best_full = None
            for lead_candidate in candidate_points:
                full = _assemble_route_points(
                    route["start_anchor"], lead_candidate, route["end_anchor"])
                if len(full) < 2:
                    continue
                if any(_segment_orientation(a, b) == "d"
                       for a, b in _polyline_segments(full)):
                    continue
                if _count_title_hits(full, title_obstacles) > current_title:
                    continue
                box_hits = _count_box_hits(full, route["box_obstacles"])
                if box_hits > current_boxes:
                    continue
                score, crossed = _score_spatial_route(
                    full, route["obstacles"], used_other, title_obstacles,
                    route["box_obstacles"])
                if crossed > current_crossed:
                    continue
                local_crossings = _edge_crossing_count(full, routes, target)
                if box_priority:
                    key = (box_hits, local_crossings, score)
                else:
                    key = (local_crossings, box_hits, score)
                if best_key is None or key < best_key:
                    best_key = key
                    best_full = full
            if best_full is None:
                continue
            routes[target]["points"] = best_full
            candidate_quality = _spatial_global_quality(routes, boxes)
            if candidate_quality < current_quality:
                routes[target]["length"] = _polyline_length(best_full)
                routes[target]["label_length"] = max(
                    0.0, routes[target]["length"] -
                    2.0 * routes[target]["lead_length"])
                current_quality = candidate_quality
                improved = True
            else:
                routes[target]["points"] = current_points
        if not improved:
            break

    # 交叉专项收尾：只优化「全局边段交叉对数」，逐边挑局部交叉更少的候选
    for _ in range(SPATIAL_CLEANUP_MAX_PASSES):
        crossing_edges = _spatial_crossing_edge_counts(routes)
        total_crossings = sum(crossing_edges.values()) // 2
        if total_crossings <= max(2, int(0.4 * len(routes))):
            break
        changed = False
        for target in sorted(
                (index for index, count in crossing_edges.items() if count > 0),
                key=lambda index: (-crossing_edges[index], -routes[index]["order"])):
            route = routes[target]
            current_points = route["points"]
            current_local = _edge_crossing_count(current_points, routes, target)
            if current_local <= 0:
                continue
            current_title = _count_title_hits(current_points, title_obstacles)
            current_boxes = _count_box_hits(current_points, route["box_obstacles"])
            lead_points = route["points"][1:-1]
            candidate_points = [_dedupe_points(candidate) for candidate
                                in _spatial_route_candidates(
                                    route["s"], route["t"], target, ring)]
            for segment_index in range(1, len(lead_points) - 2):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    shifted = _shift_route_segment(lead_points, segment_index, delta)
                    if shifted is not None:
                        candidate_points.append(shifted)
            for segment_index in range(len(lead_points) - 1):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    jogged = _jog_route_segment(lead_points, segment_index, delta)
                    if jogged is not None:
                        candidate_points.append(jogged)
            best_local = current_local
            best_points = None
            for lead_candidate in candidate_points:
                full = _assemble_route_points(
                    route["start_anchor"], lead_candidate, route["end_anchor"])
                if len(full) < 2:
                    continue
                if any(_segment_orientation(a, b) == "d"
                       for a, b in _polyline_segments(full)):
                    continue
                if _count_title_hits(full, title_obstacles) > current_title:
                    continue
                if _count_box_hits(full, route["box_obstacles"]) > current_boxes:
                    continue
                crossed = sum(
                    1 for rect in route["obstacles"]
                    if any(_segment_intersects_rect(a, b, rect)
                           for a, b in _polyline_segments(full)))
                if crossed > 0:
                    continue
                local = _edge_crossing_count(full, routes, target)
                if local < best_local - 1e-9:
                    best_local = local
                    best_points = full
            if best_points is not None:
                routes[target]["points"] = best_points
                routes[target]["length"] = _polyline_length(best_points)
                routes[target]["label_length"] = max(
                    0.0, routes[target]["length"] -
                    2.0 * routes[target]["lead_length"])
                changed = True
        if not changed:
            break

    # 交叉收尾后再兜一次近距/共线（不允许牺牲标题/框/节点穿越）
    for _ in range(SPATIAL_CLEANUP_MAX_PASSES):
        collinear_conflicts, near_conflicts = _route_quality_conflicts(routes)
        collinear_total = sum(item[0] for item in collinear_conflicts)
        if not near_conflicts and collinear_total <= 0.5:
            break
        targets = []
        for order_a, order_b, index_a, index_b in near_conflicts:
            later = index_a if order_a >= order_b else index_b
            if later not in targets:
                targets.append(later)
        for overlap, order_a, order_b, index_a, index_b in sorted(
                collinear_conflicts, key=lambda item: -item[0]):
            later = index_a if order_a >= order_b else index_b
            if later not in targets:
                targets.append(later)
        improved = False
        for target in targets:
            route = routes[target]
            current_points = route["points"]
            current_title = _count_title_hits(current_points, title_obstacles)
            current_boxes = _count_box_hits(current_points, route["box_obstacles"])
            used_other = [segment for index, other in routes.items()
                          if index != target
                          for segment in _polyline_segments(other["points"])]
            _, current_crossed = _score_spatial_route(
                current_points, route["obstacles"], used_other, title_obstacles,
                route["box_obstacles"])
            current_near = len(near_conflicts)
            lead_points = route["points"][1:-1]
            candidate_points = [_dedupe_points(candidate) for candidate
                                in _spatial_route_candidates(
                                    route["s"], route["t"], target, ring)]
            for segment_index in range(1, len(lead_points) - 2):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    shifted = _shift_route_segment(lead_points, segment_index, delta)
                    if shifted is not None:
                        candidate_points.append(shifted)
            for segment_index in range(len(lead_points) - 1):
                for delta in SPATIAL_CLEANUP_DELTAS_PX:
                    jogged = _jog_route_segment(lead_points, segment_index, delta)
                    if jogged is not None:
                        candidate_points.append(jogged)
            best_key = None
            best_full = None
            for lead_candidate in candidate_points:
                full = _assemble_route_points(
                    route["start_anchor"], lead_candidate, route["end_anchor"])
                if len(full) < 2:
                    continue
                if any(_segment_orientation(a, b) == "d"
                       for a, b in _polyline_segments(full)):
                    continue
                if _count_title_hits(full, title_obstacles) > current_title:
                    continue
                if _count_box_hits(full, route["box_obstacles"]) > current_boxes:
                    continue
                _, crossed = _score_spatial_route(
                    full, route["obstacles"], used_other, title_obstacles,
                    route["box_obstacles"])
                if crossed > current_crossed:
                    continue
                routes[target]["points"] = full
                new_collinear, new_near = _route_quality_conflicts(routes)
                routes[target]["points"] = current_points
                new_near_count = len(new_near)
                new_collinear_total = sum(item[0] for item in new_collinear)
                if new_near_count > current_near:
                    continue
                if (new_near_count >= current_near and
                        new_collinear_total >= collinear_total - 1e-9):
                    continue
                score, _ = _score_spatial_route(
                    full, route["obstacles"], used_other, title_obstacles,
                    route["box_obstacles"])
                key = (new_near_count, new_collinear_total, score)
                if best_key is None or key < best_key:
                    best_key = key
                    best_full = full
            if best_full is not None:
                routes[target]["points"] = best_full
                routes[target]["length"] = _polyline_length(best_full)
                routes[target]["label_length"] = max(
                    0.0, routes[target]["length"] -
                    2.0 * routes[target]["lead_length"])
                collinear_conflicts, near_conflicts = _route_quality_conflicts(routes)
                collinear_total = sum(item[0] for item in collinear_conflicts)
                improved = True
        if not improved:
            break
    return routes


def _spatial_geometry(doc: dict, nodes: List[dict], edges: List[dict],
                      positions) -> Tuple[dict, dict, List[dict]]:
    """SVG / drawio 共用同一套 spatial 几何：(node_rects, routes, group_boxes)。"""
    node_rects: Dict[object, Tuple[float, float, float, float]] = {}
    for node in nodes:
        nid = node.get("id")
        if nid not in positions:
            continue
        nx, ny = positions[nid]
        nw, nh = node_size(node)
        node_rects[nid] = (nx, ny, nw, nh)
    boxes = (_spatial_group_boxes(doc, nodes, positions)
             if _spatial_world(doc) is not None else [])
    pad = SPATIAL_TITLE_OBSTACLE_PAD_PX
    title_obstacles = [(rect[0] - pad, rect[1] - pad,
                        rect[2] + 2.0 * pad, rect[3] + 2.0 * pad)
                       for rect in _spatial_title_rects(boxes)]
    routes = _route_spatial_edges(edges, node_rects, title_obstacles, boxes)
    # 同型线交叠兜底：路由已经尽量避让，仍压在一起的两条同等级线改明度
    for index, tier in spatial_route_tiers(edges, routes).items():
        routes[index]["tier"] = tier
    return node_rects, routes, boxes


def _spatial_edge_label_text(route, edge, node_rects, title_rects=()) -> str:
    """边标签是否真的画：通道长度 ≥100px 且 pill 放得下且不压标题；SVG/drawio 共用。"""
    label = str(edge.get("label") or "")
    label_length = route.get("label_length", route["length"])
    if not label or label_length < SPATIAL_LABEL_MIN_EDGE_PX:
        return ""
    parts, _ = _spatial_label_svg(route, label, node_rects, title_rects)
    return label if parts else ""


def _spatial_label_svg(route, label: str, node_rects, title_rects=()):
    """边标签：放最长线段中点，pill 压节点/标题就换下一候选段，仍压则省略。"""
    segments = _polyline_segments(route["points"])
    if not segments:
        return [], None
    segments = sorted(
        segments,
        key=lambda seg: -math.hypot(seg[1][0] - seg[0][0], seg[1][1] - seg[0][1]))
    text_width = _text_width(label) * SPATIAL_LABEL_FONT_PX / 11.0
    pill_w = max(18.0, text_width + 12.0)
    pill_h = SPATIAL_LABEL_HEIGHT_PX
    obstacles = [rect for nid, rect in node_rects.items()
                 if nid not in (route["src"], route["dst"])]
    pad = SPATIAL_TITLE_OBSTACLE_PAD_PX
    obstacles.extend((rect[0] - pad, rect[1] - pad,
                      rect[2] + 2.0 * pad, rect[3] + 2.0 * pad)
                     for rect in title_rects)
    for start, end in segments[:3]:
        mx = (start[0] + end[0]) / 2.0
        my = (start[1] + end[1]) / 2.0
        pill = (mx - pill_w / 2.0, my - pill_h / 2.0, pill_w, pill_h)
        if any(_rects_intersect(pill, rect) for rect in obstacles):
            continue
        parts = [
            '<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="%.1f" fill="%s" '
            'fill-opacity="%s" class="edge-label-bg"/>' % (
                pill[0], pill[1], pill[2], pill[3], pill_h / 2.0,
                SPATIAL_LABEL_FILL, SPATIAL_LABEL_FILL_OPACITY),
            '<text x="%.1f" y="%.1f" fill="%s" font-size="%.1f" text-anchor="middle">%s</text>' % (
                mx, my + 3.6, SPATIAL_LABEL_TEXT_COLOR, SPATIAL_LABEL_FONT_PX,
                escape(label)),
        ]
        return parts, pill
    return [], None


def _spatial_export_payload(doc: dict, nodes: List[dict], edges: List[dict], positions):
    """导出用 spatial 几何：路由好之后把所有元素统一平移到 MARGIN 边距内。

    `_spatial_geometry` 的坐标保持“布局坐标”，方便测试与调试按布局口径读；但外圈通道
    与边标签 pill 可能跑到画布左/上边界之外（负坐标），直接导出会被 SVG viewBox 裁掉、
    drawio 也会落到锁定背景之外。导出前按“节点框 ∪ 分组框 ∪ 折点 ∪ 标签 pill”的并集
    平移一次，最小坐标 = MARGIN，保证任何元素都不出画布。

    返回 (positions, node_rects, routes, group_boxes, labels, (width, height))；
    labels[index] = {"text", "parts", "pill"}，SVG / drawio 共用同一份取舍结果。
    """
    node_rects, routes, boxes = _spatial_geometry(doc, nodes, edges, positions)
    title_rects = _spatial_title_rects(boxes)

    def build_labels() -> Dict[int, dict]:
        labels: Dict[int, dict] = {}
        for index, route in routes.items():
            text = _spatial_edge_label_text(route, route["edge"], node_rects, title_rects)
            if not text:
                continue
            parts, pill = _spatial_label_svg(route, text, node_rects, title_rects)
            if parts and pill is not None:
                labels[index] = {"text": text, "parts": parts, "pill": pill}
        return labels

    labels = build_labels()
    bounds = [rect for rect in node_rects.values()]
    bounds.extend(item["box"] for item in boxes)
    for route in routes.values():
        for point in route["points"]:
            bounds.append((point[0], point[1], 0.0, 0.0))
    for item in labels.values():
        bounds.append(item["pill"])
    if not bounds:
        return positions, node_rects, routes, boxes, labels, (2.0 * MARGIN, 2.0 * MARGIN)
    min_x = min(rect[0] for rect in bounds)
    min_y = min(rect[1] for rect in bounds)
    max_x = max(rect[0] + rect[2] for rect in bounds)
    max_y = max(rect[1] + rect[3] for rect in bounds)
    dx = MARGIN - min_x
    dy = MARGIN - min_y
    if abs(dx) > 1e-9 or abs(dy) > 1e-9:
        positions = {nid: (x + dx, y + dy) for nid, (x, y) in positions.items()}
        node_rects = {nid: (x + dx, y + dy, w, h)
                      for nid, (x, y, w, h) in node_rects.items()}
        for route in routes.values():
            route["points"] = [(x + dx, y + dy) for x, y in route["points"]]
        shifted_boxes = []
        for item in boxes:
            bx, by, bw, bh = item["box"]
            title_rect = item.get("title_rect")
            shifted = dict(item)
            shifted["box"] = (bx + dx, by + dy, bw, bh)
            if title_rect is not None:
                shifted["title_rect"] = (title_rect[0] + dx, title_rect[1] + dy,
                                         title_rect[2], title_rect[3])
            shifted_boxes.append(shifted)
        boxes = shifted_boxes
        title_rects = _spatial_title_rects(boxes)
        labels = build_labels()
    width = max(rect[0] + rect[2] for rect in
                list(node_rects.values()) + [item["box"] for item in boxes]) + MARGIN
    height = max(rect[1] + rect[3] for rect in
                 list(node_rects.values()) + [item["box"] for item in boxes]) + MARGIN
    for route in routes.values():
        for point in route["points"]:
            width = max(width, point[0] + MARGIN)
            height = max(height, point[1] + MARGIN)
    for item in labels.values():
        pill = item["pill"]
        width = max(width, pill[0] + pill[2] + MARGIN)
        height = max(height, pill[1] + pill[3] + MARGIN)
    return positions, node_rects, routes, boxes, labels, (width, height)


def _spatial_svg_edges(routes, labels):
    """spatial 连线：用已经路由好的几何画折线（与 drawio 共用同一份 routes）。

    返回 (边 parts, 标签 parts)；边标签的取舍与位置在 `_spatial_export_payload` 里
    已经算好（SVG / drawio 同口径），这里只负责画。
    """
    # 长边先画（下层）、短边后画（上层）；同长按原始下标，保证输出稳定
    draw_order = sorted(routes, key=lambda item: (-routes[item]["length"], item))
    edge_parts: List[str] = []
    label_parts: List[str] = []
    for index in draw_order:
        route = routes[index]
        edge = route["edge"]
        route_key = route_of(edge)
        tier = int(route.get("tier") or 0)
        color = route_tier_color(route_key, tier)
        width = SPATIAL_ROUTE_WIDTHS[route_key]
        opacity = SPATIAL_ROUTE_OPACITY[route_key]
        opacity_attr = (' opacity="%s"' % opacity
                        if opacity < 1.0 else "")
        points = route["points"]
        d = "M %.1f %.1f" % points[0]
        for point in points[1:]:
            d += " L %.1f %.1f" % point
        dash = SPATIAL_ROUTE_DASH[route_key]
        dash_attr = ' stroke-dasharray="%s"' % dash if dash else ""
        marker_suffix = "" if tier == 0 else "-%d" % tier
        arrow_markers = ' marker-end="url(#arrow-%s%s)"' % (route_key, marker_suffix)
        if direction_of(edge) == "two-way":
            arrow_markers += ' marker-start="url(#arrow-%s%s)"' % (route_key, marker_suffix)
        edge_parts.append(
            '<path d="%s" fill="none" stroke="%s" stroke-width="%s" '
            'stroke-linejoin="round"%s%s%s data-route="%s" data-edge-index="%d"/>' % (
                d, color, _short_num(width), opacity_attr, arrow_markers, dash_attr,
                route_key, index))
        edge_parts.append(
            '<circle class="edge-start" cx="%.1f" cy="%.1f" r="3" fill="%s"/>' % (
                points[0][0], points[0][1], color))
        label = labels.get(index)
        if label:
            label_parts.extend(label["parts"])
    return edge_parts, label_parts


def _truncate_group_title(text: str, box_width: float) -> str:
    """框标题只画一行：超出框宽就截断加省略号。"""
    max_width = box_width - 20.0
    if max_width <= 0.0:
        return ""
    scale = SPATIAL_GROUP_TITLE_FONT_PX / 11.0
    if _text_width(text) * scale <= max_width:
        return text
    ellipsis = "…"
    limit = max_width - _text_width(ellipsis) * scale
    out = ""
    for char in text:
        if _text_width(out + char) * scale > limit:
            break
        out += char
    return out + ellipsis


def _spatial_group_boxes_svg(boxes: List[dict]) -> List[str]:
    """spatial 分组框：圆角虚线框 + 框内左上角标题（成员区域 + z 范围）。"""
    parts: List[str] = []
    for item in boxes:
        x, y, w, h = item["box"]
        parts.append(
            '<rect class="group-box" x="%.1f" y="%.1f" width="%.1f" height="%.1f" '
            'rx="10" fill="%s" fill-opacity="%s" stroke="%s" stroke-opacity="%s" '
            'stroke-width="%s" stroke-dasharray="%s"/>' % (
                x, y, w, h, SPATIAL_GROUP_FILL, SPATIAL_GROUP_FILL_OPACITY,
                SPATIAL_GROUP_STROKE, SPATIAL_GROUP_STROKE_OPACITY,
                _short_num(SPATIAL_GROUP_STROKE_WIDTH), SPATIAL_GROUP_DASH))
        title = _truncate_group_title(item["title"], w)
        if title:
            parts.append(
                '<text class="group-box-title" x="%.1f" y="%.1f" fill="%s" '
                'font-size="%s">%s</text>' % (
                    x + 10.0, y + 22.0, SPATIAL_GROUP_TITLE_COLOR,
                    _short_num(SPATIAL_GROUP_TITLE_FONT_PX), escape(title)))
    return parts


def to_svg(doc: dict, mode: str = "layered") -> str:
    if mode == "order":
        import flow_order
        return flow_order.to_svg(doc)
    flow = doc.get("flow") or {}
    nodes = flow.get("nodes") or []
    edges = flow.get("edges") or []
    areas = {a.get("id"): a for a in (doc.get("areas") or []) if isinstance(a, dict)}
    palette = access_palette(doc)
    centers = section_centers(doc) if mode == "sections" else set()
    positions = layout(doc, mode)
    chart_w, chart_h = canvas_size(doc, positions, mode)
    title = (doc.get("meta") or {}).get("name") or (doc.get("meta") or {}).get("levelId") or "flow"
    hub = flow.get("hub") or ""

    _, legend_w, legend_h = _legend_metrics(doc, mode)

    # spatial：先算分组框 / 连线 / 标签的几何，画布尺寸要把它们全部包进去
    spatial_box_parts: List[str] = []
    spatial_edge_parts: List[str] = []
    label_parts: List[str] = []
    if mode == "spatial":
        positions, node_rects, routes, group_boxes, labels, extent = (
            _spatial_export_payload(doc, nodes, edges, positions))
        spatial_box_parts = _spatial_group_boxes_svg(group_boxes)
        spatial_edge_parts, label_parts = _spatial_svg_edges(routes, labels)
        chart_w = max(chart_w, extent[0])
        chart_h = max(chart_h, extent[1])

    width = max(chart_w, legend_w + 48)
    height = chart_h + legend_h

    undetermined = has_undetermined_edges(doc)
    if mode == "spatial":
        # 三条路线 × 三档明度的同色箭头 marker；另留中性 arrow 给图例（其它布局用单个 arrow）
        route_marker_keys = list(ROUTE_ORDER)
        if undetermined:
            route_marker_keys.append(UNDETERMINED_ROUTE)   # 只有出现未定边才加 marker
        marker_defs = "".join(
            '<marker id="arrow-%s%s" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" '
            'markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" '
            'fill="%s"/></marker>' % (key, "" if tier == 0 else "-%d" % tier,
                                      route_tier_color(key, tier))
            for key in route_marker_keys
            for tier in (range(len(SPATIAL_ROUTE_TIER_LIGHTNESS))
                         if key != UNDETERMINED_ROUTE else (0,)))
        marker_defs += (
            '<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" '
            'markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" '
            'fill="%s"/></marker>' % COLORS["edge"])
    else:
        marker_defs = (
            '<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" '
            'markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" '
            'fill="%s"/></marker>' % COLORS["edge"])
        if undetermined:
            marker_defs += (
                '<marker id="arrow-%s" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" '
                'markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" '
                'fill="%s"/></marker>' % (UNDETERMINED_ROUTE, SPATIAL_ROUTE_COLORS[UNDETERMINED_ROUTE]))

    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">' % (
            int(width), int(height), int(width), int(height)),
        "<title>%s</title>" % escape(title),
        "<defs>%s</defs>" % marker_defs,
        '<rect width="100%" height="100%" fill="#111318"/>',
    ]

    if mode == "spatial":
        # 层级：背景 → 分组框 → 连线 → 节点 → 边标签
        parts.extend(spatial_box_parts)
        parts.extend(spatial_edge_parts)
    else:
        # 连线（先画，节点盖在上面）
        for index, edge in enumerate(edges):
            src, dst = edge.get("from"), edge.get("to")
            if src not in positions or dst not in positions:
                continue
            src_node = next((n for n in nodes if n.get("id") == src), {})
            dst_node = next((n for n in nodes if n.get("id") == dst), {})
            sw, sh = node_size(src_node)
            dw, dh = node_size(dst_node)
            sx, sy = positions[src]
            tx, ty = positions[dst]
            if mode in ("radial", "sections"):
                x1, y1 = sx + sw / 2.0, sy + sh / 2.0
                x2, y2 = tx + dw / 2.0, ty + dh / 2.0
                d = "M %.1f %.1f L %.1f %.1f" % (x1, y1, x2, y2)
                label_x, label_y = (x1 + x2) / 2.0, (y1 + y2) / 2.0 - 4
            else:
                x1, y1 = sx + sw / 2.0, sy + sh
                x2, y2 = tx + dw / 2.0, ty
                dy = max(36.0, abs(y2 - y1) * 0.45)
                d = "M %.1f %.1f C %.1f %.1f, %.1f %.1f, %.1f %.1f" % (
                    x1, y1, x1, y1 + dy, x2, y2 - dy, x2, y2)
                label_x, label_y = (x1 + x2) / 2.0, (y1 + y2) / 2.0 - 4
            dash = dash_of(edge)
            dash_attr = ' stroke-dasharray="%s"' % dash if dash else ""
            is_undetermined = route_of(edge) == UNDETERMINED_ROUTE
            marker_id = "arrow-%s" % UNDETERMINED_ROUTE if is_undetermined else "arrow"
            start_attr = (' marker-start="url(#%s)"' % marker_id
                          if direction_of(edge) == "two-way" else "")
            stroke = (SPATIAL_ROUTE_COLORS[UNDETERMINED_ROUTE]
                      if is_undetermined else COLORS["edge"])
            width_attr = (_short_num(SPATIAL_ROUTE_WIDTHS[UNDETERMINED_ROUTE])
                          if is_undetermined else "1.6")
            opacity_attr = (' opacity="%s"' % SPATIAL_ROUTE_OPACITY[UNDETERMINED_ROUTE]
                            if is_undetermined else "")
            parts.append(
                '<path d="%s" fill="none" stroke="%s" stroke-width="%s"%s'
                ' marker-end="url(#%s)"%s%s/>' % (
                    d, stroke, width_attr, opacity_attr, marker_id, start_attr, dash_attr)
            )
            label = str(edge.get("label") or "")
            if label:
                parts.append(
                    '<text x="%.1f" y="%.1f" fill="%s" font-size="10" text-anchor="middle" '
                    'stroke="#111318" stroke-width="3" paint-order="stroke">%s</text>' % (
                        label_x, label_y, COLORS["legend"], escape(label))
                )

    # 节点
    for node in nodes:
        nid = node.get("id")
        if nid not in positions:
            continue
        x, y = positions[nid]
        parts.extend(_svg_node(node, x, y, hub, areas, palette, centers))

    # 边标签最后画，压在节点与连线之上（spatial 才收集；其它布局已在边上直接画）
    parts.extend(label_parts)

    # 图例
    parts.extend(_legend_svg(doc, width, chart_h + 4, mode))
    parts.append("</svg>\n")
    return "\n".join(parts)


# --------------------------------------------------------------------------
# Mermaid / Markdown
# --------------------------------------------------------------------------

def _mermaid_id(value: object) -> str:
    text = str(value if value is not None else "N")
    return "".join(ch if (ch.isalnum() or ch == "_") else "_" for ch in text)


def _mermaid_text(value: object) -> str:
    return str(value if value is not None else "").replace('"', "'").replace("\n", " ")


def to_mermaid(doc: dict, mode: str = "layered") -> str:
    nodes = (doc.get("flow") or {}).get("nodes") or []
    edges = (doc.get("flow") or {}).get("edges") or []
    areas = {a.get("id"): a for a in (doc.get("areas") or []) if isinstance(a, dict)}
    palette = access_palette(doc)
    node_ids = {n.get("id") for n in nodes if n.get("id")}
    lines = ["flowchart LR"]
    for node in nodes:
        label, meta = node_caption(node, areas)
        text = _mermaid_text(label if not meta else label + "<br/>" + meta)
        if is_boundary(node):
            lines.append('  %s(("%s"))' % (_mermaid_id(node.get("id")), text))
        else:
            lines.append('  %s["%s"]' % (_mermaid_id(node.get("id")), text))

    style_lines = []
    for index, edge in enumerate(edges):
        src, dst = edge.get("from"), edge.get("to")
        if src not in node_ids or dst not in node_ids:
            continue
        arrow = "<-->" if direction_of(edge) == "two-way" else "-->"
        label = _mermaid_text(edge.get("label") or "")
        if label:
            arrow += "|%s|" % label
        lines.append("  %s %s %s" % (_mermaid_id(src), arrow, _mermaid_id(dst)))
        dash = dash_of(edge)
        if dash:
            style_lines.append("  linkStyle %d stroke-dasharray: %s" % (index, dash))

    if style_lines:
        lines.extend(style_lines)
    lines.append("  %%%% %s" % legend_text_for(doc))
    mapping = []
    for lock in palette["locks"]:
        color = ACCESS_PALETTE[lock["index"] % len(ACCESS_PALETTE)]
        requires = lock["requires"]
        mapping.append("%s=%s（需 %s）" % (
            color["name"], node_label(lock["node"]), "+".join(requires) if requires else "?"))
    if mapping:
        lines.append("  %%%% 锁钥色（Mermaid 不渲染颜色）：%s" % "；".join(mapping))
    lines.append("  %% 圆形=段落开头/结尾/交界（role），矩形=节拍；颜色/高度以 SVG / Draw.io 版本为准")
    return "\n".join(lines) + "\n"


def to_markdown(doc: dict, mode: str = "layered") -> str:
    meta = doc.get("meta") or {}
    nodes = (doc.get("flow") or {}).get("nodes") or []
    palette = access_palette(doc)
    total = sum(float(n.get("seconds") or 0) for n in nodes)
    lines = [
        "<!-- DO NOT EDIT：本文件由 level.json 派生，改数据请改 level.json -->",
        "# 流程图 · %s" % (meta.get("name") or meta.get("levelId") or ""),
        "",
        "```mermaid",
        to_mermaid(doc, mode).rstrip(),
        "```",
        "",
        legend_text_for(doc),
    ]
    mapping = []
    for lock in palette["locks"]:
        color = ACCESS_PALETTE[lock["index"] % len(ACCESS_PALETTE)]
        requires = lock["requires"]
        mapping.append("%s=%s（需 %s）" % (
            color["name"], node_label(lock["node"]), "+".join(requires) if requires else "?"))
    if mapping:
        lines.append("锁钥色（Mermaid 不渲染颜色）：%s" % "；".join(mapping))
    lines.extend([
        "",
        "总时长：%.1f 分钟（%d 秒）" % (total / 60.0, int(total)),
    ])
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

FORMATS = {
    ".drawio": to_drawio,
    ".svg": to_svg,
    ".mmd": to_mermaid,
    ".md": to_markdown,
}


def infer_format(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix in FORMATS:
        return suffix
    return ".drawio"


def _configure_stdout() -> None:
    if sys.stdout.isatty():
        return
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        try:
            reconfigure(encoding="utf-8")
        except Exception:
            pass


def main(argv: Sequence[str] | None = None) -> int:
    _configure_stdout()
    parser = argparse.ArgumentParser(description="把 level.json 的流程图输出成文件")
    parser.add_argument("level", help="level.json 路径")
    parser.add_argument("--out", required=True, help="输出路径；扩展名决定格式（.drawio/.svg/.mmd/.md）")
    parser.add_argument("--format", choices=(".drawio", ".svg", ".mmd", ".md"),
                        help="覆盖格式（--out 无扩展名时有用）")
    parser.add_argument("--layout", choices=("order", "layered", "radial", "sections", "spatial"),
                        help="布局：order 新默认（主线左列、分支右列、正交避障、主题自适应）；"
                             "spatial 节点位置=区域平面位置（旧默认，无 areas 时退化 layered）；"
                             "layered 纵向主线；radial 单 Hub 中心辐射；"
                             "sections 多段紧凑箱庭（每段局部中心）")
    args = parser.parse_args(argv)

    level_path = Path(args.level)
    if not level_path.exists():
        print("找不到 level.json：%s" % level_path, file=sys.stderr)
        return 2
    try:
        doc = vl.normalize(vl.load_level(level_path))
    except Exception as exc:  # noqa: BLE001
        print("读取失败：%s" % exc, file=sys.stderr)
        return 2

    issues = [i for i in vl.validate(doc) if i.level == "P0"]
    if issues:
        print("警告：level.json 有 %d 个 P0，流程图可能不完整：" % len(issues))
        for issue in issues[:5]:
            print("  - [%s] %s" % (issue.code, issue.message))

    out = Path(args.out)
    fmt = args.format or infer_format(out)
    if not out.suffix:
        out = out.with_suffix(fmt)
    out.parent.mkdir(parents=True, exist_ok=True)

    # 新默认：没写 --layout 且数据里没有 flow.layout → order（旧布局值仍原样生效）
    mode = args.layout or (doc.get("flow") or {}).get("layout") or "order"
    text = FORMATS[fmt](doc, mode)
    # 2026-12-22 流程改版：新 order 图重出（会覆盖旧 drawio）前，先把当时的整套流程状态
    # 备份到 backup/flow/（flow + bubble + drawio；每关最多最近 5 份，最旧先删）。
    if mode == "order" and fmt == ".drawio" and out.exists():
        try:
            import flow_backup
            flow_backup.save(level_path, out, "重出流程图")
        except Exception as exc:  # noqa: BLE001 — 备份失败不挡出图，但要告知
            print("提示：流程图旧状态没备份成功：%s" % exc)
    out.write_text(text, encoding="utf-8")
    nodes = len((doc.get("flow") or {}).get("nodes") or [])
    edges = len((doc.get("flow") or {}).get("edges") or [])
    print("已生成 %s（%s / %s）：%d 个节点 / %d 条连线" % (out, fmt, mode, nodes, edges))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""level-whitebox：level.json 数据级校验。

不依赖 UE、不依赖第三方库。可单独运行，也可被其他脚本导入。

用法：
    python validate_layout.py <level.json>
    python validate_layout.py <level.json> --format json --out report.json
    python validate_layout.py <level.json> --strict     # P1 也视为失败

退出码：0 = 无 P0（--strict 时无 P0/P1）；1 = 有阻断问题；2 = 读文件失败。
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import content_registry as content   # 内容类注册表唯一源（TASK-041；NPC / 任务字段规格在 TASK-052 加入）
import light_types as ltypes   # 照明类型表唯一源（TASK-059 §6.2）
import ruler_spec as ruler        # 净高基准唯一源（TASK-054 §6.3：R09 的 432 cm 由这里算，不另抄）
import level_migrate as lmigrate  # 路线 / 引导旧数据迁移与位置归属（2026-12-25 数据层改版）

SCHEMA = "level-whitebox/1"

AREA_KINDS = {"teaching", "explore", "combat", "narrative", "transition", "climax", "rest", "secret"}
EDGE_KINDS = {"main", "branch", "optional", "return"}          # 旧字段，已废弃，仅做读取兼容
FLOW_NODE_ROLES = {"start", "junction", "end"}                 # 段落边界：画圆形
FLOW_NODE_ACCESS = {"key", "lock"}                             # access.kind：钥匙 / 锁
EDGE_ROUTES = {"main", "secondary", "special", "undetermined"}  # 线型：实线 / 虚线 / 点线 / 灰色细点线
ROUTE_KINDS = set(lmigrate.ROUTE_KINDS)                        # routeNodes[].kind：主线 / 支线 / 毛细 / 特殊（不含 undetermined，含 capillary）
ROUTE_TENSE_WORDS = ("紧张", "压迫")                              # 阶段 13 情绪词门槛：紧张组
ROUTE_RELAX_WORDS = ("放松",)                                     # 阶段 13 情绪词门槛：放松组
EDGE_DIRECTIONS = {"one-way", "two-way"}                       # 箭头：单向 / 双向
LEGACY_EDGE_KIND = {                                           # 旧 kind → (route, direction)
    "main": ("main", "one-way"),
    "branch": ("secondary", "one-way"),
    "optional": ("special", "one-way"),
    "return": ("secondary", "two-way"),
}


def edge_direction(edge: Dict[str, Any]) -> str:
    """连线的通行方向：优先 `direction`，旧 `kind` 按图例映射，缺省 one-way。

    `two-way` = 两个方向都能走：判死路 / 起点 / 交界这种结构问题时必须两个方向都算，
    否则一条合规的 two-way 边会被误判成「目标没有出边」（侧房、捷径的典型假报警）。
    """
    direction = (edge or {}).get("direction")
    if direction in EDGE_DIRECTIONS:
        return direction
    legacy = LEGACY_EDGE_KIND.get((edge or {}).get("kind"))
    if legacy:
        return legacy[1]
    return "one-way"


def is_optional(node: Dict[str, Any]) -> bool:
    """可选节拍节点（`optional: true`）：不参与时长 / 死路 / 起点 / 主线覆盖判定。

    段落边界圆节点写 `optional: true` 是数据错误（`OPTIONAL_BOUNDARY`），不享受豁免。
    """
    node = node or {}
    return node.get("optional") is True and node.get("role") not in FLOW_NODE_ROLES


SHAPE_KINDS = {
    "floor", "wall", "ramp", "stair", "platform",
    "bridge", "doorway", "window", "railing", "prop",
    "door", "cylinder", "cone", "cube", "porch", "ledge", "cut", "mountain", "ceiling",
}
# 逐区白盒工具参数（birdseye.tools[]）：只是工作台编辑用的参数层，shapes[] 是它物化出来的几何。
# 20 个工具（顺序固定，§9.3.1 冻结契约 + TASK-058 山体）；门窗与窄檐都挂房间 / 通道 / 墙这四类宿主。
TOOL_TYPES = {"room", "corridor", "polyroom", "platform", "polyplatform", "wall", "railing", "door",
              "mechdoor", "cylinder", "ledge", "bridge", "brokenbridge", "porch", "window", "cone", "cube",
              "stair", "deck", "cut", "mountain"}
TOOL_HOST_TYPES = {"room", "corridor", "wall", "polyroom"}
# 装饰挂载（2026-12-12）：能托住圆柱 / 圆锥 / 立方体 / 墙的构件。
DECOR_HOST_TYPES = {"room", "polyroom", "platform", "polyplatform",
                    "corridor", "bridge", "brokenbridge", "ledge"}
# 端点联通（2026-12-13）：通道 / 桥 / 断桥的端点只跟房间类型走（endAnchor[].tool）。
END_LINK_HOST_TYPES = {"room", "polyroom", "platform", "polyplatform"}
# 墙体显示 / 隐藏（2026-12）：hiddenWalls 的墙段键 = `<side>:<seg>`（房间 n:0 / 自定义房间 in:2 / 通道 left:1）。
# 2026-12-13 用户拍板：装饰·墙（wall）退出隐藏 —— 新数据不再写 main:0，但老数据里残留的照旧放行（不报错），
# 工作台载入时会清掉，不让老工程因为这次改动突然报 P1。
HIDDEN_WALL_KEY_RE = re.compile(r"^(n|e|s|w|in|left|right|main):\d+$")
HIDDEN_WALL_TYPES = {"room", "polyroom", "corridor", "wall"}
# 单面墙替换为栏杆（2026-12-15）：railingWalls 的键口径与 hiddenWalls 相同；
# 所有带墙的工具都能换：房间 / 自定义房间 / 通道 / 装饰·墙。
WALL_RAIL_TYPES = {"room", "polyroom", "corridor", "wall"}
MARKER_KINDS = {
    "spawn", "checkpoint", "respawn", "encounter", "collect",
    "label", "challenge",
    # TASK-052：NPC（六类）+ 任务三点（发布 / 目标 / 交付）
    "npc", "quest",
    # TASK-053（批 5）：演出 / 镜头 / 音频（潜行 / 视线遮挡 / 雾区已移除）
    "cutscene", "camera", "audio",
    # 2026-12-18：内容新增交互物 / 光源（只注册类型，具体逻辑先不处理）
    "interact", "light",
    # 2026-12-22：白盒「概念图」——引用气泡图里挂的气氛参考图（不进占位，3D 立牌由工作台与 UE 单独画）
    "concept",
}
# NPC / 任务（TASK-052 §6.2 / §6.3）：枚举与字段规格取自注册表读取口（唯一源），不在这里再抄一份。
NPC_ATTR_HINT = " / ".join(sorted(content.NPC_ATTR_SPECS))
QUEST_ATTR_HINT = " / ".join(sorted(content.QUEST_ATTR_SPECS))
NPC_RADIUS_MIN = int(content.NPC_ATTR_SPECS["radius"]["min"])
NPC_RADIUS_MAX = int(content.NPC_ATTR_SPECS["radius"]["max"])
QUEST_POINT_ROLES = tuple(content.QUEST_ROLES)
# 任务点不许当锁用（草案 :60-63 / 任务书 §6.4）：这些键一出现就报，开启条件只归锁图。
QUEST_LOCK_KEYS = {"lock", "locks", "locked", "requires", "require", "opens", "unlock",
                   "gate", "key", "keys", "condition", "conditions"}
# marker 的平铺字段名（data-model.md §3.6 字段表）：attrs 里同名 = 语义重叠，报 P2
MARKER_FIELD_NAMES = {
    "id", "areaId", "kind", "pos", "ref", "facing", "note", "tier", "role", "group",
    "path", "trigger", "count",
    "ctype", "stage", "precursor", "encounterId", "wave", "size",
    # 2026-12-17：标记展示 / 巡逻编排的可选平铺字段
    "attackType", "patrolMode", "collectMethod", "collectType",
    # 2026-12-31：职能（多选数组）与能力锁说明；dutyType（单值）已废弃
    "duties", "abilityLockNote",
    # 2026-12-18：开发项检查（F5）的完成度 / 制作中备注（工作台写；所有 kind 通用，可缺省）
    "devStatus", "devNote",
    # 2026-12-23：刷新条件（敌人投放点 / 收集 / 交互物共用；缺省 = 可重复刷新）
    "refreshCondition", "refreshNeed", "refreshChance",
    # 2026-12-28：怪物主动/被动、体型、触发召唤点
    "activePassive", "bodySize", "summonMethod", "summonTriggerId",
}
# 2026-12-18：开发项检查（F5）的完成度四档；缺省 = not_started，旧关卡不用迁移。
DEV_CHECK_STATUSES = {"not_started", "waiting", "in_progress", "done"}
DEV_CHECK_STATUS_HINT = "not_started/waiting/in_progress/done"
# 2026-12-20 阶段查看（工作台自用；五档）。缺字段 / 老关卡不迁移。
STAGE_CHECK_STATUSES = {"not_started", "in_progress", "todo", "done", "na"}
STAGE_CHECK_STATUS_HINT = "not_started/in_progress/todo/done/na"
# 整关自然光（2026-12-27，口径见 data-model.md §3.22）：顶层 sunlight 可选对象；
# 常量与 build_package.py 的 SUNLIGHT_* 各自独立定义、同口径。
SUNLIGHT_MODES = {"uniform", "natural"}
SUNLIGHT_PRESETS = {"day", "night", "custom"}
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
SUNLIGHT_FIELDS = {"mode", "preset"} | set(SUNLIGHT_PARAM_KEYS) | set(SUNLIGHT_OPTIONAL_KEYS)

# 关卡引导（体验层，2026-12-19）：词表与工作台共用 scripts/guide-types.json（目的分类 / 角色 / 有效性）。
_GUIDE_TYPES_FILE = Path(__file__).with_name("guide-types.json")
with _GUIDE_TYPES_FILE.open(encoding="utf-8") as _guide_types_fp:
    _GUIDE_TYPES = json.load(_guide_types_fp)
GUIDE_DEFAULT_CATEGORY_IDS = [str(row["id"]) for row in _GUIDE_TYPES.get("defaultCategories", []) if row.get("id")]
GUIDE_ROLE_VALUES = {str(row["value"]) for row in _GUIDE_TYPES.get("roles", []) if row.get("value")}
GUIDE_VERDICT_VALUES = {str(row["value"]) for row in _GUIDE_TYPES.get("verdicts", []) if row.get("value")}
GUIDE_LINK_TYPES = set(lmigrate.GUIDE_LINK_TYPES)              # 子节点 ref.type 词表（marker / shape / water）
GUIDE_VERDICT_HINT = "/".join(sorted(GUIDE_VERDICT_VALUES))
GUIDE_ROLE_HINT = "/".join(sorted(GUIDE_ROLE_VALUES))
# 内容标记（阶段 11 / 12 闸门）：怪物六档 / 收集物四类
ENCOUNTER_TIERS = {"core_boss", "boss", "elite", "strong", "normal", "weak"}
ENCOUNTER_TIER_HINT = "core_boss/boss/elite/strong/normal/weak"
TRIGGER_SUMMON_TIER = "trigger_summon"
ENCOUNTER_TIER_OPTIONS = ENCOUNTER_TIERS | {TRIGGER_SUMMON_TIER}
BOSS_TIERS = ("core_boss", "boss")
COLLECT_TIERS = {"misc", "important", "core", "key"}
# 怪物定位（encounter.role）：巡逻 / 驻守 / 伏兵 / 援兵 / 引导 / 陷阱
ENCOUNTER_ROLES = {"patrol", "guard", "ambush", "reinforcement", "lure", "trap"}
ENCOUNTER_ROLE_HINT = "patrol/guard/ambush/reinforcement/lure/trap"
MIX_ROLES = ("patrol", "guard")            # 本作以巡逻 + 驻守为主
# 2026-12-17：标记展示 / 巡逻编排字段（全部可空；非空必须在枚举内；旧 tier / role 保持不变）
ENCOUNTER_ATTACK_TYPES = {"ranged", "melee", "summon"}
ENCOUNTER_ATTACK_TYPE_HINT = "ranged/melee/summon"
# 2026-12-31：怪物设计记录（monsterDesigns[]）与投放点职能（多选数组）。
# dutyType（单值）废弃、改 duties；moveMode 只在设计里（不参与任何几何校验），投放点没有这个字段。
MONSTER_MOVE_MODES = {"ground", "fly", "climb", "swim"}
MONSTER_MOVE_MODE_HINT = "ground/fly/climb/swim"
MONSTER_DUTIES = {"guide", "show", "escort", "drive", "ability_lock", "teach"}
MONSTER_DUTY_HINT = "guide/show/escort/drive/ability_lock/teach"
MONSTER_DEFAULT_BODY_SIZE = "t1"          # 设计缺省体型（与投放点默认一致）
PATROL_MODES = {"loop", "pingpong"}
PATROL_MODE_HINT = "loop/pingpong"
# 2026-12-28：9 个体型档（界面只显示中文名，不显示 T0/T1 文本）。
BODY_SIZE_HEIGHTS = {
    "t0": 0.8, "t1": 1.6, "t2": 3.0, "t3": 5.0, "t4": 7.0,
    "t5": 11.0, "t6": 22.0, "t7": 50.0, "t8": 100.0,
}
BODY_SIZE_HINT = "t0/t1/t2/t3/t4/t5/t6/t7/t8"
ACTIVE_PASSIVE_VALUES = {"active", "passive"}
ACTIVE_PASSIVE_HINT = "active/passive"
COLLECT_METHODS = {"pickup", "chest"}
COLLECT_METHOD_HINT = "pickup/chest"
COLLECT_TYPES = {
    "common_material", "rare_material", "core_material", "weapon", "armor", "accessory",
}
COLLECT_TYPE_HINT = "common_material/rare_material/core_material/weapon/armor/accessory"
# --------------------------------------------------------------------------
# 逻辑链（TASK-051 §6.1 / §6.2 / §12-A4）：顶层 triggerZones[] 的写死枚举
# --------------------------------------------------------------------------
# 条件 kind 两值 / 目标 type 三值（show、audio 预留：校验允许，引擎侧跳过）。
TRIGGER_CONDITION_KINDS = {"key"}
TRIGGER_TARGET_TYPES = {"zone", "show", "audio", "summon"}
CHALLENGE_TYPES = {"platforming", "puzzle", "chase", "timing", "combo"}
CHALLENGE_TYPE_HINT = "platforming/puzzle/chase/timing/combo"
CHALLENGE_STAGES = {"intro", "practice", "variant", "verify"}
CHALLENGE_STAGE_HINT = "intro/practice/variant/verify"
# 每区细节下限（P2 提示级）：内置默认 → 内置 byKind → budget.contentDensity.default → .byKind
# 与 tools/levelplan.html 的 CONTENT_DENSITY_DEFAULT / CONTENT_DENSITY_BY_KIND 保持同步（data-model §3.6.4）
CONTENT_DENSITY_KEYS = ("shapes", "markers", "encounter")
CONTENT_DENSITY_DEFAULT = {"shapes": 3, "markers": 3, "encounter": 0}
CONTENT_DENSITY_BY_KIND = {
    "teaching": {"markers": 2},
    "explore": {},
    "combat": {"shapes": 4, "encounter": 1},
    "narrative": {"shapes": 2, "markers": 2},
    "transition": {"shapes": 2, "markers": 1},
    "climax": {"shapes": 4, "encounter": 1},
    "rest": {"shapes": 2, "markers": 1},
    "secret": {"markers": 2},
}
CONTENT_DENSITY_LABELS = {
    "shapes": "构件", "markers": "内容标记", "encounter": "投放点",
}
RESOURCE_CATS = {
    "scene_model", "scene_anim", "scene_vfx",
    "hero_anim", "hero_vfx",
    "monster_model", "monster_anim", "monster_vfx",
    "scene_audio", "hero_audio", "monster_audio", "level_hours",
}
RESOURCE_STATES = {"reuse", "modify", "new", "ref"}
WALKABLE_KINDS = {"floor", "platform", "bridge", "ramp", "stair", "ledge"}
# 地形（TASK-057 批 0 / TASK-058 批 1）：水域是平行顶层集合（不注册进 content-classes.json）；
# 山体工具 type = mountain 已并入 TOOL_TYPES（工作台工具表与 tests/test_kind_contract.py 同步为 20 个），
# 下方按 type 的校验链仍单独走 source 校验分支（TERRAIN_SOURCE_UNKNOWN）。
WATER_KINDS = {"river", "canal", "pool", "sea"}
WATER_PATH_KINDS = {"river", "canal"}
WATER_POLYGON_KINDS = {"pool", "sea"}
TERRAIN_SOURCES = {"manual", "auto"}
MOUNTAIN_TOOL_TYPE = "mountain"
TOPOLOGY_LEVELS = {"area", "room", "flow"}
LINK_DIRECTIONS = {"two-way", "one-way"}
EXIT_GATES = {"one-way", "locked"}

DEFAULT_METRICS = {
    "capsuleRadius": 42.0,        # cm
    "capsuleHalfHeight": 96.0,    # cm
    "walkSpeed": 600.0,           # cm/s
    "runSpeed": 900.0,            # cm/s
    "jumpZ": 420.0,               # cm/s
    "gravity": -1960.0,           # cm/s^2
    "apexHangTime": 0.2,          # s（顶点滞空，计入 airTime）
    "maxStep": 45.0,              # cm
    "maxSlopeDeg": 44.0,          # deg
    "cameraArm": 300.0,           # cm
}

# 容差（米）
TOL_SHAPE_AREA = 1.0
TOL_MARKER_AREA = 0.5
TOL_MARKER_Z = 0.5
TOL_ADJACENCY = 0.2
TOL_Z_ADJACENCY = 0.5
TOL_Z_OVERLAP = 0.05


# --------------------------------------------------------------------------
# 数据结构
# --------------------------------------------------------------------------

@dataclass
class Issue:
    level: str
    code: str
    message: str
    ref_id: str = ""

    def as_dict(self) -> Dict[str, str]:
        return asdict(self)


def _issue(level: str, code: str, message: str, ref_id: Any = "") -> Issue:
    return Issue(level=level, code=code, message=message, ref_id="" if ref_id is None else str(ref_id))


# --------------------------------------------------------------------------
# 基础工具
# --------------------------------------------------------------------------

def load_level(path: str | Path) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def _num(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _is_finite_number(value: Any) -> bool:
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(float(value)))


def _polygon_area(points: Sequence[Sequence[float]]) -> float:
    n = len(points)
    total = 0.0
    for i in range(n):
        a = points[i]
        b = points[(i + 1) % n]
        total += a[0] * b[1] - b[0] * a[1]
    return total / 2.0


def _segments_touch(p: Sequence[float], q: Sequence[float],
                    r: Sequence[float], s: Sequence[float]) -> bool:
    """两条线段是否相交（端点接触也算）。任意角度都判，斜边不能用包围盒代替。"""
    def cross(ax: float, ay: float, bx: float, by: float) -> float:
        return ax * by - ay * bx

    d1 = cross(q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1])
    d2 = cross(q[0] - p[0], q[1] - p[1], s[0] - p[0], s[1] - p[1])
    d3 = cross(s[0] - r[0], s[1] - r[1], p[0] - r[0], p[1] - r[1])
    d4 = cross(s[0] - r[0], s[1] - r[1], q[0] - r[0], q[1] - r[1])
    eps = 1e-9
    if (((d1 > eps and d2 < -eps) or (d1 < -eps and d2 > eps))
            and ((d3 > eps and d4 < -eps) or (d3 < -eps and d4 > eps))):
        return True

    def on_seg(a: Sequence[float], b: Sequence[float], c: Sequence[float]) -> bool:
        if abs(cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1])) > 1e-9:
            return False
        return (min(a[0], b[0]) - 1e-9 <= c[0] <= max(a[0], b[0]) + 1e-9
                and min(a[1], b[1]) - 1e-9 <= c[1] <= max(a[1], b[1]) + 1e-9)

    return (on_seg(p, q, r) or on_seg(p, q, s) or on_seg(r, s, p) or on_seg(r, s, q))


def _polygon_self_intersects(points: Sequence[Sequence[float]]) -> bool:
    n = len(points)
    for i in range(n):
        a = points[i]
        b = points[(i + 1) % n]
        for j in range(i + 1, n):
            if (i + 1) % n == j or (j + 1) % n == i:
                continue
            if _segments_touch(a, b, points[j], points[(j + 1) % n]):
                return True
    return False


def _is_attr_scalar(value: Any) -> bool:
    """attrs 的标量：字符串 / 布尔 / 有限数字（数组里逐个用同一判据）。"""
    if isinstance(value, (str, bool)):
        return True
    return _is_finite_number(value)


def _valid_attr_value(value: Any) -> bool:
    """attrs 的值：标量或标量数组（其余对象 / 嵌套数组一律不算）。"""
    if _is_attr_scalar(value):
        return True
    return isinstance(value, (list, tuple)) and all(_is_attr_scalar(item) for item in value)


def _valid_patrol_path(value: Any) -> bool:
    """巡逻路线：[[x,y], ...]，至少 2 个航点，世界坐标（米）。"""
    if not isinstance(value, (list, tuple)) or len(value) < 2:
        return False
    return all(isinstance(point, (list, tuple)) and len(point) == 2
               and _is_finite_number(point[0]) and _is_finite_number(point[1])
               for point in value)


def _valid_triple(value: Any) -> bool:
    """三元组且每项都是有限数（几何用：允许 0 / 负，正负由调用方判断）。"""
    return (isinstance(value, (list, tuple)) and len(value) == 3
            and all(_is_finite_number(item) for item in value))


def _marker_attrs(marker: Dict[str, Any]) -> Dict[str, Any]:
    """marker.attrs 的安全读取（不是对象就当空）。"""
    attrs = marker.get("attrs")
    return attrs if isinstance(attrs, dict) else {}


def _attr_hint(specs: Dict[str, Dict[str, Any]]) -> str:
    """attrs 规格的可用键（报错文案用）：'fov / hearing / memo …'。"""
    return " / ".join(sorted(specs))


def _positive_triple(value: Any) -> bool:
    """三元组且每项都是 > 0 的有限数（尺寸类字段用）。"""
    return _valid_triple(value) and all(float(item) > 0 for item in value)


def _area_reachable_from_start(doc: Dict[str, Any], area_id: str) -> Optional[bool]:
    """area 级拓扑里 area_id 是否从起点可达。

    True / False；没有拓扑、nodeLevel 不是 area、或算不出起点时返回 None（不判、不误报）。
    这是「任务目标可达」降级口径用的数据源（TASK-052 §6.4 / §11），不做点位级寻路。
    """
    topo = doc.get("topology")
    if not isinstance(topo, dict) or topo.get("nodeLevel", "area") != "area":
        return None
    links = topo.get("links")
    if not isinstance(links, list) or not links:
        return None
    adjacency: Dict[str, List[str]] = {}
    for link in links:
        if not isinstance(link, dict):
            continue
        src, dst = link.get("from"), link.get("to")
        if not isinstance(src, str) or not isinstance(dst, str) or not src or not dst:
            continue
        adjacency.setdefault(src, []).append(dst)
        if link.get("direction", "two-way") == "two-way":
            adjacency.setdefault(dst, []).append(src)
    start = topo.get("start")
    if not isinstance(start, str) or not start:
        return None
    if start == area_id:
        return True
    if start not in adjacency and not any(start in item for item in adjacency.values()):
        return None
    seen = {start}
    queue = [start]
    while queue:
        cur = queue.pop(0)
        for nxt in adjacency.get(cur, []):
            if nxt not in seen:
                seen.add(nxt)
                queue.append(nxt)
    return area_id in seen


def _marker_count(marker: Dict[str, Any]) -> int:
    count = marker.get("count")
    if isinstance(count, bool) or not isinstance(count, (int, float)):
        return 1
    return int(count) if int(count) == count and count >= 1 else 1


def _aabb(obj: Dict[str, Any]) -> Optional[List[float]]:
    box = obj.get("aabb")
    if not isinstance(box, (list, tuple)) or len(box) != 6:
        return None
    try:
        return [float(v) for v in box]
    except (TypeError, ValueError):
        return None


def access_info(node: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """归一化节点的 access 字段。

    新格式：{"kind": "key", "id": "A"} / {"kind": "lock", "requires": ["A", "B"]}
    旧格式（已废弃）："key" / "lock" → 兼容映射，校验会报 P2。
    """
    access = node.get("access")
    if isinstance(access, dict):
        kind = access.get("kind")
        info: Dict[str, Any] = {"kind": kind, "legacy": False, "id": "", "requires": None}
        if kind == "key":
            info["id"] = str(access.get("id") or "").strip()
        elif kind == "lock":
            info["id"] = str(access.get("id") or "").strip()
            requires = access.get("requires")
            if isinstance(requires, list):
                info["requires"] = [str(item).strip() for item in requires if str(item).strip()]
        return info
    if access == "key":
        return {"kind": "key", "legacy": True, "id": str(node.get("id") or ""), "requires": None}
    if access == "lock":
        return {"kind": "lock", "legacy": True, "id": "", "requires": []}
    return None


def valid_aabb(box: Optional[Sequence[float]]) -> bool:
    if box is None:
        return False
    return box[0] < box[1] and box[2] < box[3] and box[4] < box[5]


def aabb_size(box: Sequence[float]) -> Tuple[float, float, float]:
    return (box[1] - box[0], box[3] - box[2], box[5] - box[4])


def aabb_center(box: Sequence[float]) -> Tuple[float, float, float]:
    return ((box[0] + box[1]) / 2.0, (box[2] + box[3]) / 2.0, (box[4] + box[5]) / 2.0)


# obb 角点顺序，与 workbench/src/shared/obb.js 一致：(su, sv, sw) 枚举。
OBB_CORNER_SIGNS = (
    (-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
    (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1),
)


def _obb_ok(obb: Any) -> bool:
    """结构校验，与 obb.js 的 isObb 同口径。"""
    if not isinstance(obb, dict):
        return False
    for key, positive in (("center", False), ("size", True)):
        values = obb.get(key)
        if not isinstance(values, (list, tuple)) or len(values) != 3:
            return False
        try:
            nums = [float(value) for value in values]
        except (TypeError, ValueError):
            return False
        if not all(math.isfinite(value) for value in nums):
            return False
        if positive and not all(value > 0 for value in nums):
            return False
    for key in ("yaw", "pitch"):
        try:
            value = float(obb.get(key))
        except (TypeError, ValueError):
            return False
        if not math.isfinite(value):
            return False
    # roll 可选（2026-12-13 装饰三轴旋转）：缺字段 = 0，写了就必须是有限数。
    if obb.get("roll") is not None:
        try:
            value = float(obb.get("roll"))
        except (TypeError, ValueError):
            return False
        if not math.isfinite(value):
            return False
    return True


def _obb_corners(obb: Dict[str, Any]) -> List[Tuple[float, float, float]]:
    """8 角点（米）。公式与 obb.js 逐字一致，角度用度→弧度。"""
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
    out: List[Tuple[float, float, float]] = []
    for su, sv, sw in OBB_CORNER_SIGNS:
        out.append((
            center[0] + su * half[0] * axes[0][0] + sv * half[1] * axes[1][0] + sw * half[2] * axes[2][0],
            center[1] + su * half[0] * axes[0][1] + sv * half[1] * axes[1][1] + sw * half[2] * axes[2][1],
            center[2] + su * half[0] * axes[0][2] + sv * half[1] * axes[1][2] + sw * half[2] * axes[2][2],
        ))
    return out


def _obb_aabb(obb: Dict[str, Any]) -> List[float]:
    """obb 的世界轴对齐包围盒 [x0,x1,y0,y1,z0,z1]（米）。"""
    corners = _obb_corners(obb)
    return [
        min(point[0] for point in corners), max(point[0] for point in corners),
        min(point[1] for point in corners), max(point[1] for point in corners),
        min(point[2] for point in corners), max(point[2] for point in corners),
    ]


def xy_overlap(a: Sequence[float], b: Sequence[float]) -> float:
    dx = min(a[1], b[1]) - max(a[0], b[0])
    dy = min(a[3], b[3]) - max(a[2], b[2])
    if dx <= 0 or dy <= 0:
        return 0.0
    return dx * dy


def z_overlap(a: Sequence[float], b: Sequence[float]) -> float:
    return max(0.0, min(a[5], b[5]) - max(a[4], b[4]))


def xy_gap(a: Sequence[float], b: Sequence[float]) -> float:
    """两个矩形在 XY 平面的最近距离（相交为 0）。"""
    dx = max(0.0, max(a[0], b[0]) - min(a[1], b[1]))
    dy = max(0.0, max(a[2], b[2]) - min(a[3], b[3]))
    return math.hypot(dx, dy)


def z_gap(a: Sequence[float], b: Sequence[float]) -> float:
    return max(0.0, max(a[4], b[4]) - min(a[5], b[5]))


def point_in_aabb(point: Sequence[float], box: Sequence[float], tol: float) -> bool:
    return (
        box[0] - tol <= point[0] <= box[1] + tol
        and box[2] - tol <= point[1] <= box[3] + tol
        and box[4] - tol <= point[2] <= box[5] + tol
    )


def aabb_inside(inner: Sequence[float], outer: Sequence[float], tol: float) -> bool:
    return (
        inner[0] >= outer[0] - tol and inner[1] <= outer[1] + tol
        and inner[2] >= outer[2] - tol and inner[3] <= outer[3] + tol
        and inner[4] >= outer[4] - tol and inner[5] <= outer[5] + tol
    )


def derive_metrics(metrics: Dict[str, Any]) -> Dict[str, float]:
    m = dict(DEFAULT_METRICS)
    m.update({k: _num(v, m[k]) for k, v in (metrics or {}).items() if k in m})
    g = abs(m["gravity"]) or 1.0
    apex_hang = max(0.0, m["apexHangTime"])               # s
    # 顶点零重力窗：既加跳高也加滞空；apexHangTime=0 退回纯抛物线。
    jump_height = (m["jumpZ"] ** 2) / (2.0 * g) + g * apex_hang ** 2 / 2.0   # cm
    air_time = m["jumpZ"] / g + apex_hang + math.sqrt(2.0 * jump_height / g)  # s
    jump_distance = air_time * m["runSpeed"]              # cm
    return {
        "jumpHeight": round(jump_height, 2),
        "airTime": round(air_time, 4),
        "jumpDistance": round(jump_distance, 2),
    }


def default_legend() -> Dict[str, Dict[str, Any]]:
    # 常用白盒配色：结构中性灰 + 明度编码通行性（可走面最亮、占位物最暗），
    # 门洞 / 窗青、装饰门灰褐（不可交互；能开合的门走机关线）/ 门廊、坡道 / 楼梯暖沙。与 build_package.DEFAULT_LEGEND 同色。
    return {
        "floor": {"color": [0.871, 0.859, 0.827], "label": "可走面"},
        "wall": {"color": [0.451, 0.490, 0.533], "label": "墙体"},
        "doorway": {"color": [0.247, 0.561, 0.612], "label": "门洞"},
        "window": {"color": [0.475, 0.659, 0.722], "label": "窗"},
        "ramp": {"color": [0.824, 0.761, 0.647], "label": "坡道"},
        "stair": {"color": [0.702, 0.639, 0.518], "label": "楼梯"},
        "platform": {"color": [0.918, 0.906, 0.882], "label": "平台"},
        "bridge": {"color": [0.776, 0.812, 0.847], "label": "桥"},
        "railing": {"color": [0.353, 0.388, 0.427], "label": "栏杆"},
        "prop": {"color": [0.286, 0.318, 0.353], "label": "占位物"},
        "door": {"color": [0.541, 0.482, 0.431], "label": "门"},
        "cylinder": {"color": [0.420, 0.459, 0.498], "label": "圆柱"},
        "cone": {"color": [0.333, 0.369, 0.408], "label": "圆锥"},
        "cube": {"color": [0.380, 0.420, 0.459], "label": "立方体"},
        "porch": {"color": [0.541, 0.478, 0.392], "label": "门廊"},
        "ledge": {"color": [0.804, 0.784, 0.749], "label": "窄檐"},
        "cut": {"color": [0.878, 0.478, 0.373], "label": "剔除"},
        "mountain": {"color": [0.294, 0.318, 0.345], "label": "山体"},
        "ceiling": {"color": [0.667, 0.694, 0.729], "label": "天花板"},
    }


def _is_view_color(value: Any) -> bool:
    """视图外观的颜色：`#rrggbb` 或 0–1 三分量数组。"""
    if isinstance(value, str):
        return bool(re.fullmatch(r"#[0-9a-fA-F]{6}", value))
    if isinstance(value, (list, tuple)) and len(value) == 3:
        return all(isinstance(c, (int, float)) and 0 <= float(c) <= 1 for c in value)
    return False


def _is_blank_area_ref(value: Any) -> bool:
    """空区域引用：字段缺失（None）、None、或只含空白的字符串。

    无区域关卡（areas 缺失或为空）里 areaId 允许为空；空引用不做区域归属检查。
    数字 / 布尔 / 对象等非字符串且非 None 的值不算空引用，照旧按类型或未知引用处理。
    """
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    return False


def normalize(doc: Dict[str, Any]) -> Dict[str, Any]:
    """补齐默认值；不改动未知字段。"""
    doc = json.loads(json.dumps(doc))  # 深拷贝，避免调用方被改动
    doc.setdefault("schema", SCHEMA)
    meta = doc.setdefault("meta", {})
    meta.setdefault("version", 1)
    metrics = doc.setdefault("metrics", {})
    for key, value in DEFAULT_METRICS.items():
        metrics.setdefault(key, value)
    doc.setdefault("coordinates", {
        "forward": "X", "right": "Y", "up": "Z",
        "zDatum": "playerFeet", "metersPerCell": 1, "snapCm": 10,
    })
    doc.setdefault("target", {})
    doc.setdefault("areas", [])
    doc.setdefault("flow", {"nodes": [], "edges": []})
    doc.setdefault("birdseye", {"shapes": [], "markers": []})
    doc.setdefault("terrain", {"regions": []})
    doc.setdefault("resources", [])
    # 触发区（TASK-051 §6.1）：顶层集合，缺省等价空数组——老关卡不会因为新增这个键多出告警。
    doc.setdefault("triggerZones", [])
    doc.setdefault("legend", {})
    merged_legend = default_legend()
    for kind, entry in (doc.get("legend") or {}).items():
        if isinstance(entry, dict):
            merged_legend.setdefault(kind, {}).update(entry)
    doc["legend"] = merged_legend
    doc.setdefault("budget", {})
    # 旧数据转换（2026-12-26 网状路线）：routes[] → routeNodes / routeEdges、引导 links → children
    # 与 routeId + at → nodeId（在深拷贝上做，不改调用方）
    lmigrate.migrate(doc)
    return doc


# --------------------------------------------------------------------------
# 校验
# --------------------------------------------------------------------------

# --------------------------------------------------------------------------
# 网状路线（routeNodes / routeEdges）校验：与 workbench/src/shared/route-graph.js 同口径
# --------------------------------------------------------------------------

def _route_js_num(value: Any) -> Optional[float]:
    """与 route-graph.js 的 num() 同口径：null / 空串 = None，其余按 Number 转有限数。"""
    if value is None:
        return None
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)):
        number = float(value)
        return number if math.isfinite(number) else None
    if isinstance(value, str):
        if value == "":
            return None
        try:
            number = float(value.strip())
        except ValueError:
            return None
        return number if math.isfinite(number) else None
    return None


def _route_text(value: Any) -> str:
    """与 JS 的 String(v == null ? '' : v) 同口径（用于 id / label）。"""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return str(int(value))
    return str(value)


def _route_or_empty(value: Any) -> str:
    """与 JS 的 String(v || '') 同口径。"""
    if value is None or value is False:
        return ""
    if isinstance(value, str) and value == "":
        return ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if not math.isfinite(float(value)) or float(value) == 0:
            return ""
    return _route_text(value)


def route_nodes_of(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = doc.get("routeNodes") if isinstance(doc, dict) else None
    return [row for row in raw if isinstance(row, dict)] if isinstance(raw, list) else []


def route_edges_of(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = doc.get("routeEdges") if isinstance(doc, dict) else None
    return [row for row in raw if isinstance(row, dict)] if isinstance(raw, list) else []


def _route_pos2(node: Dict[str, Any]) -> Optional[Tuple[float, float]]:
    pos = node.get("pos") if isinstance(node, dict) else None
    if not isinstance(pos, (list, tuple)) or len(pos) < 2:
        return None
    x = _route_js_num(pos[0])
    y = _route_js_num(pos[1])
    if x is None or y is None:
        return None
    return (x, y)


def route_problems(doc: Dict[str, Any]) -> List[Tuple[str, str, str, Any]]:
    """数据形状问题（P0 / P1）；与 route-graph.js 的 routeProblems 同码同级别。"""
    out: List[Tuple[str, str, str, Any]] = []
    if isinstance(doc, dict) and doc.get("routeNodes") is not None and not isinstance(doc.get("routeNodes"), list):
        out.append(("P0", "ROUTE_NODES_BAD", "routeNodes 不是数组", ""))
    if isinstance(doc, dict) and doc.get("routeEdges") is not None and not isinstance(doc.get("routeEdges"), list):
        out.append(("P0", "ROUTE_EDGES_BAD", "routeEdges 不是数组", ""))
    nodes = route_nodes_of(doc)
    edges = route_edges_of(doc)
    node_ids = set()
    for node in nodes:
        nid = _route_or_empty(node.get("id"))
        if not nid:
            out.append(("P0", "ROUTE_NODE_NO_ID", "有节点没有 id", ""))
        elif nid in node_ids:
            out.append(("P0", "ROUTE_NODE_DUP_ID", f"节点 id 重复：{nid}", nid))
        else:
            node_ids.add(nid)
        if _route_or_empty(node.get("kind")) not in ROUTE_KINDS:
            out.append(("P1", "ROUTE_NODE_KIND_UNKNOWN",
                        f"节点 {nid} 的类型不认识：{_route_text(node.get('kind'))}", nid))
        if _route_pos2(node) is None:
            out.append(("P0", "ROUTE_NODE_BAD_POS", f"节点 {nid} 的坐标无效", nid))
        if node.get("z") is not None and _route_js_num(node.get("z")) is None:
            out.append(("P1", "ROUTE_NODE_BAD_Z", f"节点 {nid} 的高度无效", nid))
        for flag, label in (("start", "起点"), ("end", "终点")):
            if node.get(flag) is not None and not isinstance(node.get(flag), bool):
                out.append(("P1", "ROUTE_NODE_BAD_FLAG",
                            f"节点 {nid} 的{label}标记不是布尔", nid))
        emotion = node.get("emotion")
        if emotion is not None and not isinstance(emotion, list):
            out.append(("P1", "ROUTE_NODE_EMOTION_BAD", f"节点 {nid} 的情绪点不是数组", nid))
        elif isinstance(emotion, list):
            for index, emo in enumerate(emotion):
                row = emo if isinstance(emo, dict) else None
                label = _route_text(row.get("label")).strip() if row is not None else ""
                if not label:
                    out.append(("P1", "ROUTE_NODE_EMOTION_BAD",
                                f"节点 {nid} 的第 {index + 1} 个情绪点没有词", nid))
                if row is not None and "value" in row:
                    out.append(("P1", "ROUTE_NODE_EMOTION_VALUE",
                                f"节点 {nid} 的情绪点还带强度字段 value", nid))

    edge_ids = set()
    pair_seen: Dict[str, str] = {}
    for edge in edges:
        eid = _route_or_empty(edge.get("id"))
        if not eid:
            out.append(("P0", "ROUTE_EDGE_NO_ID", "有线段没有 id", ""))
        elif eid in edge_ids:
            out.append(("P0", "ROUTE_EDGE_DUP_ID", f"线段 id 重复：{eid}", eid))
        else:
            edge_ids.add(eid)
        a = _route_or_empty(edge.get("a"))
        b = _route_or_empty(edge.get("b"))
        if a not in node_ids or b not in node_ids:
            out.append(("P0", "ROUTE_EDGE_ENDPOINT_UNKNOWN", f"线段 {eid} 的端点不存在", eid))
        if a and a == b:
            out.append(("P0", "ROUTE_EDGE_SELF", f"线段 {eid} 两端是同一个节点", eid))
        if edge.get("oneWay") is not None and not isinstance(edge.get("oneWay"), bool):
            out.append(("P1", "ROUTE_EDGE_BAD_FLAG", f"线段 {eid} 的单向标记不是布尔", eid))
        key = f"{a}|{b}" if a < b else f"{b}|{a}"
        if key in pair_seen:
            out.append(("P1", "ROUTE_EDGE_DUP",
                        f"节点 {a} 与 {b} 之间有重复线段", eid))
        else:
            pair_seen[key] = eid
    return out


def _route_adjacency(doc: Dict[str, Any]) -> Dict[str, List[str]]:
    adj: Dict[str, List[str]] = {}
    for node in route_nodes_of(doc):
        adj.setdefault(_route_or_empty(node.get("id")), [])
    for edge in route_edges_of(doc):
        a = _route_or_empty(edge.get("a"))
        b = _route_or_empty(edge.get("b"))
        adj.setdefault(a, [])
        adj.setdefault(b, [])
        adj[a].append(b)
        if edge.get("oneWay") is not True:
            adj[b].append(a)
    return adj


def _route_reachable_from(adj: Dict[str, List[str]], start_id: str) -> set:
    seen = {start_id}
    queue = [start_id]
    while queue:
        current = queue.pop(0)
        for target in adj.get(current, []):
            if target in seen:
                continue
            seen.add(target)
            queue.append(target)
    return seen


def route_gate_problems(doc: Dict[str, Any]) -> List[Tuple[str, str, str, Any]]:
    """阶段 13 准出四条：有起点 / 有终点 / 起点能到终点 / 终点能被起点走到 / 节点不孤立。"""
    nodes = route_nodes_of(doc)
    edges = route_edges_of(doc)
    if not nodes:
        return [("P1", "ROUTE_EMPTY", "还没有路线节点", "")]
    out: List[Tuple[str, str, str, Any]] = []
    starts = [_route_or_empty(node.get("id")) for node in nodes if node.get("start") is True]
    ends = [_route_or_empty(node.get("id")) for node in nodes if node.get("end") is True]
    if not starts:
        out.append(("P1", "ROUTE_NO_START", "没有标记起点", ""))
    if not ends:
        out.append(("P1", "ROUTE_NO_END", "没有标记终点", ""))
    adj = _route_adjacency(doc)
    reach = {start: _route_reachable_from(adj, start) for start in starts}
    for start in starts:
        if any(end in reach[start] for end in ends):
            continue
        out.append(("P1", "ROUTE_START_BLOCKED", f"起点 {start} 走不到任何终点", start))
    for end in ends:
        if any(end in reach[start] for start in starts):
            continue
        out.append(("P1", "ROUTE_END_ORPHAN", f"终点 {end} 没有起点能走到", end))
    connected = set()
    for edge in edges:
        connected.add(_route_or_empty(edge.get("a")))
        connected.add(_route_or_empty(edge.get("b")))
    for node in nodes:
        nid = _route_or_empty(node.get("id"))
        if nid in connected:
            continue
        out.append(("P1", "ROUTE_NODE_ISOLATED", f"节点 {nid} 没有连任何线段", nid))
    return out


def route_emotion_gate(doc: Dict[str, Any]) -> Dict[str, bool]:
    """情绪词门槛：整关情绪词集合里同时有「紧张 / 压迫」和「放松」。"""
    labels = set()
    for node in route_nodes_of(doc):
        for emo in (node.get("emotion") if isinstance(node.get("emotion"), list) else []):
            if isinstance(emo, dict):
                label = _route_text(emo.get("label")).strip()
                if label:
                    labels.add(label)
    has_tense = any(word in labels for word in ROUTE_TENSE_WORDS)
    has_relax = any(word in labels for word in ROUTE_RELAX_WORDS)
    return {"hasTense": has_tense, "hasRelax": has_relax, "ok": has_tense and has_relax}


def validate(doc: Dict[str, Any], strict: bool = False) -> List[Issue]:
    """strict=True 时未注册的标记 kind 升回 P1（--strict 用）；其余规则码不受影响。"""
    doc = normalize(doc)
    issues: List[Issue] = []

    def add(level: str, code: str, message: str, ref_id: Any = "") -> None:
        issues.append(_issue(level, code, message, ref_id))

    # 1. schema
    if doc.get("schema") != SCHEMA:
        add("P0", "SCHEMA_MISMATCH", f"schema 应为 {SCHEMA}，实际为 {doc.get('schema')!r}")

    areas = doc.get("areas") or []
    nodes = (doc.get("flow") or {}).get("nodes") or []
    edges = (doc.get("flow") or {}).get("edges") or []
    shapes = (doc.get("birdseye") or {}).get("shapes") or []
    markers = (doc.get("birdseye") or {}).get("markers") or []
    regions = (doc.get("terrain") or {}).get("regions") or []
    resources = doc.get("resources") or []
    metrics = doc.get("metrics") or {}

    # 无区域关卡（areas 缺失或为空）是合法数据：不再报 NO_AREAS。
    area_map: Dict[str, Dict[str, Any]] = {}
    for area in areas:
        aid = area.get("id")
        if not aid:
            add("P0", "BAD_AREA_ID", "区域缺少 id")
            continue
        if aid in area_map:
            add("P0", "DUP_ID", f"区域 id 重复：{aid}", aid)
        area_map[aid] = area

    shape_map: Dict[str, Dict[str, Any]] = {}
    for shape in shapes:
        sid = shape.get("id")
        if sid:
            shape_map.setdefault(str(sid), shape)

    # 1.4 标记 / 怪物组（2026-12-28：遭遇战已整体取消）
    marker_map: Dict[str, Dict[str, Any]] = {}
    for marker in markers:
        if not isinstance(marker, dict):
            continue
        mid = marker.get("id")
        if isinstance(mid, str) and mid:
            marker_map.setdefault(mid, marker)
    encounter_map: Dict[str, Dict[str, Any]] = {}
    encounter_waves: Dict[str, set] = {}
    if doc.get("encounters"):
        add("P2", "ENCOUNTERS_REMOVED",
            "遭遇战已取消（2026-12-28）：旧 encounters 不参与校验、构建和显示，请清理")
    monster_group_map: Dict[str, Dict[str, Any]] = {}
    groups_raw = doc.get("monsterGroups")
    if groups_raw is not None:
        if not isinstance(groups_raw, list):
            add("P1", "MONSTER_GROUPS_BAD", "monsterGroups 应为数组")
        else:
            for entry in groups_raw:
                if not isinstance(entry, dict):
                    add("P1", "MONSTER_GROUPS_BAD", "monsterGroups 里有非对象元素")
                    continue
                gid = entry.get("id")
                if not isinstance(gid, str) or not gid.strip():
                    add("P1", "MONSTER_GROUP_BAD", "怪物组缺少 id")
                    continue
                gid = gid.strip()
                if gid in monster_group_map:
                    add("P1", "MONSTER_GROUP_DUP", f"怪物组 id 重复：{gid}", gid)
                    continue
                if entry.get("name") is not None and not isinstance(entry.get("name"), str):
                    add("P1", "MONSTER_GROUP_BAD", f"怪物组 {gid} 的 name 应为字符串", gid)
                tid = entry.get("triggerId")
                if tid is not None and (not isinstance(tid, str) or not tid.strip()):
                    add("P1", "MONSTER_GROUP_BAD", f"怪物组 {gid} 的 triggerId 应为非空字符串", gid)
                monster_group_map[gid] = entry
    designs_raw = doc.get("monsterDesigns")
    monster_design_map: Dict[str, Dict[str, Any]] = {}
    if designs_raw is not None:
        if not isinstance(designs_raw, list):
            add("P1", "MONSTER_DESIGNS_BAD", "monsterDesigns 应为数组")
        else:
            seen_design_names = set()
            for entry in designs_raw:
                if not isinstance(entry, dict):
                    add("P1", "MONSTER_DESIGNS_BAD", "monsterDesigns 里有非对象元素")
                    continue
                name = entry.get("name")
                if not isinstance(name, str) or not name.strip():
                    add("P1", "MONSTER_DESIGN_BAD", "怪物设计缺少 name")
                    continue
                name = name.strip()
                if name in seen_design_names:
                    add("P1", "MONSTER_DESIGN_DUP", f"怪物设计 name 重复：{name}")
                else:
                    monster_design_map[name] = entry
                seen_design_names.add(name)
                # 2026-12-31：怪物设计记录完整化（字段表见 references/data-model.md §3.6.3）
                tier = entry.get("tier")
                if tier in (None, ""):
                    add("P1", "MONSTER_DESIGN_BAD",
                        f"怪物设计 {name} 缺少 tier（应为 {ENCOUNTER_TIER_HINT}）")
                elif not isinstance(tier, str) or tier not in ENCOUNTER_TIERS:
                    add("P1", "MONSTER_DESIGN_BAD",
                        f"怪物设计 {name} 的 tier 未知：{tier!r}（应为 {ENCOUNTER_TIER_HINT}）")
                attack_type = entry.get("attackType")
                if attack_type in (None, ""):
                    add("P1", "MONSTER_DESIGN_BAD",
                        f"怪物设计 {name} 缺少 attackType（应为 {ENCOUNTER_ATTACK_TYPE_HINT}，近战 melee）")
                elif not isinstance(attack_type, str) or attack_type not in ENCOUNTER_ATTACK_TYPES:
                    add("P1", "MONSTER_DESIGN_BAD",
                        f"怪物设计 {name} 的 attackType 未知：{attack_type!r}（应为 {ENCOUNTER_ATTACK_TYPE_HINT}）")
                active_passive = entry.get("activePassive")
                if active_passive not in (None, "") and (
                        not isinstance(active_passive, str)
                        or active_passive not in ACTIVE_PASSIVE_VALUES):
                    add("P1", "MONSTER_DESIGN_BAD",
                        f"怪物设计 {name} 的 activePassive 应为 {ACTIVE_PASSIVE_HINT}，"
                        f"实际为 {active_passive!r}")
                body_size = entry.get("bodySize")
                if body_size not in (None, "") and (
                        not isinstance(body_size, str) or body_size not in BODY_SIZE_HEIGHTS):
                    add("P1", "MONSTER_DESIGN_BAD",
                        f"怪物设计 {name} 的 bodySize 未知：{body_size!r}（应为 {BODY_SIZE_HINT}）")
                move_mode = entry.get("moveMode")
                if move_mode not in (None, "") and (
                        not isinstance(move_mode, str) or move_mode not in MONSTER_MOVE_MODES):
                    add("P1", "MONSTER_DESIGN_BAD",
                        f"怪物设计 {name} 的 moveMode 未知：{move_mode!r}（应为 {MONSTER_MOVE_MODE_HINT}）")
                duties = entry.get("duties")
                design_duties: List[str] = []
                if duties is not None:
                    if not isinstance(duties, list):
                        add("P1", "MONSTER_DESIGN_BAD",
                            f"怪物设计 {name} 的 duties 应为数组（值域 {MONSTER_DUTY_HINT}）")
                    else:
                        seen_duties = set()
                        for duty in duties:
                            if not isinstance(duty, str) or duty not in MONSTER_DUTIES:
                                add("P1", "MONSTER_DESIGN_BAD",
                                    f"怪物设计 {name} 的 duties 含未知职能：{duty!r}（应为 {MONSTER_DUTY_HINT}）")
                                continue
                            if duty in seen_duties:
                                add("P1", "MONSTER_DESIGN_BAD",
                                    f"怪物设计 {name} 的 duties 重复：{duty!r}")
                            seen_duties.add(duty)
                            design_duties.append(duty)
                if "ability_lock" in design_duties:
                    lock_note = entry.get("abilityLockNote")
                    if not isinstance(lock_note, str) or not lock_note.strip():
                        add("P1", "MONSTER_DESIGN_BAD",
                            f"怪物设计 {name} 的 duties 含 ability_lock，必须写 abilityLockNote（能力锁说明）")
                for ref_key in ("image", "modelRef", "animRef"):
                    if (ref_key in entry and entry.get(ref_key) is not None
                            and not isinstance(entry.get(ref_key), str)):
                        add("P1", "MONSTER_DESIGN_BAD",
                            f"怪物设计 {name} 的 {ref_key} 应为字符串，实际为 {entry.get(ref_key)!r}")
    # 2026-12-28：出现方式候选清单（可选；缺 = 未初始化，[] = 用户删空）
    options_raw = doc.get("summonMethodOptions")
    if options_raw is not None:
        if not isinstance(options_raw, list):
            add("P1", "SUMMON_METHOD_OPTIONS_BAD", "summonMethodOptions 应为数组")
        else:
            seen_method_options = set()
            for entry in options_raw:
                if not isinstance(entry, str) or not entry.strip():
                    add("P1", "SUMMON_METHOD_OPTION_BAD",
                        "出现方式候选项应为非空字符串")
                    continue
                text = entry.strip()
                if text != entry:
                    add("P1", "SUMMON_METHOD_OPTION_BAD",
                        f"出现方式候选项首尾不能有空白：{entry!r}")
                if text in seen_method_options:
                    add("P1", "SUMMON_METHOD_OPTION_DUP",
                        f"出现方式候选项重复：{text}")
                seen_method_options.add(text)

    # 1.5 逐区白盒工具参数：id / type / 区域 / 各类型必填量；host 指向真实工具。
    tools_raw = (doc.get("birdseye") or {}).get("tools") or []
    tool_map: Dict[str, Dict[str, Any]] = {}
    if tools_raw:
        if not isinstance(tools_raw, list):
            add("P1", "TOOL_BAD", "birdseye.tools 应为数组")
        else:
            for tool in tools_raw:
                if not isinstance(tool, dict):
                    add("P1", "TOOL_BAD", "birdseye.tools 里有非对象元素")
                    continue
                tid = tool.get("id")
                if not isinstance(tid, str) or not tid.strip():
                    add("P1", "TOOL_BAD", "工具缺少 id")
                    continue
                if tid in tool_map:
                    add("P1", "TOOL_BAD", f"工具 id 重复：{tid}", tid)
                    continue
                ttype = tool.get("type")
                if ttype not in TOOL_TYPES and ttype != MOUNTAIN_TOOL_TYPE:
                    add("P1", "TOOL_BAD", f"工具 {tid} 的 type 未知：{ttype!r}", tid)
                    continue
                aid = tool.get("areaId")
                if not _is_blank_area_ref(aid) and (not isinstance(aid, str) or aid not in area_map):
                    add("P1", "TOOL_BAD", f"工具 {tid} 引用了不存在的区域 {aid!r}", tid)
                tool_map[tid] = tool

            def bad(tid: str, message: str) -> None:
                add("P1", "TOOL_BAD", f"工具 {tid} {message}", tid)

            def host_bad(tid: str, tool: Dict[str, Any], required: bool = False,
                         require_seg: bool = False) -> None:
                """宿主校验（门窗 / 窄檐共用）：host = {tool, side, seg}，req2 §9.3.4。"""
                host = tool.get("host")
                if host is None:
                    if required:
                        bad(tid, "的 host 必填（应挂到房间 / 通道 / 墙的某个墙段上）")
                    return
                if not isinstance(host, dict):
                    bad(tid, "的 host 应为 {tool, side, seg} 或 null")
                    return
                host_id = host.get("tool")
                host_tool = tool_map.get(str(host_id)) if host_id is not None else None
                if not host_tool or host_tool.get("type") not in TOOL_HOST_TYPES:
                    bad(tid, f"的 host.tool 不指向房间 / 通道 / 墙：{host_id!r}")
                if not isinstance(host.get("side"), str) or not str(host.get("side")).strip():
                    bad(tid, "的 host.side 应为非空字符串")
                seg = host.get("seg")
                if seg is None:
                    if require_seg:
                        bad(tid, "的 host.seg 应为 ≥0 的整数")
                elif isinstance(seg, bool) or not isinstance(seg, int) or seg < 0:
                    bad(tid, "的 host.seg 应为 ≥0 的整数")

            def decor_host_bad(tid: str, tool: Dict[str, Any], extra_host_types=()) -> None:
                """装饰挂载（2026-12-12）：host 可以为 null（自由摆放）；
                有值就只指向能挂载的构件（房间类型 / 通道 / 桥 / 断桥 / 窄檐），不需要 side / seg。"""
                host = tool.get("host")
                if host is None:
                    return
                if not isinstance(host, dict):
                    bad(tid, "的 host 应为 {tool} 或 null（装饰挂载）")
                    return
                host_id = host.get("tool")
                host_tool = tool_map.get(str(host_id)) if host_id is not None else None
                allowed_hosts = set(DECOR_HOST_TYPES) | set(extra_host_types)
                if not host_tool or host_tool.get("type") not in allowed_hosts:
                    bad(tid, f"的 host.tool 不指向可挂载构件（房间类型 / 通道 / 桥 / 断桥 / 窄檐）：{host_id!r}")

            def span_link_bad(tid: str, tool: Dict[str, Any]) -> None:
                """端点联通（2026-12-13，通道 / 桥 / 断桥通用）：
                endAutoAlign 可选，[起点, 终点] 两个布尔；endAnchor 可选，[起点, 终点]，
                每项是 {tool, u, v} 或 null —— tool 只指向房间类型（房间 / 自定义房间 / 平台 / 自定义平台）。"""
                if "endAutoAlign" in tool:
                    align = tool.get("endAutoAlign")
                    if not (isinstance(align, list) and len(align) == 2
                            and all(isinstance(v, bool) for v in align)):
                        bad(tid, f"的 {tool.get('type')}.endAutoAlign 应为恰好两个布尔值 [起点, 终点]")
                if "endAnchor" not in tool:
                    return
                anchors = tool.get("endAnchor")
                if not (isinstance(anchors, list) and len(anchors) == 2):
                    bad(tid, "的 endAnchor 应为恰好两个元素 [起点, 终点]（元素可以是 null）")
                    return
                for index, anchor in enumerate(anchors):
                    if anchor is None:
                        continue
                    if not isinstance(anchor, dict):
                        bad(tid, f"的 endAnchor[{index}] 应为 {{tool, u, v}} 或 null")
                        continue
                    host_id = anchor.get("tool")
                    host_tool = tool_map.get(str(host_id)) if host_id is not None else None
                    if not host_tool or host_tool.get("type") not in END_LINK_HOST_TYPES:
                        bad(tid, f"的 endAnchor[{index}].tool 不指向房间 / 平台：{host_id!r}")
                    if not _is_finite_number(anchor.get("u")) or not _is_finite_number(anchor.get("v")):
                        bad(tid, f"的 endAnchor[{index}] 的 u / v 应为有限数")

            for tid, tool in tool_map.items():
                ttype = tool.get("type")
                if "localAdjustments" in tool:
                    la_list = tool.get("localAdjustments")
                    if ttype not in ("room", "polyroom", "platform", "polyplatform"):
                        bad(tid, "的 localAdjustments 只用于房间类型构件")
                    elif not isinstance(la_list, list):
                        bad(tid, "的 localAdjustments 应为数组")
                    else:
                        seen_la = set()
                        for i, la in enumerate(la_list):
                            where = "localAdjustments[%d]" % i
                            if not isinstance(la, dict):
                                bad(tid, f"的 {where} 应为对象")
                                continue
                            lid = la.get("id")
                            if not isinstance(lid, str) or not lid.strip():
                                bad(tid, f"的 {where}.id 应为非空字符串")
                            elif lid in seen_la:
                                bad(tid, f"的 localAdjustments id 重复：{lid!r}")
                            else:
                                seen_la.add(lid)
                            rect = la.get("rect")
                            if not (isinstance(rect, list) and len(rect) == 4
                                    and all(_is_finite_number(v) for v in rect)
                                    and _num(rect[0]) < _num(rect[1])
                                    and _num(rect[2]) < _num(rect[3])):
                                bad(tid, f"的 {where}.rect 应为 [x0,x1,y0,y1] 且 min<max")
                            if la.get("edge") not in ("w", "e", "s", "n"):
                                bad(tid, f"的 {where}.edge 应为 w / e / s / n")
                            if not _is_finite_number(la.get("angle")):
                                bad(tid, f"的 {where}.angle 应为有限数")
                            off = la.get("offset")
                            if not (isinstance(off, list) and len(off) == 3
                                    and all(_is_finite_number(v) for v in off)):
                                bad(tid, f"的 {where}.offset 应为三个有限数 [dx,dy,dz]")
                if ttype == "room":
                    fp = tool.get("footprint")
                    if not (isinstance(fp, list) and len(fp) == 4
                            and all(_is_finite_number(v) for v in fp)
                            and fp[0] < fp[1] and fp[2] < fp[3]):
                        bad(tid, "的 room.footprint 应为 [x0,x1,y0,y1] 且 min<max")
                    for key in ("wallHeight", "wallThickness", "floorThickness"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                elif ttype == "corridor":
                    path = tool.get("path")
                    ok_path = (isinstance(path, list) and len(path) >= 2
                               and all(isinstance(p, (list, tuple)) and len(p) >= 2
                                       and _is_finite_number(p[0]) and _is_finite_number(p[1]) for p in path))
                    if not ok_path:
                        bad(tid, "的 corridor.path 应为至少两个 [x,y] 点")
                    for key in ("width", "wallHeight", "wallThickness", "floorThickness"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    # 端点联通（原 TASK-037 的 endAutoAlign + 2026-12-13 的 endAnchor）。
                    span_link_bad(tid, tool)
                elif ttype == "polyroom":
                    polygon = tool.get("polygon")
                    ok_polygon = (isinstance(polygon, list) and len(polygon) >= 3
                                  and all(isinstance(p, (list, tuple)) and len(p) == 2
                                          and _is_finite_number(p[0]) and _is_finite_number(p[1])
                                          for p in polygon))
                    if not ok_polygon:
                        bad(tid, "的 polyroom.polygon 应为至少 3 个 [x,y] 点（任意角度都行，首尾不重复）")
                    else:
                        pts = [(float(p[0]), float(p[1])) for p in polygon]
                        # 2026-12-11：自定义房间改成任意角度多边形（斜边合法），不再要求水平 / 垂直。
                        if _polygon_self_intersects(pts):
                            bad(tid, "的 polyroom.polygon 不能自交")
                        elif abs(_polygon_area(pts)) < 1e-6:
                            bad(tid, "的 polyroom.polygon 面积不能是 0")
                    for key in ("wallHeight", "wallThickness", "floorThickness"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                elif ttype == "wall":
                    line = tool.get("line")
                    if not (isinstance(line, list) and len(line) == 4
                            and all(_is_finite_number(v) for v in line)):
                        bad(tid, "的 wall.line 应为 [x0,y0,x1,y1]")
                    if tool.get("axis") not in ("x", "y"):
                        bad(tid, "的 wall.axis 应为 x / y")
                    for key in ("thickness", "height"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    decor_host_bad(tid, tool)
                elif ttype == "railing":
                    # 独立栏杆装饰（2026-12-15）：与墙同一条线骨架，材料化为 kind=railing 的件。
                    line = tool.get("line")
                    if not (isinstance(line, list) and len(line) == 4
                            and all(_is_finite_number(v) for v in line)):
                        bad(tid, "的 railing.line 应为 [x0,y0,x1,y1]")
                    if tool.get("axis") not in ("x", "y"):
                        bad(tid, "的 railing.axis 应为 x / y")
                    for key in ("thickness", "height"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    if not _is_finite_number(tool.get("z")):
                        bad(tid, "的 z 应为有限数")
                    decor_host_bad(tid, tool)
                elif ttype == "platform":
                    # 矩形平台（2026-12-12）= 没有墙的房间：只有地面 + 板厚。
                    fp = tool.get("footprint")
                    if not (isinstance(fp, list) and len(fp) == 4
                            and all(_is_finite_number(v) for v in fp)
                            and fp[0] < fp[1] and fp[2] < fp[3]):
                        bad(tid, "的 platform.footprint 应为 [x0,x1,y0,y1] 且 min<max")
                    if not _is_finite_number(tool.get("floorThickness")) or _num(tool.get("floorThickness")) <= 0:
                        bad(tid, "的 floorThickness 应为正数")
                    if not _is_finite_number(tool.get("z")):
                        bad(tid, "的 z 应为有限数（地面顶面标高）")
                elif ttype == "polyplatform":
                    polygon = tool.get("polygon")
                    ok_polygon = (isinstance(polygon, list) and len(polygon) >= 3
                                  and all(isinstance(p, (list, tuple)) and len(p) == 2
                                          and _is_finite_number(p[0]) and _is_finite_number(p[1])
                                          for p in polygon))
                    if not ok_polygon:
                        bad(tid, "的 polyplatform.polygon 应为至少 3 个 [x,y] 点（首尾不重复）")
                    else:
                        pts = [(float(p[0]), float(p[1])) for p in polygon]
                        if _polygon_self_intersects(pts):
                            bad(tid, "的 polyplatform.polygon 不能自交")
                        elif abs(_polygon_area(pts)) < 1e-6:
                            bad(tid, "的 polyplatform.polygon 面积不能是 0")
                    if not _is_finite_number(tool.get("floorThickness")) or _num(tool.get("floorThickness")) <= 0:
                        bad(tid, "的 floorThickness 应为正数")
                    if not _is_finite_number(tool.get("z")):
                        bad(tid, "的 z 应为有限数（地面顶面标高）")
                elif ttype == "door":
                    for key in ("width", "height"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    host = tool.get("host")
                    if host is not None:
                        if not isinstance(host, dict):
                            bad(tid, "的 host 应为 {tool, side, seg} 或 null")
                        else:
                            host_id = host.get("tool")
                            host_tool = tool_map.get(str(host_id)) if host_id is not None else None
                            if not host_tool or host_tool.get("type") not in TOOL_HOST_TYPES:
                                bad(tid, f"的 host.tool 不指向房间 / 通道 / 墙：{host_id!r}")
                            if not isinstance(host.get("side"), str) or not str(host.get("side")).strip():
                                bad(tid, "的 host.side 应为非空字符串")
                            t = tool.get("t")
                            if t is not None and (not _is_finite_number(t) or not 0 <= _num(t) <= 1):
                                bad(tid, "的 t 应在 0–1")
                elif ttype == "mechdoor":
                    # 可交互门（2026-12-31 批次②a）：挂墙按门宽 / 门高开洞（不物化门板），
                    # 洞的位置放一处绑「机关_门01」的机关落点；width / height 是落点 params 派生的缓存（米）。
                    for key in ("width", "height"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    host = tool.get("host")
                    if host is not None:
                        if not isinstance(host, dict):
                            bad(tid, "的 host 应为 {tool, side, seg} 或 null")
                        else:
                            host_id = host.get("tool")
                            host_tool = tool_map.get(str(host_id)) if host_id is not None else None
                            if not host_tool or host_tool.get("type") not in TOOL_HOST_TYPES:
                                bad(tid, f"的 host.tool 不指向房间 / 通道 / 墙：{host_id!r}")
                            if not isinstance(host.get("side"), str) or not str(host.get("side")).strip():
                                bad(tid, "的 host.side 应为非空字符串")
                            t = tool.get("t")
                            if t is not None and (not _is_finite_number(t) or not 0 <= _num(t) <= 1):
                                bad(tid, "的 t 应在 0–1")
                    if "sizeOverride" in tool and not isinstance(tool.get("sizeOverride"), bool):
                        bad(tid, "的 sizeOverride 应为布尔值")
                    if tool.get("placementId") is not None and not isinstance(tool.get("placementId"), str):
                        bad(tid, "的 placementId 应为字符串")
                elif ttype == "cylinder":
                    center = tool.get("center")
                    if not (isinstance(center, list) and len(center) == 2
                            and all(_is_finite_number(v) for v in center)):
                        bad(tid, "的 cylinder.center 应为 [x,y]")
                    for key in ("radius", "height"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    decor_host_bad(tid, tool)
                elif ttype == "ledge":
                    # 窄檐（D1：必须挂墙；D4：算可走）——参数骨架 §9.3.3
                    # t 在 host 里（host.t，沿宿主墙 0–1），不是顶层字段。
                    host_bad(tid, tool, required=True, require_seg=True)
                    host = tool.get("host")
                    t = host.get("t") if isinstance(host, dict) else None
                    if not _is_finite_number(t) or not 0 <= _num(t) <= 1:
                        bad(tid, "的 host.t 应在 0–1")
                    out = tool.get("out")
                    if isinstance(out, bool) or out not in (1, -1):
                        bad(tid, "的 out 应为 +1 或 -1（沿宿主墙法向挑出）")
                    for key in ("width", "depth"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    if not _is_finite_number(tool.get("height")) or _num(tool.get("height")) < 0:
                        bad(tid, "的 height 应 ≥ 0（距地高）")
                    if not _is_finite_number(tool.get("z")):
                        bad(tid, "的 z 应为有限数（= 宿主地面标高）")
                    thickness = tool.get("thickness")
                    if thickness is not None and (not _is_finite_number(thickness)
                                                  or _num(thickness) <= 0):
                        bad(tid, "的 thickness 应为正数")
                elif ttype in ("bridge", "brokenbridge"):
                    # 桥 / 断桥（D6：端头撞墙自动开洞，口径同通道）——参数骨架 §9.3.3
                    path = tool.get("path")
                    ok_path = (isinstance(path, list) and len(path) >= 2
                               and all(isinstance(p, (list, tuple)) and len(p) in (2, 3)
                                       and all(_is_finite_number(v) for v in p)
                                       for p in path))
                    if not ok_path:
                        bad(tid, f"的 {ttype}.path 应为至少两个 [x,y] 或 [x,y,z] 点")
                    for key in ("width", "floorThickness"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    wall_thickness = tool.get("wallThickness")
                    if wall_thickness is not None and (not _is_finite_number(wall_thickness)
                                                       or _num(wall_thickness) < 0):
                        bad(tid, "的 wallThickness 应 ≥ 0（0 = 无侧墙）")
                    if "railing" in tool and not isinstance(tool.get("railing"), bool):
                        bad(tid, "的 railing 应为布尔值")
                    arch = tool.get("archHeight")
                    if arch is not None and (not _is_finite_number(arch) or _num(arch) < 0):
                        bad(tid, "的 archHeight 应 ≥ 0（0 = 直桥，> 0 = 拱高米数）")
                    if not _is_finite_number(tool.get("z")):
                        bad(tid, "的 z 应为有限数")
                    span_link_bad(tid, tool)
                elif ttype == "porch":
                    # 门廊（D2 = B：开口 + 顶板 + 两侧柱）——参数骨架 §9.3.3
                    for key in ("width", "height"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    for key in ("canopyDepth", "canopyThickness", "postSize"):
                        value = tool.get(key)
                        if value is not None and (not _is_finite_number(value) or _num(value) <= 0):
                            bad(tid, f"的 {key} 应为正数")
                    host_bad(tid, tool)
                    t = tool.get("t")
                    if t is not None and (not _is_finite_number(t) or not 0 <= _num(t) <= 1):
                        bad(tid, "的 t 应在 0–1")
                elif ttype == "window":
                    # 窗户（D5：切洞 [z+sill, z+sill+height]，保留窗台段与过梁段）——§9.3.3
                    if not _is_finite_number(tool.get("width")) or _num(tool.get("width")) <= 0:
                        bad(tid, "的 width 应为正数")
                    if not _is_finite_number(tool.get("sill")) or _num(tool.get("sill")) < 0:
                        bad(tid, "的 sill 应 ≥ 0（窗台高）")
                    if not _is_finite_number(tool.get("height")) or _num(tool.get("height")) <= 0:
                        bad(tid, "的 height 应为正数")
                    for key in ("sillDepth", "sillThickness"):
                        value = tool.get(key)
                        if value is not None and (not _is_finite_number(value) or _num(value) <= 0):
                            bad(tid, f"的 {key} 应为正数")
                    host_bad(tid, tool)
                    t = tool.get("t")
                    if t is not None and (not _is_finite_number(t) or not 0 <= _num(t) <= 1):
                        bad(tid, "的 t 应在 0–1")
                elif ttype == "cone":
                    # 圆锥（装饰体块）——§9.3.3
                    center = tool.get("center")
                    if not (isinstance(center, list) and len(center) == 2
                            and all(_is_finite_number(v) for v in center)):
                        bad(tid, "的 cone.center 应为 [x,y]")
                    for key in ("radius", "height"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    if "z" in tool and not _is_finite_number(tool.get("z")):
                        bad(tid, "的 z 应为有限数")
                    decor_host_bad(tid, tool)
                elif ttype == "cube":
                    # 立方体（装饰体块）——§9.3.3
                    fp = tool.get("footprint")
                    if not (isinstance(fp, list) and len(fp) == 4
                            and all(_is_finite_number(v) for v in fp)
                            and fp[0] < fp[1] and fp[2] < fp[3]):
                        bad(tid, "的 cube.footprint 应为 [x0,x1,y0,y1] 且 min<max")
                    if not _is_finite_number(tool.get("height")) or _num(tool.get("height")) <= 0:
                        bad(tid, "的 height 应为正数")
                    if "z" in tool and not _is_finite_number(tool.get("z")):
                        bad(tid, "的 z 应为有限数")
                    decor_host_bad(tid, tool)
                elif ttype == "stair":
                    # 上一版（2026-12-16）的矩形 stair：工作台载入时 migrateLegacyStairs 会迁成两点路径；
                    # 磁盘上尚未保存的旧记录这里仍按旧的 footprint / height 口径放行。
                    if "path" not in tool and isinstance(tool.get("footprint"), list):
                        fp = tool.get("footprint")
                        if not (len(fp) == 4 and all(_is_finite_number(v) for v in fp)
                                and fp[0] < fp[1] and fp[2] < fp[3]):
                            bad(tid, "的旧版 stair.footprint 应为 [x0,x1,y0,y1] 且 min<max")
                        for key in ("width", "depth", "height"):
                            if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                                bad(tid, f"的旧版 stair.{key} 应为正数")
                        if "z" in tool and not _is_finite_number(tool.get("z")):
                            bad(tid, "的 z 应为有限数")
                        decor_host_bad(tid, tool)
                    else:
                        # 楼梯（2026-12-17；当晚连续多段）：path 至少 2 个点，转角只支持 90° / 180°；
                        # 多段时只能直线段（圆弧只用于单段两点）。
                        path = tool.get("path")
                        ok_path = (isinstance(path, list) and len(path) >= 2
                                   and all(isinstance(p, (list, tuple)) and len(p) >= 2
                                           and _is_finite_number(p[0]) and _is_finite_number(p[1]) for p in path))
                        if not ok_path:
                            bad(tid, "的 stair.path 应为至少两个 [x,y] 点（起点 → 拐点 → … → 终点）")
                        else:
                            pts = [(_num(p[0]), _num(p[1])) for p in path]
                            if any(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) < 1e-6
                                   for i in range(len(pts) - 1)):
                                bad(tid, "的 stair 相邻两个路径点不能重合")
                            bad_turn = False
                            for i in range(1, len(pts) - 1):
                                ax, ay = pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]
                                bx, by = pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]
                                la, lb = math.hypot(ax, ay), math.hypot(bx, by)
                                if la < 1e-9 or lb < 1e-9:
                                    continue
                                deg = math.degrees(math.acos(max(-1.0, min(1.0, (ax * bx + ay * by) / (la * lb)))))
                                # 0 = 同向直行（中间点等于把一段梯拆成两截，合法）；90 / 180 = 支持的两个转向。
                                if deg < 0.75 or abs(deg - 90) < 0.75 or abs(deg - 180) < 0.75:
                                    continue
                                bad_turn = True
                            if bad_turn:
                                bad(tid, "的 stair 转向只支持 90° 或 180°（直线段之间；同向直行也可以）")
                            if len(pts) > 2 and tool.get("mode") == "arc":
                                bad(tid, "的多段 stair 只支持直线段（圆弧只用于单段两点）")
                        for key in ("width", "stepHeight", "stepRun"):
                            if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                                bad(tid, f"的 {key} 应为正数（梯段宽 / 单级高 / 单级步长）")
                        if "riseTarget" in tool and (not _is_finite_number(tool.get("riseTarget"))
                                                     or _num(tool.get("riseTarget")) <= 0):
                            bad(tid, "的 riseTarget 应为正数（3D 终点对高的总升高，米）")
                        if "mode" in tool and tool.get("mode") not in ("straight", "arc"):
                            bad(tid, "的 mode 应为 straight（直线）/ arc（圆弧）")
                        if "curveAngle" in tool and (not _is_finite_number(tool.get("curveAngle"))
                                                     or not 5 <= _num(tool.get("curveAngle")) <= 180):
                            bad(tid, "的 curveAngle 应在 5–180 度")
                        if "curveSide" in tool and tool.get("curveSide") not in ("left", "right"):
                            bad(tid, "的 curveSide 应为 left / right")
                        if "z" in tool and not _is_finite_number(tool.get("z")):
                            bad(tid, "的 z 应为有限数")
                        decor_host_bad(tid, tool)
                elif ttype == "deck":
                    # 平台（装饰里新增，2026-12-16）：可走台板；顶面 = z + height，板厚向下；物化成 kind=platform。
                    fp = tool.get("footprint")
                    if not (isinstance(fp, list) and len(fp) == 4
                            and all(_is_finite_number(v) for v in fp)
                            and fp[0] < fp[1] and fp[2] < fp[3]):
                        bad(tid, "的 deck.footprint 应为 [x0,x1,y0,y1] 且 min<max")
                    for key in ("height", "thickness"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 {key} 应为正数")
                    if (_is_finite_number(tool.get("height")) and _is_finite_number(tool.get("thickness"))
                            and _num(tool.get("thickness")) > _num(tool.get("height")) + 1e-9):
                        bad(tid, "的 thickness 不应大于 height（板厚超过距地高）")
                    if "z" in tool and not _is_finite_number(tool.get("z")):
                        bad(tid, "的 z 应为有限数")
                    if "yaw" in tool and not _is_finite_number(tool.get("yaw")):
                        bad(tid, "的 yaw 应为有限数")
                    if "base" in tool and tool.get("base") not in ("posts", "fill"):
                        bad(tid, "的 base 应为 posts（立柱）/ fill（填充）")
                    decor_host_bad(tid, tool)
                elif ttype == "cut":
                    # 剔除（2026-12-16；2026-12-17 加地板剔除）：center = [x,y,z]，
                    # width / height 为正数；plane 缺省 = wall（墙面竖向矩形），
                    # floor = 地板上的水平矩形（center[2] 记地板顶面标高，宿主可指向装饰·平台 deck）。
                    # host 绑定被剔构件所属的宿主（可为 null）。
                    center = tool.get("center")
                    if not (isinstance(center, list) and len(center) == 3
                            and all(_is_finite_number(v) for v in center)):
                        bad(tid, "的 cut.center 应为 [x,y,z]（矩形中心）")
                    for key in ("width", "height"):
                        if not _is_finite_number(tool.get(key)) or _num(tool.get(key)) <= 0:
                            bad(tid, f"的 cut.{key} 应为正数")
                    if "yaw" in tool and not _is_finite_number(tool.get("yaw")):
                        bad(tid, "的 cut.yaw 应为有限数")
                    plane = tool.get("plane", "wall")
                    if plane not in ("wall", "floor"):
                        bad(tid, "的 cut.plane 只有 wall（墙面）/ floor（地板）")
                    # 山体缺口（3b-3b）：host 指向山体也放行 —— 山体剔除不带 plane 字段（默认 wall 口径），
                    # 所以 wall / floor 两处 extra_host_types 都加 mountain；只对 cut 生效，其它工具的 host 规则不动。
                    cut_extra_hosts = {"deck", MOUNTAIN_TOOL_TYPE} if plane == "floor" else {MOUNTAIN_TOOL_TYPE}
                    decor_host_bad(tid, tool, cut_extra_hosts)
                elif ttype == MOUNTAIN_TOOL_TYPE:
                    # 山体工具（3b 重做）：polygon + z + height + landform + canyonGap + rocks + seed / seeds + finalized；
                    # 旧字段 slope / source 已退役（老数据由工作台迁移清掉）。source 仍兼容老数据：
                    # 缺字段 = manual，未知值报 TERRAIN_SOURCE_UNKNOWN（§6-6，保留，不新增校验码）。
                    source = tool.get("source")
                    if source is not None and source not in TERRAIN_SOURCES:
                        add("P1", "TERRAIN_SOURCE_UNKNOWN",
                            f"山体工具 {tid} 的 source 未知：{source!r}（应为 manual/auto）", tid)

                # 墙体显示 / 隐藏（2026-12）：隐藏的墙不物化，构建包 / UE 里也没有它。
                # 只认 room / polyroom / corridor；键必须指向这个工具确实存在的墙段。
                # wall 只在老数据里放行（2026-12-13 起不再支持隐藏，新数据不应出现）。
                if "hiddenWalls" in tool:
                    hidden = tool.get("hiddenWalls")
                    if ttype not in HIDDEN_WALL_TYPES:
                        bad(tid, f"的 hiddenWalls 只用于房间 / 自定义房间 / 通道（{ttype} 不支持）")
                    elif not isinstance(hidden, list):
                        bad(tid, "的 hiddenWalls 应为墙段键数组（如 n:0 / in:2 / left:1 / main:0）")
                    else:
                        if ttype == "room":
                            allowed_hidden = {f"{side}:0" for side in ("n", "e", "s", "w")}
                        elif ttype == "wall":
                            allowed_hidden = {"main:0"}
                        elif ttype == "corridor":
                            path = tool.get("path")
                            count = max(0, len(path) - 1) if isinstance(path, list) else 0
                            allowed_hidden = {f"{side}:{index}" for side in ("left", "right")
                                              for index in range(count)}
                        else:
                            polygon = tool.get("polygon")
                            count = len(polygon) if isinstance(polygon, list) else 0
                            allowed_hidden = {f"in:{index}" for index in range(count)}
                        seen_hidden = set()
                        for key in hidden:
                            if not isinstance(key, str) or not HIDDEN_WALL_KEY_RE.match(key):
                                bad(tid, f"的 hiddenWalls 里有非法墙段键：{key!r}（应形如 n:0 / in:2 / left:1 / main:0）")
                                continue
                            if key in seen_hidden:
                                bad(tid, f"的 hiddenWalls 重复：{key}")
                                continue
                            seen_hidden.add(key)
                            if key not in allowed_hidden:
                                bad(tid, f"的 hiddenWalls 引用了不存在的墙段：{key}")

                # 单面墙替换为栏杆（2026-12-15）：所有带墙的工具（room / polyroom / corridor / wall）
                # 都可用 railingWalls 记下哪几段换成了栏杆；键口径与 hiddenWalls 完全一致。
                if "railingWalls" in tool:
                    railed = tool.get("railingWalls")
                    if ttype not in WALL_RAIL_TYPES:
                        bad(tid, f"的 railingWalls 只用于房间 / 自定义房间 / 通道 / 墙（{ttype} 不支持）")
                    elif not isinstance(railed, list):
                        bad(tid, "的 railingWalls 应为墙段键数组（如 n:0 / in:2 / left:1 / main:0）")
                    else:
                        if ttype == "room":
                            allowed_railed = {f"{side}:0" for side in ("n", "e", "s", "w")}
                        elif ttype == "wall":
                            allowed_railed = {"main:0"}
                        elif ttype == "corridor":
                            path = tool.get("path")
                            count = max(0, len(path) - 1) if isinstance(path, list) else 0
                            allowed_railed = {f"{side}:{index}" for side in ("left", "right")
                                              for index in range(count)}
                        else:
                            polygon = tool.get("polygon")
                            count = len(polygon) if isinstance(polygon, list) else 0
                            allowed_railed = {f"in:{index}" for index in range(count)}
                        seen_railed = set()
                        for key in railed:
                            if not isinstance(key, str) or not HIDDEN_WALL_KEY_RE.match(key):
                                bad(tid, f"的 railingWalls 里有非法墙段键：{key!r}（应形如 n:0 / in:2 / left:1 / main:0）")
                                continue
                            if key in seen_railed:
                                bad(tid, f"的 railingWalls 重复：{key}")
                                continue
                            seen_railed.add(key)
                            if key not in allowed_railed:
                                bad(tid, f"的 railingWalls 引用了不存在的墙段：{key}")

                # 显示天花板（2026-12-23）：只影响工作台 3D 预览的 per-room 开关；默认关闭。
                # 不进构建包（导出仍按每个房间生成），存 true / false；关 = 删字段。
                if "showCeiling" in tool:
                    show_ceiling = tool.get("showCeiling")
                    if ttype not in ("room", "polyroom"):
                        bad(tid, "的 showCeiling 只用于房间 / 自定义房间")
                    elif not isinstance(show_ceiling, bool):
                        bad(tid, "的 showCeiling 应为 true / false")

    # 2. id 重复
    for label, items in (("flow.nodes", nodes), ("birdseye.shapes", shapes), ("birdseye.markers", markers)):
        seen = set()
        for item in items:
            iid = item.get("id")
            if not iid:
                add("P0", "BAD_ID", f"{label} 中有元素缺少 id")
                continue
            if iid in seen:
                add("P0", "DUP_ID", f"{label} 中 id 重复：{iid}", iid)
            seen.add(iid)

    # 2.5 用户编组（PLAN §10.3.5）：只影响工作台里的选中 / 拖动 / 删除，不进构建包、不进 UE。
    #     与工具物化出来的 shapes[].group 是两件事：这里存的是「单位」引用 {type, id}。
    groups_raw = (doc.get("birdseye") or {}).get("groups")
    if groups_raw is not None:
        if not isinstance(groups_raw, list):
            add("P1", "GROUP_BAD", "birdseye.groups 应为数组")
        else:
            marker_ids = {str(m.get("id")) for m in markers if isinstance(m, dict) and m.get("id")}
            seen_groups: set = set()
            member_owner: Dict[str, str] = {}
            for group in groups_raw:
                if not isinstance(group, dict):
                    add("P1", "GROUP_BAD", "birdseye.groups 里有非对象元素")
                    continue
                gid = group.get("id")
                if not isinstance(gid, str) or not gid.strip():
                    add("P1", "GROUP_BAD", "编组缺少 id")
                    continue
                if gid in seen_groups:
                    add("P1", "GROUP_BAD", f"编组 id 重复：{gid}", gid)
                    continue
                seen_groups.add(gid)
                name = group.get("name")
                if not isinstance(name, str) or not name.strip():
                    add("P1", "GROUP_BAD", f"编组 {gid} 缺少名字", gid)
                members = group.get("members")
                if not isinstance(members, list) or not members:
                    add("P1", "GROUP_BAD", f"编组 {gid} 没有成员", gid)
                    continue
                for member in members:
                    if not isinstance(member, dict):
                        add("P1", "GROUP_BAD", f"编组 {gid} 的成员应为对象 {{type, id}}", gid)
                        continue
                    mtype = member.get("type")
                    mid = member.get("id")
                    if mtype not in ("group", "shape", "marker") or not isinstance(mid, str) or not mid:
                        add("P1", "GROUP_BAD", f"编组 {gid} 的成员引用非法：{member!r}", gid)
                        continue
                    key = f"{mtype}:{mid}"
                    if key in member_owner:
                        add("P1", "GROUP_BAD",
                            f"编组 {gid} 的成员 {key} 已经在 {member_owner[key]} 里（一件只能在一个组）", gid)
                    else:
                        member_owner[key] = gid
                    if mtype == "shape" and mid not in shape_map:
                        add("P1", "GROUP_MEMBER_MISSING",
                            f"编组 {gid} 引用的构件 {mid} 不存在", gid)
                    if mtype == "group" and not any(str(s.get("group")) == mid for s in shapes if isinstance(s, dict)):
                        add("P1", "GROUP_MEMBER_MISSING",
                            f"编组 {gid} 引用的构件组 {mid} 已经没有任何构件", gid)
                    if mtype == "marker" and marker_ids and mid not in marker_ids:
                        add("P1", "GROUP_MEMBER_MISSING",
                            f"编组 {gid} 引用的标记 {mid} 不存在", gid)

    # 3. 区域 AABB 与类型
    for area in areas:
        aid = area.get("id", "?")
        box = _aabb(area)
        if not valid_aabb(box):
            add("P0", "BAD_AABB", f"区域 {aid} 的 aabb 非法（需 [xmin,xmax,ymin,ymax,zmin,zmax] 且 min<max）", aid)
        if area.get("kind") not in AREA_KINDS:
            add("P1", "ENUM_UNKNOWN", f"区域 {aid} 的 kind 未知：{area.get('kind')!r}", aid)
        if area.get("terrain") not in (None, "none", "decor"):
            add("P1", "ENUM_UNKNOWN", f"区域 {aid} 的 terrain 应为 none/decor", aid)
        story = area.get("story")
        if story is not None and not isinstance(story, str):
            add("P1", "STORY_BAD",
                f"区域 {aid} 的 story 应为字符串（这个空间发生过什么，一句话）", aid)

    # 3.5 场景（概括图按场景成块；一个区域最多属于一个场景）
    scenes = doc.get("scenes")
    if scenes is not None and not isinstance(scenes, list):
        add("P1", "SCENE_BAD", "scenes 应为数组（元素 {id, name, areas[]}）")
        scenes = []
    scene_area_owner: Dict[str, str] = {}
    seen_scene_ids = set()
    for scene in scenes or []:
        if not isinstance(scene, dict):
            add("P1", "SCENE_BAD", "scenes 中有元素不是对象")
            continue
        spid = scene.get("id")
        if not spid:
            add("P0", "SCENE_BAD", "场景缺少 id")
            continue
        if spid in seen_scene_ids:
            add("P0", "DUP_ID", f"场景 id 重复：{spid}", spid)
        seen_scene_ids.add(spid)
        if not str(scene.get("name") or "").strip():
            add("P1", "SCENE_BAD", f"场景 {spid} 缺少 name", spid)
        members = scene.get("areas")
        if not isinstance(members, list) or not members:
            add("P1", "SCENE_BAD", f"场景 {spid} 的 areas 应是非空数组", spid)
            continue
        for member in members:
            if _is_blank_area_ref(member):
                continue
            mid = str(member)
            if mid not in area_map:
                add("P1", "SCENE_AREA_UNKNOWN", f"场景 {spid} 引用了不存在的区域 {mid}", spid)
                continue
            if mid in scene_area_owner and scene_area_owner[mid] != spid:
                add("P1", "SCENE_AREA_DUP",
                    f"区域 {mid} 同时属于场景 {scene_area_owner[mid]} 与 {spid}", spid)
            scene_area_owner.setdefault(mid, spid)
    if scene_area_owner:
        for aid in area_map:
            if aid not in scene_area_owner:
                add("P2", "SCENE_AREA_UNCOVERED",
                    f"区域 {aid} 不属于任何场景，概括图会单独成块", aid)

    # 4. 流程图
    node_ids = set()
    key_providers: Dict[str, List[str]] = {}
    locks: List[Dict[str, Any]] = []
    for node in nodes:
        nid = node.get("id")
        if nid:
            node_ids.add(nid)
        role = node.get("role")
        if role is not None and role not in FLOW_NODE_ROLES:
            add("P1", "ENUM_UNKNOWN",
                f"流程节点 {nid} 的 role 未知：{role!r}（应为 start/junction/end）", nid)
        access = access_info(node)
        if access is not None:
            if access.get("legacy"):
                add("P2", "LEGACY_ACCESS",
                    f"流程节点 {nid} 的 access 仍是旧字符串格式，请改用对象：{{kind: key, id}} / {{kind: lock, requires: []}}",
                    nid)
            kind = access.get("kind")
            if kind not in FLOW_NODE_ACCESS:
                add("P1", "ACCESS_BAD_KIND",
                    f"流程节点 {nid} 的 access.kind 未知：{kind!r}（应为 key/lock）", nid)
            elif kind == "key":
                key_id = str(access.get("id") or "").strip()
                if not key_id:
                    add("P1", "ACCESS_KEY_NO_ID", f"钥匙节点 {nid} 缺少 access.id（钥匙编号）", nid)
                else:
                    key_providers.setdefault(key_id, []).append(str(nid))
            else:
                requires = access.get("requires")
                if not isinstance(requires, list):
                    add("P1", "ACCESS_BAD_REQUIRES",
                        f"锁节点 {nid} 的 access.requires 应为钥匙编号数组", nid)
                else:
                    if not requires:
                        add("P2", "LOCK_NO_KEYS",
                            f"锁节点 {nid} 的 requires 为空：没法建立钥匙关系（旧格式会这样）", nid)
                    locks.append({"node": str(nid), "requires": [str(k) for k in requires]})
        node_type = node.get("type")
        if not (node_type is None and role in FLOW_NODE_ROLES):
            if node_type not in AREA_KINDS:
                add("P1", "ENUM_UNKNOWN", f"流程节点 {nid} 的 type 未知：{node_type!r}", nid)
        area_id = node.get("areaId")
        if not _is_blank_area_ref(area_id) and area_id not in area_map:
            add("P0", "MISSING_AREA", f"流程节点 {nid} 引用了不存在的区域 {area_id!r}", nid)
        optional = node.get("optional")
        if optional is not None and not isinstance(optional, bool):
            add("P1", "NODE_OPTIONAL_BAD", f"流程节点 {nid} 的 optional 应为布尔值 true/false", nid)
        reentrant = node.get("reentrant")
        if reentrant is not None and not isinstance(reentrant, bool):
            add("P1", "NODE_REENTRANT_BAD", f"流程节点 {nid} 的 reentrant 应为布尔值 true/false", nid)
        if role in FLOW_NODE_ROLES and optional is True:
            add("P2", "OPTIONAL_BOUNDARY",
                f"段落边界圆节点 {nid} 标了 optional: true；圆节点只做段落标记，不能当可选节点", nid)
        raw_seconds = node.get("seconds")
        seconds = _num(raw_seconds, -1)
        if role in FLOW_NODE_ROLES:
            if seconds > 0:
                add("P1", "BOUNDARY_HAS_DURATION",
                    f"段落边界圆节点 {nid} 不应计时长（seconds={seconds:g}），圆节点只做段落标记", nid)
        elif seconds <= 0 and not (optional is True and (raw_seconds is None or seconds == 0)):
            add("P1", "BAD_DURATION", f"流程节点 {nid} 的 seconds 应为正数", nid)
        intensity = node.get("intensity")
        if intensity is not None:
            try:
                value = int(intensity)
            except (TypeError, ValueError):
                value = -1
            if not 1 <= value <= 5:
                add("P1", "BAD_INTENSITY", f"流程节点 {nid} 的 intensity 应在 1–5", nid)

    # 4.1 锁钥关系（跨节点）
    for key_id, providers in sorted(key_providers.items()):
        if len(providers) > 1:
            add("P1", "DUP_KEY",
                f"钥匙 {key_id!r} 被多个节点提供：{'、'.join(providers)}（每把钥匙只能有一个来源）",
                providers[0])
    key_usage: Dict[str, List[str]] = {}
    for lock in locks:
        for key_id in lock["requires"]:
            key_usage.setdefault(key_id, []).append(lock["node"])
            if key_id not in key_providers:
                add("P1", "UNKNOWN_KEY",
                    f"锁节点 {lock['node']} 需要钥匙 {key_id!r}，但没有任何流程节点提供这把钥匙",
                    lock["node"])
    for key_id, providers in sorted(key_providers.items()):
        used_by = key_usage.get(key_id, [])
        if not used_by:
            add("P2", "UNUSED_KEY",
                f"钥匙 {key_id!r}（{providers[0]}）没有被任何锁需要，图上会显示为中性色", providers[0])
        elif len(used_by) > 1:
            add("P2", "SHARED_KEY",
                f"钥匙 {key_id!r} 被多把锁共用：{'、'.join(used_by)}；配色按第一把锁，建议拆钥匙或加说明",
                providers[0])

    for edge in edges:
        src, dst = edge.get("from"), edge.get("to")
        ref = f"{src}->{dst}"
        if src not in node_ids or dst not in node_ids:
            add("P0", "BAD_EDGE", f"连线 {src!r} → {dst!r} 端点不存在", ref)
        if "kind" in edge:
            add("P2", "LEGACY_EDGE_KIND",
                f"连线 {src}→{dst} 仍使用已废弃的 kind，请改用 route（main/secondary/special）+ direction（one-way/two-way）",
                ref)
            if edge.get("kind") not in EDGE_KINDS:
                add("P1", "ENUM_UNKNOWN", f"连线 {src}→{dst} 的 kind 未知：{edge.get('kind')!r}", ref)
        route = edge.get("route")
        if route is not None and route not in EDGE_ROUTES:
            add("P1", "ENUM_UNKNOWN",
                f"连线 {src}→{dst} 的 route 未知：{route!r}（应为 main/secondary/special/undetermined）", ref)
        direction = edge.get("direction")
        if direction is not None and direction not in EDGE_DIRECTIONS:
            add("P1", "ENUM_UNKNOWN",
                f"连线 {src}→{dst} 的 direction 未知：{direction!r}（应为 one-way/two-way）", ref)

    # 5. 形状
    for shape in shapes:
        sid = shape.get("id", "?")
        kind = shape.get("kind")
        if kind not in SHAPE_KINDS:
            add("P0", "ENUM_UNKNOWN", f"形状 {sid} 的 kind 未知：{kind!r}", sid)
            continue
        aid = shape.get("areaId")
        area = area_map.get(aid)
        if area is None and not _is_blank_area_ref(aid):
            add("P0", "MISSING_AREA", f"形状 {sid} 引用了不存在的区域 {aid!r}", sid)
        box = _aabb(shape)
        if not valid_aabb(box):
            add("P0", "BAD_AABB", f"形状 {sid} 的 aabb 非法", sid)
            continue
        if area is not None:
            area_box = _aabb(area)
            if valid_aabb(area_box) and not aabb_inside(box, area_box, TOL_SHAPE_AREA):
                add("P0", "SHAPE_OUT_OF_AREA",
                    f"形状 {sid} 超出区域 {aid} 的包围盒（容差 {TOL_SHAPE_AREA} m）", sid)
        rot = shape.get("rot", 0)
        if rot not in (0, 90, 180, 270):
            add("P1", "BAD_ROT", f"形状 {sid} 的 rot 应为 0/90/180/270", sid)
        obb = shape.get("obb")
        if obb is not None:
            if not _obb_ok(obb):
                add("P1", "SHAPE_OBB_BAD",
                    f"形状 {sid} 的 obb 结构非法（center/size 各三项、size 均 > 0、yaw/pitch 有限数，roll 可选）", sid)
            else:
                expected = _obb_aabb(obb)
                if any(abs(box[i] - expected[i]) > 0.001 for i in range(6)):
                    add("P1", "SHAPE_OBB_AABB_MISMATCH",
                        f"形状 {sid} 的 aabb 与 obb 的世界包围盒不一致（偏差 > 1 mm）", sid)
        group = shape.get("group")
        if group is not None:
            if not isinstance(group, str) or not group.strip() or len(group) > 64:
                add("P1", "SHAPE_GROUP_BAD",
                    f"形状 {sid} 的 group 应为 1–64 字符的非空字符串（工作台整体控件编组键，如 door:1）", sid)
        tool_ref = shape.get("tool")
        if tool_ref is not None:
            if not isinstance(tool_ref, str) or tool_ref not in tool_map:
                add("P1", "SHAPE_TOOL_BAD",
                    f"形状 {sid} 的 tool={tool_ref!r} 不指向任何 birdseye.tools[] 记录", sid)
            part_name = shape.get("part")
            if not isinstance(part_name, str) or not part_name.strip():
                add("P1", "SHAPE_TOOL_BAD",
                    f"形状 {sid} 带 tool 但缺少 part（工具物化出的构件要能按 part 稳定复用 id）", sid)
        elif shape.get("part") is not None:
            add("P1", "SHAPE_TOOL_BAD", f"形状 {sid} 有 part 但缺少 tool", sid)

    # 6. 尺寸（门、坡、梯）
    radius_m = _num(metrics.get("capsuleRadius")) / 100.0
    height_m = 2.0 * _num(metrics.get("capsuleHalfHeight")) / 100.0
    max_slope = _num(metrics.get("maxSlopeDeg"))
    max_step_cm = _num(metrics.get("maxStep"), 45.0)
    min_door = 2.0 * radius_m + 0.2

    for shape in shapes:
        sid = shape.get("id", "?")
        k = shape.get("kind")
        box = _aabb(shape)
        if not valid_aabb(box):
            continue
        dx, dy, dz = aabb_size(box)
        if k == "doorway":
            opening = max(dx, dy)
            if opening < min_door:
                add("P0", "DOOR_TOO_NARROW",
                    f"门洞 {sid} 净宽 {opening:.2f} m < 最小 {min_door:.2f} m", sid)
            if dz < height_m + 0.1:
                add("P1", "DOOR_TOO_LOW",
                    f"门洞 {sid} 净高 {dz:.2f} m < 角色高 {height_m + 0.1:.2f} m", sid)
        elif k == "ramp":
            run = max(dx, dy)
            angle = math.degrees(math.atan2(dz, run)) if run > 0 else 90.0
            if angle > max_slope:
                add("P0", "RAMP_TOO_STEEP",
                    f"坡道 {sid} 坡度 {angle:.1f}° > 上限 {max_slope:.0f}°", sid)
        elif k == "stair":
            # 2026-12-17：新楼梯工具是真正的踏步（级数 = 长度 ÷ 步长，单级高 / 步长可调），
            # 不再套「整体投影 ≥ 1.2 × 总高」这条斜坡式旧规则；只查单级高是否超过角色能跨的 maxStep。
            # 没有 tool 归属的老 stair 构件（阶段 10 的高差骨架）仍按旧规则。
            stair_tool = tool_map.get(str(shape.get("tool") or "")) if shape.get("tool") else None
            if stair_tool is not None and stair_tool.get("type") == "stair":
                step_h_cm = _num(stair_tool.get("stepHeight")) * 100.0
                if step_h_cm > max_step_cm + 1e-6:
                    add("P1", "STAIR_STEP_TOO_HIGH",
                        f"楼梯 {sid} 的单级高 {step_h_cm:.1f} cm 超过角色可跨台阶高度 {max_step_cm:.0f} cm", sid)
            else:
                run = max(dx, dy)
                if dz > 0 and run < dz * 1.2:
                    add("P1", "STAIR_TOO_STEEP",
                        f"楼梯 {sid} 水平投影 {run:.2f} m 偏短（高差 {dz:.2f} m），建议 ≥ {dz * 1.2:.2f} m", sid)

    # 7. 标记
    boss_markers: List[str] = []
    core_boss_markers: List[str] = []
    key_collect_markers: List[str] = []
    encounter_count = 0
    trigger_summon_count = 0
    role_counts = {role: 0 for role in ENCOUNTER_ROLES}
    reinforcement_markers: List[Tuple[str, str]] = []
    # 机关：功能向钥匙门清单 + 玩法挑战首次出现（ctype → (mid, stage)）
    key_door_markers: List[str] = []
    challenge_first: Dict[str, Tuple[str, str]] = {}
    for marker in markers:
        mid = marker.get("id", "?")
        kind = marker.get("kind")
        if kind not in MARKER_KINDS:
            # 未注册的标记 kind：默认只提示（P2），--strict 时仍算错（P1）；
            # 只降这一处 —— ENUM_UNKNOWN 同时被流程枚举复用，那边照旧 P1。
            add("P1" if strict else "P2", "ENUM_UNKNOWN", f"标记 {mid} 的 kind 未知：{kind!r}", mid)
        # 扩展字段 attrs：对象 / 键名小写 / 值只能是标量或标量数组；与平铺字段同名只提示
        if "attrs" in marker:
            attrs = marker.get("attrs")
            if not isinstance(attrs, dict):
                add("P1", "MARKER_ATTRS_BAD",
                    f"标记 {mid} 的 attrs 应为对象（键名小写、值为标量或标量数组）", mid)
            else:
                for key, value in attrs.items():
                    if not isinstance(key, str) or not key or key != key.lower():
                        add("P1", "MARKER_ATTRS_BAD",
                            f"标记 {mid} 的 attrs 键名应为小写：{key!r}", mid)
                    if key in MARKER_FIELD_NAMES:
                        add("P2", "MARKER_ATTRS_SHADOW",
                            f"标记 {mid} 的 attrs.{key} 与已有平铺字段同名，请直接用平铺字段", mid)
                    if not _valid_attr_value(value):
                        add("P1", "MARKER_ATTRS_BAD",
                            f"标记 {mid} 的 attrs.{key} 只允许标量或标量数组，实际为 {value!r}", mid)
        # 2026-12-18：开发项检查（F5）的完成度 / 制作中备注（工作台写；所有 kind 通用，可缺省）
        if "devStatus" in marker and marker.get("devStatus") is not None:
            dev_status = marker.get("devStatus")
            if not isinstance(dev_status, str) or dev_status not in DEV_CHECK_STATUSES:
                add("P1", "DEV_CHECK_STATUS_BAD",
                    f"标记 {mid} 的 devStatus 未知：{dev_status!r}（应为 {DEV_CHECK_STATUS_HINT}，可缺省 = 未开始）", mid)
        if "devNote" in marker and marker.get("devNote") is not None:
            if not isinstance(marker.get("devNote"), str):
                add("P1", "DEV_CHECK_NOTE_BAD",
                    f"标记 {mid} 的 devNote 应为字符串（制作中备注，可缺省）", mid)
        # 2026-12-28：触发召唤点（仍在“敌人投放点”这一入口里，tier=trigger_summon）
        if kind == "encounter" and marker.get("tier") == TRIGGER_SUMMON_TIER:
            trigger_summon_count += 1
            method = marker.get("summonMethod")
            if not isinstance(method, str) or not method.strip():
                add("P1", "SUMMON_METHOD_MISSING",
                    f"触发召唤点 {mid} 缺少出现方式（写清玩家到哪、做什么交互会触发刷怪）", mid)
            stid = marker.get("summonTriggerId")
            if stid is not None:
                add("P1", "SUMMON_POINT_HAS_OWNER",
                    f"触发召唤点 {mid} 不能再归到另一个触发点", mid)
            continue
        # 内容标记的 role / tier / 定位附属字段
        if kind == "encounter":
            encounter_count += 1
            active_passive = marker.get("activePassive")
            if active_passive is not None and active_passive not in ACTIVE_PASSIVE_VALUES:
                add("P1", "CONTENT_ACTIVE_PASSIVE_BAD",
                    f"怪物 {mid} 的 activePassive 应为 active/passive，实际为 {active_passive!r}", mid)
            body_size = marker.get("bodySize")
            if body_size is not None and body_size not in BODY_SIZE_HEIGHTS:
                add("P1", "CONTENT_BODY_SIZE_BAD",
                    f"怪物 {mid} 的 bodySize 未知：{body_size!r}（应为 {BODY_SIZE_HINT}）", mid)
            role = marker.get("role")
            if role is None:
                add("P1", "CONTENT_ROLE_MISSING",
                    f"怪物标记 {mid} 缺少 role（定位，应为 {ENCOUNTER_ROLE_HINT}）；"
                    "每个投放点必须标一种定位", mid)
            elif not isinstance(role, str) or role not in ENCOUNTER_ROLES:
                add("P1", "CONTENT_ROLE_UNKNOWN",
                    f"怪物标记 {mid} 的 role 未知：{role!r}（应为 {ENCOUNTER_ROLE_HINT}）", mid)
            # 2026-12-31：陷阱怪与普通怪同口径，必须有 tier（原「陷阱怪不填 tier」特例废除）
            tier = marker.get("tier")
            if tier is None:
                add("P1", "CONTENT_TIER_MISSING",
                    f"怪物标记 {mid} 缺少 tier（应为 {ENCOUNTER_TIER_HINT}）", mid)
            elif tier not in ENCOUNTER_TIERS:
                add("P1", "CONTENT_TIER_UNKNOWN",
                    f"怪物标记 {mid} 的 tier 未知：{tier!r}（应为 {ENCOUNTER_TIER_HINT}）", mid)
            elif tier in BOSS_TIERS and role != "trap":
                # 陷阱怪不计入六档 / BOSS 统计（口径不变）
                boss_markers.append(mid)
                if tier == "core_boss":
                    core_boss_markers.append(mid)
            # 2026-12-17：展示 / 巡逻编排用的可选平铺字段（None / 空串 = 未填；坏值 P1）
            # 2026-12-31：dutyType（单值）废弃 → duties（多选数组），见下方单独的数组校验
            for field_name, allowed, hint, code in (
                ("attackType", ENCOUNTER_ATTACK_TYPES, ENCOUNTER_ATTACK_TYPE_HINT,
                 "CONTENT_ATTACK_TYPE_UNKNOWN"),
                ("patrolMode", PATROL_MODES, PATROL_MODE_HINT,
                 "CONTENT_PATROL_MODE_UNKNOWN"),
            ):
                if field_name in marker and marker.get(field_name) not in (None, ""):
                    value = marker.get(field_name)
                    if not isinstance(value, str) or value not in allowed:
                        add("P1", code,
                            f"怪物标记 {mid} 的 {field_name} 未知：{value!r}（应为 {hint}，可留空）", mid)
            # 2026-12-31：职能（多选数组，可空；空 = 继承设计的 duties）
            duties = marker.get("duties")
            if duties not in (None, ""):
                if not isinstance(duties, list):
                    add("P1", "CONTENT_DUTIES_BAD",
                        f"怪物标记 {mid} 的 duties 应为数组（值域 {MONSTER_DUTY_HINT}，"
                        "可留空 = 继承设计）", mid)
                else:
                    for duty in duties:
                        if not isinstance(duty, str) or duty not in MONSTER_DUTIES:
                            add("P1", "CONTENT_DUTY_UNKNOWN",
                                f"怪物标记 {mid} 的 duties 含未知职能：{duty!r}"
                                f"（应为 {MONSTER_DUTY_HINT}）", mid)
            ref = marker.get("ref")
            if not isinstance(ref, str) or not ref.strip():
                add("P1", "CONTENT_MOB_NAME_MISSING",
                    f"怪物标记 {mid} 缺少 ref（怪物名称/编号）；G2 要求每个投放点写明确认过的怪物名", mid)
            else:
                # 2026-12-31：投放点必须关联怪物设计；tier / attackType / activePassive / bodySize 跟随设计
                design = monster_design_map.get(ref.strip())
                if design is None:
                    add("P1", "CONTENT_MOB_REF_UNKNOWN",
                        f"怪物投放点 {mid} 的 ref={ref.strip()!r} 不在 monsterDesigns 里："
                        "先在怪物设计里建同名记录，再投放", mid)
                else:
                    mismatched: List[str] = []
                    for field_name, design_value in (
                        ("tier", design.get("tier")),
                        ("attackType", design.get("attackType")),
                        ("activePassive", design.get("activePassive")),
                        ("bodySize", design.get("bodySize") or MONSTER_DEFAULT_BODY_SIZE),
                    ):
                        marker_value = marker.get(field_name)
                        if marker_value in (None, ""):
                            continue          # 没写 = 继承设计
                        if marker_value == design_value:
                            continue
                        shown = design_value if design_value not in (None, "") else "设计未填"
                        mismatched.append(f"{field_name}（投放点 {marker_value!r} / 设计 {shown}）")
                    if mismatched:
                        add("P1", "CONTENT_MOB_DESIGN_MISMATCH",
                            f"怪物投放点 {mid}（ref={ref.strip()!r}）的只读字段与怪物设计不一致："
                            + "；".join(mismatched)
                            + "（tier / attackType / activePassive / bodySize 跟随设计）", mid)
            group = marker.get("group")
            if "group" in marker and (not isinstance(group, str) or not group.strip()):
                add("P1", "CONTENT_GROUP_BAD",
                    f"怪物标记 {mid} 的 group 应为非空字符串（如 G1）", mid)
            if role == "reinforcement" and (not isinstance(group, str) or not group.strip()):
                add("P1", "CONTENT_GROUP_MISSING",
                    f"援兵 {mid} 缺少 group（编组）：援兵必须挂在同组巡逻/驻守上", mid)
            if (isinstance(group, str) and group.strip() and isinstance(groups_raw, list)
                    and group.strip() not in monster_group_map):
                add("P1", "CONTENT_GROUP_UNKNOWN",
                    f"怪物 {mid} 的 group={group!r} 不指向任何怪物组", mid)
            summon_trigger_id = marker.get("summonTriggerId")
            if summon_trigger_id is not None:
                owner_marker = marker_map.get(str(summon_trigger_id)) if isinstance(summon_trigger_id, str) else None
                if not isinstance(summon_trigger_id, str) or not summon_trigger_id.strip():
                    add("P1", "SUMMON_TRIGGER_REF_BAD",
                        f"怪物 {mid} 的 summonTriggerId 应为触发召唤点 id", mid)
                elif not owner_marker or owner_marker.get("tier") != TRIGGER_SUMMON_TIER:
                    add("P1", "SUMMON_TRIGGER_REF_UNKNOWN",
                        f"怪物 {mid} 的 summonTriggerId={summon_trigger_id!r} 不指向任何触发召唤点", mid)
                else:
                    trigger_group = monster_group_map.get(group.strip()) if isinstance(group, str) and group.strip() else None
                    if not trigger_group or trigger_group.get("triggerId") != summon_trigger_id:
                        add("P1", "SUMMON_GROUP_MISSING",
                            f"怪物 {mid} 归属触发召唤点 {summon_trigger_id}，但没有同点自动组", mid)
            path = marker.get("path")
            if role == "patrol":
                if path is None:
                    add("P1", "CONTENT_PATROL_PATH_MISSING",
                        f"巡逻怪 {mid} 缺少 path（至少 2 个航点 [[x,y],...]）", mid)
                elif not _valid_patrol_path(path):
                    add("P1", "CONTENT_PATROL_PATH_BAD",
                        f"巡逻怪 {mid} 的 path 应为 ≥2 个 [x,y] 航点，实际为 {path!r}", mid)
            elif "path" in marker:
                # 2026-12-17：任意 encounter 都可写 path 作路线预览；写了就仍要格式合法（格式错 P1）
                if not _valid_patrol_path(path):
                    add("P1", "CONTENT_PATROL_PATH_BAD",
                        f"怪物标记 {mid} 的 path 应为 ≥2 个 [x,y] 航点，实际为 {path!r}", mid)
                add("P2", "CONTENT_PATROL_PATH_UNUSED",
                    f"标记 {mid} 的 role={role!r} 带 path：仅提示"
                    "（非巡逻定位的路线只作预览 / 编排，不影响合法性）", mid)
            trigger = marker.get("trigger")
            if role == "trap":
                if trigger is None:
                    add("P2", "CONTENT_TRIGGER_MISSING",
                        f"陷阱怪 {mid} 未写 trigger（触发距离，米）；"
                        "建议填清玩家越过多远后从背后刷新追击", mid)
                elif not _is_finite_number(trigger) or float(trigger) <= 0:
                    add("P1", "CONTENT_TRIGGER_BAD",
                        f"陷阱怪 {mid} 的 trigger 应为 >0 的数字（米），实际为 {trigger!r}", mid)
            elif "trigger" in marker:
                add("P2", "CONTENT_TRIGGER_UNUSED",
                    f"标记 {mid} 的 role={role!r} 不使用 trigger（只有陷阱怪需要）", mid)
            if isinstance(role, str) and role in ENCOUNTER_ROLES:
                role_counts[role] += 1
            if role == "reinforcement" and isinstance(group, str) and group.strip():
                reinforcement_markers.append((mid, group.strip()))
        elif kind == "collect":
            tier = marker.get("tier")
            if tier is None:
                add("P1", "CONTENT_TIER_MISSING",
                    f"收集物标记 {mid} 缺少 tier（应为 misc/important/core/key）", mid)
            elif tier not in COLLECT_TIERS:
                add("P1", "CONTENT_TIER_UNKNOWN",
                    f"收集物标记 {mid} 的 tier 未知：{tier!r}（应为 misc/important/core/key）", mid)
            elif tier == "key":
                key_collect_markers.append(mid)
            # 2026-12-17：收集物复合图标的可选字段（None / 空串 = 未填；坏值 P1）
            for field_name, allowed, hint, code in (
                ("collectMethod", COLLECT_METHODS, COLLECT_METHOD_HINT,
                 "CONTENT_COLLECT_METHOD_UNKNOWN"),
                ("collectType", COLLECT_TYPES, COLLECT_TYPE_HINT,
                 "CONTENT_COLLECT_TYPE_UNKNOWN"),
            ):
                if field_name in marker and marker.get(field_name) not in (None, ""):
                    value = marker.get(field_name)
                    if not isinstance(value, str) or value not in allowed:
                        add("P1", code,
                            f"收集物标记 {mid} 的 {field_name} 未知：{value!r}（应为 {hint}，可留空）", mid)
        elif kind == "npc":
            # TASK-052 §6.2 / §6.4：NPC 五字段都在 attrs（朝向键名 npc_facing，裁决 A1）
            attrs = _marker_attrs(marker)
            role = attrs.get("nrole")
            if not isinstance(role, str) or role not in content.NPC_ROLES:
                add("P0", "NPC_ROLE_BAD",
                    f"NPC {mid} 的 attrs.nrole 未知：{role!r}（应为 {'/'.join(content.NPC_ROLES)}）", mid)
            radius = attrs.get("radius")
            radius_ok = (not isinstance(radius, bool) and isinstance(radius, (int, float))
                         and math.isfinite(float(radius))
                         and NPC_RADIUS_MIN <= float(radius) <= NPC_RADIUS_MAX)
            if not radius_ok:
                add("P0", "NPC_RADIUS_BAD",
                    f"NPC {mid} 的 attrs.radius 应为 {NPC_RADIUS_MIN}–{NPC_RADIUS_MAX} 的数字（cm），"
                    f"实际为 {radius!r}", mid)
            reveal = attrs.get("reveal")
            if not isinstance(reveal, str) or reveal not in content.NPC_REVEALS:
                add("P0", "NPC_REVEAL_BAD",
                    f"NPC {mid} 的 attrs.reveal 未知：{reveal!r}（应为 {'/'.join(content.NPC_REVEALS)}）", mid)
            for key in sorted(attrs):
                if key not in content.NPC_ATTR_SPECS:
                    add("P1", "NPC_ATTR_UNKNOWN",
                        f"NPC {mid} 的 attrs.{key} NPC 不认（可用：{NPC_ATTR_HINT}）", mid)
            facing_raw = attrs.get("npc_facing")
            if facing_raw is not None:
                facing_ok = (not isinstance(facing_raw, bool) and isinstance(facing_raw, (int, float))
                             and math.isfinite(float(facing_raw)) and 0.0 <= float(facing_raw) <= 360.0)
                if not facing_ok:
                    add("P1", "MARKER_ATTRS_BAD",
                        f"NPC {mid} 的 attrs.npc_facing 应为 0–360 的数字（度），实际为 {facing_raw!r}", mid)
        elif kind == "quest":
            # TASK-052 §6.3 / §6.4：三点字段（qrole / qid / npc）都在 attrs；跨标记闭合在 7.0.0.b 做
            attrs = _marker_attrs(marker)
            qrole = attrs.get("qrole")
            if not isinstance(qrole, str) or qrole not in QUEST_POINT_ROLES:
                add("P0", "QUEST_ROLE_BAD",
                    f"任务点 {mid} 的 attrs.qrole 未知：{qrole!r}"
                    f"（应为 {'/'.join(QUEST_POINT_ROLES)}）", mid)
            qid = attrs.get("qid")
            if not isinstance(qid, str) or not qid.strip():
                add("P0", "QUEST_QID_MISSING",
                    f"任务点 {mid} 缺少 attrs.qid（同一条任务的三点共用一个编号）", mid)
            # 不绕过锁：任务里出现 lock / requires / opens 之类即报（开启条件只归锁图）
            for key in sorted(attrs):
                if key in QUEST_LOCK_KEYS:
                    add("P1", "QUEST_LOCK_FIELD_FORBIDDEN",
                        f"任务点 {mid} 的 attrs.{key} 是开启条件（锁图独家负责），任务里不许写锁", mid)
            for key in sorted(marker):
                if key in QUEST_LOCK_KEYS:
                    add("P1", "QUEST_LOCK_FIELD_FORBIDDEN",
                        f"任务点 {mid} 的平铺字段 {key} 是开启条件（锁图独家负责），任务里不许写锁", mid)
            for key in sorted(attrs):
                if key not in content.QUEST_ATTR_SPECS:
                    add("P1", "MARKER_ATTRS_BAD",
                        f"任务点 {mid} 的 attrs.{key} 任务点不认（可用：{QUEST_ATTR_HINT}）", mid)
            npc_ref = attrs.get("npc")
            npc_ref_text = npc_ref.strip() if isinstance(npc_ref, str) else ""
            if qrole in ("giver", "turnin") and not npc_ref_text:
                add("P0", "QUEST_NPC_REF_MISSING",
                    f"任务点 {mid}（{qrole}）缺少 attrs.npc：发布者与交付者必须是 NPC", mid)
            if npc_ref_text:
                ref_marker = marker_map.get(npc_ref_text)
                ref_kind = ref_marker.get("kind") if isinstance(ref_marker, dict) else None
                if ref_marker is None:
                    add("P0", "QUEST_NPC_REF_UNKNOWN",
                        f"任务点 {mid} 的 attrs.npc={npc_ref_text!r} 不指向任何标记", mid)
                elif ref_kind != "npc":
                    add("P0", "QUEST_NPC_REF_UNKNOWN",
                        f"任务点 {mid} 的 attrs.npc={npc_ref_text!r} 指向的是 kind={ref_kind!r}，不是 NPC", mid)
        elif kind == "cutscene":
            # TASK-053 §6.2：空间位置由标记承载；流程节点已取消，旧的 entry_ref 残留不报错。
            attrs = _marker_attrs(marker)
            duration = attrs.get("duration")
            if not (_is_finite_number(duration) and 0.0 <= float(duration) <= 600.0):
                add("P1", "SHOW_DURATION_BAD",
                    f"演出 {mid} 的 attrs.duration 应为 0–600 的数字（秒），实际为 {duration!r}", mid)
            skippable = attrs.get("skippable")
            if not isinstance(skippable, bool):
                add("P1", "SHOW_SKIPPABLE_BAD",
                    f"演出 {mid} 的 attrs.skippable 应为布尔（能不能跳过），实际为 {skippable!r}", mid)
            for key in sorted(attrs):
                if key not in content.CUTSCENE_ATTR_SPECS:
                    add("P1", "SHOW_ATTR_UNKNOWN",
                        f"演出 {mid} 的 attrs.{key} 演出不认（可用：{_attr_hint(content.CUTSCENE_ATTR_SPECS)}）", mid)
        elif kind == "camera":
            # 2026-12-23：镜头只管临时调度玩家镜头：朝向 + 过程中玩家是否可控制 + 镜头需求。
            # 俯仰 / 臂长 / 净空已删（老数据里的旧值保留也不算错，只是不再读取 / 显示）。
            attrs = _marker_attrs(marker)
            facing = attrs.get("cam_facing")
            if not (_is_finite_number(facing) and 0.0 <= float(facing) <= 360.0):
                add("P1", "CAM_FACING_BAD",
                    f"镜头 {mid} 的 attrs.cam_facing 应为 0–360 的数字（度），实际为 {facing!r}", mid)
            control = attrs.get("cam_control")
            if not isinstance(control, str) or control not in ("free", "locked"):
                add("P1", "CAM_CONTROL_BAD",
                    f"镜头 {mid} 的 attrs.cam_control 应为 free（可控制）/ locked（不可控制），实际为 {control!r}", mid)
            need = attrs.get("cam_need")
            if not isinstance(need, str) or not need.strip():
                add("P1", "CAM_NEED_BAD",
                    f"镜头 {mid} 缺少 attrs.cam_need（镜头需求，必填文字描述）", mid)
            for key in sorted(attrs):
                if key not in content.CAMERA_ATTR_SPECS and key not in content.CAMERA_LEGACY_ATTRS:
                    add("P1", "CAM_ATTR_UNKNOWN",
                        f"镜头 {mid} 的 attrs.{key} 镜头不认（可用：{_attr_hint(content.CAMERA_ATTR_SPECS)}）", mid)
        elif kind == "audio":
            # TASK-053 §6.4：音频点 + 半径（0 = 全局）；只标注，不做播放。
            attrs = _marker_attrs(marker)
            atype = attrs.get("atype")
            if not isinstance(atype, str) or atype not in content.AUDIO_TYPES:
                add("P1", "AUDIO_TYPE_BAD",
                    f"音频 {mid} 的 attrs.atype 未知：{atype!r}（应为 {'/'.join(content.AUDIO_TYPES)}）", mid)
            radius = attrs.get("radius")
            if not (_is_finite_number(radius) and 0.0 <= float(radius) <= 10000.0):
                add("P1", "AUDIO_RADIUS_BAD",
                    f"音频 {mid} 的 attrs.radius 应为 0–10000 的数字（cm，0 = 全局），实际为 {radius!r}", mid)
            for key in sorted(attrs):
                if key not in content.AUDIO_ATTR_SPECS:
                    add("P1", "AUDIO_ATTR_UNKNOWN",
                        f"音频 {mid} 的 attrs.{key} 音频不认（可用：{_attr_hint(content.AUDIO_ATTR_SPECS)}）", mid)
        elif kind == "light":
            # TASK-059 §6.3 / §6.6：照明设施字段全在 attrs；类型 / 样式清单只读 light-types.json。
            attrs = _marker_attrs(marker)
            ltype = attrs.get("ltype")
            row = ltypes.by_type(ltype)
            if row is None:
                add("P1", "LIGHT_TYPE_UNKNOWN",
                    f"光源 {mid} 的 attrs.ltype 未知：{ltype!r}（应为 {'/'.join(ltypes.type_values())}）", mid)
            else:
                mount = ltypes.mount_of(ltype)
                lstyle = attrs.get("lstyle")
                has_style = isinstance(lstyle, str) and bool(lstyle.strip())
                if mount == "wall" and not has_style:
                    add("P0", "LIGHT_STYLE_REQUIRED",
                        f"壁灯 {mid} 缺少 attrs.lstyle（应为 {'/'.join(ltypes.style_ids(ltype))}）", mid)
                elif has_style and lstyle not in ltypes.style_ids(ltype):
                    add("P1", "LIGHT_STYLE_UNKNOWN",
                        f"光源 {mid} 的 attrs.lstyle 未知：{lstyle!r}（{ltype} 的样式应为 "
                        f"{'/'.join(ltypes.style_ids(ltype))}）", mid)
                if mount == "wall" and ltypes.parse_host(attrs.get("host")) is None:
                    add("P1", "LIGHT_HOST_MISSING",
                        f"壁灯 {mid} 未吸附到墙面（attrs.host 为空）；先重新放置 / 改样式触发吸附", mid)
        elif kind == "concept":
            # 2026-12-22：白盒概念图。引用的是「气泡的图位」——气泡被删 / 图被删时允许悬空，
            # 工作台显示【引用图片已删除】，所以这里只检查 attrs 自己的形状，不要求气泡还存在。
            attrs = _marker_attrs(marker)
            bubble_ref = attrs.get("concept_bubble")
            if not isinstance(bubble_ref, str) or not bubble_ref.strip():
                add("P1", "CONCEPT_BUBBLE_MISSING",
                    f"概念图 {mid} 缺少 attrs.concept_bubble（要引用气泡图里哪个气泡的图位）", mid)
            width = attrs.get("concept_width")
            if width is not None and not (_is_finite_number(width) and float(width) > 0):
                add("P1", "CONCEPT_WIDTH_BAD",
                    f"概念图 {mid} 的 attrs.concept_width 应为 > 0 的数字（米），实际为 {width!r}", mid)
            for key in ("concept_lift", "concept_yaw"):
                if key in attrs and not _is_finite_number(attrs.get(key)):
                    add("P1", "CONCEPT_ATTR_BAD",
                        f"概念图 {mid} 的 attrs.{key} 应为数字（米 / 度），实际为 {attrs.get(key)!r}", mid)
        elif kind == "challenge":
            ctype = marker.get("ctype")
            if ctype is None:
                add("P1", "CONTENT_CHALLENGE_TYPE_MISSING",
                    f"玩法挑战 {mid} 缺少 ctype（应为 {CHALLENGE_TYPE_HINT}）", mid)
            elif not isinstance(ctype, str) or ctype not in CHALLENGE_TYPES:
                add("P1", "CONTENT_CHALLENGE_TYPE_UNKNOWN",
                    f"玩法挑战 {mid} 的 ctype 未知：{ctype!r}（应为 {CHALLENGE_TYPE_HINT}）", mid)
            stage = marker.get("stage")
            if stage is None:
                add("P1", "CONTENT_CHALLENGE_STAGE_MISSING",
                    f"玩法挑战 {mid} 缺少 stage（教学段位，应为 {CHALLENGE_STAGE_HINT}）", mid)
            elif not isinstance(stage, str) or stage not in CHALLENGE_STAGES:
                add("P1", "CONTENT_CHALLENGE_STAGE_UNKNOWN",
                    f"玩法挑战 {mid} 的 stage 未知：{stage!r}（应为 {CHALLENGE_STAGE_HINT}）", mid)
            elif stage != "intro":
                precursor = marker.get("precursor")
                if not isinstance(precursor, str) or not precursor.strip():
                    add("P1", "CONTENT_CHALLENGE_PRECURSOR_MISSING",
                        f"玩法挑战 {mid}（stage={stage}）缺少 precursor（触发前的前兆）；"
                        "前兆 / 状态 / 反馈缺一不可", mid)
            elif "precursor" in marker:
                add("P2", "CONTENT_CHALLENGE_PRECURSOR_UNUSED",
                    f"玩法挑战 {mid} 是 intro（零风险引入），不需要 precursor；确认这是有意为之", mid)
            if isinstance(ctype, str) and ctype in CHALLENGE_TYPES and ctype not in challenge_first:
                challenge_first[ctype] = (mid, stage if isinstance(stage, str) else "")
        else:
            if "tier" in marker:
                add("P2", "CONTENT_TIER_UNUSED",
                    f"标记 {mid} 的 kind={kind!r} 不使用 tier（只有 encounter/collect 需要）", mid)
            if "count" in marker:
                add("P2", "CONTENT_COUNT_UNUSED",
                    f"标记 {mid} 的 kind={kind!r} 不使用 count（只有 encounter/collect 需要）", mid)
            for key, code, message in (
                ("role", "CONTENT_ROLE_UNUSED", "不使用 role（只有 encounter 需要）"),
                ("group", "CONTENT_GROUP_UNUSED", "不使用 group（只有 encounter 需要）"),
                ("path", "CONTENT_PATROL_PATH_UNUSED", "不使用 path（只有巡逻需要）"),
                ("trigger", "CONTENT_TRIGGER_UNUSED", "不使用 trigger（只有陷阱怪需要）"),
                ("encounterId", "CONTENT_ENCOUNTER_ID_UNUSED", "不使用 encounterId（只有 encounter 落点需要）"),
                ("wave", "CONTENT_WAVE_UNUSED", "不使用 wave（只有 encounter 落点需要）"),
                ("size", "CONTENT_SIZE_UNUSED", "不使用 size（只有 encounter 落点需要）"),
            ):
                if key in marker:
                    add("P2", code, f"标记 {mid} 的 kind={kind!r} {message}", mid)
        if kind in ("encounter", "collect") and "count" in marker:
            count = marker.get("count")
            if isinstance(count, bool) or not isinstance(count, (int, float)) or int(count) != count or count < 1:
                add("P1", "CONTENT_COUNT_BAD",
                    f"标记 {mid} 的 count 应为 ≥1 的整数，实际为 {count!r}", mid)

        # 玩法挑战不使用内容标记的字段（与 encounter / collect 的字段隔离一致）
        if kind == "challenge":
            for key, code, message in (
                ("tier", "CONTENT_TIER_UNUSED", "不使用 tier（只有 encounter/collect 需要）"),
                ("count", "CONTENT_COUNT_UNUSED", "不使用 count（只有 encounter/collect 需要）"),
                ("role", "CONTENT_ROLE_UNUSED", "不使用 role（只有 encounter 需要）"),
                ("group", "CONTENT_GROUP_UNUSED", "不使用 group（只有 encounter 需要）"),
                ("path", "CONTENT_PATROL_PATH_UNUSED", "不使用 path（只有巡逻需要）"),
                ("trigger", "CONTENT_TRIGGER_UNUSED", "不使用 trigger（只有陷阱怪需要）"),
                ("encounterId", "CONTENT_ENCOUNTER_ID_UNUSED", "不使用 encounterId（只有 encounter 落点需要）"),
                ("wave", "CONTENT_WAVE_UNUSED", "不使用 wave（只有 encounter 落点需要）"),
                ("size", "CONTENT_SIZE_UNUSED", "不使用 size（只有 encounter 落点需要）"),
            ):
                if key in marker:
                    add("P2", code, f"标记 {mid} 的 kind={kind!r} {message}", mid)

        # 2026-12-17：标记展示 / 巡逻编排字段的 kind 隔离（只给对应的 kind；合法值写错地方仍 P2）
        if kind != "encounter":
            for key, code, message in (
                ("attackType", "CONTENT_ATTACK_TYPE_UNUSED", "不使用 attackType（只有 encounter 投放点需要）"),
                ("duties", "CONTENT_DUTIES_UNUSED", "不使用 duties（只有 encounter 投放点需要）"),
                ("patrolMode", "CONTENT_PATROL_MODE_UNUSED", "不使用 patrolMode（只有 encounter 投放点需要）"),
            ):
                if key in marker:
                    add("P2", code, f"标记 {mid} 的 kind={kind!r} {message}", mid)
        if kind != "collect":
            for key, code, message in (
                ("collectMethod", "CONTENT_COLLECT_METHOD_UNUSED", "不使用 collectMethod（只有 collect 收集物需要）"),
                ("collectType", "CONTENT_COLLECT_TYPE_UNUSED", "不使用 collectType（只有 collect 收集物需要）"),
            ):
                if key in marker:
                    add("P2", code, f"标记 {mid} 的 kind={kind!r} {message}", mid)


        # 2026-12-23：刷新条件（敌人投放点 / 收集 / 交互物共用）。缺省 / 空 = 可重复刷新。
        if kind in content.REFRESH_FIELD_KINDS:
            raw_rc = marker.get("refreshCondition")
            if raw_rc in (None, ""):
                rc = content.REFRESH_CONDITION_DEFAULT
            elif not isinstance(raw_rc, str) or raw_rc not in content.REFRESH_CONDITION_VALUES:
                add("P1", "REFRESH_CONDITION_BAD",
                    f"标记 {mid} 的 refreshCondition 未知：{raw_rc!r}"
                    f"（应为 {'/'.join(content.REFRESH_CONDITION_VALUES)}，可缺省 = 可重复刷新）", mid)
                rc = None
            else:
                rc = raw_rc
            need_text = marker.get("refreshNeed")
            if rc == "after_complete":
                if not isinstance(need_text, str) or not need_text.strip():
                    add("P1", "REFRESH_NEED_MISSING",
                        f"标记 {mid} 选了「完成条件后刷新」，必须填 refreshNeed（完成条件）", mid)
            elif "refreshNeed" in marker and need_text not in (None, ""):
                add("P2", "REFRESH_NEED_UNUSED",
                    f"标记 {mid} 的 refreshNeed 只在「完成条件后刷新」时生效", mid)
            if "refreshNeed" in marker and need_text is not None and not isinstance(need_text, str):
                add("P1", "REFRESH_NEED_BAD", f"标记 {mid} 的 refreshNeed 应为文字", mid)
            chance = marker.get("refreshChance")
            if rc == "probability":
                if (isinstance(chance, bool) or not isinstance(chance, (int, float))
                        or not math.isfinite(float(chance)) or not 0.0 <= float(chance) <= 100.0):
                    add("P1", "REFRESH_CHANCE_BAD",
                        f"标记 {mid} 选了「概率刷新」，refreshChance 应为 0–100 的百分比，实际为 {chance!r}", mid)
            elif "refreshChance" in marker and chance is not None:
                add("P2", "REFRESH_CHANCE_UNUSED",
                    f"标记 {mid} 的 refreshChance 只在「概率刷新」时生效", mid)
                if (isinstance(chance, bool) or not isinstance(chance, (int, float))
                        or not math.isfinite(float(chance)) or not 0.0 <= float(chance) <= 100.0):
                    add("P1", "REFRESH_CHANCE_BAD",
                        f"标记 {mid} 的 refreshChance 应为 0–100 的百分比，实际为 {chance!r}", mid)
        else:
            for field_name in ("refreshCondition", "refreshNeed", "refreshChance"):
                if field_name in marker:
                    add("P2", "CONTENT_REFRESH_UNUSED",
                        f"标记 {mid} 的 kind={kind!r} 不使用 {field_name}"
                        "（只有敌人投放点 / 收集 / 交互物有刷新条件）", mid)

        if "facing" in marker:
            if kind in ("spawn", "checkpoint", "respawn", "encounter"):
                if not _is_finite_number(marker.get("facing")):
                    add("P2", "CONTENT_FACING_BAD",
                        f"标记 {mid} 的 facing 应为数字（度，0 = +X 轴，逆时针为正），"
                        f"实际为 {marker.get('facing')!r}", mid)
            else:
                add("P2", "CONTENT_FACING_UNUSED",
                    f"标记 {mid} 的 kind={kind!r} 不使用 facing"
                    "（只有 spawn / checkpoint / respawn / encounter 用顶层 facing，NPC 用 attrs.npc_facing）", mid)

        aid = marker.get("areaId")
        area = area_map.get(aid)
        if area is None and _is_blank_area_ref(aid):
            # 空区域引用合法：不做区域归属检查，但 pos 仍须是合法三元组数字。
            if not isinstance(marker.get("pos"), (list, tuple)) or len(marker.get("pos") or []) != 3:
                add("P0", "BAD_POS", f"标记 {mid} 的 pos 应为 [x,y,z]", mid)
                continue
            try:
                [float(v) for v in marker.get("pos")]
            except (TypeError, ValueError):
                add("P0", "BAD_POS", f"标记 {mid} 的 pos 不是数字", mid)
            continue
        if area is None:
            add("P0", "MISSING_AREA", f"标记 {mid} 引用了不存在的区域 {aid!r}", mid)
            continue
        area_box = _aabb(area)
        pos = marker.get("pos")
        if not isinstance(pos, (list, tuple)) or len(pos) != 3:
            add("P0", "BAD_POS", f"标记 {mid} 的 pos 应为 [x,y,z]", mid)
            continue
        try:
            point = [float(pos[0]), float(pos[1]), float(pos[2])]
        except (TypeError, ValueError):
            add("P0", "BAD_POS", f"标记 {mid} 的 pos 不是数字", mid)
            continue
        if valid_aabb(area_box) and not point_in_aabb(point, area_box, TOL_MARKER_AREA):
            add("P0", "MARKER_OUT_OF_AREA", f"标记 {mid} 落在区域 {aid} 之外", mid)
        if valid_aabb(area_box) and not (area_box[4] - TOL_MARKER_Z <= point[2] <= area_box[5] + TOL_MARKER_Z):
            add("P1", "MARKER_OUT_OF_Z", f"标记 {mid} 的 Z={point[2]:.2f} 超出区域 Z 范围", mid)

    # 7.0.0.b 任务三点闭合（TASK-052 §6.4 跨标记对账）
    #   一条任务 = 同一 attrs.qid 下的三个点（giver / target / turnin）。
    #   缺任一点 → QUEST_POINTS_INCOMPLETE；同角色两个 → QUEST_ROLE_DUP；
    #   「目标可达」本轮**显式降级**为「目标点与发布点同区 + 该区从拓扑起点可达」（点位级寻路留批 6）。
    quest_points: Dict[str, Dict[str, List[str]]] = {}
    for marker in markers:
        if marker.get("kind") != "quest":
            continue
        attrs = _marker_attrs(marker)
        qid = attrs.get("qid")
        qrole = attrs.get("qrole")
        if not isinstance(qid, str) or not qid.strip():
            continue
        if not isinstance(qrole, str) or qrole not in QUEST_POINT_ROLES:
            continue
        slot = quest_points.setdefault(qid.strip(), {"giver": [], "target": [], "turnin": []})
        slot[qrole].append(str(marker.get("id") or "?"))
    for qid in sorted(quest_points):
        slot = quest_points[qid]
        missing = [role for role in QUEST_POINT_ROLES if not slot[role]]
        if missing:
            add("P0", "QUEST_POINTS_INCOMPLETE",
                f"任务 {qid} 缺 {('、'.join(missing))}：三点（发布 / 目标 / 交付）必须齐才成一条任务", qid)
        for role in QUEST_POINT_ROLES:
            if len(slot[role]) > 1:
                add("P0", "QUEST_ROLE_DUP",
                    f"任务 {qid} 的 {role} 点有 {len(slot[role])} 个：{'、'.join(slot[role])}；"
                    "同一任务每个角色只留一个", slot[role][1])
        if not slot["giver"] or not slot["target"]:
            continue
        giver_marker = marker_map.get(slot["giver"][0]) or {}
        target_marker = marker_map.get(slot["target"][0]) or {}
        giver_area = giver_marker.get("areaId")
        target_area = target_marker.get("areaId")
        giver_area = str(giver_area) if isinstance(giver_area, str) and giver_area else ""
        target_area = str(target_area) if isinstance(target_area, str) and target_area else ""
        if giver_area and target_area and giver_area != target_area:
            add("P1", "QUEST_TARGET_UNREACHABLE",
                f"任务 {qid} 的目标点 {slot['target'][0]} 在区 {target_area}，"
                f"发布点 {slot['giver'][0]} 在区 {giver_area}：跨区（目标可达本轮按同区 + 拓扑连通判）",
                slot["target"][0])
        elif target_area:
            reach = _area_reachable_from_start(doc, target_area)
            if reach is False:
                add("P1", "QUEST_TARGET_UNREACHABLE",
                    f"任务 {qid} 的目标点 {slot['target'][0]} 所在区 {target_area} 从拓扑起点不可达", slot["target"][0])

    # 2026-12-28：怪物组（自动组/手动组）的触发点来源与唯一性。
    group_trigger_owner: Dict[str, str] = {}
    for gid, entry in sorted(monster_group_map.items()):
        tid = entry.get("triggerId")
        if tid is None:
            continue
        tid = str(tid).strip() if isinstance(tid, str) else tid
        trigger = marker_map.get(str(tid)) if isinstance(tid, str) else None
        if not trigger or trigger.get("tier") != TRIGGER_SUMMON_TIER:
            add("P1", "MONSTER_GROUP_TRIGGER_UNKNOWN",
                f"怪物组 {gid} 的 triggerId={tid!r} 不指向任何触发召唤点", gid)
        elif str(tid) in group_trigger_owner:
            add("P1", "MONSTER_GROUP_DUP",
                f"触发召唤点 {tid} 同时对应多个怪物组：{group_trigger_owner[str(tid)]}、{gid}", gid)
        else:
            group_trigger_owner[str(tid)] = gid

    # 7.0.0 玩法挑战必须首现即教（同一 ctype 的第一个出现必须是 intro）
    for ctype, (mid, stage) in sorted(challenge_first.items()):
        if stage in CHALLENGE_STAGES and stage != "intro":
            add("P1", "CONTENT_CHALLENGE_STAGE_ORDER",
                f"玩法挑战 {ctype} 的首次出现是 {mid}（stage={stage}）；"
                "同一类挑战必须先有 intro（零风险试错）再上强度", mid)

    # 7.0.1 每区细节下限（P2 提示级，口径见 data-model.md §3.6.4）
    budget = doc.get("budget")
    density_cfg = budget.get("contentDensity") if isinstance(budget, dict) else None
    if not (isinstance(density_cfg, dict) and density_cfg.get("off")):
        density_default = density_cfg.get("default") if isinstance(density_cfg, dict) else None
        density_by_kind = density_cfg.get("byKind") if isinstance(density_cfg, dict) else None
        stats: Dict[str, Dict[str, Any]] = {}
        for area in areas:
            aid = area.get("id")
            if aid:
                stats[str(aid)] = {
                    "kind": area.get("kind") or "",
                    "shapes": 0, "markers": 0, "encounter": 0,
                }
        for shape in shapes:
            said = shape.get("areaId")
            if said is not None and str(said) in stats:
                stats[str(said)]["shapes"] += 1
        for marker in markers:
            maid = marker.get("areaId")
            if maid is None or str(maid) not in stats:
                continue
            stat = stats[str(maid)]
            stat["markers"] += 1
            if marker.get("kind") == "encounter" and marker.get("tier") != TRIGGER_SUMMON_TIER:
                stat["encounter"] += 1
        for aid, stat in stats.items():
            want = dict(CONTENT_DENSITY_DEFAULT)
            want.update(CONTENT_DENSITY_BY_KIND.get(stat["kind"], {}))
            extra = [density_default]
            if isinstance(density_by_kind, dict):
                extra.append(density_by_kind.get(stat["kind"]))
            for source in extra:
                if not isinstance(source, dict):
                    continue
                want.update({
                    key: source[key] for key in CONTENT_DENSITY_KEYS
                    if key in source and _is_finite_number(source[key])
                })
            short = []
            for key in CONTENT_DENSITY_KEYS:
                need = want.get(key, 0)
                if need and stat.get(key, 0) < need:
                    short.append(f"{CONTENT_DENSITY_LABELS[key]} {stat.get(key, 0)} < {need}")
            if short:
                add("P2", "CONTENT_DENSITY_THIN",
                    f"区域 {aid}（{stat['kind'] or '未写 kind'}）内容偏薄：{'、'.join(short)}；"
                    "按 R2 分区深化补齐，或在 _场景.md / _怪物.md 写明偏薄理由", aid)

    # 7.0 怪物定位：援兵编组锚点 / 巡逻 + 驻守为主
    group_anchors = {
        str(m.get("group")).strip()
        for m in markers
        if m.get("kind") == "encounter"
        and isinstance(m.get("role"), str) and m.get("role") in MIX_ROLES
        and isinstance(m.get("group"), str) and m.get("group").strip()
    }
    for mid, group in reinforcement_markers:
        if group not in group_anchors:
            add("P2", "CONTENT_GROUP_ANCHOR_MISSING",
                f"援兵 {mid} 的编组 {group!r} 没有同组的巡逻/驻守锚点；"
                "开战时没有可增援的目标，确认编组名是否写错", mid)
    role_total = sum(role_counts.values())
    guard_patrol = sum(role_counts[role] for role in MIX_ROLES)
    if role_total >= 3 and guard_patrol * 2 <= role_total:
        add("P2", "CONTENT_ROLE_MIX",
            f"巡逻+驻守 {guard_patrol} 只 / 其它定位 {role_total - guard_patrol} 只；"
            "本作以巡逻、驻守为主（应超过 50%），确认这是有意为之",
            "")

    # 六档数量都由用户拍板，校验不设上限；只在核心BOSS >1 时提示复核
    if len(core_boss_markers) > 1:
        add("P2", "BOSS_COUNT_REVIEW",
            f"核心BOSS 有 {len(core_boss_markers)} 个：{'、'.join(core_boss_markers)}；"
            "数量应由用户明确指定（校验不设上限），确认这是有意为之",
            core_boss_markers[0])
    for mid in boss_markers:
        marker = next((m for m in markers if m.get("id") == mid), {})
        area = area_map.get(marker.get("areaId"))
        if area is not None and area.get("kind") != "climax":
            label = "核心BOSS" if mid in core_boss_markers else "普通BOSS"
            add("P2", "BOSS_AREA_KIND",
                f"{label} 标记 {mid} 所在区域不是 climax（当前 kind={area.get('kind')!r}）；确认这是有意为之",
                mid)

    # 7.1 内容覆盖（P2：内容没有落图 / 钥匙与收集物对不上）
    combat_nodes = [n for n in nodes if n.get("type") == "combat"]
    if combat_nodes and not encounter_count:
        add("P2", "CONTENT_ENCOUNTER_MISSING",
            "流程图有 combat 节拍，但鸟瞰图没有任何 encounter 标记：怪物投放还没落到鸟瞰图")
    if key_providers and not key_collect_markers:
        add("P2", "KEY_COLLECT_MISSING",
            "流程里有钥匙节拍，但没有任何 collect 标记的 tier=key：关键钥匙还没落到鸟瞰图")
    if key_collect_markers and not key_providers:
        add("P2", "KEY_COLLECT_UNUSED",
            f"有 tier=key 的收集物标记（{'、'.join(key_collect_markers)}），但流程里没有钥匙节拍：确认钥匙对应哪把锁")

    # 8. 拓扑连接（可选；P04 连通性门禁 / P05 / P19 的数据源）
    shape_ids = {str(s.get("id")) for s in shapes if s.get("id")}
    marker_map = {str(m.get("id")): m for m in markers if m.get("id")}
    topo = doc.get("topology")
    if topo is None:
        add("P2", "TOPOLOGY_MISSING",
            "未提供 topology：P04 连通门禁 / P05 / P19 只能人工走查，无法与 level.json 对账")
    else:
        if not isinstance(topo, dict):
            add("P0", "TOPOLOGY_BAD", "topology 应为对象 {nodeLevel, nodes, links, exits}")
            topo = {}
        node_level = topo.get("nodeLevel", "area")
        if node_level not in TOPOLOGY_LEVELS:
            add("P1", "TOPOLOGY_ENUM",
                f"topology.nodeLevel 未知：{node_level!r}（应为 area/room/flow）")
            node_level = "area"

        if node_level == "area":
            node_set = set(area_map)
        elif node_level == "flow":
            node_set = set(node_ids)
        else:
            node_set = set()
        # 无区域关卡：area 级拓扑的端点检查整体跳过，不把空集合当错误。
        skip_area_endpoints = node_level == "area" and not area_map

        explicit_nodes = topo.get("nodes") or []
        if node_level == "room" and not explicit_nodes:
            add("P0", "TOPOLOGY_NO_NODES", "nodeLevel=room 时必须提供 topology.nodes")
        explicit_ids = set()
        for item in explicit_nodes:
            if not isinstance(item, dict) or not item.get("id"):
                add("P0", "TOPOLOGY_BAD_NODE", "topology.nodes 中有元素缺少 id")
                continue
            nid = str(item["id"])
            if nid in explicit_ids:
                add("P0", "DUP_ID", f"topology.nodes 中 id 重复：{nid}", nid)
            explicit_ids.add(nid)
            if node_level == "room":
                node_set.add(nid)
            elif not skip_area_endpoints and nid not in node_set:
                add("P1", "TOPOLOGY_NODE_EXTRA",
                    f"topology.nodes 中的 {nid!r} 不在 {node_level} 节点集合里", nid)

        links = topo.get("links") or []
        link_ids = set()
        adjacency: Dict[str, List[str]] = {nid: [] for nid in node_set}
        for link in links:
            if not isinstance(link, dict):
                add("P0", "TOPOLOGY_BAD_LINK", "topology.links 中有元素不是对象")
                continue
            src, dst = link.get("from"), link.get("to")
            label = f"{src}->{dst}"
            lid = link.get("id")
            if lid:
                lid = str(lid)
                if lid in link_ids:
                    add("P0", "DUP_ID", f"topology.links 中 id 重复：{lid}", lid)
                link_ids.add(lid)
            if not skip_area_endpoints and (src not in node_set or dst not in node_set):
                add("P0", "TOPOLOGY_BAD_LINK",
                    f"拓扑连接端点不存在：{src!r} → {dst!r}（nodeLevel={node_level}）", label)
                continue
            direction = link.get("direction", "two-way")
            if direction not in LINK_DIRECTIONS:
                add("P1", "TOPOLOGY_ENUM",
                    f"拓扑连接 {label} 的 direction 未知：{direction!r}（应为 two-way/one-way）", label)
                direction = "two-way"
            via = link.get("via")
            if via is not None and str(via) not in shape_ids:
                add("P1", "TOPOLOGY_BAD_VIA",
                    f"拓扑连接 {label} 的 via 形状 {via!r} 不存在", label)
            if not skip_area_endpoints:
                adjacency[src].append(dst)
                if direction == "two-way":
                    adjacency[dst].append(src)

        exits = topo.get("exits") or []
        if not exits and not skip_area_endpoints:
            add("P1", "TOPOLOGY_NO_EXIT",
                "topology.exits 为空：P19 要求至少 1 个关卡整体出口（单向或条件解锁）")
        exit_nodes = set()
        for item in exits:
            if not isinstance(item, dict):
                add("P0", "TOPOLOGY_BAD_EXIT", "topology.exits 中有元素不是对象")
                continue
            node = item.get("node")
            eid = str(item.get("id") or node)
            gate = item.get("gate")
            if skip_area_endpoints:
                pass
            elif node not in node_set:
                add("P0", "TOPOLOGY_BAD_EXIT",
                    f"关卡出口 {eid!r} 指向不存在的节点 {node!r}", eid)
            else:
                exit_nodes.add(str(node))
            if gate not in EXIT_GATES:
                add("P1", "TOPOLOGY_ENUM",
                    f"关卡出口 {eid!r} 的 gate 未知：{gate!r}（应为 one-way/locked）", eid)
            elif gate == "locked" and not str(item.get("unlock") or "").strip():
                add("P1", "TOPOLOGY_EXIT_UNLOCK",
                    f"关卡出口 {eid!r} 为 locked，必须写 unlock（解锁条件=完成关卡目标）", eid)
        # 连通性门禁：沿通行方向从起点可达全部节点与关卡出口（P0，阻断）
        start = topo.get("start")
        if not start:
            spawn_areas = {m.get("areaId") for m in markers if m.get("kind") == "spawn"}
            if node_level == "area" and len(spawn_areas) == 1:
                start = next(iter(spawn_areas))
            elif node_level == "flow" and len(spawn_areas) == 1:
                candidates = [n.get("id") for n in nodes if n.get("areaId") in spawn_areas]
                if len(candidates) == 1:
                    start = candidates[0]
        if node_set and str(start) not in node_set:
            add("P1", "TOPOLOGY_NO_START",
                "无法确定拓扑起点：请写 topology.start，或让 spawn 标记唯一")
        elif node_set:
            start = str(start)
            seen = {start}
            queue = [start]
            while queue:
                cur = queue.pop(0)
                for nxt in adjacency.get(cur, []):
                    if nxt not in seen:
                        seen.add(nxt)
                        queue.append(nxt)
            unreachable = sorted(set(node_set) - seen)
            if unreachable:
                add("P0", "TOPOLOGY_DISCONNECTED",
                    f"拓扑图从起点 {start} 沿通行方向不可达：{'、'.join(unreachable)}", "topology")
            missing_exit = sorted(exit_nodes - seen)
            if missing_exit:
                add("P0", "TOPOLOGY_EXIT_UNREACHABLE",
                    f"关卡出口所在节点不可达：{'、'.join(missing_exit)}", "topology")

    # 9. 可走连通性
    walkable = [s for s in shapes if s.get("kind") in WALKABLE_KINDS and valid_aabb(_aabb(s))]
    if len(walkable) > 1:
        parent = list(range(len(walkable)))

        def find(i: int) -> int:
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        def union(i: int, j: int) -> None:
            ri, rj = find(i), find(j)
            if ri != rj:
                parent[ri] = rj

        for i in range(len(walkable)):
            for j in range(i + 1, len(walkable)):
                a, b = _aabb(walkable[i]), _aabb(walkable[j])
                if xy_gap(a, b) <= TOL_ADJACENCY and z_gap(a, b) <= TOL_Z_ADJACENCY:
                    union(i, j)
        roots = {find(i) for i in range(len(walkable))}
        if len(roots) > 1:
            groups: Dict[int, List[str]] = {}
            for i, shape in enumerate(walkable):
                groups.setdefault(find(i), []).append(str(shape.get("id")))
            detail = "；".join("、".join(v) for v in groups.values())
            add("P1", "WALK_DISCONNECTED", f"可走面分成 {len(roots)} 组，存在走不通的孤岛：{detail}")

    # 10. 同层穿插
    floors = [s for s in shapes if s.get("kind") in ("floor", "platform") and valid_aabb(_aabb(s))]
    for i in range(len(floors)):
        for j in range(i + 1, len(floors)):
            a, b = _aabb(floors[i]), _aabb(floors[j])
            if xy_overlap(a, b) > 0 and z_overlap(a, b) > TOL_Z_OVERLAP:
                add("P1", "FLOOR_OVERLAP",
                    f"{floors[i].get('id')} 与 {floors[j].get('id')} 在 XY 与 Z 上同时重叠", floors[i].get("id"))

    # 10.5 角色能力全量（TASK-054 §6.1–§6.4）：跳距 / 台阶 / 净高 / 相机臂
    # 单位口径：shapes / areas 的 aabb 是米，metrics 是厘米——比较前统一换成米。
    cap_metrics = dict(DEFAULT_METRICS)
    cap_metrics.update({k: _num(v, DEFAULT_METRICS[k])
                        for k, v in (doc.get("metrics") or {}).items() if k in DEFAULT_METRICS})
    cap_derived = derive_metrics(doc.get("metrics") or {})
    cap_jump_height_m = cap_derived["jumpHeight"] / 100.0
    cap_jump_distance_m = cap_derived["jumpDistance"] / 100.0
    # §6.1（主脑裁决 C1）：相邻窗口上限 = max(300, 跳距 × 1.5) cm。
    # 固定 300 cm 小于默认跳距 636.66 cm 时，这条规则永远不可能成立（第 1 轮的死规则缺陷）。
    cap_jump_window_m = max(3.0, cap_jump_distance_m * 1.5)
    cap_max_step_m = _num(cap_metrics.get("maxStep")) / 100.0
    cap_max_slope = _num(cap_metrics.get("maxSlopeDeg"))

    def _cap_top(box: Sequence[float]) -> float:
        return box[5]

    cap_walkables = [s for s in shapes
                     if s.get("kind") in WALKABLE_KINDS and valid_aabb(_aabb(s))]

    def _cap_is_level_shape(shape: Dict[str, Any]) -> bool:
        return shape.get("kind") in ("ramp", "stair")

    def _cap_level_shape_usable(shape: Dict[str, Any]) -> bool:
        """坡 / 梯能不能把人送上去：楼梯交给 STAIR_TOO_STEEP 单独判，坡道当场算坡角。"""
        box = _aabb(shape)
        dx, dy, dz = aabb_size(box)
        run = max(dx, dy)
        if shape.get("kind") == "stair":
            return True
        return run > 0 and math.degrees(math.atan2(dz, run)) <= cap_max_slope

    cap_usable_levels = [s for s in cap_walkables
                         if _cap_is_level_shape(s) and _cap_level_shape_usable(s)]

    def _cap_crossable(a: Dict[str, Any], b: Dict[str, Any]) -> bool:
        """两块可走面能不能直接通行（一步 / 一段坡梯 / 一跳）。"""
        abox, bbox = _aabb(a), _aabb(b)
        gap = xy_gap(abox, bbox)
        rise = abs(_cap_top(abox) - _cap_top(bbox))
        if gap <= TOL_ADJACENCY:
            # ① 贴边且高差 ≤ maxStep；② 坡 / 梯贴边（坡度另行判）
            if rise <= cap_max_step_m + 1e-9:
                return True
            return (_cap_is_level_shape(a) and _cap_level_shape_usable(a)) or \
                   (_cap_is_level_shape(b) and _cap_level_shape_usable(b))
        # ③ 水平间隙 ≤ 可跳距离且高差 ≤ 跳高
        return gap <= cap_jump_distance_m + 1e-9 and rise <= cap_jump_height_m + 1e-9

    # P0-4：可通行图（同一套「一步 / 坡梯 / 跳」规则）。两块贴边面高差过大时，只要它们
    # 仍能经楼梯 / 坡道 / 平台链在图上连通，就不是「必须直接跨过这段高差」，不报误报；
    # 图和静态可达性（10.8）共用 _cap_crossable，避免两处口径漂移。
    cap_neighbors: List[set] = [set() for _ in cap_walkables]
    for i in range(len(cap_walkables)):
        for j in range(i + 1, len(cap_walkables)):
            if _cap_crossable(cap_walkables[i], cap_walkables[j]):
                cap_neighbors[i].add(j)
                cap_neighbors[j].add(i)

    def _cap_chain_connected(start: int, goal: int) -> bool:
        """图上 start 与 goal 是否经其它可走面连通（不直接比较两者，直接边本就不存在）。"""
        if start == goal:
            return True
        seen = {start}
        stack = [start]
        while stack:
            current = stack.pop()
            for nxt in cap_neighbors[current]:
                if nxt == goal:
                    return True
                if nxt not in seen:
                    seen.add(nxt)
                    stack.append(nxt)
        return False

    for i in range(len(cap_walkables)):
        for j in range(i + 1, len(cap_walkables)):
            a, b = cap_walkables[i], cap_walkables[j]
            # 坡 / 梯自身的坡度归 RAMP_TOO_STEEP / STAIR_TOO_STEEP，不在台阶 / 跳距里重复判
            if _cap_is_level_shape(a) or _cap_is_level_shape(b):
                continue
            abox, bbox = _aabb(a), _aabb(b)
            # 平面上叠着的两块面（上下层）不是台阶也不是跳距，叠放归 FLOOR_OVERLAP
            if xy_overlap(abox, bbox) > 0:
                continue
            gap = xy_gap(abox, bbox)
            rise = abs(_cap_top(abox) - _cap_top(bbox))
            if gap <= TOL_ADJACENCY:
                # §6.2 台阶：贴边高差 > maxStep，且图上也走不通（没有坡 / 梯 / 平台链可绕）
                if rise > cap_max_step_m + 1e-9 and not _cap_chain_connected(i, j):
                    add("P1", "CAP_STEP_TOO_HIGH",
                        f"相邻可走面 {a.get('id')}（顶面 {_cap_top(abox) * 100:.0f} cm）与 "
                        f"{b.get('id')}（顶面 {_cap_top(bbox) * 100:.0f} cm）高差 {rise * 100:.0f} cm，"
                        f"超过上台阶上限 {cap_max_step_m * 100:.0f} cm，"
                        f"且没有可走通的楼梯 / 坡道 / 平台链", a.get("id"))
                continue
            # §6.1 跳距：同区 + 水平间隙 0–max(300, 跳距×1.5) cm + 高差 ≤ 跳高 才算「相邻」
            if str(a.get("areaId") or "") != str(b.get("areaId") or ""):
                continue
            if gap > cap_jump_window_m + 1e-9 or rise > cap_jump_height_m + 1e-9:
                continue
            if gap > cap_jump_distance_m + 1e-9 and not _cap_chain_connected(i, j):
                add("P1", "CAP_JUMP_GAP",
                    f"{a.get('id')} 与 {b.get('id')} 在同一区水平间隙 {gap * 100:.0f} cm，"
                    f"超过可跳距离 {cap_jump_distance_m * 100:.0f} cm（高差 {rise * 100:.0f} cm；"
                    f"参与判定的相邻窗口上限 {cap_jump_window_m * 100:.0f} cm）", a.get("id"))

    # §6.3 净高：基准取 ruler_spec 的 R09（1.5 × 1.5 × 角色包络高 = 432 cm）。
    # 只判「声明为室内」的区（area.indoor = true）；没声明的区一律不判，避免把 3 m 层高房间全判红。
    cap_ceiling_base_cm = (ruler.CEILING_BODY_SCALE * ruler.CEILING_RAISE_SCALE
                           * 2.0 * _num(cap_metrics.get("capsuleHalfHeight")))
    for area in areas:
        if not isinstance(area, dict) or area.get("indoor") is not True:
            continue
        abox = _aabb(area)
        aid = area.get("id")
        if not valid_aabb(abox):
            continue
        for shape in cap_walkables:
            if str(shape.get("areaId") or "") != str(aid or ""):
                continue
            clear_cm = (abox[5] - _cap_top(_aabb(shape))) * 100.0
            if clear_cm + 1e-6 < cap_ceiling_base_cm:
                add("P1", "CAP_CEILING_TOO_LOW",
                    f"区 {aid} 声明为室内（净高基准 {cap_ceiling_base_cm:.0f} cm），"
                    f"可走面 {shape.get('id')} 到区顶只有 {clear_cm:.0f} cm", shape.get("id"))

    # 10.7 内容闭合的数量对账（TASK-054 §6.5 C1 + 选填 budget.contentTargets）
    # 没填设计值就不对账（报告里标「未提供设计值」，不在这里猜）。
    content_targets = (doc.get("budget") or {}).get("contentTargets")
    if isinstance(content_targets, dict) and content_targets:
        actual_counts = {
            "monsters": sum(1 for m in markers if m.get("kind") == "encounter"
                            and m.get("tier") != TRIGGER_SUMMON_TIER),
            "collects": sum(_marker_count(m) for m in markers if m.get("kind") == "collect"),
            "npcs": sum(1 for m in markers if m.get("kind") == "npc"),
            "quests": sum(1 for m in markers if m.get("kind") == "quest"),
        }
        target_labels = {
            "monsters": "怪物投放点", "collects": "收集物",
            "npcs": "NPC", "quests": "任务点",
        }
        for key, label in target_labels.items():
            want = content_targets.get(key)
            if not _is_finite_number(want):
                continue
            if int(want) != actual_counts[key]:
                add("P2", "CONTENT_TARGET_MISMATCH",
                    f"{label}设计值 {int(want)} 个，数据里 {actual_counts[key]} 个"
                    f"（budget.contentTargets.{key}）")

    # 10.8 静态可达性（TASK-054 §6.7）：可跨越图 + 入口 → 关键点
    # 局限：只认 AABB。门洞 / 窄檐 / 斜坡的真实通过性不判（写进总报告的「局限」）。
    if cap_walkables:
        cap_parent = list(range(len(cap_walkables)))

        def _cap_find(i: int) -> int:
            while cap_parent[i] != i:
                cap_parent[i] = cap_parent[cap_parent[i]]
                i = cap_parent[i]
            return i

        def _cap_union(i: int, j: int) -> None:
            ri, rj = _cap_find(i), _cap_find(j)
            if ri != rj:
                cap_parent[ri] = rj

        for i in range(len(cap_walkables)):
            for j in range(i + 1, len(cap_walkables)):
                if _cap_crossable(cap_walkables[i], cap_walkables[j]):
                    _cap_union(i, j)

        def _cap_surface_index(marker: Dict[str, Any]) -> Optional[int]:
            """标记落在哪块可走面上：XY 在范围内（容差 0.5 m），顶面离标记底高 1 m 以内，取最近。"""
            pos = marker.get("pos")
            if not isinstance(pos, (list, tuple)) or len(pos) < 3:
                return None
            if not all(_is_finite_number(v) for v in pos[:3]):
                return None
            px, py, pz = float(pos[0]), float(pos[1]), float(pos[2])
            best: Optional[int] = None
            best_delta: Optional[float] = None
            for index, shape in enumerate(cap_walkables):
                box = _aabb(shape)
                if not (box[0] - 0.5 <= px <= box[1] + 0.5 and box[2] - 0.5 <= py <= box[3] + 0.5):
                    continue
                delta = abs(box[5] - pz)
                if delta > 1.0:
                    continue
                if best_delta is None or delta < best_delta:
                    best, best_delta = index, delta
            return best

        cap_entry_roots = set()
        for marker in markers:
            if marker.get("kind") == "spawn":
                index = _cap_surface_index(marker)
                if index is not None:
                    cap_entry_roots.add(_cap_find(index))
        if cap_entry_roots:
            reach_codes = {
                "collect": "REACH_UNREACHABLE_COLLECT",
                "quest": "REACH_UNREACHABLE_QUEST",
                "challenge": "REACH_UNREACHABLE_CHALLENGE",
            }
            for marker in markers:
                code = reach_codes.get(marker.get("kind"))
                if code is None:
                    continue
                index = _cap_surface_index(marker)
                if index is None:
                    continue   # 没落在任何可走面上：不判（不拿 AABB 猜）
                if _cap_find(index) not in cap_entry_roots:
                    add("P1", code,
                        f"{marker.get('kind')} 标记 {marker.get('id')} 所在可走面 "
                        f"{cap_walkables[index].get('id')} 从入口走不到"
                        f"（静态图，只认 AABB；门洞 / 窄檐的真实通过性不判）", marker.get("id"))

    # 11. 时长
    total_seconds = sum(_num(n.get("seconds")) for n in nodes)
    target = doc.get("target") or {}
    lo = _num(target.get("minutesMin"), 0)
    hi = _num(target.get("minutesMax"), 0)
    if lo > 0 and hi > 0:
        total_min = total_seconds / 60.0
        if total_min < lo * 0.75 or total_min > hi * 1.25:
            add("P1", "DURATION_MISMATCH",
                f"流程图总时长 {total_min:.1f} 分钟，与目标区间 {lo:g}–{hi:g} 偏差超过 25%")
        elif total_min < lo * 0.9 or total_min > hi * 1.1:
            add("P2", "DURATION_DRIFT",
                f"流程图总时长 {total_min:.1f} 分钟，与目标区间 {lo:g}–{hi:g} 有 10% 以上偏差")

    # 12. 流程结构
    referenced = {n.get("areaId") for n in nodes}
    for area in areas:
        aid = area.get("id")
        if aid and aid not in referenced:
            add("P1", "AREA_UNUSED", f"区域 {aid} 没有被任何流程节点引用，可能是留空或漏写", aid)

    incoming: set = set()
    outgoing: set = set()
    for edge in edges:
        src, dst = edge.get("from"), edge.get("to")
        if not src or not dst:
            continue
        outgoing.add(src)
        incoming.add(dst)
        if edge_direction(edge) == "two-way":
            # 双向边：两个方向都能走，结构判断上要补齐反向
            outgoing.add(dst)
            incoming.add(src)
    # 起点统计排除可选节点：可选节点没有入边是常态（侧支、隐藏房）
    roots = [n.get("id") for n in nodes
             if n.get("id") not in incoming and not is_optional(n)]
    if len(roots) > 1:
        add("P2", "MULTI_ROOT", f"流程图有 {len(roots)} 个起点：{'、'.join(map(str, roots))}")
    beats = [n for n in nodes if n.get("role") not in FLOW_NODE_ROLES]
    boundaries = [n for n in nodes if n.get("role") in FLOW_NODE_ROLES]
    if beats and not boundaries:
        add("P2", "FLOW_NO_BOUNDARY",
            "流程图没有段落边界圆节点（role: start/junction/end）；按图例应标出段落开头/结尾/交界")
    for node in nodes:
        nid = node.get("id")
        role = node.get("role")
        if role == "start" and nid in incoming:
            add("P2", "ROLE_MISMATCH", f"段落开头节点 {nid} 不应有入边", nid)
        if role == "end" and nid in outgoing:
            add("P2", "ROLE_MISMATCH", f"段落结尾节点 {nid} 不应有出边", nid)
        if role == "junction" and (nid not in incoming or nid not in outgoing):
            add("P2", "ROLE_MISMATCH", f"段落交界节点 {nid} 应同时有入边和出边", nid)
        if (nid and nid not in outgoing and node.get("type") not in ("transition", "climax")
                and role != "end" and not is_optional(node)):
            add("P2", "DEAD_END", f"流程节点 {nid} 没有出边，也不是收尾类型（transition/climax/role=end）", nid)

    # 13. 地形与资源
    for region in regions:
        rid = region.get("id", "?")
        region_aid = region.get("areaId")
        if not _is_blank_area_ref(region_aid) and region_aid not in area_map:
            add("P0", "MISSING_AREA", f"地形区域 {rid} 引用了不存在的区域 {region_aid!r}", rid)
        if _num(region.get("height"), 0) <= 0:
            add("P1", "BAD_TERRAIN", f"地形区域 {rid} 的 height 应为正数", rid)
        polygon = region.get("polygon")
        if not isinstance(polygon, list) or len(polygon) < 3:
            add("P1", "BAD_TERRAIN", f"地形区域 {rid} 需要至少 3 个顶点的 polygon", rid)

    # 13.1 水域（waterBodies[]，TASK-057 §6-2 / §6-6）：平行顶层集合，
    # 不进 areas / shapes / markers，也不注册进 content-classes.json；老关卡没有这个键照旧。
    water_bodies_raw = doc.get("waterBodies")
    if water_bodies_raw is not None:
        if not isinstance(water_bodies_raw, list):
            add("P1", "TERRAIN_WATER_BODIES_BAD", "waterBodies 应为数组（元素含 id / kind / path 或 polygon）")
        else:
            seen_water_ids = set()
            for index, body in enumerate(water_bodies_raw):
                if not isinstance(body, dict):
                    add("P1", "TERRAIN_WATER_BODIES_BAD", f"waterBodies[{index}] 不是对象")
                    continue
                wid = body.get("id")
                wid_text = wid.strip() if isinstance(wid, str) else ""
                if not wid_text:
                    add("P0", "TERRAIN_WATER_ID_DUP", f"水域 waterBodies[{index}] 缺少 id")
                    label = f"waterBodies[{index}]"
                elif wid_text in seen_water_ids:
                    add("P0", "TERRAIN_WATER_ID_DUP", f"水域 id 重复：{wid_text}", wid_text)
                    label = wid_text
                else:
                    seen_water_ids.add(wid_text)
                    label = wid_text
                kind = body.get("kind")
                if kind not in WATER_KINDS:
                    add("P1", "TERRAIN_WATER_KIND_UNKNOWN",
                        f"水域 {label} 的 kind 未知：{kind!r}（应为 river/canal/pool/sea）", label)
                    continue
                if kind in WATER_PATH_KINDS:
                    path = body.get("path")
                    if path is None:
                        add("P0", "TERRAIN_WATER_GEOMETRY_MISSING", f"水域 {label}（{kind}）缺少 path")
                    elif not isinstance(path, list):
                        add("P1", "TERRAIN_WATER_GEOMETRY_BAD",
                            f"水域 {label}（{kind}）的 path 应为 [[x,y,z], ...]", label)
                    elif len(path) < 2:
                        add("P0", "TERRAIN_WATER_GEOMETRY_MISSING",
                            f"水域 {label}（{kind}）的 path 少于 2 点")
                    elif not all(isinstance(point, (list, tuple)) and len(point) == 3
                                 and all(_is_finite_number(c) for c in point) for point in path):
                        add("P1", "TERRAIN_WATER_GEOMETRY_BAD",
                            f"水域 {label}（{kind}）的 path 每点应为 [x, y, z] 三个数值（z = 水位）", label)
                    width = body.get("width")
                    if width is None:
                        add("P0", "TERRAIN_WATER_GEOMETRY_MISSING",
                            f"水域 {label}（{kind}）缺少 width（河道宽度，米）")
                    elif not _is_finite_number(width):
                        add("P1", "TERRAIN_WATER_GEOMETRY_BAD",
                            f"水域 {label}（{kind}）的 width 应为正数（米）", label)
                    elif _num(width) <= 0:
                        add("P0", "TERRAIN_WATER_GEOMETRY_MISSING",
                            f"水域 {label}（{kind}）的 width 必须 > 0")
                    if "polygon" in body:
                        add("P2", "TERRAIN_WATER_FIELD_UNUSED",
                            f"水域 {label}（{kind}）不使用 polygon（只有 pool / sea 用）", label)
                else:
                    polygon = body.get("polygon")
                    if polygon is None:
                        add("P0", "TERRAIN_WATER_GEOMETRY_MISSING", f"水域 {label}（{kind}）缺少 polygon")
                    elif not isinstance(polygon, list):
                        add("P1", "TERRAIN_WATER_GEOMETRY_BAD",
                            f"水域 {label}（{kind}）的 polygon 应为 [[x,y], ...]", label)
                    elif len(polygon) < 3:
                        add("P0", "TERRAIN_WATER_GEOMETRY_MISSING",
                            f"水域 {label}（{kind}）的 polygon 顶点少于 3 个")
                    elif not all(isinstance(point, (list, tuple)) and len(point) == 2
                                 and all(_is_finite_number(c) for c in point) for point in polygon):
                        add("P1", "TERRAIN_WATER_GEOMETRY_BAD",
                            f"水域 {label}（{kind}）的 polygon 每点应为 [x, y] 两个数值", label)
                    level = body.get("level")
                    if level is None:
                        add("P0", "TERRAIN_WATER_GEOMETRY_MISSING",
                            f"水域 {label}（{kind}）缺少 level（池面 / 海平面高度）")
                    elif not _is_finite_number(level):
                        add("P1", "TERRAIN_WATER_GEOMETRY_BAD",
                            f"水域 {label}（{kind}）的 level 应为数字（米）", label)
                    if "path" in body:
                        add("P2", "TERRAIN_WATER_FIELD_UNUSED",
                            f"水域 {label}（{kind}）不使用 path（只有 river / canal 用）", label)

    for res in resources:
        if res.get("cat") not in RESOURCE_CATS:
            add("P1", "ENUM_UNKNOWN", f"资源 {res.get('name')!r} 的 cat 未知：{res.get('cat')!r}", res.get("name"))
        if res.get("state") not in RESOURCE_STATES:
            add("P1", "ENUM_UNKNOWN", f"资源 {res.get('name')!r} 的 state 未知：{res.get('state')!r}", res.get("name"))
        if res.get("state") in ("reuse", "modify") and not str(res.get("path") or "").startswith("/Game/"):
            add("P1", "RESOURCE_NO_PATH", f"资源 {res.get('name')!r} 标记为 {res.get('state')}，但缺少 /Game/ 路径", res.get("name"))
        if _num(res.get("count"), 0) < 0:
            add("P1", "BAD_COUNT", f"资源 {res.get('name')!r} 的 count 不能为负", res.get("name"))

    # 14. 图例与 id 约定
    used_kinds = {s.get("kind") for s in shapes}
    for kind in used_kinds:
        if kind and kind not in (doc.get("legend") or {}):
            add("P2", "LEGEND_MISSING", f"图例缺少形状类型 {kind}")

    # 14.1 视图外观（legend 透明度 + view）：只影响工作台显示，坏值不让构建失败。
    for kind, entry in (doc.get("legend") or {}).items():
        if not isinstance(entry, dict):
            continue
        for key in ("opacity2d", "opacity3d"):
            if key in entry and not (isinstance(entry.get(key), (int, float)) and 0 <= float(entry[key]) <= 1):
                add("P1", "BAD_VIEW_OPACITY", f"图例 {kind!r} 的 {key} 必须是 0–1 的数字")
    view_raw = doc.get("view")
    if view_raw is not None:
        if not isinstance(view_raw, dict):
            add("P1", "BAD_VIEW", "view 必须是对象")
        else:
            overlay_raw = view_raw.get("overlay")
            if overlay_raw is not None and not isinstance(overlay_raw, dict):
                add("P1", "BAD_VIEW_OVERLAY", "view.overlay 必须是对象")
            elif isinstance(overlay_raw, dict):
                for kind in ("area", "scene", "component", "other"):
                    entry = overlay_raw.get(kind)
                    if entry is None:
                        continue
                    if not isinstance(entry, dict):
                        add("P1", "BAD_VIEW_OVERLAY", f"view.overlay.{kind} 必须是对象")
                        continue
                    if "color" in entry and not _is_view_color(entry.get("color")):
                        add("P2", "BAD_VIEW_COLOR", f"view.overlay.{kind}.color 必须是 #rrggbb 或 0–1 三分量")
                    for key in ("opacity2d", "opacity3d"):
                        if key in entry and not (isinstance(entry.get(key), (int, float)) and 0 <= float(entry[key]) <= 1):
                            add("P1", "BAD_VIEW_OPACITY", f"view.overlay.{kind}.{key} 必须是 0–1 的数字")

    id_pattern = re.compile(r"^[A-Za-z]+\d+$")
    for item in list(nodes) + list(shapes) + list(markers):
        iid = item.get("id")
        if iid and not id_pattern.match(str(iid)):
            add("P2", "ID_CONVENTION", f"id {iid!r} 不符合 <字母前缀><数字> 约定", iid)

    # 15. 多层（areas[].floors，阶段 9；口径见 data-model.md §3.13）
    for area in areas:
        aid = str(area.get("id") or "?")
        floors = area.get("floors")
        if floors is None:
            continue
        if not isinstance(floors, list):
            add("P1", "FLOOR_BAD", f"区域 {aid} 的 floors 应为数组", aid)
            continue
        box = _aabb(area)
        levels: List[float] = []
        for idx, item in enumerate(floors):
            if not isinstance(item, dict) or not _is_finite_number(item.get("z")):
                add("P1", "FLOOR_BAD", f"区域 {aid} 的 floors[{idx}] 缺少合法 z（米）", aid)
                continue
            z = float(item["z"])
            if any(abs(z - other) <= TOL_Z_OVERLAP for other in levels):
                add("P1", "FLOOR_Z_DUP", f"区域 {aid} 有两层标高都是 {z} m", aid)
            levels.append(z)
            if valid_aabb(box) and not (box[4] - TOL_MARKER_Z <= z <= box[5] + TOL_MARKER_Z):
                add("P1", "FLOOR_Z_BAD",
                    f"区域 {aid} 的第 {idx + 1} 层 z={z} 不在区域 z 范围 {box[4]}~{box[5]} 内", aid)
        if len(levels) >= 2:
            local_kinds = {s.get("kind") for s in shapes if str(s.get("areaId")) == aid}
            has_vertical = bool(local_kinds & {"stair", "ramp", "platform"})
            if not has_vertical:
                add("P1", "FLOOR_CONNECTION_MISSING",
                    f"区域 {aid} 有 {len(levels)} 层，但区内没有梯/坡/平台", aid)

    # 16. 网状路线（routeNodes / routeEdges，阶段 13；口径见 data-model.md §3.14）
    # 旧 routes[]（节点序列 / 区域序列）在 normalize 里由 level_migrate.migrate_routes_to_graph
    # 迁成图；这里只校验新结构：routeProblems + 准出四条 + 情绪词门槛（与 route-graph.js 同口径）。
    for level, code, message, ref_id in route_problems(doc):
        add(level, code, message, ref_id)
    for level, code, message, ref_id in route_gate_problems(doc):
        add(level, code, message, ref_id)
    emotion_gate = route_emotion_gate(doc)
    if not emotion_gate["ok"]:
        missing = []
        if not emotion_gate["hasTense"]:
            missing.append("「紧张」或「压迫」")
        if not emotion_gate["hasRelax"]:
            missing.append("「放松」")
        add("P1", "ROUTE_EMOTION_GATE",
            f"整关路线节点情绪词缺少 {'、'.join(missing)}（需同时有「紧张」或「压迫」和「放松」，按词判、不排序）")

    # 17. 剖面（sections，阶段 12；口径见 data-model.md §3.15）
    sections = doc.get("sections")
    if sections is not None:
        if not isinstance(sections, list):
            add("P1", "SECTION_BAD", "sections 应为数组")
            sections = []
        section_ids = set()
        for idx, sec in enumerate(sections):
            if not isinstance(sec, dict) or not sec.get("id"):
                add("P1", "SECTION_BAD", f"sections[{idx}] 缺少 id")
                continue
            sid = str(sec["id"])
            if sid in section_ids:
                add("P0", "DUP_ID", f"sections 中 id 重复：{sid}", sid)
            section_ids.add(sid)
            aid = str(sec.get("areaId") or "")
            area = area_map.get(aid)
            if _is_blank_area_ref(sec.get("areaId")):
                # 空区域引用合法：不做区域归属与剖切范围检查。
                continue
            if not aid or area is None:
                add("P1", "SECTION_AREA_UNKNOWN", f"剖面 {sid} 的 areaId {aid!r} 不存在", sid)
                continue
            axis = sec.get("axis")
            if axis not in ("x", "y"):
                add("P1", "SECTION_ENUM", f"剖面 {sid} 的 axis 未知：{axis!r}（应为 x/y）", sid)
                continue
            at = sec.get("at")
            box = _aabb(area)
            if not _is_finite_number(at) or not valid_aabb(box):
                add("P1", "SECTION_BAD", f"剖面 {sid} 缺合法 at（米）", sid)
                continue
            lo, hi = (box[0], box[1]) if axis == "x" else (box[2], box[3])
            if not (lo - TOL_MARKER_AREA <= float(at) <= hi + TOL_MARKER_AREA):
                add("P1", "SECTION_OUT_OF_AREA",
                    f"剖面 {sid} 的 {axis}={at} 不在区域 {aid} 的 {axis} 范围 {lo}~{hi} 内", sid)

    # 11. 逻辑链（triggerZones[]，TASK-051 §6.1 / §6.3）
    # 触发区是与 birdseye.markers / encounters 平级的顶层集合：不进 areas / shapes / markers，
    # 不产生楼层（§12-A7：也不注册进 content-classes.json）。
    trigger_zones_raw = doc.get("triggerZones")
    zone_map: Dict[str, Dict[str, Any]] = {}
    if trigger_zones_raw is not None:
        if not isinstance(trigger_zones_raw, list):
            add("P1", "LOGIC_ZONES_BAD", "triggerZones 应为数组")
        else:
            for entry in trigger_zones_raw:
                if not isinstance(entry, dict):
                    add("P1", "LOGIC_ZONES_BAD", "triggerZones 里有非对象元素")
                    continue
                zid = entry.get("id")
                if not isinstance(zid, str) or not zid.strip():
                    add("P1", "LOGIC_ZONES_BAD", f"触发区缺少 id：{entry!r}")
                    continue
                zid = zid.strip()
                if zid in zone_map:
                    add("P0", "LOGIC_ZONE_ID_DUP", f"触发区 id 重复：{zid}", zid)
                    continue
                if "name" in entry and entry.get("name") is not None and not isinstance(entry.get("name"), str):
                    add("P1", "LOGIC_ZONE_NAME_BAD", f"触发事件 {zid} 的 name 应为文字（选填）", zid)
                zone_map[zid] = entry

    # 第二遍：先收齐全部触发区，再逐区查——「指向另一个触发区」的存在性与声明顺序无关。
    zone_edges: Dict[str, List[str]] = {}
    summon_event_owner: Dict[str, str] = {}
    for zid, entry in zone_map.items():
        box = entry.get("box")
        if (not isinstance(box, dict) or not _valid_triple(box.get("center"))
                or not _positive_triple(box.get("size"))):
            add("P0", "LOGIC_ZONE_BOX_BAD",
                f"触发区 {zid} 的 box 应为 {{center:[x,y,z], size:[w,d,h]}}（米，尺寸每项 > 0）", zid)

        # 11.1 目标：断链 / 指向不存在 / 类型不符 / 顺序非法；顺带收链图的边
        targets_raw = entry.get("targets")
        if not isinstance(targets_raw, list) or not targets_raw:
            add("P0", "LOGIC_ZONE_NO_TARGET", f"触发区 {zid} 没有任何目标（断链）", zid)
            targets_raw = []
        orders: List[int] = []
        orders_clean = True
        zone_edges[zid] = []
        for index, target in enumerate(targets_raw):
            if not isinstance(target, dict):
                orders_clean = False
                add("P0", "LOGIC_TARGET_TYPE_BAD",
                    f"触发区 {zid} 的第 {index} 个目标应为对象（含 ref / type / order）", zid)
                continue
            target_order = target.get("order")
            if isinstance(target_order, bool) or not isinstance(target_order, int):
                orders_clean = False
                add("P0", "LOGIC_ORDER_BAD",
                    f"触发区 {zid} 的目标 {target.get('ref')!r} 的 order 应为整数，"
                    f"实际为 {target_order!r}", zid)
            else:
                orders.append(target_order)
            ttype = target.get("type")
            tref = target.get("ref")
            # 判断顺序（TASK-051-B §12-A4）：先查 type，再做 show / audio 豁免，
            # 最后才查 ref 是否非空——show / audio 的 ref 允许为空（§12-A3）。
            tref_text = tref.strip() if isinstance(tref, str) else tref
            if ttype not in TRIGGER_TARGET_TYPES:
                add("P0", "LOGIC_TARGET_TYPE_BAD",
                    f"触发区 {zid} 的目标 {tref_text} 的 type 未知：{ttype!r}"
                    f"（应为 zone/show/audio/summon）", zid)
                continue
            if ttype in ("show", "audio"):
                # 本轮预留（§6.2 / §12-A2）：校验允许存在，引擎侧跳过并记报告，不解析 ref
                continue
            if not isinstance(tref, str) or not tref.strip():
                add("P0", "LOGIC_TARGET_UNKNOWN", f"触发区 {zid} 的第 {index} 个目标缺少 ref", zid)
                continue
            tref = tref.strip()
            if ttype == "zone":
                if tref not in zone_map:
                    add("P0", "LOGIC_TARGET_UNKNOWN",
                        f"触发区 {zid} 的目标 type=zone 指向不存在的触发区 {tref}", zid)
                else:
                    zone_edges[zid].append(tref)
                continue
            if ttype == "summon":
                target_marker = marker_map.get(tref)
                if not target_marker or target_marker.get("tier") != TRIGGER_SUMMON_TIER:
                    add("P0", "LOGIC_TARGET_UNKNOWN",
                        f"触发区 {zid} 的触发召唤目标 {tref!r} 不是触发召唤点", zid)
                elif tref in summon_event_owner and summon_event_owner[tref] != zid:
                    add("P1", "LOGIC_SUMMON_MULTI_PARENT",
                        f"触发召唤点 {tref} 同时关联到多个触发事件："
                        f"{summon_event_owner[tref]}、{zid}", zid)
                else:
                    summon_event_owner[tref] = zid
        if orders_clean and orders and sorted(orders) != list(range(len(orders))):
            add("P0", "LOGIC_ORDER_BAD",
                f"触发区 {zid} 的目标 order 应为从 0 起唯一递增的整数，实际为 {orders}", zid)

        # 11.2 条件：kind 两值 / 缺 ref / 引用不存在
        conditions_raw = entry.get("conditions")
        if conditions_raw is None:
            conditions_raw = []
        elif not isinstance(conditions_raw, list):
            add("P0", "LOGIC_CONDITION_INCOMPLETE",
                f"触发区 {zid} 的 conditions 应为数组（缺省 = 无条件）", zid)
            conditions_raw = []
        for index, cond in enumerate(conditions_raw):
            if not isinstance(cond, dict):
                add("P0", "LOGIC_CONDITION_INCOMPLETE",
                    f"触发区 {zid} 的第 {index} 个条件应为对象（含 kind / ref）", zid)
                continue
            cond_kind = cond.get("kind")
            if cond_kind not in TRIGGER_CONDITION_KINDS:
                add("P0", "LOGIC_CONDITION_KIND_BAD",
                    f"触发区 {zid} 的第 {index} 个条件 kind 未知：{cond_kind!r}"
                    f"（应为 key）", zid)
                continue
            cond_ref = cond.get("ref")
            if not isinstance(cond_ref, str) or not cond_ref.strip():
                add("P0", "LOGIC_CONDITION_INCOMPLETE",
                    f"触发区 {zid} 的 {cond_kind} 条件缺少 ref", zid)
                continue
            cond_ref = cond_ref.strip()
            if cond_kind == "key":
                if cond_ref not in marker_map:
                    add("P0", "LOGIC_CONDITION_UNKNOWN",
                        f"触发区 {zid} 的 key 条件 ref={cond_ref} 不指向任何标记", zid)

    # 11.3 链图环检测（§6.3 定义写死）：节点 = 触发区 + 目标标记；边 = targets[]；
    # 条件引用（conditions[].ref）不参与；两条链共用一个目标是扇入，不算环；自环也算环。
    # 三色 DFS（白 = 未访问 / 灰 = 在当前路径上 / 黑 = 已完成）：踩到灰节点即有向环。
    if zone_map:
        WHITE, GRAY, BLACK = 0, 1, 2
        color: Dict[str, int] = {}
        for zid, out_edges in zone_edges.items():
            color.setdefault(zid, WHITE)
            for nxt in out_edges:
                color.setdefault(nxt, WHITE)
        reported_cycles = set()
        path: List[str] = []

        def _visit(node: str) -> None:
            color[node] = GRAY
            path.append(node)
            for nxt in zone_edges.get(node, []):
                tint = color.get(nxt, WHITE)
                if tint == WHITE:
                    _visit(nxt)
                elif tint == GRAY:
                    cycle = path[path.index(nxt):]
                    signature = frozenset(cycle)
                    if signature in reported_cycles:
                        continue
                    reported_cycles.add(signature)
                    if len(cycle) == 1:
                        add("P0", "LOGIC_CHAIN_CYCLE",
                            f"逻辑链存在自环：触发区 {cycle[0]} 指向自己", cycle[0])
                    else:
                        add("P0", "LOGIC_CHAIN_CYCLE",
                            "逻辑链存在有向环：" + " → ".join(cycle + [cycle[0]]), cycle[0])
            path.pop()
            color[node] = BLACK

        for zid in sorted(zone_edges):
            if color.get(zid, WHITE) == WHITE:
                _visit(zid)

    # 12. 关卡引导（体验层，2026-12-19）：引导目的 = 地图落点 + 目的分类 + 一句意图
    # + 关联的实现方式（内容标记 / 构件 / 水域，每个带角色）+ 有效性结论 + 完成度。
    # 顶层 guides[] / guideCategories[] 可缺省（老关卡照常）；词表来自 scripts/guide-types.json。
    guide_cat_ids = set(GUIDE_DEFAULT_CATEGORY_IDS)
    cats_raw = doc.get("guideCategories")
    if cats_raw is not None:
        if not isinstance(cats_raw, list):
            add("P1", "GUIDE_CATEGORIES_BAD", "guideCategories 应为数组")
        else:
            seen_cat = set()
            for index, cat in enumerate(cats_raw):
                if not isinstance(cat, dict):
                    add("P1", "GUIDE_CATEGORY_BAD", f"guideCategories[{index}] 不是对象")
                    continue
                cid = cat.get("id")
                if not isinstance(cid, str) or not cid.strip():
                    add("P1", "GUIDE_CATEGORY_BAD", f"guideCategories[{index}] 缺少 id")
                    continue
                if cid in seen_cat:
                    add("P1", "GUIDE_CATEGORY_DUP", f"目的分类 id 重复：{cid}", cid)
                    continue
                seen_cat.add(cid)
                cname = cat.get("name")
                if not isinstance(cname, str) or not cname.strip():
                    add("P1", "GUIDE_CATEGORY_BAD", f"目的分类 {cid} 缺少名字", cid)
            guide_cat_ids = seen_cat

    guides_raw = doc.get("guides")
    if guides_raw is not None and not isinstance(guides_raw, list):
        add("P1", "GUIDE_LIST_BAD", "guides 应为数组")
        guides_raw = []
    water_ids = {str(item.get("id")) for item in (doc.get("waterBodies") or [])
                 if isinstance(item, dict) and item.get("id")}
    seen_guide_ids: set = set()
    for gindex, guide in enumerate(guides_raw or []):
        if not isinstance(guide, dict):
            add("P1", "GUIDE_BAD", f"guides[{gindex}] 不是对象")
            continue
        gid = guide.get("id")
        if not isinstance(gid, str) or not gid.strip():
            add("P1", "GUIDE_ID_BAD", f"guides[{gindex}] 缺少 id")
            gid = f"guides[{gindex}]"
        elif gid in seen_guide_ids:
            add("P1", "GUIDE_ID_DUP", f"引导目的 id 重复：{gid}", gid)
            continue
        else:
            seen_guide_ids.add(gid)
        name = guide.get("name")
        if not isinstance(name, str) or not name.strip():
            add("P1", "GUIDE_NAME_MISSING", f"引导目的 {gid} 缺少名称", gid)
        cat = guide.get("category")
        if not isinstance(cat, str) or not cat.strip():
            add("P1", "GUIDE_CATEGORY_MISSING", f"引导目的 {gid} 没有目的分类", gid)
        elif cat not in guide_cat_ids:
            add("P1", "GUIDE_CATEGORY_UNKNOWN", f"引导目的 {gid} 的目的分类不存在：{cat!r}", gid)
        pos = guide.get("pos")
        if not (isinstance(pos, list) and len(pos) == 3
                and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in pos)):
            add("P1", "GUIDE_POS_BAD", f"引导目的 {gid} 的落点 pos 应为三个数（x, y, z）", gid)
        verdict = guide.get("verdict")
        if verdict is not None and (not isinstance(verdict, str) or verdict not in GUIDE_VERDICT_VALUES):
            add("P1", "GUIDE_VERDICT_BAD",
                f"引导目的 {gid} 的有效性未知：{verdict!r}（应为 {GUIDE_VERDICT_HINT}，可缺省 = pending）", gid)
        verdict_note = guide.get("verdictNote")
        if verdict_note is not None and not isinstance(verdict_note, str):
            add("P1", "GUIDE_VERDICT_NOTE_BAD", f"引导目的 {gid} 的 verdictNote 应为字符串", gid)
        if verdict == "invalid" and not (isinstance(verdict_note, str) and verdict_note.strip()):
            add("P1", "GUIDE_VERDICT_NOTE_MISSING", f"引导目的 {gid} 判了无效，必须写一句理由（verdictNote）", gid)
        dev_status = guide.get("devStatus")
        if dev_status is not None and dev_status not in DEV_CHECK_STATUSES:
            add("P1", "GUIDE_DEV_STATUS_BAD",
                f"引导目的 {gid} 的 devStatus 未知：{dev_status!r}（应为 {DEV_CHECK_STATUS_HINT}，可缺省 = 未开始）", gid)
        dev_note = guide.get("devNote")
        if dev_note is not None and not isinstance(dev_note, str):
            add("P1", "GUIDE_DEV_NOTE_BAD", f"引导目的 {gid} 的 devNote 应为字符串", gid)
        # 挂路线节点（nodeId）：允许缺省 = 未绑定；缺省时只出 P2 提示、不报错。
        node_bind = guide.get("nodeId")
        if node_bind is None:
            add("P2", "GUIDE_ROUTE_UNBOUND", f"引导目的 {gid} 未绑定路线节点（只提示，不报错）", gid)
        elif not isinstance(node_bind, str) or not node_bind.strip():
            add("P1", "GUIDE_ROUTE_BAD", f"引导目的 {gid} 的 nodeId 应为非空字符串", gid)
        else:
            nid = node_bind.strip()
            route_node_ids = {_route_or_empty(item.get("id")) for item in route_nodes_of(doc)}
            if nid not in route_node_ids:
                add("P1", "GUIDE_ROUTE_UNKNOWN", f"引导目的 {gid} 挂的路线节点不存在：{nid!r}", gid)

        # 子节点（至少 1 个）：{pos:[x,y,z], role, text?, ref?}；带 ref = 引用现有内容，不带 = 独立节点。
        children = guide.get("children")
        if children is None:
            children = []
        if not isinstance(children, list):
            add("P1", "GUIDE_CHILDREN_BAD", f"引导目的 {gid} 的 children 应为数组", gid)
            children = []
        if not children:
            add("P1", "GUIDE_CHILDREN_EMPTY", f"引导目的 {gid} 至少要有 1 个子节点（children 为空）", gid)
        seen_refs: set = set()
        for ci, child in enumerate(children):
            cname = f"第 {ci + 1} 个子节点"
            if not isinstance(child, dict):
                add("P1", "GUIDE_CHILD_BAD", f"引导目的 {gid} 的{cname}不是对象", gid)
                continue
            cpos = child.get("pos")
            if not (isinstance(cpos, list) and len(cpos) == 3
                    and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in cpos)):
                add("P1", "GUIDE_CHILD_POS_BAD", f"引导目的 {gid} 的{cname} pos 应为三个数（x, y, z）", gid)
            role = child.get("role")
            if not isinstance(role, str) or role not in GUIDE_ROLE_VALUES:
                add("P1", "GUIDE_CHILD_ROLE_BAD",
                    f"引导目的 {gid} 的{cname}角色未知：{role!r}（应为 {GUIDE_ROLE_HINT}）", gid)
            ctext = child.get("text")
            if ctext is not None and not isinstance(ctext, str):
                add("P1", "GUIDE_CHILD_TEXT_BAD", f"引导目的 {gid} 的{cname} text 应为字符串", gid)
            ref = child.get("ref")
            if ref is not None:
                if not isinstance(ref, dict):
                    add("P1", "GUIDE_CHILD_REF_BAD", f"引导目的 {gid} 的{cname} ref 应为对象 {{type, id}}", gid)
                    continue
                rtype = ref.get("type")
                ref_id = ref.get("id")
                if rtype not in GUIDE_LINK_TYPES:
                    add("P1", "GUIDE_CHILD_REF_TYPE_BAD",
                        f"引导目的 {gid} 的{cname}引用类型未知：{rtype!r}（应为 marker/shape/water）", gid)
                    continue
                if not isinstance(ref_id, str) or not ref_id.strip():
                    add("P1", "GUIDE_CHILD_REF_BAD", f"引导目的 {gid} 的{cname}引用缺少 id", gid)
                    continue
                key = (rtype, ref_id)
                if key in seen_refs:
                    add("P1", "GUIDE_CHILD_DUP", f"引导目的 {gid} 重复引用了 {rtype} {ref_id}", gid)
                    continue
                seen_refs.add(key)
                if rtype == "marker" and ref_id not in marker_map:
                    add("P1", "GUIDE_CHILD_REF_MISSING", f"引导目的 {gid} 的{cname}引用的标记 {ref_id} 已不存在", gid)
                elif rtype == "shape" and ref_id not in shape_map:
                    add("P1", "GUIDE_CHILD_REF_MISSING", f"引导目的 {gid} 的{cname}引用的构件 {ref_id} 已不存在", gid)
                elif rtype == "water" and ref_id not in water_ids:
                    add("P1", "GUIDE_CHILD_REF_MISSING", f"引导目的 {gid} 的{cname}引用的水域 {ref_id} 已不存在", gid)

    # 12.5 目标设计（体验层，2026-12-30 用户定稿）：顶层 goalDesign 可缺省（老关卡照常）。
    #     长期目标 1 句 + 中期目标（文字 + 地图外的一个手工点）+ 短期目标 = 既有引导项（guides[].midGoalId）。
    #     缺文字 / 缺位置 / 没挂引导项都是草稿「待补」（不报错，由阶段查看提示）；坏形状与点落在地图内才报 P1。
    goal_design = doc.get("goalDesign")
    goal_mid_ids: set = set()
    if goal_design is not None:
        if not isinstance(goal_design, dict):
            add("P1", "GOAL_DESIGN_BAD", "goalDesign 应为对象")
        else:
            goal_long = goal_design.get("longTerm")
            if goal_long is not None and not isinstance(goal_long, str):
                add("P1", "GOAL_LONG_BAD", "goalDesign.longTerm 应为字符串（一句话）")
            goal_height = goal_design.get("midHeight")
            if goal_height is not None and not (_is_finite_number(goal_height) and float(goal_height) >= 0):
                add("P1", "GOAL_HEIGHT_BAD",
                    f"goalDesign.midHeight 应为不小于 0 的数字（米），实际为 {goal_height!r}")
            goal_mids = goal_design.get("midGoals")
            if goal_mids is not None and not isinstance(goal_mids, list):
                add("P1", "GOAL_MIDS_BAD", "goalDesign.midGoals 应为数组")
                goal_mids = []
            # 整关可玩区域合起来的最外矩形（只看 areas；没有区域再看概括图构件的 aabb）。
            goal_boxes = []
            for area in (doc.get("areas") or []):
                if isinstance(area, dict) and valid_aabb(area.get("aabb")):
                    goal_boxes.append(area["aabb"])
            if not goal_boxes:
                for shape in ((doc.get("birdseye") or {}).get("shapes") or []):
                    if isinstance(shape, dict) and valid_aabb(shape.get("aabb")):
                        goal_boxes.append(shape["aabb"])
            goal_outer = None
            if goal_boxes:
                goal_outer = (
                    min(float(b[0]) for b in goal_boxes), max(float(b[1]) for b in goal_boxes),
                    min(float(b[2]) for b in goal_boxes), max(float(b[3]) for b in goal_boxes),
                )
            for mid_index, mid in enumerate(goal_mids or []):
                if not isinstance(mid, dict):
                    add("P1", "GOAL_MID_BAD", f"goalDesign.midGoals[{mid_index}] 不是对象")
                    continue
                mid_id = mid.get("id")
                if not isinstance(mid_id, str) or not mid_id.strip():
                    add("P1", "GOAL_MID_ID_BAD", f"goalDesign.midGoals[{mid_index}] 缺少 id")
                    mid_label = f"goalDesign.midGoals[{mid_index}]"
                else:
                    mid_label = mid_id
                    if mid_id in goal_mid_ids:
                        add("P1", "GOAL_MID_ID_DUP", f"中期目标 id 重复：{mid_id}", mid_id)
                    else:
                        goal_mid_ids.add(mid_id)
                mid_text = mid.get("text")
                if mid_text is not None and not isinstance(mid_text, str):
                    add("P1", "GOAL_MID_TEXT_BAD", f"中期目标 {mid_label} 的 text 应为字符串", mid_label)
                mid_pos = mid.get("pos")
                if mid_pos is not None:
                    pos_ok = (isinstance(mid_pos, list) and len(mid_pos) == 3
                              and all(_is_finite_number(v) for v in mid_pos))
                    if not pos_ok:
                        add("P1", "GOAL_MID_POS_BAD",
                            f"中期目标 {mid_label} 的 pos 应为三个数（x, y, z）", mid_label)
                    elif goal_outer is not None:
                        gx, gy = float(mid_pos[0]), float(mid_pos[1])
                        if not (gx < goal_outer[0] or gx > goal_outer[1]
                                or gy < goal_outer[2] or gy > goal_outer[3]):
                            add("P1", "GOAL_MID_POS_INSIDE",
                                f"中期目标 {mid_label} 必须放在整张地图之外（可玩范围最外矩形之外）", mid_label)

    # 引导项归属（短期目标 = 引导项；guides[].midGoalId 指向 midGoals[].id；一个引导项同时只属于一条）。
    for guide in (guides_raw or []):
        if not isinstance(guide, dict):
            continue
        mid_bind = guide.get("midGoalId")
        if mid_bind is None:
            continue
        bind_guide_id = guide.get("id") if isinstance(guide.get("id"), str) else ""
        bind_label = bind_guide_id or "引导项"
        if not isinstance(mid_bind, str) or not mid_bind.strip():
            add("P1", "GUIDE_MID_GOAL_BAD", f"引导目的 {bind_label} 的 midGoalId 应为非空字符串", bind_guide_id)
        elif mid_bind.strip() not in goal_mid_ids:
            add("P1", "GUIDE_MID_GOAL_UNKNOWN",
                f"引导目的 {bind_label} 挂的中期目标不存在：{mid_bind!r}", bind_guide_id)

    # 13. 阶段查看（2026-12-20；工作台自用，可选顶层 stageCheck，只校验形状）。
    stage_check_raw = doc.get("stageCheck")
    if stage_check_raw is not None:
        if not isinstance(stage_check_raw, dict):
            add("P1", "STAGE_CHECK_BAD", "stageCheck 应为对象")
        else:
            sc_items = stage_check_raw.get("items")
            if sc_items is not None and not isinstance(sc_items, dict):
                add("P1", "STAGE_CHECK_BAD", "stageCheck.items 应为对象（id → 状态记录）")
            elif isinstance(sc_items, dict):
                for sc_id, sc_rec in sc_items.items():
                    if not isinstance(sc_rec, dict):
                        add("P1", "STAGE_CHECK_BAD", f"stageCheck.items[{sc_id!r}] 应为对象")
                        continue
                    sc_status = sc_rec.get("status")
                    if sc_status is not None and sc_status not in STAGE_CHECK_STATUSES:
                        add("P1", "STAGE_CHECK_BAD",
                            f"stageCheck.items[{sc_id!r}].status 未知：{sc_status!r}（应为 {STAGE_CHECK_STATUS_HINT}）")
                    sc_note = sc_rec.get("note")
                    if sc_note is not None and not isinstance(sc_note, str):
                        add("P1", "STAGE_CHECK_BAD", f"stageCheck.items[{sc_id!r}].note 应为字符串")
                    sc_recheck = sc_rec.get("recheck")
                    if sc_recheck is not None and not isinstance(sc_recheck, bool):
                        add("P1", "STAGE_CHECK_BAD", f"stageCheck.items[{sc_id!r}].recheck 应为布尔值")

    # 14. 整关自然光（2026-12-27；可选顶层 sunlight，口径见 data-model.md §3.22）。
    #     缺省不写这个键（老关卡照常，不新增任何告警）；只校验形状 / 枚举 / 取值范围，不判验收。
    sunlight_raw = doc.get("sunlight")
    if sunlight_raw is not None:
        if not isinstance(sunlight_raw, dict):
            add("P1", "SUNLIGHT_BAD", "sunlight 应为对象")
        else:
            for key in sorted(sunlight_raw):
                if key not in SUNLIGHT_FIELDS:
                    add("P2", "SUNLIGHT_UNKNOWN_FIELD", f"sunlight.{key} 未知字段（已忽略）")
            sun_mode = sunlight_raw.get("mode")
            if sun_mode is not None and sun_mode not in SUNLIGHT_MODES:
                add("P1", "SUNLIGHT_MODE_UNKNOWN",
                    f"sunlight.mode 未知：{sun_mode!r}（应为 uniform/natural；坏值按默认 uniform）")
            sun_preset = sunlight_raw.get("preset")
            if sun_preset is not None and sun_preset not in SUNLIGHT_PRESETS:
                add("P1", "SUNLIGHT_PRESET_UNKNOWN",
                    f"sunlight.preset 未知：{sun_preset!r}（应为 day/night/custom；坏值按默认 day）")
            effective_preset = sun_preset if sun_preset in SUNLIGHT_PRESETS else "day"
            if effective_preset == "custom":
                for key in SUNLIGHT_PARAM_KEYS:
                    value = sunlight_raw.get(key)
                    if value is None:
                        add("P1", "SUNLIGHT_PARAM_MISSING",
                            f"sunlight.preset=custom 缺少显式参数 {key}")
                    elif key == "skyColor":
                        ok = (isinstance(value, (list, tuple)) and len(value) == 3
                              and all(_is_finite_number(c) and 0 <= float(c) <= 255 for c in value))
                        if not ok:
                            add("P1", "SUNLIGHT_PARAM_BAD",
                                f"sunlight.skyColor 应为 [r,g,b]（每项 0–255 的数字），实际为 {value!r}")
                    else:
                        low, high = SUNLIGHT_RANGES[key]
                        ok = (_is_finite_number(value) and float(value) >= low
                              and (high is None or float(value) <= high))
                        if not ok:
                            hint = f"{low:g}–{high:g}" if high is not None else f"≥ {low:g}"
                            add("P1", "SUNLIGHT_PARAM_BAD",
                                f"sunlight.{key} 应为 {hint} 的数字，实际为 {value!r}")
                # 可选 floorLight / sunIntensity / sunColor：不进必填集合；写了就得合法
                # （floorLight / sunIntensity：≥ 0 的有限数，不设上限；sunColor：与 skyColor 同款 [r,g,b]）。
                for key in SUNLIGHT_OPTIONAL_KEYS:
                    value = sunlight_raw.get(key)
                    if value is None:
                        continue
                    if key == "sunColor":
                        ok = (isinstance(value, (list, tuple)) and len(value) == 3
                              and all(_is_finite_number(c) and 0 <= float(c) <= 255 for c in value))
                        if not ok:
                            add("P1", "SUNLIGHT_PARAM_BAD",
                                f"sunlight.sunColor 应为 [r,g,b]（每项 0–255 的数字），实际为 {value!r}")
                        continue
                    low, high = SUNLIGHT_RANGES[key]
                    ok = (_is_finite_number(value) and float(value) >= low
                          and (high is None or float(value) <= high))
                    if not ok:
                        hint = f"{low:g}–{high:g}" if high is not None else f"≥ {low:g}"
                        add("P1", "SUNLIGHT_PARAM_BAD",
                            f"sunlight.{key} 应为 {hint} 的数字，实际为 {value!r}")
            else:
                # preset = day / night：六字段 + 可选 floorLight / sunIntensity / sunColor 不生效（坏值忽略用默认），只提示 P2。
                for key in SUNLIGHT_PARAM_KEYS + SUNLIGHT_OPTIONAL_KEYS:
                    if sunlight_raw.get(key) is not None:
                        add("P2", "SUNLIGHT_PARAM_IGNORED",
                            f"sunlight.preset={effective_preset} 时 {key} 不生效（已忽略；"
                            "本关要覆盖参数请设 preset=custom）")

    order = {"P0": 0, "P1": 1, "P2": 2}
    issues.sort(key=lambda it: (order.get(it.level, 9), it.code, it.ref_id))
    return issues


def summarize(issues: Iterable[Issue]) -> Dict[str, int]:
    counts = {"P0": 0, "P1": 0, "P2": 0}
    for issue in issues:
        counts[issue.level] = counts.get(issue.level, 0) + 1
    return counts


def format_text(issues: Sequence[Issue], source: str = "") -> str:
    counts = summarize(issues)
    lines = []
    if source:
        lines.append(f"校验对象：{source}")
    lines.append(f"结果：P0 {counts['P0']} ｜ P1 {counts['P1']} ｜ P2 {counts['P2']}")
    if not issues:
        lines.append("没有发现问题。")
        return "\n".join(lines)
    for level in ("P0", "P1", "P2"):
        group = [it for it in issues if it.level == level]
        if not group:
            continue
        lines.append("")
        lines.append(f"[{level}]")
        for issue in group:
            ref = f"（{issue.ref_id}）" if issue.ref_id else ""
            lines.append(f"- [{issue.code}] {issue.message}{ref}")
    return "\n".join(lines)


def _configure_stdout() -> None:
    """被管道/捕获时统一用 UTF-8，避免 Windows 控制台按 GBK 输出中文乱码。"""
    if sys.stdout.isatty():
        return
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        try:
            reconfigure(encoding="utf-8")
        except Exception:
            pass


def main(argv: Optional[Sequence[str]] = None) -> int:
    _configure_stdout()
    parser = argparse.ArgumentParser(description="校验 level.json")
    parser.add_argument("level", help="level.json 路径")
    parser.add_argument("--format", choices=("text", "json"), default="text")
    parser.add_argument("--out", help="把结果写到文件")
    parser.add_argument("--strict", action="store_true", help="P1 也视为失败")
    args = parser.parse_args(argv)

    path = Path(args.level)
    if not path.exists():
        print(f"找不到文件：{path}", file=sys.stderr)
        return 2
    try:
        doc = load_level(path)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"读取失败：{exc}", file=sys.stderr)
        return 2

    project_dir = path.parent.parent if path.parent.name == "BuildWhiteboxTool" else None
    issues = validate(doc, strict=args.strict)
    result = {
        "source": str(path),
        "counts": summarize(issues),
        "issues": [it.as_dict() for it in issues],
    }
    if args.format == "json":
        text = json.dumps(result, ensure_ascii=False, indent=2)
    else:
        text = format_text(issues, str(path))

    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
    print(text)

    failed = result["counts"]["P0"] > 0 or (args.strict and result["counts"]["P1"] > 0)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

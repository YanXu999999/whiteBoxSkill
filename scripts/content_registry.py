# -*- coding: utf-8 -*-
"""内容类注册表（content-classes.json）的唯一读取口。

为什么单独一层：工作台（JS）与脚本（Python）必须读**同一份**表；
两边各写一张表就会漂移（历史上就是两张硬编码表 + 一条跨语言比对测试在兜）。

口径（TASK-041 §6）：
- 每类一行：class / kinds / shape / size / color / label / collide；
- class = "none"：有类型、但本来就不出占位（spawn / checkpoint / ...）；
- class = "other"：未注册类型的兜底（灰色方块 1x1x1），kinds 为空；
- "未注册" = kind 不在任何一行的 kinds 里（空 kind / 非字符串不算未注册，直接跳过）；
- collide 本轮起进构建包 payload（TASK-044 §3-1）；读取口与 payload 同源，不再只留在注册表。

用法：
    import content_registry as content
    content.placeholder_class_for("encounter")   # "enemy"
    content.placeholder_class_for("monster")     # "other"
    content.placeholder_class_for("spawn")       # ""
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

REGISTRY_PATH = Path(__file__).with_name("content-classes.json")
SCHEMA = "level-whitebox-content-classes/1"
NONE_CLASS = "none"
OTHER_CLASS = "other"
SHAPES = ("cylinder", "cone", "box", "none")


def load(path: Optional[Path] = None) -> Dict[str, Any]:
    """读注册表（默认同目录 content-classes.json）。每次读盘：表是唯一源，不做跨进程缓存。"""
    target = Path(path) if path else REGISTRY_PATH
    with target.open(encoding="utf-8-sig") as fh:
        return json.load(fh)


def rows(path: Optional[Path] = None) -> List[Dict[str, Any]]:
    return [row for row in load(path).get("classes") or [] if isinstance(row, dict)]


def class_names(path: Optional[Path] = None) -> List[str]:
    return [str(row.get("class") or "") for row in rows(path)]


def row_for_class(class_name: str, path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    for row in rows(path):
        if row.get("class") == class_name:
            return row
    return None


def kind_map(path: Optional[Path] = None) -> Dict[str, str]:
    """kind → class（含 none；other 的 kinds 为空，所以不会出现在这里）。"""
    out: Dict[str, str] = {}
    for row in rows(path):
        class_name = str(row.get("class") or "")
        for kind in row.get("kinds") or []:
            out[str(kind)] = class_name
    return out


def class_for_kind(kind: Any, path: Optional[Path] = None) -> str:
    """登记过的 kind → 类名（含 "none"）；未注册返回 ""。空 kind / 非字符串一律 ""。"""
    if not isinstance(kind, str) or not kind:
        return ""
    return kind_map(path).get(kind, "")


def is_registered(kind: Any, path: Optional[Path] = None) -> bool:
    return bool(class_for_kind(kind, path))


def placeholder_class_for(kind: Any, path: Optional[Path] = None) -> str:
    """占位用类名：none → ""（不出占位）；未注册 → "other"；已注册 → 类名。"""
    class_name = class_for_kind(kind, path)
    if class_name:
        return "" if class_name == NONE_CLASS else class_name
    return OTHER_CLASS if isinstance(kind, str) and kind else ""


def style_for(class_name: str, path: Optional[Path] = None) -> Dict[str, Any]:
    row = row_for_class(class_name, path) or row_for_class(OTHER_CLASS, path) or {}
    size = row.get("size") or [0, 0, 0]
    return {"shape": str(row.get("shape") or "box"), "size": [float(v) for v in size]}


def tier_sizes_of(class_name: str, path: Optional[Path] = None) -> Dict[str, List[float]]:
    """按档位的默认占位尺寸（米，[宽,深,高]）；类没有 tierSizes 时返回空表。"""
    row = row_for_class(class_name, path) or {}
    tiers = row.get("tierSizes")
    out: Dict[str, List[float]] = {}
    if not isinstance(tiers, dict):
        return out
    for tier, size in tiers.items():
        if isinstance(size, (list, tuple)) and len(size) == 3:
            out[str(tier)] = [float(v) for v in size]
    return out


def tier_size_for(class_name: str, tier: Any, path: Optional[Path] = None) -> Optional[List[float]]:
    """某档的默认尺寸；档位为空 / 未登记返回 None（调用方回退到 style_for 的类级尺寸）。"""
    if not isinstance(tier, str) or not tier:
        return None
    return tier_sizes_of(class_name, path).get(tier)


def color_for(class_name: str, path: Optional[Path] = None) -> Optional[str]:
    """类兜底色（#rrggbb）。分档颜色仍在构建包 / 工作台两张既有表里，本表只管类色。"""
    row = row_for_class(class_name, path) or row_for_class(OTHER_CLASS, path) or {}
    color = row.get("color")
    return str(color) if isinstance(color, str) and color else None


def label_for(class_name: str, path: Optional[Path] = None) -> str:
    row = row_for_class(class_name, path) or row_for_class(OTHER_CLASS, path) or {}
    return str(row.get("label") or class_name)


def collide_for(class_name: str, path: Optional[Path] = None) -> bool:
    """是否有碰撞。TASK-044 起进构建包 payload（`build_package.placeholders`），生成器按它设 actor 碰撞。"""
    row = row_for_class(class_name, path) or {}
    return bool(row.get("collide", True))


# ---------------------------------------------------------------------------
# NPC / 任务（TASK-052 §6.2 / §6.3）：两个新内容类的 attrs 规格。
# 单一源仍是 content-classes.json 的 kind → 类登记；这里只补「字段键 / 枚举 / 范围」，
# 工作台 registry.js 有一份逐项相同的表（跨语言测试比它们一致）。
# 口径：键名裸写（裁决 A1：朝向用 npc_facing，不用 facing —— 顶层平铺字段已有 facing）。
# ---------------------------------------------------------------------------
NPC_KIND = "npc"
QUEST_KIND = "quest"

NPC_ATTR_SPECS: Dict[str, Dict[str, Any]] = {
    "nrole": {"type": "enum", "values": ["guide", "narrative", "trade", "quest", "escort", "ambient"],
              "label": "NPC 类别"},
    "npc_facing": {"type": "number", "min": 0, "max": 360, "label": "朝向（度）"},
    "radius": {"type": "number", "min": 50, "max": 1000, "label": "交互半径（cm）"},
    "reveal": {"type": "enum", "values": ["must_see", "on_look"], "label": "可见方式"},
    "hint": {"type": "string", "label": "一句话提示"},
}

QUEST_ATTR_SPECS: Dict[str, Dict[str, Any]] = {
    "qrole": {"type": "enum", "values": ["giver", "target", "turnin"], "label": "任务角色"},
    "qname": {"type": "string", "label": "任务名称"},
    "qid": {"type": "string", "label": "任务编号"},
    "npc": {"type": "npc-ref", "label": "关联 NPC"},
}

NPC_ROLES = tuple(NPC_ATTR_SPECS["nrole"]["values"])
NPC_REVEALS = tuple(NPC_ATTR_SPECS["reveal"]["values"])
QUEST_ROLES = tuple(QUEST_ATTR_SPECS["qrole"]["values"])


# ---------------------------------------------------------------------------
# 批 5（TASK-053 §6 / §12-A1..A4）：演出 / 镜头 / 音频 的 attrs 规格。
# 口径与 npc / quest 相同：键名裸写且小写；值只能是标量或标量数组
# （validate_layout._valid_attr_value）——所以雾体积拆成 box_center + box_size 两个标量数组，
# 遮挡尺寸用标量数组 block_size；朝向键名 stealth_facing / cam_facing，备注统一 memo。
# 工作台 registry.js 有一份逐项相同的表，跨语言测试（workbench/tests/batch5.test.mjs）对账。
# ---------------------------------------------------------------------------
CUTSCENE_KIND = "cutscene"
CAMERA_KIND = "camera"
AUDIO_KIND = "audio"

CUTSCENE_ATTR_SPECS: Dict[str, Dict[str, Any]] = {
    "duration": {"type": "number", "min": 0, "max": 600, "label": "时长（秒）"},
    "skippable": {"type": "bool", "label": "可跳过"},
    "entry_ref": {"type": "string", "label": "节拍条目 id"},
    # 旧字段：已与 marker.note 合并成「内容描述」，仍允许读入。
    "memo": {"type": "string", "label": "内容描述（旧备注）"},
}

CAMERA_ATTR_SPECS: Dict[str, Dict[str, Any]] = {
    "cam_facing": {"type": "number", "min": 0, "max": 360, "label": "朝向（度）"},
    "cam_control": {"type": "enum", "values": ["free", "locked"], "label": "过程中玩家是否可控制"},
    "cam_need": {"type": "string", "label": "镜头需求"},
    # 旧字段：内容描述的旧存放处；仍允许读入，不再显示。
    "memo": {"type": "string", "label": "内容描述（旧备注）"},
}

# 2026-12-23：镜头删俯仰 / 臂长 / 净空；老关卡里仍允许留着旧值，只不再读取 / 校验其范围 / 显示。
CAMERA_LEGACY_ATTRS = ("pitch", "arm", "clearance")

# 2026-12-23：刷新条件（敌人投放点 / 收集 / 交互物共用）。缺省 = 可重复刷新。
REFRESH_CONDITION_VALUES = ("never", "repeatable", "after_complete", "probability")
REFRESH_CONDITION_DEFAULT = "repeatable"
REFRESH_CONDITION_LABELS = {
    "never": "不刷新",
    "repeatable": "可重复刷新",
    "after_complete": "完成条件后刷新",
    "probability": "概率刷新",
}
REFRESH_FIELD_KINDS = ("encounter", "collect", "interact")

AUDIO_ATTR_SPECS: Dict[str, Dict[str, Any]] = {
    "atype": {"type": "enum", "values": ["ambient", "event", "music"], "label": "音频类型"},
    "radius": {"type": "number", "min": 0, "max": 10000, "label": "半径（cm，0 = 全局）"},
    "memo": {"type": "string", "label": "备注"},
}

BATCH5_KINDS = (CUTSCENE_KIND, CAMERA_KIND, AUDIO_KIND)
AUDIO_TYPES = tuple(AUDIO_ATTR_SPECS["atype"]["values"])

# 2026-12-22：白盒「概念图」——引用气泡图的图位；尺寸 / 高度偏移 / 朝向落 attrs。
CONCEPT_KIND = "concept"
CONCEPT_ATTR_SPECS: Dict[str, Dict[str, Any]] = {
    "concept_bubble": {"type": "string", "label": "引用的概念图（气泡 id）"},
    "concept_width": {"type": "number", "min": 0.1, "label": "宽度（米）"},
    "concept_lift": {"type": "number", "label": "高度偏移（米）"},
    "concept_yaw": {"type": "number", "label": "朝向（度）"},
}


def attr_specs_for(kind: str) -> Dict[str, Dict[str, Any]]:
    """kind 的 attrs 规格（npc / quest / 批 5 三类）；其它 kind 返回空表（无专用字段）。"""
    if kind == NPC_KIND:
        return NPC_ATTR_SPECS
    if kind == QUEST_KIND:
        return QUEST_ATTR_SPECS
    if kind == CUTSCENE_KIND:
        return CUTSCENE_ATTR_SPECS
    if kind == CAMERA_KIND:
        return CAMERA_ATTR_SPECS
    if kind == AUDIO_KIND:
        return AUDIO_ATTR_SPECS
    if kind == CONCEPT_KIND:
        return CONCEPT_ATTR_SPECS
    return {}


def batch5_spec() -> Dict[str, Any]:
    """批 5 三类的整份字段规格（JSON 友好），给跨语言对账用。"""
    return {
        "cutscene": {"kind": CUTSCENE_KIND, "attrs": CUTSCENE_ATTR_SPECS},
        "camera": {"kind": CAMERA_KIND, "attrs": CAMERA_ATTR_SPECS},
        "audio": {"kind": AUDIO_KIND, "attrs": AUDIO_ATTR_SPECS},
    }


def npc_quest_spec() -> Dict[str, Any]:
    """整份 NPC / 任务字段规格（JSON 友好），给跨语言对账用。"""
    return {
        "npc": {"kind": NPC_KIND, "attrs": NPC_ATTR_SPECS},
        "quest": {"kind": QUEST_KIND, "attrs": QUEST_ATTR_SPECS},
    }


def unregistered_markers(doc: Dict[str, Any], path: Optional[Path] = None) -> List[Dict[str, str]]:
    """文档里 kind 未注册的标记清单（保序）：[{"id": ..., "kind": ...}]。"""
    out: List[Dict[str, str]] = []
    markers = (doc or {}).get("birdseye", {}).get("markers") if isinstance(doc, dict) else None
    for marker in markers or []:
        if not isinstance(marker, dict):
            continue
        kind = marker.get("kind")
        if not isinstance(kind, str) or not kind:
            continue
        if class_for_kind(kind, path):
            continue
        out.append({"id": str(marker.get("id") or ""), "kind": kind})
    return out


def registry_spec(path: Optional[Path] = None) -> Dict[str, Any]:
    """整份注册表（JSON 友好），给跨语言对账用。"""
    return load(path)

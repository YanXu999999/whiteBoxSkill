# -*- coding: utf-8 -*-
"""机关占位分拣与属性读写的纯映射层。

设计边界：**不 import unreal**。这里只做三件事，方便单测与生成器 / 冒烟复用：
1. 把构建包 `placeholders[]` 分拣成「占位 / 跳过」——旧机关占位不再生成，统一跳过；
2. 参数键 → UPROPERTY 名：`snake_case` → `PascalCase`；
3. 按候选名读写 actor 属性，以及枚举值的归一与解析。

生成器负责实际 spawn / set_editor_property / 落盘；冒烟读同一套规则。
"""

from __future__ import annotations

from typing import Any, Dict, Iterable, List

MECHANISM_CLASS = "mechanism"


def uproperty_name(param_key: Any) -> str:
    """`snake_case` → `PascalCase`（不加 b 前缀）。"""
    parts = [part for part in str(param_key or "").split("_") if part]
    return "".join(part[:1].upper() + part[1:] for part in parts)


def _pascal_to_snake(name: str) -> str:
    out = []
    for index, ch in enumerate(str(name)):
        if ch.isupper() and index > 0:
            out.append("_")
        out.append(ch.lower())
    return "".join(out)


def prop_candidates(prop: Any) -> List[str]:
    """同一个 UPROPERTY 的几种写法：UE Python 认 C++ 名与下划线名，布尔还要去掉 `b` 前缀。"""
    name = str(prop or "")
    if not name:
        return []
    out = [name, _pascal_to_snake(name)]
    if name[:1] == "b" and len(name) > 1 and name[1].isupper():
        out.append(_pascal_to_snake(name[1:]))
    seen = []
    for item in out:
        if item and item not in seen:
            seen.append(item)
    return seen


def set_prop(actor: Any, prop: Any, value: Any) -> bool:
    """按候选名把值写进 actor（鸭子类型，不 import unreal）；成功返回 True。"""
    for name in prop_candidates(prop):
        try:
            actor.set_editor_property(name, value)
            return True
        except Exception:
            continue
    return False


def read_prop(actor: Any, prop: Any) -> Any:
    """按候选名读 actor 的属性；都读不到抛 KeyError。"""
    for name in prop_candidates(prop):
        try:
            return actor.get_editor_property(name)
        except Exception:
            continue
    raise KeyError(str(prop))


# 引擎侧枚举参数：UPROPERTY 名 → UENUM 类型名（给生成器 / 探针 / 冒烟共用）。
ENUM_PROP_TYPES = {
    "EnterMode": "EWBClimbEnterMode",
}


def enum_type_name(prop: Any) -> str:
    """UPROPERTY 名 → UENUM 类型名；不是枚举属性返回空串。"""
    return ENUM_PROP_TYPES.get(str(prop or ""), "")


def value_name(value: Any) -> str:
    """取值名归一（比较用）：枚举对象取 `.name`，字符串原样，统一小写。"""
    name = getattr(value, "name", None)
    if name is None:
        name = value
    return str(name if name is not None else "").strip().lower()


def resolve_enum(unreal_module: Any, prop: Any, value: Any) -> Any:
    """把归一后的字符串换成引擎枚举对象；找不到返回 None。

    工程内 UENUM 的 Python 名可能是 `EWBClimbEnterMode` 或 `WBClimbEnterMode`，
    成员名可能是 `Auto` / `AUTO` / `auto`——三种都试（TASK-050 阶段 A 实测：字符串直写必失败）。
    """
    type_name = enum_type_name(prop)
    if not type_name or unreal_module is None:
        return None
    enum_obj = getattr(unreal_module, type_name, None)
    if enum_obj is None and type_name.startswith("E"):
        enum_obj = getattr(unreal_module, type_name[1:], None)
    if enum_obj is None:
        return None
    wanted = value_name(value)
    for candidate in (wanted.upper(), wanted.capitalize(), wanted):
        member = getattr(enum_obj, candidate, None)
        if member is not None:
            return member
    return None


def convert_value(spec_type: Any, value: Any, choices: Any = None) -> Any:
    """按类型归一取值；坏值返回 None（由调用方报）。

    `enum` 只接受 `choices` 列表里的字符串（大小写不敏感，归一成小写），
    其余一律当坏值。本层**不 import unreal**：返回归一后的字符串，由引擎侧换成枚举对象。
    """
    try:
        if spec_type == "number":
            return float(value)
        if spec_type == "bool":
            return bool(value)
        if spec_type == "string":
            return "" if value is None else str(value)
        if spec_type in ("size3", "xyz3"):
            if not isinstance(value, (list, tuple)) or len(value) != 3:
                return None
            return [float(item) for item in value]
        if spec_type == "enum":
            if value is None:
                return None
            text = str(value).strip()
            if not text:
                return None
            allowed = [str(item).strip().lower() for item in (choices or [])]
            return text.lower() if text.lower() in allowed else None
    except (TypeError, ValueError):
        return None
    return value


def label_for(area_id: Any, marker_id: Any) -> str:
    """机关占位命名：`{areaId}_MECH_{id}`。"""
    area = str(area_id or "NA")
    return "%s_MECH_%s" % (area, str(marker_id or ""))


def folder_for(area_id: Any) -> str:
    """机关占位文件夹：`WB/{areaId}/MECH`。"""
    return "WB/%s/MECH" % str(area_id or "NA")


def split_placeholders(items: Iterable[Dict[str, Any]]) -> Dict[str, List[Dict[str, Any]]]:
    """把构建包 `placeholders[]` 分拣成三类（返回结构保持不变）。

    - `class == "mechanism"` 的占位（旧机关标记）一律跳过，`reason="device"`，不生成占位；
    - 其它类（敌人 / 场景 / NPC / 任务 / 演出等）走占位生成，`reason="placeholder"`；
    - `spawn` / `fallback` 恒为空表，仅为兼容调用方读取结构而保留。
    """
    spawn: List[Dict[str, Any]] = []
    fallback: List[Dict[str, Any]] = []
    skip: List[Dict[str, Any]] = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        if item.get("class") != MECHANISM_CLASS:
            skip.append({"item": item, "reason": "placeholder"})
            continue
        skip.append({"item": item, "reason": "device"})
    return {"spawn": spawn, "fallback": fallback, "skip": skip}

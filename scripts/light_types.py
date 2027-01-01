# -*- coding: utf-8 -*-
"""照明类型表（light-types.json）的唯一读取口。

为什么单独一层：工作台（JS，workbench/src/shared/light-types.js）与脚本（validate_layout /
build_package）必须读**同一份**表 —— 类型 / 样式 / 默认光参数只在这里改，加一条新样式
不用改界面或校验代码（TASK-059 §6.2）。

口径：
- types[]：每项 { type, label, mount, styles[] }；mount 只有 ground / wall 两种；
- styles[]：{ style, label, model, glow, light:{intensityCd, color:[r,g,b], rangeM}, blocks,
  mountHeightM, size:[x,y,z] }；
- 非壁灯类型的样式可省，缺省 = "default"；壁灯（mount=wall）必须写 lstyle；
- 关卡标记 attrs 里可覆盖亮度 / 颜色 / 范围：lintensity / lcolor / lrange（不填 = 用表里默认）。
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

TABLE_PATH = Path(__file__).with_name("light-types.json")
SCHEMA = "level-whitebox-light-types/1"
MOUNTS = ("ground", "wall")
DEFAULT_STYLE = "default"
# 关卡标记里的覆盖键（attrs）
OVERRIDE_KEYS = ("lintensity", "lcolor", "lrange")


def load(path: Optional[Path] = None) -> Dict[str, Any]:
    """读类型表（默认同目录 light-types.json）。每次读盘：表是唯一源，不做跨进程缓存。"""
    target = Path(path) if path else TABLE_PATH
    with target.open(encoding="utf-8-sig") as fh:
        data = json.load(fh)
    if not isinstance(data, dict) or data.get("schema") != SCHEMA:
        raise ValueError("照明类型表 schema 应为 %s，实际 %r" % (SCHEMA, (data or {}).get("schema")))
    if not isinstance(data.get("types"), list):
        raise ValueError("照明类型表缺少 types 数组")
    return data


def types(path: Optional[Path] = None) -> List[Dict[str, Any]]:
    """全部类型（文件顺序）。"""
    return [row for row in load(path).get("types") or [] if isinstance(row, dict)]


def by_type(type_value: Any, path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    """按类型 id 取一行；未知返回 None。"""
    if not isinstance(type_value, str) or not type_value:
        return None
    for row in types(path):
        if row.get("type") == type_value:
            return row
    return None


def styles(type_value: Any, path: Optional[Path] = None) -> List[Dict[str, Any]]:
    """某类型的样式清单（文件顺序）；未知类型返回空表。"""
    row = by_type(type_value, path)
    if not row:
        return []
    return [item for item in row.get("styles") or [] if isinstance(item, dict)]


def style(type_value: Any, style_value: Any, path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    """按 (类型, 样式) 取一行；未知返回 None。"""
    if not isinstance(style_value, str) or not style_value:
        return None
    for item in styles(type_value, path):
        if item.get("style") == style_value:
            return item
    return None


def default_style(type_value: Any, path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    """省略 lstyle 时用的样式：取 "default"；没有就取第一条。未知类型返回 None。"""
    items = styles(type_value, path)
    if not items:
        return None
    for item in items:
        if item.get("style") == DEFAULT_STYLE:
            return item
    return items[0]


def mount_of(type_value: Any, path: Optional[Path] = None) -> str:
    """安装方式：ground / wall；未知类型返回空串。"""
    row = by_type(type_value, path)
    value = row.get("mount") if row else ""
    return value if isinstance(value, str) else ""


def style_ids(type_value: Any, path: Optional[Path] = None) -> List[str]:
    return [str(item.get("style")) for item in styles(type_value, path) if isinstance(item.get("style"), str)]


def type_values(path: Optional[Path] = None) -> List[str]:
    """类型枚举（文件顺序）。"""
    return [str(row.get("type")) for row in types(path) if isinstance(row.get("type"), str)]


def _finite_number(value: Any, minimum: Optional[float] = None) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number):
        return None
    if minimum is not None and number < minimum:
        return None
    return number


def _color(value: Any) -> Optional[List[int]]:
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


def attrs_of(marker: Dict[str, Any]) -> Dict[str, Any]:
    attrs = marker.get("attrs") if isinstance(marker, dict) else None
    return attrs if isinstance(attrs, dict) else {}


def _light_merge(style_row: Dict[str, Any], attrs: Dict[str, Any]) -> Dict[str, Any]:
    """合并类型表默认光参数与标记覆盖（lintensity / lcolor / lrange）；坏值忽略用默认。"""
    base = style_row.get("light") if isinstance(style_row.get("light"), dict) else {}
    intensity = _finite_number(base.get("intensityCd"), 0.0)
    color = _color(base.get("color"))
    range_m = _finite_number(base.get("rangeM"), 0.0)
    override_intensity = _finite_number(attrs.get("lintensity"), 0.0)
    if override_intensity is not None:
        intensity = override_intensity
    override_color = _color(attrs.get("lcolor"))
    if override_color is not None:
        color = override_color
    override_range = _finite_number(attrs.get("lrange"), 0.0)
    if override_range is not None:
        range_m = override_range
    return {
        "intensityCd": intensity if intensity is not None else 0.0,
        "color": color if color is not None else [255, 255, 255],
        "rangeM": range_m if range_m is not None else 0.0,
    }


def resolve(type_value: Any, style_value: Any = None, attrs: Optional[Dict[str, Any]] = None,
            path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    """把 (ltype, lstyle, attrs) 解析成完整照明设施定义；类型 / 样式不合法返回 None。

    非壁灯缺省样式 = default；壁灯缺样式也返回 None（由校验器报 LIGHT_STYLE_REQUIRED）。
    attrs 里的 lintensity / lcolor / lrange 覆盖类型表默认。
    """
    row = by_type(type_value, path)
    if not row:
        return None
    mount = mount_of(type_value, path)
    if isinstance(style_value, str) and style_value:
        style_row = style(type_value, style_value, path)
    elif mount == "wall":
        style_row = None
    else:
        style_row = default_style(type_value, path)
    if not style_row:
        return None
    size = style_row.get("size")
    size_list = [float(v) for v in size] if isinstance(size, (list, tuple)) and len(size) == 3 else [1.0, 1.0, 1.0]
    merged_attrs = attrs if isinstance(attrs, dict) else {}
    return {
        "type": str(type_value),
        "typeLabel": str(row.get("label") or type_value),
        "mount": mount,
        "style": str(style_row.get("style") or ""),
        "styleLabel": str(style_row.get("label") or ""),
        "model": str(style_row.get("model") or ""),
        "glow": str(style_row.get("glow") or ""),
        "blocks": bool(style_row.get("blocks")),
        "mountHeightM": float(style_row.get("mountHeightM") or 0.0),
        "size": size_list,
        "light": _light_merge(style_row, merged_attrs),
    }


def parse_host(value: Any) -> Optional[Dict[str, Any]]:
    """attrs.host（[tool, side, seg, t]）→ 对象；坏值 / 空返回 None。"""
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        return None
    tool = value[0]
    side = value[1]
    seg = value[2]
    t = value[3]
    if not isinstance(tool, str) or not tool or not isinstance(side, str) or not side:
        return None
    if isinstance(seg, bool) or not isinstance(seg, (int, float)) or not math.isfinite(float(seg)):
        return None
    if isinstance(t, bool) or not isinstance(t, (int, float)) or not math.isfinite(float(t)):
        return None
    return {"tool": tool, "side": side, "seg": int(seg), "t": float(t)}

# -*- coding: utf-8 -*-
"""路线 / 引导旧数据迁移与位置归属（与 workbench/src/shared/route-graph.js / guides.js 同口径）。

- 路线（2026-12-26 网状图改版）：旧 `routes[]` 转成 `routeNodes[]` + `routeEdges[]`（与
  route-graph.js 的 migrateRoutesToGraph 逐值一致）：每个 points 元素一个节点、相邻两点一条
  双向线段；`emotion[].at`（节点序号或区域 id）挂到节点上并丢弃 `value`；引导的
  `routeId + at` 换成 `nodeId`，解析不到就解绑并退回 `pending`；迁移后删掉 `routes`。
  已经是新结构（`routeNodes` 是数组）时只删遗留 `routes`，并把还带 `routeId` / `at` 的引导解绑。
- 路线旧格式（兼容保留）：旧 `areas` → `points`（区域包围盒中心，米，保留 3 位）、
  `emotion[].at` 由区域 id 转成节点序号——仅供旧调用方 / 旧测试，校验与载入不再走这一步。
- 引导：旧 `links[]` → `children[]`（引用型子节点：`{pos, role, ref:{type,id}}`，`pos` 默认取被引用
  对象的位置 / 几何中心）；保存后写新结构。
- 位置归属（`area_id_at`）：区域 aabb 平面 + 高度（容差 0.5 m），与 guides.js 的 guideAreaId 同一口径。

只做纯数据变换，不读文件、不写文件、不依赖第三方库。
"""

from __future__ import annotations

import math
import re
from typing import Any, Dict, List, Optional, Sequence

ROUTE_KINDS = ("main", "secondary", "capillary", "special")
GUIDE_LINK_TYPES = ("marker", "shape", "water")
GUIDE_ROLES = ("attract", "goal", "landmark", "distract")
SUMMON_METHOD_PRESETS = (
    "到达此处触发召唤",
    "与宝箱交互触发召唤",
    "启动机关触发召唤",
    "清除上一批后触发召唤",
)


def round3(value: Any) -> float:
    """与 JS 的 `Math.round(v * 1000) / 1000` 同口径（有限数字）。"""
    number = float(value)
    if not math.isfinite(number):
        return number
    return math.floor(number * 1000.0 + 0.5) / 1000.0


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _vec(value: Any) -> Optional[List[float]]:
    """合法的坐标数组（至少 2 个数）；不是返回 None。"""
    if not isinstance(value, (list, tuple)) or len(value) < 2:
        return None
    if not (_finite(value[0]) and _finite(value[1])):
        return None
    return [float(value[0]), float(value[1])]


def area_id_at(doc: Dict[str, Any], pos: Any) -> str:
    """位置落在哪个区域里；算不出返回 ''（未归属区域）。"""
    vec = _vec(pos)
    if vec is None:
        return ""
    x, y = vec[0], vec[1]
    has_z = isinstance(pos, (list, tuple)) and len(pos) >= 3 and pos[2] is not None and _finite(pos[2])
    z = float(pos[2]) if has_z else None
    for area in (doc or {}).get("areas") or []:
        if not isinstance(area, dict):
            continue
        box = area.get("aabb")
        if not isinstance(box, (list, tuple)) or len(box) != 6:
            continue
        try:
            b = [float(v) for v in box]
        except (TypeError, ValueError):
            continue
        if (b[0] <= x <= b[1] and b[2] <= y <= b[3]
                and (z is None or (b[4] - 0.5 <= z <= b[5] + 0.5))):
            return str(area.get("id") or "")
    return ""


def _area_center(area: Dict[str, Any]) -> Optional[List[float]]:
    box = area.get("aabb")
    if not isinstance(box, (list, tuple)) or len(box) != 6:
        return None
    if not all(_finite(v) for v in box):
        return None
    return [round3((float(box[0]) + float(box[1])) / 2.0),
            round3((float(box[2]) + float(box[3])) / 2.0)]


def migrate_route(route: Any, doc: Dict[str, Any]) -> bool:
    """一条路线的旧数据转换（原地改 route）；返回是否改动。"""
    if not isinstance(route, dict):
        return False
    if isinstance(route.get("points"), list):
        if "areas" in route:
            route.pop("areas", None)
            return True
        return False
    if "points" in route:
        return False
    if route.get("kind") == "special":
        return False
    if not isinstance(route.get("areas"), list):
        return False

    area_center: Dict[str, List[float]] = {}
    for area in (doc or {}).get("areas") or []:
        if not isinstance(area, dict) or not area.get("id"):
            continue
        center = _area_center(area)
        if center is not None:
            area_center[str(area["id"])] = center

    points: List[List[float]] = []
    index_by_area: Dict[str, int] = {}
    for raw_id in route.get("areas") or []:
        area_id = "" if raw_id is None else str(raw_id).strip()
        if not area_id or area_id not in area_center:
            continue
        if area_id not in index_by_area:
            index_by_area[area_id] = len(points)
        points.append(list(area_center[area_id]))
    route["points"] = points

    emotions = route.get("emotion")
    if isinstance(emotions, list):
        converted = []
        for emo in emotions:
            if not isinstance(emo, dict):
                converted.append(emo)
                continue
            nxt = dict(emo)
            at_key = "" if nxt.get("at") is None else str(nxt.get("at")).strip()
            if at_key in index_by_area:
                nxt["at"] = index_by_area[at_key]
            nxt.pop("value", None)
            converted.append(nxt)
        route["emotion"] = converted

    route.pop("areas", None)
    return True


def migrate_routes(doc: Dict[str, Any]) -> bool:
    """整个文档的旧路线转换；返回是否改动。"""
    changed = False
    for route in (doc or {}).get("routes") or []:
        if migrate_route(route, doc):
            changed = True
    return changed


def _js_str(value: Any) -> str:
    """与 JS 的 String(v == null ? '' : v) 同口径（数字整值不带 .0）。"""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return str(int(value))
    return str(value)


def _js_or_empty(value: Any) -> str:
    """与 JS 的 String(v || '') 同口径（null / 空串 / 0 / false 都得空串）。"""
    if value is None or value is False:
        return ""
    if isinstance(value, str) and value == "":
        return ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if not math.isfinite(float(value)) or float(value) == 0:
            return ""
    return _js_str(value)


def _js_num(value: Any) -> Optional[float]:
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


def _js_int(value: Any) -> Optional[int]:
    """与 JS 的 Number.isInteger(v) 同口径；不是整数返回 None。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number) or not number.is_integer():
        return None
    return int(number)


def _next_graph_id(rows: List[Dict[str, Any]], prefix: str) -> str:
    """''N'/'E' + 最小空号（从 1 起，扫已有 id 的 `<prefix><数字>`）。"""
    pattern = re.compile("^" + prefix + r"(\d+)$")
    used = set()
    for row in rows:
        if not isinstance(row, dict):
            continue
        hit = pattern.match(_js_or_empty(row.get("id")))
        if hit:
            used.add(int(hit.group(1)))
    number = 1
    while number in used:
        number += 1
    return f"{prefix}{number}"


def _legacy_points_of(doc: Dict[str, Any], route: Dict[str, Any]) -> Dict[str, Any]:
    """旧路线的节点与区域 id（与 route-graph.js 的 legacyPointsOf 同口径）。"""
    if isinstance(route.get("points"), list):
        points: List[List[float]] = []
        for point in route["points"]:
            if not isinstance(point, (list, tuple)) or len(point) < 2:
                continue
            x = _js_num(point[0])
            y = _js_num(point[1])
            if x is None or y is None:
                continue
            points.append([x, y])
        return {"points": points, "areaIds": []}
    if not isinstance(route.get("areas"), list):
        return {"points": [], "areaIds": []}

    center_by_id: Dict[str, List[float]] = {}
    for area in (doc or {}).get("areas") or []:
        if not isinstance(area, dict) or not area.get("id"):
            continue
        box = area.get("aabb")
        if not isinstance(box, (list, tuple)) or len(box) != 6:
            continue
        try:
            values = [float(v) for v in box]
        except (TypeError, ValueError, OverflowError):
            continue
        if not all(math.isfinite(v) for v in values):
            continue
        center_by_id[_js_or_empty(area.get("id"))] = [
            round3((values[0] + values[1]) / 2.0),
            round3((values[2] + values[3]) / 2.0),
        ]

    points = []
    area_ids: List[str] = []
    for raw_id in route.get("areas") or []:
        area_id = "" if raw_id is None else str(raw_id).strip()
        if not area_id:
            continue
        center = center_by_id.get(area_id)
        if center is None:
            continue
        points.append([center[0], center[1]])
        area_ids.append(area_id)
    return {"points": points, "areaIds": area_ids}


def migrate_routes_to_graph(doc: Dict[str, Any]) -> bool:
    """旧 `routes[]` → `routeNodes[]` + `routeEdges[]`（原地改 doc，返回是否改动）。

    与 workbench/src/shared/route-graph.js 的 migrateRoutesToGraph 逐值一致：
    - 已经是新结构（`routeNodes` 是数组）时只删遗留 `routes`，并把还带 `routeId` / `at`
      的引导解绑（删字段、verdict 退回 pending）。
    - 旧路线：每个 points 元素一个节点（kind 取路线 kind，name 有路线名时 `<路线名> <序号从1起>`，
      否则 `节点 <id 数字>`，start / end 一律 false），相邻两点建一条双向线段；`emotion[].at`
      可以是节点序号或区域 id，`value` 丢弃；引导 `routeId + at` 换成 `nodeId`，解析不到就
      解绑并退回 pending；迁移后删掉 `routes`。
    """
    if not isinstance(doc, dict):
        return False
    changed = False
    guides = doc.get("guides") if isinstance(doc.get("guides"), list) else []

    if isinstance(doc.get("routeNodes"), list):
        if isinstance(doc.get("routes"), list):
            doc.pop("routes", None)
            changed = True
        for guide in guides:
            if not isinstance(guide, dict):
                continue
            if "routeId" not in guide and "at" not in guide:
                continue
            guide.pop("routeId", None)
            guide.pop("at", None)
            if guide.get("verdict") and guide.get("verdict") != "pending":
                guide["verdict"] = "pending"
            changed = True
        return changed

    if not isinstance(doc.get("routes"), list):
        return False

    legacy = [row for row in doc["routes"]
              if isinstance(row, dict)]
    nodes: List[Dict[str, Any]] = []
    edges: List[Dict[str, Any]] = []
    node_id_by_route_point: Dict[str, str] = {}
    for route in legacy:
        route_id = _js_or_empty(route.get("id"))
        base_name = _js_str(route.get("name")).strip()
        raw_kind = _js_str(route.get("kind"))
        kind = raw_kind if raw_kind in ROUTE_KINDS else "main"
        extracted = _legacy_points_of(doc, route)
        points = extracted["points"]
        area_ids = extracted["areaIds"]

        index_by_key: Dict[str, int] = {}
        for index, _point in enumerate(points):
            key = str(index)
            if key not in index_by_key:
                index_by_key[key] = index
            area_id = area_ids[index] if index < len(area_ids) else ""
            if area_id and area_id not in index_by_key:
                index_by_key[area_id] = index

        emotion_by_index: Dict[int, List[Dict[str, str]]] = {}
        emotions_raw = route.get("emotion") if isinstance(route.get("emotion"), list) else []
        for emo in emotions_raw:
            if not isinstance(emo, dict):
                continue
            raw_at = emo.get("at")
            key = "" if raw_at is None else str(raw_at).strip()
            index = index_by_key.get(key)
            if index is None:
                continue
            label = _js_str(emo.get("label")).strip()
            if not label:
                continue
            emotion_by_index.setdefault(index, []).append({"label": label})

        prev_id = ""
        for index, point in enumerate(points):
            node_id = _next_graph_id(nodes, "N")
            nodes.append({
                "id": node_id,
                "kind": kind,
                "name": f"{base_name} {index + 1}" if base_name else f"节点 {node_id[1:]}",
                "pos": [point[0], point[1]],
                "start": False,
                "end": False,
                "emotion": emotion_by_index.get(index, []),
            })
            node_id_by_route_point[f"{route_id}#{index}"] = node_id
            if prev_id:
                edges.append({
                    "id": _next_graph_id(edges, "E"),
                    "a": prev_id,
                    "b": node_id,
                    "oneWay": False,
                })
            prev_id = node_id

    doc["routeNodes"] = nodes
    doc["routeEdges"] = edges
    doc.pop("routes", None)
    changed = True

    for guide in guides:
        if not isinstance(guide, dict):
            continue
        route_id = _js_or_empty(guide.get("routeId"))
        at_value = _js_int(guide.get("at"))
        node_id = node_id_by_route_point.get(f"{route_id}#{at_value}") if at_value is not None else ""
        if node_id:
            guide["nodeId"] = node_id
        elif guide.get("verdict") and guide.get("verdict") != "pending":
            guide["verdict"] = "pending"
        guide.pop("routeId", None)
        guide.pop("at", None)
    return changed


def _center_of(obj: Any) -> Optional[List[float]]:
    """标记 / 构件的几何中心（有 pos 取 pos，有 aabb 取中心，有 obb 取中心）。"""
    if not isinstance(obj, dict):
        return None
    pos = _vec(obj.get("pos"))
    if pos is not None:
        z = obj["pos"][2] if isinstance(obj.get("pos"), (list, tuple)) and len(obj["pos"]) >= 3 and _finite(obj["pos"][2]) else 0.0
        return [round3(pos[0]), round3(pos[1]), round3(z)]
    box = obj.get("aabb")
    if isinstance(box, (list, tuple)) and len(box) == 6 and all(_finite(v) for v in box):
        return [round3((float(box[0]) + float(box[1])) / 2.0),
                round3((float(box[2]) + float(box[3])) / 2.0),
                round3((float(box[4]) + float(box[5])) / 2.0)]
    obb = obj.get("obb")
    if isinstance(obb, dict):
        center = _vec(obb.get("center"))
        if center is not None:
            c = obb["center"]
            z = float(c[2]) if len(c) >= 3 and _finite(c[2]) else 0.0
            return [round3(center[0]), round3(center[1]), round3(z)]
    return None


def _water_pos(obj: Any) -> Optional[List[float]]:
    if not isinstance(obj, dict):
        return None
    direct = _center_of(obj)
    if direct is not None:
        return direct
    path = obj.get("path")
    if isinstance(path, list) and path:
        pts = [p for p in path if _vec(p) is not None]
        if pts:
            xs = [float(p[0]) for p in pts]
            ys = [float(p[1]) for p in pts]
            zs = [float(p[2]) if len(p) >= 3 and _finite(p[2]) else 0.0 for p in pts]
            return [round3(sum(xs) / len(xs)), round3(sum(ys) / len(ys)), round3(sum(zs) / len(zs))]
    polygon = obj.get("polygon")
    if isinstance(polygon, list) and polygon:
        pts = [p for p in polygon if _vec(p) is not None]
        if pts:
            xs = [float(p[0]) for p in pts]
            ys = [float(p[1]) for p in pts]
            level = float(obj.get("level")) if _finite(obj.get("level")) else 0.0
            return [round3(sum(xs) / len(xs)), round3(sum(ys) / len(ys)), round3(level)]
    return None


def ref_pos(doc: Dict[str, Any], ref: Any) -> Optional[List[float]]:
    """被引用对象的位置（默认子节点落点）；找不到 / 没有几何返回 None。"""
    if not isinstance(ref, dict):
        return None
    rtype = str(ref.get("type") or "")
    rid = str(ref.get("id") or "")
    if not rid:
        return None
    bird = (doc or {}).get("birdseye") or {}
    if rtype == "marker":
        for item in bird.get("markers") or []:
            if isinstance(item, dict) and str(item.get("id") or "") == rid:
                return _center_of(item)
        return None
    if rtype == "shape":
        for item in bird.get("shapes") or []:
            if isinstance(item, dict) and str(item.get("id") or "") == rid:
                return _center_of(item)
        return None
    if rtype == "water":
        for item in (doc or {}).get("waterBodies") or []:
            if isinstance(item, dict) and str(item.get("id") or "") == rid:
                return _water_pos(item)
        return None
    return None


def migrate_guide(guide: Any, doc: Dict[str, Any]) -> bool:
    """一条引导的旧 links[] → children[]（引用型子节点）；返回是否改动。"""
    if not isinstance(guide, dict):
        return False
    links = guide.get("links")
    if not isinstance(links, list):
        return False
    children = guide.get("children")
    if not isinstance(children, list):
        children = []
    else:
        children = list(children)
    seen = set()
    for child in children:
        if isinstance(child, dict) and isinstance(child.get("ref"), dict):
            seen.add((str(child["ref"].get("type") or ""), str(child["ref"].get("id") or "")))
    for link in links:
        if not isinstance(link, dict):
            continue
        rtype = str(link.get("type") or "")
        rid = str(link.get("id") or "")
        if not rid or rtype not in GUIDE_LINK_TYPES:
            continue
        key = (rtype, rid)
        if key in seen:
            continue
        seen.add(key)
        pos = ref_pos(doc, {"type": rtype, "id": rid}) or [0.0, 0.0, 0.0]
        role = str(link.get("role") or "")
        if role not in GUIDE_ROLES:
            role = "attract"
        children.append({
            "pos": [round3(pos[0]), round3(pos[1]), round3(pos[2])],
            "role": role,
            "ref": {"type": rtype, "id": rid},
        })
    guide["children"] = children
    guide.pop("links", None)
    return True


def migrate_guides(doc: Dict[str, Any]) -> bool:
    """整个文档的旧引导 links[] → children[]；返回是否改动。"""
    changed = False
    for guide in (doc or {}).get("guides") or []:
        if migrate_guide(guide, doc):
            changed = True
    return changed


def migrate_monster_refactor(doc: Dict[str, Any]) -> bool:
    """2026-12-28：移除遭遇战 / 旧数量 / 旧自定义尺寸；旧 group 文字升为真正的怪物组。"""
    changed = False
    if "encounters" in doc:
        del doc["encounters"]
        changed = True
    markers = ((doc.get("birdseye") or {}).get("markers") or [])
    for marker in markers:
        if not isinstance(marker, dict) or marker.get("kind") != "encounter":
            continue
        for key in ("encounterId", "wave", "size", "count"):
            if key in marker:
                del marker[key]
                changed = True
        if marker.get("tier") != "trigger_summon" and not marker.get("bodySize"):
            marker["bodySize"] = "t1"
            changed = True
    old_names = []
    for marker in markers:
        if not isinstance(marker, dict) or marker.get("kind") != "encounter":
            continue
        if marker.get("tier") == "trigger_summon":
            continue
        name = marker.get("group")
        if isinstance(name, str) and name.strip() and name.strip() not in old_names:
            old_names.append(name.strip())
    if old_names:
        groups = doc.get("monsterGroups")
        if not isinstance(groups, list):
            groups = []
            doc["monsterGroups"] = groups
        existing = {str(row.get("id")) for row in groups if isinstance(row, dict)}
        mapping = {}
        for old in old_names:
            if any(isinstance(row, dict) and row.get("id") == old for row in groups):
                mapping[old] = old
                continue
            if re.fullmatch(r"G\d+", old) and old not in existing:
                gid = old
                groups.append({"id": gid, "name": ""})
            else:
                n = 1
                while f"G{n}" in existing:
                    n += 1
                gid = f"G{n}"
                groups.append({"id": gid, "name": old})
            existing.add(gid)
            mapping[old] = gid
        for marker in markers:
            if not isinstance(marker, dict) or marker.get("kind") != "encounter":
                continue
            if marker.get("tier") == "trigger_summon":
                continue
            name = marker.get("group")
            if isinstance(name, str) and name.strip():
                marker["group"] = mapping.get(name.strip(), name.strip())
        changed = True
    zones = doc.get("triggerZones")
    if isinstance(zones, list):
        for zone in zones:
            if not isinstance(zone, dict) or not isinstance(zone.get("conditions"), list):
                continue
            before = len(zone["conditions"])
            zone["conditions"] = [cond for cond in zone["conditions"]
                                  if not (isinstance(cond, dict) and cond.get("kind") == "clear")]
            if len(zone["conditions"]) != before:
                changed = True
    # 2026-12-28：出现方式候选。只在关卡第一次出现触发召唤点时写入四条初始项；
    # 已有数组（包括用户删空后的 []）保留，不再自动补种。
    if "summonMethodOptions" not in doc and any(
        isinstance(marker, dict)
        and marker.get("kind") == "encounter"
        and marker.get("tier") == "trigger_summon"
        for marker in markers
    ):
        doc["summonMethodOptions"] = list(SUMMON_METHOD_PRESETS)
        changed = True
    return changed


def migrate_monster_designs(doc: Dict[str, Any]) -> bool:
    """2026-12-31：怪物设计记录补 attackType + 投放点 dutyType → duties（原地改 doc，返回是否改动）。

    与 workbench/src/shared/monster-rules.js 的迁移同口径：
    - `monsterDesigns[]` 条目缺 `attackType`（缺键 / null / 空串）→ 补 `"melee"`（近战），不做任何标记；
      已有的合法值不动。
    - `birdseye.markers[]`（所有 kind）带 `dutyType`：非空字符串并入 `duties[]`（数组，保序、去重）后删掉
      `dutyType`；`dutyType` 为空串 / null 时只删字段。已有 `duties` 数组被保留并去重合并。
    """
    changed = False
    designs = doc.get("monsterDesigns")
    if isinstance(designs, list):
        for entry in designs:
            if not isinstance(entry, dict):
                continue
            if entry.get("attackType") in (None, ""):
                entry["attackType"] = "melee"
                changed = True
    markers = (doc.get("birdseye") or {}).get("markers")
    if isinstance(markers, list):
        for marker in markers:
            if not isinstance(marker, dict) or "dutyType" not in marker:
                continue
            legacy = marker.pop("dutyType")
            changed = True
            if not isinstance(legacy, str) or not legacy.strip():
                continue
            duties = marker.get("duties")
            duties = list(duties) if isinstance(duties, list) else []
            duty = legacy.strip()
            if duty not in duties:
                duties.append(duty)
            marker["duties"] = duties
    return changed


def migrate(doc: Dict[str, Any]) -> Dict[str, Any]:
    """路线（网状图）+ 引导 + 怪物旧数据转换（原地改 doc）。"""
    migrate_routes_to_graph(doc)
    migrate_guides(doc)
    migrate_monster_refactor(doc)
    migrate_monster_designs(doc)
    return doc

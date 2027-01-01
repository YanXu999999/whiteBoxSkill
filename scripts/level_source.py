# -*- coding: utf-8 -*-
"""白盒数据的读取入口：构建包优先，没有才回退 level.json。

为什么单独抽一层：生成（gen_ue_blockout）与回读校验（ue_smoke_check）必须
**读同一份输入**，否则会出现"按包建、按 level.json 验"的错位。这里只依赖标准库，
UE 脚本与单元测试都能用。
"""

from __future__ import annotations

import json
import os
from typing import Any, Callable, Dict, List, Optional

SCHEMA = "level-whitebox-build/1"
LEVEL_SUFFIX = "_Level.json"
PACKAGE_SUFFIX = "_构建包.json"


def abspath_under(project_dir: str, value: str) -> str:
    """相对路径按工程根解析，统一成绝对路径（UE 的 project_dir 可能是相对串）。"""
    text = str(value or "")
    if not text:
        return ""
    if not os.path.isabs(text):
        text = "%s/%s" % (str(project_dir or "").rstrip("/"), text.lstrip("/"))
    return os.path.abspath(text)


def resolve_level_json(config: Dict[str, Any], project_dir: str, environ=None) -> str:
    env = os.environ if environ is None else environ
    return abspath_under(project_dir, env.get("LW_LEVEL_JSON") or config.get("levelJson") or "")


def default_package_path(level_json_path: str) -> str:
    """`L01_Level.json` 旁边的 `L01_构建包.json`（build_package.py 的默认输出）。"""
    name = os.path.basename(level_json_path or "")
    if not name.endswith(LEVEL_SUFFIX):
        return ""
    base = name[: -len(LEVEL_SUFFIX)]
    return os.path.join(os.path.dirname(level_json_path), base + PACKAGE_SUFFIX)


def package_path_for(config: Dict[str, Any], project_dir: str, level_json_path: str, environ=None) -> str:
    env = os.environ if environ is None else environ
    explicit = env.get("LW_BUILD_PACKAGE") or config.get("buildPackage") or ""
    if explicit:
        return abspath_under(project_dir, explicit)
    return default_package_path(level_json_path)


def level_version(path: str) -> Optional[int]:
    """level.json 的 meta.version（读不到 / 非法给 None）。"""
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            doc = json.load(handle)
        value = (doc.get("meta") or {}).get("version")
        return int(value)
    except Exception:
        return None


def package_is_stale(package: Dict[str, Any], level_json: str) -> bool:
    """默认构建包是否落后于 level.json：包里的 sourceVersion 与 meta.version 不一致就算旧。

    工作台每次保存都会把 `meta.version` +1，所以「改了白盒但没重出包」能被抓出来；
    不判旧的话，隐藏墙体这类只改 shapes 的编辑会被旧包原样建回 UE。
    包没写 sourceVersion（老包 / 手改包）时不判，维持老口径。
    """
    try:
        source_version = int(package.get("meta", {}).get("version"))
    except (TypeError, ValueError):
        return False
    current = level_version(level_json)
    if current is None:
        return False
    return source_version != current


def valid_box(box: Any) -> bool:
    if not isinstance(box, (list, tuple)) or len(box) != 6:
        return False
    try:
        values = [float(v) for v in box]
    except (TypeError, ValueError):
        return False
    return values[0] < values[1] and values[2] < values[3] and values[4] < values[5]


def placeholder_label(template: Optional[str], area: str, klass: str, seq: int, pid: str) -> str:
    """占位 actor 的 label：与 shape 同一套模板，kind 位写 `PH_<类>`（`A2_PH_enemy_M5`）。"""
    tpl = template or "{area}_{kind}_{id}"
    return tpl.format(area=area or "NA", kind="PH_" + str(klass), seq=seq, id=pid or "%03d" % seq)


def placeholder_folder(template: Optional[str], area: str, klass: str) -> str:
    tpl = template or "WB/{area}/{kind}"
    return tpl.format(area=area or "NA", kind="PH/" + str(klass))


def load_package(path: str, on_warn: Optional[Callable[[str], None]] = None) -> Optional[Dict[str, Any]]:
    """读构建包并归一化成 level.json 的形状；文件不存在返回 None。"""
    if not path or not os.path.exists(path):
        return None
    with open(path, "r", encoding="utf-8-sig") as handle:
        doc = json.load(handle)
    if str(doc.get("schema") or "") != SCHEMA:
        raise RuntimeError("构建包 schema 不对：%s（%s）" % (doc.get("schema"), path))
    shapes: List[Dict[str, Any]] = []
    skipped = 0
    # 天花板（2026-12-16）：构建包按每个房间生成，放在 ceilings[] 里；读回时与 primitives 一样当几何。
    items = list(doc.get("primitives") or []) + list(doc.get("ceilings") or [])
    for item in items:
        if not isinstance(item, dict) or not valid_box(item.get("aabb")):
            skipped += 1
            continue
        shapes.append({
            "id": item.get("id"),
            "areaId": item.get("areaId"),
            "kind": item.get("kind"),
            "aabb": [float(v) for v in item.get("aabb")],
            "rot": item.get("rot", 0),
            # 2026-12-13：转过角度的构件靠 obb 表达朝向；读回时不能把它丢掉，
            # 否则「构建包 → UE」会把斜墙 / 斜地面压回正的。
            **({"obb": item["obb"]} if isinstance(item.get("obb"), dict) else {}),
            # 2026-12-26：从构建包读回三角网格地面 / 天花板时，不能把它丢掉（否则又退回 aabb 方块）。
            **({"mesh": item["mesh"]} if isinstance(item.get("mesh"), dict) else {}),
            **({"plan": item["plan"]} if isinstance(item.get("plan"), list) else {}),
            **({"stairSteps": int(item["stairSteps"])}
               if isinstance(item.get("stairSteps"), (int, float)) and item["stairSteps"] > 0 else {}),
        })
    if skipped and on_warn:
        on_warn("构建包里有 %d 个图元缺合法 AABB，已跳过" % skipped)
    phs = []
    for item in doc.get("placeholders") or []:
        if not isinstance(item, dict) or not isinstance(item.get("pos"), (list, tuple)) or len(item.get("pos")) != 3:
            continue
        phs.append(item)
    return {
        "meta": {"levelId": doc.get("levelId"), "version": doc.get("sourceVersion")},
        "birdseye": {"shapes": shapes},
        "legend": doc.get("legend") or {},
        "placeholders": phs,
        "concepts": [item for item in (doc.get("concepts") or []) if isinstance(item, dict)],
        "_path": path,
        "_source": "package",
        "_packageHash": doc.get("packageHash", ""),
        "_sourceSha256": doc.get("sourceSha256", ""),
    }


def placeholders_of(doc: Dict[str, Any], tag: str = "LW_GEN_L0") -> List[Dict[str, Any]]:
    """占位清单：构建包自带就用包的；读的是 level.json 就现场从 markers 派生。

    派生只有 build_package.placeholders 一份实现——生成与回读都调它，不各写一套。
    """
    items = doc.get("placeholders")
    if isinstance(items, list) and items:
        return items
    try:
        import build_package  # 同目录、纯标准库
    except Exception:
        return []
    return build_package.placeholders(doc, tag)


def load_level(path: str) -> Dict[str, Any]:
    if not path or not os.path.exists(path):
        raise RuntimeError("找不到 level.json：%s" % path)
    with open(path, "r", encoding="utf-8-sig") as handle:
        doc = json.load(handle)
    doc["_path"] = path
    doc["_source"] = "level"
    return doc


def _with_generated_ceilings(doc: Dict[str, Any]) -> Dict[str, Any]:
    """把「按每个房间在墙顶生成的天花板」补进 shapes（2026-12-16）。

    构建包读回时已经在 load_package 里补过；直接读 level.json 时在这里现场派生，
    保证生成脚本与冒烟期望看同一份几何。只补 ceiling，不改 level.json。
    """
    bird = doc.get("birdseye")
    if not isinstance(bird, dict):
        return doc
    shapes = bird.get("shapes")
    if not isinstance(shapes, list):
        return doc
    if any(isinstance(shape, dict) and shape.get("kind") == "ceiling" for shape in shapes):
        return doc
    try:
        import build_package  # 同目录、纯标准库
    except Exception:
        return doc
    ceilings = build_package.ceiling_primitives(doc, "LW_GEN")
    for item in ceilings:
        if not isinstance(item, dict) or not valid_box(item.get("aabb")):
            continue
        shape = {
            "id": item.get("id"),
            "areaId": item.get("areaId"),
            "kind": "ceiling",
            "aabb": [float(v) for v in item.get("aabb")],
            "rot": 0,
        }
        if isinstance(item.get("obb"), dict):
            shape["obb"] = item["obb"]
        # 2026-12-26：局部调整过的房间天花板是三角网格（和地面同形）；要原样带进生成，
        # 否则生成端只看到 aabb 又会做成一块旧方盒。
        if isinstance(item.get("mesh"), dict):
            shape["mesh"] = item["mesh"]
        shapes.append(shape)
    return doc


def load_source(config: Dict[str, Any], project_dir: str, on_warn: Optional[Callable[[str], None]] = None,
                environ=None) -> Dict[str, Any]:
    """构建包优先；没有包回退 level.json。返回的 doc 带 `_source` / `_packageHash`。

    默认包（同级 `<编号>_构建包.json`）落后于 `level.json` 时改读 level.json 并警告：
    否则工作台保存后的改动（例如隐藏墙体）会被旧包原样建回 UE。
    **显式指定**的包（`config.buildPackage` / `LW_BUILD_PACKAGE`）按用户意图照读，不判新旧。
    """
    level_json = resolve_level_json(config, project_dir, environ)
    package = package_path_for(config, project_dir, level_json, environ)
    doc = load_package(package, on_warn=on_warn)
    if doc is not None:
        env = os.environ if environ is None else environ
        explicit = bool(env.get("LW_BUILD_PACKAGE") or config.get("buildPackage"))
        if not explicit and package_is_stale(doc, level_json):
            if on_warn:
                on_warn(
                    "构建包 v%s 与 level.json v%s 不一致，改读 level.json（重跑 build_package.py 可恢复用包）"
                    % (doc.get("meta", {}).get("version"), level_version(level_json))
                )
            return _with_generated_ceilings(load_level(level_json))
        return doc
    return _with_generated_ceilings(load_level(level_json))


# --------------------------------------------------------------------------
# P0-4：白盒生成收尾——生成（gen_ue_blockout）/ 回读（ue_smoke_check）共用的唯一口径
# --------------------------------------------------------------------------

PLAYER_START_KIND = "PlayerStart"
PLAYER_START_TAG = "LW_PLAYER_START"
PLAYER_START_PRIMARY_RULE = (
    "主出生点 = birdseye.markers 数组中第一条 kind=spawn 的标记（按数据顺序，不看 id / 区域）"
)

# 与 validate_layout.WALKABLE_KINDS 同一口径（这里不 import validate_layout，避免循环）。
WALKABLE_SHAPE_KINDS = ("floor", "platform", "bridge", "ramp", "stair", "ledge")


def full_level_doc(doc: Dict[str, Any], config: Optional[Dict[str, Any]] = None,
                   project_dir: str = "") -> Dict[str, Any]:
    """返回完整 level.json（markers / tools / areas / routeNodes 等报告与出生点要用的字段）。

    构建包是派生读法，没有 markers / tools / areas / routeNodes（A5 本轮不改包形状）；
    生成与冒烟读的是包时，按 config.levelJson（或 LW_LEVEL_JSON）补读侧边的 level.json。
    读不到就退回传入的 doc（调用方按空清单处理）。
    """
    if isinstance(doc, dict) and isinstance(doc.get("birdseye"), dict) and "markers" in doc["birdseye"]:
        return doc
    path = ""
    if config is not None:
        try:
            path = resolve_level_json(config, project_dir or "")
        except Exception:
            path = ""
    if path and os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8-sig") as handle:
                loaded = json.load(handle)
            if isinstance(loaded, dict):
                loaded.setdefault("_path", path)
                return loaded
        except (OSError, ValueError):
            pass
    return doc if isinstance(doc, dict) else {}


def spawn_markers_of(level_doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    """level.json 的 birdseye.markers 中所有 kind=spawn 的标记，保持数组顺序。"""
    markers = ((level_doc or {}).get("birdseye") or {}).get("markers") or []
    return [m for m in markers if isinstance(m, dict) and m.get("kind") == "spawn"]


def primary_spawn_marker(level_doc: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """主出生点 = 数组里第一条 kind=spawn 的标记；没有返回 None。"""
    markers = spawn_markers_of(level_doc)
    return markers[0] if markers else None


def _naming_value(config: Optional[Dict[str, Any]], key: str, default: str) -> str:
    naming = (config or {}).get("naming") or {}
    value = naming.get(key)
    return value if isinstance(value, str) and value else default


def player_start_label(config: Optional[Dict[str, Any]], marker: Dict[str, Any]) -> str:
    """PlayerStart 的稳定 label：沿用命名模板，kind 位固定写 PlayerStart，id 取 marker.id。"""
    tpl = _naming_value(config, "labelTemplate", "{area}_{kind}_{id}")
    return tpl.format(
        area=marker.get("areaId") or "NA", kind=PLAYER_START_KIND, seq=1,
        id=marker.get("id") or "001",
    )


def player_start_folder(config: Optional[Dict[str, Any]], marker: Dict[str, Any]) -> str:
    tpl = _naming_value(config, "folderTemplate", "WB/{area}/{kind}")
    return tpl.format(area=marker.get("areaId") or "NA", kind=PLAYER_START_KIND)


def _finite(value: Any) -> bool:
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and value == value and value not in (float("inf"), float("-inf")))


def player_start_spec(doc: Dict[str, Any], config: Optional[Dict[str, Any]] = None,
                      project_dir: str = "") -> Dict[str, Any]:
    """从白盒数据算出生点期望：主出生点规则、label / folder、位置（cm）与 yaw。

    位置 = 标记 pos × 100（米 → 厘米，保持 z）；朝向 = facing（度，0 = +X、逆时针为正，
    与仓库既有 rot / obb.yaw 口径同号，直接作为 UE yaw，不另做换算）。
    多个 spawn 只取主出生点；其余列在 spawnIds 里备查。
    """
    full = full_level_doc(doc, config, project_dir)
    markers = spawn_markers_of(full)
    spawn_ids = [str(m.get("id") or "") for m in markers]
    result: Dict[str, Any] = {
        "expected": 1 if markers else 0,
        "spawnCount": len(markers),
        "spawnIds": spawn_ids,
        "rule": PLAYER_START_PRIMARY_RULE,
        "valid": True,
    }
    if not markers:
        return result
    marker = markers[0]
    area_id = str(marker.get("areaId") or "NA")
    result.update({
        "id": str(marker.get("id") or ""),
        "areaId": area_id,
        "label": player_start_label(config, marker),
        "folder": player_start_folder(config, marker),
    })
    pos = marker.get("pos")
    if (not isinstance(pos, (list, tuple)) or len(pos) < 3
            or not all(_finite(v) for v in pos[:3])):
        result.update({"valid": False, "error": "spawn 标记 %s 的 pos 应为 [x, y, z]（米）" % result["id"]})
        return result
    facing = marker.get("facing")
    yaw = float(facing) if _finite(facing) else 0.0
    result.update({
        "locationCm": [float(pos[i]) * 100.0 for i in range(3)],
        "facing": yaw,
        "yaw": yaw,
    })
    return result


def _node_area_id(areas: List[Dict[str, Any]], node: Dict[str, Any]) -> str:
    """网状节点归属的区域 id：pos 的 x/y 落在区 aabb 平面内，z（缺省按 0，可用 node.z）在区高度 ±0.5 m 内。

    与 workbench/src/shared/route-graph.js 的 routeNodeAreaId / areaIdAtPos 同口径；算不出返回 ''。
    """
    pos = node.get("pos")
    if not isinstance(pos, (list, tuple)) or len(pos) < 2:
        return ""
    try:
        x, y = float(pos[0]), float(pos[1])
    except (TypeError, ValueError):
        return ""
    if x != x or y != y:
        return ""
    raw_z = node.get("z")
    try:
        z = float(raw_z) if raw_z is not None else 0.0
    except (TypeError, ValueError):
        z = 0.0
    if z != z:
        z = 0.0
    for area in areas:
        box = area.get("aabb")
        if not isinstance(box, (list, tuple)) or len(box) != 6:
            continue
        try:
            b = [float(v) for v in box]
        except (TypeError, ValueError):
            continue
        if (b[0] <= x <= b[1] and b[2] <= y <= b[3]
                and b[4] - 0.5 <= z <= b[5] + 0.5):
            return str(area.get("id") or "")
    return ""


def _main_route_areas(level_doc: Dict[str, Any], areas: List[Dict[str, Any]]) -> set:
    """主路线经过的区域 id：新网状图取 `routeNodes[kind=main]` 节点的落点归属区；
    老数据还没迁移时用 `routes[kind=main].areas` 兜底。"""
    out = set()
    for node in (level_doc or {}).get("routeNodes") or []:
        if not isinstance(node, dict) or node.get("kind") != "main":
            continue
        area_id = _node_area_id(areas, node)
        if area_id:
            out.add(area_id)
    for route in (level_doc or {}).get("routes") or []:
        if isinstance(route, dict) and route.get("kind") == "main":
            for area_id in route.get("areas") or []:
                if str(area_id):
                    out.add(str(area_id))
    return out


def unmaterialized_of(level_doc: Dict[str, Any]) -> Dict[str, Any]:
    """白盒数据里「未物化的可选区 / 未接通的通道」清单（报告单列用，不是新的校验失败）。

    - 可选区 = 不在主路线里的区（新数据：`routeNodes[kind=main]` 节点落点所在区；旧数据：`routes[kind=main].areas`）；
    - 未物化 = 该区在 `birdseye.shapes` 里一个可走面都没有（floor / platform / bridge / ramp / stair / ledge）；
    - 未接通的通道 = `birdseye.tools` 里 corridor / bridge 的某个端点没有锚到房间 / 平台
      （`endAnchor` 缺失、为 null 或不是对象）；断桥（brokenbridge）的断端是设计意图，不列。
    """
    bird = (level_doc or {}).get("birdseye") or {}
    shapes = [s for s in (bird.get("shapes") or []) if isinstance(s, dict)]
    areas = [a for a in ((level_doc or {}).get("areas") or [])
             if isinstance(a, dict) and a.get("id")]
    main_areas = _main_route_areas(level_doc, areas)
    shape_counts: Dict[str, int] = {}
    walk_counts: Dict[str, int] = {}
    for shape in shapes:
        if shape.get("kind") == "cut":
            continue
        key = str(shape.get("areaId") or "")
        shape_counts[key] = shape_counts.get(key, 0) + 1
        if shape.get("kind") in WALKABLE_SHAPE_KINDS:
            walk_counts[key] = walk_counts.get(key, 0) + 1
    optional: List[Dict[str, Any]] = []
    main_unbuilt: List[Dict[str, Any]] = []
    for area in areas:
        aid = str(area.get("id"))
        if walk_counts.get(aid, 0) > 0:
            continue
        item = {
            "id": aid,
            "name": str(area.get("name") or ""),
            "kind": str(area.get("kind") or ""),
            "shapeCount": shape_counts.get(aid, 0),
            "walkableCount": 0,
        }
        if main_areas and aid not in main_areas:
            optional.append(item)
        else:
            main_unbuilt.append(item)
    channels: List[Dict[str, Any]] = []
    for tool in bird.get("tools") or []:
        if not isinstance(tool, dict) or tool.get("type") not in ("corridor", "bridge"):
            continue
        anchors = tool.get("endAnchor")
        open_ends = []
        for index, name in ((0, "start"), (1, "end")):
            anchored = (isinstance(anchors, list) and len(anchors) > index
                        and isinstance(anchors[index], dict))
            if not anchored:
                open_ends.append(name)
        if open_ends:
            channels.append({
                "id": str(tool.get("id") or ""),
                "type": str(tool.get("type") or ""),
                "areaId": str(tool.get("areaId") or ""),
                "unconnectedEnds": open_ends,
            })
    return {
        "optionalAreas": optional,
        "mainRouteUnbuiltAreas": main_unbuilt,
        "unconnectedChannels": channels,
    }

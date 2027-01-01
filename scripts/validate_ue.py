# -*- coding: utf-8 -*-
"""在 Unreal Editor 内运行：对已生成的白盒做几何级校验（可选）。

检查：
1. 可走面覆盖：按网格向下探测，是否存在空洞、非本工具的地面、顶面高度偏差。
2. 装饰地形可站：玩家是否能站到 Landscape 上（应为不能）。
3. 构件统计：数量、包围盒、按类型计数。

生成物识别按 `LW_GEN` **前缀**（含 8 `LW_GEN_L0` / 9 `LW_GEN_MECH` / 13 `LW_GEN_A<区>`）：
几何校验跨阶段，地面可能是 8 建的、掩体是 13 建的，不能只认单一 tag。
逐 actor 的位置/尺寸差异审计（15.1）用 `drift_ue.py`，本脚本只做几何覆盖采样。

运行：Tools → Execute Python Script…，选择本文件。
报告写到 level.json 同目录：`<编号>_几何校验报告.json / .md`。

说明：本脚本依赖编辑器内的场景查询 API，不同 UE 小版本签名可能不同；
失败时会写"无法执行几何校验"，不会中断流程，验收仍以人工跑关为准。
只有射线真的返回可读 HitResult 且采到点（samples + terrainSamples > 0）时，才可能写「通过」；
射线 API 返回 None 或采样 0 点时报告 status = unverified、ok = false，不写通过 / 没有发现问题。
"""

import json
import math
import os
import time
import traceback

import unreal  # type: ignore  # 仅存在于 UE 内

TAG_PREFIX = "LW_GEN"
# TASK-061：光源单独一栏——tag 精确等于 LW_GEN_LIGHT 的 actor 归「光源」，
# 不计入既有生成物数量 / actorLimit 预算，也不参与可走面向下探测。
LIGHT_TAG = "LW_GEN_LIGHT"
# TASK-066：地形 actor（山 / 水 / 瀑布）单独识别——tag 精确等于 LW_GEN_TERRAIN；
# 不计入既有生成物数量 / actorLimit 预算 / byKind，也不参与可走面向下探测。
TERRAIN_TAG = "LW_GEN_TERRAIN"
# 3c：山体（可见网格 + 隐形碰撞代理）tag 精确等于 LW_GEN_MOUNTAIN；同样单列——
# 不计入 generated / byKind / actorLimit，也不参与可走面向下探测（隐形代理 BlockAll 会挡射线）。
MOUNTAIN_TAG = "LW_GEN_MOUNTAIN"
# 射线是否能用的计数：calls = 真正调用次数，nulls = 绑定返回 None 的次数（全 null 视为不可用）。
# usable = 拿到可读 HitResult 的次数（blocking 或 not blocking 都算 API 生效；成功必须 usable > 0）。
TRACE_STATE = {"calls": 0, "nulls": 0, "usable": 0}
PLAYER_START_TAG = "LW_PLAYER_START"
SAMPLE_STEP_CM = 100.0      # 1 m
TRACE_DOWN_CM = 400.0       # 向下探测 4 m
HEIGHT_TOLERANCE_CM = 15.0
# TASK-054 §6.12-A1：采样点向面内收一个边距，别把贴边墙 / 楼梯的顶面当成这块面的顶面。
# 边距实测值 120 cm：D01 的墙厚 100 cm、地板从墙外沿起算，收 100 cm 仍会落到墙顶（78 条假 P1 的来源）；
# 窄面按短边 30% 收，保证 1 m 宽的檐 / 桥至少还能采到一个点（收完没有采样点会在报告里体现）。
SAMPLE_INSET_CM = 120.0
SAMPLE_INSET_MAX_RATIO = 0.3
# 斜面（坡 / 梯）不做逐点「顶面高度等于设计值」：楼梯是开放式踏步，采样点会从踏步缝里
# 直接打到下面的地面；而且「往哪个轴升」aabb 里没写（D01 的 S8 是沿短边 x 升，启发式猜成 y）。
# 斜面改为校验「落点高度在构件自己的 z 区间内」+ 命中本工具生成物；坡度由数据层
# RAMP_TOO_STEEP / STAIR_TOO_STEEP 判，尺寸偏差由冒烟（5 cm）判。
SLOPED_KINDS = ("ramp", "stair")
# 斜面的采样边距要小：踏步/坡面在边界上就该被采到，收 120 cm 会让「坡顶那一级」采不到，
# 于是「最高落点」永远矮一截，反而判不出设计顶面写错。15 cm 只用来避开边界零厚度的浮点抖动。
SAMPLE_INSET_SLOPED_CM = 15.0
# 坡道：比「最高落点 vs 设计顶面」。容差 40 cm —— 实测 D01 的 Blockout 坡道网格顶角比 aabb 矮 34 cm，
# 再小就是假报；≥40 cm 的设计错由这条抓，5 cm 量级的尺寸错由冒烟（PLACEHOLDER_MISMATCH）兜。
SLOPED_TOP_TOLERANCE_CM = 40.0
# 楼梯：本资产包的楼梯射线打不到（最高落点 = 下层地面 40 cm，见 verify/geo 报告），
# 只能校验「落点落在构件 z 区间内」——能抓住「设计顶面写得比实际地面还低」这类错。
SLOPED_RANGE_TOLERANCE_CM = 15.0

_reasons = []


def log(message):
    unreal.log("[level-whitebox] " + str(message))


def project_dir():
    return unreal.Paths.project_dir().replace("\\", "/").rstrip("/")


def load_config():
    path = os.environ.get("LW_CONFIG") or (project_dir() + "/BuildWhiteboxTool/level-whitebox.config.json")
    if not os.path.exists(path):
        raise RuntimeError("找不到配置：%s" % path)
    with open(path, "r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def load_level(config):
    path = os.environ.get("LW_LEVEL_JSON") or config.get("levelJson") or ""
    if not os.path.isabs(path):
        path = project_dir() + "/" + path.lstrip("/")
    with open(path, "r", encoding="utf-8-sig") as handle:
        doc = json.load(handle)
    doc["_path"] = path
    return doc


def editor_world():
    try:
        subsystem = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
        return subsystem.get_editor_world()
    except Exception:
        pass
    try:
        return unreal.EditorLevelLibrary.get_editor_world()
    except Exception:
        return None


def open_level(path):
    """headless 里默认世界是空关卡：必须先打开目标关卡，否则一个 actor 都读不到、
    所有向下探测都会报 FLOOR_GAP（2026-12-11 接进工作台流水线时实测到的假报警）。
    与 ue_smoke_check.py 的 open_level 同一套写法。"""
    if not path:
        return False
    try:
        subsystem = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        if hasattr(subsystem, "load_level"):
            return bool(subsystem.load_level(path))
    except Exception as exc:
        log("打开关卡失败：%s" % exc)
    try:
        return bool(unreal.EditorLevelLibrary.load_level(path))
    except Exception as exc:
        log("打开关卡失败（旧接口）：%s" % exc)
        return False


def _struct_value(info, name, default=None):
    """HitResult 字段：先 try get_editor_property，再退回属性访问（不同 UE 小版本两种都见过）。"""
    if info is None:
        return default
    try:
        return info.get_editor_property(name)
    except Exception:
        pass
    try:
        return getattr(info, name)
    except Exception:
        return default


def _hit_from_result(result):
    """把 line_trace_single 的返回值归一成 (blocking, info)。

    UE5 的 Python 绑定返回的是 **HitResult 结构体**（不是 tuple）——2026-12-11 接进工作台流水线时
    实测：旧代码只认 tuple，于是每一次探测都被当成「没打中」，所有可走面都报假 FLOOR_GAP。
    """
    if result is None:
        return None
    if isinstance(result, (tuple, list)):
        if not result:
            return None
        info = result[1] if len(result) > 1 else None
        return (bool(result[0]), info)
    blocking = _struct_value(result, "blocking_hit", None)
    if blocking is None:
        return None
    return (bool(blocking), result)


def _hit_dict(result):
    """把 line_trace_single 的返回值归一成 {blocking, actor, z, normal_z}。

    UE 5.9 的 Python 绑定里 FHitResult 的字段是 protected，get_editor_property 读不到
    （2026-12-13 编辑器内实测：只有 to_dict() 能拿到 blocking_hit / hit_actor / location / normal）。
    headless commandlet 里 line_trace_single 直接返回 None，这里也返回 None。
    """
    if result is None:
        return None
    if isinstance(result, (tuple, list)):
        if not result:
            return None
        info = result[1] if len(result) > 1 else None
        location = _struct_value(info, "location")
        normal = _struct_value(info, "normal")
        return {
            "blocking": bool(result[0]),
            "actor": _struct_value(info, "actor"),
            "z": getattr(location, "z", None),
            "normal_z": getattr(normal, "z", None),
        }
    to_dict = getattr(result, "to_dict", None)
    data = None
    if callable(to_dict):
        try:
            data = to_dict()
        except Exception:
            data = None
    if isinstance(data, dict):
        return {
            "blocking": bool(data.get("blocking_hit")),
            "actor": data.get("hit_actor"),
            "z": getattr(data.get("location"), "z", None),
            "normal_z": getattr(data.get("normal"), "z", None),
        }
    blocking = _struct_value(result, "blocking_hit")
    if blocking is None:
        return None
    return {
        "blocking": bool(blocking),
        "actor": _struct_value(result, "actor"),
        "z": getattr(_struct_value(result, "location"), "z", None),
        "normal_z": getattr(_struct_value(result, "normal"), "z", None),
    }


def line_trace(world, start, end, ignore_actor=None):
    """返回 (hit, actor, location_z, normal_z)；失败返回 (False, None, None, None)。

    另记一笔「射线 API 到底能不能用」：UE 5.9 headless（-run=pythonscript 的 commandlet）里
    `line_trace_single` 实测返回 None（不返回 HitResult）——这时所有探测都是「没打中」，
    不能当成关卡有洞（2026-12-11 接进工作台流水线时抓到 120 条假 FLOOR_GAP）。
    """
    # ignore_actor 支持单个 actor 或 actor 列表：占位是一批，§6.3 要一起跳过。
    if isinstance(ignore_actor, (list, tuple, set)):
        ignore = [item for item in ignore_actor if item is not None]
    else:
        ignore = [ignore_actor] if ignore_actor else []
    channel = unreal.TraceTypeQuery.TRACE_TYPE_QUERY1
    debug_enum = getattr(unreal, "DrawDebugTrace", None)
    debug_none = getattr(debug_enum, "NONE", None) if debug_enum is not None else None
    attempts = []
    if debug_none is not None:
        attempts.append(lambda: unreal.SystemLibrary.line_trace_single(
            world, start, end, channel, True, ignore, debug_none, True))
    attempts.append(lambda: unreal.SystemLibrary.line_trace_single(
        world, start, end, channel, True, ignore))
    attempts.append(lambda: unreal.SystemLibrary.line_trace_single(
        world, start, end, channel, True, False))
    for attempt in attempts:
        try:
            result = attempt()
        except Exception:
            continue
        TRACE_STATE["calls"] += 1
        if result is None:
            # 绑定返回 None：这个版本 / 这个上下文里射线拿不到结果。
            TRACE_STATE["nulls"] += 1
            return False, None, None, None
        values = _hit_dict(result)
        if values is None:
            continue
        TRACE_STATE["usable"] += 1
        if not values["blocking"]:
            return False, None, None, None
        if values["z"] is None or values["normal_z"] is None:
            continue
        return True, values["actor"], values["z"], values["normal_z"]
    return False, None, None, None


def all_level_actors():
    try:
        subsystem = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        return list(subsystem.get_all_level_actors())
    except Exception:
        return list(unreal.EditorLevelLibrary.get_all_level_actors())


def actor_tags(actor):
    try:
        return {str(t) for t in actor.tags}
    except Exception:
        return set()


def is_generated(actor):
    return any(t.startswith(TAG_PREFIX) for t in actor_tags(actor))


def is_light(actor):
    """光源 actor：tag 精确等于 LW_GEN_LIGHT（模型 LIGHT_<id> / 点光源 LIGHT_src_<id> / 碰撞盒 LIGHT_col_<id>）。"""
    return LIGHT_TAG in actor_tags(actor)


def is_terrain(actor):
    """地形 actor（TASK-066）：tag 精确等于 LW_GEN_TERRAIN（水 / 瀑布）。"""
    return TERRAIN_TAG in actor_tags(actor)


def is_mountain(actor):
    """山体 actor（3c）：tag 精确等于 LW_GEN_MOUNTAIN（可见网格 + 隐形碰撞代理）。"""
    return MOUNTAIN_TAG in actor_tags(actor)


def light_summary(light_actors):
    """光源按三类分开计数（模型 / 点光源 / 碰撞盒）；total = 带 LW_GEN_LIGHT tag 的 actor 总数。"""
    counts = {"total": len(light_actors), "models": 0, "pointLights": 0, "collisionBoxes": 0}
    for actor in light_actors:
        label = actor_label(actor)
        if label.startswith("LIGHT_col_"):
            counts["collisionBoxes"] += 1
        elif label.startswith("LIGHT_src_"):
            counts["pointLights"] += 1
        elif label.startswith("LIGHT_"):
            counts["models"] += 1
    return counts


def actor_label(actor):
    try:
        return str(actor.get_actor_label())
    except Exception:
        return "?"


def is_ceiling_actor(actor):
    """构建包自动生成的天花板 actor（2026-12-16）：向下探测可走面时要跳过它。"""
    label = actor_label(actor)
    if "_ceiling_" in label:
        return True
    try:
        folder = str(actor.get_folder_path()).replace("\\", "/").rstrip("/")
        return folder.split("/")[-1] == "ceiling"
    except Exception:
        return False


def is_landscape(actor):
    try:
        return isinstance(actor, unreal.Landscape) or "Landscape" in type(actor).__name__
    except Exception:
        return "Landscape" in type(actor).__name__


def point_in_polygon(x, y, polygon):
    inside = False
    n = len(polygon)
    j = n - 1
    for i in range(n):
        xi, yi = float(polygon[i][0]), float(polygon[i][1])
        xj, yj = float(polygon[j][0]), float(polygon[j][1])
        if (yi > y) != (yj > y):
            cross = (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi
            if x < cross:
                inside = not inside
        j = i
    return inside


def expected_top(shape, x, y):
    """平层返回顶面 Z；坡/梯按主轴线性插值。"""
    box = shape["aabb"]
    z0, z1 = box[4], box[5]
    kind = shape.get("kind")
    if kind in ("ramp", "stair"):
        dx = box[1] - box[0]
        dy = box[3] - box[2]
        if dx >= dy:
            t = (x - box[0]) / dx if dx else 0.0
        else:
            t = (y - box[2]) / dy if dy else 0.0
        t = min(1.0, max(0.0, t))
        if int(shape.get("rot", 0) or 0) in (90, 180, 270):
            t = 1.0 - t
        return z0 + (z1 - z0) * t
    return z1


def obb_plan_polygon(obb):
    """obb 的俯视四角（世界 x / y），与 obb.js 同口径；不是合法 obb 返回 None。"""
    if not isinstance(obb, dict):
        return None
    try:
        center = [float(v) for v in obb["center"]]
        size = [float(v) for v in obb["size"]]
        yaw = float(obb.get("yaw") or 0) * math.pi / 180.0
    except (KeyError, TypeError, ValueError):
        return None
    if len(center) != 3 or len(size) != 3 or any(v <= 0 for v in size):
        return None
    cosy, siny = math.cos(yaw), math.sin(yaw)
    hx, hy = size[0] / 2.0, size[1] / 2.0
    pts = []
    for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        pts.append((center[0] + su * hx * cosy - sv * hy * siny,
                    center[1] + su * hx * siny + sv * hy * cosy))
    return pts


def sample_inset_cm(box, sloped=False):
    """采样边距（cm）：平面固定 120 cm、斜面 15 cm；窄面按短边 30% 收（TASK-054 §6.12-A1 / 裁决 C3）。"""
    span_cm = min(box[1] - box[0], box[3] - box[2]) * 100.0
    cap = SAMPLE_INSET_SLOPED_CM if sloped else SAMPLE_INSET_CM
    return min(cap, max(0.0, span_cm * SAMPLE_INSET_MAX_RATIO))


def covered_by_above(solids, shape_id, x, y, expect_z_m):
    """这个采样点正上方是否站着**别的构件**（墙 / 占位构件 / 平台）：是就跳过，不当成本面的顶面。

    判据：另一块的俯视范围盖住该点，且它的顶面比自己这块面的顶面高出容差以上——
    射线从上往下打，命中的会是它的顶面，报 FLOOR_HEIGHT 是假报警（D01 的 78 条全是这个）。
    """
    limit = expect_z_m + HEIGHT_TOLERANCE_CM / 100.0
    for item in solids or ():
        if item.get("id") == shape_id:
            continue
        box = item["aabb"]
        if not (box[0] <= x <= box[1] and box[2] <= y <= box[3]):
            continue
        if box[5] > limit:
            return True
    return False


def sample_floor(world, shape, issues, counter, ignore=None, solids=None):
    box = shape["aabb"]
    z_top = expected_top(shape, (box[0] + box[1]) / 2.0, (box[2] + box[3]) / 2.0)
    # 转过角度的可走面（obb）：只在它自己的俯视轮廓里取样，别拿世界包围盒的空角当漏地面。
    obb_poly = obb_plan_polygon(shape.get("obb"))
    sid = shape.get("id")
    sloped = shape.get("kind") in SLOPED_KINDS
    inset = sample_inset_cm(box, sloped) / 100.0
    # 斜面的「设计顶面」= 构件自己的最高点（不许靠 expected_top 猜坡向：aabb 里没有坡向）
    sloped_design_top_cm = box[5] * 100.0
    sloped_hits = []
    x = box[0] + inset
    while x <= box[1] - inset + 1e-9:
        y = box[2] + inset
        while y <= box[3] - inset + 1e-9:
            if obb_poly is not None and not point_in_polygon(x, y, obb_poly):
                y += SAMPLE_STEP_CM / 100.0
                continue
            if covered_by_above(solids, sid, x, y, box[5] if sloped else z_top):
                counter["skippedCovered"] = counter.get("skippedCovered", 0) + 1
                y += SAMPLE_STEP_CM / 100.0
                continue
            start = unreal.Vector(x * 100.0, y * 100.0, (z_top + TRACE_DOWN_CM / 100.0) * 100.0)
            end = unreal.Vector(x * 100.0, y * 100.0, (z_top - TRACE_DOWN_CM / 100.0) * 100.0)
            hit, actor, hit_z, normal_z = line_trace(world, start, end, ignore)
            counter["samples"] += 1
            if not hit:
                issues.append({
                    "level": "P1", "code": "FLOOR_GAP",
                    "message": "%s 在 (%.1f, %.1f) 向下探测无地面" % (shape.get("id"), x, y),
                })
                break
            expect_z = expected_top(shape, x, y) * 100.0
            if sloped:
                # 斜面不做逐点比顶面（开放式踏步会从缝里打到下层地面），先收齐落点，
                # 整块面采完再比「最高落点 vs 设计顶面」——顶面写错一定看得出来。
                sloped_hits.append(hit_z)
                counter["slopedSamples"] = counter.get("slopedSamples", 0) + 1
            elif abs(hit_z - expect_z) > HEIGHT_TOLERANCE_CM:
                issues.append({
                    "level": "P1", "code": "FLOOR_HEIGHT",
                    "message": "%s 在 (%.1f, %.1f) 顶面 %.0f cm，设计 %.0f cm" % (
                        shape.get("id"), x, y, hit_z, expect_z),
                })
                break
            if not is_generated(actor):
                issues.append({
                    "level": "P1", "code": "FLOOR_NOT_GENERATED",
                    "message": "%s 在 (%.1f, %.1f) 命中的是 %s，不是本工具生成的可走面" % (
                        shape.get("id"), x, y, actor_label(actor)),
                })
                break
            y += SAMPLE_STEP_CM / 100.0
        x += SAMPLE_STEP_CM / 100.0

    if sloped and sloped_hits:
        observed_top = max(sloped_hits)
        if shape.get("kind") == "ramp":
            if abs(observed_top - sloped_design_top_cm) > SLOPED_TOP_TOLERANCE_CM:
                issues.append({
                    "level": "P1", "code": "FLOOR_HEIGHT",
                    "message": "%s（ramp）最高落点 %.0f cm，设计顶面 %.0f cm（容差 %.0f cm）" % (
                        sid, observed_top, sloped_design_top_cm, SLOPED_TOP_TOLERANCE_CM),
                })
        else:
            low = box[4] * 100.0 - SLOPED_RANGE_TOLERANCE_CM
            high = box[5] * 100.0 + SLOPED_RANGE_TOLERANCE_CM
            if observed_top < low or observed_top > high:
                issues.append({
                    "level": "P1", "code": "FLOOR_HEIGHT",
                    "message": "%s（stair）最高落点 %.0f cm，不在构件 z 区间 "
                               "%.0f–%.0f cm（±%.0f cm）内" % (
                                   sid, observed_top, box[4] * 100.0, box[5] * 100.0,
                                   SLOPED_RANGE_TOLERANCE_CM),
                })


def sample_terrain(world, doc, issues, counter):
    regions = ((doc.get("terrain") or {}).get("regions") or [])
    for region in regions:
        polygon = region.get("polygon")
        if not isinstance(polygon, list) or len(polygon) < 3:
            continue
        xs = [float(p[0]) for p in polygon]
        ys = [float(p[1]) for p in polygon]
        steps = 0
        x = min(xs) + 1.0
        while x < max(xs) - 0.5 and steps < 200:
            y = min(ys) + 1.0
            while y < max(ys) - 0.5 and steps < 200:
                if point_in_polygon(x, y, polygon):
                    start = unreal.Vector(x * 100.0, y * 100.0, 5000.0)
                    end = unreal.Vector(x * 100.0, y * 100.0, -2000.0)
                    hit, actor, hit_z, normal_z = line_trace(world, start, end)
                    counter["terrainSamples"] += 1
                    steps += 1
                    if hit and is_landscape(actor) and normal_z is not None and normal_z > 0.5:
                        issues.append({
                            "level": "P1", "code": "TERRAIN_WALKABLE",
                            "message": "地形 %s 在 (%.1f, %.1f) 可站（Z=%.0f cm），应关闭玩家碰撞或加挡墙" % (
                                region.get("id"), x, y, hit_z),
                        })
                        return
                y += 2.0
            x += 2.0


def _report_stem(doc, config):
    """几何校验报告的 stem（不含后缀）；doc 没有时尽量从 config 推出来。"""
    doc = doc if isinstance(doc, dict) else {}
    target_dir = os.path.dirname(str(doc.get("_path") or ""))
    level_id = str((doc.get("meta") or {}).get("levelId") or "")
    if config and (not target_dir or not level_id):
        path = os.environ.get("LW_LEVEL_JSON") or config.get("levelJson") or ""
        if path and not os.path.isabs(path):
            path = project_dir() + "/" + path.lstrip("/")
        if path:
            target_dir = target_dir or os.path.dirname(path)
            if not level_id and os.path.exists(path):
                try:
                    with open(path, "r", encoding="utf-8-sig") as handle:
                        level_id = str((json.load(handle).get("meta") or {}).get("levelId") or "")
                except (OSError, ValueError):
                    level_id = ""
            if not level_id:
                base = os.path.basename(path)
                if base.endswith("_Level.json"):
                    level_id = base[: -len("_Level.json")]
                elif base:
                    level_id = os.path.splitext(base)[0]
    if not target_dir:
        target_dir = os.path.join(project_dir(), "BuildWhiteboxTool")
    if level_id:
        return os.path.join(target_dir, "%s_几何校验报告" % level_id)
    return ""


def _write_lines(path, lines):
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")


def _failure_stems(doc, config):
    stem = _report_stem(doc, config)
    if stem:
        return [stem]
    target_dir = os.path.dirname(os.environ.get("LW_CONFIG") or "")
    if not target_dir:
        target_dir = os.path.join(project_dir(), "BuildWhiteboxTool")
    try:
        return [os.path.join(target_dir, name[: -len(".json")])
                for name in os.listdir(target_dir) if name.endswith("_几何校验报告.json")]
    except OSError:
        return []


def write_failure_report(config, doc, batch, started, exc):
    """异常时用当次 batch / 原因覆盖同一路径的 JSON 与 MD（不留旧「通过」）。"""
    stems = _failure_stems(doc, config)
    if not stems:
        return
    payload = {
        "status": "error",
        "ok": False,
        "verified": False,
        "error": str(exc),
        "traceback": traceback.format_exc(limit=5),
        "batch": batch,
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
        "durationMs": int((time.time() - started) * 1000),
    }
    for stem in stems:
        with open(stem + ".json", "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
        _write_lines(stem + ".md", [
            "# 白盒几何校验",
            "",
            "- 结果：失败（异常）",
            "- 批次：%s" % batch,
            "- 错误：%s" % exc,
            "- 耗时：%.1f s" % (payload["durationMs"] / 1000.0),
            "",
            "本次几何校验没有完成，以上是本次批次的失败原因；上一批的报告已作废。",
        ])


def main():
    started = time.time()
    batch = time.strftime("%Y%m%d-%H%M%S")
    TRACE_STATE["calls"] = 0
    TRACE_STATE["nulls"] = 0
    TRACE_STATE["usable"] = 0
    report_state = {"config": None, "doc": None, "written": False}
    try:
        config = load_config()
        report_state["config"] = config
        doc = load_level(config)
        report_state["doc"] = doc
        # 先打开目标关卡：headless 启动时编辑器停在空关卡，不开就等于对着空世界采样（全是假 FLOOR_GAP）。
        level_path = str(config.get("levelPath") or "")
        if level_path:
            if not open_level(level_path):
                log("打开关卡失败，仍继续（采样可能全是假报警）：%s" % level_path)
        world = editor_world()
        if world is None:
            raise RuntimeError("拿不到编辑器世界")

        actors = all_level_actors()
        light_actors = [a for a in actors if is_light(a)]
        light_counts = light_summary(light_actors)
        # 光源单列：不计入既有生成物数量 / actorLimit 预算。
        # TASK-066：地形（LW_GEN_TERRAIN）同样单列——不计入 generated / byKind / actorLimit。
        terrain_actors = [a for a in actors if is_terrain(a)]
        # 3c：山体（LW_GEN_MOUNTAIN，可见网格 + 隐形 BlockAll 代理）同样单列。
        mountain_actors = [a for a in actors if is_mountain(a)]
        # P0-4：PlayerStart 单列（不是白盒几何；由 ue_smoke_check 回读位置 / 朝向），不计入 generated / byKind。
        player_start_actors = [a for a in actors if PLAYER_START_TAG in actor_tags(a)]
        generated = [a for a in actors if is_generated(a) and not is_light(a) and not is_terrain(a)
                     and not is_mountain(a) and PLAYER_START_TAG not in actor_tags(a)]
        # 占位不是几何：向下探测必须跳过它们，否则开碰撞后会把占位顶面判成 FLOOR_HEIGHT（§6.3）。
        # 识别规则与 drift_ue 同一套：占位 label 带 PH_；TASK-048 起机关原型（label 带 _MECH_）
        # 也不再是几何占位，一并跳过，否则原型顶面会被判成 FLOOR_HEIGHT。
        # TASK-051-B：触发区（label 带 _TRIG_）是**空体积**，不参与净高 / 退线，同样跳过。
        placeholders = [a for a in generated
                        if "PH_" in actor_label(a) or "_MECH_" in actor_label(a)
                        or "_TRIG_" in actor_label(a)]
        counts = {}
        for actor in generated:
            label = actor_label(actor)
            kind = label.split("_")[1] if len(label.split("_")) > 1 else "其他"
            counts[kind] = counts.get(kind, 0) + 1

        issues = []
        counter = {"samples": 0, "terrainSamples": 0, "skippedCovered": 0}
        # 剔除（cut）是工作台编辑标记：引擎里没有对应 actor，也不是遮挡 / 可走几何。
        all_shapes = [s for s in ((doc.get("birdseye") or {}).get("shapes") or [])
                      if s.get("kind") != "cut"]
        solids = [{"id": s.get("id"), "aabb": [float(v) for v in s["aabb"]]}
                  for s in all_shapes
                  if isinstance(s.get("aabb"), (list, tuple)) and len(s["aabb"]) == 6]
        walkable = [s for s in all_shapes
                    if s.get("kind") in ("floor", "platform", "bridge", "ramp", "stair")]
        # 天花板盖在可走面上方：不跳过它，向下探测会先打到天花板（把正常顶面误判成 FLOOR_HEIGHT）。
        # 它只由构建包自动生成；几何高度仍由数据校验 CAP_CEILING_TOO_LOW 管，不靠这里。
        ceiling_actors = [a for a in generated if is_ceiling_actor(a)]
        # TASK-061：光源不是可走几何（模型无碰撞，blocks=true 的碰撞盒是刻意挡路体），
        # 向下探测跳过光源 actor，否则会打到矮柱灯 / 篝火碰撞盒顶面，把正常地板误报成 FLOOR_HEIGHT / FLOOR_NOT_GENERATED。
        # TASK-066：地形不是可走白盒几何（水 / 瀑布 NoCollision），向下探测同样跳过它们。
        # 3c：山体可见网格 NoCollision、隐形代理 BlockAll —— 不跳过会打到隐形代理，把楼板误判成 FLOOR_HEIGHT。
        for shape in walkable:
            sample_floor(world, shape, issues, counter,
                         placeholders + ceiling_actors + light_actors + terrain_actors
                         + mountain_actors + player_start_actors, solids)
        sample_terrain(world, doc, issues, counter)

        # 射线一张都没回来 = 这个上下文里 API 不可用（UnrealEditor-Cmd.exe 的 commandlet 实测如此；
        # GUI 版 UnrealEditor.exe 能拿到结果，TASK-053 起的几何校验都是在 GUI 版里跑的）：
        # 把依赖射线的结论全部撤掉，只报「未执行」，不拿假洞去吓人。
        trace_calls = TRACE_STATE["calls"]
        trace_nulls = TRACE_STATE["nulls"]
        trace_usable = TRACE_STATE["usable"]
        trace_unavailable = trace_calls > 0 and trace_usable == 0
        if trace_unavailable:
            trace_codes = {"FLOOR_GAP", "FLOOR_HEIGHT", "FLOOR_NOT_GENERATED",
                           "TERRAIN_WALKABLE", "FLOOR_NOT_WALKABLE"}
            issues = [i for i in issues if i.get("code") not in trace_codes]
            counter = {"samples": 0, "terrainSamples": 0, "skippedCovered": 0}

        budget = doc.get("budget") or {}
        if budget.get("actorLimit") and len(generated) > budget["actorLimit"]:
            issues.append({
                "level": "P2", "code": "ACTOR_BUDGET",
                "message": "生成物 %d 个，超过预算 %d" % (len(generated), budget["actorLimit"]),
            })

        probed_points = counter["samples"] + counter["terrainSamples"]
        has_problems = any(i["level"] in ("P0", "P1") for i in issues)
        verified = (not trace_unavailable) and trace_usable > 0 and probed_points > 0
        if has_problems:
            status = "failed"
        elif verified:
            status = "passed"
        else:
            status = "unverified"
        if status == "unverified":
            reason = "TRACE_UNAVAILABLE" if trace_unavailable else "NO_SAMPLES"
        else:
            reason = ""
        if trace_unavailable:
            note = ("射线 API 在这个上下文不可用（line_trace_single 返回 None）：本批几何校验未执行 / 未验证，"
                    "不能给出几何结论；实测：UnrealEditor-Cmd.exe 的 commandlet 返回 None，"
                    "GUI 版 UnrealEditor.exe 可用（TASK-053/054）。")
        elif not verified:
            note = "没有采到任何可走面 / 地形采样点：本批几何校验未执行 / 未验证，不能给出几何结论。"
        else:
            note = ""

        payload = {
            "status": status,
            "ok": status == "passed",
            "verified": verified,
            "reason": reason,
            "batch": batch,
            "levelVersion": (doc.get("meta") or {}).get("version"),
            "generatedActors": len(generated),
            "byKind": counts,
            "lights": light_counts,
            "mountainActors": len(mountain_actors),
            "playerStartActors": len(player_start_actors),
            "samples": counter["samples"],
            "terrainSamples": counter["terrainSamples"],
            "skippedCovered": counter.get("skippedCovered", 0),
            "sampleInsetCm": SAMPLE_INSET_CM,
            "slopedSamples": counter.get("slopedSamples", 0),
            "slopedInsetCm": SAMPLE_INSET_SLOPED_CM,
            "slopedTopToleranceCm": SLOPED_TOP_TOLERANCE_CM,
            "traceRan": trace_usable > 0,
            "traceUnavailable": trace_unavailable,
            "traceCalls": trace_calls,
            "traceNullResults": trace_nulls,
            "traceUsableResults": trace_usable,
            "probedPoints": probed_points,
            "issues": issues,
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
            "durationMs": int((time.time() - started) * 1000),
            "note": note,
        }

        target_dir = os.path.dirname(doc.get("_path", "")) or project_dir()
        level_id = str((doc.get("meta") or {}).get("levelId") or "L")
        stem = os.path.join(target_dir, "%s_几何校验报告" % level_id)
        with open(stem + ".json", "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)

        status_text = {"passed": "通过", "failed": "有问题", "unverified": "未执行 / 未验证"}.get(
            status, status)
        lines = [
            "# 白盒几何校验",
            "",
            "- 批次：%s" % batch,
        ]
        if note:
            lines.append("- 说明：%s" % note)
        lines += [
            "- 生成物：%d 个" % len(generated),
            "- 光源：%d 个（模型 %d / 点光源 %d / 碰撞盒 %d；tag %s，不计入生成物数量与预算）" % (
                light_counts["total"], light_counts["models"], light_counts["pointLights"],
                light_counts["collisionBoxes"], LIGHT_TAG),
            "- PlayerStart：%d 个（单列，不计入生成物；由冒烟回读）" % len(player_start_actors),
            "- 山体：%d 个（tag %s，单列，不计入生成物、不参与可走面采样）" % (
                len(mountain_actors), MOUNTAIN_TAG),
            "- 可走面采样：%d 点（平面边距 %.0f cm、斜面边距 %.0f cm；另有 %d 点因正上方站着别的构件而跳过）" % (
                counter["samples"], SAMPLE_INSET_CM, SAMPLE_INSET_SLOPED_CM,
                counter.get("skippedCovered", 0)),
            "- 斜面（坡 / 梯）采样 %d 点：只比「最高落点 vs 设计顶面」（容差 %.0f cm），"
            "开放式踏步的低点不算错" % (counter.get("slopedSamples", 0), SLOPED_TOP_TOLERANCE_CM),
            "- 地形采样：%d 点" % counter["terrainSamples"],
            "- 射线 API：调用 %d 次 / 返回 None %d 次 / 可读结果 %d 次（有效采样点 %d 个）" % (
                trace_calls, trace_nulls, trace_usable, probed_points),
            "- 结论：%s" % status_text,
            "",
        ]
        if issues:
            lines.append("## 问题")
            for issue in issues:
                lines.append("- [%s][%s] %s" % (issue["level"], issue["code"], issue["message"]))
        elif status == "passed":
            lines.append("没有发现几何问题。")
        elif status == "unverified":
            lines.append("本批未取得有效采样点，几何覆盖未执行 / 未验证；不给出几何结论。")
        _write_lines(stem + ".md", lines)
        report_state["written"] = True
        log("几何校验完成：%d 个问题，结论 %s" % (len(issues), status))
    except Exception as exc:
        if not report_state["written"]:
            try:
                write_failure_report(report_state["config"], report_state["doc"], batch, started, exc)
            except Exception:
                pass
        unreal.log_error("[level-whitebox] 几何校验失败：%s" % exc)
        unreal.log_error(traceback.format_exc())


if __name__ == "__main__":
    main()

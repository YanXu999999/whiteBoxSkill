# -*- coding: utf-8 -*-
"""在 Unreal Editor 内运行：白盒冒烟检查（生成后回读，验证尺寸与数量）。

它不依赖场景查询，只读 actor 的名称/标签/包围盒，所以 headless 也能跑：
    UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript -script="<本文件>" -unattended

检查项：
1. 关卡能被打开，生成物数量与 level.json 的 shapes 数量一致。
2. 每个 shape 都有对应 label 的 actor（默认 `{area}_{kind}_{id}`）。
3. actor 包围盒中心与尺寸和设计 AABB 一致（容差 5 cm）。
4. 生成物都带本轮 `config.tag` 标签（默认 `LW_GEN`；8 `LW_GEN_L0` / 9 `LW_GEN_MECH` / 13 `LW_GEN_A<区>`）。
5. 按 spawn 标记生成的主 PlayerStart 恰有 1 个：label / 位置（pos × 100 cm）/ yaw（= facing）与生成器同一份期望一致。

报告写到 level.json 同目录：`<编号>_冒烟报告.json / .md`。
"""

import json
import os
import sys
import time
import traceback

import unreal  # type: ignore

# 脚本目录进 sys.path：与 gen_ue_blockout 读同一份输入（构建包优先）
_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
import level_source  # noqa: E402
import mechanism_spawn as mspawn  # noqa: E402  占位分拣 / 属性回读与生成器同一套规则
import terrain_ue  # noqa: E402  地形期望值的唯一真值（TASK-066 §6.1/§6.8）

TAG = "LW_GEN"
TOL_CM = 5.0
# P0-4：按 spawn 标记生成的 PlayerStart（额外带这个稳定 tag，冒烟用来识别 / 单列）
PLAYER_START_TAG = "LW_PLAYER_START"
# 3c：山体（可见网格 + 隐形碰撞代理）独立 tag；不进上面 actors / total_expected，单列 check_mountains。
MOUNTAIN_TAG = "LW_GEN_MOUNTAIN"
YAW_TOLERANCE_DEG = 0.5
# TASK-066 §6.8：地形属性回读容差（长度 cm / 方向向量）
TERRAIN_LEN_TOL = 0.01
TERRAIN_DIR_TOL = 1e-3
# TASK-066 §14.2（F2）：地形 Tint 线性分量容差
TERRAIN_TINT_TOL = 1e-3


def project_dir():
    return unreal.Paths.project_dir().replace("\\", "/").rstrip("/")


def load_config():
    path = os.environ.get("LW_CONFIG") or (project_dir() + "/BuildWhiteboxTool/level-whitebox.config.json")
    with open(path, "r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def load_level_doc(config):
    return level_source.load_source(config, project_dir())


def open_level(path):
    subsystem = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    if hasattr(subsystem, "load_level"):
        return bool(subsystem.load_level(path))
    return False


def all_actors():
    subsystem = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    return list(subsystem.get_all_level_actors())


def tags_of(actor):
    try:
        return {str(t) for t in actor.tags}
    except Exception:
        return set()


def label_of(actor):
    try:
        return str(actor.get_actor_label())
    except Exception:
        return ""


def bounds_of(actor):
    # 只算有碰撞的组件：Blockout 的 BillboardComponent 图标会把包围盒撑大。
    origin, extent = actor.get_actor_bounds(True)
    return origin, extent


def expected_labels(doc, config):
    naming = config.get("naming") or {}
    tpl = naming.get("labelTemplate") or "{area}_{kind}_{id}"
    seq = {}
    result = {}
    for shape in (doc.get("birdseye") or {}).get("shapes") or []:
        kind = shape.get("kind", "?")
        # 剔除（cut）是工作台编辑标记，不进 UE；冒烟不把它算进期望 actor。
        if kind == "cut":
            continue
        # 3c：山体走网格路径（可见 + 隐形碰撞代理），打 LW_GEN_MOUNTAIN，不进 config.tag 的构件期望。
        if kind == "mountain":
            continue
        seq[kind] = seq.get(kind, 0) + 1
        label = tpl.format(area=shape.get("areaId", "NA"), kind=kind, seq=seq[kind],
                           id=shape.get("id") or "%03d" % seq[kind])
        result[label] = shape
    return result


def trigger_zones_of(doc):
    """顶层 `triggerZones[]`；doc 里没有就按 `_path` 重读源文件（与生成器同一条兜底）。"""
    zones = doc.get("triggerZones")
    if isinstance(zones, list):
        return [item for item in zones if isinstance(item, dict)]
    path = doc.get("_path")
    if not path or not os.path.exists(path):
        return []
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            raw = json.load(handle)
    except Exception:
        return []
    zones = raw.get("triggerZones")
    return [item for item in zones if isinstance(item, dict)] if isinstance(zones, list) else []


def expected_zones(doc, config):
    """触发区 label → 定义（`{areaId}_TRIG_{id}`，TASK-051 §12-A5）。

    TASK-051-B §6.6：触发区是**空体积 actor**，不是占位、也不是构件，单列一类回读，
    绝不能算成「缺失占位」。
    """
    result = {}
    for zone in trigger_zones_of(doc):
        area = str(zone.get("areaId") or "NA")
        zid = str(zone.get("id") or "")
        if not zid:
            continue
        result["%s_TRIG_%s" % (area, zid)] = zone
    return result

def _split_placeholders(doc, config):
    return mspawn.split_placeholders(level_source.placeholders_of(doc, config.get("tag") or TAG))


def expected_placeholders(doc, config):
    """敌人 / 场景占位的 label → 定义。与 gen_ue_blockout 同一条规则。

    TASK-048 §6.5：机关不再生成 Blockout 占位，所以这里只收 reason=placeholder 的项。
    """
    naming = config.get("naming") or {}
    tpl = naming.get("labelTemplate") or "{area}_{kind}_{id}"
    seq = {}
    result = {}
    for entry in _split_placeholders(doc, config)["skip"]:
        if entry["reason"] != "placeholder":
            continue
        item = entry["item"]
        klass = item.get("class", "?")
        seq[klass] = seq.get(klass, 0) + 1
        label = level_source.placeholder_label(
            tpl, item.get("areaId") or "NA", klass, seq[klass], item.get("id") or "")
        result[label] = item
    return result


# 有地面文字的内容类（TASK-052 npc/quest；TASK-053 批 5 保留的演出 / 镜头 / 音频）。与生成器主循环同一名单。
CONTENT_TEXT_CLASSES = ("npc", "quest", "cutscene", "camera", "audio")


def expected_content_texts(doc, config):
    """内容类占位的地面文字 label（占位 label + _text）。只验在不在。"""
    naming = config.get("naming") or {}
    tpl = naming.get("labelTemplate") or "{area}_{kind}_{id}"
    seq = {}
    result = {}
    for entry in _split_placeholders(doc, config)["skip"]:
        if entry.get("reason") != "placeholder":
            continue
        item = entry.get("item") or {}
        klass = str(item.get("class") or "")
        if klass not in CONTENT_TEXT_CLASSES:
            continue
        seq[klass] = seq.get(klass, 0) + 1
        label = level_source.placeholder_label(
            tpl, item.get("areaId") or "NA", klass, seq[klass], item.get("id") or "")
        result[label + "_text"] = item
    return result


def quest_markers_of(doc, config):
    """source 里的 kind=quest 标记（id → 标记）。

    源是构建包时 doc 没有 markers，按 config.levelJson 补读一次（与生成器同一条兜底）。
    """
    out = {}

    def _collect(source):
        for marker in ((source or {}).get("birdseye") or {}).get("markers") or []:
            if isinstance(marker, dict) and marker.get("kind") == "quest" and marker.get("id"):
                out.setdefault(str(marker["id"]), marker)

    _collect(doc)
    if out:
        return out
    path = str(config.get("levelJson") or "")
    if path and os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8-sig") as handle:
                _collect(json.load(handle))
        except (OSError, ValueError):
            pass
    return out


def expected_quest_points(doc, config):
    """任务点 actor 的 label（区域_QUEST_标记id）→ {qid, qrole}；与生成器 place_quest_point 同源。"""
    result = {}
    for mid, marker in quest_markers_of(doc, config).items():
        attrs = marker.get("attrs") if isinstance(marker.get("attrs"), dict) else {}
        label = "%s_QUEST_%s" % (str(marker.get("areaId") or "NA"), mid)
        result[label] = {"qid": str(attrs.get("qid") or ""), "qrole": str(attrs.get("qrole") or "")}
    return result


def _terrain_float(actor, prop):
    try:
        return float(mspawn.read_prop(actor, prop))
    except (KeyError, TypeError, ValueError):
        return None


def _terrain_bool(actor, prop):
    try:
        return bool(mspawn.read_prop(actor, prop))
    except KeyError:
        return None


def _terrain_footprint_len(actor):
    try:
        return len(mspawn.read_prop(actor, "Footprint"))
    except (KeyError, TypeError):
        return None


def _terrain_vector(actor, prop):
    try:
        value = mspawn.read_prop(actor, prop)
    except KeyError:
        return None
    try:
        return [float(value.x), float(value.y), float(value.z)]
    except Exception:
        try:
            return [float(value[0]), float(value[1]), float(value[2])]
        except Exception:
            return None


def _collision_name(value):
    name = getattr(value, "name", None)
    if name is None:
        name = str(value or "")
    return str(name).replace("_", "").strip().lower()


def _terrain_component(actor, prop):
    try:
        value = getattr(actor, prop)
        if value is not None:
            return value
    except Exception:
        pass
    try:
        return mspawn.read_prop(actor, prop)
    except KeyError:
        return None


def _component_collision(comp):
    if comp is None:
        return None
    getter = getattr(comp, "get_collision_enabled", None)
    if callable(getter):
        try:
            return getter()
        except Exception:
            pass
    try:
        return comp.get_editor_property("collision_enabled")
    except Exception:
        return None


def _terrain_tint(actor):
    """读 Tint（FLinearColor）的线性 r / g / b；读不到返回 None。"""
    try:
        value = mspawn.read_prop(actor, "Tint")
    except KeyError:
        return None
    try:
        return [float(value.r), float(value.g), float(value.b)]
    except Exception:
        try:
            return [float(value[0]), float(value[1]), float(value[2])]
        except Exception:
            return None


def _mountain_items(doc):
    """构建包 / level.json 里的山体条目（带 collision 的 mesh 条目）。

    构建包来源时重开包原文件取 primitives[]——level_source.load_package 归一化 shapes 时
    不带 collision / mountain，这里按 id 从包里补回（与 lights_from_package 同一做法）。
    """
    if not isinstance(doc, dict):
        return []
    if doc.get("_source") == "package":
        path = doc.get("_path") or ""
        if not path or not os.path.exists(path):
            return []
        try:
            with open(path, "r", encoding="utf-8-sig") as handle:
                raw = json.load(handle)
        except Exception:
            return []
        return [item for item in (raw.get("primitives") or [])
                if isinstance(item, dict) and item.get("kind") == "mountain"]
    shapes = ((doc.get("birdseye") or {}).get("shapes") or [])
    return [shape for shape in shapes if isinstance(shape, dict) and shape.get("kind") == "mountain"]


def expected_mountain_labels(doc, config):
    """山体可见网格 label → 条目（与生成器主循环 seq 同序），隐形代理 = label + "_COL"。"""
    naming = (config or {}).get("naming") or {}
    tpl = naming.get("labelTemplate") or "{area}_{kind}_{id}"
    result = {}
    seq = 0
    for item in _mountain_items(doc):
        seq += 1
        label = tpl.format(area=item.get("areaId") or "NA", kind="mountain", seq=seq,
                           id=item.get("id") or "%03d" % seq)
        result[label] = item
    return result


def _static_mesh_path(component):
    try:
        mesh = component.get_editor_property("static_mesh")
    except Exception:
        mesh = None
    if mesh is None:
        mesh = getattr(component, "static_mesh", None)
    if mesh is None:
        return ""
    for name in ("get_path_name", "get_name"):
        fn = getattr(mesh, name, None)
        if callable(fn):
            try:
                return str(fn())
            except Exception:
                continue
    return str(mesh)


def _collision_profile_name(component):
    getter = getattr(component, "get_collision_profile_name", None)
    if callable(getter):
        try:
            return str(getter())
        except Exception:
            pass
    try:
        return str(component.get_editor_property("collision_profile_name"))
    except Exception:
        return None


def _component_is_visible(component):
    fn = getattr(component, "is_visible", None)
    if callable(fn):
        try:
            return bool(fn())
        except Exception:
            pass
    try:
        return bool(component.get_editor_property("visible"))
    except Exception:
        return None


def check_mountains(doc, config, issues):
    """山体（3c）：tag 精确 LW_GEN_MOUNTAIN，每座山 = 可见网格（NoCollision）+ 隐形代理（BlockAll）。

    期望全部来自构建包 primitives[] / level.json shapes 里的山体条目（mesh + collision）。
    无山 → 返回 None（报告与改前逐字一致）。
    """
    items = expected_mountain_labels(doc, config)
    if not items:
        return None
    actors = [a for a in all_actors() if MOUNTAIN_TAG in tags_of(a)]
    by_label = {}
    for actor in actors:
        by_label.setdefault(label_of(actor), []).append(actor)
    expected_labels = []
    for label in items:
        expected_labels.extend([label, label + "_COL"])
    if len(actors) != len(expected_labels):
        issues.append({"level": "P0", "code": "MOUNTAIN_COUNT_MISMATCH",
                       "message": "山体 actor %d 个，期望 %d 个（每座山：可见网格 + 隐形碰撞代理）"
                                  % (len(actors), len(expected_labels))})
    for label in expected_labels:
        if label not in by_label:
            issues.append({"level": "P0", "code": "MISSING_MOUNTAIN",
                           "message": "缺少山体 actor %s" % label, "refId": label})
    for label in sorted(set(by_label.keys()) - set(expected_labels)):
        issues.append({"level": "P0", "code": "EXTRA_MOUNTAIN",
                       "message": "多出山体 actor %s" % label, "refId": label})

    for label, item in items.items():
        sid = str(item.get("id") or "")
        mesh = item.get("mesh") if isinstance(item.get("mesh"), dict) else {}
        collision = item.get("collision") if isinstance(item.get("collision"), dict) else {}
        if not (isinstance(mesh.get("v"), list) and mesh.get("v") and isinstance(mesh.get("t"), list) and mesh.get("t")):
            issues.append({"level": "P1", "code": "MOUNTAIN_MESH_MISSING",
                           "message": "%s 的包内 mesh 为空" % label, "refId": label})
        if not (isinstance(collision.get("v"), list) and collision.get("v")
                and isinstance(collision.get("t"), list) and collision.get("t")):
            issues.append({"level": "P1", "code": "MOUNTAIN_COLLISION_MISSING",
                           "message": "%s 的包内 collision 代理网格为空" % label, "refId": label})

        visible = (by_label.get(label) or [None])[0]
        if visible is not None:
            comp = _terrain_component(visible, "static_mesh_component")
            if comp is None:
                issues.append({"level": "P1", "code": "MOUNTAIN_COMPONENT_MISSING",
                               "message": "%s 读不到 static_mesh_component" % label, "refId": label})
            else:
                actual = _component_collision(comp)
                if actual is None or _collision_name(actual) != "nocollision":
                    issues.append({"level": "P1", "code": "MOUNTAIN_VISIBLE_COLLISION",
                                   "message": "%s 可见网格碰撞回读 %s，期望 NoCollision（不能站）"
                                              % (label, actual), "refId": label})
                asset_path = _static_mesh_path(comp)
                if not asset_path or (sid and ("SM_mountain_%s" % sid) not in asset_path):
                    issues.append({"level": "P1", "code": "MOUNTAIN_ASSET_MISMATCH",
                                   "message": "%s 可见网格资产 %s，期望含 SM_mountain_%s"
                                              % (label, asset_path or "?", sid), "refId": label})

        proxy_label = label + "_COL"
        proxy = (by_label.get(proxy_label) or [None])[0]
        if proxy is not None:
            comp = _terrain_component(proxy, "static_mesh_component")
            if comp is None:
                issues.append({"level": "P1", "code": "MOUNTAIN_COMPONENT_MISSING",
                               "message": "%s 读不到 static_mesh_component" % proxy_label,
                               "refId": proxy_label})
                continue
            actual = _component_collision(comp)
            if actual is None or _collision_name(actual) != "queryandphysics":
                issues.append({"level": "P1", "code": "MOUNTAIN_PROXY_COLLISION",
                               "message": "%s 碰撞回读 %s，期望 QueryAndPhysics"
                                          % (proxy_label, actual), "refId": proxy_label})
            profile = _collision_profile_name(comp)
            if profile is None or str(profile).replace("_", "").lower() != "blockall":
                issues.append({"level": "P1", "code": "MOUNTAIN_PROXY_PROFILE",
                               "message": "%s 碰撞 profile 回读 %s，期望 BlockAll"
                                          % (proxy_label, profile), "refId": proxy_label})
            visible_flag = _component_is_visible(comp)
            if visible_flag is not False:
                issues.append({"level": "P1", "code": "MOUNTAIN_PROXY_VISIBLE",
                               "message": "%s 隐藏回读 visible=%s，期望 False"
                                          % (proxy_label, visible_flag), "refId": proxy_label})
            try:
                hidden = comp.get_editor_property("hidden_in_game")
            except Exception:
                hidden = None
            if hidden is not True:
                issues.append({"level": "P1", "code": "MOUNTAIN_PROXY_VISIBLE",
                               "message": "%s hidden_in_game 回读 %s，期望 True" % (proxy_label, hidden),
                               "refId": proxy_label})
            try:
                cast_shadow = comp.get_editor_property("cast_shadow")
            except Exception:
                cast_shadow = None
            if cast_shadow is True:
                issues.append({"level": "P1", "code": "MOUNTAIN_PROXY_SHADOW",
                               "message": "%s cast_shadow 应为 False" % proxy_label,
                               "refId": proxy_label})
            try:
                nav = comp.get_editor_property("can_ever_affect_navigation")
            except Exception:
                nav = None
            if nav is True:
                issues.append({"level": "P1", "code": "MOUNTAIN_PROXY_NAV",
                               "message": "%s can_ever_affect_navigation 应为 False（山体不参与导航）"
                                          % proxy_label, "refId": proxy_label})
            asset_path = _static_mesh_path(comp)
            if not asset_path or (sid and ("SM_mountain_%s_COL" % sid) not in asset_path):
                issues.append({"level": "P1", "code": "MOUNTAIN_ASSET_MISMATCH",
                               "message": "%s 代理网格资产 %s，期望含 SM_mountain_%s_COL"
                                          % (proxy_label, asset_path or "?", sid), "refId": proxy_label})

    def _found(label):
        return 1 if label in by_label else 0

    return {
        "mountains": len(items),
        "actors": sum(_found(label) for label in expected_labels),
        "expected": len(expected_labels),
    }


def check_terrain(doc, issues):
    """水景 / 瀑布不生成到 UE（工作台仍可编辑数据、只读预览）；这里不再检查地形水 actor。"""
    return None

def expected_player_start(doc, config):
    """主出生点期望（与生成器同一份 level_source 口径：数组顺序第一条 spawn，pos × 100，facing = UE yaw）。"""
    return level_source.player_start_spec(doc, config, project_dir())


def _actor_location_cm(actor):
    try:
        loc = actor.get_actor_location()
        return [float(loc.x), float(loc.y), float(loc.z)]
    except Exception:
        return None


def _actor_yaw_deg(actor):
    try:
        rot = actor.get_actor_rotation()
        return float(rot.yaw)
    except Exception:
        pass
    try:
        rot = actor.rotation
        return float(rot.yaw)
    except Exception:
        return None


def _report_stem(doc, config):
    doc = doc if isinstance(doc, dict) else {}
    target_dir = os.path.dirname(str(doc.get("_path") or ""))
    level_id = str((doc.get("meta") or {}).get("levelId") or "")
    if config and (not target_dir or not level_id):
        try:
            path = level_source.resolve_level_json(config, project_dir())
        except Exception:
            path = ""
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
        return os.path.join(target_dir, "%s_冒烟报告" % level_id)
    return ""


def _failure_stems(doc, config):
    stem = _report_stem(doc, config)
    if stem:
        return [stem]
    target_dir = os.path.dirname(os.environ.get("LW_CONFIG") or "")
    if not target_dir:
        target_dir = os.path.join(project_dir(), "BuildWhiteboxTool")
    try:
        return [os.path.join(target_dir, name[: -len(".json")])
                for name in os.listdir(target_dir) if name.endswith("_冒烟报告.json")]
    except OSError:
        return []


def write_failure_report(config, doc, batch, started, exc):
    """异常时用当次 batch / 原因覆盖同一路径的 JSON 与 MD（不留旧「通过」）。"""
    stems = _failure_stems(doc, config)
    if not stems:
        return
    payload = {
        "status": "failed",
        "ok": False,
        "error": str(exc),
        "traceback": traceback.format_exc(limit=5),
        "batch": batch,
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
        "durationMs": int((time.time() - started) * 1000),
        "issues": [],
    }
    for stem in stems:
        with open(stem + ".json", "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
        with open(stem + ".md", "w", encoding="utf-8") as handle:
            handle.write("\n".join([
                "# 白盒冒烟检查",
                "",
                "- 结果：失败（异常）",
                "- 批次：%s" % batch,
                "- 错误：%s" % exc,
                "- 耗时：%.1f s" % (payload["durationMs"] / 1000.0),
                "",
                "本次冒烟检查没有完成，以上是本次批次的失败原因；上一批的报告已作废。",
            ]) + "\n")


def main():
    started = time.time()
    batch = time.strftime("%Y%m%d-%H%M%S")
    issues = []
    report_state = {"config": None, "doc": None, "written": False}
    try:
        config = load_config()
        report_state["config"] = config
        doc = load_level_doc(config)
        report_state["doc"] = doc
        level_path = config.get("levelPath", "")
        tag = config.get("tag") or TAG
        if not open_level(level_path):
            issues.append({"level": "P0", "code": "LEVEL_NOT_OPEN",
                           "message": "无法打开关卡 %s" % level_path})

        actors = [a for a in all_actors() if tag in tags_of(a)]
        expected = expected_labels(doc, config)
        expected_ph = expected_placeholders(doc, config)
        expected_zone = expected_zones(doc, config)
        expected_content_text = expected_content_texts(doc, config)
        expected_quest = expected_quest_points(doc, config)
        ps_spec = expected_player_start(doc, config)
        expected_ps = [ps_spec] if ps_spec.get("expected") else []
        by_label = {}
        for actor in actors:
            by_label.setdefault(label_of(actor), []).append(actor)

        total_expected = (len(expected) + len(expected_ph) + len(expected_zone)
                          + len(expected_content_text) + len(expected_quest)
                          + len(expected_ps))
        if len(actors) != total_expected:
            issues.append({"level": "P0", "code": "COUNT_MISMATCH",
                           "message": "生成物 %d 个，设计 %d 个（构件 %d + 占位 %d"
                                      " + 触发区 %d + 内容文字 %d + 任务点 %d + PlayerStart %d）"
                                      % (len(actors), total_expected, len(expected), len(expected_ph),
                                         len(expected_zone), len(expected_content_text),
                                         len(expected_quest),
                                         len(expected_ps))})

        for label, shape in expected.items():
            matches = by_label.get(label) or []
            if not matches:
                issues.append({"level": "P0", "code": "MISSING_ACTOR",
                               "message": "缺少构件 %s" % label, "refId": label})
                continue
            actor = matches[0]
            box = shape.get("aabb") or []
            if len(box) != 6:
                continue
            size_cm = [(box[1] - box[0]) * 100, (box[3] - box[2]) * 100, (box[5] - box[4]) * 100]
            center_cm = [(box[0] + box[1]) * 50, (box[2] + box[3]) * 50, (box[4] + box[5]) * 50]
            origin, extent = bounds_of(actor)
            actual = [extent.x * 2, extent.y * 2, extent.z * 2]
            delta_size = max(abs(actual[i] - size_cm[i]) for i in range(3))
            if delta_size > TOL_CM:
                issues.append({"level": "P1", "code": "SIZE_MISMATCH",
                               "message": "%s 尺寸偏差 %.1f cm（设计 %.0f×%.0f×%.0f，实际 %.0f×%.0f×%.0f）"
                                          % (label, delta_size, size_cm[0], size_cm[1], size_cm[2],
                                             actual[0], actual[1], actual[2]),
                               "refId": label})
            delta_center = max(abs(origin.x - center_cm[0]), abs(origin.y - center_cm[1]), abs(origin.z - center_cm[2]))
            if delta_center > TOL_CM:
                issues.append({"level": "P1", "code": "CENTER_MISMATCH",
                               "message": "%s 中心偏差 %.1f cm" % (label, delta_center), "refId": label})

        # 触发区（TASK-051-B §6.6）：盒体半尺寸 / 中心 / ZoneId / 条件数 / 目标数逐项回读。
        # 空体积、不挡人，所以只验数据面，不验包围盒（包围盒会被编辑器图标影响）。
        for label, zone in expected_zone.items():
            matches = by_label.get(label) or []
            if not matches:
                issues.append({"level": "P0", "code": "MISSING_TRIGGER_ZONE",
                               "message": "缺少触发区 %s" % label, "refId": label})
                continue
            actor = matches[0]
            box = zone.get("box") or {}
            center = [float(v) * 100.0 for v in (box.get("center") or [0, 0, 0])]
            half = [float(v) * 50.0 for v in (box.get("size") or [0, 0, 0])]
            loc = actor.get_actor_location()
            delta_center = max(abs(loc.x - center[0]), abs(loc.y - center[1]), abs(loc.z - center[2]))
            if delta_center > TOL_CM:
                issues.append({"level": "P1", "code": "ZONE_CENTER_MISMATCH",
                               "message": "%s 中心偏差 %.1f cm（设计 %s）" % (label, delta_center, center),
                               "refId": label})
            try:
                extent = actor.get_editor_property("box_extent")
            except Exception:
                extent = None
            if extent is None:
                issues.append({"level": "P1", "code": "ZONE_EXTENT_UNREADABLE",
                               "message": "%s 读不到 BoxExtent" % label, "refId": label})
            else:
                actual = [extent.x, extent.y, extent.z]
                delta_extent = max(abs(actual[i] - half[i]) for i in range(3))
                if delta_extent > TOL_CM:
                    issues.append({"level": "P1", "code": "ZONE_EXTENT_MISMATCH",
                                   "message": "%s 半尺寸偏差 %.1f cm（设计 %s，实际 %s）"
                                              % (label, delta_extent, half, actual), "refId": label})
            try:
                zone_id = str(actor.get_editor_property("zone_id"))
            except Exception:
                zone_id = ""
            if zone_id != str(zone.get("id") or ""):
                issues.append({"level": "P1", "code": "ZONE_ID_MISMATCH",
                               "message": "%s 的 ZoneId 回读 %r，设计 %r"
                                          % (label, zone_id, zone.get("id")), "refId": label})
            for prop, want_count, code in (("conditions", len(zone.get("conditions") or []), "ZONE_CONDITION_MISMATCH"),
                                           ("targets", len(zone.get("targets") or []), "ZONE_TARGET_MISMATCH")):
                try:
                    got = len(actor.get_editor_property(prop))
                except Exception:
                    got = None
                if got != want_count:
                    issues.append({"level": "P1", "code": code,
                                   "message": "%s 的 %s 数量回读 %s，设计 %d" % (label, prop, got, want_count),
                                   "refId": label})

        # NPC / 任务点的地面文字（TASK-052）：同样只验在不在
        for label in expected_content_text:
            if not by_label.get(label):
                issues.append({"level": "P0", "code": "MISSING_CONTENT_TEXT",
                               "message": "缺少 NPC / 任务地面文字 %s" % label, "refId": label})

        # 任务点 actor（TASK-052）：QuestId / QuestRole 逐项回读（与写盘值同源）
        for label, want in expected_quest.items():
            matches = by_label.get(label) or []
            if not matches:
                issues.append({"level": "P0", "code": "MISSING_QUEST_POINT",
                               "message": "缺少任务点 %s" % label, "refId": label})
                continue
            actor = matches[0]
            for prop, field in (("quest_id", "qid"), ("quest_role", "qrole")):
                try:
                    actual = str(actor.get_editor_property(prop))
                except Exception:
                    actual = None
                if actual != want[field]:
                    issues.append({"level": "P1", "code": "QUEST_POINT_PROP_MISMATCH",
                                   "message": "%s 的 %s 回读 %r，设计 %r" % (label, field, actual, want[field]),
                                   "refId": label})

        # P0-4：PlayerStart（主出生点）——数量 / 命名 / 位置 / yaw 与生成器同一份期望。
        expected_ps_labels = {str(spec.get("label") or "") for spec in expected_ps}
        for spec in expected_ps:
            label = str(spec.get("label") or "")
            matches = by_label.get(label) or []
            if not matches:
                issues.append({"level": "P0", "code": "MISSING_PLAYER_START",
                               "message": "缺少 PlayerStart %s（主出生点 %s @ %s）"
                                          % (label, spec.get("id"), spec.get("areaId")),
                               "refId": label})
                continue
            if len(matches) > 1:
                issues.append({"level": "P1", "code": "DUPLICATE_PLAYER_START",
                               "message": "PlayerStart %s 有 %d 个（应为 1 个）" % (label, len(matches)),
                               "refId": label})
            actor = matches[0]
            actual_loc = _actor_location_cm(actor)
            want_loc = spec.get("locationCm") or [0.0, 0.0, 0.0]
            if actual_loc is None:
                issues.append({"level": "P1", "code": "PLAYER_START_POSITION_UNREADABLE",
                               "message": "%s 读不到位置" % label, "refId": label})
            else:
                delta = max(abs(actual_loc[i] - float(want_loc[i])) for i in range(3))
                if delta > TOL_CM:
                    issues.append({"level": "P1", "code": "PLAYER_START_POSITION_MISMATCH",
                                   "message": "%s 位置回读 %s，设计 %s（偏差 %.1f cm）"
                                              % (label, [round(v, 1) for v in actual_loc],
                                                 [round(v, 1) for v in want_loc], delta),
                                   "refId": label})
            actual_yaw = _actor_yaw_deg(actor)
            want_yaw = float(spec.get("yaw") or 0.0)
            if actual_yaw is None:
                issues.append({"level": "P1", "code": "PLAYER_START_ROTATION_UNREADABLE",
                               "message": "%s 读不到 yaw" % label, "refId": label})
            else:
                delta_yaw = (actual_yaw - want_yaw + 180.0) % 360.0 - 180.0
                if abs(delta_yaw) > YAW_TOLERANCE_DEG:
                    issues.append({"level": "P1", "code": "PLAYER_START_ROTATION_MISMATCH",
                                   "message": "%s yaw 回读 %.2f°，设计 %.2f°（facing）"
                                              % (label, actual_yaw, want_yaw),
                                   "refId": label})
        for actor in actors:
            if PLAYER_START_TAG in tags_of(actor) and label_of(actor) not in expected_ps_labels:
                issues.append({"level": "P1", "code": "EXTRA_PLAYER_START",
                               "message": "多出 PlayerStart %s（不在主出生点规则里）" % label_of(actor),
                               "refId": label_of(actor)})

        # 占位只验"在不在、落点准不准 + 碰撞是否符合构建包期望"：
        # 包围盒仍会被编辑器图标撑大，所以这里不判尺寸（§6.5 的读回由 probe_placeholder_collision 用
        # get_actor_bounds(True) 做，冒烟口径不动）。
        for label, item in expected_ph.items():
            matches = by_label.get(label) or []
            if not matches:
                issues.append({"level": "P0", "code": "MISSING_PLACEHOLDER",
                               "message": "缺少占位 %s" % label, "refId": label})
                continue
            # 碰撞按 payload 的期望值比对（§6.2）：应关却开 / 应开却关都报 P1，相符不报。
            want = item.get("collide")
            if want is None:
                want = False
            collides = getattr(matches[0], "get_actor_enable_collision", None)
            if callable(collides):
                try:
                    actual = bool(collides())
                except Exception:
                    actual = None
                if actual is not None and actual != bool(want):
                    if actual:
                        issues.append({"level": "P1", "code": "PLACEHOLDER_COLLIDES",
                                       "message": "%s 应该关碰撞却开着，会挡走关" % label,
                                       "refId": label})
                    else:
                        issues.append({"level": "P1", "code": "PLACEHOLDER_NO_COLLIDE",
                                       "message": "%s 应该开碰撞却关着，挡不住路" % label,
                                       "refId": label})
            pos = item.get("pos") or [0, 0, 0]
            try:
                origin, _extent = matches[0].get_actor_bounds(False)
            except Exception:
                continue
            delta_xy = max(abs(origin.x - float(pos[0]) * 100.0), abs(origin.y - float(pos[1]) * 100.0))
            if delta_xy > TOL_CM:
                issues.append({"level": "P1", "code": "PLACEHOLDER_MISMATCH",
                               "message": "%s 落点偏差 %.1f cm" % (label, delta_xy), "refId": label})


        # 地形段（TASK-066 §6.8）：独立 tag LW_GEN_TERRAIN，不进上面 actors / total_expected。
        terrain = check_terrain(doc, issues)
        # 山体（3c）：独立 tag LW_GEN_MOUNTAIN，每座山 = 可见网格 NoCollision + 隐形 BlockAll 代理。
        mountains = check_mountains(doc, config, issues)

        ok = not any(i["level"] in ("P0", "P1") for i in issues)
        found_ph = sum(1 for label in expected_ph if label in by_label)
        found_pr = sum(1 for label in expected if label in by_label)
        payload = {
            "status": "passed" if ok else "failed",
            "ok": ok,
            "batch": batch,
            "levelPath": level_path,
            "tag": tag,
            "actors": len(actors),
            "expected": total_expected,
            "primitives": {"actors": found_pr, "expected": len(expected)},
            "placeholders": {"actors": found_ph, "expected": len(expected_ph)},
            # TASK-052：NPC / 任务点的地面文字与任务点 actor 单列两类，计数可逐项解释
            "contentTexts": {"actors": sum(1 for label in expected_content_text if label in by_label),
                             "expected": len(expected_content_text)},
            "questPoints": {"actors": sum(1 for label in expected_quest if label in by_label),
                            "expected": len(expected_quest)},
            "triggerZones": {"actors": sum(1 for label in expected_zone if label in by_label),
                             "expected": len(expected_zone)},
            "playerStarts": {
                "actors": sum(1 for label in expected_ps_labels if label in by_label),
                "expected": len(expected_ps),
            },
            "issues": issues,
            "toleranceCm": TOL_CM,
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
            "durationMs": int((time.time() - started) * 1000),
        }
        if terrain is not None:
            payload["terrain"] = terrain
        if mountains is not None:
            payload["mountains"] = mountains
        target_dir = os.path.dirname(doc.get("_path", "")) or project_dir()
        level_id = str((doc.get("meta") or {}).get("levelId") or "L")
        stem = os.path.join(target_dir, "%s_冒烟报告" % level_id)
        with open(stem + ".json", "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)

        lines = ["# 白盒冒烟检查", "",
                 "- 批次：%s" % batch,
                 "- 关卡：%s" % level_path,
                 "- 构件：%d 个（设计 %d）" % (len(expected), len(expected)),
                 "- 占位：%d 个（敌人 / 场景，设计 %d）" % (len(expected_ph), len(expected_ph)),
                 "- 触发区：%d 个（设计 %d）" % (sum(1 for label in expected_zone if label in by_label),
                                            len(expected_zone)),
                 "- 内容文字（NPC / 任务）：%d 条（设计 %d）" % (
                     sum(1 for label in expected_content_text if label in by_label),
                     len(expected_content_text)),
                 "- 任务点：%d 个（设计 %d）" % (sum(1 for label in expected_quest if label in by_label),
                                           len(expected_quest)),
                 "- PlayerStart：%d 个（设计 %d；主出生点规则：%s）" % (
                     sum(1 for label in expected_ps_labels if label in by_label),
                     len(expected_ps), ps_spec.get("rule") or ""),
                 ]
        if terrain is not None:
            lines.append("- 地形：水 %d / %d 个，瀑布 %d / %d 个" % (
                terrain["water"]["actors"], terrain["water"]["expected"],
                terrain["waterfalls"]["actors"], terrain["waterfalls"]["expected"]))
        if mountains is not None:
            lines.append("- 山体：%d / %d 个（可见网格 NoCollision + 隐形 BlockAll 代理；tag %s）" % (
                mountains["actors"], mountains["expected"], MOUNTAIN_TAG))
        lines += [
                 "- 生成物合计：%d / 设计 %d" % (len(actors), total_expected),
                 "- 结果：%s" % ("通过" if ok else "失败"), ""]
        if issues:
            lines.append("## 问题")
            for issue in issues:
                lines.append("- [%s][%s] %s" % (issue["level"], issue["code"], issue["message"]))
        else:
            lines.append("数量、命名、包围盒尺寸与中心全部匹配（构件 / 占位容差 %.0f cm）；"
                     "占位只验落点。" % TOL_CM)
        with open(stem + ".md", "w", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")

        report_state["written"] = True
        unreal.log("[level-whitebox] 冒烟检查完成：%d 个问题，报告已写入 %s.md" % (len(issues), os.path.basename(stem)))
        if not ok:
            raise RuntimeError("冒烟检查未通过：%d 个问题" % len(issues))
    except Exception as exc:
        if not report_state["written"]:
            try:
                write_failure_report(report_state["config"], report_state["doc"], batch, started, exc)
            except Exception:
                pass
        unreal.log_error("[level-whitebox] 冒烟检查失败：%s" % exc)
        unreal.log_error(traceback.format_exc())
        raise


if __name__ == "__main__":
    main()

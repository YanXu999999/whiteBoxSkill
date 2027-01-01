# -*- coding: utf-8 -*-
"""在 Unreal Editor 内运行：3C 标尺关卡回读校验（生成后跑，headless 也能跑）。

    UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript -script="<本文件>" -unattended -nosplash -nop4

检查项：
1. 关卡能打开，带 `LW_RULER` 标签的 actor 数量与规格一致。
2. 每个构件都有对应 label 的 actor，包围盒尺寸与中心与规格 AABB 一致（容差 5 cm）。
3. 地面文字都存在、平铺旋转与规格一致、文字非空。
4. 测站沿 +X 升序；跳距坑净空与规格一致。
5. 出生点存在。
6. 整关自然光回读（2026-12-27）：RULER_sun_001 的太阳方位 / 高度、RULER_skylight_001 的天光强度 /
   颜色 / real_time_capture、RULER_postprocess_001 的曝光偏置 / 曝光方式（须为固定曝光 AEM_Manual，
   物理相机曝光关）/ 物理相机曝光开关；指定了预设（LW_RULER_SUNLIGHT = day / night）
   时与工程级已验证参数 自然光.json 逐项比对，不一致出 P1 SUNLIGHT_MISMATCH。

报告写到规格同目录：标尺_校验报告.json / .md；有 P0/P1 时抛异常让 commandlet 返回非 0。
"""

import json
import os
import sys
import time
import traceback

import unreal  # type: ignore

# 脚本目录进 sys.path：UE 的 -run=pythonscript 不保证把脚本目录加进去（与 gen_ruler_level 同一做法）
_HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ""
if _HERE and _HERE not in sys.path:
    sys.path.insert(0, _HERE)

try:
    import sunlight_spec  # 整关自然光：参数解析 / 回读比对（纯逻辑层，2026-12-27）
except Exception:  # pragma: no cover - 只在脚本被单独拷走时才会发生
    sunlight_spec = None

TAG = "LW_RULER"
TOL_CM = 5.0
DEFAULT_SPEC = "BuildWhiteboxTool/标尺/标尺_Ruler.json"
STATUS_TEXT = {
    "ok": "通过（机器回读；实测列仍是「未实测」，由你跑十站）",
    "failed": "不通过 / 未执行完（不算通过，见问题）",
    "running": "进行中（本次还没跑完，不算通过）",
}


def report_dir(config=None):
    raw = os.environ.get("LW_RULER_SPEC") or ((config or {}).get("rulerSpec")) or DEFAULT_SPEC
    if not os.path.isabs(raw):
        raw = project_dir() + "/" + str(raw).lstrip("/")
    return os.path.dirname(raw) or project_dir()


def write_report_files(target_dir, payload):
    os.makedirs(target_dir, exist_ok=True)
    with open(os.path.join(target_dir, "标尺_校验报告.json"), "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
    lines = ["# 3C 标尺关卡回读校验", "",
             "- 结果：%s" % STATUS_TEXT.get(payload.get("status", ""), payload.get("status", "")),
             "- 批次：%s" % payload.get("batch", ""),
             "- 关卡：%s" % payload.get("levelPath", ""),
             "- 规格：%s" % payload.get("spec", ""),
             "- actor：%d（构件 %d / 文字 %d / 出生点 %d / 灯光 %d）" % (
                 payload.get("actors", 0), payload.get("shapes", 0), payload.get("labels", 0),
                 payload.get("playerStarts", 0), payload.get("lights", 0)), ""]
    sun = payload.get("sunlight")
    if isinstance(sun, dict) and sun:
        if sunlight_spec is not None:
            lines += [""] + sunlight_spec.md_lines(sun)
            lines.append("")
        else:
            lines += ["", "## 自然光",
                      "- 模式：%s" % sun.get("mode"),
                      "- 是否启用：%s" % ("是" if sun.get("enabled") else "否"), ""]
    issues = payload.get("issues") or []
    if issues:
        lines.append("## 问题")
        for issue in issues:
            lines.append("- [%s][%s] %s" % (issue["level"], issue["code"], issue["message"]))
    elif payload.get("ok"):
        lines.append("数量、命名、包围盒、测站顺序、坑净空、文字平铺全部匹配（容差 %.0f cm）。" % TOL_CM)
        lines.append("")
        lines.append("> 文字“正反是否可读”无法只靠包围盒判定：请在编辑器俯视图或跑关时确认一次。")
        lines.append("> 这里只证明机器回读通过；标尺_测站表 的实测列仍是「未实测」，要你亲自跑完才填。")
    if payload.get("error"):
        lines.append("")
        lines.append("## 失败原因")
        lines.append("- %s" % payload["error"])
    with open(os.path.join(target_dir, "标尺_校验报告.md"), "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")


def project_dir():
    try:
        return unreal.Paths.convert_relative_path_to_full(
            unreal.Paths.project_dir()).replace("\\", "/").rstrip("/")
    except Exception:
        return unreal.Paths.project_dir().replace("\\", "/").rstrip("/")


def load_config():
    path = os.environ.get("LW_CONFIG") or (project_dir() + "/BuildWhiteboxTool/level-whitebox.config.json")
    if not os.path.exists(path):
        return {}
    with open(path, "r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def load_spec(config):
    path = os.environ.get("LW_RULER_SPEC") or config.get("rulerSpec") or DEFAULT_SPEC
    if not os.path.isabs(path):
        path = project_dir() + "/" + path.lstrip("/")
    with open(path, "r", encoding="utf-8-sig") as handle:
        spec = json.load(handle)
    spec["_path"] = path
    return spec


SUN_LABEL = "RULER_sun_001"
SKY_LABEL = "RULER_skylight_001"
PP_LABEL = "RULER_postprocess_001"
RULER_SUNLIGHT_ENV = "LW_RULER_SUNLIGHT"


def selected_sunlight_preset(config):
    """标尺关自然光预设（与 gen_ruler_level 同一来源）：环境变量优先，其次配置 rulerSunlight。"""
    raw = os.environ.get(RULER_SUNLIGHT_ENV)
    if raw is None:
        raw = (config or {}).get("rulerSunlight")
    return str(raw or "").strip().lower()


def read_sunlight(by_label, config):
    """回读标尺关自然光实际值，返回 (报告栏, 问题列表)。

    - 实际值从引擎 actor 回读：RULER_sun_001 的朝向（→ 太阳方位 / 高度）、RULER_skylight_001 的
      强度 / 颜色 / real_time_capture / 下半球 pure 开关与底色（lower_hemisphere_is_black /
      lower_hemisphere_color → floorLight 倍数）、RULER_postprocess_001 的 auto_exposure_bias /
      auto_exposure_method
      （须为 AEM_Manual 固定曝光）/ auto_exposure_apply_physical_camera_exposure（须为 False）；
    - 指定了预设（LW_RULER_SUNLIGHT / config.rulerSunlight = day / night）时，再与工程级已验证参数
      自然光.json 逐项比对：不一致出 P1 SUNLIGHT_MISMATCH（含曝光方式不是固定曝光 / 物理相机曝光没关 /
      下半球底色不符 / floorLight 倍数不符 / 参数写了 sunIntensity 时太阳方向光强度不符 /
      参数写了 sunColor 时太阳方向光颜色不符），取不到参数出 P1 SUNLIGHT_SOURCE；
    - 环境光下限不是引擎组件属性（写在「天光强度 = max(skyIntensity, ambientFloor)」托底上），
      报告里给期望参数的 ambientFloor 与托底后的天光强度。
    """
    if sunlight_spec is None:
        return None, []
    preset = selected_sunlight_preset(config)
    sun = (by_label.get(SUN_LABEL) or [None])[0]
    sky = (by_label.get(SKY_LABEL) or [None])[0]
    pp = (by_label.get(PP_LABEL) or [None])[0]
    issues = []
    expected = None
    if preset:
        if preset not in ("day", "night"):
            message = "标尺自然光预设只能是 day / night：%r" % preset
            issues.append({"level": "P1", "code": "SUNLIGHT_PRESET", "message": message})
            resolved = {"mode": "natural", "preset": preset, "enabled": False,
                        "source": "%s=%s" % (RULER_SUNLIGHT_ENV, preset), "error": message}
        else:
            resolved = sunlight_spec.resolve({"mode": "natural", "preset": preset}, project_dir())
            if resolved.get("error"):
                issues.append({"level": "P1", "code": "SUNLIGHT_SOURCE",
                               "message": "标尺自然光预设 %s 取不到已验证参数：%s"
                                          % (preset, resolved["error"])})
            else:
                expected = resolved.get("params")
    else:
        resolved = {"mode": "uniform", "preset": "day", "enabled": False,
                    "source": "未指定预设（标尺现行默认太阳）", "params": None, "error": None}
    readback = sunlight_spec.collect_readback(unreal, sun, sky, pp, expected)
    block = sunlight_spec.report_block(resolved, readback)
    matches = None
    if expected is not None:
        problems = sunlight_spec.compare_readback(expected, readback)
        matches = not problems
        for text in problems:
            issues.append({"level": "P1", "code": "SUNLIGHT_MISMATCH", "message": text})
    block["expected"] = expected
    block["matches"] = matches
    block["ambientFloor"] = (expected or {}).get("ambientFloor")
    return block, issues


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
        return {str(tag) for tag in actor.tags}
    except Exception:
        return set()


def label_of(actor):
    try:
        return str(actor.get_actor_label())
    except Exception:
        return ""


def bounds_of(actor):
    # 只算有碰撞的组件：Blockout 的 BillboardComponent 图标会把包围盒撑到 ≥256 cm。
    origin, extent = actor.get_actor_bounds(True)
    return origin, extent


def is_text_actor(actor):
    try:
        return actor.get_component_by_class(unreal.TextRenderComponent) is not None
    except Exception:
        return False


def text_of(actor):
    try:
        component = actor.get_component_by_class(unreal.TextRenderComponent)
        return str(component.get_editor_property("text")) if component else ""
    except Exception:
        return ""


def main():
    issues = []
    started = time.time()
    batch = time.strftime("%Y%m%d-%H%M%S")
    target_dir = None
    payload = None
    try:
        config = load_config()
        target_dir = report_dir(config)
        # 先覆盖旧报告为「进行中」：中途失败也不会把上一批的「通过」留成这一批的结果。
        write_report_files(target_dir, {
            "status": "running", "ok": False, "batch": batch,
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
            "finishedAt": "", "error": "尚未执行完", "issues": [],
        })
        spec = load_spec(config)
        level_path = config.get("rulerLevelPath") or "/Game/Whitebox/标尺"
        if not open_level(level_path):
            issues.append({"level": "P0", "code": "LEVEL_NOT_OPEN",
                           "message": "无法打开标尺关卡 %s" % level_path})

        actors = [actor for actor in all_actors() if TAG in tags_of(actor)]
        by_label = {}
        for actor in actors:
            by_label.setdefault(label_of(actor), []).append(actor)

        expected_shapes = spec.get("shapes") or []
        expected_labels = spec.get("labels") or []
        axis = str((spec.get("layout") or {}).get("axis") or "x").lower()
        text_mode = str(config.get("rulerTextMode") or "textrender").lower()
        text_actors = [actor for actor in actors if is_text_actor(actor)]
        if text_mode == "texture":
            # 贴图文字是 StaticMeshActor 平面，按 label 里的 _text_ 识别
            text_actors = [actor for actor in actors if "_text_" in label_of(actor)]

        if len(text_actors) != len(expected_labels):
            issues.append({"level": "P0", "code": "LABEL_COUNT",
                           "message": "地面文字 %d 个，规格 %d 个" % (len(text_actors), len(expected_labels))})

        # 与 gen_ruler_level 一致：标尺构件 label 固定取 shape.id。
        naming = "{id}"
        seq = {}
        station_centers = {}
        station_actual = {}
        for shape in expected_shapes:
            kind = shape.get("kind", "?")
            seq[kind] = seq.get(kind, 0) + 1
            label = naming.format(area=shape.get("areaId") or shape.get("stationId"), kind=kind,
                                  seq=seq[kind], id=shape.get("id") or "%03d" % seq[kind])
            matches = by_label.get(label) or []
            if not matches:
                issues.append({"level": "P0", "code": "MISSING_ACTOR",
                               "message": "缺少构件 %s" % label, "refId": label})
                continue
            actor = matches[0]
            box = shape.get("aabb") or []
            if len(box) != 6:
                continue
            size_cm = [(box[1] - box[0]) * 100.0, (box[3] - box[2]) * 100.0, (box[5] - box[4]) * 100.0]
            center_cm = [(box[0] + box[1]) * 50.0, (box[2] + box[3]) * 50.0, (box[4] + box[5]) * 50.0]
            origin, extent = bounds_of(actor)
            actual = [extent.x * 2.0, extent.y * 2.0, extent.z * 2.0]
            delta_size = max(abs(actual[index] - size_cm[index]) for index in range(3))
            if delta_size > TOL_CM:
                issues.append({"level": "P1", "code": "SIZE_MISMATCH",
                               "message": "%s 尺寸偏差 %.1f cm（规格 %.0f×%.0f×%.0f，实际 %.0f×%.0f×%.0f）"
                                          % (label, delta_size, size_cm[0], size_cm[1], size_cm[2],
                                             actual[0], actual[1], actual[2]),
                               "refId": label})
            delta_center = max(abs(origin.x - center_cm[0]), abs(origin.y - center_cm[1]),
                               abs(origin.z - center_cm[2]))
            if delta_center > TOL_CM:
                issues.append({"level": "P1", "code": "CENTER_MISMATCH",
                               "message": "%s 中心偏差 %.1f cm" % (label, delta_center), "refId": label})
            station = shape.get("areaId") or shape.get("stationId", "")
            station_centers.setdefault(station, []).append(origin.y if axis == "y" else origin.x)
            # 逐站实态值：用户说「更新标尺数据」时用它回填标尺_测站表.md 的「当前数据」列。
            station_actual.setdefault(station, {"stationId": station, "shapes": []})["shapes"].append({
                "label": label,
                "kind": kind,
                "sizeCm": [round(size, 1) for size in (actual[0], actual[1], actual[2])],
                "centerCm": [round(origin.x, 1), round(origin.y, 1), round(origin.z, 1)],
            })

        # 测站顺序：每站构件中心的排布轴坐标均值必须严格递增（axis=y 时看 Y）
        ordered = [station.get("id") for station in spec.get("stations") or []]
        xs = [sum(station_centers.get(station, [0.0])) / max(1, len(station_centers.get(station, [0.0])))
              for station in ordered]
        for index in range(1, len(xs)):
            if xs[index] <= xs[index - 1]:
                issues.append({"level": "P1", "code": "STATION_ORDER",
                               "message": "测站 %s 不在 %s 右侧" % (ordered[index], ordered[index - 1])})

        # 地面文字：数量之外还要平铺 + 有字
        for label_index, item in enumerate(expected_labels, start=1):
            station_texts = [actor for actor in text_actors
                             if label_of(actor).startswith(item.get("stationId", "") + "_text_")]
            if not station_texts:
                issues.append({"level": "P1", "code": "TEXT_MISSING",
                               "message": "测站 %s 没有地面文字" % item.get("stationId"), "refId": item.get("id")})
                continue
            if text_mode == "texture":
                # 贴图文字：文字内容烘焙在 PNG 里。逐个按生成时的 label 核对，
                # 少一张 / 张冠李戴都能抓到（只数总数抓不到「少一张又多一张」）。
                expected_actor_label = "%s_text_%03d" % (item.get("stationId", "R00"), label_index)
                if not any(label_of(actor) == expected_actor_label for actor in station_texts):
                    issues.append({"level": "P1", "code": "TEXT_MISSING",
                                   "message": "贴图文字 %s 不存在（应有 %s）" % (item.get("id"), expected_actor_label),
                                   "refId": item.get("id")})
                continue
            actor = station_texts[0]
            rotation = actor.get_actor_rotation()
            spec_pitch = float(item.get("pitch", -90.0))
            spec_yaw = float(item.get("yaw", 0.0))
            # 角度按 360 取模比：-90 与 270 是同一个朝向。
            yaw_delta = ((rotation.yaw - spec_yaw + 180.0) % 360.0) - 180.0
            if abs(rotation.pitch - spec_pitch) > 1.0 or abs(yaw_delta) > 1.0:
                issues.append({"level": "P1", "code": "TEXT_ROTATION",
                               "message": "文字 %s 旋转 (pitch %.0f / yaw %.0f) 与规格 (%.0f / %.0f) 不符"
                                          % (item.get("id"), rotation.pitch, rotation.yaw,
                                             item.get("pitch"), item.get("yaw")),
                               "refId": item.get("id")})
            text = text_of(actor)
            first_line = (item.get("lines") or [""])[0]
            if not text.strip():
                issues.append({"level": "P1", "code": "TEXT_EMPTY",
                               "message": "文字 %s 内容为空" % item.get("id"), "refId": item.get("id")})
            elif first_line and first_line not in text:
                issues.append({"level": "P2", "code": "TEXT_CONTENT",
                               "message": "文字 %s 内容与规格不一致：%r" % (item.get("id"), text[:40]),
                               "refId": item.get("id")})

        # 跳距坑净空：R00 的地面构件 label 同样取 shape.id（与 gen_ruler_level 一致）
        floor_labels = []
        for shape in expected_shapes:
            if shape.get("stationId") == "R00":
                floor_labels.append(shape.get("id") or "")
        edges = []
        for label in floor_labels:
            matches = by_label.get(label) or []
            if matches:
                origin, extent = bounds_of(matches[0])
                if axis == "y":
                    edges.append((origin.y - extent.y, origin.y + extent.y))
                else:
                    edges.append((origin.x - extent.x, origin.x + extent.x))
        if len(edges) == 2:
            edges.sort()
            gap_cm = edges[1][0] - edges[0][1]
            target = ((spec.get("values") or {}).get("maxJumpDistance") or {}).get("gapCm", 0.0)
            if abs(gap_cm - target) > TOL_CM:
                issues.append({"level": "P1", "code": "JUMP_GAP",
                               "message": "跳距坑净空 %.1f cm，规格 %.1f cm" % (gap_cm, target)})

        if not any(label_of(actor) == "RULER_playerstart_001" for actor in actors):
            issues.append({"level": "P2", "code": "SPAWN_MISSING", "message": "没有出生点 RULER_playerstart_001"})

        light_actors = [actor for actor in actors
                        if label_of(actor).startswith("RULER_") and
                        ("light" in label_of(actor).lower() or "sun" in label_of(actor).lower() or
                         "atmo" in label_of(actor).lower())]
        if len(light_actors) < 2:
            issues.append({"level": "P2", "code": "LIGHT_MISSING",
                           "message": "灯光 actor 只有 %d 个：空关卡默认全黑，跑测前补平行光 + SkyLight"
                                      % len(light_actors)})
        for actor in light_actors:
            try:
                component = actor.get_component_by_class(unreal.DirectionalLightComponent)
                if component is None:
                    component = actor.get_component_by_class(unreal.SkyLightComponent)
                if component is None:
                    continue
                mobility = component.get_editor_property("mobility")
                if "MOVABLE" not in str(mobility).upper():
                    issues.append({"level": "P2", "code": "LIGHT_STATIC",
                                   "message": "%s 的 mobility 是 %s：静态光不烘焙就是黑的，改成 Movable"
                                              % (label_of(actor), mobility)})
            except Exception:
                continue

        # 整关自然光回读（2026-12-27）：太阳方位 / 高度、天光强度 / 颜色 / 实时捕获、曝光偏置；
        # 指定了预设（LW_RULER_SUNLIGHT）时与工程级已验证参数逐项比对。
        sun_block, sun_issues = read_sunlight(by_label, config)
        issues.extend(sun_issues)

        ok = not any(issue["level"] in ("P0", "P1") for issue in issues)
        if not actors:
            ok = False
            if not any(issue["code"] == "NO_ACTORS" for issue in issues):
                issues.append({"level": "P0", "code": "NO_ACTORS",
                               "message": "关卡里一个带 LW_RULER 标签的 actor 都没有：这次回读什么也没验到"})
        payload = {
            "status": "ok" if ok else "failed",
            "ok": ok,
            "batch": batch,
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
            "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "levelPath": level_path,
            "spec": spec.get("_path", ""),
            "actors": len(actors),
            "shapes": len(expected_shapes),
            "labels": len(expected_labels),
            "playerStarts": 1 if any(label_of(actor) == "RULER_playerstart_001" for actor in actors) else 0,
            "lights": len(light_actors),
            # 整关自然光：模式、预设、是否启用、参数来源、引擎回读、期望参数、是否一致
            "sunlight": sun_block,
            "stations": [station_actual[key] for key in ordered if key in station_actual],
            "issues": issues,
            "toleranceCm": TOL_CM,
        }
        target_dir = os.path.dirname(spec.get("_path", "")) or target_dir or project_dir()
        write_report_files(target_dir, payload)

        unreal.log("[level-whitebox/ruler] 回读校验完成：%d 个问题" % len(issues))
        if not ok:
            raise RuntimeError("标尺回读校验未通过：%d 个问题（报告 %s）" % (
                len(issues), os.path.join(target_dir, "标尺_校验报告.md")))
    except Exception as exc:
        try:
            if payload is None:
                payload = {"ok": False, "batch": batch, "issues": [], "levelPath": "", "spec": "",
                           "actors": 0, "shapes": 0, "labels": 0, "playerStarts": 0, "lights": 0,
                           "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
                           "finishedAt": "",
                           "error": "%s: %s" % (type(exc).__name__, exc)}
            else:
                payload["status"] = "failed"
                payload["ok"] = False
                payload["error"] = str(exc)
            payload["finishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            write_report_files(target_dir or report_dir(), payload)
        except Exception:
            pass
        unreal.log_error("[level-whitebox/ruler] 回读校验失败：%s" % exc)
        unreal.log_error(traceback.format_exc())
        raise


if __name__ == "__main__":
    main()

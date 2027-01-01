# -*- coding: utf-8 -*-
"""在 Unreal Editor 内运行：阶段 16.1 差异审计的回读与比对（只读）。

做三件事：
1. 回读关卡里**每个 actor** 的 label / 标签 / 文件夹 / 包围盒（米），导出实态清单。
2. 与基线（默认最新 `versions/vN.json`，可用 LW_BASELINE 指定）逐构件比对：
   缺失 / 新增 / 尺寸漂移 / 位置漂移 / 重复 label；手摆（无 LW_GEN* 标签）单列。
3. 写 `<编号>_差异报告.json / .md`：差异表带**意图列**（有意 / 无意 / 待定，用户填）。

硬边界（硬规则 17）：**不改关卡、不回写 level.json、不自动判"没问题"**。
投放标记 / 机关状态 / 连通的数据侧差异用 `diff_level.py`；几何覆盖采样用 `validate_ue.py`。

运行：Tools → Execute Python Script…，或
    UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript -script="<本文件>" -unattended

环境变量：
    LW_CONFIG     配置路径（默认 <工程>/BuildWhiteboxTool/level-whitebox.config.json）
    LW_LEVEL_JSON 工作副本 level.json（默认读 config.levelJson）
    LW_BASELINE   基线 json（默认 level.json 同目录 versions/ 里编号最大的 vN.json）
    LW_TOL_CM     漂移容差，默认 5 cm
"""

import json
import os
import re
import time
import traceback

import unreal  # type: ignore  # 仅存在于 UE 内

TAG_PREFIX = "LW_GEN"
# TASK-061：光源单独一栏——tag 精确等于 LW_GEN_LIGHT 的 actor 归「光源」，
# 不进「新增」差异、不进「手摆」，也不计入既有生成物数量。
LIGHT_TAG = "LW_GEN_LIGHT"
# TASK-066：地形 actor（山 / 水 / 瀑布）单独一栏——tag 精确等于 LW_GEN_TERRAIN，
# 不进「新增」差异、不进「手摆」，也不计入既有生成物数量。
TERRAIN_TAG = "LW_GEN_TERRAIN"
# 3c：山体（可见网格 + 隐形碰撞代理）tag 精确等于 LW_GEN_MOUNTAIN，单独一栏：
# 不进「新增」差异、不进「手摆」，也不计入既有生成物数量。
MOUNTAIN_TAG = "LW_GEN_MOUNTAIN"
# P0-4：按 spawn 生成的 PlayerStart（tag 由 gen_ue_blockout 打上）；不在基线 shapes 里，不算「新增」。
PLAYER_START_TAG = "LW_PLAYER_START"
TOL_CM_DEFAULT = 5.0
WALKABLE_KINDS = ("floor", "platform", "bridge", "ramp", "stair", "ledge")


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


def latest_baseline(level_json_path):
    """versions/ 里编号最大的 vN.json；没有返回 None。"""
    versions = os.path.join(os.path.dirname(level_json_path), "versions")
    if not os.path.isdir(versions):
        return None
    best = None
    best_n = -1
    for name in os.listdir(versions):
        match = re.fullmatch(r"v(\d+)\.json", name)
        if match and int(match.group(1)) > best_n:
            best_n = int(match.group(1))
            best = os.path.join(versions, name)
    return best


# --------------------------------------------------------------------------
# 回读（UE 侧）
# --------------------------------------------------------------------------

def all_level_actors():
    try:
        subsystem = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        return list(subsystem.get_all_level_actors())
    except Exception:
        return list(unreal.EditorLevelLibrary.get_all_level_actors())


def is_generated(tags):
    return any(str(t).startswith(TAG_PREFIX) for t in tags)


def is_light_record(record):
    """光源 actor：tag 精确等于 LW_GEN_LIGHT（模型 LIGHT_<id> / 点光源 LIGHT_src_<id> / 碰撞盒 LIGHT_col_<id>）。"""
    return LIGHT_TAG in (record.get("tags") or [])


def is_terrain_record(record):
    """地形 actor（TASK-066）：tag 精确等于 LW_GEN_TERRAIN（水 / 瀑布）。"""
    return TERRAIN_TAG in (record.get("tags") or [])


def is_mountain_record(record):
    """山体 actor（3c）：tag 精确等于 LW_GEN_MOUNTAIN（可见网格 + 隐形碰撞代理）。"""
    return MOUNTAIN_TAG in (record.get("tags") or [])


def light_summary(records):
    """光源按三类分开计数（模型 / 点光源 / 碰撞盒）；total = 带 LW_GEN_LIGHT tag 的 actor 总数。"""
    counts = {"total": len(records), "models": 0, "pointLights": 0, "collisionBoxes": 0}
    for record in records:
        label = str(record.get("label") or "")
        if label.startswith("LIGHT_col_"):
            counts["collisionBoxes"] += 1
        elif label.startswith("LIGHT_src_"):
            counts["pointLights"] += 1
        elif label.startswith("LIGHT_"):
            counts["models"] += 1
    return counts


def actor_record(actor):
    tags = []
    try:
        tags = [str(t) for t in actor.tags]
    except Exception:
        pass
    label = ""
    try:
        label = str(actor.get_actor_label())
    except Exception:
        pass
    folder = ""
    try:
        folder = str(actor.get_folder_path())
    except Exception:
        pass
    # 只算有碰撞的组件：Blockout 的 BillboardComponent 图标会把包围盒撑大。
    origin, extent = actor.get_actor_bounds(True)
    mn = [(origin.x - extent.x) / 100.0, (origin.y - extent.y) / 100.0, (origin.z - extent.z) / 100.0]
    mx = [(origin.x + extent.x) / 100.0, (origin.y + extent.y) / 100.0, (origin.z + extent.z) / 100.0]
    return {
        "label": label,
        "class": type(actor).__name__,
        "folder": folder,
        "tags": tags,
        "generated": is_generated(tags),
        "min": [round(v, 3) for v in mn],
        "max": [round(v, 3) for v in mx],
    }


def open_level(path):
    subsystem = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    if hasattr(subsystem, "load_level"):
        return bool(subsystem.load_level(path))
    return False


# --------------------------------------------------------------------------
# 比对（纯逻辑，可离机测试）
# --------------------------------------------------------------------------

def baseline_index(doc, naming=None):
    """基线 shapes → {label: shape}，label 规则与 gen_ue_blockout 一致。"""
    tpl = (naming or {}).get("labelTemplate") or "{area}_{kind}_{id}"
    seq = {}
    result = {}
    for shape in (doc.get("birdseye") or {}).get("shapes") or []:
        kind = shape.get("kind", "?")
        # 剔除（cut）只是工作台编辑标记，引擎里本就没有对应 actor。
        if kind == "cut":
            continue
        # 3c：山体（mountain）改走网格路径 + 独立 tag LW_GEN_MOUNTAIN（不占 LW_GEN 基线 label）。
        if kind == "mountain":
            continue
        seq[kind] = seq.get(kind, 0) + 1
        label = tpl.format(area=shape.get("areaId", "NA"), kind=kind, seq=seq[kind],
                           id=shape.get("id") or "%03d" % seq[kind])
        result[label] = shape
    return result


def is_placeholder_label(label: str) -> bool:
    """占位 actor 的 label 里带 `PH_`（`A2_PH_enemy_M5`）；它们不在基线 shapes 里，单独归类。"""
    return "PH_" in str(label or "")


def is_mechanism_label(label: str) -> bool:
    """机关原型 actor 的 label 里带 `_MECH_`（`A2_MECH_M110`，TASK-048 §6.1）。

    机关本轮不再生成 Blockout 占位，而是原型 actor；它们同样不在基线 shapes 里，单独归类。
    """
    return "_MECH_" in str(label or "")


def is_quest_point_label(label: str) -> bool:
    """任务点 actor 的 label 里带 `_QUEST_`（`A1_QUEST_M203`，TASK-052）。

    任务是空体积 actor（交付点出提示条），不在基线 shapes 里；单列一类，
    既不进「新增」差异，也不进手摆。
    """
    return "_QUEST_" in str(label or "")


def is_trigger_label(label: str) -> bool:
    """触发区 actor 的 label 里带 `_TRIG_`（`A2_TRIG_T101`，TASK-051 §12-A5）。

    触发区是空体积，不在基线 shapes 里；单列一类，既不进「新增」差异，也不进手摆。
    """
    return "_TRIG_" in str(label or "")


def is_ceiling_record(record: dict) -> bool:
    """天花板 actor（2026-12-16）：构建包按每个房间自动生成，不在 level.json 的 shapes 里。

    它的存在与数量由冒烟报告核对；差异审计把它当自动生成物，不算手摆 / 新增。
    """
    label = str((record or {}).get("label") or "")
    folder = str((record or {}).get("folder") or "").replace("\\", "/").rstrip("/")
    return "_ceiling_" in label or folder.split("/")[-1] == "ceiling"


def is_player_start_record(record: dict) -> bool:
    return PLAYER_START_TAG in ((record or {}).get("tags") or [])


def diff_inventory(inventory, base_index, tol_cm=TOL_CM_DEFAULT):
    # 光源单列：不进「新增」差异、不进「手摆」、不计入既有生成物数量。
    # TASK-066：地形（LW_GEN_TERRAIN）同样单列一桶，不进 generated → 不进 by_label → 不报 added。
    terrain = [r for r in inventory if is_terrain_record(r) and not is_mountain_record(r)]
    mountains = [r for r in inventory if is_mountain_record(r)]
    lights = [r for r in inventory
              if is_light_record(r) and not is_terrain_record(r) and not is_mountain_record(r)]
    generated = [r for r in inventory if r["generated"] and not is_light_record(r)
                 and not is_terrain_record(r) and not is_mountain_record(r)]
    hand = [r for r in inventory if not r["generated"]]
    placeholders = [r for r in generated if is_placeholder_label(r["label"])]
    mechanisms = [r for r in generated if is_mechanism_label(r["label"])]
    triggers = [r for r in generated if is_trigger_label(r["label"])]
    quest_points = [r for r in generated if is_quest_point_label(r["label"])]
    player_starts = [r for r in generated if is_player_start_record(r)]
    by_label = {}
    ceilings = [r for r in generated if is_ceiling_record(r)]
    for record in generated:
        if (is_placeholder_label(record["label"]) or is_mechanism_label(record["label"])
                or is_trigger_label(record["label"]) or is_quest_point_label(record["label"])
                or is_ceiling_record(record) or is_player_start_record(record)):
            continue
        by_label.setdefault(record["label"], []).append(record)

    issues = []
    for label, shape in base_index.items():
        matches = by_label.get(label) or []
        if not matches:
            issues.append({"type": "missing", "label": label,
                           "area": shape.get("areaId"), "kind": shape.get("kind"),
                           "design": shape.get("aabb")})
            continue
        if len(matches) > 1:
            issues.append({"type": "dup", "label": label, "count": len(matches)})
        record = matches[0]
        box = shape.get("aabb") or []
        if len(box) != 6:
            continue
        design_size = [(box[1] - box[0]) * 100, (box[3] - box[2]) * 100, (box[5] - box[4]) * 100]
        design_center = [(box[0] + box[1]) * 50, (box[2] + box[3]) * 50, (box[4] + box[5]) * 50]
        actual_size = [(record["max"][i] - record["min"][i]) * 100 for i in range(3)]
        actual_center = [(record["max"][i] + record["min"][i]) * 50 for i in range(3)]
        delta_size = round(max(abs(actual_size[i] - design_size[i]) for i in range(3)), 3)
        delta_center = round(max(abs(actual_center[i] - design_center[i]) for i in range(3)), 3)
        if delta_size > tol_cm:
            issues.append({"type": "size", "label": label, "deltaCm": round(delta_size, 1),
                           "design": [round(v, 1) for v in design_size],
                           "actual": [round(v, 1) for v in actual_size]})
        if delta_center > tol_cm:
            issues.append({"type": "move", "label": label, "deltaCm": round(delta_center, 1),
                           "designCenter": [round(v, 1) for v in design_center],
                           "actualCenter": [round(v, 1) for v in actual_center]})

    for label, records in by_label.items():
        if label not in base_index:
            for record in records:
                issues.append({"type": "added", "label": label, "tags": record["tags"],
                               "min": record["min"], "max": record["max"]})

    return {"issues": issues, "handPlaced": hand, "generatedCount": len(generated),
            "lights": lights, "terrain": terrain, "mountains": mountains,
            "placeholders": placeholders, "mechanisms": mechanisms, "triggers": triggers,
            "questPoints": quest_points, "playerStarts": player_starts}


def build_payload(doc, inventory, baseline_doc, baseline_path, tol_cm, level_path, fallback):
    base_index = baseline_index(baseline_doc, doc.get("naming"))
    result = diff_inventory(inventory, base_index, tol_cm)
    level_id = (doc.get("meta") or {}).get("levelId", "L")
    payload = {
        "schema": "level-whitebox-drift/1",
        "levelId": level_id,
        "levelPath": level_path,
        "baseline": baseline_path,
        "baselineVersion": (baseline_doc.get("meta") or {}).get("version"),
        "baselineIsWorkingCopy": bool(fallback),
        "workingVersion": (doc.get("meta") or {}).get("version"),
        "toleranceCm": tol_cm,
        "generatedActors": result["generatedCount"],
        "lights": light_summary(result["lights"]),
        "handPlacedCount": len(result["handPlaced"]),
        "placeholderActors": len(result["placeholders"]),
        "mechanismActors": len(result["mechanisms"]),
        "triggerZoneActors": len(result["triggers"]),
        "questPointActors": len(result["questPoints"]),
        "playerStartActors": len(result["playerStarts"]),
        "issues": result["issues"],
        "handPlaced": result["handPlaced"],
        "readOnly": True,
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime()),
    }
    # TASK-066 §14.1（F1）：无地形关卡（地形 0 个）不加 terrainActors 键，payload 与改前逐字一致。
    if result["terrain"]:
        payload["terrainActors"] = len(result["terrain"])
    # 3c：山体（LW_GEN_MOUNTAIN）单独计；无山关卡不加键，报告与改前逐字一致。
    if result.get("mountains"):
        payload["mountainActors"] = len(result["mountains"])
    return payload


def render_report(payload):
    lines = [
        "# %s 差异审计（15.1）" % payload["levelId"],
        "",
        "- 基线：%s（v%s）%s" % (
            payload["baseline"], payload["baselineVersion"],
            "**注意：没找到 versions/ 快照，基线退化为工作副本**" if payload["baselineIsWorkingCopy"] else ""),
        "- 回读关卡：%s" % payload["levelPath"],
        "- 工作副本版本：v%s；容差：%.0f cm" % (payload["workingVersion"], payload["toleranceCm"]),
        "- 生成物：%d 个（其中机关原型 %d 个、占位 %d 个、触发区 %d 个、任务点 %d 个）；手摆 / 非生成：%d 个" % (
            payload["generatedActors"], payload.get("mechanismActors", 0),
            payload.get("placeholderActors", 0), payload.get("triggerZoneActors", 0),
            payload.get("questPointActors", 0),
            payload["handPlacedCount"]),
        "- 光源：%d 个（模型 %d / 点光源 %d / 碰撞盒 %d；tag %s，不进新增差异 / 手摆）" % (
            (payload.get("lights") or {}).get("total", 0),
            (payload.get("lights") or {}).get("models", 0),
            (payload.get("lights") or {}).get("pointLights", 0),
            (payload.get("lights") or {}).get("collisionBoxes", 0),
            LIGHT_TAG),
        "",
        "> 只读审计：不回写 `level.json`、不改关卡。意图列由用户逐条填（有意 / 无意 / 待定）；",
        "> 判「无意」回阶段 14 改，不在审计阶段改。S1（走不通 / 掉出）必须回阶段 14，不能封版。",
        "",
        "## 差异表",
        "",
        "| # | 类型 | 构件 | 设计 | 实态 | 偏差 cm | 意图（用户填） | 设计目的核对 |",
        "|---|---|---|---|---|---|---|---|",
    ]
    if payload.get("terrainActors"):
        # TASK-066 §14.1（F1）：无地形关卡（地形 0 个）不加这行，md 与改前逐字一致。
        lines.insert(7, "- 地形：%d 个（tag %s，不进新增差异 / 手摆）" % (
            payload["terrainActors"], TERRAIN_TAG))
    if payload.get("mountainActors"):
        # 3c：山体（可见网格 + 隐形碰撞代理）单独一栏；无山关卡不加这行。
        lines.insert(7, "- 山体：%d 个（tag %s，不进新增差异 / 手摆）" % (
            payload["mountainActors"], MOUNTAIN_TAG))
    type_label = {"missing": "缺失", "added": "新增", "size": "尺寸漂移",
                  "move": "位置漂移", "dup": "重复 label"}
    for index, issue in enumerate(payload["issues"], start=1):
        kind = issue["type"]
        if kind == "missing":
            design = "aabb %s" % issue.get("design")
            actual = "关卡里找不到"
            delta = "—"
        elif kind == "added":
            design = "基线没有"
            actual = "min %s / max %s" % (issue["min"], issue["max"])
            delta = "—"
        elif kind == "dup":
            design = "1 个"
            actual = "%d 个同名" % issue["count"]
            delta = "—"
        elif kind == "size":
            design = "尺寸 %s" % issue["design"]
            actual = "尺寸 %s" % issue["actual"]
            delta = issue["deltaCm"]
        else:
            design = "中心 %s" % issue["designCenter"]
            actual = "中心 %s" % issue["actualCenter"]
            delta = issue["deltaCm"]
        lines.append("| D%02d | %s | %s | %s | %s | %s | 待定 | 待问 |" % (
            index, type_label[kind], issue["label"], design, actual, delta))
    if not payload["issues"]:
        lines.append("| — | 无差异 | — | — | — | — | — | — |")

    missing_walk = [i["label"] for i in payload["issues"]
                    if i["type"] == "missing" and i.get("kind") in WALKABLE_KINDS]
    if missing_walk:
        lines += ["", "**S1 候选**：缺失可走面 %s —— 可能走不通，回阶段 14 走查后再判。" % "、".join(missing_walk)]

    lines += [
        "",
        "## 手摆 / 非生成 actor（人工甄别，不判定）",
        "",
        "| label | class | folder | bounds m |",
        "|---|---|---|---|",
    ]
    for record in payload["handPlaced"]:
        lines.append("| %s | %s | %s | %s ~ %s |" % (
            record["label"], record["class"], record["folder"], record["min"], record["max"]))
    if not payload["handPlaced"]:
        lines.append("| — | — | — | — |")

    lines += [
        "",
        "## 下一步（acceptance.md §3）",
        "",
        "1. 逐条问用户「这个差异是你有意的吗」，把意图列填成 有意 / 无意 / 待定；封版前不许留 待定。",
        "2. 设计目的核对：阶段 5 体验目标、阶段 13 引导/情绪/叙事定稿，逐条问「现在还成立吗」。",
        "3. 投放标记 / 机关状态 / 连通的数据侧差异：`python scripts/diff_level.py <基线> <工作副本>`。",
        "4. 几何覆盖采样（空洞 / 顶面高度 / 地形可站）：编辑器内跑 `validate_ue.py`。",
        "",
    ]
    return "\n".join(lines)


# --------------------------------------------------------------------------
# 入口
# --------------------------------------------------------------------------

def main():
    try:
        config = load_config()
        doc = load_level(config)
        level_path = config.get("levelPath", "")
        tol_cm = float(os.environ.get("LW_TOL_CM") or TOL_CM_DEFAULT)

        baseline_path = os.environ.get("LW_BASELINE") or latest_baseline(doc["_path"])
        fallback = False
        if not baseline_path or not os.path.exists(baseline_path):
            baseline_path = doc["_path"]
            fallback = True
        with open(baseline_path, "r", encoding="utf-8-sig") as handle:
            baseline_doc = json.load(handle)

        if not open_level(level_path):
            raise RuntimeError("无法打开关卡 %s" % level_path)
        inventory = [actor_record(a) for a in all_level_actors()]

        payload = build_payload(doc, inventory, baseline_doc, baseline_path,
                                tol_cm, level_path, fallback)

        target_dir = os.path.dirname(doc["_path"]) or project_dir()
        stem = os.path.join(target_dir, "%s_差异报告" % payload["levelId"])
        with open(stem + ".json", "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
        with open(stem + ".md", "w", encoding="utf-8") as handle:
            handle.write(render_report(payload))
        log("差异审计完成：%d 条差异 / %d 个手摆，报告 %s.md（只读，未改关卡与数据）"
            % (len(payload["issues"]), payload["handPlacedCount"], stem))
    except Exception as exc:
        unreal.log_error("[level-whitebox] 差异审计失败：%s" % exc)
        unreal.log_error(traceback.format_exc())
        raise


if __name__ == "__main__":
    main()

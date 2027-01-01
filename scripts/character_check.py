# -*- coding: utf-8 -*-
"""在 Unreal Editor 内运行：读角色蓝图 CDO 的 3C 数值，与 metrics 对账（只读，不改资产）。

由 scripts/test_character.py check 通过 UnrealEditor-Cmd 调起；也接受环境变量：
  LW_CHARACTER_CLASS   要读的角色类路径（自带测试角色 / 用户自己的蓝图类）
  LW_CHARACTER_KIND    test / custom（只写进报告）
  LW_CONFIG            工程配置路径（默认 <工程>/BuildWhiteboxTool/level-whitebox.config.json）
  LW_METRICS_PATH      metrics 文件（相对工程，默认 BuildWhiteboxTool/cdo-metrics.json）
  LW_CHARACTER_REPORT_DIR  报告目录（默认 <工程>/BuildWhiteboxTool）

读出来的是角色 CDO 与组件模板（胶囊 / CharacterMovement / 弹簧臂）上的值；
读不到某个字段时写「不可读」，不会当成通过。报告：角色对账.json / 角色对账.md。
"""
import json
import os
import time
import traceback

import unreal  # type: ignore

DEFAULT_CONFIG = "BuildWhiteboxTool/level-whitebox.config.json"
DEFAULT_METRICS = "BuildWhiteboxTool/cdo-metrics.json"
DEFAULT_CLASS = "/Script/Engine.Character"

# 字段 → (中文名, 容差)；与 ruler_spec.TOL_METRIC 同一套
FIELDS = [
    ("capsuleRadius", "胶囊半径", 0.5, "cm"),
    ("capsuleHalfHeight", "胶囊半高", 0.5, "cm"),
    ("walkSpeed", "走速", 0.5, "cm/s"),
    ("runSpeed", "跑速（冲刺）", 0.5, "cm/s"),
    ("jumpZ", "起跳初速", 0.5, "cm/s"),
    ("gravity", "重力", 1.0, "cm/s²"),
    ("apexHangTime", "顶点滞空", 0.01, "s"),
    ("maxStep", "最大可跨台阶", 0.5, "cm"),
    ("maxSlopeDeg", "最大可走坡度", 0.1, "°"),
    ("cameraArm", "相机臂", 0.5, "cm"),
]


def project_dir():
    try:
        return unreal.Paths.convert_relative_path_to_full(
            unreal.Paths.project_dir()).replace("\\", "/").rstrip("/")
    except Exception:
        return unreal.Paths.project_dir().replace("\\", "/").rstrip("/")


def _read_json(path):
    with open(path, "r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def load_config():
    path = os.environ.get("LW_CONFIG") or (project_dir() + "/" + DEFAULT_CONFIG)
    if os.path.exists(path):
        try:
            data = _read_json(path)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def load_metrics(config):
    raw = os.environ.get("LW_METRICS_PATH") or config.get("characterMetrics") or DEFAULT_METRICS
    if not os.path.isabs(raw):
        raw = project_dir() + "/" + raw.lstrip("/")
    doc = _read_json(raw)
    if isinstance(doc, dict) and isinstance(doc.get("metrics"), dict):
        return doc["metrics"], raw
    if isinstance(doc, dict):
        return doc, raw
    raise ValueError("metrics 文件格式不对：%s" % raw)


def _prop(obj, name):
    if obj is None:
        return None
    try:
        return obj.get_editor_property(name)
    except Exception:
        pass
    try:
        return getattr(obj, name)
    except Exception:
        return None


def _number(value):
    """UE 枚举 / 包装值 → float；读不出来返回 None。"""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _method(obj, name):
    try:
        fn = getattr(obj, name)
        return fn() if callable(fn) else None
    except Exception:
        return None


def read_character_fields(cdo):
    """从角色 CDO 读出各项实测值。返回 {field: (value_or_None, note)}。"""
    out = {}
    capsule = _prop(cdo, "capsule_component")
    move = _prop(cdo, "character_movement")

    radius = _number(_method(capsule, "get_scaled_capsule_radius"))
    if radius is None:
        radius = _number(_prop(capsule, "capsule_radius"))
    out["capsuleRadius"] = (radius, "" if radius is not None else "读不到胶囊组件 capsule_component")

    half = _number(_method(capsule, "get_scaled_capsule_half_height"))
    if half is None:
        half = _number(_prop(capsule, "capsule_half_height"))
    out["capsuleHalfHeight"] = (half, "" if half is not None else "读不到胶囊组件 capsule_component")

    out["walkSpeed"] = (_number(_prop(move, "max_walk_speed")),
                        "" if move is not None else "读不到移动组件 character_movement")
    out["jumpZ"] = (_number(_prop(move, "jump_z_velocity")),
                    "" if move is not None else "读不到移动组件 character_movement")
    out["maxStep"] = (_number(_prop(move, "max_step_height")),
                      "" if move is not None else "读不到移动组件 character_movement")

    gravity_scale = _number(_prop(move, "gravity_scale"))
    gravity = None if gravity_scale is None else -980.0 * gravity_scale
    out["gravity"] = (gravity, "gravity_scale %s → %s cm/s²" % (gravity_scale, gravity)
                      if gravity is not None else "读不到 character_movement.gravity_scale")

    slope = _number(_prop(move, "walkable_floor_angle"))
    if slope is None:
        slope = _number(_method(move, "get_walkable_floor_angle"))
    out["maxSlopeDeg"] = (slope, "" if slope is not None else "读不到 character_movement.walkable_floor_angle")

    boom = _prop(cdo, "camera_boom")
    if boom is None:
        for alt in ("spring_arm", "camera_arm", "boom"):
            boom = _prop(cdo, alt)
            if boom is not None:
                break
    arm = _number(_prop(boom, "target_arm_length"))
    out["cameraArm"] = (arm, "" if arm is not None else "读不到相机弹簧臂组件（camera_boom）")

    # 只有带冲刺 / 顶点滞空实现的测试角色才有这两个自定义字段；用户自己的蓝图没有也算「不可读」。
    out["runSpeed"] = (_number(_prop(cdo, "run_speed")),
                       "" if _number(_prop(cdo, "run_speed")) is not None
                       else "该角色 CDO 没有 run_speed 字段（没读到跑速）")
    out["apexHangTime"] = (_number(_prop(cdo, "apex_hang_time")),
                           "" if _number(_prop(cdo, "apex_hang_time")) is not None
                           else "该角色 CDO 没有 apex_hang_time 字段（没读到顶点滞空）")
    return out


def compare(metrics, actual):
    fields = []
    ok = True
    for key, label, tol, unit in FIELDS:
        expected = _number(metrics.get(key))
        value, note = actual.get(key, (None, "没有采集到"))
        if expected is None:
            fields.append({"field": key, "label": label, "unit": unit, "expected": None,
                           "actual": value, "delta": None, "status": "metrics_missing", "note": note})
            ok = False
            continue
        if value is None:
            fields.append({"field": key, "label": label, "unit": unit, "expected": expected,
                           "actual": None, "delta": None, "status": "unreadable", "note": note})
            ok = False
            continue
        delta = value - expected
        status = "ok" if abs(delta) <= tol else "mismatch"
        if status != "ok":
            ok = False
        fields.append({"field": key, "label": label, "unit": unit, "expected": expected,
                       "actual": round(value, 4), "delta": round(delta, 4), "tolerance": tol,
                       "status": status, "note": note})
    return ok, fields


def write_report(target_dir, payload):
    os.makedirs(target_dir, exist_ok=True)
    with open(os.path.join(target_dir, "角色对账.json"), "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
    lines = ["# 测试角色对账（只读）", "",
             "- 结果：%s" % ("通过（这些 CDO 读数与 metrics 一致）" if payload.get("ok")
                          else "未通过（有差异 / 不可读，见下）"),
             "- 角色类：`%s`（%s）" % (payload.get("class", ""), payload.get("kind", "")),
             "- 批次：%s" % payload.get("batch", ""),
             "- metrics：%s" % payload.get("metricsPath", ""), "",
             "| 字段 | 要求 | 实际 | 差多少 | 状态 |", "|---|---|---|---|---|"]
    for item in payload.get("fields") or []:
        delta = item.get("delta")
        actual = item.get("actual")
        lines.append("| %s %s | %s %s | %s %s | %s | %s |" % (
            item.get("label"), item.get("field"),
            item.get("expected"), item.get("unit"),
            "不可读" if actual is None else actual, "" if actual is None else item.get("unit"),
            "—" if delta is None else delta, item.get("status")))
    notes = [item for item in (payload.get("fields") or []) if item.get("note") and item.get("status") != "ok"]
    if notes:
        lines += ["", "## 读不到 / 不一致"]
        for item in notes:
            lines.append("- %s：%s" % (item.get("field"), item.get("note")))
    if payload.get("error"):
        lines += ["", "## 失败原因", "- %s" % payload.get("error")]
    lines += ["", "> 这份对账只读 CDO 数值：数值对上 ≠ 手感已实测。跑、跳、冲刺、滞空还得 PIE 里亲手验。"]
    with open(os.path.join(target_dir, "角色对账.md"), "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")


def main():
    started = time.time()
    batch = time.strftime("%Y%m%d-%H%M%S")
    config = load_config()
    report_dir = os.environ.get("LW_CHARACTER_REPORT_DIR") or (project_dir() + "/BuildWhiteboxTool")
    class_path = os.environ.get("LW_CHARACTER_CLASS") or config.get("testCharacterClass") or DEFAULT_CLASS
    kind = os.environ.get("LW_CHARACTER_KIND") or ("test" if class_path == config.get("testCharacterClass")
                                                    else "custom")
    payload = {"status": "running", "ok": False, "batch": batch, "class": class_path, "kind": kind,
               "metricsPath": "", "fields": [], "error": "尚未执行完"}
    write_report(report_dir, payload)
    try:
        metrics, metrics_path = load_metrics(config)
        payload["metricsPath"] = metrics_path
        cdo = None
        klass = None
        try:
            klass = unreal.load_class(None, class_path)
        except Exception:
            klass = None
        if klass is None:
            try:
                klass = unreal.load_object(None, class_path)
            except Exception:
                klass = None
        if klass is None:
            raise RuntimeError("加载不了角色类：%s（蓝图类路径通常以 _C 结尾）" % class_path)
        try:
            cdo = unreal.get_default_object(klass)
        except Exception:
            cdo = None
        if cdo is None:
            try:
                cdo = klass.get_default_object()
            except Exception:
                cdo = None
        if cdo is None:
            raise RuntimeError("拿不到角色 CDO：%s" % class_path)
        actual = read_character_fields(cdo)
        ok, fields = compare(metrics, actual)
        payload.update({
            "status": "ok" if ok else "failed",
            "ok": ok,
            "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "metrics": metrics,
            "fields": fields,
            "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
        })
        payload.pop("error", None)
        write_report(report_dir, payload)
        unreal.log("[level-whitebox/character] 对账完成：%s（%d 个字段）" % (
            "通过" if ok else "未通过", len(fields)))
        if not ok:
            bad = [item["field"] for item in fields if item["status"] != "ok"]
            raise RuntimeError("角色数值与 metrics 不一致或读不到：%s（报告 %s）" % (
                "、".join(bad), os.path.join(report_dir, "角色对账.md")))
    except Exception as exc:
        payload.update({"status": "failed", "ok": False, "error": "%s: %s" % (type(exc).__name__, exc),
                        "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%S")})
        if not payload.get("startedAt"):
            payload["startedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started))
        try:
            write_report(report_dir, payload)
        except Exception:
            pass
        unreal.log_error("[level-whitebox/character] 对账失败：%s" % exc)
        unreal.log_error(traceback.format_exc())
        raise


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""UE 侧回读脚本的离机测试（假 unreal 模块）：阶段 tag 路径 + 15.1 差异审计。

覆盖：
- ue_smoke_check 按 config.tag 过滤（8/9/13 的阶段 tag 不再误报 0 构件）。
- validate_ue 按 LW_GEN 前缀识别跨阶段生成物；手摆地面报 FLOOR_NOT_GENERATED。
- drift_ue 基线选取、差异分类、报告意图列、只读（不回写 level.json）。
"""

from __future__ import annotations

import importlib
import json
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


# --------------------------------------------------------------------------
# 假 unreal
# --------------------------------------------------------------------------

class Vec:
    def __init__(self, x=0.0, y=0.0, z=0.0):
        self.x, self.y, self.z = float(x), float(y), float(z)


class Name(str):
    pass


class FakeActor:
    def __init__(self, label, tags, center_cm, extent_cm, folder="",
                 location_cm=None, yaw=0.0):
        self.label = label
        self.tags = [Name(t) for t in tags]
        self._center = Vec(*center_cm)
        self._extent = Vec(*extent_cm)
        self.folder = folder
        self._location = Vec(*(location_cm or center_cm))
        self.rotation = types.SimpleNamespace(yaw=float(yaw))

    def get_actor_label(self):
        return self.label

    def get_folder_path(self):
        return self.folder

    def get_actor_bounds(self, only_colliding=False):
        return self._center, self._extent

    def get_actor_location(self):
        return self._location

    def get_actor_rotation(self):
        return self.rotation


class Hit:
    def __init__(self, actor, z, normal_z=1.0):
        self._props = {"actor": actor, "location": Vec(0, 0, z), "normal": Vec(0, 0, normal_z)}

    def get_editor_property(self, name):
        return self._props[name]


class ActorSubsystem:
    def __init__(self):
        self.actors = []

    def get_all_level_actors(self):
        return list(self.actors)


class LevelSubsystem:
    def load_level(self, path):
        return True


class UnrealEditorSubsystem:
    def get_editor_world(self):
        return object()


_ACTORS = ActorSubsystem()
_TRACE = {"handler": None}


def _line_trace(world, start, end, *args):
    _TRACE["lastArgs"] = args  # 让用例能断言 ignore 列表确实传下去了
    handler = _TRACE["handler"]
    if handler is None:
        return False, None
    return handler(start, end)


def make_fake_unreal():
    module = types.ModuleType("unreal")
    module.Vector = Vec
    module.Name = Name
    module.EditorActorSubsystem = ActorSubsystem
    module.LevelEditorSubsystem = LevelSubsystem
    module.UnrealEditorSubsystem = UnrealEditorSubsystem
    module.TraceTypeQuery = types.SimpleNamespace(TRACE_TYPE_QUERY1=0)
    module.SystemLibrary = types.SimpleNamespace(line_trace_single=_line_trace)
    module.Paths = types.SimpleNamespace(project_dir=lambda: "C:/FakeProject/")
    module.log = lambda message: None
    module.log_warning = lambda message: None
    module.log_error = lambda message: None
    module.EditorLevelLibrary = types.SimpleNamespace(get_all_level_actors=lambda: [])
    module.get_editor_subsystem = lambda cls: {
        ActorSubsystem: _ACTORS,
        LevelSubsystem: LevelSubsystem(),
        UnrealEditorSubsystem: UnrealEditorSubsystem(),
    }.get(cls)
    return module


def load_module(name):
    sys.modules["unreal"] = make_fake_unreal()
    sys.modules.pop(name, None)
    return importlib.import_module(name)


def demo_doc():
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def actor_for_shape(shape, tag, label=None):
    box = shape["aabb"]
    center = [(box[0] + box[1]) * 50, (box[2] + box[3]) * 50, (box[4] + box[5]) * 50]
    extent = [(box[1] - box[0]) * 50, (box[3] - box[2]) * 50, (box[5] - box[4]) * 50]
    label = label or "%s_%s_%s" % (shape.get("areaId", "NA"), shape["kind"], shape.get("id", "001"))
    return FakeActor(label, [tag, "LW_BATCH_b1", "LW_LEVEL_L01"], center, extent,
                     folder="WB/%s/%s" % (shape.get("areaId", "NA"), shape["kind"]))


def actor_for_player_start(doc, tag="LW_GEN_L0"):
    """按与生成器同一份 level_source 口径造一个 PlayerStart 假 actor（label / 位置 / yaw）。"""
    import level_source
    spec = level_source.player_start_spec(doc, {"naming": {"labelTemplate": "{area}_{kind}_{id}"}}, "")
    return FakeActor(spec["label"], [tag, "LW_PLAYER_START", "LW_BATCH_b1", "LW_LEVEL_L01"],
                     [0, 0, 0], [0, 0, 0], folder=spec.get("folder") or "",
                     location_cm=spec.get("locationCm") or [0, 0, 0],
                     yaw=spec.get("yaw") or 0.0)


def placeholders_of(doc, tag="LW_GEN_L0"):
    import build_package as bp
    return bp.placeholders(doc, tag)


def actor_for_placeholder(item, tag, collides=False):
    pos = item["pos"]
    size = item["size"]
    center = [pos[0] * 100.0, pos[1] * 100.0, (pos[2] + size[2] / 2.0) * 100.0]
    extent = [size[0] * 50.0, size[1] * 50.0, size[2] * 50.0]
    label = "%s_PH_%s_%s" % (item.get("areaId") or "NA", item["class"], item["id"])
    actor = FakeActor(label, [tag, "LW_BATCH_b1", "LW_LEVEL_L01"], center, extent,
                      folder="WB/%s/PH/%s" % (item.get("areaId") or "NA", item["class"]))
    actor.collides = bool(collides)
    actor.get_actor_enable_collision = lambda: actor.collides
    return actor


def write_config(tmp, doc_path, tag):
    config = {
        "levelPath": "/Game/Whitebox/L_WB_L01",
        "levelJson": str(doc_path),
        "tag": tag,
        "naming": {"labelTemplate": "{area}_{kind}_{id}", "folderTemplate": "WB/{area}/{kind}"},
    }
    path = Path(tmp) / "config.json"
    path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    return path


# --------------------------------------------------------------------------
# 冒烟：阶段 tag
# --------------------------------------------------------------------------

class SmokeStageTagTest(unittest.TestCase):
    def setUp(self):
        global _ACTORS
        _ACTORS = ActorSubsystem()
        self.mod = load_module("ue_smoke_check")
        self.doc = demo_doc()

    def _run(self, tag, with_player_start=True):
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(self.doc, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path, tag)
            if with_player_start and not any(
                    "LW_PLAYER_START" in [str(t) for t in a.tags] for a in _ACTORS.actors):
                _ACTORS.actors.append(actor_for_player_start(self.doc, tag))
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
                try:
                    self.mod.main()
                except RuntimeError:
                    pass  # 不通过时脚本抛异常让 commandlet 返回非 0
            return json.loads((Path(tmp) / "L01_冒烟报告.json").read_text(encoding="utf-8"))

    def test_stage_tag_actors_pass(self):
        for shape in self.doc["birdseye"]["shapes"]:
            _ACTORS.actors.append(actor_for_shape(shape, "LW_GEN_L0"))
        for item in placeholders_of(self.doc):
            _ACTORS.actors.append(actor_for_placeholder(
                item, "LW_GEN_L0", collides=bool(item.get("collide"))))
        payload = self._run("LW_GEN_L0")
        self.assertTrue(payload["ok"], payload["issues"])
        self.assertEqual("LW_GEN_L0", payload["tag"])
        self.assertEqual(len(self.doc["birdseye"]["shapes"]) + len(placeholders_of(self.doc)) + 1,
                         payload["actors"])
        self.assertEqual(len(placeholders_of(self.doc)), payload["placeholders"]["expected"])
        self.assertEqual(len(placeholders_of(self.doc)), payload["placeholders"]["actors"])
        self.assertEqual({"actors": 1, "expected": 1}, payload["playerStarts"])

    def test_default_tag_actors_not_counted_under_stage_tag(self):
        for shape in self.doc["birdseye"]["shapes"]:
            _ACTORS.actors.append(actor_for_shape(shape, "LW_GEN"))
        payload = self._run("LW_GEN_A2")
        self.assertFalse(payload["ok"])
        self.assertTrue(any(i["code"] == "COUNT_MISMATCH" for i in payload["issues"]))

    def test_area_tag_isolation(self):
        shapes = [s for s in self.doc["birdseye"]["shapes"] if s.get("areaId") == "A1"]
        phs = [p for p in placeholders_of(self.doc) if p.get("areaId") == "A1"]
        for shape in shapes:
            _ACTORS.actors.append(actor_for_shape(shape, "LW_GEN_A1"))
        for item in phs:
            _ACTORS.actors.append(actor_for_placeholder(item, "LW_GEN_A1"))
        fragment = dict(self.doc)
        fragment["birdseye"] = dict(self.doc["birdseye"], shapes=shapes,
                                    markers=[m for m in self.doc["birdseye"]["markers"]
                                             if m.get("areaId") == "A1"])
        self.doc = fragment
        payload = self._run("LW_GEN_A1")
        self.assertTrue(payload["ok"], payload["issues"])

    def test_placeholder_collision_matching_expectation_passes(self):
        """§6.2 新口径：与 payload 期望一致就不报（敌人开 / 场景关）。"""
        shapes = self.doc["birdseye"]["shapes"]
        phs = placeholders_of(self.doc)
        for shape in shapes:
            _ACTORS.actors.append(actor_for_shape(shape, "LW_GEN_L0"))
        for item in phs:
            _ACTORS.actors.append(actor_for_placeholder(
                item, "LW_GEN_L0", collides=bool(item.get("collide"))))
        payload = self._run("LW_GEN_L0")
        self.assertTrue(payload["ok"], payload["issues"])
        self.assertFalse([i for i in payload["issues"] if i["code"].startswith("PLACEHOLDER_")])

    def test_placeholder_should_not_collide_but_does(self):
        """应关却开 → 保留原规则码 PLACEHOLDER_COLLIDES（原护栏）。"""
        shapes = self.doc["birdseye"]["shapes"]
        phs = placeholders_of(self.doc)
        scene = [p for p in phs if p["class"] == "scene"][0]
        for shape in shapes:
            _ACTORS.actors.append(actor_for_shape(shape, "LW_GEN_L0"))
        for item in phs:
            _ACTORS.actors.append(actor_for_placeholder(
                item, "LW_GEN_L0",
                collides=True if item["id"] == scene["id"] else bool(item.get("collide"))))
        payload = self._run("LW_GEN_L0")
        self.assertFalse(payload["ok"])
        self.assertTrue(any(i["code"] == "PLACEHOLDER_COLLIDES" for i in payload["issues"]))

    def test_placeholder_should_collide_but_does_not(self):
        """应开却关 → 新增规则码 PLACEHOLDER_NO_COLLIDE（§6.2）。"""
        shapes = self.doc["birdseye"]["shapes"]
        phs = placeholders_of(self.doc)
        enemy = [p for p in phs if p["class"] == "enemy"][0]
        for shape in shapes:
            _ACTORS.actors.append(actor_for_shape(shape, "LW_GEN_L0"))
        for item in phs:
            _ACTORS.actors.append(actor_for_placeholder(
                item, "LW_GEN_L0",
                collides=False if item["id"] == enemy["id"] else bool(item.get("collide"))))
        payload = self._run("LW_GEN_L0")
        self.assertFalse(payload["ok"])
        self.assertTrue(any(i["code"] == "PLACEHOLDER_NO_COLLIDE" for i in payload["issues"]))
        self.assertFalse(any(i["code"] == "PLACEHOLDER_COLLIDES" for i in payload["issues"]))


# --------------------------------------------------------------------------
# 几何校验：LW_GEN 前缀跨阶段
# --------------------------------------------------------------------------

class ValidateFamilyTagTest(unittest.TestCase):
    def setUp(self):
        global _ACTORS
        _ACTORS = ActorSubsystem()
        self.mod = load_module("validate_ue")
        self.doc = {
            "meta": {"levelId": "L01", "version": 1},
            "birdseye": {"shapes": [
                {"id": "S1", "areaId": "A1", "kind": "floor", "aabb": [0, 2, 0, 2, 0, 0.4]},
            ]},
        }

    def _run(self, floor_tag):
        floor = actor_for_shape(self.doc["birdseye"]["shapes"][0], floor_tag)
        _ACTORS.actors.append(floor)
        _TRACE["handler"] = lambda start, end: (True, Hit(floor, 40.0))
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(self.doc, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path, "LW_GEN_A2")
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
                self.mod.main()
            return json.loads((Path(tmp) / "L01_几何校验报告.json").read_text(encoding="utf-8"))

    def test_stage_8_floor_accepted_while_validating_stage_13(self):
        payload = self._run("LW_GEN_L0")
        self.assertTrue(payload["ok"], payload["issues"])
        self.assertEqual(1, payload["generatedActors"])
        self.assertGreater(payload["samples"], 0)

    def test_hand_placed_floor_flagged(self):
        payload = self._run("HANDMADE")
        self.assertFalse(payload["ok"])
        self.assertTrue(any(i["code"] == "FLOOR_NOT_GENERATED" for i in payload["issues"]))

    def _run_with(self, tag, actor_hits):
        """actor_hits(start, end) 决定每次探测命中谁。"""
        _TRACE["handler"] = actor_hits
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(self.doc, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path, tag)
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
                self.mod.main()
            return json.loads((Path(tmp) / "L01_几何校验报告.json").read_text(encoding="utf-8"))

    def test_floor_trace_ignores_placeholder(self):
        """§6.3：占位站在地面上时，向下探测要跳过它，不得报 FLOOR_HEIGHT。"""
        floor = actor_for_shape(self.doc["birdseye"]["shapes"][0], "LW_GEN_L0")
        item = {"id": "M5", "class": "enemy", "kind": "encounter", "areaId": "A1",
                "pos": [1, 1, 0], "size": [1, 1, 1.8], "collide": True}
        ph = actor_for_placeholder(item, "LW_GEN_L0", collides=True)
        _ACTORS.actors.extend([floor, ph])

        def handler(start, end):
            ignore = _TRACE["lastArgs"][2] if len(_TRACE["lastArgs"]) > 2 else None
            if ignore and ph in ignore:
                return (True, Hit(floor, 40.0))
            return (True, Hit(ph, 220.0))

        payload = self._run_with("LW_GEN_L0", handler)
        self.assertTrue(payload["ok"], payload["issues"])
        self.assertGreater(payload["samples"], 0)

    def test_generated_non_placeholder_at_wrong_height_still_flagged(self):
        """只跳占位：普通生成物挡在错误高度上仍要报 FLOOR_HEIGHT。"""
        floor = actor_for_shape(self.doc["birdseye"]["shapes"][0], "LW_GEN_L0")
        blocker = FakeActor("A1_wall_S9", ["LW_GEN_L0"], [100, 100, 120], [50, 50, 120])
        _ACTORS.actors.extend([floor, blocker])
        payload = self._run_with("LW_GEN_L0", lambda start, end: (True, Hit(blocker, 220.0)))
        self.assertIn("FLOOR_HEIGHT", [i["code"] for i in payload["issues"]])


# --------------------------------------------------------------------------
# 15.1 差异审计
# --------------------------------------------------------------------------

class DriftLogicTest(unittest.TestCase):
    def setUp(self):
        self.mod = load_module("drift_ue")

    def test_latest_baseline_numeric_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            versions = Path(tmp) / "versions"
            versions.mkdir()
            for name in ("v2.json", "v10.json", "v1.json", "notes.json"):
                (versions / name).write_text("{}", encoding="utf-8")
            picked = self.mod.latest_baseline(str(Path(tmp) / "L01_Level.json"))
            self.assertEqual("v10.json", Path(picked).name)

    def test_latest_baseline_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(self.mod.latest_baseline(str(Path(tmp) / "L01_Level.json")))

    def test_diff_categories_and_tolerance(self):
        base = {"birdseye": {"shapes": [
            {"id": "S1", "areaId": "A1", "kind": "floor", "aabb": [0, 2, 0, 2, 0, 0.4]},
            {"id": "S2", "areaId": "A1", "kind": "wall", "aabb": [3, 4, 0, 1, 0, 2]},
            {"id": "S3", "areaId": "A1", "kind": "floor", "aabb": [5, 6, 0, 1, 0, 0.4]},
        ]}}
        index = self.mod.baseline_index(base)
        s1 = actor_for_shape(base["birdseye"]["shapes"][0], "LW_GEN_L0")
        s2 = actor_for_shape(base["birdseye"]["shapes"][1], "LW_GEN_A1")
        s2._center = Vec(s2._center.x + 50, s2._center.y, s2._center.z)  # 挪 50 cm
        s9 = FakeActor("A1_prop_S9", ["LW_GEN_A1"], [0, 0, 50], [50, 50, 50])
        hand = FakeActor("HandBlock", [], [0, 0, 50], [50, 50, 50])
        inventory = [self.mod.actor_record(a) for a in (s1, s2, s9, hand)]
        result = self.mod.diff_inventory(inventory, index, tol_cm=5.0)
        kinds = {(i["type"], i["label"]) for i in result["issues"]}
        self.assertIn(("move", "A1_wall_S2"), kinds)
        self.assertIn(("missing", "A1_floor_S3"), kinds)
        self.assertIn(("added", "A1_prop_S9"), kinds)
        self.assertNotIn(("size", "A1_floor_S1"), kinds)
        self.assertEqual(1, len(result["handPlaced"]))
        self.assertEqual(3, result["generatedCount"])

    def test_tolerance_boundary(self):
        base = {"birdseye": {"shapes": [
            {"id": "S1", "areaId": "A1", "kind": "wall", "aabb": [0, 1, 0, 1, 0, 2]},
        ]}}
        index = self.mod.baseline_index(base)
        actor = actor_for_shape(base["birdseye"]["shapes"][0], "LW_GEN_L0")
        actor._center = Vec(actor._center.x + 5.0, actor._center.y, actor._center.z)
        result = self.mod.diff_inventory([self.mod.actor_record(actor)], index, tol_cm=5.0)
        self.assertEqual([], result["issues"])
        actor._center = Vec(actor._center.x + 0.1, actor._center.y, actor._center.z)
        result = self.mod.diff_inventory([self.mod.actor_record(actor)], index, tol_cm=5.0)
        self.assertEqual("move", result["issues"][0]["type"])

    def test_report_has_intent_column_and_s1_hint(self):
        payload = {
            "levelId": "L01", "levelPath": "/Game/Whitebox/L_WB_L01",
            "baseline": "versions/v1.json", "baselineVersion": 1,
            "baselineIsWorkingCopy": False, "workingVersion": 2, "toleranceCm": 5.0,
            "generatedActors": 1, "handPlacedCount": 0,
            "issues": [{"type": "missing", "label": "A1_floor_S3", "kind": "floor",
                        "area": "A1", "design": [5, 6, 0, 1, 0, 0.4]}],
            "handPlaced": [],
        }
        text = self.mod.render_report(payload)
        self.assertIn("意图（用户填）", text)
        self.assertIn("S1 候选", text)
        self.assertIn("不回写", text)


class DriftEndToEndTest(unittest.TestCase):
    def setUp(self):
        global _ACTORS
        _ACTORS = ActorSubsystem()
        self.mod = load_module("drift_ue")

    def test_main_writes_report_and_never_touches_data(self):
        baseline = {"meta": {"levelId": "L01", "version": 1}, "birdseye": {"shapes": [
            {"id": "S1", "areaId": "A1", "kind": "floor", "aabb": [0, 2, 0, 2, 0, 0.4]},
            {"id": "S2", "areaId": "A1", "kind": "wall", "aabb": [3, 4, 0, 1, 0, 2]},
            {"id": "S3", "areaId": "A1", "kind": "floor", "aabb": [5, 6, 0, 1, 0, 0.4]},
        ]}}
        working = {"meta": {"levelId": "L01", "version": 2}, "birdseye": {"shapes": [
            {"id": "S1", "areaId": "A1", "kind": "floor", "aabb": [0, 2, 0, 2, 0, 0.4]},
            {"id": "S2", "areaId": "A1", "kind": "wall", "aabb": [3, 4, 0, 1, 0, 2]},
        ]}}
        s1 = actor_for_shape(baseline["birdseye"]["shapes"][0], "LW_GEN_L0")
        s2 = actor_for_shape(baseline["birdseye"]["shapes"][1], "LW_GEN_A1")
        s2._center = Vec(s2._center.x + 50, s2._center.y, s2._center.z)
        hand = FakeActor("HandBlock", [], [0, 0, 50], [50, 50, 50], folder="WB/A1/prop")
        _ACTORS.actors.extend([s1, s2, hand])

        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(working, ensure_ascii=False), encoding="utf-8")
            versions = Path(tmp) / "versions"
            versions.mkdir()
            v1 = versions / "v1.json"
            v1.write_text(json.dumps(baseline, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path, "LW_GEN_A1")
            before_doc = doc_path.read_bytes()
            before_v1 = v1.read_bytes()
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}, clear=False):
                os.environ.pop("LW_BASELINE", None)
                self.mod.main()
            report_md = Path(tmp) / "L01_差异报告.md"
            report_json = Path(tmp) / "L01_差异报告.json"
            self.assertTrue(report_md.exists())
            payload = json.loads(report_json.read_text(encoding="utf-8"))
            self.assertEqual("v1.json", Path(payload["baseline"]).name)
            self.assertFalse(payload["baselineIsWorkingCopy"])
            kinds = {(i["type"], i["label"]) for i in payload["issues"]}
            self.assertIn(("move", "A1_wall_S2"), kinds)
            self.assertIn(("missing", "A1_floor_S3"), kinds)
            text = report_md.read_text(encoding="utf-8")
            self.assertIn("HandBlock", text)
            self.assertIn("意图（用户填）", text)
            self.assertEqual(before_doc, doc_path.read_bytes())
            self.assertEqual(before_v1, v1.read_bytes())

    def test_fallback_to_working_copy_is_flagged(self):
        working = {"meta": {"levelId": "L01", "version": 2}, "birdseye": {"shapes": []}}
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(working, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path, "LW_GEN_L0")
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}, clear=False):
                os.environ.pop("LW_BASELINE", None)
                self.mod.main()
            payload = json.loads((Path(tmp) / "L01_差异报告.json").read_text(encoding="utf-8"))
            self.assertTrue(payload["baselineIsWorkingCopy"])
            self.assertIn("退化为工作副本", (Path(tmp) / "L01_差异报告.md").read_text(encoding="utf-8"))


# --------------------------------------------------------------------------
# TASK-054 §6.12-A1：可走面采样边距（D01 的 78 条假 FLOOR_HEIGHT）
# --------------------------------------------------------------------------

class SamplingInsetTest(unittest.TestCase):
    """采样点向面内收边距 + 跳过正上方站着别的构件的点；真实高度错误仍需报出。"""

    def setUp(self):
        global _ACTORS
        _ACTORS = ActorSubsystem()
        self.mod = load_module("validate_ue")
        # 地板 10×10 m，四周一圈 1 m 厚的墙站在地板范围内（与 D01 的真实形态一致）
        self.doc = {
            "meta": {"levelId": "L01", "version": 1},
            "birdseye": {"shapes": [
                {"id": "S1", "areaId": "A1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
                {"id": "S2", "areaId": "A1", "kind": "wall", "aabb": [0, 10, 9, 10, 0, 4]},
                {"id": "S3", "areaId": "A1", "kind": "wall", "aabb": [0, 10, 0, 1, 0, 4]},
            ]},
        }

    def _run(self, handler, doc=None, tag="LW_GEN_L0"):
        doc = doc or self.doc
        _ACTORS.actors = [actor_for_shape(s, tag) for s in doc["birdseye"]["shapes"]]
        _TRACE["handler"] = handler
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path, tag)
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
                self.mod.main()
            return json.loads((Path(tmp) / "L01_几何校验报告.json").read_text(encoding="utf-8"))

    def test_inset_constant_is_120cm(self):
        self.assertEqual(120.0, self.mod.SAMPLE_INSET_CM)
        self.assertEqual(120.0, self.mod.sample_inset_cm([0, 10, 0, 10, 0, 0.4]))
        # 窄面按短边 30% 收：1 m 宽的面只收 30 cm
        self.assertEqual(30.0, self.mod.sample_inset_cm([0, 10, 0, 1, 0, 0.4]))

    def test_edge_wall_no_longer_reports_floor_height(self):
        """墙顶 400 cm 就在采样边带上：收边距 + 遮挡跳过后不再报 FLOOR_HEIGHT。"""
        def handler(start, end):
            if start.y >= 900.0 or start.y <= 100.0:
                return (True, Hit(_ACTORS.actors[1], 400.0))   # 墙顶
            return (True, Hit(_ACTORS.actors[0], 40.0))        # 地板顶

        payload = self._run(handler)
        self.assertNotIn("FLOOR_HEIGHT", [i["code"] for i in payload["issues"]], payload["issues"])
        self.assertGreater(payload["samples"], 0)

    def test_wrong_floor_top_still_flagged(self):
        """反例：地板顶面做错（真高 80 cm，设计 40 cm）→ 仍然报 FLOOR_HEIGHT。"""
        def handler(start, end):
            return (True, Hit(_ACTORS.actors[0], 80.0))

        payload = self._run(handler)
        self.assertIn("FLOOR_HEIGHT", [i["code"] for i in payload["issues"]])

    def test_prop_on_floor_is_skipped_not_flagged(self):
        """站在地板中间的构件（顶面 100 cm）盖住的采样点跳过，不判成地板顶面错。"""
        doc = json.loads(json.dumps(self.doc))
        doc["birdseye"]["shapes"].append(
            {"id": "S9", "areaId": "A1", "kind": "prop", "aabb": [4, 6, 4, 6, 0, 1]})
        prop_actor = actor_for_shape(doc["birdseye"]["shapes"][-1], "LW_GEN_L0")

        def handler(start, end):
            if 400.0 <= start.x <= 600.0 and 400.0 <= start.y <= 600.0:
                return (True, Hit(prop_actor, 100.0))
            return (True, Hit(_ACTORS.actors[0], 40.0))

        payload = self._run(handler, doc)
        self.assertNotIn("FLOOR_HEIGHT", [i["code"] for i in payload["issues"]], payload["issues"])
        self.assertGreater(payload["skippedCovered"], 0)
        self.assertEqual(120.0, payload["sampleInsetCm"])

    def test_sloped_inset_is_15cm(self):
        """斜面边距 15 cm（裁决 C3）：坡顶那一级必须能采到，否则「最高落点」永远矮一截。"""
        self.assertEqual(15.0, self.mod.SAMPLE_INSET_SLOPED_CM)
        self.assertEqual(15.0, self.mod.sample_inset_cm([0, 4, 0, 8, 0, 2], True))
        self.assertEqual(120.0, self.mod.sample_inset_cm([0, 4, 0, 8, 0, 2], False))

    def _slope_doc(self, kind="ramp", top_z=2.0, bottom_z=0.0):
        return {
            "meta": {"levelId": "L01", "version": 1},
            "birdseye": {"shapes": [
                {"id": "S8", "areaId": "A1", "kind": kind,
                 "aabb": [0, 12, 0, 8, bottom_z, top_z]},
            ]},
        }

    def _slope_handler(self, low_z=40.0, top_z=200.0):
        """低处（含踏步缝）打到 low_z，坡顶打到 top_z。actor 在采样时才取（_run 里才建）。"""
        def handler(start, end):
            actor = _ACTORS.actors[0]
            return (True, Hit(actor, top_z if start.x >= 900.0 else low_z))

        return handler

    def test_sloped_ramp_top_matches_design_is_clean(self):
        """坡道最高落点 200 cm ≈ 设计顶面 200 cm → 不报。"""
        payload = self._run(self._slope_handler(), self._slope_doc("ramp"))
        self.assertNotIn("FLOOR_HEIGHT", [i["code"] for i in payload["issues"]], payload["issues"])
        self.assertGreater(payload["slopedSamples"], 0)

    def test_sloped_ramp_design_error_is_flagged(self):
        """反例（裁决 C3）：坡道设计顶面写成 300 cm，实际最高只到 200 cm → 必须报 FLOOR_HEIGHT。"""
        payload = self._run(self._slope_handler(), self._slope_doc("ramp", top_z=3.0))
        codes_found = [i["code"] for i in payload["issues"]]
        self.assertIn("FLOOR_HEIGHT", codes_found)
        message = next(i["message"] for i in payload["issues"] if i["code"] == "FLOOR_HEIGHT")
        self.assertIn("最高落点 200 cm", message)
        self.assertIn("设计顶面 300 cm", message)

    def test_sloped_ramp_design_too_low_also_flagged(self):
        """坡道设计顶面写矮（100 cm）同样要报：只报高不报矮等于单向放宽。"""
        payload = self._run(self._slope_handler(), self._slope_doc("ramp", top_z=1.0))
        self.assertIn("FLOOR_HEIGHT", [i["code"] for i in payload["issues"]])

    def test_sloped_ramp_within_tolerance_not_flagged(self):
        """34 cm 的网格差（D01 实测值）在 40 cm 容差内 → 不报。"""
        payload = self._run(self._slope_handler(top_z=366.0), self._slope_doc("ramp", top_z=4.0))
        self.assertNotIn("FLOOR_HEIGHT", [i["code"] for i in payload["issues"]], payload["issues"])

    def test_sloped_stair_hits_below_range_is_clean(self):
        """楼梯（本资产包射线只打到下层地面 40 cm）落在 z 区间内 → 不报。"""
        payload = self._run(self._slope_handler(low_z=40.0, top_z=40.0),
                            self._slope_doc("stair", top_z=2.0))
        self.assertNotIn("FLOOR_HEIGHT", [i["code"] for i in payload["issues"]], payload["issues"])

    def test_sloped_stair_design_raised_is_flagged(self):
        """楼梯反例：设计区间整体抬到 1.0–3.0 m，实际落点只到 40 cm（区间下界 85 cm 之外）→ 报。"""
        payload = self._run(self._slope_handler(low_z=40.0, top_z=40.0),
                            self._slope_doc("stair", bottom_z=1.0, top_z=3.0))
        codes_found = [i["code"] for i in payload["issues"]]
        self.assertIn("FLOOR_HEIGHT", codes_found)
        message = next(i["message"] for i in payload["issues"] if i["code"] == "FLOOR_HEIGHT")
        self.assertIn("不在构件 z 区间", message)

    def test_narrow_surface_still_sampled(self):
        """1 m 宽的窄面也要采到点（边距按短边 30% 收，不能收成 0 个采样点）。"""
        doc = {
            "meta": {"levelId": "L01", "version": 1},
            "birdseye": {"shapes": [
                {"id": "S1", "areaId": "A1", "kind": "platform", "aabb": [0, 10, 0, 1, 0, 0.4]},
            ]},
        }
        ledge = actor_for_shape(doc["birdseye"]["shapes"][0], "LW_GEN_L0")
        payload = self._run(lambda start, end: (True, Hit(ledge, 40.0)), doc)
        self.assertGreater(payload["samples"], 0)
        self.assertTrue(payload["ok"], payload["issues"])


if __name__ == "__main__":
    unittest.main(verbosity=2)


class P04ValidateUeTrustTest(unittest.TestCase):
    """P0-4：validate_ue 采样 0 / 射线返回 None 只能写「未执行 / 未验证」，不能写通过。"""

    def setUp(self):
        global _ACTORS
        _ACTORS = ActorSubsystem()
        self.mod = load_module("validate_ue")
        self.doc = {
            "meta": {"levelId": "L01", "version": 1},
            "birdseye": {"shapes": [
                {"id": "S1", "areaId": "A1", "kind": "floor", "aabb": [0, 2, 0, 2, 0, 0.4]},
            ], "markers": []},
        }

    def _write(self, tmp, doc=None):
        doc = doc or self.doc
        doc_path = Path(tmp) / "L01_Level.json"
        doc_path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        return doc_path, write_config(tmp, doc_path, "LW_GEN_L0")

    def _run(self, tmp, doc=None):
        doc_path, config_path = self._write(tmp, doc)
        with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
            os.environ.pop("LW_LEVEL_JSON", None)
            self.mod.main()
        return (json.loads((Path(tmp) / "L01_几何校验报告.json").read_text(encoding="utf-8")),
                (Path(tmp) / "L01_几何校验报告.md").read_text(encoding="utf-8"))

    def test_trace_api_returning_none_is_unverified_not_passed(self):
        floor = actor_for_shape(self.doc["birdseye"]["shapes"][0], "LW_GEN_L0")
        _ACTORS.actors.append(floor)
        _TRACE["handler"] = lambda start, end: None  # 无头 commandlet：line_trace_single 返回 None
        with tempfile.TemporaryDirectory() as tmp:
            payload, md = self._run(tmp)
        self.assertFalse(payload["ok"])
        self.assertEqual("unverified", payload["status"])
        self.assertFalse(payload["verified"])
        self.assertEqual("TRACE_UNAVAILABLE", payload["reason"])
        self.assertEqual(0, payload["samples"])
        self.assertFalse(payload["traceRan"])
        self.assertTrue(payload["traceUnavailable"])
        self.assertGreater(payload["traceCalls"], 0)
        self.assertEqual(payload["traceCalls"], payload["traceNullResults"])
        self.assertEqual([], payload["issues"])  # 不拿假洞吓人
        self.assertIn("未执行 / 未验证", md)
        self.assertNotIn("通过", md)
        self.assertNotIn("没有发现几何问题", md)
        self.assertRegex(payload["batch"], r"^\d{8}-\d{6}$")

    def test_zero_samples_is_unverified_not_passed(self):
        doc = {"meta": {"levelId": "L01", "version": 1}, "birdseye": {"shapes": [], "markers": []}}
        _TRACE["handler"] = lambda start, end: (False, None)
        with tempfile.TemporaryDirectory() as tmp:
            payload, md = self._run(tmp, doc)
        self.assertFalse(payload["ok"])
        self.assertEqual("unverified", payload["status"])
        self.assertFalse(payload["verified"])
        self.assertEqual("NO_SAMPLES", payload["reason"])
        self.assertEqual(0, payload["samples"])
        self.assertIn("未执行 / 未验证", md)
        self.assertNotIn("通过", md)
        self.assertNotIn("没有发现几何问题", md)

    def test_real_samples_still_pass(self):
        floor = actor_for_shape(self.doc["birdseye"]["shapes"][0], "LW_GEN_L0")
        _ACTORS.actors.append(floor)
        _TRACE["handler"] = lambda start, end: (True, Hit(floor, 40.0))
        with tempfile.TemporaryDirectory() as tmp:
            payload, md = self._run(tmp)
        self.assertTrue(payload["ok"], payload["issues"])
        self.assertEqual("passed", payload["status"])
        self.assertTrue(payload["verified"])
        self.assertEqual("", payload["reason"])
        self.assertGreater(payload["samples"], 0)
        self.assertGreater(payload["traceUsableResults"], 0)
        self.assertIn("- 结论：通过", md)

    def test_exception_overwrites_old_passed_report_with_current_batch(self):
        floor = actor_for_shape(self.doc["birdseye"]["shapes"][0], "LW_GEN_L0")
        _ACTORS.actors.append(floor)
        _TRACE["handler"] = lambda start, end: (True, Hit(floor, 40.0))
        with tempfile.TemporaryDirectory() as tmp:
            payload, _md = self._run(tmp)
            self.assertEqual("passed", payload["status"])
            # 本次运行：level.json 坏掉 → load_level 抛异常；旧「通过」必须被本次失败覆盖。
            (Path(tmp) / "L01_Level.json").write_text("{ not valid json", encoding="utf-8")
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(Path(tmp) / "config.json")}):
                os.environ.pop("LW_LEVEL_JSON", None)
                self.mod.main()
            failed = json.loads((Path(tmp) / "L01_几何校验报告.json").read_text(encoding="utf-8"))
            md = (Path(tmp) / "L01_几何校验报告.md").read_text(encoding="utf-8")
        self.assertEqual("error", failed["status"])
        self.assertFalse(failed["ok"])
        self.assertFalse(failed["verified"])
        self.assertTrue(failed["error"])
        self.assertRegex(failed["batch"], r"^\d{8}-\d{6}$")
        self.assertIn("失败", md)
        self.assertNotIn("通过", md)
        self.assertNotIn("没有发现几何问题", md)


class P04SmokePlayerStartTest(unittest.TestCase):
    """P0-4：冒烟回读按同一份期望验 PlayerStart 数量 / label / 位置 / yaw；失败报告可信。"""

    def setUp(self):
        global _ACTORS
        _ACTORS = ActorSubsystem()
        self.mod = load_module("ue_smoke_check")
        self.doc = {
            "meta": {"levelId": "L01", "version": 1},
            "areas": [], "routeNodes": [], "routeEdges": [],
            "birdseye": {
                "shapes": [{"id": "F1", "areaId": "A1", "kind": "floor",
                            "aabb": [0, 10, 0, 10, 0, 0.4]}],
                "markers": [{"id": "M1", "kind": "spawn", "areaId": "A1",
                             "pos": [2, 3, 0], "facing": 90}],
                "tools": [],
            },
        }

    def _run(self, add_ps=True, yaw=None, duplicate=False, tag="LW_GEN"):
        _ACTORS.actors = [actor_for_shape(self.doc["birdseye"]["shapes"][0], tag)]
        if add_ps:
            ps = actor_for_player_start(self.doc, tag)
            if yaw is not None:
                ps.rotation.yaw = yaw
            _ACTORS.actors.append(ps)
            if duplicate:
                _ACTORS.actors.append(actor_for_player_start(self.doc, tag))
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(self.doc, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path, tag)
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
                try:
                    self.mod.main()
                except RuntimeError:
                    pass
            payload = json.loads((Path(tmp) / "L01_冒烟报告.json").read_text(encoding="utf-8"))
            md = (Path(tmp) / "L01_冒烟报告.md").read_text(encoding="utf-8")
            return payload, md

    def test_player_start_with_correct_pose_passes(self):
        payload, md = self._run()
        self.assertTrue(payload["ok"], payload["issues"])
        self.assertEqual("passed", payload["status"])
        self.assertEqual({"actors": 1, "expected": 1}, payload["playerStarts"])
        self.assertIn("PlayerStart：1 个（设计 1", md)

    def test_missing_player_start_fails(self):
        payload, _md = self._run(add_ps=False)
        self.assertFalse(payload["ok"])
        self.assertEqual("failed", payload["status"])
        self.assertIn("MISSING_PLAYER_START", [i["code"] for i in payload["issues"]])

    def test_wrong_yaw_fails(self):
        payload, _md = self._run(yaw=0.0)
        self.assertFalse(payload["ok"])
        self.assertIn("PLAYER_START_ROTATION_MISMATCH", [i["code"] for i in payload["issues"]])

    def test_duplicate_player_start_fails(self):
        payload, _md = self._run(duplicate=True)
        self.assertFalse(payload["ok"])
        codes = [i["code"] for i in payload["issues"]]
        self.assertIn("DUPLICATE_PLAYER_START", codes)

    def test_smoke_exception_overwrites_old_passed_report(self):
        payload, _md = self._run()
        self.assertEqual("passed", payload["status"])
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(self.doc, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path, "LW_GEN")
            # 先写一份旧「通过」
            _ACTORS.actors = [actor_for_shape(self.doc["birdseye"]["shapes"][0], "LW_GEN"),
                              actor_for_player_start(self.doc, "LW_GEN")]
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
                self.mod.main()
                old = json.loads((Path(tmp) / "L01_冒烟报告.json").read_text(encoding="utf-8"))
                self.assertTrue(old["ok"])
                # 本次失败：配置文件坏掉
                config_path.write_text("{ broken", encoding="utf-8")
                with self.assertRaises(Exception):
                    self.mod.main()
            failed = json.loads((Path(tmp) / "L01_冒烟报告.json").read_text(encoding="utf-8"))
            md = (Path(tmp) / "L01_冒烟报告.md").read_text(encoding="utf-8")
            self.assertEqual("failed", failed["status"])
            self.assertFalse(failed["ok"])
            self.assertTrue(failed.get("error"))
            self.assertRegex(failed["batch"], r"^\d{8}-\d{6}$")
            self.assertIn("失败", md)
            self.assertNotIn("通过", md)

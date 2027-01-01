#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""TASK-061 批 3：光源单列（validate_ue / drift_ue）与只读汇总 light_report 的离机测试。"""

from __future__ import annotations

import importlib
import json
import math
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))


class Vec:
    def __init__(self, x=0.0, y=0.0, z=0.0):
        self.x, self.y, self.z = float(x), float(y), float(z)


class FakeActor:
    def __init__(self, label, tags, center_cm=(0, 0, 0), extent_cm=(50, 50, 50), folder=""):
        self.label = label
        self.tags = list(tags)
        self._center = Vec(*center_cm)
        self._extent = Vec(*extent_cm)
        self.folder = folder

    def get_actor_label(self):
        return self.label

    def get_folder_path(self):
        return self.folder

    def get_actor_bounds(self, only_colliding=False):
        return self._center, self._extent


class Hit:
    def __init__(self, actor, z, normal_z=1.0):
        self._props = {"actor": actor, "location": Vec(0, 0, z), "normal": Vec(0, 0, normal_z)}

    def get_editor_property(self, name):
        return self._props[name]


_STATE = {"actors": [], "handler": None, "last_ignore": None}


def _line_trace(world, start, end, *args):
    _STATE["last_ignore"] = args[2] if len(args) > 2 else None
    handler = _STATE["handler"]
    if handler is None:
        return (False, None)
    return handler(start, end)


def make_fake_unreal():
    module = types.ModuleType("unreal")
    module.Vector = Vec
    module.Name = str
    module.TraceTypeQuery = types.SimpleNamespace(TRACE_TYPE_QUERY1=0)
    module.SystemLibrary = types.SimpleNamespace(line_trace_single=_line_trace)
    module.Paths = types.SimpleNamespace(project_dir=lambda: "C:/FakeProject/")
    module.log = lambda message: None
    module.log_warning = lambda message: None
    module.log_error = lambda message: None

    class ActorSubsystem:
        def get_all_level_actors(self):
            return list(_STATE["actors"])

    class LevelSubsystem:
        def load_level(self, path):
            return True

    class UnrealEditorSubsystem:
        def get_editor_world(self):
            return object()

    module.EditorActorSubsystem = ActorSubsystem
    module.LevelEditorSubsystem = LevelSubsystem
    module.UnrealEditorSubsystem = UnrealEditorSubsystem
    module.EditorLevelLibrary = types.SimpleNamespace(get_all_level_actors=lambda: [])
    module.get_editor_subsystem = lambda cls: {
        ActorSubsystem: ActorSubsystem(),
        LevelSubsystem: LevelSubsystem(),
        UnrealEditorSubsystem: UnrealEditorSubsystem(),
    }.get(cls)
    return module


def load_module(name):
    sys.modules["unreal"] = make_fake_unreal()
    sys.modules.pop(name, None)
    return importlib.import_module(name)


def write_config(tmp, doc_path, baseline=None):
    cfg = {"levelJson": str(doc_path), "levelPath": "dummy", "tag": "LW_GEN"}
    path = Path(tmp) / "config.json"
    path.write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
    return path


def light_actors():
    return [
        FakeActor("LIGHT_M1", ["LW_GEN_LIGHT", "LW_BATCH_1"], (100, 100, 40), (20, 20, 40)),
        FakeActor("LIGHT_src_M1", ["LW_GEN_LIGHT", "LW_BATCH_1"], (121, 100, 374), (1, 1, 1)),
        FakeActor("LIGHT_col_M1", ["LW_GEN_LIGHT", "LW_BATCH_1"], (70, 100, 220), (16, 16, 180)),
    ]


class LightReportTest(unittest.TestCase):
    def setUp(self):
        self.mod = load_module("light_report")
        self.package = {
            "levelId": "LT", "packageHash": "abc",
            "lights": [
                {"id": "M1", "type": "street_lamp", "style": "default", "model": "builtin.light.street_lamp_a",
                 "mount": "ground", "blocks": True, "rot": 0, "mountHeightM": 0, "pos": [3, 2, 0.4],
                 "light": {"intensityCd": 60, "color": [255, 190, 95], "rangeM": 8.0}},
                {"id": "M2", "type": "wall_light", "style": "torch", "model": "builtin.light.wall_torch_a",
                 "mount": "wall", "blocks": False, "rot": 270, "mountHeightM": 2.2, "pos": [6, 9, 0.4],
                 "light": {"intensityCd": 45, "color": [255, 150, 70], "rangeM": 6.0}},
            ],
        }
        self.light_report = {
            "packageLights": 2, "generated": 2, "errors": [], "warnings": [], "packageHash": "abc",
            "lights": [
                {"id": "M1", "mount": "ground", "blocks": True, "ok": True,
                 "modelActor": {"label": "LIGHT_M1", "glowMaterial": "M_LightGlow_Warm"},
                 "pointLight": {"label": "LIGHT_src_M1", "locationCm": [300.0, 200.0, 374.0],
                                "readback": {"attenuation_radius": "800.0"}},
                 "collision": {"label": "LIGHT_col_M1"}},
                {"id": "M2", "mount": "wall", "blocks": False, "ok": True,
                 "modelActor": {"label": "LIGHT_M2", "glowMaterial": "M_LightGlow_Orange"},
                 "pointLight": {"label": "LIGHT_src_M2", "locationCm": [600.0, 0.0, 280.0],
                                "readback": {"attenuation_radius": "600.0"}},
                 "collision": None},
            ],
        }

    def test_counts_and_ranges(self):
        rep = self.mod.build_report(self.package, self.light_report)
        counts = rep["counts"]
        self.assertEqual(2, counts["packageLights"])
        self.assertEqual(2, counts["generated"])
        self.assertEqual(2, counts["models"])
        self.assertEqual(2, counts["pointLights"])
        self.assertEqual(1, counts["collisionBoxes"])
        self.assertEqual(5, counts["lightTaggedActors"])
        self.assertEqual([], rep["issues"])
        self.assertEqual(6.0, rep["rangeSummary"]["minM"])
        self.assertEqual(8.0, rep["rangeSummary"]["maxM"])
        by_id = {row["id"]: row for row in rep["lights"]}
        self.assertEqual(8.0, by_id["M1"]["rangeM"])
        self.assertEqual(8.0, by_id["M1"]["attenuationRadiusM"])
        self.assertTrue(by_id["M1"]["rangeMatchesEngine"])
        self.assertEqual([3.0, 2.0, 3.74], by_id["M1"]["pointLightLocationM"])

    def test_footprint_uses_circle_union_and_writes_algorithm(self):
        rep = self.mod.build_report(self.package, self.light_report)
        fp = rep["totalFootprint"]
        # 圆1 (3,2,r8): x[-5,11] y[-6,10]；圆2 (6,0,r6): x[0,12] y[-6,6] → 并集 bbox [-5,-6,12,10]
        self.assertEqual([-5.0, -6.0, 12.0, 10.0], fp["boundingBoxM"])
        single = math.pi * 64 + math.pi * 36
        # 两圆圆心距 3.6 m（强重叠）：并集明显小于两圆面积之和，但大于大圆面积 201 m²
        self.assertGreater(fp["unionAreaM2"], 0.6 * single)
        self.assertLess(fp["unionAreaM2"], single)
        self.assertGreater(fp["unionAreaM2"], math.pi * 64)
        self.assertIn("0.1 m", fp["algorithm"])
        self.assertAlmostEqual(single, fp["radiusSumAreaM2"], places=1)

    def test_circle_union_single_and_overlap(self):
        one = self.mod.circle_union_area([(0, 0, 1.0)], 0.1)
        self.assertTrue(2.95 <= one["unionAreaM2"] <= 3.3, one)
        two_same = self.mod.circle_union_area([(0, 0, 1.0), (0, 0, 1.0)], 0.1)
        self.assertEqual(one["unionAreaM2"], two_same["unionAreaM2"])
        self.assertEqual(0.0, self.mod.circle_union_area([], 0.1)["unionAreaM2"])

    def test_markdown_has_no_limit_or_fps(self):
        rep = self.mod.build_report(self.package, self.light_report)
        text = self.mod.render_markdown(rep)
        self.assertIn("照射范围", text)
        self.assertIn("总影响面", text)
        for banned in ("建议上限", "帧率", "fps", "FPS"):
            self.assertNotIn(banned, text)

    def test_mismatch_is_reported(self):
        broken = json.loads(json.dumps(self.light_report))
        broken["generated"] = 1
        broken["lights"][0]["pointLight"]["readback"]["attenuation_radius"] = "700.0"
        rep = self.mod.build_report(self.package, broken)
        codes = {i["code"] for i in rep["issues"]}
        self.assertIn("GENERATED_MISMATCH", codes)
        self.assertIn("RANGE_MISMATCH", codes)

    def test_verify_summary_wall_and_collision(self):
        verify = {
            "traceAvailable": True, "errors": [], "verified": 2, "passed": 2,
            "inventory": {"totalActors": 10},
            "collision": [{"name": "M1_ray", "pass": True}, {"name": "M2_wall", "pass": False}],
            "lights": [
                {"id": "M2", "mount": "wall", "model": "builtin.light.wall_torch_a",
                 "expectedLocationCm": [600, 900, 260],
                 "modelActor": {"bounds": {"min": [600, 900, 260]}, "wallFaceDeltaCm": 0.0, "wallPenetrationCm": 0.0},
                 "checks": {"wallMountHeight": True, "wallTouchesFace": True, "wallNoPenetration": True}},
            ],
        }
        rep = self.mod.build_report(self.package, self.light_report, verify=verify)
        self.assertEqual(2, rep["verify"]["noBlocking"]["total"])
        self.assertEqual(1, rep["verify"]["noBlocking"]["failed"])
        self.assertEqual(1, rep["verify"]["wallMount"]["passed"])
        self.assertEqual(260.0, rep["verify"]["wallMount"]["checks"][0]["bottomZcm"])


class ValidateLightColumnTest(unittest.TestCase):
    def setUp(self):
        _STATE.update({"actors": [], "handler": None, "last_ignore": None})
        self.mod = load_module("validate_ue")
        self.doc = {
            "meta": {"levelId": "L01", "version": 1},
            "budget": {"actorLimit": 1},
            "birdseye": {"shapes": [
                {"id": "S1", "areaId": "A1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
            ]},
        }

    def _run(self, actors, handler):
        _STATE["actors"] = list(actors)
        _STATE["handler"] = handler
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "L01_Level.json"
            doc_path.write_text(json.dumps(self.doc, ensure_ascii=False), encoding="utf-8")
            config_path = write_config(tmp, doc_path)
            with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
                self.mod.main()
            return (json.loads((Path(tmp) / "L01_几何校验报告.json").read_text(encoding="utf-8")),
                    (Path(tmp) / "L01_几何校验报告.md").read_text(encoding="utf-8"))

    def test_lights_not_counted_and_not_budgeted(self):
        floor = FakeActor("A1_floor_S1", ["LW_GEN_L0"], (500, 500, 20), (500, 500, 20))
        lights = light_actors()
        box = lights[2]

        def handler(start, end):
            ignore = _STATE["last_ignore"] or []
            if box not in ignore:
                return (True, Hit(box, 400.0))
            return (True, Hit(floor, 40.0))

        payload, md = self._run([floor] + lights, handler)
        self.assertTrue(payload["ok"], payload["issues"])
        self.assertEqual(1, payload["generatedActors"])
        self.assertNotIn("ACTOR_BUDGET", [i["code"] for i in payload["issues"]])
        self.assertEqual({"total": 3, "models": 1, "pointLights": 1, "collisionBoxes": 1}, payload["lights"])
        self.assertIn("光源：3 个（模型 1 / 点光源 1 / 碰撞盒 1", md)
        self.assertIn(box, _STATE["last_ignore"])

    def test_no_light_level_has_zero_lights_column(self):
        floor = FakeActor("A1_floor_S1", ["LW_GEN_L0"], (500, 500, 20), (500, 500, 20))
        payload, md = self._run([floor], lambda start, end: (True, Hit(floor, 40.0)))
        self.assertTrue(payload["ok"], payload["issues"])
        self.assertEqual(1, payload["generatedActors"])
        self.assertEqual({"total": 0, "models": 0, "pointLights": 0, "collisionBoxes": 0}, payload["lights"])
        self.assertIn("光源：0 个（模型 0 / 点光源 0 / 碰撞盒 0", md)
        self.assertNotIn("ACTOR_BUDGET", [i["code"] for i in payload["issues"]])


class DriftLightColumnTest(unittest.TestCase):
    def setUp(self):
        _STATE.update({"actors": [], "handler": None, "last_ignore": None})
        self.mod = load_module("drift_ue")
        self.doc = {
            "meta": {"levelId": "L01", "version": 1},
            "birdseye": {"shapes": [
                {"id": "S1", "areaId": "A1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
            ]},
        }

    def test_lights_not_added_not_hand(self):
        floor = FakeActor("A1_floor_S1", ["LW_GEN_L0"], (500, 500, 20), (500, 500, 20))
        hand = FakeActor("HandBlock", [], (0, 0, 50), (50, 50, 50))
        inventory = [self.mod.actor_record(a) for a in [floor, hand] + light_actors()]
        result = self.mod.diff_inventory(inventory, self.mod.baseline_index(self.doc), 5.0)
        self.assertEqual([], result["issues"])
        self.assertEqual(1, result["generatedCount"])
        self.assertEqual(["HandBlock"], [r["label"] for r in result["handPlaced"]])
        self.assertEqual(3, len(result["lights"]))
        summary = self.mod.light_summary(result["lights"])
        self.assertEqual({"total": 3, "models": 1, "pointLights": 1, "collisionBoxes": 1}, summary)

    def test_payload_and_markdown_have_light_column(self):
        floor = FakeActor("A1_floor_S1", ["LW_GEN_L0"], (500, 500, 20), (500, 500, 20))
        inventory = [self.mod.actor_record(a) for a in [floor] + light_actors()]
        payload = self.mod.build_payload(self.doc, inventory, self.doc, "baseline.json", 5.0,
                                         "/Game/L01", False)
        self.assertEqual(1, payload["generatedActors"])
        self.assertEqual({"total": 3, "models": 1, "pointLights": 1, "collisionBoxes": 1},
                         payload["lights"])
        self.assertEqual([], payload["issues"])
        self.assertEqual(0, payload["handPlacedCount"])
        md = self.mod.render_report(payload)
        self.assertIn("光源：3 个（模型 1 / 点光源 1 / 碰撞盒 1", md)
        old_payload = dict(payload)
        old_payload.pop("lights")
        self.assertIn("光源：0 个", self.mod.render_report(old_payload))


if __name__ == "__main__":
    unittest.main(verbosity=2)

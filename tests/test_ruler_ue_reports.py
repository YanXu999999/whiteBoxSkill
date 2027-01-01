#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P0-2：标尺生成 / 回读报告必须可信（离机，假 unreal 模块）。

- 中途失败 → 报告写「失败」+ 本次批次 + 原因；上一批旧的「通过」被覆盖。
- 回读：没有 actor / 缺文字 → 不通过；完整匹配 → 通过（实测列不代填由 ruler_spec 测试锁）。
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

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import ruler_spec  # noqa: E402

METRICS = {
    "capsuleRadius": 42.0, "capsuleHalfHeight": 96.0, "walkSpeed": 600.0, "runSpeed": 900.0,
    "jumpZ": 420.0, "gravity": -1960.0, "apexHangTime": 0.2, "maxStep": 45.0,
    "maxSlopeDeg": 44.0, "cameraArm": 300.0,
}


class Vec:
    def __init__(self, x=0.0, y=0.0, z=0.0):
        self.x, self.y, self.z = float(x), float(y), float(z)


class FakeActor:
    def __init__(self, label, tags, center=(0, 0, 0), extent=(10, 10, 10)):
        self.label = label
        self.tags = [str(tag) for tag in tags]
        self._center = Vec(*center)
        self._extent = Vec(*extent)

    def get_actor_label(self):
        return self.label

    def get_actor_bounds(self, only_colliding=False):
        return self._center, self._extent

    def get_component_by_class(self, cls):
        return None

    def get_actor_rotation(self):
        return types.SimpleNamespace(pitch=0.0, yaw=0.0, roll=0.0)


class _Subsystems:
    def __init__(self):
        self.actors = []
        self.loaded = []

    def level(self):
        return types.SimpleNamespace(load_level=lambda path: self.loaded.append(path) or True)

    def actor_subsystem(self):
        actors = self.actors
        return types.SimpleNamespace(get_all_level_actors=lambda: list(actors))


def make_fake_unreal(project_dir, subsystems):
    module = types.ModuleType("unreal")
    module.Vector = Vec
    module.Paths = types.SimpleNamespace(
        project_dir=lambda: str(project_dir) + "/",
        convert_relative_path_to_full=lambda p: str(p).rstrip("/"))
    module.LevelEditorSubsystem = "LevelEditorSubsystem"
    module.EditorActorSubsystem = "EditorActorSubsystem"
    module.LandscapeEditorSubsystem = "LandscapeEditorSubsystem"
    module.DirectionalLightComponent = "DirectionalLightComponent"
    module.SkyLightComponent = "SkyLightComponent"
    module.log = lambda *a, **k: None
    module.log_warning = lambda *a, **k: None
    module.log_error = lambda *a, **k: None

    def get_subsystem(cls):
        if cls == "LevelEditorSubsystem":
            return subsystems.level()
        if cls == "EditorActorSubsystem":
            return subsystems.actor_subsystem()
        return None

    module.get_editor_subsystem = get_subsystem
    return module


class ReportFixture(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="lw-ruler-report-")
        self.tmp = Path(self._tmp.name)
        self.project = self.tmp / "proj"
        (self.project / "BuildWhiteboxTool" / "标尺").mkdir(parents=True)
        (self.project / "design").mkdir()
        self.spec_path = self.project / "BuildWhiteboxTool" / "标尺" / "标尺_Ruler.json"
        spec = ruler_spec.build_spec(METRICS, layout_mode="exhibits", base_z=-0.01,
                                     pad_m=20.0, gap_m=4.0, order_mode="pairs")
        self.spec_path.write_text(json.dumps(spec, ensure_ascii=False, indent=2), encoding="utf-8")
        self.spec = spec
        config = {
            "projectDir": self.project.as_posix(),
            "levelPath": "/Game/Whitebox/L_WB_levelBoot",
            "rulerLevelPath": "/Game/Whitebox/标尺",
            "rulerSpec": "BuildWhiteboxTool/标尺/标尺_Ruler.json",
            "rulerTextMode": "texture",
            "naming": {"labelTemplate": "{id}", "folderTemplate": "WB/{area}/{kind}"},
            "tag": "LW_RULER",
            "blockoutRoot": "/BlockoutToolsPlugin/Blueprints",
        }
        self.config_path = self.project / "BuildWhiteboxTool" / "level-whitebox.config.json"
        self.config_path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
        self.subsystems = _Subsystems()

    def tearDown(self):
        sys.modules.pop("gen_ruler_level", None)
        sys.modules.pop("gen_ue_blockout", None)
        self._tmp.cleanup()

    def json_report(self):
        return json.loads((self.spec_path.parent / "标尺_校验报告.json").read_text(encoding="utf-8"))

    def build_report(self):
        return json.loads((self.spec_path.parent / "标尺_建造报告.json").read_text(encoding="utf-8"))


class GenRulerReportTest(ReportFixture):
    def load_generator(self, wb=None):
        sys.modules["unreal"] = make_fake_unreal(self.project, self.subsystems)
        if wb is not None:
            sys.modules["gen_ue_blockout"] = wb
        sys.modules.pop("gen_ruler_level", None)
        return importlib.import_module("gen_ruler_level")

    def _old_pass_report(self):
        old = {"status": "ok", "ok": True, "batch": "20000101-000000",
               "warnings": [], "errors": []}
        (self.spec_path.parent / "标尺_建造报告.json").write_text(
            json.dumps(old, ensure_ascii=False), encoding="utf-8")
        (self.spec_path.parent / "标尺_建造报告.md").write_text("旧的一批：通过", encoding="utf-8")

    def test_failure_after_cleanup_writes_failed_and_overwrites_old_pass(self):
        self._old_pass_report()

        def boom(config):
            raise RuntimeError("模拟引擎清理时出错")

        wb = types.ModuleType("gen_ue_blockout")
        wb.ensure_level = boom
        wb._warnings = []
        gen = self.load_generator(wb)
        with self.assertRaises(RuntimeError):
            gen.main()
        payload = self.build_report()
        self.assertEqual("failed", payload["status"])
        self.assertIs(False, payload["ok"])
        self.assertNotEqual("20000101-000000", payload["batch"])
        self.assertTrue(payload["errors"])
        self.assertTrue(any("模拟引擎清理时出错" in item for item in payload["errors"]))
        self.assertTrue(payload["startedAt"])
        md = (self.spec_path.parent / "标尺_建造报告.md").read_text(encoding="utf-8")
        self.assertIn("失败", md)
        self.assertIn(payload["batch"], md)
        self.assertNotIn("通过", md.split("\n")[2])

    def test_read_spec_failure_still_writes_failed(self):
        self._old_pass_report()
        self.spec_path.unlink()
        wb = types.ModuleType("gen_ue_blockout")
        wb._warnings = []
        gen = self.load_generator(wb)
        with self.assertRaises(Exception):
            gen.main()
        payload = self.build_report()
        self.assertEqual("failed", payload["status"])
        self.assertTrue(payload["errors"])

    def test_dry_run_is_not_reported_as_pass(self):
        wb = types.ModuleType("gen_ue_blockout")
        wb.place_shape = lambda *a, **k: (True, "")
        wb._warnings = []
        gen = self.load_generator(wb)
        os.environ["LW_DRY_RUN"] = "1"
        try:
            gen.main()
        finally:
            os.environ.pop("LW_DRY_RUN", None)
        payload = self.build_report()
        self.assertEqual("dry-run", payload["status"])
        self.assertIs(False, payload["ok"])
        md = (self.spec_path.parent / "标尺_建造报告.md").read_text(encoding="utf-8")
        self.assertIn("不算通过", md)


class RulerCheckReportTest(ReportFixture):
    def load_checker(self):
        sys.modules["unreal"] = make_fake_unreal(self.project, self.subsystems)
        sys.modules.pop("ruler_check", None)
        return importlib.import_module("ruler_check")

    def _old_pass_report(self):
        (self.spec_path.parent / "标尺_校验报告.json").write_text(
            json.dumps({"ok": True, "status": "ok", "issues": []}), encoding="utf-8")

    def _full_actor_set(self):
        actors = []
        for shape in self.spec["shapes"]:
            box = shape["aabb"]
            center = [(box[0] + box[1]) * 50.0, (box[2] + box[3]) * 50.0, (box[4] + box[5]) * 50.0]
            extent = [(box[1] - box[0]) * 50.0, (box[3] - box[2]) * 50.0, (box[5] - box[4]) * 50.0]
            actors.append(FakeActor(shape["id"], ["LW_RULER"], center, extent))
        for index, item in enumerate(self.spec["labels"], start=1):
            actors.append(FakeActor("%s_text_%03d" % (item["stationId"], index), ["LW_RULER"]))
        actors.append(FakeActor("RULER_playerstart_001", ["LW_RULER"]))
        actors.append(FakeActor("RULER_light_001", ["LW_RULER"]))
        actors.append(FakeActor("RULER_sky_001", ["LW_RULER"]))
        return actors

    def test_no_actors_writes_failed_not_old_pass(self):
        self._old_pass_report()
        self.subsystems.actors = []
        checker = self.load_checker()
        with self.assertRaises(RuntimeError):
            checker.main()
        payload = self.json_report()
        self.assertEqual("failed", payload["status"])
        self.assertIs(False, payload["ok"])
        self.assertTrue(payload["batch"])
        self.assertIn("NO_ACTORS", {issue["code"] for issue in payload["issues"]})
        md = (self.spec_path.parent / "标尺_校验报告.md").read_text(encoding="utf-8")
        self.assertIn("不通过", md)

    def test_missing_label_texture_is_detected(self):
        actors = self._full_actor_set()
        index = next(i for i, item in enumerate(self.spec["labels"], start=1)
                     if item["stationId"] == "R01")
        expected_label = "R01_text_%03d" % index
        actors = [a for a in actors if a.label != expected_label]
        # 再多放一个同测站前缀的假文字，使「只数总数」抓不到它：逐 label 核对要抓到。
        actors.append(FakeActor("R01_text_099", ["LW_RULER"]))
        self.subsystems.actors = actors
        checker = self.load_checker()
        with self.assertRaises(RuntimeError):
            checker.main()
        payload = self.json_report()
        self.assertIs(False, payload["ok"])
        missing = [issue for issue in payload["issues"] if issue["code"] == "TEXT_MISSING"]
        self.assertTrue(any(expected_label in issue["message"] for issue in missing))

    def test_complete_match_is_a_pass(self):
        self.subsystems.actors = self._full_actor_set()
        checker = self.load_checker()
        checker.main()
        payload = self.json_report()
        self.assertEqual("ok", payload["status"])
        self.assertIs(True, payload["ok"])
        self.assertEqual([], [i for i in payload["issues"] if i["level"] in ("P0", "P1")])
        md = (self.spec_path.parent / "标尺_校验报告.md").read_text(encoding="utf-8")
        self.assertIn("通过", md)
        self.assertIn("未实测", md)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P0-3：自带第三人称测试角色的安装（幂等 / 数值 / 配置）与 CDO 对账（假 unreal，只读）。"""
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

import test_character  # noqa: E402

DEFAULT = {
    "capsuleRadius": 42.0, "capsuleHalfHeight": 96.0, "walkSpeed": 600.0, "runSpeed": 900.0,
    "jumpZ": 420.0, "gravity": -1960.0, "apexHangTime": 0.2, "maxStep": 45.0,
    "maxSlopeDeg": 44.0, "cameraArm": 300.0,
}


class FakeProps:
    def __init__(self, **props):
        object.__setattr__(self, "_props", dict(props))
        object.__setattr__(self, "sets", [])

    def get_editor_property(self, name):
        if name in self._props:
            return self._props[name]
        raise KeyError(name)

    def set_editor_property(self, name, value):
        self.sets.append(name)
        self._props[name] = value


class Capsule(FakeProps):
    def get_scaled_capsule_radius(self):
        return self._props["capsule_radius"]

    def get_scaled_capsule_half_height(self):
        return self._props["capsule_radius"] * 2 + 12  # default = 96


class FakeClass:
    def __init__(self, cdo):
        self.cdo = cdo

    def get_default_object(self):
        return self.cdo


def make_character_cdo(jump_z=420.0, with_custom=True):
    capsule_props = {"capsule_radius": 42.0}
    capsule = FakeProps(**capsule_props)

    class FixedCapsule(Capsule):
        pass

    capsule = FixedCapsule(capsule_radius=42.0)
    capsule._props["half"] = 96.0

    # 直接用半高读数：重写方法
    capsule.get_scaled_capsule_half_height = lambda: 96.0
    move = FakeProps(max_walk_speed=600.0, jump_z_velocity=jump_z, gravity_scale=2.0,
                     max_step_height=45.0, walkable_floor_angle=44.0)
    boom = FakeProps(target_arm_length=300.0)
    props = {"capsule_component": capsule, "character_movement": move, "camera_boom": boom}
    if with_custom:
        props.update({"run_speed": 900.0, "apex_hang_time": 0.2})
    cdo = FakeProps(**props)
    return cdo


def make_fake_unreal(cdo):
    module = types.ModuleType("unreal")
    module.load_class = lambda outer, path: FakeClass(cdo)
    module.load_object = lambda outer, path: FakeClass(cdo)
    module.get_default_object = lambda klass: klass.cdo
    module.Paths = types.SimpleNamespace(project_dir=lambda: str(FAKE_PROJECT[0]) + "/",
                                         convert_relative_path_to_full=lambda p: str(p))
    module.log = lambda *a, **k: None
    module.log_error = lambda *a, **k: None
    return module


FAKE_PROJECT = [None]


class InstallTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="lw-char-")
        self.tmp = Path(self._tmp.name)
        self.project = self.tmp / "projectB"
        (self.project / "BuildWhiteboxTool").mkdir(parents=True)
        (self.project / "Config").mkdir()
        (self.project / "projectB.uproject").write_text(json.dumps({
            "FileVersion": 3, "EngineAssociation": "5.9", "Modules": [],
            "Plugins": [{"Name": "PythonScriptPlugin", "Enabled": True}],
        }), encoding="utf-8")
        (self.project / "BuildWhiteboxTool" / "level-whitebox.config.json").write_text(json.dumps({
            "projectDir": self.project.as_posix(), "engineRoot": "X",
            "rulerTextMode": "texture",
        }, ensure_ascii=False), encoding="utf-8")
        (self.project / "Config" / "DefaultInput.ini").write_text(
            "[/Script/Engine.InputSettings]\nDefaultPlayerInputClass=/Script/EnhancedInput.EnhancedPlayerInput\n"
            "DefaultInputComponentClass=/Script/EnhancedInput.EnhancedInputComponent\n", encoding="utf-8")
        (self.project / "Config" / "DefaultEngine.ini").write_text(
            "[/Script/EngineSettings.GameMapsSettings]\nGameDefaultMap=/Engine/Maps/Templates/OpenWorld\n",
            encoding="utf-8")
        self.engine = self.tmp / "UE_5.9"
        content = self.engine / "Templates" / "TemplateResources" / "Standard" / "Mannequin" / "Content"
        (content / "Character" / "Mesh").mkdir(parents=True)
        (content / "Character" / "Mesh" / "SK_Mannequin.uasset").write_bytes(b"mesh")

    def tearDown(self):
        self._tmp.cleanup()

    def test_metrics_header_uses_all_ten_metrics(self):
        header = test_character.metrics_header(DEFAULT)
        for macro, value in (("WB_TEST_CAPSULE_RADIUS", "42.0"), ("WB_TEST_CAPSULE_HALF_HEIGHT", "96.0"),
                             ("WB_TEST_WALK_SPEED", "600.0"), ("WB_TEST_RUN_SPEED", "900.0"),
                             ("WB_TEST_JUMP_Z", "420.0"), ("WB_TEST_GRAVITY", "-1960.0"),
                             ("WB_TEST_APEX_HANG_TIME", "0.2"), ("WB_TEST_MAX_STEP", "45.0"),
                             ("WB_TEST_MAX_SLOPE_DEG", "44.0"), ("WB_TEST_CAMERA_ARM", "300.0")):
            self.assertIn("#define %s %sf" % (macro, value), header)

    def test_install_writes_sources_config_and_is_idempotent(self):
        first = test_character.install_test_character(self.project, self.engine, build=False)
        module = first["module"]
        self.assertEqual("projectB", module)
        src = self.project / "Source" / module
        for name in ("projectB.Build.cs", "projectB.cpp", "WBTestCharacter.h", "WBTestCharacter.cpp",
                     "WBTestGameMode.h", "WBTestGameMode.cpp", "WBTestCharacterMetrics.h"):
            self.assertTrue((src / name).exists(), name)
        self.assertTrue((self.project / "Source" / "projectB.Target.cs").exists())
        self.assertTrue((self.project / "Source" / "projectBEditor.Target.cs").exists())
        self.assertTrue((self.project / "Content" / "Mannequin" / "Character" / "Mesh" / "SK_Mannequin.uasset").exists())

        uproject = json.loads((self.project / "projectB.uproject").read_text(encoding="utf-8"))
        self.assertEqual(["projectB"], [m["Name"] for m in uproject["Modules"]])
        self.assertIn({"Name": "PythonScriptPlugin", "Enabled": True}, uproject["Plugins"],
                      "不能丢掉已有插件")

        engine_ini = (self.project / "Config" / "DefaultEngine.ini").read_text(encoding="utf-8")
        self.assertEqual(1, engine_ini.count("GlobalDefaultGameMode=/Script/projectB.WBTestGameMode"))
        self.assertIn("GameDefaultMap=/Engine/Maps/Templates/OpenWorld", engine_ini)

        input_ini = (self.project / "Config" / "DefaultInput.ini").read_text(encoding="utf-8")
        self.assertIn("DefaultPlayerInputClass=/Script/Engine.PlayerInput", input_ini)
        self.assertNotIn("EnhancedInputComponent", input_ini)
        self.assertEqual(1, input_ini.count('ActionName="Sprint"'))
        self.assertEqual(1, input_ini.count('ActionName="Crouch"'))
        self.assertIn('AxisName="MoveForward"', input_ini)
        self.assertIn('Key=LeftShift', input_ini)

        config = json.loads((self.project / "BuildWhiteboxTool" / "level-whitebox.config.json").read_text(encoding="utf-8"))
        self.assertEqual("/Script/projectB.WBTestCharacter", config["testCharacterClass"])
        self.assertEqual("test", config["characterSource"])
        metrics_file = json.loads((self.project / "BuildWhiteboxTool" / "cdo-metrics.json").read_text(encoding="utf-8"))
        for key, value in DEFAULT.items():
            self.assertEqual(value, metrics_file["metrics"][key], key)

        snapshot = {p.relative_to(self.project).as_posix(): p.read_bytes()
                    for p in list((self.project / "Source").rglob("*")) + list((self.project / "Config").glob("*"))
                    if p.is_file()}
        test_character.install_test_character(self.project, self.engine, build=False)
        again = {p.relative_to(self.project).as_posix(): p.read_bytes()
                 for p in list((self.project / "Source").rglob("*")) + list((self.project / "Config").glob("*"))
                 if p.is_file()}
        self.assertEqual(snapshot, again, "重跑安装结果必须一样（幂等）")
        uproject2 = json.loads((self.project / "projectB.uproject").read_text(encoding="utf-8"))
        self.assertEqual(1, len(uproject2["Modules"]))
        input2 = (self.project / "Config" / "DefaultInput.ini").read_text(encoding="utf-8")
        self.assertEqual(1, input2.count('ActionName="Sprint"'))
        self.assertEqual(1, input2.count("; >>> level-whitebox 测试角色输入"))

    def test_install_with_metrics_file_uses_it(self):
        metrics_path = self.tmp / "m.json"
        m = dict(DEFAULT)
        m.update({"capsuleRadius": 50.0, "walkSpeed": 500.0, "runSpeed": 750.0, "jumpZ": 500.0,
                  "gravity": -1500.0, "apexHangTime": 0.1, "maxStep": 35.0, "maxSlopeDeg": 40.0,
                  "cameraArm": 250.0})
        metrics_path.write_text(json.dumps({"metrics": m}), encoding="utf-8")
        test_character.install_test_character(self.project, self.engine, str(metrics_path), build=False)
        header = (self.project / "Source" / "projectB" / "WBTestCharacterMetrics.h").read_text(encoding="utf-8")
        self.assertIn("#define WB_TEST_CAPSULE_RADIUS 50.0f", header)
        self.assertIn("#define WB_TEST_RUN_SPEED 750.0f", header)
        self.assertIn("#define WB_TEST_GRAVITY -1500.0f", header)
        self.assertIn("#define WB_TEST_CAMERA_ARM 250.0f", header)

    def test_module_name_is_a_valid_identifier_for_odd_project_names(self):
        for raw in ("D:/x/关卡 project", "D:/x/9proj", "D:/x/my-proj 2"):
            name = test_character.sanitize_module_name(Path(raw))
            self.assertRegex(name, r"^[A-Za-z][A-Za-z0-9_]*$", raw)
            self.assertNotIn("-", name)
            self.assertNotIn(" ", name)


class CharacterCheckTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="lw-char-check-")
        self.tmp = Path(self._tmp.name)
        self.project = self.tmp / "projectB"
        (self.project / "BuildWhiteboxTool").mkdir(parents=True)
        self.metrics_path = self.project / "BuildWhiteboxTool" / "cdo-metrics.json"
        self.metrics_path.write_text(json.dumps({"metrics": DEFAULT}), encoding="utf-8")
        self.config = self.project / "BuildWhiteboxTool" / "level-whitebox.config.json"
        self.config.write_text(json.dumps({
            "testCharacterClass": "/Script/projectB.WBTestCharacter",
            "characterMetrics": "BuildWhiteboxTool/cdo-metrics.json",
        }), encoding="utf-8")
        self.reports = self.tmp / "reports"
        FAKE_PROJECT[0] = self.project
        self.env = {
            "LW_CHARACTER_CLASS": "/Script/projectB.WBTestCharacter",
            "LW_CHARACTER_KIND": "test",
            "LW_CONFIG": str(self.config),
            "LW_METRICS_PATH": "BuildWhiteboxTool/cdo-metrics.json",
            "LW_CHARACTER_REPORT_DIR": str(self.reports),
        }

    def tearDown(self):
        sys.modules.pop("character_check", None)
        self._tmp.cleanup()

    def _load(self, cdo):
        sys.modules["unreal"] = make_fake_unreal(cdo)
        sys.modules.pop("character_check", None)
        return importlib.import_module("character_check")

    def _report(self):
        return json.loads((self.reports / "角色对账.json").read_text(encoding="utf-8"))

    def test_cdo_matches_metrics_all_ten_fields(self):
        cdo = make_character_cdo()
        checker = self._load(cdo)
        with mock.patch.dict(os.environ, self.env):
            checker.main()
        payload = self._report()
        self.assertIs(True, payload["ok"])
        self.assertEqual("ok", payload["status"])
        self.assertEqual(10, len(payload["fields"]))
        self.assertEqual([], [f["field"] for f in payload["fields"] if f["status"] != "ok"])
        self.assertEqual([], cdo.sets, "对账必须只读 CDO，不许改角色")
        md = (self.reports / "角色对账.md").read_text(encoding="utf-8")
        self.assertIn("通过", md)

    def test_mismatch_shows_field_and_delta_and_overwrites_old_pass(self):
        self.reports.mkdir(parents=True)
        (self.reports / "角色对账.json").write_text(json.dumps({"ok": True, "status": "ok"}), encoding="utf-8")
        cdo = make_character_cdo(jump_z=500.0)
        checker = self._load(cdo)
        with mock.patch.dict(os.environ, self.env):
            with self.assertRaises(RuntimeError):
                checker.main()
        payload = self._report()
        self.assertIs(False, payload["ok"])
        field = next(f for f in payload["fields"] if f["field"] == "jumpZ")
        self.assertEqual("mismatch", field["status"])
        self.assertEqual(420.0, field["expected"])
        self.assertEqual(500.0, field["actual"])
        self.assertEqual(80.0, field["delta"])
        self.assertEqual([], cdo.sets)
        self.assertTrue(payload.get("batch"))

    def test_user_blueprint_without_custom_fields_is_read_only_and_unreadable_not_pass(self):
        cdo = make_character_cdo(with_custom=False)
        checker = self._load(cdo)
        env = dict(self.env)
        env["LW_CHARACTER_CLASS"] = "/Game/Others/BP_MyHero.BP_MyHero_C"
        env["LW_CHARACTER_KIND"] = "custom"
        with mock.patch.dict(os.environ, env):
            with self.assertRaises(RuntimeError):
                checker.main()
        payload = self._report()
        self.assertIs(False, payload["ok"])
        self.assertEqual("custom", payload["kind"])
        statuses = {f["field"]: f["status"] for f in payload["fields"]}
        self.assertEqual("unreadable", statuses["runSpeed"])
        self.assertEqual("unreadable", statuses["apexHangTime"])
        self.assertEqual("ok", statuses["jumpZ"])
        self.assertEqual([], cdo.sets, "用户角色只读，不许写")

    def test_read_only_complete_user_blueprint_can_pass(self):
        cdo = make_character_cdo(with_custom=True)
        checker = self._load(cdo)
        env = dict(self.env)
        env["LW_CHARACTER_CLASS"] = "/Game/Others/BP_MyHero.BP_MyHero_C"
        env["LW_CHARACTER_KIND"] = "custom"
        with mock.patch.dict(os.environ, env):
            checker.main()
        payload = self._report()
        self.assertIs(True, payload["ok"])
        self.assertEqual("custom", payload["kind"])
        self.assertEqual([], cdo.sets)

    def test_missing_class_writes_failed_report(self):
        checker = self._load(make_character_cdo())
        checker.unreal.load_class = lambda outer, path: None
        checker.unreal.load_object = lambda outer, path: None
        with mock.patch.dict(os.environ, self.env):
            with self.assertRaises(RuntimeError):
                checker.main()
        payload = self._report()
        self.assertEqual("failed", payload["status"])
        self.assertIs(False, payload["ok"])
        self.assertIn("加载不了角色类", payload["error"])


if __name__ == "__main__":
    unittest.main()

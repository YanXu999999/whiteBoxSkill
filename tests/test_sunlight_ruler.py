#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""整关自然光（sunlight，2026-12-27）：标尺关（自然光唯一验收场）的离机测试（假 unreal）。

覆盖：
- gen_ruler_level：按 day / night 两套已验证参数布置太阳方位 / 高度、天光强度与颜色、曝光偏置；
  天光仍不遮蔽；不指定预设时与改前一字不变；缺参数 / 未选对预设时报错不启用；建造报告「自然光」栏；
- ruler_check：从引擎回读太阳方位 / 高度、天光强度 / 颜色 / 实时捕获、曝光偏置，指定预设时与
  已验证参数逐项比对（不一致出 P1 SUNLIGHT_MISMATCH）；校验报告带「自然光」回读；
- ruler_pipeline：--sunlight 把 LW_RULER_SUNLIGHT 传给生成 + 回读两个引擎步骤。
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

import sunlight_spec  # noqa: E402
import ruler_pipeline  # noqa: E402

DAY = {"sunAzimuthDeg": 135.0, "sunElevationDeg": 35.0, "skyIntensity": 1.2,
       "skyColor": [255, 240, 220], "exposureBias": 0.5, "ambientFloor": 0.08}
NIGHT = {"sunAzimuthDeg": 300.0, "sunElevationDeg": 12.0, "skyIntensity": 0.15,
         "skyColor": [90, 110, 160], "exposureBias": 1.75, "ambientFloor": 0.22}


def verified_doc():
    return {
        "schema": "level-whitebox/sunlight/1",
        "updatedAt": "2026-12-27T10:00:00",
        "day": dict(DAY),
        "night": dict(NIGHT),
        "acceptance": {"threshold": {}, "report": "BuildWhiteboxTool/标尺/自然光验收报告.md",
                       "date": "2026-12-27"},
    }


def write_verified(project_dir, doc=None):
    path = Path(sunlight_spec.sunlight_file(str(project_dir)))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc if doc is not None else verified_doc(), ensure_ascii=False),
                    encoding="utf-8")
    return path


# --------------------------------------------------------------------------
# 假 unreal
# --------------------------------------------------------------------------

class Vec:
    def __init__(self, x=0.0, y=0.0, z=0.0):
        self.x, self.y, self.z = float(x), float(y), float(z)


class Rot:
    def __init__(self, roll=0.0, pitch=0.0, yaw=0.0):
        self.roll, self.pitch, self.yaw = float(roll), float(pitch), float(yaw)


class Color:
    def __init__(self, r=0.0, g=0.0, b=0.0, a=1.0):
        self.r, self.g, self.b, self.a = r, g, b, a


class Name(str):
    pass


class FakeDirComp:
    def __init__(self, intensity=6.0):
        self.props = {"intensity": float(intensity), "mobility": "MOVABLE"}
        self.writes = []

    def set_editor_property(self, name, value):
        self.writes.append(name)
        self.props[name] = value

    def get_editor_property(self, name):
        return self.props.get(name)

    def set_mobility(self, value):
        self.props["mobility"] = value


class FakeSkyComp:
    def __init__(self, intensity=1.0, color=(255, 224, 190), real_time_capture=True):
        self.props = {"intensity": float(intensity),
                      "light_color": Color(color[0], color[1], color[2], 255),
                      "real_time_capture": bool(real_time_capture),
                      "mobility": "MOVABLE"}

    def set_editor_property(self, name, value):
        self.props[name] = value

    def get_editor_property(self, name):
        return self.props.get(name)

    def set_mobility(self, value):
        self.props["mobility"] = value


class FakeSettings:
    def __init__(self, bias=-1.5):
        self.props = {"auto_exposure_bias": float(bias), "override_auto_exposure_bias": True}

    def set_editor_property(self, name, value):
        self.props[name] = value

    def get_editor_property(self, name):
        return self.props.get(name)


class FakeActorBase:
    def __init__(self, location=None, rotation=None):
        self.location = location or Vec()
        self.rotation = rotation or Rot()
        self.tags = []
        self.label = ""
        self.folder = ""
        self.props = {}

    def get_actor_label(self):
        return self.label

    def set_actor_label(self, label):
        self.label = label

    def set_folder_path(self, path):
        self.folder = path

    def get_actor_location(self):
        return self.location

    def get_actor_rotation(self):
        return self.rotation

    def set_actor_rotation(self, rotation, teleport=True):
        self.rotation = rotation

    def get_editor_property(self, name):
        return self.props.get(name)

    def set_editor_property(self, name, value):
        self.props[name] = value


class FakeSun(FakeActorBase):
    def __init__(self, location=None, rotation=None):
        super().__init__(location, rotation)
        self.comp = FakeDirComp()

    def get_component_by_class(self, cls):
        return self.comp


class FakeSky(FakeActorBase):
    def __init__(self, location=None, rotation=None):
        super().__init__(location, rotation)
        self.comp = FakeSkyComp()

    def get_component_by_class(self, cls):
        return self.comp


class FakeAtmo(FakeActorBase):
    def get_component_by_class(self, cls):
        return None


class FakePP(FakeActorBase):
    def __init__(self, location=None, rotation=None):
        super().__init__(location, rotation)
        self.settings = FakeSettings()

    def get_component_by_class(self, cls):
        return None

    def get_editor_property(self, name):
        if name == "settings":
            return self.settings
        return super().get_editor_property(name)

    def set_editor_property(self, name, value):
        if name == "settings":
            self.settings = value
        super().set_editor_property(name, value)


class FakePlayerStart(FakeActorBase):
    pass


class FakeTextComp:
    def __init__(self):
        self.props = {}

    def get_editor_property(self, name):
        return self.props.get(name)

    def set_editor_property(self, name, value):
        self.props[name] = value


class FakeTextActor(FakeActorBase):
    def __init__(self, location=None, rotation=None):
        super().__init__(location, rotation)
        self.comp = FakeTextComp()

    def get_component_by_class(self, cls):
        return self.comp


class ActorSubsystem:
    def __init__(self):
        self.actors = []

    def spawn_actor_from_class(self, cls, location, rotation):
        actor = cls(location, rotation)
        self.actors.append(actor)
        return actor

    def get_all_level_actors(self):
        return list(self.actors)

    def destroy_actor(self, actor):
        if actor in self.actors:
            self.actors.remove(actor)
        return True


class _State:
    actors = ActorSubsystem()
    level_loaded = []


class LevelSubsystem:
    def load_level(self, path):
        _State.level_loaded.append(path)
        return True

    def save_current_level(self):
        return True


def make_fake_unreal(project_dir):
    module = types.ModuleType("unreal")
    module.Vector = Vec
    module.Rotator = Rot
    module.Color = Color
    module.LinearColor = Color
    module.Name = Name
    module.DirectionalLight = FakeSun
    module.SkyLight = FakeSky
    module.SkyAtmosphere = FakeAtmo
    module.PostProcessVolume = FakePP
    module.PlayerStart = FakePlayerStart
    module.TextRenderActor = FakeTextActor
    module.TextRenderComponent = FakeTextComp
    module.DirectionalLightComponent = FakeDirComp
    module.SkyLightComponent = FakeSkyComp
    module.ComponentMobility = types.SimpleNamespace(MOVABLE="MOVABLE")
    module.AutoExposureMethod = types.SimpleNamespace(
        AEM_HISTOGRAM="AEM_HISTOGRAM", AEM_BASIC="AEM_BASIC", AEM_MANUAL="AEM_MANUAL")
    module.HorizTextAligment = types.SimpleNamespace(EHTA_CENTER="EHTA_CENTER")
    module.VerticalTextAligment = types.SimpleNamespace(EVRTA_TEXT_CENTER="EVRTA_TEXT_CENTER")
    module.EditorActorSubsystem = ActorSubsystem
    module.LevelEditorSubsystem = LevelSubsystem
    module.EditorAssetLibrary = types.SimpleNamespace(
        does_directory_exist=lambda p: True, make_directory=lambda p: True,
        does_asset_exist=lambda p: True, load_blueprint_class=lambda p: None)
    module.Paths = types.SimpleNamespace(
        project_dir=lambda: str(project_dir) + "/",
        convert_relative_path_to_full=lambda p: str(p).rstrip("/"))
    module.log = lambda message: None
    module.log_warning = lambda message: None
    module.log_error = lambda message: None
    module.get_editor_subsystem = lambda cls: (
        _State.actors if cls is ActorSubsystem else
        LevelSubsystem() if cls is LevelSubsystem else None)
    return module


class RulerFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="lw-sunlight-ruler-")
        self.addCleanup(self.tmp.cleanup)
        self.project = Path(self.tmp.name) / "proj"
        self.project.mkdir()
        self.spec_dir = self.project / "BuildWhiteboxTool" / "标尺"
        self.spec_dir.mkdir(parents=True)
        self.spec_path = self.spec_dir / "标尺_Ruler.json"
        self.spec_path.write_text(json.dumps({
            "stations": [{"id": "R01", "name": "测试站"}],
            "shapes": [{"id": "R01_s01", "kind": "cube"}],
            "labels": [],
            "metrics": {"walkSpeed": 600.0},
        }, ensure_ascii=False), encoding="utf-8")
        config = {
            "projectDir": self.project.as_posix(),
            "levelPath": "/Game/Whitebox/L_WB_L01",
            "rulerLevelPath": "/Game/Whitebox/标尺",
            "rulerSpec": "BuildWhiteboxTool/标尺/标尺_Ruler.json",
            "rulerTextMode": "textrender",
            "naming": {"labelTemplate": "{id}", "folderTemplate": "WB/{folder}/{area}/{kind}"},
            "tag": "LW_RULER",
            "blockoutRoot": "/BlockoutToolsPlugin/Blueprints",
        }
        self.config = config
        self.config_path = self.project / "BuildWhiteboxTool" / "level-whitebox.config.json"
        self.config_path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
        self._env = {key: os.environ.get(key) for key in
                     ("LW_RULER_SUNLIGHT", "LW_RULER_SPEC", "LW_CONFIG", "LW_DRY_RUN")}
        for key in self._env:
            os.environ.pop(key, None)
        os.environ["LW_RULER_SPEC"] = str(self.spec_path)
        self._state = _State
        _State.actors = ActorSubsystem()
        _State.level_loaded = []

    def tearDown(self):
        for key, value in self._env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        for name in ("gen_ruler_level", "ruler_check", "gen_ue_blockout"):
            sys.modules.pop(name, None)

    def actors_by_label(self):
        return {actor.label: actor for actor in _State.actors.actors}

    def build_report(self):
        return json.loads((self.spec_dir / "标尺_建造报告.json").read_text(encoding="utf-8"))

    def check_report(self):
        return json.loads((self.spec_dir / "标尺_校验报告.json").read_text(encoding="utf-8"))


class RulerGenerationTest(RulerFixture):
    def load_generator(self):
        sys.modules["unreal"] = make_fake_unreal(self.project)
        sys.modules.pop("gen_ue_blockout", None)
        sys.modules.pop("gen_ruler_level", None)
        gen = importlib.import_module("gen_ruler_level")
        # 几何 / 关卡开关不属于本测试范围：只保留真实 wb.spawn / set_label / set_folder / set_tag
        gen.wb.place_shape = lambda *a, **k: (True, "")
        gen.wb.ensure_level = lambda config: "/Game/Whitebox/标尺"
        gen.wb.clear_generated = lambda config: 0
        gen.wb.save_level = lambda: True
        gen._warnings.clear()
        gen._errors.clear()
        return gen

    def test_preset_unset_keeps_current_default_lighting(self):
        gen = self.load_generator()
        info = gen.resolve_ruler_sunlight(self.config)
        self.assertFalse(info["enabled"])
        self.assertIsNone(info["error"])
        gen.main()
        by_label = self.actors_by_label()
        self.assertIn("RULER_sun_001", by_label)
        self.assertIn("RULER_skylight_001", by_label)
        self.assertIn("RULER_skyatmo_001", by_label)
        self.assertNotIn("RULER_postprocess_001", by_label, "未指定预设不补曝光后处理")
        sun = by_label["RULER_sun_001"]
        self.assertAlmostEqual(-45.0, sun.rotation.pitch)
        self.assertAlmostEqual(25.0, sun.rotation.yaw)
        self.assertNotIn("intensity", sun.comp.writes, "未指定预设不写方向光 intensity")
        sky = by_label["RULER_skylight_001"]
        self.assertAlmostEqual(1.0, sky.comp.get_editor_property("intensity"))
        self.assertIs(True, sky.comp.get_editor_property("real_time_capture"))
        # uniform / 未启用：不写天光下半球纯色开关 / 底色（与改前一字不变）
        self.assertNotIn("lower_hemisphere_is_black", sky.comp.props)
        self.assertNotIn("lower_hemisphere_color", sky.comp.props)
        report = self.build_report()
        self.assertEqual("ok", report["status"])
        self.assertFalse(report["sunlight"]["enabled"])
        self.assertEqual("uniform", report["sunlight"]["mode"])

    def test_day_and_night_generate_with_verified_params(self):
        write_verified(self.project)
        for preset, params in (("day", DAY), ("night", NIGHT)):
            _State.actors = ActorSubsystem()
            os.environ["LW_RULER_SUNLIGHT"] = preset
            gen = self.load_generator()
            gen.main()
            report = self.build_report()
            self.assertEqual("ok", report["status"], report.get("errors"))
            block = report["sunlight"]
            self.assertEqual("natural", block["mode"])
            self.assertEqual(preset, block["preset"])
            self.assertTrue(block["enabled"])
            self.assertIn("自然光.json/" + preset, block["source"])
            by_label = self.actors_by_label()
            sun = by_label["RULER_sun_001"]
            pitch, yaw = sunlight_spec.sun_rotation(params)
            self.assertAlmostEqual(pitch, sun.rotation.pitch, msg=preset + " 太阳高度")
            self.assertAlmostEqual(yaw, sun.rotation.yaw, msg=preset + " 太阳方位")
            expected_sky = max(params["skyIntensity"], params["ambientFloor"])
            sky = by_label["RULER_skylight_001"]
            self.assertAlmostEqual(expected_sky, sky.comp.get_editor_property("intensity"))
            color = sky.comp.get_editor_property("light_color")
            self.assertEqual(tuple(params["skyColor"]) + (255,),
                             (color.r, color.g, color.b, color.a))
            # 天光不遮蔽：仍 Movable + 实时捕获
            self.assertEqual("MOVABLE", sky.comp.get_editor_property("mobility"))
            self.assertIs(True, sky.comp.get_editor_property("real_time_capture"))
            # 天光下半球纯色开关照写（这组 fixture 无 floorLight → 缺省 0 = 底色纯黑，现行行为）
            self.assertIs(True, sky.comp.get_editor_property("lower_hemisphere_is_black"))
            low = sky.comp.get_editor_property("lower_hemisphere_color")
            self.assertEqual((0.0, 0.0, 0.0, 1.0), (low.r, low.g, low.b, low.a))
            self.assertIs(True, block["readback"]["skyLowerHemisphereIsBlack"])
            self.assertEqual([0.0, 0.0, 0.0], block["readback"]["skyLowerHemisphereColor"])
            self.assertAlmostEqual(0.0, block["readback"]["floorLight"])
            pp = by_label["RULER_postprocess_001"]
            self.assertIs(True, pp.props["unbound"])
            self.assertAlmostEqual(params["exposureBias"],
                                   pp.settings.get_editor_property("auto_exposure_bias"))
            # 固定曝光：关掉自动曝光（AEM_Manual + 物理相机曝光关），bias 叠在固定基准上
            self.assertIs(True, pp.settings.get_editor_property("override_auto_exposure_method"))
            self.assertEqual("AEM_MANUAL",
                             pp.settings.get_editor_property("auto_exposure_method"))
            self.assertIs(True, pp.settings.get_editor_property(
                "override_auto_exposure_apply_physical_camera_exposure"))
            self.assertIs(False, pp.settings.get_editor_property(
                "auto_exposure_apply_physical_camera_exposure"))
            # 报告回读
            readback = block["readback"]
            self.assertAlmostEqual(params["sunAzimuthDeg"], readback["sunAzimuthDeg"], places=1)
            self.assertAlmostEqual(params["sunElevationDeg"], readback["sunElevationDeg"], places=1)
            self.assertAlmostEqual(expected_sky, readback["skyIntensity"], places=3)
            self.assertEqual(params["skyColor"], readback["skyColor"])
            self.assertAlmostEqual(params["exposureBias"], readback["exposureBias"], places=3)
            self.assertEqual("AEM_MANUAL", readback["exposureMethod"])
            self.assertIs(True, readback["exposureFixed"])
            self.assertIs(False, readback["exposureApplyPhysicalCameraExposure"])
            self.assertAlmostEqual(params["ambientFloor"], readback["ambientFloor"])
            md = (self.spec_dir / "标尺_建造报告.md").read_text(encoding="utf-8")
            self.assertIn("## 自然光", md)
            self.assertIn("引擎回读", md)
            self.assertIn("固定曝光", md)
            self.assertIn("AEM_MANUAL", md)
            # 标尺演员都带 LW_RULER tag（幂等清理靠它）
            for label in ("RULER_sun_001", "RULER_skylight_001", "RULER_postprocess_001"):
                self.assertIn("LW_RULER", [str(t) for t in by_label[label].tags], label)

    def test_day_and_night_generate_lower_hemisphere_floor_light(self):
        write_verified(self.project, verified_doc() | {
            "day": dict(DAY, skyColor=[126, 152, 204], floorLight=1.5),
            "night": dict(NIGHT, skyColor=[126, 152, 204], floorLight=1.5),
        })
        for preset, base_params in (("day", DAY), ("night", NIGHT)):
            _State.actors = ActorSubsystem()
            os.environ["LW_RULER_SUNLIGHT"] = preset
            gen = self.load_generator()
            gen.main()
            report = self.build_report()
            self.assertEqual("ok", report["status"], report.get("errors"))
            sky = self.actors_by_label()["RULER_skylight_001"]
            self.assertIs(True, sky.comp.get_editor_property("lower_hemisphere_is_black"), preset)
            low = sky.comp.get_editor_property("lower_hemisphere_color")
            params = dict(base_params, skyColor=[126, 152, 204], floorLight=1.5)
            expected = sunlight_spec.floor_light_color(params)
            for actual, want in zip((low.r, low.g, low.b), expected):
                self.assertAlmostEqual(want, actual, places=6, msg=preset)
            self.assertAlmostEqual(1.0, low.a)
            # 手算对照：skyColor [126,152,204] 线性约 (0.2086, 0.314, 0.6038) × 1.5
            self.assertAlmostEqual(0.313, low.r, places=3, msg=preset)
            self.assertAlmostEqual(0.471, low.g, places=3, msg=preset)
            self.assertAlmostEqual(0.9057, low.b, places=3, msg=preset)
            readback = report["sunlight"]["readback"]
            self.assertIs(True, readback["skyLowerHemisphereIsBlack"])
            self.assertEqual([round(v, 4) for v in expected], readback["skyLowerHemisphereColor"])
            self.assertAlmostEqual(1.5, readback["floorLight"], places=2)
            md = (self.spec_dir / "标尺_建造报告.md").read_text(encoding="utf-8")
            self.assertIn("天光底色回读", md)
            self.assertIn("floorLight", md)

    def test_day_and_night_write_sun_intensity_only_when_param_present(self):
        write_verified(self.project, verified_doc() | {"night": dict(NIGHT, sunIntensity=4)})
        for preset in ("day", "night"):
            _State.actors = ActorSubsystem()
            os.environ["LW_RULER_SUNLIGHT"] = preset
            gen = self.load_generator()
            gen.main()
            report = self.build_report()
            self.assertEqual("ok", report["status"], report.get("errors"))
            sun = self.actors_by_label()["RULER_sun_001"]
            md = (self.spec_dir / "标尺_建造报告.md").read_text(encoding="utf-8")
            if preset == "night":
                self.assertIn("intensity", sun.comp.writes, "参数写了 sunIntensity 才写方向光 intensity")
                self.assertAlmostEqual(4.0, sun.comp.get_editor_property("intensity"))
                self.assertAlmostEqual(4.0, report["sunlight"]["readback"]["sunIntensity"])
                self.assertIn("由参数指定 sunIntensity=4", md)
            else:
                self.assertNotIn("intensity", sun.comp.writes, "缺省不写方向光 intensity（保持引擎默认）")
                self.assertAlmostEqual(6.0, sun.comp.get_editor_property("intensity"))
                self.assertIn("引擎默认，参数未写 sunIntensity", md)

    def test_day_and_night_write_sun_color_only_when_param_present(self):
        write_verified(self.project, verified_doc() | {
            "night": dict(NIGHT, sunColor=[150, 180, 255])})
        for preset in ("day", "night"):
            _State.actors = ActorSubsystem()
            os.environ["LW_RULER_SUNLIGHT"] = preset
            gen = self.load_generator()
            gen.main()
            report = self.build_report()
            self.assertEqual("ok", report["status"], report.get("errors"))
            sun = self.actors_by_label()["RULER_sun_001"]
            md = (self.spec_dir / "标尺_建造报告.md").read_text(encoding="utf-8")
            self.assertIn("太阳方向光颜色回读", md)
            if preset == "night":
                self.assertIn("light_color", sun.comp.writes, "参数写了 sunColor 才写方向光 light_color")
                color = sun.comp.get_editor_property("light_color")
                self.assertEqual((150, 180, 255, 255), (color.r, color.g, color.b, color.a))
                self.assertEqual([150, 180, 255], report["sunlight"]["readback"]["sunColor"])
                self.assertIn("由参数指定 sunColor=[150, 180, 255]", md)
            else:
                self.assertNotIn("light_color", sun.comp.writes, "缺省不写方向光 light_color（保持引擎默认白）")
                self.assertIsNone(report["sunlight"]["readback"]["sunColor"])
                self.assertIn("引擎默认，参数未写 sunColor", md)

    def test_missing_verified_file_fails_loudly(self):
        os.environ["LW_RULER_SUNLIGHT"] = "night"
        gen = self.load_generator()
        with self.assertRaises(RuntimeError) as ctx:
            gen.main()
        self.assertIn("自然光", str(ctx.exception))
        self.assertIn("自然光.json", str(ctx.exception))
        report = self.build_report()
        self.assertEqual("failed", report["status"])
        self.assertTrue(report["errors"])
        self.assertFalse(any(a.label == "RULER_sun_001" for a in _State.actors.actors),
                         "数据错时不启用自然光，也不部分建灯")

    def test_unknown_preset_fails_loudly(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "dusk"
        gen = self.load_generator()
        info = gen.resolve_ruler_sunlight(self.config)
        self.assertFalse(info["enabled"])
        self.assertIn("dusk", info["error"])
        with self.assertRaises(RuntimeError):
            gen.main()

    def test_config_preset_used_when_env_unset(self):
        write_verified(self.project)
        config = dict(self.config, rulerSunlight="night")
        gen = self.load_generator()
        info = gen.resolve_ruler_sunlight(config)
        self.assertTrue(info["enabled"])
        self.assertEqual("night", info["preset"])
        self.assertEqual(NIGHT, info["params"])


class RulerCheckSunlightTest(RulerFixture):
    def load_checker(self):
        sys.modules["unreal"] = make_fake_unreal(self.project)
        sys.modules.pop("ruler_check", None)
        return importlib.import_module("ruler_check")

    def _sun(self, params, azimuth=None, elevation=None):
        actor = FakeSun()
        actor.label = "RULER_sun_001"
        actor.tags = [Name("LW_RULER")]
        pitch, yaw = sunlight_spec.sun_rotation(dict(params, **{
            k: v for k, v in (("sunAzimuthDeg", azimuth), ("sunElevationDeg", elevation))
            if v is not None}))
        actor.rotation = Rot(0.0, pitch, yaw)
        return actor

    def _sky(self, params):
        actor = FakeSky()
        actor.label = "RULER_skylight_001"
        actor.tags = [Name("LW_RULER")]
        actor.comp = FakeSkyComp(intensity=sunlight_spec.effective_sky_intensity(params),
                                 color=tuple(params["skyColor"]), real_time_capture=True)
        color = sunlight_spec.floor_light_color(params)
        actor.comp.props["lower_hemisphere_is_black"] = True
        actor.comp.props["lower_hemisphere_color"] = Color(color[0], color[1], color[2], 1.0)
        return actor

    def _pp(self, params, method="AEM_MANUAL", physical=False):
        actor = FakePP()
        actor.label = "RULER_postprocess_001"
        actor.tags = [Name("LW_RULER")]
        actor.settings = FakeSettings(params["exposureBias"])
        actor.settings.set_editor_property("override_auto_exposure_method", True)
        actor.settings.set_editor_property("auto_exposure_method", method)
        actor.settings.set_editor_property("override_auto_exposure_apply_physical_camera_exposure", True)
        actor.settings.set_editor_property("auto_exposure_apply_physical_camera_exposure", physical)
        return actor

    def _by_label(self, *actors):
        out = {}
        for actor in actors:
            out.setdefault(actor.label, []).append(actor)
        return out

    def test_readback_reports_engine_values_and_matches(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        by_label = self._by_label(self._sun(DAY), self._sky(DAY), self._pp(DAY))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertEqual([], issues)
        self.assertTrue(block["enabled"])
        self.assertEqual("day", block["preset"])
        self.assertIs(True, block["matches"])
        readback = block["readback"]
        self.assertAlmostEqual(DAY["sunAzimuthDeg"], readback["sunAzimuthDeg"], places=1)
        self.assertAlmostEqual(DAY["sunElevationDeg"], readback["sunElevationDeg"], places=1)
        self.assertAlmostEqual(DAY["skyIntensity"], readback["skyIntensity"], places=3)
        self.assertEqual(DAY["skyColor"], readback["skyColor"])
        self.assertAlmostEqual(DAY["exposureBias"], readback["exposureBias"], places=3)
        self.assertIs(True, readback["skyRealTimeCapture"])
        self.assertEqual("AEM_MANUAL", readback["exposureMethod"])
        self.assertIs(True, readback["exposureFixed"])
        self.assertIs(False, readback["exposureApplyPhysicalCameraExposure"])
        self.assertAlmostEqual(DAY["ambientFloor"], readback["ambientFloor"])
        self.assertIs(True, readback["skyLowerHemisphereIsBlack"])
        self.assertEqual([0.0, 0.0, 0.0], readback["skyLowerHemisphereColor"])
        self.assertAlmostEqual(0.0, readback["floorLight"])
        self.assertEqual(DAY, block["expected"])
        md = "\n".join(sunlight_spec.md_lines(block))
        self.assertIn("固定曝光", md)
        self.assertIn("天光底色回读", md)
        self.assertIn("期望底色", md)

    def test_night_floor_readback_matches_ambient_floor(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "night"
        checker = self.load_checker()
        by_label = self._by_label(self._sun(NIGHT), self._sky(NIGHT), self._pp(NIGHT))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertEqual([], issues)
        self.assertIs(True, block["matches"])
        self.assertAlmostEqual(NIGHT["ambientFloor"], block["readback"]["skyIntensity"], places=3,
                               msg="night 天光回读 = max(0.15, 0.22) = 0.22（环境光下限托底）")
        self.assertAlmostEqual(0.22, block["ambientFloor"], places=3)

    def test_floor_light_mismatch_raises_p1(self):
        write_verified(self.project, verified_doc() | {
            "day": dict(DAY, skyColor=[126, 152, 204], floorLight=1.5),
        })
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        params = dict(DAY, skyColor=[126, 152, 204], floorLight=1.5)
        sky = self._sky(params)
        # 下半球底色没写（纯黑）→ 底色与 floorLight 倍数都对不上
        sky.comp.props["lower_hemisphere_color"] = Color(0.0, 0.0, 0.0, 1.0)
        by_label = self._by_label(self._sun(params), sky, self._pp(params))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertIs(False, block["matches"])
        self.assertTrue(issues)
        self.assertTrue(all(issue["code"] == "SUNLIGHT_MISMATCH" and issue["level"] == "P1"
                            for issue in issues))
        joined = "；".join(issue["message"] for issue in issues)
        self.assertIn("底色", joined)
        self.assertIn("floorLight", joined)
        self.assertAlmostEqual(0.0, block["readback"]["floorLight"])

    def test_lower_hemisphere_not_black_raises_p1(self):
        write_verified(self.project, verified_doc() | {
            "day": dict(DAY, skyColor=[126, 152, 204], floorLight=1.5),
        })
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        params = dict(DAY, skyColor=[126, 152, 204], floorLight=1.5)
        sky = self._sky(params)
        sky.comp.props["lower_hemisphere_is_black"] = False
        by_label = self._by_label(self._sun(params), sky, self._pp(params))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertIs(False, block["matches"])
        self.assertEqual(["SUNLIGHT_MISMATCH"], [issue["code"] for issue in issues])
        self.assertEqual("P1", issues[0]["level"])
        self.assertIn("lower_hemisphere_is_black", issues[0]["message"])
        self.assertIn("不是 True", issues[0]["message"])

    def test_sun_intensity_compared_only_when_param_present(self):
        # 参数写了 sunIntensity：回读方向光强度必须对上（一致放行，不一致 P1 SUNLIGHT_MISMATCH）
        write_verified(self.project, verified_doc() | {"day": dict(DAY, sunIntensity=4)})
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        params = dict(DAY, sunIntensity=4)
        sun = self._sun(params)
        sun.comp.props["intensity"] = 4.0
        block, issues = checker.read_sunlight(
            self._by_label(sun, self._sky(params), self._pp(params)), self.config)
        self.assertEqual([], issues)
        self.assertIs(True, block["matches"])
        self.assertAlmostEqual(4.0, block["readback"]["sunIntensity"])
        sun = self._sun(params)
        sun.comp.props["intensity"] = 6.0
        block, issues = checker.read_sunlight(
            self._by_label(sun, self._sky(params), self._pp(params)), self.config)
        self.assertIs(False, block["matches"])
        self.assertEqual(["SUNLIGHT_MISMATCH"], [issue["code"] for issue in issues])
        self.assertEqual("P1", issues[0]["level"])
        self.assertIn("太阳方向光强度", issues[0]["message"])
        # 参数没写 sunIntensity：回读多少都不比对、不报错（缺省 = 保持引擎默认）
        write_verified(self.project)
        sun = self._sun(DAY)
        sun.comp.props["intensity"] = 10.0
        block, issues = checker.read_sunlight(
            self._by_label(sun, self._sky(DAY), self._pp(DAY)), self.config)
        self.assertEqual([], issues)
        self.assertIs(True, block["matches"])
        self.assertAlmostEqual(10.0, block["readback"]["sunIntensity"])

    def test_sun_color_compared_only_when_param_present(self):
        # 参数写了 sunColor：回读方向光 light_color 必须逐通道对上（一致放行，不一致 P1 SUNLIGHT_MISMATCH）
        write_verified(self.project, verified_doc() | {
            "day": dict(DAY, sunColor=[150, 180, 255])})
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        params = dict(DAY, sunColor=[150, 180, 255])
        sun = self._sun(params)
        sun.comp.props["light_color"] = Color(150, 180, 255, 255)
        block, issues = checker.read_sunlight(
            self._by_label(sun, self._sky(params), self._pp(params)), self.config)
        self.assertEqual([], issues)
        self.assertIs(True, block["matches"])
        self.assertEqual([150, 180, 255], block["readback"]["sunColor"])
        sun = self._sun(params)
        sun.comp.props["light_color"] = Color(255, 255, 255, 255)
        block, issues = checker.read_sunlight(
            self._by_label(sun, self._sky(params), self._pp(params)), self.config)
        self.assertIs(False, block["matches"])
        self.assertEqual(["SUNLIGHT_MISMATCH"], [issue["code"] for issue in issues])
        self.assertEqual("P1", issues[0]["level"])
        self.assertIn("太阳方向光颜色", issues[0]["message"])
        # 参数写了但方向光 light_color 读不到 → 报错
        sun = self._sun(params)
        sun.comp.props.pop("light_color", None)
        block, issues = checker.read_sunlight(
            self._by_label(sun, self._sky(params), self._pp(params)), self.config)
        self.assertIs(False, block["matches"])
        self.assertIn("回读不到太阳方向光颜色", "；".join(issue["message"] for issue in issues))
        # 参数没写 sunColor：回读颜色多少都不比对、不报错（缺省 = 保持引擎默认白）
        write_verified(self.project)
        sun = self._sun(DAY)
        sun.comp.props["light_color"] = Color(255, 255, 255, 255)
        block, issues = checker.read_sunlight(
            self._by_label(sun, self._sky(DAY), self._pp(DAY)), self.config)
        self.assertEqual([], issues)
        self.assertIs(True, block["matches"])
        self.assertEqual([255, 255, 255], block["readback"]["sunColor"])

    def test_sun_mismatch_raises_p1(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        wrong = self._sun(DAY, azimuth=10.0)
        by_label = self._by_label(wrong, self._sky(DAY), self._pp(DAY))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertIs(False, block["matches"])
        codes = [issue["code"] for issue in issues]
        self.assertIn("SUNLIGHT_MISMATCH", codes)
        self.assertTrue(all(issue["level"] == "P1" for issue in issues))
        self.assertTrue(any("太阳方位" in issue["message"] for issue in issues))

    def test_auto_exposure_method_raises_p1_mismatch(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        by_label = self._by_label(
            self._sun(DAY), self._sky(DAY), self._pp(DAY, method="AEM_HISTOGRAM"))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertIs(False, block["matches"])
        self.assertEqual(["SUNLIGHT_MISMATCH"], [issue["code"] for issue in issues])
        self.assertEqual("P1", issues[0]["level"], "曝光方式不是固定曝光须与 SUNLIGHT_MISMATCH 同级 P1")
        self.assertIn("曝光方式", issues[0]["message"])
        self.assertIn("AEM_HISTOGRAM", issues[0]["message"])
        self.assertIs(False, block["readback"]["exposureFixed"])
        self.assertEqual("AEM_HISTOGRAM", block["readback"]["exposureMethod"])

    def test_physical_camera_exposure_on_raises_p1_mismatch(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        by_label = self._by_label(self._sun(DAY), self._sky(DAY), self._pp(DAY, physical=True))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertIs(False, block["matches"])
        self.assertEqual(["SUNLIGHT_MISMATCH"], [issue["code"] for issue in issues])
        self.assertIn("物理相机曝光", issues[0]["message"])

    def test_sky_occluded_and_missing_exposure_are_reported(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        sky = self._sky(DAY)
        sky.comp.props["real_time_capture"] = False
        by_label = self._by_label(self._sun(DAY), sky)
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertIs(False, block["matches"])
        joined = "；".join(issue["message"] for issue in issues)
        self.assertIn("real_time_capture", joined)
        self.assertIn("曝光偏置", joined)

    def test_unset_preset_reports_readback_without_issues(self):
        checker = self.load_checker()
        by_label = self._by_label(self._sun(DAY), self._sky(DAY), self._pp(DAY))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertEqual([], issues)
        self.assertEqual("uniform", block["mode"])
        self.assertFalse(block["enabled"])
        self.assertIsNone(block["matches"])
        self.assertAlmostEqual(135.0, block["readback"]["sunAzimuthDeg"], places=1)

    def test_preset_without_verified_file_is_p1_source_issue(self):
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        checker = self.load_checker()
        by_label = self._by_label(self._sun(DAY), self._sky(DAY), self._pp(DAY))
        block, issues = checker.read_sunlight(by_label, self.config)
        self.assertEqual(["SUNLIGHT_SOURCE"], [issue["code"] for issue in issues])
        self.assertFalse(block["enabled"])

    def test_main_payload_carries_sunlight_readback(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        _State.actors.actors = [self._sun(DAY), self._sky(DAY), self._pp(DAY)]
        checker = self.load_checker()
        with self.assertRaises(RuntimeError):
            checker.main()  # 缺十站构件 → 校验不通过，但报告仍要带自然光回读
        payload = self.check_report()
        block = payload["sunlight"]
        self.assertEqual("day", block["preset"])
        self.assertIs(True, block["matches"])
        self.assertAlmostEqual(135.0, block["readback"]["sunAzimuthDeg"], places=1)
        self.assertAlmostEqual(35.0, block["readback"]["sunElevationDeg"], places=1)
        self.assertAlmostEqual(0.5, block["readback"]["exposureBias"], places=3)
        md = (self.spec_dir / "标尺_校验报告.md").read_text(encoding="utf-8")
        self.assertIn("## 自然光", md)
        self.assertIn("回读与期望：一致", md)

    def test_main_reports_mismatch_as_p1(self):
        write_verified(self.project)
        os.environ["LW_RULER_SUNLIGHT"] = "day"
        _State.actors.actors = [self._sun(DAY, elevation=5.0), self._sky(DAY), self._pp(DAY)]
        checker = self.load_checker()
        with self.assertRaises(RuntimeError):
            checker.main()
        payload = self.check_report()
        codes = [issue["code"] for issue in payload["issues"]]
        self.assertIn("SUNLIGHT_MISMATCH", codes)
        self.assertIs(False, payload["sunlight"]["matches"])


class RulerPipelineSunlightTest(unittest.TestCase):
    def _project(self, tmp):
        project = Path(tmp) / "proj"
        (project / "BuildWhiteboxTool" / "标尺").mkdir(parents=True)
        (project / "proj.uproject").write_text("{}", encoding="utf-8")
        engine = Path(tmp) / "engine"
        (engine / "Engine" / "Binaries" / "Win64").mkdir(parents=True)
        (engine / "Engine" / "Binaries" / "Win64" / "UnrealEditor-Cmd.exe").write_text("",
                                                                                         encoding="utf-8")
        (project / "BuildWhiteboxTool" / "level-whitebox.config.json").write_text(json.dumps({
            "engineRoot": str(engine),
            "rulerSpec": "BuildWhiteboxTool/标尺/标尺_Ruler.json",
        }, ensure_ascii=False), encoding="utf-8")
        return project

    def _run(self, project, extra):
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append((list(cmd), dict(kwargs)))
            return types.SimpleNamespace(returncode=0)

        with mock.patch.object(ruler_pipeline, "prepare", return_value={
                "spec": str(project / "BuildWhiteboxTool" / "标尺" / "标尺_Ruler.json")}):
            with mock.patch.object(ruler_pipeline.subprocess, "run", side_effect=fake_run):
                code = ruler_pipeline.main(["--project-dir", str(project), "--run", "--quiet"] + extra)
        return code, calls

    def test_sunlight_flag_passes_env_to_generate_and_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = self._project(tmp)
            code, calls = self._run(project, ["--sunlight", "night"])
            self.assertEqual(0, code)
            self.assertEqual(2, len(calls))
            for _cmd, kwargs in calls:
                self.assertEqual("night", kwargs.get("env", {}).get("LW_RULER_SUNLIGHT"))
            self.assertTrue(any("gen_ruler_level.py" in part for part in calls[0][0]))
            self.assertTrue(any("ruler_check.py" in part for part in calls[1][0]))

    def test_without_sunlight_flag_env_untouched(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = self._project(tmp)
            code, calls = self._run(project, [])
            self.assertEqual(0, code)
            self.assertEqual(2, len(calls))
            for _cmd, kwargs in calls:
                self.assertNotIn("env", kwargs)


if __name__ == "__main__":
    unittest.main()

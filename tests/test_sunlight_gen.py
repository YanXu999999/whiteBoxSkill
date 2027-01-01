#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""整关自然光（sunlight，2026-12-27）：生成器侧自然光分支的离机测试（假 unreal，不进引擎）。

覆盖：
- sunlight_spec：构建包 sunlight 解析（uniform / natural day / night / custom / 缺参数 / 缺文件）、
  太阳方位 ─ 方向光朝向换算、环境光下限托底、回读比对；
- gen_ue_blockout：uniform / 缺省时背景四 actor 与改前一字不变；natural 摆太阳方位 / 高度、
  天光强度与颜色、曝光偏置；天光仍不遮蔽；幂等不堆叠；报告「自然光」栏；
  natural 跳过 flatten_tall_shadows（不压 −84°、不关高件阴影），uniform 照旧执行。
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

import sunlight_spec  # noqa: E402

# 两套已验证参数（口径与工程级 自然光.json 一致）：night 的 skyIntensity < ambientFloor，
# 用来验证环境光下限托底。
DAY = {"sunAzimuthDeg": 135.0, "sunElevationDeg": 35.0, "skyIntensity": 1.2,
       "skyColor": [255, 240, 220], "exposureBias": 0.5, "ambientFloor": 0.08}
NIGHT = {"sunAzimuthDeg": 300.0, "sunElevationDeg": 12.0, "skyIntensity": 0.15,
         "skyColor": [90, 110, 160], "exposureBias": 1.75, "ambientFloor": 0.22}
CUSTOM = {"sunAzimuthDeg": 45.0, "sunElevationDeg": 60.0, "skyIntensity": 2.0,
          "skyColor": [200, 210, 230], "exposureBias": -0.5, "ambientFloor": 0.1}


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


class SunlightSpecTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.project = Path(self.tmp.name) / "proj"
        self.project.mkdir()

    def test_missing_or_uniform_never_enables_natural(self):
        for value in (None, {}, {"mode": "uniform"}, {"mode": "uniform", "preset": "day"},
                      {"mode": "bogus", "preset": "day"}):
            info = sunlight_spec.resolve(value, self.project)
            self.assertFalse(info["enabled"], repr(value))
            self.assertEqual("uniform", info["mode"], repr(value))
            self.assertIsNone(info["params"], repr(value))
            self.assertIsNone(info["error"], repr(value))

    def test_day_and_night_read_verified_params(self):
        write_verified(self.project)
        for preset, expected in (("day", DAY), ("night", NIGHT)):
            info = sunlight_spec.resolve(
                {"mode": "natural", "preset": preset, "verified": True}, self.project)
            self.assertTrue(info["enabled"], preset)
            self.assertEqual("natural", info["mode"])
            self.assertEqual(preset, info["preset"])
            self.assertEqual(expected, info["params"], preset)
            self.assertIn("自然光.json/" + preset, info["source"])

    def test_missing_verified_file_errors_and_does_not_enable(self):
        info = sunlight_spec.resolve({"mode": "natural", "preset": "day"}, self.project)
        self.assertFalse(info["enabled"])
        self.assertIsNone(info["params"])
        self.assertIn("自然光.json", info["error"])

    def test_bad_or_incomplete_verified_file_errors(self):
        write_verified(self.project, {"schema": "wrong", "day": dict(DAY)})
        self.assertIn("schema", sunlight_spec.resolve(
            {"mode": "natural", "preset": "day"}, self.project)["error"])
        write_verified(self.project, verified_doc() | {"night": {"sunAzimuthDeg": 300.0}})
        info = sunlight_spec.resolve({"mode": "natural", "preset": "night"}, self.project)
        self.assertFalse(info["enabled"])
        for key in ("sunElevationDeg", "skyIntensity", "skyColor", "exposureBias", "ambientFloor"):
            self.assertIn(key, info["error"])
        write_verified(self.project, verified_doc() | {"day": None})
        self.assertFalse(sunlight_spec.resolve(
            {"mode": "natural", "preset": "day"}, self.project)["enabled"])

    def test_custom_uses_package_params(self):
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False, "params": CUSTOM},
            self.project)
        self.assertTrue(info["enabled"])
        self.assertEqual(CUSTOM, info["params"])
        self.assertIn("custom", info["source"])

    def test_custom_incomplete_params_errors_not_partial(self):
        for key in sunlight_spec.PARAM_KEYS:
            params = dict(CUSTOM)
            params.pop(key)
            info = sunlight_spec.resolve(
                {"mode": "natural", "preset": "custom", "verified": False, "params": params},
                self.project)
            self.assertFalse(info["enabled"], key)
            self.assertIsNone(info["params"], key)
            self.assertIn(key, info["error"], key)
        # 一个合法字段都没有（构建包不写 params 键）同样不启用
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False}, self.project)
        self.assertFalse(info["enabled"])
        self.assertIn("sunAzimuthDeg", info["error"])

    def test_custom_bad_value_is_treated_as_missing(self):
        params = dict(CUSTOM)
        params["skyColor"] = [300, 0, 0]
        params["ambientFloor"] = "0.1"
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False, "params": params},
            self.project)
        self.assertFalse(info["enabled"])
        self.assertIn("skyColor", info["error"])
        self.assertIn("ambientFloor", info["error"])

    def test_unknown_preset_errors(self):
        write_verified(self.project)
        info = sunlight_spec.resolve({"mode": "natural", "preset": "dusk"}, self.project)
        self.assertFalse(info["enabled"])
        self.assertIn("dusk", info["error"])

    def test_day_and_night_ignore_package_params(self):
        # day / night 继承工程级参数；构建包就算带了 params 也不生效
        write_verified(self.project)
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "day", "verified": True, "params": CUSTOM},
            self.project)
        self.assertEqual(DAY, info["params"])

    def test_sun_rotation_maps_azimuth_elevation_to_ue_rotator(self):
        # 0 = +X、逆时针为正；方向光朝向 = 光的行进方向 → yaw = 方位 + 180，pitch = −高度
        self.assertEqual((0.0, 180.0), sunlight_spec.sun_rotation(
            {"sunAzimuthDeg": 0.0, "sunElevationDeg": 0.0}))
        pitch, yaw = sunlight_spec.sun_rotation(DAY)
        self.assertAlmostEqual(-35.0, pitch)
        self.assertAlmostEqual(315.0, yaw)
        self.assertAlmostEqual(-90.0, sunlight_spec.sun_rotation(
            {"sunAzimuthDeg": 10.0, "sunElevationDeg": 90.0})[0])
        for params in (DAY, NIGHT, CUSTOM):
            pitch, yaw = sunlight_spec.sun_rotation(params)
            azimuth, elevation = sunlight_spec.rotation_to_sun(pitch, yaw)
            self.assertAlmostEqual(params["sunAzimuthDeg"], azimuth)
            self.assertAlmostEqual(params["sunElevationDeg"], elevation)

    def test_ambient_floor_lifts_sky_intensity(self):
        self.assertAlmostEqual(1.2, sunlight_spec.effective_sky_intensity(DAY))
        self.assertAlmostEqual(0.22, sunlight_spec.effective_sky_intensity(NIGHT),
                               msg="night 天光 0.15 低于环境光下限 0.22，被托到 0.22")
        self.assertAlmostEqual(0.0, sunlight_spec.effective_sky_intensity(None))

    def test_srgb_to_linear_matches_iec_segment(self):
        self.assertAlmostEqual(0.2086, sunlight_spec.srgb_to_linear(126), places=4)
        self.assertAlmostEqual(0.3140, sunlight_spec.srgb_to_linear(152), places=4)
        self.assertAlmostEqual(0.6038, sunlight_spec.srgb_to_linear(204), places=4)
        self.assertAlmostEqual(0.0, sunlight_spec.srgb_to_linear(0))
        self.assertAlmostEqual(1.0, sunlight_spec.srgb_to_linear(255))
        # 低段 c ≤ 0.04045 → c / 12.92（10 / 255 = 0.0392）
        self.assertAlmostEqual((10.0 / 255.0) / 12.92, sunlight_spec.srgb_to_linear(10))
        # 不得把 sRGB 值直接当线性值（126 / 255 = 0.4941 会偏亮约 2.4 倍）
        self.assertLess(sunlight_spec.srgb_to_linear(126), 0.3)

    def test_floor_light_color_scales_linear_sky_color(self):
        params = {"skyColor": [126, 152, 204], "floorLight": 1.5}
        color = sunlight_spec.floor_light_color(params)
        self.assertAlmostEqual(0.313, color[0], places=3)
        self.assertAlmostEqual(0.471, color[1], places=3)
        self.assertAlmostEqual(0.9057, color[2], places=3)
        # 缺省 0 = 现行行为：天光下半球纯黑
        self.assertEqual([0.0, 0.0, 0.0],
                         sunlight_spec.floor_light_color({"skyColor": [126, 152, 204]}))
        self.assertEqual([0.0, 0.0, 0.0],
                         sunlight_spec.floor_light_color({"skyColor": [126, 152, 204], "floorLight": 0}))
        self.assertEqual([0.0, 0.0, 0.0], sunlight_spec.floor_light_color(None))

    def test_clean_params_accepts_optional_floor_light_only_when_valid(self):
        self.assertEqual({"floorLight": 1.5}, sunlight_spec.clean_params({"floorLight": 1.5}))
        for bad in (-0.1, "1.5", True, float("nan"), float("inf"), [1.5]):
            self.assertEqual({}, sunlight_spec.clean_params({"floorLight": bad}), repr(bad))
        # floorLight 不进必填集合（missing_params 只查六个必填字段）
        self.assertEqual(list(sunlight_spec.PARAM_KEYS), sunlight_spec.missing_params({}))
        self.assertNotIn("floorLight", sunlight_spec.missing_params({}))

    def test_custom_floor_light_is_optional_in_resolve(self):
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False,
             "params": dict(CUSTOM, floorLight=1.5)}, self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertAlmostEqual(1.5, info["params"]["floorLight"])
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False, "params": dict(CUSTOM)},
            self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertNotIn("floorLight", info["params"])

    def test_clean_params_accepts_optional_sun_intensity_only_when_valid(self):
        self.assertEqual({"sunIntensity": 4.0}, sunlight_spec.clean_params({"sunIntensity": 4}))
        self.assertEqual({"sunIntensity": 0.0}, sunlight_spec.clean_params({"sunIntensity": 0}))
        for bad in (-0.1, "4", True, float("nan"), float("inf"), [4]):
            self.assertEqual({}, sunlight_spec.clean_params({"sunIntensity": bad}), repr(bad))
        # sunIntensity 不进必填集合（missing_params 只查六个必填字段）
        self.assertNotIn("sunIntensity", sunlight_spec.missing_params({}))

    def test_custom_sun_intensity_is_optional_in_resolve(self):
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False,
             "params": dict(CUSTOM, sunIntensity=4)}, self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertAlmostEqual(4.0, info["params"]["sunIntensity"])
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False, "params": dict(CUSTOM)},
            self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertNotIn("sunIntensity", info["params"], "缺省不写这个键")

    def test_day_and_night_inherit_sun_intensity_from_verified_file(self):
        write_verified(self.project, verified_doc() | {"night": dict(NIGHT, sunIntensity=4)})
        info = sunlight_spec.resolve({"mode": "natural", "preset": "night"}, self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertAlmostEqual(4.0, info["params"]["sunIntensity"])
        info = sunlight_spec.resolve({"mode": "natural", "preset": "day"}, self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertNotIn("sunIntensity", info["params"], "白天不写 sunIntensity = 保持引擎默认")

    def test_clean_params_accepts_optional_sun_color_only_when_valid(self):
        self.assertEqual({"sunColor": [150, 180, 255]},
                         sunlight_spec.clean_params({"sunColor": [150, 180, 255]}))
        self.assertEqual({"sunColor": [150, 180, 254]},
                         sunlight_spec.clean_params({"sunColor": [149.6, 180, 254.4]}))
        for bad in ([-1, 0, 0], [0, 0, 256], [0, 0], [0, 0, 0, 0], "white", [True, 0, 0],
                    [0, "1", 0], [float("nan"), 0, 0], [float("inf"), 0, 0], 5, True, None):
            self.assertEqual({}, sunlight_spec.clean_params({"sunColor": bad}), repr(bad))
        # sunColor 不进必填集合（missing_params 只查六个必填字段）
        self.assertNotIn("sunColor", sunlight_spec.missing_params({}))

    def test_custom_sun_color_is_optional_in_resolve(self):
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False,
             "params": dict(CUSTOM, sunColor=[150, 180, 255])}, self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertEqual([150, 180, 255], info["params"]["sunColor"])
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False, "params": dict(CUSTOM)},
            self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertNotIn("sunColor", info["params"], "缺省不写这个键")
        # 坏值被 clean_params 丢掉，不影响六个必填启用
        info = sunlight_spec.resolve(
            {"mode": "natural", "preset": "custom", "verified": False,
             "params": dict(CUSTOM, sunColor=[300, 0, 0])}, self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertNotIn("sunColor", info["params"])

    def test_day_and_night_inherit_sun_color_from_verified_file(self):
        write_verified(self.project, verified_doc() | {
            "night": dict(NIGHT, sunColor=[150, 180, 255])})
        info = sunlight_spec.resolve({"mode": "natural", "preset": "night"}, self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertEqual([150, 180, 255], info["params"]["sunColor"])
        info = sunlight_spec.resolve({"mode": "natural", "preset": "day"}, self.project)
        self.assertTrue(info["enabled"], info.get("error"))
        self.assertNotIn("sunColor", info["params"], "白天不写 sunColor = 保持引擎默认白")

    def test_readback_values_round_trip_floor_light(self):
        params = dict(DAY, skyColor=[126, 152, 204], floorLight=1.5)
        color = sunlight_spec.floor_light_color(params)
        rb = sunlight_spec.readback_values(
            params, sky_lower_hemisphere_is_black=True, sky_lower_hemisphere_color=color)
        self.assertIs(True, rb["skyLowerHemisphereIsBlack"])
        self.assertEqual([round(v, 4) for v in color], rb["skyLowerHemisphereColor"])
        self.assertAlmostEqual(1.5, rb["floorLight"], places=2)
        # floorLight 0 → 底色 [0,0,0] → 反算 0
        rb0 = sunlight_spec.readback_values(
            params, sky_lower_hemisphere_is_black=True,
            sky_lower_hemisphere_color=[0.0, 0.0, 0.0])
        self.assertEqual([0.0, 0.0, 0.0], rb0["skyLowerHemisphereColor"])
        self.assertAlmostEqual(0.0, rb0["floorLight"])
        # skyColor 全黑 → 反算不出来（None）
        dark = dict(params, skyColor=[0, 0, 0])
        rbd = sunlight_spec.readback_values(
            dark, sky_lower_hemisphere_is_black=True,
            sky_lower_hemisphere_color=[0.0, 0.0, 0.0])
        self.assertIsNone(rbd["floorLight"])

    def test_compare_readback_reports_floor_light_mismatches(self):
        params = {"sunAzimuthDeg": 135.0, "sunElevationDeg": 35.0, "skyIntensity": 1.2,
                  "skyColor": [126, 152, 204], "exposureBias": 0.5, "ambientFloor": 0.08,
                  "floorLight": 1.5}
        expected = sunlight_spec.floor_light_color(params)
        good = {"sunAzimuthDeg": 135.0, "sunElevationDeg": 35.0, "skyIntensity": 1.2,
                "skyColor": [126, 152, 204], "skyRealTimeCapture": True, "exposureBias": 0.5,
                "exposureMethod": "AEM_MANUAL", "exposureFixed": True,
                "exposureApplyPhysicalCameraExposure": False,
                "skyLowerHemisphereIsBlack": True,
                "skyLowerHemisphereColor": [round(v, 4) for v in expected],
                "floorLight": 1.5}
        self.assertEqual([], sunlight_spec.compare_readback(params, good))
        bad_color = dict(good, skyLowerHemisphereColor=[0.0, 0.0, 0.0], floorLight=0.0)
        joined = "；".join(sunlight_spec.compare_readback(params, bad_color))
        self.assertIn("底色", joined)
        self.assertIn("floorLight", joined)
        not_black = dict(good, skyLowerHemisphereIsBlack=False)
        joined = "；".join(sunlight_spec.compare_readback(params, not_black))
        self.assertIn("lower_hemisphere_is_black", joined)
        self.assertIn("不是 True", joined)
        missing = dict(good)
        for key in ("skyLowerHemisphereIsBlack", "skyLowerHemisphereColor", "floorLight"):
            missing.pop(key)
        joined = "；".join(sunlight_spec.compare_readback(params, missing))
        self.assertIn("底色", joined)
        self.assertIn("floorLight", joined)

    def test_compare_readback_checks_sun_intensity_only_when_param_present(self):
        good = {"sunAzimuthDeg": 135.0, "sunElevationDeg": 35.0, "skyIntensity": 1.2,
                "skyColor": [255, 240, 220], "skyRealTimeCapture": True, "exposureBias": 0.5,
                "exposureMethod": "AEM_MANUAL", "exposureFixed": True,
                "exposureApplyPhysicalCameraExposure": False,
                "skyLowerHemisphereIsBlack": True, "skyLowerHemisphereColor": [0.0, 0.0, 0.0],
                "floorLight": 0.0, "sunIntensity": 10.0}
        # 参数没写 sunIntensity：不比对、不报错（回读是引擎默认 10 也一致）
        self.assertNotIn("sunIntensity", DAY)
        self.assertEqual([], sunlight_spec.compare_readback(DAY, good))
        # 参数写了 sunIntensity：回读值必须对上（容差 TOL_NUM）
        params = dict(DAY, sunIntensity=4.0)
        self.assertEqual([], sunlight_spec.compare_readback(params, dict(good, sunIntensity=4.0)))
        joined = "；".join(sunlight_spec.compare_readback(params, dict(good, sunIntensity=10.0)))
        self.assertIn("太阳方向光强度", joined)
        self.assertIn("10", joined)
        self.assertIn("4", joined)
        # 参数写了但回读不到 → 报错
        missing = dict(good)
        missing.pop("sunIntensity")
        joined = "；".join(sunlight_spec.compare_readback(params, missing))
        self.assertIn("回读不到太阳方向光强度", joined)
        # 参数写了 0 也要比对（0 不是「缺省」）
        zero = dict(DAY, sunIntensity=0.0)
        self.assertEqual([], sunlight_spec.compare_readback(zero, dict(good, sunIntensity=0.0)))
        self.assertTrue(sunlight_spec.compare_readback(zero, dict(good, sunIntensity=10.0)))

    def test_md_lines_report_sun_intensity_source(self):
        base = {"mode": "natural", "preset": "custom", "enabled": True,
                "applied": True, "source": "构建包", "params": dict(CUSTOM),
                "readback": {"sunAzimuthDeg": 45.0, "sunElevationDeg": 60.0, "skyIntensity": 2.0,
                             "skyColor": [200, 210, 230], "skyRealTimeCapture": True,
                             "skyLowerHemisphereIsBlack": True,
                             "skyLowerHemisphereColor": [0.0, 0.0, 0.0],
                             "floorLight": 0.0, "exposureBias": -0.5,
                             "exposureMethod": "AEM_MANUAL", "exposureFixed": True,
                             "exposureApplyPhysicalCameraExposure": False,
                             "ambientFloor": 0.1, "sunIntensity": 10.0}}
        md = "\n".join(sunlight_spec.md_lines(base))
        self.assertIn("太阳方向光强度回读：10（引擎默认，参数未写 sunIntensity）", md)
        block = dict(base, expected=dict(CUSTOM, sunIntensity=4.0))
        block["readback"] = dict(base["readback"], sunIntensity=4.0)
        md = "\n".join(sunlight_spec.md_lines(block))
        self.assertIn("太阳方向光强度回读：4（由参数指定 sunIntensity=4）", md)
        self.assertIn("期望太阳强度：sunIntensity 4", md)

    def test_readback_values_round_trip_sun_color(self):
        rb = sunlight_spec.readback_values(DAY, sun_color=(150, 180, 255))
        self.assertEqual([150, 180, 255], rb["sunColor"])
        rb = sunlight_spec.readback_values(DAY, sun_color=[149.6, 180, 254.4])
        self.assertEqual([150, 180, 254], rb["sunColor"])
        self.assertIsNone(sunlight_spec.readback_values(DAY)["sunColor"])
        self.assertIsNone(sunlight_spec.readback_values(DAY, sun_color=[1, 2])["sunColor"])

    def test_compare_readback_checks_sun_color_only_when_param_present(self):
        good = {"sunAzimuthDeg": 135.0, "sunElevationDeg": 35.0, "skyIntensity": 1.2,
                "skyColor": [255, 240, 220], "skyRealTimeCapture": True, "exposureBias": 0.5,
                "exposureMethod": "AEM_MANUAL", "exposureFixed": True,
                "exposureApplyPhysicalCameraExposure": False,
                "skyLowerHemisphereIsBlack": True, "skyLowerHemisphereColor": [0.0, 0.0, 0.0],
                "floorLight": 0.0, "sunColor": [150, 180, 255]}
        # 参数没写 sunColor：回读什么颜色都不比对、不报错（缺省 = 保持引擎默认白）
        self.assertNotIn("sunColor", DAY)
        self.assertEqual([], sunlight_spec.compare_readback(DAY, good))
        # 参数写了 sunColor：逐通道整数相等（回读值经 readback_values 已四舍五入成整数）
        params = dict(DAY, sunColor=[150, 180, 255])
        self.assertEqual([], sunlight_spec.compare_readback(params, dict(good, sunColor=[150, 180, 255])))
        self.assertEqual([], sunlight_spec.compare_readback(params, dict(good, sunColor=[150, 180, 255])))
        joined = "；".join(sunlight_spec.compare_readback(params, dict(good, sunColor=[255, 255, 255])))
        self.assertIn("太阳方向光颜色", joined)
        self.assertIn("[150, 180, 255]", joined)
        # 参数写了但回读不到 → 报错
        missing = dict(good)
        missing.pop("sunColor")
        joined = "；".join(sunlight_spec.compare_readback(params, missing))
        self.assertIn("回读不到太阳方向光颜色", joined)

    def test_md_lines_report_sun_color_source(self):
        base = {"mode": "natural", "preset": "custom", "enabled": True,
                "applied": True, "source": "构建包", "params": dict(CUSTOM),
                "readback": {"sunAzimuthDeg": 45.0, "sunElevationDeg": 60.0, "skyIntensity": 2.0,
                             "skyColor": [200, 210, 230], "skyRealTimeCapture": True,
                             "sunIntensity": None, "sunColor": [255, 255, 255],
                             "skyLowerHemisphereIsBlack": True,
                             "skyLowerHemisphereColor": [0.0, 0.0, 0.0],
                             "floorLight": 0.0, "exposureBias": -0.5,
                             "exposureMethod": "AEM_MANUAL", "exposureFixed": True,
                             "exposureApplyPhysicalCameraExposure": False,
                             "ambientFloor": 0.1}}
        md = "\n".join(sunlight_spec.md_lines(base))
        self.assertIn("太阳方向光颜色回读：[255, 255, 255]（引擎默认，参数未写 sunColor）", md)
        block = dict(base, expected=dict(CUSTOM, sunColor=[150, 180, 255]))
        block["readback"] = dict(base["readback"], sunColor=[150, 180, 255])
        md = "\n".join(sunlight_spec.md_lines(block))
        self.assertIn("太阳方向光颜色回读：[150, 180, 255]（由参数指定 sunColor=[150, 180, 255]）", md)
        self.assertIn("期望太阳颜色：sunColor [150, 180, 255]", md)

    def test_compare_readback_reports_mismatches(self):
        good = {"sunAzimuthDeg": 135.0, "sunElevationDeg": 35.0, "skyIntensity": 1.2,
                "skyColor": [255, 240, 220], "skyRealTimeCapture": True, "exposureBias": 0.5,
                "exposureMethod": "AEM_MANUAL", "exposureFixed": True,
                "exposureApplyPhysicalCameraExposure": False,
                "skyLowerHemisphereIsBlack": True, "skyLowerHemisphereColor": [0.0, 0.0, 0.0],
                "floorLight": 0.0}
        self.assertEqual([], sunlight_spec.compare_readback(DAY, good))
        bad = dict(good, sunAzimuthDeg=10.0, skyIntensity=0.2, skyColor=[1, 2, 3],
                   skyRealTimeCapture=False, exposureBias=None)
        problems = sunlight_spec.compare_readback(DAY, bad)
        joined = "；".join(problems)
        self.assertIn("太阳方位", joined)
        self.assertIn("天光强度", joined)
        self.assertIn("天光颜色", joined)
        self.assertIn("real_time_capture", joined)
        self.assertIn("曝光偏置", joined)
        self.assertIn("太阳高度", "；".join(sunlight_spec.compare_readback(
            DAY, dict(good, sunElevationDeg=None))))

    def test_compare_readback_rejects_auto_exposure(self):
        good = {"sunAzimuthDeg": 135.0, "sunElevationDeg": 35.0, "skyIntensity": 1.2,
                "skyColor": [255, 240, 220], "skyRealTimeCapture": True, "exposureBias": 0.5,
                "exposureMethod": "AEM_MANUAL", "exposureFixed": True,
                "exposureApplyPhysicalCameraExposure": False,
                "skyLowerHemisphereIsBlack": True, "skyLowerHemisphereColor": [0.0, 0.0, 0.0],
                "floorLight": 0.0}
        auto = dict(good, exposureMethod="AEM_HISTOGRAM", exposureFixed=False)
        joined = "；".join(sunlight_spec.compare_readback(DAY, auto))
        self.assertIn("曝光方式", joined)
        self.assertIn("AEM_HISTOGRAM", joined)
        self.assertIn("固定曝光", joined)
        self.assertIn("自动曝光", joined)
        physical = dict(good, exposureApplyPhysicalCameraExposure=True)
        joined2 = "；".join(sunlight_spec.compare_readback(DAY, physical))
        self.assertIn("物理相机曝光", joined2)
        self.assertIn("物理相机曝光", "；".join(sunlight_spec.compare_readback(
            DAY, dict(good, exposureApplyPhysicalCameraExposure=None))))
        self.assertIn("曝光方式", "；".join(sunlight_spec.compare_readback(
            DAY, dict(good, exposureMethod=None))))

    def test_exposure_method_name_normalizes_enum_values(self):
        self.assertEqual("AEM_MANUAL", sunlight_spec.exposure_method_name("AutoExposureMethod.AEM_MANUAL"))
        self.assertEqual("AEM_MANUAL", sunlight_spec.exposure_method_name("AEM_Manual"))
        self.assertEqual("AEM_HISTOGRAM", sunlight_spec.exposure_method_name(0))
        self.assertEqual("AEM_MANUAL", sunlight_spec.exposure_method_name(2))
        self.assertIsNone(sunlight_spec.exposure_method_name(None))

    def test_apply_fixed_exposure_writes_manual_method_and_bias(self):
        class Settings(object):
            def __init__(self):
                self.props = {}

            def set_editor_property(self, name, value):
                self.props[name] = value

        class FakeUnreal(object):
            AutoExposureMethod = types.SimpleNamespace(AEM_MANUAL="AEM_MANUAL")

        settings = Settings()
        sunlight_spec.apply_fixed_exposure(settings, FakeUnreal, DAY)
        self.assertIs(True, settings.props["override_auto_exposure_bias"])
        self.assertAlmostEqual(0.5, settings.props["auto_exposure_bias"])
        self.assertIs(True, settings.props["override_auto_exposure_method"])
        self.assertEqual("AEM_MANUAL", settings.props["auto_exposure_method"])
        self.assertIs(True, settings.props["override_auto_exposure_apply_physical_camera_exposure"])
        self.assertIs(False, settings.props["auto_exposure_apply_physical_camera_exposure"])


# --------------------------------------------------------------------------
# 假 unreal（背景四 actor + 高构件阴影 + 报告）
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


class LinearColor:
    def __init__(self, r=0.0, g=0.0, b=0.0, a=1.0):
        self.r, self.g, self.b, self.a = float(r), float(g), float(b), float(a)


class Name(str):
    pass


class FakeComp:
    def __init__(self):
        self.props = {}

    def set_editor_property(self, name, value):
        self.props[name] = value

    def get_editor_property(self, name):
        return self.props.get(name)

    def set_mobility(self, value):
        self.props["mobility"] = value

    def recapture_sky(self):
        self.props["recaptured"] = True


class FakeSettings:
    def __init__(self):
        self.props = {}

    def set_editor_property(self, name, value):
        self.props[name] = value

    def get_editor_property(self, name):
        return self.props.get(name)


class FakeActorBase:
    def __init__(self, location, rotation):
        self.location = location
        self.rotation = rotation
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

    def get_actor_bounds(self, only_colliding=False):
        origin, extent = self.props.get("bounds", (Vec(), Vec(100, 100, 100)))
        return origin, extent

    def get_editor_property(self, name):
        return self.props.get(name)

    def set_editor_property(self, name, value):
        self.props[name] = value


class FakeDirLight(FakeActorBase):
    def __init__(self, location, rotation):
        super().__init__(location, rotation)
        self.comp = FakeComp()

    def get_component_by_class(self, cls):
        return self.comp


class FakeSkyLight(FakeActorBase):
    def __init__(self, location, rotation):
        super().__init__(location, rotation)
        self.comp = FakeComp()

    def get_component_by_class(self, cls):
        return self.comp


class FakeSkyAtmosphere(FakeActorBase):
    def get_component_by_class(self, cls):
        return None


class FakePostProcess(FakeActorBase):
    def __init__(self, location, rotation):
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


class FakeShadowComp:
    def __init__(self):
        self.props = {}

    def set_editor_property(self, name, value):
        self.props[name] = value


class FakeStaticActor(FakeActorBase):
    """高构件（高度 400 cm ≥ 300 cm）：只有 flatten_tall_shadows 会碰它的 cast_shadow。"""

    def __init__(self, location, rotation):
        super().__init__(location, rotation)
        self.comps = [FakeShadowComp()]
        self.props["bounds"] = (Vec(0, 0, 200), Vec(100, 100, 200))

    def get_components_by_class(self, cls):
        return list(self.comps)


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


_ACTORS = ActorSubsystem()


def make_fake_unreal(project_dir):
    module = types.ModuleType("unreal")
    module.Vector = Vec
    module.Rotator = Rot
    module.Color = Color
    module.LinearColor = LinearColor
    module.Name = Name
    module.DirectionalLight = FakeDirLight
    module.SkyLight = FakeSkyLight
    module.SkyAtmosphere = FakeSkyAtmosphere
    module.PostProcessVolume = FakePostProcess
    module.StaticMeshComponent = FakeShadowComp
    module.DirectionalLightComponent = FakeComp
    module.SkyLightComponent = FakeComp
    module.ComponentMobility = types.SimpleNamespace(MOVABLE="MOVABLE")
    module.AutoExposureMethod = types.SimpleNamespace(
        AEM_HISTOGRAM="AEM_HISTOGRAM", AEM_BASIC="AEM_BASIC", AEM_MANUAL="AEM_MANUAL")
    module.EditorActorSubsystem = ActorSubsystem
    module.Paths = types.SimpleNamespace(
        project_dir=lambda: str(project_dir) + "/",
        convert_relative_path_to_full=lambda p: str(p).rstrip("/"))
    module.log = lambda message: None
    module.log_warning = lambda message: None
    module.log_error = lambda message: None
    module.get_editor_subsystem = lambda cls: _ACTORS if cls is ActorSubsystem else None
    return module


def load_generator(project_dir):
    sys.modules["unreal"] = make_fake_unreal(project_dir)
    sys.modules.pop("gen_ue_blockout", None)
    return importlib.import_module("gen_ue_blockout")


class BackgroundLightingTest(unittest.TestCase):
    def setUp(self):
        global _ACTORS
        _ACTORS = ActorSubsystem()
        self.tmp = tempfile.TemporaryDirectory(prefix="lw-sunlight-gen-")
        self.addCleanup(self.tmp.cleanup)
        self.project = Path(self.tmp.name) / "proj"
        self.project.mkdir()
        self.mod = load_generator(self.project)
        self.mod._warnings.clear()
        self.mod._errors.clear()

    def _package(self, sunlight):
        payload = {"schema": "level-whitebox-build/1"}
        if sunlight is not None:
            payload["sunlight"] = sunlight
        path = os.path.join(self.tmp.name, "L01_构建包.json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False)
        return {"_source": "package", "_path": path, "_packageHash": "HASH",
                "meta": {"levelId": "L01"}}

    def _by_label(self):
        return {actor.label: actor for actor in _ACTORS.actors}

    # ---- uniform / 缺省：与改前一字不变 ----

    def _assert_uniform_background(self, readback):
        by_label = self._by_label()
        self.assertEqual(
            {"BG_DirectionalLight", "BG_SkyLight", "BG_SkyAtmosphere", "BG_PostProcess"},
            set(by_label), "背景四 actor 照旧")
        self.assertEqual({}, readback, "uniform 不回读自然光")
        for actor in _ACTORS.actors:
            self.assertEqual("WB/_BG", actor.folder)
            self.assertEqual([], [str(t) for t in actor.tags], "背景 actor 不打 tag")
        sun = by_label["BG_DirectionalLight"]
        self.assertAlmostEqual(-50.0, sun.rotation.pitch, msg="uniform 俯角仍为 −50°")
        self.assertAlmostEqual(-35.0, sun.rotation.yaw)
        self.assertAlmostEqual(6.0, sun.comp.get_editor_property("intensity"))
        sky = by_label["BG_SkyLight"]
        self.assertAlmostEqual(1.0, sky.comp.get_editor_property("intensity"))
        color = sky.comp.get_editor_property("light_color")
        self.assertEqual((255, 224, 190, 255), (color.r, color.g, color.b, color.a))
        self.assertEqual("MOVABLE", sky.comp.get_editor_property("mobility"))
        self.assertIs(True, sky.comp.get_editor_property("real_time_capture"))
        # uniform 分支不写天光下半球纯色开关 / 底色（与改前一字不变）
        self.assertNotIn("lower_hemisphere_is_black", sky.comp.props,
                         "uniform 不写 lower_hemisphere_is_black")
        self.assertNotIn("lower_hemisphere_color", sky.comp.props,
                         "uniform 不写 lower_hemisphere_color")
        pp = by_label["BG_PostProcess"]
        self.assertIs(True, pp.props["unbound"])
        self.assertAlmostEqual(10.0, pp.props["priority"])
        self.assertAlmostEqual(-1.5, pp.settings.get_editor_property("auto_exposure_bias"),
                               msg="uniform 曝光偏置仍为 −1.5 EV")
        self.assertIs(True, pp.settings.get_editor_property("override_auto_exposure_bias"))
        # uniform 分支不动曝光方式 / 物理相机曝光开关（与改前一字不变）
        self.assertIsNone(pp.settings.get_editor_property("override_auto_exposure_method"))
        self.assertIsNone(pp.settings.get_editor_property("auto_exposure_method"))
        self.assertIsNone(pp.settings.get_editor_property(
            "override_auto_exposure_apply_physical_camera_exposure"))
        self.assertIsNone(pp.settings.get_editor_property(
            "auto_exposure_apply_physical_camera_exposure"))

    def test_no_sunlight_in_package_keeps_uniform_background(self):
        level_doc = self._package(None)
        info = self.mod.resolve_sunlight(level_doc)
        self.assertFalse(info["enabled"])
        self.assertIsNone(info["error"])
        readback = self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
        self._assert_uniform_background(readback)

    def test_uniform_mode_keeps_uniform_background(self):
        level_doc = self._package({"mode": "uniform", "preset": "day", "verified": True})
        info = self.mod.resolve_sunlight(level_doc)
        self.assertFalse(info["enabled"])
        readback = self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
        self._assert_uniform_background(readback)

    def test_level_json_fallback_without_package_has_no_sunlight(self):
        # 只读构建包顶层 sunlight：读 level.json 回退时没有构建包 sunlight → 不生成自然光
        self.assertIsNone(self.mod.sunlight_from_package(
            {"_source": "level", "_path": os.path.join(self.tmp.name, "L01_Level.json")}))
        self.assertIsNone(self.mod.sunlight_from_package(self._package(None)))
        self.assertEqual({"mode": "natural", "preset": "day", "verified": True},
                         self.mod.sunlight_from_package(self._package(
                             {"mode": "natural", "preset": "day", "verified": True})))

    # ---- natural：真实太阳方位 / 高度 ----

    def _spawn_natural(self, sunlight, verified=True):
        if verified:
            write_verified(self.project)
        level_doc = self._package(sunlight)
        info = self.mod.resolve_sunlight(level_doc)
        self.assertTrue(info["enabled"], info.get("error"))
        readback = self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
        return info, readback

    def test_natural_day_and_night_apply_params(self):
        global _ACTORS
        for preset, params in (("day", DAY), ("night", NIGHT)):
            _ACTORS = ActorSubsystem()
            info, readback = self._spawn_natural(
                {"mode": "natural", "preset": preset, "verified": True})
            by_label = self._by_label()
            self.assertEqual(
                {"BG_DirectionalLight", "BG_SkyLight", "BG_SkyAtmosphere", "BG_PostProcess"},
                set(by_label), preset)
            sun = by_label["BG_DirectionalLight"]
            pitch, yaw = sunlight_spec.sun_rotation(params)
            self.assertAlmostEqual(pitch, sun.rotation.pitch,
                                   msg=preset + " 太阳高度 → pitch = −高度（不再压 −84°）")
            self.assertAlmostEqual(yaw, sun.rotation.yaw, msg=preset + " 太阳方位 → yaw")
            self.assertAlmostEqual(6.0, sun.comp.get_editor_property("intensity"))
            sky = by_label["BG_SkyLight"]
            expected_sky = max(params["skyIntensity"], params["ambientFloor"])
            self.assertAlmostEqual(expected_sky, sky.comp.get_editor_property("intensity"),
                                   msg=preset + " 天光强度 = max(skyIntensity, ambientFloor)")
            color = sky.comp.get_editor_property("light_color")
            self.assertEqual(tuple(params["skyColor"]) + (255,), (color.r, color.g, color.b, color.a))
            # 天光仍不遮蔽：Movable + real_time_capture，不加 DFAO / occlusion
            self.assertEqual("MOVABLE", sky.comp.get_editor_property("mobility"))
            self.assertIs(True, sky.comp.get_editor_property("real_time_capture"))
            self.assertFalse([k for k in sky.comp.props
                              if "occlusion" in str(k).lower() or "dfao" in str(k).lower()])
            pp = by_label["BG_PostProcess"]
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
            # 背景 actor 照旧放 WB/_BG、不打 tag
            for actor in _ACTORS.actors:
                self.assertEqual("WB/_BG", actor.folder)
                self.assertEqual([], [str(t) for t in actor.tags])
            # 引擎回读
            self.assertAlmostEqual(params["sunAzimuthDeg"], readback["sunAzimuthDeg"])
            self.assertAlmostEqual(params["sunElevationDeg"], readback["sunElevationDeg"])
            self.assertAlmostEqual(expected_sky, readback["skyIntensity"], places=3)
            self.assertEqual(params["skyColor"], readback["skyColor"])
            self.assertAlmostEqual(params["exposureBias"], readback["exposureBias"], places=3)
            self.assertEqual("AEM_MANUAL", readback["exposureMethod"])
            self.assertIs(True, readback["exposureFixed"])
            self.assertIs(False, readback["exposureApplyPhysicalCameraExposure"])
            self.assertAlmostEqual(params["ambientFloor"], readback["ambientFloor"])
            self.assertIs(True, readback["skyRealTimeCapture"])
            self.assertAlmostEqual(expected_sky, readback["ambientFloorSkyIntensity"], places=3)
            # 天光下半球纯色开关照写（这组 fixture 无 floorLight → 缺省 0 = 底色纯黑，现行行为）
            self.assertIs(True, sky.comp.get_editor_property("lower_hemisphere_is_black"))
            low = sky.comp.get_editor_property("lower_hemisphere_color")
            self.assertEqual((0.0, 0.0, 0.0, 1.0), (low.r, low.g, low.b, low.a))
            self.assertIs(True, readback["skyLowerHemisphereIsBlack"])
            self.assertEqual([0.0, 0.0, 0.0], readback["skyLowerHemisphereColor"])
            self.assertAlmostEqual(0.0, readback["floorLight"])

    def test_natural_writes_lower_hemisphere_floor_light(self):
        params = dict(CUSTOM, skyColor=[126, 152, 204], floorLight=1.5)
        level_doc = self._package(
            {"mode": "natural", "preset": "custom", "verified": False, "params": params})
        info = self.mod.resolve_sunlight(level_doc)
        self.assertTrue(info["enabled"], info.get("error"))
        readback = self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
        sky = self._by_label()["BG_SkyLight"]
        self.assertIs(True, sky.comp.get_editor_property("lower_hemisphere_is_black"))
        color = sky.comp.get_editor_property("lower_hemisphere_color")
        expected = sunlight_spec.floor_light_color(params)
        for actual, want in zip((color.r, color.g, color.b), expected):
            self.assertAlmostEqual(want, actual, places=6)
        self.assertAlmostEqual(1.0, color.a)
        # 手算对照：skyColor [126,152,204] 线性约 (0.2086, 0.314, 0.6038) × 1.5
        self.assertAlmostEqual(0.313, color.r, places=3)
        self.assertAlmostEqual(0.471, color.g, places=3)
        self.assertAlmostEqual(0.9057, color.b, places=3)
        self.assertIs(True, readback["skyLowerHemisphereIsBlack"])
        self.assertEqual([round(v, 4) for v in expected], readback["skyLowerHemisphereColor"])
        self.assertAlmostEqual(1.5, readback["floorLight"], places=2)

    def test_day_night_inherit_floor_light_from_verified_file(self):
        global _ACTORS
        write_verified(self.project, verified_doc() | {
            "day": dict(DAY, skyColor=[126, 152, 204], floorLight=1.5),
            "night": dict(NIGHT, skyColor=[126, 152, 204], floorLight=1.5),
        })
        for preset in ("day", "night"):
            _ACTORS = ActorSubsystem()
            level_doc = self._package({"mode": "natural", "preset": preset, "verified": True})
            info = self.mod.resolve_sunlight(level_doc)
            self.assertTrue(info["enabled"], info.get("error"))
            readback = self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
            sky = self._by_label()["BG_SkyLight"]
            color = sky.comp.get_editor_property("lower_hemisphere_color")
            self.assertAlmostEqual(0.313, color.r, places=3, msg=preset)
            self.assertAlmostEqual(0.471, color.g, places=3, msg=preset)
            self.assertAlmostEqual(0.9057, color.b, places=3, msg=preset)
            self.assertIs(True, readback["skyLowerHemisphereIsBlack"])
            self.assertAlmostEqual(1.5, readback["floorLight"], places=2)

    def test_natural_sun_intensity_written_only_when_param_present(self):
        global _ACTORS
        write_verified(self.project, verified_doc() | {"night": dict(NIGHT, sunIntensity=4)})
        _ACTORS = ActorSubsystem()
        level_doc = self._package({"mode": "natural", "preset": "night", "verified": True})
        info = self.mod.resolve_sunlight(level_doc)
        self.assertTrue(info["enabled"], info.get("error"))
        readback = self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
        sun = self._by_label()["BG_DirectionalLight"]
        self.assertAlmostEqual(4.0, sun.comp.get_editor_property("intensity"))
        self.assertAlmostEqual(4.0, readback["sunIntensity"])
        # 缺省（参数没写 sunIntensity）：继续写现在的 6.0（不补默认值）
        _ACTORS = ActorSubsystem()
        _info, readback = self._spawn_natural({"mode": "natural", "preset": "day", "verified": True})
        sun = self._by_label()["BG_DirectionalLight"]
        self.assertAlmostEqual(6.0, sun.comp.get_editor_property("intensity"))
        self.assertAlmostEqual(6.0, readback["sunIntensity"])

    def test_natural_custom_sun_intensity_uses_package_params(self):
        _info, readback = self._spawn_natural(
            {"mode": "natural", "preset": "custom", "verified": False,
             "params": dict(CUSTOM, sunIntensity=3.5)}, verified=False)
        sun = self._by_label()["BG_DirectionalLight"]
        self.assertAlmostEqual(3.5, sun.comp.get_editor_property("intensity"))
        self.assertAlmostEqual(3.5, readback["sunIntensity"])

    def test_natural_sun_color_written_only_when_param_present(self):
        global _ACTORS
        write_verified(self.project, verified_doc() | {
            "night": dict(NIGHT, sunColor=[150, 180, 255])})
        _ACTORS = ActorSubsystem()
        level_doc = self._package({"mode": "natural", "preset": "night", "verified": True})
        info = self.mod.resolve_sunlight(level_doc)
        self.assertTrue(info["enabled"], info.get("error"))
        readback = self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
        sun = self._by_label()["BG_DirectionalLight"]
        color = sun.comp.get_editor_property("light_color")
        self.assertEqual((150, 180, 255, 255), (color.r, color.g, color.b, color.a))
        self.assertEqual([150, 180, 255], readback["sunColor"])
        md = "\n".join(sunlight_spec.md_lines(sunlight_spec.report_block(info, readback)))
        self.assertIn("由参数指定 sunColor=[150, 180, 255]", md)
        # 缺省（参数没写 sunColor）：不写方向光 light_color（保持引擎默认白）
        _ACTORS = ActorSubsystem()
        _info, readback = self._spawn_natural({"mode": "natural", "preset": "day", "verified": True})
        sun = self._by_label()["BG_DirectionalLight"]
        self.assertNotIn("light_color", sun.comp.props, "缺省不写方向光 light_color")
        self.assertIsNone(readback["sunColor"])

    def test_natural_custom_sun_color_uses_package_params(self):
        _info, readback = self._spawn_natural(
            {"mode": "natural", "preset": "custom", "verified": False,
             "params": dict(CUSTOM, sunColor=[150, 180, 255])}, verified=False)
        sun = self._by_label()["BG_DirectionalLight"]
        color = sun.comp.get_editor_property("light_color")
        self.assertEqual((150, 180, 255, 255), (color.r, color.g, color.b, color.a))
        self.assertEqual([150, 180, 255], readback["sunColor"])

    def test_natural_custom_uses_package_params(self):
        _info, readback = self._spawn_natural(
            {"mode": "natural", "preset": "custom", "verified": False, "params": CUSTOM},
            verified=False)
        by_label = self._by_label()
        pitch, yaw = sunlight_spec.sun_rotation(CUSTOM)
        self.assertAlmostEqual(pitch, by_label["BG_DirectionalLight"].rotation.pitch)
        self.assertAlmostEqual(yaw, by_label["BG_DirectionalLight"].rotation.yaw)
        self.assertAlmostEqual(2.0, by_label["BG_SkyLight"].comp.get_editor_property("intensity"))
        self.assertAlmostEqual(-0.5, by_label["BG_PostProcess"].settings.get_editor_property(
            "auto_exposure_bias"))
        self.assertAlmostEqual(45.0, readback["sunAzimuthDeg"])
        self.assertAlmostEqual(60.0, readback["sunElevationDeg"])

    def test_custom_incomplete_params_error_and_never_partially_applied(self):
        partial = dict(CUSTOM)
        partial.pop("ambientFloor")
        level_doc = self._package(
            {"mode": "natural", "preset": "custom", "verified": False, "params": partial})
        info = self.mod.resolve_sunlight(level_doc)
        self.assertFalse(info["enabled"])
        self.assertIn("ambientFloor", info["error"])
        # 就算硬把这份解析结果交给背景光函数，也不会摆成自然光方位（不部分启用）
        self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
        self._assert_uniform_background({})

    def test_natural_day_without_verified_file_errors(self):
        level_doc = self._package({"mode": "natural", "preset": "day", "verified": True})
        info = self.mod.resolve_sunlight(level_doc)
        self.assertFalse(info["enabled"])
        self.assertIn("自然光.json", info["error"])

    def test_natural_background_actors_are_idempotent(self):
        write_verified(self.project)
        level_doc = self._package({"mode": "natural", "preset": "night", "verified": True})
        info = self.mod.resolve_sunlight(level_doc)
        self.mod.spawn_background_lighting({}, "b1", "L01", sunlight_info=info)
        self.mod.spawn_background_lighting({}, "b2", "L01", sunlight_info=info)
        self.assertEqual(4, len(_ACTORS.actors), "重复生成不堆叠")
        self.assertEqual(
            {"BG_DirectionalLight", "BG_SkyLight", "BG_SkyAtmosphere", "BG_PostProcess"},
            set(self._by_label()))

    # ---- 不压 −84°、不关高件阴影 ----

    def test_flatten_only_for_uniform(self):
        write_verified(self.project)
        natural = self.mod.resolve_sunlight(
            self._package({"mode": "natural", "preset": "day", "verified": True}))
        uniform = self.mod.resolve_sunlight(self._package({"mode": "uniform"}))
        self.assertFalse(self.mod.sunlight_flatten_needed(natural), "natural 跳过 flatten_tall_shadows")
        self.assertTrue(self.mod.sunlight_flatten_needed(uniform))
        self.assertTrue(self.mod.sunlight_flatten_needed(None))

    def test_flatten_tall_shadows_keeps_uniform_behavior(self):
        global _ACTORS
        _ACTORS = ActorSubsystem()
        high = FakeStaticActor(Vec(0, 0, 0), Rot())
        high.tags.append(Name("LW_GEN"))
        high.label = "A1_wall_high"
        sun = FakeDirLight(Vec(0, 0, 1200), Rot(0.0, -50.0, -35.0))
        sun.label = "BG_DirectionalLight"
        _ACTORS.actors.extend([high, sun])
        config = {"tag": "LW_GEN"}
        changed = self.mod.flatten_tall_shadows(config)
        self.assertEqual(1, len(changed), "uniform 路径照旧关高件阴影")
        self.assertIs(False, high.comps[0].props.get("cast_shadow"))
        self.assertAlmostEqual(-84.0, sun.rotation.pitch, msg="uniform 路径照旧压 −84°")
        self.assertAlmostEqual(-35.0, sun.rotation.yaw)

    # ---- 报告「自然光」栏 ----

    def test_report_has_sunlight_section_for_uniform_and_natural(self):
        write_verified(self.project)
        level_path = Path(self.tmp.name) / "L01_Level.json"
        level_path.write_text(json.dumps({"meta": {"levelId": "L01", "version": 1}}),
                              encoding="utf-8")
        doc = {"_source": "package", "_path": str(level_path), "_packageHash": "HASH",
               "meta": {"levelId": "L01", "version": 1}}
        # uniform（缺省）
        info = self.mod.resolve_sunlight(self._package(None))
        path = self.mod.write_report(doc, "/Game/Whitebox/L01", "b1", {}, 0.0, False,
                                     sunlight=sunlight_spec.report_block(info, {}))
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        self.assertEqual("uniform", payload["sunlight"]["mode"])
        self.assertFalse(payload["sunlight"]["enabled"])
        md = (Path(self.tmp.name) / "L01_白盒报告.md").read_text(encoding="utf-8")
        self.assertIn("## 自然光", md)
        self.assertIn("- 是否启用：否", md)
        self.assertIn("参数来源", md)
        # natural（day）
        info, readback = self._spawn_natural(
            {"mode": "natural", "preset": "day", "verified": True})
        path = self.mod.write_report(doc, "/Game/Whitebox/L01", "b2", {}, 0.0, False,
                                     sunlight=sunlight_spec.report_block(info, readback))
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        block = payload["sunlight"]
        self.assertEqual("natural", block["mode"])
        self.assertEqual("day", block["preset"])
        self.assertTrue(block["enabled"])
        self.assertIn("自然光.json/day", block["source"])
        self.assertAlmostEqual(135.0, block["readback"]["sunAzimuthDeg"])
        self.assertAlmostEqual(35.0, block["readback"]["sunElevationDeg"])
        self.assertAlmostEqual(1.2, block["readback"]["skyIntensity"], places=3)
        self.assertAlmostEqual(0.5, block["readback"]["exposureBias"], places=3)
        self.assertAlmostEqual(0.08, block["readback"]["ambientFloor"])
        md = (Path(self.tmp.name) / "L01_白盒报告.md").read_text(encoding="utf-8")
        self.assertIn("- 是否启用：是", md)
        self.assertIn("引擎回读", md)
        self.assertIn("引擎回读：太阳方位 135° / 高度 35° / 天光强度 1.2 / 曝光偏置 0.5 EV / 环境光下限 0.08", md)
        # floorLight 与下半球底色要写进报告
        self.assertIn("天光底色回读", md)
        self.assertIn("lower_hemisphere_is_black", md)
        self.assertIn("floorLight", md)
        self.assertIn("skyLowerHemisphereColor", block["readback"])
        self.assertIn("floorLight", block["readback"])

    def test_report_default_sunlight_block_when_not_passed(self):
        level_path = Path(self.tmp.name) / "L01_Level.json"
        level_path.write_text(json.dumps({"meta": {"levelId": "L01", "version": 1}}),
                              encoding="utf-8")
        doc = {"_source": "level", "_path": str(level_path), "meta": {"levelId": "L01"}}
        path = self.mod.write_report(doc, "/Game/Whitebox/L01", "b1", {}, 0.0, False)
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        self.assertEqual("uniform", payload["sunlight"]["mode"])
        self.assertFalse(payload["sunlight"]["enabled"])


if __name__ == "__main__":
    unittest.main()

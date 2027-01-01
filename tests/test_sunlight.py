# -*- coding: utf-8 -*-
"""整关自然光（sunlight，2026-12-27）：数据模型、构建包、校验与文档口径契约。"""

from __future__ import annotations

import copy
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"

# 改前基线（2026-12-27 记录）：老关卡缺省 sunlight 时 packageHash 必须逐字不变。
# 2026-12-31：夹具 L01 / D01 / N01 按新 schema 补了 monsterDesigns（投放点必须关联设计），
# packageHash 覆盖 monsterDesigns，因此这三个夹具的基线按新夹具重算；其余夹具逐字不变。
BASELINE_HASHES = {
    "D01_Level.json": "6c6f591f35ab30d6eb02e2e4c59a771de35c644163bfd4c9b5903bde79b24e8d",
    "H01_Level.json": "79dcf1887be19f9e2ff0e835638103505e29298d92d57dd0bd1c9984911eb99f",
    "K01_Level.json": "8f8a52a045a2ae8246eb951c1023a58509e3d7ed6b97038c44ae1ce1eeb6d8bb",
    "L01_Level.json": "d584b047511e92aa9a772f1b038ffb5726345ea398d04ec39fc1988e85a581f1",
    "L07_Level.json": "f9b2cf0c2911fbdc4f5da37935c4327ef2cc3963aa841c7a85ca4596a9c0c363",
    "N01_Level.json": "5de877b7401265dae7fa9bdc48e8c8e2d874f4973a6729f031529dbbe5879335",
    "Z01_legacy_minimal.json": "37e8be310d3b6c64fd128c64aa394c864a557b3be7c8606e3ab97f679ff83442",
}
# 改前基线：老关卡校验分级计数（P0 / P1 / P2），新增 sunlight 校验不得改动任何一项。
BASELINE_SUMMARY = {
    "D01_Level.json": {"P0": 0, "P1": 3, "P2": 0},
    "H01_Level.json": {"P0": 1, "P1": 4, "P2": 3},
    "K01_Level.json": {"P0": 0, "P1": 0, "P2": 3},
    "L01_Level.json": {"P0": 0, "P1": 0, "P2": 0},
    "L07_Level.json": {"P0": 0, "P1": 1, "P2": 1},
    "N01_Level.json": {"P0": 0, "P1": 0, "P2": 0},
    "Z01_legacy_minimal.json": {"P0": 0, "P1": 3, "P2": 0},
}

CUSTOM_PARAMS = {
    "sunAzimuthDeg": 135,
    "sunElevationDeg": 35,
    "skyIntensity": 1.2,
    "skyColor": [255, 240, 220],
    "exposureBias": 0.5,
    "ambientFloor": 0.08,
}


def demo():
    return json.loads(DEMO.read_text(encoding="utf-8-sig"))


def fixture(name):
    return json.loads((ROOT / "tests" / "fixtures" / name).read_text(encoding="utf-8-sig"))


def sunlight_issues(doc):
    return [it for it in vl.validate(doc) if it.code.startswith("SUNLIGHT_")]


def sunlight_codes(doc):
    return [it.code for it in sunlight_issues(doc)]


def with_sunlight(payload):
    doc = demo()
    doc["sunlight"] = copy.deepcopy(payload)
    return doc


class SunlightBaselineTest(unittest.TestCase):
    def test_old_fixtures_hash_unchanged_without_sunlight(self):
        for name, expected in BASELINE_HASHES.items():
            payload = bp.build(fixture(name))
            self.assertEqual(expected, payload["packageHash"], name + " 缺省 sunlight 时 packageHash 必须逐字不变")
            self.assertNotIn("sunlight", payload, name)
            self.assertNotIn("sunlight", payload["stats"], name)

    def test_old_fixtures_validation_summary_unchanged(self):
        for name, expected in BASELINE_SUMMARY.items():
            doc = fixture(name)
            self.assertEqual([], [it.code for it in vl.validate(doc) if it.code.startswith("SUNLIGHT_")], name)
            self.assertEqual(expected, vl.summarize(vl.validate(doc)), name + " 校验分级计数不得变化")

    def test_empty_or_bad_sunlight_never_changes_old_hash(self):
        base_hash = bp.build(demo())["packageHash"]
        for value in ({}, None, "natural"):
            doc = demo()
            doc["sunlight"] = value
            payload = bp.build(doc)
            self.assertNotIn("sunlight", payload, repr(value))
            self.assertEqual(base_hash, payload["packageHash"], repr(value))
        self.assertIsNone(bp.sunlight({"sunlight": {}}))
        self.assertIsNone(bp.sunlight({"sunlight": "natural"}))
        self.assertIsNone(bp.sunlight({}))


class SunlightValidationTest(unittest.TestCase):
    def test_valid_forms_have_no_sunlight_issue(self):
        for value in (
            {"mode": "uniform"},
            {"mode": "natural", "preset": "day"},
            {"mode": "natural", "preset": "night"},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS},
            # floorLight 可选：不写、写 0、写正数（不设上限）都放行
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "floorLight": 0},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "floorLight": 1.5},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "floorLight": 12345.678},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "floorLight": None},
            # sunIntensity 可选：不写、写 0、写正数（不设上限）都放行
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunIntensity": 0},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunIntensity": 4},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunIntensity": 12345.678},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunIntensity": None},
            # sunColor 可选：不写、写 0–255 的 [r,g,b]（含非整数归一 / null）都放行
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": [150, 180, 255]},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": [0, 0, 0]},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": [255, 255, 255]},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": [149.6, 180, 254.4]},
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": None},
            # 边界值都应放行
            {"mode": "natural", "preset": "custom", "sunAzimuthDeg": 0, "sunElevationDeg": 90,
             "skyIntensity": 0, "skyColor": [0, 0, 0], "exposureBias": -10, "ambientFloor": 0},
            {"mode": "natural", "preset": "custom", "sunAzimuthDeg": 360, "sunElevationDeg": 0,
             "skyIntensity": 100, "skyColor": [255, 255, 255], "exposureBias": 10, "ambientFloor": 1},
        ):
            self.assertEqual([], sunlight_codes(with_sunlight(value)), value)
        doc = demo()
        doc["sunlight"] = None
        self.assertEqual([], sunlight_codes(doc), "null 等同缺省")

    def test_sunlight_must_be_object(self):
        for value in ("natural", 3, [], True):
            issues = sunlight_issues(with_sunlight(value))
            self.assertEqual([("P1", "SUNLIGHT_BAD")],
                             [(it.level, it.code) for it in issues], repr(value))

    def test_mode_and_preset_unknown_are_p1(self):
        issues = sunlight_issues(with_sunlight({"mode": "bogus", "preset": "dusk"}))
        pairs = [(it.level, it.code) for it in issues]
        self.assertIn(("P1", "SUNLIGHT_MODE_UNKNOWN"), pairs)
        self.assertIn(("P1", "SUNLIGHT_PRESET_UNKNOWN"), pairs)

    def test_custom_requires_six_fields(self):
        issues = sunlight_issues(with_sunlight({"mode": "natural", "preset": "custom"}))
        self.assertEqual(6, len(issues))
        for it in issues:
            self.assertEqual(("P1", "SUNLIGHT_PARAM_MISSING"), (it.level, it.code))
        for key in CUSTOM_PARAMS:
            partial = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}
            partial.pop(key)
            issues = sunlight_issues(with_sunlight(partial))
            self.assertEqual([("P1", "SUNLIGHT_PARAM_MISSING")],
                             [(it.level, it.code) for it in issues], "缺 " + key)
            self.assertIn(key, issues[0].message)

    def test_custom_ranges_and_types(self):
        bad_values = {
            "sunAzimuthDeg": [-1, 361, "45", True],
            "sunElevationDeg": [-1, 91, "30", None],
            "skyIntensity": [-0.01, "1", False],
            "exposureBias": [-10.01, 10.01, "0"],
            "ambientFloor": [-0.01, 1.01, "0.1"],
        }
        for key, values in bad_values.items():
            for value in values:
                payload = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}
                payload[key] = value
                issues = sunlight_issues(with_sunlight(payload))
                expected = "SUNLIGHT_PARAM_MISSING" if value is None else "SUNLIGHT_PARAM_BAD"
                self.assertEqual([("P1", expected)],
                                 [(it.level, it.code) for it in issues], f"{key}={value!r}")
        for value in ([255, 0], [255, 0, 0, 0], [-1, 0, 0], [256, 0, 0], "white", [True, 0, 0],
                      [0, "1", 0]):
            payload = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "skyColor": value}
            issues = sunlight_issues(with_sunlight(payload))
            self.assertEqual([("P1", "SUNLIGHT_PARAM_BAD")],
                             [(it.level, it.code) for it in issues], f"skyColor={value!r}")

    def test_day_or_night_explicit_params_are_ignored_p2(self):
        payload = {"mode": "natural", "preset": "day", **CUSTOM_PARAMS}
        issues = sunlight_issues(with_sunlight(payload))
        self.assertEqual(6, len(issues))
        for it in issues:
            self.assertEqual(("P2", "SUNLIGHT_PARAM_IGNORED"), (it.level, it.code))
        night = {"mode": "natural", "preset": "night", "sunAzimuthDeg": 999}
        issues = sunlight_issues(with_sunlight(night))
        self.assertEqual([("P2", "SUNLIGHT_PARAM_IGNORED")], [(it.level, it.code) for it in issues])

    def test_unknown_field_is_p2(self):
        issues = sunlight_issues(with_sunlight(
            {"mode": "natural", "preset": "day", "moonColor": "#fff"}))
        self.assertEqual([("P2", "SUNLIGHT_UNKNOWN_FIELD")], [(it.level, it.code) for it in issues])

    def test_floor_light_is_optional_not_in_six_required(self):
        base = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}
        self.assertEqual([], sunlight_codes(with_sunlight(base)))
        issues = sunlight_issues(with_sunlight({"mode": "natural", "preset": "custom"}))
        self.assertEqual(6, len(issues), "仍然只缺六个必填字段")
        self.assertFalse(any("floorLight" in it.message for it in issues),
                         "floorLight 不算缺（不进六字段必填集合）")

    def test_floor_light_bad_values_are_p1(self):
        for value in (-0.01, "1.5", True, [1.5], {"v": 1}, float("nan"), float("inf")):
            payload = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "floorLight": value}
            issues = sunlight_issues(with_sunlight(payload))
            self.assertEqual([("P1", "SUNLIGHT_PARAM_BAD")],
                             [(it.level, it.code) for it in issues], repr(value))
            self.assertIn("floorLight", issues[0].message)

    def test_day_night_floor_light_is_ignored_p2(self):
        for preset in ("day", "night"):
            issues = sunlight_issues(with_sunlight(
                {"mode": "natural", "preset": preset, "floorLight": 1.5}))
            self.assertEqual([("P2", "SUNLIGHT_PARAM_IGNORED")],
                             [(it.level, it.code) for it in issues], preset)
            self.assertIn("floorLight", issues[0].message)

    def test_sun_intensity_is_optional_not_in_six_required(self):
        base = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}
        self.assertEqual([], sunlight_codes(with_sunlight(base)))
        issues = sunlight_issues(with_sunlight({"mode": "natural", "preset": "custom"}))
        self.assertEqual(6, len(issues), "仍然只缺六个必填字段")
        self.assertFalse(any("sunIntensity" in it.message for it in issues),
                         "sunIntensity 不算缺（不进六字段必填集合）")

    def test_sun_intensity_bad_values_are_p1(self):
        for value in (-0.01, "4", True, [4], {"v": 4}, float("nan"), float("inf")):
            payload = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunIntensity": value}
            issues = sunlight_issues(with_sunlight(payload))
            self.assertEqual([("P1", "SUNLIGHT_PARAM_BAD")],
                             [(it.level, it.code) for it in issues], repr(value))
            self.assertIn("sunIntensity", issues[0].message)

    def test_sun_color_is_optional_not_in_six_required(self):
        base = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}
        self.assertEqual([], sunlight_codes(with_sunlight(base)))
        issues = sunlight_issues(with_sunlight({"mode": "natural", "preset": "custom"}))
        self.assertEqual(6, len(issues), "仍然只缺六个必填字段")
        self.assertFalse(any("sunColor" in it.message for it in issues),
                         "sunColor 不算缺（不进六字段必填集合）")

    def test_sun_color_bad_values_are_p1(self):
        for value in ([-1, 0, 0], [0, 0, 256], [0, 0], [0, 0, 0, 0], "white", [True, 0, 0],
                      [0, "1", 0], [float("nan"), 0, 0], [float("inf"), 0, 0], [], 5, {}):
            payload = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": value}
            issues = sunlight_issues(with_sunlight(payload))
            self.assertEqual([("P1", "SUNLIGHT_PARAM_BAD")],
                             [(it.level, it.code) for it in issues], repr(value))
            self.assertIn("sunColor", issues[0].message)

    def test_day_night_sun_color_is_ignored_p2(self):
        for preset in ("day", "night"):
            issues = sunlight_issues(with_sunlight(
                {"mode": "natural", "preset": preset, "sunColor": [150, 180, 255]}))
            self.assertEqual([("P2", "SUNLIGHT_PARAM_IGNORED")],
                             [(it.level, it.code) for it in issues], preset)
            self.assertIn("sunColor", issues[0].message)

    def test_day_night_sun_intensity_is_ignored_p2(self):
        for preset in ("day", "night"):
            issues = sunlight_issues(with_sunlight(
                {"mode": "natural", "preset": preset, "sunIntensity": 4}))
            self.assertEqual([("P2", "SUNLIGHT_PARAM_IGNORED")],
                             [(it.level, it.code) for it in issues], preset)
            self.assertIn("sunIntensity", issues[0].message)


class SunlightPackageTest(unittest.TestCase):
    def test_old_level_has_no_sunlight_and_reports_empty(self):
        doc = demo()
        self.assertEqual([], [it.code for it in vl.validate(doc) if it.code.startswith("SUNLIGHT_")])
        self.assertIsNone(bp.sunlight(doc))
        self.assertNotIn("sunlight", bp.build(doc))

    def test_natural_day_and_night_inherit_verified(self):
        for preset in ("day", "night"):
            doc = with_sunlight({"mode": "natural", "preset": preset})
            payload = bp.build(doc)
            self.assertEqual({"mode": "natural", "preset": preset, "verified": True}, payload["sunlight"])
            self.assertEqual(1, payload["stats"]["sunlight"])
            self.assertNotEqual(bp.build(demo())["packageHash"], payload["packageHash"], "有自然光后哈希必须变")
            self.assertEqual(payload, bp.build(doc), "构建包必须确定性")

    def test_sunlight_only_enters_hash_when_present_and_changes_hash(self):
        base = bp.build(demo())
        day_doc = with_sunlight({"mode": "natural", "preset": "day"})
        night_doc = with_sunlight({"mode": "natural", "preset": "night"})
        self.assertNotEqual(bp.build(day_doc)["packageHash"], base["packageHash"])
        self.assertNotEqual(bp.build(day_doc)["packageHash"], bp.build(night_doc)["packageHash"])

    def test_custom_params_package_shape_and_normalization(self):
        raw = {
            "mode": "natural",
            "preset": "custom",
            "sunAzimuthDeg": 135.12345,
            "sunElevationDeg": 35.5,
            "skyIntensity": 1.23456,
            "skyColor": [254.6, 240, 220.4],
            "exposureBias": 0.5,
            "ambientFloor": 0.0804,
        }
        payload = bp.build(with_sunlight(raw))
        self.assertEqual({
            "mode": "natural",
            "preset": "custom",
            "verified": False,
            "params": {
                "sunAzimuthDeg": 135.123,
                "sunElevationDeg": 35.5,
                "skyIntensity": 1.235,
                "skyColor": [255, 240, 220],
                "exposureBias": 0.5,
                "ambientFloor": 0.08,
            },
        }, payload["sunlight"])
        self.assertEqual(1, payload["stats"]["sunlight"])

    def test_custom_bad_fields_are_dropped_from_package(self):
        raw = {"mode": "natural", "preset": "custom", "sunAzimuthDeg": 999,
               "sunElevationDeg": 35, "skyIntensity": 1.2,
               "skyColor": [300, 0, 0], "exposureBias": "x", "ambientFloor": 0.1}
        payload = bp.build(with_sunlight(raw))
        self.assertEqual({"mode": "natural", "preset": "custom", "verified": False,
                          "params": {"sunElevationDeg": 35.0, "skyIntensity": 1.2,
                                     "ambientFloor": 0.1}},
                         payload["sunlight"])
        # 一个合法字段都没有：不写 params 键
        payload = bp.build(with_sunlight({"mode": "natural", "preset": "custom"}))
        self.assertEqual({"mode": "natural", "preset": "custom", "verified": False}, payload["sunlight"])

    def test_day_night_explicit_fields_are_ignored_in_package(self):
        payload = bp.build(with_sunlight({"mode": "natural", "preset": "day", **CUSTOM_PARAMS}))
        self.assertEqual({"mode": "natural", "preset": "day", "verified": True}, payload["sunlight"])

    def test_bad_mode_or_preset_falls_back_to_defaults(self):
        payload = bp.build(with_sunlight({"mode": "bogus", "preset": "dusk"}))
        self.assertEqual({"mode": "uniform", "preset": "day", "verified": True}, payload["sunlight"])

    def test_uniform_mode_with_preset_still_carries_fields(self):
        payload = bp.build(with_sunlight({"mode": "uniform"}))
        self.assertEqual({"mode": "uniform", "preset": "day", "verified": True}, payload["sunlight"])
        self.assertEqual(1, payload["stats"]["sunlight"])

    def test_custom_floor_light_package_shape(self):
        raw = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "floorLight": 1.23456}
        payload = bp.build(with_sunlight(raw))
        self.assertEqual(1.235, payload["sunlight"]["params"]["floorLight"])
        # 不写就不出现（custom 六个字段的数据形状不变）
        payload = bp.build(with_sunlight({"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}))
        self.assertNotIn("floorLight", payload["sunlight"]["params"])
        # 非法不进 params
        for value in (-1, "1.5", None, True):
            payload = bp.build(with_sunlight(
                {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "floorLight": value}))
            self.assertNotIn("floorLight", payload["sunlight"]["params"], repr(value))
        # day / night 写了也不进包
        payload = bp.build(with_sunlight({"mode": "natural", "preset": "day", "floorLight": 1.5}))
        self.assertEqual({"mode": "natural", "preset": "day", "verified": True}, payload["sunlight"])
        # floorLight 变了哈希也要变（进 params 就进哈希）
        base = bp.build(with_sunlight({"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}))
        with_floor = bp.build(with_sunlight(
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "floorLight": 1.5}))
        self.assertNotEqual(base["packageHash"], with_floor["packageHash"])

    def test_custom_sun_intensity_package_shape(self):
        raw = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunIntensity": 4.12345}
        payload = bp.build(with_sunlight(raw))
        self.assertEqual(4.123, payload["sunlight"]["params"]["sunIntensity"])
        # 不写就不出现（缺省 = 不写这个键 = 保持引擎默认）
        payload = bp.build(with_sunlight({"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}))
        self.assertNotIn("sunIntensity", payload["sunlight"]["params"])
        # 非法不进 params
        for value in (-1, "4", None, True, float("nan"), float("inf")):
            payload = bp.build(with_sunlight(
                {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunIntensity": value}))
            self.assertNotIn("sunIntensity", payload["sunlight"]["params"], repr(value))
        # day / night 写了也不进包
        payload = bp.build(with_sunlight({"mode": "natural", "preset": "day", "sunIntensity": 4}))
        self.assertEqual({"mode": "natural", "preset": "day", "verified": True}, payload["sunlight"])
        # sunIntensity 变了哈希也要变（进 params 就进哈希）
        base = bp.build(with_sunlight({"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}))
        with_sun = bp.build(with_sunlight(
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunIntensity": 4}))
        self.assertNotEqual(base["packageHash"], with_sun["packageHash"])


    def test_custom_sun_color_package_shape(self):
        raw = {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": [149.6, 180, 254.4]}
        payload = bp.build(with_sunlight(raw))
        self.assertEqual([150, 180, 254], payload["sunlight"]["params"]["sunColor"])
        # 不写就不出现（缺省 = 不写这个键 = 不写方向光 light_color = 引擎默认白）
        payload = bp.build(with_sunlight({"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}))
        self.assertNotIn("sunColor", payload["sunlight"]["params"])
        # 非法不进 params
        for value in ([-1, 0, 0], [0, 0, 256], [0, 0], "white", None, True, [float("nan"), 0, 0]):
            payload = bp.build(with_sunlight(
                {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": value}))
            self.assertNotIn("sunColor", payload["sunlight"]["params"], repr(value))
        # day / night 写了也不进包
        payload = bp.build(with_sunlight(
            {"mode": "natural", "preset": "day", "sunColor": [150, 180, 255]}))
        self.assertEqual({"mode": "natural", "preset": "day", "verified": True}, payload["sunlight"])
        # sunColor 变了哈希也要变（进 params 就进哈希）
        base = bp.build(with_sunlight({"mode": "natural", "preset": "custom", **CUSTOM_PARAMS}))
        with_color = bp.build(with_sunlight(
            {"mode": "natural", "preset": "custom", **CUSTOM_PARAMS, "sunColor": [150, 180, 255]}))
        self.assertNotEqual(base["packageHash"], with_color["packageHash"])


class SunlightDocsContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.skill = (ROOT / "SKILL.md").read_text(encoding="utf-8-sig")
        cls.data = (ROOT / "references" / "data-model.md").read_text(encoding="utf-8-sig")
        cls.flow = (ROOT / "references" / "自然光流程.md").read_text(encoding="utf-8-sig")
        agents_path = ROOT / "AGENTS.md"
        cls.agents = agents_path.read_text(encoding="utf-8-sig") if agents_path.exists() else ""
        cls.readme = (ROOT / "README.md").read_text(encoding="utf-8-sig")

    def test_data_model_has_sunlight_schema(self):
        for phrase in ("### 3.22 整关自然光", "sunAzimuthDeg", "sunElevationDeg", "skyIntensity",
                       "skyColor", "exposureBias", "ambientFloor", "level-whitebox/sunlight/1",
                       "SUNLIGHT_PARAM_MISSING", "SUNLIGHT_PARAM_BAD", "SUNLIGHT_PARAM_IGNORED",
                       "SUNLIGHT_UNKNOWN_FIELD", "SUNLIGHT_MODE_UNKNOWN", "SUNLIGHT_PRESET_UNKNOWN",
                       "floorLight", "天光下半球底色", "lower_hemisphere_is_black", "lower_hemisphere_color",
                       "sunIntensity", "太阳方向光强度", "sunColor", "太阳方向光颜色", "light_color",
                       "四件套", "BuildWhiteboxTool/标尺/自然光.json"):
            self.assertIn(phrase, self.data, "data-model 缺少: " + phrase)
        self.assertIn("| `sunlight` | object | 否 |", self.data, "顶层字段表缺 sunlight 行")
        self.assertIn("`sunlight` | 整关自然光", self.data, "§3.20 构建包表缺 sunlight 行")

    def test_flow_doc_covers_seven_decisions(self):
        for phrase in ("不做逐区、不涉及窗与开口", "uniform", "natural", "阴影处都不得死黑",
                       "天光不遮蔽", "ambientFloor", "exposureBias", "已验证自然光参数",
                       "未验证", "标尺关", "户外展台", "R09 室内天花板", "蹲伏矮门",
                       "不写死数值", "LW_SHOT", "太阳罗盘箭头", "引导目标高亮描边",
                       "工作台只作预览", "不参与验收", "验收只认 UE 截图", "不新增阶段编号",
                       "体积光", "昼夜", "不动 `light`", "floorLight", "sunIntensity",
                       "sunColor", "太阳方向光颜色",
                       "四件套", "天光下半球底色"):
            self.assertIn(phrase, self.flow, "自然光流程.md 缺少: " + phrase)
        for heading in ("## 5. 验收（只在标尺关）", "## 6. 覆盖后「未验证」的判定与留痕",
                        "## 7. 失败与恢复", "## 8. 工作台只做预览（硬口径）", "## 9. 不做清单"):
            self.assertIn(heading, self.flow, "自然光流程.md 缺章节: " + heading)

    def test_skill_hard_rules_are_continuous_through_31(self):
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        nums = [int(m.group(1)) for m in re.finditer(r"^(\d+)\.\s+\*\*", rules, re.M)]
        self.assertEqual(list(range(1, 32)), nums, "硬规则应为 1–31 且连续")
        self.assertIn("29. **整关自然光只一套参数（2026-12-27）**", rules)
        self.assertIn("30. **自然光只认标尺关 UE 截图验收（2026-12-27）**", rules)
        for phrase in ("## 自然光（整关 · 2026-12-27，不新增阶段编号）",
                       "references/自然光流程.md", "preset: \"custom\"", "工作台只作预览"):
            self.assertIn(phrase, self.skill, "SKILL.md 缺少: " + phrase)

    def test_agents_readme_and_fields_are_consistent(self):
        if self.agents:
            self.assertIn("现有 31 条硬规则", self.agents)
            self.assertIn("整关自然光", self.agents)
            self.assertIn("references/自然光流程.md", self.agents)
            self.assertIn("floorLight", self.agents, "AGENTS.md 缺 floorLight")
        for key in bp.SUNLIGHT_PARAM_KEYS + bp.SUNLIGHT_OPTIONAL_KEYS:
            self.assertIn(key, self.flow, "自然光流程.md 缺字段: " + key)
        self.assertIn("floorLight", self.data, "data-model 缺 floorLight 字段行")
        self.assertIn("floorLight", self.skill, "SKILL.md 缺 floorLight")
        for label, text in (("data-model", self.data), ("SKILL.md", self.skill),
                            ("自然光流程.md", self.flow)):
            self.assertIn("sunIntensity", text, label + " 缺 sunIntensity")
            self.assertIn("sunColor", text, label + " 缺 sunColor")
        if self.agents:
            for phrase in ("sunlight", "uniform", "natural", "标尺关", "只认 UE 截图"):
                self.assertIn(phrase, self.agents, "AGENTS.md 缺口径: " + phrase)
        self.assertEqual(tuple(bp.SUNLIGHT_PARAM_KEYS), tuple(vl.SUNLIGHT_PARAM_KEYS))
        self.assertEqual(dict(bp.SUNLIGHT_RANGES), dict(vl.SUNLIGHT_RANGES))
        self.assertEqual(set(bp.SUNLIGHT_MODES), vl.SUNLIGHT_MODES)
        self.assertEqual(set(bp.SUNLIGHT_PRESETS), vl.SUNLIGHT_PRESETS)


if __name__ == "__main__":
    unittest.main()

# -*- coding: utf-8 -*-
"""TASK-059 光源批 1：照明类型表、校验规则码、构建包 lights[] 与样式扩展性。"""

from __future__ import annotations

import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import light_types as lt  # noqa: E402
import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def doc_with(markers):
    return {
        "schema": "level-whitebox/1",
        "meta": {"levelId": "T"},
        "areas": [],
        "birdseye": {"shapes": [], "markers": markers},
    }


def light_codes(doc):
    return [issue.code for issue in vl.validate(doc) if issue.code.startswith("LIGHT_")]


class LightTypesTableTest(unittest.TestCase):
    def test_table_has_four_types_and_expected_styles(self):
        rows = {(row["type"], m["style"]): (row, m) for row in lt.types() for m in row["styles"]}
        expected = {
            ("street_lamp", "default"): ("ground", "builtin.light.street_lamp_a", 60, [255, 190, 95], 8, True, 0),
            ("bollard", "default"): ("ground", "builtin.light.bollard_a", 7, [255, 190, 95], 4, True, 0),
            ("wall_light", "lamp"): ("wall", "builtin.light.wall_lamp_a", 6, [255, 190, 95], 5, False, 2.4),
            ("wall_light", "torch"): ("wall", "builtin.light.wall_torch_a", 6, [255, 110, 35], 5, False, 2.2),
            ("campfire", "default"): ("ground", "builtin.light.campfire_a", 8, [255, 110, 35], 7, True, 0),
        }
        self.assertEqual(set(rows), set(expected))
        for key, (mount, model, intensity, color, range_m, blocks, height_m) in expected.items():
            row, style = rows[key]
            self.assertEqual(row["mount"], mount, key)
            self.assertEqual(style["model"], model, key)
            self.assertEqual(style["light"], {"intensityCd": intensity, "color": color, "rangeM": range_m}, key)
            self.assertIs(style["blocks"], blocks, key)
            self.assertEqual(float(style["mountHeightM"]), height_m, key)
            self.assertEqual(len(style["size"]), 3, key)
            self.assertTrue(all(v > 0 for v in style["size"]), key)

    def test_resolve_defaults_and_overrides(self):
        base = lt.resolve("street_lamp")
        self.assertEqual(base["style"], "default")
        self.assertEqual(base["light"], {"intensityCd": 60, "color": [255, 190, 95], "rangeM": 8})
        self.assertEqual(base["mount"], "ground")
        self.assertIsNone(lt.resolve("wall_light"), "壁灯缺样式不可解析（校验器报 LIGHT_STYLE_REQUIRED）")
        self.assertEqual(lt.resolve("wall_light", "torch")["style"], "torch")
        self.assertIsNone(lt.resolve("no_such_type"))
        self.assertIsNone(lt.resolve("bollard", "no_such_style"))
        over = lt.resolve("bollard", None, {"lintensity": 12, "lcolor": [10, 20, 30], "lrange": 9})
        self.assertEqual(over["light"], {"intensityCd": 12, "color": [10, 20, 30], "rangeM": 9})
        bad = lt.resolve("bollard", None, {"lintensity": "x", "lcolor": [300, 0, 0], "lrange": -1})
        self.assertEqual(bad["light"], {"intensityCd": 7, "color": [255, 190, 95], "rangeM": 4},
                         "坏覆盖值要退回类型表默认")


class LightValidationTest(unittest.TestCase):
    def test_unknown_type(self):
        codes = light_codes(doc_with([{"id": "L1", "kind": "light", "pos": [0, 0, 0], "attrs": {"ltype": "nope"}}]))
        self.assertIn("LIGHT_TYPE_UNKNOWN", codes)
        self.assertIn("LIGHT_TYPE_UNKNOWN", light_codes(doc_with([{"id": "L1", "kind": "light", "pos": [0, 0, 0]}])))

    def test_unknown_style(self):
        codes = light_codes(doc_with([
            {"id": "L1", "kind": "light", "pos": [0, 0, 0], "attrs": {"ltype": "bollard", "lstyle": "nope"}},
        ]))
        self.assertEqual(codes, ["LIGHT_STYLE_UNKNOWN"])

    def test_wall_requires_style_and_host(self):
        missing = light_codes(doc_with([
            {"id": "L1", "kind": "light", "pos": [0, 0, 0], "attrs": {"ltype": "wall_light"}},
        ]))
        self.assertIn("LIGHT_STYLE_REQUIRED", missing)
        self.assertIn("LIGHT_HOST_MISSING", missing)
        no_host = light_codes(doc_with([
            {"id": "L1", "kind": "light", "pos": [0, 0, 0], "attrs": {"ltype": "wall_light", "lstyle": "lamp"}},
        ]))
        self.assertEqual(no_host, ["LIGHT_HOST_MISSING"])
        ok = light_codes(doc_with([
            {"id": "L1", "kind": "light", "pos": [1, 2, 0],
             "attrs": {"ltype": "wall_light", "lstyle": "lamp", "host": ["T1", "n", 0, 0.5]}},
        ]))
        self.assertEqual(ok, [])

    def test_ground_lights_need_no_style_or_host(self):
        doc = doc_with([
            {"id": "L1", "kind": "light", "pos": [0, 0, 0], "attrs": {"ltype": "street_lamp"}},
            {"id": "L2", "kind": "light", "pos": [2, 0, 0], "attrs": {"ltype": "campfire", "lstyle": "default"}},
        ])
        self.assertEqual(light_codes(doc), [])


class LightPackageTest(unittest.TestCase):
    def test_lights_payload_fields_and_overrides(self):
        doc = doc_with([
            {"id": "L2", "kind": "light", "pos": [1.23456, 2, 0], "areaId": "A1",
             "attrs": {"ltype": "wall_light", "lstyle": "torch", "rot": 270, "host": ["T1", "n", 0, 0.5],
                       "lintensity": 9, "lcolor": [1, 2, 3], "lrange": 6}},
            {"id": "L1", "kind": "light", "pos": [0, 0, 0],
             "attrs": {"ltype": "street_lamp", "rot": 45}},
            {"id": "LX", "kind": "light", "pos": [0, 0, 0], "attrs": {"ltype": "bogus"}},
        ])
        lamps = bp.lights(doc)
        self.assertEqual([item["id"] for item in lamps], ["L1", "L2"], "按 id 排序；未知类型不进构建包")
        lamp = lamps[0]
        self.assertEqual(set(lamp), {"id", "type", "style", "model", "pos", "rot", "mount",
                                     "mountHeightM", "blocks", "light"})
        self.assertEqual(lamp["type"], "street_lamp")
        self.assertEqual(lamp["style"], "default")
        self.assertEqual(lamp["model"], "builtin.light.street_lamp_a")
        self.assertEqual(lamp["mount"], "ground")
        self.assertEqual(lamp["blocks"], True)
        self.assertEqual(lamp["rot"], 45)
        self.assertEqual(lamp["light"], {"intensityCd": 60.0, "color": [255, 190, 95], "rangeM": 8.0})
        wall = lamps[1]
        self.assertEqual(wall["mount"], "wall")
        self.assertEqual(wall["style"], "torch")
        self.assertEqual(wall["mountHeightM"], 2.2)
        self.assertEqual(wall["blocks"], False)
        self.assertEqual(wall["light"], {"intensityCd": 9.0, "color": [1, 2, 3], "rangeM": 6.0})
        self.assertEqual(wall["host"], {"tool": "T1", "side": "n", "seg": 0, "t": 0.5})
        self.assertEqual(wall["pos"], [1.235, 2.0, 0.0])

    def test_old_level_hash_unchanged_and_lights_only_enter_hash_when_present(self):
        doc = json.loads(DEMO.read_text(encoding="utf-8"))
        self.assertEqual([], bp.build(doc)["lights"], "老关卡缺省 = 空数组")
        self.assertEqual(
            "d584b047511e92aa9a772f1b038ffb5726345ea398d04ec39fc1988e85a581f1",
            bp.build(doc)["packageHash"],
            "老关卡 packageHash 逐字不变",
        )
        with_light = copy.deepcopy(doc)
        with_light["birdseye"]["markers"].append(
            {"id": "ML1", "kind": "light", "areaId": "A2", "pos": [50, 2, 0], "attrs": {"ltype": "campfire"}})
        payload = bp.build(with_light)
        self.assertEqual(1, len(payload["lights"]))
        self.assertEqual(1, payload["stats"]["lights"])
        self.assertNotEqual(bp.build(doc)["packageHash"], payload["packageHash"], "有灯后哈希必须变")


class LightExtensibilityTest(unittest.TestCase):
    def test_new_style_only_needs_the_table(self):
        """加一条新样式只改 light-types.json 一处：校验与构建包自动认（无需改代码）。"""
        data = lt.load()
        bollard = next(row for row in data["types"] if row["type"] == "bollard")
        bollard["styles"].append({
            "style": "lantern_x", "label": "新样式", "model": "builtin.light.bollard_a",
            "glow": "warm", "light": {"intensityCd": 5, "color": [255, 200, 100], "rangeM": 3},
            "blocks": True, "mountHeightM": 0, "size": [0.5, 0.5, 1.13],
        })
        with tempfile.TemporaryDirectory() as tmp:
            table = Path(tmp) / "light-types.json"
            table.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            original = lt.TABLE_PATH
            lt.TABLE_PATH = table
            try:
                doc = doc_with([{"id": "L1", "kind": "light", "pos": [0, 0, 0],
                                 "attrs": {"ltype": "bollard", "lstyle": "lantern_x"}}])
                self.assertEqual([], light_codes(doc), "新增样式应被校验直接认")
                lamps = bp.lights(doc)
                self.assertEqual(1, len(lamps))
                self.assertEqual(lamps[0]["style"], "lantern_x")
                self.assertEqual(lamps[0]["light"]["intensityCd"], 5.0)
            finally:
                lt.TABLE_PATH = original
        # 界面 / 校验代码里不得硬编码样式清单（lamp / torch 只出现在类型表里）
        validate_src = (ROOT / "scripts" / "validate_layout.py").read_text(encoding="utf-8-sig")
        for style_id in ("lamp", "torch", "wall_lamp_a"):
            self.assertNotIn('"' + style_id + '"', validate_src)
        for rel in ("workbench/src/renderer/panels.js", "workbench/src/shared/markers.js"):
            src = (ROOT / rel).read_text(encoding="utf-8-sig")
            self.assertNotIn("'torch'", src, rel + " 不得硬编码样式清单")
            self.assertNotIn("'lamp'", src, rel + " 不得硬编码样式清单")


if __name__ == "__main__":
    unittest.main()

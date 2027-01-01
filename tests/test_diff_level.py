#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""diff_level 的单元测试。"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import diff_level as dl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


class DiffTest(unittest.TestCase):
    def test_identical_has_no_changes(self):
        result = dl.diff(demo(), demo())
        self.assertEqual(0, sum(result["counts"].values()))
        self.assertEqual([], result["affectedAreas"])

    def test_view_state_is_ignored(self):
        after = copy.deepcopy(demo())
        after["flow"]["nodes"][0]["ui"] = {"x": 10, "y": 20}
        result = dl.diff(demo(), after)
        self.assertEqual(0, sum(result["counts"].values()))

    def test_appearance_is_ignored(self):
        """颜色透明度 / view 只影响工作台显示，不算设计变更。"""
        after = copy.deepcopy(demo())
        after.setdefault("legend", {}).setdefault("floor", {})["opacity2d"] = 0.2
        after["legend"]["floor"]["opacity3d"] = 0.8
        after["view"] = {"overlay": {"area": {"opacity2d": 0.5}}}
        result = dl.diff(demo(), after)
        self.assertEqual(0, sum(result["counts"].values()))

    def test_node_moved_between_areas(self):
        after = copy.deepcopy(demo())
        for node in after["flow"]["nodes"]:
            if node["id"] == "N4":
                node["areaId"] = "A3"
        result = dl.diff(demo(), after)
        self.assertEqual(1, result["counts"]["changed"])
        self.assertIn("A2", result["affectedAreas"])
        self.assertIn("A3", result["affectedAreas"])
        change = [c for c in result["changes"] if c["id"] == "N4"][0]
        self.assertEqual("A2", change["areaFrom"])

    def test_shape_removed(self):
        after = copy.deepcopy(demo())
        after["birdseye"]["shapes"] = [s for s in after["birdseye"]["shapes"] if s["id"] != "S9"]
        result = dl.diff(demo(), after)
        self.assertEqual(1, result["counts"]["removed"])
        self.assertIn("A1", result["affectedAreas"])

    def test_shape_moved(self):
        after = copy.deepcopy(demo())
        for shape in after["birdseye"]["shapes"]:
            if shape["id"] == "S9":
                shape["aabb"] = [22, 24, -1, 1, 0, 2]
        result = dl.diff(demo(), after)
        self.assertEqual(1, result["counts"]["moved"])
        change = [c for c in result["changes"] if c["id"] == "S9"][0]
        self.assertEqual(["aabb"], change["fields"])

    def test_area_removed_affects_area(self):
        after = copy.deepcopy(demo())
        after["areas"] = [a for a in after["areas"] if a["id"] != "A4"]
        result = dl.diff(demo(), after)
        self.assertIn("A4", result["affectedAreas"])

    def test_topology_link_direction_changed(self):
        after = copy.deepcopy(demo())
        after["topology"]["links"][1]["direction"] = "one-way"
        result = dl.diff(demo(), after)
        self.assertEqual(1, result["counts"]["changed"])
        change = [c for c in result["changes"] if c["kind"] == "topo_link"][0]
        self.assertEqual(["direction"], change["fields"])
        self.assertIn("A2", result["affectedAreas"])

    def test_topology_exit_gate_changed(self):
        after = copy.deepcopy(demo())
        after["topology"]["exits"][0]["gate"] = "locked"
        after["topology"]["exits"][0]["unlock"] = "完成关卡目标"
        result = dl.diff(demo(), after)
        self.assertIn("topo_exit", [c["kind"] for c in result["changes"]])

    def test_summary_mentions_affected_areas(self):
        after = copy.deepcopy(demo())
        for node in after["flow"]["nodes"]:
            if node["id"] == "N4":
                node["areaId"] = "A3"
        result = dl.diff(demo(), after)
        text = dl.summarize(result, after)
        self.assertIn("受影响区域", text)
        self.assertIn("A3", text)


if __name__ == "__main__":
    unittest.main(verbosity=2)

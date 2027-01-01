#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""剔除（2026-12-16）的跨语言契约：
- 校验器认 cut 工具（字段 / 宿主）；
- 构建包不收剔除标记（它挖掉的几何已经不在墙 / 栏杆里）；
- 五处 kind 表 + 图例表同步（见 test_kind_contract.py）。
"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import validate_layout as vl  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "L01_Level.json"


def base():
    return json.loads(FIXTURE.read_text(encoding="utf-8-sig"))


def with_cut(doc=None, **overrides):
    doc = copy.deepcopy(doc) if doc is not None else base()
    area_id = doc["areas"][0]["id"]
    cx, cy, cz = 1.0, 1.0, 1.5
    tool = {
        "id": "T900", "type": "cut", "areaId": area_id,
        "center": [cx, cy, cz], "yaw": 0, "width": 1.2, "height": 1.2, "host": None,
    }
    tool.update(overrides)
    doc.setdefault("birdseye", {}).setdefault("tools", []).append(tool)
    doc["birdseye"].setdefault("shapes", []).append({
        "id": "S900", "kind": "cut", "areaId": area_id,
        "aabb": [cx - 0.6, cx + 0.6, cy - 0.02, cy + 0.02, cz - 0.6, cz + 0.6],
        "obb": {"center": [cx, cy, cz], "size": [1.2, 0.04, 1.2], "yaw": 0, "pitch": 0, "roll": 0},
        "rot": 0, "note": "", "group": "tool:T900", "tool": "T900", "part": "panel",
    })
    return doc


class CutContractTest(unittest.TestCase):
    def test_validate_accepts_a_well_formed_cut(self):
        doc = with_cut()
        issues = [i for i in vl.validate(doc) if i.level == "P1" and i.ref_id in ("T900", "S900")]
        self.assertEqual(issues, [], [i.message for i in issues])
        self.assertNotIn("ENUM_UNKNOWN", [i.code for i in vl.validate(doc) if i.ref_id == "S900"])

    def test_validate_rejects_bad_cut_fields(self):
        bad = with_cut(width=-1)
        failures = [i for i in vl.validate(bad) if i.ref_id == "T900" and i.code == "TOOL_BAD"]
        self.assertTrue(failures, "width 为负要报 TOOL_BAD")
        bad = with_cut(center=[1, 2])
        self.assertTrue([i for i in vl.validate(bad) if i.ref_id == "T900" and i.code == "TOOL_BAD"])
        bad = with_cut(host={"tool": "T_DOES_NOT_EXIST"})
        self.assertTrue([i for i in vl.validate(bad) if i.ref_id == "T900" and i.code == "TOOL_BAD"])

    def test_validate_accepts_cut_host_on_a_real_tool(self):
        doc = copy.deepcopy(base())
        area_id = doc["areas"][0]["id"]
        doc["birdseye"]["tools"] = [{
            "id": "T1", "type": "room", "areaId": area_id,
            "footprint": [0, 4, 0, 4], "center": [2, 2], "width": 4, "depth": 4, "yaw": 0,
            "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
        }]
        doc = with_cut(doc, host={"tool": "T1"})
        failures = [i for i in vl.validate(doc) if i.ref_id == "T900" and i.code == "TOOL_BAD"]
        self.assertEqual(failures, [], [i.message for i in failures])

    def test_build_package_skips_cut_marker(self):
        plain = base()
        doc = with_cut(plain)
        payload = bp.build(doc)
        ids = {item["id"] for item in payload["primitives"]}
        self.assertNotIn("S900", ids, "剔除标记不进构建包")
        self.assertEqual(payload["stats"]["primitives"], len(plain["birdseye"]["shapes"]))

    def test_kind_tables_and_legends_include_cut(self):
        self.assertIn("cut", vl.SHAPE_KINDS)
        self.assertIn("cut", bp.SHAPE_KINDS)
        self.assertIn("cut", vl.TOOL_TYPES)
        self.assertIn("cut", vl.default_legend())
        self.assertIn("cut", bp.DEFAULT_LEGEND)

    def test_validate_accepts_floor_cut_on_deck_host(self):
        doc = copy.deepcopy(base())
        area_id = doc["areas"][0]["id"]
        doc["birdseye"].setdefault("tools", []).append({
            "id": "T_DECK", "type": "deck", "areaId": area_id,
            "footprint": [0, 4, 0, 4], "height": 3, "thickness": 0.2, "z": 0,
        })
        doc = with_cut(doc, plane="floor", center=[2.0, 2.0, 3.0], host={"tool": "T_DECK"})
        failures = [i for i in vl.validate(doc) if i.ref_id == "T900" and i.code == "TOOL_BAD"]
        self.assertEqual(failures, [], [i.message for i in failures])

    def test_validate_accepts_floor_cut_on_room_host_and_rejects_bad_plane(self):
        doc = copy.deepcopy(base())
        area_id = doc["areas"][0]["id"]
        doc["birdseye"]["tools"] = [{
            "id": "T1", "type": "room", "areaId": area_id,
            "footprint": [0, 4, 0, 4], "center": [2, 2], "width": 4, "depth": 4, "yaw": 0,
            "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
        }]
        doc = with_cut(doc, plane="floor", center=[2.0, 2.0, 0.0], host={"tool": "T1"})
        failures = [i for i in vl.validate(doc) if i.ref_id == "T900" and i.code == "TOOL_BAD"]
        self.assertEqual(failures, [], [i.message for i in failures])
        bad = with_cut(plane="ceiling")
        self.assertTrue([i for i in vl.validate(bad) if i.ref_id == "T900" and i.code == "TOOL_BAD"])

    def test_validate_only_deck_is_extra_floor_cut_host(self):
        doc = copy.deepcopy(base())
        area_id = doc["areas"][0]["id"]
        doc["birdseye"].setdefault("tools", []).append({
            "id": "T_DECK", "type": "deck", "areaId": area_id,
            "footprint": [0, 4, 0, 4], "height": 3, "thickness": 0.2, "z": 0,
        })
        # 墙面剔除（plane 缺省 wall）不能挂到装饰·平台上
        wall_cut = with_cut(doc, host={"tool": "T_DECK"})
        self.assertTrue([i for i in vl.validate(wall_cut) if i.ref_id == "T900" and i.code == "TOOL_BAD"])


if __name__ == "__main__":
    unittest.main(verbosity=2)

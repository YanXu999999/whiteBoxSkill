#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""可交互门（批次②a）契约：mechdoor 工具类型在 Python 侧也认、校验不报新错码、
留白常量与门01 的 paramSpecs 一致。"""
from __future__ import annotations

import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import new_level  # noqa: E402
import prototype_library as pl  # noqa: E402
import validate_layout as vl  # noqa: E402

LEVELTOOLS_JS = (ROOT / "workbench" / "src" / "shared" / "leveltools.js").read_text(encoding="utf-8-sig")
CATALOG = json.loads((ROOT / "builtin-prototypes" / "原型清单.json").read_text(encoding="utf-8-sig"))
DOOR01 = next(e for e in CATALOG["entries"] if e["id"] == "mech.door01")


def add_room_and_mechdoor(doc):
    """给新建关卡塞一间房 + 一扇可交互门 + 一处 机关_门01 落点（字段与工作台写出来的一致）。"""
    doc["metrics"] = doc.get("metrics") or {"capsuleRadius": 42, "capsuleHalfHeight": 96}
    doc["areas"] = [{"id": "A1", "name": "门厅", "aabb": [-5, 15, -5, 20, 0, 8]}]
    shapes = [
        ("S1", "floor", [0, 10, 0, 10, -0.4, 0], "floor"),
        ("S2", "wall", [0, 4.48, 0, 0.3, 0, 3], "wall:s:seg:0"),
        ("S3", "wall", [5.52, 10, 0, 0.3, 0, 3], "wall:s:seg:1"),
        ("S4", "wall", [4.48, 5.52, 0, 0.3, 2.02, 3], "wall:s:head:T2"),
        ("S5", "wall", [0, 10, 9.7, 10, 0, 3], "wall:n:seg:0"),
        ("S6", "wall", [0, 0.3, 0.3, 9.7, 0, 3], "wall:w:seg:0"),
        ("S7", "wall", [9.7, 10, 0.3, 9.7, 0, 3], "wall:e:seg:0"),
    ]
    doc["birdseye"] = {
        "tools": [
            {"id": "T1", "type": "room", "areaId": "A1", "footprint": [0, 10, 0, 10],
             "center": [5, 5], "width": 10, "depth": 10, "yaw": 0, "z": 0,
             "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4},
            {"id": "T2", "type": "mechdoor", "areaId": "A1", "center": [5, 0.15], "axis": "x",
             "width": 1.04, "height": 2.02, "thickness": 0.08, "z": 0,
             "host": {"tool": "T1", "side": "s", "seg": 0}, "t": 0.5,
             "placementId": "PP01", "sizeOverride": False},
        ],
        "shapes": [
            {"id": sid, "kind": kind, "aabb": aabb, "rot": 0, "group": "tool:T1", "tool": "T1",
             "part": part, "areaId": "A1"}
            for sid, kind, aabb, part in shapes
        ],
        "markers": [],
    }
    doc["prototypes"]["placements"].append({
        "id": "PP01", "copyId": "BI01", "needId": "PN01", "partId": "",
        "pos": [5, 0.15, 0], "yaw": 0, "note": "", "initialState": "closed",
        "params": {"doorWidth": 104, "doorHeight": 202, "doorThickness": 8,
                   "openAngle": 100, "openTime": 0.6, "interactRadius": 250},
        "controls": [], "tested": False, "doorToolId": "T2",
    })
    return doc


def codes(issues):
    return [str(it.code) for it in issues]


class MechDoorContractTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.project = Path(self.tmp.name) / "projectM"
        self.project.mkdir()
        out = new_level.create_level(str(self.project), "T01", name="可交互门契约")
        self.doc = pl.read_json(out["levelFile"])
        self.pdata = pl.load_project(str(self.project))

    def tearDown(self):
        self.tmp.cleanup()

    def test_mechdoor_registered_in_validator_and_docs(self):
        self.assertIn("mechdoor", vl.TOOL_TYPES)
        self.assertIn("mechdoor", LEVELTOOLS_JS)
        self.assertNotIn("mechdoor", vl.SHAPE_KINDS, "可交互门不物化门板：不新增 shape.kind")

    def test_validate_layout_has_no_new_error_codes_for_mechdoor(self):
        doc = add_room_and_mechdoor(self.doc)
        issues = vl.validate(doc)
        found = codes(issues)
        self.assertNotIn("TOOL_BAD", found, [it.as_dict() for it in issues if it.code == "TOOL_BAD"])
        touched = [it.as_dict() for it in issues if str(it.ref_id or "") in ("T2", "PP01")]
        self.assertEqual([], touched, "可交互门 / 它的落点不该触发校验问题")

    def test_check_level_reports_only_the_design_soft_hint(self):
        doc = add_room_and_mechdoor(self.doc)
        issues = pl.validate_level_links(doc, self.pdata)
        other = [txt for txt in issues if not txt.startswith("MECHANISM_DESIGN_INCOMPLETE")]
        self.assertEqual([], other, "含可交互门的关卡不该有新错误码")
        self.assertTrue(any(txt.startswith("MECHANISM_DESIGN_INCOMPLETE") for txt in issues))

    def test_lint_free_with_json_schema_of_new_level(self):
        """新建关卡 + 可交互门整体过一遍 normalize，不改掉可交互门的字段。"""
        doc = add_room_and_mechdoor(self.doc)
        normalized = vl.normalize(json.loads(json.dumps(doc)))
        tool = next(t for t in normalized["birdseye"]["tools"] if t["id"] == "T2")
        self.assertEqual(tool["type"], "mechdoor")
        self.assertEqual(tool["placementId"], "PP01")
        self.assertIs(tool["sizeOverride"], False)
        placement = normalized["prototypes"]["placements"][0]
        self.assertEqual(placement["doorToolId"], "T2")
        self.assertEqual(placement["params"]["doorWidth"], 104)


class MechDoorConstantsTest(unittest.TestCase):
    """留白 / 上下限常量必须与门01 的 paramSpecs 同口径（JS 单一来源不漂开）。"""

    def test_clearances_are_named_constants(self):
        self.assertRegex(LEVELTOOLS_JS, r"export const MECH_DOOR_LINTEL = 0\.2;")
        self.assertRegex(LEVELTOOLS_JS, r"export const MECH_DOOR_JAMB = 0\.4;")
        self.assertRegex(LEVELTOOLS_JS, r"export const MECH_DOOR_TYPE = 'mechdoor';")
        self.assertRegex(LEVELTOOLS_JS, r"export const MECH_DOOR_PROTO_NAME = '机关_门01';")

    def test_param_limits_match_door01_specs(self):
        block = LEVELTOOLS_JS[LEVELTOOLS_JS.index("export const MECH_DOOR_PARAM_LIMITS"):]
        block = block[:block.index("});")]
        specs = {s["key"]: s for s in DOOR01["paramSpecs"]}
        for key in ("doorWidth", "doorHeight", "doorThickness"):
            m = re.search(key + r": Object\.freeze\(\{ min: (\d+), max: (\d+) \}\)", block)
            self.assertIsNotNone(m, "JS 常量缺 " + key)
            self.assertEqual(int(m.group(1)), int(specs[key]["min"]), key + " 下限")
            self.assertEqual(int(m.group(2)), int(specs[key]["max"]), key + " 上限")

    def test_behavior_defaults_match_door01_specs(self):
        block = LEVELTOOLS_JS[LEVELTOOLS_JS.index("export const MECH_DOOR_BEHAVIOR_DEFAULTS"):]
        block = block[:block.index("});")]
        specs = {s["key"]: s for s in DOOR01["paramSpecs"]}
        for key in ("doorThickness", "openAngle", "openTime", "interactRadius"):
            m = re.search(key + r": ([0-9.]+)", block)
            self.assertIsNotNone(m, "JS 默认值缺 " + key)
            self.assertEqual(float(m.group(1)), float(specs[key]["default"]), key + " 默认值")

    def test_door01_initial_state_constant(self):
        self.assertIn("initialState: 'closed'", LEVELTOOLS_JS)
        self.assertEqual(DOOR01["defaultState"], "closed")


if __name__ == "__main__":
    unittest.main(verbosity=2)

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""楼梯工具（2026-12-17）：两点路径（直线 / 圆弧）+ 单级高 / 单级步长；构建包透传 stairSteps。"""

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
import level_source as ls  # noqa: E402
import validate_layout as vl  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "L01_Level.json"


def fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8-sig"))


def stair_tool(**extra) -> dict:
    tool = {
        "id": "T01", "type": "stair", "areaId": "A1",
        "path": [[4, 0], [8, 0]],
        "width": 1.2, "stepHeight": 0.2, "stepRun": 0.2,
        "mode": "straight", "curveAngle": 90, "curveSide": "left", "z": 0,
    }
    tool.update(extra)
    return tool


def codes(issues):
    return [str(getattr(issue, "code", "")) for issue in issues]


class StairToolSchemaTest(unittest.TestCase):
    def test_valid_straight_and_arc_tools_have_no_validation_errors(self):
        for extra in ({}, {"mode": "arc", "curveAngle": 90, "curveSide": "right"}):
            doc = fixture()
            doc["birdseye"]["tools"] = [stair_tool(**extra)]
            self.assertEqual([], [str(x) for x in vl.validate(doc)])

    def test_bad_path_and_enums_are_rejected(self):
        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(path=[[4, 0]])]
        self.assertIn("TOOL_BAD", codes(vl.validate(doc)))

        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(mode="spiral")]
        self.assertIn("TOOL_BAD", codes(vl.validate(doc)))

        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(curveAngle=270)]
        self.assertIn("TOOL_BAD", codes(vl.validate(doc)))

        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(stepHeight=0)]
        self.assertIn("TOOL_BAD", codes(vl.validate(doc)))

    def test_tool_backed_stair_uses_step_height_not_old_whole_slope_rule(self):
        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool()]
        doc["birdseye"]["shapes"].append({
            "id": "S990", "areaId": "A1", "kind": "stair", "tool": "T01", "part": "body",
            "aabb": [4, 6, -1, 1, 0, 2], "rot": 0, "note": "",
        })
        self.assertNotIn("STAIR_TOO_STEEP", codes(vl.validate(doc)),
                         "新楼梯按单级踏步走，不再被整体坡度旧规则误报")
        # 单级高超过角色可跨的 maxStep（默认 45 cm）要报
        doc2 = fixture()
        doc2["birdseye"]["tools"] = [stair_tool(stepHeight=0.6)]
        doc2["birdseye"]["shapes"].append({
            "id": "S991", "areaId": "A1", "kind": "stair", "tool": "T01", "part": "body",
            "aabb": [4, 6, -1, 1, 0, 2], "rot": 0, "note": "",
        })
        self.assertIn("STAIR_STEP_TOO_HIGH", codes(vl.validate(doc2)))

    def test_multi_segment_path_accepts_only_90_or_180_degree_turns(self):
        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(path=[[4, 0], [8, 0], [8, 4]])]
        self.assertEqual([str(x) for x in vl.validate(doc)], [], "90° 转角合法")
        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(path=[[8, 0], [4, 0], [8, 0]])]
        self.assertEqual([str(x) for x in vl.validate(doc)], [], "180° 折返合法")
        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(path=[[4, 0], [8, 0], [10, 3]])]
        self.assertIn("TOOL_BAD", codes(vl.validate(doc)), "约 56° 的斜角拐点不支持")
        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(path=[[4, 0], [8, 0], [8, 4]], mode="arc")]
        self.assertIn("TOOL_BAD", codes(vl.validate(doc)), "多段只能直线段")

    def test_optional_rise_target_must_be_positive(self):
        doc = fixture()
        doc["birdseye"]["tools"] = [stair_tool(riseTarget=1.5)]
        self.assertEqual([str(x) for x in vl.validate(doc)], [], "终点对高的正数合法")
        for bad in (0, -1, "x"):
            doc = fixture()
            doc["birdseye"]["tools"] = [stair_tool(riseTarget=bad)]
            self.assertIn("TOOL_BAD", codes(vl.validate(doc)), f"riseTarget={bad!r} 应报错")


class StairPackageTest(unittest.TestCase):
    def test_stair_steps_survive_build_package_and_readback(self):
        doc = fixture()
        shape = {
            "id": "S990", "areaId": "A1", "kind": "stair",
            "aabb": [4, 6, -1, 1, 0, 2], "rot": 0, "note": "", "stairSteps": 10,
        }
        doc["birdseye"]["shapes"].append(shape)
        payload = bp.build(doc)
        item = next(row for row in payload["primitives"] if row["id"] == "S990")
        self.assertEqual(10, item["stairSteps"])
        self.assertTrue(item["walkable"])
        with tempfile.TemporaryDirectory() as tmp:
            pkg = Path(tmp) / "L01_构建包.json"
            pkg.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            loaded = ls.load_package(str(pkg))
            got = next(row for row in loaded["birdseye"]["shapes"] if row["id"] == "S990")
            self.assertEqual(10, got["stairSteps"])


if __name__ == "__main__":
    unittest.main(verbosity=2)

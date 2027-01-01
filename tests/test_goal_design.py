#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""目标设计（goalDesign / guides[].midGoalId）的校验器测试。"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def codes(doc: dict) -> set:
    return {it.code for it in vl.validate(doc)}


def goal_codes(doc: dict) -> set:
    return {c for c in codes(doc) if c.startswith("GOAL_") or c.startswith("GUIDE_MID_GOAL_")}


def valid_doc() -> dict:
    doc = demo()
    doc["goalDesign"] = {
        "longTerm": "一句话",
        "midHeight": 20,
        "midGoals": [
            {"id": "MG1", "text": "一段体验", "pos": [-25, 30, 0]},
            {"id": "MG2", "text": "另一段体验"},  # 缺位置也是草稿合法
        ],
    }
    doc["guides"] = [
        {"id": "G1", "name": "甲", "category": "wayfind", "intent": "让玩家看见",
         "pos": [15, 0, 0], "verdict": "pending", "midGoalId": "MG1",
         "children": [{"pos": [15, 0, 0], "role": "goal"}]},
        {"id": "G2", "name": "乙", "category": "wayfind", "intent": "让玩家听见",
         "pos": [45, 0, 0], "verdict": "pending",
         "children": [{"pos": [45, 0, 0], "role": "goal"}]},
    ]
    return doc


class GoalDesignValidateTest(unittest.TestCase):
    def test_absent_or_empty_is_legal(self):
        doc = demo()
        self.assertEqual(goal_codes(doc), set())
        doc["goalDesign"] = {}
        self.assertEqual(goal_codes(doc), set())

    def test_valid_goal_and_guide_binding_clean(self):
        doc = valid_doc()
        self.assertEqual(goal_codes(doc), set())

    def test_bad_top_shapes(self):
        doc = demo()
        doc["goalDesign"] = []
        self.assertIn("GOAL_DESIGN_BAD", goal_codes(doc))
        doc["goalDesign"] = {"longTerm": 1, "midHeight": -1, "midGoals": "x"}
        got = goal_codes(doc)
        self.assertIn("GOAL_LONG_BAD", got)
        self.assertIn("GOAL_HEIGHT_BAD", got)
        self.assertIn("GOAL_MIDS_BAD", got)

    def test_bad_mid_fields(self):
        doc = demo()
        doc["goalDesign"] = {"midGoals": ["x", {"id": "MG1"}, {"id": "MG1", "text": 3, "pos": [1, 2]}]}
        got = goal_codes(doc)
        self.assertIn("GOAL_MID_BAD", got)
        self.assertIn("GOAL_MID_ID_DUP", got)
        self.assertIn("GOAL_MID_TEXT_BAD", got)
        self.assertIn("GOAL_MID_POS_BAD", got)

    def test_missing_id_is_bad(self):
        doc = demo()
        doc["goalDesign"] = {"midGoals": [{"text": "x"}]}
        self.assertIn("GOAL_MID_ID_BAD", goal_codes(doc))

    def test_pos_must_be_outside_whole_level_rect(self):
        doc = valid_doc()
        doc["goalDesign"]["midGoals"][0]["pos"] = [0, 0, 0]  # 在 A1 内
        self.assertIn("GOAL_MID_POS_INSIDE", goal_codes(doc))
        doc["goalDesign"]["midGoals"][0]["pos"] = [108, 0, 0]  # 最外矩形边上，不算外
        self.assertIn("GOAL_MID_POS_INSIDE", goal_codes(doc))
        doc["goalDesign"]["midGoals"][0]["pos"] = [108.01, 0, 0]
        self.assertEqual(goal_codes(doc), set())

    def test_guide_mid_binding_checked(self):
        doc = valid_doc()
        doc["guides"][0]["midGoalId"] = "MG9"
        self.assertIn("GUIDE_MID_GOAL_UNKNOWN", goal_codes(doc))
        doc["guides"][0]["midGoalId"] = ""
        self.assertIn("GUIDE_MID_GOAL_BAD", goal_codes(doc))
        doc["guides"][0]["midGoalId"] = 3
        self.assertIn("GUIDE_MID_GOAL_BAD", goal_codes(doc))

    def test_guide_mid_binding_without_goal_design_is_unknown(self):
        doc = demo()
        doc["guides"] = [
            {"id": "G1", "name": "甲", "category": "wayfind", "pos": [15, 0, 0],
             "verdict": "pending", "midGoalId": "MG1",
             "children": [{"pos": [15, 0, 0], "role": "goal"}]},
        ]
        self.assertIn("GUIDE_MID_GOAL_UNKNOWN", goal_codes(doc))

    def test_missing_text_and_pos_are_draft_not_error(self):
        doc = demo()
        doc["goalDesign"] = {"midGoals": [{"id": "MG1"}]}
        self.assertEqual(goal_codes(doc), set())
        # 坏值按默认 20 读不渲染；高度 0 合法
        doc["goalDesign"]["midHeight"] = 0
        self.assertEqual(goal_codes(doc), set())


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""阶段查看（2026-12-20）：脚本侧只校验清单形状与 level.stageCheck 可选字段。"""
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


def codes(issues):
    return [it.code for it in issues]


class StageCheckTest(unittest.TestCase):
    def test_checklist_single_source_shape(self):
        data = json.loads((ROOT / "scripts" / "stage-checklist.json").read_text(encoding="utf-8"))
        self.assertEqual(data["schema"], "level-whitebox/stage-checklist/1")
        stages = data["stages"]
        self.assertEqual(len(stages), 18, "开工五问 + 0–16")
        self.assertEqual(stages[0]["id"], "gate")
        self.assertEqual([s["number"] for s in stages[1:]], list(range(17)))
        ids = set()
        total = 0
        for stage in stages:
            for item in stage["items"]:
                self.assertTrue(item["id"] and item["title"] and item["detail"])
                self.assertNotIn(item["id"], ids)
                ids.add(item["id"])
                total += 1
        self.assertEqual(total, 47)  # 2026-12-20 O6 瘦身：90 → 43 条；2026-12-27 自然光手工项 +3；2026-12-30 目标设计 +1 → 47 条
        self.assertTrue(next(s for s in stages if s["id"] == "s12")["perArea"])
        self.assertEqual(next(s for s in stages if s["id"] == "s4")["scope"], "project")

    def test_sunlight_items_are_manual(self):
        """整关自然光（2026-12-27）：自然光条目一律手工项（不写 auto），不新增阶段编号。"""
        data = json.loads((ROOT / "scripts" / "stage-checklist.json").read_text(encoding="utf-8"))
        items = {item["id"]: item for stage in data["stages"] for item in stage["items"]}
        for item_id in ("s4-sunlight", "s10-sunlight", "s16-sunlight"):
            self.assertIn(item_id, items)
            self.assertNotIn("auto", items[item_id], item_id + " 必须是手工项（不写 auto）")
        self.assertEqual([s["number"] for s in data["stages"][1:]], list(range(17)))

    def test_stagecheck_absent_is_legal(self):
        self.assertEqual([], [it.as_dict() for it in vl.validate(demo())])

    def test_stagecheck_valid_shape_is_legal(self):
        doc = demo()
        doc["stageCheck"] = {
            "items": {
                "s2-story": {"status": "todo", "note": "待写剧情", "at": "2026-12-20T00:00:00Z"},
                "s11-tiers": {"status": "in_progress", "recheck": True},
                "place@A1": {"status": "na", "note": "本关无此玩法"},
            }
        }
        self.assertNotIn("STAGE_CHECK_BAD", codes(vl.validate(doc)))

    def test_stagecheck_bad_status_and_shapes_reported(self):
        doc = demo()
        doc["stageCheck"] = {"items": {
            "s2-story": {"status": "bogus", "note": 3, "recheck": "yes"},
            "broken": "not-an-object",
        }}
        found = codes(vl.validate(doc))
        self.assertGreaterEqual(found.count("STAGE_CHECK_BAD"), 4)
        for bad in ({"items": []}, "nope"):
            doc2 = copy.deepcopy(demo())
            doc2["stageCheck"] = bad
            self.assertIn("STAGE_CHECK_BAD", codes(vl.validate(doc2)))


if __name__ == "__main__":
    unittest.main()

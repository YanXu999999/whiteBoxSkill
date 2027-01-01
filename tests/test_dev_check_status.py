#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""2026-12-18 开发项检查（F5）完成度 / 制作中备注的校验测试。

口径：devStatus / devNote 是所有 kind 通用的可选平铺字段；缺省 = 未开始（旧数据照常合法）；
devStatus 坏值 P1 DEV_CHECK_STATUS_BAD；devNote 不是字符串 P1 DEV_CHECK_NOTE_BAD。
"""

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


def codes(issues, level=None):
    return [it.code for it in issues if level is None or it.level == level]


def marker_of(doc: dict, mid: str) -> dict:
    return next(m for m in doc["birdseye"]["markers"] if m.get("id") == mid)


class DevCheckStatusTest(unittest.TestCase):
    def test_constants_and_field_names(self):
        self.assertEqual(vl.DEV_CHECK_STATUSES, {"not_started", "waiting", "in_progress", "done"})
        for key in ("devStatus", "devNote"):
            self.assertIn(key, vl.MARKER_FIELD_NAMES)

    def test_old_demo_without_new_fields_is_still_valid(self):
        issues = vl.validate(demo())
        self.assertEqual([], [it.as_dict() for it in issues])
        self.assertNotIn("DEV_CHECK_STATUS_BAD", codes(issues))
        self.assertNotIn("DEV_CHECK_NOTE_BAD", codes(issues))

    def test_all_four_statuses_accepted_on_every_kind(self):
        for status in sorted(vl.DEV_CHECK_STATUSES):
            doc = demo()
            for marker in doc["birdseye"]["markers"]:
                marker["devStatus"] = status
                marker["devNote"] = "制作中备注"
            issues = vl.validate(doc)
            self.assertEqual([], codes(issues, "P0"))
            self.assertEqual([], codes(issues, "P1"))
            self.assertNotIn("DEV_CHECK_STATUS_BAD", codes(issues))
            self.assertNotIn("DEV_CHECK_NOTE_BAD", codes(issues))

    def test_bad_status_is_p1(self):
        for bad in ("doing", "已完成", "", 3, True, ["done"]):
            with self.subTest(bad=bad):
                doc = demo()
                marker_of(doc, "M1")["devStatus"] = bad
                hits = [it for it in vl.validate(doc) if it.code == "DEV_CHECK_STATUS_BAD"]
                self.assertEqual(1, len(hits), bad)
                self.assertEqual("P1", hits[0].level)
                self.assertEqual("M1", hits[0].ref_id)

    def test_bad_note_is_p1(self):
        for bad in (3, True, ["备注"], {"text": "备注"}):
            with self.subTest(bad=bad):
                doc = demo()
                marker_of(doc, "M5")["devNote"] = bad
                hits = [it for it in vl.validate(doc) if it.code == "DEV_CHECK_NOTE_BAD"]
                self.assertEqual(1, len(hits), bad)
                self.assertEqual("P1", hits[0].level)
                self.assertEqual("M5", hits[0].ref_id)

    def test_note_is_kept_when_status_is_not_in_progress(self):
        doc = copy.deepcopy(demo())
        marker = marker_of(doc, "M5")
        marker["devStatus"] = "done"
        marker["devNote"] = "已经切走，备注仍保留"
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P0"))
        self.assertEqual([], codes(issues, "P1"))


if __name__ == "__main__":
    unittest.main(verbosity=2)

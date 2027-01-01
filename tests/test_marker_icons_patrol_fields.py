#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""2026-12-17 标记展示 / 巡逻编排新增平铺字段的校验测试。

覆盖：encounter 的 attackType / duties / patrolMode，collect 的 collectMethod / collectType。
口径：全部可空、旧数据照常合法；非空坏值 P1；写在不对应 kind 上 P2（字段隔离）；attrs 同名 P2。
2026-12-31：dutyType（单值）废弃 → duties（多选数组，空 = 继承设计的 duties）；attackType 跟随设计。
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"

NEW_P1_CODES = (
    "CONTENT_ATTACK_TYPE_UNKNOWN",
    "CONTENT_PATROL_MODE_UNKNOWN",
    "CONTENT_COLLECT_METHOD_UNKNOWN",
    "CONTENT_COLLECT_TYPE_UNKNOWN",
)
NEW_P2_CODES = (
    "CONTENT_ATTACK_TYPE_UNUSED",
    "CONTENT_DUTIES_UNUSED",
    "CONTENT_PATROL_MODE_UNUSED",
    "CONTENT_COLLECT_METHOD_UNUSED",
    "CONTENT_COLLECT_TYPE_UNUSED",
)


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def codes(issues, level=None):
    return [it.code for it in issues if level is None or it.level == level]


def marker_of(doc: dict, mid: str) -> dict:
    return next(m for m in doc["birdseye"]["markers"] if m.get("id") == mid)


class MarkerPresentationFieldTest(unittest.TestCase):
    def assert_no_new_p1(self, doc: dict):
        p1 = codes(vl.validate(doc), "P1")
        for code in NEW_P1_CODES:
            self.assertNotIn(code, p1)

    def test_enum_constants_and_field_names(self):
        self.assertEqual(vl.ENCOUNTER_ATTACK_TYPES, {"ranged", "melee", "summon"})
        self.assertEqual(vl.MONSTER_DUTIES,
                         {"guide", "show", "escort", "drive", "ability_lock", "teach"})
        self.assertEqual(vl.PATROL_MODES, {"loop", "pingpong"})
        self.assertEqual(vl.COLLECT_METHODS, {"pickup", "chest"})
        self.assertEqual(
            vl.COLLECT_TYPES,
            {"common_material", "rare_material", "core_material", "weapon", "armor", "accessory"},
        )
        for key in ("attackType", "duties", "patrolMode", "collectMethod", "collectType"):
            self.assertIn(key, vl.MARKER_FIELD_NAMES)
        self.assertNotIn("dutyType", vl.MARKER_FIELD_NAMES, "dutyType（单值）已废弃")

    def test_old_demo_without_new_fields_is_still_valid(self):
        issues = vl.validate(demo())
        self.assertEqual([], [it.as_dict() for it in issues])
        self.assertEqual([], codes(issues, "P1"))
        for code in NEW_P2_CODES:
            self.assertNotIn(code, codes(issues, "P2"))

    def test_all_optional_encounter_values_are_accepted_on_encounter(self):
        for attack in sorted(vl.ENCOUNTER_ATTACK_TYPES):
            for duty in (None, "guide", "ability_lock"):
                for mode in (None, "loop", "pingpong"):
                    with self.subTest(attack=attack, duty=duty, mode=mode):
                        doc = demo()
                        marker = marker_of(doc, "M5")   # patrol / normal
                        design = doc["monsterDesigns"][0]   # Grunt
                        # 2026-12-31：attackType 跟随设计（投放点与设计一致才合法）
                        design["attackType"] = attack
                        marker["attackType"] = attack
                        if duty is not None:
                            marker["duties"] = [duty]
                        if mode is not None:
                            marker["patrolMode"] = mode
                        issues = vl.validate(doc)
                        self.assertEqual([], codes(issues, "P1"))
                        for code in NEW_P2_CODES:
                            self.assertNotIn(code, codes(issues, "P2"))
                        # 旧字段没被动过
                        self.assertEqual("patrol", marker["role"])
                        self.assertEqual("normal", marker["tier"])

    def test_duties_are_independent_of_role(self):
        doc = demo()
        guard = marker_of(doc, "M6")            # role=guard：不是 lure 也能标 guide
        guard["duties"] = ["guide"]
        guard["attackType"] = "melee"
        guard["patrolMode"] = "loop"
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P1"))
        self.assertEqual([], codes(issues, "P0"))
        self.assertNotIn("CONTENT_ROLE_UNKNOWN", codes(issues, "P1"))
        self.assertEqual("guard", guard["role"])
        self.assertEqual(["guide"], guard["duties"])
        # 巡逻怪同时标 guide 也合法
        patrol = marker_of(doc, "M5")
        patrol["duties"] = ["guide"]
        self.assert_no_new_p1(doc)

    def test_all_optional_collect_values_are_accepted_on_collect(self):
        for method in sorted(vl.COLLECT_METHODS):
            for collect_type in sorted(vl.COLLECT_TYPES):
                with self.subTest(method=method, collect_type=collect_type):
                    doc = demo()
                    marker = marker_of(doc, "M3")   # collect / important
                    marker["collectMethod"] = method
                    marker["collectType"] = collect_type
                    issues = vl.validate(doc)
                    self.assertEqual([], codes(issues, "P1"))
                    self.assertNotIn("CONTENT_COLLECT_METHOD_UNUSED", codes(issues, "P2"))
                    self.assertNotIn("CONTENT_COLLECT_TYPE_UNUSED", codes(issues, "P2"))
                    self.assertEqual("important", marker["tier"], "旧 tier 保留")

    def test_blank_values_are_allowed(self):
        for key in ("attackType", "duties", "patrolMode"):
            for blank in (None, ""):
                with self.subTest(field=key, blank=blank):
                    doc = demo()
                    marker_of(doc, "M5")[key] = blank
                    issues = vl.validate(doc)
                    for code in NEW_P1_CODES:
                        self.assertNotIn(code, codes(issues, "P1"))
                    for code in ("CONTENT_ATTACK_TYPE_UNUSED", "CONTENT_DUTIES_UNUSED",
                                 "CONTENT_PATROL_MODE_UNUSED"):
                        self.assertNotIn(code, codes(issues, "P2"))
        for key in ("collectMethod", "collectType"):
            for blank in (None, ""):
                with self.subTest(field=key, blank=blank):
                    doc = demo()
                    marker_of(doc, "M3")[key] = blank
                    issues = vl.validate(doc)
                    for code in NEW_P1_CODES:
                        self.assertNotIn(code, codes(issues, "P1"))
                    for code in ("CONTENT_COLLECT_METHOD_UNUSED", "CONTENT_COLLECT_TYPE_UNUSED"):
                        self.assertNotIn(code, codes(issues, "P2"))

    def test_invalid_enum_values_are_p1(self):
        cases = (
            ("M5", "attackType", "laser", "CONTENT_ATTACK_TYPE_UNKNOWN"),
            ("M5", "patrolMode", "zigzag", "CONTENT_PATROL_MODE_UNKNOWN"),
            ("M3", "collectMethod", "magnet", "CONTENT_COLLECT_METHOD_UNKNOWN"),
            ("M3", "collectType", "wood", "CONTENT_COLLECT_TYPE_UNKNOWN"),
        )
        for mid, key, bad, code in cases:
            with self.subTest(field=key, value=bad):
                doc = demo()
                marker_of(doc, mid)[key] = bad
                issues = vl.validate(doc)
                self.assertIn(code, codes(issues, "P1"))
                self.assertNotIn(code, codes(issues, "P2"))
                hit = next(it for it in issues if it.code == code)
                self.assertIn(key, hit.message)
                self.assertEqual(mid, hit.ref_id)

    def test_non_string_and_case_mismatch_values_are_p1(self):
        for bad in (123, True, ["ranged"], {"value": "ranged"}, "RANGED", " "):
            with self.subTest(attackType=bad):
                doc = demo()
                marker_of(doc, "M5")["attackType"] = bad
                self.assertIn("CONTENT_ATTACK_TYPE_UNKNOWN", codes(vl.validate(doc), "P1"))
        for bad in (7, False, ["weapon"], "Weapon"):
            with self.subTest(collectType=bad):
                doc = demo()
                marker_of(doc, "M3")["collectType"] = bad
                self.assertIn("CONTENT_COLLECT_TYPE_UNKNOWN", codes(vl.validate(doc), "P1"))
        for bad in (1, {}, "LOOP"):
            with self.subTest(patrolMode=bad):
                doc = demo()
                marker_of(doc, "M5")["patrolMode"] = bad
                self.assertIn("CONTENT_PATROL_MODE_UNKNOWN", codes(vl.validate(doc), "P1"))

    def test_encounter_fields_on_collect_are_p2_unused(self):
        doc = demo()
        marker = marker_of(doc, "M3")           # collect
        marker["attackType"] = "ranged"
        marker["duties"] = ["guide"]
        marker["patrolMode"] = "loop"
        issues = vl.validate(doc)
        p2 = codes(issues, "P2")
        self.assertIn("CONTENT_ATTACK_TYPE_UNUSED", p2)
        self.assertIn("CONTENT_DUTIES_UNUSED", p2)
        self.assertIn("CONTENT_PATROL_MODE_UNUSED", p2)
        for code in NEW_P1_CODES:
            self.assertNotIn(code, codes(issues, "P1"))
        hit = next(it for it in issues if it.code == "CONTENT_ATTACK_TYPE_UNUSED")
        self.assertIn("attackType", hit.message)
        self.assertIn("collect", hit.message)

    def test_collect_fields_on_encounter_are_p2_unused(self):
        doc = demo()
        marker = marker_of(doc, "M5")           # encounter
        marker["collectMethod"] = "pickup"
        marker["collectType"] = "weapon"
        issues = vl.validate(doc)
        p2 = codes(issues, "P2")
        self.assertIn("CONTENT_COLLECT_METHOD_UNUSED", p2)
        self.assertIn("CONTENT_COLLECT_TYPE_UNUSED", p2)
        for code in NEW_P1_CODES:
            self.assertNotIn(code, codes(issues, "P1"))

    def test_new_fields_on_other_kinds_are_p2_unused(self):
        doc = demo()
        spawn = marker_of(doc, "M1")
        spawn["attackType"] = "ranged"
        spawn["duties"] = ["guide"]
        spawn["patrolMode"] = "pingpong"
        spawn["collectMethod"] = "chest"
        spawn["collectType"] = "armor"
        issues = vl.validate(doc)
        p2 = codes(issues, "P2")
        for code in NEW_P2_CODES:
            self.assertIn(code, p2)
            self.assertEqual(1, p2.count(code), code + " 每个错误字段只报一次")
        for code in NEW_P1_CODES:
            self.assertNotIn(code, codes(issues, "P1"))
        # challenge 也走同一套隔离（之前有单独一段挑战字段隔离，别漏）
        doc = demo()
        doc["birdseye"]["markers"].append({
            "id": "M97", "areaId": "A2", "kind": "challenge", "pos": [46, 0, 0],
            "ctype": "chase", "stage": "intro", "attackType": "summon", "collectType": "accessory",
        })
        p2 = codes(vl.validate(doc), "P2")
        self.assertIn("CONTENT_ATTACK_TYPE_UNUSED", p2)
        self.assertIn("CONTENT_COLLECT_TYPE_UNUSED", p2)

    def test_attrs_shadow_uses_new_flat_field_names(self):
        doc = demo()
        marker = marker_of(doc, "M5")
        marker["attrs"] = {"patrolMode": "loop"}
        issues = vl.validate(doc)
        shadows = [it for it in issues if it.code == "MARKER_ATTRS_SHADOW"]
        self.assertTrue(shadows, "attrs.patrolMode 应与平铺字段同名，报 P2 MARKER_ATTRS_SHADOW")
        self.assertIn("patrolMode", shadows[0].message)
        self.assertEqual("P2", shadows[0].level)

    def test_patrol_path_rules_unchanged_and_preview_is_not_p1(self):
        # 非 patrol 的 encounter 没有 path：不新增必填错误
        issues = vl.validate(demo())
        self.assertNotIn("CONTENT_PATROL_PATH_MISSING", codes(issues, "P1"))
        # 驻守怪带合法路线 + patrolMode：只保留原 P2 提示，不是 P1
        doc = demo()
        guard = marker_of(doc, "M6")
        guard["path"] = [[50, 0], [54, 0]]
        guard["patrolMode"] = "pingpong"
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P1"))
        self.assertIn("CONTENT_PATROL_PATH_UNUSED", codes(issues, "P2"))
        message = next(it for it in issues if it.code == "CONTENT_PATROL_PATH_UNUSED").message
        self.assertIn("预览", message)
        # 非 patrol 写了 path 但格式坏：P1 格式错 + P2 提示（不是必填错误）
        doc = demo()
        guard = marker_of(doc, "M6")
        guard["path"] = [[50, 0]]
        issues = vl.validate(doc)
        self.assertIn("CONTENT_PATROL_PATH_BAD", codes(issues, "P1"))
        self.assertIn("CONTENT_PATROL_PATH_UNUSED", codes(issues, "P2"))
        self.assertNotIn("CONTENT_PATROL_PATH_MISSING", codes(issues, "P1"))
        # patrol 的必填规则没变
        doc = demo()
        del marker_of(doc, "M5")["path"]
        self.assertIn("CONTENT_PATROL_PATH_MISSING", codes(vl.validate(doc), "P1"))
        doc = demo()
        marker_of(doc, "M5")["path"] = [[36, -6]]
        self.assertIn("CONTENT_PATROL_PATH_BAD", codes(vl.validate(doc), "P1"))
        # 有 path 但没有 patrolMode：不报缺字段（缺省由界面按 loop 处理）
        issues = vl.validate(demo())
        self.assertFalse(any("PATROL_MODE" in code for code in codes(issues)), "缺 patrolMode 不应报错")
        self.assertEqual([], codes(issues, "P1"))

    def test_new_fields_do_not_change_legacy_role_tier_checks(self):
        # 只填新字段不补旧必填：tier / role 的旧报错照旧
        doc = demo()
        marker = marker_of(doc, "M5")
        del marker["tier"]
        del marker["role"]
        marker["attackType"] = "ranged"
        marker["duties"] = ["guide"]
        marker["patrolMode"] = "loop"
        p1 = codes(vl.validate(doc), "P1")
        self.assertIn("CONTENT_TIER_MISSING", p1)
        self.assertIn("CONTENT_ROLE_MISSING", p1)
        for code in NEW_P1_CODES:
            self.assertNotIn(code, p1)
        # 只填旧字段不填新字段：新字段不是必填
        issues = vl.validate(demo())
        for code in NEW_P1_CODES:
            self.assertNotIn(code, codes(issues, "P1"))
        for code in NEW_P2_CODES:
            self.assertNotIn(code, codes(issues, "P2"))


if __name__ == "__main__":
    unittest.main()

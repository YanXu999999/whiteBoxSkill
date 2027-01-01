#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""内容类注册表（TASK-041 批 0a）：schema / kinds 覆盖 / 未注册兜底 / attrs / strict / 老数据零变化。

锁死的东西：
- 类表只有一份（scripts/content-classes.json），Python 与 JS 都读它，不许各写一张；
- 13 种标记 kind 的类归属与改前逐项相同；none 行不产生占位；other 行是兜底；
- 未注册标记 kind 默认 P2、--strict 升回 P1；attrs 通用检查生效；
- L01 老数据的出包哈希与校验结果与改前一致。
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import content_registry as content  # noqa: E402
import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"
REGISTRY = ROOT / "scripts" / "content-classes.json"

# 改前的三张硬编码表（只用于对账，不参与实现）
LEGACY_PLACEHOLDER_CLASS = {
    "encounter": "enemy",
    "challenge": "mechanism",
    "collect": "scene",
}
LEGACY_NONE_KINDS = ("spawn", "checkpoint", "respawn", "label")
# TASK-052：两个新内容类各自一行（NPC 不挡路 / 任务点不挡路），占位类名就等于类名
LEGACY_PLACEHOLDER_CLASS.update({"npc": "npc", "quest": "quest"})
# TASK-053：批 5 六类各自一行（都不挡路），占位类名就等于类名
LEGACY_PLACEHOLDER_CLASS.update({"cutscene": "cutscene", "camera": "camera", "audio": "audio"})
LEGACY_COLORS = {"enemy": "#ff5d5d", "mechanism": "#59c2d9", "scene": "#59c2d9"}
BASE_PACKAGE_HASH = "d584b047511e92aa9a772f1b038ffb5726345ea398d04ec39fc1988e85a581f1"


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


class RegistrySchemaTest(unittest.TestCase):
    def test_registry_file_is_json(self):
        data = json.loads(REGISTRY.read_text(encoding="utf-8-sig"))
        self.assertEqual("level-whitebox-content-classes/1", data["schema"])
        self.assertIsInstance(data["classes"], list)

    def test_every_row_has_the_fixed_fields(self):
        for row in content.rows():
            # TASK-044 §6.3：tierSizes 是可选列（目前只有 enemy 有）
            self.assertEqual({"class", "kinds", "shape", "size", "color", "label", "collide"},
                             set(row) - {"tierSizes"})
            self.assertIn(row["shape"], content.SHAPES)
            self.assertEqual(3, len(row["size"]))
            self.assertIsInstance(row["label"], str)
            self.assertIsInstance(row["collide"], bool)

    def test_kinds_cover_marker_enum_once(self):
        kinds = [kind for row in content.rows() for kind in row["kinds"]]
        self.assertEqual(len(kinds), len(set(kinds)), "kind 不许重复登记")
        self.assertEqual(vl.MARKER_KINDS, set(kinds))

    def test_placeholder_classes_have_legacy_colors(self):
        for klass, color in LEGACY_COLORS.items():
            self.assertEqual(color, content.color_for(klass))

    def test_none_row_registers_non_placeholder_kinds(self):
        self.assertEqual("none", content.class_for_kind("spawn"))
        for kind in LEGACY_NONE_KINDS:
            self.assertEqual("", content.placeholder_class_for(kind))
            self.assertEqual("none", content.class_for_kind(kind))

    def test_other_row_is_gray_unit_box(self):
        row = content.row_for_class("other")
        self.assertEqual([], row["kinds"])
        self.assertEqual("box", row["shape"])
        self.assertEqual([1, 1, 1], row["size"])
        self.assertEqual("#8b98a8", row["color"])

    def test_registry_spec_roundtrip(self):
        self.assertEqual(json.loads(REGISTRY.read_text(encoding="utf-8-sig")), content.registry_spec())


class EnemyTierSizeTest(unittest.TestCase):
    """TASK-044 §6.3：enemy 行的六档默认占位尺寸（tierSizes），与类级 size 并存。"""

    def test_six_tiers_are_positive_triples(self):
        tiers = content.tier_sizes_of("enemy")
        self.assertEqual({"weak", "normal", "strong", "elite", "boss", "core_boss"}, set(tiers))
        for tier, size in tiers.items():
            self.assertEqual(3, len(size), tier)
            self.assertTrue(all(value > 0 for value in size), tier)

    def test_tier_size_for_falls_back_to_none(self):
        self.assertEqual([2.4, 2.4, 3.2], content.tier_size_for("enemy", "boss"))
        self.assertIsNone(content.tier_size_for("enemy", None))
        self.assertIsNone(content.tier_size_for("enemy", ""))
        self.assertIsNone(content.tier_size_for("enemy", "godtier"))
        self.assertEqual({}, content.tier_sizes_of("scene"), "只有 enemy 有档位尺寸表")

    def test_class_level_size_unchanged(self):
        self.assertEqual([1, 1, 2], content.style_for("enemy")["size"])
        self.assertEqual([1.0, 1.0, 1.8], content.tier_size_for("enemy", "normal"))


class KindMappingTest(unittest.TestCase):
    def test_sixteen_kinds_keep_the_old_class_mapping(self):
        for kind in sorted(vl.MARKER_KINDS):
            self.assertEqual(LEGACY_PLACEHOLDER_CLASS.get(kind, ""),
                             content.placeholder_class_for(kind), kind)

    def test_unregistered_kind_falls_back_to_other(self):
        self.assertEqual("other", content.placeholder_class_for("monster"))
        self.assertFalse(content.is_registered("monster"))

    def test_empty_kind_is_not_unregistered(self):
        for kind in (None, "", 0):
            self.assertEqual("", content.placeholder_class_for(kind))

    def test_collide_reaches_the_package_payload(self):
        """TASK-044 §3-1 + TASK-045 §6.1：collide 从注册表接通到构建包；本轮只有 enemy 开。"""
        self.assertIs(True, content.collide_for("enemy"))
        for klass in ("mechanism", "scene", "other"):
            self.assertIs(False, content.collide_for(klass), klass)
        item = bp.placeholders({"birdseye": {"markers": [
            {"id": "M1", "kind": "encounter", "pos": [0, 0, 0]}]}}, "T")[0]
        self.assertIs(True, item["collide"])
        scene = bp.placeholders({"birdseye": {"markers": [
            {"id": "M2", "kind": "collect", "pos": [0, 0, 0]}]}}, "T")[0]
        self.assertIs(False, scene["collide"], "scene 本轮起关碰撞（§6.1）")


class UnregisteredFallbackTest(unittest.TestCase):
    def test_build_package_emits_other_placeholder(self):
        doc = {"birdseye": {"markers": [
            {"id": "MX", "kind": "monster", "areaId": "A1", "pos": [1, 2, 0]}]}}
        payload = bp.build(doc)
        self.assertEqual(1, payload["stats"]["placeholders"])
        self.assertEqual({"other": 1}, payload["stats"]["byClass"])
        item = payload["placeholders"][0]
        self.assertEqual("other", item["class"])
        self.assertEqual("monster", item["kind"])
        self.assertEqual("box", item["shape"])
        self.assertEqual([1.0, 1.0, 1.0], item["size"])
        self.assertEqual("A1_PH_monster_MX", item["label"])

    def test_none_kinds_do_not_gain_placeholders(self):
        doc = {"birdseye": {"markers": [
            {"id": "M%d" % i, "kind": kind, "pos": [0, 0, 0]}
            for i, kind in enumerate(LEGACY_NONE_KINDS)]}}
        self.assertEqual([], bp.placeholders(doc, "T"))

    def test_unregistered_markers_list(self):
        self.assertEqual([], content.unregistered_markers(demo()))
        doc = demo()
        doc["birdseye"]["markers"][4]["kind"] = "monster"
        self.assertEqual([{"id": doc["birdseye"]["markers"][4]["id"], "kind": "monster"}],
                         content.unregistered_markers(doc))


class ValidationTest(unittest.TestCase):
    def marker(self, doc, mid):
        return next(item for item in doc["birdseye"]["markers"] if item["id"] == mid)

    def test_unknown_marker_kind_is_p2_by_default(self):
        doc = demo()
        self.marker(doc, "M5")["kind"] = "monster"
        found = [it for it in vl.validate(doc) if it.code == "ENUM_UNKNOWN"]
        self.assertEqual(["P2"], [it.level for it in found])

    def test_unknown_marker_kind_is_p1_when_strict(self):
        doc = demo()
        self.marker(doc, "M5")["kind"] = "monster"
        found = [it for it in vl.validate(doc, strict=True) if it.code == "ENUM_UNKNOWN"]
        self.assertEqual(["P1"], [it.level for it in found])

    def test_attrs_bad_values_are_p1(self):
        cases = [
            "oops",
            {"BossHp": 1},
            {"loot": [{"id": "x"}]},
            {"ok": float("inf")},
        ]
        for attrs in cases:
            doc = demo()
            self.marker(doc, "M1")["attrs"] = attrs
            found = [it.code for it in vl.validate(doc) if it.level == "P1"]
            self.assertIn("MARKER_ATTRS_BAD", found, repr(attrs))

    def test_attrs_shadowing_flat_field_is_p2(self):
        doc = demo()
        self.marker(doc, "M1")["attrs"] = {"tier": "boss"}
        self.assertIn("MARKER_ATTRS_SHADOW", [it.code for it in vl.validate(doc) if it.level == "P2"])

    def test_attrs_valid_values_pass(self):
        doc = demo()
        self.marker(doc, "M1")["attrs"] = {"bosshp": 120, "loot": ["a", "b"], "flag": True}
        self.assertEqual([], [it for it in vl.validate(doc) if it.code.startswith("MARKER_ATTRS")])

    def test_validate_default_signature_keeps_old_callers_working(self):
        self.assertEqual([], vl.validate(demo()))
        self.assertEqual([], vl.validate(demo(), strict=False))


class OldDataZeroChangeTest(unittest.TestCase):
    def test_l01_package_hash_unchanged(self):
        self.assertEqual(BASE_PACKAGE_HASH, bp.build(demo())["packageHash"])

    def test_l01_validation_counts_unchanged(self):
        self.assertEqual({"P0": 0, "P1": 0, "P2": 0}, vl.summarize(vl.validate(demo())))

    def test_l01_placeholders_unchanged(self):
        items = {item["id"]: item for item in bp.build(demo())["placeholders"]}
        self.assertEqual({"M3", "M5", "M6"}, set(items))
        self.assertEqual("A2_PH_enemy_M5", items["M5"]["label"])
        self.assertEqual("#9aa7b8", items["M5"]["color"])
        self.assertNotIn("other", [item["class"] for item in items.values()], "老数据不该出现兜底占位")


if __name__ == "__main__":
    unittest.main()

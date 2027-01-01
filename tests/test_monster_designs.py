#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""2026-12-31：怪物设计记录（monsterDesigns[]) 与投放点关联的校验 + 迁移测试。

覆盖：
- MONSTER_DESIGN_BAD（必填缺失 / 枚举越界 / duties 数组 / ability_lock 说明 / 资源引用类型）
- MONSTER_DESIGN_DUP（trim 后重名）
- CONTENT_MOB_REF_UNKNOWN（投放点未关联设计）
- CONTENT_MOB_DESIGN_MISMATCH（tier / attackType / activePassive / bodySize 偏离设计）
- CONTENT_DUTIES_BAD / CONTENT_DUTY_UNKNOWN（投放点 duties）
- 陷阱怪新口径（必须有 tier、必须关联设计）、触发召唤点豁免
- 已删规则码 CONTENT_TRAP_TIER_UNUSED / CONTENT_DUTY_TYPE_UNKNOWN 不再出现
- 载入迁移：设计缺 attackType → melee；marker dutyType → duties
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import validate_layout as vl  # noqa: E402
import level_migrate as lmig  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def codes(issues, level=None):
    return [it.code for it in issues if level is None or it.level == level]


def design_of(doc: dict, name: str = "Grunt") -> dict:
    return next(d for d in doc["monsterDesigns"] if d.get("name") == name)


def marker_of(doc: dict, mid: str) -> dict:
    return next(m for m in doc["birdseye"]["markers"] if m.get("id") == mid)


class MonsterDesignSchemaTest(unittest.TestCase):
    def assert_design_bad(self, mutate):
        doc = demo()
        mutate(design_of(doc))
        p1 = codes(vl.validate(doc), "P1")
        self.assertIn("MONSTER_DESIGN_BAD", p1)
        return p1

    def test_fixture_designs_are_valid(self):
        issues = vl.validate(demo())
        self.assertEqual([], [it.as_dict() for it in issues])

    def test_full_design_is_valid(self):
        doc = demo()
        doc["monsterDesigns"].append({
            "name": "哥布林步兵", "tier": "normal", "attackType": "melee",
            "activePassive": "active", "bodySize": "t1", "trait": "持盾",
            "note": "前排", "moveMode": "fly", "duties": ["guide", "teach"],
            "abilityLockNote": "", "image": "design/monsterImage/哥布林步兵.png",
            "modelRef": "/Game/Monster/Goblin", "animRef": "/Game/Monster/GoblinAnim",
        })
        doc["monsterDesigns"].append({
            "name": "锁匠", "tier": "elite", "attackType": "ranged",
            "moveMode": "climb", "duties": ["ability_lock"],
            "abilityLockNote": "击败后解除冲刺锁",
        })
        self.assertEqual([], codes(vl.validate(doc), "P1"))

    def test_required_fields(self):
        self.assert_design_bad(lambda d: d.pop("name"))
        self.assert_design_bad(lambda d: d.__setitem__("name", "   "))
        self.assert_design_bad(lambda d: d.pop("tier"))
        # 「缺 attackType」由载入迁移补 melee（见 MonsterDesignMigrationTest），validate 前先跑迁移，
        # 所以这里用非字符串 / 未知值覆盖同一分支。
        self.assert_design_bad(lambda d: d.__setitem__("attackType", 123))

    def test_enum_values(self):
        self.assert_design_bad(lambda d: d.__setitem__("tier", "legend"))
        self.assert_design_bad(lambda d: d.__setitem__("attackType", "laser"))
        self.assert_design_bad(lambda d: d.__setitem__("moveMode", "teleport"))
        self.assert_design_bad(lambda d: d.__setitem__("bodySize", "t9"))
        self.assert_design_bad(lambda d: d.__setitem__("activePassive", "both"))

    def test_optional_blank_values_are_allowed(self):
        doc = demo()
        design = design_of(doc)
        for key in ("activePassive", "bodySize", "moveMode", "trait", "note",
                    "image", "modelRef", "animRef", "abilityLockNote"):
            design[key] = None if key in ("activePassive", "bodySize", "moveMode") else ""
        design["duties"] = []
        self.assertEqual([], codes(vl.validate(doc), "P1"))

    def test_duties_must_be_known_array_without_dup(self):
        self.assert_design_bad(lambda d: d.__setitem__("duties", "guide"))
        self.assert_design_bad(lambda d: d.__setitem__("duties", ["guide", "fly"]))
        self.assert_design_bad(lambda d: d.__setitem__("duties", ["guide", "guide"]))
        self.assert_design_bad(lambda d: d.__setitem__("duties", [1]))
        doc = demo()
        design_of(doc)["duties"] = ["guide", "show", "escort", "drive", "teach"]
        self.assertEqual([], codes(vl.validate(doc), "P1"))

    def test_ability_lock_requires_note(self):
        doc = demo()
        design_of(doc)["duties"] = ["ability_lock"]
        self.assertIn("MONSTER_DESIGN_BAD", codes(vl.validate(doc), "P1"))
        design_of(doc)["abilityLockNote"] = "   "
        self.assertIn("MONSTER_DESIGN_BAD", codes(vl.validate(doc), "P1"))
        design_of(doc)["abilityLockNote"] = "击破护盾后解禁跳跃"
        self.assertEqual([], codes(vl.validate(doc), "P1"))
        # 不含 ability_lock 时 abilityLockNote 可空
        doc = demo()
        design_of(doc)["duties"] = ["guide"]
        design_of(doc)["abilityLockNote"] = ""
        self.assertEqual([], codes(vl.validate(doc), "P1"))

    def test_resource_refs_must_be_strings(self):
        self.assert_design_bad(lambda d: d.__setitem__("image", 123))
        self.assert_design_bad(lambda d: d.__setitem__("modelRef", ["/Game/A"]))
        self.assert_design_bad(lambda d: d.__setitem__("animRef", {"path": "/Game/A"}))

    def test_dup_name_after_trim(self):
        doc = demo()
        doc["monsterDesigns"].append({"name": "  Grunt ", "tier": "normal", "attackType": "melee"})
        self.assertIn("MONSTER_DESIGN_DUP", codes(vl.validate(doc), "P1"))


class ContentMobAssociationTest(unittest.TestCase):
    def test_known_ref_passes(self):
        self.assertEqual([], codes(vl.validate(demo()), "P1"))

    def test_unknown_ref_is_p1(self):
        doc = demo()
        marker_of(doc, "M5")["ref"] = "没设计过的怪"
        issues = vl.validate(doc)
        self.assertIn("CONTENT_MOB_REF_UNKNOWN", codes(issues, "P1"))
        hit = next(it for it in issues if it.code == "CONTENT_MOB_REF_UNKNOWN")
        self.assertEqual("M5", hit.ref_id)
        self.assertIn("没设计过的怪", hit.message)

    def test_ref_match_trims_whitespace(self):
        doc = demo()
        marker_of(doc, "M5")["ref"] = "  Grunt  "
        self.assertEqual([], codes(vl.validate(doc), "P1"))

    def test_missing_designs_makes_all_six_tier_mobs_unknown(self):
        doc = demo()
        doc.pop("monsterDesigns")
        p1 = codes(vl.validate(doc), "P1")
        self.assertEqual(2, p1.count("CONTENT_MOB_REF_UNKNOWN"))

    def test_marker_inherits_absent_fields(self):
        doc = demo()
        marker = marker_of(doc, "M5")
        for key in ("attackType", "activePassive", "bodySize"):
            marker.pop(key, None)
        self.assertEqual([], codes(vl.validate(doc), "P1"))

    def test_tier_mismatch(self):
        doc = demo()
        marker_of(doc, "M5")["tier"] = "elite"
        issues = vl.validate(doc)
        self.assertIn("CONTENT_MOB_DESIGN_MISMATCH", codes(issues, "P1"))
        hit = next(it for it in issues if it.code == "CONTENT_MOB_DESIGN_MISMATCH")
        self.assertIn("tier", hit.message)
        self.assertEqual("M5", hit.ref_id)

    def test_attack_type_mismatch(self):
        doc = demo()
        marker_of(doc, "M5")["attackType"] = "ranged"     # 设计 Grunt = melee
        hit = next(it for it in vl.validate(doc) if it.code == "CONTENT_MOB_DESIGN_MISMATCH")
        self.assertIn("attackType", hit.message)
        self.assertNotIn("tier（", hit.message)

    def test_active_passive_and_body_size_mismatch(self):
        doc = demo()
        design_of(doc)["activePassive"] = "active"
        marker_of(doc, "M5")["activePassive"] = "passive"
        design_of(doc)["bodySize"] = "t2"
        marker_of(doc, "M5")["bodySize"] = "t1"
        hit = next(it for it in vl.validate(doc) if it.code == "CONTENT_MOB_DESIGN_MISMATCH")
        self.assertIn("activePassive", hit.message)
        self.assertIn("bodySize", hit.message)
        # 两边一致（同一 activePassive / bodySize）就不报
        doc = demo()
        design_of(doc)["activePassive"] = "passive"
        marker_of(doc, "M5")["activePassive"] = "passive"
        design_of(doc)["bodySize"] = "t2"
        marker_of(doc, "M5")["bodySize"] = "t2"
        self.assertNotIn("CONTENT_MOB_DESIGN_MISMATCH", codes(vl.validate(doc), "P1"))

    def test_marker_active_passive_without_design_value_is_mismatch(self):
        doc = demo()
        marker_of(doc, "M5")["activePassive"] = "active"   # 设计没写 activePassive
        hit = next(it for it in vl.validate(doc) if it.code == "CONTENT_MOB_DESIGN_MISMATCH")
        self.assertIn("activePassive", hit.message)

    def test_body_size_defaults_to_t1_on_both_sides(self):
        doc = demo()
        marker_of(doc, "M5")["bodySize"] = "t1"            # 设计没写 bodySize → 缺省 t1
        self.assertEqual([], codes(vl.validate(doc), "P1"))
        doc["monsterDesigns"][0]["bodySize"] = "t3"
        self.assertIn("CONTENT_MOB_DESIGN_MISMATCH", codes(vl.validate(doc), "P1"))

    def test_marker_duties_rules(self):
        doc = demo()
        marker_of(doc, "M5")["duties"] = "guide"
        self.assertIn("CONTENT_DUTIES_BAD", codes(vl.validate(doc), "P1"))
        doc = demo()
        marker_of(doc, "M5")["duties"] = ["guide", "fly"]
        self.assertIn("CONTENT_DUTY_UNKNOWN", codes(vl.validate(doc), "P1"))
        doc = demo()
        marker_of(doc, "M5")["duties"] = [7]
        self.assertIn("CONTENT_DUTY_UNKNOWN", codes(vl.validate(doc), "P1"))
        # 合法的多选数组 + 空数组都通过
        for duties in (["guide", "teach"], ["ability_lock"], []):
            doc = demo()
            marker_of(doc, "M5")["duties"] = duties
            self.assertEqual([], codes(vl.validate(doc), "P1"), duties)

    def test_duties_on_other_kind_is_p2_unused(self):
        doc = demo()
        marker_of(doc, "M3")["duties"] = ["guide"]
        self.assertIn("CONTENT_DUTIES_UNUSED", codes(vl.validate(doc), "P2"))

    def test_trap_requires_tier_and_design(self):
        doc = demo()
        trap = {"id": "M21", "areaId": "A2", "kind": "encounter", "role": "trap",
                "trigger": 8, "pos": [50, 0, 0], "ref": "尸傀", "note": ""}
        doc["birdseye"]["markers"].append(trap)
        p1 = codes(vl.validate(doc), "P1")
        self.assertIn("CONTENT_TIER_MISSING", p1)
        self.assertIn("CONTENT_MOB_REF_UNKNOWN", p1)
        self.assertNotIn("CONTENT_TRAP_TIER_UNUSED", codes(vl.validate(doc), "P2"))

    def test_trigger_summon_point_is_exempt(self):
        doc = demo()
        doc["birdseye"]["markers"].append({
            "id": "M900", "kind": "encounter", "tier": "trigger_summon",
            "pos": [1, 2, 0], "areaId": "A1", "summonMethod": "到达此处触发召唤",
            "ref": "未登记的召唤物",
        })
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P1"))
        self.assertNotIn("CONTENT_MOB_REF_UNKNOWN", codes(issues))

    def test_deprecated_codes_are_gone(self):
        doc = demo()
        marker_of(doc, "M5")["dutyType"] = "lurker"       # 旧字段：不再校验、也不报旧码
        codes_now = codes(vl.validate(doc))
        self.assertNotIn("CONTENT_DUTY_TYPE_UNKNOWN", codes_now)
        self.assertNotIn("CONTENT_DUTY_TYPE_UNUSED", codes_now)
        doc = demo()
        doc["birdseye"]["markers"].append(
            {"id": "M21", "areaId": "A2", "kind": "encounter", "role": "trap", "tier": "normal",
             "trigger": 8, "pos": [50, 0, 0], "ref": "Grunt", "note": ""})
        p2 = codes(vl.validate(doc), "P2")
        self.assertNotIn("CONTENT_TRAP_TIER_UNUSED", p2)


class MonsterDesignMigrationTest(unittest.TestCase):
    def test_design_missing_attack_type_gets_melee(self):
        doc = demo()
        design_of(doc).pop("attackType")
        self.assertTrue(lmig.migrate_monster_designs(doc))
        self.assertEqual("melee", design_of(doc)["attackType"])

    def test_existing_attack_type_is_kept(self):
        doc = demo()
        design_of(doc)["attackType"] = "ranged"
        self.assertFalse(lmig.migrate_monster_designs(doc))
        self.assertEqual("ranged", design_of(doc)["attackType"])

    def test_blank_attack_type_gets_melee(self):
        doc = demo()
        design_of(doc)["attackType"] = ""
        lmig.migrate_monster_designs(doc)
        self.assertEqual("melee", design_of(doc)["attackType"])

    def test_duty_type_becomes_duties(self):
        doc = demo()
        marker = marker_of(doc, "M5")
        marker["dutyType"] = "guide"
        self.assertTrue(lmig.migrate_monster_designs(doc))
        self.assertNotIn("dutyType", marker)
        self.assertEqual(["guide"], marker["duties"])

    def test_duty_type_merges_into_existing_duties(self):
        doc = demo()
        marker = marker_of(doc, "M5")
        marker["duties"] = ["teach"]
        marker["dutyType"] = "guide"
        lmig.migrate_monster_designs(doc)
        self.assertEqual(["teach", "guide"], marker["duties"])
        self.assertNotIn("dutyType", marker)

    def test_blank_duty_type_is_only_removed(self):
        doc = demo()
        marker = marker_of(doc, "M5")
        marker["dutyType"] = ""
        lmig.migrate_monster_designs(doc)
        self.assertNotIn("dutyType", marker)
        self.assertNotIn("duties", marker)

    def test_duty_type_on_other_kind_is_migrated_too(self):
        doc = demo()
        marker = marker_of(doc, "M3")               # collect
        marker["dutyType"] = "guide"
        lmig.migrate_monster_designs(doc)
        self.assertEqual(["guide"], marker["duties"])

    def test_migrate_entry_point_covers_designs_and_markers(self):
        doc = demo()
        design_of(doc).pop("attackType")
        marker_of(doc, "M5")["dutyType"] = "guide"
        out = lmig.migrate(doc)
        self.assertEqual("melee", design_of(out)["attackType"])
        self.assertEqual(["guide"], marker_of(out, "M5")["duties"])
        self.assertEqual([], codes(vl.validate(out), "P1"))

    def test_validate_migrates_before_checking(self):
        # validate() 先 normalize（含迁移）：设计缺 attackType 补 melee、dutyType → duties，
        # 因此旧数据经过校验不会因为这两条报错（迁移在深拷贝上做，不改调用方）。
        doc = demo()
        design_of(doc).pop("attackType")
        marker_of(doc, "M5")["dutyType"] = "guide"
        self.assertEqual([], codes(vl.validate(doc), "P1"))
        self.assertEqual("guide", marker_of(doc, "M5")["dutyType"], "迁移在深拷贝上做，不改调用方")
        # 直接迁移同一份数据也一致
        self.assertTrue(lmig.migrate_monster_designs(doc))
        self.assertEqual("melee", design_of(doc)["attackType"])
        self.assertEqual(["guide"], marker_of(doc, "M5")["duties"])
        self.assertEqual([], codes(vl.validate(doc), "P1"))


if __name__ == "__main__":
    unittest.main()

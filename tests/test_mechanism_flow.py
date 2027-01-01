#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""机关线（2026-12-20 定稿）：设计卡校验、构建包 mechanisms、生成计划与自动核对。"""
import unittest
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package  # noqa: E402
import gen_ue_mechanisms  # noqa: E402
import mechanism_check  # noqa: E402
import prototype_library as pl  # noqa: E402


def project_data():
    copy = {
        "id": "PC001", "kind": "basic", "name": "大厅升降台",
        "local": {
            "name": "大厅升降台", "kind": "basic", "actorClass": "/Game/WB/BP_Lift.BP_Lift_C",
            "states": [{"value": "top", "label": "顶部"}, {"value": "bottom", "label": "底部"}],
            "defaultState": "top",
            "paramSpecs": [{"key": "travel", "name": "行程", "unit": "m", "default": 3, "min": 1, "max": 10}],
        },
    }
    return {"schema": pl.PROJECT_SCHEMA, "copies": [copy]}


def good_need():
    return {
        "id": "PN01", "kind": "basic", "name": "大厅升降台", "copyId": "PC001",
        "design": {
            "areaId": "A1", "purpose": "把玩家送到二层", "discover": "进门看到平台",
            "trigger": "站上去按开关", "feedback": "平台升到二层", "failure": "掉回一层可重来",
            "depends": [], "acceptance": "按一下能升到二层",
        },
    }


def good_placement():
    return {"id": "PP01", "copyId": "PC001", "needId": "PN01", "partId": "", "pos": [1, 2, 0],
            "yaw": 0, "initialState": "top", "params": {"travel": 3}, "controls": []}


class MechanismLinksTest(unittest.TestCase):
    def test_design_card_seven_fields_and_placement_contract(self):
        doc = {"schema": "level-whitebox/1", "meta": {"levelId": "T01"}, "areas": [{"id": "A1", "name": "门厅"}],
               "prototypes": {"needs": [good_need()], "placements": [good_placement()]}}
        self.assertEqual(pl.validate_level_links(doc, project_data()), [])
        doc["prototypes"]["needs"][0]["design"]["purpose"] = ""
        issues = pl.validate_level_links(doc, project_data())
        self.assertTrue(any("MECHANISM_DESIGN_INCOMPLETE" in x and "purpose" in x for x in issues))
        doc["prototypes"]["needs"][0] = good_need()
        doc["prototypes"]["placements"][0]["initialState"] = ""
        self.assertTrue(any("MECHANISM_INITIAL_STATE_MISSING" in x for x in pl.validate_level_links(doc, project_data())))
        doc["prototypes"]["placements"][0] = good_placement()
        doc["prototypes"]["placements"][0]["initialState"] = "middle"
        self.assertTrue(any("MECHANISM_INITIAL_STATE_UNKNOWN" in x for x in pl.validate_level_links(doc, project_data())))
        doc["prototypes"]["placements"][0] = good_placement()
        doc["prototypes"]["placements"][0]["params"] = {"travel": 99}
        self.assertTrue(any("MECHANISM_PARAM_RANGE" in x for x in pl.validate_level_links(doc, project_data())))
        doc["prototypes"]["placements"][0]["params"] = {"fly": 1}
        self.assertTrue(any("MECHANISM_PARAM_UNKNOWN" in x for x in pl.validate_level_links(doc, project_data())))
        doc["prototypes"]["placements"][0] = good_placement()
        doc["prototypes"]["placements"][0]["controls"] = ["PP01"]
        self.assertTrue(any("MECHANISM_CONTROL_SELF" in x for x in pl.validate_level_links(doc, project_data())))
        doc["prototypes"]["placements"][0]["controls"] = ["PP99"]
        self.assertTrue(any("MECHANISM_CONTROL_UNKNOWN" in x for x in pl.validate_level_links(doc, project_data())))
        doc["prototypes"]["placements"][0]["controls"] = []
        doc["areas"] = [{"id": "A2", "name": "侧屋"}]
        self.assertTrue(any("MECHANISM_AREA_UNKNOWN" in x for x in pl.validate_level_links(doc, project_data())))

    def test_old_level_without_prototypes_still_clean(self):
        self.assertEqual(pl.validate_level_links({"schema": "level-whitebox/1"}, project_data()), [])


class MechanismPackageTest(unittest.TestCase):
    def test_build_package_emits_mechanisms_only_for_mechanism_cards(self):
        doc = {"meta": {"levelId": "T01", "name": "测试"},
               "prototypes": {"needs": [good_need(), {"id": "PN02", "kind": "ability", "name": "二段跳"}],
                              "placements": [good_placement()]}}
        import tempfile, json
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp) / "BuildWhiteboxTool" / "原型库"
            base.mkdir(parents=True)
            (base / "工程原型.json").write_text(json.dumps(project_data(), ensure_ascii=False), encoding="utf-8")
            rows = build_package.mechanisms(doc, tmp)
            self.assertEqual(len(rows), 1)
            row = rows[0]
            self.assertEqual(row["id"], "PP01")
            self.assertEqual(row["actorClass"], "/Game/WB/BP_Lift.BP_Lift_C")
            self.assertEqual(row["areaId"], "A1")
            self.assertEqual(row["initialState"], "top")
            self.assertEqual(row["params"], {"travel": 3})
            payload = build_package.build(doc, project_dir=tmp)
            self.assertEqual(payload["mechanisms"][0]["id"], "PP01")
            self.assertEqual(payload["stats"]["mechanisms"], 1)
            empty = build_package.build({"meta": {"levelId": "T02", "name": "空"}}, project_dir=tmp)
            self.assertNotIn("mechanisms", empty)


class MechanismCheckTest(unittest.TestCase):
    def package(self):
        return {"levelId": "T01", "mechanisms": [{
            "id": "PP01", "needId": "PN01", "actorClass": "/Game/WB/BP_Lift.BP_Lift_C",
            "pos": [1, 2, 0], "yaw": 90, "initialState": "top", "params": {"travel": 3},
        }]}

    def actual(self, **kw):
        row = {"id": "PP01", "className": "/Game/WB/BP_Lift.BP_Lift_C",
               "pos": [1, 2, 0], "yaw": 90, "initialState": "top", "params": {"travel": 3}}
        row.update(kw)
        return row

    def test_four_checks_pass_fail(self):
        rep = mechanism_check.evaluate(self.package(), [self.actual()])
        self.assertTrue(rep["ok"]); self.assertEqual(rep["status"], "passed")
        # 原型可选栏目会在实际回读里多带默认值（如门的单向／钥匙／权限条件）；
        # 自动核对只管设计落点写下的参数有没有写进去，不因多出的默认值误报。
        rep_extra = mechanism_check.evaluate(
            self.package(),
            [self.actual(params={"travel": 3, "openSides": "both", "unlockKind": "none", "unlockSatisfied": False})],
        )
        self.assertTrue(rep_extra["ok"], rep_extra["placements"][0]["issues"])
        self.assertTrue(mechanism_check.evaluate(self.package(), [])["placements"][0]["issues"][0].startswith("不在"))
        self.assertTrue(any("类不对" in x for x in mechanism_check.check_one(self.package()["mechanisms"][0], self.actual(className="/Game/WB/BP_Door.BP_Door_C"))))
        self.assertTrue(any("位置不对" in x for x in mechanism_check.check_one(self.package()["mechanisms"][0], self.actual(pos=[1.2, 2, 0]))))
        self.assertTrue(any("朝向不对" in x for x in mechanism_check.check_one(self.package()["mechanisms"][0], self.actual(yaw=0))))
        self.assertTrue(any("初始状态" in x for x in mechanism_check.check_one(self.package()["mechanisms"][0], self.actual(initialState="bottom"))))
        self.assertTrue(any("参数" in x for x in mechanism_check.check_one(self.package()["mechanisms"][0], self.actual(params={"travel": 5}))))
        self.assertEqual(mechanism_check.evaluate({"mechanisms": []}, [])["status"], "failed")

    def test_plan_modes_and_area_filter(self):
        pkg = self.package()
        pkg["mechanisms"].append({"id": "PP02", "areaId": "A2", "actorClass": "/Game/WB/BP_Door.BP_Door_C",
                                  "pos": [5, 0, 0], "yaw": 0, "initialState": "", "params": {}})
        p = gen_ue_mechanisms.build_plan(pkg, "static")
        self.assertEqual([r["id"] for r in p], ["PP01", "PP02"])
        self.assertIn("LW_GEN_MECH_STATIC", p[0]["tags"])
        a = gen_ue_mechanisms.build_plan(pkg, "active", "A2")
        self.assertEqual([r["id"] for r in a], ["PP02"])
        self.assertIn("LW_GEN_MECH_AREA_A2", a[0]["tags"])
        self.assertIn("LW_GEN_MECH_ACTIVE", a[0]["tags"])


if __name__ == "__main__":
    unittest.main()

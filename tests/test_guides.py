#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""2026-12-19 关卡引导（体验层）的校验测试（2026-12-25 数据层改版）。

口径：guides[] / guideCategories[] 是可选顶层集合（老关卡照常合法）。
引导目的 = 挂路线节点（nodeId，可缺省 = 未绑定，只出 P2 提示）+ 地图落点 pos
+ 目的分类 + 一句意图 + 至少 1 个子节点 children[]（引用现有内容 / 独立节点，统一 {pos, role, text?, ref?}）
+ 有效性结论 + 完成度。词表来自 scripts/guide-types.json（工作台同一份）。
旧 links[] 数据载入时迁到 children[]（引用型子节点）；保存写新结构。
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import level_migrate as lm  # noqa: E402
import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def codes(issues, level=None):
    return [it.code for it in issues if level is None or it.level == level]


def default_children():
    return [
        {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "marker", "id": "M5"}},
        {"pos": [15, 0, 0.2], "role": "landmark", "ref": {"type": "shape", "id": "S1"}},
    ]


def good_guide(**extra) -> dict:
    guide = {
        "id": "G1", "name": "入口指路", "category": "wayfind",
        "intent": "让玩家看见左边主路", "note": "", "pos": [10, 10, 0],
        "verdict": "pending",
        "children": default_children(),
    }
    guide.update(extra)
    return guide


def with_guides(*guides) -> dict:
    doc = demo()
    doc["guides"] = list(guides)
    return doc


class GuideValidationTest(unittest.TestCase):
    def test_old_demo_without_guides_is_still_valid(self):
        issues = vl.validate(demo())
        self.assertEqual([], [it.as_dict() for it in issues])
        self.assertFalse([c for c in codes(issues) if c.startswith("GUIDE")])

    def test_good_guide_with_default_categories_is_valid(self):
        doc = with_guides(good_guide())
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P0"))
        self.assertEqual([], codes(issues, "P1"))
        # 旧关卡引导未绑定路线节点：只出提示，不报错
        self.assertEqual(["GUIDE_ROUTE_UNBOUND"], [c for c in codes(issues) if c.startswith("GUIDE")])
        self.assertEqual("P2", next(it.level for it in issues if it.code == "GUIDE_ROUTE_UNBOUND"))

    def test_bound_guide_has_no_route_hint(self):
        doc = with_guides(good_guide(nodeId="N2"))
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P1"))
        self.assertFalse([c for c in codes(issues) if c.startswith("GUIDE")])

    def test_route_binding_rules(self):
        # 允许缺省 = 未绑定（只有 P2 提示）
        issues = vl.validate(with_guides(good_guide()))
        self.assertIn("GUIDE_ROUTE_UNBOUND", codes(issues, "P2"))
        self.assertNotIn("GUIDE_ROUTE_UNBOUND", codes(issues, "P1"))
        # 绑定了就必须指向存在的节点 id，且 nodeId 必须是非空字符串
        doc = with_guides(good_guide(nodeId="N999"))
        self.assertIn("GUIDE_ROUTE_UNKNOWN", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(nodeId=""))
        self.assertIn("GUIDE_ROUTE_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(nodeId=2))
        self.assertIn("GUIDE_ROUTE_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(nodeId="   "))
        self.assertIn("GUIDE_ROUTE_BAD", codes(vl.validate(doc), "P1"))

    def test_legacy_route_id_at_migrates_to_node_id(self):
        doc = demo()
        del doc["routeNodes"]
        del doc["routeEdges"]
        doc["routes"] = [{"id": "R-main", "kind": "main", "name": "旧主路",
                          "points": [[15, 0], [46, 0]]}]
        doc["guides"] = [good_guide(routeId="R-main", at=1, verdict="valid")]
        # 校验不改调用方传入的原始数据；迁移后引导改挂节点 id，不再报 GUIDE_ROUTE_*
        self.assertFalse([c for c in codes(vl.validate(doc)) if c.startswith("GUIDE_ROUTE")])
        self.assertIn("routeId", doc["guides"][0])
        normalized = vl.normalize(doc)
        self.assertNotIn("routeId", normalized["guides"][0])
        self.assertNotIn("at", normalized["guides"][0])
        self.assertEqual("N2", normalized["guides"][0]["nodeId"])
        # 解析不到节点的引导解绑并退回 pending
        doc = demo()
        del doc["routeNodes"]
        del doc["routeEdges"]
        doc["routes"] = [{"id": "R-main", "kind": "main", "points": [[15, 0], [46, 0]]}]
        doc["guides"] = [good_guide(routeId="R-missing", at=0, verdict="valid")]
        normalized = vl.normalize(doc)
        self.assertNotIn("nodeId", normalized["guides"][0])
        self.assertEqual("pending", normalized["guides"][0]["verdict"])

    def test_verdicts_and_notes(self):
        for verdict in ("pending", "valid", "invalid"):
            doc = with_guides(good_guide(verdict=verdict, nodeId="N2",
                                         verdictNote="光太暗了" if verdict == "invalid" else ""))
            issues = vl.validate(doc)
            self.assertNotIn("GUIDE_VERDICT_BAD", codes(issues))
            self.assertNotIn("GUIDE_VERDICT_NOTE_MISSING", codes(issues), verdict)
        doc = with_guides(good_guide(verdict="maybe"))
        self.assertIn("GUIDE_VERDICT_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(verdict="invalid"))
        self.assertIn("GUIDE_VERDICT_NOTE_MISSING", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(verdict="invalid", verdictNote="   "))
        self.assertIn("GUIDE_VERDICT_NOTE_MISSING", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(verdictNote=3))
        self.assertIn("GUIDE_VERDICT_NOTE_BAD", codes(vl.validate(doc), "P1"))

    def test_name_category_and_position(self):
        doc = with_guides(good_guide(name=""))
        self.assertIn("GUIDE_NAME_MISSING", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(category=""))
        self.assertIn("GUIDE_CATEGORY_MISSING", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(category="nope"))
        self.assertIn("GUIDE_CATEGORY_UNKNOWN", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(pos=[1, 2]))
        self.assertIn("GUIDE_POS_BAD", codes(vl.validate(doc), "P1"))

    def test_custom_categories_must_be_declared(self):
        doc = with_guides(good_guide(category="mystery"))
        doc["guideCategories"] = [{"id": "wayfind", "name": "指路"}, {"id": "mystery", "name": "悬念"}]
        issues = vl.validate(doc)
        self.assertNotIn("GUIDE_CATEGORY_UNKNOWN", codes(issues))
        self.assertFalse([c for c in codes(issues) if c.startswith("GUIDE") and c != "GUIDE_ROUTE_UNBOUND"])
        # 声明了自定义分类但缺名字 → P1
        doc["guideCategories"].append({"id": "blank", "name": ""})
        self.assertIn("GUIDE_CATEGORY_BAD", codes(vl.validate(doc), "P1"))
        # 重复分类 id → P1
        doc = with_guides(good_guide())
        doc["guideCategories"] = [{"id": "wayfind", "name": "指路"}, {"id": "wayfind", "name": "又指路"}]
        self.assertIn("GUIDE_CATEGORY_DUP", codes(vl.validate(doc), "P1"))
        # 写过的分类列表就是全部：删掉默认分类后，用旧 id 的引导要报未知分类
        doc = with_guides(good_guide())
        doc["guideCategories"] = [{"id": "teach", "name": "教学"}]
        self.assertIn("GUIDE_CATEGORY_UNKNOWN", codes(vl.validate(doc), "P1"))

    def test_empty_guide_is_an_error(self):
        # 引导下面至少一个子节点；空引导校验报错
        doc = with_guides(good_guide(children=[]))
        self.assertIn("GUIDE_CHILDREN_EMPTY", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide())
        doc["guides"][0].pop("children")
        self.assertIn("GUIDE_CHILDREN_EMPTY", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children="nope"))
        self.assertIn("GUIDE_CHILDREN_BAD", codes(vl.validate(doc), "P1"))

    def test_child_two_kinds(self):
        # 引用现有内容：ref = {type, id}
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "marker", "id": "M5"}},
            {"pos": [15, 0, 0.2], "role": "landmark", "ref": {"type": "shape", "id": "S1"}},
            {"pos": [5, 5, 0], "role": "distract", "ref": {"type": "water", "id": "W1"}},
        ]))
        doc["waterBodies"] = [{"id": "W1", "kind": "pool", "polygon": [[0, 0], [1, 0], [0, 1]], "level": 0}]
        self.assertNotIn("GUIDE_CHILD_REF_MISSING", codes(vl.validate(doc), "P1"))
        # 独立节点：不带 ref，pos 是新放的点，text 是手写文字
        doc = with_guides(good_guide(children=[
            {"pos": [1, 2, 0], "role": "goal", "text": "右边的梯子"},
        ]))
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P1"))
        # 两类混用
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "marker", "id": "M5"}},
            {"pos": [1, 2, 0], "role": "goal", "text": "右边的梯子"},
        ]))
        self.assertEqual([], codes(vl.validate(doc), "P1"))

    def test_children_rules(self):
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "wbnode", "id": "WN1"}}]))
        self.assertIn("GUIDE_CHILD_REF_TYPE_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "marker", "id": "M999"}}]))
        self.assertIn("GUIDE_CHILD_REF_MISSING", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "shape", "id": "S999"}}]))
        self.assertIn("GUIDE_CHILD_REF_MISSING", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "water", "id": "W9"}}]))
        self.assertIn("GUIDE_CHILD_REF_MISSING", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "marker", "id": ""}}]))
        self.assertIn("GUIDE_CHILD_REF_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": "marker:M5"}]))
        self.assertIn("GUIDE_CHILD_REF_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[
            {"pos": [2, 0, 0], "role": "attract", "ref": {"type": "marker", "id": "M5"}},
            {"pos": [2, 0, 0], "role": "goal", "ref": {"type": "marker", "id": "M5"}}]))
        self.assertIn("GUIDE_CHILD_DUP", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[{"pos": [2, 0, 0], "role": "boss", "text": "x"}]))
        self.assertIn("GUIDE_CHILD_ROLE_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[{"pos": [2, 0], "role": "goal", "text": "x"}]))
        self.assertIn("GUIDE_CHILD_POS_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=[{"pos": [2, 0, 0], "role": "goal", "text": 5}]))
        self.assertIn("GUIDE_CHILD_TEXT_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(children=["not-an-object"]))
        self.assertIn("GUIDE_CHILD_BAD", codes(vl.validate(doc), "P1"))

    def test_legacy_links_migrate_to_children(self):
        # 现有 links[] 数据平滑迁到新结构：引用型子节点，pos 默认取被引用对象位置（构件取几何中心）
        doc = demo()
        doc["guides"] = [{
            "id": "G1", "name": "入口指路", "category": "wayfind", "intent": "看见左边主路",
            "note": "", "pos": [10, 10, 0], "verdict": "valid",
            "links": [
                {"type": "marker", "id": "M5", "role": "attract"},
                {"type": "shape", "id": "S1", "role": "landmark"},
            ],
        }]
        converted = json.loads(json.dumps(doc))
        self.assertTrue(lm.migrate_guides(converted))
        guide = converted["guides"][0]
        self.assertNotIn("links", guide)
        self.assertEqual(2, len(guide["children"]))
        marker = next(m for m in doc["birdseye"]["markers"] if m["id"] == "M5")
        self.assertEqual([float(v) for v in marker["pos"]], guide["children"][0]["pos"])
        self.assertEqual({"type": "marker", "id": "M5"}, guide["children"][0]["ref"])
        self.assertEqual("attract", guide["children"][0]["role"])
        shape = next(s for s in doc["birdseye"]["shapes"] if s["id"] == "S1")
        box = shape["aabb"]
        self.assertEqual([(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2],
                         guide["children"][1]["pos"])
        self.assertEqual({"type": "shape", "id": "S1"}, guide["children"][1]["ref"])
        # 校验直接吃旧格式：迁移后通过，且不改调用方传入的原始数据
        before = json.dumps(doc, ensure_ascii=False)
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P1"))
        self.assertEqual(before, json.dumps(doc, ensure_ascii=False))
        # 旧 links 指向已不存在的对象：迁移后仍报引用缺失
        doc["guides"][0]["links"] = [{"type": "marker", "id": "M999", "role": "attract"}]
        issues = vl.validate(doc)
        self.assertIn("GUIDE_CHILD_REF_MISSING", codes(issues, "P1"))

    def test_dev_status_and_note(self):
        for status in ("not_started", "waiting", "in_progress", "done"):
            doc = with_guides(good_guide(devStatus=status, devNote="备注"))
            issues = vl.validate(doc)
            self.assertNotIn("GUIDE_DEV_STATUS_BAD", codes(issues))
            self.assertNotIn("GUIDE_DEV_NOTE_BAD", codes(issues))
        doc = with_guides(good_guide(devStatus="bogus"))
        self.assertIn("GUIDE_DEV_STATUS_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(devNote=3))
        self.assertIn("GUIDE_DEV_NOTE_BAD", codes(vl.validate(doc), "P1"))

    def test_guide_ids_and_collections(self):
        doc = with_guides(good_guide(nodeId="N1"), good_guide(nodeId="N2"))
        self.assertIn("GUIDE_ID_DUP", codes(vl.validate(doc), "P1"))
        doc = with_guides(good_guide(id=""))
        self.assertIn("GUIDE_ID_BAD", codes(vl.validate(doc), "P1"))
        doc = with_guides("not-an-object")
        self.assertIn("GUIDE_BAD", codes(vl.validate(doc), "P1"))
        doc = demo()
        doc["guides"] = "nope"
        self.assertIn("GUIDE_LIST_BAD", codes(vl.validate(doc), "P1"))
        doc["guides"] = "nope"
        doc["guideCategories"] = "nope"
        self.assertIn("GUIDE_CATEGORIES_BAD", codes(vl.validate(doc), "P1"))

    def test_vocab_matches_shared_json(self):
        raw = json.loads((ROOT / "scripts" / "guide-types.json").read_text(encoding="utf-8"))
        self.assertEqual([r["value"] for r in raw["roles"]], ["attract", "goal", "landmark", "distract"])
        self.assertEqual([r["value"] for r in raw["verdicts"]], ["pending", "valid", "invalid"])
        self.assertEqual(len(raw["defaultCategories"]), 7)
        self.assertEqual(set(vl.GUIDE_ROLE_VALUES), {r["value"] for r in raw["roles"]})
        self.assertEqual(set(vl.GUIDE_VERDICT_VALUES), {r["value"] for r in raw["verdicts"]})
        self.assertEqual(vl.GUIDE_DEFAULT_CATEGORY_IDS, [r["id"] for r in raw["defaultCategories"]])


if __name__ == "__main__":
    unittest.main()

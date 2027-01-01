#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""关卡类型基线的文本契约测试。

P01–P21 的目标值来自用户给定表，属于验收判据；用测试锁住行数、四类目标列与
关键原值，防止后续编辑时被悄悄改写，也防止接入点（闸门、设计文档、验收）被误删。
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PARAM_IDS = [f"P{i:02d}" for i in range(1, 22)]


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8-sig")


class BaselineTableTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = read("references/level-types.md")
        start = cls.doc.index("## 1. 21 项参数对比表")
        end = cls.doc.index("## 2. 判定规则")
        cls.section = cls.doc[start:end]
        cls.rows = {}
        for line in cls.section.splitlines():
            match = re.match(r"\|\s*(P\d{2})\s*\|", line)
            if match:
                cells = [c.strip() for c in line.strip().strip("|").split("|")]
                cls.rows[match.group(1)] = cells

    def test_table_lists_all_21_params_once(self):
        self.assertEqual(sorted(self.rows), PARAM_IDS)
        self.assertEqual(len(self.rows), 21)

    def test_table_has_four_target_columns(self):
        header = next(line for line in self.section.splitlines() if line.startswith("| 参数ID"))
        for column in ("线性目标", "宽线性目标", "箱庭目标", "开放世界目标"):
            self.assertIn(column, header)
        for pid, cells in self.rows.items():
            self.assertEqual(len(cells), 12, f"{pid} 列数不是 12: {cells}")

    def test_required_and_optional_counts(self):
        levels = [cells[-1] for cells in self.rows.values()]
        self.assertEqual(levels.count("必测"), 13)
        self.assertEqual(levels.count("选测"), 8)

    def test_spot_check_target_values(self):
        # 逐值抽查四类目标里最容易被改写/混淆的格子
        self.assertEqual(self.rows["P01"][6:10], ["≤1", "2–4/每段", "≥2/目标", "不设上限，区域连接≥3"])
        self.assertEqual(self.rows["P04"][3:5], ["单向通道×1＋双向通道×2÷空间节点数（全双向时=2E/V）", "条/节点"])
        self.assertEqual(self.rows["P04"][6:10], ["2.0–2.4", "2.4–3.6", "≥5.0", "3.6–5.0"])
        self.assertEqual(self.rows["P05"][6:10], ["0–1", "1–3", "≥8", "4–10"])
        self.assertEqual(self.rows["P13"][6:10], ["N/A", "按段落记录", "≥15", "1–8"])
        self.assertEqual(self.rows["P16"][6:10], ["主线±10%", "主线×1.2–1.5", "3–10/盒", "80–150+"])
        self.assertEqual(self.rows["P18"][6:10], ["N/A", "0.2–1", "≥1/盒", "0.2–1"])
        self.assertEqual(self.rows["P11"][3], "0=完全强制；5=可长期无视主线；评审打分")

    def test_p19_exit_rule_confirmed(self):
        # P19 已确认口径：只算区域入口；关卡整体出口单向或完成关卡目标后解锁；区域间门不要求单向
        for phrase in ("关卡整体出口", "完成关卡目标", "区域之间的门洞/坡道/桥默认双向"):
            self.assertIn(phrase, self.doc)
        self.assertIn("出口约束", read("references/acceptance.md"))

    def test_p15_estimate_and_p16_removed(self):
        self.assertIn("预估统计值", self.doc)
        self.assertIn("主线路径总长 ÷ 移动速度", self.doc)
        self.assertIn("P16 已移出", self.doc)
        acceptance = read("references/acceptance.md")
        self.assertIn("选测 7 项", acceptance)
        self.assertNotIn("P14/P16/P18", acceptance)

    def test_p05_counts_all_cycles(self):
        for phrase in ("方向与锁定不影响计数", "不管方向", "实际绕不回来"):
            self.assertIn(phrase, self.doc)
        self.assertNotIn("被单向通道切断、绕不回来的不计", self.doc)

    def test_topology_data_source(self):
        self.assertIn("topology", self.doc)
        self.assertIn("data-model.md", self.doc)
        data_model = read("references/data-model.md")
        self.assertIn("### 3.12 topology", data_model)
        self.assertIn("one-way", data_model)
        self.assertIn("locked", data_model)
        skill = read("SKILL.md")
        self.assertIn("topology", skill)
        acceptance = read("references/acceptance.md")
        self.assertIn("topology", acceptance)

    def test_judgement_and_scope_rules_documented(self):
        for phrase in ("均值", "N/A", "样本不足", "普查", "仅记录", "预估统计值", "只评估单个白盒", "按段落记录", "口径约定与待确认", "空间节点粒度", "出生点/出口", "连通性门禁", "不按区间判"):
            self.assertIn(phrase, self.doc)
        # 单关可判的参数范围必须写明（P04 已单列为连通性门禁，不在直接判定列表里）
        self.assertIn("P01–P03、P05–P12、P17、P19", self.doc)
        # 复合目标（P01 开放世界）必须单列判定，不能只当"无上限"
        self.assertIn("区域连接数 ≥3", self.doc)
        # P04 采用图论平均度 2E/V，并按可通行方向计数：单向 1、双向 2
        self.assertIn("单向通道计 1、双向通道计 2", self.doc)
        self.assertIn("2E/V", self.doc)
        self.assertNotIn("可步行连接边数÷空间节点数", self.doc)
        self.assertNotIn("2×可步行连接边数", self.doc)
        # P04/P05 分工必须写明：P04 连通性门禁、P05 回环主判
        self.assertIn("P05 作回环主判据", self.doc)


class WiringTest(unittest.TestCase):
    def test_skill_gate_asks_structure_type(self):
        skill = read("SKILL.md")
        self.assertIn("结构类型", skill)
        self.assertIn("references/level-types.md", skill)
        self.assertRegex(skill, r"9\.\s+\*\*类型定验收口径")

    def test_gate_declares_structure_type_and_scope(self):
        skill = read("SKILL.md")
        self.assertIn("结构类型", skill)
        self.assertIn("线性/宽线性/箱庭/开放世界", skill)
        self.assertIn("level-types.md", skill)

    def test_design_doc_has_baseline_section(self):
        design = read("references/design-doc.md")
        self.assertIn("### 12.1 关卡类型基线（P01–P21）", design)
        self.assertIn("level-types.md", design)
        self.assertIn("连通性门禁", design)

    def test_acceptance_has_baseline_section(self):
        acceptance = read("references/acceptance.md")
        self.assertIn("## 5. 类型基线测量（P01–P21）", acceptance)
        self.assertIn("必测 13 项", acceptance)
        self.assertIn("选测 7 项", acceptance)
        self.assertIn("仅记录", acceptance)
        self.assertIn("普查", acceptance)
        self.assertIn("连通性门禁", acceptance)
        self.assertIn("topology", acceptance)


if __name__ == "__main__":
    unittest.main(verbosity=2)

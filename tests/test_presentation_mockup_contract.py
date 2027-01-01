#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""契约测试：表现层先看效果图（硬规则 31）。"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8-sig")


class PresentationMockupContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.skill = read("SKILL.md")
        agents_path = ROOT / "AGENTS.md"
        cls.agents = agents_path.read_text(encoding="utf-8-sig") if agents_path.exists() else ""
        cls.readme = read("README.md")
        cls.ref = read("references/表现层效果图.md")

    def test_hard_rule_31_exists_and_is_continuous(self):
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        nums = [int(m.group(1)) for m in re.finditer(r"^(\d+)\.\s+\*\*", rules, re.M)]
        self.assertEqual(list(range(1, 32)), nums, "硬规则应为 1–31 且连续")
        rule = rules.split("31. **", 1)[1]
        for phrase in ("表现层", "模型效果图", "UI 效果图", "用户明确确认效果后才开发功能",
                       "方案批准不等于效果确认", "不得先做好功能再给用户看效果图",
                       "references/表现层效果图.md"):
            self.assertIn(phrase, rule, "硬规则 31 缺少: " + phrase)

    def test_skill_and_agents_mention_rule(self):
        self.assertIn("## 表现层先看效果图（2026-12-28 用户定；硬规则 31，不新增阶段编号）", self.skill)
        for phrase in ("references/表现层效果图.md", "UI 效果图", "模型效果图", "用户明确确认效果后才开发功能"):
            self.assertIn(phrase, self.skill, "SKILL.md 缺少: " + phrase)
        if self.agents:
            for phrase in ("硬规则 31", "表现层先看效果图", "references/表现层效果图.md", "UI 效果图", "模型效果图"):
                self.assertIn(phrase, self.agents, "AGENTS.md 缺少: " + phrase)

    def test_reference_doc_covers_scope_and_gate(self):
        for phrase in ("UI 效果图", "模型效果图", "特效", "动画", "材质", "贴图",
                       "方案批准不等于效果确认", "不得先做好功能再给用户看",
                       "用户明确确认", "效果确认不等于最终验收", "硬规则 28", "硬规则 21",
                       "不新增阶段编号"):
            self.assertIn(phrase, self.ref, "表现层效果图.md 缺少: " + phrase)
        for heading in ("## 1. 适用范围", "## 2. 闸门怎么走", "## 3. 硬口径",
                        "## 4. 与既有规则的关系", "## 5. 开工前自检"):
            self.assertIn(heading, self.ref, "表现层效果图.md 缺章节: " + heading)


if __name__ == "__main__":
    unittest.main()

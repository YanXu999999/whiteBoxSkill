#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""原型工坊契约：主动询问、确认后必须开发、占阶段 6，六步与工作台入口不得丢。"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class PrototypeWorkshopContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.skill = (ROOT / "SKILL.md").read_text(encoding="utf-8-sig")
        cls.ref = (ROOT / "references" / "prototype-workshop.md").read_text(encoding="utf-8-sig")
        cls.readme = (ROOT / "README.md").read_text(encoding="utf-8-sig")
        cls.js_main = (ROOT / "workbench" / "src" / "renderer" / "main.js").read_text(encoding="utf-8-sig")
        cls.js_ui = (ROOT / "workbench" / "src" / "renderer" / "prototype-ui.js").read_text(encoding="utf-8-sig")
        cls.index = (ROOT / "workbench" / "src" / "renderer" / "index.html").read_text(encoding="utf-8-sig")

    def test_workshop_is_stage_6(self):
        self.assertIn("## 阶段 6：原型工坊", self.skill)
        self.assertNotIn("## 原型工坊（独立上游，不占阶段编号）", self.skill)
        # 原型工坊占 6 号；16 号是差异审计（阶段标题契约另测）
        self.assertIn("## 阶段 16：差异审计与封版", self.skill)
        self.assertNotIn("## 阶段 17", self.skill)

    def test_ask_proactively_at_start_and_when_gap_found(self):
        gate = self.skill.split("## 启动闸门")[1].split("## 流程总览")[0]
        for phrase in ("原来的四件事外，**必须再主动问第 5 件", "原型需求（必问）",
                       "不能等用户自己提", "不能等用户自己提"):
            self.assertIn(phrase, gate)
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        self.assertIn("24. **原型需求必须主动问、确认后必须开发**", rules)
        for phrase in ("主动问", "用户确认需要", "必须进入本工坊", "不能只记 `待补`",
                       "不能锁成定稿", "不能写成已验证 / 已完成"):
            self.assertIn(phrase, self.ref)

    def test_six_steps_and_three_user_gates(self):
        for phrase in ("六步", "1 登记", "2 方案", "3 制作", "4 自检", "5 验收", "6 入册",
                       "先模型、后功能", "用户批准方案后，才可开始做外形模型",
                       "用户明确确认模型外形后才继续", "模型确认是独立闸门", "用户通过才算数"):
            self.assertIn(phrase, self.ref)
        for phrase in ("游戏里实际能操作", "能量出来", "用户亲手试过并明确通过", "只写文档"):
            self.assertIn(phrase, self.ref)

    def test_model_preview_gate_is_hard_rule_28(self):
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        self.assertIn("28. **原型先看模型、确认后才继续制作（2026-12-20 用户定）**", rules)
        for phrase in ("方案批准后", "先只用 Sculta", "用户明确确认模型外形后才继续",
                       "不得先把机关落进关卡", "模型确认不等于验收通过"):
            self.assertIn(phrase, rules)
        for phrase in ("2026-12-20 用户定", "硬规则 28", "用户明确确认模型外形后才继续",
                       "不得拿「用户已经批准方案」跳过模型的确认", "模型确认不等于验收通过",
                       "模型确认前不得开始做行为、碰撞、蓝图、专用测试关或实测"):
            self.assertIn(phrase, self.ref)

    def test_template_project_master_and_no_silent_changes(self):
        for phrase in ("templateProject", "一个清单项 + 一个专用测试关卡", "只有 `approved` 可领到工程",
                       "旧版本原样保留", "本工程已改", "只影响当前工程", "不再请用户验收",
                       "绝不自动替换", "先警告", "留存改版",
                       "先问用户是否允许按规范创建", "不自己猜"):
            self.assertIn(phrase, self.ref)
        self.assertNotIn("只有 `approved` 可" + "直接修改母版", self.ref)

    def test_workbench_entries_exist(self):
        self.assertIn('id="btnPrototypes"', self.index)
        self.assertIn("原型库…", self.index)
        for phrase in ("通过入册", "退回修改", "领到本工程", "留存改版并换新版", "放弃改版换新版"):
            self.assertIn(phrase, self.js_ui)
        for phrase in ("data-tab=\"prototypes\">原型需求", "机关", "角色能力",
                       "开发项检查 · 原型需求", "基础机关", "玩法机关"):
            self.assertIn(phrase, (ROOT / "workbench" / "src" / "renderer" / "panels.js").read_text(encoding="utf-8-sig"))
        for phrase in ("prototypesState",):
            self.assertIn(phrase, self.js_main)
        for phrase in ("prototypesDecide", "prototypesImportCopy", "prototypesSwitchCopy"):
            self.assertIn(phrase, self.js_ui)
        self.assertIn("原型工坊", self.readme)

    def test_library_asset_naming_rule(self):
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        self.assertIn("26. **原型库内容命名用中文（2026-12-20 用户定）**", rules)
        for phrase in ("用处类型", "机关_门01", "机关_移动平台02", "角色能力_空中平移01", "角色能力_基础3C",
                       "机关_门01_蓝图", "机关_门01_模型", "代码层", "英文", "文档与数据文件名"):
            self.assertIn(phrase, self.ref)


if __name__ == "__main__":
    unittest.main()

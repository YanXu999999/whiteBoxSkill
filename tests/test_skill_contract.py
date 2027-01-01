#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""技能契约测试：防止硬规则与关键规格被误删。

规则是给 Agent 看的，没有运行时；用文本契约测试保证它还在。

约定：`SKILL.md` 是流程索引，细则在 `references/`。所以除流程类断言外，
规格类断言用 `rules()` 在**全部文档**里找——只要还在 skill 里就算通过，
不绑定它写在哪一份（精简时允许把内容从 SKILL.md 挪进 reference）。
"""

from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

DOCS = [
    "SKILL.md",
    "references/design-doc.md",
    "references/level-types.md",
    "references/data-model.md",
    "references/content-design.md",
    "references/ruler-level.md",
    "references/monster-doc.md",
    "references/scene-doc.md",
    "references/items-doc.md",
    "references/blockout-ue.md",
    "references/ue-mcp-tools.md",
    "references/env-setup.md",
    "references/acceptance.md",
    "references/plan-views.md",
    "references/prototype-workshop.md",
    "references/flow-interview.md",
    "references/自然光流程.md",
]


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8-sig")


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.texts = {p: read(p) for p in DOCS}
        cls.skill = cls.texts["SKILL.md"]

    def rules(self, phrase: str) -> bool:
        return any(phrase in t for t in self.texts.values())

    def assertRule(self, phrase: str, msg: str = "") -> None:
        self.assertTrue(self.rules(phrase), msg or ("规格丢失: " + phrase))


class StartGateTest(Base):
    def test_skill_has_start_gate_section(self):
        self.assertIn("## 启动闸门", self.skill)
        self.assertIn("首条回复只做三件事", self.skill)
        self.assertIn("不建 `level.json`", self.skill)
        self.assertIn("不画图", self.skill)
        self.assertIn("不进 UE", self.skill)

    def test_skill_description_mentions_gate(self):
        frontmatter = self.skill.split("---", 2)[1]
        self.assertIn("Start gate", frontmatter)
        self.assertIn("3C", frontmatter)
        self.assertIn("level-whitebox", frontmatter)

    def test_start_gate_asks_three_things(self):
        gate = self.skill.split("## 启动闸门")[1].split("## 流程总览")[0]
        for phrase in ("3C", "类型与视角", "定位与时长", "结构类型", "箱庭", "开放世界"):
            self.assertIn(phrase, gate)

    def test_startup_asks_project_dir_and_creates_design_md(self):
        gate = self.skill.split("## 启动闸门")[1].split("## 流程总览")[0]
        for phrase in ("工程目录", "关卡编号", "design.md", "绝对路径", "快捷链接", "只问不建"):
            self.assertIn(phrase, gate, "启动闸门缺少: " + phrase)
        rules = self.skill.split("## 硬规则")[1]
        self.assertIn("唯一例外", rules)
        self.assertIn("design.md", rules)

    def test_hard_rule_one_line_start(self):
        rules = self.skill.split("## 硬规则")[1]
        self.assertIn("一句话启动不算需求", rules)

    def test_design_doc_requires_positioning_and_duration(self):
        text = self.texts["references/design-doc.md"]
        self.assertIn("目标时长", text)
        self.assertIn("区域数", text)


class OptionalConceptPlanTest(Base):
    """阶段 9 可选：启动闸门问启停，答案落 level.json，工作台页签跟开关走。"""

    def _gate(self) -> str:
        return self.skill.split("## 启动闸门")[1].split("## 流程总览")[0]

    def test_start_gate_asks_concept_switch(self):
        gate = self._gate()
        for phrase in ("概括鸟瞰图", "启用", "不启用", "阶段 9", "四件事"):
            self.assertIn(phrase, gate, "启动闸门缺少: " + phrase)
        self.assertIn("meta.conceptPlanEnabled", gate)
        self.assertIn("design.md", gate)

    def test_stage6_marked_optional(self):
        self.assertIn("## 阶段 9：概括鸟瞰图（可选）", self.skill)
        stage = self.skill.split("## 阶段 9：概括鸟瞰图（可选）")[1].split("## 阶段 10")[0]
        for phrase in ("可选阶段", "跳过", "不出", "conceptPlanEnabled"):
            self.assertIn(phrase, stage, "阶段 6 缺少: " + phrase)

    def test_skipping_moves_the_gates(self):
        stage4 = self.skill.split("## 阶段 8：流程图（早版）")[1].split("## 阶段 9")[0]
        self.assertIn("未启用概括鸟瞰图时直接进 10", stage4)
        stage6b = self.skill.split("## 阶段 10：走动白盒")[1].split("## 阶段 11")[0]
        for phrase in ("拓扑连通性门禁", "TOPOLOGY_DISCONNECTED", "TOPOLOGY_EXIT_UNREACHABLE"):
            self.assertIn(phrase, stage6b, "8 缺少替补门禁: " + phrase)
        stage7 = self.skill.split("## 阶段 13：引导项与路径流程定稿")[1].split("## 阶段 14")[0]
        self.assertIn("未启用时直接由 `level.json`", stage7)
        stage12 = self.skill.split("## 阶段 16")[1]
        self.assertIn("启用概括图时连阶段 9", stage12)

    def test_meta_field_documented(self):
        data = self.texts["references/data-model.md"]
        self.assertIn("conceptPlanEnabled", data)
        self.assertIn("缺字段按 `true`", data)
        self.assertIn("整段省略 `scenes`", data)
        design = self.texts["references/design-doc.md"]
        self.assertIn("| 概括鸟瞰图 | 启用", design)
        plan = self.texts["references/plan-views.md"]
        self.assertIn("阶段 9", plan)
        self.assertIn("概括鸟瞰图，可选", plan)
        self.assertIn("conceptPlanEnabled", plan)
        self.assertIn("五问答齐", self.texts["references/ruler-level.md"])

    def test_single_source_is_level_json(self):
        """口径只有一份：SKILL / data-model / 工作台都读 `meta.conceptPlanEnabled`，不再另存开关。"""
        for path in ("SKILL.md", "references/data-model.md", "references/plan-views.md"):
            self.assertIn("conceptPlanEnabled", self.texts[path], path)
        js = read("workbench/src/renderer/stages.js")
        for phrase in ("CONCEPT_PLAN_META_KEY", "conceptPlanEnabled", "visibleWorkspaceTabs",
                       "workspaceTabVisible"):
            self.assertIn(phrase, js)
        main = read("workbench/src/renderer/main.js")
        for phrase in ("async function setConceptPlan", "syncMenu", "menu:set-concept-plan",
                       "CONCEPT_PLAN_META_KEY"):
            self.assertIn(phrase, main)
        proc = read("workbench/src/main/main.js")
        for phrase in ("label: '设置'", "id: 'concept-plan'", "menu:sync",
                       "const menuState = { conceptPlan: true, levelOpen: false, theme: 'dark' }"):
            self.assertIn(phrase, proc)
        preload = read("workbench/src/main/preload.js")
        for phrase in ("syncMenu", "menu:set-concept-plan"):
            self.assertIn(phrase, preload)


class ProcessTest(Base):
    STAGE_HEADINGS = (
        "## 阶段 1：环境",
        "## 阶段 2：设计草案（完整、不锁稿）",
        "## 阶段 3：3C 数值",
        "## 阶段 4：3C 标尺",
        "## 阶段 5：内容设计锁稿",
        "## 阶段 6：原型工坊",
        "## 阶段 7：前置条件",
        "## 阶段 8：流程图（早版）",
        "## 阶段 9：概括鸟瞰图（可选）",
        "## 阶段 10：走动白盒",
        "## 阶段 11：玩法向规划",
        "## 阶段 12：逐区投放",
        "## 阶段 13：引导项与路径流程定稿",
        "## 阶段 14：逐区白盒",
        "## 阶段 15：实测与手调",
        "## 阶段 16：差异审计与封版",
    )

    def test_fifteen_stages_documented(self):
        for heading in self.STAGE_HEADINGS:
            self.assertIn(heading, self.skill, "缺失阶段正文: " + heading)

    def test_stage_order_is_content_then_chart_then_blockout(self):
        self.assertIn("1 → 2 → 3 → 4 → 5", self.skill)
        for phrase in ("阶段 8 是**早版**流程图", "6、7、8 可并行"):
            self.assertIn(phrase, self.skill)

    def test_discovery_is_one_round(self):
        self.assertIn("一次问齐", self.skill)
        self.assertIn("一次拍板", self.skill)

    def test_stage4_removed_markers_are_no_longer_required(self):
        """阶段 4：已移除的标记 / 机关清单不再提问或必填。"""
        stage4 = self.skill.split("## 阶段 2：设计草案（完整、不锁稿）")[1].split("## 阶段 3：3C 数值")[0]
        self.assertIn("已移除", stage4)
        self.assertIn("三类场景", stage4)
        self.assertNotIn("八类功能机关", stage4)

    def test_stage14_does_not_touch_data(self):
        self.assertIn("Agent 不参与", self.skill)
        self.assertIn("不做数据对齐", self.skill)

    def test_hard_rules_counted(self):
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        import re
        nums = [int(m.group(1)) for m in re.finditer(r"^(\d+)\.\s+\*\*", rules, re.M)]
        self.assertGreaterEqual(len(nums), 12, "硬规则少于 12 条")
        self.assertEqual(nums, list(range(1, len(nums) + 1)), "硬规则编号不连续")

    def test_level_json_is_single_source(self):
        self.assertIn("唯一可手改的源", self.skill)
        self.assertIn("DO NOT EDIT", self.skill)

    def test_blockout_tools_mandatory(self):
        self.assertIn("Blockout Tools", self.skill)
        self.assertRule("必须先让用户拍板")

    def test_naming_rule(self):
        self.assertIn("现实存在过的空间类型名", self.skill)
        self.assertIn("六档名单与数量只能由用户定", self.skill)

    def test_output_naming_convention(self):
        """硬规则 20：文件一律 `<关卡编号>_<中文用途>`，只有必须英文的才留英文。"""
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        self.assertIn("`<关卡编号>_<中文用途>`", rules)
        self.assertIn("_Mobs", rules)          # 明确列为不及格写法
        self.assertIn("_怪物.md", self.skill)
        self.assertIn("design.md", self.skill)


class FlowchartRuleTest(Base):
    def test_legend_is_documented(self):
        for phrase in ("圆节点", "实线", "双箭头", "不按锁上色", "requires",
                       "route", "direction", "z 0~8m", "N1"):
            self.assertRule(phrase)

    def test_data_model_has_legend_section(self):
        text = self.texts["references/data-model.md"]
        self.assertIn("#### 3.5.1 流程图图例（绘制规则）", text)
        for phrase in ("N+1 个圆", "不按锁上色", "requires", "route", "direction",
                       "edge.kind", "z 0~8m"):
            self.assertIn(phrase, text)

    def test_skill_points_at_legend(self):
        self.assertIn("data-model.md", self.skill)
        self.assertIn("图例", self.skill)

    def test_generator_and_tool_implement_legend(self):
        gen = read("scripts/gen_flow.py")
        for phrase in ("ROLE_CIRCLE", "ROUTE_DASH", "ACCESS_PALETTE", "area_z_label", "LEGEND_TEXT"):
            self.assertIn(phrase, gen)

    def test_same_level_line_overlap_uses_lightness(self):
        """同型线交叠：用明度分档，不改线型/色相/含义；脚本与图例都要有。"""
        data = self.texts["references/data-model.md"]
        for phrase in ("同型线交叠", "明度", "加亮", "压暗", "#b6d1ff", "#f8cd77", "#e29ee2"):
            self.assertIn(phrase, data)
        gen = read("scripts/gen_flow.py")
        for phrase in ("SPATIAL_ROUTE_TIER_LIGHTNESS", "route_tier_color",
                       "spatial_route_tiers", "同型线交叠"):
            self.assertIn(phrase, gen)


class FlowchartSelfCheckTest(Base):
    """阶段 5：出图后必须自查连线与位置（硬规则 22）。"""

    def _stage4(self) -> str:
        return self.skill.split("## 阶段 8：流程图（早版）")[1].split("## 阶段 9：概括鸟瞰图")[0]

    def test_stage5_requires_self_check(self):
        stage = self._stage4()
        for phrase in ("出图后自查", "连线完整", "连线正确", "位置正确",
                       "只看生成日志不算自查", "硬规则 22"):
            self.assertIn(phrase, stage, "阶段 5 缺少: " + phrase)

    def test_hard_rule_22_exists(self):
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        self.assertIn("必须自查连线与位置", rules)
        self.assertIn("自查不过不进阶段 9", rules)

    def test_self_check_section_documented(self):
        text = self.texts["references/data-model.md"]
        self.assertIn("#### 3.5.2 出图自查（连线 / 位置）", text)
        for phrase in ("BAD_EDGE", "缺口", "正交折线", "不压节点", "order"):
            self.assertIn(phrase, text)


class SpatialLayoutRuleTest(Base):
    def test_order_is_default(self):
        text = self.texts["references/data-model.md"]
        self.assertIn("新关卡默认 `order`", text)
        for phrase in ("主线", "支路向右", "正交折线", "自动留缺口"):
            self.assertRule(phrase)
        # 旧 spatial 规则还留在文档里（只给旧关卡），但不再宣称它是新关卡默认。
        self.assertIn("旧布局（legacy，仅旧关卡）", text)

    def test_spatial_thresholds_documented(self):
        data = self.texts["references/data-model.md"]
        for value in ("230", "66"):
            self.assertIn(value, data)
        for phrase in ("节点间距", "ui.xy", "分组框", "中心距", "0.5"):
            self.assertIn(phrase, data)

    def test_edge_visibility_rule(self):
        for phrase in ("避障", "不穿节点", "边标签", "分组框"):
            self.assertRule(phrase)

    def test_arrow_landing_rule(self):
        for phrase in ("端线段", "rounded=0", "26"):
            self.assertRule(phrase)

    def test_same_geometry_and_background(self):
        for phrase in ("同几何", "同底色", "折点", "points", "exitX"):
            self.assertRule(phrase)

    def test_readability_density_rule(self):
        for phrase in ("端口均衡", "度数", "0.75", "长边不穿框"):
            self.assertRule(phrase)

    def test_edge_avoids_group_title(self):
        self.assertRule("标题")
        self.assertRule("避让")

    def test_generator_implements_spatial(self):
        gen = read("scripts/gen_flow.py")
        for phrase in ("layout_spatial", "SPATIAL_LEGEND_TEXT", "ui.xy",
                       "SPATIAL_NODE_GAP_X_PX", "SPATIAL_NODE_GAP_Y_PX",
                       "SPATIAL_PORTS_PER_SIDE_MAX", "SPATIAL_DEGREE_PORT_EXCEPTION",
                       "SPATIAL_GROUP_PAD_PX", "SPATIAL_GROUP_HEADER_PX",
                       "SPATIAL_CLUSTER_CENTER_RATIO", "SPATIAL_EDGE_LEAD_PX",
                       "_route_spatial_edge", 'id="bg"'):
            self.assertIn(phrase, gen)
        self.assertTrue('as="points"' in gen or "mxPoint" in gen)


class ContentGateTest(Base):
    def test_content_rules_documented(self):
        # 2026-12-31：六档中文名统一为 弱敌 / 普通 / 强敌 / 精英 / Boss / 核心 Boss
        for phrase in ("核心场景", "链接场景", "拓展场景", "地标", "核心 Boss", "Boss",
                       "精英", "强敌", "普通", "弱敌", "杂项", "重要", "核心", "关键钥匙",
                       "数量评估", "六档"):
            self.assertRule(phrase)
        # 2026-12-31：SKILL.md 的六档中文名同样锁新用词（弱敌 / 普通 / 强敌 / 精英 / Boss / 核心 Boss）
        for phrase in ("核心 Boss", "强敌", "弱敌"):
            self.assertIn(phrase, self.skill)

    def test_six_tier_counts_are_user_decided(self):
        self.assertIn("六档名单与数量只能由用户定", self.skill)
        text = self.texts["references/content-design.md"]
        self.assertIn("六档名单与数量都只能由用户定", text)
        self.assertIn("不给建议数字", text)

    def test_content_design_reference(self):
        text = self.texts["references/content-design.md"]
        for phrase in ("## 1. 阶段 2 设计草案 / 阶段 5 内容设计锁稿", "## 2. 阶段 11：整关约束",
                       "## 3. 阶段 12：逐区投放",
                       "核心场景", "链接场景", "拓展场景", "地标", "核心 Boss", "Boss",
                       "精英", "强敌", "普通", "弱敌", "六档", "怪物名", "特性",
                       "子代理", "杂项", "重要", "核心", "关键钥匙", "数量评估",
                       "不给建议值", "先解释战斗体验", "引导", "情绪", "叙事"):
            self.assertIn(phrase, text)

    def test_design_doc_has_content_chapters(self):
        text = self.texts["references/design-doc.md"]
        for heading in ("## 5. 场景内容", "### 5.4 已移除：地标 / 视点 / 遮挡（不再产出）", "## 7. 怪物与收集物投放",
                        "### 7.1 怪物数量统计", "### 7.2 怪物文档（`<编号>_怪物.md`）",
                        "### 7.3 收集物", "### 7.4 数量闭合",
                        "### 12.1 关卡类型基线（P01–P21）"):
            self.assertIn(heading, text)
        for phrase in ("核心场景", "链接场景", "拓展场景", "BOSS", "关键钥匙"):
            self.assertIn(phrase, text)
        body = text.split("### 7.1 怪物数量统计")[1].split("### 7.2")[0]
        self.assertIn("用户定数量", body)
        self.assertNotIn("建议值", body, "§7.1 不应再有建议值列（六档数量由用户定）")

    def test_data_model_has_marker_content_fields(self):
        text = self.texts["references/data-model.md"]
        for phrase in ("#### 3.6.1 内容标记与 tier", "marker.tier", "CONTENT_TIER_MISSING",
                       "core_boss", "boss", "elite", "strong", "normal", "weak",
                       "CONTENT_MOB_NAME_MISSING", "BOSS_COUNT_REVIEW",
                       "misc", "important", "core", "key"):
            self.assertIn(phrase, text)
        self.assertNotIn("| `reachable` |", text, "旧 landmark 字段不应继续出现在现行字段表")

    def test_validator_and_tool_implement_content_rules(self):
        py = read("scripts/validate_layout.py")
        for phrase in ("ENCOUNTER_TIERS", "COLLECT_TIERS", "CONTENT_TIER_MISSING",
                       "CONTENT_TIER_UNKNOWN", "CONTENT_COUNT_BAD", "BOSS_COUNT_REVIEW",
                       "CONTENT_MOB_NAME_MISSING",
                       "CONTENT_ENCOUNTER_MISSING"):
            self.assertIn(phrase, py)
        self.assertNotIn("BOSS_MULTI", py)

    def test_monster_doc_is_separate_from_design(self):
        self.assertIn("_怪物.md", self.skill)
        doc = self.texts["references/monster-doc.md"]
        for phrase in ("战斗体验", "投放", "`ref`", "怪物设计", "monsterDesigns"):
            self.assertIn(phrase, doc)
        # 2026-12-31：§1 怪物清单表格与 §5 数量汇总与对账整节已删除
        self.assertNotIn("## 1. 怪物清单", doc)
        self.assertNotIn("数量汇总与对账", doc)
        design = self.texts["references/design-doc.md"]
        self.assertIn("### 7.1 怪物数量统计", design)
        self.assertIn("`<编号>_怪物.md`", design)
        self.assertIn("怪物名 / 特性 / 投放表抄回本章", design)
        demo = read("tests/fixtures/L01_怪物.md")
        # 2026-12-31：夹具对齐新模板 —— §1 怪物清单表格已删除，改成指向工作台「怪物设计」的说明
        self.assertIn("## 1. 怪物设计", demo)
        self.assertNotIn("## 1. 怪物清单", demo)
        for old_word in ("强力怪", "弱鸡怪", "核心BOSS", "普通BOSS"):
            self.assertNotIn(old_word, demo)

    def test_demo_markers_carry_tier(self):
        import json
        demo = json.loads(read("tests/fixtures/L01_Level.json"))
        markers = {m["id"]: m for m in demo["birdseye"]["markers"]}
        self.assertEqual("normal", markers["M5"]["tier"])
        self.assertEqual(3, markers["M5"]["count"])
        self.assertIn("Grunt", markers["M5"]["ref"])
        self.assertEqual("strong", markers["M6"]["tier"])
        self.assertIn("盾兵", markers["M6"]["ref"])
        self.assertEqual("important", markers["M3"]["tier"])


class MonsterRoleTest(Base):
    def test_roles_documented(self):
        for phrase in ("巡逻", "驻守", "伏兵", "援兵", "引导", "陷阱",
                       "patrol", "guard", "ambush", "reinforcement", "lure", "trap",
                       "path", "group", "trigger", "巡逻 + 驻守为主"):
            self.assertRule(phrase)

    def test_content_design_has_positioning_section(self):
        text = self.texts["references/content-design.md"]
        self.assertIn("### 3.2 怪物定位（每个投放点必须标一种）", text)
        for phrase in ("正常路径", "伏兵", "援兵", "引导", "陷阱", "共存",
                       "巡逻 + 驻守为主", "同一区", "trigger"):
            self.assertIn(phrase, text)

    def test_data_model_has_role_section(self):
        text = self.texts["references/data-model.md"]
        self.assertIn("#### 3.6.2 怪物定位（`encounter.role`）", text)
        for phrase in ("patrol", "guard", "ambush", "reinforcement", "lure", "trap",
                       "CONTENT_ROLE_MISSING", "CONTENT_GROUP_ANCHOR_MISSING",
                       "CONTENT_PATROL_PATH_MISSING", "CONTENT_TRIGGER_MISSING",
                       "CONTENT_MOB_REF_UNKNOWN"):
            self.assertIn(phrase, text)

    def test_monster_doc_has_positioning_sections(self):
        doc = self.texts["references/monster-doc.md"]
        for phrase in ("### 4.1 定位设计", "### 4.2 投放表", "### 4.3 陷阱怪",
                       "正常路径可见性"):
            self.assertIn(phrase, doc)

    def test_validator_and_tool_implement_roles(self):
        py = read("scripts/validate_layout.py")
        for phrase in ("ENCOUNTER_ROLES", "CONTENT_ROLE_MISSING", "CONTENT_ROLE_UNKNOWN",
                       "CONTENT_PATROL_PATH_MISSING", "CONTENT_GROUP_MISSING",
                       "CONTENT_GROUP_ANCHOR_MISSING", "CONTENT_ROLE_MIX",
                       "CONTENT_MOB_REF_UNKNOWN"):
            self.assertIn(phrase, py)


class McpLayerTest(Base):
    def test_three_paths_documented(self):
        for phrase in ("MCP 原生工具（首选）", "MCP → Python", "人跑 Python（回退）"):
            self.assertIn(phrase, self.skill)

    def test_discovery_and_serial_call_rules(self):
        for phrase in ("list_toolsets", "describe_toolsets", "call_tool", "toolset_name",
                       "串行", "拆短", "先读后写", "元工具"):
            self.assertRule(phrase)

    def test_engine_version_is_59(self):
        self.assertIn("5.9", self.skill)
        self.assertNotIn("UE 5.7+", self.skill)

    def test_mcp_reference_documents_verified_facts(self):
        text = self.texts["references/ue-mcp-tools.md"]
        for phrase in ("ModelContextProtocol", "8000", "/mcp", "AllToolsets",
                       "list_toolsets", "describe_toolsets", "describe_tools", "call_tool",
                       "**没有**", "一次只跑一个工具调用", "工具搜索",
                       "实验性", "mcp_probe.py", "GenerateClientConfig", "RefreshTools",
                       "1872", "toolset_name", "refPath", "scale3D",
                       "execute_python", "isError", "5.9.0-60738873"):
            self.assertIn(phrase, text)

    def test_mcp_probe_script_contract(self):
        source = read("scripts/mcp_probe.py")
        for phrase in ("initialize", "tools/list", "tools/call", "list_toolsets",
                       "Mcp-Session-Id", "text/event-stream", "DEFAULT_URL", "PROBE_VERSION"):
            self.assertIn(phrase, source)

    def test_env_check_probes_mcp(self):
        source = read("scripts/env_check.py")
        for phrase in ("mcp_probe", "check_mcp_server", "check_mcp_plugins",
                       "ModelContextProtocol", "AllToolsets", "read_engine_version",
                       "--mcp-url", "--skip-mcp"):
            self.assertIn(phrase, source)

    def test_env_setup_documents_mcp_setup(self):
        text = self.texts["references/env-setup.md"]
        for phrase in ("Unreal MCP", "ModelContextProtocol.StartServer",
                       "GenerateClientConfig", "mcp_probe.py", "5.9"):
            self.assertIn(phrase, text)

    def test_blockout_reference_has_two_paths(self):
        text = self.texts["references/blockout-ue.md"]
        self.assertIn("MCP（首选）", text)
        self.assertIn("Python 脚本（回退）", text)
        self.assertIn("5.9", text)


class Stage2DeepeningTest(Base):
    def test_three_skill_dependency(self):
        self.assertIn("三个内容 skill", self.skill)
        for name in ("monster-placement", "scene-design", "item-placement"):
            self.assertIn(name, self.skill)
        self.assertIn("缺一", self.skill)

    def test_mechanism_content_gate(self):
        for phrase in ("玩法挑战", "challenge",
                       "CONTENT_CHALLENGE_PRECURSOR_MISSING", "CONTENT_CHALLENGE_STAGE_ORDER"):
            self.assertRule(phrase)
        text = self.texts["references/data-model.md"]
        self.assertIn("#### 3.6.5 机关与玩法挑战标记", text)
        content = self.texts["references/content-design.md"]
        self.assertIn("### 1.7 每区战斗空间需求", content)
        self.assertIn("### 2.4 玩法挑战与四段", content)
        for ctype in ("platforming", "puzzle", "chase", "timing", "combo"):
            self.assertIn(ctype, content)

    def test_content_plan_and_area_detail(self):
        for phrase in ("内容规划总表", "区域内容包", "CONTENT_DENSITY_THIN", "区域详图"):
            self.assertRule(phrase)

    def test_design_doc_has_plan_table_and_area_rows(self):
        text = self.texts["references/design-doc.md"]
        self.assertIn("### 5.5 内容规划总表", text)
        self.assertIn("按区明细", text)

    def test_scene_and_items_templates_exist(self):
        scene = self.texts["references/scene-doc.md"]
        for phrase in ("场景构成与第一眼", "视线、遮挡与揭示", "叙事痕迹", "每区空间深化", "引导意图"):
            self.assertIn(phrase, scene)
        items = self.texts["references/items-doc.md"]
        for phrase in ("张力曲线", "投放表", "看见→挑战→获取", "隐藏手法"):
            self.assertIn(phrase, items)

    def test_data_model_has_current_density_and_no_archived_detail(self):
        text = self.texts["references/data-model.md"]
        for phrase in ("#### 3.6.4 每区细节下限", "CONTENT_DENSITY_THIN",
                       "budget.contentDensity"):
            self.assertIn(phrase, text)
        for phrase in ("#### 3.6.3 空间细节标记", "OCCLUDER_SHAPE_UNKNOWN"):
            self.assertNotIn(phrase, text, "旧 viewpoint / occluder 存档段不应保留")

    def test_validator_implements_density(self):
        py = read("scripts/validate_layout.py")
        for phrase in ("CONTENT_DENSITY_DEFAULT", "CONTENT_DENSITY_BY_KIND",
                       "CONTENT_DENSITY_THIN"):
            self.assertIn(phrase, py)

    def test_acceptance_has_per_area_items(self):
        text = self.texts["references/acceptance.md"]
        for phrase in ("分区细节密度", "内容标记", "道具投放"):
            self.assertIn(phrase, text)


class RulerTest(Base):
    """阶段 2：3C 标尺关卡的流程、十站口径与脚本契约。"""

    STATIONS = ("门", "可跳跃栏杆", "不可跳跃栏杆/窗口", "可跳上台阶",
                "不可跳上台阶", "可上坡度", "不可上坡度",
                "最长可跳跃距离", "室内天花板", "无障碍落差")

    def test_stage_documented(self):
        self.assertIn("## 阶段 4：3C 标尺", self.skill)
        self.assertIn("4 3C 标尺", self.skill)  # 流程总览表格行
        self.assertIn("不进入阶段 5 的锁稿表", self.skill)
        self.assertIn("3C 没有标尺实测", self.skill)
        # 「实测」= 整关是否通过初步验收，不是逐站数值
        self.assertIn("初步验收", self.skill)
        self.assertIn("整关通过初步验收", self.skill)

    def test_ten_stations_in_order(self):
        doc = self.texts["references/ruler-level.md"]
        positions = [doc.index(name) for name in self.STATIONS]
        self.assertEqual(sorted(positions), positions, "十站顺序必须固定")
        for name in self.STATIONS:
            self.assertIn(name, doc)

    def test_rule_thirty_percent_and_visual_gap(self):
        for phrase in ("1.3", "20 cm", "10°", "向下取整", "向上取整"):
            self.assertRule(phrase)

    def test_floor_labels_and_orientation(self):
        doc = self.texts["references/ruler-level.md"]
        for phrase in ("地面文字", "TextRenderActor", "pitch=90, yaw=180", "(roll, pitch, yaw)", "镜像"):
            self.assertIn(phrase, doc)

    def test_level_path_and_idempotency(self):
        for phrase in ("/Game/Whitebox/标尺", "LW_RULER", "工程级", "幂等"):
            self.assertRule(phrase)

    def test_measurement_loop(self):
        doc = self.texts["references/ruler-level.md"]
        for phrase in ("初步验收", "实测", "未实测", "5%", "拍板"):
            self.assertIn(phrase, doc)
        self.assertIn("ruler_spec.py --check", self.skill + doc)

    def test_ruler_spec_contract(self):
        source = read("scripts/ruler_spec.py")
        for phrase in ("STATION_ORDER", "BLOCKED_RATIO", "MIN_HEIGHT_GAP_CM",
                       "MIN_SLOPE_GAP_DEG", "labelRotation", "compare_metrics",
                       "METRICS_DRIFT", "--check", "schema"):
            self.assertIn(phrase, source)

    def test_generator_contract(self):
        source = read("scripts/gen_ruler_level.py")
        for phrase in ("LW_RULER", "TextRenderActor", "Rotator(", "rulerLevelPath",
                       "rulerSpec", "标尺_建造报告", "roll", "pitch"):
            self.assertIn(phrase, source)

    def test_check_script_contract(self):
        source = read("scripts/ruler_check.py")
        for phrase in ("LW_RULER", "TEXT_ROTATION", "TEXT_MISSING", "STATION_ORDER",
                       "JUMP_GAP", "标尺_校验报告"):
            self.assertIn(phrase, source)

    def test_demo_spec_and_doc_exist(self):
        for path in ("tests/fixtures/标尺_Ruler.json", "tests/fixtures/标尺_测站表.md"):
            self.assertTrue((ROOT / path).exists(), path)


class FieldLabelTest(Base):
    """硬规则 19：数值表的英文字段名必须配中文说明（走路速度 / 最大可走坡度）。"""

    def test_hard_rule_19_exists(self):
        rules = self.skill.split("## 硬规则")[1].split("## 产物目录")[0]
        self.assertIn("数值表字段必须带中文说明", rules)
        self.assertIn("walkSpeed", rules)

    def test_design_doc_has_chinese_field_column(self):
        design = self.texts["references/design-doc.md"]
        body = design.split("### 3.1 引用 `metrics`")[1].split("### 3.2")[0]
        self.assertIn("| 字段 | 中文说明 | 值 | 单位 | 来源 / 口径 |", body)
        self.assertIn("字段必须带中文说明", body)
        for name in ("胶囊半径", "胶囊半高", "走路速度", "跑步速度",
                     "起跳垂直初速", "最大可跨台阶高度", "最大可走坡度",
                     "相机弹簧臂长度", "相机相对偏移"):
            self.assertIn(name, body, "§3.1 缺中文说明: " + name)

    def test_stage_2_asks_for_chinese_field_names(self):
        stage = self.skill.split("## 阶段 3：3C 数值")[1].split("## 阶段 4")[0]
        self.assertIn("中文说明", stage)
        self.assertIn("硬规则 19", stage)


class PlanViewContractTest(Base):
    """阶段 9/12：两张计划视图、多层与剖面、功能机关库（路线网状图不再出计划图）。"""

    def test_plan_views_reference(self):
        text = self.texts["references/plan-views.md"]
        for phrase in ("概括鸟瞰图", "区域详图", "分层平面", "剖面",
                       "概括图", "派生", "不是独立源", "routeNodes", "routeEdges"):
            self.assertIn(phrase, text)
        self.assertNotIn("## 2. 路线与情绪图", text, "路线图视图已取消")

    def test_drawio_sync_contract(self):
        text = self.texts["references/plan-views.md"]
        for phrase in ("drawio", "import_plan.py", "data-lw-version",
                       "DRAWIO_UNKNOWN_CELL", "DRAWIO_MISSING_CELL", "DRAWIO_DUP_CELL",
                       "回写白名单", "只回写", "几何编辑器"):
            self.assertIn(phrase, text)

    def test_plan_views_are_derived(self):
        text = self.texts["references/plan-views.md"]
        self.assertIn("只从 `level.json` 生成", text)
        self.assertIn("图不是证据", text)

    def test_concept_plan_is_scene_block(self):
        """概括图以场景为块（scenes），块内区域只画细框；叙事留在 areas[].story，不逐区塞进块里。"""
        plan = self.texts["references/plan-views.md"]
        for phrase in ("以场景为块", "scenes[]", "区域细框", "可读性硬指标", "比例尺"):
            self.assertIn(phrase, plan)
        data = self.texts["references/data-model.md"]
        for phrase in ("#### 3.4.1 scenes", "`story`", "SCENE_AREA_DUP", "STORY_BAD"):
            self.assertIn(phrase, data)
        for phrase in ("以场景为块", "scenes[]", "≤ 2600 px"):
            self.assertIn(phrase, self.skill)
        gen = read("scripts/gen_plan.py")
        for phrase in ("lw-scene:", "lw-legend", "scene_areas", "area_story", "with_story"):
            self.assertIn(phrase, gen)

    def test_data_model_has_plan_sections(self):
        text = self.texts["references/data-model.md"]
        for phrase in ("### 3.13", "### 3.14", "### 3.15", "### 3.16",
                       "FLOOR_CONNECTION_MISSING", "routeNodes", "routeEdges",
                       "ROUTE_EMPTY", "ROUTE_NODE_BAD_POS", "ROUTE_EDGE_ENDPOINT_UNKNOWN",
                       "ROUTE_START_BLOCKED", "ROUTE_EMOTION_GATE",
                       "GUIDE_CHILD", "SECTION_OUT_OF_AREA", "handTuned"):
            self.assertIn(phrase, text)

    def test_validator_implements_plan_views(self):
        py = read("scripts/validate_layout.py")
        for code in ("FLOOR_BAD", "FLOOR_Z_DUP", "FLOOR_Z_BAD", "FLOOR_CONNECTION_MISSING",
                     "ROUTE_NODES_BAD", "ROUTE_EDGES_BAD", "ROUTE_NODE_NO_ID",
                     "ROUTE_NODE_DUP_ID", "ROUTE_NODE_BAD_POS", "ROUTE_NODE_KIND_UNKNOWN",
                     "ROUTE_NODE_BAD_Z", "ROUTE_NODE_BAD_FLAG", "ROUTE_NODE_EMOTION_BAD",
                     "ROUTE_NODE_EMOTION_VALUE", "ROUTE_EDGE_NO_ID", "ROUTE_EDGE_DUP_ID",
                     "ROUTE_EDGE_ENDPOINT_UNKNOWN", "ROUTE_EDGE_SELF",
                     "ROUTE_EDGE_BAD_FLAG", "ROUTE_EDGE_DUP",
                     "ROUTE_EMPTY", "ROUTE_NO_START", "ROUTE_NO_END",
                     "ROUTE_START_BLOCKED", "ROUTE_END_ORPHAN", "ROUTE_NODE_ISOLATED",
                     "ROUTE_EMOTION_GATE",
                     "GUIDE_CHILDREN_EMPTY", "GUIDE_CHILD_REF_MISSING",
                     "GUIDE_ROUTE_UNBOUND", "GUIDE_ROUTE_BAD", "GUIDE_ROUTE_UNKNOWN",
                     "SECTION_BAD", "SECTION_AREA_UNKNOWN", "SECTION_ENUM",
                     "SECTION_OUT_OF_AREA"):
            self.assertIn(code, py)

    def test_config_has_mechanism_project(self):
        py = read("scripts/env_check.py")
        for phrase in ("mechanismProject", "mechanismRoot", "merge_config"):
            self.assertIn(phrase, py)
        self.assertIn("mechanismProject", read("tests/fixtures/config.example.json"))

    def test_demo_has_routes(self):
        """Z01_legacy_minimal.json 保留旧格式（areas + value 情绪点），专门作为旧数据转换的输入；其余夹具已是网状图格式。"""
        import json
        import sys
        sys.path.insert(0, str(ROOT / "scripts"))
        import level_migrate as lm
        legacy = json.loads(read("tests/fixtures/Z01_legacy_minimal.json"))
        self.assertEqual("main", legacy["routes"][0]["kind"])
        self.assertEqual(["A1", "A2"], legacy["routes"][0]["areas"])
        self.assertNotIn("points", legacy["routes"][0], "Z01 是旧数据转换输入")
        self.assertEqual(4, legacy["routes"][0]["emotion"][0]["value"])
        converted = json.loads(json.dumps(legacy))
        self.assertTrue(lm.migrate_routes_to_graph(converted))
        self.assertNotIn("routes", converted, "迁移后删掉旧 routes")
        nodes = converted["routeNodes"]
        self.assertEqual(["N1", "N2"], [n["id"] for n in nodes])
        self.assertEqual(["main", "main"], [n["kind"] for n in nodes])
        self.assertEqual(["主线：前厅 → 侧廊 1", "主线：前厅 → 侧廊 2"],
                         [n["name"] for n in nodes])
        self.assertEqual([[10.0, 0.0], [30.0, 0.0]], [n["pos"] for n in nodes])
        self.assertEqual([[], [{"label": "紧张"}]], [n["emotion"] for n in nodes])
        self.assertEqual([{"id": "E1", "a": "N1", "b": "N2", "oneWay": False}],
                         converted["routeEdges"])
        self.assertEqual("N2", converted["guides"][0]["nodeId"])
        self.assertNotIn("routeId", converted["guides"][0])
        # 其余夹具已是网状图（节点 + 线段），不再需要转换
        demo = json.loads(read("tests/fixtures/L01_Level.json"))
        self.assertNotIn("routes", demo)
        self.assertTrue(demo["routeNodes"])
        self.assertEqual(demo["routeNodes"][0]["id"], demo["routeEdges"][0]["a"])


class PlanScriptTest(Base):
    """计划视图脚本：导出契约、回写契约、7 工程初始化。"""

    def test_skill_lists_plan_scripts(self):
        for name in ("gen_plan.py", "import_plan.py"):
            self.assertIn(name, self.skill)

    def test_gen_plan_contract(self):
        src = read("scripts/gen_plan.py")
        for phrase in ("data-lw-version", "data-lw-origin", "data-lw-scale",
                       "概括图", "区域图", "concept", "area",
                       "plan-views.md", "drawio"):
            self.assertIn(phrase, src)
        self.assertNotIn("route_body", src)
        self.assertNotIn("ROUTE_COLORS", src)

    def test_import_plan_contract(self):
        src = read("scripts/import_plan.py")
        for phrase in ("DRAWIO_UNKNOWN_CELL", "DRAWIO_MISSING_CELL", "DRAWIO_DUP_CELL",
                       "DRAWIO_FORBIDDEN_FIELD", "data-lw-version", "只回写", "markers"):
            self.assertIn(phrase, src)


class IdentityTest(Base):
    """G1：actor 标签必须带 shape.id，identity 不随构件顺序漂移。"""

    def test_label_template_uses_shape_id(self):
        self.assertIn("{area}_{kind}_{id}", self.texts["references/blockout-ue.md"])
        for name, text in self.texts.items():
            self.assertNotIn("{area}_{kind}_{seq:03d}", text, name)

    def test_blockout_scripts_pass_shape_id(self):
        for path in ("scripts/gen_ue_blockout.py", "scripts/ue_smoke_check.py"):
            self.assertIn('id=shape.get("id")', read(path), path)

    def test_ruler_labels_are_shape_ids(self):
        for path in ("scripts/gen_ruler_level.py", "scripts/ruler_check.py"):
            self.assertIn('"{id}"', read(path), path)


class BypassTest(Base):
    """旧机关口径已随 16 号流程停用（实现状态 / bypassed 不再出现）。"""


    def test_mech_doc_no_longer_records_implementation_state(self):
        text = self.texts["references/content-design.md"]
        for phrase in ("实现状态", "implemented", "bypassed"):
            self.assertNotIn(phrase, text)

    def test_acceptance_no_longer_requires_implementation_state(self):
        self.assertNotIn("实现状态", self.texts["references/acceptance.md"])


class DriftAuditTest(Base):
    """15.1：差异审计有专用回读工具；冒烟/几何校验认阶段 tag。"""

    def test_skill_and_acceptance_point_at_drift_script(self):
        self.assertIn("drift_ue.py", self.skill)
        self.assertIn("drift_ue.py", self.texts["references/acceptance.md"])
        self.assertIn("意图", self.texts["references/acceptance.md"])

    def test_drift_script_contract(self):
        src = read("scripts/drift_ue.py")
        for phrase in ("latest_baseline", "diff_inventory", "handPlaced", "LW_BASELINE",
                       "意图（用户填）", "只读", "baselineIsWorkingCopy"):
            self.assertIn(phrase, src)

    def test_check_scripts_follow_stage_tag(self):
        smoke = read("scripts/ue_smoke_check.py")
        self.assertIn('config.get("tag")', smoke)
        validate = read("scripts/validate_ue.py")
        self.assertIn("TAG_PREFIX", validate)
        self.assertIn("startswith(TAG_PREFIX)", validate)
        self.assertIn("config.tag", self.texts["references/blockout-ue.md"])


class OutputDirsTest(Base):
    """硬规则 21：工程里只落 design/（用户读）与 BuildWhiteboxTool/（用户不读）两个目录。"""

    def _rules(self) -> str:
        return self.skill.split("## 硬规则")[1].split("## 产物目录")[0]

    def _tree(self) -> str:
        env = self.texts["references/env-setup.md"]
        return env.split("## 5. 目录约定")[1].split("```")[1]

    def test_hard_rule_21_exists(self):
        rules = self._rules()
        self.assertIn("工程里只落两个目录", rules)
        for phrase in ("<工程>/design/", "<工程>/BuildWhiteboxTool/", "不再建 `Whitebox/`"):
            self.assertIn(phrase, rules)
        self.assertIn("完整产物树与命名例外见 `references/env-setup.md` §5", self.skill)

    def test_design_folder_holds_readable_docs(self):
        tree = self._tree()
        for phrase in ("design/", "design.md", "_流程图.drawio", "_概括图.drawio",
                       "_怪物.md", "标尺_测站表.md"):
            self.assertIn(phrase, tree)

    def test_tool_folder_holds_machine_data_reports_and_scripts(self):
        tree = self._tree()
        for phrase in ("BuildWhiteboxTool/", "level-whitebox.config.json", "_Level.json",
                       "标尺_Ruler.json", "_白盒报告", "_冒烟报告", "_差异报告",
                       "versions/", "terrain/", "backup/", "scripts/"):
            self.assertIn(phrase, tree)

    def test_start_gate_creates_two_folders(self):
        gate = self.skill.split("## 启动闸门")[1].split("## 流程总览")[0]
        self.assertIn("<工程>/design/design.md", gate)
        self.assertIn("<工程>/BuildWhiteboxTool/", gate)

    def test_scripts_default_to_build_tool_folder(self):
        for name in ("env_check.py", "gen_ue_blockout.py", "validate_ue.py", "ue_smoke_check.py",
                     "drift_ue.py", "ruler_check.py", "gen_ruler_level.py"):
            text = read("scripts/" + name)
            self.assertIn("BuildWhiteboxTool", text, name)

    def test_references_agree_with_two_folder_layout(self):
        for path in ("references/design-doc.md", "references/env-setup.md",
                     "references/ruler-level.md", "references/plan-views.md",
                     "references/data-model.md", "references/blockout-ue.md"):
            text = self.texts[path]
            self.assertIn("BuildWhiteboxTool", text, path)
            self.assertIn("design/", text, path)


if __name__ == "__main__":
    unittest.main(verbosity=2)

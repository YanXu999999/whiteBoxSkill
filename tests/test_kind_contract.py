#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""契约测试：本轮 7 项改造的枚举表必须逐项同步（PLAN.md §9.3 / §9.7）。

锁死的东西：
- `shape.kind` 19 个：工作台模型、校验器、构建包、UE 生成脚本、计划图工具五处一致；
- `birdseye.tools[].type` 20 个：工作台工具表与校验器一致；
- `DEFAULT_LEGEND` 键集：四处一致（模型 / 校验器 / 构建包 / 计划图工具）；
- 可走面集合：构建包 / 校验器 / 计划图工具 / 差异审计四处一致（D4：含窄檐）；
- 文档：`references/data-model.md` 收录全部 19 个 kind 与 20 个工具类型。

为什么用正则读 JS：工作台是 ESM + 浏览器侧代码，Python 测试不跑 node；
这些表都是纯字面量常量，按「块 + 引号内的词」解析足够稳，改了表这个测试就会红。
"""

from __future__ import annotations

import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import validate_layout as vl  # noqa: E402

WORKBENCH = ROOT / "workbench" / "src"
MODEL_JS = (WORKBENCH / "shared" / "model.js").read_text(encoding="utf-8-sig")
LEVELTOOLS_JS = (WORKBENCH / "shared" / "leveltools.js").read_text(encoding="utf-8-sig")
PANELS_JS = (WORKBENCH / "renderer" / "panels.js").read_text(encoding="utf-8-sig")
GEN_UE_PY = (ROOT / "scripts" / "gen_ue_blockout.py").read_text(encoding="utf-8-sig")
DRIFT_UE_PY = (ROOT / "scripts" / "drift_ue.py").read_text(encoding="utf-8-sig")
DATA_MODEL = (ROOT / "references" / "data-model.md").read_text(encoding="utf-8-sig")

EXPECTED_KINDS = {
    "floor", "wall", "ramp", "stair", "platform", "bridge", "doorway",
    "window", "railing", "prop", "door", "cylinder", "cone", "cube", "porch", "ledge", "cut",
    "mountain", "ceiling",
}
EXPECTED_TOOL_TYPES = {
    "room", "corridor", "polyroom", "platform", "polyplatform", "wall", "door", "mechdoor",
    "cylinder", "ledge", "bridge", "brokenbridge", "porch", "window", "cone", "cube", "stair",
    "deck", "railing", "cut", "mountain",
}
EXPECTED_WALKABLE = {"floor", "platform", "bridge", "ramp", "stair", "ledge"}


# --------------------------------------------------------------------------
# JS / 文本字面量解析
# --------------------------------------------------------------------------

def js_block(source: str, header: str) -> str:
    """取 `header` 之后到配对的右括号 / 右方括号 / 右圆括号为止的一段。"""
    start = source.find(header)
    if start < 0:
        raise AssertionError("找不到常量声明：" + header)
    i = start + len(header)
    depth = 1
    while i < len(source) and depth:
        ch = source[i]
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        i += 1
    return source[start:i]


def quoted_items(block: str) -> set:
    return set(re.findall(r"['\"]([a-zA-Z_][\w-]*)['\"]", block))


def object_keys(block: str) -> set:
    """对象字面量的**顶层**键（裸键或引号键），跳过嵌套对象 / 数组与字符串。"""
    body = block[block.find("{") + 1:]
    out = set()
    depth = 0
    i = 0
    n = len(body)
    while i < n:
        ch = body[i]
        if ch in "([{":
            depth += 1
            i += 1
            continue
        if ch in ")]}":
            depth -= 1
            i += 1
            continue
        if ch in "'\"":
            quote = ch
            i += 1
            start = i
            while i < n and body[i] != quote:
                if body[i] == "\\":
                    i += 1
                i += 1
            text = body[start:i]
            i += 1
            j = i
            while j < n and body[j] in " \t":
                j += 1
            if depth == 0 and j < n and body[j] == ":" and re.fullmatch(r"[a-zA-Z_][\w-]*", text):
                out.add(text)
            continue
        if depth == 0 and (ch.isalpha() or ch == "_"):
            j = i
            while j < n and (body[j].isalnum() or body[j] in "_-"):
                j += 1
            k = j
            while k < n and body[k] in " \t":
                k += 1
            if k < n and body[k] == ":":
                out.add(body[i:j])
            i = j
            continue
        i += 1
    return out


def object_color(source: str, kind: str):
    """从 levelplan.html 的 DEFAULT_LEGEND 块里取某个 kind 的 [r,g,b]（0–1）。"""
    block = js_block(source, "var DEFAULT_LEGEND = {")
    m = re.search(kind + r":\s*\{\s*color:\s*\[([^\]]+)\]", block)
    if not m:
        raise AssertionError("levelplan.html DEFAULT_LEGEND 缺 " + kind + " 颜色")
    return [float(x) for x in m.group(1).split(",")]


# --------------------------------------------------------------------------
# shape.kind
# --------------------------------------------------------------------------

class ShapeKindContract(unittest.TestCase):
    def test_model_kinds(self):
        block = js_block(MODEL_JS, "export const SHAPE_KINDS = [")
        self.assertEqual(quoted_items(block), EXPECTED_KINDS)

    def test_validator_kinds(self):
        self.assertEqual(set(vl.SHAPE_KINDS), EXPECTED_KINDS)

    def test_build_package_kinds(self):
        self.assertEqual(set(bp.SHAPE_KINDS), EXPECTED_KINDS)

    def test_ue_kind_map_covers_all_kinds(self):
        block = js_block(GEN_UE_PY, "KIND_MAP = {")
        keys = object_keys(block)
        # 3c：山体（mountain）走 mesh + collision 的网格路径（place_mesh_shape），
        # 不再进 Blockout 方盒表；其余 kind 必须仍恰好全覆盖。
        self.assertEqual(keys, EXPECTED_KINDS - {"mountain"},
                         "KIND_MAP 覆盖全部 Blockout kind（山体除外）")
        self.assertEqual({"mountain"}, EXPECTED_KINDS - keys)
        # 每个 kind 都要有 (蓝图, 尺寸属性) 两项
        self.assertEqual(len(re.findall(r'"[a-z]+":\s*\(\s*"Blockout_', block)),
                         len(EXPECTED_KINDS) - 1)

    def test_gen_ue_mountain_mesh_and_proxy_contract(self):
        """3c：可见山体网格 NoCollision；隐形代理 BlockAll + QUERY_AND_PHYSICS + 隐藏 + 不投影 + 不参与导航。"""
        self.assertIn('MOUNTAIN_TAG = "LW_GEN_MOUNTAIN"', GEN_UE_PY)
        for phrase in (
            "component.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)",
            'component.set_collision_profile_name("BlockAll")',
            "unreal.CollisionEnabled.QUERY_AND_PHYSICS",
            "component.set_visibility(False, True)",
            "set_actor_hidden_in_game(True)",
            '"hidden_in_game", True',
            '"cast_shadow", False',
            '"affect_distance_field_lighting", False',
            "set_can_ever_affect_navigation",
            "set_tag(actor, MOUNTAIN_TAG, batch, level_id)",
        ):
            self.assertIn(phrase, GEN_UE_PY, "山体网格/代理缺：" + phrase)
        # 可见网格关碰撞、代理用 collision 网格：都只在 shape 带 collision 时走山体分支
        self.assertIn("collision_mesh = shape.get(\"collision\")", GEN_UE_PY)

    def test_panels_kind_label_covers_all_kinds(self):
        block = js_block(PANELS_JS, "const KIND_LABEL = {")
        self.assertEqual(object_keys(block), EXPECTED_KINDS, "KIND_LABEL 要能显示全部 kind 的中文名")

    def test_data_model_lists_all_kinds(self):
        for kind in sorted(EXPECTED_KINDS):
            self.assertIn("`" + kind + "`", DATA_MODEL, "data-model.md 没写 kind：" + kind)


# --------------------------------------------------------------------------
# tools[].type
# --------------------------------------------------------------------------

class ToolTypeContract(unittest.TestCase):
    def test_leveltools_tool_types(self):
        block = js_block(LEVELTOOLS_JS, "export const TOOL_TYPES = [")
        self.assertEqual(quoted_items(block), EXPECTED_TOOL_TYPES)

    def test_validator_tool_types(self):
        self.assertEqual(set(vl.TOOL_TYPES), EXPECTED_TOOL_TYPES)

    def test_every_tool_type_has_panel_and_state_handlers(self):
        """工具表里每个类型都要在右栏参数（panels）与字段编辑（leveltools）里有分支。"""
        for ttype in sorted(EXPECTED_TOOL_TYPES):
            self.assertIn(f"tool.type === '{ttype}'", PANELS_JS, "panels.js 缺参数分支：" + ttype)

    def test_data_model_lists_all_tool_types(self):
        for ttype in sorted(EXPECTED_TOOL_TYPES):
            self.assertIn("`" + ttype + "`", DATA_MODEL, "data-model.md 没写工具类型：" + ttype)


# --------------------------------------------------------------------------
# 兜底图例 / 可走面
# --------------------------------------------------------------------------

class LegendContract(unittest.TestCase):
    def test_legend_keys_match(self):
        model = object_keys(js_block(MODEL_JS, "export const DEFAULT_LEGEND = {"))
        validator = set(vl.default_legend().keys())
        package = set(bp.DEFAULT_LEGEND.keys())
        self.assertEqual(model, EXPECTED_KINDS)
        self.assertEqual(validator, EXPECTED_KINDS)
        self.assertEqual(package, EXPECTED_KINDS)

    def test_legend_mountain_color_equivalent_across_four_tables(self):
        """§6-4：山体四处 DEFAULT_LEGEND 换算后颜色等价（两处 hex、两处 0–1 数组）。"""
        model_block = js_block(MODEL_JS, "export const DEFAULT_LEGEND = {")
        model_hex = re.search(r"mountain:\s*'(#[0-9a-fA-F]{6})'", model_block)
        self.assertIsNotNone(model_hex, "model.js DEFAULT_LEGEND 缺 mountain")
        pkg_hex = bp.DEFAULT_LEGEND.get("mountain")
        self.assertRegex(str(pkg_hex), r"^#[0-9a-fA-F]{6}$")
        self.assertEqual(model_hex.group(1).lower(), pkg_hex.lower())

        def hex_parts(text):
            text = text.lstrip("#")
            return [int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]

        expected = hex_parts(pkg_hex)
        for name, parts in (
            ("validate_layout", vl.default_legend()["mountain"]["color"]),
        ):
            self.assertEqual(len(parts), 3, name)
            for got, want in zip(parts, expected):
                self.assertAlmostEqual(want, float(got), delta=0.002, msg=name)
        # 中性暗灰：三通道接近、整体偏暗（挡人的暗）
        self.assertLess(max(expected) - min(expected), 0.08)
        self.assertLess(max(expected), 0.5)

    def test_legend_door_color_equivalent_across_three_tables(self):
        """装饰门（不可交互）三处 DEFAULT_LEGEND 换算后等价：model.js hex、build_package hex、validate_layout 0–1。"""
        model_block = js_block(MODEL_JS, "export const DEFAULT_LEGEND = {")
        model_hex = re.search(r"door:\s*'(#[0-9a-fA-F]{6})'", model_block)
        self.assertIsNotNone(model_hex, "model.js DEFAULT_LEGEND 缺 door")
        pkg_hex = bp.DEFAULT_LEGEND.get("door")
        self.assertRegex(str(pkg_hex), r"^#[0-9a-fA-F]{6}$")
        self.assertEqual(model_hex.group(1).lower(), pkg_hex.lower())

        def hex_parts(text):
            text = text.lstrip("#")
            return [int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]

        expected = hex_parts(pkg_hex)
        for name, parts in (
            ("validate_layout", vl.default_legend()["door"]["color"]),
        ):
            self.assertEqual(len(parts), 3, name)
            for got, want in zip(parts, expected):
                self.assertAlmostEqual(want, float(got), delta=0.002, msg=name)
        # 装饰门是灰褐，不再是旧琥珀 #c1964d
        self.assertNotEqual("#c1964d", pkg_hex.lower())


class WalkableContract(unittest.TestCase):
    def test_walkable_sets_match(self):
        drift = quoted_items(js_block(DRIFT_UE_PY, "WALKABLE_KINDS = ("))
        self.assertEqual(set(bp.WALKABLE), EXPECTED_WALKABLE)
        self.assertEqual(set(vl.WALKABLE_KINDS), EXPECTED_WALKABLE)
        self.assertEqual(drift, EXPECTED_WALKABLE)
        self.assertIn("ledge", EXPECTED_WALKABLE, "D4：窄檐算可走面")


class CountsContract(unittest.TestCase):
    def test_no_arch_kind_or_tool(self):
        """D3：拱门已移出本轮——工具与 kind 都不许再出现 arch。"""
        self.assertNotIn("arch", EXPECTED_KINDS)
        self.assertNotIn("arch", EXPECTED_TOOL_TYPES)
        for text, name in ((LEVELTOOLS_JS, "leveltools.js"), (PANELS_JS, "panels.js")):
            self.assertNotIn("'arch'", text, name + " 仍在工具 / kind 表里留了 arch")
            self.assertNotIn('"arch"', text, name + " 仍在工具 / kind 表里留了 arch")


class ContentRegistryContract(unittest.TestCase):
    """TASK-041：内容类注册表是唯一类表，并与标记枚举 / 文档 / 构建包保持一致。"""

    def setUp(self):
        data = json.loads((ROOT / "scripts" / "content-classes.json").read_text(encoding="utf-8-sig"))
        self.rows = data["classes"]
        self.by_class = {row["class"]: row for row in self.rows}

    def test_kinds_cover_marker_enum_without_duplicates(self):
        kinds = [kind for row in self.rows for kind in row["kinds"]]
        self.assertEqual(len(kinds), len(set(kinds)), "kind 不许重复登记")
        self.assertEqual(vl.MARKER_KINDS, set(kinds))

    def test_js_and_python_use_the_same_registry_file(self):
        registry_js = (WORKBENCH / "shared" / "registry.js").read_text(encoding="utf-8-sig")
        self.assertIn("../../../scripts/content-classes.json", registry_js)
        self.assertNotIn("encounter: 'enemy'", MODEL_JS, "model.js 不许再抄一张类表")

    def test_class_rows_are_complete(self):
        for row in self.rows:
            # TASK-044 §6.3：tierSizes 是可选列（目前只有 enemy 有）
            self.assertEqual({"class", "kinds", "shape", "size", "color", "label", "collide"},
                             set(row) - {"tierSizes"})
            if "tierSizes" in row:
                self.assertEqual("enemy", row["class"], "目前只有 enemy 行带 tierSizes")
        # TASK-052：npc / quest 两个内容类；TASK-053 保留演出 / 镜头 / 音频三类
        self.assertEqual({"enemy", "mechanism", "scene", "npc", "quest",
                          "cutscene", "camera", "audio",
                          "none", "other"},
                         set(self.by_class))

    def test_none_row_registers_types_without_placeholders(self):
        self.assertEqual({"spawn", "checkpoint", "respawn", "label", "interact", "light", "concept"},
                         set(self.by_class["none"]["kinds"]))

    def test_other_row_is_the_fallback(self):
        other = self.by_class["other"]
        self.assertEqual([], other["kinds"])
        self.assertEqual("box", other["shape"])
        self.assertEqual([1, 1, 1], other["size"])

    def test_placeholder_tables_match_registry(self):
        expected = {kind: row["class"] for row in self.rows for kind in row["kinds"]
                    if row["class"] not in ("none", "other")}
        self.assertEqual(expected, bp.PLACEHOLDER_CLASS)

    def test_registry_kinds_documented(self):
        for kind in sorted(vl.MARKER_KINDS):
            self.assertIn("`" + kind + "`", DATA_MODEL, "data-model.md 没写标记 kind：" + kind)
        self.assertIn("attrs", DATA_MODEL, "data-model.md 没写扩展字段 attrs")

    def test_model_marker_kinds_match_validator(self):
        model_kinds = set(quoted_items(js_block(MODEL_JS, "export const MARKER_KINDS = [")))
        self.assertEqual(vl.MARKER_KINDS, model_kinds)


if __name__ == "__main__":
    unittest.main(verbosity=2)

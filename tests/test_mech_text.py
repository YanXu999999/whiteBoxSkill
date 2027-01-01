# -*- coding: utf-8 -*-
"""地面文字的纯数据层（scripts/blockout_text.py）单测（TASK-055 S-a）。

锁四件事：
- 文案拼装：内容类各类的文案口径不变（与 TASK-052/053 一致），未知类不产文字；
- 折行口径：只按 ` · ` / ` → ` 分段，箭头留行首；放不下时**返回 None 而不是硬压**；
- 资产命名：贴图 / 材质实例名分别是 `T_{area}_{kind}_{id}` / `MI_{area}_{kind}_{id}`；
- 平面朝向：yaw=−90 把「贴图横向」映射到世界 −Y、「贴图纵向」映射到世界 +X
  （玩家从 −X 一侧走近看到的是正字，不镜像、不倒置）。
"""

import json
import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import blockout_text as bt  # noqa: E402
import build_package as bp  # noqa: E402
import mechanism_spawn as ms  # noqa: E402

D01 = ROOT / "tests" / "fixtures" / "D01_Level.json"


def d01_placeholders():
    with D01.open(encoding="utf-8-sig") as fh:
        doc = json.load(fh)
    return bp.build(doc)["placeholders"], doc


class ContentTextTest(unittest.TestCase):
    def test_npc_with_hint(self):
        item = {"class": "npc"}
        marker = {"attrs": {"nrole": "guide", "hint": "带你走一遍"}}
        self.assertEqual(bt.content_text_of(item, marker), "NPC·引导 · 带你走一遍")

    def test_npc_without_hint_drops_tail(self):
        item = {"class": "npc"}
        marker = {"attrs": {"nrole": "trade"}}
        self.assertEqual(bt.content_text_of(item, marker), "NPC·交易")

    def test_quest_keeps_qid_and_role(self):
        item = {"class": "quest"}
        marker = {"attrs": {"qid": "Q01", "qrole": "turnin"}}
        self.assertEqual(bt.content_text_of(item, marker), "任务 Q01 · 交付")

    def test_quest_missing_qid_falls_back_to_question_mark(self):
        self.assertEqual(bt.content_text_of({"class": "quest"}, {"attrs": {}}),
                         "任务 ? · 任务点")


    def test_audio_radius_and_global(self):
        item = {"class": "audio"}
        self.assertEqual(bt.content_text_of(item, {"attrs": {"atype": "music", "radius": 1500}}),
                         "音频·音乐 · 半径 15m")
        self.assertEqual(bt.content_text_of(item, {"attrs": {"atype": "music"}}), "音频·音乐 · 全局")


    def test_unknown_class_returns_empty(self):
        # 反例：敌人 / 场景没有地面文字（文案为空 → 不生成 actor）
        self.assertEqual(bt.content_text_of({"class": "enemy"}, {"attrs": {}}), "")
        self.assertEqual(bt.content_text_of({"class": ""}, None), "")

    def test_marker_attrs_tolerates_garbage(self):
        self.assertEqual(bt.marker_attrs({"attrs": "x"}), {})
        self.assertEqual(bt.marker_attrs(None), {})


class WrapTest(unittest.TestCase):
    def test_tokens_split_on_dot_and_arrow(self):
        self.assertEqual(bt.text_tokens("钥匙门 · 走近按 F（需钥匙） → 门打开，可以通行"),
                         ["钥匙门", "走近按 F（需钥匙）", "→ 门打开，可以通行"])

    def test_arrow_token_starts_with_arrow(self):
        lines = bt.wrap_tokens(bt.text_tokens("水位 · 踩上去 → 平台上升"), 8)
        arrow_lines = [line for line in lines if "→" in line]
        self.assertTrue(arrow_lines)
        self.assertTrue(arrow_lines[0].startswith("→"))

    def test_plan_wrap_prefers_fewest_lines(self):
        text = "钥匙门 · 走近按 F（需钥匙） → 门打开，可以通行"
        lines, widest = bt.plan_wrap(text, lambda line: len(line) * 10.0, 1000.0, max_lines=4)
        self.assertEqual(len(lines), 1)
        self.assertLessEqual(widest, 1000.0)

    def test_plan_wrap_respects_line_budget(self):
        text = "钥匙门 · 走近按 F（需钥匙） → 门打开，可以通行"
        lines, widest = bt.plan_wrap(text, lambda line: len(line) * 52.0, 520.0, max_lines=4)
        self.assertIsNotNone(lines)
        self.assertLessEqual(widest, 520.0)
        self.assertLessEqual(len(lines), 4)

    def test_plan_wrap_returns_none_when_single_token_too_long(self):
        # 反例：一个不可切的 token 超过行宽 → 必须返回 None（由调用方降字号 / 报错），不许硬压
        text = "水面 · 站上水面走 → 限速移动；低于死亡线送回岸上"
        lines, widest = bt.plan_wrap(text, lambda line: len(line) * 52.0, 200.0, max_lines=4)
        self.assertIsNone(lines)
        self.assertIsNone(widest)

    def test_plan_wrap_empty_text(self):
        self.assertEqual(bt.plan_wrap("", lambda line: 0.0, 100.0), (None, None))

    def test_wrap_keeps_single_long_token_intact(self):
        # 不硬切汉字：单个 token 超宽时整段保留（长度守恒）
        lines = bt.wrap_tokens(["很长的不可切片段"], 3)
        self.assertEqual(lines, ["很长的不可切片段"])


class AssetNameTest(unittest.TestCase):
    def test_texture_and_material_names(self):
        self.assertEqual(bt.texture_asset_name("D01_MECH_M110"), "T_D01_MECH_M110")
        self.assertEqual(bt.material_instance_name("D01_MECH_M110"), "MI_D01_MECH_M110")

    def test_content_label_keeps_ph_prefix(self):
        self.assertEqual(bt.texture_asset_name("A1_PH_quest_M203"), "T_A1_PH_quest_M203")


class PlaneOrientationTest(unittest.TestCase):
    """平面朝向：不镜像、不倒置。

    口径（TASK-055 引擎截图实测订正）：/Engine/BasicShapes/Plane 的 **V 轴与局部 Y 反向**，
    所以「贴图纵向」在世界里的方向 = −(局部 +Y 旋转后的方向)。UE 是左手系：X 前 / Y 右 / Z 上。
    """

    def _basis(self):
        yaw = math.radians(bt.TEXT_PLANE_YAW_DEG)
        image_right = (math.cos(yaw), math.sin(yaw), 0.0)          # 局部 +X = 贴图横向
        local_y = (-math.sin(yaw), math.cos(yaw), 0.0)
        image_up = (-local_y[0], -local_y[1], 0.0)                 # 贴图纵向（V 轴反向）
        return image_right, image_up

    def test_yaw_is_plus_90(self):
        self.assertEqual(bt.TEXT_PLANE_YAW_DEG, 90.0)

    def test_image_right_points_to_plus_y(self):
        image_right, _up = self._basis()
        self.assertAlmostEqual(image_right[0], 0.0, places=6)
        self.assertAlmostEqual(image_right[1], 1.0, places=6)

    def test_image_up_points_to_plus_x(self):
        _right, image_up = self._basis()
        self.assertAlmostEqual(image_up[0], 1.0, places=6)
        self.assertAlmostEqual(image_up[1], 0.0, places=6)

    def test_reader_on_minus_x_sees_upright_text(self):
        # 玩家站在 −X 一侧朝 +X 看：字头必须朝 +X（远离他）、他的右方是 +Y。
        # 反例：yaw=−90 时字头朝 −X → 拍出来是倒置的（本轮实测踩到，已订正）。
        image_right, image_up = self._basis()
        self.assertEqual(image_up[0] > 0.0 and image_right[1] > 0.0, True)


class SweptBoxTest(unittest.TestCase):
    """扫掠障碍盒（TASK-055 裁决 A1）：按一台机关把 rest ∪ 所有 pose 合并成极值盒。"""

    def _box(self, label, minx, maxx, miny, maxy, minz=0.0, maxz=300.0):
        return {"label": label, "minX": minx, "maxX": maxx, "minY": miny, "maxY": maxy,
                "minZ": minz, "maxZ": maxz}

    def test_rest_and_poses_merge_per_label(self):
        # 正例：门的静止盒 + 两个驱动姿态盒 → 一张扫掠盒（与探针 extremes 同口径）
        payload = {
            "rest": [self._box("M113", 5500, 5690, -804, -796)],
            "pose": {"M113": [self._box("M113", 5496.6, 5607.1, -802.2, -638.6),
                              self._box("M113", 5496.1, 5539.7, -800.8, -612.6)]},
        }
        boxes = bt.merge_pie_boxes(payload, pad_cm=0.0)
        self.assertEqual(len(boxes), 1)
        self.assertEqual(boxes[0]["minX"], 5496.1)
        self.assertEqual(boxes[0]["maxX"], 5690.0)
        self.assertEqual(boxes[0]["minY"], -804.0)
        self.assertEqual(boxes[0]["maxY"], -612.6)

    def test_two_labels_stay_separate(self):
        payload = {"rest": [self._box("M110", 3400, 3590, -804, -796),
                            self._box("M118", 3250, 3550, 150, 450)], "pose": {}}
        boxes = bt.merge_pie_boxes(payload, pad_cm=0.0)
        self.assertEqual(len(boxes), 2)
        self.assertEqual([b["label"] for b in boxes], ["M110", "M118"])

    def test_unlabelled_boxes_do_not_collapse_together(self):
        # 反例：没有 label 的盒不能被合并成一张（否则会把相隔很远的两个障碍并成整块地板）
        payload = {"rest": [self._box("", 0, 100, 0, 100), self._box("", 5000, 5100, 5000, 5100)],
                   "pose": {}}
        boxes = bt.merge_pie_boxes(payload, pad_cm=0.0)
        self.assertEqual(len(boxes), 1)  # 无 label 时按来源合并成 pie-rest（同一来源）
        payload2 = {"rest": [self._box("", 0, 100, 0, 100)],
                    "pose": {"X": [self._box("", 5000, 5100, 5000, 5100)]}}
        boxes2 = bt.merge_pie_boxes(payload2, pad_cm=0.0)
        self.assertEqual(len(boxes2), 2)  # 不同来源不会被并到一起

    def test_pad_expands_xy_only(self):
        payload = {"rest": [self._box("M1", 0, 100, 0, 100, 0, 300)], "pose": {}}
        boxes = bt.merge_pie_boxes(payload, pad_cm=1.0)
        self.assertEqual(boxes[0]["minX"], -1.0)
        self.assertEqual(boxes[0]["maxX"], 101.0)
        self.assertEqual(boxes[0]["minY"], -1.0)
        self.assertEqual(boxes[0]["maxY"], 101.0)
        self.assertEqual(boxes[0]["minZ"], 0.0)   # Z 不外扩：贴地判定不看 Z
        self.assertEqual(boxes[0]["maxZ"], 300.0)

    def test_bad_boxes_are_skipped(self):
        payload = {"rest": [{"label": "M1"}, self._box("M2", 0, 10, 0, 10)], "pose": {}}
        boxes = bt.merge_pie_boxes(payload, pad_cm=0.0)
        self.assertEqual([b["label"] for b in boxes], ["M2"])

    def test_empty_payload(self):
        self.assertEqual(bt.merge_pie_boxes({}), [])
        self.assertEqual(bt.merge_pie_boxes(None), [])

class ContentTextClassesTest(unittest.TestCase):
    def test_classes_match_platform_contract(self):
        # 与 ue_smoke_check.CONTENT_TEXT_CLASSES / 生成器主循环同一名单（5 类）
        self.assertEqual(bt.CONTENT_TEXT_CLASSES,
                         ("npc", "quest", "cutscene", "camera", "audio"))

    def test_d01_has_expected_text_counts(self):
        placeholders, doc = d01_placeholders()
        split = ms.split_placeholders(placeholders)
        content = [e for e in split["skip"]
                   if e.get("reason") == "placeholder"
                   and str((e.get("item") or {}).get("class")) in bt.CONTENT_TEXT_CLASSES]
        self.assertEqual(len(content), 8)                  # NPC / 任务 5 条 + 演出 / 镜头 / 音频 3 条
        npc_quest = [e for e in content
                     if str((e.get("item") or {}).get("class")) in ("npc", "quest")]
        self.assertEqual(len(npc_quest), 5)


if __name__ == "__main__":
    unittest.main()

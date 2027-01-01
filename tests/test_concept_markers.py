#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""2026-12-22 白盒概念图（kind=concept）+ 占位图脚本测试。"""
from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import validate_layout as vl  # noqa: E402
import content_registry as content  # noqa: E402
import concept_images  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def demo() -> dict:
    return json.loads(DEMO.read_text(encoding="utf-8-sig"))


def add_concept(doc: dict, attrs: dict | None = None, mid: str = "MC1") -> dict:
    marker = {
        "id": mid, "kind": "concept", "areaId": "A2", "pos": [45, 0, 0.4],
        "attrs": {"concept_bubble": "f-N1", "concept_width": 2, "concept_lift": 1, "concept_yaw": 0},
    }
    if attrs is not None:
        marker["attrs"] = attrs
    doc["birdseye"]["markers"].append(marker)
    return marker


def codes(doc: dict) -> list[str]:
    return [it.code for it in vl.validate(doc)]


class ConceptRegistryTest(unittest.TestCase):
    def test_concept_registered_in_none_row_without_placeholder(self):
        self.assertEqual(content.class_for_kind("concept"), "none")
        self.assertEqual(content.placeholder_class_for("concept"), "")
        self.assertIn("concept_bubble", content.CONCEPT_ATTR_SPECS)
        self.assertEqual(content.attr_specs_for("concept"), content.CONCEPT_ATTR_SPECS)

    def test_concept_marker_valid(self):
        doc = demo()
        add_concept(doc)
        got = codes(doc)
        self.assertNotIn("ENUM_UNKNOWN", got, "concept 必须是已注册 kind")
        self.assertNotIn("CONCEPT_BUBBLE_MISSING", got)
        self.assertNotIn("CONCEPT_WIDTH_BAD", got)
        self.assertNotIn("CONCEPT_ATTR_BAD", got)

    def test_concept_attrs_bad(self):
        doc = demo()
        add_concept(doc, {"concept_width": 2, "concept_lift": 1}, "MC2")
        self.assertIn("CONCEPT_BUBBLE_MISSING", codes(doc))
        doc = demo()
        add_concept(doc, {"concept_bubble": "f-N1", "concept_width": 0}, "MC3")
        self.assertIn("CONCEPT_WIDTH_BAD", codes(doc))
        doc = demo()
        add_concept(doc, {"concept_bubble": "f-N1", "concept_lift": "x"}, "MC4")
        self.assertIn("CONCEPT_ATTR_BAD", codes(doc))
        doc = demo()
        add_concept(doc, {"concept_bubble": "f-N1", "concept_yaw": True}, "MC5")
        self.assertIn("CONCEPT_ATTR_BAD", codes(doc))

    def test_deleted_bubble_or_image_is_allowed(self):
        """引用的气泡已经不在 / 图已经被删：数据合法（白盒显示引用图片已删除），不报 P1。"""
        doc = demo()
        add_concept(doc, {"concept_bubble": "bubble-gone", "concept_width": 2}, "MC6")
        got = codes(doc)
        self.assertNotIn("CONCEPT_BUBBLE_MISSING", got, "不检查被引用的气泡还在不在")
        self.assertNotIn("ENUM_UNKNOWN", got)

    def test_default_placeholder_not_for_concept(self):
        doc = demo()
        add_concept(doc)
        ids = [p.get("id") for p in __import__("build_package").placeholders(doc, "T")]
        self.assertNotIn("MC1", ids, "概念图不出通用占位体（由工作台单独画立牌）")


class PlaceholderImageTest(unittest.TestCase):
    def test_draw_placeholder_16x9_neutral_gray(self):
        with tempfile.TemporaryDirectory(prefix="lw-concept-img-") as td:
            out = Path(td) / "sub" / "f-N0_占位.png"
            result = concept_images.draw_placeholder(out, "关卡开始")
            self.assertTrue(out.exists())
            self.assertEqual(out.stat().st_size > 5000, True)
            self.assertEqual((result["width"], result["height"]), (1600, 900))
            with Image.open(out) as im:
                self.assertEqual(im.size, (1600, 900))
                self.assertEqual(im.mode, "RGB")
                px = im.getpixel((800, 450))
                self.assertLess(max(px) - min(px), 30, "底色中性灰")
                # 不是纯底色：中间有字（至少有两个明显更亮的像素）
                count = 0
                for y in range(350, 560, 4):
                    for x in range(400, 1200, 4):
                        if sum(im.getpixel((x, y))) > sum(px) + 150:
                            count += 1
                self.assertGreater(count, 20, "中间要画气泡名 / 概念图待出图")

    def test_cli_outputs_json_and_custom_size(self):
        with tempfile.TemporaryDirectory(prefix="lw-concept-cli-") as td:
            out = Path(td) / "p.png"
            res = subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "concept_images.py"), "placeholder",
                 "--out", str(out), "--title", "入口", "--width", "640", "--height", "360"],
                capture_output=True, text=True, encoding="utf-8", timeout=60,
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            report = json.loads(res.stdout.strip().splitlines()[-1])
            self.assertEqual(report.get("ok"), True)
            with Image.open(out) as im:
                self.assertEqual(im.size, (640, 360))


if __name__ == "__main__":
    unittest.main()

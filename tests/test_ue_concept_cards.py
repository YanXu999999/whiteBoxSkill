#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""概念图 → UE 3D UI（2026-12-22）：构建包 concepts[] 与生成器合约。"""

from __future__ import annotations

import base64
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import concept_card_missing  # noqa: E402
import level_source  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "L01_Level.json"


def _png(path: Path, width: int, height: int) -> None:
    from PIL import Image
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (width, height), (40, 46, 58)).save(path)


def _doc(tmp: Path) -> dict:
    doc = json.loads(FIXTURE.read_text(encoding="utf-8-sig"))
    bw = tmp / "BuildWhiteboxTool"
    bw.mkdir(parents=True, exist_ok=True)
    _png(tmp / "design" / "L01_概念图" / "f-N0_图.png", 1600, 900)
    doc["bubble"] = {"nodes": [
        {"id": "f-N0", "label": "入口", "concept": {"image": "../design/L01_概念图/f-N0_图.png"}},
        {"id": "f-N1", "label": "断图", "concept": {"image": "../design/L01_概念图/不存在.png"}},
    ]}
    doc["birdseye"]["markers"] = [
        {"id": "M900", "areaId": "A1", "kind": "concept", "pos": [12.0, -4.0, 0.4],
         "attrs": {"concept_bubble": "f-N0", "concept_width": 3.0, "concept_lift": 1.5, "concept_yaw": 30}},
        {"id": "M901", "areaId": "A1", "kind": "concept", "pos": [16.0, 4.0, 0.4],
         "attrs": {"concept_bubble": "f-N1"}},
        {"id": "M902", "areaId": "A2", "kind": "concept", "pos": [2.0, 0.0, 0.0],
         "attrs": {"concept_bubble": "f-GONE", "concept_width": 2.0}},
        {"id": "M1", "areaId": "A1", "kind": "spawn", "pos": [2.0, 0.0, 0.0]},
    ]
    return doc


class ConceptPackageTests(unittest.TestCase):
    def test_concept_marker_maps_to_ue_card_input(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            doc = _doc(tmp)
            items = bp.concepts(doc, str(tmp))
            self.assertEqual([i["id"] for i in items], ["M900", "M901", "M902"])
            a = items[0]
            self.assertEqual(a["pos"], [12.0, -4.0, 0.4])
            self.assertEqual(a["bubbleId"], "f-N0")
            self.assertEqual(a["label"], "入口")
            self.assertEqual(a["image"], "../design/L01_概念图/f-N0_图.png")
            self.assertEqual((a["widthM"], a["heightM"], a["liftM"], a["yaw"]), (3.0, 1.688, 1.5, 30.0))
            self.assertFalse(a["missing"])
            # 文件被删 / 气泡被删：仍进包，missing=True；默认宽 2、lift 1、yaw 0，高按 16:9。
            self.assertTrue(items[1]["missing"])
            self.assertEqual((items[1]["widthM"], items[1]["heightM"], items[1]["liftM"]), (2.0, 1.125, 1.0))
            self.assertTrue(items[2]["missing"])
            self.assertEqual(items[2]["label"], "")
            self.assertEqual(items[2]["bubbleId"], "f-GONE")

    def test_concepts_enter_package_and_hash_only_when_present(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            doc = _doc(tmp)
            old_doc = copy.deepcopy(doc)
            old_doc["birdseye"]["markers"] = [m for m in old_doc["birdseye"]["markers"] if m["kind"] != "concept"]
            old = bp.build(old_doc, "sha", "LW_GEN_L0", project_dir=str(tmp))
            self.assertNotIn("concepts", old)
            self.assertNotIn("concepts", old["stats"])
            new = bp.build(doc, "sha", "LW_GEN_L0", project_dir=str(tmp))
            self.assertEqual(new["stats"]["concepts"], 3)
            self.assertEqual(len(new["concepts"]), 3)
            self.assertNotEqual(new["packageHash"], old["packageHash"])
            # 改宽 / 换图 / 缺图状态 → 哈希跟着变（能让差异审计发现 3D UI 需要重出）。
            changed = bp.build(doc, "sha", "LW_GEN_L0", project_dir=str(tmp))
            changed["concepts"][0]["widthM"] = 2.5
            self.assertNotEqual(bp.package_hash(changed), new["packageHash"])

    def test_level_source_keeps_concepts_from_package(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            doc = _doc(tmp)
            payload = bp.build(doc, "sha", "LW_GEN_L0", project_dir=str(tmp))
            path = tmp / "BuildWhiteboxTool" / "LCT_构建包.json"
            path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            loaded = level_source.load_package(str(path))
            self.assertEqual(len(loaded["concepts"]), 3)
            self.assertEqual(loaded["concepts"][0]["id"], "M900")
            self.assertTrue(loaded["concepts"][1]["missing"])


class ConceptUEContractTests(unittest.TestCase):
    def test_missing_card_png_is_embedded_and_right_shape(self):
        raw = base64.b64decode(concept_card_missing.MISSING_CARD_PNG_B64)
        self.assertTrue(raw.startswith(b"\x89PNG\r\n\x1a\n"))
        self.assertEqual(int.from_bytes(raw[16:20], "big"), 960)
        self.assertEqual(int.from_bytes(raw[20:24], "big"), 540)

    def test_actor_template_contract(self):
        h = (ROOT / "scripts/ue_templates/WBConceptCardActor.h").read_text(encoding="utf-8")
        cpp = (ROOT / "scripts/ue_templates/WBConceptCardActor.cpp").read_text(encoding="utf-8")
        installer = (ROOT / "scripts/install_ue_concept_card.py").read_text(encoding="utf-8")
        self.assertIn("class AWBConceptCardActor : public AActor", h)
        self.assertIn("PrimaryActorTick.bCanEverTick = true", cpp)
        self.assertIn("ECollisionEnabled::NoCollision", cpp)
        self.assertIn("SetCastShadow(false)", cpp)
        self.assertIn("MakeFromZY(-ToCamera, FVector::UpVector)", cpp)
        self.assertIn("ToCamera.Z = 0.0f", cpp)
        self.assertIn("SetTextureParameterValue(TEXT(\"TextTex\"), CardTexture)", cpp)
        self.assertIn("SetRelativeScale3D(FVector(W / 100.0f, -H / 100.0f, 1.0f))", cpp)
        self.assertIn("WBConceptCardActor", installer)

    def test_generator_contract(self):
        src = (ROOT / "scripts/gen_ue_blockout.py").read_text(encoding="utf-8")
        for needle in ("def spawn_concept_cards", "def concept_items", "_import_concept_texture",
                       "concept_cards=concept_report", "actor.set_editor_property(\"card_texture\", texture)",
                       "WBConceptCardActor", "概念图 3D UI"):
            self.assertIn(needle, src)


if __name__ == "__main__":
    unittest.main()

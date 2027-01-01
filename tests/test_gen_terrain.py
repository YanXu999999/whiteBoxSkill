#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""gen_terrain 的单元测试。"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import gen_terrain as gt  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


class GeometryTest(unittest.TestCase):
    def test_point_in_polygon(self):
        square = [[0, 0], [10, 0], [10, 10], [0, 10]]
        self.assertTrue(gt.point_in_polygon(5, 5, square))
        self.assertFalse(gt.point_in_polygon(15, 5, square))
        self.assertFalse(gt.point_in_polygon(-1, 5, square))

    def test_polygon_bounds(self):
        self.assertEqual((0, 10, 2, 20), gt.polygon_bounds([[0, 2], [10, 2], [10, 20], [0, 20]]))

    def test_landscape_sizes(self):
        self.assertEqual(127, gt.next_pow2_plus_one(100))
        self.assertEqual(253, gt.next_pow2_plus_one(128))
        self.assertEqual(2017, gt.next_pow2_plus_one(5000))


class HeightmapTest(unittest.TestCase):
    def test_build_heightmap(self):
        meta = gt.build_heightmap(demo(), 1.0, 1.0)
        self.assertIsNotNone(meta)
        self.assertIn(meta["width"], gt.LANDSCAPE_SIZES)
        self.assertIn(meta["height"], gt.LANDSCAPE_SIZES)
        self.assertEqual(12.0, meta["maxHeightMeters"])
        self.assertEqual(3, len(meta["regions"]))
        flat = [v for row in meta["rows"] for v in row]
        self.assertEqual(65535, max(flat))
        self.assertEqual(0, min(flat))

    def test_no_terrain(self):
        doc = demo()
        doc["terrain"] = {"regions": []}
        self.assertIsNone(gt.build_heightmap(doc, 1.0, 1.0))

    def test_png_roundtrip(self):
        meta = gt.build_heightmap(demo(), 0.5, 1.0)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "heightmap.png"
            gt.write_png_gray16(path, meta["width"], meta["height"], meta["rows"])
            data = path.read_bytes()
            self.assertEqual(b"\x89PNG\r\n\x1a\n", data[:8])
            self.assertIn(b"IHDR", data)
            self.assertIn(b"IEND", data)
            # 16-bit 灰度、无隔行
            self.assertEqual(16, data[24])
            self.assertEqual(0, data[25])


if __name__ == "__main__":
    unittest.main(verbosity=2)

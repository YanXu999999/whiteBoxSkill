#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""terrain_rules（3c 起：水域 / 瀑布 / 水域让位；自动补山与山体让位已退役）与 TERRAIN_* 校验的单元测试。

山体生成相关用例按新口径改写为「退役契约」：不再有 mountainCandidates / newMountains /
removedMountains / tools 里的山 / 山体让位记录；水域与瀑布输出保持不变。
用例名沿用原有用例，避免删用例；原用例断言的山体生成行为已随自动补山退役（见 references/data-model.md §3.7.1）。
"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import terrain_rules as tr  # noqa: E402
import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"

# 山体专用符号已退役：不许再出现在 terrain_rules 里
RETIRED_SYMBOLS = (
    "mountain_tools", "mountain_candidates", "_process_existing_mountains",
    "excluded_polygons", "_shape_union_bounds", "boundary_params",
)
# generate / checklist 结果里不再出现的山体键
RETIRED_KEYS = ("mountainCandidates", "newMountains", "removedMountains", "tools")


def load_demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def rect(x0: float, x1: float, y0: float, y1: float) -> list:
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def make_doc(shapes=None, tools=None, water=None, terrain=None) -> dict:
    if shapes is None:
        shapes = [{"id": "S1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]}]
    doc = {
        "schema": "level-whitebox/1",
        "meta": {"levelId": "T57", "name": "terrain", "version": 1},
        "areas": [],
        "flow": {"nodes": [], "edges": []},
        "birdseye": {"shapes": shapes, "markers": [], "tools": tools or []},
    }
    if water is not None:
        doc["waterBodies"] = water
    if terrain is not None:
        doc["terrain"] = terrain
    return doc


def terrain_codes(doc):
    return [(it.level, it.code) for it in vl.validate(doc) if it.code.startswith("TERRAIN_")]


class ChecklistTest(unittest.TestCase):
    def test_ring_covers_boundary_with_defaults(self):
        # 外圈自动补山退役：清单不再有 mountainCandidates，只有 waterHints / yields；
        # 山体专用函数与常量都已删除。
        for name in RETIRED_SYMBOLS:
            self.assertFalse(hasattr(tr, name), "山体专用符号应已退役：" + name)
        checklist = tr.build_checklist(make_doc())
        self.assertEqual({"waterHints", "yields"}, set(checklist.keys()))
        self.assertEqual([], checklist["waterHints"])
        self.assertEqual([], checklist["yields"])
        self.assertNotIn("mountainCandidates", checklist)

    def test_boundary_params_override(self):
        # terrain.boundary / excluded 属自动补山参数：退役后不再影响清单结果。
        doc = make_doc(terrain={"regions": [], "boundary": {"margin": 5, "height": 20, "z": 4},
                                "excluded": [{"polygon": rect(0, 10, 20, 30)}]})
        self.assertFalse(hasattr(tr, "boundary_params"))
        self.assertFalse(hasattr(tr, "excluded_polygons"))
        self.assertEqual(tr.build_checklist(make_doc()), tr.build_checklist(doc))

    def test_auto_mountain_z_uses_boundary_z_not_shape_min(self):
        # 自动山不再生成：run() 不返回 newMountains / removedMountains / tools；
        # 文档里已有的山体工具也不被规则改写。
        doc = make_doc(shapes=[{"id": "S1", "kind": "floor", "aabb": [0, 10, 0, 10, -12, 0.4]}],
                       tools=[{"id": "MT9", "type": "mountain", "polygon": rect(0, 5, 0, 5),
                               "z": 3.5, "height": 9, "slope": 4}])
        snapshot = copy.deepcopy(doc)
        result = tr.run(doc)
        for key in RETIRED_KEYS:
            self.assertNotIn(key, result)
        self.assertEqual(snapshot, doc)
        self.assertEqual([], result["terrain"]["yields"])

    def test_excluded_skips_intersecting_candidate(self):
        doc = make_doc(terrain={"regions": [], "excluded": [{"polygon": rect(0, 10, 20, 30)}]})
        checklist = tr.build_checklist(doc)
        self.assertEqual({"waterHints", "yields"}, set(checklist.keys()))
        self.assertNotIn("mountainCandidates", checklist)

    def test_bridge_without_water_gives_hint_only(self):
        doc = make_doc(shapes=[
            {"id": "S1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
            {"id": "S2", "kind": "bridge", "aabb": [2, 8, 4, 6, 0, 0.3]},
        ])
        checklist = tr.build_checklist(doc)
        self.assertEqual(["S2"], [h["shapeId"] for h in checklist["waterHints"]])
        self.assertNotIn("mountainCandidates", checklist)

    def test_bridge_with_water_has_no_hint(self):
        doc = make_doc(
            shapes=[
                {"id": "S1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
                {"id": "S2", "kind": "bridge", "aabb": [2, 8, 4, 6, 0, 0.3]},
            ],
            water=[{"id": "W1", "kind": "pool", "polygon": rect(0, 10, 3, 7), "level": 0}],
        )
        self.assertEqual([], tr.build_checklist(doc)["waterHints"])

    def test_checklist_carries_existing_yields(self):
        existing = [{"waterBodyId": "W1", "byShapeId": "S1", "yieldedArea": 1.0, "note": "旧记录"}]
        doc = make_doc(terrain={"regions": [], "yields": existing})
        self.assertEqual(existing, tr.build_checklist(doc)["yields"])


class GenerationTest(unittest.TestCase):
    def test_generate_requires_checklist_input(self):
        doc = make_doc()
        with self.assertRaises(ValueError):
            tr.generate(doc, None)
        with self.assertRaises(ValueError):
            tr.generate(doc, {})
        with self.assertRaises(ValueError):
            tr.generate(doc, {"waterHints": "x"})

    def test_pure_function_and_input_not_mutated(self):
        doc = make_doc(
            tools=[{"id": "T1", "type": "mountain", "polygon": rect(2, 4, 2, 4),
                    "z": 0, "height": 9, "slope": 4}],
            water=[{"id": "W1", "kind": "river", "path": [[0, 0, 2], [10, 0, 1]], "width": 4}],
            terrain={"regions": [], "boundary": {"margin": 20, "height": 15}},
        )
        snapshot = copy.deepcopy(doc)
        first = tr.run(doc)
        second = tr.run(doc)
        self.assertEqual(first, second)
        self.assertEqual(doc, snapshot)

    def test_old_fixture_zero_break(self):
        demo = load_demo()
        before = copy.deepcopy(demo)
        result = tr.run(demo)
        self.assertEqual(demo, before)
        self.assertEqual([], result["waterBodies"])
        self.assertEqual([], result["waterfalls"])
        self.assertEqual([], result["terrain"]["yields"])
        self.assertEqual({}, result["waterGeometry"])
        for key in RETIRED_KEYS:
            self.assertNotIn(key, result)
        # L01 有一座桥 S20、无水域标记：只出提示，不生成水
        self.assertEqual(["S20"], [h["shapeId"] for h in result["hints"]])

    def test_old_fixtures_zero_break_all(self):
        for name in ("L01_Level.json", "N01_Level.json", "D01_Level.json"):
            path = ROOT / "tests" / "fixtures" / name
            with open(path, "r", encoding="utf-8-sig") as fh:
                doc = json.load(fh)
            before = copy.deepcopy(doc)
            result = tr.run(doc)
            self.assertEqual(doc, before, name)
            self.assertEqual([], result["removedMountains"], name) if "removedMountains" in result else None
            self.assertNotIn("removedMountains", result, name)
            self.assertNotIn("newMountains", result, name)
            self.assertEqual([], result["waterBodies"], name)

    def test_manual_mountain_partially_shaved_only_polygon_changes(self):
        # 手动山不再由规则处理：generate 不改输入文档、不返回 tools / 让位 / 移除记录。
        manual = {"id": "T9", "type": "mountain", "polygon": rect(5, 15, 2, 4),
                  "z": 0, "height": 15, "slope": 4}
        doc = make_doc(tools=[manual])
        snapshot = copy.deepcopy(doc)
        result = tr.run(doc)
        self.assertEqual(snapshot, doc)
        self.assertNotIn("tools", result)
        self.assertEqual([], [y for y in result["terrain"]["yields"] if y.get("mountainId")])
        self.assertEqual(manual, doc["birdseye"]["tools"][0])

    def test_manual_mountain_split_id_goes_to_largest_piece(self):
        # 拆分 / 分配 id 属已退役的山体让位：split 相关实现不再存在。
        manual = {"id": "T9", "type": "mountain", "source": "manual",
                  "polygon": rect(0, 20, 0, 10), "z": 0, "height": 15, "slope": 4}
        doc = make_doc(
            shapes=[{"id": "S1", "kind": "wall", "aabb": [4, 6, -1, 11, 0, 3]}],
            tools=[manual],
        )
        snapshot = copy.deepcopy(doc)
        result = tr.run(doc)
        self.assertFalse(hasattr(tr, "_process_existing_mountains"))
        self.assertFalse(hasattr(tr, "_id_allocator"))
        self.assertNotIn("tools", result)
        self.assertEqual(snapshot, doc)

    def test_manual_mountain_fully_covered_removed_and_reported(self):
        manual = {"id": "T9", "type": "mountain", "polygon": rect(2, 4, 2, 4),
                  "z": 0, "height": 15, "slope": 4}
        result = tr.run(make_doc(tools=[manual]))
        self.assertNotIn("removedMountains", result)
        self.assertFalse([y for y in result["terrain"]["yields"] if y.get("mountainId") == "T9"])

    def test_manual_mountain_shaved_by_water(self):
        manual = {"id": "T9", "type": "mountain", "polygon": rect(20, 40, 20, 30),
                  "z": 0, "height": 15, "slope": 4}
        pool = {"id": "W1", "kind": "pool", "polygon": rect(20, 30, 20, 30), "level": 0}
        result = tr.run(make_doc(tools=[manual], water=[pool]))
        # 水域让位只对构件：池面完整保留，不因山体被削
        pieces = result["waterGeometry"]["W1"]["polygons"]
        self.assertAlmostEqual(100.0, sum(tr._polygon_area(p) for p in pieces), places=6)
        self.assertFalse([y for y in result["terrain"]["yields"] if y.get("mountainId")])
        self.assertEqual([{"id": "W1", "kind": "pool", "polygon": rect(20, 30, 20, 30), "level": 0}],
                         result["waterBodies"])

    def test_excluded_not_generated(self):
        excluded = rect(0, 10, 20, 30)
        doc = make_doc(terrain={"regions": [], "excluded": [{"polygon": excluded}]})
        result = tr.run(doc)
        self.assertNotIn("newMountains", result)
        self.assertEqual({"terrain", "waterBodies", "waterGeometry", "waterfalls", "hints"},
                         set(result.keys()))

    def test_auto_mountain_yields_to_water(self):
        pool = {"id": "W1", "kind": "pool", "polygon": rect(0, 10, 10, 20), "level": 0}
        doc = make_doc(water=[pool])
        result = tr.run(doc)
        # 不再生成自动山：水域不被山体让位，也没有山体 yield 记录
        self.assertFalse([y for y in result["terrain"]["yields"] if y.get("mountainId")])
        self.assertEqual([], result["terrain"]["yields"])
        pieces = result["waterGeometry"]["W1"]["polygons"]
        self.assertAlmostEqual(100.0, sum(tr._polygon_area(p) for p in pieces), places=6)
        self.assertNotIn("newMountains", result)

    def test_existing_auto_mountain_shaved_by_shape(self):
        old_auto = {"id": "T1", "type": "mountain", "source": "auto",
                    "polygon": rect(5, 15, 2, 6), "z": 0, "height": 9, "slope": 4}
        doc = make_doc(tools=[old_auto])
        snapshot = copy.deepcopy(doc)
        result = tr.run(doc)
        self.assertEqual(snapshot, doc)
        self.assertNotIn("tools", result)
        self.assertEqual([], result["terrain"]["yields"])
        self.assertFalse([y for y in result["terrain"]["yields"] if y.get("mountainId") == "T1"])

    def test_existing_auto_mountain_fully_covered_removed(self):
        old_auto = {"id": "T1", "type": "mountain", "source": "auto",
                    "polygon": rect(2, 6, 2, 6), "z": 0, "height": 9, "slope": 4}
        result = tr.run(make_doc(tools=[old_auto]))
        self.assertNotIn("removedMountains", result)
        self.assertEqual([], result["terrain"]["yields"])

    def test_auto_mountain_shaved_by_river_corridor_width(self):
        old_auto = {"id": "T1", "type": "mountain", "source": "auto",
                    "polygon": rect(20, 40, 20, 30), "z": 0, "height": 9, "slope": 4}
        river = {"id": "W1", "kind": "river",
                 "path": [[0, 25, 0], [60, 25, 0]], "width": 4}
        result = tr.run(make_doc(tools=[old_auto], water=[river]))
        # 河廊不为山体让位：河仍是完整一条
        paths = result["waterGeometry"]["W1"]["paths"]
        self.assertEqual(1, len(paths))
        self.assertEqual(2, len(paths[0]))
        self.assertFalse([y for y in result["terrain"]["yields"] if y.get("mountainId") == "T1"])

    def test_candidate_fully_covered_produces_no_yield(self):
        pool = {"id": "W1", "kind": "pool", "polygon": rect(-20, 30, -20, 30), "level": 0}
        doc = make_doc(water=[pool], terrain={"regions": [], "boundary": {"margin": 10}})
        result = tr.run(doc)
        self.assertNotIn("newMountains", result)
        self.assertFalse([y for y in result["terrain"]["yields"] if "mountainId" in y])
        water_ys = [y for y in result["terrain"]["yields"] if y.get("waterBodyId") == "W1"]
        self.assertEqual(1, len(water_ys))
        self.assertAlmostEqual(100.0, water_ys[0]["yieldedArea"], places=6)

    def test_yields_only_reference_existing_mountains(self):
        manual = {"id": "T9", "type": "mountain", "polygon": rect(5, 15, 2, 4),
                  "z": 0, "height": 15, "slope": 4}
        old_auto = {"id": "T1", "type": "mountain", "source": "auto",
                    "polygon": rect(2, 6, 2, 6), "z": 0, "height": 9, "slope": 4}
        pool = {"id": "W1", "kind": "pool", "polygon": rect(20, 30, 20, 30), "level": 0}
        result = tr.run(make_doc(tools=[manual, old_auto], water=[pool]))
        for y in result["terrain"]["yields"]:
            self.assertIsNone(y.get("mountainId"), "山体让位记录已退役")
            self.assertIn("waterBodyId", y)

    def test_invalid_water_skipped_in_generation(self):
        cases = [
            ({"id": "W1", "kind": "river", "path": [[0, 25, 0], [60, 25, 0]]},
             ("P0", "TERRAIN_WATER_GEOMETRY_MISSING")),
            ({"id": "W1", "kind": "canal", "path": [[0, 25, 0], [60, 25, 0]], "width": 0},
             ("P0", "TERRAIN_WATER_GEOMETRY_MISSING")),
            ({"id": "W1", "kind": "lake", "path": [[0, 25, 0], [60, 25, 0]], "width": 4},
             ("P1", "TERRAIN_WATER_KIND_UNKNOWN")),
            ({"id": "W1", "kind": "pool", "polygon": rect(0, 10, 10, 20)},
             ("P0", "TERRAIN_WATER_GEOMETRY_MISSING")),
        ]
        for body, expected_code in cases:
            doc = make_doc(water=[body])
            self.assertIn(expected_code, terrain_codes(doc), body)
            result = tr.run(doc)
            self.assertEqual({}, result["waterGeometry"], body)
            self.assertEqual([], result["waterfalls"], body)
            self.assertFalse([y for y in result["terrain"]["yields"]
                              if y.get("waterBodyId") == "W1"], body)
            self.assertNotIn("newMountains", result, body)

    def test_water_yields_to_shape_pool(self):
        pool = {"id": "W1", "kind": "pool", "polygon": rect(5, 20, 0, 10), "level": 1}
        doc = make_doc(water=[pool])
        result = tr.run(doc)
        self.assertEqual([pool], result["waterBodies"])
        hit = [y for y in result["terrain"]["yields"]
               if y.get("waterBodyId") == "W1" and y.get("byShapeId") == "S1"]
        self.assertEqual(1, len(hit))
        self.assertAlmostEqual(50.0, hit[0]["yieldedArea"], places=6)
        pieces = result["waterGeometry"]["W1"]["polygons"]
        self.assertAlmostEqual(100.0, sum(tr._polygon_area(p) for p in pieces), places=6)
        for piece in pieces:
            self.assertLessEqual(tr.intersection_area(piece, rect(0, 10, 0, 10)), 1e-6)

    def test_river_split_and_waterfall_recomputed(self):
        doc = make_doc(
            shapes=[{"id": "S1", "kind": "wall", "aabb": [4, 6, -1, 1, 0, 3]}],
            water=[{"id": "W1", "kind": "river",
                    "path": [[0, 0, 5], [10, 0, 5], [10, 0, 4.2]], "width": 4}],
        )
        result = tr.run(doc)
        hit = [y for y in result["terrain"]["yields"]
               if y.get("waterBodyId") == "W1" and y.get("byShapeId") == "S1"]
        self.assertEqual(1, len(hit))
        paths = result["waterGeometry"]["W1"]["paths"]
        self.assertEqual(2, len(paths))
        self.assertAlmostEqual(4.0, paths[0][-1][0], places=6)
        self.assertAlmostEqual(6.0, paths[1][0][0], places=6)
        falls = result["waterfalls"]
        self.assertEqual(1, len(falls))
        self.assertEqual("W1", falls[0]["waterBodyId"])
        self.assertEqual(1, falls[0]["atPoint"])
        self.assertAlmostEqual(0.8, falls[0]["drop"], places=6)
        self.assertAlmostEqual(4.0, falls[0]["width"], places=6)
        self.assertEqual([10.0, 0.0], falls[0]["point"])

    def test_waterfall_threshold(self):
        doc = make_doc(
            shapes=[{"id": "S1", "kind": "floor", "aabb": [100, 110, 100, 110, 0, 0.4]}],
            water=[{
                "id": "W1", "kind": "canal", "width": 2.0,
                "path": [[0, 0, 2.0], [5, 0, 1.4], [10, 0, 1.0]],
            }],
        )
        falls = tr.run(doc)["waterfalls"]
        self.assertEqual(1, len(falls))
        self.assertEqual(0, falls[0]["atPoint"])
        self.assertAlmostEqual(0.6, falls[0]["drop"], places=6)
        self.assertAlmostEqual(2.0, falls[0]["width"], places=6)
        self.assertEqual([2.5, 0.0], falls[0]["point"])

    def test_waterfall_point_midpoint_and_half_away_rounding(self):
        doc = make_doc(
            shapes=[{"id": "S1", "kind": "floor", "aabb": [100, 110, 100, 110, 0, 0.4]}],
            water=[{
                "id": "W1", "kind": "river", "width": 2.0,
                "path": [[0.0, 0.0, 2.0], [0.125, 0.125, 1.4], [-0.25, 0.125, 0.8], [0.0, 0.125, 0.2]],
            }],
        )
        falls = tr.run(doc)["waterfalls"]
        self.assertEqual(3, len(falls))
        self.assertEqual({"waterBodyId", "atPoint", "drop", "width", "point"}, set(falls[0].keys()))
        # 段 0 中点 (0.0625, 0.0625)：half away from zero → 0.063（Python round() 银行家舍入会给 0.062）
        self.assertEqual([0.063, 0.063], falls[0]["point"])
        # 段 1 中点 (-0.0625, 0.125)：负数 half away from zero → -0.063（银行家舍入会给 -0.062）
        self.assertEqual([-0.063, 0.125], falls[1]["point"])
        # 段 2 中点 (-0.125, 0.125)：本身已是 3 位小数，原样
        self.assertEqual([-0.125, 0.125], falls[2]["point"])

    def test_no_water_is_auto_created(self):
        doc = make_doc(shapes=[
            {"id": "S1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
            {"id": "S2", "kind": "bridge", "aabb": [2, 8, 4, 6, 0, 0.3]},
        ])
        result = tr.run(doc)
        self.assertEqual([], result["waterBodies"])
        self.assertEqual([], result["waterfalls"])
        self.assertEqual({}, result["waterGeometry"])
        self.assertEqual(["S2"], [h["shapeId"] for h in result["hints"]])


class TerrainValidationTest(unittest.TestCase):
    def test_valid_water_bodies(self):
        doc = load_demo()
        doc["waterBodies"] = [
            {"id": "W1", "kind": "river", "path": [[0, 0, 2], [10, 0, 1.2]], "width": 4},
            {"id": "W2", "kind": "canal", "path": [[0, 20, 1], [10, 20, 1]], "width": 2},
            {"id": "W3", "kind": "pool", "polygon": rect(0, 2, 0, 2), "level": 0},
            {"id": "W4", "kind": "sea", "polygon": rect(0, 2, 0, 2), "level": -1},
        ]
        self.assertEqual([], terrain_codes(doc))

    def test_old_fixture_has_no_terrain_codes(self):
        self.assertEqual([], terrain_codes(load_demo()))

    def test_water_bodies_bad(self):
        doc = load_demo()
        doc["waterBodies"] = {}
        self.assertIn(("P1", "TERRAIN_WATER_BODIES_BAD"), terrain_codes(doc))
        doc["waterBodies"] = [1]
        self.assertIn(("P1", "TERRAIN_WATER_BODIES_BAD"), terrain_codes(doc))

    def test_water_id_missing_or_dup(self):
        doc = load_demo()
        doc["waterBodies"] = [{"kind": "river", "path": [[0, 0, 0], [1, 0, 0]], "width": 4}]
        self.assertIn(("P0", "TERRAIN_WATER_ID_DUP"), terrain_codes(doc))
        doc["waterBodies"] = [
            {"id": "W1", "kind": "river", "path": [[0, 0, 0], [1, 0, 0]], "width": 4},
            {"id": "W1", "kind": "canal", "path": [[0, 2, 0], [1, 2, 0]], "width": 4},
        ]
        self.assertIn(("P0", "TERRAIN_WATER_ID_DUP"), terrain_codes(doc))

    def test_water_kind_unknown(self):
        doc = load_demo()
        doc["waterBodies"] = [{"id": "W1", "kind": "lake"}]
        self.assertIn(("P1", "TERRAIN_WATER_KIND_UNKNOWN"), terrain_codes(doc))
        doc["waterBodies"] = [{"id": "W1"}]
        self.assertIn(("P1", "TERRAIN_WATER_KIND_UNKNOWN"), terrain_codes(doc))

    def test_water_geometry_missing_is_p0(self):
        cases = [
            {"id": "W1", "kind": "river"},
            {"id": "W1", "kind": "river", "path": [[0, 0, 0]]},
            {"id": "W1", "kind": "canal", "path": []},
            # 河 / 渠 width 必填且 > 0
            {"id": "W1", "kind": "river", "path": [[0, 0, 0], [1, 0, 0]]},
            {"id": "W1", "kind": "river", "path": [[0, 0, 0], [1, 0, 0]], "width": 0},
            {"id": "W1", "kind": "canal", "path": [[0, 0, 0], [1, 0, 0]], "width": -2},
            {"id": "W1", "kind": "pool"},
            {"id": "W1", "kind": "pool", "polygon": [[0, 0], [1, 0]], "level": 0},
            {"id": "W1", "kind": "sea", "polygon": [[0, 0], [1, 0]]},
            {"id": "W1", "kind": "pool", "polygon": rect(0, 1, 0, 1)},
            {"id": "W1", "kind": "sea", "polygon": rect(0, 1, 0, 1)},
        ]
        for body in cases:
            doc = load_demo()
            doc["waterBodies"] = [body]
            self.assertIn(("P0", "TERRAIN_WATER_GEOMETRY_MISSING"), terrain_codes(doc), body)

    def test_water_geometry_bad_is_p1(self):
        cases = [
            {"id": "W1", "kind": "river", "path": "x", "width": 4},
            {"id": "W1", "kind": "river", "path": [[0, 0], [1, 0, 0]], "width": 4},
            {"id": "W1", "kind": "canal", "path": [[0, 0, "z"], [1, 0, 0]], "width": 4},
            {"id": "W1", "kind": "river", "path": [[0, 0, 0], [1, 0, 0]], "width": "wide"},
            {"id": "W1", "kind": "pool", "polygon": "x", "level": 0},
            {"id": "W1", "kind": "pool", "polygon": [[0, 0], [1, 0], [1, 1, 2]], "level": 0},
            {"id": "W1", "kind": "pool", "polygon": rect(0, 1, 0, 1), "level": "high"},
        ]
        for body in cases:
            doc = load_demo()
            doc["waterBodies"] = [body]
            self.assertIn(("P1", "TERRAIN_WATER_GEOMETRY_BAD"), terrain_codes(doc), body)

    def test_water_field_unused_is_p2(self):
        doc = load_demo()
        doc["waterBodies"] = [{"id": "W1", "kind": "river", "width": 4,
                               "path": [[0, 0, 0], [1, 0, 0]], "polygon": rect(0, 1, 0, 1)}]
        self.assertIn(("P2", "TERRAIN_WATER_FIELD_UNUSED"), terrain_codes(doc))
        doc["waterBodies"] = [{"id": "W1", "kind": "pool", "polygon": rect(0, 1, 0, 1),
                               "level": 0, "path": [[0, 0, 0], [1, 0, 0]]}]
        self.assertIn(("P2", "TERRAIN_WATER_FIELD_UNUSED"), terrain_codes(doc))

    def test_mountain_source_unknown(self):
        base_tool = {"id": "T1", "type": "mountain", "polygon": rect(0, 1, 0, 1),
                     "z": 0, "height": 12, "slope": 8}
        doc = load_demo()
        doc["birdseye"]["tools"] = [dict(base_tool, source="weird")]
        codes = terrain_codes(doc)
        self.assertIn(("P1", "TERRAIN_SOURCE_UNKNOWN"), codes)
        self.assertNotIn("TOOL_BAD", [it.code for it in vl.validate(doc)])
        for value in ("manual", "auto", None):
            doc = load_demo()
            tool = dict(base_tool)
            if value is not None:
                tool["source"] = value
            doc["birdseye"]["tools"] = [tool]
            self.assertNotIn("TERRAIN_SOURCE_UNKNOWN", [c for _lvl, c in terrain_codes(doc)])
            self.assertNotIn("TOOL_BAD", [it.code for it in vl.validate(doc)])

    def test_no_surface_or_walkable_rule_codes(self):
        doc = load_demo()
        doc["waterBodies"] = [{"id": "W1", "kind": "lake"}]
        codes = [code for _lvl, code in terrain_codes(doc)]
        for code in codes:
            self.assertFalse(code.startswith("TERRAIN_SURFACE_"))
            self.assertNotEqual("TERRAIN_WALKABLE", code)


class MountainBatch1aTest(unittest.TestCase):
    """3c：山体生成退役契约（原 TASK-058 山体让位 / 舍入用例按新口径改写）。"""

    def test_mountain_shape_not_counted_as_component(self):
        # 山 shape 仍不算构件（shape_footprints 跳过 mountain）：水域让位只算构件。
        mountain_shape = {"id": "S2", "kind": "mountain", "aabb": [20, 40, 0, 20, 0, 12]}
        doc = make_doc(shapes=[
            {"id": "S1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
            mountain_shape,
        ])
        fps = tr.shape_footprints(doc)
        self.assertEqual(["S1"], [fp["id"] for fp in fps])
        self.assertFalse(hasattr(tr, "_shape_union_bounds"))
        # 水域压在山 shape 上不让位（山不算构件）
        pool = {"id": "W1", "kind": "pool", "polygon": rect(20, 30, 0, 10), "level": 0}
        result = tr.run(make_doc(shapes=[mountain_shape], water=[pool]))
        self.assertEqual([], result["terrain"]["yields"])
        self.assertAlmostEqual(100.0,
                               sum(tr._polygon_area(p) for p in result["waterGeometry"]["W1"]["polygons"]),
                               places=6)

    def test_manual_mountain_not_yielded_or_shaved_by_mountain_shape(self):
        manual = {"id": "T9", "type": "mountain", "source": "manual",
                  "polygon": rect(20, 40, 0, 20), "z": 0, "height": 12, "slope": 8}
        doc = make_doc(
            shapes=[
                {"id": "S1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
                {"id": "S2", "kind": "mountain", "aabb": [20, 40, 0, 20, 0, 12]},
            ],
            tools=[manual],
        )
        snapshot = copy.deepcopy(doc)
        result = tr.run(doc)
        self.assertEqual(snapshot, doc, "规则不再改写山体工具")
        self.assertNotIn("tools", result)
        self.assertEqual([], [y for y in result["terrain"]["yields"] if y.get("mountainId") == "T9"])

    def test_two_mountains_do_not_yield_to_each_other(self):
        a = {"id": "T8", "type": "mountain", "source": "manual",
             "polygon": rect(20, 40, 20, 40), "z": 0, "height": 12, "slope": 8}
        b = {"id": "T9", "type": "mountain", "source": "manual",
             "polygon": rect(30, 50, 30, 50), "z": 0, "height": 12, "slope": 8}
        doc = make_doc(tools=[a, b])
        result = tr.run(doc)
        self.assertEqual([], [y for y in result["terrain"]["yields"]
                              if y.get("mountainId") in ("T8", "T9")])
        self.assertNotIn("removedMountains", result)

    def test_l1_submicron_sliver_dropped_after_rounding(self):
        # _out_poly 仍是水域几何的输出关口：舍入到 6 位后退化的多边形必须丢弃。
        sliver_width = 4e-7
        self.assertEqual([], tr._out_poly([(5.0, 2.0), (5.0 + sliver_width, 2.0),
                                           (5.0 + sliver_width, 6.0), (5.0, 6.0)]))
        pool = {"id": "W1", "kind": "pool", "polygon": rect(5, 10 + sliver_width, 2, 6), "level": 0}
        result = tr.run(make_doc(shapes=[], water=[pool]))
        for piece in result["waterGeometry"]["W1"]["polygons"]:
            self.assertGreaterEqual(len(piece), 3)
            self.assertGreater(tr._polygon_area(piece), tr.AREA_EPS)
            for i in range(len(piece)):
                self.assertNotEqual(tuple(piece[i]), tuple(piece[(i + 1) % len(piece)]))

    def test_l1_out_poly_rejects_degenerate_rounding(self):
        self.assertEqual([], tr._out_poly([(10.0, 2.0), (10.0000004, 2.0),
                                            (10.0000004, 6.0), (10.0, 6.0000004)]))
        # 合法多边形仍正常返回，且去重 / 去共线
        self.assertEqual([(0.0, 0.0), (2.0, 0.0), (2.0, 2.0), (0.0, 2.0)],
                         [(p[0], p[1]) for p in tr._out_poly([(0, 0), (1, 0), (2, 0), (2, 2), (0, 2)])])
        # 退役后 generate 不再产出任何山体条目
        result = tr.run(make_doc(tools=[{
            "id": "T9", "type": "mountain", "source": "manual",
            "polygon": rect(5, 10 + 4e-7, 2, 6), "z": 0, "height": 15, "slope": 4},
        ]))
        self.assertNotIn("tools", result)
        self.assertNotIn("newMountains", result)

    def test_l4_mountain_in_tool_types_and_source_branch_still_hits(self):
        self.assertIn("mountain", vl.TOOL_TYPES)
        base_tool = {"id": "T1", "type": "mountain", "polygon": rect(0, 1, 0, 1),
                     "z": 0, "height": 12, "slope": 8, "source": "weird"}
        doc = load_demo()
        doc["birdseye"]["tools"] = [base_tool]
        issues = vl.validate(doc)
        codes = [(it.level, it.code) for it in issues]
        self.assertIn(("P1", "TERRAIN_SOURCE_UNKNOWN"), codes)
        self.assertNotIn("TOOL_BAD", [it.code for it in issues])
        doc["birdseye"]["tools"] = [dict(base_tool, source="manual")]
        codes = [(it.level, it.code) for it in vl.validate(doc)]
        self.assertNotIn(("P1", "TERRAIN_SOURCE_UNKNOWN"), codes)
        self.assertNotIn("TOOL_BAD", [c for _lvl, c in codes])

    def test_l2_old_wording_removed(self):
        source = (ROOT / "scripts" / "terrain_rules.py").read_text(encoding="utf-8")
        doc = (ROOT / "references" / "data-model.md").read_text(encoding="utf-8-sig")
        self.assertNotIn("一个都不碰", source)
        self.assertNotIn("一个都不碰", doc)
        # 新口径：文档头写明自动补山 / 山体让位已退役；代码里山体专用函数不再存在。
        self.assertIn("退役", source.split("def ", 1)[0])
        self.assertIn("不再", source.split("def ", 1)[0])
        for name in RETIRED_SYMBOLS:
            self.assertNotIn("def " + name, source)
        self.assertIn("自动补山", doc)
        self.assertIn("退役", doc)


if __name__ == "__main__":
    unittest.main(verbosity=2)

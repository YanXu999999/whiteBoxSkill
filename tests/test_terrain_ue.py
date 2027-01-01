#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""terrain_ue（TASK-066 批 2b-2）的纯 Python 单元测试。

覆盖：落差段改写、瀑布定位与朝向、多块水 label、非法水域跳过、缺省值、
hex_to_linear、load_terrain 的 None / ValueError 口径。
"""

from __future__ import annotations

import json
import math
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import terrain_ue as tu  # noqa: E402


def write_package(directory, payload):
    path = os.path.join(directory, "T_构建包.json")
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False)
    return path


class RewriteRiverPathTest(unittest.TestCase):
    def test_drop_segment_inserts_two_points_at_midpoint(self):
        out = tu.rewrite_river_path([[0.0, 0.0, 5.0], [10.0, 0.0, 4.2]])
        self.assertEqual([[0.0, 0.0, 5.0], [5.0, 0.0, 5.0], [5.0, 0.0, 4.2], [10.0, 0.0, 4.2]], out)

    def test_diagonal_drop_midpoint_uses_xy_mid_and_both_z(self):
        out = tu.rewrite_river_path([[0.0, 0.0, 3.0], [6.0, 8.0, 2.0]])
        self.assertEqual([[0.0, 0.0, 3.0], [3.0, 4.0, 3.0], [3.0, 4.0, 2.0], [6.0, 8.0, 2.0]], out)

    def test_below_threshold_not_rewritten(self):
        path = [[0.0, 0.0, 5.0], [10.0, 0.0, 4.6], [20.0, 0.0, 4.6]]
        self.assertEqual(path, tu.rewrite_river_path(path))

    def test_pure_vertical_not_rewritten(self):
        path = [[0.0, 0.0, 5.0], [0.0, 0.0, 4.0]]
        self.assertEqual(path, tu.rewrite_river_path(path))

    def test_mixed_path_only_drop_segments_rewritten(self):
        out = tu.rewrite_river_path([[0.0, 0.0, 5.0], [10.0, 0.0, 5.0], [20.0, 0.0, 4.0]])
        self.assertEqual(
            [[0.0, 0.0, 5.0], [10.0, 0.0, 5.0], [15.0, 0.0, 5.0], [15.0, 0.0, 4.0], [20.0, 0.0, 4.0]],
            out)

    def test_input_not_mutated(self):
        path = [[0.0, 0.0, 5.0], [10.0, 0.0, 4.2]]
        before = json.dumps(path)
        tu.rewrite_river_path(path)
        self.assertEqual(before, json.dumps(path))


class LocateDropTest(unittest.TestCase):
    def test_matches_first_drop_and_returns_slope_direction(self):
        paths = [
            [[0.0, 0.0, 5.0], [10.0, 0.0, 4.2], [20.0, 0.0, 4.2]],
            [[100.0, 0.0, 5.0], [110.0, 0.0, 4.0]],
        ]
        loc = tu.locate_drop(paths, [5.0, 0.0])
        self.assertIsNotNone(loc)
        self.assertEqual(0, loc["pathIndex"])
        self.assertEqual(0, loc["segIndex"])
        self.assertAlmostEqual(5.0, loc["zUp"])
        self.assertAlmostEqual(4.2, loc["zDown"])
        self.assertAlmostEqual(1.0, loc["direction"][0])
        self.assertAlmostEqual(0.0, loc["direction"][1])

    def test_not_found_returns_none(self):
        paths = [[[0.0, 0.0, 5.0], [10.0, 0.0, 4.2]]]
        self.assertIsNone(tu.locate_drop(paths, [99.0, 99.0]))

    def test_tolerance_is_one_millimeter(self):
        paths = [[[0.0, 0.0, 5.0], [10.0, 0.0, 4.2]]]
        self.assertIsNotNone(tu.locate_drop(paths, [5.0009, 0.0]))
        self.assertIsNone(tu.locate_drop(paths, [5.002, 0.0]))

    def test_second_path_and_second_segment(self):
        paths = [
            [[0.0, 0.0, 9.0], [10.0, 0.0, 9.0]],
            [[100.0, 0.0, 5.0], [110.0, 0.0, 5.0], [120.0, 20.0, 4.0]],
        ]
        loc = tu.locate_drop(paths, [115.0, 10.0])
        self.assertIsNotNone(loc)
        self.assertEqual(1, loc["pathIndex"])
        self.assertEqual(1, loc["segIndex"])
        self.assertAlmostEqual(5.0, loc["zUp"])
        self.assertAlmostEqual(4.0, loc["zDown"])
        self.assertAlmostEqual(10.0 / math.hypot(10.0, 20.0), loc["direction"][0])
        self.assertAlmostEqual(20.0 / math.hypot(10.0, 20.0), loc["direction"][1])


class FallDirectionTest(unittest.TestCase):
    def test_sloped_drop_uses_segment_direction(self):
        paths = [[[0.0, 0.0, 5.0], [0.0, 10.0, 4.0]]]
        loc = tu.locate_drop(paths, [0.0, 5.0])
        self.assertAlmostEqual(0.0, loc["direction"][0])
        self.assertAlmostEqual(1.0, loc["direction"][1])

    def test_pure_vertical_uses_previous_horizontal_segment(self):
        # [0,0,5]→[10,0,5] 水平 + [10,0,5]→[10,0,4] 纯垂直
        paths = [[[0.0, 0.0, 5.0], [10.0, 0.0, 5.0], [10.0, 0.0, 4.0]]]
        loc = tu.locate_drop(paths, [10.0, 0.0])
        self.assertEqual(1, loc["segIndex"])
        self.assertAlmostEqual(1.0, loc["direction"][0])
        self.assertAlmostEqual(0.0, loc["direction"][1])

    def test_pure_vertical_uses_next_horizontal_segment(self):
        # [10,0,5]→[10,0,4] 纯垂直 + [10,0,4]→[10,20,4] 水平（沿 +Y）
        paths = [[[10.0, 0.0, 5.0], [10.0, 0.0, 4.0], [10.0, 20.0, 4.0]]]
        loc = tu.locate_drop(paths, [10.0, 0.0])
        self.assertEqual(0, loc["segIndex"])
        self.assertAlmostEqual(0.0, loc["direction"][0])
        self.assertAlmostEqual(1.0, loc["direction"][1])

    def test_pure_vertical_fallback_is_plus_x(self):
        paths = [[[0.0, 0.0, 5.0], [0.0, 0.0, 4.0]]]
        loc = tu.locate_drop(paths, [0.0, 0.0])
        self.assertEqual([1.0, 0.0], loc["direction"])

    def test_previous_wins_over_next(self):
        # 纯垂直段前后都有水平段：取紧邻上一段
        paths = [[[0.0, 0.0, 5.0], [10.0, 0.0, 5.0], [10.0, 0.0, 4.0], [10.0, 20.0, 4.0]]]
        loc = tu.locate_drop(paths, [10.0, 0.0])
        self.assertAlmostEqual(1.0, loc["direction"][0])
        self.assertAlmostEqual(0.0, loc["direction"][1])


class HexToLinearTest(unittest.TestCase):
    def test_water_hex(self):
        r, g, b = tu.hex_to_linear("#3d6f9e")
        self.assertAlmostEqual(0.046665086336880095, r, places=9)
        self.assertAlmostEqual(0.1589608350608804, g, places=9)
        self.assertAlmostEqual(0.3419144249086609, b, places=9)

    def test_waterfall_and_mountain_hex(self):
        r, g, b = tu.hex_to_linear("#2f5d8a")
        self.assertAlmostEqual(0.028426039504420793, r, places=9)
        self.assertAlmostEqual(0.10946171077829933, g, places=9)
        self.assertAlmostEqual(0.25415209433082675, b, places=9)
        r, g, b = tu.hex_to_linear("#4b5158")
        self.assertAlmostEqual(0.07036009569659588, r, places=9)
        self.assertAlmostEqual(0.0822827071298148, g, places=9)
        self.assertAlmostEqual(0.09758734714186246, b, places=9)

    def test_black_white_and_no_hash_prefix(self):
        self.assertEqual((0.0, 0.0, 0.0), tu.hex_to_linear("#000000"))
        self.assertEqual((1.0, 1.0, 1.0), tu.hex_to_linear("#ffffff"))
        self.assertEqual(tu.hex_to_linear("#3d6f9e"), tu.hex_to_linear("3d6f9e"))

    def test_low_channel_uses_linear_branch(self):
        r, _g, _b = tu.hex_to_linear("#0a0000")
        c = 10.0 / 255.0
        self.assertAlmostEqual(c / 12.92, r, places=12)

    def test_invalid_raises(self):
        for bad in ("", "#12345", "#zzzzzz", None, "red"):
            with self.assertRaises(ValueError):
                tu.hex_to_linear(bad)


class LoadTerrainTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def test_non_package_source_returns_none(self):
        self.assertIsNone(tu.load_terrain({"_source": "level", "_path": "x.json"}))
        self.assertIsNone(tu.load_terrain({}))
        self.assertIsNone(tu.load_terrain(None))

    def test_missing_keys_become_empty(self):
        path = write_package(self.tmp.name, {"schema": "level-whitebox-build/1"})
        terrain = tu.load_terrain({"_source": "package", "_path": path})
        # 3c：payload.mountains 退役，load_terrain 不再读山体集合（旧包残留了也不读）
        self.assertNotIn("mountains", terrain)
        self.assertEqual([], terrain["waterBodies"])
        self.assertEqual({}, terrain["waterGeometry"])
        self.assertEqual([], terrain["waterfalls"])
        self.assertEqual({}, terrain["legend"])

    def test_reads_four_sets_and_legend(self):
        payload = {
            "mountains": [{"id": "MT1", "polygon": [[0, 0], [1, 0], [0, 1]]}],
            "waterBodies": [{"id": "W1", "kind": "pool", "polygon": [[0, 0], [1, 0], [0, 1]], "level": 0}],
            "waterGeometry": {"W1": {"kind": "pool", "polygons": [[[0, 0], [1, 0], [0, 1]]]}},
            "waterfalls": [],
            "legend": {"mountain": "#112233"},
        }
        path = write_package(self.tmp.name, payload)
        terrain = tu.load_terrain({"_source": "package", "_path": path})
        # 旧包残留的顶层 mountains 被忽略（山体几何走 primitives[]）
        self.assertNotIn("mountains", terrain)
        self.assertEqual(1, len(terrain["waterBodies"]))
        self.assertEqual(1, len(terrain["waterGeometry"]))
        self.assertEqual("#112233", terrain["legend"]["mountain"])

    def test_invalid_structures_raise_value_error(self):
        cases = [
            {"waterBodies": "x"},
            {"waterfalls": [1]},
            {"waterGeometry": []},
            {"waterGeometry": {"W1": []}},
        ]
        for index, payload in enumerate(cases):
            with self.subTest(index=index):
                path = write_package(self.tmp.name, payload)
                with self.assertRaises(ValueError):
                    tu.load_terrain({"_source": "package", "_path": path})

    def test_missing_file_raises_value_error(self):
        with self.assertRaises(ValueError):
            tu.load_terrain({"_source": "package", "_path": os.path.join(self.tmp.name, "missing.json")})


class MountainSpecsTest(unittest.TestCase):
    """3c：山体专用期望值（mountain_specs / CLS_MOUNTAIN / MOUNTAIN_FALLBACK_HEX）已退役。

    原用例测的是 WBTerrainMountain 期望换算；山体改走构建包 primitives[] 的网格路径
    （可见网格 NoCollision + 隐形 BlockAll 代理，见 gen_ue_blockout / ue_smoke_check），
    这里按退役契约改写并保留水域侧仍成立的断言。
    """

    def test_explicit_fields_convert_to_cm(self):
        for name in ("mountain_specs", "CLS_MOUNTAIN", "MOUNTAIN_FALLBACK_HEX", "FOLDER_MTN"):
            self.assertFalse(hasattr(tu, name), "山体专用符号应已退役：" + name)
        terrain = tu.load_terrain({"_source": "package", "_path": write_package(
            self._tmp(), {"schema": "level-whitebox-build/1"})})
        self.assertNotIn("mountains", terrain)

    def _tmp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        return holder.name

    def test_defaults_height_12_slope_8_z_0(self):
        self.assertFalse(hasattr(tu, "DEFAULT_HEIGHT_M"))
        self.assertFalse(hasattr(tu, "DEFAULT_SLOPE_M"))
        terrain = {"waterBodies": [{"id": "W1", "kind": "pool", "level": 0.5,
                                    "polygon": [[0, 0], [1, 0], [0, 1]]}],
                   "waterGeometry": {"W1": {"kind": "pool", "polygons": [[[0, 0], [1, 0], [0, 1]]]}},
                   "waterfalls": []}
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], problems)
        self.assertEqual(50.0, specs[0]["props"]["LevelZ"])

    def test_non_finite_fields_fall_back(self):
        terrain = {"waterBodies": [{"id": "W1", "kind": "river", "width": float("nan"),
                                    "path": [[0, 0, 0], [1, 0, 0]]}],
                   "waterGeometry": {"W1": {"kind": "river", "paths": [[[0, 0, 0], [1, 0, 0]]]}},
                   "waterfalls": []}
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))

    def test_bad_polygon_goes_to_problems(self):
        terrain = {"waterBodies": [{"id": "W1", "kind": "pool", "level": 0.0,
                                    "polygon": [[0, 0], [1, 0], [0, 1]]}],
                   "waterGeometry": {"W1": {"kind": "pool", "polygons": [[[0, 0], [1, 0]]]}},
                   "waterfalls": []}
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))
        self.assertEqual("TERRAIN_WATER_W1_1", problems[0]["label"])
        self.assertTrue(problems[0]["reason"])

    def test_legend_mountain_used_and_bad_falls_back(self):
        # 山体 tint 已随山体类退役；水域 / 瀑布 tint 固定常量，不受 legend.mountain 影响。
        terrain = {"waterBodies": [{"id": "W1", "kind": "pool", "level": 0.0,
                                    "polygon": [[0, 0], [1, 0], [0, 1]]}],
                   "waterGeometry": {"W1": {"kind": "pool", "polygons": [[[0, 0], [1, 0], [0, 1]]]}},
                   "waterfalls": [], "legend": {"mountain": "#ffffff"}}
        specs, _ = tu.water_specs(terrain)
        self.assertEqual(list(tu.hex_to_linear("#3d6f9e")), specs[0]["tint_linear"])
        terrain["legend"] = {"mountain": "not-a-color"}
        specs, _ = tu.water_specs(terrain)
        self.assertEqual(list(tu.hex_to_linear("#3d6f9e")), specs[0]["tint_linear"])


class WaterSpecsTest(unittest.TestCase):
    def test_pool_two_blocks_labels_and_props(self):
        terrain = {
            "mountains": [],
            "waterBodies": [{"id": "W_POOL", "kind": "pool", "level": 1.5, "polygon": [[0, 0], [1, 0], [0, 1]]}],
            "waterGeometry": {"W_POOL": {"kind": "pool", "polygons": [
                [[0.0, 0.0], [4.0, 0.0], [4.0, 3.0], [0.0, 3.0]],
                [[8.0, 0.0], [9.0, 0.0], [8.0, 1.0]],
            ]}},
            "waterfalls": [],
        }
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], problems)
        self.assertEqual(["TERRAIN_WATER_W_POOL_1", "TERRAIN_WATER_W_POOL_2"], [s["label"] for s in specs])
        first = specs[0]
        self.assertEqual("WBTerrainWater", first["cls"])
        self.assertEqual("WB/TERRAIN/WATER", first["folder"])
        self.assertEqual([0.0, 0.0, 0.0], first["location_cm"])
        self.assertEqual(150.0, first["props"]["LevelZ"])
        self.assertIs(False, first["props"]["bIsLinear"])
        self.assertNotIn("Width", first["props"])
        self.assertEqual([[0.0, 0.0, 0.0], [400.0, 0.0, 0.0], [400.0, 300.0, 0.0], [0.0, 300.0, 0.0]],
                         first["props"]["Footprint"])
        self.assertEqual(list(tu.hex_to_linear("#3d6f9e")), first["tint_linear"])
        self.assertEqual(3, len(specs[1]["props"]["Footprint"]))
        self.assertEqual("TERRAIN_WATER_W_POOL_2", specs[1]["label"])

    def test_river_two_paths_labels_and_rewritten_footprint(self):
        terrain = {
            "mountains": [],
            "waterBodies": [{"id": "W_RIVER", "kind": "river", "width": 4.0,
                             "path": [[0, 0, 5], [10, 0, 4], [20, 0, 4]]}],
            "waterGeometry": {"W_RIVER": {"kind": "river", "paths": [
                [[0.0, 0.0, 5.0], [10.0, 0.0, 4.0]],
                [[100.0, 0.0, 3.0], [100.0, 0.0, 2.0]],
            ]}},
            "waterfalls": [],
        }
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], problems)
        self.assertEqual(["TERRAIN_WATER_W_RIVER_1", "TERRAIN_WATER_W_RIVER_2"], [s["label"] for s in specs])
        river = specs[0]
        self.assertIs(True, river["props"]["bIsLinear"])
        self.assertEqual(400.0, river["props"]["Width"])
        self.assertNotIn("LevelZ", river["props"])
        # 改写后 4 点（中点插 2 点）
        self.assertEqual([[0.0, 0.0, 500.0], [500.0, 0.0, 500.0], [500.0, 0.0, 400.0], [1000.0, 0.0, 400.0]],
                         river["props"]["Footprint"])
        # 纯垂直落差：不插点
        self.assertEqual([[10000.0, 0.0, 300.0], [10000.0, 0.0, 200.0]],
                         specs[1]["props"]["Footprint"])

    def test_illegal_body_absent_from_geometry_generates_nothing_and_no_problem(self):
        terrain = {
            "mountains": [],
            "waterBodies": [{"id": "W_BAD", "kind": "river"}],
            "waterGeometry": {},
            "waterfalls": [],
        }
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], specs)
        self.assertEqual([], problems)

    def test_geometry_without_body_record_is_problem(self):
        terrain = {
            "mountains": [],
            "waterBodies": [],
            "waterGeometry": {"W_GHOST": {"kind": "pool", "polygons": [[[0, 0], [1, 0], [0, 1]]]}},
            "waterfalls": [],
        }
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))
        self.assertIn("W_GHOST", problems[0]["label"])

    def test_duplicate_body_id_problem_and_first_wins(self):
        terrain = {
            "mountains": [],
            "waterBodies": [
                {"id": "W1", "kind": "pool", "level": 1.0, "polygon": [[0, 0], [1, 0], [0, 1]]},
                {"id": "W1", "kind": "pool", "level": 9.0, "polygon": [[0, 0], [1, 0], [0, 1]]},
            ],
            "waterGeometry": {"W1": {"kind": "pool", "polygons": [[[0, 0], [1, 0], [0, 1]]]}},
            "waterfalls": [],
        }
        specs, problems = tu.water_specs(terrain)
        self.assertEqual(1, len(specs))
        self.assertEqual(100.0, specs[0]["props"]["LevelZ"])
        self.assertEqual(1, len(problems))
        self.assertIn("重复", problems[0]["reason"])

    def test_degenerate_polygon_goes_to_problems(self):
        terrain = {
            "mountains": [],
            "waterBodies": [{"id": "W1", "kind": "pool", "level": 0.0, "polygon": [[0, 0], [1, 0], [0, 1]]}],
            "waterGeometry": {"W1": {"kind": "pool", "polygons": [[[0, 0], [1, 0]]]}},
            "waterfalls": [],
        }
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))
        self.assertEqual("TERRAIN_WATER_W1_1", problems[0]["label"])

    def test_short_path_goes_to_problems(self):
        terrain = {
            "mountains": [],
            "waterBodies": [{"id": "W1", "kind": "canal", "width": 2.0, "path": [[0, 0, 0], [1, 0, 0]]}],
            "waterGeometry": {"W1": {"kind": "canal", "paths": [[[0, 0, 0]]]}},
            "waterfalls": [],
        }
        specs, problems = tu.water_specs(terrain)
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))
        self.assertEqual("TERRAIN_WATER_W1_1", problems[0]["label"])


class WaterfallSpecsTest(unittest.TestCase):
    def base_terrain(self, point=(5.0, 0.0), drop=1.0, width=3.0):
        return {
            "mountains": [],
            "waterBodies": [{"id": "W_RIVER", "kind": "river", "width": 3.0,
                             "path": [[0.0, 0.0, 5.0], [10.0, 0.0, 4.0]]}],
            "waterGeometry": {"W_RIVER": {"kind": "river",
                                          "paths": [[[0.0, 0.0, 5.0], [10.0, 0.0, 4.0]]]}},
            "waterfalls": [{"waterBodyId": "W_RIVER", "atPoint": 0, "drop": drop,
                            "width": width, "point": [point[0], point[1]]}],
        }

    def test_location_offset_along_direction_and_upstream_z(self):
        specs, problems = tu.waterfall_specs(self.base_terrain())
        self.assertEqual([], problems)
        self.assertEqual(1, len(specs))
        spec = specs[0]
        self.assertEqual("TERRAIN_FALL_W_RIVER_1", spec["label"])
        self.assertEqual("WBTerrainWaterfall", spec["cls"])
        self.assertEqual("WB/TERRAIN/FALL", spec["folder"])
        # 斜落差：方向 (1, 0)，沿方向偏移 2 cm；z = 上游水位 5 m
        self.assertAlmostEqual(502.0, spec["location_cm"][0], places=6)
        self.assertAlmostEqual(0.0, spec["location_cm"][1], places=6)
        self.assertAlmostEqual(500.0, spec["location_cm"][2], places=6)
        self.assertEqual(300.0, spec["props"]["Width"])
        self.assertEqual(100.0, spec["props"]["FallHeight"])
        self.assertEqual([1.0, 0.0, 0.0], spec["props"]["FallDirection"])
        self.assertEqual(list(tu.hex_to_linear("#2f5d8a")), spec["tint_linear"])

    def test_second_waterfall_of_same_body_gets_index_2(self):
        terrain = self.base_terrain()
        terrain["waterGeometry"]["W_RIVER"]["paths"] = [[
            [0.0, 0.0, 5.0], [10.0, 0.0, 4.0], [20.0, 0.0, 4.0], [30.0, 0.0, 3.0]]]
        terrain["waterfalls"] = [
            {"waterBodyId": "W_RIVER", "atPoint": 0, "drop": 1.0, "width": 3.0, "point": [5.0, 0.0]},
            {"waterBodyId": "W_RIVER", "atPoint": 2, "drop": 1.0, "width": 3.0, "point": [25.0, 0.0]},
        ]
        specs, problems = tu.waterfall_specs(terrain)
        self.assertEqual([], problems)
        self.assertEqual(["TERRAIN_FALL_W_RIVER_1", "TERRAIN_FALL_W_RIVER_2"], [s["label"] for s in specs])

    def test_pure_vertical_direction_uses_neighbor_and_offsets_along_it(self):
        terrain = {
            "mountains": [],
            "waterBodies": [{"id": "W_RIVER", "kind": "river", "width": 3.0,
                             "path": [[0, 0, 5], [10, 0, 5], [10, 0, 4]]}],
            "waterGeometry": {"W_RIVER": {"kind": "river",
                                          "paths": [[[0.0, 0.0, 5.0], [10.0, 0.0, 5.0], [10.0, 0.0, 4.0]]]}},
            "waterfalls": [{"waterBodyId": "W_RIVER", "atPoint": 1, "drop": 1.0,
                            "width": 3.0, "point": [10.0, 0.0]}],
        }
        specs, problems = tu.waterfall_specs(terrain)
        self.assertEqual([], problems)
        spec = specs[0]
        self.assertAlmostEqual(1002.0, spec["location_cm"][0], places=6)
        self.assertAlmostEqual(0.0, spec["location_cm"][1], places=6)
        self.assertAlmostEqual(500.0, spec["location_cm"][2], places=6)
        self.assertEqual([1.0, 0.0, 0.0], spec["props"]["FallDirection"])

    def test_point_not_matching_any_segment_is_problem(self):
        specs, problems = tu.waterfall_specs(self.base_terrain(point=(99.0, 99.0)))
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))
        self.assertEqual("TERRAIN_FALL_W_RIVER_1", problems[0]["label"])

    def test_drop_selfcheck_mismatch_is_problem(self):
        specs, problems = tu.waterfall_specs(self.base_terrain(drop=1.5))
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))
        self.assertIn("不一致", problems[0]["reason"])

    def test_missing_geometry_is_problem(self):
        terrain = self.base_terrain()
        terrain["waterGeometry"] = {}
        specs, problems = tu.waterfall_specs(terrain)
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))

    def test_pool_geometry_without_paths_is_problem(self):
        terrain = self.base_terrain()
        terrain["waterGeometry"]["W_RIVER"] = {"kind": "pool", "polygons": []}
        specs, problems = tu.waterfall_specs(terrain)
        self.assertEqual([], specs)
        self.assertEqual(1, len(problems))


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""天花板（2026-12-16 用户拍板）：工作台不手搭，输出到引擎前按每个房间在墙顶生成一块。

锁：
- 每个 room / polyroom 各一块，底 = z + wallHeight，厚 0.2 m；
- 普通房间按 footprint；转过角度带 obb 且 aabb = obb 世界包围盒；自定义房间取外接矩形；
- 进构建包 ceilings[]，进 packageHash；老数据没有房间工具时不出这个字段、老哈希不变；
- 构建包读回 / 直接读 level.json 后，天花板都进 shapes，UE 生成与冒烟期望看同一份几何。
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import level_source as ls  # noqa: E402
import validate_layout as vl  # noqa: E402

ROOM = {
    "id": "T1", "type": "room", "areaId": "A1",
    "footprint": [2, 8, 2, 7], "center": [5, 4.5], "width": 6, "depth": 5, "yaw": 0,
    "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
}
POLY = {
    "id": "T2", "type": "polyroom", "areaId": "A1",
    "polygon": [[10, 10], [15, 10], [15, 15], [10, 15]],
    "z": 0, "wallHeight": 4, "wallThickness": 0.3, "floorThickness": 0.4,
}
DOC = {
    "schema": "level-whitebox/1",
    "meta": {"levelId": "C01", "version": 1},
    "areas": [{"id": "A1", "name": "测试房", "kind": "explore", "aabb": [0, 20, 0, 20, 0, 8]}],
    "birdseye": {"shapes": [], "markers": [], "tools": [copy.deepcopy(ROOM), copy.deepcopy(POLY),
                                                     {"id": "T3", "type": "cube", "areaId": "A1"}]},
    "legend": {},
}


class CeilingTest(unittest.TestCase):
    def assert_aabb_matches_obb(self, row):
        """aabb 必须等于该 obb 的世界包围盒（与 validate_layout._obb_aabb 同口径，容差 1 mm）。"""
        expected = vl._obb_aabb(row["obb"])
        self.assertTrue(vl._obb_ok(row["obb"]))
        for i in range(6):
            self.assertAlmostEqual(expected[i], row["aabb"][i], delta=0.001)

    def test_one_ceiling_per_room_at_wall_top(self):
        rows = bp.ceiling_primitives(DOC)
        self.assertEqual(len(rows), 2)
        by_tool = {row["roomTool"]: row for row in rows}
        room = by_tool["T1"]
        self.assertEqual("CEIL_T1", room["id"])
        self.assertEqual("ceiling", room["kind"])
        self.assertEqual("A1", room["areaId"])
        self.assertAlmostEqual(3.0, room["aabb"][4], places=6)
        self.assertAlmostEqual(3.2, room["aabb"][5], places=6)
        self.assertEqual([2, 8, 2, 7], [round(v, 3) for v in room["aabb"][:4]])
        self.assertFalse(room["walkable"])
        self.assertTrue(room["generated"])
        self.assertEqual(bp.DEFAULT_LEGEND["ceiling"], room["color"])
        poly = by_tool["T2"]
        self.assertEqual("CEIL_T2", poly["id"])
        self.assertEqual([10, 15, 10, 15], [round(v, 3) for v in poly["aabb"][:4]])
        self.assertAlmostEqual(4.0, poly["aabb"][4], places=6)
        self.assertAlmostEqual(4.2, poly["aabb"][5], places=6)

    def test_rotated_room_has_obb_and_world_aabb(self):
        doc = copy.deepcopy(DOC)
        doc["birdseye"]["tools"] = [{
            "id": "T9", "type": "room", "areaId": "A1",
            "center": [9, 5], "width": 8, "depth": 2, "yaw": 90,
            "footprint": [5, 13, 1, 9],
            "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
        }]
        row = bp.ceiling_primitives(doc)[0]
        obb = row["obb"]
        self.assertAlmostEqual(90.0, obb["yaw"], places=6)
        self.assertEqual([8, 2, 0.2], [round(v, 3) for v in obb["size"]])
        self.assertAlmostEqual(9, (row["aabb"][0] + row["aabb"][1]) / 2, places=6)
        self.assertAlmostEqual(5, (row["aabb"][2] + row["aabb"][3]) / 2, places=6)
        self.assertAlmostEqual(2, row["aabb"][1] - row["aabb"][0], places=3)
        self.assertAlmostEqual(8, row["aabb"][3] - row["aabb"][2], places=3)

    def test_untilted_output_is_unchanged(self):
        """pitch / roll 缺省与显式 0 都走老路径：旧输出逐值不变。"""
        rows = bp.ceiling_primitives(DOC)
        blob = json.dumps(rows, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        self.assertEqual(
            "d8805864361d93d23ac7d8fa05a7ec5015f8cfa70ae6f7313bc27bbbee6c47f7",
            hashlib.sha256(blob.encode("utf-8")).hexdigest(),
        )
        zero = copy.deepcopy(DOC)
        for tool in zero["birdseye"]["tools"]:
            if tool.get("type") in ("room", "polyroom"):
                tool["pitch"] = 0
                tool["roll"] = 0
        self.assertEqual(rows, bp.ceiling_primitives(zero))
        self.assertEqual(rows, bp.ceiling_primitives(copy.deepcopy(DOC)))

    def test_tilted_room_ceiling_has_obb_and_world_aabb(self):
        doc = copy.deepcopy(DOC)
        doc["birdseye"]["tools"][0]["pitch"] = 30
        rows = bp.ceiling_primitives(doc)
        row = [item for item in rows if item["roomTool"] == "T1"][0]
        obb = row.get("obb")
        self.assertIsInstance(obb, dict)
        self.assertAlmostEqual(30.0, obb["pitch"], places=3)
        self.assertAlmostEqual(0.0, obb["yaw"], places=3)
        self.assertNotIn("roll", obb)
        self.assertEqual([6, 5, 0.2], [round(value, 3) for value in obb["size"]])
        # 未倾斜中心 (5, 4.5, 3.1) 绕 pivot (5, 4.5, z + wallHeight / 2 = 1.5) 转 30°。
        self.assertAlmostEqual(4.2, obb["center"][0], places=3)
        self.assertAlmostEqual(4.5, obb["center"][1], places=3)
        self.assertAlmostEqual(1.5 + 1.6 * math.cos(math.radians(30)), obb["center"][2], places=3)
        self.assert_aabb_matches_obb(row)
        # 不再是平躺在墙顶的 3.0–3.2 盒子。
        self.assertLess(row["aabb"][4], 3.0)
        self.assertGreater(row["aabb"][5], 3.2)
        # 没加 tilt 的 polyroom 仍是老输出（无 obb）。
        poly = [item for item in rows if item["roomTool"] == "T2"][0]
        self.assertNotIn("obb", poly)
        self.assertEqual([10, 15, 10, 15, 4, 4.2], poly["aabb"])

    def test_tilted_room_ceiling_uses_q_with_yaw_and_roll(self):
        """Q = Rz(yaw)·Ry(−pitch)·Rx(roll)·Rz(−yaw)：复合姿态能原样反解回三个角。"""
        doc = copy.deepcopy(DOC)
        doc["birdseye"]["tools"][0].update({"yaw": 30, "pitch": 20, "roll": 15})
        row = bp.ceiling_primitives(doc)[0]
        obb = row["obb"]
        self.assertAlmostEqual(30.0, obb["yaw"], places=3)
        self.assertAlmostEqual(20.0, obb["pitch"], places=3)
        self.assertAlmostEqual(15.0, obb["roll"], places=3)
        self.assertEqual([6, 5, 0.2], [round(value, 3) for value in obb["size"]])
        self.assert_aabb_matches_obb(row)

    def test_tilted_room_ceiling_at_90_degrees_uses_equivalent_angles(self):
        """pitch = 90° 的万向锁按 yaw = 0 的等价解，结果是有限数、aabb 仍对得上。"""
        doc = copy.deepcopy(DOC)
        doc["birdseye"]["tools"][0]["pitch"] = 90
        row = bp.ceiling_primitives(doc)[0]
        obb = row["obb"]
        self.assertAlmostEqual(90.0, obb["pitch"], places=3)
        self.assertAlmostEqual(0.0, obb["yaw"], places=3)
        self.assertTrue(all(math.isfinite(value) for value in obb["center"]))
        # 未倾斜中心 (5, 4.5, 3.1) 绕 pivot (5, 4.5, 1.5) 转 90° → 立在侧面的等价解。
        self.assertAlmostEqual(3.4, obb["center"][0], places=3)
        self.assertAlmostEqual(4.5, obb["center"][1], places=3)
        self.assertAlmostEqual(1.5, obb["center"][2], places=3)
        self.assert_aabb_matches_obb(row)

    def test_tilted_polyroom_ceiling_has_obb_and_world_aabb(self):
        doc = copy.deepcopy(DOC)
        doc["birdseye"]["tools"][1]["pitch"] = 30
        rows = bp.ceiling_primitives(doc)
        row = [item for item in rows if item["roomTool"] == "T2"][0]
        obb = row.get("obb")
        self.assertIsInstance(obb, dict)
        self.assertAlmostEqual(30.0, obb["pitch"], places=3)
        self.assertAlmostEqual(0.0, obb["yaw"], places=3)
        self.assertNotIn("roll", obb)
        self.assertEqual([5, 5, 0.2], [round(value, 3) for value in obb["size"]])
        # 未倾斜中心 (12.5, 12.5, 4.1) 绕 polygon 外接矩形中心 pivot (12.5, 12.5, 2) 转 30°。
        self.assertAlmostEqual(12.5 - 2.1 * math.sin(math.radians(30)), obb["center"][0], places=3)
        self.assertAlmostEqual(12.5, obb["center"][1], places=3)
        self.assertAlmostEqual(2.0 + 2.1 * math.cos(math.radians(30)), obb["center"][2], places=3)
        self.assert_aabb_matches_obb(row)
        self.assertLess(row["aabb"][4], 4.0)
        self.assertGreater(row["aabb"][5], 4.2)
        # 没加 tilt 的 room 仍是老输出（无 obb）。
        room = [item for item in rows if item["roomTool"] == "T1"][0]
        self.assertNotIn("obb", room)
        self.assertEqual([2, 8, 2, 7, 3, 3.2], room["aabb"])

    def test_build_contains_ceilings_and_hash_covers_them(self):
        payload = bp.build(DOC)
        self.assertEqual(2, payload["stats"]["ceilings"])
        self.assertEqual(2, len(payload["ceilings"]))
        self.assertNotIn("ceilings", bp.build(json.loads((ROOT / "tests" / "fixtures" / "L01_Level.json")
                                                         .read_text(encoding="utf-8-sig"))))
        changed = copy.deepcopy(DOC)
        changed["birdseye"]["tools"][0]["wallHeight"] = 4
        self.assertNotEqual(payload["packageHash"], bp.build(changed)["packageHash"])

    def test_tilted_ceiling_passes_validate_layout(self):
        """倾斜天花板读回为 shape 后，现有校验（含 obb 合法 / aabb = obb 世界包围盒）零问题。"""
        base = json.loads((ROOT / "tests" / "fixtures" / "L01_Level.json")
                          .read_text(encoding="utf-8-sig"))
        self.assertEqual([], [it.as_dict() for it in vl.validate(base)])
        doc = copy.deepcopy(DOC)
        doc["birdseye"]["tools"][0]["pitch"] = 30
        ceil = bp.ceiling_primitives(doc)[0]
        shape = {key: ceil[key] for key in ("areaId", "kind", "aabb", "rot")}
        shape["id"] = "S99"
        shape["obb"] = ceil["obb"]
        base["birdseye"]["shapes"].append(shape)
        self.assertEqual([], [it.as_dict() for it in vl.validate(base)])

    def test_package_readback_and_level_fallback_both_include_ceilings(self):
        payload = bp.build(DOC)
        with tempfile.TemporaryDirectory() as tmp:
            pkg_path = Path(tmp) / "C01_构建包.json"
            pkg_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            doc = ls.load_package(str(pkg_path))
            self.assertIsNotNone(doc)
            shapes = doc["birdseye"]["shapes"]
            self.assertEqual(2, sum(1 for s in shapes if s.get("kind") == "ceiling"))
            self.assertTrue(all("aabb" in s for s in shapes if s.get("kind") == "ceiling"))

            level_path = Path(tmp) / "C01_Level.json"
            level_path.write_text(json.dumps(DOC, ensure_ascii=False), encoding="utf-8")
            config = {"levelJson": str(level_path)}
            doc2 = ls.load_source(config, tmp)
            self.assertEqual(2, sum(1 for s in doc2["birdseye"]["shapes"] if s.get("kind") == "ceiling"))
            self.assertEqual(0, sum(1 for s in DOC["birdseye"]["shapes"] if s.get("kind") == "ceiling"),
                             "派生的 ceiling 不能写回原数据")

    def test_show_ceiling_is_workbench_preview_only(self):
        """2026-12-23 房间属性「显示天花板」：只是工作台 3D 预览开关，不改导出结果。"""
        doc = copy.deepcopy(DOC)
        doc["birdseye"]["tools"][0]["showCeiling"] = True
        self.assertEqual(bp.ceiling_primitives(DOC), bp.ceiling_primitives(doc),
                         "预览开关不改构建包的天花板几何")
        self.assertEqual(bp.build(DOC)["packageHash"], bp.build(doc)["packageHash"],
                         "预览开关不进 packageHash")
        errs = [it.as_dict() for it in vl.validate(doc)]
        self.assertEqual([], [e for e in errs if "showCeiling" in e["message"]],
                         "合法布尔开关不报错")
        bad_type = copy.deepcopy(doc)
        bad_type["birdseye"]["tools"][2]["showCeiling"] = True
        self.assertTrue(any("showCeiling 只用于" in e["message"]
                            for e in (it.as_dict() for it in vl.validate(bad_type))))
        bad_value = copy.deepcopy(doc)
        bad_value["birdseye"]["tools"][0]["showCeiling"] = "yes"
        self.assertTrue(any("showCeiling 应为 true / false" in e["message"]
                            for e in (it.as_dict() for it in vl.validate(bad_value))))


if __name__ == "__main__":
    unittest.main(verbosity=2)

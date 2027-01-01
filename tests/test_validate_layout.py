#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""validate_layout 的单元测试（标准库 unittest，无第三方依赖）。

运行：
    python -m unittest discover -s tests -v
"""

from __future__ import annotations

import copy
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import validate_layout as vl  # noqa: E402
import level_migrate as lmig  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"
LEGACY = ROOT / "tests" / "fixtures" / "Z01_legacy_minimal.json"


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def legacy() -> dict:
    """最小老格式夹具（areas 路线 + value 情绪点 + links 引导）：旧数据转换用。"""
    with open(LEGACY, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


N01 = ROOT / "tests" / "fixtures" / "N01_Level.json"

# 区域引用类规则码：无区域关卡里应一律不出现（空引用豁免）
AREA_REF_CODES = ("NO_AREAS", "MISSING_AREA", "SCENE_AREA_UNKNOWN", "SECTION_AREA_UNKNOWN",
                  "TOOL_BAD", "TOPOLOGY_BAD_LINK", "TOPOLOGY_BAD_EXIT",
                  "TOPOLOGY_NO_EXIT")


def n01() -> dict:
    with open(N01, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def _with_trigger_for_options() -> dict:
    doc = demo()
    doc["birdseye"]["markers"].append({
        "id": "M900", "kind": "encounter", "tier": "trigger_summon",
        "pos": [1, 2, 0], "areaId": "A1", "summonMethod": "到达此处触发召唤",
    })
    return doc


def blank_area_refs(doc: dict) -> dict:
    """把所有区域引用置空（无区域关卡的形态）。"""
    for shape in doc.get("birdseye", {}).get("shapes", []):
        shape["areaId"] = ""
    for marker in doc.get("birdseye", {}).get("markers", []):
        marker["areaId"] = ""
    for tool in doc.get("birdseye", {}).get("tools") or []:
        tool["areaId"] = ""
    for node in doc.get("flow", {}).get("nodes", []):
        node["areaId"] = ""
    for region in doc.get("terrain", {}).get("regions", []):
        region["areaId"] = ""
    for sec in doc.get("sections") or []:
        sec["areaId"] = ""
    return doc


def codes(issues, level=None):
    return [it.code for it in issues if level is None or it.level == level]


def find_shape(doc, kind):
    for shape in doc["birdseye"]["shapes"]:
        if shape["kind"] == kind:
            return shape
    raise AssertionError(f"demo 中找不到 {kind}")


class DemoTest(unittest.TestCase):
    def test_demo_has_no_issues(self):
        issues = vl.validate(demo())
        self.assertEqual([], [it.as_dict() for it in issues])

    def test_derive_metrics(self):
        derived = vl.derive_metrics(demo()["metrics"])
        self.assertAlmostEqual(84.2, derived["jumpHeight"], places=2)
        self.assertAlmostEqual(0.7074, derived["airTime"], places=4)
        self.assertAlmostEqual(636.66, derived["jumpDistance"], places=2)

    def test_normalize_keeps_unknown_fields(self):
        doc = demo()
        doc["customBlock"] = {"anything": [1, 2, 3]}
        doc["birdseye"]["shapes"][0]["ui"] = {"x": 10, "y": 20}
        normalized = vl.normalize(doc)
        self.assertEqual({"anything": [1, 2, 3]}, normalized["customBlock"])
        self.assertEqual({"x": 10, "y": 20}, normalized["birdseye"]["shapes"][0]["ui"])

    def test_normalize_fills_defaults(self):
        minimal = {"schema": vl.SCHEMA, "areas": [], "flow": {"nodes": [], "edges": []},
                   "birdseye": {"shapes": [], "markers": []}}
        normalized = vl.normalize(minimal)
        self.assertEqual(vl.DEFAULT_METRICS["capsuleRadius"], normalized["metrics"]["capsuleRadius"])
        self.assertIn("floor", normalized["legend"])
        self.assertEqual([], normalized["resources"])


class ViewAppearanceTest(unittest.TestCase):
    """legend 透明度 / view：只影响工作台显示，合法值不报，坏值给可读提示。"""

    def test_valid_view_and_legend_opacity_pass(self):
        doc = demo()
        doc["legend"]["floor"]["opacity2d"] = 0.5
        doc["legend"]["floor"]["opacity3d"] = 1
        doc["view"] = {
            "overlay": {
                "area": {"color": [0.4, 0.6, 1], "opacity2d": 0.1, "opacity3d": 0.2},
                "scene": {"color": "#aabbcc", "opacity2d": 0, "opacity3d": 1},
            },
        }
        self.assertEqual([], [it.as_dict() for it in vl.validate(doc)])

    def test_bad_view_opacity_and_color_are_reported(self):
        doc = demo()
        doc["legend"]["wall"]["opacity2d"] = 2
        doc["view"] = {
            "overlay": {"area": {"color": "not-a-color", "opacity2d": -1}},
        }
        found = codes(vl.validate(doc))
        self.assertIn("BAD_VIEW_OPACITY", found, "legend 透明度越界")
        self.assertIn("BAD_VIEW_COLOR", found, "参考层颜色坏值")
        self.assertEqual(2, found.count("BAD_VIEW_OPACITY"), "legend / overlay 各一条")

    def test_bad_view_shape_is_reported(self):
        doc = demo()
        doc["view"] = "nope"
        self.assertIn("BAD_VIEW", codes(vl.validate(doc)))
        doc["view"] = {"overlay": [], "wbNode": "x"}
        found = codes(vl.validate(doc))
        self.assertIn("BAD_VIEW_OVERLAY", found)
        self.assertNotIn("BAD_VIEW_WBNODE", found, "旧的 view.wbNode 残留按未注册类型忽略")


class RuleTest(unittest.TestCase):
    def test_wrong_schema(self):
        doc = demo()
        doc["schema"] = "level-whitebox/99"
        self.assertIn("SCHEMA_MISMATCH", codes(vl.validate(doc)))

    def test_empty_areas(self):
        """areas 空数组是合法数据：不报 NO_AREAS，无区域关卡也没有 area 引用类问题。"""
        doc = blank_area_refs(demo())
        doc["areas"] = []
        issues = vl.validate(doc)
        self.assertNotIn("NO_AREAS", codes(issues))
        for code in AREA_REF_CODES:
            self.assertNotIn(code, codes(issues), code)

    def test_empty_areas_still_reports_nonblank_unknown(self):
        """areas 为空时，非空但引用不存在的区域照旧报错。"""
        doc = demo()
        doc["areas"] = []
        self.assertIn("MISSING_AREA", codes(vl.validate(doc), "P0"))

    def test_door_too_narrow(self):
        doc = demo()
        door = find_shape(doc, "doorway")
        door["aabb"] = [30, 30.6, -0.2, 0.2, 0, 6]
        self.assertIn("DOOR_TOO_NARROW", codes(vl.validate(doc), "P0"))

    def test_ramp_too_steep(self):
        doc = demo()
        ramp = find_shape(doc, "ramp")
        ramp["aabb"] = [62, 72, -4, 4, 0, 12]
        self.assertIn("RAMP_TOO_STEEP", codes(vl.validate(doc), "P0"))

    def test_area_story_must_be_string(self):
        doc = demo()
        doc["areas"][0]["story"] = ["在这里倒下了一位守卫"]
        self.assertIn("STORY_BAD", codes(vl.validate(doc), "P1"))
        doc["areas"][0]["story"] = "在这里倒下了一位守卫"
        self.assertNotIn("STORY_BAD", codes(vl.validate(doc), "P1"))

    def test_missing_area_reference(self):
        doc = demo()
        doc["flow"]["nodes"][0]["areaId"] = "A9"
        self.assertIn("MISSING_AREA", codes(vl.validate(doc), "P0"))

    def test_bad_aabb(self):
        doc = demo()
        doc["areas"][0]["aabb"] = [10, 5, -8, 8, 0, 6]
        self.assertIn("BAD_AABB", codes(vl.validate(doc), "P0"))

    def test_shape_group_ok(self):
        doc = demo()
        find_shape(doc, "wall")["group"] = "door:1"
        self.assertNotIn("SHAPE_GROUP_BAD", codes(vl.validate(doc)))

    def test_shape_group_bad(self):
        for bad in ("", "   ", 3, "x" * 65):
            doc = demo()
            find_shape(doc, "wall")["group"] = bad
            self.assertIn("SHAPE_GROUP_BAD", codes(vl.validate(doc)), repr(bad))

    def test_duplicate_id(self):
        doc = demo()
        doc["birdseye"]["shapes"][1]["id"] = doc["birdseye"]["shapes"][0]["id"]
        self.assertIn("DUP_ID", codes(vl.validate(doc), "P0"))

    def test_bad_edge(self):
        doc = demo()
        doc["flow"]["edges"][0]["to"] = "N99"
        self.assertIn("BAD_EDGE", codes(vl.validate(doc), "P0"))

    def test_shape_out_of_area(self):
        doc = demo()
        find_shape(doc, "prop")["aabb"] = [200, 202, 0, 2, 0, 1]
        self.assertIn("SHAPE_OUT_OF_AREA", codes(vl.validate(doc), "P0"))

    def test_marker_out_of_area(self):
        doc = demo()
        doc["birdseye"]["markers"][0]["pos"] = [500, 0, 0]
        self.assertIn("MARKER_OUT_OF_AREA", codes(vl.validate(doc), "P0"))

    def test_disconnected_walkable(self):
        doc = demo()
        landing = find_shape(doc, "floor")
        # 把对岸平台搬到远处：仍留在区域内会先触发 OUT_OF_AREA，这里只断言孤岛规则生效
        doc["birdseye"]["shapes"].append({
            "id": "S99", "areaId": "A2", "kind": "floor",
            "aabb": [40, 42, 0, 2, 8, 8.4], "rot": 0, "note": "悬空孤岛",
        })
        self.assertIn("WALK_DISCONNECTED", codes(vl.validate(doc), "P1"))

    def test_floor_overlap(self):
        doc = demo()
        doc["birdseye"]["shapes"].append({
            "id": "S98", "areaId": "A1", "kind": "floor",
            "aabb": [2, 6, -2, 2, 0.1, 0.5], "rot": 0, "note": "重叠地面",
        })
        self.assertIn("FLOOR_OVERLAP", codes(vl.validate(doc), "P1"))

    def test_duration_mismatch(self):
        doc = demo()
        doc["target"]["minutesMin"] = 30
        doc["target"]["minutesMax"] = 40
        self.assertIn("DURATION_MISMATCH", codes(vl.validate(doc), "P1"))

    def test_area_unused(self):
        doc = demo()
        for node in doc["flow"]["nodes"]:
            if node["areaId"] == "A3":
                node["areaId"] = "A2"
        self.assertIn("AREA_UNUSED", codes(vl.validate(doc), "P1"))


class ToolTest(unittest.TestCase):
    """birdseye.tools[]：工作台参数层；结构坏了要报 TOOL_BAD，派生 shape 要挂对工具。"""

    def _doc(self):
        doc = demo()
        doc["birdseye"]["tools"] = [
            {"id": "T1", "type": "room", "areaId": "A1",
             "footprint": [1, 6, 1, 6], "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4},
            {"id": "T2", "type": "door", "areaId": "A1", "center": [3, 1.15], "axis": "x",
             "width": 1.04, "height": 2.02, "thickness": 0.3, "z": 0,
             "host": {"tool": "T1", "side": "s", "seg": 0}, "t": 0.5},
            {"id": "T3", "type": "corridor", "areaId": "A1",
             "path": [[1, 8], [6, 8], [6, 10]], "width": 2.4, "wallHeight": 3,
             "wallThickness": 0.3, "floorThickness": 0.4, "z": 0},
            {"id": "T4", "type": "wall", "areaId": "A1", "line": [1, 12, 6, 12], "axis": "x",
             "thickness": 0.3, "height": 3, "z": 0},
            {"id": "T5", "type": "cylinder", "areaId": "A1", "center": [3, 14],
             "radius": 1, "height": 3, "z": 0},
        ]
        return doc

    def test_valid_tools_pass(self):
        issues = vl.validate(self._doc())
        self.assertNotIn("TOOL_BAD", codes(issues))
        self.assertNotIn("SHAPE_TOOL_BAD", codes(issues))

    def test_hidden_walls_valid(self):
        for key in ("n:0", "e:0", "s:0", "w:0"):
            doc = self._doc()
            doc["birdseye"]["tools"][0]["hiddenWalls"] = [key]
            self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)), key)
        doc = self._doc()
        doc["birdseye"]["tools"][3]["hiddenWalls"] = ["main:0"]   # 装饰墙
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)))
        doc = self._doc()
        doc["birdseye"]["tools"][2]["hiddenWalls"] = ["left:0", "right:1"]   # 通道两段
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)))

    def test_hidden_walls_bad(self):
        cases = [
            ("T1", ["q:0"]),              # 非法 side
            ("T1", ["s"]),                # 缺段号
            ("T1", ["in:0"]),             # 房间没有 in 边
            ("T1", ["s:0", "s:0"]),       # 重复
            ("T1", "s:0"),                # 不是数组
            ("T1", [0]),                  # 元素不是字符串
            ("T2", ["s:0"]),              # 门不支持隐藏
            ("T3", ["left:2"]),           # 通道只有 2 段（0 / 1）
            ("T3", ["middle:0"]),         # 通道没有中间这面墙
            ("T4", ["main:1"]),           # 装饰墙只有 main:0
        ]
        for tid, value in cases:
            doc = self._doc()
            index = {tool["id"]: i for i, tool in enumerate(doc["birdseye"]["tools"])}
            doc["birdseye"]["tools"][index[tid]]["hiddenWalls"] = value
            self.assertIn("TOOL_BAD", codes(vl.validate(doc)), (tid, value))

    def test_hidden_walls_polyroom_edge_range(self):
        doc = self._doc()
        polyroom = {
            "id": "T6", "type": "polyroom", "areaId": "A1",
            "polygon": [[1, 1], [6, 1], [6, 4], [1, 4]],
            "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
        }
        doc["birdseye"]["tools"].append(copy.deepcopy(polyroom))
        doc["birdseye"]["tools"][-1]["hiddenWalls"] = ["in:0", "in:3"]
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)))
        doc["birdseye"]["tools"][-1]["hiddenWalls"] = ["in:4"]
        self.assertIn("TOOL_BAD", codes(vl.validate(doc)))

    def test_railing_walls_valid(self):
        """单面墙换栏杆（2026-12-15）：房间 / 通道 / 装饰墙 / 自定义房间的合法键都不该报 TOOL_BAD。"""
        for key in ("n:0", "e:0", "s:0", "w:0"):
            doc = self._doc()
            doc["birdseye"]["tools"][0]["railingWalls"] = [key]
            self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)), key)
        doc = self._doc()
        doc["birdseye"]["tools"][3]["railingWalls"] = ["main:0"]   # 装饰墙也可换栏杆
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)))
        doc = self._doc()
        doc["birdseye"]["tools"][2]["railingWalls"] = ["left:0", "right:1"]
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)))
        doc = self._doc()
        doc["birdseye"]["tools"].append({
            "id": "T6", "type": "polyroom", "areaId": "A1",
            "polygon": [[1, 1], [6, 1], [6, 4], [1, 4]],
            "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
            "railingWalls": ["in:0", "in:3"],
        })
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)))

    def test_railing_walls_bad(self):
        cases = [
            ("T1", ["q:0"]),
            ("T1", ["s"]),
            ("T1", ["in:0"]),
            ("T1", ["s:0", "s:0"]),
            ("T1", "s:0"),
            ("T1", [0]),
            ("T2", ["s:0"]),           # 门不是带墙工具
            ("T3", ["left:2"]),
            ("T3", ["middle:0"]),
            ("T4", ["main:1"]),        # 装饰墙只有 main:0
            ("T5", ["main:0"]),        # 圆柱不是带墙工具
        ]
        for tid, value in cases:
            doc = self._doc()
            index = {tool["id"]: i for i, tool in enumerate(doc["birdseye"]["tools"])}
            doc["birdseye"]["tools"][index[tid]]["railingWalls"] = value
            self.assertIn("TOOL_BAD", codes(vl.validate(doc)), (tid, value))

    def test_unknown_type_and_dup_id(self):
        doc = self._doc()
        doc["birdseye"]["tools"][0]["type"] = "spaceship"
        doc["birdseye"]["tools"][3]["id"] = "T3"
        got = codes(vl.validate(doc))
        self.assertIn("TOOL_BAD", got)

    def test_bad_room_and_door_host(self):
        doc = self._doc()
        doc["birdseye"]["tools"][0]["footprint"] = [6, 1, 6, 1]
        doc["birdseye"]["tools"][1]["host"] = {"tool": "T9", "side": "s", "seg": 0}
        got = codes(vl.validate(doc))
        self.assertGreaterEqual(got.count("TOOL_BAD"), 2)

    def test_polyroom_valid(self):
        doc = self._doc()
        doc["birdseye"]["tools"].append({
            "id": "T6", "type": "polyroom", "areaId": "A1",
            "polygon": [[1, 1], [6, 1], [6, 4], [3, 4], [3, 6], [1, 6]],
            "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
        })
        issues = vl.validate(doc)
        self.assertNotIn("TOOL_BAD", codes(issues))

    def test_polyroom_bad(self):
        base = {
            "id": "T6", "type": "polyroom", "areaId": "A1",
            "polygon": [[1, 1], [6, 1], [6, 4], [1, 4]],
            "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
        }
        self_intersect = copy.deepcopy(base)
        self_intersect["polygon"] = [[0, 0], [6, 0], [6, 6], [2, 6], [2, 2], [8, 2], [8, 4], [0, 4]]
        too_few = copy.deepcopy(base)
        too_few["polygon"] = [[1, 1], [6, 1]]
        zero_area = copy.deepcopy(base)
        zero_area["polygon"] = [[1, 1], [6, 1], [4, 1]]
        bad_thickness = copy.deepcopy(base)
        bad_thickness["wallThickness"] = 0
        for case in (self_intersect, too_few, zero_area, bad_thickness):
            doc = self._doc()
            doc["birdseye"]["tools"].append(case)
            self.assertIn("TOOL_BAD", codes(vl.validate(doc)), case["polygon"])

    def test_polyroom_slanted_ok(self):
        """2026-12-11：自定义房间允许任意角度（斜边），三角形也算合法。"""
        for polygon in (
            [[1, 1], [6, 3], [6, 4], [1, 4]],          # 一条斜边
            [[1, 1], [6, 1], [4, 5]],                  # 三角形
        ):
            doc = self._doc()
            doc["birdseye"]["tools"].append({
                "id": "T6", "type": "polyroom", "areaId": "A1",
                "polygon": polygon,
                "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4,
            })
            self.assertNotIn("TOOL_BAD", codes(vl.validate(doc)), polygon)

    def test_shape_tool_must_exist_and_have_part(self):
        doc = self._doc()
        doc["birdseye"]["shapes"].append({"id": "S90", "areaId": "A1", "kind": "wall",
                                          "aabb": [10, 12, 0, 0.3, 0, 3], "tool": "T99", "part": "wall"})
        doc["birdseye"]["shapes"].append({"id": "S91", "areaId": "A1", "kind": "wall",
                                          "aabb": [14, 16, 0, 0.3, 0, 3], "tool": "T4"})
        got = codes(vl.validate(doc))
        self.assertGreaterEqual(got.count("SHAPE_TOOL_BAD"), 2)

    def _doc_all_types(self):
        """16 个工具类型各一条合法记录（§9.3.1 冻结契约）：证明白名单与必填校验不误报。"""
        doc = demo()
        doc["birdseye"]["tools"] = [
            {"id": "T1", "type": "room", "areaId": "A1",
             "footprint": [1, 6, 1, 6], "z": 0, "wallHeight": 3, "wallThickness": 0.3,
             "floorThickness": 0.4},
            {"id": "T2", "type": "corridor", "areaId": "A1",
             "path": [[1, 8], [6, 8], [6, 10]], "width": 2.4, "wallHeight": 3,
             "wallThickness": 0.3, "floorThickness": 0.4, "z": 0},
            {"id": "T3", "type": "polyroom", "areaId": "A1",
             "polygon": [[1, 12], [6, 12], [6, 16], [1, 16]], "z": 0,
             "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4},
            {"id": "T4", "type": "wall", "areaId": "A1", "line": [1, 18, 6, 18], "axis": "x",
             "thickness": 0.3, "height": 3, "z": 0},
            {"id": "T5", "type": "door", "areaId": "A1", "center": [3, 1.15], "axis": "x",
             "width": 1.04, "height": 2.02, "thickness": 0.3, "z": 0,
             "host": {"tool": "T1", "side": "s", "seg": 0}, "t": 0.5},
            {"id": "T6", "type": "cylinder", "areaId": "A1", "center": [10, 2],
             "radius": 1, "height": 3, "z": 0},
            {"id": "T7", "type": "ledge", "areaId": "A1", "z": 0,
             "host": {"tool": "T1", "side": "e", "seg": 0, "t": 0.5}, "out": 1,
             "width": 2, "depth": 0.8, "height": 0.6, "thickness": 0.2},
            {"id": "T8", "type": "bridge", "areaId": "A1",
             "path": [[10, 6, 0], [14, 6, 0]], "width": 2, "z": 0,
             "floorThickness": 0.3, "wallThickness": 0.2, "railing": True},
            {"id": "T9", "type": "brokenbridge", "areaId": "A1",
             "path": [[10, 10, 0], [14, 10, 0]], "width": 2, "z": 0,
             "floorThickness": 0.3, "wallThickness": 0, "railing": False},
            {"id": "T10", "type": "porch", "areaId": "A1", "center": [5, 2.15], "axis": "x",
             "width": 1.6, "height": 2.2, "z": 0, "t": 0.4,
             "host": {"tool": "T1", "side": "s", "seg": 0},
             "canopyDepth": 1.2, "canopyThickness": 0.25, "postSize": 0.3},
            {"id": "T11", "type": "window", "areaId": "A1", "center": [3, 6.15], "axis": "x",
             "width": 1.2, "sill": 0.9, "height": 1.2, "z": 0, "t": 0.5,
             "host": {"tool": "T1", "side": "n", "seg": 0},
             "sillDepth": 0.4, "sillThickness": 0.12},
            {"id": "T12", "type": "cone", "areaId": "A1", "center": [10, 14],
             "radius": 1.2, "height": 2, "z": 0},
            {"id": "T13", "type": "cube", "areaId": "A1", "footprint": [10, 12, 18, 20],
             "height": 1.5, "z": 0},
            # 2026-12-12：房间类型补两件「没有墙的房间」；圆柱挂到矩形平台上
            {"id": "T14", "type": "platform", "areaId": "A1", "footprint": [14, 20, 1, 6],
             "z": 0, "floorThickness": 0.4},
            {"id": "T15", "type": "polyplatform", "areaId": "A1",
             "polygon": [[14, 10], [20, 10], [20, 16], [14, 16]], "z": 0, "floorThickness": 0.4},
            {"id": "T16", "type": "railing", "areaId": "A1", "line": [14, 18, 20, 18], "axis": "x",
             "thickness": 0.1, "height": 1, "z": 0},
        ]
        # 装饰挂载：圆柱挂在矩形平台上（合法宿主）
        for tool in doc["birdseye"]["tools"]:
            if tool["id"] == "T6":
                tool["host"] = {"tool": "T14"}
        return doc

    def test_all_tool_types_pass(self):
        """16 个 type 齐上：不出现 P1 TOOL_BAD（§9.3.1）。"""
        issues = vl.validate(self._doc_all_types())
        self.assertNotIn("TOOL_BAD", codes(issues, "P1"))

    def test_decor_host_must_point_to_mountable_tool(self):
        """装饰的 host 只能指向房间类型 / 通道 / 桥 / 断桥 / 窄檐；null 合法（2026-12-12）。"""
        doc = self._doc_all_types()
        tools = doc["birdseye"].setdefault("tools", [])
        cylinder = next(tool for tool in tools if tool["id"] == "T6")
        cylinder["host"] = None
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc), "P1"))
        # 指向立方体（不可挂载）
        cylinder["host"] = {"tool": "T13"}
        self.assertIn("TOOL_BAD", codes(vl.validate(doc), "P1"))
        # 指向不存在的工具
        cylinder["host"] = {"tool": "T99"}
        self.assertIn("TOOL_BAD", codes(vl.validate(doc), "P1"))
        # 平台缺 footprint / polyplatform 自交
        bad = self._doc_all_types()
        platform = next(tool for tool in bad["birdseye"]["tools"] if tool["id"] == "T14")
        platform.pop("footprint")
        self.assertIn("TOOL_BAD", codes(vl.validate(bad), "P1"))
        bad = self._doc_all_types()
        poly = next(tool for tool in bad["birdseye"]["tools"] if tool["id"] == "T15")
        poly["polygon"] = [[14, 10], [20, 16], [20, 10], [14, 16]]
        self.assertIn("TOOL_BAD", codes(vl.validate(bad), "P1"))

    def test_span_end_link_fields(self):
        """端点联通（2026-12-13）：endAutoAlign / endAnchor 可选；结构坏了、宿主不是房间类型 → P1。"""
        base = self._doc_all_types()
        corridor = next(tool for tool in base["birdseye"]["tools"] if tool["id"] == "T2")
        bridge = next(tool for tool in base["birdseye"]["tools"] if tool["id"] == "T8")

        # 两端都联、锚指向房间 → 合法
        for tool in (corridor, bridge):
            tool["endAnchor"] = [{"tool": "T1", "u": 1, "v": 0.5}, None]
            tool["endAutoAlign"] = [True, False]
        self.assertNotIn("TOOL_BAD", codes(vl.validate(base), "P1"))

        # endAutoAlign 不是两个布尔
        bad = copy.deepcopy(base)
        next(tool for tool in bad["birdseye"]["tools"] if tool["id"] == "T2")["endAutoAlign"] = [1, 0]
        self.assertIn("TOOL_BAD", codes(vl.validate(bad), "P1"))

        # endAnchor 长度不对
        bad = copy.deepcopy(base)
        next(tool for tool in bad["birdseye"]["tools"] if tool["id"] == "T8")["endAnchor"] = [{"tool": "T1", "u": 0, "v": 0}]
        self.assertIn("TOOL_BAD", codes(vl.validate(bad), "P1"))

        # 锚指向非房间类型的构件（圆柱 T5）
        bad = copy.deepcopy(base)
        next(tool for tool in bad["birdseye"]["tools"] if tool["id"] == "T8")["endAnchor"] = [{"tool": "T5", "u": 0, "v": 0}, None]
        self.assertIn("TOOL_BAD", codes(vl.validate(bad), "P1"))

        # 锚指向不存在的工具
        bad = copy.deepcopy(base)
        next(tool for tool in bad["birdseye"]["tools"] if tool["id"] == "T8")["endAnchor"] = [None, {"tool": "T99", "u": 0, "v": 0}]
        self.assertIn("TOOL_BAD", codes(vl.validate(bad), "P1"))

        # u / v 不是有限数
        bad = copy.deepcopy(base)
        next(tool for tool in bad["birdseye"]["tools"] if tool["id"] == "T2")["endAnchor"] = [{"tool": "T1", "u": "x", "v": 0}, None]
        self.assertIn("TOOL_BAD", codes(vl.validate(bad), "P1"))

    def test_new_tool_types_require_key_fields(self):
        """7 个新类型各缺一个关键字段 → P1 TOOL_BAD（参数骨架 §9.3.3）。"""
        base = self._doc_all_types()
        index = {tool["id"]: i for i, tool in enumerate(base["birdseye"]["tools"])}
        cases = [
            ("T7", "host"),        # 窄檐：必须挂墙
            ("T8", "path"),        # 桥：path 至少 2 点
            ("T9", "width"),       # 断桥：width > 0
            ("T10", "height"),     # 门廊：洞口净高 > 0
            ("T11", "sill"),       # 窗户：sill ≥ 0
            ("T12", "radius"),     # 圆锥：radius > 0
            ("T13", "footprint"),  # 立方体：footprint min<max
        ]
        for tid, key in cases:
            doc = copy.deepcopy(base)
            doc["birdseye"]["tools"][index[tid]].pop(key)
            got = codes(vl.validate(doc), "P1")
            self.assertIn("TOOL_BAD", got, f"{tid} 缺 {key} 应报 TOOL_BAD")
        # 窄檐的 t 在 host 里（§9.3.3）：host 缺 t 也要报
        doc = copy.deepcopy(base)
        doc["birdseye"]["tools"][index["T7"]]["host"].pop("t")
        self.assertIn("TOOL_BAD", codes(vl.validate(doc), "P1"), "窄檐缺 host.t 应报 TOOL_BAD")


class FlowchartLegendTest(unittest.TestCase):
    """流程图图例：圆节点 / 线型 / 箭头 / 钥匙锁 的数据与迁移规则。"""

    def test_demo_uses_roles_and_routes(self):
        doc = demo()
        roles = sorted(n["role"] for n in doc["flow"]["nodes"] if n.get("role"))
        self.assertEqual(["end", "start"], roles)
        routes = {e.get("route") for e in doc["flow"]["edges"]}
        self.assertIn("main", routes)
        self.assertIn("secondary", routes)

    def test_boundary_nodes_may_omit_type_and_seconds(self):
        doc = demo()
        for node in doc["flow"]["nodes"]:
            if node.get("role") in vl.FLOW_NODE_ROLES:
                node.pop("type", None)
                node.pop("seconds", None)
        self.assertEqual([], [it.code for it in vl.validate(doc)
                              if it.code in ("ENUM_UNKNOWN", "BAD_DURATION")])

    def test_legacy_kind_reports_deprecation(self):
        doc = demo()
        doc["flow"]["edges"].append({"from": "N6", "to": "N4", "kind": "return"})
        self.assertIn("LEGACY_EDGE_KIND", codes(vl.validate(doc), "P2"))

    def test_unknown_route_and_direction(self):
        doc = demo()
        doc["flow"]["edges"][0]["route"] = "shortcut"
        doc["flow"]["edges"][1]["direction"] = "both"
        found = [c for c in codes(vl.validate(doc), "P1") if c == "ENUM_UNKNOWN"]
        self.assertGreaterEqual(len(found), 2)

    def test_unknown_role_and_access(self):
        doc = demo()
        beat = next(n for n in doc["flow"]["nodes"] if n.get("role") not in vl.FLOW_NODE_ROLES)
        beat["role"] = "entry"
        beat["access"] = {"kind": "door"}
        found = codes(vl.validate(doc), "P1")
        self.assertIn("ENUM_UNKNOWN", found)
        self.assertIn("ACCESS_BAD_KIND", found)

    def test_access_object_requires_key_id(self):
        doc = demo()
        beat = next(n for n in doc["flow"]["nodes"] if n.get("role") not in vl.FLOW_NODE_ROLES)
        beat["access"] = {"kind": "key"}
        self.assertIn("ACCESS_KEY_NO_ID", codes(vl.validate(doc), "P1"))

    def test_access_requires_must_be_array(self):
        doc = demo()
        beat = next(n for n in doc["flow"]["nodes"] if n.get("role") not in vl.FLOW_NODE_ROLES)
        beat["access"] = {"kind": "lock", "requires": "A"}
        self.assertIn("ACCESS_BAD_REQUIRES", codes(vl.validate(doc), "P1"))

    def test_legacy_access_string_is_p2(self):
        doc = demo()
        beat = next(n for n in doc["flow"]["nodes"] if n.get("role") not in vl.FLOW_NODE_ROLES)
        beat["access"] = "lock"
        p2 = codes(vl.validate(doc), "P2")
        self.assertIn("LEGACY_ACCESS", p2)
        self.assertIn("LOCK_NO_KEYS", p2)

    def test_lock_requires_unknown_key(self):
        doc = demo()
        beat = next(n for n in doc["flow"]["nodes"] if n.get("role") not in vl.FLOW_NODE_ROLES)
        beat["access"] = {"kind": "lock", "requires": ["Z"]}
        self.assertIn("UNKNOWN_KEY", codes(vl.validate(doc), "P1"))

    def test_duplicate_key_is_p1(self):
        doc = demo()
        beats = [n for n in doc["flow"]["nodes"] if n.get("role") not in vl.FLOW_NODE_ROLES]
        beats[0]["access"] = {"kind": "key", "id": "A"}
        beats[1]["access"] = {"kind": "key", "id": "A"}
        self.assertIn("DUP_KEY", codes(vl.validate(doc), "P1"))

    def test_shared_and_unused_key_are_p2(self):
        doc = demo()
        beats = [n for n in doc["flow"]["nodes"] if n.get("role") not in vl.FLOW_NODE_ROLES]
        beats[0]["access"] = {"kind": "key", "id": "A"}
        beats[1]["access"] = {"kind": "key", "id": "B"}
        beats[2]["access"] = {"kind": "lock", "requires": ["A"]}
        beats[3]["access"] = {"kind": "lock", "requires": ["A"]}
        p2 = codes(vl.validate(doc), "P2")
        self.assertIn("UNUSED_KEY", p2)   # B 没有锁需要
        self.assertIn("SHARED_KEY", p2)   # A 被两把锁共用

    def test_locks_example_is_structurally_valid(self):
        locks_path = ROOT / "tests" / "fixtures" / "K01_Level.json"
        with open(locks_path, "r", encoding="utf-8-sig") as fh:
            issues = vl.validate(json.load(fh))
        self.assertEqual([], [it.as_dict() for it in issues if it.level in ("P0", "P1")])

    def test_boundary_node_with_duration_is_rejected(self):
        doc = demo()
        start = next(n for n in doc["flow"]["nodes"] if n.get("role") == "start")
        start["seconds"] = 30
        self.assertIn("BOUNDARY_HAS_DURATION", codes(vl.validate(doc), "P1"))

    def test_missing_boundary_nodes(self):
        doc = demo()
        doc["flow"]["nodes"] = [n for n in doc["flow"]["nodes"] if n.get("role") not in vl.FLOW_NODE_ROLES]
        self.assertIn("FLOW_NO_BOUNDARY", codes(vl.validate(doc), "P2"))

    def test_start_must_not_have_incoming_edge(self):
        doc = demo()
        start = next(n for n in doc["flow"]["nodes"] if n.get("role") == "start")
        doc["flow"]["edges"].append({"from": "N8", "to": start["id"], "route": "main"})
        self.assertIn("ROLE_MISMATCH", codes(vl.validate(doc), "P2"))

    def test_end_is_terminal_without_dead_end_warning(self):
        doc = demo()
        self.assertNotIn("DEAD_END", codes(vl.validate(doc), "P2"))


class TopologyTest(unittest.TestCase):
    def test_demo_has_topology(self):
        doc = demo()
        self.assertEqual("area", doc["topology"]["nodeLevel"])
        self.assertEqual(3, len(doc["topology"]["links"]))
        self.assertEqual("one-way", doc["topology"]["exits"][0]["gate"])
        self.assertEqual([], [it.as_dict() for it in vl.validate(doc)])

    def test_missing_topology_is_p2(self):
        doc = demo()
        doc.pop("topology")
        issues = vl.validate(doc)
        self.assertIn("TOPOLOGY_MISSING", codes(issues, "P2"))
        self.assertEqual([], codes(issues, "P0"))
        self.assertEqual([], codes(issues, "P1"))

    def test_one_way_cuts_forward_reachability(self):
        doc = demo()
        # 把 A2→A3 改成反向单向：A3、A4 沿通行方向不可达
        doc["topology"]["links"][1] = {
            "id": "L2", "from": "A3", "to": "A2", "via": "S16", "direction": "one-way",
        }
        issues = vl.validate(doc)
        self.assertIn("TOPOLOGY_DISCONNECTED", codes(issues, "P0"))
        self.assertIn("TOPOLOGY_EXIT_UNREACHABLE", codes(issues, "P0"))

    def test_one_way_forward_is_ok(self):
        doc = demo()
        # A3→A4 单向（出口方向）：仍可从 A3 到 A4，出口可达
        doc["topology"]["links"][2]["direction"] = "one-way"
        self.assertEqual([], [it.as_dict() for it in vl.validate(doc)])

    def test_bad_link(self):
        doc = demo()
        doc["topology"]["links"][0]["to"] = "A99"
        self.assertIn("TOPOLOGY_BAD_LINK", codes(vl.validate(doc), "P0"))

    def test_locked_exit_needs_unlock(self):
        doc = demo()
        doc["topology"]["exits"][0] = {"id": "X1", "node": "A4", "via": "M12", "gate": "locked"}
        self.assertIn("TOPOLOGY_EXIT_UNLOCK", codes(vl.validate(doc), "P1"))

    def test_locked_exit_with_unlock_is_ok(self):
        doc = demo()
        doc["topology"]["exits"][0] = {
            "id": "X1", "node": "A4", "via": "M12", "gate": "locked", "unlock": "完成关卡目标",
        }
        self.assertEqual([], [it.as_dict() for it in vl.validate(doc)])

    def test_bad_via_shape(self):
        doc = demo()
        doc["topology"]["links"][0]["via"] = "S999"
        self.assertIn("TOPOLOGY_BAD_VIA", codes(vl.validate(doc), "P1"))

    def test_room_level_requires_nodes(self):
        doc = demo()
        doc["topology"] = {"nodeLevel": "room", "links": [], "exits": []}
        issues = vl.validate(doc)
        self.assertIn("TOPOLOGY_NO_NODES", codes(issues, "P0"))

    def test_area_nodes_may_be_listed_explicitly(self):
        doc = demo()
        doc["topology"]["nodes"] = [{"id": "A1"}, {"id": "A2"}, {"id": "A3"}, {"id": "A4"}]
        self.assertEqual([], [it.as_dict() for it in vl.validate(doc)])

    def test_unknown_topology_node_is_p1(self):
        doc = demo()
        doc["topology"]["nodes"] = [{"id": "A1"}, {"id": "A9"}]
        self.assertIn("TOPOLOGY_NODE_EXTRA", codes(vl.validate(doc), "P1"))

    def test_unreachable_exit_is_p0(self):
        doc = demo()
        doc["topology"]["exits"].append({"id": "X2", "node": "A3", "gate": "locked", "unlock": "完成关卡目标"})
        # A3 可达，合法；再加一个指向不可达节点的出口（A2 也在链上，改用孤立节点无法通过校验，
        # 这里改为把 L3 反向单向，让 A4 不可达）
        doc["topology"]["links"][2] = {
            "id": "L3", "from": "A4", "to": "A3", "via": "S20", "direction": "one-way",
        }
        self.assertIn("TOPOLOGY_EXIT_UNREACHABLE", codes(vl.validate(doc), "P0"))


class ContentMarkerTest(unittest.TestCase):
    """阶段 11/12：怪物六档 / 收集物四类 / 地标可达性的数据规则。"""

    def marker(self, doc, mid):
        for item in doc["birdseye"]["markers"]:
            if item["id"] == mid:
                return item
        raise AssertionError(f"demo 中找不到标记 {mid}")

    def test_demo_content_markers_are_complete(self):
        doc = demo()
        self.assertEqual("normal", self.marker(doc, "M5")["tier"])
        self.assertEqual("patrol", self.marker(doc, "M5")["role"])
        self.assertEqual(3, self.marker(doc, "M5")["count"])
        self.assertEqual(3, len(self.marker(doc, "M5")["path"]))
        self.assertEqual("strong", self.marker(doc, "M6")["tier"])
        self.assertEqual("guard", self.marker(doc, "M6")["role"])
        self.assertEqual(1, self.marker(doc, "M6")["count"])
        self.assertEqual("important", self.marker(doc, "M3")["tier"])

    def test_missing_tier_is_p1(self):
        doc = demo()
        del self.marker(doc, "M5")["tier"]
        self.assertIn("CONTENT_TIER_MISSING", codes(vl.validate(doc), "P1"))

    def test_unknown_tier_is_p1(self):
        doc = demo()
        self.marker(doc, "M5")["tier"] = "minion"
        self.assertIn("CONTENT_TIER_UNKNOWN", codes(vl.validate(doc), "P1"))

    def test_encounter_count_is_no_longer_used(self):
        doc = demo()
        self.marker(doc, "M5")["count"] = 0
        self.assertNotIn("CONTENT_COUNT_BAD", codes(vl.validate(doc), "P1"))

    def test_missing_or_unknown_role_is_p1(self):
        doc = demo()
        del self.marker(doc, "M5")["role"]
        self.assertIn("CONTENT_ROLE_MISSING", codes(vl.validate(doc), "P1"))
        doc = demo()
        self.marker(doc, "M5")["role"] = "sentinel"
        self.assertIn("CONTENT_ROLE_UNKNOWN", codes(vl.validate(doc), "P1"))

    def test_patrol_requires_path(self):
        doc = demo()
        del self.marker(doc, "M5")["path"]
        self.assertIn("CONTENT_PATROL_PATH_MISSING", codes(vl.validate(doc), "P1"))
        doc = demo()
        self.marker(doc, "M5")["path"] = [[36, -6]]
        self.assertIn("CONTENT_PATROL_PATH_BAD", codes(vl.validate(doc), "P1"))

    def test_path_on_non_patrol_is_p2(self):
        doc = demo()
        self.marker(doc, "M6")["path"] = [[50, 0], [54, 0]]
        self.assertIn("CONTENT_PATROL_PATH_UNUSED", codes(vl.validate(doc), "P2"))

    def test_reinforcement_requires_group_and_anchor(self):
        doc = demo()
        doc["birdseye"]["markers"].append(
            {"id": "M20", "areaId": "A2", "kind": "encounter", "tier": "normal",
             "role": "reinforcement", "count": 1, "pos": [46, 4, 0], "ref": "E-01 Grunt", "note": ""})
        self.assertIn("CONTENT_GROUP_MISSING", codes(vl.validate(doc), "P1"))
        doc["birdseye"]["markers"][-1]["group"] = "G9"
        self.assertIn("CONTENT_GROUP_ANCHOR_MISSING", codes(vl.validate(doc), "P2"))
        self.marker(doc, "M6")["group"] = "G9"       # 驻守当锚点
        self.assertNotIn("CONTENT_GROUP_ANCHOR_MISSING", codes(vl.validate(doc), "P2"))

    def test_trap_requires_tier_and_design(self):
        # 2026-12-31：陷阱怪与普通怪同口径 —— 必须有 tier、必须关联 monsterDesigns
        doc = demo()
        trap = {"id": "M21", "areaId": "A2", "kind": "encounter", "role": "trap",
                "count": 1, "trigger": 8, "pos": [50, 0, 0], "ref": "E-09 尸傀", "note": ""}
        doc["birdseye"]["markers"].append(trap)
        issues = vl.validate(doc)
        self.assertIn("CONTENT_TIER_MISSING", codes(issues, "P1"))
        self.assertIn("CONTENT_MOB_REF_UNKNOWN", codes(issues, "P1"))
        trap["tier"] = "normal"
        self.assertIn("CONTENT_MOB_REF_UNKNOWN", codes(vl.validate(doc), "P1"))
        doc["monsterDesigns"].append({"name": "E-09 尸傀", "tier": "normal", "attackType": "melee"})
        self.assertEqual([], codes(vl.validate(doc), "P1"))
        # 陷阱怪仍不计入六档 BOSS 统计（BOSS 档位不报 BOSS_AREA_KIND）
        trap["tier"] = "boss"
        doc["monsterDesigns"][-1]["tier"] = "boss"
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P1"))
        self.assertNotIn("BOSS_AREA_KIND", codes(issues, "P2"))

    def test_trap_trigger_missing_is_p2_and_bad_is_p1(self):
        doc = demo()
        doc["monsterDesigns"].append({"name": "E-09 尸傀", "tier": "normal", "attackType": "melee"})
        doc["birdseye"]["markers"].append(
            {"id": "M21", "areaId": "A2", "kind": "encounter", "role": "trap", "tier": "normal",
             "count": 1, "pos": [50, 0, 0], "ref": "E-09 尸傀", "note": ""})
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P1"))
        self.assertIn("CONTENT_TRIGGER_MISSING", codes(issues, "P2"))
        doc["birdseye"]["markers"][-1]["trigger"] = 0
        self.assertIn("CONTENT_TRIGGER_BAD", codes(vl.validate(doc), "P1"))

    def test_role_mix_is_p2(self):
        doc = demo()
        self.marker(doc, "M5")["role"] = "ambush"
        self.marker(doc, "M6")["role"] = "ambush"
        del self.marker(doc, "M5")["path"]
        doc["birdseye"]["markers"].append(
            {"id": "M20", "areaId": "A2", "kind": "encounter", "tier": "normal", "role": "guard",
             "pos": [46, 4, 0], "ref": "E-01 Grunt", "note": ""})
        self.assertIn("CONTENT_ROLE_MIX", codes(vl.validate(doc), "P2"))

    def test_role_on_other_kind_is_p2(self):
        doc = demo()
        self.marker(doc, "M1")["role"] = "guard"
        self.assertIn("CONTENT_ROLE_UNUSED", codes(vl.validate(doc), "P2"))

    def test_boss_tiers_and_weak_are_accepted(self):
        doc = demo()
        for idx, tier in enumerate(("core_boss", "boss", "elite", "weak"), start=20):
            doc["birdseye"]["markers"].append(
                {"id": f"M{idx}", "areaId": "A4", "kind": "encounter", "tier": tier, "role": "guard",
                 "count": 1, "pos": [88, 0, 4], "ref": f"{tier} 测试怪", "note": ""})
        issues = vl.validate(doc)
        self.assertNotIn("CONTENT_TIER_UNKNOWN", codes(issues, "P1"))
        self.assertEqual([], codes(issues, "P0"))

    def test_mob_name_missing_is_p1(self):
        doc = demo()
        del self.marker(doc, "M6")["ref"]
        self.assertIn("CONTENT_MOB_NAME_MISSING", codes(vl.validate(doc), "P1"))

    def test_core_boss_multi_is_p2_review(self):
        doc = demo()
        doc["birdseye"]["markers"].append(
            {"id": "M13", "areaId": "A4", "kind": "encounter", "tier": "core_boss", "role": "guard",
             "count": 1, "pos": [90, 0, 4], "ref": "核心BOSS 甲", "note": ""})
        doc["birdseye"]["markers"].append(
            {"id": "M14", "areaId": "A4", "kind": "encounter", "tier": "core_boss", "role": "guard",
             "count": 1, "pos": [94, 0, 4], "ref": "核心BOSS 乙", "note": ""})
        issues = vl.validate(doc)
        self.assertIn("BOSS_COUNT_REVIEW", codes(issues, "P2"))
        self.assertNotIn("BOSS_AREA_KIND", codes(issues, "P2"))  # A4 是 climax，不应误报
        self.assertNotIn("BOSS_MULTI", codes(issues, "P1"))      # 数量由用户定，不再硬卡

    def test_normal_boss_multi_is_allowed(self):
        doc = demo()
        for idx in (13, 14):
            doc["monsterDesigns"].append({"name": f"普通BOSS {idx}", "tier": "boss",
                                          "attackType": "melee"})
            doc["birdseye"]["markers"].append(
                {"id": f"M{idx}", "areaId": "A4", "kind": "encounter", "tier": "boss", "role": "guard",
                 "count": 1, "pos": [90 + idx, 0, 4], "ref": f"普通BOSS {idx}", "note": "",
                 "encounterId": "E1", "wave": 1})
        issues = vl.validate(doc)
        self.assertNotIn("BOSS_COUNT_REVIEW", codes(issues, "P2"))
        self.assertEqual([], codes(issues, "P1"))

    def test_boss_in_non_climax_is_p2(self):
        doc = demo()
        doc["birdseye"]["markers"].append(
            {"id": "M13", "areaId": "A1", "kind": "encounter", "tier": "core_boss", "role": "guard",
             "count": 1, "pos": [5, 0, 0], "ref": "核心BOSS", "note": ""})
        self.assertIn("BOSS_AREA_KIND", codes(vl.validate(doc), "P2"))


    def test_missing_encounter_is_p2(self):
        doc = demo()
        doc["birdseye"]["markers"] = [m for m in doc["birdseye"]["markers"]
                                      if m["kind"] != "encounter"]
        self.assertIn("CONTENT_ENCOUNTER_MISSING", codes(vl.validate(doc), "P2"))

    def test_tier_or_count_on_other_kind_is_p2(self):
        doc = demo()
        spawn = self.marker(doc, "M1")
        spawn["tier"] = "normal"
        spawn["count"] = 2
        p2 = codes(vl.validate(doc), "P2")
        self.assertIn("CONTENT_TIER_UNUSED", p2)
        self.assertIn("CONTENT_COUNT_UNUSED", p2)

    def test_key_flow_without_key_collectible_is_p2(self):
        locks = ROOT / "tests" / "fixtures" / "K01_Level.json"
        with open(locks, "r", encoding="utf-8-sig") as fh:
            doc = json.load(fh)
        issues = vl.validate(doc)
        self.assertIn("KEY_COLLECT_MISSING", codes(issues, "P2"))
        self.assertEqual([], codes(issues, "P0"))
        self.assertEqual([], codes(issues, "P1"))

    def test_key_collectible_without_flow_key_is_p2(self):
        doc = demo()
        doc["birdseye"]["markers"].append(
            {"id": "M13", "areaId": "A2", "kind": "collect", "tier": "key", "count": 1,
             "pos": [40, 0, 0], "ref": "钥匙 A", "note": ""})
        self.assertIn("KEY_COLLECT_UNUSED", codes(vl.validate(doc), "P2"))


@unittest.skip("遭遇战已于 2026-12-28 取消；对应旧规则码/对象不再校验")
class EncounterObjectTest(unittest.TestCase):
    """TASK-044：顶层 encounters[] 与落点新字段（§6.1 / §6.2 / §6.4 的 16 条规则码）。"""

    def marker(self, doc, mid):
        return next(m for m in doc["birdseye"]["markers"] if m["id"] == mid)

    def enc(self, **over):
        base = {"id": "E1", "name": "", "areaId": "A2",
                "triggerBox": {"center": [44, 0, 0], "size": [6, 6, 3]},
                "waveCount": 2, "note": ""}
        base.update(over)
        return base

    def doc_with(self, encounters, marker_over=None):
        doc = demo()
        doc["encounters"] = encounters
        for mid, fields in (marker_over or {}).items():
            self.marker(doc, mid).update(fields)
        return doc

    def test_demo_encounter_is_clean(self):
        self.assertEqual([], [it.as_dict() for it in vl.validate(demo())])

    def test_id_dup_is_p0(self):
        doc = self.doc_with([self.enc(), self.enc(areaId="A3")])
        self.assertIn("ENCOUNTER_ID_DUP", codes(vl.validate(doc), "P0"))

    def test_area_unknown_is_p0(self):
        doc = self.doc_with([self.enc(areaId="A99")])
        self.assertIn("ENCOUNTER_AREA_UNKNOWN", codes(vl.validate(doc), "P0"))
        doc = self.doc_with([self.enc(areaId="")])
        self.assertNotIn("ENCOUNTER_AREA_UNKNOWN", codes(vl.validate(doc), "P0"), "空区域合法")

    def test_trigger_box_bad(self):
        cases = (None, {"center": [0, 0], "size": [6, 6, 3]},
                 {"center": [0, 0, 0], "size": [6, 0, 3]})
        for box in cases:
            doc = self.doc_with([self.enc(triggerBox=box)])
            self.assertIn("ENCOUNTER_TRIGGER_BOX_BAD", codes(vl.validate(doc), "P1"), repr(box))

    def test_radii(self):
        doc = self.doc_with([self.enc(alertRadius=0)])
        self.assertIn("ENCOUNTER_ALERT_BAD", codes(vl.validate(doc), "P1"))
        doc = self.doc_with([self.enc(leashRadius=-1)])
        self.assertIn("ENCOUNTER_LEASH_BAD", codes(vl.validate(doc), "P1"))
        doc = self.doc_with([self.enc(alertRadius=12, leashRadius=8)])
        self.assertIn("ENCOUNTER_LEASH_LT_ALERT", codes(vl.validate(doc), "P2"))
        doc = self.doc_with([self.enc(alertRadius=8, leashRadius=20)])
        self.assertNotIn("ENCOUNTER_LEASH_LT_ALERT", codes(vl.validate(doc), "P2"))

    def test_clear_condition_unknown(self):
        doc = self.doc_with([self.enc(clearCondition="kill_all")])
        self.assertIn("ENCOUNTER_CLEAR_UNKNOWN", codes(vl.validate(doc), "P1"))
        for ok in ("none", "all_dead", "waves_done"):
            doc = self.doc_with([self.enc(clearCondition=ok)])
            self.assertNotIn("ENCOUNTER_CLEAR_UNKNOWN", codes(vl.validate(doc), "P1"), ok)


    def test_wave_count_bad(self):
        for wc in (0, 1.5, "2"):
            doc = self.doc_with([self.enc(waveCount=wc)])
            self.assertIn("ENCOUNTER_WAVE_COUNT_BAD", codes(vl.validate(doc), "P1"), repr(wc))

    def test_wave_empty_is_p2(self):
        doc = self.doc_with([self.enc(waveCount=3)])
        self.assertIn("ENCOUNTER_WAVE_EMPTY", codes(vl.validate(doc), "P2"))
        doc = self.doc_with([self.enc(waveCount=2)], {"M6": {"wave": None}})
        self.marker(doc, "M6").pop("wave", None)
        self.assertIn("ENCOUNTER_WAVE_EMPTY", codes(vl.validate(doc), "P2"))

    def test_marker_without_encounter_id_is_p1(self):
        doc = demo()
        self.marker(doc, "M5").pop("encounterId", None)
        self.assertIn("CONTENT_ENCOUNTER_ID_MISSING", codes(vl.validate(doc), "P1"))

    def test_old_format_only_gains_the_migration_hint(self):
        """老关卡（没有 encounters[]）只在落点上多一条迁移提示，其余规则一字不变。"""
        doc = demo()
        doc.pop("encounters")
        for mid in ("M5", "M6"):
            self.marker(doc, mid).pop("encounterId", None)
            self.marker(doc, mid).pop("wave", None)
        issues = vl.validate(doc)
        self.assertEqual(["CONTENT_ENCOUNTER_ID_MISSING"] * 2, sorted(codes(issues, "P1")))
        self.assertEqual([], codes(issues, "P0"))
        self.assertEqual([], codes(issues, "P2"))

    def test_encounter_id_unknown_is_p1(self):
        doc = self.doc_with([self.enc()], {"M5": {"encounterId": "E9"}})
        self.assertIn("CONTENT_ENCOUNTER_ID_UNKNOWN", codes(vl.validate(doc), "P1"))

    def test_wave_bad(self):
        doc = self.doc_with([self.enc()], {"M5": {"wave": 0}})
        self.assertIn("CONTENT_WAVE_BAD", codes(vl.validate(doc), "P1"))
        doc = self.doc_with([self.enc()], {"M5": {"wave": 1.5}})
        self.assertIn("CONTENT_WAVE_BAD", codes(vl.validate(doc), "P1"))
        doc = self.doc_with([self.enc()], {"M5": {"wave": 3}})      # waveCount = 2
        self.assertIn("CONTENT_WAVE_BAD", codes(vl.validate(doc), "P1"))

    def test_size_bad(self):
        for size in ([1, 1], [1, 0, 1], "big"):
            doc = self.doc_with([self.enc()], {"M5": {"size": size}})
            self.assertIn("CONTENT_SIZE_BAD", codes(vl.validate(doc), "P1"), repr(size))
        doc = self.doc_with([self.enc()], {"M5": {"size": [1.4, 1.4, 2.2]}})
        self.assertNotIn("CONTENT_SIZE_BAD", codes(vl.validate(doc), "P1"))

    def test_facing_rules(self):
        doc = self.doc_with([self.enc()], {"M5": {"facing": "北"}})
        self.assertIn("CONTENT_FACING_BAD", codes(vl.validate(doc), "P2"))
        doc = self.doc_with([self.enc()], {"M5": {"facing": 90}})
        self.assertNotIn("CONTENT_FACING_BAD", codes(vl.validate(doc), "P2"))
        # 出生点 / 存档点的朝向也给画朝向箭头用（0 = +X，逆时针为正）
        for mid, kind in (("M1", "spawn"), ("M2", "checkpoint")):
            doc = demo()
            self.assertEqual(self.marker(doc, mid)["kind"], kind)
            self.marker(doc, mid)["facing"] = 90
            p2 = codes(vl.validate(doc), "P2")
            self.assertNotIn("CONTENT_FACING_BAD", p2)
            self.assertNotIn("CONTENT_FACING_UNUSED", p2)
            self.marker(doc, mid)["facing"] = "北"
            self.assertIn("CONTENT_FACING_BAD", codes(vl.validate(doc), "P2"))
        # 复活点（respawn）与出生点 / 存档点并列：顶层 facing 同样合法、坏值同样报 P2
        doc = demo()
        self.marker(doc, "M2")["kind"] = "respawn"
        self.marker(doc, "M2")["facing"] = 90
        p2 = codes(vl.validate(doc), "P2")
        self.assertNotIn("CONTENT_FACING_BAD", p2)
        self.assertNotIn("CONTENT_FACING_UNUSED", p2)
        self.marker(doc, "M2")["facing"] = "北"
        self.assertIn("CONTENT_FACING_BAD", codes(vl.validate(doc), "P2"))
        # 其它标记不认顶层 facing（NPC 用 attrs.npc_facing）
        doc = demo()
        self.marker(doc, "M3")["facing"] = 90      # M3 是 collect，不支持 facing
        self.assertIn("CONTENT_FACING_UNUSED", codes(vl.validate(doc), "P2"))

    def test_new_fields_are_encounter_only(self):
        doc = demo()
        self.marker(doc, "M1").update({"size": [1, 1, 1], "wave": 1, "encounterId": "E1"})
        p2 = codes(vl.validate(doc), "P2")
        self.assertIn("CONTENT_SIZE_UNUSED", p2)
        self.assertIn("CONTENT_WAVE_UNUSED", p2)
        self.assertIn("CONTENT_ENCOUNTER_ID_UNUSED", p2)


class PlanViewTest(unittest.TestCase):
    """阶段 6/10/12：多层 floors / 网状路线 routeNodes+routeEdges / 剖面 sections 的数据规则。"""

    def node(self, doc, nid):
        return next(n for n in doc["routeNodes"] if n["id"] == nid)

    def edge(self, doc, eid):
        return next(e for e in doc["routeEdges"] if e["id"] == eid)

    @staticmethod
    def graph_doc():
        doc = demo()
        doc["routeNodes"] = [
            {"id": "N1", "kind": "main", "name": "主路 1", "pos": [0, 0],
             "start": True, "end": False, "emotion": [{"label": "紧张"}]},
            {"id": "N2", "kind": "main", "name": "主路 2", "pos": [10, 0],
             "start": False, "end": True, "emotion": [{"label": "放松"}]},
            {"id": "N3", "kind": "secondary", "name": "支线 1", "pos": [10, 5],
             "start": False, "end": False, "emotion": []},
        ]
        doc["routeEdges"] = [
            {"id": "E1", "a": "N1", "b": "N2", "oneWay": False},
            {"id": "E2", "a": "N2", "b": "N3", "oneWay": False},
        ]
        return doc

    def test_demo_routes_are_clean(self):
        doc = demo()
        self.assertEqual(["N1", "N2", "N3", "N4", "N5"], [n["id"] for n in doc["routeNodes"]])
        self.assertEqual([], [it.as_dict() for it in vl.validate(doc)])

    def test_missing_or_empty_routes_is_p1_empty(self):
        doc = demo()
        del doc["routeNodes"]
        del doc["routeEdges"]
        p1 = codes(vl.validate(doc), "P1")
        self.assertIn("ROUTE_EMPTY", p1)
        self.assertIn("ROUTE_EMOTION_GATE", p1)
        doc = demo()
        doc["routeNodes"] = []
        doc["routeEdges"] = []
        self.assertIn("ROUTE_EMPTY", codes(vl.validate(doc), "P1"))

    def test_route_nodes_and_edges_bad_shape(self):
        doc = demo()
        doc["routeNodes"] = "x"
        self.assertIn("ROUTE_NODES_BAD", codes(vl.validate(doc), "P0"))
        doc = demo()
        doc["routeEdges"] = "x"
        self.assertIn("ROUTE_EDGES_BAD", codes(vl.validate(doc), "P0"))

    def test_node_shape_codes(self):
        doc = self.graph_doc()
        doc["routeNodes"] = [
            {"id": "N1", "kind": "main", "pos": [0, 0],
             "start": True, "end": True, "emotion": [{"label": "紧张"}, {"label": "放松"}]},
            {"id": "N1", "kind": "nope", "pos": [0], "start": "yes", "end": 1, "z": "x",
             "emotion": [{"label": ""}, {"label": "紧张", "value": 2}]},
            {"kind": "main", "pos": [1, 1], "emotion": "x"},
        ]
        doc["routeEdges"] = [{"id": "E1", "a": "N1", "b": "N1", "oneWay": "x"}]
        issues = vl.validate(doc)
        p0 = codes(issues, "P0")
        p1 = codes(issues, "P1")
        for code in ("ROUTE_NODE_NO_ID", "ROUTE_NODE_DUP_ID",
                     "ROUTE_NODE_BAD_POS", "ROUTE_EDGE_SELF"):
            self.assertIn(code, p0)
        for code in ("ROUTE_NODE_KIND_UNKNOWN", "ROUTE_NODE_BAD_Z",
                     "ROUTE_NODE_BAD_FLAG", "ROUTE_NODE_EMOTION_BAD",
                     "ROUTE_NODE_EMOTION_VALUE", "ROUTE_EDGE_BAD_FLAG"):
            self.assertIn(code, p1)
        self.assertEqual(2, p1.count("ROUTE_NODE_BAD_FLAG"))

    def test_edge_shape_codes(self):
        doc = self.graph_doc()
        doc["routeEdges"].append({"id": "E1", "a": "N2", "b": "N3", "oneWay": False})
        self.assertIn("ROUTE_EDGE_DUP_ID", codes(vl.validate(doc), "P0"))
        doc = self.graph_doc()
        doc["routeEdges"].append({"a": "N2", "b": "N3", "oneWay": False})
        self.assertIn("ROUTE_EDGE_NO_ID", codes(vl.validate(doc), "P0"))
        doc = self.graph_doc()
        doc["routeEdges"][1]["b"] = "N9"
        self.assertIn("ROUTE_EDGE_ENDPOINT_UNKNOWN", codes(vl.validate(doc), "P0"))
        doc = self.graph_doc()
        doc["routeEdges"][1].update({"a": "N2", "b": "N2"})
        self.assertIn("ROUTE_EDGE_SELF", codes(vl.validate(doc), "P0"))
        doc = self.graph_doc()
        doc["routeEdges"][1]["oneWay"] = "yes"
        self.assertIn("ROUTE_EDGE_BAD_FLAG", codes(vl.validate(doc), "P1"))
        doc = self.graph_doc()
        doc["routeEdges"][1].update({"a": "N2", "b": "N1"})
        self.assertIn("ROUTE_EDGE_DUP", codes(vl.validate(doc), "P1"))

    def test_gate_requires_start_and_end(self):
        doc = self.graph_doc()
        self.node(doc, "N1")["start"] = False
        self.assertIn("ROUTE_NO_START", codes(vl.validate(doc), "P1"))
        doc = self.graph_doc()
        self.node(doc, "N2")["end"] = False
        self.assertIn("ROUTE_NO_END", codes(vl.validate(doc), "P1"))

    def test_gate_isolated_node(self):
        doc = self.graph_doc()
        doc["routeNodes"].append({"id": "N4", "kind": "capillary", "name": "孤立", "pos": [20, 20],
                                  "start": False, "end": False, "emotion": []})
        issues = vl.validate(doc)
        self.assertIn("ROUTE_NODE_ISOLATED", codes(issues, "P1"))
        isolated = [it for it in issues if it.code == "ROUTE_NODE_ISOLATED"]
        self.assertEqual(["N4"], [it.ref_id for it in isolated])

    def test_gate_directed_edges_block_and_orphan(self):
        doc = self.graph_doc()
        self.node(doc, "N2")["end"] = False
        self.node(doc, "N3")["end"] = True
        # N3 -> N2 单向：N1 走不到终点 N3，N3 也没有起点能走到
        self.edge(doc, "E2").update({"a": "N3", "b": "N2", "oneWay": True})
        p1 = codes(vl.validate(doc), "P1")
        self.assertIn("ROUTE_START_BLOCKED", p1)
        self.assertIn("ROUTE_END_ORPHAN", p1)

    def test_gate_two_way_edges_walk_both_ways(self):
        doc = self.graph_doc()
        self.edge(doc, "E2").update({"a": "N2", "b": "N3", "oneWay": False})
        self.assertNotIn("ROUTE_START_BLOCKED", codes(vl.validate(doc), "P1"))

    def test_emotion_gate_requires_tense_and_relax(self):
        doc = self.graph_doc()
        self.node(doc, "N1")["emotion"] = [{"label": "好奇"}]
        self.node(doc, "N2")["emotion"] = [{"label": "放松"}]
        self.assertIn("ROUTE_EMOTION_GATE", codes(vl.validate(doc), "P1"))
        self.node(doc, "N1")["emotion"] = [{"label": "压迫"}]
        self.assertNotIn("ROUTE_EMOTION_GATE", codes(vl.validate(doc), "P1"))
        self.node(doc, "N1")["emotion"] = [{"label": "紧张"}]
        self.assertNotIn("ROUTE_EMOTION_GATE", codes(vl.validate(doc), "P1"))

    def test_node_kind_combinations_are_unrestricted(self):
        doc = self.graph_doc()
        self.node(doc, "N1")["kind"] = "main"
        self.node(doc, "N2")["kind"] = "capillary"
        self.node(doc, "N3")["kind"] = "special"
        self.assertEqual([], codes(vl.validate(doc), "P1"))

    def test_route_and_flow_are_independent(self):
        # 删掉 ROUTE_FLOW_MISMATCH：路线节点与流程图主线无关，不再报一致性错误
        doc = self.graph_doc()
        self.node(doc, "N2")["pos"] = [30, 0]
        p1 = codes(vl.validate(doc), "P1")
        self.assertNotIn("ROUTE_FLOW_MISMATCH", p1)
        self.assertEqual([], p1)

    def test_legacy_route_migrates_to_graph(self):
        import level_migrate as lm

        doc = legacy()
        before = json.dumps(doc, ensure_ascii=False)
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P0"))
        p1 = codes(issues, "P1")
        self.assertIn("ROUTE_NO_START", p1)
        self.assertIn("ROUTE_NO_END", p1)
        self.assertIn("ROUTE_EMOTION_GATE", p1)
        # 校验不改调用方的原始数据（老文件直到用户保存才写新结构）
        self.assertEqual(before, json.dumps(doc, ensure_ascii=False))
        converted = json.loads(json.dumps(doc))
        self.assertTrue(lm.migrate_routes_to_graph(converted))
        self.assertNotIn("routes", converted)
        self.assertEqual([[10.0, 0.0], [30.0, 0.0]],
                         [row["pos"] for row in converted["routeNodes"]])
        self.assertEqual(["N1", "N2"], [row["id"] for row in converted["routeNodes"]])
        self.assertEqual(["main", "main"], [row["kind"] for row in converted["routeNodes"]])
        self.assertEqual([False, False], [row["start"] for row in converted["routeNodes"]])
        self.assertEqual([False, False], [row["end"] for row in converted["routeNodes"]])
        self.assertEqual([{"label": "紧张"}], converted["routeNodes"][1]["emotion"])
        self.assertEqual([{"id": "E1", "a": "N1", "b": "N2", "oneWay": False}],
                         converted["routeEdges"])
        guide = converted["guides"][0]
        self.assertEqual("N2", guide["nodeId"])
        self.assertNotIn("routeId", guide)
        self.assertNotIn("at", guide)
        self.assertEqual("valid", guide["verdict"])

    def test_legacy_special_route_migrates_too(self):
        import level_migrate as lm

        doc = legacy()
        doc["routes"] = [{"id": "R-door", "kind": "special", "name": "隐藏门",
                          "areas": ["A1", "A2"],
                          "emotion": [{"at": "A2", "label": "紧张", "value": 5}]}]
        converted = json.loads(json.dumps(doc))
        self.assertTrue(lm.migrate_routes_to_graph(converted))
        self.assertEqual(["special", "special"],
                         [row["kind"] for row in converted["routeNodes"]])
        self.assertEqual([{"label": "紧张"}], converted["routeNodes"][1]["emotion"])
        self.assertNotIn("value", converted["routeNodes"][1]["emotion"][0])

    def test_legacy_areas_skip_unknown_and_blank(self):
        import level_migrate as lm

        doc = legacy()
        doc["routes"][0]["areas"] = ["", "A9", "A1", "A2"]
        issues = vl.validate(doc)
        self.assertEqual([], codes(issues, "P0"))
        converted = json.loads(json.dumps(doc))
        self.assertTrue(lm.migrate_routes_to_graph(converted))
        self.assertEqual([[10.0, 0.0], [30.0, 0.0]],
                         [row["pos"] for row in converted["routeNodes"]])

    def test_legacy_multiple_routes_ids_names_and_guide_unbind(self):
        import level_migrate as lm

        doc = {
            "routes": [
                {"id": "R1", "kind": "main", "name": "主路",
                 "points": [[0, 0], [4, 0], [8, 0]],
                 "emotion": [{"at": 1, "label": "紧张"}, {"at": 9, "label": "越界"}]},
                {"id": "R2", "kind": "special", "name": "", "points": [[0, 4], [4, 4]]},
            ],
            "guides": [
                {"id": "G1", "verdict": "valid", "routeId": "R1", "at": 1},
                {"id": "G2", "verdict": "valid", "routeId": "R2", "at": 0},
                {"id": "G3", "verdict": "valid", "routeId": "R9", "at": 0},
            ],
        }
        self.assertTrue(lm.migrate_routes_to_graph(doc))
        self.assertNotIn("routes", doc)
        self.assertEqual(
            [["N1", "main", "主路 1", [0, 0]], ["N2", "main", "主路 2", [4, 0]],
             ["N3", "main", "主路 3", [8, 0]], ["N4", "special", "节点 4", [0, 4]],
             ["N5", "special", "节点 5", [4, 4]]],
            [[row["id"], row["kind"], row["name"], row["pos"]] for row in doc["routeNodes"]])
        self.assertEqual(
            [["E1", "N1", "N2", False], ["E2", "N2", "N3", False], ["E3", "N4", "N5", False]],
            [[row["id"], row["a"], row["b"], row["oneWay"]] for row in doc["routeEdges"]])
        self.assertEqual([{"label": "紧张"}], doc["routeNodes"][1]["emotion"])
        self.assertEqual([], doc["routeNodes"][0]["emotion"])
        self.assertEqual([
            ["G1", "N2", False, False, "valid"],
            ["G2", "N4", False, False, "valid"],
            ["G3", "", False, False, "pending"],
        ], [[row["id"], row.get("nodeId", ""), "routeId" in row, "at" in row, row["verdict"]]
            for row in doc["guides"]])

    def test_migration_existing_graph_strips_routes_and_unbinds_guides(self):
        import level_migrate as lm

        doc = {
            "routeNodes": [{"id": "N1", "kind": "main", "name": "节点 1", "pos": [0, 0],
                            "start": False, "end": False, "emotion": []}],
            "routeEdges": [],
            "routes": [{"id": "R1", "kind": "main", "points": [[0, 0]]}],
            "guides": [{"id": "G1", "verdict": "valid", "routeId": "R1", "at": 0}],
        }
        self.assertTrue(lm.migrate_routes_to_graph(doc))
        self.assertNotIn("routes", doc)
        self.assertEqual(1, len(doc["routeNodes"]))
        self.assertNotIn("routeId", doc["guides"][0])
        self.assertNotIn("at", doc["guides"][0])
        self.assertEqual("pending", doc["guides"][0]["verdict"])
        self.assertFalse(lm.migrate_routes_to_graph({"routeNodes": [], "routeEdges": []}))
        self.assertFalse(lm.migrate_routes_to_graph({}))

    def test_legacy_guide_binding_migrates_through_validate_copy(self):
        doc = legacy()
        normalized = vl.normalize(doc)
        guide = normalized["guides"][0]
        self.assertEqual("N2", guide["nodeId"])
        self.assertNotIn("routeId", guide)
        self.assertNotIn("at", guide)
        self.assertIn("children", guide)
        self.assertNotIn("links", guide)
        self.assertFalse([code for code in codes(vl.validate(doc)) if code.startswith("GUIDE_ROUTE")])

    def test_floor_z_out_of_area_and_dup(self):
        doc = demo()
        doc["areas"][1]["floors"] = [{"z": 0}, {"z": 0}, {"z": 99}]
        p1 = codes(vl.validate(doc), "P1")
        self.assertIn("FLOOR_Z_DUP", p1)
        self.assertIn("FLOOR_Z_BAD", p1)

    def test_multi_floor_needs_vertical_link(self):
        doc = demo()
        doc["areas"][1]["floors"] = [{"z": 0}, {"z": 5}]
        p1 = codes(vl.validate(doc), "P1")
        self.assertIn("FLOOR_CONNECTION_MISSING", p1)

    def test_multi_floor_without_section_is_allowed(self):
        """B3（2026-12-20）：多层区不再强制要剖面（sections 可选）。"""
        doc = demo()
        doc["areas"][1]["floors"] = [{"z": 0}, {"z": 5}]
        self.assertNotIn("SECTION_MISSING", codes(vl.validate(doc), "P2"))

    def test_section_area_unknown_and_out_of_area(self):
        doc = demo()
        doc["sections"] = [
            {"id": "S1", "areaId": "A9", "axis": "x", "at": 10},
            {"id": "S2", "areaId": "A2", "axis": "x", "at": 900},
        ]
        p1 = codes(vl.validate(doc), "P1")
        self.assertIn("SECTION_AREA_UNKNOWN", p1)
        self.assertIn("SECTION_OUT_OF_AREA", p1)

    def test_section_ok(self):
        doc = demo()
        doc["areas"][1]["floors"] = [{"z": 0}, {"z": 5}]
        doc["sections"] = [{"id": "S1", "areaId": "A2", "axis": "x", "at": 40}]
        issues = vl.validate(doc)
        self.assertNotIn("SECTION_OUT_OF_AREA", codes(issues, "P1"))
        self.assertNotIn("SECTION_MISSING", codes(issues, "P2"))


class CliTest(unittest.TestCase):
    def _run(self, doc, strict=False):
        tmp = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8")
        try:
            json.dump(doc, tmp, ensure_ascii=False)
            tmp.close()
            buffer = io.StringIO()
            with redirect_stdout(buffer):
                code = vl.main([tmp.name] + (["--strict"] if strict else []))
            return code, buffer.getvalue()
        finally:
            Path(tmp.name).unlink(missing_ok=True)

    def test_exit_code_clean(self):
        code, out = self._run(demo())
        self.assertEqual(0, code)
        self.assertIn("P0 0", out)

    def test_exit_code_p0(self):
        doc = demo()
        doc["schema"] = "nope"
        code, _ = self._run(doc)
        self.assertEqual(1, code)

    def test_strict_fails_on_p1(self):
        doc = copy.deepcopy(demo())
        beat = next(n for n in doc["flow"]["nodes"] if not n.get("role"))
        beat["seconds"] = -1
        code, _ = self._run(doc, strict=True)
        self.assertEqual(1, code)


class NoAreaLevelTest(unittest.TestCase):
    """无区域关卡（areas 缺失 / 空、areaId 空）是合法数据；非空未知仍照旧报错。"""

    def test_n01_fixture_is_clean(self):
        issues = vl.validate(n01())
        self.assertEqual([], [it.as_dict() for it in issues])

    def test_missing_areas_key_is_legal(self):
        doc = blank_area_refs(demo())
        del doc["areas"]
        issues = vl.validate(doc)
        self.assertNotIn("NO_AREAS", codes(issues))
        for code in AREA_REF_CODES:
            self.assertNotIn(code, codes(issues), code)

    def test_blank_shape_area_is_exempt(self):
        for blank in ("", "   ", None, "missing"):
            doc = demo()
            shape = find_shape(doc, "wall")
            if blank == "missing":
                shape.pop("areaId", None)
            else:
                shape["areaId"] = blank
            self.assertNotIn("MISSING_AREA", codes(vl.validate(doc), "P0"), repr(blank))

    def test_blank_flow_node_area_is_exempt(self):
        for blank in ("", None, "missing"):
            doc = demo()
            if blank == "missing":
                doc["flow"]["nodes"][0].pop("areaId", None)
            else:
                doc["flow"]["nodes"][0]["areaId"] = blank
            self.assertNotIn("MISSING_AREA", codes(vl.validate(doc), "P0"), repr(blank))

    def test_blank_marker_area_is_exempt(self):
        for blank in ("", None, "missing"):
            doc = demo()
            marker = next(m for m in doc["birdseye"]["markers"] if m["id"] == "M1")
            if blank == "missing":
                marker.pop("areaId", None)
            else:
                marker["areaId"] = blank
            issues = vl.validate(doc)
            self.assertNotIn("MISSING_AREA", codes(issues, "P0"), repr(blank))
            self.assertNotIn("MARKER_OUT_OF_AREA", codes(issues, "P0"), repr(blank))

    def test_blank_terrain_region_area_is_exempt(self):
        doc = demo()
        doc["terrain"]["regions"][0]["areaId"] = ""
        self.assertNotIn("MISSING_AREA", codes(vl.validate(doc), "P0"))

    def test_blank_tool_area_is_exempt(self):
        doc = demo()
        doc["birdseye"]["tools"] = [{
            "id": "T1", "type": "wall", "areaId": "",
            "line": [0, 0, 10, 0], "axis": "x", "thickness": 0.3, "height": 3,
        }]
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc), "P1"))
        doc["birdseye"]["tools"][0].pop("areaId")
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc), "P1"))

    def test_blank_scene_member_is_exempt(self):
        doc = demo()
        doc["scenes"] = [{"id": "S1", "name": "甲", "areas": ["", "A1"]}]
        self.assertNotIn("SCENE_AREA_UNKNOWN", codes(vl.validate(doc), "P1"))

    def test_blank_section_area_is_exempt(self):
        for blank in ("", None):
            doc = demo()
            doc["sections"] = [{"id": "S1", "areaId": blank, "axis": "x", "at": 10}]
            self.assertNotIn("SECTION_AREA_UNKNOWN", codes(vl.validate(doc), "P1"), repr(blank))

    def test_empty_areas_skip_area_topology(self):
        doc = blank_area_refs(demo())
        del doc["areas"]
        doc["topology"].pop("nodeLevel", None)      # 缺省按 area 级
        doc["topology"]["exits"] = []
        issues = vl.validate(doc)
        for code in ("TOPOLOGY_BAD_LINK", "TOPOLOGY_BAD_EXIT", "TOPOLOGY_DISCONNECTED"):
            self.assertNotIn(code, codes(issues, "P0"), code)
        self.assertNotIn("TOPOLOGY_NO_EXIT", codes(issues, "P1"))
        self.assertNotIn("TOPOLOGY_NO_START", codes(issues, "P1"))

    def test_area_level_topology_no_exit_still_reported(self):
        """有区域的关卡：exits 为空照旧 P1 TOPOLOGY_NO_EXIT（跳过只对无区域关卡生效）。"""
        doc = demo()
        doc["topology"]["exits"] = []
        self.assertIn("TOPOLOGY_NO_EXIT", codes(vl.validate(doc), "P1"))

    def test_flow_level_topology_still_checked(self):
        doc = blank_area_refs(demo())
        del doc["areas"]
        doc["topology"]["nodeLevel"] = "flow"
        self.assertIn("TOPOLOGY_BAD_LINK", codes(vl.validate(doc), "P0"))

    def test_blank_area_marker_still_validates_pos(self):
        doc = demo()
        marker = next(m for m in doc["birdseye"]["markers"] if m["id"] == "M1")
        marker["areaId"] = ""
        marker["pos"] = [90, 0]
        self.assertIn("BAD_POS", codes(vl.validate(doc), "P0"))
        marker["pos"] = ["x", 0, 0]
        self.assertIn("BAD_POS", codes(vl.validate(doc), "P0"))
        marker["pos"] = [5, 0, 0]
        issues = vl.validate(doc)
        self.assertNotIn("BAD_POS", codes(issues, "P0"))
        self.assertNotIn("MISSING_AREA", codes(issues, "P0"))

    def test_no_area_level_nonblank_unknown_still_p0(self):
        doc = blank_area_refs(demo())
        del doc["areas"]
        doc["birdseye"]["shapes"][1]["areaId"] = "A9"
        self.assertIn("MISSING_AREA", codes(vl.validate(doc), "P0"))


class TwoWayStructureTest(unittest.TestCase):
    """双向边在结构判断里算两个方向：侧房/捷径不该报假 DEAD_END（图例：不另画反向边）。"""

    @staticmethod
    def _doc(direction: str = "", kind: str = "") -> dict:
        edge = {"from": "X", "to": "Y", "route": "secondary"}
        if direction:
            edge["direction"] = direction
        if kind:
            edge["kind"] = kind
        return {
            "schema": "level-whitebox/1",
            "meta": {"levelId": "T1", "name": "two-way", "version": 1,
                     "target": {"minutesMin": 0, "minutesMax": 10}},
            "areas": [{"id": "A1", "name": "侧房", "kind": "secret",
                       "aabb": [0, 10, 0, 10, 0, 4]}],
            "flow": {
                "nodes": [
                    {"id": "S", "role": "start", "label": "开始", "areaId": "A1"},
                    {"id": "X", "label": "过道", "areaId": "A1", "seconds": 60},
                    {"id": "Y", "label": "侧房", "areaId": "A1", "seconds": 60},
                ],
                "edges": [
                    {"from": "S", "to": "X", "route": "main", "direction": "one-way"},
                    edge,
                ],
            },
        }

    def test_two_way_leaf_is_not_dead_end(self):
        issues = vl.validate(self._doc(direction="two-way"))
        self.assertNotIn("DEAD_END", codes(issues, "P2"))

    def test_one_way_leaf_is_dead_end(self):
        issues = vl.validate(self._doc(direction="one-way"))
        self.assertIn("DEAD_END", codes(issues, "P2"))

    def test_legacy_return_counts_as_two_way(self):
        issues = vl.validate(self._doc(kind="return"))
        self.assertNotIn("DEAD_END", codes(issues, "P2"))


class FlowOptionalRouteTest(unittest.TestCase):
    """TASK-026：可选节点（optional / reentrant）与地位未定（undetermined）。

    可选节点豁免 BAD_DURATION / DEAD_END / MULTI_ROOT；
    undetermined 只属于 flow.edges[].route，routeNodes[].kind 只认 main/secondary/capillary/special。
    """

    @staticmethod
    def _doc() -> dict:
        return {
            "schema": "level-whitebox/1",
            "meta": {"levelId": "T26", "name": "optional", "version": 1,
                     "target": {"minutesMin": 0, "minutesMax": 10}},
            "areas": [
                {"id": "A1", "name": "主厅", "kind": "explore", "aabb": [0, 20, 0, 20, 0, 4]},
            ],
            "flow": {
                "nodes": [
                    {"id": "N1", "role": "start", "label": "开始", "areaId": "A1"},
                    {"id": "N2", "label": "主厅", "type": "explore", "areaId": "A1",
                     "seconds": 60},
                {"id": "N9", "role": "end", "label": "结束", "areaId": "A1"},
                ],
                "edges": [
                    {"from": "N1", "to": "N2", "route": "main", "direction": "one-way"},
                    {"from": "N2", "to": "N9", "route": "main", "direction": "one-way"},
                ],
            },
            "routeNodes": [
                {"id": "R1", "kind": "main", "name": "主路 1", "pos": [5, 5],
                 "start": True, "end": False, "emotion": [{"label": "紧张"}]},
                {"id": "R2", "kind": "main", "name": "主路 2", "pos": [10, 5],
                 "start": False, "end": True, "emotion": [{"label": "放松"}]},
            ],
            "routeEdges": [{"id": "E1", "a": "R1", "b": "R2", "oneWay": False}],
        }

    def test_old_fixtures_issue_list_unchanged(self):
        """现有夹具：issue 码表与本轮改造后的基线逐条一致（新增测试时把基线记在这里）。"""
        expected = {
            "config.example.json": ["ROUTE_EMPTY", "ROUTE_EMOTION_GATE", "TOPOLOGY_MISSING"],
            "H01_Level.json": ["CAP_STEP_TOO_HIGH", "CONTENT_ENCOUNTER_MISSING", "DEAD_END",
                               "DURATION_DRIFT",
                               "SHAPE_OUT_OF_AREA", "WALK_DISCONNECTED"],
            "K01_Level.json": ["CONTENT_ENCOUNTER_MISSING", "KEY_COLLECT_MISSING", "SHARED_KEY"],
            "L01_Level.json": [],
            "L07_Level.json": ["CONTENT_ENCOUNTER_MISSING", "DURATION_MISMATCH"],
            "N01_Level.json": [],
            "标尺_Ruler.json": ["ROUTE_EMPTY", "ROUTE_EMOTION_GATE", "SCHEMA_MISMATCH",
                                "TOPOLOGY_MISSING"],
        }
        for name, codes_expected in expected.items():
            with open(ROOT / "tests" / "fixtures" / name, "r", encoding="utf-8-sig") as fh:
                doc = json.load(fh)
            issues = vl.validate(doc)
            self.assertEqual(sorted(codes_expected),
                             sorted({it.code for it in issues}), name)

    def test_optional_node_without_seconds_is_legal(self):
        doc = self._doc()
        doc["flow"]["nodes"].append(
            {"id": "N3", "label": "隐藏侧室", "type": "secret", "areaId": "A1",
             "optional": True})
        issues = vl.validate(doc)
        self.assertNotIn("BAD_DURATION", codes(issues, "P1"))
        self.assertNotIn("DEAD_END", codes(issues, "P2"))

    def test_optional_node_negative_seconds_still_reported(self):
        doc = self._doc()
        doc["flow"]["nodes"].append(
            {"id": "N3", "label": "隐藏侧室", "type": "secret", "areaId": "A1",
             "optional": True, "seconds": -5})
        self.assertIn("BAD_DURATION", codes(vl.validate(doc), "P1"))

    def test_optional_nodes_do_not_count_as_roots(self):
        doc = self._doc()
        for nid in ("N3", "N4"):
            doc["flow"]["nodes"].append(
                {"id": nid, "label": "侧支", "type": "secret", "areaId": "A1",
                 "optional": True, "seconds": 30})
        self.assertNotIn("MULTI_ROOT", codes(vl.validate(doc), "P2"))

    def test_route_flow_mismatch_is_gone(self):
        doc = self._doc()
        doc["areas"].append({"id": "A2", "name": "侧室", "kind": "secret",
                             "aabb": [20, 30, 0, 10, 0, 4]})
        doc["flow"]["nodes"].append(
            {"id": "N3", "label": "侧室", "type": "secret", "areaId": "A2",
             "optional": True, "seconds": 30})
        doc["flow"]["edges"].append(
            {"from": "N2", "to": "N3", "route": "main", "direction": "one-way"})
        self.assertNotIn("ROUTE_FLOW_MISMATCH", codes(vl.validate(doc), "P1"))

    def test_undetermined_edge_route_is_known(self):
        doc = self._doc()
        doc["areas"].append({"id": "A2", "name": "侧室", "kind": "secret",
                             "aabb": [20, 30, 0, 10, 0, 4]})
        doc["flow"]["nodes"].append(
            {"id": "N3", "label": "侧室", "type": "secret", "areaId": "A2", "seconds": 30})
        doc["flow"]["edges"].append(
            {"from": "N2", "to": "N3", "route": "undetermined", "direction": "two-way"})
        issues = vl.validate(doc)
        self.assertNotIn("ENUM_UNKNOWN", codes(issues, "P1"))
        self.assertNotIn("ROUTE_FLOW_MISMATCH", codes(issues, "P1"))

    def test_route_node_kind_rejects_undetermined(self):
        doc = self._doc()
        doc["routeNodes"][0]["kind"] = "undetermined"
        self.assertIn("ROUTE_NODE_KIND_UNKNOWN", codes(vl.validate(doc), "P1"))

    def test_optional_and_reentrant_must_be_bool(self):
        doc = self._doc()
        doc["flow"]["nodes"][1]["optional"] = "true"
        doc["flow"]["nodes"][1]["reentrant"] = 1
        found = codes(vl.validate(doc), "P1")
        self.assertIn("NODE_OPTIONAL_BAD", found)
        self.assertIn("NODE_REENTRANT_BAD", found)

    def test_boundary_node_cannot_be_optional(self):
        doc = self._doc()
        doc["flow"]["nodes"][0]["optional"] = True
        self.assertIn("OPTIONAL_BOUNDARY", codes(vl.validate(doc), "P2"))


class WbNodeResidualTest(unittest.TestCase):
    """流程节点（wbNodes）已取消：旧数据残留按未注册类型忽略；现有夹具基线。"""

    def test_old_fixtures_issue_list_unchanged(self):
        """现有夹具：issue 码表与本轮改造后的基线逐条一致（记在这里）。"""
        expected = {
            "config.example.json": ["ROUTE_EMPTY", "ROUTE_EMOTION_GATE", "TOPOLOGY_MISSING"],
            "H01_Level.json": ["CAP_STEP_TOO_HIGH", "CONTENT_ENCOUNTER_MISSING", "DEAD_END",
                               "DURATION_DRIFT",
                               "SHAPE_OUT_OF_AREA", "WALK_DISCONNECTED"],
            "K01_Level.json": ["CONTENT_ENCOUNTER_MISSING", "KEY_COLLECT_MISSING", "SHARED_KEY"],
            "L01_Level.json": [],
            "L07_Level.json": ["CONTENT_ENCOUNTER_MISSING", "DURATION_MISMATCH"],
            "N01_Level.json": [],
            "标尺_Ruler.json": ["ROUTE_EMPTY", "ROUTE_EMOTION_GATE", "SCHEMA_MISMATCH",
                                "TOPOLOGY_MISSING"],
        }
        for name, codes_expected in expected.items():
            with open(ROOT / "tests" / "fixtures" / name, "r", encoding="utf-8-sig") as fh:
                doc = json.load(fh)
            self.assertEqual(sorted(codes_expected),
                             sorted({it.code for it in vl.validate(doc)}), name)

    def test_wbnode_residual_is_ignored(self):
        base = demo()
        base_codes = sorted({it.code for it in vl.validate(base)})
        for residual in (
            [{"id": "WN-1", "name": "旧节点", "aabb": [0, 1, 0, 1, 0, 1],
              "entries": [{"id": "e-1", "kind": "boss"}]}],
            {"id": "WN1"},
            "x",
        ):
            doc = demo()
            doc["wbNodes"] = residual
            self.assertEqual(base_codes, sorted({it.code for it in vl.validate(doc)}))
        self.assertFalse([it for it in vl.validate(demo()) if it.code.startswith("WBNODE")])

    def test_view_wbnode_residual_is_ignored(self):
        doc = demo()
        doc["view"] = {"wbNode": {"opacity3d": "x", "color": "bad"}}
        found = codes(vl.validate(doc))
        self.assertNotIn("BAD_VIEW_WBNODE", found)
        self.assertNotIn("BAD_VIEW_OPACITY", found)
        self.assertNotIn("BAD_VIEW_COLOR", found)

    def test_entry_ref_residual_is_ignored(self):
        doc = demo()
        marker = {"id": "M90", "kind": "cutscene", "areaId": "A1", "pos": [15, 0, 0],
                  "attrs": {"duration": 10, "skippable": True, "entry_ref": "E404"}}
        doc["birdseye"]["markers"].append(marker)
        found = codes(vl.validate(doc))
        for code in ("SHOW_ENTRY_REF_MISSING", "SHOW_ENTRY_REF_UNKNOWN", "SHOW_ATTR_UNKNOWN"):
            self.assertNotIn(code, found)
        marker["attrs"].pop("entry_ref")
        found = codes(vl.validate(doc))
        self.assertNotIn("SHOW_ENTRY_REF_MISSING", found)

    def test_wbnode_group_member_type_is_removed(self):
        doc = demo()
        doc["birdseye"]["groups"] = [{
            "id": "G1", "name": "旧编组", "members": [{"type": "wbnode", "id": "WN1"}],
        }]
        self.assertIn("GROUP_BAD", codes(vl.validate(doc), "P1"))


if __name__ == "__main__":
    unittest.main(verbosity=2)

class UserGroupTest(unittest.TestCase):
    """用户编组（PLAN §10.3.5）：只查引用完整性，不影响几何 / 构建包。"""

    def _doc(self) -> dict:
        doc = demo()
        doc["birdseye"]["groups"] = [{
            "id": "G1",
            "name": "入口组",
            "members": [
                {"type": "shape", "id": doc["birdseye"]["shapes"][0]["id"]},
                {"type": "marker", "id": doc["birdseye"]["markers"][0]["id"]},
            ],
        }]
        return doc

    def test_valid_group_passes(self):
        issues = vl.validate(self._doc())
        self.assertNotIn("GROUP_BAD", codes(issues))
        self.assertNotIn("GROUP_MEMBER_MISSING", codes(issues))

    def test_group_id_duplicate(self):
        doc = self._doc()
        doc["birdseye"]["groups"].append({"id": "G1", "name": "重复", "members": [{"type": "shape", "id": "S2"}]})
        self.assertIn("GROUP_BAD", codes(vl.validate(doc)))

    def test_group_member_missing(self):
        doc = self._doc()
        doc["birdseye"]["groups"][0]["members"].append({"type": "shape", "id": "S404"})
        self.assertIn("GROUP_MEMBER_MISSING", codes(vl.validate(doc)))

    def test_group_member_cannot_be_in_two_groups(self):
        doc = self._doc()
        doc["birdseye"]["groups"].append({
            "id": "G2", "name": "第二组",
            "members": [{"type": "shape", "id": doc["birdseye"]["shapes"][0]["id"]}],
        })
        issues = vl.validate(doc)
        self.assertIn("GROUP_BAD", codes(issues))
        self.assertTrue(any("已经在" in it.message for it in issues if it.code == "GROUP_BAD"))

    def test_group_empty_members(self):
        doc = self._doc()
        doc["birdseye"]["groups"][0]["members"] = []
        self.assertIn("GROUP_BAD", codes(vl.validate(doc)))

    def test_no_groups_key_is_fine(self):
        doc = demo()
        doc["birdseye"].pop("groups", None)
        self.assertNotIn("GROUP_BAD", codes(vl.validate(doc)))


class ObbRollTest(unittest.TestCase):
    """obb 的第三个角 roll（2026-12-13 装饰三轴旋转）：可选、有限数，角点 / AABB 与 obb.js 同口径。"""

    def test_roll_optional_and_validated(self):
        base = {"center": [0, 0, 0], "size": [2, 2, 2], "yaw": 0, "pitch": 0}
        self.assertTrue(vl._obb_ok(dict(base)), "roll 缺字段 = 0，老数据照旧有效")
        self.assertTrue(vl._obb_ok({**base, "roll": 30}))
        self.assertFalse(vl._obb_ok({**base, "roll": "x"}))
        self.assertFalse(vl._obb_ok({**base, "roll": float("inf")}))

    def test_roll_90_swaps_y_and_z(self):
        # roll 90 绕自身 X（u）：本地 +Y 转到 +Z，本地 +Z 转到 −Y。
        obb = {"center": [0, 0, 0], "size": [2, 4, 6], "yaw": 0, "pitch": 0, "roll": 90}
        box = vl._obb_aabb(obb)
        self.assertAlmostEqual(-1.0, box[0], places=6)
        self.assertAlmostEqual(1.0, box[1], places=6)
        self.assertAlmostEqual(-3.0, box[2], places=6)
        self.assertAlmostEqual(3.0, box[3], places=6)
        self.assertAlmostEqual(-2.0, box[4], places=6)
        self.assertAlmostEqual(2.0, box[5], places=6)

    def test_roll_zero_is_identical_to_missing(self):
        base = {"center": [1, 2, 3], "size": [4, 2, 6], "yaw": 37, "pitch": 12}
        plain = vl._obb_corners(base)
        zero = vl._obb_corners({**base, "roll": 0})
        for a, b in zip(plain, zero):
            for i in range(3):
                self.assertAlmostEqual(a[i], b[i], places=9)

    def test_rolled_obb_passes_consistency_check(self):
        doc = demo()
        shape = doc["birdseye"]["shapes"][0]
        obb = {"center": [1.0, 2.0, 1.5], "size": [2.0, 1.0, 3.0], "yaw": 20, "pitch": 90, "roll": 35}
        shape["obb"] = obb
        shape["aabb"] = [round(v, 3) for v in vl._obb_aabb(obb)]
        got = codes(vl.validate(doc))
        self.assertNotIn("SHAPE_OBB_BAD", got)
        self.assertNotIn("SHAPE_OBB_AABB_MISMATCH", got)


class UnknownMarkerKindAndAttrsTest(unittest.TestCase):
    """TASK-041：未注册标记 kind 默认 P2、--strict 升回 P1（只降标记一处）；attrs 通用检查。"""

    def marker(self, doc, mid):
        for item in doc["birdseye"]["markers"]:
            if item["id"] == mid:
                return item
        raise AssertionError(f"demo 中找不到标记 {mid}")

    def test_unknown_kind_is_p2_by_default(self):
        doc = demo()
        self.marker(doc, "M5")["kind"] = "monster"
        found = [it for it in vl.validate(doc) if it.code == "ENUM_UNKNOWN"]
        self.assertEqual(["P2"], [it.level for it in found], "未注册标记 kind 默认只提示不报错")

    def test_unknown_kind_is_p1_when_strict(self):
        doc = demo()
        self.marker(doc, "M5")["kind"] = "monster"
        found = [it for it in vl.validate(doc, strict=True) if it.code == "ENUM_UNKNOWN"]
        self.assertEqual(["P1"], [it.level for it in found])

    def test_flow_enum_unknown_stays_p1(self):
        """降级只落在标记这一处：流程枚举共用 ENUM_UNKNOWN，默认仍 P1。"""
        doc = demo()
        doc["flow"]["edges"][0]["route"] = "shortcut"
        self.assertIn("ENUM_UNKNOWN", codes(vl.validate(doc), "P1"))

    def test_demo_has_no_issues(self):
        self.assertEqual([], vl.validate(demo()), "老数据零变化")

    def test_attrs_ok(self):
        doc = demo()
        self.marker(doc, "M1")["attrs"] = {"bosshp": 120, "loot": ["a", "b"], "flag": True}
        self.assertEqual([], [it for it in vl.validate(doc) if it.code.startswith("MARKER_ATTRS")])

    def test_attrs_not_object_is_p1(self):
        doc = demo()
        self.marker(doc, "M1")["attrs"] = "oops"
        self.assertIn("MARKER_ATTRS_BAD", codes(vl.validate(doc), "P1"))

    def test_attrs_uppercase_key_is_p1(self):
        doc = demo()
        self.marker(doc, "M1")["attrs"] = {"BossHp": 1}
        self.assertIn("MARKER_ATTRS_BAD", codes(vl.validate(doc), "P1"))

    def test_attrs_nested_value_is_p1(self):
        doc = demo()
        self.marker(doc, "M1")["attrs"] = {"loot": [{"id": "x"}]}
        self.assertIn("MARKER_ATTRS_BAD", codes(vl.validate(doc), "P1"))

    def test_attrs_shadowing_flat_field_is_p2(self):
        doc = demo()
        self.marker(doc, "M1")["attrs"] = {"tier": "boss"}
        self.assertIn("MARKER_ATTRS_SHADOW", codes(vl.validate(doc), "P2"))


class TriggerZoneLogicTest(unittest.TestCase):
    """TASK-051：triggerZones[] 的 LOGIC_* 规则族（断链 / 指错 / 环 / 条件 / 顺序 / 盒体）。"""

    @staticmethod
    def zone(zid="T101", **over):
        base = {
            "id": zid,
            "areaId": "A2",
            "box": {"center": [34.0, -8.0, 1.0], "size": [6.0, 6.0, 3.0]},
            "conditions": [],
            "targets": [{"ref": "", "type": "show", "order": 0}],
            "note": "",
        }
        base.update(over)
        return base

    def doc(self, zones):
        doc = demo()
        doc["encounters"] = [{"id": "E1", "areaId": "A2",
                              "triggerBox": {"center": [44, 0, 0], "size": [6, 6, 3]}}]
        doc["triggerZones"] = zones
        return doc

    def logic(self, doc, level=None):
        return [it.code for it in vl.validate(doc) if it.code.startswith("LOGIC_")
                and (level is None or it.level == level)]

    # ---- 合法样本（含扇入）：零误报 ----
    def test_legal_sample_with_fan_in_has_no_logic_issue(self):
        doc = self.doc([
            self.zone("T101", conditions=[
                {"kind": "key", "ref": "M3"},
                {"kind": "clear", "ref": "E1"},
            ], targets=[
                {"ref": "T102", "type": "zone", "order": 0},
                {"ref": "", "type": "show", "order": 1},
            ]),
            # T102 / T103 都指向 T104：两条链共用一个目标，是扇入不是环
            self.zone("T102", targets=[{"ref": "T104", "type": "zone", "order": 0}]),
            self.zone("T103", targets=[{"ref": "T104", "type": "zone", "order": 0}]),
            self.zone("T104"),
        ])
        self.assertEqual([], self.logic(doc), "合法样本不应有任何 LOGIC_* 告警")

    def test_missing_trigger_zones_is_empty_not_error(self):
        self.assertEqual([], self.logic(demo()), "没有 triggerZones 的老关卡不报 LOGIC_*")

    # ---- 反例 1：断链 ----
    def test_no_target_is_p0(self):
        self.assertIn("LOGIC_ZONE_NO_TARGET", self.logic(self.doc([self.zone(targets=[])]), "P0"))
        self.assertIn("LOGIC_ZONE_NO_TARGET", self.logic(self.doc([self.zone(targets=None)]), "P0"))

    # ---- 反例 2：指向不存在 ----
    def test_unknown_target_is_p0(self):
        doc = self.doc([self.zone(targets=[{"ref": "T999", "type": "zone", "order": 0}])])
        self.assertIn("LOGIC_TARGET_UNKNOWN", self.logic(doc, "P0"))

    # ---- 环（自环 / 双向环）；扇入不算环；条件引用不参与 ----
    def test_self_loop_is_cycle(self):
        doc = self.doc([self.zone("T101", targets=[{"ref": "T101", "type": "zone", "order": 0}])])
        found = self.logic(doc, "P0")
        self.assertIn("LOGIC_CHAIN_CYCLE", found)
        self.assertEqual(1, found.count("LOGIC_CHAIN_CYCLE"), "自环只报一次")
        cycle_msg = [it.message for it in vl.validate(doc) if it.code == "LOGIC_CHAIN_CYCLE"][0]
        self.assertIn("自环", cycle_msg)
        self.assertIn("T101", cycle_msg)

    def test_two_zone_cycle_is_reported_once(self):
        doc = self.doc([
            self.zone("T101", targets=[{"ref": "T102", "type": "zone", "order": 0}]),
            self.zone("T102", targets=[{"ref": "T101", "type": "zone", "order": 0}]),
        ])
        found = self.logic(doc, "P0")
        self.assertIn("LOGIC_CHAIN_CYCLE", found)
        self.assertEqual(1, found.count("LOGIC_CHAIN_CYCLE"), "同一个环只报一次")

    def test_fan_in_is_not_cycle(self):
        doc = self.doc([
            self.zone("T101", targets=[{"ref": "T103", "type": "zone", "order": 0}]),
            self.zone("T102", targets=[{"ref": "T103", "type": "zone", "order": 0}]),
            self.zone("T103"),
        ])
        self.assertNotIn("LOGIC_CHAIN_CYCLE", self.logic(doc))

    def test_condition_ref_does_not_join_cycle_graph(self):
        """条件引用是「读」不是「触发」：条件指向触发区自己也不构成环。"""
        doc = self.doc([self.zone("T101", conditions=[{"kind": "key", "ref": "T101"}])])
        found = self.logic(doc)
        self.assertNotIn("LOGIC_CHAIN_CYCLE", found)
        self.assertIn("LOGIC_CONDITION_UNKNOWN", found, "T101 不是标记，条件引用查不到")

    # ---- 条件不完整 ----
    def test_incomplete_condition_is_p0(self):
        self.assertIn("LOGIC_CONDITION_INCOMPLETE",
                      self.logic(self.doc([self.zone(conditions=[{"kind": "key"}])]), "P0"))
        self.assertIn("LOGIC_CONDITION_KIND_BAD",
                      self.logic(self.doc([self.zone(conditions=[{"ref": "M1"}])]), "P0"))

    def test_condition_kind_and_ref_unknown(self):
        self.assertIn("LOGIC_CONDITION_KIND_BAD",
                      self.logic(self.doc([self.zone(conditions=[
                          {"kind": "flag", "ref": "M1"}])]), "P0"))
        self.assertIn("LOGIC_CONDITION_UNKNOWN",
                      self.logic(self.doc([self.zone(conditions=[
                          {"kind": "key", "ref": "K999"}])]), "P0"))
        # 旧 clear 条件在 normalize 时随遭遇战迁移一起清掉，不再产生告警。
        self.assertEqual([], self.logic(self.doc([self.zone(conditions=[
            {"kind": "clear", "ref": "E999"}])]), "P0"))

    def test_removed_condition_kinds_are_rejected(self):
        self.assertIn("LOGIC_CONDITION_KIND_BAD",
                      self.logic(self.doc([self.zone(conditions=[
                          {"kind": "mech_state", "ref": "M1", "state": "open"}])]), "P0"))

    # ---- 顺序非法 ----
    def test_order_bad(self):
        dup = [{"ref": "T102", "type": "zone", "order": 0},
               {"ref": "T103", "type": "zone", "order": 0}]
        self.assertIn("LOGIC_ORDER_BAD", self.logic(self.doc([self.zone(targets=dup)]), "P0"))
        gap = [{"ref": "T102", "type": "zone", "order": 1},
               {"ref": "T103", "type": "zone", "order": 2}]
        self.assertIn("LOGIC_ORDER_BAD", self.logic(self.doc([self.zone(targets=gap)]), "P0"))
        not_int = [{"ref": "T102", "type": "zone", "order": "0"}]
        self.assertIn("LOGIC_ORDER_BAD", self.logic(self.doc([self.zone(targets=not_int)]), "P0"))

    # ---- 目标类型不对 ----
    def test_target_type_bad(self):
        doc = self.doc([self.zone(targets=[{"ref": "M1", "type": "mechanism", "order": 0}])])
        self.assertIn("LOGIC_TARGET_TYPE_BAD", self.logic(doc, "P0"), "mechanism 已不在允许值内")
        doc = self.doc([self.zone(targets=[{"ref": "T102", "type": "trigger", "order": 0}])])
        self.assertIn("LOGIC_TARGET_TYPE_BAD", self.logic(doc, "P0"), "type 不在允许值内")

    # ---- 盒体 / id 重复 ----
    def test_zone_box_bad(self):
        for box in (None, {"center": [0, 0], "size": [6, 6, 3]},
                    {"center": [0, 0, 0], "size": [6, 0, 3]},
                    {"center": [0, 0, 0], "size": [6, 6, -1]}):
            doc = self.doc([self.zone(box=box)])
            self.assertIn("LOGIC_ZONE_BOX_BAD", self.logic(doc, "P0"), repr(box))

    def test_zone_id_dup(self):
        doc = self.doc([self.zone("T101"), self.zone("T101")])
        self.assertIn("LOGIC_ZONE_ID_DUP", self.logic(doc, "P0"))


# ---------------------------------------------------------------------------
# TASK-052：NPC / 任务三点的 13 条规则（§6.4）正例 + 反例
# ---------------------------------------------------------------------------

D01 = ROOT / "tests" / "fixtures" / "D01_Level.json"


def d01() -> dict:
    with open(D01, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def npc_quest_codes(doc, level=None):
    return [code for code in codes(vl.validate(doc), level)
            if code.startswith("NPC_") or code.startswith("QUEST_")]


class NpcQuestRulesTest(unittest.TestCase):
    """D01 夹具本身带 2 个 NPC + 1 条完整任务（A3），所以「合法样本」就是它。"""

    def _find(self, doc, mid):
        return next(m for m in doc["birdseye"]["markers"] if m["id"] == mid)

    def test_fixture_npc_quest_is_clean(self):
        self.assertEqual([], npc_quest_codes(d01()))

    def test_fixture_has_two_npcs_and_one_quest(self):
        doc = d01()
        markers = doc["birdseye"]["markers"]
        npcs = [m for m in markers if m["kind"] == "npc"]
        quests = [m for m in markers if m["kind"] == "quest"]
        self.assertEqual(2, len(npcs))
        self.assertEqual({"must_see", "on_look"}, {m["attrs"]["reveal"] for m in npcs})
        self.assertEqual({"giver", "target", "turnin"}, {m["attrs"]["qrole"] for m in quests})
        self.assertEqual({"Q101"}, {m["attrs"]["qid"] for m in quests})

    # --- NPC 规则 ---------------------------------------------------------
    def test_npc_role_bad(self):
        doc = d01()
        self._find(doc, "M201")["attrs"]["nrole"] = "boss"
        self.assertIn("NPC_ROLE_BAD", npc_quest_codes(doc, "P0"))

    def test_npc_radius_bad(self):
        for bad in (None, 20, 2000, "600", True):
            doc = d01()
            attrs = self._find(doc, "M201")["attrs"]
            if bad is None:
                attrs.pop("radius")
            else:
                attrs["radius"] = bad
            self.assertIn("NPC_RADIUS_BAD", npc_quest_codes(doc, "P0"), repr(bad))

    def test_npc_reveal_bad(self):
        doc = d01()
        self._find(doc, "M201")["attrs"]["reveal"] = "always"
        self.assertIn("NPC_REVEAL_BAD", npc_quest_codes(doc, "P0"))

    def test_npc_attr_unknown(self):
        doc = d01()
        self._find(doc, "M201")["attrs"]["bark"] = "喂"
        self.assertIn("NPC_ATTR_UNKNOWN", npc_quest_codes(doc, "P1"))

    def test_npc_facing_bad_is_marker_attrs_bad(self):
        doc = d01()
        self._find(doc, "M201")["attrs"]["npc_facing"] = 720
        self.assertIn("MARKER_ATTRS_BAD", codes(vl.validate(doc), "P1"))

    def test_npc_attrs_facing_keeps_shadow_rule(self):
        """回归：attrs.facing 仍按既有 MARKER_ATTRS_SHADOW 报（本轮没改那条规则）。"""
        doc = d01()
        self._find(doc, "M201")["attrs"]["facing"] = 90
        self.assertIn("MARKER_ATTRS_SHADOW", codes(vl.validate(doc), "P2"))

    # --- 任务规则 ---------------------------------------------------------
    def test_quest_role_bad(self):
        doc = d01()
        self._find(doc, "M203")["attrs"]["qrole"] = "offer"
        self.assertIn("QUEST_ROLE_BAD", npc_quest_codes(doc, "P0"))

    def test_quest_qid_missing(self):
        doc = d01()
        del self._find(doc, "M204")["attrs"]["qid"]
        self.assertIn("QUEST_QID_MISSING", npc_quest_codes(doc, "P0"))

    def test_quest_points_incomplete_giver(self):
        """故意做错①：缺发布点。"""
        doc = d01()
        doc["birdseye"]["markers"] = [m for m in doc["birdseye"]["markers"] if m["id"] != "M203"]
        self.assertIn("QUEST_POINTS_INCOMPLETE", npc_quest_codes(doc, "P0"))

    def test_quest_points_incomplete_turnin(self):
        """故意做错②：缺交付点。"""
        doc = d01()
        doc["birdseye"]["markers"] = [m for m in doc["birdseye"]["markers"] if m["id"] != "M205"]
        self.assertIn("QUEST_POINTS_INCOMPLETE", npc_quest_codes(doc, "P0"))

    def test_quest_qid_mismatch(self):
        """故意做错③：qid 写法不一致（三点被拆成两条任务，两条都缺）。"""
        doc = d01()
        self._find(doc, "M205")["attrs"]["qid"] = "Q102"
        issues = npc_quest_codes(doc, "P0")
        self.assertEqual(2, issues.count("QUEST_POINTS_INCOMPLETE"))

    def test_quest_role_dup(self):
        doc = d01()
        extra = copy.deepcopy(self._find(doc, "M203"))
        extra["id"] = "M206"
        doc["birdseye"]["markers"].append(extra)
        self.assertIn("QUEST_ROLE_DUP", npc_quest_codes(doc, "P0"))

    def test_quest_npc_ref_missing(self):
        doc = d01()
        del self._find(doc, "M205")["attrs"]["npc"]
        self.assertIn("QUEST_NPC_REF_MISSING", npc_quest_codes(doc, "P0"))

    def test_quest_npc_ref_unknown(self):
        doc = d01()
        self._find(doc, "M203")["attrs"]["npc"] = "M999"
        self.assertIn("QUEST_NPC_REF_UNKNOWN", npc_quest_codes(doc, "P0"))

    def test_quest_npc_ref_wrong_kind(self):
        doc = d01()
        self._find(doc, "M205")["attrs"]["npc"] = "M3"   # collect 标记，不是 NPC
        self.assertIn("QUEST_NPC_REF_UNKNOWN", npc_quest_codes(doc, "P0"))


    def test_quest_lock_field_forbidden(self):
        """故意做错④（=不绕锁②）：任务字段里写锁。"""
        for key in ("requires", "lock", "opens"):
            doc = d01()
            self._find(doc, "M204")["attrs"][key] = "钥匙 K1"
            self.assertIn("QUEST_LOCK_FIELD_FORBIDDEN", npc_quest_codes(doc, "P1"), key)

    def test_quest_target_unreachable_cross_area(self):
        doc = d01()
        target = self._find(doc, "M204")
        target["areaId"] = "A3"
        target["pos"] = [70, 0, 4]
        self.assertIn("QUEST_TARGET_UNREACHABLE", npc_quest_codes(doc, "P1"))

    def test_quest_target_same_area_connected(self):
        """同区 + 拓扑起点可达 → 不报（降级口径的正例）。"""
        doc = d01()
        self.assertEqual([], [c for c in npc_quest_codes(doc, "P1") if c == "QUEST_TARGET_UNREACHABLE"])


BATCH5_PREFIXES = ("STEALTH_", "SIGHTBLOCK_", "SHOW_", "CAM_", "AUDIO_", "FOG_")


def batch5_codes(doc, level=None):
    return [code for code in codes(vl.validate(doc), level)
            if code.startswith(BATCH5_PREFIXES)]


def with_attr(mid, **changes):
    """D01 副本：改某个标记的 attrs（None = 删这个键）。"""
    doc = d01()
    marker = next(m for m in doc["birdseye"]["markers"] if m["id"] == mid)
    attrs = marker.setdefault("attrs", {})
    for key, value in changes.items():
        if value is None:
            attrs.pop(key, None)
        else:
            attrs[key] = value
    return doc


class Batch5RulesTest(unittest.TestCase):
    """TASK-053 §6.6 / 判据 6：五类 + 遮挡件的非法值各有一条能查出。

    D01 夹具自带六类合法样本（M301–M306），所以「合法样本零误报」就是它。
    """

    def test_fixture_batch5_is_clean(self):
        self.assertEqual([], batch5_codes(d01()))


    def test_show_entry_ref_is_no_longer_checked(self):
        """流程节点取消后，旧的 entry_ref 残留不再报错（缺失 / 指不到都不报）。"""
        self.assertFalse([code for code in batch5_codes(with_attr("M303", entry_ref=None))
                          if code.startswith("SHOW_ENTRY_REF")])
        self.assertFalse([code for code in batch5_codes(with_attr("M303", entry_ref="E404"))
                          if code.startswith("SHOW_ENTRY_REF")])
        self.assertNotIn("SHOW_ATTR_UNKNOWN", batch5_codes(with_attr("M303", entry_ref="E404")))

    # --- 潜行 --------------------------------------------------------------


    # --- 遮挡 --------------------------------------------------------------

    # --- 演出 --------------------------------------------------------------

    def test_show_duration_bad(self):
        doc = with_attr("M303", duration=900)
        self.assertIn("SHOW_DURATION_BAD", batch5_codes(doc, "P1"))

    def test_show_skippable_bad(self):
        doc = with_attr("M303", skippable="yes")
        self.assertIn("SHOW_SKIPPABLE_BAD", batch5_codes(doc, "P1"))

    # --- 镜头 --------------------------------------------------------------
    def test_cam_control_and_need_required(self):
        """2026-12-23：镜头新增两项必填：过程中玩家是否可控制 / 镜头需求。"""
        self.assertIn("CAM_CONTROL_BAD", batch5_codes(with_attr("M304", cam_control=None), "P1"))
        self.assertIn("CAM_CONTROL_BAD", batch5_codes(with_attr("M304", cam_control="maybe"), "P1"))
        self.assertIn("CAM_NEED_BAD", batch5_codes(with_attr("M304", cam_need=None), "P1"))
        self.assertIn("CAM_NEED_BAD", batch5_codes(with_attr("M304", cam_need="   "), "P1"))

    def test_cam_legacy_arm_pitch_clearance_ignored(self):
        """删掉的旧三项：老数据里的值保留不报错，也不再参与检查。"""
        doc = with_attr("M304", arm=-10, pitch=999, clearance=5000)
        self.assertEqual([], batch5_codes(doc))

    def test_cam_facing_bad(self):
        doc = with_attr("M304", cam_facing=-5)
        self.assertIn("CAM_FACING_BAD", batch5_codes(doc, "P1"))

    # --- 音频 --------------------------------------------------------------
    def test_audio_type_bad(self):
        doc = with_attr("M305", atype="voice")
        self.assertIn("AUDIO_TYPE_BAD", batch5_codes(doc, "P1"))

    def test_audio_radius_bad(self):
        doc = with_attr("M305", radius=20000)
        self.assertIn("AUDIO_RADIUS_BAD", batch5_codes(doc, "P1"))

    # --- 雾 ----------------------------------------------------------------


    # --- 裁决 A1–A4 回归：既有规则一个字没改 --------------------------------

    def test_attrs_note_still_shadow(self):
        doc = with_attr("M303", note="旧键名")
        self.assertIn("MARKER_ATTRS_SHADOW", codes(vl.validate(doc), "P2"))


# --------------------------------------------------------------------------
# TASK-054（批 6）：角色能力全量 / 节奏 / 内容对账 / 静态可达性
# --------------------------------------------------------------------------

T54_PREFIXES = ("CAP_", "PACE_", "REACH_", "CONTENT_TARGET_")


def t54_codes(doc, level=None):
    return [code for code in codes(vl.validate(doc), level)
            if code.startswith(T54_PREFIXES)]


def t54_doc() -> dict:
    """批 6 的合法样本（零误报基线）。

    - 跳距：默认角色 jumpDistance 636.66 cm > 200 cm 间隙 → 不报
    - 台阶：所有贴边高差 0 → 不报
    - 净高：A1 声明 indoor 且区高 6 m；A2 没声明 → 不判
    - 相机臂：A2 区高 6 m，臂 200 cm ≤ 300 cm → 不报
    - 可达：入口在 A1，收集物在 A2，中间 2 m 间隙在跳距内 → 可达
    """
    return {
        "schema": "level-whitebox/1",
        "meta": {"levelId": "T54", "version": 1},
        "metrics": {},
        "areas": [
            {"id": "A1", "name": "入口", "kind": "explore", "aabb": [0, 20, -5, 5, 0, 6],
             "indoor": True},
            {"id": "A2", "name": "平台", "kind": "combat", "aabb": [22, 50, -5, 5, 0, 6]},
        ],
        "flow": {"nodes": [
            {"id": "N1", "areaId": "A1", "role": "start", "seconds": 120},
            {"id": "N2", "areaId": "A2", "role": "end", "seconds": 120},
        ], "edges": [{"from": "N1", "to": "N2"}]},
        "routeNodes": [
            {"id": "N1", "kind": "main", "name": "主路 1", "pos": [2, 0],
             "start": True, "end": False, "emotion": [{"label": "紧张"}]},
            {"id": "N2", "kind": "main", "name": "主路 2", "pos": [30, 0],
             "start": False, "end": True, "emotion": [{"label": "放松"}]},
        ],
        "routeEdges": [{"id": "E1", "a": "N1", "b": "N2", "oneWay": False}],
        "birdseye": {
            "shapes": [
                {"id": "F1", "areaId": "A1", "kind": "floor", "aabb": [0, 20, -5, 5, 0, 0.4]},
                {"id": "F2", "areaId": "A2", "kind": "floor", "aabb": [22, 40, -5, 5, 0, 0.4]},
                {"id": "F3", "areaId": "A2", "kind": "floor", "aabb": [42, 46, -5, 5, 0, 0.4]},
            ],
            "markers": [
                {"id": "M1", "kind": "spawn", "areaId": "A1", "pos": [2, 0, 0]},
                {"id": "C1", "kind": "collect", "areaId": "A2", "tier": "important",
                 "pos": [30, 0, 0]},
            ],
        },
        "triggerZones": [],
        "budget": {},
        "legend": {},
    }


def t54_shape(doc, sid):
    return next(s for s in doc["birdseye"]["shapes"] if s["id"] == sid)


def t54_marker(doc, mid):
    return next(m for m in doc["birdseye"]["markers"] if m["id"] == mid)


class Task054CapabilityTest(unittest.TestCase):
    """§6.1 跳距 / §6.2 台阶 / §6.3 净高 / §6.4 相机臂（P1）。"""

    def test_fixture_is_clean(self):
        self.assertEqual([], t54_codes(t54_doc()))

    # --- §6.1 跳距（主脑裁决 C1：窗口 = max(300, 跳距×1.5) cm） ---------------
    @staticmethod
    def _gap_doc(gap_m, metrics=None):
        """把 F3 挪到 F2 右边 gap_m 米处（同区 A2），用于造跳距样本。"""
        doc = t54_doc()
        if metrics:
            doc["metrics"].update(metrics)
        start = 40.0 + gap_m
        t54_shape(doc, "F3")["aabb"] = [start, start + 4.0, -5, 5, 0, 0.4]
        doc["areas"][1]["aabb"] = [22, start + 8.0, -5, 5, 0, 6]
        return doc

    def test_jump_gap_default_character_triggers(self):
        """默认角色（跳距 636.66 cm、相邻窗口 954.99 cm）：8 m 间隙跳不过去 → 必报。

        裁决 C1 的核心用例：默认数值下这条规则必须能触发（第 1 轮它永不触发）。
        """
        derived = vl.derive_metrics({})
        self.assertAlmostEqual(636.66, derived["jumpDistance"], places=2)
        doc = self._gap_doc(8.0)
        self.assertIn("CAP_JUMP_GAP", t54_codes(doc, "P1"))

    def test_jump_gap_window_is_one_and_half_jump_distance(self):
        """间隙超过窗口上限（954.99 cm）不算相邻、不判（属关卡尺度空洞，交 REACH）。"""
        doc = self._gap_doc(12.0)
        self.assertNotIn("CAP_JUMP_GAP", t54_codes(doc))

    def test_jump_gap_ok_when_within_jump_distance(self):
        """默认角色、2 m 间隙跳得过 → 不报。"""
        self.assertNotIn("CAP_JUMP_GAP", t54_codes(self._gap_doc(2.0), "P1"))

    def test_jump_gap_with_weak_character(self):
        """角色调弱（跳距 153.06 cm、窗口仍 300 cm）：2 m 间隙跳不过去 → 报（原证据保留）。"""
        doc = self._gap_doc(2.0, {"jumpZ": 250.0, "apexHangTime": 0.0, "runSpeed": 600.0})
        self.assertLess(vl.derive_metrics(doc["metrics"])["jumpDistance"], 200.0)
        self.assertIn("CAP_JUMP_GAP", t54_codes(doc, "P1"))

    def test_jump_gap_weak_character_window_stays_300(self):
        """弱角色的窗口不会小于 300 cm：5 m 间隙超出窗口 → 不判。"""
        doc = self._gap_doc(5.0, {"jumpZ": 250.0, "apexHangTime": 0.0, "runSpeed": 600.0})
        self.assertNotIn("CAP_JUMP_GAP", t54_codes(doc))

    def test_jump_gap_requires_same_area(self):
        """跨区不算相邻：F1(A1) 与 F2(A2) 隔 2 m、角色跳不过去也不判。"""
        doc = self._gap_doc(2.0, {"jumpZ": 250.0, "apexHangTime": 0.0, "runSpeed": 600.0})
        messages = [it.message for it in vl.validate(doc) if it.code == "CAP_JUMP_GAP"]
        self.assertTrue(messages)
        self.assertTrue(any("F2" in m and "F3" in m for m in messages), messages)
        self.assertFalse(any("F1" in m and "F2" in m for m in messages), messages)

    # --- §6.2 台阶 --------------------------------------------------------
    def test_step_too_high(self):
        doc = t54_doc()
        doc["birdseye"]["shapes"].append(
            {"id": "F4", "areaId": "A2", "kind": "platform", "aabb": [46, 50, -5, 5, 1.4, 1.8]})
        self.assertIn("CAP_STEP_TOO_HIGH", t54_codes(doc, "P1"))

    def test_step_ok_with_usable_ramp(self):
        """中间夹一段可用坡道（坡角 ≤ maxSlopeDeg）→ 不报台阶。"""
        doc = t54_doc()
        doc["birdseye"]["shapes"].extend([
            {"id": "F4", "areaId": "A2", "kind": "platform", "aabb": [48, 50, -5, 5, 1.4, 1.8]},
            {"id": "R1", "areaId": "A2", "kind": "ramp", "aabb": [46, 48, -5, 5, 0.4, 1.4]},
        ])
        self.assertNotIn("CAP_STEP_TOO_HIGH", t54_codes(doc))

    def test_step_ok_when_within_max_step(self):
        doc = t54_doc()
        doc["birdseye"]["shapes"].append(
            {"id": "F4", "areaId": "A2", "kind": "platform", "aabb": [46, 50, -5, 5, 0.4, 0.8]})
        self.assertNotIn("CAP_STEP_TOO_HIGH", t54_codes(doc))

    # --- §6.3 净高 --------------------------------------------------------
    def test_ceiling_too_low_for_declared_indoor_area(self):
        doc = t54_doc()
        doc["areas"][0]["aabb"] = [0, 20, -5, 5, 0, 3.0]   # 3 m 层高 < 432 cm
        self.assertIn("CAP_CEILING_TOO_LOW", t54_codes(doc, "P1"))

    def test_ceiling_not_judged_when_area_not_declared_indoor(self):
        """没声明 indoor 的区一律不判（3 m 层高的普通房间不判红）。"""
        doc = t54_doc()
        doc["areas"][0].pop("indoor")
        doc["areas"][0]["aabb"] = [0, 20, -5, 5, 0, 3.0]
        self.assertNotIn("CAP_CEILING_TOO_LOW", t54_codes(doc))

    def test_ceiling_base_is_432_from_ruler_spec(self):
        doc = t54_doc()
        # 楼板顶面 40 cm 起算：区高 4.7 m → 净高 430 cm（差 2 cm，报）；4.8 m → 440 cm（不报）
        doc["areas"][0]["aabb"] = [0, 20, -5, 5, 0, 4.7]
        self.assertIn("CAP_CEILING_TOO_LOW", t54_codes(doc))
        doc["areas"][0]["aabb"] = [0, 20, -5, 5, 0, 4.8]
        self.assertNotIn("CAP_CEILING_TOO_LOW", t54_codes(doc))

    # --- §6.4 相机臂（2026-12-23 已删：不再检查臂长 / 净空）-----------------
    def test_camera_legacy_arm_clash_is_no_longer_checked(self):
        """镜头只做临时调度玩家镜头；老数据里的臂长 / 净空不再触发 CAP_CAMERA_ARM_CLASH。"""
        doc = t54_doc()
        doc["birdseye"]["markers"].append(
            {"id": "CAM1", "kind": "camera", "areaId": "A2",
             "attrs": {"arm": 400, "clearance": 500, "cam_facing": 90, "pitch": 0,
                       "cam_control": "locked", "cam_need": "临时调度"}})
        self.assertNotIn("CAP_CAMERA_ARM_CLASH", t54_codes(doc, "P1"))

    # --- 既有规则不受影响 -------------------------------------------------
    def test_existing_door_rules_still_fire(self):
        doc = t54_doc()
        doc["birdseye"]["shapes"].append(
            {"id": "D1", "areaId": "A1", "kind": "doorway", "aabb": [8, 8.5, -0.4, 0.4, 0, 1.6]})
        self.assertIn("DOOR_TOO_NARROW", codes(vl.validate(doc), "P0"))


class Task054ReachTest(unittest.TestCase):
    """§6.7 静态可达性：只认 AABB 的可跨越图 + 入口 → 关键点。"""

    def test_reachable_is_clean(self):
        self.assertEqual([], [c for c in t54_codes(t54_doc()) if c.startswith("REACH_")])

    def test_unreachable_collect(self):
        """隔 20 m 孤岛上的收集物 → 走不到（图上不连）。"""
        doc = t54_doc()
        doc["areas"][1]["aabb"] = [22, 72, -5, 5, 0, 6]
        doc["birdseye"]["shapes"].append(
            {"id": "F5", "areaId": "A2", "kind": "floor", "aabb": [62, 70, -5, 5, 0, 0.4]})
        t54_marker(doc, "C1")["pos"] = [65, 0, 0]
        self.assertIn("REACH_UNREACHABLE_COLLECT", t54_codes(doc, "P1"))

    def test_unreachable_exit_and_quest(self):
        doc = t54_doc()
        doc["areas"][1]["aabb"] = [22, 72, -5, 5, 0, 6]
        doc["birdseye"]["shapes"].append(
            {"id": "F5", "areaId": "A2", "kind": "floor", "aabb": [62, 70, -5, 5, 0, 0.4]})
        doc["birdseye"]["markers"].extend([
            {"id": "Q1", "kind": "quest", "areaId": "A2", "pos": [66, 0, 0]},
        ])
        found = t54_codes(doc, "P1")
        self.assertIn("REACH_UNREACHABLE_QUEST", found)

    def test_connected_by_jump(self):
        """两块面隔 2 m 且同高 → 跳得过去，算连通（2 m ≤ 跳距）。"""
        doc = t54_doc()
        doc["areas"][1]["aabb"] = [22, 72, -5, 5, 0, 6]
        doc["birdseye"]["shapes"].append(
            {"id": "F5", "areaId": "A2", "kind": "floor", "aabb": [46, 54, -5, 5, 0, 0.4]})
        self.assertNotIn("REACH_UNREACHABLE_COLLECT", t54_codes(doc))

    def test_step_blocks_reach(self):
        """贴边高差 1 m 且没有坡 → 图上是两块，走不过去。"""
        doc = t54_doc()
        doc["areas"][1]["aabb"] = [22, 72, -5, 5, 0, 6]
        doc["birdseye"]["shapes"].append(
            {"id": "F5", "areaId": "A2", "kind": "platform", "aabb": [46, 54, -5, 5, 1.4, 1.8]})
        t54_marker(doc, "C1")["pos"] = [50, 0, 1.4]   # 收集物搬到那块高 1 m 的平台上
        self.assertIn("REACH_UNREACHABLE_COLLECT", t54_codes(doc, "P1"))

    def test_no_spawn_no_reach_judgement(self):
        """没有入口就不判可达（不拿 AABB 猜入口）。"""
        doc = t54_doc()
        doc["birdseye"]["markers"] = [m for m in doc["birdseye"]["markers"]
                                      if m["kind"] != "spawn"]
        self.assertEqual([], [c for c in t54_codes(doc) if c.startswith("REACH_")])


class P04CapStepChainTest(unittest.TestCase):
    """P0-4：CAP_STEP_TOO_HIGH 修误报——认楼梯 + 平台链，真无路高差仍报。"""

    @staticmethod
    def _step_messages(doc):
        return [it.message for it in vl.validate(doc) if it.code == "CAP_STEP_TOO_HIGH"]

    @staticmethod
    def _high_drop_doc():
        """F3 顶面 0.4 m 与 H1 顶面 6.0 m 在 x=46 贴边直落 5.6 m（无路）。"""
        doc = t54_doc()
        doc["birdseye"]["shapes"].append(
            {"id": "H1", "areaId": "A2", "kind": "floor", "aabb": [46, 56, -5, 5, 5.6, 6.0]})
        return doc

    def test_true_high_drop_without_any_route_still_flagged(self):
        messages = self._step_messages(self._high_drop_doc())
        self.assertTrue(messages, "真正无路可走的 5.6 m 贴边高差必须仍报 CAP_STEP_TOO_HIGH")
        self.assertTrue(any("F3" in m and "H1" in m for m in messages), messages)

    def test_stair_plus_platform_chain_is_not_a_direct_step(self):
        doc = self._high_drop_doc()
        doc["birdseye"]["shapes"].extend([
            # F3 南侧下一段楼梯（不贴 H1）→ 中间平台 → 再接一段楼梯到 H1（不贴 F3）
            {"id": "ST1", "areaId": "A2", "kind": "stair", "aabb": [41, 45, -9, -5, 0.4, 3.0]},
            {"id": "P1", "areaId": "A2", "kind": "platform", "aabb": [45, 51, -9, -5, 2.6, 3.0]},
            {"id": "ST2", "areaId": "A2", "kind": "stair", "aabb": [51, 57, -9, -5, 3.0, 5.6]},
        ])
        messages = self._step_messages(doc)
        self.assertEqual([], messages, messages)


class RefreshConditionRulesTest(unittest.TestCase):
    """2026-12-23：刷新条件（敌人投放点 / 收集 / 交互物共用）。"""

    def test_missing_is_default_repeatable_no_error(self):
        issues = vl.validate(d01())
        self.assertFalse([it for it in issues if it.code.startswith("REFRESH_") or it.code == "CONTENT_REFRESH_UNUSED"])

    def test_four_modes_valid(self):
        for mode in ("never", "repeatable", "after_complete", "probability"):
            doc = d01()
            marker = next(m for m in doc["birdseye"]["markers"] if m["id"] == "M5")
            marker["refreshCondition"] = mode
            if mode == "after_complete":
                marker["refreshNeed"] = "击败桥头全部敌人"
            if mode == "probability":
                marker["refreshChance"] = 30
            self.assertFalse([it for it in vl.validate(doc) if it.code.startswith("REFRESH_")],
                             (mode, [it.code for it in vl.validate(doc) if it.code.startswith("REFRESH_")]))

    def test_unknown_logical_values(self):
        doc = d01()
        marker = next(m for m in doc["birdseye"]["markers"] if m["id"] == "M5")
        marker["refreshCondition"] = "sometimes"
        self.assertIn("REFRESH_CONDITION_BAD", codes(vl.validate(doc), "P1"))
        marker["refreshCondition"] = "after_complete"
        marker.pop("refreshNeed", None)
        self.assertIn("REFRESH_NEED_MISSING", codes(vl.validate(doc), "P1"))
        marker["refreshNeed"] = "完成后"
        marker["refreshChance"] = 150
        self.assertIn("REFRESH_CHANCE_UNUSED", codes(vl.validate(doc), "P2"))
        marker["refreshCondition"] = "probability"
        self.assertIn("REFRESH_CHANCE_BAD", codes(vl.validate(doc), "P1"))

    def test_shared_by_collect_and_interact(self):
        doc = d01()
        collect = next(m for m in doc["birdseye"]["markers"] if m["id"] == "M3")
        collect["refreshCondition"] = "probability"
        collect["refreshChance"] = 25
        doc["birdseye"]["markers"].append({
            "id": "M900", "areaId": "A1", "kind": "interact", "pos": [16, -2, 2.4],
            "ref": "机关拉杆", "refreshCondition": "after_complete", "refreshNeed": "开桥之后",
        })
        self.assertFalse([it for it in vl.validate(doc) if it.code.startswith("REFRESH_")])

    def test_fields_on_other_kinds_are_unused_hint(self):
        doc = d01()
        marker = next(m for m in doc["birdseye"]["markers"] if m["id"] == "M1")
        marker["refreshCondition"] = "never"
        self.assertIn("CONTENT_REFRESH_UNUSED", codes(vl.validate(doc), "P2"))


class SummonMethodOptionsTest(unittest.TestCase):
    """2026-12-28：出现方式候选清单的迁移与校验。"""

    def test_migrate_seeds_once_and_keeps_explicit_empty(self):
        doc = _with_trigger_for_options()
        self.assertTrue(lmig.migrate_monster_refactor(doc))
        self.assertEqual(doc["summonMethodOptions"], [
            "到达此处触发召唤", "与宝箱交互触发召唤",
            "启动机关触发召唤", "清除上一批后触发召唤",
        ])
        self.assertFalse(lmig.migrate_monster_refactor(doc))
        doc["summonMethodOptions"] = []
        self.assertFalse(lmig.migrate_monster_refactor(doc))
        self.assertEqual(doc["summonMethodOptions"], [])

    def test_validator_rejects_bad_shape_and_duplicates(self):
        doc = _with_trigger_for_options()
        doc["summonMethodOptions"] = "not-an-array"
        self.assertIn("SUMMON_METHOD_OPTIONS_BAD", codes(vl.validate(doc), "P1"))
        doc["summonMethodOptions"] = ["到达此处触发召唤", "到达此处触发召唤", " ", " 前后空白 "]
        found = codes(vl.validate(doc), "P1")
        self.assertIn("SUMMON_METHOD_OPTION_DUP", found)
        self.assertIn("SUMMON_METHOD_OPTION_BAD", found)
        doc["summonMethodOptions"] = []
        self.assertNotIn("SUMMON_METHOD_OPTIONS_BAD", codes(vl.validate(doc), "P1"))

class MountainCutHostTest(unittest.TestCase):
    """3b-3b：山体缺口（type=cut、host 指向山体）校验放行；孤儿剔除 / 非法 plane 仍报 TOOL_BAD；source 校验保留。"""

    def _doc(self, host="MT1", plane=None, source=None, mountain=True):
        doc = demo()
        tools = doc["birdseye"].setdefault("tools", [])
        if mountain:
            mountain_tool = {
                "id": "MT1", "type": "mountain", "areaId": "A1",
                "polygon": [[5, 4], [20, 3], [27, 10], [21, 19], [9, 20], [4, 12]],
                "z": 0, "height": 12,
            }
            if source is not None:
                mountain_tool["source"] = source
            tools.append(mountain_tool)
        cut = {
            "id": "CUT1", "type": "cut", "areaId": "A1",
            "center": [14, 10, 0], "width": 5, "height": 3,
            "host": {"tool": host},
        }
        if plane is not None:
            cut["plane"] = plane
        tools.append(cut)
        return doc

    def test_mountain_cut_host_allowed(self):
        """山体剔除（不带 plane，默认 wall 口径）host 指向山体 → 放行，不报 TOOL_BAD。"""
        doc = self._doc()
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc), "P1"))

    def test_mountain_cut_host_allowed_with_floor_plane(self):
        doc = self._doc(plane="floor")
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc), "P1"))

    def test_orphan_cut_host_still_tool_bad(self):
        """孤儿剔除（host.tool 指向不存在的工具）仍报 P1 TOOL_BAD。"""
        doc = self._doc(host="MT-GONE")
        found = [it for it in vl.validate(doc) if it.code == "TOOL_BAD" and it.level == "P1"]
        self.assertTrue(found, "孤儿剔除必须仍报 TOOL_BAD")
        self.assertTrue(any("host.tool" in it.message for it in found), [it.message for it in found])

    def test_cut_host_pointing_at_non_hostable_tool_still_bad(self):
        """host 指向山体以外的非挂载类工具（如 stair）仍报 TOOL_BAD。"""
        doc = demo()
        tools = doc["birdseye"].setdefault("tools", [])
        tools.append({"id": "ST1", "type": "stair", "areaId": "A1", "path": [[2, 2, 0], [8, 2, 2]], "width": 1.2, "stepHeight": 0.2, "stepRun": 0.3})
        tools.append({"id": "CUT1", "type": "cut", "areaId": "A1", "center": [5, 2, 1], "width": 2, "height": 2, "host": {"tool": "ST1"}})
        self.assertIn("TOOL_BAD", codes(vl.validate(doc), "P1"))

    def test_cut_plane_mountain_is_rejected(self):
        """山体剔除不写 plane：plane=mountain 不在 wall / floor 里，仍报 TOOL_BAD。"""
        doc = self._doc(plane="mountain")
        self.assertIn("TOOL_BAD", codes(vl.validate(doc), "P1"))

    def test_deck_floor_cut_host_still_allowed(self):
        """地板剔除 host 指向 deck 照旧放行（floor 口径没被山体改动影响）。"""
        doc = demo()
        tools = doc["birdseye"].setdefault("tools", [])
        tools.append({"id": "DK1", "type": "deck", "areaId": "A1", "footprint": [2, 8, 2, 8], "height": 1, "thickness": 0.2})
        tools.append({"id": "CUT2", "type": "cut", "areaId": "A1", "center": [5, 5, 1], "width": 2, "height": 1, "plane": "floor", "host": {"tool": "DK1"}})
        self.assertNotIn("TOOL_BAD", codes(vl.validate(doc), "P1"))

    def test_terrain_source_unknown_kept(self):
        """山体 source：manual / auto 放行，未知值仍报 P1 TERRAIN_SOURCE_UNKNOWN，缺字段 = manual 不报。"""
        self.assertNotIn("TERRAIN_SOURCE_UNKNOWN", codes(vl.validate(self._doc(source="auto")), "P1"))
        self.assertNotIn("TERRAIN_SOURCE_UNKNOWN", codes(vl.validate(self._doc(source="manual")), "P1"))
        self.assertNotIn("TERRAIN_SOURCE_UNKNOWN", codes(vl.validate(self._doc()), "P1"))
        self.assertIn("TERRAIN_SOURCE_UNKNOWN", codes(vl.validate(self._doc(source="bogus")), "P1"))

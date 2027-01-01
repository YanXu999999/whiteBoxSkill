#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ruler_spec 的单元测试（标准库 unittest，无第三方依赖）。

运行：
    python -m unittest discover -s tests -v
"""

from __future__ import annotations

import copy
import io
import json
import math
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import ruler_spec as rs  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def demo_metrics() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as handle:
        return json.load(handle)["metrics"]


def spec(metrics=None, **kwargs) -> dict:
    return rs.build_spec(demo_metrics() if metrics is None else metrics, **kwargs)


class StationLayoutTest(unittest.TestCase):
    def test_order_and_spacing(self):
        doc = spec()
        self.assertEqual(list(rs.PAIRS_ORDER),
                         [station["id"] for station in doc["stations"]])
        xs = [station["x"] for station in doc["stations"]]
        self.assertEqual([rs.PITCH_M * index for index in range(10)], xs)
        self.assertEqual([index + 1 for index in range(10)],
                         [station["index"] for station in doc["stations"]])

    def test_station_names_are_the_fixed_ten(self):
        names = [station["name"] for station in spec()["stations"]]
        self.assertEqual(["门", "可跳跃栏杆", "不可跳跃栏杆/窗口", "可跳上台阶",
                          "不可跳上台阶", "可上坡度", "不可上坡度",
                          "最长可跳跃距离", "室内天花板", "无障碍落差"], names)

    def test_spec_has_no_self_check_issues(self):
        self.assertEqual([], spec()["checks"])

    def test_build_is_deterministic(self):
        first = json.dumps(spec(), ensure_ascii=False, sort_keys=True)
        second = json.dumps(spec(), ensure_ascii=False, sort_keys=True)
        self.assertEqual(first, second)

    def test_layout_notes_ltr(self):
        layout = spec()["layout"]
        self.assertEqual(10, layout["stationCount"])
        self.assertIn("+X", layout["curve"])

    def test_display_number_maps_to_station_id(self):
        """编号口径：地面编号 = 摆放顺序，站 id = 机制键；显示 06 = R04 可上坡度。"""
        doc = spec()
        by_index = {station["index"]: station for station in doc["stations"]}
        self.assertEqual("R04", by_index[6]["id"])
        self.assertEqual("可上坡度", by_index[6]["name"])
        self.assertEqual("R07", by_index[7]["id"])
        self.assertEqual("不可上坡度", by_index[7]["name"])
        label = next(item for item in doc["labels"] if item["stationId"] == "R04")
        self.assertTrue(label["lines"][0].startswith("06 "), label["lines"][0])


class CrouchExhibitTest(unittest.TestCase):
    """蹲伏展台：基础操作验证位，不是测站。"""

    def exhibits_spec(self):
        return spec(layout_mode="exhibits", pad_m=20.0, gap_m=4.0, base_z=-0.01,
                    terrain=True, door_width_scale=1.8, door_height_scale=1.5,
                    blocked_min_height_cm=120.0)

    def test_exhibit_is_not_a_station(self):
        doc = self.exhibits_spec()
        self.assertEqual(10, len(doc["stations"]))
        self.assertEqual(1, doc["layout"]["exhibitCount"])
        self.assertEqual(["X01"], [item["id"] for item in doc["layout"]["exhibits"]])
        self.assertNotIn("X01", [station["id"] for station in doc["stations"]])
        self.assertEqual([], doc["checks"])

    def test_corridor_layout_has_no_exhibit(self):
        doc = spec()
        self.assertNotIn("crouchExhibit", doc["values"])
        self.assertNotIn("exhibits", doc["layout"])

    def test_crouch_exhibit_geometry(self):
        doc = self.exhibits_spec()
        values = doc["values"]["crouchExhibit"]
        self.assertEqual(125.0, values["clearanceCm"])
        self.assertEqual(120.0, values["crouchedHeightCm"])
        shapes = {shape["id"]: shape for shape in doc["shapes"] if shape["stationId"] == "X01"}
        self.assertEqual(4, len(shapes))
        pad = shapes["X01_pad"]["aabb"]
        self.assertAlmostEqual(20.0, pad[1] - pad[0], places=2)
        self.assertAlmostEqual(20.0, pad[3] - pad[2], places=2)
        # 门洞净宽沿用 R01；净高 = 蹲高 + 5
        door_w = doc["values"]["door"]["widthCm"] / 100.0
        lintel = shapes["X01_s03"]["aabb"]
        self.assertAlmostEqual(door_w, lintel[1] - lintel[0], places=2)
        self.assertAlmostEqual(1.25, lintel[4] - pad[5], places=2)
        # 只占中间测试带，两侧可绕行
        self.assertAlmostEqual(-2.5, shapes["X01_s01"]["aabb"][0])
        self.assertAlmostEqual(2.5, shapes["X01_s02"]["aabb"][1])
        # 排在十站之后
        self.assertEqual(240.0, doc["layout"]["exhibits"][0]["y"])

    def test_crouch_exhibit_label(self):
        doc = self.exhibits_spec()
        label = next(item for item in doc["labels"] if item["stationId"] == "X01")
        self.assertIn("展台", label["lines"][0])
        self.assertIn("非测站", label["lines"][0])
        self.assertTrue(any(char.isdigit() for char in label["text"]))
        self.assertFalse(label["lines"][0][:2].isdigit())

    def test_crouch_exhibit_markdown_section(self):
        markdown = rs.render_markdown(self.exhibits_spec())
        self.assertIn("展台（非测站）", markdown)
        self.assertIn("蹲伏展台", markdown)


class StationValueTest(unittest.TestCase):
    def test_door_is_minimum(self):
        door = spec()["values"]["door"]
        self.assertEqual(104.0, door["widthCm"])   # 2×42+20
        self.assertEqual(202.0, door["heightCm"])  # 2×96+10

    def test_ceiling_is_raised_from_base_body_height(self):
        """R09 净高 = 1.5 × 身高（基准 288）× 1.5 = 432：真机跑标尺后拍板抬高。"""
        ceiling = spec()["values"]["ceiling"]
        self.assertEqual(288.0, ceiling["baseInnerHeightCm"])
        self.assertEqual(432.0, ceiling["innerHeightCm"])

    def test_free_step_uses_max_step(self):
        self.assertEqual(45.0, spec()["values"]["freeStep"]["heightCm"])
        self.assertEqual(20.0, spec({"maxStep": 22.0})["values"]["freeStep"]["heightCm"])

    def test_blocked_is_thirty_percent_above_ok(self):
        values = spec()["values"]
        for ok_key, no_key in (("jumpableRailing", "blockedRailingWindow"),
                               ("jumpableStep", "blockedStep")):
            ok = values[ok_key]["heightCm"]
            blocked = values[no_key]["heightCm"]
            self.assertGreaterEqual(blocked, ok * rs.BLOCKED_RATIO)
            self.assertGreaterEqual(blocked - ok, rs.MIN_HEIGHT_GAP_CM)
            self.assertEqual(0.0, blocked % 5.0, "不可站高度应落在 5 cm 网格")
            self.assertEqual(0.0, ok % 5.0, "可站高度应落在 5 cm 网格")

    def test_slope_pair_has_visible_gap(self):
        values = spec()["values"]
        ok = values["climbableSlope"]["slopeDeg"]
        blocked = values["blockedSlope"]["slopeDeg"]
        self.assertEqual(44.0, ok)
        self.assertGreaterEqual(blocked, ok * rs.BLOCKED_RATIO)
        self.assertGreaterEqual(blocked - ok, rs.MIN_SLOPE_GAP_DEG)

    def test_ramp_run_matches_angle(self):
        """run 按整厘米取整（RampSize 会被蓝图四舍五入到 1 cm）：偏差 ≤ 1 cm。"""
        for key in ("climbableSlope", "blockedSlope"):
            slope = spec()["values"][key]
            exact = slope["riseM"] / math.tan(math.radians(slope["slopeDeg"]))
            self.assertAlmostEqual(exact, slope["runM"], delta=0.01)

    def test_ramp_run_is_on_cm_grid(self):
        """RampSize 会被蓝图四舍五入到整厘米：规格必须直接落在整厘米网格上，mm 级会被吃掉。"""
        for key in ("climbableSlope", "blockedSlope"):
            run_cm = spec()["values"][key]["runM"] * 100.0
            self.assertAlmostEqual(round(run_cm), run_cm, places=6)

    def test_climbable_slope_actual_angle_within_limit(self):
        """回归：水平距离取整不得把实际坡角抬过 maxSlopeDeg（UE IsWalkable 无容差）。

        真机事故：run 四舍五入到 207.1 cm → 实际 44.0008° > 44°，「可上」站走不上。
        """
        for max_slope in (44.0, 44.7, 30.0, 60.0):
            doc = spec(dict(demo_metrics(), maxSlopeDeg=max_slope))
            slope = doc["values"]["climbableSlope"]
            actual = math.degrees(math.atan2(slope["riseM"], slope["runM"]))
            self.assertLessEqual(actual, max_slope + 1e-9,
                                 "maxSlopeDeg=%s 实际 %.4f°" % (max_slope, actual))
            self.assertEqual([], doc["checks"])

    def test_blocked_slope_actual_angle_not_under_declared(self):
        slope = spec()["values"]["blockedSlope"]
        actual = math.degrees(math.atan2(slope["riseM"], slope["runM"]))
        self.assertGreaterEqual(actual, slope["slopeDeg"] - 1e-9)

    def test_jump_distance_is_airtime_times_speed(self):
        derived = spec()["derived"]
        self.assertAlmostEqual(84.2, derived["jumpHeight"], places=2)
        self.assertAlmostEqual(636.66, derived["jumpDistance"], places=2)
        self.assertEqual("runSpeed", derived["speedBasis"])

    def test_zero_apex_hang_falls_back_to_parabola(self):
        derived = spec(dict(demo_metrics(), apexHangTime=0.0))["derived"]
        self.assertAlmostEqual(0.4286, derived["airTime"], places=4)
        self.assertAlmostEqual(385.71, derived["jumpDistance"], places=2)
        self.assertAlmostEqual(45.0, derived["jumpHeight"], places=2)

    def test_negative_apex_hang_raises(self):
        with self.assertRaises(ValueError):
            rs.build_spec({"apexHangTime": -0.1})

    def test_run_speed_falls_back_to_walk_speed(self):
        metrics = {"capsuleRadius": 35.0, "capsuleHalfHeight": 90.0, "walkSpeed": 600.0,
                   "jumpZ": 500.0, "gravity": -980.0, "maxStep": 45.0, "maxSlopeDeg": 44.7}
        doc = spec(metrics, speed_source="walkSpeed")
        self.assertEqual(600.0, doc["metrics"]["runSpeed"])
        self.assertAlmostEqual(754.92, doc["derived"]["jumpDistance"], places=2)
        self.assertIn("walkSpeed", doc["derived"]["speedBasis"])
        self.assertEqual(145.0, doc["values"]["jumpableRailing"]["heightCm"])

    def test_explicit_run_speed_is_used(self):
        metrics = dict(demo_metrics(), runSpeed=1200.0)
        self.assertAlmostEqual(1200.0 * 0.70740, spec(metrics)["values"]["maxJumpDistance"]["gapCm"], places=1)

    def test_invalid_metrics_raise(self):
        with self.assertRaises(ValueError):
            rs.build_spec({"capsuleRadius": 0})
        with self.assertRaises(ValueError):
            rs.build_spec({"jumpZ": -1})


class GeometryTest(unittest.TestCase):
    def test_shapes_use_known_kinds_and_valid_boxes(self):
        doc = spec()
        kinds = {"floor", "platform", "wall", "ramp", "stair"}
        for shape in doc["shapes"]:
            self.assertIn(shape["kind"], kinds)
            box = shape["aabb"]
            self.assertEqual(6, len(box))
            self.assertLess(box[0], box[1])
            self.assertLess(box[2], box[3])
            self.assertLess(box[4], box[5])
            self.assertIn(shape["rot"], (0, 90, 180, 270))
            # areaId 必须存在：gen_ue_blockout.place_shape 按它生成 actor 标签
            self.assertEqual(shape["stationId"], shape["areaId"])

    def test_shapes_do_not_overlap(self):
        doc = spec()
        for index, shape in enumerate(doc["shapes"]):
            for other in doc["shapes"][index + 1:]:
                volume = rs._overlap_volume(shape["aabb"], other["aabb"])
                self.assertLessEqual(volume, 0.05, "%s 与 %s 重叠" % (shape["id"], other["id"]))

    def test_jump_gap_equals_computed_distance(self):
        doc = spec()
        gap = doc["values"]["maxJumpDistance"]["gapCm"] / 100.0
        floors = sorted([shape for shape in doc["shapes"]
                         if shape["kind"] == "floor" and shape["stationId"] == "R00"],
                        key=lambda shape: shape["aabb"][0])
        self.assertEqual(2, len(floors))
        self.assertAlmostEqual(gap, floors[1]["aabb"][0] - floors[0]["aabb"][1], places=2)

    def test_pit_is_recoverable(self):
        doc = spec()
        pit = [shape for shape in doc["shapes"] if shape["stationId"] == "R08"]
        kinds = {shape["kind"] for shape in pit}
        self.assertIn("floor", kinds, "坑底要有地面，掉下去不能掉出世界")
        self.assertIn("ramp", kinds, "坑内要有回程坡")
        ramp = next(shape for shape in pit if shape["kind"] == "ramp")
        self.assertAlmostEqual(0.0, ramp["aabb"][5], places=3)
        self.assertAlmostEqual(rs.PIT_BOTTOM_M, ramp["aabb"][4], places=3)

    def test_door_station_is_a_real_opening(self):
        doc = spec()
        door_shapes = [shape for shape in doc["shapes"] if shape["stationId"] == "R01"]
        self.assertEqual(3, len(door_shapes))
        lintel = next(shape for shape in door_shapes if shape["aabb"][4] > 0.1)
        self.assertAlmostEqual(2.02, lintel["aabb"][4], places=2)
        piers = sorted([shape for shape in door_shapes if shape["aabb"][4] == 0.0],
                       key=lambda shape: shape["aabb"][2])
        self.assertAlmostEqual(-0.52, piers[0]["aabb"][3], places=2)
        self.assertAlmostEqual(0.52, piers[1]["aabb"][2], places=2)

    def test_blocked_station_has_no_walkable_slit(self):
        """不可跳越站：栏杆与窗墙必须贴在一起，中间不能留缝。"""
        doc = spec()
        shapes = [shape for shape in doc["shapes"] if shape["stationId"] == "R05"]
        railing = next(shape for shape in shapes if shape["aabb"][3] == 0.0)
        wall = next(shape for shape in shapes if shape["aabb"][2] == 0.0)
        self.assertAlmostEqual(railing["aabb"][3], wall["aabb"][2], places=3)
        expected = doc["values"]["blockedRailingWindow"]["heightCm"] / 100.0
        self.assertAlmostEqual(expected, railing["aabb"][5], places=3)

    def test_ceiling_room_door_matches_minimum_door(self):
        doc = spec()
        room = [shape for shape in doc["shapes"] if shape["stationId"] == "R09"]
        ceiling = next(shape for shape in room if shape["kind"] == "platform")
        self.assertAlmostEqual(4.32, ceiling["aabb"][4], places=2)
        lintel = [shape for shape in room if shape["kind"] == "wall" and shape["aabb"][4] > 0.1]
        self.assertTrue(lintel)
        self.assertAlmostEqual(2.02, lintel[0]["aabb"][4], places=2)

    def test_shape_ids_are_unique(self):
        ids = [shape["id"] for shape in spec()["shapes"]]
        self.assertEqual(len(ids), len(set(ids)))


class LabelTest(unittest.TestCase):
    def test_one_label_per_station_plus_title(self):
        doc = spec()
        labels = doc["labels"]
        self.assertEqual(len(doc["stations"]) + 1, len(labels))
        stations_with_label = {label["stationId"] for label in labels}
        for station in doc["stations"]:
            self.assertIn(station["id"], stations_with_label)

    def test_labels_carry_numbers_and_flatten(self):
        doc = spec()
        for label in doc["labels"]:
            self.assertTrue(any(char.isdigit() for char in label["text"]), label["id"])
            self.assertEqual(90.0, label["pitch"])
            self.assertEqual(180.0, label["yaw"])
            self.assertEqual(3, len(label["lines"]))
            self.assertLess(label["z"], 0.2, "文字要贴地")
            self.assertGreaterEqual(label["size"], 30.0, "字太小跑关看不清")

    def test_layout_has_spawn_before_first_station(self):
        doc = spec()
        spawn = doc["layout"]["spawn"]
        self.assertLess(spawn["x"], doc["stations"][0]["x"])
        self.assertEqual(0.0, spawn["y"])

    def test_label_text_mentions_station_name(self):
        doc = spec()
        for station in doc["stations"]:
            label = next(item for item in doc["labels"] if item["stationId"] == station["id"])
            self.assertIn(station["name"], label["lines"][0])

    def test_jump_label_sits_on_approach(self):
        doc = spec()
        station = next(item for item in doc["stations"] if item["mechanism"] == "max_jump_distance")
        label = next(item for item in doc["labels"] if item["stationId"] == station["id"])
        self.assertLess(label["x"], station["x"], "跳距标注不能悬在坑上方")


class ConsistencyTest(unittest.TestCase):
    def test_compare_metrics_same(self):
        doc = spec()
        self.assertEqual([], rs.compare_metrics(doc, demo_metrics()))

    def test_compare_metrics_detects_drift(self):
        doc = spec()
        drifted = dict(demo_metrics(), jumpZ=500.0)
        issues = rs.compare_metrics(doc, drifted)
        self.assertTrue(issues)
        self.assertEqual({"METRICS_DRIFT"}, {issue["code"] for issue in issues})

    def test_compare_metrics_ignores_missing_run_speed(self):
        doc = spec({"capsuleRadius": 35.0, "capsuleHalfHeight": 90.0, "walkSpeed": 600.0,
                    "jumpZ": 500.0, "gravity": -980.0, "maxStep": 45.0, "maxSlopeDeg": 44.7})
        self.assertEqual([], rs.compare_metrics(doc, {"capsuleRadius": 35.0}))


class MarkdownTest(unittest.TestCase):
    def test_markdown_has_ten_rows_and_empty_measure_columns(self):
        text = rs.render_markdown(spec())
        for name in ("门", "可跳跃栏杆", "不可上坡度", "最长可跳跃距离", "室内天花板", "无障碍落差"):
            self.assertIn(name, text)
        # 表头：当前数据（引擎实态）+ 实测（只填通过 / 未通过）；不再有「结论」列
        self.assertIn("| 当前数据 | 实测 |", text)
        self.assertNotIn("| 实测 | 结论 |", text)
        self.assertEqual(10, text.count("|  |  |"), "每站都要留空的当前数据 / 实测列")
        self.assertIn("jumpHeight", text)

    def test_regenerate_keeps_manual_current_and_measured_columns(self):
        """B5：重出规格表时，人填的「当前数据 / 实测」两列按测站编号保留。"""
        original = rs.render_markdown(spec())
        lines = original.splitlines()
        for i, line in enumerate(lines):
            if line.startswith("| 1 | "):
                lines[i] = line.replace("|  |  |", "| 98×205 cm（手改过） | 通过 |")
            if line.startswith("| 2 | "):
                lines[i] = line.replace("|  |  |", "| 高 80 cm（实测） | 未通过 |")
        marked = "\n".join(lines)
        redone = rs.render_markdown(spec(), marked)
        self.assertIn("98×205 cm（手改过）", redone)
        self.assertIn("| 通过 |", redone)
        self.assertIn("高 80 cm（实测）", redone)
        self.assertIn("| 未通过 |", redone)
        # write_outputs 真正落盘时也要保留（不是只在内存 render 函数里）
        with tempfile.TemporaryDirectory() as tmp:
            md = Path(tmp) / "标尺_测站表.md"
            md.write_text(marked, encoding="utf-8")
            rs.write_outputs(spec(), out_md=str(md))
            self.assertEqual(redone, md.read_text(encoding="utf-8"))


class CliTest(unittest.TestCase):
    def test_cli_default_is_rule_exhibits_layout(self):
        """2026-12-19：默认必须是 ruler-level 规则的展台阵列，不再默认走廊。"""
        with tempfile.TemporaryDirectory() as tmp:
            out = str(Path(tmp) / "spec.json")
            code = rs.main(["--level-json", str(DEMO), "--out", out, "--quiet"])
            self.assertEqual(0, code)
            payload = json.loads(Path(out).read_text(encoding="utf-8"))
            self.assertEqual("exhibits", payload["layout"]["mode"])
            self.assertEqual("y", payload["layout"]["axis"])
            self.assertEqual(24.0, payload["layout"]["pitchM"])
            self.assertEqual(-0.01, payload["layout"]["baseZ"])
            self.assertEqual(1, payload["layout"]["exhibitCount"])
            self.assertEqual({"enabled": True, "z": -0.02, "sizeM": 400}, payload["layout"]["terrain"])
            self.assertEqual(42, len(payload["shapes"]))
            self.assertEqual(12, len(payload["labels"]))
            self.assertEqual([], payload["checks"])

    def test_cli_corridor_requires_explicit_flag(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = str(Path(tmp) / "spec.json")
            code = rs.main(["--level-json", str(DEMO), "--out", out, "--quiet", "--layout", "corridor"])
            self.assertEqual(0, code)
            payload = json.loads(Path(out).read_text(encoding="utf-8"))
            self.assertNotEqual("exhibits", payload["layout"].get("mode"))
            self.assertNotIn("exhibitCount", payload["layout"])

    def test_cli_writes_json_and_md(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = str(Path(tmp) / "spec.json")
            md = str(Path(tmp) / "spec.md")
            code = rs.main(["--level-json", str(DEMO), "--out", out, "--md", md, "--quiet"])
            self.assertEqual(0, code)
            self.assertTrue(Path(out).exists())
            self.assertTrue(Path(md).exists())
            payload = json.loads(Path(out).read_text(encoding="utf-8"))
            self.assertEqual(10, len(payload["stations"]))
            self.assertEqual([], payload["checks"])

    def test_cli_check_passes_and_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            spec_path = str(Path(tmp) / "spec.json")
            self.assertEqual(0, rs.main(["--level-json", str(DEMO), "--out", spec_path, "--quiet"]))
            code = rs.main(["--check", str(DEMO), "--spec", spec_path, "--quiet"])
            self.assertEqual(0, code)

            level = json.loads(DEMO.read_text(encoding="utf-8-sig"))
            level["metrics"]["maxStep"] = 55.0
            drifted = Path(tmp) / "drifted.json"
            drifted.write_text(json.dumps(level, ensure_ascii=False), encoding="utf-8")
            stderr = io.StringIO()
            with redirect_stderr(stderr):
                code = rs.main(["--check", str(drifted), "--spec", spec_path, "--quiet"])
            self.assertEqual(1, code)
            self.assertIn("METRICS_DRIFT", stderr.getvalue())

    def test_cli_check_requires_spec(self):
        with redirect_stderr(io.StringIO()):
            self.assertEqual(2, rs.main(["--check", str(DEMO)]))

    def test_cli_reports_bad_metrics(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "bad.json"
            bad.write_text(json.dumps({"capsuleRadius": 0}), encoding="utf-8")
            stderr = io.StringIO()
            with redirect_stderr(stderr):
                code = rs.main(["--metrics-json", str(bad), "--quiet"])
            self.assertEqual(1, code)
            self.assertIn("capsuleRadius", stderr.getvalue())

    def test_cli_reports_missing_file(self):
        stderr = io.StringIO()
        with redirect_stderr(stderr):
            code = rs.main(["--metrics-json", "no-such-file.json", "--quiet"])
        self.assertEqual(2, code)


class ValidateSpecTest(unittest.TestCase):
    def test_detects_broken_order(self):
        doc = spec()
        doc["stations"][0], doc["stations"][1] = doc["stations"][1], doc["stations"][0]
        errors = {issue["code"] for issue in rs.validate_spec(doc)}
        self.assertIn("STATION_ORDER", errors)

    def test_detects_missing_label(self):
        doc = spec()
        doc["labels"] = [label for label in doc["labels"] if label["stationId"] != "R03"]
        errors = {issue["code"] for issue in rs.validate_spec(doc)}
        self.assertIn("LABEL_MISSING", errors)

    def test_detects_overlap(self):
        doc = spec()
        extra = copy.deepcopy(doc["shapes"][-1])
        extra["id"] = "X_extra"
        doc["shapes"].append(extra)
        errors = {issue["code"] for issue in rs.validate_spec(doc)}
        self.assertIn("SHAPE_OVERLAP", errors)

    def test_detects_ratio_regression(self):
        doc = spec()
        doc["values"]["blockedStep"]["heightCm"] = doc["values"]["jumpableStep"]["heightCm"] + 5.0
        errors = {issue["code"] for issue in rs.validate_spec(doc)}
        self.assertIn("BLOCKED_RATIO", errors)

    def test_detects_slope_over_limit(self):
        doc = spec()
        doc["values"]["climbableSlope"]["runM"] = 2.071  # 真机事故值：实际 44.0008° > 44°
        errors = {issue["code"] for issue in rs.validate_spec(doc)}
        self.assertIn("SLOPE_OVER_LIMIT", errors)

    def test_detects_slope_under_declared(self):
        doc = spec()
        doc["values"]["blockedSlope"]["runM"] = 1.26  # 实际 57.7° < 声明 58°
        errors = {issue["code"] for issue in rs.validate_spec(doc)}
        self.assertIn("SLOPE_UNDER_DECLARED", errors)


class DemoFileTest(unittest.TestCase):
    """仓库里的示例规格必须与生成器一致（防止手改派生文件）。"""

    def test_demo_ruler_json_is_generated_from_demo_metrics(self):
        stored = json.loads((ROOT / "tests" / "fixtures" / "标尺_Ruler.json").read_text(encoding="utf-8-sig"))
        fresh = rs.build_spec(demo_metrics(), source=stored.get("source", ""))
        for key in ("schema", "metrics", "derived", "values", "layout", "legend",
                    "stations", "shapes", "labels", "checks"):
            self.assertEqual(fresh[key], stored[key], "示例规格 drifted：%s" % key)

    def test_demo_ruler_md_is_rendered_from_json(self):
        stored = json.loads((ROOT / "tests" / "fixtures" / "标尺_Ruler.json").read_text(encoding="utf-8-sig"))
        self.assertEqual(rs.render_markdown(stored),
                         (ROOT / "tests" / "fixtures" / "标尺_测站表.md").read_text(encoding="utf-8-sig"))


class MeasuredCalibrationTest(unittest.TestCase):
    """2026-12-19：实测校准是「每关显式带入」，不是全局默认；其余门槛随本次 metrics 重算。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def _calibrated_old_spec(self) -> Path:
        old = self.tmp / "old.json"
        code = rs.main(["--level-json", str(DEMO), "--out", str(old), "--quiet",
                        "--door-width-scale", "1.8", "--door-height-scale", "1.5",
                        "--blocked-height-cm", "120"])
        self.assertEqual(0, code)
        return old

    def test_from_spec_inherits_the_measured_table(self):
        old = self._calibrated_old_spec()
        new = self.tmp / "new.json"
        code = rs.main(["--level-json", str(DEMO), "--out", str(new), "--quiet",
                        "--from-spec", str(old)])
        self.assertEqual(0, code)
        payload = json.loads(new.read_text(encoding="utf-8"))
        values = payload["values"]
        self.assertEqual((187.2, 303.0), (values["door"]["widthCm"], values["door"]["heightCm"]))
        self.assertEqual(120.0, values["blockedRailingWindow"]["heightCm"])
        self.assertEqual(120.0, values["blockedStep"]["heightCm"])
        self.assertEqual(58.0, values["blockedSlope"]["slopeDeg"])
        self.assertEqual([], payload["checks"])
        self.assertEqual("exhibits", payload["layout"]["mode"])
        calibration = payload["layout"]["calibration"]
        self.assertEqual(str(old), calibration["fromSpec"])
        self.assertEqual(["doorWidthScale", "doorHeightScale", "blockedMinHeightCm"],
                         calibration["inheritedFields"])
        self.assertEqual({"doorWidthScale": 1.8, "doorHeightScale": 1.5,
                          "blockedMinHeightCm": 120.0}, calibration["effective"])

    def test_other_thresholds_still_follow_metrics(self):
        old = self._calibrated_old_spec()
        new = self.tmp / "new.json"
        metrics = Path(self.tmp) / "metrics.json"
        values = demo_metrics()
        values.update({"capsuleRadius": 50.0, "runSpeed": 800.0, "maxStep": 55.0})
        metrics.write_text(json.dumps(values, ensure_ascii=False), encoding="utf-8")
        code = rs.main(["--metrics-json", str(metrics), "--out", str(new), "--quiet",
                        "--from-spec", str(old)])
        self.assertEqual(0, code)
        payload = json.loads(new.read_text(encoding="utf-8"))
        v = payload["values"]
        # 带过来的是缩放值，不是旧尺寸：门宽 = (2×50+20)×1.8；不可跳仍是旧规格拍板的抬档 120。
        self.assertEqual(216.0, v["door"]["widthCm"])
        self.assertEqual(303.0, v["door"]["heightCm"])
        self.assertEqual(120.0, v["blockedStep"]["heightCm"])
        # 其余门槛随本次 metrics 重算。
        self.assertEqual(55.0, v["freeStep"]["heightCm"])
        self.assertEqual(round(payload["derived"]["airTime"] * 800.0, 1),
                         v["maxJumpDistance"]["gapCm"])
        self.assertEqual(44.0, v["climbableSlope"]["slopeDeg"])

    def test_without_calibration_formula_defaults_are_unchanged(self):
        doc = spec(layout_mode="exhibits")
        self.assertEqual(104.0, doc["values"]["door"]["widthCm"])
        self.assertEqual(202.0, doc["values"]["door"]["heightCm"])
        self.assertEqual(105.0, doc["values"]["blockedStep"]["heightCm"])
        self.assertNotIn("calibration", doc["layout"])

    def test_explicit_flag_overrides_inherited_calibration(self):
        old = self._calibrated_old_spec()
        new = self.tmp / "new.json"
        code = rs.main(["--level-json", str(DEMO), "--out", str(new), "--quiet",
                        "--from-spec", str(old), "--blocked-height-cm", "140"])
        self.assertEqual(0, code)
        payload = json.loads(new.read_text(encoding="utf-8"))
        self.assertEqual(140.0, payload["values"]["blockedStep"]["heightCm"])
        self.assertEqual(187.2, payload["values"]["door"]["widthCm"])
        calibration = payload["layout"]["calibration"]
        self.assertEqual(["doorWidthScale", "doorHeightScale"], calibration["inheritedFields"])
        self.assertEqual(["blockedMinHeightCm"], calibration["overriddenByCli"])

    def test_missing_from_spec_is_a_plain_error(self):
        stderr = io.StringIO()
        with redirect_stderr(stderr):
            code = rs.main(["--level-json", str(DEMO), "--quiet",
                            "--from-spec", str(self.tmp / "nope.json")])
        self.assertEqual(2, code)
        self.assertIn("旧标尺规格", stderr.getvalue())
        self.assertNotIn("Traceback", stderr.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=2)

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""gen_plan / import_plan 的契约测试：两视图导出、几何回写、版本锁与只读视图。"""

from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import gen_plan  # noqa: E402
import import_plan  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def read_json(path: Path) -> dict:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def run(fn, argv):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = fn(argv)
    return code, out.getvalue() + err.getvalue()


def cell_by_id(path: Path, cell_id: str) -> ET.Element:
    tree = ET.parse(path)
    for cell in tree.getroot().iter("mxCell"):
        if cell.get("id") == cell_id:
            return cell
    raise AssertionError(f"{path.name} 里找不到 cell {cell_id}")


class ExportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.level = self.dir / "L01_Level.json"
        self.level.write_text(DEMO.read_text(encoding="utf-8-sig"), encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_exports_concept_and_area_views(self):
        code, out = run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir), "--scale", "10"])
        self.assertEqual(0, code, out)
        names = {p.name for p in self.dir.iterdir()}
        for expected in ("L01_概括图.drawio", "L01_概括图.svg",
                         "L01_区域图_A1.drawio", "L01_区域图_A2.drawio"):
            self.assertIn(expected, names)
        self.assertFalse(list(self.dir.glob("*路线图*")), "路线图已取消，不再产出")

    def test_drawio_carries_version_origin_scale(self):
        run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir), "--view", "concept"])
        root = ET.parse(self.dir / "L01_概括图.drawio").getroot()
        level = read_json(self.level)
        self.assertEqual(str(level["meta"]["version"]), root.get("data-lw-version"))
        self.assertIn(",", root.get("data-lw-origin"))
        self.assertEqual("10", root.get("data-lw-scale"))

    def test_concept_has_area_and_marker_ids(self):
        run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir), "--view", "concept"])
        path = self.dir / "L01_概括图.drawio"
        cell_by_id(path, "A1")
        cell_by_id(path, "M1")   # spawn

    def test_concept_marks_who_happened_in_space(self):
        """概括图以空间为节点：有剧情时节点上标「这里发生过什么」。"""
        run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir), "--view", "concept"])
        cell = cell_by_id(self.dir / "L01_概括图.drawio", "A1")
        self.assertIn("叙事：石灯笼还亮着", cell.get("value") or "")
        svg = (self.dir / "L01_概括图.svg").read_text(encoding="utf-8")
        self.assertIn("叙事：石灯笼还亮着", svg)
        # 没写 story 的区不凭空造叙事
        a2_cell = cell_by_id(self.dir / "L01_概括图.drawio", "A2")
        self.assertNotIn("叙事：", a2_cell.get("value") or "")

    def test_route_view_is_removed(self):
        """--view route 不再支持；all 也不再产路线图。"""
        with self.assertRaises(SystemExit) as ctx:
            run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir), "--view", "route"])
        self.assertEqual(2, ctx.exception.code)
        code, out = run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir), "--view", "all"])
        self.assertEqual(0, code, out)
        self.assertFalse(list(self.dir.glob("*路线图*")))

    def test_area_view_filters_shapes(self):
        run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir),
                            "--view", "area", "--area", "A2"])
        path = self.dir / "L01_区域图_A2.drawio"
        ids = {c.get("id") for c in ET.parse(path).getroot().iter("mxCell")}
        level = read_json(self.level)
        a2_shapes = {s["id"] for s in level["birdseye"]["shapes"] if s.get("areaId") == "A2"}
        a1_shapes = {s["id"] for s in level["birdseye"]["shapes"] if s.get("areaId") == "A1"}
        self.assertTrue(a2_shapes <= ids)
        self.assertTrue(a1_shapes and not (a1_shapes & ids))


class ImportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.level = self.dir / "L01_Level.json"
        self.level.write_text(DEMO.read_text(encoding="utf-8-sig"), encoding="utf-8")
        run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir), "--view", "concept"])

    def tearDown(self):
        self.tmp.cleanup()

    def _shift(self, cell_id: str, dx: float, dy: float) -> None:
        path = self.dir / "L01_概括图.drawio"
        tree = ET.parse(path)
        for cell in tree.getroot().iter("mxCell"):
            if cell.get("id") == cell_id:
                geom = cell.find("mxGeometry")
                geom.set("x", str(float(geom.get("x")) + dx))
                geom.set("y", str(float(geom.get("y")) + dy))
        tree.write(path, encoding="utf-8", xml_declaration=False)

    def test_shift_area_writes_back(self):
        before = read_json(self.level)
        a2 = next(a for a in before["areas"] if a["id"] == "A2")
        x0, x1 = a2["aabb"][0], a2["aabb"][1]
        self._shift("A2", 20.0, 0.0)   # 10 px/m → +2 m
        code, out = run(import_plan.main, [str(self.dir / "L01_概括图.drawio"),
                                          "--level", str(self.level)])
        self.assertEqual(0, code, out)
        after = read_json(self.level)
        a2_after = next(a for a in after["areas"] if a["id"] == "A2")
        self.assertAlmostEqual(x0 + 2.0, a2_after["aabb"][0], places=2)
        self.assertAlmostEqual(x1 + 2.0, a2_after["aabb"][1], places=2)
        self.assertEqual(before["meta"]["version"] + 1, after["meta"]["version"])

    def test_shift_marker_writes_back_xy_only(self):
        before = read_json(self.level)
        marker = next(m for m in before["birdseye"]["markers"] if m["id"] == "M1")
        old = list(marker["pos"])
        self._shift("M1", 10.0, -10.0)   # +1 m x，屏幕 -10 px → 世界 +1 m y
        code, out = run(import_plan.main, [str(self.dir / "L01_概括图.drawio"),
                                          "--level", str(self.level)])
        self.assertEqual(0, code, out)
        after = read_json(self.level)
        moved = next(m for m in after["birdseye"]["markers"] if m["id"] == "M1")
        self.assertAlmostEqual(old[0] + 1.0, moved["pos"][0], places=2)
        self.assertAlmostEqual(old[1] + 1.0, moved["pos"][1], places=2)
        self.assertEqual(old[2], moved["pos"][2])

    def test_version_mismatch_is_rejected(self):
        path = self.dir / "L01_概括图.drawio"
        root = ET.parse(path).getroot()
        root.set("data-lw-version", "99")
        ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=False)
        before = self.level.read_text(encoding="utf-8")
        code, out = run(import_plan.main, [str(path), "--level", str(self.level)])
        self.assertEqual(2, code)
        self.assertIn("版本不一致", out + "")
        self.assertEqual(before, self.level.read_text(encoding="utf-8"))

    def test_import_plan_backs_up_level_before_write(self):
        """B6：几何回写先备份。"""
        before = self.level.read_text(encoding="utf-8")
        self._shift("A2", 20.0, 0.0)
        code, out = run(import_plan.main, [str(self.dir / "L01_概括图.drawio"),
                                          "--level", str(self.level)])
        self.assertEqual(0, code, out)
        backups = sorted((self.dir / "backup").glob("L01_Level_import_plan_*.json"))
        self.assertEqual(1, len(backups), "几何回写前要留一份备份")
        self.assertEqual(before, backups[0].read_text(encoding="utf-8"))

    def test_section_view_is_read_only(self):
        """剖面图仍按只读视图拒绝几何回写。"""
        section = self.dir / "L01_剖面_A1.drawio"
        section.write_text("<mxfile/>", encoding="utf-8")
        code, _ = run(import_plan.main, [str(section), "--level", str(self.level)])
        self.assertEqual(2, code)

    def test_legacy_route_drawio_is_unknown_view(self):
        """旧的 _路线图.drawio 已不再产出，导入时按未知视图返回 2。"""
        old = self.dir / "L01_路线图.drawio"
        old.write_text("<mxfile/>", encoding="utf-8")
        code, _ = run(import_plan.main, [str(old), "--level", str(self.level)])
        self.assertEqual(2, code)

    def test_force_allows_mismatch(self):
        path = self.dir / "L01_概括图.drawio"
        root = ET.parse(path).getroot()
        root.set("data-lw-version", "99")
        ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=False)
        self._shift("A2", 20.0, 0.0)
        code, out = run(import_plan.main, [str(path), "--level", str(self.level), "--force"])
        self.assertEqual(0, code, out)
        self.assertIn("回写", out)

    def _root_cells(self, path: Path) -> ET.Element:
        return ET.parse(path).getroot().find(".//root")

    def _add_cell(self, cell_id: str, x: float, y: float, w: float, h: float) -> None:
        path = self.dir / "L01_概括图.drawio"
        tree = ET.parse(path)
        root = tree.getroot().find(".//root")
        cell = ET.SubElement(root, "mxCell", {"id": cell_id, "value": "", "vertex": "1", "parent": "1"})
        ET.SubElement(cell, "mxGeometry", {"x": str(x), "y": str(y), "width": str(w),
                                           "height": str(h), "as": "geometry"})
        tree.write(path, encoding="utf-8", xml_declaration=False)

    def test_unknown_cell_is_reported(self):
        self._add_cell("ZZZ", 10, 10, 20, 20)
        code, out = run(import_plan.main, [str(self.dir / "L01_概括图.drawio"),
                                          "--level", str(self.level)])
        self.assertEqual(0, code, out)
        self.assertIn("DRAWIO_UNKNOWN_CELL", out)

    def test_missing_cell_is_reported(self):
        path = self.dir / "L01_概括图.drawio"
        tree = ET.parse(path)
        root = tree.getroot().find(".//root")
        for cell in list(root):
            if cell.get("id") == "A2":
                root.remove(cell)
        tree.write(path, encoding="utf-8", xml_declaration=False)
        code, out = run(import_plan.main, [str(path), "--level", str(self.level)])
        self.assertEqual(0, code, out)
        self.assertIn("DRAWIO_MISSING_CELL A2", out)

    def test_figure_without_level_objects_reports_no_importable(self):
        """图上没有区域框 / 标记（只留组件那种）时，明确说「没有可回写的对象」而不是「几何没变」。"""
        path = self.dir / "L01_概括图.drawio"
        tree = ET.parse(path)
        root = tree.getroot().find(".//root")
        for cell in list(root):
            cell_id = str(cell.get("id") or "")
            if cell_id.startswith(("A", "M")) or ":" in cell_id:
                root.remove(cell)
        tree.write(path, encoding="utf-8", xml_declaration=False)
        before = self.level.read_bytes()
        code, out = run(import_plan.main, [str(path), "--level", str(self.level)])
        self.assertEqual(0, code, out)
        self.assertIn("NO_IMPORTABLE", out)
        self.assertNotIn("没有几何变化", out)
        self.assertEqual(before, self.level.read_bytes(), "没有可回写的对象时不该写 level.json")

    def test_duplicate_cell_is_rejected(self):
        self._add_cell("A1", 0, 0, 10, 10)
        code, out = run(import_plan.main, [str(self.dir / "L01_概括图.drawio"),
                                          "--level", str(self.level)])
        self.assertEqual(2, code)
        self.assertIn("DRAWIO_DUP_CELL", out)

    def test_route_cell_in_concept_is_unknown(self):
        """路线不再是概念图的语义 id：残留路线 cell 按未知 cell 忽略。"""
        self._add_cell("R-main", 0, 0, 10, 10)
        code, out = run(import_plan.main, [str(self.dir / "L01_概括图.drawio"),
                                          "--level", str(self.level)])
        self.assertEqual(0, code, out)
        self.assertIn("DRAWIO_UNKNOWN_CELL R-main", out)
        self.assertNotIn("DRAWIO_FORBIDDEN_FIELD R-main", out)

    def test_section_id_in_concept_is_forbidden(self):
        """剖面区域的语义 id 仍只读：出现在概念图上不回写。"""
        level = read_json(self.level)
        level["sections"] = [{"id": "SEC1"}]
        self.level.write_text(json.dumps(level, ensure_ascii=False), encoding="utf-8")
        self._add_cell("SEC1", 0, 0, 10, 10)
        code, out = run(import_plan.main, [str(self.dir / "L01_概括图.drawio"),
                                          "--level", str(self.level)])
        self.assertEqual(0, code, out)
        self.assertIn("DRAWIO_FORBIDDEN_FIELD SEC1", out)


class SceneConceptTest(unittest.TestCase):
    """有 scenes 时概括图按场景成块：块内区域只画细框，块与图例只读。"""

    LEVEL = {
        "schema": "level-whitebox/1",
        "meta": {"levelId": "T01", "name": "场景测试", "version": 1},
        "metrics": {},
        "areas": [
            {"id": "A1", "name": "前厅", "kind": "transition", "aabb": [0, 40, -10, 10, 0, 6]},
            {"id": "A2", "name": "主街", "kind": "combat", "aabb": [40, 140, -20, 20, 0, 10],
             "story": "守卫在这里倒下"},
        ],
        "scenes": [
            {"id": "S1", "name": "城区", "areas": ["A1", "A2"]},
        ],
        "flow": {"layout": "spatial", "nodes": [
            {"id": "N1", "label": "开场", "role": "start", "areaId": "A1"},
            {"id": "N2", "label": "清街", "type": "combat", "areaId": "A2", "seconds": 120,
             "intensity": 4},
        ], "edges": [{"from": "N1", "to": "N2", "route": "main", "direction": "one-way"}]},
        "birdseye": {"shapes": [], "markers": [
            {"id": "M1", "areaId": "A1", "kind": "spawn", "pos": [4, 0, 0], "ref": "入口"},
        ]},
    }

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.level = self.dir / "T01_Level.json"
        self.level.write_text(json.dumps(self.LEVEL, ensure_ascii=False), encoding="utf-8")
        code, out = run(gen_plan.main, [str(self.level), "--out-dir", str(self.dir),
                                        "--view", "concept", "--scale", "3"])
        self.assertEqual(0, code, out)
        self.drawio = self.dir / "T01_概括图.drawio"

    def tearDown(self):
        self.tmp.cleanup()

    def test_scene_block_carries_size_and_time(self):
        cell = cell_by_id(self.drawio, "lw-scene:S1")
        value = cell.get("value") or ""
        self.assertIn("城区", value)
        self.assertIn("140×40 m", value)      # 成员区域并集
        self.assertIn("120 s", value)         # 该场景 flow 时长合计
        self.assertIn("2 区", value)

    def test_area_frames_stay_writable_without_text(self):
        for aid in ("A1", "A2"):
            cell = cell_by_id(self.drawio, aid)
            self.assertIn("fillColor=none", cell.get("style") or "")
            self.assertEqual("", (cell.get("value") or "").strip())

    def test_legend_and_scale_present(self):
        ids = {c.get("id") for c in ET.parse(self.drawio).getroot().iter("mxCell")}
        self.assertIn("lw-legend:kinds", ids)
        self.assertIn("lw-legend:bar", ids)
        svg = (self.dir / "T01_概括图.svg").read_text(encoding="utf-8")
        self.assertIn("1 m = 3 px", svg)

    def test_story_not_stuffed_into_block(self):
        svg = (self.dir / "T01_概括图.svg").read_text(encoding="utf-8")
        self.assertNotIn("守卫在这里倒下", svg)

    def test_import_skips_scene_and_legend_cells(self):
        code, out = run(import_plan.main, [str(self.drawio), "--level", str(self.level),
                                           "--dry-run"])
        self.assertEqual(0, code, out)
        self.assertNotIn("DRAWIO_UNKNOWN_CELL lw-scene", out)
        self.assertNotIn("DRAWIO_UNKNOWN_CELL lw-legend", out)

    def test_import_skips_flow_components(self):
        """工作台按流程图节点建的组件（lw-area:）只存在 drawio 里，导入时跳过、不报未知 cell。"""
        tree = ET.parse(self.drawio)
        root = tree.getroot()
        model = root.find("diagram/mxGraphModel/root")
        vertex = ET.SubElement(model, "mxCell", {
            "id": "lw-area:N4:1", "vertex": "1", "parent": "1",
            "style": "rounded=0;whiteSpace=wrap;html=1;lwFlow=N4;lwSeq=1;",
            "value": "东侧城墙 A1",
        })
        ET.SubElement(vertex, "mxGeometry", {"x": "40", "y": "40", "width": "200",
                                             "height": "120", "as": "geometry"})
        tree.write(self.drawio, encoding="utf-8", xml_declaration=True)
        code, out = run(import_plan.main, [str(self.drawio), "--level", str(self.level),
                                           "--dry-run"])
        self.assertEqual(0, code, out)
        self.assertNotIn("DRAWIO_UNKNOWN_CELL lw-area", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)

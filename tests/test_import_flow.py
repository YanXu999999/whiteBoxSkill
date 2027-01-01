#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""import_flow：drawio 结构回写 level.json 的单元测试。"""

from __future__ import annotations

import contextlib
import io
import json
import shutil
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import gen_flow  # noqa: E402
import import_flow  # noqa: E402
import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def load_doc(path: Path) -> dict:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return vl.normalize(json.load(fh))


class ImportFlowTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="lw-import-flow-"))
        self.level = self.tmp / "BuildWhiteboxTool" / "L01_Level.json"
        self.level.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(DEMO, self.level)
        self.doc = load_doc(self.level)
        self.drawio = self.tmp / "design" / "L01_流程图.drawio"
        self.drawio.parent.mkdir(parents=True, exist_ok=True)
        self.drawio.write_text(gen_flow.to_drawio(self.doc, "layered"), encoding="utf-8")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_import(self, *extra: str) -> dict:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = import_flow.main([str(self.level), str(self.drawio), *extra])
        self.assertEqual(code, 0)
        return json.loads(out.getvalue().strip().splitlines()[-1])

    def edit_drawio(self, mutate) -> None:
        tree = ET.parse(self.drawio)
        root = tree.getroot()
        mutate(root)
        tree.write(self.drawio, encoding="utf-8", xml_declaration=True)

    def test_roundtrip_keeps_file_untouched(self):
        before = self.level.read_bytes()
        report = self.run_import()
        self.assertTrue(report["ok"])
        self.assertFalse(report["changed"])
        self.assertEqual(before, self.level.read_bytes(), "结构没变就不该写文件")

    def test_rename_add_node_and_edge(self):
        def mutate(root):
            for cell in root.iter("mxCell"):
                if cell.get("id") == "node-N1":
                    cell.set("value", "进入庭院（改过）")
            model = root.find("diagram/mxGraphModel/root")
            vertex = ET.SubElement(model, "mxCell", {
                "id": "added-box", "value": "新增节点", "vertex": "1", "parent": "1",
                "style": "rounded=1;whiteSpace=wrap;html=1;",
            })
            geo = ET.SubElement(vertex, "mxGeometry", {"x": "40", "y": "3000", "width": "230", "height": "66", "as": "geometry"})
            self.assertIsNotNone(geo)
            ET.SubElement(model, "mxCell", {
                "id": "edge-98", "value": "", "edge": "1", "parent": "1",
                "source": "node-N1", "target": "added-box",
                "style": "edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;",
            })

        self.edit_drawio(mutate)
        version = self.doc["meta"]["version"]
        report = self.run_import()
        self.assertTrue(report["changed"])
        self.assertEqual(report["nodes"]["added"], 1)
        self.assertEqual(report["edges"]["added"], 1)
        self.assertEqual(report.get("cells", {}).get("added-box"), "N91", "cell id → 节点 id 映射给概念图组件换绑")
        self.assertTrue(Path(report["backup"]).exists(), "写前要留备份")

        after = json.loads(self.level.read_text(encoding="utf-8"))
        self.assertEqual(after["meta"]["version"], version + 1)
        labels = {n["id"]: n.get("label") for n in after["flow"]["nodes"]}
        self.assertEqual(labels["N1"], "进入庭院（改过）")
        self.assertIn("N91", labels, "新节点拿最大编号 +1")
        self.assertEqual(after["flow"]["nodes"][-1]["id"], "N91", "layered 按纵向顺序排到最后")
        self.assertEqual(after["flow"]["nodes"][-1].get("type"), "transition")
        self.assertIn({"from": "N1", "to": "N91", "route": "main", "direction": "one-way"}, after["flow"]["edges"])

    def test_delete_node_removes_its_edges(self):
        def mutate(root):
            for parent in root.iter():
                for cell in list(parent):
                    if cell.tag == "mxCell" and cell.get("id") in ("node-N8", "edge-8", "edge-9"):
                        parent.remove(cell)

        self.edit_drawio(mutate)
        report = self.run_import()
        self.assertTrue(report["changed"])
        self.assertEqual(report["nodes"]["removed"], 1)
        self.assertEqual(report["edges"]["removed"], 2)
        after = json.loads(self.level.read_text(encoding="utf-8"))
        ids = {n["id"] for n in after["flow"]["nodes"]}
        self.assertNotIn("N8", ids)
        pairs = {(e["from"], e["to"]) for e in after["flow"]["edges"]}
        self.assertNotIn(("N7", "N8"), pairs)
        self.assertNotIn(("N8", "N90"), pairs)

    def test_new_node_meta_fills_seconds_intensity_area(self):
        """新节点第二行写着 `125s · 强度2 · A2`：时长 / 强度 / 区域一起导进来，不沿用前一个节点。"""

        def mutate(root):
            model = root.find("diagram/mxGraphModel/root")
            vertex = ET.SubElement(model, "mxCell", {
                "id": "added-meta", "vertex": "1", "parent": "1",
                "style": "rounded=1;whiteSpace=wrap;html=1;",
                "value": "A5 测试庭院<br><font style='font-size:11px;color:#9aa4b2'>125s · 强度2 · A2</font>",
            })
            ET.SubElement(vertex, "mxGeometry", {"x": "40", "y": "5000", "width": "230", "height": "66", "as": "geometry"})

        self.edit_drawio(mutate)
        report = self.run_import()
        self.assertTrue(report["changed"])
        after = json.loads(self.level.read_text(encoding="utf-8"))
        node = [item for item in after["flow"]["nodes"] if item.get("label") == "A5 测试庭院"][0]
        self.assertEqual(node.get("seconds"), 125)
        self.assertEqual(node.get("intensity"), 2)
        self.assertEqual(node.get("areaId"), "A2")
        self.assertEqual(node.get("type"), "transition")

    def test_new_node_keeps_intensity_range_out_of_data(self):
        """`强度1–2` 是区间：原样留在标签上，不猜成 1 或 2 写进数据。"""

        def mutate(root):
            model = root.find("diagram/mxGraphModel/root")
            vertex = ET.SubElement(model, "mxCell", {
                "id": "added-range", "vertex": "1", "parent": "1",
                "style": "rounded=1;whiteSpace=wrap;html=1;",
                "value": "A6 区间<br><font>45s · 强度1–2</font>",
            })
            ET.SubElement(vertex, "mxGeometry", {"x": "40", "y": "5100", "width": "230", "height": "66", "as": "geometry"})

        self.edit_drawio(mutate)
        self.run_import()
        after = json.loads(self.level.read_text(encoding="utf-8"))
        node = [item for item in after["flow"]["nodes"] if item.get("label") == "A6 区间"][0]
        self.assertEqual(node.get("seconds"), 45)
        self.assertNotIn("intensity", node)

    def test_new_node_meta_fills_height(self):
        """新节点第二行写 `高18m`：高度写进 flow.nodes[].height。"""

        def mutate(root):
            model = root.find("diagram/mxGraphModel/root")
            vertex = ET.SubElement(model, "mxCell", {
                "id": "added-height", "vertex": "1", "parent": "1",
                "style": "rounded=1;whiteSpace=wrap;html=1;",
                "value": "A5 测试庭院<br><font>125s · 强度2 · A2 · 高18m</font>",
            })
            ET.SubElement(vertex, "mxGeometry", {"x": "40", "y": "5000", "width": "230", "height": "66", "as": "geometry"})

        self.edit_drawio(mutate)
        self.run_import()
        after = json.loads(self.level.read_text(encoding="utf-8"))
        node = [item for item in after["flow"]["nodes"] if item.get("label") == "A5 测试庭院"][0]
        self.assertEqual(node.get("height"), 18)

    def test_new_node_meta_fills_height_range(self):
        """第二行写 `高0~8m`：区间写进 heightMin / heightMax，不写单值 height。"""

        def mutate(root):
            model = root.find("diagram/mxGraphModel/root")
            vertex = ET.SubElement(model, "mxCell", {
                "id": "added-range-height", "vertex": "1", "parent": "1",
                "style": "rounded=1;whiteSpace=wrap;html=1;",
                "value": "A5 测试庭院<br><font>125s · 强度2 · A2 · 高0~8m</font>",
            })
            ET.SubElement(vertex, "mxGeometry", {"x": "40", "y": "5000", "width": "230", "height": "66", "as": "geometry"})

        self.edit_drawio(mutate)
        self.run_import()
        after = json.loads(self.level.read_text(encoding="utf-8"))
        node = [item for item in after["flow"]["nodes"] if item.get("label") == "A5 测试庭院"][0]
        self.assertEqual(node.get("heightMin"), 0)
        self.assertEqual(node.get("heightMax"), 8)
        self.assertNotIn("height", node)

    def test_existing_node_height_range_updates_from_label(self):
        """已有节点补 `高2~8m`：保存时更新区间并清掉旧的单值。"""

        def mutate(root):
            for cell in root.iter("mxCell"):
                if cell.get("id") == "node-N1":
                    cell.set("value", "进入庭院<br><font>60s · 强度1 · A1 · 高2~8m</font>")

        self.edit_drawio(mutate)
        report = self.run_import()
        self.assertTrue(report["changed"])
        after = json.loads(self.level.read_text(encoding="utf-8"))
        node = [item for item in after["flow"]["nodes"] if item.get("id") == "N1"][0]
        self.assertEqual(node.get("heightMin"), 2)
        self.assertEqual(node.get("heightMax"), 8)
        self.assertNotIn("height", node)

    def test_existing_node_height_updates_from_label(self):
        """在图上给已有节点补 / 改 `高30m`：保存时更新 level.json 的 height。"""

        def mutate(root):
            for cell in root.iter("mxCell"):
                if cell.get("id") == "node-N1":
                    cell.set("value", "进入庭院<br><font>60s · 强度1 · A1 · 高30m</font>")

        self.edit_drawio(mutate)
        report = self.run_import()
        self.assertTrue(report["changed"])
        after = json.loads(self.level.read_text(encoding="utf-8"))
        node = [item for item in after["flow"]["nodes"] if item.get("id") == "N1"][0]
        self.assertEqual(node.get("height"), 30)
        self.assertEqual(node.get("label"), "进入庭院", "只换高度，名称不动")

    def test_height_token_tolerates_spaces(self):
        """手写的 `高 0~8m` / `高 30 m` 带空格也算：不能因为空格就把区间丢了。"""

        def mutate(root):
            for cell in root.iter("mxCell"):
                if cell.get("id") == "node-N1":
                    cell.set("value", "进入庭院<br><font>60s · 强度1 · A1 · 高 0~8m</font>")
                if cell.get("id") == "node-N2":
                    cell.set("value", "跳台教学<br><font>60s · 强度1 · A1 · 高 30 m</font>")

        self.edit_drawio(mutate)
        report = self.run_import()
        self.assertTrue(report["changed"])
        after = json.loads(self.level.read_text(encoding="utf-8"))
        first = [item for item in after["flow"]["nodes"] if item.get("id") == "N1"][0]
        second = [item for item in after["flow"]["nodes"] if item.get("id") == "N2"][0]
        self.assertEqual(first.get("heightMin"), 0)
        self.assertEqual(first.get("heightMax"), 8)
        self.assertEqual(second.get("height"), 30)

    def test_new_node_at_top_borrows_area_from_neighbour(self):
        """插在图最上面的新节点没有「前一个节点」：从最近的节点借区域，别变成缺区域的 P0。"""

        def mutate(root):
            model = root.find("diagram/mxGraphModel/root")
            vertex = ET.SubElement(model, "mxCell", {
                "id": "added-top", "vertex": "1", "parent": "1",
                "style": "rounded=1;whiteSpace=wrap;html=1;",
                "value": "前置说明",
            })
            ET.SubElement(vertex, "mxGeometry", {"x": "40", "y": "-500", "width": "230", "height": "66", "as": "geometry"})

        self.edit_drawio(mutate)
        self.run_import()
        after = json.loads(self.level.read_text(encoding="utf-8"))
        node = [item for item in after["flow"]["nodes"] if item.get("label") == "前置说明"][0]
        self.assertEqual(node.get("areaId"), "A1")

    def test_dry_run_does_not_write(self):
        self.edit_drawio(lambda root: [cell.set("value", "改名") for cell in root.iter("mxCell") if cell.get("id") == "node-N2"])
        before = self.level.read_bytes()
        report = self.run_import("--dry-run")
        self.assertTrue(report["changed"])
        self.assertEqual(before, self.level.read_bytes())

    def test_no_flow_nodes_is_error(self):
        self.drawio.write_text("<mxfile><diagram id=\"flow\"><mxGraphModel><root/></mxGraphModel></diagram></mxfile>", encoding="utf-8")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = import_flow.main([str(self.level), str(self.drawio)])
        self.assertEqual(code, 1)
        report = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertFalse(report["ok"])

    def test_drawio_carries_level_version_and_mismatch_is_rejected(self):
        """B6：流程图回写前核 data-lw-version；版本不对拒绝写。"""
        root = ET.parse(self.drawio).getroot()
        self.assertEqual(str(self.doc["meta"]["version"]), root.get("data-lw-version"))
        root.set("data-lw-version", "999")
        ET.ElementTree(root).write(self.drawio, encoding="utf-8", xml_declaration=True)
        before = self.level.read_bytes()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = import_flow.main([str(self.level), str(self.drawio)])
        self.assertEqual(1, code)
        report = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertFalse(report["ok"])
        self.assertIn("版本不一致", " ".join(report["errors"]))
        self.assertEqual(before, self.level.read_bytes())

    def test_force_allows_flow_version_mismatch(self):
        root = ET.parse(self.drawio).getroot()
        root.set("data-lw-version", "999")
        ET.ElementTree(root).write(self.drawio, encoding="utf-8", xml_declaration=True)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = import_flow.main([str(self.level), str(self.drawio), "--force"])
        self.assertEqual(0, code)
        report = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertTrue(report["ok"])


if __name__ == "__main__":
    unittest.main(verbosity=2)

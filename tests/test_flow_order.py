#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Order-first flowchart layout (`flow.layout == "order"`, the new default)."""

from __future__ import annotations

import contextlib
import io
import json
import math
import re
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import flow_order  # noqa: E402
import gen_flow  # noqa: E402
import import_flow  # noqa: E402
import validate_layout as vl  # noqa: E402

L01 = ROOT / "tests" / "fixtures" / "L01_Level.json"
H01 = ROOT / "tests" / "fixtures" / "H01_Level.json"
K01 = ROOT / "tests" / "fixtures" / "K01_Level.json"
L07 = ROOT / "tests" / "fixtures" / "L07_Level.json"
EDGE_ID_RE = re.compile(r"^edge-(\d+)$")


def load(path: Path) -> dict:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return vl.normalize(json.load(fh))


def demo() -> dict:
    return load(L01)


def hako() -> dict:
    return load(H01)


def branch_doc() -> dict:
    return {
        "meta": {"name": "branch-doc", "version": 1},
        "flow": {
            "nodes": [
                {"id": "S", "label": "开始", "role": "start"},
                {"id": "A", "label": "主一"},
                {"id": "B", "label": "旁一"},
                {"id": "C", "label": "主二"},
                {"id": "E", "label": "结束", "role": "end"},
            ],
            "edges": [
                {"from": "S", "to": "A", "route": "main"},
                {"from": "A", "to": "B", "route": "secondary"},
                {"from": "A", "to": "C", "route": "main"},
                {"from": "B", "to": "C", "route": "secondary"},
                {"from": "C", "to": "E", "route": "main"},
            ],
        },
    }


def cross_doc() -> dict:
    """3 routes + one two-way + labels; geometry needs a crossing and an overlap re-route."""
    return {
        "meta": {"name": "cross-doc", "version": 3},
        "flow": {
            "nodes": [
                {"id": "S", "label": "开始", "role": "start"},
                {"id": "A", "label": "主一"},
                {"id": "B", "label": "旁一"},
                {"id": "C", "label": "主二"},
                {"id": "D", "label": "旁二"},
                {"id": "E", "label": "结束", "role": "end"},
            ],
            "edges": [
                {"from": "S", "to": "A", "route": "main"},
                {"from": "S", "to": "B", "route": "secondary", "label": "去旁支"},
                {"from": "A", "to": "C", "route": "main", "label": "主线推进"},
                {"from": "B", "to": "D", "route": "secondary"},
                {"from": "C", "to": "E", "route": "main"},
                {"from": "D", "to": "E", "route": "secondary",
                 "direction": "two-way", "label": "从旁支回来汇合"},
                {"from": "A", "to": "D", "route": "secondary", "label": "跨过去"},
                {"from": "B", "to": "C", "route": "special", "label": "反向斜切"},
            ],
        },
    }


def cells_by_id(root) -> dict:
    return {cell.get("id"): cell for cell in root.iter("mxCell") if cell.get("id")}


def rects_overlap(a, b, tol: float = 1e-6) -> bool:
    return (a[0] < b[0] + b[2] - tol and b[0] < a[0] + a[2] - tol and
            a[1] < b[1] + b[3] - tol and b[1] < a[1] + a[3] - tol)


def node_rects(geo: dict):
    return {nid: (r["x"], r["y"], r["w"], r["h"]) for nid, r in geo["nodes"].items()}


def segment_enters_rect_interior(p, q, rect, eps: float = 1e-4) -> bool:
    x0, y0, x1, y1 = rect
    if abs(p[1] - q[1]) < 1e-7:
        y = p[1]
        if not (y0 + eps < y < y1 - eps):
            return False
        lo, hi = sorted((p[0], q[0]))
        return min(hi, x1 - eps) - max(lo, x0 + eps) > eps
    if abs(p[0] - q[0]) < 1e-7:
        x = p[0]
        if not (x0 + eps < x < x1 - eps):
            return False
        lo, hi = sorted((p[1], q[1]))
        return min(hi, y1 - eps) - max(lo, y0 + eps) > eps
    return False


def point_on_rect_boundary(point, rect, eps: float = 1e-6) -> bool:
    x, y, w, h = rect
    px, py = point
    inside = x - eps <= px <= x + w + eps and y - eps <= py <= y + h + eps
    on_x = abs(px - x) <= eps or abs(px - (x + w)) <= eps
    on_y = abs(py - y) <= eps or abs(py - (y + h)) <= eps
    return inside and (on_x or on_y)


def point_on_polyline(point, points, eps: float = 0.01) -> bool:
    px, py = point
    for a, b in zip(points, points[1:]):
        if abs(a[1] - b[1]) < 1e-7:
            lo, hi = sorted((a[0], b[0]))
            if abs(py - a[1]) <= eps and lo - eps <= px <= hi + eps:
                return True
        elif abs(a[0] - b[0]) < 1e-7:
            lo, hi = sorted((a[1], b[1]))
            if abs(px - a[0]) <= eps and lo - eps <= py <= hi + eps:
                return True
    return False


def luminance(hex_color: str) -> float:
    raw = hex_color.lstrip("#")
    r, g, b = (int(raw[i:i + 2], 16) / 255.0 for i in (0, 2, 4))

    def linear(channel):
        return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4

    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)


def contrast(a: str, b: str) -> float:
    la, lb = luminance(a), luminance(b)
    high, low = max(la, lb), min(la, lb)
    return (high + 0.05) / (low + 0.05)


class OrderLayoutTest(unittest.TestCase):
    def test_mainline_is_left_column_branch_right_and_merge_returns(self):
        doc = demo()
        geo = flow_order.order_layout(doc)
        for nid, rect in geo["nodes"].items():
            if rect["main"]:
                self.assertAlmostEqual(rect["x"], flow_order.MARGIN, msg=nid)
            else:
                self.assertGreater(rect["x"], flow_order.MARGIN, msg=nid)
        # N5 is the right-hand branch; N6 is the main-route merge target
        self.assertGreater(geo["nodes"]["N5"]["x"], geo["nodes"]["N4"]["x"])
        self.assertAlmostEqual(geo["nodes"]["N6"]["x"], flow_order.MARGIN)
        self.assertTrue(geo["nodes"]["N6"]["main"])
        edges = doc["flow"]["edges"]
        for edge in edges:
            if flow_order.route_of(edge) != "main":
                continue
            a = geo["nodes"][edge["from"]]
            b = geo["nodes"][edge["to"]]
            self.assertGreater(b["y"], a["y"], "%s -> %s should go down" % (
                edge["from"], edge["to"]))
        self.assertEqual(len(geo["nodes"]), len(doc["flow"]["nodes"]))

    def test_parallel_main_branches_all_keep_left_column(self):
        doc = {
            "meta": {"name": "parallel-main"},
            "flow": {
                "nodes": [
                    {"id": "S", "label": "开始", "role": "start"},
                    {"id": "A", "label": "甲"},
                    {"id": "B", "label": "乙"},
                    {"id": "E", "label": "结束", "role": "end"},
                ],
                "edges": [
                    {"from": "S", "to": "A", "route": "main"},
                    {"from": "S", "to": "B", "route": "main"},
                    {"from": "A", "to": "E", "route": "main"},
                    {"from": "B", "to": "E", "route": "main"},
                ],
            },
        }
        geo = flow_order.order_layout(doc)
        for nid in ("S", "A", "B", "E"):
            self.assertAlmostEqual(geo["nodes"][nid]["x"], flow_order.MARGIN, msg=nid)
            self.assertTrue(geo["nodes"][nid]["main"], msg=nid)
        self.assertNotEqual(geo["nodes"]["A"]["y"], geo["nodes"]["B"]["y"],
                            "same-lane main nodes must not overlap; one is pushed down")
        rects = node_rects(geo)
        ids = list(rects)
        for i in range(len(ids)):
            for j in range(i + 1, len(ids)):
                self.assertFalse(rects_overlap(rects[ids[i]], rects[ids[j]]))

    def test_same_level_nodes_share_y_and_branch_lanes_are_distinct(self):
        doc = {
            "meta": {"name": "levels"},
            "flow": {
                "nodes": [
                    {"id": "S", "label": "开始", "role": "start"},
                    {"id": "A", "label": "主线一"},
                    {"id": "B", "label": "支一"},
                    {"id": "C", "label": "支二"},
                    {"id": "D", "label": "支三"},
                ],
                "edges": [
                    {"from": "S", "to": "A", "route": "main"},
                    {"from": "S", "to": "B", "route": "secondary"},
                    {"from": "S", "to": "C", "route": "special"},
                    {"from": "S", "to": "D", "route": "secondary"},
                ],
            },
        }
        geo = flow_order.order_layout(doc)
        level_one = [geo["nodes"][nid] for nid in ("A", "B", "C", "D")]
        self.assertEqual(1, len({r["level"] for r in level_one}))
        self.assertEqual(1, len({r["y"] for r in level_one}),
                         "same-level nodes must share the same y")
        lanes = [r["lane"] for r in level_one]
        self.assertEqual(len(lanes), len(set(lanes)), "same-level same-lane collision must bump lane")
        self.assertEqual(geo["nodes"]["A"]["x"], flow_order.MARGIN)
        for nid in ("B", "C", "D"):
            self.assertGreater(geo["nodes"][nid]["x"], geo["nodes"]["A"]["x"])
            self.assertGreaterEqual(geo["nodes"][nid]["lane"], 1)
        rects = node_rects(geo)
        for i in range(len(level_one)):
            for j in range(i + 1, len(level_one)):
                self.assertFalse(rects_overlap(rects[level_one[i]["id"]],
                                               rects[level_one[j]["id"]]))

    def test_no_node_overlap_on_all_fixtures(self):
        for path in (L01, H01, K01, L07):
            doc = load(path)
            geo = flow_order.order_layout(doc)
            self.assertEqual(len(doc["flow"]["nodes"]), len(geo["nodes"]), path.stem)
            items = list(node_rects(geo).items())
            for i in range(len(items)):
                for j in range(i + 1, len(items)):
                    self.assertFalse(rects_overlap(items[i][1], items[j][1]),
                                     "%s: %s overlaps %s" % (path.stem, items[i][0], items[j][0]))

    def test_cycles_back_edges_unreachable_and_tiny_graphs(self):
        cyclic = {
            "meta": {"name": "cyclic"},
            "flow": {
                "nodes": [
                    {"id": "S", "label": "开始", "role": "start"},
                    {"id": "A", "label": "甲"},
                    {"id": "B", "label": "乙"},
                    {"id": "X", "label": "孤岛一"},
                    {"id": "Y", "label": "孤岛二"},
                    {"id": "Z", "label": "孤立"},
                ],
                "edges": [
                    {"from": "S", "to": "A", "route": "main"},
                    {"from": "A", "to": "B", "route": "main"},
                    {"from": "B", "to": "S", "route": "secondary", "direction": "two-way"},
                    {"from": "X", "to": "Y", "route": "secondary"},
                ],
            },
        }
        geo = flow_order.order_layout(cyclic)
        self.assertEqual(len(cyclic["flow"]["nodes"]), len(geo["nodes"]))
        self.assertEqual(len(cyclic["flow"]["edges"]), len(geo["routes"]))
        self.assertEqual([], geo["overlaps"])
        self.assertGreater(geo["nodes"]["X"]["y"], geo["nodes"]["B"]["y"],
                           "unreachable parts should land on later rows")
        self.assertGreater(geo["nodes"]["Z"]["y"], geo["nodes"]["B"]["y"])
        rects = node_rects(geo)
        ids = list(rects)
        for i in range(len(ids)):
            for j in range(i + 1, len(ids)):
                self.assertFalse(rects_overlap(rects[ids[i]], rects[ids[j]]))

        # pure cycle without a start role: no crash, still laid out
        cycle_only = {
            "meta": {"name": "cycle-only"},
            "flow": {
                "nodes": [{"id": "A"}, {"id": "B"}, {"id": "C"}],
                "edges": [
                    {"from": "A", "to": "B", "route": "secondary"},
                    {"from": "B", "to": "C", "route": "secondary"},
                    {"from": "C", "to": "A", "route": "secondary"},
                ],
            },
        }
        geo2 = flow_order.order_layout(cycle_only)
        self.assertEqual(3, len(geo2["nodes"]))
        self.assertEqual(3, len(geo2["routes"]))
        self.assertEqual([], geo2["overlaps"])

        # a single node and a completely empty flow also produce valid renders
        for flow in ({"nodes": [{"id": "only", "label": "唯一节点"}], "edges": []},
                     {"nodes": [], "edges": []}):
            doc = {"meta": {"name": "tiny"}, "flow": flow}
            geo3 = flow_order.order_layout(doc)
            ET.fromstring(flow_order.to_drawio(doc))
            ET.fromstring(flow_order.to_svg(doc))
            self.assertEqual(len(flow["nodes"]), len(geo3["nodes"]))

        # unknown edge endpoints are ignored instead of crashing
        dangling = {"meta": {"name": "dangling"}, "flow": {
            "nodes": [{"id": "A", "label": "甲"}],
            "edges": [{"from": "A", "to": "missing", "route": "main"}]}}
        geo4 = flow_order.order_layout(dangling)
        self.assertEqual(1, len(geo4["nodes"]))
        self.assertEqual(0, len(geo4["routes"]))
        ET.fromstring(flow_order.to_drawio(dangling))

    def test_layout_and_canvas_helpers(self):
        doc = demo()
        geo = flow_order.order_layout(doc)
        positions = flow_order.layout(doc)
        self.assertEqual(set(geo["nodes"]), set(positions))
        for nid, rect in geo["nodes"].items():
            self.assertEqual((rect["x"], rect["y"]), positions[nid])
        self.assertEqual((geo["width"], geo["height"]), flow_order.canvas_size(doc))


class OrderRoutingTest(unittest.TestCase):
    def test_routes_orthogonal_boundary_anchors_and_no_node_crossing(self):
        docs = [("L01", demo()), ("H01", hako()), ("K01", load(K01)),
                ("L07", load(L07)), ("branch", branch_doc()), ("cross", cross_doc())]
        for name, doc in docs:
            geo = flow_order.order_layout(doc)
            rects = node_rects(geo)
            for idx, route in geo["routes"].items():
                points = route["points"]
                self.assertGreaterEqual(len(points), 2, "%s edge %s" % (name, idx))
                self.assertEqual(points[0], route["start_anchor"])
                self.assertEqual(points[-1], route["end_anchor"])
                self.assertTrue(point_on_rect_boundary(points[0], rects[route["from"]]),
                                "%s edge %s start anchor not on %s" % (name, idx, route["from"]))
                self.assertTrue(point_on_rect_boundary(points[-1], rects[route["to"]]),
                                "%s edge %s end anchor not on %s" % (name, idx, route["to"]))
                for a, b in zip(points, points[1:]):
                    self.assertTrue(abs(a[0] - b[0]) < 1e-7 or abs(a[1] - b[1]) < 1e-7,
                                    "%s edge %s has diagonal segment %s -> %s" % (name, idx, a, b))
                # first/last segment perpendicular to the attached side
                if route["from"] != route["to"]:
                    first, second = points[0], points[1]
                    if route["start_side"] in ("top", "bottom"):
                        self.assertAlmostEqual(first[0], second[0], msg="%s edge %s" % (name, idx))
                    else:
                        self.assertAlmostEqual(first[1], second[1], msg="%s edge %s" % (name, idx))
                    prev, last = points[-2], points[-1]
                    if route["end_side"] in ("top", "bottom"):
                        self.assertAlmostEqual(prev[0], last[0], msg="%s edge %s" % (name, idx))
                    else:
                        self.assertAlmostEqual(prev[1], last[1], msg="%s edge %s" % (name, idx))
                # no segment enters the open interior of ANY node rectangle
                nodes = list(rects.values())
                for a, b in zip(points, points[1:]):
                    for rect in nodes:
                        self.assertFalse(segment_enters_rect_interior(a, b, rect),
                                         "%s edge %s crosses node %s" % (name, idx, rect))
                self.assertEqual([], geo["overlaps"], "%s has unresolved overlaps" % name)

    def test_port_slots_keep_multiple_attachments_distinct(self):
        doc = demo()
        geo = flow_order.order_layout(doc)
        slots = geo["port_slots"][("N4", "bottom")]
        self.assertGreaterEqual(len(slots), 2)
        xs = [slot["anchor"][0] for slot in slots]
        self.assertEqual(len(xs), len(set(xs)), "same-side ports must not overlap")

        # direct port check without relying on the fixture topology
        branch = flow_order.order_layout(branch_doc())
        for key, side_slots in branch["port_slots"].items():
            anchors = [slot["anchor"] for slot in side_slots]
            self.assertEqual(len(anchors), len(set(anchors)), str(key))

    def test_collinear_overlap_is_shifted_automatically(self):
        routes = {
            0: {"index": 0, "edge": {}, "route": "main",
                "points": [(0.0, 0.0), (0.0, 100.0), (300.0, 100.0), (300.0, 200.0)]},
            1: {"index": 1, "edge": {}, "route": "secondary",
                "points": [(50.0, 100.0), (250.0, 100.0)]},
        }
        self.assertTrue(flow_order._find_overlaps(routes))
        overlaps = flow_order._resolve_overlaps(routes, {}, (0.0, 0.0, 400.0, 400.0))
        self.assertEqual([], overlaps)
        for route in routes.values():
            for a, b in zip(route["points"], route["points"][1:]):
                self.assertTrue(abs(a[0] - b[0]) < 1e-7 or abs(a[1] - b[1]) < 1e-7)

    def test_overlap_involving_anchored_terminal_segments_is_rerouted(self):
        doc = cross_doc()
        geo = flow_order.order_layout(doc)
        self.assertEqual([], geo["overlaps"])
        # the X-shaped swap requires channel offsets around anchored stubs
        for idx in (6, 7):
            points = geo["routes"][idx]["points"]
            self.assertGreater(len(points), 2)
            for a, b in zip(points, points[1:]):
                self.assertTrue(abs(a[0] - b[0]) < 1e-7 or abs(a[1] - b[1]) < 1e-7)

    def test_crossings_are_reported_and_actual_intersections(self):
        geo = flow_order.order_layout(cross_doc())
        self.assertGreater(len(geo["crossings"]), 0)
        for crossing in geo["crossings"]:
            self.assertNotEqual(crossing["over"], crossing["under"])
            self.assertIn(crossing["under_axis"], ("h", "v"))
            self.assertTrue(point_on_polyline(crossing["point"],
                                              geo["routes"][crossing["over"]]["points"]))
            self.assertTrue(point_on_polyline(crossing["point"],
                                              geo["routes"][crossing["under"]]["points"]))

        for path in (L01, H01, K01, L07):
            geo2 = flow_order.order_layout(load(path))
            self.assertEqual([], geo2["overlaps"], path.stem)


class OrderDrawioTest(unittest.TestCase):
    def test_valid_xml_expected_ids_page_and_version(self):
        doc = demo()
        geo = flow_order.order_layout(doc)
        root = ET.fromstring(flow_order.to_drawio(doc))
        cells = cells_by_id(root)
        for nid in geo["nodes"]:
            self.assertIn("node-" + nid, cells)
        for idx in geo["routes"]:
            self.assertIn("edge-%d" % idx, cells)
        self.assertIn("bg", cells)
        self.assertEqual("1", root.get("data-lw-version"))
        model = root.find("diagram/mxGraphModel")
        self.assertIsNotNone(model)
        self.assertEqual("light-dark(#F6F1E8,#111318)", model.get("background"))
        self.assertGreaterEqual(int(model.get("pageWidth")), int(geo["width"]))
        self.assertGreaterEqual(int(model.get("pageHeight")), int(geo["height"]))

        doc2 = demo()
        doc2["meta"]["version"] = 7
        root2 = ET.fromstring(flow_order.to_drawio(doc2))
        self.assertEqual("7", root2.get("data-lw-version"))

    def test_nodes_show_only_label_and_use_role_shapes(self):
        doc = demo()
        root = ET.fromstring(flow_order.to_drawio(doc))
        cells = cells_by_id(root)
        for node in doc["flow"]["nodes"]:
            nid = node["id"]
            cell = cells["node-" + nid]
            self.assertEqual(node.get("label") or flow_order.node_label(node),
                             cell.get("value"), "%s value must be label only" % nid)
            style = cell.get("style") or ""
            if node.get("role") in flow_order.ROLE_CIRCLE:
                self.assertIn("ellipse", style, nid)
                self.assertNotIn("rounded=1", style, nid)
            else:
                self.assertNotIn("ellipse", style, nid)
                self.assertIn("rounded=1", style, nid)
        xml = flow_order.to_drawio(doc)
        self.assertNotIn("<br", xml)
        self.assertNotIn("60s", xml)      # no duration line
        self.assertNotIn("强度", xml)
        self.assertNotIn("z 0~8m", xml)
        self.assertNotIn("进入庭院<", xml)
        self.assertIn('style="ellipse;', xml)
        self.assertIn("rounded=1;whiteSpace=wrap;html=1;fillColor=light-dark(#FFFDF7,#1B202A)", xml)

    def test_theme_tokens_are_light_dark_everywhere(self):
        doc = cross_doc()
        xml = flow_order.to_drawio(doc)
        root = ET.fromstring(xml)
        cells = cells_by_id(root)
        model = root.find("diagram/mxGraphModel")
        self.assertEqual("light-dark(#F6F1E8,#111318)", model.get("background"))
        self.assertIn('background="light-dark(#F6F1E8,#111318)"', xml)

        bg = cells["bg"]
        self.assertEqual("1", bg.get("vertex"))
        bg_style = bg.get("style") or ""
        self.assertIn("fillColor=light-dark(#F6F1E8,#111318)", bg_style)
        self.assertIn("locked=1", bg_style)
        self.assertIn("strokeColor=none", bg_style)
        bg_geo = bg.find("mxGeometry")
        self.assertGreaterEqual(float(bg_geo.get("width")), flow_order.order_layout(doc)["width"])
        self.assertGreaterEqual(float(bg_geo.get("height")), flow_order.order_layout(doc)["height"])

        for cell_id, cell in cells.items():
            if not cell_id or cell_id in ("0", "1"):
                continue
            style = cell.get("style") or ""
            if cell_id.startswith("node-"):
                self.assertIn("fillColor=light-dark(", style, cell_id)
                self.assertIn("strokeColor=light-dark(", style, cell_id)
                self.assertIn("fontColor=light-dark(", style, cell_id)
            elif EDGE_ID_RE.match(cell_id):
                self.assertIn("strokeColor=light-dark(", style, cell_id)
                self.assertIn("fontColor=light-dark(", style, cell_id)
                self.assertIn("labelBackgroundColor=light-dark(", style, cell_id)
            elif cell_id.startswith("elabel-"):
                self.assertIn("fillColor=light-dark(", style, cell_id)
                self.assertIn("strokeColor=light-dark(", style, cell_id)
                self.assertIn("fontColor=light-dark(", style, cell_id)
            elif cell_id.startswith("legend-text-"):
                self.assertIn("fontColor=light-dark(", style, cell_id)
            elif cell_id.startswith("mask-"):
                self.assertIn("fillColor=light-dark(#F6F1E8,#111318)", style, cell_id)
                self.assertIn("locked=1", style, cell_id)

        for light_color in ("#1A5FBF", "#79AAFF", "#8A5A00", "#F5B83D", "#8A2B8A", "#D46FD4"):
            self.assertIn(light_color, xml)

    def test_edge_visual_semantics_and_single_two_way_cell(self):
        doc = cross_doc()
        root = ET.fromstring(flow_order.to_drawio(doc))
        cells = cells_by_id(root)
        geo = flow_order.order_layout(doc)
        edge_cells = [(m.group(1), cells[cell_id]) for cell_id in cells
                      for m in [EDGE_ID_RE.match(cell_id)] if m]
        self.assertEqual(len(doc["flow"]["edges"]), len(edge_cells))
        self.assertEqual(len(doc["flow"]["edges"]), len(geo["routes"]))
        for raw_idx, cell in edge_cells:
            idx = int(raw_idx)
            edge = doc["flow"]["edges"][idx]
            key = flow_order.route_of(edge)
            style = cell.get("style") or ""
            self.assertIn("edgeStyle=none", style)
            self.assertIn("rounded=0", style)
            self.assertIn("strokeColor=" + flow_order.route_color(key), style)
            self.assertIn("strokeWidth=" + flow_order._short_num(flow_order.ROUTE_WIDTH[key]), style)
            self.assertIn("endArrow=block", style)
            if key == "main":
                self.assertNotIn("dashed=1", style)
                self.assertIn("strokeWidth=3.2", style)
            elif key == "secondary":
                self.assertIn("dashed=1", style)
                self.assertIn("dashPattern=8 4", style)
            elif key == "special":
                self.assertIn("dashed=1", style)
                self.assertIn("dashPattern=1 5", style)
            if flow_order.direction_of(edge) == "two-way":
                self.assertIn("startArrow=block", style)
                self.assertIn("startFill=1", style)
            else:
                self.assertNotIn("startArrow=block", style)
                self.assertIn("startArrow=none", style)
            self.assertIn("exitX=", style)
            self.assertIn("entryX=", style)
            self.assertIn("exitPerimeter=0", style)
            self.assertIn("entryPerimeter=0", style)
            # exactly one cell per data edge (bidirectional = one edge, two arrowheads)
            self.assertEqual("node-" + edge["from"], cell.get("source"))
            self.assertEqual("node-" + edge["to"], cell.get("target"))

    def test_explicit_waypoints_match_geometry_and_have_no_auto_routing(self):
        for doc in (demo(), hako(), cross_doc()):
            geo = flow_order.order_layout(doc)
            root = ET.fromstring(flow_order.to_drawio(doc))
            cells = cells_by_id(root)
            for idx, route in geo["routes"].items():
                cell = cells["edge-%d" % idx]
                geometry = cell.find("mxGeometry")
                self.assertIsNotNone(geometry)
                array = geometry.find("Array")
                self.assertIsNotNone(array)
                points = [(float(p.get("x")), float(p.get("y")))
                          for p in array.findall("mxPoint")]
                expected = [(round(x, 2), round(y, 2)) for x, y in route["points"][1:-1]]
                self.assertEqual(expected, points, "edge %d explicit waypoints" % idx)

    def test_crossings_have_locked_masks(self):
        doc = cross_doc()
        geo = flow_order.order_layout(doc)
        self.assertGreater(len(geo["crossings"]), 0)
        root = ET.fromstring(flow_order.to_drawio(doc))
        cells = cells_by_id(root)
        masks = [cell for cid, cell in cells.items() if cid.startswith("mask-")]
        self.assertEqual(len(geo["crossings"]), len(masks))
        for mask in masks:
            style = mask.get("style") or ""
            self.assertIn("locked=1", style)
            self.assertIn("fillColor=light-dark(#F6F1E8,#111318)", style)
            geo_xml = mask.find("mxGeometry")
            self.assertGreater(float(geo_xml.get("width")), 0)
            self.assertGreater(float(geo_xml.get("height")), 0)

    def test_edge_labels_have_pills_theme_colours_and_clear_nodes(self):
        doc = cross_doc()
        geo = flow_order.order_layout(doc)
        self.assertTrue(geo["labels"])
        root = ET.fromstring(flow_order.to_drawio(doc))
        cells = cells_by_id(root)
        rects = node_rects(geo)
        for idx, label in geo["labels"].items():
            edge = doc["flow"]["edges"][idx]
            self.assertEqual(str(edge.get("label")), label["text"])
            self.assertEqual(edge.get("label"), cells["edge-%d" % idx].get("value"),
                             "edge cell keeps the label for import_flow")
            label_cell = cells["elabel-%d" % idx]
            self.assertEqual(label["text"], label_cell.get("value"))
            self.assertIn("noLabel=1", cells["edge-%d" % idx].get("style") or "")
            style = label_cell.get("style") or ""
            self.assertIn("fillColor=light-dark(", style)
            self.assertIn("strokeColor=light-dark(", style)
            self.assertIn("fontColor=light-dark(", style)
            box = (label["x"], label["y"], label["w"], label["h"])
            for nid, rect in rects.items():
                self.assertFalse(rects_overlap(box, rect), "label %s overlaps node %s" % (idx, nid))
            self.assertGreaterEqual(label["x"], 0)
            self.assertGreaterEqual(label["y"], 0)
            self.assertLessEqual(label["x"] + label["w"], geo["width"])
            self.assertLessEqual(label["y"] + label["h"], geo["height"])

    def test_legend_is_lean_and_theme_adaptive(self):
        doc = cross_doc()
        xml = flow_order.to_drawio(doc)
        svg = flow_order.to_svg(doc)
        for text in ("主线蓝实线", "次要黄虚线", "特殊紫点线",
                     "单向箭头", "双向箭头", "开始·结束", "过程节点"):
            self.assertIn(text, xml)
            self.assertIn(text, svg)
        for banned in ("高度", "明度", "地位未定", "undetermined", "加亮", "压暗"):
            self.assertNotIn(banned, xml)
            self.assertNotIn(banned, svg)
        root = ET.fromstring(xml)
        cells = cells_by_id(root)
        legend_text = [cell for cid, cell in cells.items() if cid.startswith("legend-text-")]
        self.assertEqual(7, len(legend_text))
        for cell in legend_text:
            self.assertIn("fontColor=light-dark(", cell.get("style") or "")

    def test_svg_is_valid_and_shares_geometry(self):
        doc = cross_doc()
        geo = flow_order.order_layout(doc)
        svg = flow_order.to_svg(doc)
        self.assertTrue(svg.startswith("<svg"))
        root = ET.fromstring(svg)
        self.assertEqual("order", root.get("data-layout"))
        paths = {}
        for element in root.iter("{http://www.w3.org/2000/svg}path"):
            raw = element.get("data-edge-index")
            if raw is not None:
                paths[int(raw)] = element
        self.assertEqual(set(geo["routes"]), set(paths))
        for idx, route in geo["routes"].items():
            element = paths[idx]
            numbers = [float(v) for v in re.findall(r"-?\d+(?:\.\d+)?", element.get("d") or "")]
            points = list(zip(numbers[0::2], numbers[1::2]))
            self.assertEqual([(round(x, 2), round(y, 2)) for x, y in route["points"]],
                             [(round(x, 2), round(y, 2)) for x, y in points])
            if route["direction"] == "two-way":
                self.assertIn("marker-start=", " ".join("%s=" % k for k in element.attrib))
            else:
                self.assertNotIn("marker-start", element.attrib)
            self.assertIn("marker-end", element.attrib)
        for marker in ("arrow-main", "arrow-secondary", "arrow-special"):
            self.assertIn('id="%s"' % marker, svg)
        self.assertIn('stroke="#1A5FBF"', svg)
        self.assertIn('stroke="#8A5A00"', svg)
        self.assertIn('stroke="#8A2B8A"', svg)
        self.assertIn("stroke-dasharray=\"8 4\"", svg)
        self.assertIn("stroke-dasharray=\"1 5\"", svg)
        self.assertIn('data-edge-label="1"', svg)
        self.assertNotIn("<br", svg)

    def test_deterministic_output(self):
        doc = hako()
        self.assertEqual(flow_order.to_drawio(doc), flow_order.to_drawio(doc))
        self.assertEqual(flow_order.to_svg(doc), flow_order.to_svg(doc))

    def test_theme_text_contrast_wcag(self):
        for fg, bg in (("nodeFont", "nodeFill"), ("roleFont", "roleFill"),
                       ("labelFont", "labelFill"), ("legendFont", "legendFill"),
                       ("nodeFont", "paper")):
            for side in (0, 1):
                ratio = contrast(flow_order.THEME[fg][side], flow_order.THEME[bg][side])
                self.assertGreaterEqual(ratio, 4.5, "%s on %s side %d = %.2f" % (
                    fg, bg, side, ratio))


class OrderIntegrationTest(unittest.TestCase):
    def test_gen_flow_dispatches_order_and_cli_defaults_to_order(self):
        doc = demo()
        self.assertEqual(flow_order.to_drawio(doc), gen_flow.to_drawio(doc, "order"))
        self.assertEqual(flow_order.to_svg(doc), gen_flow.to_svg(doc, "order"))
        self.assertEqual(flow_order.layout(doc), gen_flow.layout(doc, "order"))
        self.assertEqual(flow_order.canvas_size(doc),
                         gen_flow.canvas_size(doc, flow_order.layout(doc), "order"))

        fresh = demo()
        fresh["flow"] = dict(fresh["flow"])
        fresh["flow"].pop("layout", None)
        with tempfile.TemporaryDirectory() as tmp:
            level = Path(tmp) / "level.json"
            level.write_text(json.dumps(fresh, ensure_ascii=False), encoding="utf-8")
            out = Path(tmp) / "flow.svg"
            buffer = io.StringIO()
            with contextlib.redirect_stdout(buffer):
                code = gen_flow.main([str(level), "--out", str(out)])
            self.assertEqual(0, code)
            self.assertIn("order", buffer.getvalue())
            self.assertIn('data-layout="order"', out.read_text(encoding="utf-8"))

            # explicit --layout order overrides a legacy flow.layout value
            legacy = demo()
            legacy["flow"] = dict(legacy["flow"])
            legacy["flow"]["layout"] = "layered"
            legacy_path = Path(tmp) / "legacy.json"
            legacy_path.write_text(json.dumps(legacy, ensure_ascii=False), encoding="utf-8")
            out2 = Path(tmp) / "forced.drawio"
            with contextlib.redirect_stdout(io.StringIO()):
                code = gen_flow.main([str(legacy_path), "--out", str(out2),
                                      "--layout", "order"])
            self.assertEqual(0, code)
            ET.fromstring(out2.read_text(encoding="utf-8"))
            self.assertIn("light-dark(#F6F1E8,#111318)", out2.read_text(encoding="utf-8"))

            # old flow.layout value keeps the old renderer untouched
            spatial = demo()
            spatial["flow"] = dict(spatial["flow"])
            spatial["flow"]["layout"] = "spatial"
            spatial_path = Path(tmp) / "spatial.json"
            spatial_path.write_text(json.dumps(spatial, ensure_ascii=False), encoding="utf-8")
            out3 = Path(tmp) / "spatial.svg"
            buffer2 = io.StringIO()
            with contextlib.redirect_stdout(buffer2):
                code = gen_flow.main([str(spatial_path), "--out", str(out3)])
            self.assertEqual(0, code)
            self.assertIn("spatial", buffer2.getvalue())
            self.assertIn(gen_flow.SPATIAL_LEGEND_TEXT, out3.read_text(encoding="utf-8"))

    def test_import_flow_skips_decoration_and_roundtrips_structure(self):
        # cross_doc has crossings (mask-*), legend-* and edge label pills (elabel-*)
        doc = cross_doc()
        doc["flow"] = dict(doc["flow"])
        doc["flow"]["layout"] = "order"
        with tempfile.TemporaryDirectory() as tmp:
            level_path = Path(tmp) / "level.json"
            level_path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
            drawio_path = Path(tmp) / "flow.drawio"
            drawio_path.write_text(flow_order.to_drawio(doc), encoding="utf-8")

            vertices, edges = import_flow.load_cells(drawio_path)
            self.assertTrue(vertices)
            self.assertTrue(all(vertex["cell"].startswith("node-") for vertex in vertices))
            self.assertEqual(len(doc["flow"]["nodes"]), len(vertices))
            self.assertEqual(len(doc["flow"]["edges"]), len(edges))
            # decorative ids are all skipped
            all_ids = {cell.get("id") for cell in ET.parse(drawio_path).getroot().iter("mxCell")}
            self.assertTrue(any(cid.startswith("mask-") for cid in all_ids if cid))
            self.assertTrue(any(cid.startswith("legend-") for cid in all_ids if cid))
            self.assertTrue(any(cid.startswith("elabel-") for cid in all_ids if cid))

            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = import_flow.main([str(level_path), str(drawio_path)])
            self.assertEqual(0, code)
            report = json.loads(out.getvalue().strip().splitlines()[-1])
            self.assertTrue(report["ok"])
            self.assertFalse(report["changed"], "order drawio must round-trip without changes")
            self.assertEqual(0, report["nodes"]["added"])
            self.assertEqual(0, report["nodes"]["removed"])
            self.assertEqual(0, report["edges"]["added"])
            self.assertEqual(0, report["edges"]["removed"])

            # edit a node label (the value is the label only) and import again
            tree = ET.parse(drawio_path)
            root = tree.getroot()
            for cell in root.iter("mxCell"):
                if cell.get("id") == "node-A":
                    cell.set("value", "主一（改）")
            tree.write(drawio_path, encoding="utf-8", xml_declaration=True)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = import_flow.main([str(level_path), str(drawio_path)])
            self.assertEqual(0, code)
            report = json.loads(out.getvalue().strip().splitlines()[-1])
            self.assertTrue(report["changed"])
            self.assertEqual(0, report["nodes"]["added"])
            self.assertEqual(0, report["nodes"]["removed"])
            after = json.loads(level_path.read_text(encoding="utf-8"))
            self.assertEqual(len(doc["flow"]["nodes"]), len(after["flow"]["nodes"]))
            self.assertEqual(len(doc["flow"]["edges"]), len(after["flow"]["edges"]))
            labels = {n["id"]: n.get("label") for n in after["flow"]["nodes"]}
            self.assertEqual("主一（改）", labels["A"])
            self.assertEqual("order", after["flow"]["layout"])
            self.assertEqual(["S", "A", "B", "C", "D", "E"],
                             [n["id"] for n in after["flow"]["nodes"]])


if __name__ == "__main__":
    unittest.main(verbosity=2)

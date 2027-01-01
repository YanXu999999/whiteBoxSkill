#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""gen_flow 的单元测试。"""

from __future__ import annotations

import contextlib
import io
import itertools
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

import gen_flow  # noqa: E402
import validate_layout as vl  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"
HAKO = ROOT / "tests" / "fixtures" / "H01_Level.json"
LOCKS = ROOT / "tests" / "fixtures" / "K01_Level.json"
HUBN = ROOT / "tests" / "fixtures" / "L07_Level.json"


def _load(path: Path) -> dict:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return vl.normalize(json.load(fh))


def demo() -> dict:
    return _load(DEMO)


def hako() -> dict:
    return _load(HAKO)


def locks() -> dict:
    return _load(LOCKS)


def hubn() -> dict:
    return _load(HUBN)


def drawio_cells(doc: dict, mode: str = "layered"):
    root = ET.fromstring(gen_flow.to_drawio(doc, mode))
    return [c for c in root.findall(".//mxCell") if c.get("id") and c.get("id") != "0"]


def two_section_doc() -> dict:
    """两个箱庭紧邻：按图例应有 3 个圆节点（开始 / 交界 / 结束）。"""
    doc = demo()
    doc["flow"] = {
        "nodes": [
            {"id": "N20", "label": "开始", "role": "start", "areaId": "A1"},
            {"id": "N21", "label": "箱庭一", "type": "explore", "areaId": "A1", "seconds": 60},
            {"id": "N22", "label": "交界", "role": "junction", "areaId": "A2"},
            {"id": "N23", "label": "箱庭二", "type": "explore", "areaId": "A2", "seconds": 60},
            {"id": "N24", "label": "结束", "role": "end", "areaId": "A2"},
        ],
        "edges": [
            {"from": "N20", "to": "N21", "route": "main"},
            {"from": "N21", "to": "N22", "route": "main"},
            {"from": "N22", "to": "N23", "route": "main"},
            {"from": "N23", "to": "N24", "route": "main"},
        ],
    }
    return doc


def spatial_doc() -> dict:
    """西 / 中枢 / 东三个区域 + 5 个节点：测 spatial 的区域位置映射与同区散开。"""
    return {
        "meta": {"name": "spatial-demo"},
        "areas": [
            {"id": "WEST", "name": "西庭", "aabb": [0, 80, -30, 30, 0, 4]},
            {"id": "EAST", "name": "东庭", "aabb": [400, 480, -30, 30, 0, 4]},
            {"id": "CORE", "name": "中枢", "aabb": [150, 250, -60, 60, 0, 10]},
        ],
        "flow": {
            "layout": "spatial",
            "nodes": [
                {"id": "W1", "label": "西侧", "type": "explore",
                 "areaId": "WEST", "seconds": 30},
                {"id": "E1", "label": "东侧", "type": "explore",
                 "areaId": "EAST", "seconds": 30},
                {"id": "C1", "label": "中枢甲", "type": "rest",
                 "areaId": "CORE", "seconds": 20},
                {"id": "C2", "label": "中枢乙", "type": "combat",
                 "areaId": "CORE", "seconds": 20},
                {"id": "C3", "label": "中枢丙", "type": "explore",
                 "areaId": "CORE", "seconds": 20},
            ],
            "edges": [
                {"from": "W1", "to": "C1", "route": "main"},
                {"from": "C1", "to": "C2", "route": "secondary"},
                {"from": "C2", "to": "C3", "route": "special", "direction": "two-way"},
                {"from": "C3", "to": "E1", "route": "main", "label": "去东庭"},
            ],
        },
    }


def single_node_edges_doc(count: int) -> dict:
    """单节点 count 条边（叶子区域均匀分布在半径 260m 的圆上）。"""
    areas = [{"id": "HUB", "aabb": [0, 20, 0, 20, 0, 10]}]
    nodes = [{"id": "H0", "label": "hub", "areaId": "HUB"}]
    edges = []
    for order in range(count):
        angle = 2.0 * math.pi * order / count
        cx = 260.0 * math.cos(angle)
        cy = 260.0 * math.sin(angle)
        area_id = "A_%d" % order
        node_id = "L_%d" % order
        areas.append({"id": area_id,
                      "aabb": [cx - 10.0, cx + 10.0, cy - 10.0, cy + 10.0, 0, 10]})
        nodes.append({"id": node_id, "label": str(order), "areaId": area_id})
        edges.append({"from": "H0", "to": node_id, "route": "main"})
    return {
        "meta": {"name": "single-node-edges"},
        "areas": areas,
        "flow": {"layout": "spatial", "nodes": nodes, "edges": edges},
    }


def single_node_eight_edges_doc() -> dict:
    return single_node_edges_doc(8)


def single_node_ten_edges_doc() -> dict:
    return single_node_edges_doc(10)


def dense_hub_doc() -> dict:
    """更密 hub：A1 一个区域 7 个节点 + A2 上下层 1 个节点，8 节点全连成 28 条边。"""
    doc = hub_cluster_doc()
    nodes = doc["flow"]["nodes"]
    doc["flow"] = dict(doc["flow"])
    doc["flow"]["edges"] = [
        {"from": left["id"], "to": right["id"], "route": "main"}
        for left, right in itertools.combinations(nodes, 2)]
    return doc


def node_rect(doc: dict, positions: dict, node_id: str):
    node = next(n for n in doc["flow"]["nodes"] if n["id"] == node_id)
    w, h = gen_flow.node_size(node)
    x, y = positions[node_id]
    return (x, y, w, h)


def rects_overlap(a, b) -> bool:
    return (a[0] < b[0] + b[2] and b[0] < a[0] + a[2]
            and a[1] < b[1] + b[3] and b[1] < a[1] + a[3])


def rect_gap(a, b) -> float:
    """两个矩形 (x, y, w, h) 的边到边间距；相交时为 0。"""
    dx = max(0.0, max(a[0], b[0]) - min(a[0] + a[2], b[0] + b[2]))
    dy = max(0.0, max(a[1], b[1]) - min(a[1] + a[3], b[1] + b[3]))
    return math.hypot(dx, dy)


def forced_gap_violations(doc: dict, positions: dict):
    """强制间距违例：任意两节点需 gap_x ≥ NODE_W-2 或 gap_y ≥ NODE_H-2。"""
    nodes = [node for node in doc["flow"]["nodes"] if node.get("id")]
    rects = {node["id"]: node_rect(doc, positions, node["id"]) for node in nodes}
    ids = list(rects)
    bad = []
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            left, right = rects[ids[i]], rects[ids[j]]
            gap_x = max(left[0], right[0]) - min(left[0] + left[2], right[0] + right[2])
            gap_y = max(left[1], right[1]) - min(left[1] + left[3], right[1] + right[3])
            if (gap_x < gen_flow.SPATIAL_NODE_GAP_X_PX - 2.0 and
                    gap_y < gen_flow.SPATIAL_NODE_GAP_Y_PX - 2.0):
                bad.append((ids[i], ids[j], round(gap_x, 1), round(gap_y, 1)))
    return bad


def group_boxes_of(doc: dict, positions: dict):
    nodes = [node for node in doc["flow"]["nodes"] if node.get("id")]
    return gen_flow._spatial_group_boxes(doc, nodes, positions)


def rect_contains(outer, inner, tol: float = 0.01) -> bool:
    """outer / inner 都是 (x, y, w, h)。"""
    return (outer[0] <= inner[0] + tol and outer[1] <= inner[1] + tol and
            outer[0] + outer[2] >= inner[0] + inner[2] - tol and
            outer[1] + outer[3] >= inner[1] + inner[3] - tol)


def spacing_doc(areas, nodes) -> dict:
    """构造极简 spatial doc：areas = [(id, aabb)]，nodes = [(id, areaId)]。"""
    return {
        "meta": {"name": "spacing-demo"},
        "areas": [{"id": area_id, "aabb": box} for area_id, box in areas],
        "flow": {
            "layout": "spatial",
            "nodes": [{"id": node_id, "label": node_id, "areaId": area_id}
                      for node_id, area_id in nodes],
            "edges": [],
        },
    }


def spatial_paths(svg: str):
    """解析 spatial SVG 的 (edge_index, 折线点列表)；靠 data-edge-index 识别边。"""
    paths = []
    pattern = re.compile(r'<path d="([^"]+)"[^>]*data-edge-index="(\d+)"')
    for match in pattern.finditer(svg):
        numbers = [float(value) for value in
                   re.findall(r"-?\d+(?:\.\d+)?", match.group(1))]
        points = list(zip(numbers[0::2], numbers[1::2]))
        paths.append((int(match.group(2)), points))
    return paths


def point_inside_rect(point, rect, shrink: float = 1.0) -> bool:
    """点是否落在收缩 shrink 后的矩形内（用于「端点不在节点内部」断言）。"""
    x, y = point
    rx, ry, rw, rh = rect
    return rx + shrink < x < rx + rw - shrink and ry + shrink < y < ry + rh - shrink


def segment_hits_rect(p, q, rect, shrink: float = 1.0) -> bool:
    """线段是否穿过收缩 shrink 后的矩形（Liang-Barsky；用于「不穿节点」断言）。"""
    x0, y0 = p
    x1, y1 = q
    rx, ry, rw, rh = rect
    rx += shrink
    ry += shrink
    rw -= 2 * shrink
    rh -= 2 * shrink
    if rw <= 0 or rh <= 0:
        return False
    dx, dy = x1 - x0, y1 - y0
    t0, t1 = 0.0, 1.0
    for edge_p, edge_q in ((-dx, x0 - rx), (dx, rx + rw - x0),
                           (-dy, y0 - ry), (dy, ry + rh - y0)):
        if abs(edge_p) < 1e-12:
            if edge_q < 0:
                return False
            continue
        ratio = edge_q / edge_p
        if edge_p < 0:
            if ratio > t1:
                return False
            if ratio > t0:
                t0 = ratio
        else:
            if ratio < t0:
                return False
            if ratio < t1:
                t1 = ratio
    return t1 - t0 > 1e-9


def hub_cluster_doc() -> dict:
    """血坛 Hub：A1 一个区域 7 个节点 + A2 上下层区域 1 个节点，共 9 条边。"""
    nodes = [{"id": "N%d" % i, "label": "节点%d" % i, "areaId": "A1",
              "seconds": 30, "intensity": 2} for i in range(1, 8)]
    nodes.append({"id": "H1", "label": "血坛", "areaId": "A2",
                  "seconds": 60, "intensity": 4})
    edges = [
        {"from": "N5", "to": "N2", "route": "main"},
        {"from": "N2", "to": "N7", "route": "main"},
        {"from": "N7", "to": "N4", "route": "secondary"},
        {"from": "N4", "to": "N1", "route": "main"},
        {"from": "N1", "to": "N6", "route": "special"},
        {"from": "N6", "to": "N3", "route": "main"},
        {"from": "N3", "to": "N5", "route": "secondary"},
        {"from": "H1", "to": "N3", "route": "main", "direction": "two-way"},
        {"from": "N5", "to": "N7", "route": "special", "direction": "two-way"},
    ]
    return {
        "meta": {"name": "hub-cluster"},
        "areas": [
            {"id": "A1", "aabb": [0, 200, -100, 100, 0, 20]},
            {"id": "A2", "aabb": [60, 140, -40, 40, 20, 36]},
        ],
        "flow": {"layout": "spatial", "nodes": nodes, "edges": edges},
    }


class LayoutTest(unittest.TestCase):
    def test_positions_are_vertical_layers(self):
        doc = demo()
        positions = gen_flow.layout(doc)
        self.assertEqual(len(doc["flow"]["nodes"]), len(positions))
        x1, y1 = positions["N1"]
        x2, y2 = positions["N2"]
        self.assertAlmostEqual(x1, x2)          # 主线同一列
        self.assertGreater(y2, y1)              # 下一个节点在下方

    def test_branch_node_is_offset_to_side_column(self):
        doc = demo()
        positions = gen_flow.layout(doc)
        # demo 的 N4→N6 跨过 N5；N5 应挪到侧列，避免被连线穿过
        self.assertGreater(positions["N5"][0], positions["N4"][0])
        self.assertAlmostEqual(positions["N4"][0], positions["N6"][0])

    def test_canvas_size_positive(self):
        doc = demo()
        width, height = gen_flow.canvas_size(doc, gen_flow.layout(doc))
        self.assertGreater(width, 200)
        self.assertGreater(height, 200)

    def test_cyclic_flow_does_not_blow_up(self):
        # 箱庭是回环结构：分层必须收敛，不能指数级展开
        positions = gen_flow.layout(hako(), "layered")
        self.assertEqual(len(hako()["flow"]["nodes"]), len(positions))


class NodeStyleTest(unittest.TestCase):
    def test_section_boundaries_are_circles(self):
        cells = drawio_cells(demo())
        ellipses = [c for c in cells if "ellipse" in (c.get("style") or "")]
        self.assertEqual(2, len(ellipses), "单段落应有开始/结束 2 个圆节点")
        values = " ".join(c.get("value") or "" for c in ellipses)
        self.assertIn("z 0~8m", values)    # 开始圆节点带 A1 高度
        self.assertIn("z 4~16m", values)   # 结束圆节点带 A4 高度

    def test_two_adjacent_sections_have_three_circles(self):
        cells = drawio_cells(two_section_doc())
        ellipses = [c for c in cells if "ellipse" in (c.get("style") or "")]
        self.assertEqual(3, len(ellipses), "两个箱庭相邻应有开始/交界/结束 3 个圆")

    def test_node_captions_have_no_id(self):
        cells = drawio_cells(demo())
        values = [c.get("value") or "" for c in cells if c.get("vertex") == "1"]
        joined = "\n".join(values)
        self.assertIn("进入庭院", joined)
        self.assertNotIn("N1", joined)
        self.assertNotIn("N9", joined)

    def test_captions_show_area_z_range(self):
        svg = gen_flow.to_svg(demo())
        self.assertIn("z 0~8m", svg)     # A1 的高度范围
        self.assertIn("z 4~16m", svg)    # A4 的高度范围

    def test_node_height_replaces_area_z(self):
        """节点手填 height 时第二行写 `高30m`，不再写区域 Z 范围（一个节点一个高度口径）。"""
        doc = demo()
        for node in doc["flow"]["nodes"]:
            if node.get("id") == "N1":
                node["height"] = 30
            if node.get("id") == "N0":
                node["height"] = 12
        cells = drawio_cells(doc)
        n1 = [c for c in cells if c.get("id") == "node-N1"][0].get("value") or ""
        n0 = [c for c in cells if c.get("id") == "node-N0"][0].get("value") or ""
        self.assertIn("高30m", n1)
        self.assertNotIn("z 0~8m", n1)
        self.assertIn("高12m", n0, "圆节点也用手填高度")
        self.assertNotIn("z 0~8m", n0)

    def test_node_height_range_replaces_area_z(self):
        """手填区间 `heightMin/heightMax` → `高0~8m`；单值仍写 `高10m`。"""
        doc = demo()
        for node in doc["flow"]["nodes"]:
            if node.get("id") == "N1":
                node.pop("height", None)
                node["heightMin"] = 0
                node["heightMax"] = 8
            if node.get("id") == "N0":
                node["height"] = 12
        cells = drawio_cells(doc)
        n1 = [c for c in cells if c.get("id") == "node-N1"][0].get("value") or ""
        n0 = [c for c in cells if c.get("id") == "node-N0"][0].get("value") or ""
        self.assertIn("高0~8m", n1)
        self.assertNotIn("z 0~8m", n1)
        self.assertIn("高12m", n0)

    def test_key_and_lock_meta(self):
        cells = drawio_cells(locks())
        values = " ".join(c.get("value") or "" for c in cells if c.get("vertex") == "1")
        self.assertIn("钥匙 A", values)
        self.assertIn("钥匙 B", values)
        self.assertIn("钥匙 C", values)
        self.assertIn("需 A", values)
        self.assertIn("需 B+C", values)
        self.assertNotIn("N2 ·", values)   # 标注不带编号


class AccessColorTest(unittest.TestCase):
    """流程图不按锁上色：锁图在阶段 12 落点，节点颜色只表示角色 / Hub / 路线等级。"""

    def test_no_lock_colors_on_nodes(self):
        doc = locks()     # 带锁钥数据也不上色
        cells = drawio_cells(doc)
        palettes = [item["stroke"] for item in gen_flow.ACCESS_PALETTE]
        for cell in cells:
            if not (cell.get("id") or "").startswith("node-"):
                continue
            style = cell.get("style") or ""
            for stroke in palettes:
                self.assertNotIn(stroke, style, "节点不应出现锁钥配色")

    def test_legend_says_no_lock_coloring(self):
        svg = gen_flow.to_svg(locks())
        self.assertIn("流程图不按锁上色", svg)
        self.assertNotIn("石门：需 A", svg)
        self.assertIn("高度：节点标注末尾", svg)

    def test_unbound_key_is_neutral(self):
        doc = demo()
        doc["flow"]["nodes"].append({
            "id": "N50", "label": "孤钥", "type": "explore", "areaId": "A1",
            "seconds": 10, "access": {"kind": "key", "id": "Z"},
        })
        cells = drawio_cells(doc)
        styles = {c.get("id"): c.get("style") or "" for c in cells}
        self.assertIn(gen_flow.ACCESS_UNBOUND["stroke"], styles["node-N50"])

    def test_hub_stays_highlighted(self):
        cells = drawio_cells(hako(), "radial")
        hubs = [c for c in cells if c.get("value") and "中央庭院" in (c.get("value") or "")
                and gen_flow.COLORS["hubStroke"] in (c.get("style") or "")]
        self.assertEqual(1, len(hubs))


class EdgeStyleTest(unittest.TestCase):
    def test_secondary_edges_are_dashed(self):
        cells = drawio_cells(demo())
        dashed = [c for c in cells if "dashPattern=6 4" in (c.get("style") or "")]
        self.assertEqual(2, len(dashed), "demo 的侧翼两段是次要路线（虚线）")

    def test_special_edges_are_dotted(self):
        cells = drawio_cells(hako(), "radial")
        dotted = [c for c in cells if "dashPattern=2 4" in (c.get("style") or "")]
        self.assertEqual(3, len(dotted), "跳下回廊/地下暗渠/钟楼俯瞰口等特殊路线为点线")

    def test_two_way_edges_have_start_arrow(self):
        cells = drawio_cells(hako(), "radial")
        both = [c for c in cells if "startArrow=block" in (c.get("style") or "")]
        expected = sum(1 for e in hako()["flow"]["edges"]
                       if gen_flow.direction_of(e) == "two-way")
        self.assertEqual(expected, len(both))

    def test_legacy_kind_is_migrated(self):
        doc = demo()
        doc["flow"]["edges"].append({"from": "N6", "to": "N4", "kind": "return"})
        self.assertEqual("secondary", gen_flow.route_of(doc["flow"]["edges"][-1]))
        self.assertEqual("two-way", gen_flow.direction_of(doc["flow"]["edges"][-1]))

    def test_legend_is_exported(self):
        svg = gen_flow.to_svg(demo())
        for phrase in ("主要路线（实线）", "次要路线（虚线）", "特殊路线", "圆形：段落开头",
                       "高度：节点标注末尾", "流程图不按锁上色"):
            self.assertIn(phrase, svg)


class SvgTest(unittest.TestCase):
    def test_svg(self):
        svg = gen_flow.to_svg(demo())
        self.assertTrue(svg.startswith("<svg"))
        self.assertIn("进入庭院", svg)
        self.assertIn("marker-end", svg)
        ET.fromstring(svg)

    def test_svg_double_arrow(self):
        svg = gen_flow.to_svg(hako(), "radial")
        self.assertIn("marker-start", svg)


class TextFormatsTest(unittest.TestCase):
    def test_mermaid(self):
        text = gen_flow.to_mermaid(demo())
        self.assertTrue(text.startswith("flowchart LR"))
        self.assertIn('(("关卡开始', text)      # 圆节点
        self.assertIn("z 0~8m", text)            # 圆节点也标区域高度
        self.assertIn("linkStyle", text)           # 次要路线用虚线
        self.assertIn("N1", text)                  # id 只做 Mermaid 标识，不进标注
        self.assertNotIn("<br/>N", text)           # 标注里没有 N1/N10 编号
        self.assertNotIn("分支", text)              # 不再自动生成类别标签

    def test_mermaid_two_way(self):
        text = gen_flow.to_mermaid(hako(), "radial")
        self.assertIn("<-->", text)

    def test_markdown(self):
        text = gen_flow.to_markdown(demo())
        self.assertIn("```mermaid", text)
        self.assertIn("总时长", text)
        self.assertIn("图例", text)


class SectionsLayoutTest(unittest.TestCase):
    """多段紧凑箱庭：按段落边界圆节点切段，每段一个局部中心。"""

    def test_positions_cover_all_nodes(self):
        doc = hubn()
        positions = gen_flow.layout_sections(doc)
        self.assertEqual(len(doc["flow"]["nodes"]), len(positions))
        # 三个段落：开始最上、结束最下
        self.assertLess(positions["N0"][1], positions["N1"][1])
        self.assertGreater(positions["N20"][1], positions["N19"][1])

    def test_section_centers_are_detected(self):
        centers = gen_flow.section_centers(hubn())
        self.assertEqual({"N2", "N7", "N14"}, centers)

    def test_section_centers_are_highlighted(self):
        cells = drawio_cells(hubn(), "sections")
        hubs = gen_flow.COLORS["hubStroke"]
        styles = {c.get("id"): c.get("style") or "" for c in cells}
        for nid in ("N2", "N7", "N14"):
            self.assertIn(hubs, styles["node-" + nid])
        self.assertNotIn(hubs, styles["node-N1"])

    def test_fallback_to_layered_without_boundaries(self):
        doc = demo()
        doc["flow"]["nodes"] = [n for n in doc["flow"]["nodes"] if not gen_flow.is_boundary(n)]
        positions = gen_flow.layout_sections(doc)
        self.assertEqual(gen_flow.layout_layered(doc), positions)

    def test_cli_reads_sections_layout_from_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "hubn.svg"
            code = gen_flow.main([str(HUBN), "--out", str(out)])
            self.assertEqual(0, code)
            text = out.read_text(encoding="utf-8")
            self.assertIn("蓝框：Hub / 段内局部中心", text)


class RadialTest(unittest.TestCase):
    def test_angles_are_respected(self):
        positions = gen_flow.layout_radial(hako())
        east, west, north = positions["N3"], positions["N5"], positions["N7"]
        hub = positions["N2"]
        self.assertGreater(east[0], hub[0])     # 东在右
        self.assertLess(west[0], hub[0])        # 西在左
        self.assertLess(north[1], hub[1])       # 北在上

    def test_return_edges_do_not_collapse_layers(self):
        positions = gen_flow.layout_radial(hako())
        # N6 通过捷径边直连 Hub，但分层只走实线，不能和 N1 叠在一起
        self.assertNotEqual(positions["N1"], positions["N6"])
        self.assertNotEqual(positions["N4"], positions["N8"])

    def test_boundary_circles_sit_outside_neighbours(self):
        import math

        doc = hako()
        positions = gen_flow.layout_radial(doc)
        by_id = {n["id"]: n for n in doc["flow"]["nodes"]}
        hub_x = positions["N2"][0] + gen_flow.NODE_W / 2.0
        hub_y = positions["N2"][1] + gen_flow.NODE_H / 2.0

        def center(nid):
            w, h = gen_flow.node_size(by_id[nid])
            x, y = positions[nid]
            return x + w / 2.0, y + h / 2.0

        def polar(nid):
            cx, cy = center(nid)
            return (math.hypot(cx - hub_x, cy - hub_y),
                    math.degrees(math.atan2(cy - hub_y, cx - hub_x)))

        for circle, neighbour in (("N10", "N1"), ("N11", "N9")):
            r_circle, a_circle = polar(circle)
            r_neighbour, a_neighbour = polar(neighbour)
            self.assertGreater(r_circle, r_neighbour, "%s 应比 %s 更靠外" % (circle, neighbour))
            self.assertAlmostEqual(a_circle, a_neighbour, places=1,
                                   msg="%s 应与 %s 同方位" % (circle, neighbour))

    def test_radial_svg_uses_straight_edges_and_labels(self):
        svg = gen_flow.to_svg(hako(), "radial")
        self.assertIn("捷径门", svg)
        self.assertIn(" L ", svg)

    def test_radial_drawio_uses_straight_style(self):
        xml = gen_flow.to_drawio(hako(), "radial")
        self.assertIn("edgeStyle=none", xml)

    def test_cli_reads_layout_from_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "hako.svg"
            code = gen_flow.main([str(HAKO), "--out", str(out)])
            self.assertEqual(0, code)
            text = out.read_text(encoding="utf-8")
            self.assertIn(" L ", text)  # 数据里 flow.layout=radial，CLI 应自动采用


class SpatialLayoutTest(unittest.TestCase):
    """spatial 布局：节点位置 = 该节拍所属区域在关卡平面上的位置（areas.aabb）。"""

    def test_west_area_node_is_left_of_east_area_node(self):
        positions = gen_flow.layout_spatial(spatial_doc())
        self.assertLess(positions["W1"][0], positions["E1"][0],
                        "WEST 在西边，节点 x 应更小")

    def test_forced_node_spacing_dense_doc(self):
        doc = spacing_doc(
            [("A1", [0, 200, -100, 100, 0, 20]),
             ("A2", [60, 140, -40, 40, 20, 36]),
             ("B1", [400, 560, -100, 100, 0, 10])],
            [("N%d" % i, "A1") for i in range(1, 8)] +
            [("H1", "A2"), ("E1", "B1"), ("E2", "B1")])
        positions = gen_flow.layout_spatial(doc)
        self.assertEqual(len(positions), 10)
        self.assertEqual([], forced_gap_violations(doc, positions),
                         "任意两节点必须 gap_x≥230 或 gap_y≥66（2px 容差）")

    def test_dense_cluster_does_not_blow_up_canvas(self):
        """长条关卡：节点不能再被单向推出去把画布撑成竖长条、中间留大片空白。"""
        areas = [("A1", [0, 40, -10, 10, 0, 6]), ("A2", [40, 90, -12, 12, 0, 8]),
                 ("A3", [90, 120, -10, 10, 0, 8]), ("A4", [120, 180, -15, 15, 0, 10]),
                 ("A5", [200, 230, -20, 15, 0, 14]), ("A6", [180, 200, -35, -18, 0, 8]),
                 ("A7", [150, 190, 15, 45, -12, 0]), ("A8", [120, 148, -33, -15, 0, 6]),
                 ("A9", [128, 148, 15, 29, 0, 5]), ("A10", [185, 209, 15, 31, 0, 6]),
                 ("A11", [90, 116, -28, -12, 0, 10]), ("A12", [275, 325, -18, 18, 0, 14]),
                 ("A13", [230, 275, -15, 15, 0, 10]), ("A14", [325, 360, -14, 14, 0, 12]),
                 ("A15", [325, 360, -14, 14, 12, 36]), ("A16", [325, 365, -20, 20, 36, 48]),
                 ("A17", [275, 305, 18, 30, 8, 16])]
        seq = ["A1", "A1", "A2", "A2", "A3", "A4", "A4", "A4", "A5", "A5", "A6",
               "A13", "A12", "A12", "A14", "A15", "A16", "A16", "A11", "A8", "A9",
               "A10", "A7", "A17"]
        doc = spacing_doc(areas, [("N%d" % i, area) for i, area in enumerate(seq)])
        positions = gen_flow.layout_spatial(doc)
        self.assertEqual([], forced_gap_violations(doc, positions),
                         "画布有界后仍要满足强制间距")
        world = gen_flow._spatial_world(doc)
        max_scale_y = world[4] * max(gen_flow.SPATIAL_VERTICAL_FACTORS)
        # 世界画布（节点被夹住的范围）+ 画布外留边 MARGIN，就是 canvas_size 的上限
        limit_w = (world[1] - world[0]) * world[4] + 3.0 * gen_flow.MARGIN
        limit_h = (world[3] - world[2]) * max_scale_y + 3.0 * gen_flow.MARGIN
        width, height = gen_flow.canvas_size(doc, positions)
        self.assertLessEqual(width, limit_w + 1.0, "画布宽度不应超出世界画布")
        self.assertLessEqual(height, limit_h + 1.0,
                             "画布高度不应超出世界画布（Y 拉伸上限内）")

    def test_cluster_overlapping_areas_merge(self):
        doc = spacing_doc(
            [("A", [0, 100, -50, 50, 0, 10]), ("B", [50, 150, -50, 50, 5, 15])],
            [("a", "A"), ("b", "B")])
        groups = gen_flow._spatial_groups(doc, doc["flow"]["nodes"])
        self.assertEqual(1, len(groups), "XY 投影重叠的区域应合并进同一框")

    def test_cluster_touching_areas_do_not_merge(self):
        doc = spacing_doc(
            [("A", [0, 100, -50, 50, 0, 10]), ("B", [100, 200, -50, 50, 0, 10])],
            [("a", "A"), ("b", "B")])
        self.assertFalse(gen_flow._areas_overlap_xy(doc["areas"][0], doc["areas"][1]))
        groups = gen_flow._spatial_groups(doc, doc["flow"]["nodes"])
        self.assertEqual(2, len(groups), "仅边界相切 / 相邻的区域不合并")

    def test_cluster_center_distance_merges(self):
        # 两块高瘦区域只隔 1 m：XY 不相交，但中心距 11 ≤ 0.5×min(对角线≈400) → 合并
        doc = spacing_doc(
            [("A", [0, 10, -200, 200, 0, 10]), ("B", [11, 21, -200, 200, 0, 10])],
            [("a", "A"), ("b", "B")])
        self.assertFalse(gen_flow._areas_overlap_xy(doc["areas"][0], doc["areas"][1]))
        groups = gen_flow._spatial_groups(doc, doc["flow"]["nodes"])
        self.assertEqual(1, len(groups), "中心距 ≤ 0.5×min(对角线) 的区域应合并")

    def test_nodes_without_area_each_own_group(self):
        doc = spacing_doc(
            [("A", [0, 100, -50, 50, 0, 10])],
            [("with_area", "A"), ("missing", "NOPE"), ("no_area", None)])
        groups = gen_flow._spatial_groups(doc, doc["flow"]["nodes"])
        self.assertEqual(3, len(groups), "没有可用 areaId/AABB 的节点各自单独成组")

    def test_group_boxes_contain_nodes_and_header(self):
        doc = spacing_doc(
            [("A", [0, 100, -50, 50, 0, 10]), ("B", [300, 400, -50, 50, 0, 10])],
            [("a", "A"), ("b", "B")])
        positions = gen_flow.layout_spatial(doc)
        boxes = group_boxes_of(doc, positions)
        self.assertEqual(2, len(boxes))
        for item in boxes:
            member_rects = [node_rect(doc, positions, node["id"])
                            for node in item["group"]["nodes"]]
            self.assertTrue(member_rects)
            box = item["box"]
            for rect in member_rects:
                self.assertTrue(rect_contains(box, rect),
                                "分组框应包住组内所有节点")
            min_y = min(rect[1] for rect in member_rects)
            self.assertAlmostEqual(box[1] + gen_flow.SPATIAL_GROUP_PAD_PX +
                                   gen_flow.SPATIAL_GROUP_HEADER_PX, min_y, places=2,
                                   msg="框顶部应留出 header 区")

    def test_group_box_titles_have_area_and_z(self):
        doc = spacing_doc(
            [("A1", [0, 100, -50, 50, 0, 10]),
             ("A2", [50, 150, -50, 50, 20, 36]),
             ("B1", [400, 500, -50, 50, -8, 2])],
            [("a", "A1"), ("b", "A2"), ("c", "B1")])
        positions = gen_flow.layout_spatial(doc)
        titles = [item["title"] for item in group_boxes_of(doc, positions)]
        merged = [title for title in titles if "A1" in title][0]
        self.assertIn("A2", merged)
        self.assertIn("／", merged)
        for title in titles:
            self.assertRegex(title, r"z -?\d+(\.\d+)?~-?\d+(\.\d+)?m",
                             "框标题必须带区域 z 范围（供后续开发）")

    def test_planar_offset_inside_group(self):
        doc = spacing_doc(
            [("L", [0, 100, -50, 50, 0, 10]), ("R", [300, 400, -50, 50, 0, 10])],
            [("left", "L"), ("right", "R")])
        positions = gen_flow.layout_spatial(doc)
        left_rect = node_rect(doc, positions, "left")
        right_rect = node_rect(doc, positions, "right")
        left_center = left_rect[0] + left_rect[2] / 2.0
        right_center = right_rect[0] + right_rect[2] / 2.0
        self.assertLess(left_center, right_center,
                        "框内节点仍应反映区域中心的左右关系")

    def test_group_box_gaps_and_no_overlap(self):
        doc = spacing_doc(
            [("A", [0, 100, -50, 50, 0, 10]),
             ("B", [300, 400, -50, 50, 0, 10]),
             ("C", [600, 700, -50, 50, 0, 10])],
            [("a", "A"), ("b", "B"), ("c", "C")])
        positions = gen_flow.layout_spatial(doc)
        boxes = [item["box"] for item in group_boxes_of(doc, positions)]
        self.assertEqual(3, len(boxes))
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                left, right = boxes[i], boxes[j]
                gap_x = max(left[0], right[0]) - min(left[0] + left[2],
                                                     right[0] + right[2])
                gap_y = max(left[1], right[1]) - min(left[1] + left[3],
                                                     right[1] + right[3])
                self.assertTrue(gap_x >= gen_flow.SPATIAL_GROUP_GAP_PX - 2.0 or
                                gap_y >= gen_flow.SPATIAL_GROUP_GAP_PX - 2.0,
                                "框间距应 ≥40-2 px")
                self.assertFalse(rects_overlap(left, right), "框之间不应重叠")

    def test_areas_overlap_xy(self):
        a = [0, 100, -50, 50, 0, 10]
        b = [50, 150, 0, 80, 10, 20]
        self.assertTrue(gen_flow._areas_overlap_xy(a, b))
        self.assertTrue(gen_flow._areas_overlap_xy({"aabb": a}, {"aabb": b}))
        # 仅边界相切不算重叠
        self.assertFalse(gen_flow._areas_overlap_xy(a, [100, 200, -50, 50, 0, 10]))
        self.assertFalse(gen_flow._areas_overlap_xy(a, [200, 300, -50, 50, 0, 10]))
        # AABB 缺失 / 非法 → 不视为重叠
        self.assertFalse(gen_flow._areas_overlap_xy(None, a))
        self.assertFalse(gen_flow._areas_overlap_xy([0, 100], a))
        self.assertFalse(gen_flow._areas_overlap_xy([100, 0, -50, 50, 0, 10], a))
        self.assertFalse(gen_flow._areas_overlap_xy([0, 100, -50, 50, 10, 0], a))

    def test_spatial_legend_mentions_box_and_spacing(self):
        text = gen_flow.SPATIAL_LEGEND_TEXT
        for phrase in ("框", "z 范围", "节点间距", "一个节点宽或高"):
            self.assertIn(phrase, text)
        self.assertIn(text, gen_flow.to_svg(spatial_doc(), "spatial"))
        self.assertIn(text, gen_flow.to_drawio(spatial_doc(), "spatial"))

    def test_ui_xy_overrides_area_center(self):
        doc = spatial_doc()
        # 西侧节点的锚点手动改到东庭北侧（世界 440,30）：应明显靠近那里而不是 WEST 中心
        doc["flow"]["nodes"][0]["ui"] = {"xy": [440, 30]}
        positions = gen_flow.layout_spatial(doc)
        x, y = positions["W1"]
        # 世界范围 [-10,490] x [-70,70]；scale 由常量推导：clamp(REF/world_w, MIN, MAX)
        scale = min(max(gen_flow.SPATIAL_SCALE_REF_PX / 500.0,
                        gen_flow.SPATIAL_SCALE_MIN), gen_flow.SPATIAL_SCALE_MAX)
        expected_x = gen_flow.MARGIN + (440.0 + 10.0) * scale - gen_flow.NODE_W / 2.0
        expected_y = gen_flow.MARGIN + (70.0 - 30.0) * scale - gen_flow.NODE_H / 2.0
        # 分组框之间避让可能整体平移十几像素，但节点仍应明显靠近 ui.xy 覆盖点
        self.assertLessEqual(abs(x - expected_x), 60.0)
        self.assertLessEqual(abs(y - expected_y), 60.0)
        west_center_x = gen_flow.MARGIN + (40.0 + 10.0) * scale
        self.assertGreater(abs(x - west_center_x), 1000.0,
                           "应靠近东庭，而不是 WEST 区域中心")
        # 非法 ui.xy（非数字 / 长度不足）要忽略，回到区域 AABB 中心
        bad = spatial_doc()
        bad["flow"]["nodes"][0]["ui"] = {"xy": ["x", None]}
        self.assertEqual(gen_flow.layout_spatial(spatial_doc())["W1"],
                         gen_flow.layout_spatial(bad)["W1"])

    def test_falls_back_to_layered_without_usable_areas(self):
        doc = spatial_doc()
        doc["areas"] = []
        self.assertEqual(gen_flow.layout_layered(doc), gen_flow.layout_spatial(doc))
        doc["areas"] = [{"id": "BAD", "aabb": [10, 0, 0, 10, 0, 1]}]   # xmin ≥ xmax
        self.assertEqual(gen_flow.layout_layered(doc), gen_flow.layout_spatial(doc))

    def test_layout_is_deterministic(self):
        doc = spatial_doc()
        self.assertEqual(gen_flow.layout_spatial(doc), gen_flow.layout_spatial(doc))

    def test_svg_spatial_edges_are_orthogonal_polylines_before_nodes(self):
        svg = gen_flow.to_svg(spatial_doc(), "spatial")
        self.assertNotIn(" Q ", svg, "spatial 不再画二次贝塞尔")
        self.assertIn(" L ", svg)
        self.assertEqual(4, len(spatial_paths(svg)), "4 条边都应画成折线 path")
        self.assertLess(svg.index('data-edge-index="'), svg.index("<g><title>"),
                        "应先画边、后画节点（节点压住连线）")
        self.assertIn('stroke-linejoin="round"', svg)
        self.assertIn("marker-end", svg)
        self.assertIn("marker-start", svg)        # 双向边沿用现有箭头逻辑

    def test_spatial_edge_endpoints_on_node_boundaries(self):
        doc = spatial_doc()
        positions = gen_flow.layout_spatial(doc)
        rects = {node["id"]: node_rect(doc, positions, node["id"])
                 for node in doc["flow"]["nodes"]}
        paths = spatial_paths(gen_flow.to_svg(doc, "spatial"))
        self.assertEqual(len(doc["flow"]["edges"]), len(paths))
        for index, points in paths:
            self.assertGreaterEqual(len(points), 2)
            for endpoint in (points[0], points[-1]):
                for nid, rect in rects.items():
                    self.assertFalse(
                        point_inside_rect(endpoint, rect),
                        "边 %d 的端点 %s 落在节点 %s 内部（应从边界出发）" % (
                            index, endpoint, nid))

    def test_spatial_hub_edges_avoid_non_endpoint_nodes(self):
        doc = hub_cluster_doc()
        self.assertEqual(7, sum(1 for n in doc["flow"]["nodes"]
                                if n["areaId"] == "A1"))
        self.assertTrue(gen_flow._areas_overlap_xy(
            doc["areas"][0], doc["areas"][1]), "A1/A2 应 XY 投影重叠（上下层）")
        positions = gen_flow.layout_spatial(doc)
        rects = {node["id"]: node_rect(doc, positions, node["id"])
                 for node in doc["flow"]["nodes"]}
        paths = spatial_paths(gen_flow.to_svg(doc, "spatial"))
        self.assertEqual(len(doc["flow"]["edges"]), len(paths))
        crossing = 0
        folded = 0
        for index, points in paths:
            edge = doc["flow"]["edges"][index]
            if len(points) > 2:
                folded += 1
            for nid, rect in rects.items():
                if nid in (edge["from"], edge["to"]):
                    continue
                for start, end in zip(points, points[1:]):
                    if segment_hits_rect(start, end, rect):
                        crossing += 1
        self.assertEqual(0, crossing, "spatial 连线不应穿过非端点节点（hub 簇）")
        self.assertGreaterEqual(folded, 1, "hub 簇里至少应有一条边折线绕行")

    def test_spatial_dense_hub_edges_avoid_nodes(self):
        doc = dense_hub_doc()
        self.assertEqual(7, sum(1 for n in doc["flow"]["nodes"]
                                if n["areaId"] == "A1"))
        self.assertEqual(28, len(doc["flow"]["edges"]))
        positions = gen_flow.layout_spatial(doc)
        rects = {node["id"]: node_rect(doc, positions, node["id"])
                 for node in doc["flow"]["nodes"]}
        paths = spatial_paths(gen_flow.to_svg(doc, "spatial"))
        self.assertEqual(28, len(paths))
        crossing = 0
        for index, points in paths:
            edge = doc["flow"]["edges"][index]
            for nid, rect in rects.items():
                if nid in (edge["from"], edge["to"]):
                    continue
                for start, end in zip(points, points[1:]):
                    if segment_hits_rect(start, end, rect):
                        crossing += 1
        self.assertEqual(0, crossing, "更密 hub（全连接）也不应有连线穿节点")

    def test_spatial_routing_is_deterministic(self):
        doc = dense_hub_doc()
        self.assertEqual(gen_flow.to_svg(doc, "spatial"),
                         gen_flow.to_svg(doc, "spatial"),
                         "含 A* 兜底的 spatial 输出必须完全可复现")

    def test_spatial_astar_fallback_avoids_obstacles(self):
        # s/t 被四面围住 + 中央有墙：直连、L 形、Z 形、外圈绕行全被挡，必须走网格 A*
        s, t = (0.0, 100.0), (600.0, 100.0)
        obstacles = [
            (250.0, 0.0, 100.0, 400.0),      # 中央墙
            (-28.0, -108.0, 56.0, 116.0),    # s 上方
            (572.0, -108.0, 56.0, 116.0),    # t 上方
            (-28.0, 192.0, 56.0, 116.0),     # s 下方
            (572.0, 192.0, 56.0, 116.0),     # t 下方
        ]
        ring = (min(rect[0] for rect in obstacles) - 12.0,
                min(rect[1] for rect in obstacles) - 12.0,
                max(rect[0] + rect[2] for rect in obstacles) + 12.0,
                max(rect[1] + rect[3] for rect in obstacles) + 12.0)
        self.assertTrue(all(
            gen_flow._score_spatial_route(
                gen_flow._dedupe_points(candidate), obstacles, [])[1] > 0
            for candidate in gen_flow._spatial_route_candidates(s, t, 0, ring)),
            "该场景下直连 / L / Z / 外圈候选都应穿障碍")
        path = gen_flow._route_spatial_edge(0, s, t, obstacles, [], ring)
        self.assertGreaterEqual(len(path), 3, "A* 兜底应给出折线而不是直连")
        self.assertNotEqual([s, t], path)
        self.assertEqual(path, gen_flow._route_spatial_edge(0, s, t, obstacles, [], ring),
                         "A* 兜底必须确定性")
        for start, end in zip(path, path[1:]):
            for rect in obstacles:
                self.assertFalse(gen_flow._segment_intersects_rect(start, end, rect),
                                 "A* 兜底路径不得穿障碍")

    def test_spatial_route_colors_widths_and_markers(self):
        doc = spatial_doc()
        svg = gen_flow.to_svg(doc, "spatial")
        self.assertIn('class="edge-start"', svg, "起点应画小圆点")
        self.assertIn('stroke="#79aaff" stroke-width="2.6"', svg)   # main 蓝 2.6
        self.assertIn('stroke="#f5b83d" stroke-width="1.7"', svg)   # secondary 黄细虚线 1.7
        self.assertIn('stroke="#d46fd4" stroke-width="1.7"', svg)   # special 紫细点线 1.7
        self.assertIn('marker-end="url(#arrow-main)"', svg)
        # C2→C3 是 special + two-way：紫色箭头 + marker-start
        self.assertIn('marker-start="url(#arrow-special)"', svg)
        self.assertIn('stroke-dasharray="2 4"', svg)               # special 点线
        self.assertIn('stroke-dasharray="5 4"', svg)               # secondary 虚线
        self.assertIn('opacity="0.72"', svg)                       # 次要路线降透明

    def test_same_route_level_overlapping_edges_get_lightness_tiers(self):
        """同型线交叠兜底：同等级的两条线压在一起时，第 2 条换明度，线型与色相不变。"""
        doc = spatial_doc()
        doc["flow"] = dict(doc["flow"])
        doc["flow"]["edges"] = list(doc["flow"]["edges"]) + [
            {"from": "C1", "to": "C2", "route": "secondary", "label": "并行支路"}]
        positions = gen_flow.layout(doc, "spatial")
        _, routes, _ = gen_flow._spatial_geometry(
            doc, doc["flow"]["nodes"], doc["flow"]["edges"], positions)
        secondary = [index for index, route in routes.items()
                     if gen_flow.route_of(route["edge"]) == "secondary"]
        self.assertEqual(2, len(secondary), "两条 secondary 边都应完成路由")
        self.assertEqual(0, routes[secondary[0]].get("tier"))
        self.assertEqual(1, routes[secondary[1]].get("tier"),
                         "同起终点、同路线等级的第二条线必须换明度档")
        base = gen_flow.SPATIAL_ROUTE_COLORS["secondary"]
        lit = gen_flow.route_tier_color("secondary", 1)
        self.assertNotEqual(base, lit)
        # 色相与饱和度不变，只动明度
        import colorsys
        def hls(text):
            rgb = [int(text[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]
            return colorsys.rgb_to_hls(*rgb)
        base_h, base_l, base_s = hls(base)
        lit_h, lit_l, lit_s = hls(lit)
        self.assertAlmostEqual(base_h, lit_h, places=2)
        self.assertAlmostEqual(base_s, lit_s, places=2)
        self.assertGreater(lit_l, base_l)
        # SVG / drawio 用同一档颜色，箭头也换到对应档
        svg = gen_flow.to_svg(doc, "spatial")
        self.assertIn('stroke="%s"' % lit, svg)
        self.assertIn('opacity="0.72"', svg)
        self.assertIn('marker-end="url(#arrow-secondary-1)"', svg)
        styles = [cell.get("style") or "" for cell in drawio_cells(doc, "spatial")
                  if cell.get("edge") == "1"]
        self.assertTrue(any("strokeColor=%s" % lit in style for style in styles))
        self.assertIn("同型线交叠", svg)
        self.assertIn("同型线交叠", gen_flow.to_drawio(doc, "spatial"))

    def test_spatial_visual_hierarchy_styles(self):
        doc = spatial_doc()
        svg = gen_flow.to_svg(doc, "spatial")
        secondary = [part for part in re.findall(r"<path[^>]*?/>", svg)
                     if 'data-route="secondary"' in part]
        special = [part for part in re.findall(r"<path[^>]*?/>", svg)
                   if 'data-route="special"' in part]
        main = [part for part in re.findall(r"<path[^>]*?/>", svg)
                if 'data-route="main"' in part]
        self.assertTrue(secondary and special and main)
        for part in secondary + special:
            self.assertIn('stroke-width="1.7"', part)
            self.assertIn('opacity="0.72"', part)
        for part in main:
            self.assertIn('stroke-width="2.6"', part)
            self.assertNotIn("opacity=", part)
        self.assertIn('stroke-dasharray="5 4"', " ".join(secondary))
        self.assertIn('stroke-dasharray="2 4"', " ".join(special))
        cells = drawio_cells(doc, "spatial")
        styles = [cell.get("style") or "" for cell in cells
                  if cell.get("edge") == "1"]
        self.assertTrue(any("strokeWidth=1.7" in style and "opacity=72" in style
                            and "strokeColor=#f5b83d" in style for style in styles))
        self.assertTrue(any("strokeWidth=1.7" in style and "opacity=72" in style
                            and "strokeColor=#d46fd4" in style for style in styles))
        main_styles = [style for style in styles
                       if "strokeColor=#79aaff" in style]
        self.assertTrue(main_styles)
        for style in main_styles:
            self.assertIn("strokeWidth=2.6", style)
            self.assertNotIn("opacity=72", style)

    def test_spatial_edge_labels_only_on_long_edges(self):
        # a1/a2 两块区域上下叠着 → 短边竖直直连（<100px）；a1→b1 是长边
        doc = spacing_doc(
            [("A", [0, 100, -50, 50, 0, 10]),
             ("B", [0, 100, -52, -2, 0, 10]),
             ("C", [400, 500, -50, 50, 0, 10])],
            [("a1", "A"), ("a2", "B"), ("b1", "C")])
        doc["flow"]["edges"] = [
            {"from": "a1", "to": "b1", "route": "secondary", "label": "长标签"},
            {"from": "a1", "to": "a2", "route": "main", "label": "短标签"},
        ]
        svg = gen_flow.to_svg(doc, "spatial")
        self.assertNotIn("短标签", svg, "边总长 <100px 不应画标签")
        self.assertIn("长标签", svg)
        self.assertIn('class="edge-label-bg"', svg)
        # pill 不应压在非端点节点上：解析 pill 矩形与节点矩形对照
        positions = gen_flow.layout_spatial(doc)
        rects = {node["id"]: node_rect(doc, positions, node["id"])
                 for node in doc["flow"]["nodes"]}
        pill_match = re.search(
            r'<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)" '
            r'rx="[\d.]+" fill="#151a24"', svg)
        self.assertIsNotNone(pill_match)
        pill = tuple(float(value) for value in pill_match.groups())
        for nid, rect in rects.items():
            self.assertFalse(
                rects_overlap(pill, rect),
                "标签 pill 不应与节点 %s 相交" % nid)

    def test_spatial_label_moves_or_omits_when_pill_hits_node(self):
        node_rects = {"other": (150.0, -10.0, 80.0, 20.0)}
        route = {"points": [(0.0, 0.0), (400.0, 0.0), (400.0, 100.0)],
                 "src": "a", "dst": "b"}
        parts, pill = gen_flow._spatial_label_svg(route, "标签", node_rects)
        self.assertTrue(parts, "最长线段中点被挡时应换第二长线段")
        self.assertIsNotNone(pill)
        self.assertIn('x="400.0"', " ".join(parts))
        # 只有一条线段且中点被挡 → 省略标签
        blocked = {"points": [(0.0, 0.0), (200.0, 0.0)], "src": "a", "dst": "b"}
        self.assertEqual(([], None), gen_flow._spatial_label_svg(
            blocked, "标签", {"other": (70.0, -10.0, 60.0, 20.0)}))

    def test_drawio_spatial_labels_match_svg(self):
        # a1→a2 的短标签在 SVG 里因 <100px 被省略，drawio 也不能导出
        doc = spacing_doc(
            [("A", [0, 100, -50, 50, 0, 10]),
             ("B", [0, 100, -52, -2, 0, 10]),
             ("C", [400, 500, -50, 50, 0, 10])],
            [("a1", "A"), ("a2", "B"), ("b1", "C")])
        doc["flow"]["edges"] = [
            {"from": "a1", "to": "b1", "route": "secondary", "label": "长标签"},
            {"from": "a1", "to": "a2", "route": "main", "label": "短标签"},
        ]
        svg = gen_flow.to_svg(doc, "spatial")
        xml = gen_flow.to_drawio(doc, "spatial")
        root = ET.fromstring(xml)
        edge_cells = [cell for cell in root.findall(".//mxCell")
                      if cell.get("edge") == "1"]
        labeled = [cell for cell in edge_cells if (cell.get("value") or "")]
        self.assertEqual(svg.count('class="edge-label-bg"'), len(labeled),
                         "drawio 与 SVG 的边标签数量必须一致")
        self.assertEqual(1, len(labeled))
        self.assertEqual("长标签", labeled[0].get("value"))
        style = labeled[0].get("style") or ""
        for token in ("labelBackgroundColor=#151a24", "fontColor=#c9d4e6",
                      "fontSize=10", "labelBorderColor=none"):
            self.assertIn(token, style, "边标签样式与 SVG pill 应一致")
        self.assertNotIn("短标签", xml, "SVG 省略的标签 drawio 也不能导出")

    def test_spatial_svg_draws_group_boxes(self):
        doc = spatial_doc()
        positions = gen_flow.layout_spatial(doc)
        svg = gen_flow.to_svg(doc, "spatial")
        boxes = group_boxes_of(doc, positions)
        self.assertEqual(len(boxes), svg.count('class="group-box"'))
        self.assertEqual(len(boxes), svg.count('class="group-box-title"'))
        self.assertIn('stroke-dasharray="6 4"', svg)
        for area in doc["areas"]:
            self.assertIn(area["id"], svg)          # 框标题里带区域 id
        self.assertIn("z ", svg)
        # 旧「区域底图」不再出现
        self.assertNotIn('class="area-base"', svg)
        self.assertNotIn('class="area-base"', gen_flow.to_svg(doc, "layered"))
        self.assertEqual(0, gen_flow.to_svg(doc, "layered").count('class="group-box"'))
        # 层级：分组框 → 连线 → 节点 → 边标签
        self.assertLess(svg.index('class="group-box"'),
                        svg.index('data-edge-index="'))
        self.assertLess(svg.index('data-edge-index="'), svg.index("<g><title>"))
        self.assertLess(svg.index("<g><title>"), svg.index('class="edge-label-bg"'))

    def test_spatial_route_overlap_metrics_dense_hub(self):
        doc = hub_cluster_doc()
        nodes = [node for node in doc["flow"]["nodes"] if node.get("id")]
        positions = gen_flow.layout_spatial(doc)
        node_rects, routes, boxes = gen_flow._spatial_geometry(
            doc, nodes, doc["flow"]["edges"], positions)
        self.assertGreaterEqual(sum(1 for node in nodes if node["areaId"] == "A1"), 7)
        metrics = gen_flow._spatial_route_metrics(routes)
        self.assertLessEqual(metrics["collinear_total_px"], 80.0,
                             "共线重叠总长应 ≤80px")
        self.assertEqual(0, metrics["near_parallel_pairs"], "近距平行应对应为 0")
        self.assertEqual(0, metrics["diagonal_segments"], "不应有斜线段")

    def test_spatial_route_separates_from_collinear_existing_edge(self):
        used = [((0.0, 100.0), (200.0, 100.0))]
        s, t = (0.0, 100.0), (200.0, 100.0)
        ring = (-40.0, -40.0, 440.0, 440.0)
        direct_score, _ = gen_flow._score_spatial_route([s, t], [], used)
        offset_path = [(0.0, 100.0), (0.0, 130.0), (200.0, 130.0), (200.0, 100.0)]
        offset_score, _ = gen_flow._score_spatial_route(offset_path, [], used)
        self.assertGreater(direct_score, offset_score,
                           "共线候选应比换通道的候选分高（更差）")
        path = gen_flow._route_spatial_edge(0, s, t, [], used, ring)
        self.assertGreater(len(path), 2, "应换到其它通道分道")
        overlap_total = 0.0
        for a, b in zip(path, path[1:]):
            for c, d in used:
                overlap_total += gen_flow._segment_pair_terms(a, b, c, d)[1]
        self.assertEqual(0.0, overlap_total, "分道后的路径不应与已路由边共线重叠")

    def test_drawio_spatial_same_geometry_as_svg(self):
        doc = hub_cluster_doc()
        positions = gen_flow.layout_spatial(doc)
        nodes = [node for node in doc["flow"]["nodes"] if node.get("id")]
        # 导出一律走 _spatial_export_payload（会把坐标归一化到画布内），
        # 所以参照值也必须取同一份，不能再用未归一化的 _spatial_geometry。
        _, node_rects, routes, boxes, _, _ = gen_flow._spatial_export_payload(
            doc, nodes, doc["flow"]["edges"], positions)
        svg = gen_flow.to_svg(doc, "spatial")
        xml = gen_flow.to_drawio(doc, "spatial")
        root = ET.fromstring(xml)
        cells = [c for c in root.findall(".//mxCell")
                 if c.get("id") not in (None, "0")]
        # 背景色与 SVG 一致：背景属性 + 锁定背景矩形双保险
        model = root.find(".//mxGraphModel")
        self.assertIsNotNone(model)
        self.assertEqual("light-dark(#111318, #111318)", model.get("background"))
        bg_cells = [cell for cell in cells if cell.get("id") == "bg"]
        self.assertEqual(1, len(bg_cells), "spatial drawio 必须有 id=bg 的背景矩形")
        bg_cell = bg_cells[0]
        bg_style = bg_cell.get("style") or ""
        self.assertEqual("1", bg_cell.get("vertex"))
        for token in ("fillColor=light-dark(#111318, #111318)", "strokeColor=none", "locked=1",
                      "movable=0", "pointerEvents=0"):
            self.assertIn(token, bg_style)
        bg_geometry = bg_cell.find("mxGeometry")
        self.assertIsNotNone(bg_geometry)
        self.assertEqual(model.get("pageWidth"), bg_geometry.get("width"))
        self.assertEqual(model.get("pageHeight"), bg_geometry.get("height"))
        first_vertex_index = next(index for index, cell in enumerate(cells)
                                  if cell.get("vertex") == "1")
        self.assertEqual(first_vertex_index, cells.index(bg_cell),
                         "背景矩形必须是 root 之后第一个 vertex")
        # 其它布局不导出 bg cell，但画布底色照样写同一个值（与概括图 gen_plan.py 一致）
        for path, mode in ((None, "layered"), (DEMO, "layered")):
            other = gen_flow.to_drawio(spatial_doc() if path is None else _load(path), mode)
            self.assertNotIn('id="bg"', other)
            self.assertIn('background="light-dark(#111318, #111318)"', other)
        # 分组框 vertex：数量、样式、标题
        box_cells = [c for c in cells
                     if (c.get("id") or "").startswith("g") and c.get("vertex") == "1"]
        self.assertEqual(len(boxes), len(box_cells))
        for cell in box_cells:
            style = cell.get("style") or ""
            self.assertIn("dashed=1", style)
            self.assertIn("strokeColor=#5b6b85", style)
            self.assertIn("fontColor=#9fb0c8", style)
            self.assertIn("fontSize=12.5", style)
            self.assertIn("z ", cell.get("value") or "")
        # 节点坐标与 layout_spatial 完全一致
        node_cells = {c.get("id"): c for c in cells
                      if (c.get("id") or "").startswith("node-")}
        self.assertEqual(len(node_rects), len(node_cells))
        for nid, (nx, ny, nw, nh) in node_rects.items():
            geometry = node_cells["node-%s" % nid].find("mxGeometry")
            self.assertIsNotNone(geometry)
            self.assertAlmostEqual(nx, float(geometry.get("x")), places=1)
            self.assertAlmostEqual(ny, float(geometry.get("y")), places=1)
        # 边：折点写进 points、端口固定、配色/线宽与 SVG 相同，折点逐点一致
        edge_cells = {int(c.get("id").split("-")[1]): c for c in cells
                      if c.get("edge") == "1"}
        self.assertEqual(len(routes), len(edge_cells))
        svg_paths = dict(spatial_paths(svg))
        self.assertEqual(len(routes), len(svg_paths))
        bends = 0
        for index, route in routes.items():
            cell = edge_cells[index]
            style = cell.get("style") or ""
            self.assertIn("edgeStyle=none", style)
            self.assertIn("rounded=0", style)
            self.assertIn("endSize=8", style)
            self.assertIn("exitX=", style)
            self.assertIn("entryX=", style)
            self.assertIn("exitDx=0", style)
            route_key = gen_flow.route_of(route["edge"])
            expected_color = gen_flow.route_tier_color(route_key, route.get("tier") or 0)
            self.assertIn("strokeColor=%s" % expected_color, style)
            width_text = gen_flow._short_num(gen_flow.SPATIAL_ROUTE_WIDTHS[route_key])
            self.assertIn("strokeWidth=%s" % width_text, style)
            points = [(float(point.get("x")), float(point.get("y")))
                      for point in cell.findall(".//mxPoint")]
            expected = [tuple(round(value, 1) for value in point)
                        for point in route["points"][1:-1]]
            self.assertEqual(expected, [tuple(round(v, 1) for v in point) for point in points])
            bends += len(points)
            svg_points = [tuple(round(value, 1) for value in point)
                          for point in svg_paths[index]]
            self.assertEqual([tuple(round(v, 1) for v in point) for point in route["points"]],
                             svg_points)
        self.assertGreater(bends, 0, "至少应有边带折点写进 points")
        self.assertEqual(len(node_rects), svg.count("<g><title>"))

    def test_drawio_spatial_has_locked_background_cell(self):
        xml = gen_flow.to_drawio(spatial_doc(), "spatial")
        root = ET.fromstring(xml)
        cells = [cell for cell in root.findall(".//mxCell")
                 if cell.get("id") not in (None, "0")]
        bg_cells = [cell for cell in cells if cell.get("id") == "bg"]
        self.assertEqual(1, len(bg_cells))
        bg_cell = bg_cells[0]
        style = bg_cell.get("style") or ""
        self.assertEqual("1", bg_cell.get("vertex"))
        for token in ("fillColor=light-dark(#111318, #111318)", "strokeColor=none", "locked=1",
                      "movable=0", "resizable=0", "deletable=0",
                      "connectable=0", "pointerEvents=0"):
            self.assertIn(token, style)
        first_vertex = next(index for index, cell in enumerate(cells)
                            if cell.get("vertex") == "1")
        self.assertEqual(first_vertex, cells.index(bg_cell),
                         "背景矩形必须是 root 之后第一个 vertex")
        model = root.find(".//mxGraphModel")
        self.assertEqual("light-dark(#111318, #111318)", model.get("background"))
        geometry = bg_cell.find("mxGeometry")
        self.assertEqual(model.get("pageWidth"), geometry.get("width"))
        self.assertEqual(model.get("pageHeight"), geometry.get("height"))
        # 其它布局不导出 bg cell
        for path, mode in ((DEMO, "layered"), (HAKO, "radial"), (HUBN, "sections")):
            other = ET.fromstring(gen_flow.to_drawio(_load(path), mode))
            self.assertNotIn("bg", [cell.get("id") for cell in other.findall(".//mxCell")])

    def _spatial_geometry_of(self, doc):
        nodes = [node for node in doc["flow"]["nodes"] if node.get("id")]
        positions = gen_flow.layout_spatial(doc)
        node_rects, routes, boxes = gen_flow._spatial_geometry(
            doc, nodes, doc["flow"]["edges"], positions)
        return positions, node_rects, routes, boxes

    def _side_normal(self, rect, point, tol=0.05):
        if abs(point[0] - rect[0]) <= tol:
            return (-1.0, 0.0)
        if abs(point[0] - (rect[0] + rect[2])) <= tol:
            return (1.0, 0.0)
        if abs(point[1] - rect[1]) <= tol:
            return (0.0, -1.0)
        if abs(point[1] - (rect[1] + rect[3])) <= tol:
            return (0.0, 1.0)
        return None

    def test_spatial_lead_segments_meet_hard_rules(self):
        for doc in (spatial_doc(), hub_cluster_doc(), dense_hub_doc()):
            _, node_rects, routes, _ = self._spatial_geometry_of(doc)
            for index, route in routes.items():
                points = route["points"]
                src_rect = node_rects[route["src"]]
                dst_rect = node_rects[route["dst"]]
                first = (points[1][0] - points[0][0], points[1][1] - points[0][1])
                last = (points[-1][0] - points[-2][0], points[-1][1] - points[-2][1])
                first_len = math.hypot(first[0], first[1])
                last_len = math.hypot(last[0], last[1])
                self.assertGreaterEqual(first_len, gen_flow.SPATIAL_EDGE_LEAD_PX - 1e-6,
                                        "边 %s 首段 lead 太短" % index)
                self.assertGreaterEqual(last_len, gen_flow.SPATIAL_EDGE_LEAD_PX - 1e-6,
                                        "边 %s 末段 lead 太短" % index)
                start_normal = self._side_normal(src_rect, points[0])
                end_normal = self._side_normal(dst_rect, points[-1])
                self.assertIsNotNone(start_normal)
                self.assertIsNotNone(end_normal)
                self.assertLess(abs(first[0] * start_normal[1] - first[1] * start_normal[0]),
                                1e-3, "边 %s 首段必须垂直边界" % index)
                self.assertLess(abs(last[0] * end_normal[1] - last[1] * end_normal[0]),
                                1e-3, "边 %s 末段必须垂直边界" % index)
                self.assertGreater(first[0] * start_normal[0] + first[1] * start_normal[1],
                                   0.0, "边 %s 首段应朝节点外" % index)
                self.assertLess(last[0] * end_normal[0] + last[1] * end_normal[1],
                                0.0, "边 %s 末段应朝节点内" % index)
                for anchor, rect in ((points[0], src_rect), (points[-1], dst_rect)):
                    self.assertGreaterEqual(
                        gen_flow._point_corner_distance(anchor, rect),
                        gen_flow.SPATIAL_EDGE_PORT_CORNER_MARGIN_PX - 1.0,
                        "边 %s 落点离角太近" % index)
                    self.assertFalse(point_inside_rect(anchor, rect),
                                     "边 %s 端点不应在节点内部" % index)

    def test_spatial_edges_avoid_group_title_rectangles(self):
        for doc in (spatial_doc(), hub_cluster_doc(), dense_hub_doc()):
            _, _, routes, boxes = self._spatial_geometry_of(doc)
            titles = [(rect[0] - gen_flow.SPATIAL_TITLE_OBSTACLE_PAD_PX,
                       rect[1] - gen_flow.SPATIAL_TITLE_OBSTACLE_PAD_PX,
                       rect[2] + 2.0 * gen_flow.SPATIAL_TITLE_OBSTACLE_PAD_PX,
                       rect[3] + 2.0 * gen_flow.SPATIAL_TITLE_OBSTACLE_PAD_PX)
                      for rect in gen_flow._spatial_title_rects(boxes)]
            self.assertTrue(titles, "合成 doc 应至少有一个分组框标题")
            for index, route in routes.items():
                self.assertEqual(
                    0, gen_flow._count_title_hits(route["points"], titles),
                    "边 %s 不应穿过分组框标题" % index)

    def test_spatial_route_detours_around_title_obstacle(self):
        title_obstacle = [(100.0, 88.0, 120.0, 24.0)]
        ring = (-40.0, -40.0, 440.0, 440.0)
        path = gen_flow._route_spatial_edge(
            0, (0.0, 100.0), (300.0, 100.0), [], [], ring,
            title_obstacles=title_obstacle)
        self.assertGreater(len(path), 2, "标题挡在直连通道上时应绕行")
        self.assertEqual(0, gen_flow._count_title_hits(path, title_obstacle))

    def test_spatial_edge_labels_avoid_title_rectangles(self):
        route = {"points": [(0.0, 0.0), (400.0, 0.0), (400.0, 200.0)],
                 "src": "a", "dst": "b", "length": 600.0, "label_length": 600.0}
        title_rects = [(120.0, -10.0, 120.0, 20.0)]
        parts, pill = gen_flow._spatial_label_svg(
            route, "标签", {}, title_rects)
        self.assertTrue(parts, "最长段被标题压住时应换下一段")
        self.assertIsNotNone(pill)
        for rect in title_rects:
            self.assertFalse(rects_overlap(pill, rect))
        blocked = {"points": [(0.0, 0.0), (400.0, 0.0)],
                   "src": "a", "dst": "b", "length": 400.0, "label_length": 400.0}
        parts, pill = gen_flow._spatial_label_svg(
            blocked, "标签", {}, [(150.0, -12.0, 100.0, 24.0)])
        self.assertEqual(([], None), (parts, pill), "所有候选段都被标题压住则省略")

    def test_drawio_spatial_ports_match_svg_endpoints(self):
        doc = spatial_doc()
        _, node_rects, routes, _ = self._spatial_geometry_of(doc)
        cells = drawio_cells(doc, "spatial")
        edge_cells = {int(cell.get("id").split("-")[1]): cell
                      for cell in cells if cell.get("edge") == "1"}
        self.assertEqual(len(routes), len(edge_cells))

        def style_value(style, key):
            match = re.search(r"(?:^|;)%s=([-\d.]+)" % key, style)
            self.assertIsNotNone(match, "缺少 %s" % key)
            return float(match.group(1))

        for index, route in routes.items():
            style = edge_cells[index].get("style") or ""
            self.assertIn("rounded=0", style)
            self.assertIn("endArrow=block", style)
            self.assertIn("endSize=8", style)
            src_rect = node_rects[route["src"]]
            dst_rect = node_rects[route["dst"]]
            start_anchor = (src_rect[0] + style_value(style, "exitX") * src_rect[2],
                            src_rect[1] + style_value(style, "exitY") * src_rect[3])
            end_anchor = (dst_rect[0] + style_value(style, "entryX") * dst_rect[2],
                          dst_rect[1] + style_value(style, "entryY") * dst_rect[3])
            self.assertAlmostEqual(route["points"][0][0], start_anchor[0], delta=1.0)
            self.assertAlmostEqual(route["points"][0][1], start_anchor[1], delta=1.0)
            self.assertAlmostEqual(route["points"][-1][0], end_anchor[0], delta=1.0)
            self.assertAlmostEqual(route["points"][-1][1], end_anchor[1], delta=1.0)
            if (route["edge"].get("direction") or "one-way") == "two-way":
                self.assertIn("startArrow=block", style)
                self.assertIn("startSize=8", style)
            else:
                self.assertNotIn("startArrow", style)

    def test_single_node_eight_edges_balanced_ports(self):
        doc = single_node_eight_edges_doc()
        _, node_rects, routes, boxes = self._spatial_geometry_of(doc)
        self.assertEqual(8, len(routes))
        side_counts = gen_flow._spatial_side_counts(routes)
        hub_sides = {side: count for (node_id, side), count in side_counts.items()
                     if node_id == "H0"}
        self.assertEqual(8, sum(hub_sides.values()))
        for side, count in hub_sides.items():
            self.assertLessEqual(
                count, gen_flow.SPATIAL_PORTS_PER_SIDE_MAX,
                "单节点单侧接边应 ≤ %d，%s 侧=%d" % (
                    gen_flow.SPATIAL_PORTS_PER_SIDE_MAX, side, count))
        for route in routes.values():
            for anchor, rect in ((route["points"][0], route["start_rect"]),
                                 (route["points"][-1], route["end_rect"])):
                self.assertGreaterEqual(
                    gen_flow._point_corner_distance(anchor, rect),
                    gen_flow.SPATIAL_EDGE_PORT_CORNER_MARGIN_PX - 1.0)

    def test_high_degree_node_allows_three_ports_per_side(self):
        doc = single_node_ten_edges_doc()
        _, _, routes, _ = self._spatial_geometry_of(doc)
        side_counts = gen_flow._spatial_side_counts(routes)
        hub_sides = {side: count for (node_id, side), count in side_counts.items()
                     if node_id == "H0"}
        self.assertEqual(10, sum(hub_sides.values()))
        self.assertGreaterEqual(max(hub_sides.values()), 3,
                                "度数 10 > 8，应触发每侧 3 的容量例外")
        self.assertLessEqual(max(hub_sides.values()),
                             gen_flow.SPATIAL_DEGREE_PORT_EXCEPTION)

    def test_group_radial_places_center_and_ring(self):
        doc = spacing_doc([("A", [0, 400, 0, 400, 0, 10])],
                          [("c", "A"), ("n1", "A"), ("n2", "A"), ("n3", "A")])
        doc["flow"]["edges"] = [
            {"from": "c", "to": "n1", "route": "main"},
            {"from": "c", "to": "n2", "route": "main"},
            {"from": "c", "to": "n3", "route": "main"},
        ]
        positions, _, _, _ = self._spatial_geometry_of(doc)
        centers = {}
        for node in doc["flow"]["nodes"]:
            width, height = gen_flow.node_size(node)
            x, y = positions[node["id"]]
            centers[node["id"]] = (x + width / 2.0, y + height / 2.0)
        center = centers["c"]
        radii = [math.hypot(centers[node][0] - center[0],
                            centers[node][1] - center[1])
                 for node in ("n1", "n2", "n3")]
        mean_radius = sum(radii) / len(radii)
        for radius in radii:
            self.assertAlmostEqual(radius, mean_radius, delta=mean_radius * 0.3)
        angles = sorted(math.atan2(centers[node][1] - center[1],
                                   centers[node][0] - center[0])
                        for node in ("n1", "n2", "n3"))
        gaps = [angles[(index + 1) % 3] - angles[index] for index in range(2)]
        gaps.append(angles[0] + 2.0 * math.pi - angles[-1])
        for gap in gaps:
            self.assertAlmostEqual(gap, 2.0 * math.pi / 3.0, delta=0.6)

    def test_spatial_intra_group_edges_flagged(self):
        doc = spatial_doc()
        _, _, routes, _ = self._spatial_geometry_of(doc)
        self.assertTrue(routes[1]["intra_group"], "C1→C2 两端都在 CORE 组内")
        self.assertTrue(routes[2]["intra_group"], "C2→C3 两端都在 CORE 组内")
        self.assertFalse(routes[3]["intra_group"], "C3→E1 跨组，不应算组内边")
        self.assertEqual(300.0, gen_flow.SPATIAL_SCORE_INTRA_CROSS)
        self.assertEqual(40.0, gen_flow.SPATIAL_SCORE_INTRA_FOLD)

    def test_spatial_readability_metrics(self):
        for doc in (spatial_doc(), hub_cluster_doc(),
                    single_node_eight_edges_doc()):
            _, _, routes, boxes = self._spatial_geometry_of(doc)
            crossings = gen_flow._spatial_crossing_pairs(routes)
            self.assertLessEqual(
                crossings, 0.75 * len(routes),
                "边段交叉对应 ≤ 0.75×边数（%d 条边）" % len(routes))
            box_crossings = gen_flow._spatial_box_crossings(routes, boxes)
            total_box_crossings = sum(len(edges) for edges in box_crossings.values())
            self.assertLessEqual(total_box_crossings, 2,
                                 "非成员边穿越分组框总数应 ≤2")
            for box_index, edges in box_crossings.items():
                self.assertLessEqual(len(edges), 1,
                                     "框 %s 穿越边应 ≤1" % box_index)
            degrees = {}
            for edge in doc["flow"]["edges"]:
                for node_id in (edge["from"], edge["to"]):
                    degrees[node_id] = degrees.get(node_id, 0) + 1
            side_counts = gen_flow._spatial_side_counts(routes)
            for (node_id, side), count in side_counts.items():
                limit = (gen_flow.SPATIAL_DEGREE_PORT_EXCEPTION
                         if degrees.get(node_id, 0) > 8
                         else gen_flow.SPATIAL_PORTS_PER_SIDE_MAX)
                self.assertLessEqual(count, limit,
                                     "单节点单侧接边超过容量：%s/%s=%d" % (
                                         node_id, side, count))

    def test_spatial_route_avoids_non_member_box(self):
        box_obstacle = [(120.0, 70.0, 160.0, 60.0)]
        ring = (-80.0, -80.0, 480.0, 480.0)
        path = gen_flow._route_spatial_edge(
            0, (0.0, 100.0), (400.0, 100.0), [], [], ring,
            box_obstacles=box_obstacle)
        self.assertGreater(len(path), 2, "非成员分组框挡路时应绕行")
        self.assertEqual(0, gen_flow._count_box_hits(path, box_obstacle))

    def test_spatial_routes_are_short_first(self):
        doc = spatial_doc()
        _, _, routes, _ = self._spatial_geometry_of(doc)
        distances = {}
        for index, route in routes.items():
            distances[index] = math.hypot(
                route["end_anchor"][0] - route["start_anchor"][0],
                route["end_anchor"][1] - route["start_anchor"][1])
        expected = {index: rank for rank, index in enumerate(
            sorted(distances, key=lambda index: (distances[index], index)))}
        for index, route in routes.items():
            self.assertEqual(expected[index], route["order"],
                             "路由顺序应为短边优先")

    def test_svg_draws_long_edges_before_short_edges(self):
        doc = spatial_doc()
        positions = gen_flow.layout_spatial(doc)
        lengths = []
        for index, edge in enumerate(doc["flow"]["edges"]):
            (sx, sy), (tx, ty) = positions[edge["from"]], positions[edge["to"]]
            lengths.append((math.hypot(tx - sx, ty - sy), index))
        longest = max(lengths)[1]
        shortest = min(lengths)[1]
        svg = gen_flow.to_svg(doc, "spatial")
        self.assertLess(svg.index('data-edge-index="%d"' % longest),
                        svg.index('data-edge-index="%d"' % shortest),
                        "长边应先画（压在下层），短边后画（在上层）")

    def test_drawio_spatial_draws_edges_before_nodes(self):
        root = ET.fromstring(gen_flow.to_drawio(spatial_doc(), "spatial"))
        cells = [c for c in root.findall(".//mxCell") if c.get("id") not in (None, "0")]
        first_edge = next(i for i, c in enumerate(cells) if c.get("edge") == "1")
        first_node = next(
            i for i, c in enumerate(cells) if (c.get("id") or "").startswith("node-"))
        self.assertLess(first_edge, first_node, "draw.io 后画的在上层：边在前、节点在后")

    def test_spatial_legend_only_in_spatial_exports(self):
        doc = spatial_doc()
        self.assertIn(gen_flow.SPATIAL_LEGEND_TEXT, gen_flow.to_svg(doc, "spatial"))
        self.assertIn(gen_flow.SPATIAL_LEGEND_TEXT, gen_flow.to_drawio(doc, "spatial"))
        self.assertNotIn(gen_flow.SPATIAL_LEGEND_TEXT, gen_flow.to_svg(doc, "layered"))
        self.assertNotIn(gen_flow.SPATIAL_LEGEND_TEXT, gen_flow.to_drawio(doc, "layered"))

    def test_layout_accepts_spatial_mode(self):
        doc = spatial_doc()
        self.assertEqual(gen_flow.layout_spatial(doc), gen_flow.layout(doc, "spatial"))

    def test_cli_layout_spatial_writes_polyline_svg(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "spatial.svg"
            buffer = io.StringIO()
            with contextlib.redirect_stdout(buffer):
                code = gen_flow.main([str(DEMO), "--out", str(out), "--layout", "spatial"])
            self.assertEqual(0, code)
            self.assertTrue(out.exists())
            text = out.read_text(encoding="utf-8")
            self.assertIn(" L ", text)
            self.assertNotIn(" Q ", text)
            self.assertIn('class="group-box"', text)
            self.assertNotIn('class="area-base"', text)
            self.assertIn("spatial", buffer.getvalue(), "成功提示应带布局名")

    def test_cli_reads_spatial_layout_from_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            level = Path(tmp) / "level.json"
            doc = demo()
            doc["flow"] = dict(doc["flow"])
            doc["flow"]["layout"] = "spatial"
            level.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
            out = Path(tmp) / "flow.svg"
            code = gen_flow.main([str(level), "--out", str(out)])
            self.assertEqual(0, code)
            text = out.read_text(encoding="utf-8")
            self.assertIn(" L ", text)
            self.assertNotIn(" Q ", text)
            self.assertIn(gen_flow.SPATIAL_LEGEND_TEXT, text)


class CliTest(unittest.TestCase):
    def test_extension_dispatch_and_creation(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "nested" / "level-flow.drawio"
            code = gen_flow.main([str(DEMO), "--out", str(out)])
            self.assertEqual(0, code)
            self.assertTrue(out.exists())
            ET.parse(out)

    def test_no_extension_defaults_to_drawio(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp) / "flow"
            code = gen_flow.main([str(DEMO), "--out", str(base)])
            self.assertEqual(0, code)
            self.assertTrue(base.with_suffix(".drawio").exists())

    def test_explicit_format(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "flow.out"
            code = gen_flow.main([str(DEMO), "--out", str(out), "--format", ".svg"])
            self.assertEqual(0, code)
            self.assertTrue(out.read_text(encoding="utf-8").startswith("<svg"))


def compact_hub_doc() -> dict:
    """10 个 20–40 m 区域的紧凑箱庭（与 H01 同构），11 节点 / 16 边。

    这类关卡在旧的 6 px/m 比例上限下，节点排开只能靠纵向拉伸：框会叠在一起（6 对 <40 px），
    外圈连线与边标签还会跑到画布外（最小 x = -36 px）。用来锁定“按真实比例排得下、
    框不重叠、任何元素不出画布、默认 spatial”。
    """
    areas = [
        {"id": "EN", "name": "入口石阶", "aabb": [-6, 6, -28, -16, 0, 8]},
        {"id": "HUB", "name": "中央风井庭院", "aabb": [-16, 16, -16, 16, 0, 16]},
        {"id": "EA", "name": "东侧拱廊", "aabb": [16, 36, -5, 5, 4, 14]},
        {"id": "TW", "name": "风车塔", "aabb": [36, 56, -8, 8, 0, 30]},
        {"id": "WE", "name": "西侧水渠", "aabb": [-36, -16, -6, 6, 0, 6]},
        {"id": "VA", "name": "地下旧机房", "aabb": [-56, -36, -10, 10, -9, 3]},
        {"id": "GATE", "name": "北闸双锁门", "aabb": [-10, 10, 16, 32, 8, 18]},
        {"id": "RING", "name": "环形高廊", "aabb": [-14, 14, 32, 48, 16, 26]},
        {"id": "TOP", "name": "钟顶观景台", "aabb": [-8, 8, 48, 62, 26, 40]},
        {"id": "SV", "name": "侧屋", "aabb": [24, 36, 5, 17, 4, 12]},
    ]
    layout = [("N1", "入口石阶", "EN"), ("N2", "中央风井（Hub）", "HUB"),
              ("N3", "东侧拱廊", "EA"), ("N4", "风车塔·中层", "TW"),
              ("N5", "风车塔顶·钥匙 A", "TW"), ("N6", "西侧水渠", "WE"),
              ("N7", "地下旧机房·钥匙 B", "VA"), ("N8", "北闸双锁门", "GATE"),
              ("N9", "环形高廊", "RING"), ("N10", "钟顶观景台（出口）", "TOP"),
              ("N11", "侧屋·旧怀表", "SV")]
    nodes = [{"id": nid, "label": label, "areaId": area}
             for nid, label, area in layout]
    edges = [
        {"from": "N1", "to": "N2", "route": "main", "label": "进入"},
        {"from": "N2", "to": "N3", "route": "main"},
        {"from": "N3", "to": "N4", "route": "main"},
        {"from": "N4", "to": "N5", "route": "main"},
        {"from": "N2", "to": "N6", "route": "main"},
        {"from": "N6", "to": "N7", "route": "main"},
        {"from": "N2", "to": "N8", "route": "main", "label": "需 A+B 钥匙"},
        {"from": "N8", "to": "N9", "route": "main"},
        {"from": "N9", "to": "N10", "route": "main"},
        {"from": "N3", "to": "N11", "route": "special", "label": "暗门"},
        {"from": "N5", "to": "N2", "route": "secondary", "direction": "two-way",
         "label": "风车索道"},
        {"from": "N7", "to": "N2", "route": "secondary", "direction": "two-way",
         "label": "水力升降机"},
        {"from": "N9", "to": "N2", "route": "secondary", "direction": "two-way",
         "label": "跳下回廊"},
        {"from": "N7", "to": "N9", "route": "special", "label": "排风暗渠"},
        {"from": "N5", "to": "N8", "route": "special", "label": "风车叶片跳台"},
        {"from": "N11", "to": "N2", "route": "secondary", "direction": "two-way",
         "label": "暗梯回庭院"},
    ]
    return {"meta": {"name": "compact-hub"}, "areas": areas,
            "flow": {"nodes": nodes, "edges": edges}}


def svg_coordinates(svg: str):
    """SVG 里所有绘制坐标（路径折点 / 矩形 / 文字 / 圆 / 图例线），跳过 defs 与背景。"""
    body = svg.split("</defs>", 1)[1]
    points = [(float(x), float(y))
              for x, y in re.findall(r"[ML] (-?\d+\.?\d*) (-?\d+\.?\d*)", body)]
    for tag, attrs in re.findall(r"<(rect|text|circle|line) ([^>]*)>", body):
        if 'width="100%"' in attrs:
            continue
        values = {key: float(value)
                  for key, value in re.findall(r'\b(x|y|cx|cy|x1|y1|x2|y2)="(-?\d+\.?\d*)"',
                                               attrs)}
        if tag == "line":
            if "x1" in values:
                points.append((values["x1"], values["y1"]))
                points.append((values["x2"], values["y2"]))
        elif tag == "circle":
            points.append((values["cx"], values["cy"]))
        else:
            points.append((values["x"], values["y"]))
    return points


class SpatialFlowchartRulesTest(unittest.TestCase):
    """阶段 5 硬指标：节点/框间距、画布不裁切；spatial 仍是显式旧布局。"""

    def test_compact_hub_keeps_plane_and_group_gaps(self):
        doc = compact_hub_doc()
        positions = gen_flow.layout_spatial(doc)
        self.assertEqual([], forced_gap_violations(doc, positions),
                         "任意两节点必须 gap_x≥230 或 gap_y≥66")
        boxes = [item["box"] for item in group_boxes_of(doc, positions)]
        self.assertGreaterEqual(len(boxes), 8, "每个 20–40 m 区域应各自成框")
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                left, right = boxes[i], boxes[j]
                gap_x = max(left[0], right[0]) - min(left[0] + left[2],
                                                     right[0] + right[2])
                gap_y = max(left[1], right[1]) - min(left[1] + left[3],
                                                     right[1] + right[3])
                self.assertTrue(
                    gap_x >= gen_flow.SPATIAL_GROUP_GAP_PX - 2.0 or
                    gap_y >= gen_flow.SPATIAL_GROUP_GAP_PX - 2.0,
                    "分组框间距应 ≥40-2 px（第 %d/%d 对：%.1f, %.1f）"
                    % (i, j, gap_x, gap_y))
        width, height = gen_flow.canvas_size(doc, positions, "spatial")
        self.assertGreaterEqual(width, 1200.0,
                                "紧凑箱庭应按真实比例排下（6 px/m 上限会把画布压成 912 px）")
        self.assertLess(height, width,
                        "排得下时不应靠纵向拉伸成竖长条（旧实现 912×1308）")

    def test_svg_keeps_all_geometry_inside_canvas(self):
        doc = compact_hub_doc()
        svg = gen_flow.to_svg(doc, "spatial")
        match = re.search(r'width="(\d+)" height="(\d+)"', svg)
        self.assertIsNotNone(match)
        width, height = float(match.group(1)), float(match.group(2))
        points = svg_coordinates(svg)
        self.assertTrue(points)
        min_x = min(point[0] for point in points)
        min_y = min(point[1] for point in points)
        self.assertGreaterEqual(min_x, -0.5,
                                "外圈连线 / 边标签不得跑到画布左边界外（旧实现 x=-36.2）")
        self.assertGreaterEqual(min_y, -0.5)
        for x, y in points:
            self.assertLessEqual(x, width + 0.5)
            self.assertLessEqual(y, height + 0.5)

    def test_export_payload_translates_geometry_to_margin(self):
        doc = compact_hub_doc()
        nodes = doc["flow"]["nodes"]
        edges = doc["flow"]["edges"]
        positions = gen_flow.layout_spatial(doc)
        _, node_rects, routes, boxes, labels, extent = gen_flow._spatial_export_payload(
            doc, nodes, edges, positions)
        xs = [rect[0] for rect in node_rects.values()]
        ys = [rect[1] for rect in node_rects.values()]
        xs += [item["box"][0] for item in boxes]
        ys += [item["box"][1] for item in boxes]
        xs += [point[0] for route in routes.values() for point in route["points"]]
        ys += [point[1] for route in routes.values() for point in route["points"]]
        xs += [item["pill"][0] for item in labels.values()]
        ys += [item["pill"][1] for item in labels.values()]
        self.assertAlmostEqual(min(xs), gen_flow.MARGIN, delta=0.5,
                               msg="导出几何应整体平移到 MARGIN 边距")
        self.assertAlmostEqual(min(ys), gen_flow.MARGIN, delta=0.5)
        self.assertLessEqual(max(xs), extent[0] + 0.5)
        self.assertLessEqual(max(ys), extent[1] + 0.5)

    def test_cli_defaults_to_order_when_layout_absent(self):
        doc = compact_hub_doc()
        doc["flow"] = dict(doc["flow"])
        doc["flow"].pop("layout", None)
        with tempfile.TemporaryDirectory() as tmp:
            level = Path(tmp) / "level.json"
            level.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
            out = Path(tmp) / "flow.svg"
            buffer = io.StringIO()
            with contextlib.redirect_stdout(buffer):
                code = gen_flow.main([str(level), "--out", str(out)])
            self.assertEqual(0, code)
            self.assertIn("order", buffer.getvalue(),
                          "没有写 layout 的新关卡 / CLI 默认 order")
            self.assertNotIn("spatial", buffer.getvalue())
            text = out.read_text(encoding="utf-8")
            self.assertIn('data-layout="order"', text)
            self.assertIn("主线蓝实线", text)
            self.assertIn("开始·结束", text)
            self.assertNotIn("高度：节点标注末尾", text)
            self.assertNotIn(gen_flow.SPATIAL_LEGEND_TEXT, text)
            self.assertNotIn('class="group-box"', text)
            self.assertIn(" L ", text)
            self.assertNotIn(" Q ", text)


class UndeterminedRouteTest(unittest.TestCase):
    """TASK-026：地位未定（route: undetermined）必须是灰色细点线，不回落主线、不分档。"""

    @staticmethod
    def _doc() -> dict:
        doc = demo()
        doc["flow"]["edges"].append(
            {"from": "N6", "to": "N4", "route": "undetermined", "direction": "two-way"})
        return doc

    def test_undetermined_is_not_fallback_main(self):
        edge = {"route": "undetermined"}
        self.assertEqual("undetermined", gen_flow.route_of(edge))
        self.assertEqual("2 3", gen_flow.dash_of(edge))
        self.assertEqual("#8b93a3", gen_flow.SPATIAL_ROUTE_COLORS["undetermined"])
        self.assertEqual(1.4, gen_flow.SPATIAL_ROUTE_WIDTHS["undetermined"])
        self.assertEqual(0.6, gen_flow.SPATIAL_ROUTE_OPACITY["undetermined"])
        self.assertIn("undetermined", gen_flow.SPATIAL_ROUTE_DASH)
        self.assertIn("undetermined", gen_flow.ROUTE_DASH)

    def test_undetermined_exports_in_all_modes_without_error(self):
        doc = self._doc()
        for mode in ("layered", "radial", "sections", "spatial"):
            svg = gen_flow.to_svg(doc, mode)
            drawio = gen_flow.to_drawio(doc, mode)
            self.assertIn("#8b93a3", svg, mode)
            self.assertIn("2 3", svg, mode)
            self.assertIn("strokeColor=#8b93a3", drawio, mode)

    def test_undetermined_svg_is_gray_dotted(self):
        svg = gen_flow.to_svg(self._doc(), "layered")
        self.assertIn('stroke="#8b93a3"', svg)
        self.assertIn('stroke-width="1.4"', svg)
        self.assertIn('stroke-dasharray="2 3"', svg)
        self.assertIn('opacity="0.6"', svg)
        spatial = gen_flow.to_svg(self._doc(), "spatial")
        self.assertIn('data-route="undetermined"', spatial)
        self.assertIn('marker-end="url(#arrow-undetermined)"', spatial)

    def test_undetermined_legend_row_only_when_edge_exists(self):
        base = demo()
        base_svg = gen_flow.to_svg(base)
        base_drawio = gen_flow.to_drawio(base)
        base_mermaid = gen_flow.to_mermaid(base)
        self.assertNotIn("灰色细点线", base_svg)
        self.assertNotIn("灰色细点线", base_drawio)
        self.assertNotIn("灰色细点线", base_mermaid)

        doc = self._doc()
        self.assertIn("灰色细点线=地位未定", gen_flow.to_svg(doc))
        self.assertIn("灰色细点线=地位未定", gen_flow.to_drawio(doc))
        self.assertIn("灰色细点线=地位未定", gen_flow.to_mermaid(doc))

    def test_undetermined_edges_are_not_lightness_tiered(self):
        routes = {
            0: {"edge": {"from": "A", "to": "B", "route": "undetermined"},
                "points": ((0.0, 0.0), (100.0, 0.0)), "length": 100.0},
            1: {"edge": {"from": "A", "to": "B", "route": "undetermined"},
                "points": ((0.0, 3.0), (100.0, 3.0)), "length": 100.0},
        }
        tiers = gen_flow.spatial_route_tiers([], routes)
        self.assertEqual({0: 0, 1: 0}, tiers)

    def test_undetermined_does_not_join_radial_layers(self):
        doc = demo()
        doc["flow"]["layout"] = "radial"
        doc["flow"]["hub"] = "N4"          # 固定 Hub，排除度数变化对布局的干扰
        plain = gen_flow.layout(doc, "radial")
        doc["flow"]["edges"].append(
            {"from": "N2", "to": "N5", "route": "undetermined", "direction": "one-way"})
        with_undetermined = gen_flow.layout(doc, "radial")
        self.assertEqual(plain, with_undetermined)


if __name__ == "__main__":
    unittest.main(verbosity=2)

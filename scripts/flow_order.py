#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Order-first top-down flowchart layout / router / renderer (the new default).

``flow.layout == "order"`` is the default for newly interviewed levels and for
CLI output when ``flow.layout`` is absent.  It draws a clean top-down chart:

* the start->end main route runs down the leftmost column (x == MARGIN);
* branches open to the right in extra columns, merges return to column 0;
* nodes in one level share the same top y; non-boundary nodes are rounded
  rectangles and only show their label (no id / meta / height line);
* every edge is an orthogonal polyline computed here: explicit boundary
  anchors, port slots, obstacle-avoiding A* routing, tiny parallel offsets for
  collinear overlaps and theme-aware background masks at crossings;
* draw.io styles use ``light-dark(light, dark)`` so ONE .drawio file renders
  on the warm paper background in both light and dark modes.

This module is standalone (stdlib only) and never imports gen_flow at module
level, so gen_flow can lazy-import it without creating a circular import.
The old layouts (spatial / layered / radial / sections) are untouched.

Public hooks:
    order_layout(doc) -> geometry dict (nodes / routes / crossings / labels /
                        legend / width / height / draw_order ...)
    layout(doc)       -> {node_id: (x, y)} (top-left)
    canvas_size(doc)  -> (width, height)
    to_drawio(doc)    -> mxfile XML text
    to_svg(doc)       -> static light-theme SVG text
"""

from __future__ import annotations

import heapq
import math
from collections import deque
from typing import Dict, List, Optional, Sequence, Tuple
from xml.sax.saxutils import escape, quoteattr

# ---------------------------------------------------------------------------
# geometry constants
# ---------------------------------------------------------------------------
MARGIN = 40.0
NODE_W = 184.0
NODE_H = 56.0
CIRCLE_D = 88.0
COL_GAP = 116.0
ROW_GAP = 72.0
MIN_CANVAS_W = 560.0

OBSTACLE_PAD = 10.0
LEAD = 26.0
BEND_PENALTY = 28.0
OUTER_PAD = 72.0
SELF_LOOP_OUT = 34.0

PARALLEL_OFFSET = 5.0
SHIFT_CLEARANCE = 3.0
MAX_SHIFT_STEPS = 60
MAX_REROUTES = 60
OVERLAP_PENALTY_PER_PX = 200.0
CROSSING_GAP = 12.0
CROSSING_MIN_THICKNESS = 6.0

ROLE_CIRCLE = ("start", "junction", "end")
ROLE_LABELS = {"start": "开始", "junction": "交界", "end": "结束"}
ROUTES = ("main", "secondary", "special")
ROUTE_ORDER = ROUTES
UNDETERMINED_ROUTE = "undetermined"
ALL_ROUTES = ("main", "secondary", "special", UNDETERMINED_ROUTE)
ROUTE_PRIORITY = {"undetermined": 0, "special": 1, "secondary": 2, "main": 3}
ROUTE_WIDTH = {"main": 3.2, "secondary": 2.0, "special": 2.0, "undetermined": 1.6}
ROUTE_DASH = {"main": "", "secondary": "8 4", "special": "1 5", "undetermined": "2 3"}
LEGACY_KIND = {
    "main": ("main", "one-way"),
    "branch": ("secondary", "one-way"),
    "optional": ("special", "one-way"),
    "return": ("secondary", "two-way"),
}
DIRECTIONS = ("one-way", "two-way")

# Theme tokens: (light, dark).  All text pairings below are >= 4.5:1 WCAG;
# light edge colours are dark enough to read on the paper background and the
# dark side uses the familiar brighter colours.
THEME = {
    "paper": ("#F6F1E8", "#111318"),
    "nodeFill": ("#FFFDF7", "#1B202A"),
    "nodeStroke": ("#9A8B72", "#5A6578"),
    "nodeFont": ("#2B2620", "#EAE6DD"),
    "roleFill": ("#EFE2CC", "#252B36"),
    "roleStroke": ("#8A744E", "#8A95AB"),
    "roleFont": ("#2B2620", "#EAE6DD"),
    "edgeMain": ("#1A5FBF", "#79AAFF"),
    "edgeSecondary": ("#8A5A00", "#F5B83D"),
    "edgeSpecial": ("#8A2B8A", "#D46FD4"),
    "edgeUndetermined": ("#6B7280", "#8B93A3"),
    "labelFill": ("#FFFDF7", "#1B202A"),
    "labelStroke": ("#D5C8B2", "#3B4555"),
    "labelFont": ("#2B2620", "#EAE6DD"),
    "legendFill": ("#EFE8DA", "#171C24"),
    "legendStroke": ("#DCD1BF", "#2A313D"),
    "legendFont": ("#4B4336", "#C3C9D4"),
}
ROUTE_COLOR_KEYS = {
    "main": "edgeMain",
    "secondary": "edgeSecondary",
    "special": "edgeSpecial",
    "undetermined": "edgeUndetermined",
}

LEGEND_ROWS = (
    (("route", "main", "主线蓝实线"),
     ("route", "secondary", "次要黄虚线"),
     ("route", "special", "特殊紫点线")),
    (("direction", "one-way", "单向箭头"),
     ("direction", "two-way", "双向箭头"),
     ("shape", "circle", "开始·结束"),
     ("shape", "rect", "过程节点")),
)
LEGEND_ROW_H = 30.0
LEGEND_PAD_X = 16.0
LEGEND_PAD_Y = 14.0
LEGEND_SAMPLE_W = 38.0
LEGEND_GAP = 22.0
LEGEND_TEXT_FONT = 12.0


# ---------------------------------------------------------------------------
# tiny helpers (duplicated on purpose: flow_order must stay standalone)
# ---------------------------------------------------------------------------
def _short_num(value) -> str:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return str(value)
    if number.is_integer():
        return str(int(number))
    return ("%.2f" % number).rstrip("0").rstrip(".")


def _r(value: float) -> float:
    return round(float(value), 2)


def ld(pair: Tuple[str, str]) -> str:
    """draw.io theme-adaptive colour value."""
    return "light-dark(%s,%s)" % (pair[0], pair[1])


def col(key: str) -> str:
    return ld(THEME[key])


def light(key: str) -> str:
    return THEME[key][0]


def _route_color_key(route_key: str) -> str:
    return ROUTE_COLOR_KEYS.get(route_key, "edgeMain")


def route_color(route_key: str) -> str:
    """draw.io light-dark() stroke colour for a route level."""
    return col(_route_color_key(route_key))


def route_color_light(route_key: str) -> str:
    return light(_route_color_key(route_key))


def route_of(edge: dict) -> str:
    if not isinstance(edge, dict):
        return "main"
    route = edge.get("route")
    if route in ROUTE_DASH:
        return route
    kind = edge.get("kind")
    if kind in LEGACY_KIND:
        return LEGACY_KIND[kind][0]
    return "main"


def direction_of(edge: dict) -> str:
    if not isinstance(edge, dict):
        return "one-way"
    direction = edge.get("direction")
    if direction in DIRECTIONS:
        return direction
    kind = edge.get("kind")
    if kind in LEGACY_KIND:
        return LEGACY_KIND[kind][1]
    return "one-way"


def node_label(node: dict) -> str:
    label = (node or {}).get("label")
    if label not in (None, ""):
        return str(label)
    role = (node or {}).get("role")
    if role in ROLE_LABELS:
        return ROLE_LABELS[role]
    # 只显示 label：无 label 的非角色节点不拿 id 兜底（id 永不进节点文字）
    return ""


def node_size(node: dict) -> Tuple[float, float]:
    if (node or {}).get("role") in ROLE_CIRCLE:
        return (CIRCLE_D, CIRCLE_D)
    return (NODE_W, NODE_H)


def _html(text) -> str:
    """HTML-escaped text for a draw.io mxCell value (quoteattr does XML next)."""
    return escape(str(text if text is not None else ""))


def _text_width(text: str, font_size: float = 12.0) -> float:
    width = 0.0
    for ch in str(text):
        width += font_size * 0.95 if ord(ch) > 0x2E80 else font_size * 0.56
    return width


# ---------------------------------------------------------------------------
# flow extraction + layering
# ---------------------------------------------------------------------------
def _collect(doc: dict):
    flow = (doc or {}).get("flow") or {}
    if not isinstance(flow, dict):
        flow = {}
    raw_nodes = flow.get("nodes") or []
    nodes: List[dict] = []
    by_id: Dict[str, dict] = {}
    index_of: Dict[str, int] = {}
    for node in raw_nodes:
        if not isinstance(node, dict):
            continue
        nid = node.get("id")
        if nid is None:
            continue
        nid = str(nid)
        if not nid or nid in by_id:
            continue
        by_id[nid] = node
        index_of[nid] = len(nodes)
        nodes.append(node)
    raw_edges = flow.get("edges") or []
    edges: List[dict] = []
    if isinstance(raw_edges, (list, tuple)):
        for index, edge in enumerate(raw_edges):
            if not isinstance(edge, dict):
                continue
            src, dst = edge.get("from"), edge.get("to")
            if src is None or dst is None:
                continue
            src, dst = str(src), str(dst)
            if src not in by_id or dst not in by_id:
                continue
            edges.append({"index": index, "edge": edge, "from": src, "to": dst})
    return nodes, by_id, index_of, edges


def _unique_pairs(edges: Sequence[dict]) -> List[Tuple[str, str]]:
    pairs: List[Tuple[str, str]] = []
    seen = set()
    for item in edges:
        src, dst = item["from"], item["to"]
        if src == dst or (src, dst) in seen:
            continue
        seen.add((src, dst))
        pairs.append((src, dst))
    return pairs


def _pick_root(node_ids: Sequence[str], by_id: Dict[str, dict],
               pairs: Sequence[Tuple[str, str]]) -> Optional[str]:
    if not node_ids:
        return None
    for nid in node_ids:
        if (by_id.get(nid) or {}).get("role") == "start":
            return nid
    indegree = {nid: 0 for nid in node_ids}
    for _src, dst in pairs:
        indegree[dst] = indegree.get(dst, 0) + 1
    for nid in node_ids:
        if indegree.get(nid, 0) == 0:
            return nid
    return node_ids[0]


def _find_back_edges(node_ids: Sequence[str], adj: Dict[str, List[str]],
                     root: Optional[str]) -> set:
    state = {nid: 0 for nid in node_ids}
    back = set()

    def visit(first: str) -> None:
        if state.get(first, 0) != 0:
            return
        state[first] = 1
        stack = [(first, 0)]
        while stack:
            u, i = stack[-1]
            neighbours = adj.get(u, [])
            if i < len(neighbours):
                v = neighbours[i]
                stack[-1] = (u, i + 1)
                if state.get(v, 0) == 0:
                    state[v] = 1
                    stack.append((v, 0))
                elif state.get(v, 0) == 1:
                    back.add((u, v))
            else:
                state[u] = 2
                stack.pop()

    if root is not None:
        visit(root)
    for nid in node_ids:
        if state.get(nid, 0) == 0:
            visit(nid)
    return back


def _mainline(root: Optional[str], edges: Sequence[dict]) -> set:
    """Nodes reachable from start using only ``route == main`` edges.

    Two-way edges can be traversed backwards as well (the data may store a
    bidirectional main connection in either direction).
    """
    if root is None:
        return set()
    adj: Dict[str, List[str]] = {}
    for item in edges:
        edge = item["edge"]
        if route_of(edge) != "main":
            continue
        src, dst = item["from"], item["to"]
        adj.setdefault(src, []).append(dst)
        if direction_of(edge) == "two-way":
            adj.setdefault(dst, []).append(src)
    reachable = {root}
    queue = deque([root])
    while queue:
        u = queue.popleft()
        for v in adj.get(u, ()):
            if v not in reachable:
                reachable.add(v)
                queue.append(v)
    return reachable


def _compute_layers(node_ids: Sequence[str], index_of: Dict[str, int],
                    by_id: Dict[str, dict], edges: Sequence[dict],
                    pairs: Sequence[Tuple[str, str]], root: Optional[str],
                    main: set):
    """Longest-path layering on the directed (from -> to) progression DAG.

    DFS back edges are ignored for layering (cycles never crash).  Unreachable
    nodes/parts are put on later rows.  When several main-route nodes land on
    the same level, the later one is pushed down (and descendants follow) so
    every main-route node can stay in the leftmost column.

    Returns (layers, back_edges).
    """
    adj: Dict[str, List[str]] = {nid: [] for nid in node_ids}
    for src, dst in pairs:
        adj.setdefault(src, []).append(dst)
    back = _find_back_edges(node_ids, adj, root)
    forward = [(src, dst) for src, dst in pairs if (src, dst) not in back]
    fadj: Dict[str, List[str]] = {nid: [] for nid in node_ids}
    indeg: Dict[str, int] = {nid: 0 for nid in node_ids}
    for src, dst in forward:
        fadj.setdefault(src, []).append(dst)
        indeg[dst] = indeg.get(dst, 0) + 1
    # deterministic Kahn topological order (node declaration order tie-break)
    heap = [(index_of[nid], nid) for nid in node_ids if indeg.get(nid, 0) == 0]
    heapq.heapify(heap)
    topo: List[str] = []
    while heap:
        _rank, u = heapq.heappop(heap)
        topo.append(u)
        for v in fadj.get(u, ()):
            indeg[v] -= 1
            if indeg[v] == 0:
                heapq.heappush(heap, (index_of[v], v))
    if len(topo) < len(node_ids):
        # should never happen after removing DFS back edges; stay safe anyway
        rest = [nid for nid in node_ids if nid not in set(topo)]
        topo.extend(rest)

    # reachable from the start over forward progression edges
    reachable = set()
    if root is not None:
        stack = [root]
        reachable.add(root)
        while stack:
            u = stack.pop()
            for v in fadj.get(u, ()):
                if v not in reachable:
                    reachable.add(v)
                    stack.append(v)

    layers: Dict[str, int] = {}
    if root is not None:
        layers[root] = 0
        for u in topo:
            if u not in reachable:
                continue
            for v in fadj.get(u, ()):
                if v in reachable:
                    layers[v] = max(layers.get(v, 0), layers[u] + 1)
    reach_max = max((layers[n] for n in reachable if n in layers), default=-1)

    unreachable = [nid for nid in topo if nid not in reachable]
    un_layer = {nid: 0 for nid in unreachable}
    for u in unreachable:
        for v in fadj.get(u, ()):
            if v in un_layer:
                un_layer[v] = max(un_layer[v], un_layer[u] + 1)
    base_offset = reach_max + 1 if reachable else 0
    for nid in unreachable:
        layers[nid] = base_offset + un_layer[nid]

    # Edges that point forward after the first pass are progression edges.
    # Back edges (and unreachable -> reachable links that now point upward)
    # stay ignored for layering.
    progress = [(src, dst) for src, dst in forward
                if layers.get(dst, 0) > layers.get(src, 0)]
    main_nodes = [nid for nid in node_ids if nid in main]
    guard = max(16, len(node_ids) * len(node_ids) + 16)
    for _ in range(guard):
        changed = False
        for src, dst in progress:
            if layers[dst] <= layers[src]:
                layers[dst] = layers[src] + 1
                changed = True
        seen_main_levels = {}
        for nid in main_nodes:
            level = layers[nid]
            if level in seen_main_levels:
                layers[nid] = level + 1
                changed = True
            else:
                seen_main_levels[level] = nid
        if not changed:
            break

    # compact distinct level numbers to consecutive rows
    ordered_levels = sorted(set(layers.values()))
    remap = {level: i for i, level in enumerate(ordered_levels)}
    for nid in node_ids:
        layers[nid] = remap.get(layers.get(nid, 0), 0)
    return layers, back


def _assign_lanes(node_ids: Sequence[str], index_of: Dict[str, int],
                  edges: Sequence[dict], main: set,
                  layers: Dict[str, int]) -> Dict[str, int]:
    """Mainline -> lane 0; branches get outward hop-distance lanes.

    Same-level nodes landing on the same lane are pushed to the next free
    lane on the right so no two nodes ever overlap (same level => same y).
    """
    undirected: Dict[str, List[str]] = {nid: [] for nid in node_ids}
    for item in edges:
        src, dst = item["from"], item["to"]
        if src == dst:
            continue
        undirected[src].append(dst)
        undirected[dst].append(src)
    dist: Dict[str, int] = {}
    queue = deque()
    for nid in node_ids:
        if nid in main:
            dist[nid] = 0
            queue.append(nid)
    while queue:
        u = queue.popleft()
        for v in undirected.get(u, ()):
            if v not in dist:
                dist[v] = dist[u] + 1
                queue.append(v)
    max_dist = max(dist.values(), default=0)
    desired: Dict[str, int] = {}
    for nid in node_ids:
        if nid in main:
            desired[nid] = 0
        elif nid in dist:
            desired[nid] = max(1, dist[nid])
        else:
            desired[nid] = max(1, max_dist + 1)

    lanes: Dict[str, int] = {}
    occupied = set()
    for level in sorted(set(layers.values())):
        group = [nid for nid in node_ids if layers[nid] == level]
        group.sort(key=lambda nid: (desired[nid], index_of[nid]))
        for nid in group:
            lane = desired[nid]
            while (level, lane) in occupied:
                lane += 1
            occupied.add((level, lane))
            lanes[nid] = lane
    return lanes


def _place_nodes(node_ids: Sequence[str], by_id: Dict[str, dict],
                 layers: Dict[str, int], lanes: Dict[str, int],
                 main: set) -> Dict[str, dict]:
    rects: Dict[str, dict] = {}
    level_rows: Dict[int, List[str]] = {}
    for nid in node_ids:
        level_rows.setdefault(layers[nid], []).append(nid)
    row_top: Dict[int, float] = {}
    y = MARGIN
    for level in sorted(level_rows):
        row_top[level] = y
        row_h = max(node_size(by_id[nid])[1] for nid in level_rows[level])
        y += row_h + ROW_GAP
    for nid in node_ids:
        node = by_id[nid]
        width, height = node_size(node)
        level = layers[nid]
        lane = lanes[nid]
        x = _r(MARGIN + lane * (NODE_W + COL_GAP))
        top = _r(row_top[level])
        rects[nid] = {
            "id": nid,
            "x": x,
            "y": top,
            "w": _r(width),
            "h": _r(height),
            "cx": _r(x + width / 2.0),
            "cy": _r(top + height / 2.0),
            "level": level,
            "lane": lane,
            "main": nid in main,
            "role": node.get("role"),
            "label": node_label(node),
        }
    return rects


# ---------------------------------------------------------------------------
# ports
# ---------------------------------------------------------------------------
_SIDE_NORMALS = {
    "top": (0.0, -1.0),
    "bottom": (0.0, 1.0),
    "left": (-1.0, 0.0),
    "right": (1.0, 0.0),
}


def _side_normal(side: str) -> Tuple[float, float]:
    return _SIDE_NORMALS[side]


def _point_on_side(rect: dict, side: str, pos: float) -> Tuple[float, float]:
    x, y, w, h = rect["x"], rect["y"], rect["w"], rect["h"]
    if side == "top":
        return (_r(x + pos), _r(y))
    if side == "bottom":
        return (_r(x + pos), _r(y + h))
    if side == "left":
        return (_r(x), _r(y + pos))
    return (_r(x + w), _r(y + pos))


def _arrow_sides(rects: Dict[str, dict], layers: Dict[str, int],
                 src: str, dst: str) -> Tuple[str, str]:
    if src == dst:
        return "right", "right"
    src_level, dst_level = layers[src], layers[dst]
    if dst_level > src_level:
        return "bottom", "top"
    if dst_level < src_level:
        return "top", "bottom"
    if rects[src]["cx"] < rects[dst]["cx"]:
        return "right", "left"
    if rects[src]["cx"] > rects[dst]["cx"]:
        return "left", "right"
    return "bottom", "top"


def _assign_ports(edges: Sequence[dict], rects: Dict[str, dict],
                  layers: Dict[str, int]):
    groups: Dict[Tuple[str, str], List[Tuple[tuple, int, str]]] = {}
    sides: Dict[int, Tuple[str, str]] = {}
    for item in edges:
        idx, src, dst = item["index"], item["from"], item["to"]
        src_side, dst_side = _arrow_sides(rects, layers, src, dst)
        sides[idx] = (src_side, dst_side)
        if src_side in ("top", "bottom"):
            src_key = (rects[dst]["cx"], idx, 0)
        elif src == dst:
            src_key = (rects[src]["cy"], idx, 0)
        else:
            src_key = (rects[dst]["cy"], idx, 0)
        groups.setdefault((src, src_side), []).append((src_key, idx, "from"))
        if dst_side in ("top", "bottom"):
            dst_key = (rects[src]["cx"], idx, 1)
        elif src == dst:
            dst_key = (rects[dst]["cy"], idx, 1)
        else:
            dst_key = (rects[src]["cy"], idx, 1)
        groups.setdefault((dst, dst_side), []).append((dst_key, idx, "to"))

    port_anchors: Dict[Tuple[int, str], Tuple[float, float]] = {}
    port_slots: Dict[Tuple[str, str], List[dict]] = {}
    for (nid, side), items in groups.items():
        rect = rects[nid]
        items.sort(key=lambda entry: entry[0])
        length = rect["w"] if side in ("top", "bottom") else rect["h"]
        pad = min(16.0, max(5.0, 0.18 * length))
        usable = max(1.0, length - 2.0 * pad)
        n = len(items)
        slots = []
        for position, (_key, idx, end) in enumerate(items):
            along = pad + usable * (position + 1.0) / (n + 1.0)
            anchor = _point_on_side(rect, side, _r(along))
            port_anchors[(idx, end)] = anchor
            slots.append({"edge": idx, "end": end, "anchor": anchor})
        port_slots[(nid, side)] = slots
    return port_anchors, sides, port_slots


# ---------------------------------------------------------------------------
# orthogonal router (Hanan-grid A*)
# ---------------------------------------------------------------------------
def _simplify(points: Sequence[Tuple[float, float]]) -> List[Tuple[float, float]]:
    """Drop duplicate / collinear points; keeps both endpoints."""
    cleaned: List[Tuple[float, float]] = []
    for point in points:
        px, py = float(point[0]), float(point[1])
        if cleaned and abs(cleaned[-1][0] - px) < 1e-7 and abs(cleaned[-1][1] - py) < 1e-7:
            continue
        cleaned.append((px, py))
    if len(cleaned) <= 2:
        return cleaned
    out: List[Tuple[float, float]] = [cleaned[0]]
    for i in range(1, len(cleaned) - 1):
        a, b, c = out[-1], cleaned[i], cleaned[i + 1]
        cross = ((b[0] - a[0]) * (c[1] - b[1]) -
                 (b[1] - a[1]) * (c[0] - b[0]))
        if abs(cross) < 1e-6:
            continue
        out.append(b)
    if len(out) == 1 or abs(out[-1][0] - cleaned[-1][0]) > 1e-9 or abs(out[-1][1] - cleaned[-1][1]) > 1e-9:
        out.append(cleaned[-1])
    deduped: List[Tuple[float, float]] = []
    for point in out:
        if deduped and abs(deduped[-1][0] - point[0]) < 1e-7 and abs(deduped[-1][1] - point[1]) < 1e-7:
            continue
        deduped.append(point)
    return deduped


def _seg_hits_rect_interior(p, q, rect, eps: float = 1e-6) -> bool:
    """True if the axis-aligned segment (p,q) enters the open interior of rect."""
    x0, y0, x1, y1 = rect
    px, py = p
    qx, qy = q
    if abs(py - qy) < 1e-7:
        y = py
        if not (y0 + eps < y < y1 - eps):
            return False
        lo, hi = (px, qx) if px <= qx else (qx, px)
        return min(hi, x1 - eps) - max(lo, x0 + eps) > eps
    if abs(px - qx) < 1e-7:
        x = px
        if not (x0 + eps < x < x1 - eps):
            return False
        lo, hi = (py, qy) if py <= qy else (qy, py)
        return min(hi, y1 - eps) - max(lo, y0 + eps) > eps
    return False


def _segment_axis(a, b) -> Optional[str]:
    if abs(a[1] - b[1]) < 1e-7:
        return "h"
    if abs(a[0] - b[0]) < 1e-7:
        return "v"
    return None


def _astar_orthogonal(start: Tuple[float, float], goal: Tuple[float, float],
                      obstacles: Sequence[Tuple[float, float, float, float]],
                      bounds: Tuple[float, float, float, float],
                      extra_xs: Sequence[float] = (),
                      extra_ys: Sequence[float] = (),
                      avoid_segments: Sequence[Tuple[Tuple[float, float], Tuple[float, float]]] = ()):
    """Shortest orthogonal path on the Hanan grid + modest bend penalty.

    obstacles are (x0, y0, x1, y1) expanded rectangles; their boundary is
    walkable, the open interior is blocked.  Deterministic (heap counter
    tie-break) and fast: only obstacle edges / terminals / outer bounds are
    grid coordinates, not every pixel.
    """
    eps = 1e-6
    xs_set = {_r(start[0]), _r(goal[0])}
    ys_set = {_r(start[1]), _r(goal[1])}
    normalized = []
    for (x0, y0, x1, y1) in obstacles:
        x0, y0, x1, y1 = _r(x0), _r(y0), _r(x1), _r(y1)
        normalized.append((x0, y0, x1, y1))
        xs_set.update((x0, x1))
        ys_set.update((y0, y1))
    left, top, right, bottom = bounds
    xs_set.update((_r(left), _r(right)))
    ys_set.update((_r(top), _r(bottom)))
    for value in extra_xs:
        if left <= value <= right:
            xs_set.add(_r(value))
    for value in extra_ys:
        if top <= value <= bottom:
            ys_set.add(_r(value))
    xs = sorted(xs_set)
    ys = sorted(ys_set)
    if len(xs) < 2 or len(ys) < 2:
        return None
    xi = {value: i for i, value in enumerate(xs)}
    yi = {value: i for i, value in enumerate(ys)}
    nx, ny = len(xs), len(ys)

    # blocked points / edges (precomputed so A* stays fast)
    point_blocked = [[False] * nx for _ in range(ny)]
    hblocked = [[False] * (nx - 1) for _ in range(ny)]
    vblocked = [[False] * nx for _ in range(ny - 1)]
    for (x0, y0, x1, y1) in normalized:
        xlo, xhi = xi.get(x0), xi.get(x1)
        ylo, yhi = yi.get(y0), yi.get(y1)
        if None in (xlo, xhi, ylo, yhi) or xlo >= xhi or ylo >= yhi:
            continue
        for iy in range(ylo + 1, yhi):
            row = point_blocked[iy]
            for ix in range(xlo + 1, xhi):
                row[ix] = True
            hrow = hblocked[iy]
            for ix in range(xlo, xhi):
                hrow[ix] = True
        for ix in range(xlo + 1, xhi):
            for iy in range(ylo, yhi):
                vblocked[iy][ix] = True

    sx, sy = xi.get(_r(start[0])), yi.get(_r(start[1]))
    gx, gy = xi.get(_r(goal[0])), yi.get(_r(goal[1]))
    if None in (sx, sy, gx, gy):
        return None
    if (sx, sy) == (gx, gy):
        return [tuple(start), tuple(goal)]

    # Existing routes to avoid when re-routing: bucket by 0.5px so collinear
    # near-equal coordinates (overlap tolerance) are found with O(1) lookups.
    avoid_h: Dict[int, List[Tuple[float, float]]] = {}
    avoid_v: Dict[int, List[Tuple[float, float]]] = {}
    for c, d in avoid_segments:
        if abs(c[1] - d[1]) < 1e-7 and abs(c[0] - d[0]) > 1e-6:
            bucket = int(round(c[1] * 2.0))
            avoid_h.setdefault(bucket, []).append(
                (min(c[0], d[0]), max(c[0], d[0])))
        elif abs(c[0] - d[0]) < 1e-7 and abs(c[1] - d[1]) > 1e-6:
            bucket = int(round(c[0] * 2.0))
            avoid_v.setdefault(bucket, []).append(
                (min(c[1], d[1]), max(c[1], d[1])))

    def shared_length_horizontal(y: float, lo: float, hi: float) -> float:
        total = 0.0
        bucket = int(round(y * 2.0))
        for near in (bucket - 1, bucket, bucket + 1):
            for a0, a1 in avoid_h.get(near, ()):
                total += max(0.0, min(hi, a1) - max(lo, a0))
        return total

    def shared_length_vertical(x: float, lo: float, hi: float) -> float:
        total = 0.0
        bucket = int(round(x * 2.0))
        for near in (bucket - 1, bucket, bucket + 1):
            for a0, a1 in avoid_v.get(near, ()):
                total += max(0.0, min(hi, a1) - max(lo, a0))
        return total

    def heuristic(ix: int, iy: int) -> float:
        return abs(xs[ix] - goal[0]) + abs(ys[iy] - goal[1])

    start_state = (sx, sy, 0)
    goal_cell = (gx, gy)
    came: Dict[tuple, tuple] = {}
    best: Dict[tuple, float] = {start_state: 0.0}
    counter = 0
    heap = [(heuristic(sx, sy), counter, 0.0, sx, sy, 0)]
    final_state = None
    # directions: dx, dy, axis(1=horizontal, 2=vertical)
    moves = ((1, 0, 1), (-1, 0, 1), (0, 1, 2), (0, -1, 2))
    while heap:
        _f, _order, g, ix, iy, direction = heapq.heappop(heap)
        state = (ix, iy, direction)
        if g > best.get(state, float("inf")) + 1e-9:
            continue
        if (ix, iy) == goal_cell:
            final_state = state
            break
        for dx, dy, axis in moves:
            nxi, nyi = ix + dx, iy + dy
            if nxi < 0 or nyi < 0 or nxi >= nx or nyi >= ny:
                continue
            if axis == 1:
                edge_index = ix if dx > 0 else nxi
                if hblocked[iy][edge_index]:
                    continue
                step = abs(xs[nxi] - xs[ix])
            else:
                edge_index = iy if dy > 0 else nyi
                if vblocked[edge_index][ix]:
                    continue
                step = abs(ys[nyi] - ys[iy])
            if point_blocked[nyi][nxi]:
                continue
            turn = BEND_PENALTY if (direction != 0 and direction != axis) else 0.0
            ng = g + step + turn
            if axis == 1:
                lo, hi = (xs[ix], xs[nxi]) if xs[ix] <= xs[nxi] else (xs[nxi], xs[ix])
                shared = shared_length_horizontal(ys[iy], lo, hi)
            else:
                lo, hi = (ys[iy], ys[nyi]) if ys[iy] <= ys[nyi] else (ys[nyi], ys[iy])
                shared = shared_length_vertical(xs[ix], lo, hi)
            if shared > 0.0:
                ng += OVERLAP_PENALTY_PER_PX * shared
            nstate = (nxi, nyi, axis)
            if ng + 1e-9 >= best.get(nstate, float("inf")):
                continue
            best[nstate] = ng
            came[nstate] = state
            counter += 1
            heapq.heappush(heap, (ng + heuristic(nxi, nyi), counter, ng, nxi, nyi, axis))
    if final_state is None:
        return None
    cells: List[Tuple[float, float]] = []
    state = final_state
    while True:
        cells.append((xs[state[0]], ys[state[1]]))
        if state not in came:
            break
        state = came[state]
    cells.reverse()
    cells[0] = (float(start[0]), float(start[1]))
    cells[-1] = (float(goal[0]), float(goal[1]))
    return _simplify(cells)


def _polyline_clear(points, obstacles) -> bool:
    for a, b in zip(points, points[1:]):
        if _segment_axis(a, b) is None:
            return False
        for rect in obstacles:
            if _seg_hits_rect_interior(a, b, rect, 0.01):
                return False
    return True


def _fallback_route(start, goal, obstacles, bounds):
    """Outer-corridor fallback (only used if the Hanan A* ever fails)."""
    left, top, right, bottom = bounds
    candidates = [
        [start, (right - 1.0, start[1]), (right - 1.0, goal[1]), goal],
        [start, (left + 1.0, start[1]), (left + 1.0, goal[1]), goal],
        [start, (start[0], top + 1.0), (goal[0], top + 1.0), goal],
        [start, (start[0], bottom - 1.0), (goal[0], bottom - 1.0), goal],
        [start, (right - 1.0, start[1]), (right - 1.0, top + 1.0),
         (goal[0], top + 1.0), goal],
        [start, (right - 1.0, start[1]), (right - 1.0, bottom - 1.0),
         (goal[0], bottom - 1.0), goal],
    ]
    for candidate in candidates:
        points = _simplify(candidate)
        if _polyline_clear(points, obstacles):
            return points
    return _simplify(candidates[0])


def _self_loop_points(anchor_a, anchor_b, rect, bounds):
    right = rect["x"] + rect["w"]
    x_out = _r(min(bounds[2] - 1.0, right + SELF_LOOP_OUT))
    points = [anchor_a, (x_out, anchor_a[1]), (x_out, anchor_b[1]), anchor_b]
    return _simplify(points)


def _route_edges(edges: Sequence[dict], rects: Dict[str, dict],
                 layers: Dict[str, int], port_anchors: Dict[Tuple[int, str], tuple],
                 sides: Dict[int, Tuple[str, str]],
                 bounds: Tuple[float, float, float, float]) -> Dict[int, dict]:
    obstacles = [
        (_r(r["x"] - OBSTACLE_PAD), _r(r["y"] - OBSTACLE_PAD),
         _r(r["x"] + r["w"] + OBSTACLE_PAD), _r(r["y"] + r["h"] + OBSTACLE_PAD))
        for r in rects.values()
    ]
    routes: Dict[int, dict] = {}
    for item in edges:
        idx, src, dst = item["index"], item["from"], item["to"]
        edge = item["edge"]
        src_side, dst_side = sides[idx]
        anchor_a = port_anchors[(idx, "from")]
        anchor_b = port_anchors[(idx, "to")]
        if src == dst:
            points = _self_loop_points(anchor_a, anchor_b, rects[src], bounds)
        else:
            n_a = _side_normal(src_side)
            n_b = _side_normal(dst_side)
            s_lead = (_r(anchor_a[0] + n_a[0] * LEAD), _r(anchor_a[1] + n_a[1] * LEAD))
            t_lead = (_r(anchor_b[0] + n_b[0] * LEAD), _r(anchor_b[1] + n_b[1] * LEAD))
            grid_path = _astar_orthogonal(s_lead, t_lead, obstacles, bounds)
            if grid_path is None:
                grid_path = _fallback_route(s_lead, t_lead, obstacles, bounds)
            raw = [anchor_a] + list(grid_path) + [anchor_b]
            simplified = _simplify(raw)
            points = _simplify([(_r(p[0]), _r(p[1])) for p in simplified])
            if len(points) < 2:
                points = [anchor_a, anchor_b]
        length = 0.0
        for a, b in zip(points, points[1:]):
            length += abs(b[0] - a[0]) + abs(b[1] - a[1])
        route_key = route_of(edge)
        routes[idx] = {
            "index": idx,
            "edge": edge,
            "from": src,
            "to": dst,
            "route": route_key,
            "direction": direction_of(edge),
            "points": points,
            "length": _r(length),
            "bends": max(0, len(points) - 2),
            "start_side": src_side,
            "end_side": dst_side,
            "start_anchor": points[0],
            "end_anchor": points[-1],
        }
    return routes


# ---------------------------------------------------------------------------
# overlap offsets + crossings
# ---------------------------------------------------------------------------
def _route_segments(points):
    result = []
    for i in range(len(points) - 1):
        a, b = points[i], points[i + 1]
        axis = _segment_axis(a, b)
        result.append((i, a, b, axis))
    return result


def _find_overlaps(routes: Dict[int, dict]) -> List[dict]:
    indices = sorted(routes)
    segs = {idx: _route_segments(routes[idx]["points"]) for idx in indices}
    overlaps: List[dict] = []
    for a_i in range(len(indices)):
        for b_i in range(a_i + 1, len(indices)):
            i, j = indices[a_i], indices[b_i]
            for (si, a, b, axis_a) in segs[i]:
                if axis_a is None:
                    continue
                for (sj, c, d, axis_b) in segs[j]:
                    if axis_b != axis_a:
                        continue
                    if axis_a == "h":
                        if abs(a[1] - c[1]) > 0.5:
                            continue
                        lo = max(min(a[0], b[0]), min(c[0], d[0]))
                        hi = min(max(a[0], b[0]), max(c[0], d[0]))
                        coord = a[1]
                    else:
                        if abs(a[0] - c[0]) > 0.5:
                            continue
                        lo = max(min(a[1], b[1]), min(c[1], d[1]))
                        hi = min(max(a[1], b[1]), max(c[1], d[1]))
                        coord = a[0]
                    if hi - lo > 0.75:
                        overlaps.append({
                            "edges": (i, j),
                            "segments": (si, sj),
                            "axis": axis_a,
                            "coord": coord,
                            "lo": lo,
                            "hi": hi,
                            "overlap": hi - lo,
                        })
    return overlaps


def _shift_segment(points: Sequence[Tuple[float, float]], seg_index: int,
                   delta: float, axis: str,
                   node_rects: Sequence[Tuple[float, float, float, float]],
                   padded_rects: Optional[Sequence[Tuple[float, float, float, float]]] = None):
    """Shift one interior route segment perpendicular; return new points or None."""
    if seg_index <= 0 or seg_index >= len(points) - 2:
        return None
    a, b = points[seg_index], points[seg_index + 1]
    if _segment_axis(a, b) != axis:
        return None
    if axis == "h":
        new_a = (_r(a[0]), _r(a[1] + delta))
        new_b = (_r(b[0]), _r(b[1] + delta))
    else:
        new_a = (_r(a[0] + delta), _r(a[1]))
        new_b = (_r(b[0] + delta), _r(b[1]))
    new_points = list(points)
    new_points[seg_index] = new_a
    new_points[seg_index + 1] = new_b
    # adjacent segments must not flip direction or collapse
    for index in (seg_index - 1, seg_index + 1):
        if index < 0 or index >= len(new_points) - 1:
            continue
        old_vec = (points[index + 1][0] - points[index][0],
                   points[index + 1][1] - points[index][1])
        new_vec = (new_points[index + 1][0] - new_points[index][0],
                   new_points[index + 1][1] - new_points[index][1])
        old_len = abs(old_vec[0]) + abs(old_vec[1])
        new_len = abs(new_vec[0]) + abs(new_vec[1])
        if new_len < 0.5:
            return None
        if old_vec[0] * new_vec[0] + old_vec[1] * new_vec[1] <= 0:
            return None
        if old_len > 0 and new_len < 0.5:
            return None
    segment_count = len(new_points) - 1
    for segment_index, (a2, b2) in enumerate(zip(new_points, new_points[1:])):
        if _segment_axis(a2, b2) is None:
            return None
        # terminal lead segments are allowed to cross the clearance band of
        # their own anchor; interior segments must keep the padded clearance
        rects_to_check = (padded_rects
                          if padded_rects is not None and 0 < segment_index < segment_count - 1
                          else node_rects)
        for rect in rects_to_check:
            if _seg_hits_rect_interior(a2, b2, rect, 1e-6):
                return None
    return new_points


def _update_route_metrics(route: dict) -> None:
    points = route["points"]
    length = 0.0
    for a, b in zip(points, points[1:]):
        length += abs(b[0] - a[0]) + abs(b[1] - a[1])
    route["length"] = _r(length)
    route["bends"] = max(0, len(points) - 2)
    route["start_anchor"] = points[0]
    route["end_anchor"] = points[-1]


def _overlap_measure(overlaps: Sequence[dict]) -> Tuple[float, int]:
    # total overlapped px first (readability issue), number of overlaps as tiebreak
    return (sum(float(o["overlap"]) for o in overlaps), len(overlaps))


def _reroute_avoiding(route: dict, routes: Dict[int, dict],
                      rects: Dict[str, dict], bounds) -> Optional[List[Tuple[float, float]]]:
    """Re-run the A* for one route with extra channel lines and a heavy
    penalty for reusing any collinear segment of the other routes.

    Used only when shifting an interior segment cannot fix an overlap that
    involves a terminal segment anchored on a node boundary.
    """
    src, dst = route["from"], route["to"]
    if src == dst or route.get("start_side") is None:
        return None
    anchor_a = route["start_anchor"]
    anchor_b = route["end_anchor"]
    n_a = _side_normal(route["start_side"])
    n_b = _side_normal(route["end_side"])
    s_lead = (_r(anchor_a[0] + n_a[0] * LEAD), _r(anchor_a[1] + n_a[1] * LEAD))
    t_lead = (_r(anchor_b[0] + n_b[0] * LEAD), _r(anchor_b[1] + n_b[1] * LEAD))
    obstacles = [
        (_r(r["x"] - OBSTACLE_PAD), _r(r["y"] - OBSTACLE_PAD),
         _r(r["x"] + r["w"] + OBSTACLE_PAD), _r(r["y"] + r["h"] + OBSTACLE_PAD))
        for r in rects.values()
    ]
    other_segments = []
    extra_xs = set()
    extra_ys = set()
    pxs = (anchor_a[0], s_lead[0], anchor_b[0], t_lead[0])
    pys = (anchor_a[1], s_lead[1], anchor_b[1], t_lead[1])
    for value in pxs:
        extra_xs.update((_r(value - PARALLEL_OFFSET), _r(value + PARALLEL_OFFSET)))
    for value in pys:
        extra_ys.update((_r(value - PARALLEL_OFFSET), _r(value + PARALLEL_OFFSET)))
    for other_index, other in routes.items():
        if other_index == route["index"]:
            continue
        pts = other["points"]
        for a, b in zip(pts, pts[1:]):
            other_segments.append((a, b))
        for px, py in pts:
            extra_xs.update((_r(px - PARALLEL_OFFSET), _r(px + PARALLEL_OFFSET),
                             _r(px - 2.0 * PARALLEL_OFFSET), _r(px + 2.0 * PARALLEL_OFFSET)))
            extra_ys.update((_r(py - PARALLEL_OFFSET), _r(py + PARALLEL_OFFSET),
                             _r(py - 2.0 * PARALLEL_OFFSET), _r(py + 2.0 * PARALLEL_OFFSET)))
    path = _astar_orthogonal(s_lead, t_lead, obstacles, bounds,
                             extra_xs=sorted(extra_xs), extra_ys=sorted(extra_ys),
                             avoid_segments=other_segments)
    if path is None:
        return None
    points = _simplify([anchor_a] + list(path) + [anchor_b])
    points = _simplify([(_r(p[0]), _r(p[1])) for p in points])
    if len(points) < 2:
        return None
    return points


def _resolve_overlaps(routes: Dict[int, dict], rects: Dict[str, dict],
                      bounds) -> List[dict]:
    """Fix collinear overlaps: tiny perpendicular shifts first, then (when a
    terminal segment is involved) one re-route with overlap penalty."""
    # keep a small clearance when shifting: never let an offset slide onto a
    # node border (would touch the node stroke and look like a crossing)
    node_rects = [(r["x"], r["y"], r["x"] + r["w"], r["y"] + r["h"])
                  for r in rects.values()]
    padded_rects = [(r["x"] - SHIFT_CLEARANCE, r["y"] - SHIFT_CLEARANCE,
                     r["x"] + r["w"] + SHIFT_CLEARANCE, r["y"] + r["h"] + SHIFT_CLEARANCE)
                    for r in rects.values()]
    reroutes = 0
    for _ in range(MAX_SHIFT_STEPS + MAX_REROUTES * 2):
        overlaps = _find_overlaps(routes)
        if not overlaps:
            return []
        current = _overlap_measure(overlaps)
        progressed = False
        for overlap in overlaps:
            i, j = overlap["edges"]
            si, sj = overlap["segments"]
            axis = overlap["axis"]
            # shift the later (usually branch/less important) route first
            for route_index, seg_index in ((j, sj), (i, si)):
                for delta in (PARALLEL_OFFSET, -PARALLEL_OFFSET):
                    candidate = _shift_segment(routes[route_index]["points"],
                                               seg_index, delta, axis, node_rects,
                                               padded_rects)
                    if candidate is None:
                        continue
                    old_points = routes[route_index]["points"]
                    routes[route_index]["points"] = candidate
                    after = _overlap_measure(_find_overlaps(routes))
                    if after < current:
                        _update_route_metrics(routes[route_index])
                        progressed = True
                        break
                    # a shift that only moves the overlap elsewhere is a cycle;
                    # roll it back and let the re-route step handle it
                    routes[route_index]["points"] = old_points
                if progressed:
                    break
            if progressed:
                break
        if progressed:
            continue
        # No interior segment could be shifted (terminal anchors involved):
        # re-route one of the conflicting edges around the existing routes.
        if reroutes >= MAX_REROUTES:
            break
        best_choice = None
        before = current
        for overlap in overlaps:
            i, j = overlap["edges"]
            for route_index in (j, i):
                route = routes[route_index]
                candidate_points = _reroute_avoiding(route, routes, rects, bounds)
                if candidate_points is None:
                    continue
                old_points = route["points"]
                old_length = route.get("length", 0.0)
                old_bends = route.get("bends", 0)
                route["points"] = candidate_points
                _update_route_metrics(route)
                after = _overlap_measure(_find_overlaps(routes))
                if after < before:
                    best_choice = True
                    break
                route["points"] = old_points
                route["length"] = old_length
                route["bends"] = old_bends
                route["start_anchor"] = old_points[0]
                route["end_anchor"] = old_points[-1]
            if best_choice:
                break
        if not best_choice:
            break
        reroutes += 1
    return _find_overlaps(routes)


def _draw_rank(route: dict) -> Tuple[int, int]:
    """Higher rank is drawn later (on top).  main > secondary > special."""
    return (ROUTE_PRIORITY.get(route.get("route"), 1), -int(route.get("index", 0)))


def _find_crossings(routes: Dict[int, dict]) -> List[dict]:
    indices = sorted(routes)
    segs = {idx: _route_segments(routes[idx]["points"]) for idx in indices}
    crossings: List[dict] = []
    seen = set()
    for a_i in range(len(indices)):
        for b_i in range(a_i + 1, len(indices)):
            i, j = indices[a_i], indices[b_i]
            for (si, a, b, axis_a) in segs[i]:
                if axis_a is None:
                    continue
                for (sj, c, d, axis_b) in segs[j]:
                    if axis_b is None or axis_b == axis_a:
                        continue
                    if axis_a == "h":
                        y = a[1]
                        x = c[0]
                        if not (min(a[0], b[0]) + 0.5 < x < max(a[0], b[0]) - 0.5):
                            continue
                        if not (min(c[1], d[1]) + 0.5 < y < max(c[1], d[1]) - 0.5):
                            continue
                        i_axis, j_axis = "h", "v"
                    else:
                        x = a[0]
                        y = c[1]
                        if not (min(a[1], b[1]) + 0.5 < y < max(a[1], b[1]) - 0.5):
                            continue
                        if not (min(c[0], d[0]) + 0.5 < x < max(c[0], d[0]) - 0.5):
                            continue
                        i_axis, j_axis = "v", "h"
                    if _draw_rank(routes[i]) > _draw_rank(routes[j]):
                        over, under, under_axis = i, j, j_axis
                    else:
                        over, under, under_axis = j, i, i_axis
                    key = (_r(x), _r(y), over, under)
                    if key in seen:
                        continue
                    seen.add(key)
                    crossings.append({
                        "point": (_r(x), _r(y)),
                        "over": over,
                        "under": under,
                        "under_axis": under_axis,
                    })
    crossings.sort(key=lambda item: (item["point"][0], item["point"][1],
                                     item["over"], item["under"]))
    return crossings


# ---------------------------------------------------------------------------
# labels + legend layout
# ---------------------------------------------------------------------------
def _boxes_overlap(a, b) -> bool:
    return (a[0] < b[0] + b[2] and b[0] < a[0] + a[2] and
            a[1] < b[1] + b[3] and b[1] < a[1] + a[3])


def _place_labels(routes: Dict[int, dict], rects: Dict[str, dict]) -> Dict[int, dict]:
    labels: Dict[int, dict] = {}
    placed: List[Tuple[float, float, float, float]] = []
    node_boxes = [(r["x"] - 2.0, r["y"] - 2.0, r["w"] + 4.0, r["h"] + 4.0)
                  for r in rects.values()]
    for idx in sorted(routes):
        route = routes[idx]
        text = str((route.get("edge") or {}).get("label") or "").strip()
        if not text:
            continue
        width = _r(_text_width(text, 11.0) + 14.0)
        height = 20.0
        points = route["points"]
        segments = []
        total = 0.0
        for k in range(len(points) - 1):
            a, b = points[k], points[k + 1]
            length = abs(b[0] - a[0]) + abs(b[1] - a[1])
            total += length
            segments.append((k, a, b, length))
        candidates = []
        acc = 0.0
        for (k, a, b, length) in segments:
            if length < 1.0:
                acc += length
                continue
            horizontal = abs(a[1] - b[1]) < 1e-7
            for frac in (0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9):
                along = acc + length * frac
                cx = a[0] + (b[0] - a[0]) * frac
                cy = a[1] + (b[1] - a[1]) * frac
                score = (0 if horizontal else 1,
                         round(abs(along - total * 0.5), 2),
                         -length, k, frac)
                candidates.append((score, cx, cy))
            acc += length
        candidates.sort(key=lambda item: item[0])
        chosen = None
        for (_score, cx, cy) in candidates:
            x = max(2.0, _r(cx - width / 2.0))
            y = max(2.0, _r(cy - height / 2.0))
            box = (x, y, width, height)
            if any(_boxes_overlap(box, other) for other in node_boxes):
                continue
            if any(_boxes_overlap(box, other) for other in placed):
                continue
            chosen = box
            break
        if chosen is None:
            # last resort: midpoint of the longest segment (still on the line)
            longest = max(segments, key=lambda item: item[3]) if segments else None
            if longest is None:
                continue
            _k, a, b, _length = longest
            cx, cy = (a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0
            chosen = (max(2.0, _r(cx - width / 2.0)),
                      max(2.0, _r(cy - height / 2.0)), width, height)
        labels[idx] = {
            "edge": idx,
            "text": text,
            "x": chosen[0],
            "y": chosen[1],
            "w": chosen[2],
            "h": chosen[3],
        }
        placed.append(chosen)
    return labels


def _layout_legend(chart_bottom: float) -> dict:
    rows = []
    max_row_w = 0.0
    for row in LEGEND_ROWS:
        x = 0.0
        items = []
        for kind, key, text in row:
            text_w = _r(_text_width(text, LEGEND_TEXT_FONT) + 2.0)
            sample_w = LEGEND_SAMPLE_W if kind in ("route", "direction") else 20.0
            item_w = sample_w + 8.0 + text_w
            items.append({
                "kind": kind,
                "key": key,
                "text": text,
                "x": _r(x),
                "sample_w": _r(sample_w),
                "text_w": text_w,
            })
            x += item_w + LEGEND_GAP
        row_w = x - LEGEND_GAP
        max_row_w = max(max_row_w, row_w)
        rows.append(items)
    panel_w = _r(max(max_row_w, 360.0) + 2.0 * LEGEND_PAD_X)
    panel_h = _r(2.0 * LEGEND_PAD_Y + LEGEND_ROW_H * len(rows))
    panel_x = MARGIN
    panel_y = _r(chart_bottom + 28.0)
    for row_index, items in enumerate(rows):
        cy = _r(panel_y + LEGEND_PAD_Y + LEGEND_ROW_H * row_index + LEGEND_ROW_H / 2.0)
        for item in items:
            item["x"] = _r(panel_x + LEGEND_PAD_X + item["x"])
            item["cy"] = cy
    return {
        "panel": (panel_x, panel_y, panel_w, panel_h),
        "rows": rows,
    }


# ---------------------------------------------------------------------------
# geometry assembly
# ---------------------------------------------------------------------------
def order_layout(doc: dict) -> dict:
    """Compute the complete order-first geometry (no XML / SVG building)."""
    nodes, by_id, index_of, edges = _collect(doc)
    node_ids = [str(node.get("id")) for node in nodes]
    pairs = _unique_pairs(edges)
    root = _pick_root(node_ids, by_id, pairs)
    main = _mainline(root, edges)
    layers, back_edges = _compute_layers(node_ids, index_of, by_id, edges,
                                         pairs, root, main)
    lanes = _assign_lanes(node_ids, index_of, edges, main, layers)
    rects = _place_nodes(node_ids, by_id, layers, lanes, main)

    port_anchors, sides, port_slots = _assign_ports(edges, rects, layers)

    if rects:
        max_x = max(r["x"] + r["w"] for r in rects.values())
        max_y = max(r["y"] + r["h"] for r in rects.values())
        bounds = (_r(max(6.0, MARGIN - 36.0)), _r(max(6.0, MARGIN - 36.0)),
                  _r(max_x + OUTER_PAD), _r(max_y + OUTER_PAD))
    else:
        bounds = (12.0, 12.0, 600.0, 320.0)

    routes = _route_edges(edges, rects, layers, port_anchors, sides, bounds)
    overlaps = _resolve_overlaps(routes, rects, bounds)
    crossings = _find_crossings(routes)
    labels = _place_labels(routes, rects)
    draw_order = sorted(routes, key=lambda idx: _draw_rank(routes[idx]))

    chart_bottom = 0.0
    geom_right = 0.0
    for rect in rects.values():
        chart_bottom = max(chart_bottom, rect["y"] + rect["h"])
        geom_right = max(geom_right, rect["x"] + rect["w"])
    for route in routes.values():
        for px, py in route["points"]:
            chart_bottom = max(chart_bottom, py)
            geom_right = max(geom_right, px)
    for label in labels.values():
        chart_bottom = max(chart_bottom, label["y"] + label["h"])
        geom_right = max(geom_right, label["x"] + label["w"])
    legend = _layout_legend(chart_bottom)
    panel_x, panel_y, panel_w, panel_h = legend["panel"]
    width = _r(max(MIN_CANVAS_W, geom_right + MARGIN, panel_x + panel_w + MARGIN))
    height = _r(panel_y + panel_h + MARGIN)
    title = ((doc or {}).get("meta") or {}).get("name") or \
        ((doc or {}).get("meta") or {}).get("levelId") or "flow"
    version = str(((doc or {}).get("meta") or {}).get("version") or 1)
    return {
        "nodes": rects,
        "node_order": node_ids,
        "edges": edges,
        "routes": routes,
        "crossings": crossings,
        "overlaps": overlaps,
        "back_edges": sorted(back_edges),
        "labels": labels,
        "legend": legend,
        "draw_order": draw_order,
        "port_slots": port_slots,
        "mainline": set(main),
        "root": root,
        "bounds": bounds,
        "width": width,
        "height": height,
        "title": str(title),
        "version": version,
    }


def layout(doc: dict) -> Dict[str, Tuple[float, float]]:
    """Compatibility hook: {node_id: (x, y)} (top-left corner)."""
    geo = order_layout(doc)
    return {nid: (rect["x"], rect["y"]) for nid, rect in geo["nodes"].items()}


def canvas_size(doc: dict) -> Tuple[float, float]:
    geo = order_layout(doc)
    return geo["width"], geo["height"]


# ---------------------------------------------------------------------------
# draw.io rendering
# ---------------------------------------------------------------------------
def _vertex_xml(cell_id: str, value_html: str, style: str,
                x: float, y: float, w: float, h: float) -> str:
    return (
        '        <mxCell id=%s value=%s style=%s vertex="1" parent="1">\n'
        '          <mxGeometry x="%.2f" y="%.2f" width="%.2f" height="%.2f" as="geometry" />\n'
        "        </mxCell>"
    ) % (quoteattr(cell_id), quoteattr(value_html), quoteattr(style),
         float(x), float(y), float(w), float(h))


def _order_node_style(node: dict) -> str:
    if (node or {}).get("role") in ROLE_CIRCLE:
        return (
            "ellipse;whiteSpace=wrap;html=1;fillColor=%s;strokeColor=%s;fontColor=%s;"
            "fontSize=13;fontStyle=1;align=center;verticalAlign=middle;strokeWidth=1.6;"
        ) % (col("roleFill"), col("roleStroke"), col("roleFont"))
    return (
        "rounded=1;whiteSpace=wrap;html=1;fillColor=%s;strokeColor=%s;fontColor=%s;"
        "fontSize=13;align=center;verticalAlign=middle;arcSize=18;strokeWidth=1.4;"
    ) % (col("nodeFill"), col("nodeStroke"), col("nodeFont"))


def _order_edge_style(edge: dict, route_key: str, exit_x: float, exit_y: float,
                      entry_x: float, entry_y: float) -> str:
    style = (
        "edgeStyle=none;rounded=0;html=1;strokeColor=%s;strokeWidth=%s;"
        "endArrow=block;endSize=8;endFill=1;"
    ) % (route_color(route_key), _short_num(ROUTE_WIDTH.get(route_key, 2.0)))
    if direction_of(edge) == "two-way":
        style += "startArrow=block;startSize=8;startFill=1;"
    else:
        style += "startArrow=none;"
    dash = ROUTE_DASH.get(route_key, "")
    if dash:
        style += "dashed=1;dashPattern=%s;" % dash
    style += (
        "fontSize=11;fontColor=%s;labelBackgroundColor=%s;labelBorderColor=%s;"
        "labelPadding=2;noLabel=1;"
        "exitX=%.5f;exitY=%.5f;entryX=%.5f;entryY=%.5f;"
        "exitDx=0;exitDy=0;entryDx=0;entryDy=0;exitPerimeter=0;entryPerimeter=0;"
    ) % (col("labelFont"), col("labelFill"), col("labelStroke"),
         exit_x, exit_y, entry_x, entry_y)
    return style


def _edge_geometry_xml(interior) -> str:
    if interior:
        points = "\n".join(
            '            <mxPoint x="%.2f" y="%.2f" />' % (float(p[0]), float(p[1]))
            for p in interior)
        return (
            '          <mxGeometry relative="1" as="geometry">\n'
            '            <Array as="points">\n'
            "%s\n"
            "            </Array>\n"
            "          </mxGeometry>" % points
        )
    return (
        '          <mxGeometry relative="1" as="geometry">\n'
        '            <Array as="points" />\n'
        "          </mxGeometry>"
    )


def _legend_cells(geo: dict) -> List[str]:
    legend = geo["legend"]
    px, py, pw, ph = legend["panel"]
    cells: List[str] = []
    panel_style = (
        "rounded=1;arcSize=10;fillColor=%s;strokeColor=%s;locked=1;movable=0;"
        "resizable=0;deletable=0;connectable=0;pointerEvents=0;"
    ) % (col("legendFill"), col("legendStroke"))
    cells.append(_vertex_xml("legend-panel", "", panel_style, px, py, pw, ph))
    for row in legend["rows"]:
        for item in row:
            kind, key, text = item["kind"], item["key"], item["text"]
            x = item["x"]
            cy = item["cy"]
            sample_w = item["sample_w"]
            if kind == "route":
                style = (
                    "shape=line;html=1;strokeColor=%s;strokeWidth=%s;"
                ) % (route_color(key), _short_num(ROUTE_WIDTH[key]))
                dash = ROUTE_DASH.get(key, "")
                if dash:
                    style += "dashed=1;dashPattern=%s;" % dash
                cells.append(_vertex_xml("legend-route-%s" % key, "", style,
                                         x, _r(cy - 1.0), sample_w, 2.0))
            elif kind == "direction":
                style = (
                    "shape=line;html=1;strokeColor=%s;strokeWidth=2;"
                ) % col("legendFont")
                cells.append(_vertex_xml("legend-direction-%s" % key, "", style,
                                         x, _r(cy - 1.0), sample_w, 2.0))
            elif kind == "shape":
                if key == "circle":
                    style = ("ellipse;html=1;fillColor=%s;strokeColor=%s;strokeWidth=1.5;"
                             ) % (col("roleFill"), col("roleStroke"))
                    cells.append(_vertex_xml("legend-shape-circle", "", style,
                                             x, cy - 8.0, 16.0, 16.0))
                else:
                    style = ("rounded=1;whiteSpace=wrap;html=1;fillColor=%s;strokeColor=%s;"
                             "arcSize=18;strokeWidth=1.4;") % (col("nodeFill"), col("nodeStroke"))
                    cells.append(_vertex_xml("legend-shape-rect", "", style,
                                             x, cy - 7.0, 18.0, 14.0))
            display_text = text
            text_box_w = item["text_w"] + 6.0
            if kind == "direction":
                display_text = text + ("  →" if key == "one-way" else "  ↔")
                text_box_w += 16.0
            text_style = (
                "text;html=1;align=left;verticalAlign=middle;whiteSpace=nowrap;"
                "fontSize=12;fontColor=%s;strokeColor=none;fillColor=none;"
            ) % col("legendFont")
            text_x = x + sample_w + 8.0
            cells.append(_vertex_xml("legend-text-%s" % key, _html(display_text),
                                     text_style, text_x, cy - 9.0, text_box_w, 18.0))
    return cells


def to_drawio(doc: dict) -> str:
    """Render the order-first flowchart as a theme-adaptive .drawio mxfile."""
    geo = order_layout(doc)
    rects = geo["nodes"]
    routes = geo["routes"]
    labels = geo["labels"]
    nodes_by_id = {str(n.get("id")): n for n in
                   (((doc or {}).get("flow") or {}).get("nodes") or [])
                   if isinstance(n, dict) and n.get("id") is not None}

    # 1) locked background for both themes (also set mxGraphModel@background)
    bg_style = (
        "rounded=0;fillColor=%s;strokeColor=none;locked=1;movable=0;resizable=0;"
        "deletable=0;connectable=0;pointerEvents=0;"
    ) % col("paper")
    cells: List[str] = [
        _vertex_xml("bg", "", bg_style, 0.0, 0.0, geo["width"], geo["height"])
    ]

    # 2) edges + crossing masks in draw order (under first: special ->
    # secondary -> main).  A mask comes right after the under edge it hides,
    # so the higher-ranked edge is drawn later on top of that mask and no
    # bridge cell is needed.  import_flow re-orders existing edges back to
    # their level.json order, so this cell order round-trips unchanged.
    crossings_by_under: Dict[int, List[dict]] = {}
    for crossing in geo["crossings"]:
        crossings_by_under.setdefault(crossing["under"], []).append(crossing)
    mask_style = (
        "rounded=0;fillColor=%s;strokeColor=none;locked=1;movable=0;"
        "resizable=0;deletable=0;connectable=0;pointerEvents=0;"
    ) % col("paper")
    mask_number = 0
    for idx in geo["draw_order"]:
        route = routes[idx]
        edge = route["edge"]
        src_rect = rects[route["from"]]
        dst_rect = rects[route["to"]]
        points = route["points"]
        exit_x = (points[0][0] - src_rect["x"]) / src_rect["w"] if src_rect["w"] else 0.5
        exit_y = (points[0][1] - src_rect["y"]) / src_rect["h"] if src_rect["h"] else 0.5
        entry_x = (points[-1][0] - dst_rect["x"]) / dst_rect["w"] if dst_rect["w"] else 0.5
        entry_y = (points[-1][1] - dst_rect["y"]) / dst_rect["h"] if dst_rect["h"] else 0.5
        exit_x = min(1.0, max(0.0, exit_x))
        exit_y = min(1.0, max(0.0, exit_y))
        entry_x = min(1.0, max(0.0, entry_x))
        entry_y = min(1.0, max(0.0, entry_y))
        style = _order_edge_style(edge, route["route"], exit_x, exit_y,
                                  entry_x, entry_y)
        label_html = _html(str(edge.get("label") or "").strip())
        geometry = _edge_geometry_xml(points[1:-1])
        cells.append(
            '        <mxCell id=%s value=%s style=%s edge="1" parent="1" '
            'source=%s target=%s>\n'
            "%s\n"
            "        </mxCell>" % (
                quoteattr("edge-%d" % idx), quoteattr(label_html), quoteattr(style),
                quoteattr("node-%s" % route["from"]), quoteattr("node-%s" % route["to"]),
                geometry)
        )
        for crossing in crossings_by_under.get(idx, []):
            cx, cy = crossing["point"]
            under_width = ROUTE_WIDTH.get(route["route"], 2.0)
            # slot is only as thick as the under edge, so parallel 5px
            # offsets are not accidentally erased by the mask
            thickness = _r(max(CROSSING_MIN_THICKNESS, under_width + 3.0))
            if crossing.get("under_axis") == "h":
                mw, mh = CROSSING_GAP, thickness
            else:
                mw, mh = thickness, CROSSING_GAP
            cells.append(_vertex_xml("mask-%d" % mask_number, "", mask_style,
                                     _r(cx - mw / 2.0), _r(cy - mh / 2.0), mw, mh))
            mask_number += 1

    # 3) nodes on top of every line; value is ONLY the label
    for nid in geo["node_order"]:
        rect = rects[nid]
        node = nodes_by_id.get(nid) or {"id": nid, "label": rect.get("label")}
        cells.append(_vertex_xml(
            "node-%s" % nid, _html(node_label(node)), _order_node_style(node),
            rect["x"], rect["y"], rect["w"], rect["h"]))

    # 4) edge label pills (decorative cells; the edge cell keeps the same value
    # for import_flow round-tripping)
    for idx in sorted(labels):
        label = labels[idx]
        label_style = (
            "rounded=1;whiteSpace=nowrap;html=1;align=center;verticalAlign=middle;"
            "fillColor=%s;strokeColor=%s;fontColor=%s;fontSize=11;arcSize=40;"
            "spacing=2;locked=1;movable=0;resizable=0;deletable=0;connectable=0;"
            "pointerEvents=0;"
        ) % (col("labelFill"), col("labelStroke"), col("labelFont"))
        cells.append(_vertex_xml("elabel-%d" % idx, _html(label["text"]),
                                 label_style, label["x"], label["y"],
                                 label["w"], label["h"]))

    # 5) lean legend
    cells.extend(_legend_cells(geo))

    page_w = int(math.ceil(geo["width"]))
    page_h = int(math.ceil(geo["height"]))
    background_value = col("paper")
    return (
        '<mxfile host="app.diagrams.net" modified="2026-01-01T00:00:00.000Z" '
        'agent="level-whitebox" version="24.0.0" data-lw-version=%s type="device">\n'
        '  <diagram id="flow" name=%s>\n'
        '    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" '
        'tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" '
        'pageWidth="%d" pageHeight="%d" math="0" shadow="0" background=%s>\n'
        "      <root>\n"
        '        <mxCell id="0" />\n'
        '        <mxCell id="1" parent="0" />\n'
        "%s\n"
        "      </root>\n"
        "    </mxGraphModel>\n"
        "  </diagram>\n"
        "</mxfile>\n"
    ) % (
        quoteattr(str(geo["version"])),
        quoteattr(geo["title"]),
        page_w, page_h, quoteattr(background_value),
        "\n".join(cells),
    )


# ---------------------------------------------------------------------------
# static SVG (light theme; for CLI previews / tests)
# ---------------------------------------------------------------------------
def _wrap_text(text: str, max_width: float, font_size: float) -> List[str]:
    lines: List[str] = []
    for paragraph in str(text).splitlines() or [""]:
        current = ""
        current_w = 0.0
        for ch in paragraph:
            ch_w = _text_width(ch, font_size)
            if current and current_w + ch_w > max_width:
                lines.append(current)
                current = ""
                current_w = 0.0
            current += ch
            current_w += ch_w
        lines.append(current)
    return lines or [""]


def to_svg(doc: dict) -> str:
    """Static light-theme SVG with the same geometry as the draw.io output."""
    geo = order_layout(doc)
    width = int(math.ceil(geo["width"]))
    height = int(math.ceil(geo["height"]))
    rects = geo["nodes"]
    routes = geo["routes"]
    labels = geo["labels"]
    nodes_by_id = {str(n.get("id")): n for n in
                   (((doc or {}).get("flow") or {}).get("nodes") or [])
                   if isinstance(n, dict) and n.get("id") is not None}

    marker_defs = []
    used_keys = [key for key in ALL_ROUTES
                 if any(route.get("route") == key for route in routes.values())]
    for key in used_keys:
        color = route_color_light(key)
        marker_defs.append(
            '<marker id="arrow-%s" viewBox="0 0 10 10" refX="9" refY="5" '
            'markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            '<path d="M 0 0 L 10 5 L 0 10 z" fill="%s"/></marker>' % (key, color))
    marker_defs.append(
        '<marker id="arrow-legend" viewBox="0 0 10 10" refX="9" refY="5" '
        'markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
        '<path d="M 0 0 L 10 5 L 0 10 z" fill="%s"/></marker>' % light("legendFont"))

    parts: List[str] = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" '
        'viewBox="0 0 %d %d" data-layout="order">' % (width, height, width, height),
        "<title>%s</title>" % escape(geo["title"]),
        "<defs>%s</defs>" % "".join(marker_defs),
        '<rect width="100%%" height="100%%" fill="%s"/>' % light("paper"),
    ]

    crossings_by_under: Dict[int, List[dict]] = {}
    for crossing in geo["crossings"]:
        crossings_by_under.setdefault(crossing["under"], []).append(crossing)

    for idx in geo["draw_order"]:
        route = routes[idx]
        key = route["route"]
        edge = route["edge"]
        points = route["points"]
        d = " ".join(("M" if i == 0 else "L") + " %.2f %.2f" % (p[0], p[1])
                     for i, p in enumerate(points))
        dash = ROUTE_DASH.get(key, "")
        width_value = ROUTE_WIDTH.get(key, 2.0)
        attrs = [
            'd="%s"' % d, 'fill="none"',
            'stroke="%s"' % route_color_light(key),
            'stroke-width="%s"' % _short_num(width_value),
            'stroke-linejoin="round"',
            'data-edge-index="%d"' % idx,
            'data-route="%s"' % key,
            'data-from=%s' % quoteattr(route["from"]),
            'data-to=%s' % quoteattr(route["to"]),
        ]
        if key in ("special", "undetermined"):
            attrs.append('stroke-linecap="round"')
        if dash:
            attrs.append('stroke-dasharray="%s"' % dash)
        attrs.append('marker-end="url(#arrow-%s)"' % key)
        if route.get("direction") == "two-way":
            attrs.append('marker-start="url(#arrow-%s)"' % key)
        parts.append("<path %s/>" % " ".join(attrs))
        for crossing in crossings_by_under.get(idx, []):
            cx, cy = crossing["point"]
            thickness = max(CROSSING_MIN_THICKNESS,
                            ROUTE_WIDTH.get(key, 2.0) + 3.0)
            if crossing.get("under_axis") == "h":
                mw, mh = CROSSING_GAP, thickness
            else:
                mw, mh = thickness, CROSSING_GAP
            parts.append('<rect x="%.2f" y="%.2f" width="%.2f" height="%.2f" '
                         'fill="%s"/>' % (cx - mw / 2.0, cy - mh / 2.0, mw, mh,
                                          light("paper")))

    # nodes
    for nid in geo["node_order"]:
        rect = rects[nid]
        node = nodes_by_id.get(nid) or {"id": nid, "label": rect.get("label")}
        is_role = (node or {}).get("role") in ROLE_CIRCLE
        label = node_label(node)
        if is_role:
            parts.append(
                '<g><ellipse cx="%.2f" cy="%.2f" rx="%.2f" ry="%.2f" fill="%s" '
                'stroke="%s" stroke-width="1.6" data-node-id=%s/>' % (
                    rect["cx"], rect["cy"], rect["w"] / 2.0, rect["h"] / 2.0,
                    light("roleFill"), light("roleStroke"), quoteattr(nid)))
            font_size = 12.0
            max_text_w = rect["w"] - 26.0
        else:
            parts.append(
                '<g><rect x="%.2f" y="%.2f" width="%.2f" height="%.2f" rx="8" '
                'fill="%s" stroke="%s" stroke-width="1.4" data-node-id=%s/>' % (
                    rect["x"], rect["y"], rect["w"], rect["h"],
                    light("nodeFill"), light("nodeStroke"), quoteattr(nid)))
            font_size = 13.0
            max_text_w = rect["w"] - 22.0
        lines = _wrap_text(label, max_text_w, font_size)
        line_h = font_size * 1.28
        start_y = rect["cy"] - (len(lines) - 1) * line_h / 2.0 + font_size * 0.35
        for line_index, line in enumerate(lines):
            parts.append(
                '<text x="%.2f" y="%.2f" text-anchor="middle" font-size="%s" '
                'font-weight="600" fill="%s">%s</text>' % (
                    rect["cx"], start_y + line_index * line_h,
                    _short_num(font_size),
                    light("roleFont" if is_role else "nodeFont"), escape(line)))
        parts.append("</g>")

    # edge labels (pills on top of nodes/edges, in free space)
    for idx in sorted(labels):
        label = labels[idx]
        parts.append(
            '<g data-edge-label="%d"><rect x="%.2f" y="%.2f" width="%.2f" '
            'height="%.2f" rx="6" fill="%s" stroke="%s"/>'
            '<text x="%.2f" y="%.2f" text-anchor="middle" font-size="11" '
            'fill="%s">%s</text></g>' % (
                idx, label["x"], label["y"], label["w"], label["h"],
                light("labelFill"), light("labelStroke"),
                label["x"] + label["w"] / 2.0, label["y"] + label["h"] / 2.0 + 4.0,
                light("labelFont"), escape(label["text"])))

    # legend
    legend = geo["legend"]
    px, py, pw, ph = legend["panel"]
    parts.append('<g id="legend"><rect x="%.2f" y="%.2f" width="%.2f" height="%.2f" '
                 'rx="8" fill="%s" stroke="%s"/>' % (
                     px, py, pw, ph, light("legendFill"), light("legendStroke")))
    for row in legend["rows"]:
        for item in row:
            kind, key, text = item["kind"], item["key"], item["text"]
            x = item["x"]
            cy = item["cy"]
            sample_w = item["sample_w"]
            if kind == "route":
                dash_attr = (' stroke-dasharray="%s"' % ROUTE_DASH[key]
                             if ROUTE_DASH.get(key) else "")
                parts.append(
                    '<line x1="%.2f" y1="%.2f" x2="%.2f" y2="%.2f" stroke="%s" '
                    'stroke-width="%s"%s/>' % (
                        x, cy, x + sample_w, cy, route_color_light(key),
                        _short_num(ROUTE_WIDTH[key]), dash_attr))
            elif kind == "direction":
                markers = ' marker-end="url(#arrow-legend)"'
                if key == "two-way":
                    markers += ' marker-start="url(#arrow-legend)"'
                parts.append(
                    '<line x1="%.2f" y1="%.2f" x2="%.2f" y2="%.2f" stroke="%s" '
                    'stroke-width="2"%s/>' % (
                        x, cy, x + sample_w, cy, light("legendFont"), markers))
            elif kind == "shape":
                if key == "circle":
                    parts.append('<ellipse cx="%.2f" cy="%.2f" rx="8" ry="8" '
                                 'fill="%s" stroke="%s" stroke-width="1.5"/>' % (
                                     x + 8.0, cy, light("roleFill"), light("roleStroke")))
                else:
                    parts.append('<rect x="%.2f" y="%.2f" width="18" height="14" '
                                 'rx="3" fill="%s" stroke="%s" stroke-width="1.4"/>' % (
                                     x, cy - 7.0, light("nodeFill"), light("nodeStroke")))
            parts.append(
                '<text x="%.2f" y="%.2f" font-size="12" fill="%s">%s</text>' % (
                    x + sample_w + 8.0, cy + 4.0, light("legendFont"), escape(text)))
    parts.append("</g>")
    parts.append("</svg>\n")
    return "\n".join(parts)

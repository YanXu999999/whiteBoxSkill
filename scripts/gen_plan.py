#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""计划视图导出：level.json → `.drawio`（+ 同名 `.svg`）。

两张图（规范见 references/plan-views.md）：

- `concept`  概括鸟瞰图：区域框 + 尺寸 + 净高 + 类型 + 出生/复活/出口/地标 + 分层
- `area`     区域详图：单区的构件与标记（可回写几何）

路线与情绪已改为网状图（routeNodes / routeEdges，阶段 13 在工作台定稿），不再出路线图。

用法：
    python gen_plan.py <level.json> --out-dir <目录>
    python gen_plan.py <level.json> --out-dir <目录> --view concept
    python gen_plan.py <level.json> --out-dir <目录> --view area --area A2
"""

from __future__ import annotations

import argparse
import html
import json
import math
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple


SCHEMA = "level-whitebox/1"
DEFAULT_SCALE = 10.0            # 1 m = 10 px
PADDING_M = 2.0                 # 图边留白（米）
LEGEND_PAD_PX = 108.0          # 概括图底部图例条（画布坐标，不随比例缩放）

KIND_LABEL = {
    "teaching": "教学", "explore": "探索", "combat": "战斗", "climax": "高潮",
    "transition": "过渡", "narrative": "叙事", "rest": "休息", "secret": "拓展",
}
MARKER_LABEL = {"spawn": "出生", "checkpoint": "存档", "respawn": "复活"}
MARKER_GLYPH = {"spawn": "●", "checkpoint": "■", "respawn": "◆"}

AREA_COLORS = {
    "teaching": "#2f6f4e",
    "explore": "#2b5c8a",
    "combat": "#8a3b2b",
    "climax": "#8a2b5c",
    "transition": "#4a4a55",
    "narrative": "#5c4a8a",
    "rest": "#3a6f6f",
    "secret": "#6f5c2b",
}


MARKER_KINDS = {
    "spawn": ("椭圆", "#4a90e2"),
    "checkpoint": ("方", "#4ab27a"),
    "respawn": ("菱形", "#ff9f43"),
}


def load_level(path: Path) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def _aabb(obj: Dict[str, Any]) -> List[float]:
    box = obj.get("aabb") or [0, 0, 0, 0, 0, 0]
    return [float(v) for v in box]


def world_bounds(areas: Sequence[Dict[str, Any]]) -> Tuple[float, float, float, float]:
    xs: List[float] = []
    ys: List[float] = []
    for area in areas:
        box = _aabb(area)
        xs.extend([box[0], box[1]])
        ys.extend([box[2], box[3]])
    if not xs:
        return (0.0, 0.0, 10.0, 10.0)
    return (min(xs) - PADDING_M, min(ys) - PADDING_M,
            max(xs) + PADDING_M, max(ys) + PADDING_M)


class Projector:
    """世界米 → 画布像素。Y 轴翻转：世界向上，画布向下。

    `pad_bottom_px` 在画布底部额外留一条**图例带**（像素，不是米）：世界内容仍从 0 开始，
    只是画布变高，图例画在世界底边以下。只有概括图用，其它视图传 0。
    """

    def __init__(self, min_x: float, min_y: float, max_x: float, max_y: float,
                 scale: float = DEFAULT_SCALE, pad_bottom_px: float = 0.0) -> None:
        self.min_x = min_x
        self.min_y = min_y
        self.max_x = max_x
        self.max_y = max_y
        self.scale = float(scale)
        self.pad_bottom = float(pad_bottom_px)
        self.world_width = (max_x - min_x) * self.scale
        self.world_height = (max_y - min_y) * self.scale
        self.width = self.world_width
        self.height = self.world_height + self.pad_bottom

    def point(self, x: float, y: float) -> Tuple[float, float]:
        return ((x - self.min_x) * self.scale, (self.max_y - y) * self.scale)

    def rect(self, box: Sequence[float]) -> Tuple[float, float, float, float]:
        x, y = self.point(box[0], box[3])
        return (x, y, (box[1] - box[0]) * self.scale, (box[3] - box[2]) * self.scale)


def _hex(color: Any, fallback: str = "#777777") -> str:
    if isinstance(color, (list, tuple)) and len(color) == 3:
        try:
            return "#%02x%02x%02x" % tuple(max(0, min(255, int(round(float(c) * 255)))) for c in color)
        except (TypeError, ValueError):
            return fallback
    if isinstance(color, str) and color.startswith("#"):
        return color
    return fallback


def shape_color(level: Dict[str, Any], kind: str) -> str:
    legend = level.get("legend") or {}
    entry = legend.get(kind) or {}
    return _hex(entry.get("color"), "#777777")


def area_story(area: Dict[str, Any]) -> str:
    """这个空间发生过什么（概括图的叙事标注；没剧情就是空串）。"""
    return str(area.get("story") or "").strip()


def _wrap_cjk(text: str, first_chars: int, rest_chars: int, max_lines: int = 3) -> List[str]:
    """按字符数折行（SVG 不自动换行）；超过 max_lines 截断加省略号。"""
    lines: List[str] = []
    remaining = text
    limit = max(4, first_chars)
    while remaining and len(lines) < max_lines:
        lines.append(remaining[:limit])
        remaining = remaining[limit:]
        limit = max(4, rest_chars)
    if remaining and lines:
        lines[-1] = lines[-1][:-1] + "…"
    return lines


def area_label(area: Dict[str, Any], with_story: bool = False) -> str:
    box = _aabb(area)
    w = box[1] - box[0]
    h = box[3] - box[2]
    z = box[5] - box[4]
    lines = [f"{area.get('id')} {area.get('name') or ''}".strip(),
             f"{w:.0f}×{h:.0f} m · 净高 {z:.0f} m · {area.get('kind') or '?'}"]
    floors = area.get("floors") or []
    if isinstance(floors, list) and len(floors) >= 2:
        levels = "、".join(f"{float(f['z']):g}" for f in floors if isinstance(f, dict) and f.get("z") is not None)
        lines.append(f"{len(floors)} 层：{levels} m")
    story = area_story(area)
    if with_story and story:
        lines.append(f"叙事：{story}")
    return "<br>".join(lines)


def _cell(cell_id: str, value: str, style: str, x: float, y: float,
          w: float, h: float, parent: str = "1") -> str:
    return (
        f'        <mxCell id="{html.escape(cell_id, quote=True)}" value="{html.escape(value, quote=True)}" '
        f'style="{html.escape(style, quote=True)}" vertex="1" parent="{parent}">\n'
        f'          <mxGeometry x="{x:.1f}" y="{y:.1f}" width="{max(w, 1.0):.1f}" '
        f'height="{max(h, 1.0):.1f}" as="geometry" />\n'
        f'        </mxCell>\n'
    )


# 画布底色：与 scripts/gen_flow.py 的 DRAWIO_BG 逐字一致。
# 只写 #111318 的话 draw.io 深色模式会把它反成浅灰（内嵌编辑器和流程图对不上）；写成
# light-dark(浅色方案, 深色方案) 且两边同值 = 浅色 / 深色编辑器、导出 SVG 都是同一块深底。
DRAWIO_BG = "light-dark(#111318, #111318)"


def wrap_drawio(name: str, version: int, proj: Projector, body: str) -> str:
    return (
        f'<mxfile host="level-whitebox" modified="level-whitebox" agent="gen_plan.py" '
        f'data-lw-version="{version}" data-lw-origin="{proj.min_x:g},{proj.max_y:g}" '
        f'data-lw-scale="{proj.scale:g}" version="1">\n'
        f'  <diagram id="plan" name="{html.escape(name, quote=True)}">\n'
        f'    <mxGraphModel dx="{proj.width * 1.2:.0f}" dy="{proj.height * 1.2:.0f}" grid="1" gridSize="{proj.scale:g}" '
        f'guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" '
        f'pageWidth="{proj.width:.0f}" pageHeight="{proj.height:.0f}" math="0" shadow="0" background="{DRAWIO_BG}">\n'
        f'      <root>\n'
        f'        <mxCell id="0" />\n'
        f'        <mxCell id="1" parent="0" />\n'
        f'{body}'
        f'      </root>\n'
        f'    </mxGraphModel>\n'
        f'  </diagram>\n'
        f'</mxfile>\n'
    )


def wrap_svg(proj: Projector, body: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{proj.width:.0f}" height="{proj.height:.0f}" '
        f'viewBox="0 0 {proj.width:.0f} {proj.height:.0f}" style="background:#111318">\n'
        f'  <style>text{{font-family:ui-monospace,Consolas,monospace;fill:#c9d6e8}} '
        f'.lbl{{font-size:11px}} .emo{{font-size:11px;fill:#e2c14a}} .note{{font-size:10px;fill:#7b8aa0}}</style>\n'
        f'{body}</svg>\n'
    )


def svg_rect(x: float, y: float, w: float, h: float, fill: str, stroke: str,
             dash: str = "", opacity: float = 0.18) -> str:
    extra = f' stroke-dasharray="{dash}"' if dash else ""
    return (f'  <rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" '
            f'fill="{fill}" fill-opacity="{opacity}" stroke="{stroke}" stroke-width="1.4"{extra} />\n')


def svg_text(x: float, y: float, lines: Sequence[str], cls: str = "lbl") -> str:
    out = [f'  <text class="{cls}" x="{x:.1f}" y="{y:.1f}">']
    for idx, line in enumerate(lines):
        out.append(f'    <tspan x="{x:.1f}" dy="{0 if idx == 0 else 13}">{html.escape(line)}</tspan>')
    out.append("  </text>\n")
    return "".join(out)


def area_rect_style(kind: str) -> str:
    color = AREA_COLORS.get(str(kind), "#4a4a55")
    return (f"rounded=0;whiteSpace=wrap;html=1;fillColor={color};fillOpacity=18;"
            f"strokeColor={color};fontColor=#d7e2f2;fontSize=11;align=left;verticalAlign=top;spacing=4;")


SCENE_STYLE = ("rounded=0;whiteSpace=wrap;html=1;fillColor=#16202e;fillOpacity=55;"
               "strokeColor=#8fa2bb;strokeWidth=2;fontColor=#e6edf7;fontSize=22;"
               "align=left;verticalAlign=top;spacing=10;")
SCENE_LABEL_STYLE = ("text;html=1;align=left;verticalAlign=bottom;fontColor=#e6edf7;"
                     "fontSize=22;spacing=0;")
LEGEND_STYLE = "text;html=1;align=left;verticalAlign=top;fontColor=#c9d6e8;fontSize=12;spacing=0;"


def area_frame_style(kind: str) -> str:
    """场景块里的区域细框：只描边，不填色，方便看清一个场景由哪几块拼成。"""
    color = AREA_COLORS.get(str(kind), "#4a4a55")
    return (f"rounded=0;whiteSpace=wrap;html=1;fillColor=none;strokeColor={color};"
            f"strokeWidth=1.2;")


def marker_style(kind: str) -> Tuple[str, str, float]:
    glyph, color = MARKER_KINDS.get(kind, ("方", "#8a8a8a"))
    if glyph == "椭圆":
        shape = "ellipse"
    elif glyph == "菱形":
        shape = "rhombus"
    elif glyph == "三角":
        shape = "triangle"
    else:
        shape = "rect"
    style = (f"{shape};whiteSpace=wrap;html=1;fillColor={color};strokeColor=#0d1117;"
             f"fontColor=#0d1117;fontSize=9;")
    size = 26.0 if shape == "ellipse" else 22.0
    return style, color, size


def scene_areas(level: Dict[str, Any], scene: Dict[str, Any]) -> List[Dict[str, Any]]:
    by_id = {str(a.get("id")): a for a in level.get("areas") or [] if a.get("id")}
    return [by_id[str(i)] for i in (scene.get("areas") or []) if str(i) in by_id]


def union_aabb(areas: Sequence[Dict[str, Any]]) -> Optional[List[float]]:
    boxes = [_aabb(a) for a in areas]
    if not boxes:
        return None
    return [min(b[0] for b in boxes), max(b[1] for b in boxes),
            min(b[2] for b in boxes), max(b[3] for b in boxes),
            min(b[4] for b in boxes), max(b[5] for b in boxes)]


def scene_seconds(level: Dict[str, Any], areas: Sequence[Dict[str, Any]]) -> float:
    ids = {str(a.get("id")) for a in areas}
    total = 0.0
    for node in (level.get("flow") or {}).get("nodes") or []:
        if str(node.get("areaId")) in ids and node.get("seconds"):
            total += float(node["seconds"])
    return total


def scene_label(level: Dict[str, Any], scene: Dict[str, Any],
                areas: Sequence[Dict[str, Any]], box: Sequence[float]) -> Tuple[str, str]:
    total = scene_seconds(level, areas)
    detail = (f"{box[1] - box[0]:.0f}×{box[3] - box[2]:.0f} m · "
              f"z {box[4]:.0f}~{box[5]:.0f} m · {len(areas)} 区")
    if total:
        detail += f" · {total:.0f} s"
    return str(scene.get("name") or scene.get("id") or ""), detail


def svg_scene_text(x: float, y: float, name: str, detail: str, anchor: str = "start") -> str:
    return (f'  <text x="{x:.1f}" y="{y:.1f}" text-anchor="{anchor}">'
            f'<tspan x="{x:.1f}" dy="0" style="font-size:19px;font-weight:600;fill:#e6edf7">'
            f'{html.escape(name)}</tspan>'
            f'<tspan x="{x:.1f}" dy="17" style="font-size:11.5px;fill:#9fb0c6">'
            f'{html.escape(detail)}</tspan>'
            f'</text>\n')


def legend_body(level: Dict[str, Any], proj: Projector) -> Tuple[str, str]:
    """画布底部图例带：区域图例 + 点位图例 + 比例尺。文档契约见 plan-views.md §0。"""
    cells: List[str] = []
    svg: List[str] = []
    y0 = proj.world_height + 8
    head_style = "font-size:12px;fill:#8fa2bb"

    kinds: List[str] = []
    for area in level.get("areas") or []:
        kind = str(area.get("kind") or "")
        if kind in KIND_LABEL and kind not in kinds:
            kinds.append(kind)
    if not kinds:
        return "", ""

    spans = [f'<tspan x="12" dy="0" style="{head_style}">图例　区域</tspan>']
    html_parts = ['图例　区域']
    cursor = 12.0 + 8 * 12  # 「图例　区域」约 5 个全角字符宽
    for kind in kinds:
        color = AREA_COLORS.get(kind, "#4a4a55")
        spans.append(f'<tspan style="fill:{color}"> ■</tspan>'
                     f'<tspan style="fill:#c9d6e8"> {KIND_LABEL[kind]}</tspan>')
        html_parts.append(f'<span style="color:{color}">■</span> {KIND_LABEL[kind]}')
        cursor += 16 + 13 * len(KIND_LABEL[kind]) + 20
    svg.append(f'  <text x="12" y="{y0 + 20:.1f}">{"".join(spans)}</text>\n')
    cells.append(_cell("lw-legend:kinds", "　".join(html_parts), LEGEND_STYLE,
                       12, y0 + 4, max(360.0, cursor), 20))

    present = {str(m.get("kind")) for m in (level.get("birdseye") or {}).get("markers") or []}
    mspans = [f'<tspan x="12" dy="0" style="{head_style}">点位</tspan>']
    mhtml = ['点位']
    for kind in ("spawn", "checkpoint", "respawn"):
        style, color, _ = marker_style(kind)
        mspans.append(f'<tspan style="fill:{color}"> {MARKER_GLYPH[kind]}</tspan>'
                      f'<tspan style="fill:#c9d6e8"> {MARKER_LABEL[kind]}</tspan>')
        mhtml.append(f'<span style="color:{color}">{MARKER_GLYPH[kind]}</span> {MARKER_LABEL[kind]}')
    svg.append(f'  <text x="12" y="{y0 + 44:.1f}">{"".join(mspans)}</text>\n')
    cells.append(_cell("lw-legend:markers", "　".join(mhtml), LEGEND_STYLE,
                       12, y0 + 28, 420, 20))

    # 比例尺：取 10/20/50/100 m 里能放进画布 1/4 的最长者
    span_w = proj.max_x - proj.min_x - 2 * PADDING_M
    span_h = proj.max_y - proj.min_y - 2 * PADDING_M
    bars = [b for b in (100, 50, 20, 10) if b * proj.scale <= proj.width * 0.25] or [10]
    bar_m = bars[0]
    bar_px = bar_m * proj.scale
    bx, by = 12.0, y0 + 76
    svg.append(f'  <line x1="{bx:.1f}" y1="{by:.1f}" x2="{bx + bar_px:.1f}" y2="{by:.1f}" '
               f'stroke="#8fa2bb" stroke-width="2" />\n')
    for tx in (bx, bx + bar_px):
        svg.append(f'  <line x1="{tx:.1f}" y1="{by:.1f}" x2="{tx:.1f}" y2="{by - 6:.1f}" '
                   f'stroke="#8fa2bb" stroke-width="2" />\n')
    svg.append(f'  <text x="{bx + bar_px + 10:.1f}" y="{by + 4:.1f}">'
               f'<tspan style="font-size:11px;fill:#8fa2bb">{bar_m} m　1 m = {proj.scale:g} px　'
               f'整幅 {span_w:.0f}×{span_h:.0f} m'
               f'</tspan></text>\n')
    cells.append(_cell("lw-legend:bar", "",
                       "shape=line;strokeColor=#8fa2bb;strokeWidth=2;fillColor=none;",
                       bx, by, bar_px, 0))
    cells.append(_cell("lw-legend:scale",
                       f"{bar_m} m　1 m = {proj.scale:g} px　"
                       f"整幅 {span_w:.0f}×{span_h:.0f} m",
                       LEGEND_STYLE, bx + bar_px + 10, by - 10, 420, 18))

    return "".join(cells), "".join(svg)


def concept_body(level: Dict[str, Any], proj: Projector) -> Tuple[str, str]:
    """概括图：有 `scenes` 时按场景出块（块内区域只画细框），没有时退回一区一节点。"""
    cells: List[str] = []
    svg: List[str] = []
    scenes = [s for s in level.get("scenes") or [] if isinstance(s, dict) and s.get("id")]
    has_scenes = bool(scenes)

    if has_scenes:
        for scene in scenes:
            members = scene_areas(level, scene)
            box = union_aabb(members)
            if box is None:
                continue
            sid = str(scene.get("id"))
            name, detail = scene_label(level, scene, members, box)
            x, y, w, h = proj.rect(box)
            inside = w >= 250 and h >= 70
            label_html = (f'<b>{html.escape(name)}</b><br>'
                          f'<span style="font-size:12px">{html.escape(detail)}</span>')
            cells.append(_cell(f"lw-scene:{sid}", label_html if inside else "",
                               SCENE_STYLE, x, y, w, h))
            svg.append(svg_rect(x, y, w, h, "#16202e", "#8fa2bb", opacity=0.55))
            if inside:
                svg.append(svg_scene_text(x + 10, y + 26, name, detail))
            else:
                # 块太窄：标注挪到块上方并右对齐，避免文字压出画布
                ly = max(18.0, y - 26)
                cells.append(_cell(f"lw-scene:{sid}:label",
                                   f'<b>{html.escape(name)}</b>　'
                                   f'<span style="font-size:12px">{html.escape(detail)}</span>',
                                   SCENE_LABEL_STYLE.replace("align=left", "align=right"),
                                   x + w - 300, ly, 300, 26))
                svg.append(svg_scene_text(x + w, ly + 16, name, detail, anchor="end"))

        for area in level.get("areas") or []:
            aid = str(area.get("id") or "")
            if not aid:
                continue
            x, y, w, h = proj.rect(_aabb(area))
            cells.append(_cell(aid, "", area_frame_style(area.get("kind")), x, y, w, h))
            color = AREA_COLORS.get(str(area.get("kind")), "#4a4a55")
            svg.append(svg_rect(x, y, w, h, "none", color, opacity=0.0))
    else:
        for area in level.get("areas") or []:
            aid = str(area.get("id") or "")
            if not aid:
                continue
            x, y, w, h = proj.rect(_aabb(area))
            cells.append(_cell(aid, area_label(area, with_story=True),
                               area_rect_style(area.get("kind")), x, y, w, h))
            color = AREA_COLORS.get(str(area.get("kind")), "#4a4a55")
            svg.append(svg_rect(x, y, w, h, color, color))
            svg.append(svg_text(x + 6, y + 15, [f"{aid} {area.get('name') or ''}",
                                                f"{w / proj.scale:.0f}×{h / proj.scale:.0f} m · "
                                                f"净高 {(float(_aabb(area)[5]) - float(_aabb(area)[4])):.0f} m"]))
            story = area_story(area)
            if story:
                first_chars = int((w - 12 - 30) / 10.0)
                rest_chars = int((w - 12) / 10.0)
                lines = _wrap_cjk(story, first_chars, rest_chars)
                svg.append(svg_text(x + 6, y + 15 + 13 * 2,
                                    [f"叙事：{lines[0]}"] + lines[1:], cls="note"))

    for marker in level.get("birdseye", {}).get("markers") or []:
        kind = str(marker.get("kind") or "")
        if kind not in MARKER_KINDS:
            continue
        midpoint = marker.get("pos") or [0, 0, 0]
        style, color, size = marker_style(kind)
        cx, cy = proj.point(float(midpoint[0]), float(midpoint[1]))
        label = str(marker.get("ref") or marker.get("id") or "")
        cells.append(_cell(str(marker.get("id")), label or kind, style,
                           cx - size / 2, cy - size / 2, size, size))
        svg.append(f'  <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{size / 2:.1f}" fill="{color}" '
                   f'fill-opacity="0.85" stroke="#0d1117" />\n')
        svg.append(svg_text(cx + size / 2 + 3, cy + 4, [label]) if label else "")

    legend_cells, legend_svg = legend_body(level, proj)
    return "".join(cells) + legend_cells, "".join(svg) + legend_svg


def _obb_ok(obb: Any) -> bool:
    if not isinstance(obb, dict):
        return False
    center = obb.get("center")
    size = obb.get("size")
    if not (isinstance(center, (list, tuple)) and len(center) == 3):
        return False
    if not (isinstance(size, (list, tuple)) and len(size) == 3):
        return False
    try:
        if any(float(v) <= 0 for v in size):
            return False
        float(obb.get("yaw") or 0)
        float(obb.get("pitch") or 0)
        float(obb.get("roll") or 0)
    except (TypeError, ValueError):
        return False
    return True


def _obb_plan_corners(obb: Dict[str, Any]) -> List[Tuple[float, float]]:
    """obb 俯视四角（世界 x / y），与 obb.js 的角点 / yaw 口径一致。"""
    center = [float(v) for v in obb["center"]]
    size = [float(v) for v in obb["size"]]
    yaw = math.radians(float(obb.get("yaw") or 0))
    pitch = math.radians(float(obb.get("pitch") or 0))
    cosy, siny = math.cos(yaw), math.sin(yaw)
    cosp, sinp = math.cos(pitch), math.sin(pitch)
    u = (cosy * cosp, siny * cosp, sinp)
    v = (-siny, cosy, 0.0)
    hx, hy = size[0] / 2.0, size[1] / 2.0
    out: List[Tuple[float, float]] = []
    for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        out.append((
            center[0] + su * hx * u[0] + sv * hy * v[0],
            center[1] + su * hx * u[1] + sv * hy * v[1],
        ))
    return out


def area_body(level: Dict[str, Any], area: Dict[str, Any], proj: Projector) -> Tuple[str, str]:
    aid = str(area.get("id"))
    cells: List[str] = []
    svg: List[str] = []
    x, y, w, h = proj.rect(_aabb(area))
    svg.append(svg_rect(x, y, w, h, "#3b4a63", "#3b4a63", opacity=0.06))

    for shape in level.get("birdseye", {}).get("shapes") or []:
        if str(shape.get("areaId")) != aid:
            continue
        kind = str(shape.get("kind") or "")
        # 剔除是工作台编辑标记：墙 / 栏杆的几何已经是剔除后的，计划图不画这块标记。
        if kind == "cut":
            continue
        color = shape_color(level, kind)
        style = (f"rounded=0;whiteSpace=wrap;html=1;fillColor={color};fillOpacity=70;"
                 f"strokeColor=#0d1117;fontColor=#0d1117;fontSize=9;")
        # 转过角度的构件（obb）：按自身四角画多边形；drawio 单元格按「自身长宽 + 旋转」摆，
        # 不再套世界包围盒（斜墙会被画成一个大方块）。
        # 倾斜 / 翻滚过（pitch / roll ≠ 0，含 3D 三轴转过的装饰）不在这条简化画法里：
        # 俯视轮廓要按 8 个角点的投影算，这里退回 AABB 矩形（比画歪的多边形更不容易看错）。
        obb = shape.get("obb")
        if (_obb_ok(obb) and abs(float(obb.get("pitch") or 0)) < 1e-6
                and abs(float(obb.get("roll") or 0)) < 1e-6):
            pts = [proj.point(x, y) for x, y in _obb_plan_corners(obb)]
            cpx, cpy = proj.point(float(obb["center"][0]), float(obb["center"][1]))
            sw = float(obb["size"][0]) * proj.scale
            sh = float(obb["size"][1]) * proj.scale
            rotated_style = f"{style}rotation={-float(obb.get('yaw') or 0):g};"
            cells.append(_cell(str(shape.get("id")), str(shape.get("kind") or ""), rotated_style,
                               cpx - sw / 2.0, cpy - sh / 2.0, sw, sh))
            path = " ".join(f"{px:.1f},{py:.1f}" for px, py in pts)
            svg.append(f'  <polygon points="{path}" fill="{color}" fill-opacity="0.55" '
                       f'stroke="#0d1117" stroke-width="1.4" />\n')
            continue
        sx, sy, sw, sh = proj.rect(_aabb(shape))
        cells.append(_cell(str(shape.get("id")), str(shape.get("kind") or ""), style, sx, sy, sw, sh))
        svg.append(svg_rect(sx, sy, sw, sh, color, "#0d1117", opacity=0.55))

    for marker in level.get("birdseye", {}).get("markers") or []:
        if str(marker.get("areaId")) != aid:
            continue
        kind = str(marker.get("kind") or "")
        style, color, size = marker_style(kind)
        if kind not in MARKER_KINDS:
            style = ("rect;whiteSpace=wrap;html=1;fillColor=#1c2432;strokeColor=#c9d6e8;"
                     "fontColor=#e2c14a;fontSize=9;")
            color, size = "#1c2432", 30.0
        pos = marker.get("pos") or [0, 0, 0]
        cx, cy = proj.point(float(pos[0]), float(pos[1]))
        label = str(marker.get("ref") or marker.get("id") or "")
        cells.append(_cell(str(marker.get("id")), label or kind, style,
                           cx - size / 2, cy - size / 2, size, size))
        svg.append(f'  <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{size / 2:.1f}" fill="{color}" '
                   f'fill-opacity="0.9" stroke="#0d1117" />\n')
        if label:
            svg.append(svg_text(cx + size / 2 + 3, cy + 4, [f"{kind} {label}"]))

    return "".join(cells), "".join(svg)


def emit(path: Path, content: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return path


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="从 level.json 导出计划视图（drawio + svg）")
    parser.add_argument("level", help="level.json 路径")
    parser.add_argument("--out-dir", help="输出目录，默认与 level.json 同目录")
    parser.add_argument("--prefix", help="文件名前缀，默认取 meta.levelId 或文件名")
    parser.add_argument("--view", choices=("concept", "area", "all"), default="all")
    parser.add_argument("--area", action="append", help="--view area 时指定区域 id，可重复；缺省导出全部区")
    parser.add_argument("--scale", type=float, default=DEFAULT_SCALE, help="每米像素数，默认 10")
    args = parser.parse_args(argv)

    level_path = Path(args.level)
    level = load_level(level_path)
    if level.get("schema") != SCHEMA:
        print(f"schema 不是 {SCHEMA}：{level.get('schema')!r}", file=sys.stderr)
        return 2

    meta = level.get("meta") or {}
    version = int(meta.get("version") or 1)
    prefix = args.prefix or str(meta.get("levelId") or level_path.stem).strip() or level_path.stem
    out_dir = Path(args.out_dir) if args.out_dir else level_path.parent

    areas = [a for a in level.get("areas") or [] if a.get("id")]
    if not areas:
        print("areas 为空，无法出图", file=sys.stderr)
        return 2
    min_x, min_y, max_x, max_y = world_bounds(areas)
    proj = Projector(min_x, min_y, max_x, max_y, args.scale)

    written: List[Path] = []
    if args.view in ("concept", "all"):
        # 概括图单独一个投影器：底部多留一条图例带，不影响其它视图的画布
        proj_c = Projector(min_x, min_y, max_x, max_y, args.scale, pad_bottom_px=LEGEND_PAD_PX)
        cells, svg = concept_body(level, proj_c)
        base = out_dir / f"{prefix}_概括图"
        written.append(emit(base.with_suffix(".drawio"), wrap_drawio("概念图", version, proj_c, cells)))
        written.append(emit(base.with_suffix(".svg"), wrap_svg(proj_c, svg)))

    if args.view in ("area", "all"):
        wanted = {str(a) for a in (args.area or [])}
        for area in areas:
            aid = str(area["id"])
            if wanted and aid not in wanted:
                continue
            cells, svg = area_body(level, area, proj)
            base = out_dir / f"{prefix}_区域图_{aid}"
            written.append(emit(base.with_suffix(".drawio"), wrap_drawio(f"区域 {aid}", version, proj, cells)))
            written.append(emit(base.with_suffix(".svg"), wrap_svg(proj, svg)))
        if wanted and not any(str(a["id"]) in wanted for a in areas):
            print(f"找不到区域：{'、'.join(sorted(wanted))}", file=sys.stderr)
            return 2

    for path in written:
        print(f"已生成 {path}")
    print(f"视图版本 v{version} · 比例 {args.scale:g} px/m · 原点 ({min_x:g},{max_y:g})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

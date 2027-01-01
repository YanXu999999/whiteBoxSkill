#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 `.drawio` 里拖动过的**几何**回写进 `level.json`。

同步契约见 references/plan-views.md §6：

- cell id = 数据 id（`A1` / `S3` / `M5`），按 id 匹配，不解析显示文本
- `<mxfile data-lw-version>` 必须等于 `level.json` 的 `meta.version`，否则拒绝
- 坐标由 `<mxfile data-lw-origin>` 与 `data-lw-scale` 反算，单位米
- 只回写白名单：`areas.aabb` 的 XY、`birdseye.shapes.aabb` 的 XY、`markers.pos` 的 XY；**Z 不动**
- 剖面图只读，直接拒绝（旧的 `_路线图` 已不再产出，按未知视图拒绝）

用法：
    python import_plan.py <编号>_概括图.drawio --level <level.json> [--dry-run] [--force]
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

MARKER_GEOMETRY_PREFIXES = ("M",)
# 图例 / 场景块 / 分组框是纯装饰或派生图形：不进 level.json，导入时直接跳过
# `lw-area:` 是工作台概念图里按流程图节点建的组件（名称 / 高度来自 flow 节点），只存在 drawio 里
SKIP_CELL_PREFIXES = ("lw-group:", "lw-bg", "lw-legend", "lw-scene:", "lw-area:")
VIEW_SUFFIXES = {
    "_概括图": "concept",
}
READ_ONLY_VIEWS = {"section"}
ROUND = 3


class ImportError_(Exception):
    pass


def load_level(path: Path) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def view_of(path: Path) -> Tuple[str, Optional[str]]:
    """从文件名判断是哪种视图；区域详图返回 (area, 区 id)。"""
    stem = path.stem
    for suffix, view in VIEW_SUFFIXES.items():
        if stem.endswith(suffix):
            return view, None
    if "_剖面_" in stem:
        return "section", stem.split("_剖面_", 1)[1]
    if "_区域图_" in stem:
        return "area", stem.split("_区域图_", 1)[1]
    return "unknown", None


def read_drawio(path: Path) -> Tuple[Dict[str, Any], Dict[str, Tuple[float, float, float, float]]]:
    """返回 (元信息, {cell_id: (x, y, w, h)})。"""
    try:
        tree = ET.parse(path)
    except ET.ParseError as exc:
        raise ImportError_(f"drawio 解析失败：{exc}") from exc
    root = tree.getroot()
    if root.tag != "mxfile":
        raise ImportError_("不是 drawio 文件（根节点不是 mxfile）")
    meta = {
        "version": root.get("data-lw-version"),
        "origin": root.get("data-lw-origin"),
        "scale": root.get("data-lw-scale"),
    }
    cells: Dict[str, Tuple[float, float, float, float]] = {}
    duplicated: List[str] = []
    for cell in root.iter("mxCell"):
        cid = cell.get("id")
        if not cid or cid in ("0", "1"):
            continue
        geom = cell.find("mxGeometry")
        if geom is None or cell.get("vertex") != "1":
            continue
        try:
            x = float(geom.get("x") or 0)
            y = float(geom.get("y") or 0)
            w = float(geom.get("width") or 0)
            h = float(geom.get("height") or 0)
        except ValueError:
            continue
        if cid in cells:
            duplicated.append(cid)
            continue
        cells[cid] = (x, y, w, h)
    if duplicated:
        raise ImportError_(f"DRAWIO_DUP_CELL 同一 id 出现多个 cell：{'、'.join(sorted(set(duplicated)))}")
    return meta, cells


def parse_origin(text: Optional[str]) -> Tuple[float, float]:
    if not text or "," not in text:
        raise ImportError_("缺少 data-lw-origin（请用 gen_plan.py 重新导出）")
    left, right = text.split(",", 1)
    try:
        return float(left), float(right)
    except ValueError as exc:
        raise ImportError_(f"data-lw-origin 非法：{text!r}") from exc


def parse_scale(text: Optional[str]) -> float:
    try:
        scale = float(text or 10)
    except ValueError as exc:
        raise ImportError_(f"data-lw-scale 非法：{text!r}") from exc
    if scale <= 0:
        raise ImportError_("data-lw-scale 必须 > 0")
    return scale


def rect_to_xywh(rect: Sequence[float], origin: Tuple[float, float],
                 scale: float) -> Tuple[float, float, float, float]:
    """像素矩形 → 世界 (xmin, xmax, ymin, ymax)。"""
    x, y, w, h = rect
    ox, oy = origin
    x0 = ox + x / scale
    x1 = ox + (x + w) / scale
    y1 = oy - y / scale
    y0 = oy - (y + h) / scale
    return (round(min(x0, x1), ROUND), round(max(x0, x1), ROUND),
            round(min(y0, y1), ROUND), round(max(y0, y1), ROUND))


def rect_to_center(rect: Sequence[float], origin: Tuple[float, float],
                   scale: float) -> Tuple[float, float]:
    x, y, w, h = rect
    ox, oy = origin
    return (round(ox + (x + w / 2) / scale, ROUND),
            round(oy - (y + h / 2) / scale, ROUND))


def expected_ids(level: Dict[str, Any], view: str, area_id: Optional[str]) -> Dict[str, str]:
    """该视图应该出现的 id → 类型（area / shape / marker）。"""
    out: Dict[str, str] = {}
    markers = level.get("birdseye", {}).get("markers") or []
    shapes = level.get("birdseye", {}).get("shapes") or []

    if view == "concept":
        for area in level.get("areas") or []:
            if area.get("id"):
                out[str(area["id"])] = "area"
        for marker in markers:
            if marker.get("id") and marker.get("kind") in ("spawn", "checkpoint", "respawn"):
                out[str(marker["id"])] = "marker"
    elif view == "area" and area_id:
        for shape in shapes:
            if shape.get("id") and str(shape.get("areaId")) == area_id:
                out[str(shape["id"])] = "shape"
        for marker in markers:
            if marker.get("id") and str(marker.get("areaId")) == area_id:
                out[str(marker["id"])] = "marker"
    return out


def apply_geometry(level: Dict[str, Any], cells: Dict[str, Tuple[float, float, float, float]],
                   expected: Dict[str, str], origin: Tuple[float, float],
                   scale: float) -> Tuple[int, List[str]]:
    updated = 0
    notes: List[str] = []
    areas = {str(a.get("id")): a for a in level.get("areas") or [] if a.get("id")}
    shapes = {str(s.get("id")): s for s in level.get("birdseye", {}).get("shapes") or [] if s.get("id")}
    markers = {str(m.get("id")): m for m in level.get("birdseye", {}).get("markers") or [] if m.get("id")}
    semantic_ids = {str(s.get("id")) for s in level.get("sections") or [] if s.get("id")}

    for cid, kind in expected.items():
        rect = cells.get(cid)
        if rect is None:
            notes.append(f"DRAWIO_MISSING_CELL {cid}（数据里有，图上没有）")
            continue
        if rect[2] <= 0.5 or rect[3] <= 0.5:
            notes.append(f"跳过 {cid}：尺寸为 0")
            continue
        x0, x1, y0, y1 = rect_to_xywh(rect, origin, scale)
        if kind == "area":
            area = areas.get(cid)
            if area is None:
                continue
            box = list(area.get("aabb") or [0, 0, 0, 0, 0, 0])
            if [round(float(v), ROUND) for v in (box[0], box[1], box[2], box[3])] == [x0, x1, y0, y1]:
                continue
            area["aabb"] = [x0, x1, y0, y1, float(box[4]), float(box[5])]
            updated += 1
        elif kind == "shape":
            shape = shapes.get(cid)
            if shape is None:
                continue
            box = list(shape.get("aabb") or [0, 0, 0, 0, 0, 0])
            if [round(float(v), ROUND) for v in (box[0], box[1], box[2], box[3])] == [x0, x1, y0, y1]:
                continue
            shape["aabb"] = [x0, x1, y0, y1, float(box[4]), float(box[5])]
            updated += 1
        elif kind == "marker":
            marker = markers.get(cid)
            if marker is None:
                continue
            cx, cy = rect_to_center(rect, origin, scale)
            pos = list(marker.get("pos") or [0, 0, 0])
            if [round(float(pos[0]), ROUND), round(float(pos[1]), ROUND)] == [cx, cy]:
                continue
            marker["pos"] = [cx, cy, float(pos[2]) if len(pos) > 2 else 0.0]
            updated += 1

    for cid in cells:
        if cid in expected:
            continue
        if cid.startswith(SKIP_CELL_PREFIXES):
            continue
        if cid in semantic_ids:
            notes.append(f"DRAWIO_FORBIDDEN_FIELD {cid}（剖面只读，几何不回写）")
            continue
        notes.append(f"DRAWIO_UNKNOWN_CELL {cid}（数据里没有，忽略）")
    return updated, notes


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="drawio 几何回写 level.json")
    parser.add_argument("drawio", help="计划视图 .drawio")
    parser.add_argument("--level", required=True, help="level.json")
    parser.add_argument("--dry-run", action="store_true", help="只报告，不落盘")
    parser.add_argument("--force", action="store_true", help="版本不一致也强行导入（不推荐）")
    args = parser.parse_args(argv)

    drawio_path = Path(args.drawio)
    level_path = Path(args.level)
    view, area_id = view_of(drawio_path)
    if view in READ_ONLY_VIEWS:
        print(f"{drawio_path.name} 是只读视图（{view}），几何不回写", file=sys.stderr)
        return 2
    if view == "unknown":
        print(f"无法从文件名判断视图类型：{drawio_path.name}（应含 _概括图 / _区域图_<区>）", file=sys.stderr)
        return 2

    level = load_level(level_path)
    level_version = int((level.get("meta") or {}).get("version") or 1)
    try:
        meta, cells = read_drawio(drawio_path)
        if meta["version"] is None:
            raise ImportError_("缺少 data-lw-version（请用 gen_plan.py 重新导出）")
        file_version = int(meta["version"])
        if file_version != level_version and not args.force:
            raise ImportError_(
                f"版本不一致：图是 v{file_version}，数据是 v{level_version}。"
                "先 `gen_plan.py` 重出图，再改图；或加 --force 强行导入")
        origin = parse_origin(meta["origin"])
        scale = parse_scale(meta["scale"])
    except ImportError_ as exc:
        print(f"拒绝导入：{exc}", file=sys.stderr)
        return 2

    expected = expected_ids(level, view, area_id)
    if not expected:
        print(f"该视图没有可回写的元素（view={view}）", file=sys.stderr)
        return 2

    updated, notes = apply_geometry(level, cells, expected, origin, scale)
    for note in notes:
        print(f"- {note}")

    # 图上连一个「数据里有的对象」都没有：不是「几何没变」，是这张图没有可回写的东西
    # （只画了流程图组件 / 手绘框，或区域框与标记被删过）。宿主据此给一句准确的话。
    matched = sum(1 for cid in expected if cid in cells)
    if not matched and not args.dry_run:
        print(f"NO_IMPORTABLE 图里没有区域框 / 标记（数据里的 {len(expected)} 个对象都不在图上），只保存 drawio")
        return 0

    if args.dry_run:
        print(f"[dry-run] 可回写 {updated} 个元素（版本仍为 v{level_version}）")
        return 0

    if updated:
        level.setdefault("meta", {})
        level["meta"]["version"] = level_version + 1
        level["meta"]["updatedAt"] = _now_iso()
        backup_dir = level_path.parent / "backup"
        backup_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        backup = backup_dir / f"{level_path.stem}_import_plan_{stamp}.json"
        shutil.copyfile(level_path, backup)
        level_path.write_text(json.dumps(level, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"已回写 {updated} 个元素并升版 v{level_version} → v{level_version + 1} → {level_path}")
        print(f"写前已备份：{backup}")
        print("下一步：python scripts/validate_layout.py <level.json>（几何变了可能触发门宽/越界/重叠）")
    else:
        print("没有几何变化，未改动 level.json")
    return 0


def _now_iso() -> str:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


if __name__ == "__main__":
    raise SystemExit(main())

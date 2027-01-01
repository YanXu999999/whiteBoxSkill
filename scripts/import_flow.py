"""把 drawio 里的流程图结构导回 level.json 的 flow。

用途：工作台内嵌 drawio 编辑器是流程图的编辑面。改完保存 .drawio 后跑这个脚本，
把节点（增 / 删 / 改名）、连线（增 / 删）、顺序同步回 flow.nodes / flow.edges。

边界：
  - 只动 flow.nodes / flow.edges；节点语义（type / areaId / seconds / intensity）沿用旧值，
    新节点给默认值（区域沿用前一个节点、类型 transition、空节点按椭圆判 start / junction / end）。
  - 位置（x/y）留在 .drawio 里，不回写 level.json（图的位置由 drawio 持有）。
  - 先核 `<mxfile data-lw-version>` 必须等于 `level.json` 的 `meta.version`，否则拒绝（`--force` 才强行导入）。
  - 写之前备份到 <level 同目录>/backup/；meta.version +1、updatedAt 更新。
  - 结构没变就不写文件。

用法：
  python scripts/import_flow.py <level.json> <flow.drawio> [--dry-run]

输出：一行 JSON 报告（ok / changed / 计数 / warnings / errors / backup）。
"""
from __future__ import annotations

import argparse
import html as html_mod
import json
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple
from xml.etree import ElementTree as ET

# 装饰 cell：图例 / 注释 / 背景 / order 布局的交叉留缝 mask、桥接重画、边标签药丸。
# 这些不是流程节点，导回时一律跳过（否则会被当成新节点 N<max+1> 造出来）。
DECOR_ID_PREFIXES = ("legend-", "note-", "title-", "bg", "mask-", "bridge-", "elabel-")
DECOR_ID_RE = re.compile(r"^(g\d+|edge-\d+)$")
NODE_ID_RE = re.compile(r"^node-(.+)$")
NUM_ID_RE = re.compile(r"^N(\d+)$")
BR_SPLIT_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
TAG_RE = re.compile(r"<[^>]+>")
META_SPLIT_RE = re.compile(r"\s*·\s*")
META_SECONDS_RE = re.compile(r"^(\d+(?:\.\d+)?)s$")
META_INTENSITY_RE = re.compile(r"^强度([1-5])$")
META_HEIGHT_RANGE_RE = re.compile(r"^高\s*(-?\d+(?:\.\d+)?)\s*~\s*(-?\d+(?:\.\d+)?)\s*m$")
META_HEIGHT_RE = re.compile(r"^高\s*(\d+(?:\.\d+)?)\s*m$")


def strip_label(value: Optional[str]) -> str:
    """drawio 的 value 是 `标题<br><font>元信息</font>`，只取第一行标题。"""
    text = BR_SPLIT_RE.split(value or "", maxsplit=1)[0]
    text = TAG_RE.sub("", text)
    text = html_mod.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def node_meta(value: Optional[str], area_ids: Optional[set] = None) -> Dict[str, object]:
    """取第二行元信息（`125s · 强度2 · A1 · 高10m`）：秒数 / 强度 / 区域 / 高度。

    只认 gen_flow.py 写出来的那几种 token：`60s`、`强度5`、区域 id、`高10m`。
    `强度1–2` 这种区间不猜数，原样留在标签上但不写进数据。
    """
    parts = BR_SPLIT_RE.split(value or "", maxsplit=1)
    if len(parts) < 2:
        return {}
    text = html_mod.unescape(TAG_RE.sub("", parts[1]))
    meta: Dict[str, object] = {}
    for token in META_SPLIT_RE.split(text):
        token = token.strip()
        if not token:
            continue
        match = META_SECONDS_RE.match(token)
        if match and "seconds" not in meta:
            seconds = float(match.group(1))
            if seconds > 0:
                meta["seconds"] = int(seconds) if seconds.is_integer() else seconds
            continue
        match = META_INTENSITY_RE.match(token)
        if match and "intensity" not in meta:
            meta["intensity"] = int(match.group(1))
            continue
        match = META_HEIGHT_RANGE_RE.match(token)
        if match and "heightMin" not in meta:
            low = float(match.group(1))
            high = float(match.group(2))
            if low <= high:
                meta["heightMin"] = int(low) if low.is_integer() else low
                meta["heightMax"] = int(high) if high.is_integer() else high
            continue
        match = META_HEIGHT_RE.match(token)
        if match and "height" not in meta:
            height = float(match.group(1))
            if height > 0:
                meta["height"] = int(height) if height.is_integer() else height
            continue
        if area_ids and "areaId" not in meta and token in area_ids:
            meta["areaId"] = token
    return meta


def apply_meta_heights(node: dict, meta: Dict[str, object]) -> None:
    """把第二行解析出的高度写进节点：区间优先（`高0~8m`），单值（`高10m`）走旧字段。

    图上改成哪种就只留哪种，不留下互相打架的两套高度。
    """
    if "heightMin" in meta and "heightMax" in meta:
        node["heightMin"] = meta["heightMin"]
        node["heightMax"] = meta["heightMax"]
        node.pop("height", None)
    elif "height" in meta:
        node["height"] = meta["height"]
        node.pop("heightMin", None)
        node.pop("heightMax", None)


def load_level(path: Path) -> dict:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def load_cells(path: Path) -> Tuple[List[dict], List[dict]]:
    """取第一页里的顶点与连线；顶点只留可能是流程节点的（滤掉图例 / 分组框 / 背景）。"""
    root = ET.parse(path).getroot()
    page = None
    for diagram in root.iter("diagram"):
        page = diagram
        break
    if page is None:
        page = root
    vertices: List[dict] = []
    edges: List[dict] = []
    for cell in page.iter("mxCell"):
        cell_id = cell.get("id") or ""
        if cell_id in ("0", "1"):
            continue
        style = (cell.get("style") or "").strip()
        if cell.get("vertex") == "1":
            if any(cell_id.startswith(prefix) for prefix in DECOR_ID_PREFIXES):
                continue
            if DECOR_ID_RE.match(cell_id):
                continue
            if style.lower().startswith("text"):
                continue
            geo = cell.find("mxGeometry")
            x = float(geo.get("x", 0)) if geo is not None else 0.0
            y = float(geo.get("y", 0)) if geo is not None else 0.0
            match = NODE_ID_RE.match(cell_id)
            vertices.append({
                "cell": cell_id,
                "node": match.group(1) if match else "",
                "label": strip_label(cell.get("value")),
                "value": cell.get("value") or "",
                "style": style,
                "x": x,
                "y": y,
            })
        elif cell.get("edge") == "1":
            source = cell.get("source") or ""
            target = cell.get("target") or ""
            if not source or not target:
                continue
            edges.append({
                "cell": cell_id,
                "from_cell": source,
                "to_cell": target,
                "label": strip_label(cell.get("value")),
            })
    return vertices, edges


def next_node_id(existing: Sequence[str]) -> str:
    biggest = 0
    for node_id in existing:
        match = NUM_ID_RE.match(str(node_id))
        if match:
            biggest = max(biggest, int(match.group(1)))
    return f"N{biggest + 1}"


def infer_boundary_role(index: int, total: int, has_in: bool, has_out: bool) -> str:
    if not has_in and index == 0:
        return "start"
    if not has_out and index == total - 1:
        return "end"
    return "junction"


def fill_missing_areas(nodes: List[dict], new_ids: set) -> None:
    """新节点没区域时借最近的区域：先往前找，再往后找（插在图最上面的节点没有「前一个」）。

    只补这次新加的节点；老节点缺区域是数据本身的问题，留给校验器报。
    """
    area = ""
    for node in nodes:
        if node.get("areaId"):
            area = str(node["areaId"])
        elif node["id"] in new_ids and area:
            node["areaId"] = area
    area = ""
    for node in reversed(nodes):
        if node.get("areaId"):
            area = str(node["areaId"])
        elif node["id"] in new_ids and area:
            node["areaId"] = area


def build_flow(level: dict, vertices: List[dict], edges: List[dict]) -> Tuple[dict, dict, List[str]]:
    warnings: List[str] = []
    old_flow = level.get("flow") or {}
    old_nodes: List[dict] = list(old_flow.get("nodes") or [])
    old_edges: List[dict] = list(old_flow.get("edges") or [])
    old_by_id: Dict[str, dict] = {str(n.get("id")): n for n in old_nodes if n.get("id")}

    # drawio 顶点 → 节点；新顶点分配 N<max+1>
    used_ids = set(old_by_id.keys())
    cell_to_node: Dict[str, str] = {}
    ordered: List[dict] = []
    for vertex in vertices:
        node_id = vertex["node"]
        if node_id and node_id in old_by_id:
            cell_to_node[vertex["cell"]] = node_id
            ordered.append({"cell": vertex["cell"], "id": node_id, "new": False, "label": vertex["label"], "value": vertex.get("value", ""), "style": vertex["style"], "y": vertex["y"], "x": vertex["x"]})
            continue
        # 新顶点：drawio 自动 id（或 node- 指向一个已删掉的旧节点）都按新节点处理
        fresh = next_node_id(used_ids)
        used_ids.add(fresh)
        cell_to_node[vertex["cell"]] = fresh
        ordered.append({"cell": vertex["cell"], "id": fresh, "new": True, "label": vertex["label"], "value": vertex.get("value", ""), "style": vertex["style"], "y": vertex["y"], "x": vertex["x"]})
        if node_id:
            warnings.append(f"节点 {node_id} 在 level.json 里不存在，按新节点 {fresh} 导入")

    kept_ids = {entry["id"] for entry in ordered}
    removed_nodes = [nid for nid in old_by_id if nid not in kept_ids]

    # 排序：layered 按纵向阅读顺序；其他布局保持旧顺序、新节点排后面
    if (old_flow.get("layout") or "layered") == "layered":
        ordered.sort(key=lambda item: (round(item["y"], 3), round(item["x"], 3)))
    else:
        old_rank = {str(n.get("id")): i for i, n in enumerate(old_nodes)}
        ordered.sort(key=lambda item: (0, old_rank[item["id"]]) if item["id"] in old_rank else (1, item["y"], item["x"]))

    # 连线端点（只认导进来的节点）
    edge_pairs: List[Tuple[str, str]] = []
    seen_pairs = set()
    for edge in edges:
        src = cell_to_node.get(edge["from_cell"])
        dst = cell_to_node.get(edge["to_cell"])
        if not src or not dst:
            warnings.append(f"连线 {edge['cell']} 的端点不在图里，已忽略")
            continue
        if (src, dst) in seen_pairs:
            continue
        seen_pairs.add((src, dst))
        edge_pairs.append((src, dst))

    old_edge_by_pair = {(str(e.get("from")), str(e.get("to"))): e for e in old_edges}
    # 已存在的连线按 level.json 的旧顺序排回去；order 布局会按绘制层级输出连线
    # cell（次要/特殊在下、主线在上），直接按 cell 顺序回写会把边序搅乱成 changed。
    # 新连线保持图上的先后顺序，排在所有旧边之后。
    old_pair_rank: Dict[Tuple[str, str], int] = {}
    for position, old_edge in enumerate(old_edges):
        pair = (str(old_edge.get("from")), str(old_edge.get("to")))
        old_pair_rank.setdefault(pair, position)
    edge_pairs.sort(key=lambda pair: (0, old_pair_rank[pair]) if pair in old_pair_rank else (1, 0))
    in_degree: Dict[str, int] = {}
    out_degree: Dict[str, int] = {}
    for src, dst in edge_pairs:
        out_degree[src] = out_degree.get(src, 0) + 1
        in_degree[dst] = in_degree.get(dst, 0) + 1

    total = len(ordered)
    nodes: List[dict] = []
    added_ids: set = set()
    previous_area = ""
    area_ids = {str(a.get("id")) for a in (level.get("areas") or []) if isinstance(a, dict) and a.get("id")}
    for index, entry in enumerate(ordered):
        node_id = entry["id"]
        old = old_by_id.get(node_id)
        meta = node_meta(entry.get("value"), area_ids)
        if old is not None:
            node = dict(old)
            if entry["label"]:
                node["label"] = entry["label"]
            # 高度跟图上的第二行走：手填 `高0~8m` / `高30m` 才写，没写就保留旧值
            apply_meta_heights(node, meta)
            if node.get("areaId"):
                previous_area = node["areaId"]
            nodes.append(node)
            continue
        node = {"id": node_id}
        # 新节点：图上第二行写着 `125s · 强度2 · A1 · 高10m` 就把时长 / 强度 / 区域 / 高度一起导进来，
        # 不然新加的节点在 level.json 里是空壳（校验器会报缺时长）。
        if "ellipse" in entry["style"].lower():
            node["role"] = infer_boundary_role(index, total, in_degree.get(node_id, 0) > 0, out_degree.get(node_id, 0) > 0)
        else:
            node["type"] = "transition"
            if "seconds" in meta:
                node["seconds"] = meta["seconds"]
            if "intensity" in meta:
                node["intensity"] = meta["intensity"]
        if entry["label"]:
            node["label"] = entry["label"]
        apply_meta_heights(node, meta)
        node_area = meta.get("areaId") or previous_area
        if node_area:
            node["areaId"] = node_area
            previous_area = node_area
        added_ids.add(node_id)
        nodes.append(node)

    fill_missing_areas(nodes, added_ids)

    new_edges: List[dict] = []
    for src, dst in edge_pairs:
        old_edge = old_edge_by_pair.get((src, dst))
        if old_edge is not None:
            new_edges.append(dict(old_edge))
        else:
            new_edges.append({"from": src, "to": dst, "route": "main", "direction": "one-way"})

    removed_edges = [pair for pair in old_edge_by_pair if pair not in seen_pairs]
    new_flow = dict(old_flow)
    new_flow["nodes"] = nodes
    new_flow["edges"] = new_edges

    report = {
        "nodes": {"kept": sum(1 for e in ordered if not e["new"]), "added": sum(1 for e in ordered if e["new"]), "removed": len(removed_nodes)},
        "edges": {"kept": len(new_edges) - sum(1 for pair in edge_pairs if pair not in old_edge_by_pair), "added": sum(1 for pair in edge_pairs if pair not in old_edge_by_pair), "removed": len(removed_edges)},
        "removedNodeIds": removed_nodes,
        "removedEdges": [f"{a}->{b}" for a, b in removed_edges],
        # drawio cell id → level.json 节点 id：概念图里按“未保存节点”建的组件要据此换绑
        "cells": {str(entry["cell"]): str(entry["id"]) for entry in ordered},
    }
    return new_flow, report, warnings


def same(a, b) -> bool:
    return json.dumps(a, sort_keys=True, ensure_ascii=False) == json.dumps(b, sort_keys=True, ensure_ascii=False)


def write_level(level_path: Path, level: dict) -> str:
    backup_dir = level_path.parent / "backup"
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = backup_dir / f"{level_path.stem}_import_{stamp}.json"
    shutil.copyfile(level_path, backup)
    text = json.dumps(level, ensure_ascii=False, indent=2) + "\n"
    tmp = level_path.with_suffix(level_path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(level_path)
    return str(backup)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="把 drawio 流程图结构导回 level.json")
    parser.add_argument("level", help="level.json 路径")
    parser.add_argument("drawio", help="流程图 .drawio 路径")
    parser.add_argument("--dry-run", action="store_true", help="只打印报告，不写文件")
    parser.add_argument("--force", action="store_true", help="版本不一致也强行导入（不推荐）")
    args = parser.parse_args(list(argv) if argv is not None else None)

    level_path = Path(args.level)
    drawio_path = Path(args.drawio)
    result = {"ok": False, "changed": False, "errors": [], "warnings": []}
    try:
        level = load_level(level_path)
        flow_root = ET.parse(drawio_path).getroot()
        vertices, edges = load_cells(drawio_path)
    except (OSError, ET.ParseError, json.JSONDecodeError) as error:
        result["errors"].append(str(error))
        print(json.dumps(result, ensure_ascii=False))
        return 1

    level_version = int((level.get("meta") or {}).get("version") or 1)
    file_version = flow_root.get("data-lw-version")
    result["levelVersion"] = level_version
    result["fileVersion"] = file_version
    if file_version is None:
        result["errors"].append("缺少 data-lw-version（请用 gen_flow.py 重新导出）")
        print(json.dumps(result, ensure_ascii=False))
        return 1
    try:
        file_version_num = int(file_version)
    except (TypeError, ValueError):
        result["errors"].append(f"data-lw-version 不是整数：{file_version!r}")
        print(json.dumps(result, ensure_ascii=False))
        return 1
    if file_version_num != level_version and not args.force:
        result["errors"].append(
            f"版本不一致：图是 v{file_version_num}，数据是 v{level_version}。先 gen_flow.py 重出图再改；或加 --force 强行导入")
        print(json.dumps(result, ensure_ascii=False))
        return 1

    if not vertices:
        result["errors"].append("drawio 里没有可识别的流程节点（node-* 或图形顶点）")
        print(json.dumps(result, ensure_ascii=False))
        return 1

    new_flow, report, warnings = build_flow(level, vertices, edges)
    result.update(report)
    result["warnings"] = warnings
    old_flow = level.get("flow") or {}
    changed = not (same(old_flow.get("nodes") or [], new_flow.get("nodes") or [])
                   and same(old_flow.get("edges") or [], new_flow.get("edges") or []))
    result["changed"] = changed
    result["ok"] = True

    if changed and not args.dry_run:
        meta = level.get("meta") or {}
        meta["version"] = int(meta.get("version") or 0) + 1
        meta["updatedAt"] = datetime.now().astimezone().isoformat(timespec="seconds")
        level["meta"] = meta
        level["flow"] = new_flow
        result["version"] = meta["version"]
        result["backup"] = write_level(level_path, level)
        # 回写成功后把图也盖成新版本，否则同一张图第二次保存会被版本校验挡住（B6）
        try:
            drawio_text = drawio_path.read_text(encoding="utf-8")
            drawio_text = re.sub(
                r'data-lw-version="[^"]*"',
                f'data-lw-version="{meta["version"]}"',
                drawio_text,
                count=1,
            )
            drawio_path.write_text(drawio_text, encoding="utf-8")
        except OSError as exc:
            result["warnings"].append(f"图版本号没更新：{exc}")
    elif not changed:
        result["note"] = "结构没变，不写文件"

    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())

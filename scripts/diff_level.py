#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""比较两份 level.json，输出结构化差异与受影响区域。

用途：用户在工具里改了流程图后，判断"鸟瞰图哪几块需要复核"，避免每次盲问。

用法：
    python diff_level.py v2.json v3.json
    python diff_level.py v2.json v3.json --format json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

# 允许从仓库脚本目录直接导入
sys.path.insert(0, str(Path(__file__).resolve().parent))
import validate_layout as vl  # noqa: E402

VIEW_KEYS = {"ui", "view", "opacity2d", "opacity3d"}  # 纯视图状态，不算设计变更


def _load(path: str | Path) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8-sig") as fh:
        return vl.normalize(json.load(fh))


def _clean(value: Any) -> Any:
    """去掉视图状态后用于比较。"""
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items() if k not in VIEW_KEYS}
    if isinstance(value, list):
        return [_clean(v) for v in value]
    return value


def _key_of(item: Dict[str, Any], kind: str) -> str:
    if kind == "edge":
        return f"{item.get('from')}->{item.get('to')}"
    if kind == "topo_link":
        return str(item.get("id") or f"{item.get('from')}->{item.get('to')}")
    if kind == "topo_exit":
        return str(item.get("id") or item.get("node"))
    if kind == "resource":
        return f"{item.get('cat')}|{item.get('name')}|{item.get('path')}"
    return str(item.get("id"))


def _index(items: Iterable[Dict[str, Any]], kind: str) -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    for item in items or []:
        key = _key_of(item, kind)
        if key in result:
            key = f"{key}#{len(result)}"
        result[key] = item
    return result


def _area_of(item: Dict[str, Any], kind: str) -> Optional[str]:
    if kind == "area":
        return item.get("id")
    if kind == "topo_link":
        return item.get("from")
    if kind == "topo_exit":
        return item.get("node")
    return item.get("areaId")


# 集合：字段名 → (显示名, 唯一键类型)
COLLECTIONS: Sequence[Tuple[str, str, str]] = (
    ("areas", "area", "区域"),
    ("flow.nodes", "flow_node", "流程节点"),
    ("flow.edges", "edge", "流程连线"),
    ("birdseye.shapes", "shape", "形状"),
    ("birdseye.markers", "marker", "标记"),
    ("terrain.regions", "region", "地形区域"),
    ("resources", "resource", "资源"),
    ("topology.links", "topo_link", "拓扑连接"),
    ("topology.exits", "topo_exit", "关卡出口"),
)

MOVE_FIELDS = {"aabb", "pos"}


def _items(doc: Dict[str, Any], path: str) -> List[Dict[str, Any]]:
    node: Any = doc
    for part in path.split("."):
        if not isinstance(node, dict):
            return []
        node = node.get(part)
    return node if isinstance(node, list) else []


def diff(before: Dict[str, Any], after: Dict[str, Any]) -> Dict[str, Any]:
    changes: List[Dict[str, Any]] = []
    affected: set[str] = set()

    for path, kind, label in COLLECTIONS:
        old = _index(_items(before, path), kind)
        new = _index(_items(after, path), kind)

        for key in sorted(set(old) - set(new)):
            item = old[key]
            area = _area_of(item, kind)
            if area:
                affected.add(area)
            changes.append({
                "kind": kind, "label": label, "action": "removed",
                "id": key, "areaId": area, "fields": [],
            })

        for key in sorted(set(new) - set(old)):
            item = new[key]
            area = _area_of(item, kind)
            if area:
                affected.add(area)
            changes.append({
                "kind": kind, "label": label, "action": "added",
                "id": key, "areaId": area, "fields": [],
            })

        for key in sorted(set(old) & set(new)):
            a, b = _clean(old[key]), _clean(new[key])
            if a == b:
                continue
            fields = sorted(k for k in set(a) | set(b) if a.get(k) != b.get(k))
            area_before = _area_of(old[key], kind)
            area_after = _area_of(new[key], kind)
            for area in (area_before, area_after):
                if area:
                    affected.add(area)
            action = "moved" if fields and set(fields) <= MOVE_FIELDS else "changed"
            changes.append({
                "kind": kind, "label": label, "action": action,
                "id": key,
                "areaId": area_after or area_before,
                "areaFrom": area_before if area_before != area_after else None,
                "fields": fields,
            })

    # 区域本身变化时，区内含的元素都算受影响
    changed_areas = {c["id"] for c in changes if c["kind"] == "area"}
    for area_id in changed_areas:
        affected.add(area_id)

    changes.sort(key=lambda c: (c["kind"], c["action"], str(c["id"])))
    return {
        "counts": {
            "added": sum(1 for c in changes if c["action"] == "added"),
            "removed": sum(1 for c in changes if c["action"] == "removed"),
            "changed": sum(1 for c in changes if c["action"] == "changed"),
            "moved": sum(1 for c in changes if c["action"] == "moved"),
        },
        "affectedAreas": sorted(affected),
        "changes": changes,
    }


def _suggestions(result: Dict[str, Any], doc_after: Dict[str, Any]) -> List[str]:
    """根据变更类型给出下一步建议。"""
    tips: List[str] = []
    changes = result["changes"]

    flow_changed = [c for c in changes if c["kind"] == "flow_node"]
    if flow_changed:
        detail = []
        for c in flow_changed[:5]:
            if c["action"] == "removed":
                detail.append(f"删除了 {c['id']}（原属 {c['areaId']}）")
            elif c["action"] == "added":
                detail.append(f"新增 {c['id']}（{c['areaId']}）")
            elif c.get("areaFrom"):
                detail.append(f"{c['id']} 从 {c['areaFrom']} 移到 {c['areaId']}")
            else:
                detail.append(f"{c['id']} 修改了 {'、'.join(c['fields'])}")
        tips.append("流程变化：" + "；".join(detail) + "。请复核受影响区域的鸟瞰图：遭遇点、场景尺寸、玩法标记是否仍成立。")

    geo_changed = [c for c in changes if c["kind"] in ("shape", "region")]
    if geo_changed:
        tips.append(f"几何变化 {len(geo_changed)} 处：受影响区域的白盒需要重铺或局部改尺寸。")

    area_changed = [c for c in changes if c["kind"] == "area"]
    if area_changed:
        tips.append(f"区域包围盒变化 {len(area_changed)} 处：区内所有形状与标记都需要复核，白盒相关段必须重铺。")

    marker_changed = [c for c in changes if c["kind"] == "marker"]
    if marker_changed:
        tips.append(f"标记变化 {len(marker_changed)} 处：白盒里的出生点/检查点/遭遇点占位需要同步。")
    topo_changed = [c for c in changes if c["kind"] in ("topo_link", "topo_exit")]
    if topo_changed:
        tips.append(f"拓扑变化 {len(topo_changed)} 处：P04 连通性门禁、P05 环路数、P19 入口/出口要重测。")

    if not changes:
        tips.append("两份文件没有设计差异。")

    # 结构性问题提示
    issues = vl.validate(doc_after)
    blocking = [it for it in issues if it.level == "P0"]
    if blocking:
        tips.append(f"新版还有 {len(blocking)} 个 P0 问题，先修完再进白盒。")

    return tips


def summarize(result: Dict[str, Any], doc_after: Dict[str, Any]) -> str:
    counts = result["counts"]
    areas = "、".join(result["affectedAreas"]) or "无"
    changes = result["changes"]
    lines = [
        f"差异：新增 {counts['added']} ｜ 删除 {counts['removed']} ｜ 修改 {counts['changed']} ｜ 移动 {counts['moved']}",
        f"受影响区域：{areas}",
    ]
    if changes:
        lines.append("")
        lines.append("明细：")
        for change in changes[:40]:
            extra = ""
            if change.get("areaFrom"):
                extra = f"（{change['areaFrom']} → {change['areaId']}）"
            elif change["fields"]:
                extra = f"（{'、'.join(change['fields'])}）"
            action = {"added": "新增", "removed": "删除", "changed": "修改", "moved": "移动"}[change["action"]]
            lines.append(f"- [{change['label']}] {action} {change['id']}{extra}")
        if len(changes) > 40:
            lines.append(f"- …… 其余 {len(changes) - 40} 项见 JSON 输出")
    lines.append("")
    lines.append("建议：")
    for tip in _suggestions(result, doc_after):
        lines.append(f"- {tip}")
    return "\n".join(lines)


def _configure_stdout() -> None:
    if sys.stdout.isatty():
        return
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        try:
            reconfigure(encoding="utf-8")
        except Exception:
            pass


def main(argv: Optional[Sequence[str]] = None) -> int:
    _configure_stdout()
    parser = argparse.ArgumentParser(description="比较两份 level.json")
    parser.add_argument("before")
    parser.add_argument("after")
    parser.add_argument("--format", choices=("text", "json"), default="text")
    parser.add_argument("--out", help="写出结果文件")
    args = parser.parse_args(argv)

    try:
        before = _load(args.before)
        after = _load(args.after)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"读取失败：{exc}", file=sys.stderr)
        return 2

    result = diff(before, after)
    if args.format == "json":
        text = json.dumps(result, ensure_ascii=False, indent=2)
    else:
        text = summarize(result, after)

    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

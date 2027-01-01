#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""B11：设计文档 ↔ 数据 的只读对账（第一版）。

只对账能机读、会随手维护错位的三块：
  1. design.md §3.1 的 metrics 表  ↔ level.json.metrics
  2. design.md §6.1 区域表（id / 名称 / kind / 时长） ↔ level.json.areas + flow.nodes
  3. 区域表的「合计」 ↔ flow.nodes[].seconds 之和

用法：
  python scripts/design_reconcile.py <level.json> [--design <design.md>] [--out-dir <目录>]
输出：<out-dir>/<编号>_设计对账报告.json 与 .md；只读，不改 level.json / design.md。
退出码：0 全对得上；1 有对不上；2 输入错误。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

SCHEMA = "level-whitebox-design-reconcile/1"


def _clean(cell: str) -> str:
    return cell.strip().strip("`").replace("**", "").strip()


def _section(text: str, sec: str) -> str:
    lines = text.splitlines()
    start = None
    for i, line in enumerate(lines):
        if line.startswith("### ") and sec in line:
            start = i
            break
    if start is None:
        return ""
    out: List[str] = []
    for line in lines[start + 1:]:
        if line.startswith("#"):
            break
        out.append(line)
    return "\n".join(out)


def _rows(block: str) -> List[List[str]]:
    rows: List[List[str]] = []
    for raw in block.splitlines():
        line = raw.strip()
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if not cells:
            continue
        if all(c and set(c) <= set("-: ") for c in cells):
            continue
        rows.append(cells)
    return rows


def _num(text: str) -> Optional[float]:
    m = re.search(r"-?\d+(?:\.\d+)?", str(text or ""))
    return float(m.group(0)) if m else None


def _same_value(doc_text: str, actual: Any) -> bool:
    doc_text = _clean(str(doc_text))
    if isinstance(actual, (list, dict)):
        try:
            return json.loads(doc_text.replace(" ", "")) == actual
        except Exception:
            return False
    dn = _num(doc_text)
    an = _num(str(actual)) if not isinstance(actual, bool) else None
    if dn is not None and an is not None:
        return abs(dn - an) < 1e-6
    return doc_text == str(actual)


def _check(group: str, cid: str, label: str, status: str, doc: Any, data: Any) -> Dict[str, Any]:
    return {"group": group, "id": cid, "label": label, "status": status, "doc": doc, "data": data}


def reconcile(text: str, level: Dict[str, Any]) -> Dict[str, Any]:
    checks: List[Dict[str, Any]] = []
    metrics = level.get("metrics") or {}

    # ---- §3.1 metrics 表 ----
    mrows = _rows(_section(text, "3.1"))
    seen_metrics = set()
    for cells in mrows:
        if len(cells) < 3:
            continue
        key = _clean(cells[0])
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9]*", key or ""):
            continue
        seen_metrics.add(key)
        if key not in metrics:
            checks.append(_check("3C", f"metrics.{key}", key, "missing_in_data", _clean(cells[2]), None))
        elif _same_value(cells[2], metrics.get(key)):
            checks.append(_check("3C", f"metrics.{key}", key, "ok", _clean(cells[2]), metrics.get(key)))
        else:
            checks.append(_check("3C", f"metrics.{key}", key, "mismatch", _clean(cells[2]), metrics.get(key)))
    if not seen_metrics:
        checks.append(_check("3C", "metrics.table", "§3.1 metrics 表", "missing_in_doc", None, None))

    # ---- §6.1 区域表 ----
    areas = {str(a.get("id")): a for a in (level.get("areas") or []) if isinstance(a, dict) and a.get("id")}
    nodes = ((level.get("flow") or {}).get("nodes") or [])
    seconds_by_area: Dict[str, float] = {}
    total_seconds = 0.0
    for node in nodes:
        if not isinstance(node, dict):
            continue
        sec = node.get("seconds")
        if not isinstance(sec, (int, float)):
            continue
        total_seconds += float(sec)
        aid = str(node.get("areaId") or "")
        if aid:
            seconds_by_area[aid] = seconds_by_area.get(aid, 0.0) + float(sec)

    arows = _rows(_section(text, "6.1"))
    seen_areas = set()
    total_doc: Optional[str] = None
    for cells in arows:
        if len(cells) < 5:
            continue
        first = _clean(cells[0])
        if "合计" in cells[1]:
            total_doc = _clean(cells[4])
            continue
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", first) or first.lower() == "id":
            continue
        seen_areas.add(first)
        area = areas.get(first)
        if not area:
            checks.append(_check("区域", f"area.{first}", f"区域 {first}", "missing_in_data", " / ".join(cells[1:4]), None))
            continue
        doc_name = _clean(cells[1])
        if doc_name == str(area.get("name") or ""):
            checks.append(_check("区域", f"area.{first}.name", f"{first} 名称", "ok", doc_name, area.get("name")))
        else:
            checks.append(_check("区域", f"area.{first}.name", f"{first} 名称", "mismatch", doc_name, area.get("name")))
        doc_kind = _clean(cells[2])
        if doc_kind == str(area.get("kind") or ""):
            checks.append(_check("区域", f"area.{first}.kind", f"{first} kind", "ok", doc_kind, area.get("kind")))
        else:
            checks.append(_check("区域", f"area.{first}.kind", f"{first} kind", "mismatch", doc_kind, area.get("kind")))
        doc_sec = _num(cells[4])
        real_sec = seconds_by_area.get(first, 0.0)
        if doc_sec is not None and abs(doc_sec - real_sec) < 1e-6:
            checks.append(_check("时长", f"area.{first}.seconds", f"{first} 时长", "ok", doc_sec, real_sec))
        else:
            checks.append(_check("时长", f"area.{first}.seconds", f"{first} 时长", "mismatch", doc_sec, real_sec))
    for aid in sorted(set(areas) - seen_areas):
        checks.append(_check("区域", f"area.{aid}", f"区域 {aid}", "missing_in_doc", None, "level.json 里有"))
    if total_doc is None:
        checks.append(_check("时长", "total_seconds", "§6.1 合计时长", "missing_in_doc", None, total_seconds))
    elif abs((_num(total_doc) or 0.0) - total_seconds) < 1e-6:
        checks.append(_check("时长", "total_seconds", "§6.1 合计时长", "ok", total_doc, total_seconds))
    else:
        checks.append(_check("时长", "total_seconds", "§6.1 合计时长", "mismatch", total_doc, total_seconds))

    summary = {"ok": 0, "mismatch": 0, "missing_in_doc": 0, "missing_in_data": 0}
    for item in checks:
        summary[item["status"]] = summary.get(item["status"], 0) + 1
    return {
        "schema": SCHEMA,
        "levelId": str((level.get("meta") or {}).get("levelId") or "L"),
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime()),
        "ok": summary["mismatch"] == 0 and summary["missing_in_doc"] == 0 and summary["missing_in_data"] == 0,
        "summary": summary,
        "checks": checks,
        "limitations": [
            "第一版只对账 §3.1 metrics 与 §6.1 区域表（id / 名称 / kind / 时长 / 合计）。",
            "怪物六档数量、收集物、挑战、内容表、设计正文的结论仍需人工核对；不在这一版对账里。",
        ],
    }


def render_md(payload: Dict[str, Any]) -> str:
    bad = [c for c in payload["checks"] if c["status"] != "ok"]
    lines = [
        "# %s 设计文档 ↔ 数据 对账" % payload["levelId"],
        "",
        "- %s · %s" % (payload["generatedAt"], "全部对得上" if payload["ok"] else "有对不上的项"),
        "- 对得上 %d · 对不上 %d · 文档缺 %d · 数据缺 %d" % (
            payload["summary"]["ok"], payload["summary"]["mismatch"],
            payload["summary"]["missing_in_doc"], payload["summary"]["missing_in_data"]),
        "",
        "## 对不上 / 缺失的项",
        "",
    ]
    if not bad:
        lines.append("（无）")
    else:
        lines += ["| 组 | 项 | 文档 | 数据 |", "|---|---|---|---|"]
        for c in bad:
            lines.append("| %s | %s | %s | %s |" % (
                c["group"], c["label"], str(c["doc"])[:160], str(c["data"])[:160]))
    lines += ["", "## 局限", ""] + ["- " + x for x in payload["limitations"]]
    return "\n".join(lines) + "\n"


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="设计文档 ↔ 数据 对账（只读）")
    parser.add_argument("level", help="level.json 路径")
    parser.add_argument("--design", help="design.md（默认 <工程>/design/design.md）")
    parser.add_argument("--out-dir", help="报告落点（默认 level.json 同目录）")
    args = parser.parse_args(list(argv) if argv is not None else None)
    level_path = Path(args.level)
    try:
        level = json.loads(level_path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        print("读不到关卡数据：%s" % exc, file=sys.stderr)
        return 2
    design = Path(args.design) if args.design else level_path.parent.parent / "design" / "design.md"
    if not design.exists():
        print("找不到设计文档：%s" % design, file=sys.stderr)
        return 2
    payload = reconcile(design.read_text(encoding="utf-8-sig"), level)
    payload["designPath"] = str(design)
    out = Path(args.out_dir) if args.out_dir else level_path.parent
    out.mkdir(parents=True, exist_ok=True)
    stem = out / ("%s_设计对账报告" % payload["levelId"])
    stem.with_suffix(".json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    stem.with_suffix(".md").write_text(render_md(payload), encoding="utf-8")
    print(render_md(payload))
    print("报告已写入：%s.json / .md" % stem)
    return 0 if payload["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

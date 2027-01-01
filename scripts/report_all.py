#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""level-whitebox：一键总报告（TASK-054 §6.8）。

读四份引擎产物（白盒 / 冒烟 / 几何校验 / 差异审计）+ validate_layout 的数据级结果，
输出一份 md + 一份 json，带总判定与退出码。

铁律：**「未执行 / 退化」不算通过**。
- 几何校验 traceRan=false 或 samples=0 → 未执行（不算通过）
- 差异审计 baselineIsWorkingCopy=true → 退化（拿工作副本和自己比，不算通过）
- 产物缺失 → 未执行（不算通过）

退出码：0 = 全部已执行且通过；1 = 有失败；3 = 未执行 / 退化（不通过，但不是失败）；2 = 输入错误。

用法：
    python report_all.py <关卡目录或 level.json> [--strict] [--reports-dir DIR] [--out-dir DIR]

报告落点默认跟着 level.json 走：`<编号>_总报告.json / .md`。
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import validate_layout as vl

SCHEMA = "level-whitebox-report/1"

# 五类检查 → 规则码前缀（数据级）。没归到任何一类的码进「其他」，不许悄悄丢掉。
CHECK_GROUPS: Tuple[Tuple[str, Tuple[str, ...]], ...] = (
    ("角色能力合规", ("CAP_", "DOOR_TOO_", "RAMP_TOO_STEEP", "STAIR_TOO_STEEP")),
    ("可达性", ("REACH_", "WALK_", "TOPOLOGY_")),
    ("内容闭合", ("CONTENT_", "KEY_", "SCENE_AREA_", "SECTION_", "ROUTE_FLOW_")),
    ("逻辑链", ("LOGIC_",)),
    ("节奏", ("PACE_", "ROUTE_EMOTION_", "DURATION_", "BAD_DURATION", "BAD_INTENSITY")),
)

ENGINE_REPORTS = (
    ("白盒报告", "白盒报告"),
    ("冒烟报告", "冒烟报告"),
    ("几何校验报告", "几何校验报告"),
    ("差异报告", "差异报告"),
)

LIMITATIONS = (
    "可达性只认 AABB：门洞 / 窄檐 / 斜坡的真实通过性不判，图上连着≠实际走得到。",
    "相机臂（CAP_CAMERA_ARM_CLASH）是近似判定：拿区净空的一半比，没算镜头扫过的实际遮挡。",
    "净高（CAP_CEILING_TOO_LOW）只判 area.indoor=true 的区，没声明的区不判（避免把 3 m 层高房间全判红）。",
    "跳距（CAP_JUMP_GAP）只判同区、水平间隙 0–max(300, 跳距×1.5) cm 的面；默认角色窗口 954.99 cm，"
    "间隙在 (636.66, 954.99] cm 会报（主脑裁决 C1）。这类面在真实大区里可能本来就能绕过去，要人工确认。",
    "内容数量对账只有填了 budget.contentTargets 才对账；没填就标「未提供设计值」，工具不猜。",
)


def resolve_level(path: str | Path) -> Path:
    """入参可以是 level.json，也可以是包含它的目录（取唯一一份 <编号>_Level.json）。"""
    target = Path(path)
    if target.is_dir():
        candidates = sorted(target.glob("*_Level.json"))
        if not candidates:
            raise FileNotFoundError("目录里找不到 <编号>_Level.json：%s" % target)
        return candidates[0]
    return target


def classify(title: str, data: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """把一份引擎产物归成 pass / fail / not_run / degraded 四档。"""
    if data is None:
        return {"name": title, "status": "not_run", "detail": "产物缺失（未执行）"}
    if data.get("error"):
        return {"name": title, "status": "fail", "detail": "执行报错：%s" % data["error"]}
    issues = data.get("issues") or []
    if title == "几何校验报告":
        if data.get("traceRan") is False:
            return {"name": title, "status": "not_run",
                    "detail": "射线 API 未生效（traceRan=false），几何校验未执行"}
        if not data.get("samples"):
            return {"name": title, "status": "not_run", "detail": "采样点为 0，几何校验未执行"}
    if title == "差异报告" and data.get("baselineIsWorkingCopy"):
        return {"name": title, "status": "degraded",
                "detail": "没找到 versions/ 快照，基线退化为工作副本（自我比对）",
                "issues": len(issues)}
    passed = data.get("ok")
    if passed is None:
        passed = not issues
    status = "pass" if passed and not issues else "fail"
    return {"name": title, "status": status,
            "detail": "%d 条问题" % len(issues), "issues": len(issues)}


def _bucket(code: str) -> str:
    for name, prefixes in CHECK_GROUPS:
        if any(code.startswith(prefix) for prefix in prefixes):
            return name
    return "其他"


def data_sections(issues: Sequence[vl.Issue]) -> List[Dict[str, Any]]:
    buckets: Dict[str, Dict[str, Any]] = {}
    for name, _prefixes in CHECK_GROUPS:
        buckets[name] = {"name": name, "P0": 0, "P1": 0, "P2": 0, "codes": [], "samples": []}
    buckets["其他"] = {"name": "其他", "P0": 0, "P1": 0, "P2": 0, "codes": [], "samples": []}
    for issue in issues:
        bucket = buckets[_bucket(issue.code)]
        bucket[issue.level] = bucket.get(issue.level, 0) + 1
        if issue.code not in bucket["codes"]:
            bucket["codes"].append(issue.code)
        if len(bucket["samples"]) < 3:
            bucket["samples"].append("%s[%s] %s" % (issue.level, issue.code, issue.message))
    return [buckets[name] for name, _ in CHECK_GROUPS] + [buckets["其他"]]


def build_payload(level_path: Path, reports_dir: Optional[Path], strict: bool) -> Dict[str, Any]:
    doc = vl.load_level(level_path)
    issues = vl.validate(doc, strict=strict)
    counts = vl.summarize(issues)
    level_id = str((doc.get("meta") or {}).get("levelId") or "L")
    folder = reports_dir or level_path.parent

    engine: List[Dict[str, Any]] = []
    for title, stem in ENGINE_REPORTS:
        path = folder / ("%s_%s.json" % (level_id, stem))
        data = None
        if path.exists():
            try:
                data = json.loads(path.read_text(encoding="utf-8-sig"))
            except (OSError, json.JSONDecodeError):
                data = {"error": "读不出来：%s" % path}
        record = classify(title, data)
        record["path"] = str(path)
        engine.append(record)

    sections = data_sections(issues)
    budget = doc.get("budget") or {}
    design_values = budget.get("contentTargets")
    if not isinstance(design_values, dict) or not design_values:
        sections[[s["name"] for s in sections].index("内容闭合")]["note"] = "未提供设计值（budget.contentTargets 没填）"

    data_fail = counts.get("P0", 0) > 0 or (strict and counts.get("P1", 0) > 0)
    engine_fail = [e for e in engine if e["status"] == "fail"]
    engine_open = [e for e in engine if e["status"] in ("not_run", "degraded")]
    if data_fail or engine_fail:
        verdict = "fail"
        exit_code = 1
    elif engine_open:
        verdict = "incomplete"
        exit_code = 3
    else:
        verdict = "pass"
        exit_code = 0

    reasons: List[str] = []
    if counts.get("P0", 0):
        reasons.append("数据级校验有 %d 条 P0" % counts["P0"])
    if strict and counts.get("P1", 0):
        reasons.append("--strict 下 %d 条 P1 也算失败" % counts["P1"])
    for item in engine_fail:
        reasons.append("%s 失败：%s" % (item["name"], item["detail"]))
    for item in engine_open:
        reasons.append("%s 未算通过：%s" % (item["name"], item["detail"]))

    return {
        "schema": SCHEMA,
        "levelId": level_id,
        "levelPath": str(level_path),
        "reportsDir": str(folder),
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime()),
        "strict": bool(strict),
        "verdict": verdict,
        "exitCode": exit_code,
        "reasons": reasons,
        "dataChecks": {"counts": counts, "total": len(issues), "sections": sections},
        "engine": engine,
        "limitations": list(LIMITATIONS),
        "issues": [it.as_dict() for it in issues],
    }


_STATUS_TEXT = {
    "pass": "通过",
    "fail": "失败",
    "not_run": "**未执行**（不算通过）",
    "degraded": "**退化**（不算通过）",
}


def render_md(payload: Dict[str, Any]) -> str:
    counts = payload["dataChecks"]["counts"]
    lines = [
        "# %s 总报告（批 6：验证与报告）" % payload["levelId"],
        "",
        "- 关卡数据：%s" % payload["levelPath"],
        "- 引擎产物目录：%s" % payload["reportsDir"],
        "- 生成时间：%s（%s）" % (payload["generatedAt"], "strict" if payload["strict"] else "默认口径"),
        "- **总判定：%s**" % {"pass": "通过", "fail": "不通过", "incomplete": "不完整（未执行 / 退化，不算通过）"}[payload["verdict"]],
        "- 退出码：%d" % payload["exitCode"],
        "",
    ]
    if payload["reasons"]:
        lines.append("## 判定依据")
        lines.append("")
        for reason in payload["reasons"]:
            lines.append("- %s" % reason)
        lines.append("")

    lines.append("## 一、引擎产物（四份）")
    lines.append("")
    lines.append("| 产物 | 状态 | 说明 |")
    lines.append("|---|---|---|")
    for item in payload["engine"]:
        lines.append("| %s | %s | %s |" % (item["name"], _STATUS_TEXT[item["status"]], item["detail"]))
    lines.append("")

    lines.append("## 二、五类检查（数据级）")
    lines.append("")
    lines.append("数据级：P0 %d ｜ P1 %d ｜ P2 %d（%d 条）" % (
        counts.get("P0", 0), counts.get("P1", 0), counts.get("P2", 0), payload["dataChecks"]["total"]))
    lines.append("")
    lines.append("| 检查类 | P0 | P1 | P2 | 结论 | 规则码 |")
    lines.append("|---|---|---|---|---|---|")
    for section in payload["dataChecks"]["sections"]:
        total = section["P0"] + section["P1"] + section["P2"]
        if section["P0"]:
            verdict = "不合格"
        elif section["P1"] or section["P2"]:
            verdict = "有提示"
        else:
            verdict = "通过"
        codes = "、".join(section["codes"]) or "—"
        note = "（%s）" % section["note"] if section.get("note") else ""
        lines.append("| %s%s | %d | %d | %d | %s | %s |" % (
            section["name"], note, section["P0"], section["P1"], section["P2"], verdict, codes))
    lines.append("")

    samples = [(s["name"], s["samples"]) for s in payload["dataChecks"]["sections"] if s["samples"]]
    if samples:
        lines.append("### 各类前几条")
        lines.append("")
        for name, items in samples:
            lines.append("- **%s**" % name)
            for item in items:
                lines.append("  - %s" % item)
        lines.append("")

    lines.append("## 三、局限（必须读）")
    lines.append("")
    for item in payload["limitations"]:
        lines.append("- %s" % item)
    lines.append("")
    return "\n".join(lines)


def main(argv: Optional[Sequence[str]] = None) -> int:
    vl._configure_stdout()
    parser = argparse.ArgumentParser(description="一键总报告：五类检查 + 四份引擎产物")
    parser.add_argument("level", help="level.json 或包含它的目录")
    parser.add_argument("--strict", action="store_true", help="P1 也算失败")
    parser.add_argument("--reports-dir", help="引擎产物目录（默认与 level.json 同目录）")
    parser.add_argument("--out-dir", help="报告落点（默认与 level.json 同目录）")
    args = parser.parse_args(argv)

    try:
        level_path = resolve_level(args.level)
    except FileNotFoundError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    if not level_path.exists():
        print("找不到文件：%s" % level_path, file=sys.stderr)
        return 2

    reports_dir = Path(args.reports_dir) if args.reports_dir else None
    try:
        payload = build_payload(level_path, reports_dir, args.strict)
    except (OSError, json.JSONDecodeError) as exc:
        print("读取失败：%s" % exc, file=sys.stderr)
        return 2

    out_dir = Path(args.out_dir) if args.out_dir else level_path.parent
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = out_dir / ("%s_总报告" % payload["levelId"])
    stem.with_suffix(".json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    text = render_md(payload)
    stem.with_suffix(".md").write_text(text, encoding="utf-8")
    print(text)
    print("报告已写入：%s.json / .md" % stem)
    return payload["exitCode"]


if __name__ == "__main__":
    raise SystemExit(main())

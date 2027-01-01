#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""B11：设计文档 ↔ 数据 对账（只读）的最小测试。"""
from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import design_reconcile as dr  # noqa: E402

DESIGN = """# 测试关

### 3.1 引用 `metrics`

| 字段 | 中文说明 | 值 | 单位 |
|---|---|---|---|
| `walkSpeed` | 走路速度 | 600 | cm/s |

### 6.1 区域表

| id | 名称 | `kind` | 尺寸（米） | 时长（s） | 内容 |
|---|---|---|---|---|---|
| A1 | 入口 | `teaching` | 30 × 20 | 60 | 教学 |
| — | 合计 | — | — | **60** | |
"""


def level():
    return {
        "meta": {"levelId": "T1"},
        "metrics": {"walkSpeed": 600},
        "areas": [{"id": "A1", "name": "入口", "kind": "teaching"}],
        "flow": {"nodes": [{"id": "N1", "areaId": "A1", "seconds": 60}]},
    }


class DesignReconcileTest(unittest.TestCase):
    def test_matching_design_is_ok(self):
        out = dr.reconcile(DESIGN, level())
        self.assertTrue(out["ok"], out["checks"])
        self.assertEqual(out["schema"], "level-whitebox-design-reconcile/1")
        self.assertGreaterEqual(out["summary"]["ok"], 3)

    def test_metric_and_duration_mismatch_are_reported(self):
        bad = DESIGN.replace("| 600 |", "| 700 |").replace("| 60 | 教学 |", "| 70 | 教学 |")
        out = dr.reconcile(bad, level())
        self.assertFalse(out["ok"])
        self.assertGreaterEqual(out["summary"]["mismatch"], 2)
        ids = {c["id"] for c in out["checks"] if c["status"] == "mismatch"}
        self.assertIn("metrics.walkSpeed", ids)
        self.assertIn("area.A1.seconds", ids)

    def test_cli_writes_report_and_returns_status(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bw = root / "BuildWhiteboxTool"
            design_dir = root / "design"
            bw.mkdir(); design_dir.mkdir()
            lv = bw / "T1_Level.json"
            lv.write_text(json.dumps(level(), ensure_ascii=False), encoding="utf-8")
            md = design_dir / "design.md"
            md.write_text(DESIGN, encoding="utf-8")
            buf = io.StringIO()
            with redirect_stdout(buf):
                code = dr.main([str(lv)])
            self.assertEqual(0, code)
            report = json.loads((bw / "T1_设计对账报告.json").read_text(encoding="utf-8"))
            self.assertTrue(report["ok"])
            self.assertTrue((bw / "T1_设计对账报告.md").exists())

            md.write_text(DESIGN.replace("| 600 |", "| 700 |"), encoding="utf-8")
            buf = io.StringIO()
            with redirect_stdout(buf):
                code = dr.main([str(lv)])
            self.assertEqual(1, code)
            self.assertIn("walkSpeed", buf.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=2)

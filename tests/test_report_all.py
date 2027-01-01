#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""report_all（一键总报告）的离机测试（TASK-054 §6.8 / §6.11-4）。

重点：未执行 / 退化必须标出来，**不算通过**。
"""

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

import report_all as ra  # noqa: E402


def clean_doc() -> dict:
    return {
        "schema": "level-whitebox/1",
        "meta": {"levelId": "R01", "version": 1},
        "metrics": {},
        "areas": [{"id": "A1", "name": "厅", "kind": "explore", "aabb": [0, 10, -5, 5, 0, 6]}],
        "flow": {"nodes": [
            {"id": "N1", "areaId": "A1", "role": "start", "seconds": 60},
            {"id": "N2", "areaId": "A1", "role": "end", "seconds": 60},
        ], "edges": [{"from": "N1", "to": "N2"}]},
        "routeNodes": [
            {"id": "N1", "kind": "main", "name": "起点", "pos": [3, 0], "start": True, "end": False,
             "emotion": [{"label": "紧张"}]},
            {"id": "N2", "kind": "main", "name": "终点", "pos": [8, 0], "start": False, "end": True,
             "emotion": [{"label": "放松"}]},
        ],
        "routeEdges": [{"id": "E1", "a": "N1", "b": "N2"}],
        "birdseye": {
            "shapes": [{"id": "F1", "areaId": "A1", "kind": "floor", "aabb": [0, 10, -5, 5, 0, 0.4]}],
            "markers": [{"id": "M1", "kind": "spawn", "areaId": "A1", "pos": [2, 0, 0]}],
        },
        "triggerZones": [],
        "budget": {},
        "legend": {},
    }


GOOD_ARTIFACTS = {
    "白盒报告": {"ok": True, "generatedActors": 3, "issues": []},
    "冒烟报告": {"ok": True, "issues": []},
    "几何校验报告": {"ok": True, "traceRan": True, "samples": 42, "issues": []},
    "差异报告": {"ok": True, "baselineIsWorkingCopy": False, "issues": []},
}


class ReportAllTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.level = self.dir / "R01_Level.json"
        self.level.write_text(json.dumps(clean_doc(), ensure_ascii=False), encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def write_artifacts(self, overrides=None, drop=()):
        data = json.loads(json.dumps(GOOD_ARTIFACTS))
        for key, value in (overrides or {}).items():
            data[key] = value
        for name, payload in data.items():
            if name in drop:
                continue
            (self.dir / ("R01_%s.json" % name)).write_text(
                json.dumps(payload, ensure_ascii=False), encoding="utf-8")

    def run_main(self, *extra):
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            code = ra.main([str(self.level), *extra])
        payload = json.loads((self.dir / "R01_总报告.json").read_text(encoding="utf-8"))
        return code, payload, (self.dir / "R01_总报告.md").read_text(encoding="utf-8")

    # --- 全绿 -------------------------------------------------------------
    def test_all_executed_and_clean_passes(self):
        self.write_artifacts()
        code, payload, md = self.run_main()
        self.assertEqual(0, code)
        self.assertEqual("pass", payload["verdict"])
        self.assertEqual([], [e for e in payload["engine"] if e["status"] != "pass"])
        self.assertIn("总判定", md)

    # --- 未执行 / 退化：不许算通过 ----------------------------------------
    def test_trace_ran_false_is_not_run(self):
        """§6.11-4：traceRan=false 的输入 → 标「未执行」，退出码 3，不算通过。"""
        self.write_artifacts({"几何校验报告": {"ok": True, "traceRan": False, "samples": 0,
                                              "issues": []}})
        code, payload, md = self.run_main()
        self.assertEqual(3, code)
        self.assertEqual("incomplete", payload["verdict"])
        geometry = next(e for e in payload["engine"] if e["name"] == "几何校验报告")
        self.assertEqual("not_run", geometry["status"])
        self.assertIn("未执行", md)
        self.assertIn("不算通过", md)

    def test_zero_samples_is_not_run(self):
        self.write_artifacts({"几何校验报告": {"ok": True, "traceRan": True, "samples": 0,
                                              "issues": []}})
        code, payload, _md = self.run_main()
        self.assertEqual(3, code)
        self.assertEqual("incomplete", payload["verdict"])

    def test_degraded_baseline_is_not_pass(self):
        """差异审计退化为自我比对 → 分「退化」，不算通过。"""
        self.write_artifacts({"差异报告": {"ok": True, "baselineIsWorkingCopy": True, "issues": []}})
        code, payload, md = self.run_main()
        self.assertEqual(3, code)
        diff = next(e for e in payload["engine"] if e["name"] == "差异报告")
        self.assertEqual("degraded", diff["status"])
        self.assertIn("退化", md)

    def test_missing_artifact_is_not_run(self):
        self.write_artifacts(drop=("冒烟报告",))
        code, payload, _md = self.run_main()
        self.assertEqual(3, code)
        smoke = next(e for e in payload["engine"] if e["name"] == "冒烟报告")
        self.assertEqual("not_run", smoke["status"])

    # --- 失败 -------------------------------------------------------------
    def test_engine_failure_fails_report(self):
        self.write_artifacts({"冒烟报告": {"ok": False, "issues": [{"code": "COUNT_MISMATCH"}]}})
        code, payload, _md = self.run_main()
        self.assertEqual(1, code)
        self.assertEqual("fail", payload["verdict"])

    def test_data_p0_fails_report(self):
        doc = clean_doc()
        doc["schema"] = "wrong/9"
        self.level.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        self.write_artifacts()
        code, payload, _md = self.run_main()
        self.assertEqual(1, code)
        self.assertEqual("fail", payload["verdict"])
        self.assertGreaterEqual(payload["dataChecks"]["counts"]["P0"], 1)

    def test_strict_p1_fails_but_default_passes(self):
        doc = clean_doc()
        doc["areas"].append({"id": "A2", "name": "矮", "kind": "rest",
                             "aabb": [20, 30, -5, 5, 0, 3.0], "indoor": True})
        doc["birdseye"]["shapes"].append(
            {"id": "F2", "areaId": "A2", "kind": "floor", "aabb": [20, 30, -5, 5, 0, 0.4]})
        self.level.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        self.write_artifacts()
        code_default, payload_default, _ = self.run_main()
        self.assertEqual(0, code_default)
        self.assertEqual("pass", payload_default["verdict"])
        code_strict, payload_strict, _ = self.run_main("--strict")
        self.assertEqual(1, code_strict)
        self.assertEqual("fail", payload_strict["verdict"])

    # --- 报告形状 ---------------------------------------------------------
    def test_five_sections_and_limitations(self):
        self.write_artifacts()
        _code, payload, md = self.run_main()
        names = [section["name"] for section in payload["dataChecks"]["sections"]]
        for expected in ("角色能力合规", "可达性", "内容闭合", "逻辑链", "节奏"):
            self.assertIn(expected, names)
        joined = "".join(payload["limitations"])
        self.assertIn("只认 AABB", joined)
        self.assertIn("近似", joined)
        self.assertIn("局限", md)

    def test_logic_codes_land_in_logic_section(self):
        """S-d：TASK-051 的规则原样接进报告（不重写规则）。"""
        doc = clean_doc()
        doc["triggerZones"] = [{"id": "Z1", "box": {"center": [2, 0, 0], "size": [1, 1, 1]},
                                "targets": []}]
        self.level.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        self.write_artifacts()
        _code, payload, _md = self.run_main()
        logic = next(s for s in payload["dataChecks"]["sections"] if s["name"] == "逻辑链")
        self.assertIn("LOGIC_ZONE_NO_TARGET", logic["codes"])

    def test_content_section_marks_missing_design_values(self):
        self.write_artifacts()
        _code, payload, _md = self.run_main()
        content = next(s for s in payload["dataChecks"]["sections"] if s["name"] == "内容闭合")
        self.assertEqual("未提供设计值（budget.contentTargets 没填）", content.get("note"))

    def test_directory_input(self):
        self.write_artifacts()
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            code = ra.main([str(self.dir)])
        self.assertEqual(0, code)

    def test_missing_level_is_input_error(self):
        buffer = io.StringIO()
        with redirect_stdout(buffer), redirect_stdout(buffer):
            code = ra.main([str(self.dir / "nope.json")])
        self.assertEqual(2, code)


if __name__ == "__main__":
    unittest.main(verbosity=2)

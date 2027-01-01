# -*- coding: utf-8 -*-
"""flow_backup.py：每关 5 份滚动备份、预览摘要、整套流程状态恢复。"""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("flow_backup", ROOT / "scripts" / "flow_backup.py")
fb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fb)


def write_level(path: Path, version: int, label: str, bubble_label: str) -> None:
    doc = {
        "schema": "level-whitebox/1",
        "meta": {"levelId": "T", "version": version, "updatedAt": "2026-12-22T00:00:00+08:00"},
        "flow": {"layout": "order", "nodes": [{"id": "N1", "label": label, "role": "start"}], "edges": []},
        "bubble": {"nodes": [{"id": "f-N1", "flowId": "N1", "label": bubble_label, "parentId": "", "x": 1, "y": 2, "r": 50}], "edges": []},
    }
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")


def write_drawio(path: Path, version: int, label: str) -> None:
    path.write_text(
        f'<mxfile data-lw-version="{version}" host="app.diagrams.net"><diagram id="flow"><mxGraphModel><root>'
        f'<mxCell id="node-N1" value="{label}" vertex="1" parent="1"><mxGeometry x="1" y="2" width="10" height="10" as="geometry"/></mxCell>'
        f'</root></mxGraphModel></diagram></mxfile>',
        encoding="utf-8",
    )


class FlowBackupTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.level = root / "T_Level.json"
        self.drawio = root / "T_流程图.drawio"
        write_level(self.level, 1, "开始", "开始")
        write_drawio(self.drawio, 1, "开始")

    def tearDown(self):
        self.tmp.cleanup()

    def test_save_once_skip_same_and_keep_at_most_five(self):
        r1 = fb.save(self.level, self.drawio, "第一次")
        self.assertTrue(r1["ok"])
        self.assertFalse(r1.get("skipped"))
        r2 = fb.save(self.level, self.drawio, "没变")
        self.assertTrue(r2["ok"])
        self.assertTrue(r2.get("skipped"))
        self.assertEqual(r2["count"], 1)
        for i in range(2, 9):
            time.sleep(0.002)
            write_level(self.level, i, f"开始{i}", f"开始{i}")
            write_drawio(self.drawio, i, f"开始{i}")
            r = fb.save(self.level, self.drawio, f"第{i}次")
            self.assertTrue(r["ok"])
        listed = fb.list_backups(self.level)
        self.assertTrue(listed["ok"])
        self.assertEqual(len(listed["backups"]), 5)
        self.assertEqual(listed["count"], 5)
        # 新的在前：留下的是最近 5 份（开始4 … 开始8），最旧的开始1/2/3 已被删掉
        self.assertEqual(listed["backups"][0]["flowNodes"], 1)
        files = fb._snapshot_files(self.level)
        self.assertEqual(len(files), 5)
        labels = [json.loads(p.read_text(encoding="utf-8"))["flow"]["nodes"][0]["label"] for p in files]
        self.assertEqual(labels, ["开始4", "开始5", "开始6", "开始7", "开始8"])

    def test_list_read_preview_and_restore_whole_state(self):
        write_level(self.level, 2, "A", "A")
        write_drawio(self.drawio, 2, "A")
        first = fb.save(self.level, self.drawio, "A 状态")
        self.assertTrue(first["ok"])
        write_level(self.level, 3, "B", "B")
        write_drawio(self.drawio, 3, "B")
        fb.save(self.level, self.drawio, "B 状态")
        read = fb.read_backup(self.level, first["file"])
        self.assertTrue(read["ok"])
        self.assertEqual(read["labels"], ["A"])
        self.assertEqual(read["bubbleLabels"], ["A"])
        self.assertIn("B", self.drawio.read_text(encoding="utf-8"))
        r = fb.restore(self.level, self.drawio, first["file"])
        self.assertTrue(r["ok"])
        level = json.loads(self.level.read_text(encoding="utf-8"))
        self.assertEqual(level["flow"]["nodes"][0]["label"], "A")
        self.assertEqual(level["bubble"]["nodes"][0]["label"], "A")
        self.assertEqual(level["meta"]["version"], 4)
        self.assertIn('data-lw-version="4"', self.drawio.read_text(encoding="utf-8"))
        self.assertIn("A", self.drawio.read_text(encoding="utf-8"))
        listed = fb.list_backups(self.level)
        self.assertTrue(any("恢复前" in x["reason"] for x in listed["backups"]))

    def test_restore_rejects_non_backup_file(self):
        bad = Path(self.tmp.name) / "bad.json"
        bad.write_text('{"hello": 1}', encoding="utf-8")
        r = fb.restore(self.level, self.drawio, bad)
        self.assertFalse(r["ok"])
        self.assertIn("不是流程备份文件", r["errors"][0])

    def test_generating_order_flow_again_backs_up_the_previous_chart(self):
        """CLI 重出 order 流程图（覆盖旧 drawio）之前，旧状态先进入流程备份。"""
        sys.path.insert(0, str(ROOT / "scripts"))
        import gen_flow
        doc = {
            "schema": "level-whitebox/1",
            "meta": {"levelId": "T", "version": 1, "name": "T"},
            "areas": [], "flow": {"layout": "order", "nodes": [
                {"id": "N0", "label": "开始", "role": "start"},
                {"id": "N1", "label": "离开", "role": "end"},
            ], "edges": [{"from": "N0", "to": "N1", "route": "main", "direction": "one-way"}]},
        }
        self.level.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        out = Path(self.tmp.name) / "design" / "T_流程图.drawio"
        out.parent.mkdir()
        self.assertEqual(0, gen_flow.main([str(self.level), "--out", str(out), "--layout", "order"]))
        self.assertFalse((Path(self.tmp.name) / "backup" / "flow").exists())
        out.write_text(out.read_text(encoding="utf-8") + "\n<!-- old chart -->\n", encoding="utf-8")
        self.assertEqual(0, gen_flow.main([str(self.level), "--out", str(out), "--layout", "order"]))
        listed = fb.list_backups(self.level)
        self.assertEqual(1, listed["count"])
        self.assertIn("old chart", Path(listed["backups"][0]["file"]).read_text(encoding="utf-8") or json.loads(
            Path(listed["backups"][0]["file"]).read_text(encoding="utf-8"))["drawio"])


if __name__ == "__main__":
    unittest.main()

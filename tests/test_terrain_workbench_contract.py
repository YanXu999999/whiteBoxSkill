#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""TASK-062（地形批 1b）：terrain_rules.py 只读 --checklist 开关 + 文档计数订正。"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import terrain_rules as tr  # noqa: E402

CLI = ROOT / "scripts" / "terrain_rules.py"


def make_doc(water=None, bridge=False) -> dict:
    shapes = [
        {"id": "S1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]},
    ]
    if bridge:
        shapes.append({"id": "S2", "kind": "bridge", "aabb": [2, 8, 4, 6, 0, 0.3]})
    doc = {
        "schema": "level-whitebox/1",
        "meta": {"levelId": "T62", "name": "water", "version": 1},
        "areas": [],
        "flow": {"nodes": [], "edges": []},
        "birdseye": {"shapes": shapes, "markers": [], "tools": []},
    }
    if water is not None:
        doc["waterBodies"] = water
    return doc


def run_cli(doc: dict, args=()):
    with tempfile.TemporaryDirectory(prefix="lw-t62-") as tmp:
        path = Path(tmp) / "doc.json"
        text = json.dumps(doc, ensure_ascii=False, indent=2)
        path.write_text(text, encoding="utf-8")
        env = dict(os.environ)
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        proc = subprocess.run(
            [sys.executable, str(CLI), str(path), *args],
            capture_output=True, text=True, encoding="utf-8", env=env, timeout=60,
        )
        after = path.read_text(encoding="utf-8")
        return proc, after, text


class TerrainChecklistCliTest(unittest.TestCase):
    def test_checklist_switch_outputs_only_build_checklist(self):
        doc = make_doc(
            water=[{"id": "W1", "kind": "river", "path": [[0, 25, 2], [40, 25, 1]], "width": 4}],
            bridge=True,
        )
        proc, after, before = run_cli(doc, ["--checklist"])
        self.assertEqual(0, proc.returncode, proc.stderr)
        self.assertEqual(before, after, "只读开关不得改写输入文件")
        out = json.loads(proc.stdout)
        expected = tr.build_checklist(doc)
        self.assertEqual(expected, out)
        self.assertNotIn("mountainCandidates", out, "自动补山候选已退役")
        self.assertIn("waterHints", out)
        self.assertIn("yields", out)
        for key in ("tools", "newMountains", "removedMountains", "mountainCandidates",
                    "waterGeometry", "waterfalls", "waterBodies"):
            self.assertNotIn(key, out, "清单只出 build_checklist 的键：" + key)
        self.assertEqual(["S2"], [h["shapeId"] for h in out["waterHints"]], "桥跨水由清单出提示")

    def test_default_cli_output_unchanged_without_switch(self):
        doc = make_doc(water=[{"id": "W1", "kind": "pool", "polygon": [[20, 20], [30, 20], [30, 30], [20, 30]], "level": 0}])
        proc, after, before = run_cli(doc)
        self.assertEqual(0, proc.returncode, proc.stderr)
        self.assertEqual(before, after)
        out = json.loads(proc.stdout)
        self.assertEqual(tr.generate(doc, tr.build_checklist(doc)), out)
        for key in ("terrain", "waterBodies", "waterGeometry", "waterfalls", "hints"):
            self.assertIn(key, out)
        for key in ("newMountains", "removedMountains", "tools"):
            self.assertNotIn(key, out, "山体生成已退役：" + key)

    def test_checklist_skips_excluded_candidates(self):
        # 自动补山候选（含 excluded 过滤）已退役：清单只剩 waterHints / yields，terrain.excluded 不再生效。
        doc = make_doc()
        doc["terrain"] = {"excluded": [{"polygon": [[0, 10], [10, 10], [10, 30], [0, 30]]}]}
        proc, _after, _before = run_cli(doc, ["--checklist"])
        self.assertEqual(0, proc.returncode, proc.stderr)
        out = json.loads(proc.stdout)
        self.assertEqual({"waterHints", "yields"}, set(out.keys()))
        self.assertNotIn("mountainCandidates", out)


class DataModelL1FixTest(unittest.TestCase):
    def test_shape_kind_count_is_19_and_has_mountain(self):
        text = (ROOT / "references" / "data-model.md").read_text(encoding="utf-8")
        self.assertNotIn("shape.kind`（18）", text)
        line = [ln for ln in text.splitlines() if "- `shape.kind`（19）" in ln]
        self.assertEqual(1, len(line), "shape.kind 计数应订正为 19")
        self.assertIn("`mountain`", line[0], "清单补 mountain")
        self.assertNotIn("17 个 `shape.kind` 都有兜底色", text)
        self.assertIn("19 个 `shape.kind` 都有兜底色", text)
        self.assertIn("**工作台侧口径**", text)

    def test_water_not_registered_into_content_classes(self):
        data = json.loads((ROOT / "scripts" / "content-classes.json").read_text(encoding="utf-8"))
        blob = json.dumps(data, ensure_ascii=False)
        for word in ("waterBodies", "river", "canal", "pool", "sea"):
            self.assertNotIn('"' + word + '"', blob)


if __name__ == "__main__":
    unittest.main()

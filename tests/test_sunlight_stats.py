#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""整关自然光验收（DS-4b）：宿主侧统计、报告拼装与管道开关的离机测试。

覆盖：
- 亮度：sRGB -> 线性 -> Rec.709；分位数；候选档位占比；
- 纯黑硬自检（q1 <= 0 即停）；不传阈值不判红 / 不判通过；传阈值才判；
- 报告 Markdown / JSON 拼装（含来源声明、候选档位表）；
- Pillow 读 PNG + CLI（无阈值 / 有阈值 / 纯黑退出 4）；
- ruler_pipeline：_commands() 第三种命令形态、--sunlight-shots 跑 day + night 两遍 + 统计、阈值透传、参数互斥；
- 文档：ambientFloor 与 skyIntensity 同单位比较、只在低于下限时托底的落点口径。
"""
from __future__ import annotations

import io
import json
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import ruler_pipeline  # noqa: E402
import sunlight_stats as stats  # noqa: E402

FLOOR_SENTENCE = (
    "环境光下限 `ambientFloor` 与天光强度 `skyIntensity` **同单位比较**，"
    "引擎里写进天光强度的是 `max(skyIntensity, ambientFloor)` —— "
    "也就是**只在 `skyIntensity` 低于 `ambientFloor` 时托底**；"
    "`skyIntensity` 本来就更高时下限不起作用。"
)


class LuminanceTest(unittest.TestCase):
    def test_srgb_endpoints_and_mid_gray(self):
        self.assertAlmostEqual(0.0, stats.srgb_channel_to_linear(0), places=9)
        self.assertAlmostEqual(1.0, stats.srgb_channel_to_linear(255), places=9)
        self.assertAlmostEqual(0.2158605, stats.srgb_channel_to_linear(128), places=5)
        # 分段点两侧连续：10/255 = 0.039215... 走线性段
        self.assertAlmostEqual(10.0 / 255.0 / 12.92, stats.srgb_channel_to_linear(10), places=9)

    def test_rec709_weights_on_primaries(self):
        self.assertAlmostEqual(0.0, stats.relative_luminance((0, 0, 0)), places=9)
        self.assertAlmostEqual(1.0, stats.relative_luminance((255, 255, 255)), places=9)
        self.assertAlmostEqual(0.2126, stats.relative_luminance((255, 0, 0)), places=9)
        self.assertAlmostEqual(0.7152, stats.relative_luminance((0, 255, 0)), places=9)
        self.assertAlmostEqual(0.0722, stats.relative_luminance((0, 0, 255)), places=9)


class SummaryTest(unittest.TestCase):
    def test_percentile_linear_interpolation(self):
        values = [0.0, 1.0, 2.0, 3.0, 4.0]
        self.assertAlmostEqual(0.0, stats.percentile(values, 0))
        self.assertAlmostEqual(1.0, stats.percentile(values, 25))
        self.assertAlmostEqual(2.0, stats.percentile(values, 50))
        self.assertAlmostEqual(4.0, stats.percentile(values, 100))
        self.assertAlmostEqual(0.75, stats.percentile([0.0, 1.0, 2.0, 3.0], 25))
        with self.assertRaises(ValueError):
            stats.percentile([], 50)

    def test_summary_min_quantiles_and_candidate_ratios(self):
        result = stats.summarize_values([0.01, 0.02, 0.05, 0.2, 0.5],
                                        candidates=[0.04, 0.02, 0.1])
        self.assertEqual([0.02, 0.04, 0.1], [item["threshold"] for item in result["candidateDeadRatios"]],
                         "候选档位应排序去重")
        self.assertAlmostEqual(0.01, result["luminance"]["min"])
        self.assertAlmostEqual(0.0104, result["luminance"]["p1"], msg="5 个点的 p1 = 0.01 + 0.04*(0.02-0.01)")
        self.assertAlmostEqual(0.02, result["luminance"]["p25"])
        self.assertAlmostEqual(0.05, result["luminance"]["p50"])
        ratios = {item["threshold"]: item["ratio"] for item in result["candidateDeadRatios"]}
        self.assertAlmostEqual(0.2, ratios[0.02], msg="L < 0.02 只有 0.01 一个")
        self.assertAlmostEqual(0.4, ratios[0.04], msg="L < 0.04 有 0.01 / 0.02 两个")
        self.assertAlmostEqual(0.6, ratios[0.1])
        self.assertNotIn("thresholdDeadRatio", result)

    def test_extra_threshold_excludes_equal_values(self):
        result = stats.summarize_values([0.01, 0.05, 0.2], candidates=[0.02], extra_threshold=0.05)
        self.assertAlmostEqual(1.0 / 3.0, result["thresholdDeadRatio"], msg="L == 阈值不算死黑（严格小于）")

    def test_analyze_rgb_bytes_counts_pure_black_and_ratios(self):
        data = bytes([
            0, 0, 0,          # 纯黑
            255, 255, 255,    # 白
            128, 128, 128,    # 中灰（线性约 0.214）
            255, 255, 255,    # 白
        ])
        result = stats.analyze_rgb_bytes(data, candidates=[0.02, 0.3], extra_threshold=0.1)
        self.assertEqual(4, result["pixels"])
        self.assertEqual(1, result["pureBlackPixels"])
        self.assertAlmostEqual(0.25, result["pureBlackRatio"])
        self.assertAlmostEqual(0.0, result["luminance"]["min"])
        self.assertEqual(2, len(result["candidateDeadRatios"]))
        self.assertAlmostEqual(0.25, result["candidateDeadRatios"][0]["ratio"])
        self.assertAlmostEqual(0.5, result["candidateDeadRatios"][1]["ratio"])
        self.assertAlmostEqual(0.25, result["thresholdDeadRatio"])
        with self.assertRaises(ValueError):
            stats.analyze_rgb_bytes(b"abcd")
        with self.assertRaises(ValueError):
            stats.analyze_rgb_bytes(b"")

    def test_default_candidates_are_the_documented_five(self):
        self.assertEqual([0.02, 0.04, 0.06, 0.08, 0.10], list(stats.DEFAULT_CANDIDATES))
        self.assertEqual([0.02, 0.04, 0.06, 0.08, 0.10], stats.parse_candidates(""))


class GateAndVerdictTest(unittest.TestCase):
    def _cell(self, cell_id="day-outdoor", p1=0.01, min_value=0.005, ratio=0.0):
        return {
            "id": cell_id,
            "presetLabel": "白天",
            "pointLabel": "户外展台",
            "image": "BuildWhiteboxTool/标尺/sunlight-shots/%s.png" % cell_id,
            "luminance": {"min": min_value, "p1": p1, "p5": 0.02, "p10": 0.03, "p25": 0.05, "p50": 0.1},
            "candidateDeadRatios": [{"threshold": 0.02, "ratio": 0.1}],
            "pureBlackRatio": 0.0,
            "thresholdDeadRatio": ratio,
        }

    def test_pure_black_q1_zero_stops(self):
        stats.check_light_entered([self._cell(p1=0.01), self._cell("night-outdoor", p1=0.005)])
        with self.assertRaises(stats.PureBlackError) as ctx:
            stats.check_light_entered([self._cell(p1=0.01), self._cell("night-r09", p1=0.0, min_value=0.0)])
        self.assertIn("night-r09", str(ctx.exception))
        self.assertIn("天光未进画面", str(ctx.exception))

    def test_no_threshold_never_judges(self):
        cell = self._cell(ratio=0.5)
        verdict = stats.evaluate_cells([cell], threshold=None)
        self.assertEqual(("pending", None), (verdict["status"], verdict["passed"]))
        self.assertEqual("pending", cell["verdict"])
        self.assertEqual(stats.PENDING_TEXT, cell["verdictText"])
        self.assertNotIn("thresholdDeadRatio", cell)

    def test_threshold_judges_pass_or_fail(self):
        passing = self._cell(ratio=0.0)
        failing = self._cell("night-crouch", ratio=0.01)
        verdict = stats.evaluate_cells([passing, failing], threshold=0.04)  # 未传 max 时按 0
        self.assertEqual("fail", verdict["status"])
        self.assertEqual(0.0, verdict["maxDeadRatio"])
        self.assertEqual("pass", passing["verdict"])
        self.assertEqual("fail", failing["verdict"])
        self.assertEqual("不通过", failing["verdictText"])

        verdict2 = stats.evaluate_cells([self._cell(ratio=0.01)], threshold=0.04, max_black_ratio=0.02)
        self.assertEqual("pass", verdict2["status"])
        self.assertTrue(verdict2["passed"])
        with self.assertRaises(ValueError):
            stats.evaluate_cells([self._cell()], threshold=-1)
        with self.assertRaises(ValueError):
            stats.evaluate_cells([self._cell()], threshold=0.04, max_black_ratio=1.5)


class ReportTest(unittest.TestCase):
    def _cells(self, ratio=0.0):
        return [
            {
                "id": "day-outdoor", "presetLabel": "白天", "pointLabel": "户外展台",
                "image": "BuildWhiteboxTool/标尺/sunlight-shots/day-outdoor.png",
                "width": 1280, "height": 720, "pixels": 921600,
                "luminance": {"min": 0.00024, "p1": 0.01385, "p5": 0.02858,
                              "p10": 0.03345, "p25": 0.05057, "p50": 0.1772},
                "candidateDeadRatios": [{"threshold": 0.02, "ratio": 0.03},
                                        {"threshold": 0.04, "ratio": ratio}],
                "pureBlackPixels": 0, "pureBlackRatio": 0.0,
                "thresholdDeadRatio": ratio,
            },
            {
                "id": "night-r09", "presetLabel": "夜晚", "pointLabel": "R09 室内天花板",
                "image": "BuildWhiteboxTool/标尺/sunlight-shots/night-r09.png",
                "width": 1280, "height": 720, "pixels": 921600,
                "luminance": {"min": 0.00119, "p1": 0.00283, "p5": 0.00378,
                              "p10": 0.00482, "p25": 0.08193, "p50": 0.1215},
                "candidateDeadRatios": [{"threshold": 0.02, "ratio": 0.2},
                                        {"threshold": 0.04, "ratio": 0.2}],
                "pureBlackPixels": 0, "pureBlackRatio": 0.0,
                "thresholdDeadRatio": 0.2,
            },
        ]

    def test_pending_report_has_no_judgement_and_states_game_process_source(self):
        report = stats.build_report(self._cells(), project_dir="F:/proj", shots_dir="F:/proj/BuildWhiteboxTool/标尺/sunlight-shots",
                                    candidates=[0.02, 0.04], generated_at="2026-12-27T13:00:00+08:00")
        self.assertEqual("pending", report["status"])
        self.assertEqual(stats.PENDING_TEXT, report["statusText"])
        self.assertFalse(report["threshold"]["specified"])
        self.assertEqual(2, len(report["cells"]))
        self.assertEqual("pending", report["cells"][0]["verdict"])
        md = "\n".join(stats.md_lines(report))
        self.assertIn("**阈值未定（待拍板）**", md)
        self.assertIn("不是工作台预览", md)
        self.assertIn("BuildWhiteboxTool/标尺/sunlight-shots/day-outdoor.png", md)
        self.assertIn("L < 0.02", md)
        self.assertIn("L < 0.04", md)
        self.assertNotIn("**不通过**", md)
        self.assertNotIn("通过（按已传阈值判定）", md)

    def test_report_with_threshold_marks_failing_cell(self):
        cells = self._cells(ratio=0.0)
        cells[1]["thresholdDeadRatio"] = 0.2
        report = stats.build_report(cells, project_dir="F:/proj", shots_dir="F:/proj/shots",
                                    threshold=0.04, max_black_ratio=0.01,
                                    candidates=[0.02, 0.04], generated_at="2026-12-27T13:00:00+08:00")
        self.assertEqual("fail", report["status"])
        self.assertEqual("pass", report["cells"][0]["verdict"])
        self.assertEqual("fail", report["cells"][1]["verdict"])
        md = "\n".join(stats.md_lines(report))
        self.assertIn("**不通过**", md)
        self.assertIn("不通过", md)
        self.assertIn("允许死黑像素占比 ≤ 1.00%", md)
        self.assertNotIn(stats.PENDING_TEXT, md)

    def test_report_with_threshold_all_pass(self):
        cells = self._cells(ratio=0.0)
        cells[1]["thresholdDeadRatio"] = 0.0
        report = stats.build_report(cells, project_dir="F:/proj",
                                    shots_dir="F:/proj/shots", threshold=0.04,
                                    max_black_ratio=0.01, candidates=[0.02, 0.04],
                                    generated_at="2026-12-27T13:00:00+08:00")
        self.assertEqual("pass", report["status"])
        md = "\n".join(stats.md_lines(report))
        self.assertIn("通过（按已传阈值判定）", md)
        self.assertNotIn("**不通过**", md)


class ImageAndCliTest(unittest.TestCase):
    def setUp(self):
        try:
            from PIL import Image  # noqa: F401
        except ImportError:
            self.skipTest("本机没有 Pillow")
        self._tmp = tempfile.TemporaryDirectory(prefix="lw-stats-")
        self.tmp = Path(self._tmp.name)
        self.project = self.tmp / "project"
        self.shots = self.project / stats.SHOTS_REL
        self.shots.mkdir(parents=True)

    def tearDown(self):
        self._tmp.cleanup()

    def _write_shot(self, preset, point, color=(180, 180, 180)):
        from PIL import Image
        path = self.shots / ("%s-%s.png" % (preset, point))
        Image.new("RGB", (4, 4), color).save(str(path))
        return path

    def _write_all(self, colors=None):
        colors = colors or {}
        for preset, _label in stats.PRESETS:
            for point, _plabel in stats.POINTS:
                self._write_shot(preset, point, colors.get((preset, point), (180, 180, 180)))

    def _run(self, argv):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = stats.main(argv)
        return code, out.getvalue(), err.getvalue()

    def test_load_cells_and_cli_without_threshold_writes_pending_report(self):
        self._write_all({("night", "r09"): (20, 20, 20)})
        cells = stats.load_cells(self.shots, project_dir=self.project)
        self.assertEqual(6, len(cells))
        self.assertEqual(["day-outdoor", "day-r09", "day-crouch",
                          "night-outdoor", "night-r09", "night-crouch"], [c["id"] for c in cells])
        self.assertEqual("BuildWhiteboxTool/标尺/sunlight-shots/day-outdoor.png", cells[0]["image"])
        self.assertEqual([0.02, 0.04, 0.06, 0.08, 0.10], [item["threshold"] for item in cells[0]["candidateDeadRatios"]])
        for cell in cells:
            self.assertEqual(5, len(cell["candidateDeadRatios"]))
            self.assertGreater(cell["luminance"]["p1"], 0.0)
            self.assertEqual(0, cell["pureBlackPixels"])

        code, out, err = self._run(["--project-dir", str(self.project)])
        self.assertEqual(0, code, err)
        md = self.project / stats.REPORT_MD_REL
        js = self.project / stats.REPORT_JSON_REL
        self.assertTrue(md.is_file())
        self.assertTrue(js.is_file())
        payload = json.loads(js.read_text(encoding="utf-8"))
        self.assertEqual("pending", payload["status"])
        self.assertEqual(6, len(payload["cells"]))
        self.assertFalse(payload["threshold"]["specified"])
        for cell in payload["cells"]:
            self.assertEqual("pending", cell["verdict"])
            self.assertIsNotNone(cell["luminance"]["min"])
            self.assertIsNotNone(cell["luminance"]["p50"])
        text = md.read_text(encoding="utf-8")
        self.assertIn(stats.PENDING_TEXT, text)
        self.assertIn("不是工作台预览", text)
        self.assertNotIn("**不通过**", text)

    def test_cli_with_threshold_judges(self):
        self._write_all({("night", "r09"): (20, 20, 20)})
        code, _out, err = self._run(["--project-dir", str(self.project), "--threshold", "0.02"])
        self.assertEqual(0, code, err)
        payload = json.loads((self.project / stats.REPORT_JSON_REL).read_text(encoding="utf-8"))
        self.assertEqual("fail", payload["status"])
        by_id = {cell["id"]: cell for cell in payload["cells"]}
        self.assertEqual("pass", by_id["day-outdoor"]["verdict"])
        self.assertEqual("fail", by_id["night-r09"]["verdict"], "暗灰 20/255 的线性亮度 < 0.02")
        md = (self.project / stats.REPORT_MD_REL).read_text(encoding="utf-8")
        self.assertIn("**不通过**", md)

    def test_pure_black_stops_before_writing_report(self):
        self._write_all({("night", "crouch"): (0, 0, 0)})
        code, _out, err = self._run(["--project-dir", str(self.project)])
        self.assertEqual(4, code)
        self.assertIn("纯黑硬自检未过", err)
        self.assertIn("night-crouch", err)
        self.assertFalse((self.project / stats.REPORT_MD_REL).exists(), "纯黑自检失败不得写报告")
        self.assertFalse((self.project / stats.REPORT_JSON_REL).exists())

    def test_missing_shot_is_error(self):
        self._write_all()
        (self.shots / "night-crouch.png").unlink()
        code, _out, err = self._run(["--project-dir", str(self.project)])
        self.assertEqual(1, code)
        self.assertIn("night-crouch.png", err)

    def test_bad_candidate_or_threshold_is_usage_error(self):
        code, _out, err = self._run(["--project-dir", str(self.project), "--threshold", "nan"])
        self.assertEqual(2, code)
        self.assertIn("--threshold", err)
        code, _out, err = self._run(["--project-dir", str(self.project), "--max-black-ratio", "2"])
        self.assertEqual(2, code)
        self.assertIn("--max-black-ratio", err)
        code, _out, err = self._run(["--project-dir", str(self.project), "--candidate-thresholds", "0.02,-1"])
        self.assertEqual(2, code)


class PipelineShotsTest(unittest.TestCase):
    def _project(self, tmp):
        project = Path(tmp) / "proj"
        (project / "BuildWhiteboxTool" / "标尺").mkdir(parents=True)
        (project / "proj.uproject").write_text("{}", encoding="utf-8")
        engine = Path(tmp) / "engine"
        exe = engine / "Engine" / "Binaries" / "Win64" / "UnrealEditor-Cmd.exe"
        exe.parent.mkdir(parents=True)
        exe.write_text("", encoding="utf-8")
        (project / "BuildWhiteboxTool" / "level-whitebox.config.json").write_text(json.dumps({
            "engineRoot": str(engine),
            "rulerSpec": "BuildWhiteboxTool/标尺/标尺_Ruler.json",
            "rulerLevelPath": "/Game/Whitebox/标尺",
        }, ensure_ascii=False), encoding="utf-8")
        return project

    def _run(self, project, extra, stats_code=0):
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append((list(cmd), dict(kwargs)))
            is_stats = any("sunlight_stats.py" in part for part in cmd)
            return types.SimpleNamespace(returncode=stats_code if is_stats else 0)

        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(ruler_pipeline, "prepare", return_value={
                "spec": str(project / "BuildWhiteboxTool" / "标尺" / "标尺_Ruler.json")}):
            with mock.patch.object(ruler_pipeline.subprocess, "run", side_effect=fake_run):
                with redirect_stdout(out), redirect_stderr(err):
                    code = ruler_pipeline.main(["--project-dir", str(project), "--run", "--quiet"] + extra)
        return code, calls, out.getvalue(), err.getvalue()

    def test_commands_contains_third_game_process_form(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = self._project(tmp)
            config = ruler_pipeline.load_project_config(project)
            commands = ruler_pipeline._commands(project, config)
            self.assertEqual({"generate", "check", "shots"}, set(commands))
            shots = commands["shots"]
            self.assertIn("-game", shots)
            self.assertIn("-RenderOffScreen", shots)
            self.assertIn("-map=/Game/Whitebox/标尺", shots)
            self.assertNotIn("-run=pythonscript", shots)
            self.assertTrue(any(part.startswith("-ExecCmds=py ") and "sunlight_shots.py" in part for part in shots))
            self.assertTrue(any("gen_ruler_level.py" in part for part in commands["generate"]))
            self.assertTrue(any("ruler_check.py" in part for part in commands["check"]))

    def test_shots_runs_day_night_then_stats(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = self._project(tmp)
            code, calls, _out, err = self._run(project, ["--sunlight-shots"])
            self.assertEqual(0, code, err)
            self.assertEqual(7, len(calls), "day 3 步 + night 3 步 + 统计 1 步")
            for index, preset in ((0, "day"), (1, "day"), (2, "day"), (3, "night"), (4, "night"), (5, "night")):
                env = calls[index][1].get("env", {})
                self.assertEqual(preset, env.get("LW_RULER_SUNLIGHT"))
                self.assertEqual(str(project), env.get("LW_PROJECT_DIR"))
                self.assertTrue(env.get("LW_RULER_SHOTS_OUT", "").endswith("sunlight-shots"))
            labels = ["gen_ruler_level.py", "ruler_check.py", "sunlight_shots.py"] * 2
            for index, needle in enumerate(labels):
                self.assertTrue(any(needle in part for part in calls[index][0]), calls[index][0])
            stats_cmd, stats_kwargs = calls[6]
            self.assertTrue(any("sunlight_stats.py" in part for part in stats_cmd))
            self.assertIn("--project-dir", stats_cmd)
            self.assertIn("--shots-dir", stats_cmd)
            self.assertNotIn("--threshold", stats_cmd)
            self.assertNotIn("env", stats_kwargs, "统计在宿主侧跑，不需要引擎环境")

    def test_threshold_flags_forwarded_to_stats(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = self._project(tmp)
            code, calls, _out, err = self._run(
                project, ["--sunlight-shots", "--sunlight-threshold", "0.04",
                          "--sunlight-max-black-ratio", "0.01",
                          "--sunlight-candidate-thresholds", "0.02,0.04"])
            self.assertEqual(0, code, err)
            stats_cmd = calls[-1][0]
            self.assertIn("--threshold", stats_cmd)
            self.assertEqual("0.04", stats_cmd[stats_cmd.index("--threshold") + 1])
            self.assertIn("--max-black-ratio", stats_cmd)
            self.assertEqual("0.01", stats_cmd[stats_cmd.index("--max-black-ratio") + 1])
            self.assertEqual("0.02,0.04", stats_cmd[stats_cmd.index("--candidate-thresholds") + 1])

    def test_shots_requires_run_and_rejects_sunlight_flag(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = self._project(tmp)
            out, err = io.StringIO(), io.StringIO()
            with redirect_stdout(out), redirect_stderr(err):
                code = ruler_pipeline.main(["--project-dir", str(project), "--sunlight-shots"])
            self.assertEqual(2, code)
            self.assertIn("--run", err.getvalue())
            out, err = io.StringIO(), io.StringIO()
            with redirect_stdout(out), redirect_stderr(err):
                code = ruler_pipeline.main(["--project-dir", str(project), "--run", "--quiet",
                                            "--sunlight", "day", "--sunlight-shots"])
            self.assertEqual(2, code)
            self.assertIn("--sunlight", err.getvalue())

    def test_stats_pure_black_exit_stops_pipeline(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = self._project(tmp)
            code, _calls, _out, err = self._run(project, ["--sunlight-shots"], stats_code=4)
            self.assertEqual(1, code)
            self.assertIn("自然光验收统计", err)
            self.assertIn("纯黑", err)


class AmbientFloorDocTest(unittest.TestCase):
    def test_flow_and_data_model_state_ambient_floor_landing_point(self):
        flow = (ROOT / "references" / "自然光流程.md").read_text(encoding="utf-8-sig")
        data = (ROOT / "references" / "data-model.md").read_text(encoding="utf-8-sig")
        self.assertIn(FLOOR_SENTENCE, flow, "自然光流程.md 缺 ambientFloor / skyIntensity 同单位落点口径")
        self.assertIn(FLOOR_SENTENCE, data, "data-model.md §3.22 缺 ambientFloor / skyIntensity 同单位落点口径")
        self.assertIn("max(skyIntensity, ambientFloor)", flow)
        self.assertIn("max(skyIntensity, ambientFloor)", data)


if __name__ == "__main__":
    unittest.main()

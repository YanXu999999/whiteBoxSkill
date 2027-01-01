#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P0-2：标尺一条命令备齐（规格 → 中文贴图文字 → 配置 → 带渲染参数的引擎命令）。

不连 UE：引擎命令那一层用假 subprocess 验证参数；贴图渲染默认用假的 render 模块，
真 Pillow + 系统中文字体在就绪时另跑一条真渲染测试（CI 缺依赖会自动跳过）。
"""
from __future__ import annotations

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
import ruler_spec  # noqa: E402

METRICS = {
    "capsuleRadius": 42.0, "capsuleHalfHeight": 96.0, "walkSpeed": 600.0, "runSpeed": 900.0,
    "jumpZ": 420.0, "gravity": -1960.0, "apexHangTime": 0.2, "maxStep": 45.0,
    "maxSlopeDeg": 44.0, "cameraArm": 300.0,
}
FONT = Path("C:/Windows/Fonts/simhei.ttf")


def _fake_render_module(calls=None, code=0):
    module = types.ModuleType("render_ruler_labels")

    def main(argv):
        if calls is not None:
            calls.append(list(argv))
        if code:
            return code
        args = {}
        for index, part in enumerate(argv):
            if part in ("--spec", "--out-dir"):
                args[part] = argv[index + 1]
        spec = json.loads(Path(args["--spec"]).read_text(encoding="utf-8"))
        out = Path(args["--out-dir"])
        out.mkdir(parents=True, exist_ok=True)
        manifest = []
        for label in spec.get("labels") or []:
            path = out / ("%s.png" % label["id"])
            path.write_bytes(b"\x89PNG\r\n\x1a\n")
            manifest.append({"id": label["id"], "path": path.as_posix(), "w": 100, "h": 100})
        (out / "manifest.json").write_text(
            json.dumps({"px": 128, "font": "fake", "manifest": manifest}, ensure_ascii=False),
            encoding="utf-8")
        return 0

    module.main = main
    return module


class PipelineFixture(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="lw-pipeline-")
        self.tmp = Path(self._tmp.name)
        self.project = self.tmp / "projectB"
        (self.project / "BuildWhiteboxTool").mkdir(parents=True)
        (self.project / "design").mkdir()
        (self.project / "projectB.uproject").write_text("{}", encoding="utf-8")
        editor = self.tmp / "UE_5.9" / "Engine" / "Binaries" / "Win64" / "UnrealEditor-Cmd.exe"
        editor.parent.mkdir(parents=True)
        editor.write_bytes(b"")
        self.editor = editor
        config = {
            "projectDir": self.project.as_posix(),
            "engineRoot": (self.tmp / "UE_5.9").as_posix(),
            "levelJson": "BuildWhiteboxTool/levelBoot_Level.json",
            "levelPath": "/Game/Whitebox/L_WB_levelBoot",
            "rulerLevelPath": "/Game/Whitebox/标尺",
            "rulerSpec": "BuildWhiteboxTool/标尺/标尺_Ruler.json",
            "rulerTextMode": "textrender",
        }
        self.config_path = self.project / "BuildWhiteboxTool" / "level-whitebox.config.json"
        self.config_path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
        (self.project / "BuildWhiteboxTool" / "cdo-metrics.json").write_text(
            json.dumps({"schema": "level-whitebox/metrics/1", "metrics": METRICS}, ensure_ascii=False),
            encoding="utf-8")

    def tearDown(self):
        self._tmp.cleanup()

    def _run(self, argv, render=None):
        import io
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, {"render_ruler_labels": render or _fake_render_module()}):
            with redirect_stdout(out), redirect_stderr(err):
                code = ruler_pipeline.main(argv)
        return code, out.getvalue(), err.getvalue()

    def _spec(self):
        return json.loads((self.project / "BuildWhiteboxTool" / "标尺" / "标尺_Ruler.json").read_text(
            encoding="utf-8"))


class PrepareTest(PipelineFixture):
    def test_prepare_makes_spec_text_and_texture_config(self):
        stale = self.project / "BuildWhiteboxTool" / "标尺" / "text" / "old.png"
        stale.parent.mkdir(parents=True)
        stale.write_bytes(b"old")
        result = ruler_pipeline.prepare(self.project)
        spec = self._spec()
        self.assertEqual("exhibits", spec["layout"]["mode"])
        self.assertEqual(42, len(spec["shapes"]))
        self.assertEqual(12, len(spec["labels"]))
        text_dir = Path(result["textDir"])
        self.assertEqual(12, len(list(text_dir.glob("*.png"))))
        self.assertFalse(stale.exists(), "旧贴图应被清掉，避免数量对不上")
        manifest = json.loads((text_dir / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(12, len(manifest["manifest"]))
        self.assertTrue(Path(result["markdown"]).exists())
        md = Path(result["markdown"]).read_text(encoding="utf-8")
        self.assertIn("未实测", md)
        config = json.loads(self.config_path.read_text(encoding="utf-8"))
        self.assertEqual("texture", config["rulerTextMode"])
        self.assertEqual("BuildWhiteboxTool/标尺/标尺_Ruler.json", config["rulerSpec"])
        command = ruler_pipeline._quote(result["commands"]["generate"])
        self.assertIn("-AllowCommandletRendering", command)
        self.assertIn("gen_ruler_level.py", command)
        self.assertIn("-run=pythonscript", command)

    def test_prepare_with_from_spec_inherits_measured_calibration(self):
        old = self.tmp / "old_spec.json"
        code = ruler_spec.main(["--metrics-json",
                                str(self.project / "BuildWhiteboxTool" / "cdo-metrics.json"),
                                "--out", str(old), "--quiet",
                                "--door-width-scale", "1.8", "--door-height-scale", "1.5",
                                "--blocked-height-cm", "120"])
        self.assertEqual(0, code)
        result = ruler_pipeline.prepare(self.project, from_spec=str(old))
        values = self._spec()["values"]
        self.assertEqual(187.2, values["door"]["widthCm"])
        self.assertEqual(303.0, values["door"]["heightCm"])
        self.assertEqual(120.0, values["blockedStep"]["heightCm"])
        self.assertEqual(636.7, values["maxJumpDistance"]["gapCm"])
        self.assertEqual([], self._spec()["checks"])
        self.assertTrue(Path(result["spec"]).exists())

    def test_prepare_does_not_calibrate_by_default(self):
        ruler_pipeline.prepare(self.project)
        values = self._spec()["values"]
        self.assertEqual(104.0, values["door"]["widthCm"])
        self.assertEqual(105.0, values["blockedStep"]["heightCm"])
        self.assertNotIn("calibration", self._spec()["layout"])

    def test_missing_metrics_is_a_plain_error(self):
        (self.project / "BuildWhiteboxTool" / "cdo-metrics.json").unlink()
        code, out, err = self._run(["--project-dir", str(self.project)])
        self.assertEqual(2, code)
        self.assertIn("3C 数值", err)
        self.assertNotIn("Traceback", err)

    def test_render_failure_says_which_step(self):
        code, out, err = self._run(["--project-dir", str(self.project)],
                                   render=_fake_render_module(code=2))
        self.assertEqual(1, code)
        self.assertIn("贴图文字", err)
        self.assertIn("字体", err)


class RunTest(PipelineFixture):
    def test_run_executes_generate_then_check_with_render_flag(self):
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append(list(cmd))
            return types.SimpleNamespace(returncode=0)

        with mock.patch.object(ruler_pipeline.subprocess, "run", side_effect=fake_run):
            code, out, err = self._run(["--project-dir", str(self.project), "--run"])
        self.assertEqual(0, code, err)
        self.assertEqual(2, len(calls))
        self.assertIn("-AllowCommandletRendering", calls[0])
        self.assertTrue(any("gen_ruler_level.py" in part for part in calls[0]))
        self.assertTrue(any("ruler_check.py" in part for part in calls[1]))
        self.assertIn("-unattended", calls[0])

    def test_run_failure_is_reported_and_exit_nonzero(self):
        def fake_run(cmd, **kwargs):
            return types.SimpleNamespace(returncode=3)

        with mock.patch.object(ruler_pipeline.subprocess, "run", side_effect=fake_run):
            code, out, err = self._run(["--project-dir", str(self.project), "--run"])
        self.assertEqual(1, code)
        self.assertIn("引擎返回 3", err)
        self.assertIn("报告", err)

    def test_skip_check_runs_only_generate(self):
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append(list(cmd))
            return types.SimpleNamespace(returncode=0)

        with mock.patch.object(ruler_pipeline.subprocess, "run", side_effect=fake_run):
            code, out, err = self._run(["--project-dir", str(self.project), "--run", "--skip-check"])
        self.assertEqual(0, code)
        self.assertEqual(1, len(calls))


@unittest.skipUnless(FONT.exists(), "本机没有 C:/Windows/Fonts/simhei.ttf")
class RealRenderTest(PipelineFixture):
    def test_real_render_writes_twelve_chinese_pngs(self):
        try:
            import PIL  # noqa: F401
        except ImportError:
            self.skipTest("本机没有 Pillow")
        result = ruler_pipeline.prepare(self.project, font=str(FONT))
        text_dir = Path(result["textDir"])
        pngs = sorted(text_dir.glob("*.png"))
        self.assertEqual(12, len(pngs))
        manifest = json.loads((text_dir / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(12, len(manifest["manifest"]))
        self.assertGreater(pngs[0].stat().st_size, 100)


if __name__ == "__main__":
    unittest.main()

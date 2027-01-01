#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P0-1 新工程一键就绪：env_check 误报修复 / 配置不覆盖 / Blockout 版本 / 新工程脚本。"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import env_check  # noqa: E402
import new_project  # noqa: E402


class NewProjectHelpersTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="lw-boot-test-")
        self.tmp = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def _engine(self, build_id="100"):
        root = self.tmp / "UE_5.9"
        (root / "Engine" / "Build").mkdir(parents=True)
        (root / "Engine" / "Build" / "Build.version").write_text(json.dumps(
            {"MajorVersion": 5, "MinorVersion": 9, "PatchVersion": 0, "Changelist": int(build_id)}),
            encoding="utf-8")
        return root

    def _plugin(self, root, name="BlockoutTools", build_id="100"):
        p = root
        (p / "Binaries" / "Win64").mkdir(parents=True, exist_ok=True)
        (p / "Binaries" / "Win64" / "UnrealEditor.modules").write_text(
            json.dumps({"BuildId": str(build_id), "Modules": {}}), encoding="utf-8")
        (p / "Content").mkdir(exist_ok=True)
        return p

    def test_find_engine_python_ue59_layout(self):
        root = self._engine()
        py = root / "Engine" / "Binaries" / "ThirdParty" / "Python3" / "3.13" / "Win64" / "python.exe"
        py.parent.mkdir(parents=True)
        py.write_bytes(b"")
        self.assertEqual(env_check.find_engine_python(root), py)

    def test_engine_changelist_and_plugin_build_id(self):
        root = self._engine("61469031")
        self.assertEqual(env_check.read_engine_changelist(root), "61469031")
        p = self._plugin(self.tmp / "BlockoutTools", build_id="61469031")
        self.assertEqual(env_check.plugin_build_id(p), "61469031")

    def test_build_config_level_id_and_no_obsolete_fields(self):
        cfg = env_check.build_config(self.tmp, None, "5.9", level_id="levelBoot")
        self.assertEqual(cfg["levelJson"], "BuildWhiteboxTool/levelBoot_Level.json")
        self.assertEqual(cfg["levelPath"], "/Game/Whitebox/L_WB_levelBoot")
        for key in ("mechanismLevelPath", "mechanismProject", "mechanismRoot"):
            self.assertNotIn(key, cfg)

    def test_merge_config_keeps_existing_level_paths_without_level_id(self):
        p = self.tmp / "cfg.json"
        p.write_text(json.dumps({"levelJson": "BuildWhiteboxTool/levelA_Level.json",
                                 "levelPath": "/Game/Whitebox/L_WB_levelA"}), encoding="utf-8")
        fresh = env_check.build_config(self.tmp, None, "5.9")
        merged = env_check.merge_config(p, fresh, keep_existing=("levelJson", "levelPath"))
        self.assertEqual(merged["levelJson"], "BuildWhiteboxTool/levelA_Level.json")
        self.assertEqual(merged["levelPath"], "/Game/Whitebox/L_WB_levelA")

    def test_pick_blockout_source_uses_matching_sibling_copy(self):
        engine = self._engine("61469031")
        market = engine / "Engine" / "Plugins" / "Marketplace"
        self._plugin(market / "BlockoutTools", build_id="60738873")
        other = self.tmp / "otherProject" / "Plugins" / "BlockoutTools"
        self._plugin(other, build_id="61469031")
        proj = self.tmp / "newProject"
        picked = new_project.pick_blockout_source(engine, proj)
        self.assertEqual(picked.resolve(), other.resolve())

    def test_uproject_payload_enables_required_plugins(self):
        data = new_project.project_file_payload("5.9")
        names = {p["Name"] for p in data["Plugins"]}
        self.assertTrue({"BlockoutToolsPlugin", "PythonScriptPlugin", "ModelingToolsEditorMode"} <= names)
        self.assertEqual(data["EngineAssociation"], "5.9")

    def test_new_project_config_defaults_to_texture_ruler_text(self):
        """P0-2：新工程的中文地面文字默认走贴图文字，不用用户另改配置。"""
        cfg = env_check.build_config(self.tmp, None, "5.9", level_id="levelBoot")
        self.assertEqual("texture", cfg["rulerTextMode"])
        self.assertEqual("BuildWhiteboxTool/标尺/标尺_Ruler.json", cfg["rulerSpec"])
        self.assertEqual("/Game/Whitebox/标尺", cfg["rulerLevelPath"])

    def test_old_config_without_texture_mode_is_not_changed_by_env_check(self):
        """旧工程已有的 textrender 选择保持不变：新默认只在新建 / 显式带 --level-id 时生效。"""
        p = self.tmp / "cfg.json"
        p.write_text(json.dumps({"levelJson": "BuildWhiteboxTool/levelA_Level.json",
                                 "levelPath": "/Game/Whitebox/L_WB_levelA",
                                 "rulerTextMode": "textrender"}), encoding="utf-8")
        fresh = env_check.build_config(self.tmp, None, "5.9")
        merged = env_check.merge_config(p, fresh, keep_existing=("levelJson", "levelPath"))
        self.assertEqual("textrender", merged["rulerTextMode"])
        old = self.tmp / "cfg_old.json"
        old.write_text(json.dumps({"levelJson": "BuildWhiteboxTool/levelA_Level.json"}), encoding="utf-8")
        merged_old = env_check.merge_config(old, fresh, keep_existing=("levelJson", "levelPath"))
        self.assertNotIn("rulerTextMode", merged_old)


if __name__ == "__main__":
    unittest.main()

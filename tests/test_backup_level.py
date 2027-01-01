#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""backup_level 的单元测试：用假 unreal 模块跑，不启动 UE。"""

from __future__ import annotations

import importlib
import json
import os
import shutil
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))


class FakeAssetLibrary:
    existing: set[str] = set()
    duplicated: list[tuple[str, str]] = []
    made_dirs: list[str] = []

    @classmethod
    def reset(cls, existing=None):
        cls.existing = set(existing or [])
        cls.duplicated = []
        cls.made_dirs = []

    @classmethod
    def does_asset_exist(cls, path):
        return path in cls.existing

    @classmethod
    def duplicate_asset(cls, source, target):
        if source not in cls.existing or cls.fail_duplicate:
            return False
        cls.duplicated.append((source, target))
        cls.existing.add(target)
        return True

    @classmethod
    def does_directory_exist(cls, path):
        return True

    @classmethod
    def make_directory(cls, path):
        cls.made_dirs.append(path)
        return True

    fail_duplicate = False


PROJECT_DIR = {"path": ""}


def make_fake_unreal():
    module = types.ModuleType("unreal")
    module.Paths = types.SimpleNamespace(project_dir=lambda: PROJECT_DIR["path"])
    module.EditorAssetLibrary = FakeAssetLibrary
    module.log = lambda message: None
    module.log_warning = lambda message: None
    module.log_error = lambda message: None
    return module


def load_backup_module():
    sys.modules["unreal"] = make_fake_unreal()
    if "backup_level" in sys.modules:
        del sys.modules["backup_level"]
    return importlib.import_module("backup_level")


class BackupLevelTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="lw-backup-")
        PROJECT_DIR["path"] = self.tmp.replace("\\", "/") + "/"
        os.makedirs(os.path.join(self.tmp, "BuildWhiteboxTool"), exist_ok=True)
        self.config_path = os.path.join(self.tmp, "BuildWhiteboxTool", "level-whitebox.config.json")
        with open(self.config_path, "w", encoding="utf-8") as handle:
            json.dump({
                "configVersion": 1,
                "levelPath": "/Game/Whitebox/L_WB_L01",
                "backupRoot": "/Game/Whitebox/_Backup",
                "levelJson": "BuildWhiteboxTool/L01_Level.json",
            }, handle)
        os.environ["LW_CONFIG"] = self.config_path
        FakeAssetLibrary.reset(["/Game/Whitebox/L_WB_L01"])
        FakeAssetLibrary.fail_duplicate = False
        self.mod = load_backup_module()

    def tearDown(self):
        os.environ.pop("LW_CONFIG", None)
        PROJECT_DIR["path"] = ""
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_asset_name_and_backup_path(self):
        self.assertEqual("L_WB_L01", self.mod.asset_name("/Game/Whitebox/L_WB_L01/"))
        self.assertEqual(
            "/Game/Whitebox/_Backup/L_WB_L01_20261129-120000",
            self.mod.backup_asset_path("/Game/Whitebox/L_WB_L01", "/Game/Whitebox/_Backup", "20261129-120000"),
        )

    def test_main_duplicates_and_records(self):
        self.mod.main()
        self.assertEqual(1, len(FakeAssetLibrary.duplicated))
        source, target = FakeAssetLibrary.duplicated[0]
        self.assertEqual("/Game/Whitebox/L_WB_L01", source)
        self.assertTrue(target.startswith("/Game/Whitebox/_Backup/L_WB_L01_"))

        record = Path(self.tmp) / "BuildWhiteboxTool" / "backup" / "_备份记录.json"
        self.assertTrue(record.exists())
        rows = json.loads(record.read_text(encoding="utf-8"))
        self.assertEqual(1, len(rows))
        self.assertEqual("/Game/Whitebox/L_WB_L01", rows[0]["levelPath"])
        self.assertEqual(target, rows[0]["backupPath"])
        self.assertTrue(rows[0]["ok"])
        self.assertIn("at", rows[0])

    def test_missing_level_raises_and_writes_nothing(self):
        FakeAssetLibrary.existing = set()
        with self.assertRaises(RuntimeError):
            self.mod.main()
        record = Path(self.tmp) / "BuildWhiteboxTool" / "backup" / "_备份记录.json"
        self.assertFalse(record.exists())

    def test_failed_duplicate_raises(self):
        FakeAssetLibrary.fail_duplicate = True
        with self.assertRaises(RuntimeError):
            self.mod.main()
        record = Path(self.tmp) / "BuildWhiteboxTool" / "backup" / "_备份记录.json"
        self.assertFalse(record.exists())

    def test_append_record_keeps_history(self):
        path = str(Path(self.tmp) / "rec.json")
        self.mod.append_record(path, {"a": 1})
        self.mod.append_record(path, {"a": 2})
        rows = json.loads(Path(path).read_text(encoding="utf-8"))
        self.assertEqual([{"a": 1}, {"a": 2}], rows)


if __name__ == "__main__":
    unittest.main()

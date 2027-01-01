# -*- coding: utf-8 -*-
"""分发契约：整体 GPL 许可、随带的 Sculta 引擎与对应源码同进同退。"""

from __future__ import annotations

import hashlib
import json
import tarfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VENDOR = ROOT / "vendor" / "sculta" / "0.4.7"

SCULTA_EXE_SHA256 = "9cba7fc88b806b938131be514e0370b28c3f49d01be3ac9f7ffba17a9acfed4f"
SOURCE_SHA256 = "8b3203c224b78244b2f187aadd5a64976e1b52c4aa4d6d46992a47549f78a6d3"
UPSTREAM_LICENSE_SHA256 = "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986"


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8-sig")


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class DistributionLicenseTest(unittest.TestCase):
    def test_repo_license_is_gpl3_or_later(self):
        license_text = _read(ROOT / "LICENSE")
        self.assertIn("GNU GENERAL PUBLIC LICENSE", license_text)
        self.assertIn("Version 3, 29 June 2007", license_text)
        self.assertNotIn("MIT License", license_text)

        readme = _read(ROOT / "README.md")
        section = readme.split("## 许可", 1)[1]
        self.assertIn("GPL-3.0-or-later", section)
        self.assertIn("vendor/sculta/0.4.7", section)
        self.assertNotIn("MIT。Blockout Tools", readme)

    def test_vendored_sculta_binary_and_source_are_pinned(self):
        exe = VENDOR / "sculta.exe"
        source = VENDOR / "sculta-0.4.7-source.tar.gz"
        lic = VENDOR / "LICENSE"
        for path in (exe, source, lic, VENDOR / "README.md"):
            self.assertTrue(path.is_file(), str(path))

        self.assertEqual(_sha256(exe), SCULTA_EXE_SHA256)
        self.assertEqual(_sha256(source), SOURCE_SHA256)
        self.assertEqual(_sha256(lic), UPSTREAM_LICENSE_SHA256)
        self.assertEqual(_sha256(ROOT / "LICENSE"), UPSTREAM_LICENSE_SHA256)

    def test_source_archive_carries_license_and_build_manifest(self):
        with tarfile.open(VENDOR / "sculta-0.4.7-source.tar.gz", "r:gz") as archive:
            names = set(archive.getnames())
        prefix = "sculta-0.4.7/"
        self.assertIn(prefix + "Cargo.toml", names)
        self.assertIn(prefix + "Cargo.lock", names)
        self.assertIn(prefix + "LICENSE", names)
        self.assertIn(prefix + "README.md", names)

    def test_vendor_sculta_readme_points_to_bundled_engine_with_fallback(self):
        # 机关模型库已随机关标记移除；随包的 Sculta 仍按原许可留存，版本与校验值只在 vendor 说明里锁。
        vendor_readme = _read(VENDOR / "README.md")
        self.assertIn("wrong-nebula/sculta", vendor_readme)
        self.assertIn("GPL-3.0-or-later", vendor_readme)
        self.assertIn(SCULTA_EXE_SHA256, vendor_readme)
        self.assertIn(SOURCE_SHA256, vendor_readme)
        self.assertIn("codeload.github.com/wrong-nebula/sculta", vendor_readme)

    def test_workbench_manifest_declares_same_license(self):
        package = json.loads(_read(ROOT / "workbench" / "package.json"))
        self.assertEqual(package.get("license"), "GPL-3.0-or-later")


if __name__ == "__main__":
    unittest.main()

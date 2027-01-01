#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""内置机关（2026-12-31）：5 个机关的定义随仓库走；新建关卡自动登记需求卡 + 内置副本 (BI01–BI05)。"""
import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scripts import prototype_library as pl
from scripts import new_level

BUILTIN_IDS = ["mech.door01", "mech.movingplatform01", "mech.stepelevator01", "mech.climb01", "mech.teleport01"]
BUILTIN_NAMES = ["机关_门01", "机关_移动平台01", "机关_踏步电梯01", "机关_攀爬01", "机关_传送点01"]
REQUIRED_FIELDS = ("id", "version", "name", "kind", "status", "step", "note", "doc", "testLevel",
                   "measurements", "parts", "model", "actorClass", "states", "defaultState", "paramSpecs")
DESIGN_TEXT = ("areaId", "purpose", "discover", "trigger", "feedback", "failure", "acceptance")


def issue_codes(issues):
    return [str(x).split(" ")[0] for x in issues]


class BuiltinCatalogTest(unittest.TestCase):
    def test_builtin_catalog_has_five_complete_mechanics_with_local_files(self):
        root = pl.builtin_library_dir()
        self.assertIsNotNone(root, "skill 仓库里必须有 builtin-prototypes/原型清单.json")
        data = pl.load_library(root)
        entries = [e for e in data["entries"] if e.get("status") == "approved"]
        self.assertEqual([e["id"] for e in entries], BUILTIN_IDS)
        self.assertEqual([e["name"] for e in entries], BUILTIN_NAMES)
        for e in entries:
            for key in REQUIRED_FIELDS:
                self.assertIn(key, e, f'{e["id"]} 缺 {key}')
            self.assertEqual(e["kind"], "basic")
            self.assertEqual(int(e["version"]), 1)
            self.assertTrue(str(e["actorClass"]).startswith("/Game/"), e["actorClass"])
            self.assertTrue(str(e["note"]).strip())
            self.assertTrue(str(e["testLevel"]).strip())
            self.assertTrue(e["measurements"] and e["parts"] and e["paramSpecs"], e["id"])
            values = [s["value"] for s in e["states"]]
            self.assertIn(e["defaultState"], values, f'{e["id"]} 的 defaultState 要在 states 里')
            for spec in e["paramSpecs"]:
                self.assertTrue(str(spec["key"]).strip())
                self.assertIn("default", spec)
            # 模型与说明文档随仓库走：相对路径、文件真的在
            for rel in (e["model"]["glb"], e["doc"], e["name"] + "_方案.md"):
                self.assertFalse(Path(rel).is_absolute(), rel)
                self.assertTrue((root / rel).is_file(), f"缺文件 {rel}")
                self.assertGreater((root / rel).stat().st_size, 0)

    def test_builtin_catalog_has_no_external_absolute_paths(self):
        root = pl.builtin_library_dir()
        text = (root / pl.CATALOG_NAME).read_text(encoding="utf-8")
        self.assertNotRegex(text, r"[A-Za-z]:[\\/]", "内置清单不许引用外部绝对路径")
        for e in pl.load_library(root)["entries"]:
            self.assertNotIn("..", e["model"]["glb"])
            self.assertNotIn("..", e["doc"])

    def test_missing_builtin_library_reports_instead_of_crashing(self):
        with tempfile.TemporaryDirectory() as tmp:
            doc = new_level.new_level_doc("T01")
            with mock.patch.object(pl, "builtin_library_dir", lambda: None):
                out = pl.seed_builtin_prototypes(tmp, doc)
            self.assertFalse(out["ok"])
            self.assertIn(pl.BUILTIN_LIBRARY_DIRNAME, out["error"])
            self.assertEqual(doc["prototypes"]["needs"], [])


class NewLevelBuiltinTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.project = self.root / "projectB"
        self.project.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def _level(self, level_id="T01", **kw):
        return new_level.create_level(str(self.project), level_id, **kw)

    def _set_master(self, value):
        """把工作台的母版原型库路径设成给定值（模拟清空 / 指向不存在目录）。"""
        file = self.project / "BuildWhiteboxTool" / "原型库" / "设置.json"
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps({"libraryPath": value}, ensure_ascii=False), encoding="utf-8")

    def test_new_level_seeds_five_needs_and_builtin_copies_without_master_library(self):
        for master in ("", "D:/不存在的母版原型库", str(self.root / "nope")):
            with self.subTest(master=master):
                tag = re.sub(r"[^0-9A-Za-z]+", "_", str(master)) or "empty"
                project = self.root / ("p_" + tag)
                project.mkdir(parents=True, exist_ok=True)
                self.project = project
                if master:
                    self._set_master(master)
                out = self._level("T01", name="新关卡")
                self.assertTrue(out["created"])
                doc = pl.read_json(out["levelFile"])
                needs = doc["prototypes"]["needs"]
                self.assertEqual([n["id"] for n in needs], ["PN01", "PN02", "PN03", "PN04", "PN05"])
                self.assertEqual([n["copyId"] for n in needs], ["BI01", "BI02", "BI03", "BI04", "BI05"])
                self.assertEqual([n["name"] for n in needs], BUILTIN_NAMES)
                for n in needs:
                    self.assertEqual(n["kind"], "basic")
                    # 7 项设计内容仍是「待补」：自动登记不替用户拍板
                    for key in DESIGN_TEXT:
                        self.assertEqual(n["design"][key], "")
                    self.assertEqual(n["design"]["depends"], [])
                pdata = pl.load_project(str(project))
                self.assertEqual([c["id"] for c in pdata["copies"]], ["BI01", "BI02", "BI03", "BI04", "BI05"])
                self.assertEqual([c["source"]["id"] for c in pdata["copies"]], BUILTIN_IDS)
                for copy in pdata["copies"]:
                    directory = pl.project_copy_dir(str(project), copy["id"])
                    self.assertTrue((directory / copy["local"]["model"]["glb"]).is_file())
                    self.assertTrue((directory / "说明.md").is_file())
                    self.assertTrue(copy["local"]["actorClass"].startswith("/Game/"))
                    self.assertFalse(pl.copy_modified(str(project), copy))

    def test_builtin_copy_uses_same_structure_as_master_import(self):
        lib = self.root / "templateProject" / "BuildWhiteboxTool" / "原型库"
        pl.init_library(lib, allow_create=True)
        (lib / "model.glb").write_bytes(b"glTF-test")
        (lib / "说明.md").write_text("# 说明\n操作与实测方法。", encoding="utf-8")
        pl.register_entry(lib, proto_id="cap.demo", kind="basic", name="演示机关", test_level="L_Proto_Demo",
                          doc="说明.md", model={"glb": "model.glb"}, measurements=[{"name": "实测", "value": "3m"}],
                          parts=[{"id": "body", "name": "主体", "role": "移动"}],
                          actor_class="/Game/Test/BP_Demo.BP_Demo_C",
                          states=[{"value": "top", "label": "顶部"}], default_state="top",
                          param_specs=[{"key": "travel", "name": "行程", "unit": "m", "default": 3, "min": 1, "max": 10}])
        pl.submit_entry(lib, "cap.demo", 1)
        pl.decide_entry(lib, "cap.demo", 1, "approve")
        master_copy = pl.import_copy(lib, str(self.project), "cap.demo", 1)
        out = self._level("T01")
        pdata = pl.load_project(str(self.project))
        builtin_copy = next(c for c in pdata["copies"] if c["id"] == "BI01")
        self.assertEqual(set(builtin_copy), set(master_copy))
        self.assertEqual(set(builtin_copy["local"]), set(master_copy["local"]))
        self.assertEqual(builtin_copy["source"], {"id": "mech.door01", "version": 1})
        self.assertEqual(builtin_copy["kind"], "basic")
        self.assertFalse(pl.copy_modified(str(self.project), builtin_copy))
        self.assertEqual(out["copies"][0]["copyId"], "BI01")

    def test_builtin_ids_never_collide_with_existing_pc_copies(self):
        # 工程里先有 PC001 / PC002（别处领来的副本）
        pdata = pl.load_project(str(self.project))
        for copy_id, source in (("PC001", {"id": "mech.other01", "version": 1}),
                                ("PC002", {"id": "mech.other02", "version": 1})):
            pdata["copies"].append({"id": copy_id, "name": "已有副本", "kind": "basic", "source": source,
                                    "baseline": {}, "baselineModelSha": "", "local": {}, "preserved": False})
        pl.save_project(str(self.project), pdata)
        out = self._level("T01")
        self.assertEqual([r["copyId"] for r in out["copies"]], ["BI01", "BI02", "BI03", "BI04", "BI05"])
        ids = [c["id"] for c in pl.load_project(str(self.project))["copies"]]
        self.assertEqual(ids[:2], ["PC001", "PC002"], "已有 PC00x 副本不能被改名 / 覆盖")
        self.assertEqual(ids[2:], ["BI01", "BI02", "BI03", "BI04", "BI05"])

    def test_existing_copy_of_same_prototype_is_reused_and_bi_prefix_skips_used_ids(self):
        pdata = pl.load_project(str(self.project))
        pdata["copies"].append({"id": "PC001", "name": "机关_门01", "kind": "basic",
                                "source": {"id": "mech.door01", "version": 1},
                                "baseline": {}, "baselineModelSha": "", "local": {}, "preserved": False})
        pdata["copies"].append({"id": "BI01", "name": "别的机关", "kind": "basic",
                                "source": {"id": "mech.other01", "version": 1},
                                "baseline": {}, "baselineModelSha": "", "local": {}, "preserved": False})
        pl.save_project(str(self.project), pdata)
        out = self._level("T01")
        by_entry = {r["entryId"]: r["copyId"] for r in out["copies"]}
        self.assertEqual(by_entry["mech.door01"], "PC001", "同来源副本沿用，不重复领")
        self.assertFalse(next(r for r in out["copies"] if r["entryId"] == "mech.door01")["created"])
        self.assertEqual(sorted(by_entry[k] for k in BUILTIN_IDS[1:]), ["BI02", "BI03", "BI04", "BI05"])
        self.assertNotIn("BI01", by_entry.values(), "BI01 已被别的副本占了，不许撞号")

    def test_new_level_is_idempotent_and_keeps_hand_written_level_data(self):
        first = self._level("T01", name="新关卡")
        second = self._level("T01", name="改个名")
        self.assertFalse(second["created"])
        self.assertEqual([r["copyId"] for r in second["copies"]], ["BI01", "BI02", "BI03", "BI04", "BI05"])
        self.assertTrue(all(not r["created"] for r in second["needs"]))
        doc = pl.read_json(second["levelFile"])
        self.assertEqual(doc["meta"]["name"], "新关卡", "已存在的关卡文件不能被覆盖")
        self.assertEqual(len(doc["prototypes"]["needs"]), 5)
        self.assertEqual(len(pl.load_project(str(self.project))["copies"]), 5)

        # 已有手写关卡（带一张自己绑了别的副本的卡）：只补缺的内置机关卡
        other = self.root / "projectC"
        (other / "BuildWhiteboxTool").mkdir(parents=True)
        level_file = other / "BuildWhiteboxTool" / "T02_Level.json"
        pl.write_json(level_file, {
            "schema": "level-whitebox/1", "meta": {"levelId": "T02", "name": "手写关卡", "version": 3},
            "areas": [{"id": "A1", "name": "门厅", "aabb": [0, 0, 0, 10, 10, 3]}],
            "prototypes": {"needs": [{"id": "PN01", "kind": "basic", "name": "我的升降台", "copyId": "PC001",
                                      "note": "", "design": {k: "" for k in DESIGN_TEXT} | {"depends": []}}],
                           "placements": []},
        })
        pdata = pl.load_project(str(other))
        pdata["copies"].append({"id": "PC001", "name": "我的升降台", "kind": "basic",
                                "source": {"id": "mech.mine", "version": 1},
                                "baseline": {}, "baselineModelSha": "", "local": {}, "preserved": False})
        pl.save_project(str(other), pdata)
        out = new_level.create_level(str(other), "T02")
        doc = pl.read_json(str(level_file))
        self.assertEqual(doc["meta"], {"levelId": "T02", "name": "手写关卡", "version": 3})
        self.assertEqual(doc["areas"][0]["id"], "A1")
        needs = doc["prototypes"]["needs"]
        self.assertEqual(needs[0]["id"], "PN01")
        self.assertEqual(needs[0]["name"], "我的升降台")
        self.assertEqual([n["id"] for n in needs[1:]], ["PN02", "PN03", "PN04", "PN05", "PN06"])
        self.assertEqual([n["copyId"] for n in needs[1:]], ["BI01", "BI02", "BI03", "BI04", "BI05"])
        self.assertEqual([r["needId"] for r in out["needs"]], ["PN02", "PN03", "PN04", "PN05", "PN06"])

    def test_builtin_links_pass_check_level_and_build_package_actor_class(self):
        import build_package
        out = self._level("T01")
        doc = pl.read_json(out["levelFile"])
        pdata = pl.load_project(str(self.project))
        copies = {c["id"]: c for c in pdata["copies"]}
        for n in doc["prototypes"]["needs"]:
            local = copies[n["copyId"]]["local"]
            doc["prototypes"]["placements"].append({
                "id": "PP" + n["id"][2:], "copyId": n["copyId"], "needId": n["id"], "partId": "",
                "pos": [1, 2, 0], "yaw": 0, "note": "",
                "initialState": local["defaultState"],
                "params": {s["key"]: s["default"] for s in local["paramSpecs"]},
                "controls": [], "tested": False,
            })
        pl.write_json(out["levelFile"], doc)
        issues = pl.validate_level_links(doc, pdata)
        # 只有「设计卡 7 项待补」这一条既有软提示（自动登记不替用户写设计）；不许出现副本/引擎类/参数/状态类错误
        self.assertEqual(set(issue_codes(issues)), {"MECHANISM_DESIGN_INCOMPLETE"}, issues)
        rows = build_package.mechanisms(doc, str(self.project))
        self.assertEqual([r["id"] for r in rows], ["PP01", "PP02", "PP03", "PP04", "PP05"])
        self.assertEqual([r["copyId"] for r in rows], ["BI01", "BI02", "BI03", "BI04", "BI05"])
        self.assertEqual([r["initialState"] for r in rows], ["closed", "start", "bottom", "ready", "ready"])
        for row in rows:
            self.assertTrue(row["actorClass"], row)
            self.assertIn("/Game/Whitebox/PrototypeLibrary/", row["actorClass"])
        payload = build_package.build(doc, project_dir=str(self.project))
        self.assertEqual(len(payload["mechanisms"]), 5)

    def test_new_level_includes_full_metrics_matching_3c_table(self):
        expected = {
            "capsuleRadius": 42, "capsuleHalfHeight": 96, "walkSpeed": 600, "runSpeed": 900,
            "jumpZ": 420, "gravity": -1960, "maxStep": 45, "maxSlopeDeg": 44,
            "cameraArm": 300, "cameraOffset": [0, 0, 64],
        }
        doc = new_level.new_level_doc("T01")
        self.assertEqual(len(doc["metrics"]), 10)
        for key, value in expected.items():
            self.assertIn(key, doc["metrics"], "新关卡 metrics 缺 " + key)
            self.assertEqual(doc["metrics"][key], value)
        self.assertEqual(doc["metrics"], expected)
        # 真实关卡（L01）用的也是这张表：新关卡口径不许走偏
        fixture = pl.read_json(Path(__file__).resolve().parent / "fixtures" / "L01_Level.json")
        self.assertEqual(fixture["metrics"], expected)
        # 走一遍 create_level，落盘的关卡文件里要真有这 10 项
        out = self._level("T04")
        written = pl.read_json(out["levelFile"])
        self.assertEqual(written["metrics"], expected)
        self.assertEqual(written["schema"], "level-whitebox/1")

    def test_seed_builtin_cli_repairs_existing_level(self):
        (self.project / "BuildWhiteboxTool").mkdir(parents=True, exist_ok=True)
        level_file = self.project / "BuildWhiteboxTool" / "T03_Level.json"
        pl.write_json(level_file, {"schema": "level-whitebox/1", "meta": {"levelId": "T03"}, "areas": []})
        code = pl.main(["seed-builtin", "--project", str(self.project), "--level", str(level_file)])
        self.assertEqual(code, 0)
        doc = pl.read_json(str(level_file))
        self.assertEqual(len(doc["prototypes"]["needs"]), 5)
        self.assertEqual(len(pl.load_project(str(self.project))["copies"]), 5)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""原型工坊：母版库六步入册、工程副本、局部改版、母版新版不自动切。"""
import json
import tempfile
import unittest
from pathlib import Path

from scripts import prototype_library as pl


class PrototypeLibraryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.lib = self.root / "templateProject" / "BuildWhiteboxTool" / "原型库"
        self.project = self.root / "projectB"
        self.project.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def _asset(self, name="model.glb", body=b"glTF-test"):
        self.lib.mkdir(parents=True, exist_ok=True)
        (self.lib / name).write_bytes(body)
        (self.lib / "说明.md").write_text("# 说明\n操作、规则、参数与实测方法。", encoding="utf-8")

    def _approved(self, proto_id="cap.demo", kind="ability", version=1, **kw):
        fields = dict(
            note="测试原型", doc="说明.md", test_level="L_Proto_Demo",
            params=[{"name": "距离", "value": "4m"}],
            actorClass="/Game/Test/BP_Demo.BP_Demo_C",
            states=[{"value": "top", "label": "顶部"}, {"value": "bottom", "label": "底部"}],
            defaultState="top",
            paramSpecs=[{"key": "travel", "name": "行程", "unit": "m", "default": 3, "min": 1, "max": 10}],
            measurements=[{"name": "实测位移", "value": "4.0m"}],
            parts=[{"id": "body", "name": "主体", "role": "位移"}],
            model={"glb": "model.glb"},
        )
        fields.update(kw)
        for camel, snake in (("actorClass", "actor_class"), ("paramSpecs", "param_specs"), ("defaultState", "default_state")):
            if camel in fields:
                fields[snake] = fields.pop(camel)
        e = pl.register_entry(self.lib, proto_id=proto_id, kind=kind, name="演示原型",
                              version=version, **fields)
        pl.submit_entry(self.lib, proto_id, version)
        return pl.decide_entry(self.lib, proto_id, version, "approve")

    def test_create_requires_explicit_confirmation(self):
        with self.assertRaises(pl.ProtoError):
            pl.init_library(self.lib)
        self.assertFalse((self.lib / "原型清单.json").exists())
        data = pl.init_library(self.lib, allow_create=True)
        self.assertEqual(data["schema"], pl.LIBRARY_SCHEMA)
        self.assertTrue((self.lib / "原型清单.json").is_file())

    def test_six_step_status_and_approval_gate(self):
        pl.init_library(self.lib, allow_create=True)
        self._asset()
        e = pl.register_entry(self.lib, proto_id="cap.demo", kind="ability", name="演示",
                              test_level="L_Proto_Demo", doc="说明.md", model={"glb": "model.glb"},
                              measurements=[{"name": "实测", "value": "4m"}])
        self.assertEqual(e["status"], "draft")
        with self.assertRaises(pl.ProtoError):
            pl.decide_entry(self.lib, "cap.demo", 1, "approve")
        pl.submit_entry(self.lib, "cap.demo", 1)
        got = pl.decide_entry(self.lib, "cap.demo", 1, "approve")
        self.assertEqual(got["status"], "approved")
        self.assertEqual(got["approvedBy"], "user")
        self.assertTrue(got["approvedAt"])
        with self.assertRaises(pl.ProtoError):
            pl.decide_entry(self.lib, "cap.demo", 1, "approve")

    def test_approval_requires_measurements_doc_model_and_parts_for_gameplay(self):
        pl.init_library(self.lib, allow_create=True)
        self._asset()
        pl.register_entry(self.lib, proto_id="mech.bad", kind="gameplay", name="缺部件",
                          test_level="L_Proto_Demo", doc="说明.md", model={"glb": "model.glb"},
                          measurements=[{"name": "周期", "value": "3s"}], parts=[])
        pl.submit_entry(self.lib, "mech.bad", 1)
        with self.assertRaises(pl.ProtoError) as cm:
            pl.decide_entry(self.lib, "mech.bad", 1, "approve")
        self.assertIn("玩法机关必须", str(cm.exception))
        # 退回后不能入册；保持原草稿不被误改
        got = pl.decide_entry(self.lib, "mech.bad", 1, "rework", reason="需要拆分部件")
        self.assertEqual(got["status"], "rework")
        self.assertEqual(got["reworkReason"], "需要拆分部件")

    def test_only_approved_can_be_imported_and_copies_are_independent(self):
        pl.init_library(self.lib, allow_create=True)
        self._asset()
        pl.register_entry(self.lib, proto_id="mech.wip", kind="basic", name="未通过",
                          test_level="L_Proto_Demo", doc="说明.md", model={"glb": "model.glb"},
                          measurements=[{"name": "行程", "value": "5m"}])
        with self.assertRaises(pl.ProtoError):
            pl.import_copy(self.lib, self.project, "mech.wip", 1)
        entry = self._approved("mech.basic", kind="basic")
        copy = pl.import_copy(self.lib, self.project, "mech.basic", 1)
        self.assertEqual(copy["source"], {"id": "mech.basic", "version": 1})
        self.assertFalse(pl.copy_modified(self.project, copy))
        # 本工程副本可随意改；母版不动
        copy["local"]["note"] = "按本工程修改了说明"
        copy["local"]["params"].append({"name": "本工程额外参数", "value": "x"})
        pl.save_project(self.project, {"schema": pl.PROJECT_SCHEMA, "copies": [copy]})
        self.assertTrue(pl.copy_modified(self.project, copy))
        self.assertEqual(entry["note"], "测试原型")
        master = next(e for e in pl.load_library(self.lib)["entries"] if e["id"] == "mech.basic")
        self.assertEqual(master["note"], "测试原型")
        # 同一母版再领一次是新副本，仍不受前一份本地改动影响
        second = pl.import_copy(self.lib, self.project, "mech.basic", 1, copy_id="PC999")
        self.assertFalse(pl.copy_modified(self.project, second))
        self.assertEqual(second["local"]["note"], "测试原型")

    def test_update_only_hints_until_user_switches_and_local_change_is_never_silently_lost(self):
        pl.init_library(self.lib, allow_create=True)
        self._asset()
        self._approved("cap.demo", kind="ability", version=1)
        copy = pl.import_copy(self.lib, self.project, "cap.demo", 1)
        copy["local"]["note"] = "本工程局部改版"
        pl.save_project(self.project, {"schema": pl.PROJECT_SCHEMA, "copies": [copy]})
        # 母版开 v2 并完整再走一遍，v1 原样保留
        nv = pl.new_revision(self.lib, "cap.demo")
        self.assertEqual(nv["version"], 2)
        self.assertEqual(nv["status"], "draft")
        pl.submit_entry(self.lib, "cap.demo", 2)
        pl.decide_entry(self.lib, "cap.demo", 2, "approve")
        updates = pl.master_updates(self.lib, self.project)
        self.assertEqual(len(updates), 1)
        self.assertEqual(updates[0]["toVersion"], 2)
        self.assertTrue(updates[0]["modified"])
        # 未拍板不切：旧副本保持本地改版
        before = pl.load_project(self.project)["copies"][0]
        self.assertEqual(before["source"]["version"], 1)
        self.assertEqual(before["local"]["note"], "本工程局部改版")
        # 直接切被拒并要确认；确认后可以留存改版，再换新版
        out = pl.switch_copy(self.lib, self.project, "PC001", 2)
        self.assertFalse(out["ok"])
        self.assertTrue(out.get("needConfirm"))
        switched = pl.switch_copy(self.lib, self.project, "PC001", 2, force=True, preserve=True)
        self.assertTrue(switched["ok"])
        self.assertTrue(switched["preserved"])
        pdata = pl.load_project(self.project)
        self.assertEqual(len(pdata["copies"]), 2)
        current = next(c for c in pdata["copies"] if c["id"] == "PC001")
        kept = next(c for c in pdata["copies"] if c["id"] != "PC001")
        self.assertEqual(current["source"]["version"], 2)
        self.assertFalse(pl.copy_modified(self.project, current))
        self.assertEqual(kept["local"]["note"], "本工程局部改版")
        self.assertTrue(kept["preserved"])
        self.assertFalse(any(u["copyId"] == kept["id"] for u in pl.master_updates(self.lib, self.project)))
        # 旧版文件仍完整存在
        self.assertTrue(any(e["id"] == "cap.demo" and e["version"] == 1 and e["status"] == "approved"
                            for e in pl.load_library(self.lib)["entries"]))

    def test_level_links_check_are_isolated_from_old_markers(self):
        pl.init_library(self.lib, allow_create=True)
        self._asset()
        self._approved("mech.basic", kind="basic")
        ok = pl.import_copy(self.lib, self.project, "mech.basic", 1)
        pdata = pl.load_project(self.project)
        doc = {"schema": "level-whitebox/1", "meta": {"levelId": "T01"},
               "prototypes": {"needs": [{"id": "PN01", "kind": "basic", "name": "基础机关需求", "copyId": ok["id"],
                                            "design": {"areaId": "A1", "purpose": "把玩家送上二层", "discover": "看到平台",
                                                       "trigger": "踩上去", "feedback": "升到二层", "failure": "掉到底部重来",
                                                       "depends": [], "acceptance": "按一下能升到二层"}}],
                              "placements": [{"id": "PP01", "copyId": ok["id"], "needId": "PN01", "partId": "", "pos": [1, 2, 3],
                                              "yaw": 90, "initialState": "top", "params": {"travel": 3}}]}}
        self.assertEqual(pl.validate_level_links(doc, pdata), [])
        doc["prototypes"]["placements"][0]["copyId"] = "NOPE"
        doc["prototypes"]["placements"][0]["needId"] = "NOPE"
        issues = pl.validate_level_links(doc, pdata)
        self.assertTrue(any("本工程副本不存在" in x for x in issues))
        self.assertTrue(any("需求不存在" in x for x in issues))
        self.assertEqual(pl.validate_level_links({"schema": "level-whitebox/1", "birdseye": {}}, pdata), [],
                         "没有 prototypes 的旧关卡合法且不受影响")

    def test_other_project_using_local_variant_must_be_warned_and_can_insist(self):
        pl.init_library(self.lib, allow_create=True)
        self._asset()
        self._approved("mech.basic", kind="basic")
        self.project.mkdir(exist_ok=True)
        first = pl.import_copy(self.lib, self.project, "mech.basic", 1)
        first["local"]["note"] = "甲工程局部改版"
        pl.save_project(self.project, {"schema": pl.PROJECT_SCHEMA, "copies": [first]})
        other = self.root / "projectC"
        other.mkdir()
        warn = pl.adopt_local_copy(self.project, "PC001", other)
        self.assertFalse(warn["ok"])
        self.assertEqual(warn["warning"], "modified")
        self.assertFalse(pl.project_data_path(other).exists())
        allowed = pl.adopt_local_copy(self.project, "PC001", other, accept_modified=True)
        self.assertTrue(allowed["ok"])
        copy = allowed["copy"]
        self.assertEqual(copy["local"]["note"], "甲工程局部改版")
        self.assertTrue(pl.copy_modified(other, copy), "推到别的工程仍要明确标为已改版，不能冒充母版通过版")
        self.assertEqual(copy["inheritedFrom"]["copyId"], "PC001")

    def test_cli_roundtrip_on_temp_project(self):
        self._asset()
        self.assertEqual(pl.main(["init-library", "--library", str(self.lib), "--confirm-create"]), 0)
        self.assertTrue((self.lib / "原型清单.json").is_file())
        data = self.root / "data.json"
        data.write_text(json.dumps({"testLevel": "L_Proto_Demo", "doc": "说明.md", "model": {"glb": "model.glb"}}), encoding="utf-8")
        self.assertEqual(pl.main(["register", "--library", str(self.lib), "--id", "cap.cli", "--kind", "ability", "--name", "命令登记", "--data-json", str(data)]), 0)
        patch = self.root / "patch.json"
        patch.write_text(json.dumps({"measurements": [{"name": "实测", "value": "3m"}], "status": "in_progress"}), encoding="utf-8")
        self.assertEqual(pl.main(["update", "--library", str(self.lib), "--id", "cap.cli", "--version", "1", "--data-json", str(patch)]), 0)
        e = pl.find_entry(pl.load_library(self.lib), "cap.cli", 1)
        self.assertEqual(e["status"], "in_progress")
        self.assertEqual(e["measurements"][0]["value"], "3m")
        self.assertEqual(pl.main(["list", "--library", str(self.lib)]), 0)


if __name__ == "__main__":
    unittest.main()

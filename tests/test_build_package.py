#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_package 的单元测试：确定性、图元归属、图例、CLI 落盘。"""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import terrain_rules  # noqa: E402

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


class BuildPackageTest(unittest.TestCase):
    def test_primitives_cover_all_shapes(self):
        payload = bp.build(demo())
        self.assertEqual(len(demo()["birdseye"]["shapes"]), payload["stats"]["primitives"])
        self.assertEqual(payload["schema"], bp.SCHEMA)
        self.assertEqual(payload["units"], "m")
        self.assertEqual(payload["axes"], {"forward": "X", "right": "Y", "up": "Z"})

    def test_deterministic_hash(self):
        first = bp.build(demo(), "abc", "LW_GEN_L0")
        second = bp.build(demo(), "abc", "LW_GEN_L0")
        self.assertEqual(first["packageHash"], second["packageHash"])
        self.assertEqual(json.dumps(first, sort_keys=True), json.dumps(second, sort_keys=True))

    def test_hash_changes_when_geometry_changes(self):
        doc = demo()
        doc["birdseye"]["shapes"][0]["aabb"][1] += 1
        self.assertNotEqual(bp.build(demo())["packageHash"], bp.build(doc)["packageHash"])

    def test_sorted_by_area_kind_id(self):
        items = bp.build(demo())["primitives"]
        keys = [(item["areaId"], item["kind"], item["id"]) for item in items]
        self.assertEqual(sorted(keys), keys)

    def test_every_primitive_has_area_and_center(self):
        for item in bp.build(demo())["primitives"]:
            self.assertTrue(item["areaId"], f"{item['id']} 缺 areaId")
            self.assertEqual(3, len(item["center"]))
            self.assertEqual(3, len(item["size"]))
            self.assertAlmostEqual(item["size"][0], item["aabb"][1] - item["aabb"][0], places=3)
            self.assertTrue(item["label"].startswith(item["areaId"] + "_"))

    def test_walkable_flags(self):
        items = {item["id"]: item for item in bp.build(demo())["primitives"]}
        self.assertTrue(items["S1"]["walkable"], "floor 应可走")
        self.assertFalse(items["S2"]["walkable"], "wall 不可走")
        self.assertTrue(items["S16"]["walkable"], "ramp 可走")

    def test_legend_float_color_to_hex(self):
        legend = bp.legend_map(demo())
        self.assertEqual("#dedbd3", legend["floor"])
        self.assertEqual("#737d88", legend["wall"])

    def test_tag_and_string_legend(self):
        doc = demo()
        doc["legend"]["wall"]["color"] = "#123456"
        payload = bp.build(doc, tag="LW_GEN_A2")
        wall = next(item for item in payload["primitives"] if item["kind"] == "wall")
        self.assertEqual("LW_GEN_A2", wall["tag"])
        self.assertEqual("#123456", wall["color"])

    def test_door_and_cylinder_kinds(self):
        """逐区白盒新工具物化出的 door / cylinder：进构建包、有默认色、不可走。"""
        doc = demo()
        doc["birdseye"]["shapes"].append({"id": "S90", "areaId": "A1", "kind": "door",
                                          "aabb": [2, 3.04, -1, -0.7, 0, 2.02]})
        doc["birdseye"]["shapes"].append({"id": "S91", "areaId": "A1", "kind": "cylinder",
                                          "aabb": [5, 7, 1, 3, 0, 3]})
        payload = bp.build(doc)
        items = {item["id"]: item for item in payload["primitives"]}
        self.assertEqual("door", items["S90"]["kind"])
        self.assertEqual(bp.DEFAULT_LEGEND["door"], items["S90"]["color"])
        self.assertFalse(items["S90"]["walkable"])
        self.assertEqual("cylinder", items["S91"]["kind"])
        self.assertEqual("#6b757f", items["S91"]["color"])
        self.assertFalse(items["S91"]["walkable"])

    def test_cone_ledge_porch_window_kinds(self):
        """门窗 / 窄檐 / 门廊 / 圆锥 / 立方体：进构建包、取图例兜底色、只有窄檐可走（D4）。"""
        doc = demo()
        doc["birdseye"]["shapes"].extend([
            {"id": "S92", "areaId": "A1", "kind": "cone", "aabb": [10, 12.4, 4, 6.4, 0, 2]},
            {"id": "S93", "areaId": "A1", "kind": "ledge", "aabb": [2, 4, 6, 6.8, 0.6, 0.8]},
            {"id": "S94", "areaId": "A1", "kind": "porch", "aabb": [2, 4, 5.5, 6.5, 2.2, 2.45]},
            {"id": "S95", "areaId": "A1", "kind": "window", "aabb": [3, 4.2, -1, -0.7, 0.9, 2.1]},
        ])
        items = {item["id"]: item for item in bp.build(doc)["primitives"]}
        self.assertEqual("cone", items["S92"]["kind"])
        self.assertEqual(bp.DEFAULT_LEGEND["cone"], items["S92"]["color"])
        self.assertFalse(items["S92"]["walkable"])
        self.assertEqual("ledge", items["S93"]["kind"])
        self.assertEqual(bp.DEFAULT_LEGEND["ledge"], items["S93"]["color"])
        self.assertTrue(items["S93"]["walkable"], "窄檐可走（D4）")
        self.assertEqual("porch", items["S94"]["kind"])
        self.assertEqual(bp.DEFAULT_LEGEND["porch"], items["S94"]["color"])
        self.assertFalse(items["S94"]["walkable"])
        self.assertEqual("window", items["S95"]["kind"])
        self.assertEqual("#79a8b8", items["S95"]["color"])
        self.assertFalse(items["S95"]["walkable"])

    def test_invalid_aabb_is_skipped(self):
        doc = demo()
        doc["birdseye"]["shapes"].append({"id": "S99", "areaId": "A1", "kind": "wall",
                                          "aabb": [1, 1, 0, 1, 0, 1]})
        payload = bp.build(doc)
        self.assertNotIn("S99", [item["id"] for item in payload["primitives"]])

    def test_metrics_are_meters(self):
        metrics = bp.build(demo())["metrics"]
        self.assertAlmostEqual(0.42, metrics["capsuleRadius"], places=3)
        self.assertAlmostEqual(1.92, metrics["capsuleHeight"], places=3)
        self.assertAlmostEqual(0.45, metrics["maxStep"], places=3)

    def test_cli_writes_next_to_level(self):
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "L01_Level.json"
            shutil.copyfile(DEMO, copy)
            out = Path(tmp) / "L01_构建包.json"
            code = bp.main([str(copy), "--out", str(out), "--format", "json"])
            self.assertEqual(0, code)
            self.assertTrue(out.exists())
            saved = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual("L01", saved["levelId"])
            raw = copy.read_bytes()
            self.assertEqual(hashlib.sha256(raw).hexdigest(), saved["sourceSha256"])

    def test_cli_default_output_name(self):
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "K01_Level.json"
            shutil.copyfile(ROOT / "tests" / "fixtures" / "K01_Level.json", copy)
            bp.main([str(copy)])
            expected = Path(tmp) / "K01_构建包.json"
            self.assertTrue(expected.exists(), "默认应写在 level.json 同目录")


class PlaceholderTest(unittest.TestCase):
    """三类占位（机关 / 敌人 / 场景）：从 markers 派生、确定性、颜色与尺寸对表。"""

    def test_demo_placeholders(self):
        payload = bp.build(demo())
        items = payload["placeholders"]
        # L01 里可派生的：M3 collect（scene）+ M5/M6 encounter（enemy）
        self.assertEqual(3, len(items))
        self.assertEqual({"enemy": 2, "scene": 1}, payload["stats"]["byClass"])
        self.assertEqual(3, payload["stats"]["placeholders"])
        by_id = {item["id"]: item for item in items}
        self.assertEqual({"M3", "M5", "M6"}, set(by_id))
        # 出生点 / 检查点不是三类占位
        for skip in ("M1", "M2", "M7", "M10"):
            self.assertNotIn(skip, by_id)

    def test_placeholder_fields_and_sizes(self):
        items = {item["id"]: item for item in bp.build(demo())["placeholders"]}
        enemy = items["M5"]
        self.assertEqual("enemy", enemy["class"])
        self.assertEqual("cylinder", enemy["shape"])
        # TASK-044 §6.3：敌人体积按档位默认尺寸（M5 tier=normal → 1 × 1 × 1.8）
        self.assertEqual([1.04, 1.04, 1.6], enemy["size"])
        self.assertEqual([44, 0, 0], enemy["pos"])
        self.assertEqual([44, 0, 0.8], enemy["center"], "中心 = 底面 + 半个高度")
        self.assertTrue(enemy["collide"], "collide 本轮起进 payload（§3-1）")
        self.assertEqual("A2_PH_enemy_M5", enemy["label"])
        self.assertEqual("patrol", enemy["role"])
        self.assertEqual("normal", enemy["tier"])
        scene = items["M3"]
        self.assertEqual("cone", scene["shape"])
        self.assertEqual("important", scene["tier"])
        self.assertIs(False, scene["collide"], "scene 本轮起关碰撞（§6.1）")

    def test_placeholder_colors(self):
        items = {item["id"]: item for item in bp.build(demo())["placeholders"]}
        self.assertEqual("#9aa7b8", items["M5"]["color"], "普通怪 = 灰")
        self.assertEqual("#f2c026", items["M6"]["color"], "强敌 = 黄")
        self.assertEqual("#3f8fe0", items["M3"]["color"], "重要收集 = 蓝")

    def test_placeholder_sorted_and_deterministic(self):
        first = bp.build(demo())
        second = bp.build(demo())
        keys = [(item["areaId"], item["class"], item["id"]) for item in first["placeholders"]]
        self.assertEqual(sorted(keys), keys)
        self.assertEqual(first["packageHash"], second["packageHash"])

    def test_placeholders_change_hash(self):
        doc = demo()
        base = bp.build(doc)["packageHash"]
        doc["birdseye"]["markers"].append(
            {"id": "M30", "kind": "encounter", "areaId": "A2", "pos": [50, 2, 0], "tier": "elite"})
        self.assertNotEqual(base, bp.build(doc)["packageHash"], "加一个占位，哈希必须变")

    def test_bad_markers_skipped(self):
        doc = {"birdseye": {"markers": [
            {"id": "M1", "kind": "encounter", "areaId": "A1", "pos": [1, 2]},
            {"id": "M2", "kind": "spawn", "areaId": "A1", "pos": [1, 2, 0]},
            "not-a-dict",
        ]}}
        self.assertEqual([], bp.placeholders(doc, "LW_GEN_L0"))

    def test_demo_package_hash_matches_baseline(self):
        """TASK-041：老数据出包逐字一致（注册表化前后同一份字节）。"""
        self.assertEqual(
            # TASK-051 §12-A1：triggerZones 纳入 packageHash 后的新口径（改前 a2afe03f9058da47…）
            "d584b047511e92aa9a772f1b038ffb5726345ea398d04ec39fc1988e85a581f1",
            bp.build(demo())["packageHash"],
            "老关卡出包哈希必须与改前一致",
        )

    def test_unregistered_kind_falls_back_to_other(self):
        doc = {"birdseye": {"markers": [
            {"id": "MX", "kind": "monster", "areaId": "A1", "pos": [1, 2, 0], "tier": "boss"},
        ]}}
        items = bp.placeholders(doc, "LW_GEN_L0")
        self.assertEqual(1, len(items))
        item = items[0]
        self.assertEqual("other", item["class"])
        self.assertEqual("monster", item["kind"])
        self.assertEqual("box", item["shape"])
        self.assertEqual([1.0, 1.0, 1.0], item["size"])
        self.assertEqual("#8b98a8", item["color"])
        self.assertEqual("A1_PH_monster_MX", item["label"])
        self.assertIs(False, item["collide"], "未注册兜底 other 本轮起关碰撞（§6.1）")

    def test_registered_none_kinds_still_skipped(self):
        for kind in ("spawn", "checkpoint", "respawn", "label"):
            doc = {"birdseye": {"markers": [{"id": "M1", "kind": kind, "pos": [0, 0, 0]}]}}
            self.assertEqual([], bp.placeholders(doc, "T"), kind)

    def test_missing_or_empty_kind_still_skipped(self):
        doc = {"birdseye": {"markers": [
            {"id": "M1", "pos": [0, 0, 0]},
            {"id": "M2", "kind": "", "pos": [0, 0, 0]},
        ]}}
        self.assertEqual([], bp.placeholders(doc, "T"))

    def test_cli_report_lists_unregistered(self):
        with tempfile.TemporaryDirectory() as tmp:
            doc = demo()
            doc["birdseye"]["markers"].append(
                {"id": "MX", "kind": "monster", "areaId": "A2", "pos": [50, 2, 0]})
            src = Path(tmp) / "L01_Level.json"
            src.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
            out = Path(tmp) / "pkg.json"
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = bp.main([str(src), "--out", str(out), "--format", "json"])
            self.assertEqual(0, code)
            report = json.loads(buf.getvalue())
            self.assertEqual([{"id": "MX", "kind": "monster"}], report["unregistered"])
            saved = json.loads(out.read_text(encoding="utf-8"))
            self.assertNotIn("unregistered", saved, "payload 不加字段")
            self.assertEqual({"enemy": 2, "other": 1, "scene": 1}, saved["stats"]["byClass"])

    def test_style_table_is_json(self):
        spec = bp.placeholder_spec()
        self.assertEqual("enemy", spec["classes"]["encounter"])
        self.assertEqual("mechanism", spec["classes"]["challenge"])
        self.assertEqual({"shape": "cylinder", "size": [1.0, 1.0, 2.0]}, spec["style"]["enemy"])
        self.assertEqual(spec, json.loads(json.dumps(spec)), "要能直接喂给工作台对账")


class TriggerZonePackageTest(unittest.TestCase):
    """TASK-051 §6.6 / §12-A1：triggerZones 带进构建包，并纳入 packageHash 覆盖范围。"""

    @staticmethod
    def zone(zid="T101", **over):
        base = {
            "id": zid,
            "areaId": "A2",
            "box": {"center": [34.0, -8.0, 1.0], "size": [6.0, 6.0, 3.0]},
            "conditions": [{"kind": "clear", "ref": "E1"}],
            "targets": [{"ref": "M110", "type": "mechanism", "order": 0}],
            "note": "",
        }
        base.update(over)
        return base

    def test_trigger_zones_default_empty(self):
        self.assertEqual([], bp.build(demo())["triggerZones"], "老关卡缺省 = 空数组")

    def test_trigger_zones_carried_verbatim(self):
        doc = demo()
        doc["triggerZones"] = [self.zone()]
        payload = bp.build(doc)
        self.assertEqual([self.zone()], payload["triggerZones"], "原样透传")
        self.assertIsNot(doc["triggerZones"][0], payload["triggerZones"][0], "深拷贝，不共享引用")

    def test_trigger_zones_sorted_by_id(self):
        doc = demo()
        doc["triggerZones"] = [self.zone("T2"), self.zone("T1")]
        self.assertEqual(["T1", "T2"], [item["id"] for item in bp.build(doc)["triggerZones"]])

    def test_trigger_zone_change_changes_hash(self):
        base = bp.build(demo())["packageHash"]
        doc = demo()
        doc["triggerZones"] = [self.zone()]
        with_zone = bp.build(doc)["packageHash"]
        self.assertNotEqual(base, with_zone, "加一条触发区，哈希必须变")
        moved = demo()
        moved["triggerZones"] = [self.zone(box={"center": [35.0, -8.0, 1.0],
                                                "size": [6.0, 6.0, 3.0]})]
        self.assertNotEqual(with_zone, bp.build(moved)["packageHash"], "改盒体，哈希必须变")
        reordered = demo()
        reordered["triggerZones"] = [self.zone(targets=[
            {"ref": "M110", "type": "mechanism", "order": 3}])]
        self.assertNotEqual(with_zone, bp.build(reordered)["packageHash"], "改目标顺序，哈希必须变")


class TerrainPackageTest(unittest.TestCase):
    """TASK-064 §6.9 / §12：构建包带出地形（山体 / 水域标记 / 水域几何 / 瀑布）。"""

    # 2026-12-31：夹具 L01 按新 schema 补 monsterDesigns，payload 字节随基线重算
    # 2027-01-01：装饰门兜底色统一灰褐（legend.door #c1964d → #8a7b6e），payload 字节随基线重算
    NO_TERRAIN_BYTES_SHA256 = "10a8996cf34339014015718c77b725826218f1b39f777caf8b3f54b3d1aa9a39"

    @staticmethod
    def water_doc() -> dict:
        """最小有水文档：河 + 池，河有一处 0.8 m 落差（W2 排在 W1 前，验排序）。"""
        return {
            "schema": "level-whitebox/1",
            "meta": {"levelId": "W64", "name": "terrain", "version": 1},
            "metrics": {"capsuleRadius": 42, "capsuleHalfHeight": 96},
            "areas": [{"id": "A1", "aabb": [0, 60, 0, 60, 0, 30]}],
            "birdseye": {"shapes": [], "markers": [], "tools": []},
            "waterBodies": [
                {"id": "W2", "kind": "pool", "polygon": [[20, 20], [30, 20], [30, 30], [20, 30]],
                 "level": 1.5},
                {"id": "W1", "kind": "river", "path": [[0, 0, 5], [10, 0, 5], [10, 0, 4.2]],
                 "width": 4},
            ],
            "legend": {},
        }

    def test_no_terrain_doc_bytes_unchanged(self):
        """(a) 无地形文档：四个键都不出现，包与改动前逐字节一致、packageHash 不变。"""
        payload = bp.build(demo())
        for key in ("mountains", "waterBodies", "waterGeometry", "waterfalls"):
            self.assertNotIn(key, payload, f"无地形文档不应出现 {key}")
            self.assertNotIn(key, payload["stats"], f"无地形文档 stats 不应出现 {key}")
        dump = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
        self.assertEqual(self.NO_TERRAIN_BYTES_SHA256,
                         hashlib.sha256(dump.encode("utf-8")).hexdigest(),
                         "无地形文档构建包必须与改动前逐字节一致")
        self.assertEqual("d584b047511e92aa9a772f1b038ffb5726345ea398d04ec39fc1988e85a581f1",
                         payload["packageHash"], "无地形文档 packageHash 不变")

    def test_mountains_passed_through_sorted_by_id(self):
        """(b) 有山无水：payload.mountains 退役；山体走 primitives[]，带 mesh + collision + plan + mountain 元数据。"""
        doc = demo()
        mountain = {
            "id": "MT1", "kind": "mountain", "areaId": "A1", "aabb": [10, 20, 0, 10, 0, 12],
            "rot": 0,
            "polygon": [[10, 0], [20, 0], [20, 10], [10, 10]],
            "mesh": {"v": [[10, 0, 0], [20, 0, 0], [20, 10, 0], [10, 10, 12]],
                     "t": [[0, 1, 2], [0, 2, 3]]},
            "collision": {"v": [[10, 0, 0], [20, 0, 0], [20, 10, 0], [10, 10, 12]],
                          "t": [[0, 1, 2], [0, 2, 3]]},
            "plan": [[10, 0], [20, 0], [20, 10], [10, 10]],
            "mountain": {
                "landform": "peak", "height": 12, "seed": 7, "finalized": False,
                "rocks": {"count": 3, "size": 2}, "canyonGap": None, "cuts": [],
                "baseZ": 0, "top": 12, "paramsHash": "abc123",
                "stats": {"blocks": 4, "rocks": 3, "scree": 0, "verts": 4, "tris": 2,
                          "collisionVerts": 4, "collisionTris": 2, "cuts": 0},
                "problems": ["空腔提示不进包"],
            },
        }
        doc["birdseye"]["shapes"].append(mountain)
        payload = bp.build(doc)
        self.assertNotIn("mountains", payload, "payload.mountains 已退役")
        self.assertNotIn("mountains", payload["stats"], "stats.mountains 已退役")
        entries = [p for p in payload["primitives"] if p.get("id") == "MT1"]
        self.assertEqual(1, len(entries))
        entry = entries[0]
        self.assertEqual("mountain", entry["kind"])
        for key in ("mesh", "collision", "plan", "mountain"):
            self.assertIn(key, entry, "山体图元缺 key：" + key)
        self.assertEqual(mountain["mesh"], entry["mesh"])
        self.assertEqual(mountain["collision"], entry["collision"])
        self.assertEqual(mountain["plan"], entry["plan"])
        self.assertEqual({k: v for k, v in mountain["mountain"].items() if k != "problems"},
                         entry["mountain"], "山体元数据白名单逐字带入（problems 不属元数据）")
        self.assertNotIn("problems", entry["mountain"])
        self.assertIsNot(mountain["collision"], entry["collision"], "深拷贝，不共享引用")
        self.assertIsNot(mountain["mountain"], entry["mountain"], "深拷贝，不共享引用")
        self.assertNotIn("waterBodies", payload)
        self.assertNotIn("waterGeometry", payload)
        self.assertNotIn("waterfalls", payload)
        base = bp.build(demo())
        self.assertNotIn("mountains", base)
        self.assertNotEqual(base["packageHash"], payload["packageHash"],
                            "加山体后哈希必须变")

    def test_water_bodies_geometry_waterfalls_passthrough(self):
        """(c) 有水（河 + 池，带一处落差）：waterBodies / waterGeometry / waterfalls 与规则逐字一致。"""
        doc = self.water_doc()
        direct = terrain_rules.generate(doc, terrain_rules.build_checklist(doc))
        payload = bp.build(doc)
        # waterBodies[]：输入原样深拷贝、按 id 排序（输入 W2 在前）
        self.assertEqual(["W1", "W2"], [item["id"] for item in payload["waterBodies"]])
        self.assertEqual(sorted(doc["waterBodies"], key=lambda item: item["id"]),
                         payload["waterBodies"], "waterBodies 与输入逐字一致")
        self.assertIsNot(doc["waterBodies"][0], payload["waterBodies"][1], "深拷贝，不共享引用")
        self.assertEqual({"W1", "W2"}, set(payload["waterGeometry"].keys()))
        self.assertEqual(["W1", "W2"], list(payload["waterGeometry"].keys()), "键按字典序插入")
        self.assertEqual(direct["waterGeometry"], payload["waterGeometry"], "几何与 generate 返回逐字一致")
        self.assertEqual({"kind", "paths"}, set(payload["waterGeometry"]["W1"].keys()),
                         "几何值不补 id / waterBodyId / width")
        self.assertEqual({"kind", "polygons"}, set(payload["waterGeometry"]["W2"].keys()),
                         "几何值不补 id / waterBodyId / level")
        self.assertEqual(direct["waterfalls"], payload["waterfalls"], "瀑布与 generate 返回逐字一致")
        self.assertEqual(1, len(payload["waterfalls"]))
        self.assertIn("point", payload["waterfalls"][0], "瀑布必须有 point")
        self.assertEqual([10.0, 0.0], payload["waterfalls"][0]["point"])
        self.assertEqual(2, payload["stats"]["waterBodies"])
        self.assertEqual(2, payload["stats"]["waterGeometry"], "计数 = waterGeometry 键数")
        self.assertEqual(1, payload["stats"]["waterfalls"])
        self.assertNotIn("mountains", payload)
        self.assertEqual(payload, bp.build(self.water_doc()), "确定性：同输入同字节")

    def test_invalid_water_body_skipped_package_still_produced(self):
        """非法水域被规则跳过：包仍产出，该水域的键不出现在 waterGeometry 里。"""
        doc = self.water_doc()
        doc["waterBodies"].append({"id": "W3", "kind": "lake",
                                   "polygon": [[0, 0], [1, 0], [1, 1]]})
        payload = bp.build(doc)
        self.assertIn("W1", payload["waterGeometry"])
        self.assertIn("W2", payload["waterGeometry"])
        self.assertNotIn("W3", payload["waterGeometry"], "非法水域不出几何")
        self.assertEqual(["W1", "W2", "W3"], [item["id"] for item in payload["waterBodies"]],
                         "原始 waterBodies 原样带出（含非法水域）")
        self.assertEqual(3, payload["stats"]["waterBodies"])
        self.assertEqual(2, payload["stats"]["waterGeometry"])
        self.assertTrue(all(item.get("waterBodyId") != "W3" for item in payload["waterfalls"]))

    def test_bad_rule_structure_raises(self):
        """(d) waterBodies 非空但规则返回结构不合法（monkeypatch）→ 打包报错，不输出电压。"""
        doc = self.water_doc()
        real_result = terrain_rules.generate(doc, terrain_rules.build_checklist(doc))
        bad_results = [
            {**real_result, "waterGeometry": []},
            {**real_result, "waterGeometry": {"W1": []}},
            {**real_result, "waterfalls": "not-a-list"},
            {**real_result, "waterfalls": ["not-a-dict"]},
        ]
        for bad in bad_results:
            with self.subTest(bad_geometry=type(bad["waterGeometry"]).__name__,
                              bad_falls=repr(bad["waterfalls"])[:24]):
                with mock.patch.object(bp.terrain_rules, "generate", return_value=bad):
                    with self.assertRaises(ValueError):
                        bp.build(doc)
        with mock.patch.object(bp.terrain_rules, "generate", side_effect=RuntimeError("boom")):
            with self.assertRaises(RuntimeError, msg="规则抛异常必须上抛"):
                bp.build(doc)

    def test_no_water_bodies_never_calls_rules(self):
        """waterBodies 缺失 / 空数组时完全不调用地形规则。"""
        for mutate in (lambda d: d.pop("waterBodies", None), lambda d: d.__setitem__("waterBodies", [])):
            doc = self.water_doc()
            mutate(doc)
            with mock.patch.object(bp.terrain_rules, "build_checklist",
                                   side_effect=AssertionError("不应调用 build_checklist")):
                with mock.patch.object(bp.terrain_rules, "generate",
                                       side_effect=AssertionError("不应调用 generate")):
                    payload = bp.build(doc)
            for key in ("waterBodies", "waterGeometry", "waterfalls"):
                self.assertNotIn(key, payload)
                self.assertNotIn(key, payload["stats"])

if __name__ == "__main__":
    unittest.main()

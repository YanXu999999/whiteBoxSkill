#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用假的 unreal 模块测试 gen_ue_blockout 的纯逻辑（不启动 UE）。

覆盖：尺寸属性写入、bounds 纠偏、命名/分组/标签、幂等清理、报告落盘。
"""

from __future__ import annotations

import copy
import importlib
import json
import os
import shutil
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

DEMO = ROOT / "tests" / "fixtures" / "L01_Level.json"

import build_package as bp  # noqa: E402


# --------------------------------------------------------------------------
# 假 unreal
# --------------------------------------------------------------------------

class Vec:
    def __init__(self, x=0.0, y=0.0, z=0.0):
        self.x, self.y, self.z = float(x), float(y), float(z)

    def __repr__(self):
        return f"Vec({self.x},{self.y},{self.z})"


class Rot:
    # 与真机 unreal.Rotator 一致：构造参数顺序 (roll, pitch, yaw)。
    # 旧 stub 用 (pitch, yaw, roll)，把生成脚本的槽位错误掩盖了（5.9 真机踩过）。
    def __init__(self, roll=0.0, pitch=0.0, yaw=0.0):
        self.roll, self.pitch, self.yaw = float(roll), float(pitch), float(yaw)


class Color:
    def __init__(self, r=0.0, g=0.0, b=0.0, a=1.0):
        self.r, self.g, self.b, self.a = r, g, b, a


class Name(str):
    pass


class Actor:
    """pivot 在底面中心：bounds 中心 = location + (0,0,size.z/2)。"""

    def __init__(self, cls):
        self.cls = cls
        self.props = {}
        self.tags = []
        self.location = Vec()
        self.scale = Vec(1, 1, 1)
        self.label = ""
        self.folder = ""
        self.destroyed = False
        self.collision = True

    def set_editor_property(self, name, value):
        if name in ("BoxSize", "RampSize", "StairsSize", "DoorwaySize", "WindowSize",
                    "CylinderSize", "ConeSize", "Size"):
            self.props["size"] = value
        self.props[name] = value

    def set_actor_enable_collision(self, enabled):
        self.collision = bool(enabled)

    def get_editor_property(self, name):
        return self.props.get(name)

    def rerun_construction_script(self):
        # 5.9 真机只有单数名（复数名不存在）；重跑不清 actor 旋转（实验证实）。
        pass

    def get_actor_bounds(self, only_colliding=False):
        size = self.props.get("size") or Vec(100, 100, 100)
        sx = size.x * self.scale.x
        sy = size.y * self.scale.y
        sz = size.z * self.scale.z
        rot = getattr(self, "rotation", None)
        if rot is not None and abs(abs(rot.yaw) % 180.0 - 90.0) < 1e-6:
            sx, sy = sy, sx  # 90° 偏航：本地 X/Y 与世界 X/Y 互换
        center = Vec(self.location.x, self.location.y, self.location.z + sz / 2.0)
        return center, Vec(sx / 2.0, sy / 2.0, sz / 2.0)

    def get_actor_location(self):
        return self.location

    def set_actor_location(self, value, sweep=False, teleport=True):
        self.location = value

    def get_actor_scale3d(self):
        return self.scale

    def set_actor_scale3d(self, value):
        self.scale = value

    def set_actor_label(self, label):
        self.label = label

    def get_actor_label(self):
        return self.label

    def set_folder_path(self, path):
        self.folder = path


class ActorSubsystem:
    def __init__(self):
        self.actors = []

    def spawn_actor_from_class(self, cls, location, rotation):
        actor = Actor(cls)
        actor.location = Vec(location.x, location.y, location.z)
        actor.rotation = rotation
        self.actors.append(actor)
        return actor

    def get_all_level_actors(self):
        return list(self.actors)

    def destroy_actor(self, actor):
        actor.destroyed = True
        if actor in self.actors:
            self.actors.remove(actor)
        return True


class LevelSubsystem:
    def new_level(self, path):
        return True

    def load_level(self, path):
        return True

    def save_current_level(self):
        return True


class AssetLibrary:
    @staticmethod
    def load_blueprint_class(path):
        return "BP:" + path.split("/")[-1]

    @staticmethod
    def does_directory_exist(path):
        return True

    @staticmethod
    def make_directory(path):
        return True

    @staticmethod
    def does_asset_exist(path):
        return False


def make_fake_unreal():
    module = types.ModuleType("unreal")
    module.Vector = Vec
    module.Rotator = Rot
    module.LinearColor = Color
    module.Name = Name
    module.PlayerStart = "PlayerStart"
    module.EditorAssetLibrary = AssetLibrary
    module.EditorActorSubsystem = ActorSubsystem
    module.LevelEditorSubsystem = LevelSubsystem
    module.log = lambda message: None
    module.log_warning = lambda message: None
    module.log_error = lambda message: None
    module.load_class = lambda outer, path: "CLASS:" + path
    module.Paths = types.SimpleNamespace(project_dir=lambda: "C:/FakeProject/")
    module.EditorLoadingAndSavingUtils = types.SimpleNamespace(
        save_dirty_packages=lambda a, b: True
    )
    module.EditorLevelLibrary = types.SimpleNamespace(
        spawn_actor_from_class=lambda cls, loc, rot: None,
        get_all_level_actors=lambda: [],
        destroy_actor=lambda actor: True,
    )
    module.get_editor_subsystem = lambda cls: (
        _ACTOR_SUBSYS if cls is ActorSubsystem else _LEVEL_SUBSYS
    )
    return module


_ACTOR_SUBSYS = ActorSubsystem()
_LEVEL_SUBSYS = LevelSubsystem()


def load_generator():
    sys.modules["unreal"] = make_fake_unreal()
    if "gen_ue_blockout" in sys.modules:
        del sys.modules["gen_ue_blockout"]
    return importlib.import_module("gen_ue_blockout")


def demo() -> dict:
    with open(DEMO, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def find_shape(doc, kind):
    for shape in doc["birdseye"]["shapes"]:
        if shape["kind"] == kind:
            return copy.deepcopy(shape)
    raise AssertionError(kind)


BASE_CONFIG = {
    "levelPath": "/Game/Whitebox/L_WB_L01",
    "blockoutRoot": "/BlockoutToolsPlugin/Blueprints",
    "naming": {"labelTemplate": "{area}_{kind}_{id}", "folderTemplate": "WB/{area}/{kind}"},
    "tag": "LW_GEN",
    "deleteBeforeGenerate": True,
}


class GeneratorTest(unittest.TestCase):
    def setUp(self):
        global _ACTOR_SUBSYS
        _ACTOR_SUBSYS = ActorSubsystem()
        self.mod = load_generator()
        self.mod._warnings.clear()
        self.mod._errors.clear()
        self.doc = demo()

    def test_place_floor(self):
        shape = find_shape(self.doc, "floor")
        ok, detail = self.mod.place_shape(
            BASE_CONFIG, shape, {}, 1, "L01", "b1", self.doc["legend"])
        self.assertTrue(ok, detail)
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertEqual("A1_floor_S1", actor.label)
        self.assertEqual("WB/A1/floor", actor.folder)
        self.assertIn("LW_GEN", [str(t) for t in actor.tags])
        # 目标：x 0–30, y -10–10, z 0–0.4 → 尺寸 3000×2000×40 cm，中心 z=20
        size = actor.props["size"]
        self.assertAlmostEqual(3000.0, size.x)
        self.assertAlmostEqual(2000.0, size.y)
        self.assertAlmostEqual(40.0, size.z)
        center, extent = actor.get_actor_bounds()
        self.assertAlmostEqual(1500.0, center.x)
        self.assertAlmostEqual(0.0, center.y)
        self.assertAlmostEqual(20.0, center.z)
        self.assertAlmostEqual(20.0, extent.z)

    def test_place_doorway_and_steps(self):
        shape = find_shape(self.doc, "doorway")
        ok, _ = self.mod.place_shape(BASE_CONFIG, shape, {}, 2, "L01", "b1", self.doc["legend"])
        self.assertTrue(ok)
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertAlmostEqual(600.0, actor.props["size"].z)

        stair = find_shape(self.doc, "stair")
        ok, _ = self.mod.place_shape(BASE_CONFIG, stair, {}, 3, "L01", "b1", self.doc["legend"])
        self.assertTrue(ok)
        stairs_actor = _ACTOR_SUBSYS.actors[-1]
        self.assertEqual(4, stairs_actor.props["NumberOfSteps"])  # 2 m / 45 cm ≈ 4

    def test_place_door_and_cylinder(self):
        door = {"id": "S90", "areaId": "A1", "kind": "door",
                "aabb": [2, 3.04, -1, -0.7, 0, 2.02]}
        ok, detail = self.mod.place_shape(BASE_CONFIG, door, {}, 90, "L01", "b1", self.doc["legend"])
        self.assertTrue(ok, detail)
        door_actor = _ACTOR_SUBSYS.actors[-1]
        self.assertIn("door", door_actor.label)
        self.assertAlmostEqual(202.0, door_actor.props["size"].z)

        cylinder = {"id": "S91", "areaId": "A1", "kind": "cylinder",
                    "aabb": [5, 7, 1, 3, 0, 3]}
        ok, detail = self.mod.place_shape(BASE_CONFIG, cylinder, {}, 91, "L01", "b1", self.doc["legend"])
        self.assertTrue(ok, detail)
        cyl_actor = _ACTOR_SUBSYS.actors[-1]
        self.assertIn("cylinder", cyl_actor.label)
        self.assertAlmostEqual(200.0, cyl_actor.props["size"].x)
        self.assertAlmostEqual(300.0, cyl_actor.props["size"].z)

    def test_kind_map_covers_all_shape_kinds(self):
        """KIND_MAP 覆盖全部 Blockout kind；山体（3c）走 mesh + collision 网格路径，不进表。"""
        missing = sorted((set(bp.SHAPE_KINDS) - {"mountain"}) - set(self.mod.KIND_MAP))
        self.assertEqual([], missing, "KIND_MAP 缺 " + ", ".join(missing) + "：UE 侧会报「未知 kind」")
        self.assertEqual({"mountain"}, set(bp.SHAPE_KINDS) - set(self.mod.KIND_MAP),
                         "山体不应再进 Blockout KIND_MAP")
        self.assertGreaterEqual(len(self.mod.KIND_MAP), 16)

    def test_clear_generated_removes_mountain_tag(self):
        """山体 actor 只打 LW_GEN_MOUNTAIN：重跑清理必须一起清掉（否则堆两份）。"""
        mountain = Actor("m")
        mountain.tags = [Name("LW_GEN_MOUNTAIN")]
        other = Actor("o")
        other.tags = [Name("LW_GEN")]
        _ACTOR_SUBSYS.actors.extend([mountain, other])
        self.assertEqual(2, self.mod.clear_generated(BASE_CONFIG))
        self.assertEqual([], list(_ACTOR_SUBSYS.actors))

    def test_place_obb_floor(self):
        """带 obb：BoxSize / 中心 / Rotator(0, pitch, yaw) 来自 obb，且不按 bounds 纠尺寸。"""
        shape = {
            "id": "OB1", "areaId": "A1", "kind": "floor",
            "aabb": [-1.285, 3.285, 0.103, 3.897, -0.501, 1.501],
            "obb": {"center": [1.0, 2.0, 0.5], "size": [4.0, 2.0, 1.0], "yaw": 30.0, "pitch": 15.0},
        }
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 1, "L01", "b1", {})
        self.assertTrue(ok, detail)
        actor = _ACTOR_SUBSYS.actors[-1]
        size = actor.props["size"]
        self.assertAlmostEqual(400.0, size.x)
        self.assertAlmostEqual(200.0, size.y)
        self.assertAlmostEqual(100.0, size.z)
        # Rotator 构造顺序是 (roll, pitch, yaw)
        self.assertAlmostEqual(0.0, actor.rotation.roll)
        self.assertAlmostEqual(15.0, actor.rotation.pitch)
        self.assertAlmostEqual(30.0, actor.rotation.yaw)
        # 纠偏若跑过：假 unreal 的 bounds 不含 pitch / yaw，会改写 size 或缩放。
        self.assertAlmostEqual(1.0, actor.scale.x)
        self.assertAlmostEqual(1.0, actor.scale.y)
        self.assertAlmostEqual(1.0, actor.scale.z)

    def test_place_obb_wall_yaw90(self):
        shape = {
            "id": "OB2", "areaId": "A1", "kind": "wall",
            "aabb": [2.0, 8.0, 4.85, 5.15, 0.5, 3.5],
            "obb": {"center": [5.0, 5.0, 2.0], "size": [0.3, 6.0, 3.0], "yaw": 90.0, "pitch": 0.0},
        }
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 2, "L01", "b1", {})
        self.assertTrue(ok, detail)
        actor = _ACTOR_SUBSYS.actors[-1]
        size = actor.props["size"]
        self.assertAlmostEqual(30.0, size.x)
        self.assertAlmostEqual(600.0, size.y)
        self.assertAlmostEqual(300.0, size.z)
        self.assertAlmostEqual(90.0, actor.rotation.yaw)
        self.assertAlmostEqual(0.0, actor.rotation.pitch)
        self.assertAlmostEqual(1.0, actor.scale.x)
        # 尺寸偏差改用 obbAabb 比较：90° 的 bounds 互换已被吸收，不应报警。
        self.assertEqual([], [w for w in self.mod._warnings if "尺寸偏差" in w])

    def test_place_obb_roll(self):
        """三轴转过的装饰：Rotator 的三个参数 (roll, pitch, yaw) 全来自 obb（2026-12-13）。"""
        shape = {
            "id": "OB4", "areaId": "A1", "kind": "cube",
            "aabb": [-1.0, 1.0, -1.0, 1.0, 0.0, 3.0],
            "obb": {"center": [0.0, 0.0, 1.5], "size": [2.0, 2.0, 3.0],
                    "yaw": 20.0, "pitch": 90.0, "roll": 35.0},
        }
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 4, "L01", "b1", {})
        self.assertTrue(ok, detail)
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertAlmostEqual(35.0, actor.rotation.roll)
        self.assertAlmostEqual(90.0, actor.rotation.pitch)
        self.assertAlmostEqual(20.0, actor.rotation.yaw)

    def test_place_obb_roll_bad_rejected(self):
        shape = {"id": "OB5", "areaId": "A1", "kind": "cube", "aabb": [0, 1, 0, 1, 0, 1],
                 "obb": {"center": [0, 0, 0], "size": [1, 1, 1], "yaw": 0, "pitch": 0, "roll": "x"}}
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 5, "L01", "b1", {})
        self.assertFalse(ok)
        self.assertIn("obb", detail)

    def test_place_tilted_ceiling_obb_keeps_pitch(self):
        """倾斜房间（pitch=30）的天花板走 obb：Rotator(roll, pitch, yaw) 带对 pitch。"""
        shape = {
            "id": "CEIL_T1", "areaId": "A1", "kind": "ceiling",
            "aabb": [1.552, 6.848, 2.0, 7.0, 1.299, 4.473],
            "obb": {"center": [4.2, 4.5, 2.886], "size": [6.0, 5.0, 0.2],
                    "yaw": 0.0, "pitch": 30.0},
        }
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 1, "L01", "b1", {})
        self.assertTrue(ok, detail)
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertAlmostEqual(30.0, actor.rotation.pitch)
        self.assertAlmostEqual(0.0, actor.rotation.roll)
        self.assertAlmostEqual(0.0, actor.rotation.yaw)
        self.assertAlmostEqual(600.0, actor.props["size"].x)
        self.assertAlmostEqual(500.0, actor.props["size"].y)
        self.assertAlmostEqual(20.0, actor.props["size"].z)

    def test_place_obb_pitch_above_90_and_roll(self):
        """pitch 可到 180（这里 120）、roll 非 0：不过度限制，三个角原样交给 Rotator。"""
        shape = {
            "id": "OB6", "areaId": "A1", "kind": "ceiling",
            "aabb": [-2.0, 2.0, -2.0, 2.0, -1.0, 3.0],
            "obb": {"center": [0.0, 0.0, 1.0], "size": [4.0, 4.0, 0.2],
                    "yaw": 45.0, "pitch": 120.0, "roll": -25.0},
        }
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 2, "L01", "b1", {})
        self.assertTrue(ok, detail)
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertAlmostEqual(-25.0, actor.rotation.roll)
        self.assertAlmostEqual(120.0, actor.rotation.pitch)
        self.assertAlmostEqual(45.0, actor.rotation.yaw)

    def test_place_obb_bad_rejected(self):
        shape = {"id": "OB3", "areaId": "A1", "kind": "floor", "aabb": [0, 1, 0, 1, 0, 1],
                 "obb": {"center": [0, 0, 0], "size": [1, 0, 1], "yaw": 0, "pitch": 0}}
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 3, "L01", "b1", {})
        self.assertFalse(ok)
        self.assertIn("obb", detail)

    def test_label_falls_back_to_seq_without_id(self):
        shape = find_shape(self.doc, "floor")
        shape.pop("id", None)
        ok, _ = self.mod.place_shape(BASE_CONFIG, shape, {}, 7, "L01", "b1", self.doc["legend"])
        self.assertTrue(ok)
        self.assertEqual("A1_floor_007", _ACTOR_SUBSYS.actors[-1].label)

    def test_unknown_kind_fails(self):
        shape = {"id": "SX", "areaId": "A1", "kind": "teleporter", "aabb": [0, 1, 0, 1, 0, 1]}
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 1, "L01", "b1", {})
        self.assertFalse(ok)
        self.assertIn("未知", detail)

    def test_ramp_rises_along_world_x(self):
        """坡向必须沿世界 X：RampSize 按本地轴序 (宽,长,高)，yaw = rot-90。"""
        shape = {"id": "RX", "areaId": "A1", "kind": "ramp", "rot": 0,
                 "aabb": [0, 1.25, -2.5, 2.5, 0, 2.0]}
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 1, "L01", "b1", {})
        self.assertTrue(ok, detail)
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertAlmostEqual(-90.0, actor.rotation.yaw)
        # 回归：旋转只能落在 yaw 槽；落进 pitch 会让坡道侧躺、纠偏追错轴（5.9 真机 800 cm 偏差）
        self.assertAlmostEqual(0.0, actor.rotation.pitch)
        self.assertAlmostEqual(0.0, actor.rotation.roll)
        self.assertEqual([], self.mod._warnings)
        size = actor.props["RampSize"]
        self.assertAlmostEqual(500.0, size.x)   # 本地 X = 宽（世界 Y）
        self.assertAlmostEqual(125.0, size.y)   # 本地 Y = 坡长（世界 X，坡向）
        self.assertAlmostEqual(200.0, size.z)
        _, extent = actor.get_actor_bounds()
        self.assertAlmostEqual(62.5, extent.x)   # 世界 X = 1.25 m
        self.assertAlmostEqual(250.0, extent.y)  # 世界 Y = 5 m
        shape180 = dict(shape, id="RY", rot=180)
        ok, _ = self.mod.place_shape(BASE_CONFIG, shape180, {}, 2, "L01", "b1", {})
        self.assertTrue(ok)
        self.assertAlmostEqual(90.0, _ACTOR_SUBSYS.actors[-1].rotation.yaw)
        self.assertAlmostEqual(0.0, _ACTOR_SUBSYS.actors[-1].rotation.pitch)

    def test_rotated_non_ramp_uses_yaw_slot(self):
        """非 ramp 的 rot 同样必须落 yaw 槽（Rotator 第三参），不能落 pitch。"""
        shape = {"id": "RW", "areaId": "A1", "kind": "wall", "rot": 90,
                 "aabb": [0, 1, 0, 1, 0, 2]}
        ok, detail = self.mod.place_shape(BASE_CONFIG, shape, {}, 1, "L01", "b1", {})
        self.assertTrue(ok, detail)
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertAlmostEqual(90.0, actor.rotation.yaw)
        self.assertAlmostEqual(0.0, actor.rotation.pitch)
        self.assertAlmostEqual(0.0, actor.rotation.roll)

    def test_clear_generated_only_touches_tagged(self):
        tagged = Actor("x")
        tagged.tags = [Name("LW_GEN")]
        untagged = Actor("y")
        untagged.label = "A1_floor_S1"
        _ACTOR_SUBSYS.actors.extend([tagged, untagged])
        removed = self.mod.clear_generated(BASE_CONFIG)
        self.assertEqual(1, removed)
        self.assertEqual([untagged], _ACTOR_SUBSYS.actors)

    def test_report_written(self):
        with tempfile.TemporaryDirectory() as tmp:
            level = Path(tmp) / "level.json"
            level.write_text(json.dumps(self.doc, ensure_ascii=False), encoding="utf-8")
            self.doc["_path"] = str(level)
            path = self.mod.write_report(
                self.doc, "/Game/Whitebox/L_WB_L01", "b1", {"floor": 2, "wall": 1}, 0.0, False)
            payload = json.loads(Path(path).read_text(encoding="utf-8"))
            self.assertEqual(3, payload["generated"])
            self.assertEqual(1, payload["levelVersion"])
            self.assertTrue((Path(tmp) / "L01_白盒报告.md").exists())

    # ---- 三类占位（D）----

    def test_place_placeholder_enemy(self):
        item = [p for p in bp.placeholders(self.doc, "LW_GEN_L0") if p["id"] == "M5"][0]
        self.assertEqual("enemy", item["class"])
        ok, label = self.mod.place_placeholder(
            BASE_CONFIG, item, {}, 1, "L01", "b1")
        self.assertTrue(ok, label)
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertEqual("A2_PH_enemy_M5", actor.label)
        self.assertEqual("WB/A2/PH/enemy", actor.folder)
        self.assertIn("LW_GEN", [str(t) for t in actor.tags])
        # 底面贴 pos.z，中心抬半个高度：M5 在 (44,0,0)，tier=normal 高 1.8 m → 中心 z=90 cm
        center, extent = actor.get_actor_bounds()
        self.assertAlmostEqual(4400.0, center.x)
        self.assertAlmostEqual(0.0, center.y)
        self.assertAlmostEqual(80.0, center.z)
        self.assertAlmostEqual(80.0, extent.z)
        # TASK-045 §6.1：占位碰撞按构建包 payload —— 敌人（collide=true）必须开
        self.assertTrue(actor.collision)
        self.assertEqual([], self.mod._warnings)


    def test_place_placeholder_scene_and_missing_collide(self):
        """scene 关碰撞；缺 collide 字段按关兜底并留警告（不静默开）。"""
        item = {"class": "scene", "shape": "cone", "pos": [1, 2, 0], "size": [1.2, 1.2, 1.6],
                "collide": False}
        ok, label = self.mod.place_placeholder(BASE_CONFIG, item, {}, 1, "L01", "b1")
        self.assertTrue(ok, label)
        self.assertFalse(_ACTOR_SUBSYS.actors[-1].collision, "scene 关碰撞")

        missing = {"class": "enemy", "shape": "cylinder", "pos": [3, 2, 0],
                   "size": [1, 1, 1.8]}
        self.mod._warnings.clear()
        ok, label = self.mod.place_placeholder(BASE_CONFIG, missing, {}, 2, "L01", "b1")
        self.assertTrue(ok, label)
        self.assertFalse(_ACTOR_SUBSYS.actors[-1].collision, "缺字段按关兜底")
        self.assertTrue(any("collide" in str(w) for w in self.mod._warnings),
                        self.mod._warnings)

    def test_place_placeholder_bad_input(self):
        ok, detail = self.mod.place_placeholder(
            BASE_CONFIG, {"class": "enemy", "shape": "sphere", "pos": [0, 0, 0], "size": [1, 1, 1]}, {}, 1, "L01", "b1")
        self.assertFalse(ok)
        self.assertIn("形状", detail)
        ok, detail = self.mod.place_placeholder(
            BASE_CONFIG, {"class": "enemy", "shape": "cylinder"}, {}, 1, "L01", "b1")
        self.assertFalse(ok)
        self.assertIn("pos", detail)

    def test_report_groups_placeholders_by_class(self):
        with tempfile.TemporaryDirectory() as tmp:
            level = Path(tmp) / "level.json"
            level.write_text(json.dumps(self.doc, ensure_ascii=False), encoding="utf-8")
            self.doc["_path"] = str(level)
            path = self.mod.write_report(
                self.doc, "/Game/Whitebox/L_WB_L01", "b1", {"floor": 2}, 0.0, False,
                {"enemy": 2, "scene": 3})
            payload = json.loads(Path(path).read_text(encoding="utf-8"))
            self.assertEqual(5, payload["placeholders"]["generated"])
            self.assertEqual({"enemy": 2, "scene": 3}, payload["placeholders"]["byClass"])
            md = (Path(tmp) / "L01_白盒报告.md").read_text(encoding="utf-8")
            self.assertIn("## 按类（占位：敌人 / 场景）", md)
            self.assertIn("- enemy：2", md)
            self.assertIn("- scene：3", md)


if __name__ == "__main__":
    unittest.main(verbosity=2)


class PackageSourceTest(unittest.TestCase):
    """构建包优先、无包回退 level.json：两个引擎读同一份的事实要在生成脚本里成立。"""

    def setUp(self):
        self.mod = load_generator()
        self.mod._warnings.clear()
        self.mod._errors.clear()
        self.tmp = tempfile.mkdtemp(prefix="lw-pkg-")
        self.level_path = os.path.join(self.tmp, "L01_Level.json")
        shutil.copyfile(DEMO, self.level_path)
        doc = demo()
        payload = bp.build(doc, "abc123", "LW_GEN_L0")
        self.package_path = os.path.join(self.tmp, "L01_构建包.json")
        with open(self.package_path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False)
        self.payload = payload
        self._env = {k: os.environ.get(k) for k in ("LW_LEVEL_JSON", "LW_BUILD_PACKAGE", "LW_CONFIG")}
        os.environ.pop("LW_BUILD_PACKAGE", None)
        os.environ.pop("LW_CONFIG", None)
        os.environ["LW_LEVEL_JSON"] = self.level_path

    def tearDown(self):
        for key, value in self._env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_default_package_path(self):
        self.assertEqual(
            os.path.join(self.tmp, "L01_构建包.json"),
            self.mod.default_package_path(self.level_path),
        )
        self.assertEqual("", self.mod.default_package_path(os.path.join(self.tmp, "foo.json")))

    def test_load_source_prefers_package(self):
        doc = self.mod.load_source({})
        self.assertEqual("package", doc["_source"])
        self.assertEqual(self.package_path, doc["_path"])
        shapes = doc["birdseye"]["shapes"]
        self.assertEqual(len(self.payload["primitives"]), len(shapes))
        first = shapes[0]
        # 2026-12-13：obb 不再丢；没有 obb 的图元仍然只有这五个键。
        self.assertTrue({"id", "areaId", "kind", "aabb", "rot"} <= set(first))
        self.assertEqual("obb" in self.payload["primitives"][0], "obb" in first)
        self.assertEqual(self.payload["packageHash"], doc["_packageHash"])

    def test_load_package_keeps_obb(self):
        """2026-12-13：构建包里的 obb（转过角度的构件）读回时不能丢，否则 UE 会建回正的。"""
        payload = json.loads(Path(self.package_path).read_text(encoding="utf-8"))
        payload["primitives"][0]["obb"] = {
            "center": [1, 2, 3], "size": [4, 0.3, 3], "yaw": 30, "pitch": 0,
        }
        Path(self.package_path).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        doc = self.mod.load_source({})
        self.assertEqual(payload["primitives"][0]["obb"], doc["birdseye"]["shapes"][0]["obb"])

    def test_load_source_falls_back_to_level(self):
        os.remove(self.package_path)
        doc = self.mod.load_source({})
        self.assertEqual("level", doc["_source"])
        self.assertEqual(self.level_path, doc["_path"])
        self.assertTrue(doc["birdseye"]["shapes"])

    def test_stale_default_package_falls_back_to_level(self):
        """默认包落后 level.json（保存过没重出包）：改读 level.json，别把旧几何建回 UE。"""
        level = json.loads(Path(self.level_path).read_text(encoding="utf-8"))
        level["meta"]["version"] = int(level["meta"].get("version") or 0) + 1
        Path(self.level_path).write_text(json.dumps(level, ensure_ascii=False), encoding="utf-8")
        doc = self.mod.load_source({})
        self.assertEqual("level", doc["_source"])
        self.assertTrue(any("不一致" in w for w in self.mod._warnings))

    def test_explicit_package_ignores_staleness(self):
        """显式指定的包按用户意图照读：版本不一致也照用。"""
        level = json.loads(Path(self.level_path).read_text(encoding="utf-8"))
        level["meta"]["version"] = int(level["meta"].get("version") or 0) + 1
        Path(self.level_path).write_text(json.dumps(level, ensure_ascii=False), encoding="utf-8")
        os.environ["LW_BUILD_PACKAGE"] = self.package_path
        doc = self.mod.load_source({})
        self.assertEqual("package", doc["_source"])

    def test_explicit_package_wins(self):
        other = os.path.join(self.tmp, "other.json")
        shutil.copyfile(self.package_path, other)
        os.environ["LW_BUILD_PACKAGE"] = other
        doc = self.mod.load_source({})
        self.assertEqual(other, doc["_path"])

    def test_bad_schema_rejected(self):
        bad = json.loads(json.dumps(self.payload))
        bad["schema"] = "nope"
        with open(self.package_path, "w", encoding="utf-8") as handle:
            json.dump(bad, handle, ensure_ascii=False)
        with self.assertRaises(RuntimeError):
            self.mod.load_source({})

    def test_invalid_aabb_skipped_with_warning(self):
        bad = json.loads(json.dumps(self.payload))
        bad["primitives"].append({"id": "S99", "kind": "wall", "aabb": [1, 1, 0, 1, 0, 1]})
        with open(self.package_path, "w", encoding="utf-8") as handle:
            json.dump(bad, handle, ensure_ascii=False)
        doc = self.mod.load_source({})
        self.assertNotIn("S99", [s["id"] for s in doc["birdseye"]["shapes"]])
        self.assertTrue(any("跳过" in w for w in self.mod._warnings))

    def test_report_records_source_and_hash(self):
        import time as _time
        doc = self.mod.load_source({})
        self.mod.write_report(doc, "/Game/Whitebox/L_WB_L01", "b1", {"floor": 1}, _time.time(), True)
        md = Path(self.tmp) / "L01_白盒报告.md"
        text = md.read_text(encoding="utf-8")
        self.assertIn("构建包", text)
        self.assertIn(self.payload["packageHash"][:16], text)
        data = json.loads((Path(self.tmp) / "L01_白盒报告.json").read_text(encoding="utf-8"))
        self.assertEqual("package", data["source"])
        self.assertEqual(self.payload["packageHash"], data["packageHash"])

    def test_legend_color_accepts_both_forms(self):
        self.assertEqual([1.0, 0.0, 0.0], self.mod.legend_color({"wall": "#ff0000"}, "wall"))
        self.assertEqual([0.0, 0.5, 1.0], self.mod.legend_color({"wall": {"color": [0.0, 0.5, 1.0]}}, "wall"))
        self.assertIsNone(self.mod.legend_color({"wall": "not-a-color"}, "wall"))
        self.assertIsNone(self.mod.legend_color({}, "wall"))

    def test_place_shape_with_package_legend(self):
        # 构建包图例是 "#rrggbb" 字符串；旧代码只认 {color:[...]}，真机头一回跑全挂在这
        shape = find_shape(demo(), "floor")
        legend = bp.legend_map(demo())
        ok, detail = self.mod.place_shape(
            BASE_CONFIG, shape, {}, 1, "L01", "b1", legend, dry_run=True)
        self.assertTrue(ok, detail)


class ExternalObstaclesTest(unittest.TestCase):
    """外部障碍盒（文字排版的输入）：按一台机关把 rest ∪ pose 合并成极值盒。"""

    def setUp(self):
        global _ACTOR_SUBSYS
        _ACTOR_SUBSYS = ActorSubsystem()
        self.mod = load_generator()
        self.mod._warnings.clear()
        self.mod._errors.clear()
        self.doc = demo()

    def test_external_obstacles_optional(self):
        self.assertEqual([], self.mod._external_obstacles(BASE_CONFIG))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pie-boxes.json"
            path.write_text(json.dumps({
                "rest": [{"minX": 0, "maxX": 10, "minY": 0, "maxY": 10, "minZ": 0, "maxZ": 5,
                          "label": "A2_MECH_M110"}],
                "pose": {"A2_MECH_M111": [{"minX": 20, "maxX": 30, "minY": 0, "maxY": 10,
                                           "minZ": 0, "maxZ": 5, "label": "A2_MECH_M111"}]},
            }, ensure_ascii=False), encoding="utf-8")
            boxes = self.mod._external_obstacles(dict(BASE_CONFIG, extraObstacles=str(path)))
            # TASK-055 第 2 轮（裁决 A1）：按「一台机关」合并 rest ∪ pose 的极值盒，四边各外扩
            # 1 cm 浮点保护。这里两个 label 不同 → 仍是两张盒；数值带上 1 cm 保护。
            self.assertEqual(2, len(boxes))
            self.assertEqual(11.0, boxes[0]["maxX"])
            self.assertEqual(31.0, boxes[1]["maxX"])

            # 同一个 label 的 rest 与 pose 必须并成**一张**极值盒（与探针 textAuditPie 同口径）
            merged_path = Path(tmp) / "pie-boxes-merged.json"
            merged_path.write_text(json.dumps({
                "rest": [{"minX": 0, "maxX": 10, "minY": 0, "maxY": 10, "minZ": 0, "maxZ": 5,
                          "label": "A2_MECH_M113"}],
                "pose": {"A2_MECH_M113": [{"minX": 20, "maxX": 40, "minY": -10, "maxY": 30,
                                          "minZ": 0, "maxZ": 5, "label": "A2_MECH_M113"}]},
            }, ensure_ascii=False), encoding="utf-8")
            merged = self.mod._external_obstacles(
                dict(BASE_CONFIG, extraObstacles=str(merged_path)))
            self.assertEqual(1, len(merged))
            self.assertEqual(-1.0, merged[0]["minX"])
            self.assertEqual(41.0, merged[0]["maxX"])
            self.assertEqual(-11.0, merged[0]["minY"])
            self.assertEqual(31.0, merged[0]["maxY"])


class P04PlayerStartReportTest(unittest.TestCase):
    """P0-4：按 spawn 标记生成 PlayerStart（幂等 / 主出生点规则）+ 报告可信。"""

    def setUp(self):
        global _ACTOR_SUBSYS
        _ACTOR_SUBSYS = ActorSubsystem()
        self.mod = load_generator()
        self.mod._warnings.clear()
        self.mod._errors.clear()
        self.tmp = tempfile.mkdtemp(prefix="lw-p04-")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _doc(self, markers, shapes=None, tools=None, areas=None, route_nodes=None, level_id="L01"):
        doc = {
            "meta": {"levelId": level_id, "version": 1},
            "areas": areas or [],
            "routeNodes": route_nodes or [],
            "routeEdges": [],
            "birdseye": {"shapes": shapes or [], "markers": markers, "tools": tools or []},
        }
        doc["_path"] = os.path.join(self.tmp, level_id + "_Level.json")
        return doc

    def test_primary_spawn_is_first_in_marker_order_and_pose_is_pos_facing(self):
        markers = [
            {"id": "M5", "kind": "spawn", "areaId": "A2", "pos": [12, 34, 0.5], "facing": 90},
            {"id": "M1", "kind": "spawn", "areaId": "A1", "pos": [1, 2, 3], "facing": 270},
        ]
        doc = self._doc(markers)
        spec = self.mod.level_source.player_start_spec(doc, BASE_CONFIG)
        self.assertEqual(2, spec["spawnCount"])
        self.assertEqual(["M5", "M1"], spec["spawnIds"])
        self.assertEqual("M5", spec["id"])  # 按 markers 数组顺序取第一条，不按 id 大小
        self.assertEqual("A2_PlayerStart_M5", spec["label"])
        self.assertEqual([1200.0, 3400.0, 50.0], spec["locationCm"])
        self.assertEqual(90.0, spec["yaw"])
        self.assertIn("第一条", spec["rule"])

        ok, detail = self.mod.ensure_player_start(BASE_CONFIG, markers[0], "L01", "b-p04")
        self.assertTrue(ok, detail)
        self.assertEqual(1, len(_ACTOR_SUBSYS.actors))
        actor = _ACTOR_SUBSYS.actors[-1]
        self.assertEqual("PlayerStart", actor.cls)
        self.assertEqual("A2_PlayerStart_M5", actor.label)
        # 位置 = pos × 100（cm，z 也照带）；朝向直接按 UE yaw，roll / pitch 为 0
        self.assertAlmostEqual(1200.0, actor.location.x)
        self.assertAlmostEqual(3400.0, actor.location.y)
        self.assertAlmostEqual(50.0, actor.location.z)
        self.assertAlmostEqual(90.0, actor.rotation.yaw)
        self.assertAlmostEqual(0.0, actor.rotation.pitch)
        self.assertAlmostEqual(0.0, actor.rotation.roll)
        self.assertIn("LW_GEN", [str(t) for t in actor.tags])
        self.assertIn("LW_PLAYER_START", [str(t) for t in actor.tags])

    def test_rerun_rebuilds_single_player_start_with_stable_label(self):
        markers = [{"id": "M1", "kind": "spawn", "areaId": "A1", "pos": [2, 0, 0]}]
        for _ in range(3):
            ok, detail = self.mod.ensure_player_start(BASE_CONFIG, markers[0], "L01", "b-p04")
            self.assertTrue(ok, detail)
            starts = [a for a in _ACTOR_SUBSYS.actors if a.cls == "PlayerStart"]
            self.assertEqual(1, len(starts), [a.label for a in starts])
            self.assertEqual("A1_PlayerStart_M1", starts[0].label)
        # config.tag 清场也会清掉这个 PlayerStart（与其它生成物同一套幂等清理）
        self.assertEqual(1, self.mod.clear_generated(BASE_CONFIG))
        self.assertEqual([], _ACTOR_SUBSYS.actors)

    def test_dry_run_does_not_spawn_player_start(self):
        marker = {"id": "M1", "kind": "spawn", "areaId": "A1", "pos": [2, 0, 0], "facing": 45}
        ok, detail = self.mod.ensure_player_start(
            BASE_CONFIG, marker, "L01", "b-p04", dry_run=True)
        self.assertTrue(ok, detail)
        self.assertEqual(0, detail["generated"])
        self.assertEqual([], _ACTOR_SUBSYS.actors)

    def test_report_lists_player_start_and_unmaterialized_lists(self):
        shapes = [{"id": "F1", "areaId": "A1", "kind": "floor", "aabb": [0, 10, 0, 10, 0, 0.4]}]
        areas = [
            {"id": "A1", "name": "主廊", "kind": "explore", "aabb": [0, 10, 0, 10, 0, 6]},
            {"id": "A2", "name": "暗渠", "kind": "secret", "aabb": [20, 30, 0, 10, 0, 6]},
        ]
        route_nodes = [{"id": "N1", "kind": "main", "name": "主廊起点", "pos": [5, 5],
                        "start": True, "end": False, "emotion": []}]
        tools = [
            {"id": "T1", "type": "corridor", "areaId": "A1",
             "endAnchor": [{"tool": "T4", "u": 0, "v": 0}, None]},
            {"id": "T2", "type": "bridge", "areaId": "A1"},
            {"id": "T3", "type": "brokenbridge", "areaId": "A1"},
        ]
        doc = self._doc([{"id": "M1", "kind": "spawn", "areaId": "A1", "pos": [2, 0, 0], "facing": 30}],
                        shapes=shapes, tools=tools, areas=areas, route_nodes=route_nodes)
        with open(doc["_path"], "w", encoding="utf-8") as handle:
            json.dump(doc, handle, ensure_ascii=False)
        unmaterialized = self.mod.level_source.unmaterialized_of(doc)
        self.assertEqual(["A2"], [a["id"] for a in unmaterialized["optionalAreas"]])
        self.assertEqual(["T1", "T2"],
                         [c["id"] for c in unmaterialized["unconnectedChannels"]])
        self.assertEqual(["end"],
                         unmaterialized["unconnectedChannels"][0]["unconnectedEnds"])
        self.assertEqual(["start", "end"],
                         unmaterialized["unconnectedChannels"][1]["unconnectedEnds"])
        player_start = self.mod.level_source.player_start_spec(doc, BASE_CONFIG)
        player_start["generated"] = 1
        path = self.mod.write_report(
            doc, "/Game/Whitebox/L_WB_L01", "b-p04-report", {"floor": 1}, time.time(), False,
            player_start=player_start, unmaterialized=unmaterialized)
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        self.assertEqual("passed", payload["status"])
        self.assertTrue(payload["ok"])
        self.assertEqual(1, payload["playerStart"]["generated"])
        self.assertEqual("A1_PlayerStart_M1", payload["playerStart"]["label"])
        self.assertEqual(["A2"], [a["id"] for a in payload["unmaterialized"]["optionalAreas"]])
        self.assertEqual(["T1", "T2"],
                         [c["id"] for c in payload["unmaterialized"]["unconnectedChannels"]])
        md = (Path(self.tmp) / "L01_白盒报告.md").read_text(encoding="utf-8")
        self.assertIn("批次：b-p04-report", md)
        self.assertIn("PlayerStart", md)
        self.assertIn("## 未物化的可选区 / 未接通的通道", md)
        self.assertIn("A2 暗渠", md)
        self.assertIn("T1（corridor，A1）终点未接通", md)

    def test_write_report_with_errors_is_failed_with_batch(self):
        doc = self._doc([{"id": "M1", "kind": "spawn", "areaId": "A1", "pos": [2, 0, 0]}])
        with open(doc["_path"], "w", encoding="utf-8") as handle:
            json.dump(doc, handle, ensure_ascii=False)
        self.mod._errors.append("boom 生成失败")
        path = self.mod.write_report(
            doc, "/Game/Whitebox/L_WB_L01", "b-p04-fail", {"floor": 1}, time.time(), False)
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        self.assertEqual("failed", payload["status"])
        self.assertFalse(payload["ok"])
        self.assertEqual("boom 生成失败", payload["error"])
        self.assertEqual("b-p04-fail", payload["batch"])
        md = (Path(self.tmp) / "L01_白盒报告.md").read_text(encoding="utf-8")
        self.assertIn("- 结果：失败", md)
        self.assertIn("boom 生成失败", md)

    def test_main_failure_overwrites_old_pass_report_with_current_batch(self):
        doc = self._doc([{"id": "M1", "kind": "spawn", "areaId": "A1", "pos": [2, 0, 0]}])
        with open(doc["_path"], "w", encoding="utf-8") as handle:
            json.dump(doc, handle, ensure_ascii=False)
        self.mod.write_report(
            doc, "/Game/Whitebox/L_WB_L01", "old-batch", {"floor": 1}, time.time(), False)
        old = json.loads((Path(self.tmp) / "L01_白盒报告.json").read_text(encoding="utf-8"))
        self.assertEqual("passed", old["status"])
        # 本次 failure：level.json 坏了，load_source 抛异常；同一路径的报告必须被覆盖成本次失败。
        Path(doc["_path"]).write_text("{ not valid json", encoding="utf-8")
        config_path = Path(self.tmp) / "config.json"
        config_path.write_text(json.dumps({
            "levelPath": "/Game/Whitebox/L_WB_L01",
            "levelJson": doc["_path"],
            "tag": "LW_GEN",
        }, ensure_ascii=False), encoding="utf-8")
        with mock.patch.dict(os.environ, {"LW_CONFIG": str(config_path)}):
            os.environ.pop("LW_LEVEL_JSON", None)
            os.environ.pop("LW_BUILD_PACKAGE", None)
            os.environ.pop("LW_DRY_RUN", None)
            with self.assertRaises(Exception):
                self.mod.main()
        payload = json.loads((Path(self.tmp) / "L01_白盒报告.json").read_text(encoding="utf-8"))
        self.assertEqual("failed", payload["status"])
        self.assertFalse(payload["ok"])
        self.assertNotEqual("old-batch", payload["batch"])
        self.assertTrue(payload["error"])
        md = (Path(self.tmp) / "L01_白盒报告.md").read_text(encoding="utf-8")
        self.assertIn("- 结果：失败", md)
        self.assertNotIn("通过", md)

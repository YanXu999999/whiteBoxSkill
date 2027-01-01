#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""TASK-060 光源批 2：gen_ue_blockout 光源生成的纯逻辑与假 unreal 测试。

覆盖：构建包顶层 lights[] 读取、壁灯安装高度 / 朝向、点光源参数与偏移、
按 blocks 的隐藏碰撞盒（壁灯不加）、幂等清理、回读报告落盘。
"""

from __future__ import annotations

import importlib
import json
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))


class Vec:
    def __init__(self, x=0.0, y=0.0, z=0.0):
        self.x, self.y, self.z = float(x), float(y), float(z)


class Rot:
    # 与真机一致：关键字 pitch/yaw/roll；位置参数顺序 (roll, pitch, yaw)
    def __init__(self, roll=0.0, pitch=0.0, yaw=0.0):
        self.roll, self.pitch, self.yaw = float(roll), float(pitch), float(yaw)


class Color:
    def __init__(self, r=0.0, g=0.0, b=0.0, a=1.0):
        self.r, self.g, self.b, self.a = r, g, b, a


class Name(str):
    pass


class FakeComp:
    def __init__(self):
        self.props = {}
        self.mesh = None
        self.scale = Vec(1, 1, 1)
        self.materials = {}
        self.visible = True
        self.collision_enabled = None

    def set_static_mesh(self, mesh):
        self.mesh = mesh

    def set_world_scale3d(self, value):
        self.scale = value

    def set_material(self, idx, mat):
        self.materials[idx] = mat

    def get_material(self, idx):
        return self.materials.get(idx)

    def set_collision_profile_name(self, name):
        self.props["collision_profile_name"] = name

    def set_collision_enabled(self, value):
        self.collision_enabled = value

    def get_collision_enabled(self):
        return self.collision_enabled

    def set_visibility(self, visible, propagate=False):
        self.visible = bool(visible)

    def is_visible(self):
        return self.visible

    def set_editor_property(self, name, value):
        self.props[name] = value

    def get_editor_property(self, name):
        return self.props.get(name)

    def set_mobility(self, value):
        self.props["mobility"] = value


class FakeStaticMeshActor:
    def __init__(self, location, rotation):
        self.location = location
        self.rotation = rotation
        self.tags = []
        self.label = ""
        self.folder = ""
        self.static_mesh_component = FakeComp()
        self.enable_collision = True
        self.hidden = False

    def get_actor_label(self):
        return self.label

    def set_actor_label(self, label):
        self.label = label

    def set_folder_path(self, path):
        self.folder = path

    def get_actor_location(self):
        return self.location

    def get_actor_rotation(self):
        return self.rotation

    def set_actor_enable_collision(self, enabled):
        self.enable_collision = bool(enabled)

    def set_actor_hidden_in_game(self, hidden):
        self.hidden = bool(hidden)


class FakePointLightComponent(FakeComp):
    pass


class FakePointLight:
    def __init__(self, location, rotation):
        self.location = location
        self.rotation = rotation
        self.tags = []
        self.label = ""
        self.folder = ""
        self.comp = FakePointLightComponent()

    def get_component_by_class(self, cls):
        return self.comp

    def get_actor_label(self):
        return self.label

    def set_actor_label(self, label):
        self.label = label

    def set_folder_path(self, path):
        self.folder = path


class FakeClass:
    def __init__(self, name):
        self.name = name

    def get_name(self):
        return self.name


class FakeObj:
    def __init__(self, name):
        self.name = name

    def get_name(self):
        return self.name

    def get_class(self):
        return FakeClass("Obj")

    def get_editor_property(self, name):
        return getattr(self, name)

    def get_path_name(self):
        return "/Game/Fake/" + self.name


class FakeMaterialSlot:
    def __init__(self, slot, mat):
        self.material_slot_name = slot
        self.material_interface = FakeObj(mat) if mat else None

    def get_editor_property(self, name):
        return getattr(self, name)


class FakeMesh(FakeObj):
    def __init__(self, name, slots):
        super().__init__(name)
        self.static_materials = [FakeMaterialSlot(s, m) for s, m in slots]

    def get_class(self):
        return FakeClass("StaticMesh")


class ActorSubsystem:
    def __init__(self):
        self.actors = []

    def spawn_actor_from_class(self, cls, location, rotation):
        actor = cls(location, rotation)
        self.actors.append(actor)
        return actor

    def get_all_level_actors(self):
        return list(self.actors)

    def destroy_actor(self, actor):
        if actor in self.actors:
            self.actors.remove(actor)
        return True


class LevelSubsystem:
    def load_level(self, path):
        return True

    def save_current_level(self):
        return True


_ACTOR_SUBSYS = ActorSubsystem()


def make_fake_unreal():
    module = types.ModuleType("unreal")
    module.Vector = Vec
    module.Rotator = Rot
    module.Color = Color
    module.Name = Name
    module.StaticMeshActor = FakeStaticMeshActor
    module.PointLight = FakePointLight
    module.PointLightComponent = FakePointLightComponent
    module.ComponentMobility = types.SimpleNamespace(MOVABLE="MOVABLE")
    module.LightUnits = types.SimpleNamespace(CANDELAS="CANDELAS")
    module.CollisionEnabled = types.SimpleNamespace(NO_COLLISION="NO_COLLISION",
                                                    QUERY_AND_PHYSICS="QUERY_AND_PHYSICS")
    module.EditorAssetLibrary = types.SimpleNamespace(
        load_blueprint_class=lambda p: "BP:" + p.split("/")[-1],
        does_directory_exist=lambda p: True,
        make_directory=lambda p: True,
        does_asset_exist=lambda p: False,
    )
    module.EditorActorSubsystem = ActorSubsystem
    module.LevelEditorSubsystem = LevelSubsystem
    module.log = lambda message: None
    module.log_warning = lambda message: None
    module.log_error = lambda message: None
    module.load_asset = lambda path: FakeObj("cube") if "Cube" in str(path) else None
    module.get_editor_subsystem = lambda cls: _ACTOR_SUBSYS if cls is ActorSubsystem else LevelSubsystem()
    return module


def load_generator():
    sys.modules["unreal"] = make_fake_unreal()
    if "gen_ue_blockout" in sys.modules:
        del sys.modules["gen_ue_blockout"]
    return importlib.import_module("gen_ue_blockout")


def package_items():
    return [
        {"id": "M901", "type": "street_lamp", "style": "default",
         "model": "builtin.light.street_lamp_a", "pos": [8.0, 0.0, 0.4], "rot": 0.0,
         "mount": "ground", "mountHeightM": 0.0, "blocks": True,
         "light": {"intensityCd": 60.0, "color": [255, 190, 95], "rangeM": 8.0}},
        {"id": "M902", "type": "bollard", "style": "default",
         "model": "builtin.light.bollard_a", "pos": [12.0, -6.0, 0.4], "rot": 90.0,
         "mount": "ground", "mountHeightM": 0.0, "blocks": True,
         "light": {"intensityCd": 7.0, "color": [255, 190, 95], "rangeM": 4.0}},
        {"id": "M903", "type": "campfire", "style": "default",
         "model": "builtin.light.campfire_a", "pos": [16.0, 5.0, 0.4], "rot": 0.0,
         "mount": "ground", "mountHeightM": 0.0, "blocks": True,
         "light": {"intensityCd": 8.0, "color": [255, 110, 35], "rangeM": 7.0}},
        {"id": "M904", "type": "wall_light", "style": "lamp",
         "model": "builtin.light.wall_lamp_a", "pos": [6.0, 9.0, 0.4], "rot": 270.0,
         "mount": "wall", "mountHeightM": 2.4, "blocks": False,
         "light": {"intensityCd": 9.0, "color": [120, 200, 255], "rangeM": 6.0},
         "host": {"tool": "S2", "side": "n", "seg": 0, "t": 0.2}},
        {"id": "M905", "type": "wall_light", "style": "torch",
         "model": "builtin.light.wall_torch_a", "pos": [24.0, 9.0, 0.4], "rot": 270.0,
         "mount": "wall", "mountHeightM": 2.2, "blocks": False,
         "light": {"intensityCd": 6.0, "color": [255, 110, 35], "rangeM": 5.0},
         "host": {"tool": "S2", "side": "n", "seg": 0, "t": 0.8}},
    ]


MODEL_SLOTS = {
    "builtin.light.street_lamp_a": [("lamp_iron", "lamp_iron"), ("lamp_glow", "lamp_glow")],
    "builtin.light.bollard_a": [("bollard_stone", "bollard_stone"), ("lamp_glow", "lamp_glow")],
    "builtin.light.wall_lamp_a": [("wall_iron", "wall_iron"), ("lamp_glow", "lamp_glow")],
    "builtin.light.wall_torch_a": [("torch_wood", "torch_wood"), ("fire_glow", "fire_glow")],
    "builtin.light.campfire_a": [("fire_wood", "fire_wood"), ("fire_glow", "fire_glow")],
}


class LightsTest(unittest.TestCase):
    def setUp(self):
        global _ACTOR_SUBSYS
        _ACTOR_SUBSYS = ActorSubsystem()
        self.mod = load_generator()
        self.mod._warnings.clear()
        self.mod._errors.clear()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.pkg_path = os.path.join(self.tmp.name, "L01V_构建包.json")
        with open(self.pkg_path, "w", encoding="utf-8") as handle:
            json.dump({"schema": "level-whitebox-build/1", "lights": package_items()}, handle,
                      ensure_ascii=False)
        self.level_doc = {"_source": "package", "_path": self.pkg_path,
                          "_packageHash": "HASH", "meta": {"levelId": "L01V"}}
        self.mod._import_light_mesh = lambda model_id: (
            FakeMesh(model_id, MODEL_SLOTS[model_id]), "/Game/Fake/" + model_id, "sha", "/Game/Fake")
        self.mod._ensure_light_material = lambda key: (FakeObj("M_LightGlow_" + key), False)
        self.env = os.environ.pop("LW_LIGHT_REPORT", None)

    def tearDown(self):
        if self.env is not None:
            os.environ["LW_LIGHT_REPORT"] = self.env

    def test_lights_from_package_only_for_package_source(self):
        self.assertEqual(5, len(self.mod.lights_from_package(self.level_doc)))
        # level.json 来源没有 lights[]，不二次推导
        self.assertEqual([], self.mod.lights_from_package({"_source": "level", "_path": "x"}))
        # 光参数来自构建包（不读 light-types.json 覆盖）
        items = self.mod.lights_from_package(self.level_doc)
        override = [i for i in items if i["id"] == "M904"][0]
        self.assertEqual(override["light"], {"intensityCd": 9.0, "color": [120, 200, 255], "rangeM": 6.0})

    def test_install_location_wall_adds_mount_height(self):
        wall = package_items()[3]
        self.assertEqual([6.0, 9.0, 2.8], self.mod.light_install_location_m(wall))
        ground = package_items()[0]
        self.assertEqual([8.0, 0.0, 0.4], self.mod.light_install_location_m(ground))

    def test_rotate_offset_follows_ccw_rot(self):
        off = self.mod._light_rotate_offset((0.21, 0.0, 3.34), 180.0)
        self.assertAlmostEqual(-0.21, off[0], places=6)
        self.assertAlmostEqual(0.0, off[1], places=6)
        self.assertAlmostEqual(3.34, off[2], places=6)
        off90 = self.mod._light_rotate_offset((-0.30, 0.0, 1.80), 90.0)
        self.assertAlmostEqual(0.0, off90[0], places=6)
        self.assertAlmostEqual(-0.30, off90[1], places=6)

    def test_model_specs_cover_five_models_and_wall_has_no_collision(self):
        self.assertEqual(5, len(self.mod.LIGHT_MODEL_SPECS))
        for mid in ("builtin.light.wall_lamp_a", "builtin.light.wall_torch_a"):
            self.assertIsNone(self.mod.LIGHT_MODEL_SPECS[mid]["collision"])
        self.assertEqual((0.32, 0.32, 3.60),
                         self.mod.LIGHT_MODEL_SPECS["builtin.light.street_lamp_a"]["collision"]["size"])
        self.assertEqual((0.50, 0.50, 0.80),
                         self.mod.LIGHT_MODEL_SPECS["builtin.light.bollard_a"]["collision"]["size"])
        self.assertEqual((1.00, 1.00, 0.60),
                         self.mod.LIGHT_MODEL_SPECS["builtin.light.campfire_a"]["collision"]["size"])

    def test_place_lights_creates_models_points_and_boxes(self):
        config = {"levelPath": "/Game/Whitebox/L_WB_LightVerify", "deleteBeforeGenerate": True}
        report = self.mod.place_lights(config, self.level_doc, "b1", "L01V")
        self.assertEqual(5, report["packageLights"])
        self.assertEqual(5, report["generated"])
        self.assertEqual([], report["errors"])
        self.assertTrue(os.path.exists(os.path.join(self.tmp.name, "L01V_光源报告.json")))

        actors = _ACTOR_SUBSYS.actors
        tagged = [a for a in actors if "LW_GEN_LIGHT" in [str(t) for t in a.tags]]
        self.assertEqual(len(tagged), len(actors))
        models = [a for a in actors if isinstance(a, FakeStaticMeshActor) and a.label.startswith("LIGHT_")]
        models = [a for a in models if not a.label.startswith("LIGHT_col_")]
        points = [a for a in actors if isinstance(a, FakePointLight)]
        boxes = [a for a in actors if isinstance(a, FakeStaticMeshActor) and a.label.startswith("LIGHT_col_")]
        self.assertEqual(5, len(models))
        self.assertEqual(5, len(points))
        # blocks=true 的地面三种有碰撞盒，壁灯无碰撞盒
        self.assertEqual(3, len(boxes))
        self.assertEqual([], [b for b in boxes if "M904" in b.label or "M905" in b.label])

        by_label = {a.label: a for a in actors}
        # 壁灯贴墙高度 = pos.z + mountHeightM（2.4 / 2.2）
        wall_lamp = by_label["LIGHT_M904"]
        self.assertAlmostEqual(6.0 * 100.0, wall_lamp.location.x)
        self.assertAlmostEqual(9.0 * 100.0, wall_lamp.location.y)
        self.assertAlmostEqual(2.8 * 100.0, wall_lamp.location.z)
        self.assertAlmostEqual(270.0, wall_lamp.rotation.yaw)
        # 锚点按 wall-bottom-center：不按底面中心回正（actor 就在落点）
        wall_torch = by_label["LIGHT_M905"]
        self.assertAlmostEqual(2.6 * 100.0, wall_torch.location.z)
        # 模型 actor 一律关碰撞，带自发光材质替换
        for label in ("LIGHT_M901", "LIGHT_M904", "LIGHT_M905"):
            comp = by_label[label].static_mesh_component
            self.assertEqual("NO_COLLISION", comp.get_collision_enabled())
            self.assertEqual("M_LightGlow_warm" if label != "LIGHT_M905" else "M_LightGlow_orange",
                             comp.get_material(1).get_name())
        # 点光源：参数来自构建包（含覆盖值），颜色用关键字参数，偏移随 yaw
        pl = by_label["LIGHT_src_M904"].comp
        self.assertEqual("CANDELAS", pl.get_editor_property("intensity_units"))
        self.assertAlmostEqual(9.0, pl.get_editor_property("intensity"))
        self.assertAlmostEqual(600.0, pl.get_editor_property("attenuation_radius"))
        col = pl.get_editor_property("light_color")
        self.assertEqual((120, 200, 255, 255), (col.r, col.g, col.b, col.a))
        # 壁灯点光源：本地 +X 0.55 m 随 yaw=270 转到世界 -Y
        src = by_label["LIGHT_src_M904"]
        self.assertAlmostEqual(6.0 * 100.0, src.location.x, places=3)
        self.assertAlmostEqual(9.0 * 100.0 - 55.0, src.location.y, places=3)
        self.assertAlmostEqual(2.8 * 100.0 + 26.0, src.location.z, places=3)
        # 路灯（yaw=0）点光源在本地 +X 0.21 / z 3.34；碰撞盒中心偏移 (-0.30, 0, 1.80)
        self.assertAlmostEqual(8.0 * 100.0 + 21.0, by_label["LIGHT_src_M901"].location.x, places=3)
        self.assertAlmostEqual(0.4 * 100.0 + 334.0, by_label["LIGHT_src_M901"].location.z, places=3)
        box = by_label["LIGHT_col_M901"]
        self.assertAlmostEqual(8.0 * 100.0 - 30.0, box.location.x, places=3)
        self.assertAlmostEqual(0.4 * 100.0 + 180.0, box.location.z, places=3)
        self.assertEqual("QUERY_AND_PHYSICS", box.static_mesh_component.get_collision_enabled())
        self.assertEqual("BlockAll", box.static_mesh_component.get_editor_property("collision_profile_name"))
        self.assertFalse(box.static_mesh_component.is_visible())
        # 矮柱灯 yaw=90：碰撞盒本地偏移 (0,0,0.40) 无 XY；点光源 (0,0,0.96)
        self.assertAlmostEqual(0.4 * 100.0 + 96.0, by_label["LIGHT_src_M902"].location.z, places=3)
        # 报告行包含可逐项比对的读回字段
        row = [r for r in report["lights"] if r["id"] == "M904"][0]
        self.assertEqual([600.0, 900.0, 280.0], row["modelActor"]["locationCm"])
        self.assertEqual(270.0, row["modelActor"]["yaw"])
        self.assertEqual("NO_COLLISION", row["modelActor"]["collision"])
        self.assertEqual([1], row["modelActor"]["glowSlots"])
        self.assertIsNone(row["collision"])

    def test_place_lights_is_idempotent(self):
        config = {"levelPath": "/Game/Whitebox/L_WB_LightVerify", "deleteBeforeGenerate": True}
        first = self.mod.place_lights(config, self.level_doc, "b1", "L01V")
        count_first = len(_ACTOR_SUBSYS.actors)
        labels_first = sorted(a.label for a in _ACTOR_SUBSYS.actors)
        second = self.mod.place_lights(config, self.level_doc, "b2", "L01V")
        self.assertEqual(first["generated"], second["generated"])
        self.assertEqual(second["cleared"], count_first)
        self.assertEqual(count_first, len(_ACTOR_SUBSYS.actors))
        self.assertEqual(labels_first, sorted(a.label for a in _ACTOR_SUBSYS.actors))

    def test_unknown_model_reported_not_silently_skipped(self):
        items = package_items() + [{"id": "M999", "type": "street_lamp", "style": "default",
                                    "model": "builtin.light.unknown_x", "pos": [0, 0, 0], "rot": 0,
                                    "mount": "ground", "mountHeightM": 0, "blocks": False,
                                    "light": {"intensityCd": 1.0, "color": [255, 255, 255], "rangeM": 1.0}}]
        with open(self.pkg_path, "w", encoding="utf-8") as handle:
            json.dump({"schema": "level-whitebox-build/1", "lights": items}, handle, ensure_ascii=False)
        config = {"levelPath": "/Game/Whitebox/L_WB_LightVerify", "deleteBeforeGenerate": True}
        report = self.mod.place_lights(config, self.level_doc, "b1", "L01V")
        self.assertEqual(6, report["packageLights"])
        self.assertEqual(5, report["generated"])
        self.assertEqual(1, len(report["errors"]))
        self.assertFalse([r for r in report["lights"] if r["id"] == "M999"][0]["ok"])


if __name__ == "__main__":
    unittest.main(verbosity=2)

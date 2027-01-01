# -*- coding: utf-8 -*-
"""机关占位分拣与属性读写 helper（scripts/mechanism_spawn.py）单测。"""

import json
import sys
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_package as bp  # noqa: E402
import mechanism_spawn as ms  # noqa: E402

D01 = ROOT / "tests" / "fixtures" / "D01_Level.json"


def d01_placeholders():
    with D01.open(encoding="utf-8-sig") as fh:
        doc = json.load(fh)
    return bp.build(doc)["placeholders"]


class UPropertyNameTest(unittest.TestCase):
    def test_plain_keys(self):
        self.assertEqual("DoorWidth", ms.uproperty_name("door_width"))
        self.assertEqual("BridgeLength", ms.uproperty_name("bridge_length"))
        self.assertEqual("TargetId", ms.uproperty_name("target_id"))
        self.assertEqual("Size", ms.uproperty_name("size"))
        self.assertEqual("RequiredMeans", ms.uproperty_name("required_means"))
        self.assertEqual("", ms.uproperty_name(""))


class PropAccessTest(unittest.TestCase):
    class FakeActor:
        def __init__(self):
            self.props = {}

        def set_editor_property(self, name, value):
            self.props[name] = value

        def get_editor_property(self, name):
            if name in self.props:
                return self.props[name]
            raise KeyError(name)

    def test_candidates_cover_camel_snake_and_bool_prefix(self):
        self.assertEqual(["DoorWidth", "door_width"], ms.prop_candidates("DoorWidth"))
        self.assertEqual(["bOpenFromPositiveY", "b_open_from_positive_y", "open_from_positive_y"],
                         ms.prop_candidates("bOpenFromPositiveY"))
        self.assertEqual([], ms.prop_candidates(""))

    def test_set_and_read(self):
        actor = self.FakeActor()
        self.assertTrue(ms.set_prop(actor, "bOpenFromPositiveY", True))
        self.assertIs(True, ms.read_prop(actor, "bOpenFromPositiveY"))

    def test_read_missing_raises(self):
        with self.assertRaises(KeyError):
            ms.read_prop(self.FakeActor(), "Missing")


class EnumHelpersTest(unittest.TestCase):
    def test_enum_type_name(self):
        self.assertEqual("EWBClimbEnterMode", ms.enum_type_name("EnterMode"))
        self.assertEqual("", ms.enum_type_name("Height"))

    def test_value_name(self):
        self.assertEqual("auto", ms.value_name("Auto"))

        class FakeEnumValue:
            name = "AUTO"

        self.assertEqual("auto", ms.value_name(FakeEnumValue()))

    def test_resolve_enum(self):
        class FakeEnum:
            AUTO = "ENUM:Auto"
            KEY = "ENUM:Key"

        fake_unreal = types.SimpleNamespace(EWBClimbEnterMode=FakeEnum)
        self.assertEqual("ENUM:Auto", ms.resolve_enum(fake_unreal, "EnterMode", "auto"))
        self.assertEqual("ENUM:Key", ms.resolve_enum(fake_unreal, "EnterMode", "Key"))
        self.assertIsNone(ms.resolve_enum(fake_unreal, "EnterMode", "nope"))
        self.assertIsNone(ms.resolve_enum(fake_unreal, "Height", "auto"))
        self.assertIsNone(ms.resolve_enum(None, "EnterMode", "auto"))


class ConvertValueTest(unittest.TestCase):
    def test_known_types(self):
        self.assertEqual(190.0, ms.convert_value("number", "190"))
        self.assertIs(True, ms.convert_value("bool", 1))
        self.assertEqual([200.0, 200.0, 200.0], ms.convert_value("size3", [200, 200, 200]))
        self.assertEqual("auto", ms.convert_value("enum", "AUTO", ["auto", "key"]))

    def test_bad_values(self):
        self.assertIsNone(ms.convert_value("size3", [1, 2]))
        self.assertIsNone(ms.convert_value("enum", "nope", ["auto"]))
        self.assertIsNone(ms.convert_value("enum", "", ["auto"]))


class LabelFolderTest(unittest.TestCase):
    def test_label_and_folder(self):
        self.assertEqual("A1_MECH_M110", ms.label_for("A1", "M110"))
        self.assertEqual("WB/A1/MECH", ms.folder_for("A1"))


class SplitPlaceholdersTest(unittest.TestCase):
    def test_mechanism_placeholder_skips_as_device(self):
        item = {"class": "mechanism", "kind": "challenge", "id": "M1", "areaId": "A1"}
        split = ms.split_placeholders([item])
        self.assertEqual([], split["spawn"])
        self.assertEqual([], split["fallback"])
        self.assertEqual([{"item": item, "reason": "device"}], split["skip"])

    def test_mechanism_with_old_type_still_skips(self):
        item = {"class": "mechanism", "dtype": "water", "mtype": "water", "id": "M2", "areaId": "A1"}
        split = ms.split_placeholders([item])
        self.assertEqual([], split["spawn"])
        self.assertEqual([], split["fallback"])
        self.assertEqual([{"item": item, "reason": "device"}], split["skip"])

    def test_other_classes_go_placeholder(self):
        items = [{"class": "enemy", "id": "E1"}, {"class": "scene", "id": "S1"},
                 {"class": "npc", "id": "N1"}]
        split = ms.split_placeholders(items)
        self.assertEqual([], split["spawn"])
        self.assertEqual([], split["fallback"])
        self.assertEqual(["placeholder"] * 3, [entry["reason"] for entry in split["skip"]])
        self.assertEqual(items, [entry["item"] for entry in split["skip"]])

    def test_non_dict_items_ignored(self):
        split = ms.split_placeholders([None, "x", {"class": "enemy", "id": "E1"}])
        self.assertEqual(1, len(split["skip"]))

    def test_current_d01_data_has_no_spawn_or_fallback(self):
        split = ms.split_placeholders(d01_placeholders())
        self.assertEqual([], split["spawn"])
        self.assertEqual([], split["fallback"])
        self.assertTrue(split["skip"])
        self.assertTrue(all(entry["reason"] == "placeholder" for entry in split["skip"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)

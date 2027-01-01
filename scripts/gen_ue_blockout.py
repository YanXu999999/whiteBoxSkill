# -*- coding: utf-8 -*-
"""在 Unreal Editor 内运行：按 level.json 生成 / 更新 Blockout 白盒。

运行方式（二选一）：
1. 编辑器菜单 Tools → Execute Python Script…，选择本文件。
2. 命令行：UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript -script="<本文件>"

依赖：
- 工程启用 BlockoutToolsPlugin 与 PythonScriptPlugin
- 工程根目录下有 BuildWhiteboxTool/level-whitebox.config.json（可用 scripts/env_check.py --write-config 生成）

设计原则：
- 幂等：只清理带 tag 的本工具 actor；重复执行不会堆叠。
- 尺寸不靠猜：先按已知属性设尺寸，再用实际 bounds 纠偏；未知类型退化为缩放。
- 一出错就写报告，不静默跳过。
"""

import json
import math
import os
import re
import sys
import time
import traceback

import unreal  # type: ignore  # 仅存在于 UE 内

# 脚本目录进 sys.path：UE 的 -run=pythonscript 不保证把脚本目录加进去
_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
import blockout_text as btext  # noqa: E402  地面文字的文案 / 折行 / 资产命名（纯数据层，TASK-055）
import build_package as bpkg  # noqa: E402  概念图标记 → 3D UI 的输入（纯数据层）
import concept_card_missing as concept_missing  # noqa: E402  缺图占位卡的 PNG（内嵌）
import level_source  # noqa: E402  构建包 / level.json 的唯一读取入口
import mechanism_spawn  # noqa: E402  占位分拣 / 属性读写
import model_library as model_refs  # noqa: E402  模型库（光源模型路径 / sha 工具）
import sunlight_spec  # noqa: E402  整关自然光：参数解析 / 太阳摆位换算 / 回读（纯逻辑层，2026-12-27）
import terrain_ue  # noqa: E402  地形（山 / 水 / 瀑布）期望值唯一真值（TASK-066 §6.1）

TAG = "LW_GEN"
# 3c：山体（可见网格 + 隐形碰撞代理）独立 tag；不打 config.tag，便于 drift / validate / 冒烟分桶。
MOUNTAIN_TAG = "LW_GEN_MOUNTAIN"
PLAYER_START_TAG = level_source.PLAYER_START_TAG
_REPORT_MD_NAME = "白盒报告.md"
DEFAULT_CONFIG = {
    "configVersion": 1,
    "projectDir": "",
    "engineRoot": "",
    "engineVersion": "",
    "levelJson": "BuildWhiteboxTool/L01_Level.json",
    "buildPackage": "",
    "levelPath": "/Game/Whitebox/L_WB_L01",
    "blockoutRoot": "/BlockoutToolsPlugin/Blueprints",
    "naming": {
        "labelTemplate": "{area}_{kind}_{id}",
        "folderTemplate": "WB/{area}/{kind}",
    },
    "tag": TAG,
    "deleteBeforeGenerate": True,
    "snapCm": 10,
    # TASK-055：地面文字的渲染方式。`texture`（默认）= PIL 渲 PNG → 贴图 → 地面平面；
    # `textrender` = TASK-049 起的 TextRenderActor 老路径（保留、不删，可回归）。
    "blockoutTextMode": "texture",
    # 贴图文字的清单（render_mech_text.py 产出：每条文字的文案 / 折行 / 像素尺寸）
    "blockoutTextManifest": "BuildWhiteboxTool/文字/manifest.json",
}

# kind → (蓝图资产名, 尺寸属性名)；属性名 None 表示用缩放兜底
KIND_MAP = {
    "floor": ("Blockout_Box", "BoxSize"),
    "platform": ("Blockout_Box", "BoxSize"),
    "wall": ("Blockout_Box", "BoxSize"),
    "prop": ("Blockout_Box", "BoxSize"),
    "ramp": ("Blockout_Ramp", "RampSize"),
    "stair": ("Blockout_Stairs_Linear", "StairsSize"),
    "doorway": ("Blockout_Doorway", "DoorwaySize"),
    "window": ("Blockout_Window", "WindowSize"),
    "bridge": ("Blockout_Box", "BoxSize"),
    "railing": ("Blockout_Railing", "Size"),
    "door": ("Blockout_Box", "BoxSize"),
    "cylinder": ("Blockout_Cylinder", "CylinderSize"),
    "cone": ("Blockout_Cone", "ConeSize"),
    "cube": ("Blockout_Box", "BoxSize"),
    "porch": ("Blockout_Box", "BoxSize"),
    "ledge": ("Blockout_Box", "BoxSize"),
    # 剔除是工作台编辑标记（挖掉的几何已经在墙 / 栏杆里）；主循环跳过它，不生成任何 actor。
    "cut": ("Blockout_Box", "BoxSize"),
    # 山体（3c）：不再走 Blockout 占位 / WBTerrainMountain；带 mesh + collision 的 shape 走
    # place_shape → place_mesh_shape 的网格路径（可见网格 NoCollision + 隐形 BlockAll 代理）。
    # 天花板：工作台不手搭；构建包按每个房间的墙顶生成，输出到引擎时作为普通方块落到关卡里。
    "ceiling": ("Blockout_Box", "BoxSize"),
}

SIZE_PROP_CANDIDATES = (
    "BoxSize", "RampSize", "StairsSize", "DoorwaySize",
    "WindowSize", "CylinderSize", "ConeSize", "SphereSize", "Size", "SkewboxSize",
)

# obb 角点顺序，与 workbench/src/shared/obb.js 一致：(su, sv, sw) 枚举。
OBB_CORNER_SIGNS = (
    (-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
    (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1),
)

# 三类占位（机关 / 敌人 / 场景）用的体块：只做"看得见、认得出、能选中"，不承载玩法。
# 尺寸属性名不确定也没关系：set_size_property 返回 None 时退回缩放纠偏。
PLACEHOLDER_KIND_MAP = {
    "cylinder": ("Blockout_Cylinder", "CylinderSize"),
    "cone": ("Blockout_Cone", "ConeSize"),
    "box": ("Blockout_Box", "BoxSize"),
}

LOG_PREFIX = "[level-whitebox] "
_warnings = []
_errors = []
# 本轮是不是新建了关卡（新建的空关卡没有灯，要补背景光才能截图 / 看路）
_level_created = False


# --------------------------------------------------------------------------
# 基础
# --------------------------------------------------------------------------

def log(message):
    unreal.log(LOG_PREFIX + str(message))


def warn(message):
    _warnings.append(str(message))
    unreal.log_warning(LOG_PREFIX + str(message))


def error(message):
    _errors.append(str(message))
    unreal.log_error(LOG_PREFIX + str(message))


def project_dir():
    return unreal.Paths.project_dir().replace("\\", "/").rstrip("/")


def config_path():
    explicit = os.environ.get("LW_CONFIG")
    if explicit:
        return explicit
    return project_dir() + "/BuildWhiteboxTool/level-whitebox.config.json"


def load_config():
    path = config_path()
    if not os.path.exists(path):
        raise RuntimeError(
            "找不到配置：%s\n请先运行 scripts/env_check.py --write-config 生成配置。" % path
        )
    with open(path, "r", encoding="utf-8-sig") as handle:
        config = json.load(handle)
    merged = json.loads(json.dumps(DEFAULT_CONFIG))
    merged.update(config or {})
    merged.setdefault("naming", DEFAULT_CONFIG["naming"])
    return merged


def load_level(config):
    return level_source.load_level(level_source.resolve_level_json(config, project_dir()))


def default_package_path(level_json_path):
    """`L01_Level.json` 旁边的 `L01_构建包.json`（build_package.py 的默认输出）。"""
    return level_source.default_package_path(level_json_path)


def _valid_box(box):
    return level_source.valid_box(box)


def load_package(config, level_json_path):
    """优先读引擎无关的构建包；没有就返回 None（回退 level.json）。

    构建包是唯一交接物：图元按 (区域, 类型, id) 排好、颜色已归一、带 packageHash。
    两个引擎读同一份，报告里记同一个哈希，出问题能对上。
    """
    path = level_source.package_path_for(config, project_dir(), level_json_path)
    return level_source.load_package(path, on_warn=warn)


def load_source(config):
    """读白盒数据：构建包优先，没有就退回 level.json。"""
    return level_source.load_source(config, project_dir(), on_warn=warn)


# --------------------------------------------------------------------------
# 关卡
# --------------------------------------------------------------------------

def level_subsystem():
    try:
        return unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    except Exception:
        return None


def ensure_level(config):
    global _level_created
    level_path = config["levelPath"]
    if not level_path.startswith("/Game/"):
        raise RuntimeError("levelPath 必须以 /Game/ 开头：%s" % level_path)

    folder = level_path.rsplit("/", 1)[0]
    if not unreal.EditorAssetLibrary.does_directory_exist(folder):
        unreal.EditorAssetLibrary.make_directory(folder)
        log("创建资产目录 %s" % folder)

    subsys = level_subsystem()
    exists = unreal.EditorAssetLibrary.does_asset_exist(level_path)
    if exists:
        if subsys is not None and hasattr(subsys, "load_level"):
            subsys.load_level(level_path)
        log("打开已有关卡 %s" % level_path)
    else:
        if subsys is None or not hasattr(subsys, "new_level"):
            raise RuntimeError("当前引擎没有 LevelEditorSubsystem.new_level，请手动新建空关卡后重试")
        ok = subsys.new_level(level_path)
        if not ok:
            raise RuntimeError("新建关卡失败：%s" % level_path)
        log("已新建关卡 %s" % level_path)
        _level_created = True
    return level_path


# --------------------------------------------------------------------------
# 类型
# --------------------------------------------------------------------------

def load_blockout_class(config, blueprint_name):
    root = config.get("blockoutRoot") or "/BlockoutToolsPlugin/Blueprints"
    asset_path = "%s/%s" % (root.rstrip("/"), blueprint_name)
    try:
        cls = unreal.EditorAssetLibrary.load_blueprint_class(asset_path)
        if cls:
            return cls
    except Exception:
        pass
    try:
        cls = unreal.load_class(None, asset_path + "." + blueprint_name + "_C")
        if cls:
            return cls
    except Exception:
        pass
    raise RuntimeError(
        "加载 Blockout 蓝图失败：%s\n请确认工程启用了 BlockoutToolsPlugin，且蓝图路径正确。" % asset_path
    )


# --------------------------------------------------------------------------
# 生成
# --------------------------------------------------------------------------

def actor_subsystem():
    try:
        return unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    except Exception:
        return None


def spawn(actor_class, location, rotation):
    subsys = actor_subsystem()
    if subsys is not None and hasattr(subsys, "spawn_actor_from_class"):
        return subsys.spawn_actor_from_class(actor_class, location, rotation)
    return unreal.EditorLevelLibrary.spawn_actor_from_class(actor_class, location, rotation)


def all_level_actors():
    subsys = actor_subsystem()
    if subsys is not None and hasattr(subsys, "get_all_level_actors"):
        return list(subsys.get_all_level_actors())
    return list(unreal.EditorLevelLibrary.get_all_level_actors())


def destroy_actor(actor):
    subsys = actor_subsystem()
    if subsys is not None and hasattr(subsys, "destroy_actor"):
        return subsys.destroy_actor(actor)
    return unreal.EditorLevelLibrary.destroy_actor(actor)


def actor_is_generated(actor, tag):
    try:
        for item in actor.tags:
            # 文字底板（TEXT_BACKPLATE_TAG）跟着生成物一起清掉：它不打 LW_GEN（避免被差异审计
            # 当成数据生成物），所以这里显式认一次，保证重跑幂等、不堆 actor。
            # 山体 actor 只打 MOUNTAIN_TAG（LW_GEN_MOUNTAIN），不清它重跑就会堆两份。
            if str(item) == tag or str(item) == TEXT_BACKPLATE_TAG or str(item) == MOUNTAIN_TAG:
                return True
    except Exception:
        pass
    label = ""
    try:
        label = actor.get_actor_label()
    except Exception:
        pass
    return False


def clear_generated(config):
    if not config.get("deleteBeforeGenerate", True):
        return 0
    tag = config.get("tag") or TAG
    removed = 0
    for actor in all_level_actors():
        try:
            if actor_is_generated(actor, tag):
                destroy_actor(actor)
                removed += 1
        except Exception as exc:
            warn("清理 actor 失败：%s（%s）" % (actor, exc))
    if removed:
        log("已清理上一批生成物 %d 个" % removed)
    return removed


def set_tag(actor, tag, batch, level_id):
    try:
        actor.tags.append(unreal.Name(tag))
        actor.tags.append(unreal.Name("LW_BATCH_" + batch))
        actor.tags.append(unreal.Name("LW_LEVEL_" + str(level_id)))
    except Exception:
        pass


def set_folder(actor, path):
    try:
        actor.set_folder_path(path)
    except Exception:
        pass


def set_label(actor, label):
    try:
        actor.set_actor_label(label)
    except Exception:
        pass


def bounds_of(actor):
    try:
        # 只算有碰撞的组件：Blockout Tools 的 actor 带 BillboardComponent（图标），
        # 会把包围盒撑到最小 256 cm，尺寸纠偏和回读都会跟着错（5.9 实测）。
        origin, extent = actor.get_actor_bounds(True)
        return origin, extent
    except Exception:
        return None, None


def set_size_property(actor, preferred, size_cm):
    candidates = []
    if preferred:
        candidates.append(preferred)
    for name in SIZE_PROP_CANDIDATES:
        if name not in candidates:
            candidates.append(name)
    for name in candidates:
        try:
            actor.set_editor_property(name, unreal.Vector(size_cm[0], size_cm[1], size_cm[2]))
            return name
        except Exception:
            continue
    return None


def rerun_construction(actor):
    # UE 5.9 的 BlockoutToolsParent 只有单数名 `rerun_construction_script`；
    # 旧版/其他蓝图可能用复数名。两者都试，都不行返回 False（调用方要退回缩放纠偏）。
    for name in ("rerun_construction_script", "rerun_construction_scripts"):
        method = getattr(actor, name, None)
        if not callable(method):
            continue
        try:
            method()
            return True
        except Exception:
            continue
    return False


def apply_color(actor, rgb):
    try:
        color = unreal.LinearColor(float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)
        top = unreal.LinearColor(float(rgb[0]) * 0.55, float(rgb[1]) * 0.55, float(rgb[2]) * 0.55, 1.0)
        actor.set_editor_property("BlockoutMaterialColor", color)
        actor.set_editor_property("BlockoutMaterialTopColor", top)
    except Exception:
        pass


def shape_center(box):
    return (
        (box[0] + box[1]) / 2.0,
        (box[2] + box[3]) / 2.0,
        (box[4] + box[5]) / 2.0,
    )


def shape_size(box):
    return (box[1] - box[0], box[3] - box[2], box[5] - box[4])


def _obb_ok(obb):
    """obb 结构校验，与 obb.js 的 isObb 同口径。"""
    if not isinstance(obb, dict):
        return False
    for key, positive in (("center", False), ("size", True)):
        values = obb.get(key)
        if not isinstance(values, (list, tuple)) or len(values) != 3:
            return False
        try:
            nums = [float(value) for value in values]
        except (TypeError, ValueError):
            return False
        if not all(math.isfinite(value) for value in nums):
            return False
        if positive and not all(value > 0 for value in nums):
            return False
    for key in ("yaw", "pitch"):
        try:
            value = float(obb.get(key))
        except (TypeError, ValueError):
            return False
        if not math.isfinite(value):
            return False
    # roll 可选（2026-12-13）：缺字段 = 0（老数据 / 坡道墙不受影响）。
    if obb.get("roll") is not None:
        try:
            value = float(obb.get("roll"))
        except (TypeError, ValueError):
            return False
        if not math.isfinite(value):
            return False
    return True


def _obb_corners(obb):
    """8 角点（米）。公式与 obb.js 逐字一致，角度用度→弧度。"""
    center = [float(value) for value in obb["center"]]
    half = [float(value) / 2.0 for value in obb["size"]]
    yaw = math.radians(float(obb["yaw"]))
    pitch = math.radians(float(obb["pitch"]))
    roll = math.radians(float(obb.get("roll") or 0.0))
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    u = (cy * cp, sy * cp, sp)
    v0 = (-sy, cy, 0.0)
    w0 = (-cy * sp, -sy * sp, cp)
    cr, sr = math.cos(roll), math.sin(roll)
    axes = (
        u,
        (v0[0] * cr + w0[0] * sr, v0[1] * cr + w0[1] * sr, v0[2] * cr + w0[2] * sr),
        (w0[0] * cr - v0[0] * sr, w0[1] * cr - v0[1] * sr, w0[2] * cr - v0[2] * sr),
    )
    out = []
    for su, sv, sw in OBB_CORNER_SIGNS:
        out.append(tuple(
            center[i]
            + su * half[0] * axes[0][i]
            + sv * half[1] * axes[1][i]
            + sw * half[2] * axes[2][i]
            for i in range(3)
        ))
    return out


def _obb_aabb(obb):
    """obb 的世界轴对齐包围盒 [x0,x1,y0,y1,z0,z1]（米）。"""
    corners = _obb_corners(obb)
    return [
        min(point[0] for point in corners), max(point[0] for point in corners),
        min(point[1] for point in corners), max(point[1] for point in corners),
        min(point[2] for point in corners), max(point[2] for point in corners),
    ]


def _hex_to_rgb(text):
    """`#rrggbb` → [r,g,b]（0–1）；不合规返回 None。"""
    if not isinstance(text, str) or len(text) != 7 or not text.startswith("#"):
        return None
    try:
        return [int(text[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]
    except ValueError:
        return None


def legend_color(legend, kind):
    """图例取色：level.json 是 `{color:[r,g,b]}`，构建包是 `"#rrggbb"`，两种都认。"""
    entry = (legend or {}).get(kind)
    if isinstance(entry, dict):
        color = entry.get("color")
        if isinstance(color, (list, tuple)) and len(color) == 3:
            return color
        return _hex_to_rgb(color)
    return _hex_to_rgb(entry)


def fit_actor(actor, center_cm, size_cm, used_prop, ramp_swap=False, size_feedback=True):
    """两轮 bounds 纠偏：先把尺寸校准，再把中心对齐。返回最终 used_prop（可能已降级）。

    size_feedback=False（obb 构件）：旋转后世界包围盒 ≠ 本地尺寸，按 bounds 纠尺寸会越纠越偏；
    只保留中心对齐（旋转盒的世界包围盒中心 = 盒中心）。
    """
    for _ in range(2):
        origin, extent = bounds_of(actor)
        if origin is None or extent is None:
            break
        actual = [max(0.01, extent.x * 2.0), max(0.01, extent.y * 2.0), max(0.01, extent.z * 2.0)]
        if size_feedback:
            if used_prop:
                ratios = [size_cm[i] / actual[i] for i in range(3)]
                if any(abs(r - 1.0) > 0.02 for r in ratios):
                    clamped = [min(2.0, max(0.5, r)) for r in ratios]
                    new_world = [size_cm[i] * clamped[i] for i in range(3)]
                    new_size = [new_world[1], new_world[0], new_world[2]] if ramp_swap else new_world
                    used_prop = set_size_property(actor, used_prop, new_size)
                    rerun_construction(actor)
            else:
                scale = actor.get_actor_scale3d()
                factor = [size_cm[i] / actual[i] for i in range(3)]
                local = [factor[1], factor[0], factor[2]] if ramp_swap else factor
                actor.set_actor_scale3d(unreal.Vector(
                    max(0.001, scale.x * local[0]),
                    max(0.001, scale.y * local[1]),
                    max(0.001, scale.z * local[2]),
                ))
        origin, extent = bounds_of(actor)
        if origin is None or extent is None:
            break
        location = actor.get_actor_location()
        offset = unreal.Vector(origin.x - location.x, origin.y - location.y, origin.z - location.z)
        actor.set_actor_location(
            unreal.Vector(center_cm[0] - offset.x, center_cm[1] - offset.y, center_cm[2] - offset.z),
            False, True,
        )
    return used_prop


def place_shape(config, shape, template, seq, level_id, batch, legend, dry_run=False):
    """按 AABB 或 obb（米）放置一个 Blockout actor，返回 (ok, detail)。"""
    kind = shape.get("kind")
    box = shape.get("aabb")
    # 2026-12-26：贴合轮廓 / 局部调整后的地面带三角网格（Box 无法表达）。
    if isinstance(shape.get("mesh"), dict):
        return place_mesh_shape(config, shape, seq, level_id, batch, legend, dry_run=dry_run)
    if kind not in KIND_MAP:
        return False, "未知 shape.kind：%s" % kind
    if not isinstance(box, (list, tuple)) or len(box) != 6:
        return False, "aabb 非法"

    # 带 obb 的构件：尺寸 / 中心 / 朝向（pitch, yaw）都来自 obb，aabb 只用于数据校验。
    obb = shape.get("obb")
    obb_mode = obb is not None
    if obb_mode and not _obb_ok(obb):
        return False, "obb 非法（center/size 三项、size > 0、yaw/pitch 有限数，roll 可选）"

    blueprint_name, size_prop = KIND_MAP[kind]
    cls = template.get(blueprint_name)
    if cls is None:
        cls = load_blockout_class(config, blueprint_name)
        template[blueprint_name] = cls

    if obb_mode:
        size_cm = [float(value) * 100.0 for value in obb["size"]]
        center_cm = [float(value) * 100.0 for value in obb["center"]]
    else:
        size_cm = [v * 100.0 for v in shape_size(box)]
        center_cm = [v * 100.0 for v in shape_center(box)]
    yaw = float(shape.get("rot", 0) or 0)
    # Blockout_Ramp 的坡向沿本地 +Y、RampSize 按本地轴序 (宽, 长, 高)：
    # 转 -90° 让坡向对齐世界 +X（blockout-ue.md 口径：默认沿 +X 上行，rot=180 反向）。
    # 不转的话坡会沿 Y 上行、AABB 还恰好对上，回读发现不了（5.9 真机踩过：58° 站变 21.8°）。
    # obb 构件的朝向已由 yaw / pitch 表达，不再套用坡道的 -90° 映射。
    ramp_swap = kind == "ramp" and not obb_mode
    # UE Python 的 Rotator 构造参数顺序是 (roll, pitch, yaw)：yaw 必须放第三个参数。
    # 曾写成 (0, yaw, 0)，yaw 落进 pitch，坡道「立起来侧躺」，bounds 纠偏追错轴把尺寸越纠越偏
    # （5.9 真机：R04/R07 偏差 800 cm）。实验证实 rerun_construction_script 不清旋转，无需事后补转。
    if obb_mode:
        # obb：Rotator 构造顺序是 (roll, pitch, yaw)。三个角与 obb.js 同一套组合
        # R = Rz(yaw)·Ry(−pitch)·Rx(roll)（2026-12-13 装饰三轴旋转加的 roll）。
        rotation = unreal.Rotator(
            float(obb.get("roll") or 0.0), float(obb["pitch"]), float(obb["yaw"]),
        )
    else:
        rotation = unreal.Rotator(0.0, 0.0, yaw - 90.0 if ramp_swap else yaw)

    if dry_run:
        return True, "dry-run"

    actor = spawn(cls, unreal.Vector(center_cm[0], center_cm[1], center_cm[2]), rotation)
    if actor is None:
        return False, "生成 actor 失败"

    area = shape.get("areaId", "NA")
    naming = config.get("naming") or {}
    label_tpl = naming.get("labelTemplate") or "{area}_{kind}_{id}"
    folder_tpl = naming.get("folderTemplate") or "WB/{area}/{kind}"
    label = label_tpl.format(area=area, kind=kind, seq=seq, id=shape.get("id") or "%03d" % seq)
    folder = folder_tpl.format(area=area, kind=kind)
    set_label(actor, label)
    set_folder(actor, folder)
    set_tag(actor, config.get("tag") or TAG, batch, level_id)

    color = legend_color(legend, kind)
    if color:
        apply_color(actor, color)

    prop_size = [size_cm[1], size_cm[0], size_cm[2]] if ramp_swap else size_cm
    used_prop = set_size_property(actor, size_prop, prop_size)
    if kind == "stair":
        try:
            # 新楼梯工具（2026-12-17）按实际踏步级数（水平长度 ÷ 单级步长）；老数据没有就按高差 ÷ 45 cm 兜底。
            raw_steps = shape.get("stairSteps")
            if isinstance(raw_steps, (int, float)) and not isinstance(raw_steps, bool) and raw_steps > 0:
                steps = max(1, int(round(raw_steps)))
            else:
                steps = max(2, int(round(size_cm[2] / 45.0)))
            actor.set_editor_property("NumberOfSteps", steps)
        except Exception:
            pass
    if used_prop and not rerun_construction(actor):
        # 重建构造脚本失败：尺寸属性改了也不会生效，退回 actor 缩放纠偏，别静默产出错尺寸
        warn("%s 无法重跑构造脚本，改用缩放纠偏" % (shape.get("id") or "?"))
        used_prop = None

    # obb：旋转后世界包围盒 ≠ 本地尺寸，禁止按 bounds 纠尺寸；中心对齐保留。
    used_prop = fit_actor(actor, center_cm, size_cm, used_prop, ramp_swap, size_feedback=not obb_mode)

    origin, extent = bounds_of(actor)
    if origin is not None and extent is not None:
        actual_cm = [extent.x * 2.0, extent.y * 2.0, extent.z * 2.0]
        # obb 构件与它自己的世界包围盒（各维跨度，米 ×100）比；本地 size 与旋转后的 bounds 不可比。
        if obb_mode:
            obb_box = _obb_aabb(obb)
            target_cm = [
                (obb_box[1] - obb_box[0]) * 100.0,
                (obb_box[3] - obb_box[2]) * 100.0,
                (obb_box[5] - obb_box[4]) * 100.0,
            ]
        else:
            target_cm = size_cm
        delta = max(abs(actual_cm[i] - target_cm[i]) for i in range(3))
        if delta > 2.0:
            warn("%s 尺寸偏差 %.1f cm（目标 %.0f×%.0f×%.0f）" % (
                label, delta, target_cm[0], target_cm[1], target_cm[2]))
    return True, label


def _mesh_buffers(vv, tt):
    """三角网格 → GeometryScriptSimpleMeshBuffers（逐三角面投影 UV，并翻 LH 索引）。"""
    vertices = []
    triangles = []
    uv0 = []
    for tri in tt:
        p0 = vv[int(tri[0])]
        p1 = vv[int(tri[1])]
        p2 = vv[int(tri[2])]
        ux = float(p1[0]) - float(p0[0]); uy = float(p1[1]) - float(p0[1]); uz = float(p1[2]) - float(p0[2])
        vx = float(p2[0]) - float(p0[0]); vy = float(p2[1]) - float(p0[1]); vz = float(p2[2]) - float(p0[2])
        nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx
        ax = abs(nx); ay = abs(ny); az = abs(nz)
        if az >= ax and az >= ay:
            proj = lambda p: (float(p[0]) * 0.01, float(p[1]) * 0.01)
        elif ax >= ay:
            proj = lambda p: (float(p[1]) * 0.01, float(p[2]) * 0.01)
        else:
            proj = lambda p: (float(p[0]) * 0.01, float(p[2]) * 0.01)
        base = len(vertices)
        # Unreal 是左手系：工作台（右手系）算出的逆时针顶面，在 UE 里要换 1/2 索引才朝上。
        # 不换的话顶面会被背面剔除，碰撞也只摸到楼板底面（UE 5.9 实测）。
        for idx in (int(tri[0]), int(tri[2]), int(tri[1])):
            p = vv[idx]
            vertices.append(unreal.Vector(float(p[0]) * 100.0, float(p[1]) * 100.0, float(p[2]) * 100.0))
            tu, tv = proj(p)
            uv0.append(unreal.Vector2D(tu, tv))
        triangles.append(unreal.IntVector(base, base + 1, base + 2))
    return unreal.GeometryScriptSimpleMeshBuffers(vertices=vertices, triangles=triangles, uv0=uv0)


def _create_mesh_asset(asset_path, vv, tt):
    """三角网格 → 动态网格 → 静态网格资产（CTF_USE_COMPLEX_AS_SIMPLE）。失败抛异常。"""
    buffers = _mesh_buffers(vv, tt)
    dynamic = unreal.DynamicMesh()
    result = unreal.GeometryScript_MeshEdits.append_buffers_to_mesh(dynamic, buffers)
    # 有的版本返回 (mesh, outcome)；有的直接改原 mesh。两种都兜住。
    if isinstance(result, tuple) and isinstance(result[0], unreal.DynamicMesh):
        dynamic = result[0]
    if unreal.EditorAssetLibrary.does_asset_exist(asset_path):
        unreal.EditorAssetLibrary.delete_asset(asset_path)
    options = unreal.GeometryScriptCreateNewStaticMeshAssetOptions(
        enable_collision=True,
        enable_nanite=False,
        enable_recompute_normals=True,
        enable_recompute_tangents=True,
    )
    try:
        options.set_editor_property("collision_mode", unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE)
    except Exception:
        pass
    asset, outcome = unreal.GeometryScript_NewAssetUtils.create_new_static_mesh_asset_from_mesh(
        dynamic, asset_path, options,
    )
    if asset is None:
        raise RuntimeError("创建静态网格资产失败：%s" % outcome)
    try:
        unreal.EditorAssetLibrary.save_loaded_asset(asset)
    except Exception:
        pass
    return asset


def _set_no_navigation(component):
    """显式声明组件不参与导航（山体 proxy 不生成 NavMesh 数据）。"""
    try:
        fn = getattr(component, "set_can_ever_affect_navigation", None)
        if callable(fn):
            fn(False)
        else:
            component.set_editor_property("can_ever_affect_navigation", False)
    except Exception:
        pass


def _spawn_mountain_collision_proxy(config, shape, seq, level_id, batch, base_label, folder,
                                    collision_mesh):
    """山体隐形阻挡代理：用 collision 网格生成独立 StaticMeshActor。

    - 碰撞：BlockAll + QUERY_AND_PHYSICS（挡人、挡物）；
    - 隐藏：不渲染、不投影、不参与距离场光照；
    - 不参与导航（山体不参与导航，沿用 blockout-ue.md §12 惯例）；
    - 与可见网格同打 LW_GEN_MOUNTAIN，便于 drift / validate 分桶。
    """
    cv = collision_mesh.get("v") if isinstance(collision_mesh, dict) else None
    ct = collision_mesh.get("t") if isinstance(collision_mesh, dict) else None
    if not isinstance(cv, list) or not isinstance(ct, list) or len(cv) < 3 or not ct:
        return False, "碰撞代理 collision 顶点 / 三角面为空"
    try:
        level_key = re.sub(r"[^0-9A-Za-z_]", "_", str(level_id or "level"))
        sid = re.sub(r"[^0-9A-Za-z_]", "_", str(shape.get("id") or seq))
        kind = re.sub(r"[^0-9A-Za-z_]", "_", str(shape.get("kind") or "mountain"))
        asset_path = "/Game/Whitebox/%s/Mesh/SM_%s_%s_COL" % (level_key, kind, sid)
        asset = _create_mesh_asset(asset_path, cv, ct)
        actor = spawn(unreal.StaticMeshActor, unreal.Vector(0.0, 0.0, 0.0), unreal.Rotator(0.0, 0.0, 0.0))
        if actor is None:
            return False, "生成山体碰撞代理 actor 失败"
        component = actor.static_mesh_component
        if component is None:
            return False, "山体碰撞代理 actor 没有 static_mesh_component"
        component.set_static_mesh(asset)
        label = base_label + "_COL"
        set_label(actor, label)
        set_folder(actor, folder)
        set_tag(actor, MOUNTAIN_TAG, batch, level_id)
        try:
            component.set_collision_profile_name("BlockAll")
            component.set_collision_enabled(unreal.CollisionEnabled.QUERY_AND_PHYSICS)
            actor.set_actor_enable_collision(True)
        except Exception as exc:
            warn("%s 设碰撞失败：%s" % (label, exc))
        try:
            component.set_visibility(False, True)
        except Exception as exc:
            warn("%s 隐藏碰撞代理失败：%s" % (label, exc))
        for prop, value in (("hidden_in_game", True), ("cast_shadow", False),
                            ("affect_distance_field_lighting", False)):
            try:
                component.set_editor_property(prop, value)
            except Exception:
                pass
        try:
            actor.set_actor_hidden_in_game(True)
        except Exception:
            pass
        _set_no_navigation(component)
        return True, label
    except Exception as exc:
        return False, "山体碰撞代理生成失败：%s" % exc


def place_mesh_shape(config, shape, seq, level_id, batch, legend, dry_run=False):
    """由三角网格生成 StaticMesh 资产并 spawn 成 StaticMeshActor（米→厘米）。

    依赖内置的 GeometryScripting 插件（工程 .uproject 里启用）。给带 mesh 的地面 / 连接面 /
    山体用；资产按「关卡 + shape id」固定路径出到 /Game/Whitebox/<关卡>/Mesh/，重跑时删旧建新。

    山体（shape 带 collision）：可见网格只作外观 —— **关闭碰撞**（NoCollision），阻挡完全交给
    额外 spawn 的隐形代理（collision 网格、BlockAll、隐藏、不投影、不参与导航）；
    可见 + 隐形都打 MOUNTAIN_TAG（LW_GEN_MOUNTAIN），不打 config.tag。
    """
    if not hasattr(unreal, "GeometryScript_MeshEdits") or not hasattr(unreal, "GeometryScript_NewAssetUtils"):
        return False, "三角网格地面需要启用 GeometryScripting 插件"
    mesh_data = shape.get("mesh") if isinstance(shape, dict) else None
    vv = mesh_data.get("v") if isinstance(mesh_data, dict) else None
    tt = mesh_data.get("t") if isinstance(mesh_data, dict) else None
    if not isinstance(vv, list) or not isinstance(tt, list) or len(vv) < 3 or not tt:
        return False, "mesh 顶点 / 三角面为空"
    if dry_run:
        return True, "dry-run"
    try:
        level_key = re.sub(r"[^0-9A-Za-z_]", "_", str(level_id or "level"))
        sid = re.sub(r"[^0-9A-Za-z_]", "_", str(shape.get("id") or seq))
        kind = re.sub(r"[^0-9A-Za-z_]", "_", str(shape.get("kind") or "mesh"))
        asset_dir = "/Game/Whitebox/%s/Mesh" % level_key
        asset_path = "%s/SM_%s_%s" % (asset_dir, kind, sid)
        asset = _create_mesh_asset(asset_path, vv, tt)
        actor = spawn(unreal.StaticMeshActor, unreal.Vector(0.0, 0.0, 0.0), unreal.Rotator(0.0, 0.0, 0.0))
        if actor is None:
            return False, "生成 StaticMeshActor 失败"
        component = actor.static_mesh_component
        if component is None:
            return False, "StaticMeshActor 没有 static_mesh_component"
        component.set_static_mesh(asset)
        area = shape.get("areaId", "NA")
        naming = config.get("naming") or {}
        label_tpl = naming.get("labelTemplate") or "{area}_{kind}_{id}"
        folder_tpl = naming.get("folderTemplate") or "WB/{area}/{kind}"
        label = label_tpl.format(area=area, kind=shape.get("kind") or "mesh", seq=seq, id=shape.get("id") or "%03d" % seq)
        folder = folder_tpl.format(area=area, kind=shape.get("kind") or "mesh")
        set_label(actor, label)
        set_folder(actor, folder)
        collision_mesh = shape.get("collision") if isinstance(shape.get("collision"), dict) else None
        if collision_mesh is not None:
            # 山体：可见网格关闭碰撞（平顶不能站），阻挡交给隐形代理；Actor 不进 config.tag。
            try:
                component.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
                actor.set_actor_enable_collision(False)
            except Exception as exc:
                warn("%s 关闭可见网格碰撞失败：%s" % (label, exc))
            _set_no_navigation(component)
            set_tag(actor, MOUNTAIN_TAG, batch, level_id)
            ok_proxy, detail_proxy = _spawn_mountain_collision_proxy(
                config, shape, seq, level_id, batch, label, folder, collision_mesh)
            if not ok_proxy:
                return False, detail_proxy
        else:
            set_tag(actor, config.get("tag") or TAG, batch, level_id)
        return True, label
    except Exception as exc:
        return False, "三角网格地面生成失败：%s" % exc


def _spawn_native_cylinder(config, label, folder, center_cm, size_cm, collide, batch, level_id):
    """原生圆柱占位（NPC / 任务点）：没有蓝图构造脚本，关碰撞在 PIE 里也保得住。"""
    mesh = unreal.load_asset(ENGINE_CYLINDER_MESH)
    if mesh is None:
        return False, "找不到引擎圆柱 %s" % ENGINE_CYLINDER_MESH
    actor = spawn(unreal.StaticMeshActor,
                  unreal.Vector(center_cm[0], center_cm[1], center_cm[2]),
                  unreal.Rotator(0.0, 0.0, 0.0))
    if actor is None:
        return False, "生成 StaticMeshActor 失败"
    set_label(actor, label)
    set_folder(actor, folder)
    set_tag(actor, config.get("tag") or TAG, batch, level_id)
    try:
        component = actor.static_mesh_component
    except Exception:
        component = None
    if component is None:
        return False, "StaticMeshActor 没有 static_mesh_component"
    component.set_static_mesh(mesh)
    # 引擎圆柱原生是 100 cm 直径 × 100 cm 高、原点在几何中心 → 直接按尺寸给缩放
    component.set_world_scale3d(unreal.Vector(max(size_cm[0], 1.0) / 100.0,
                                              max(size_cm[1], 1.0) / 100.0,
                                              max(size_cm[2], 1.0) / 100.0))
    try:
        actor.set_actor_enable_collision(bool(collide))
        component.set_collision_enabled(
            unreal.CollisionEnabled.QUERY_AND_PHYSICS if collide else unreal.CollisionEnabled.NO_COLLISION)
    except Exception as exc:
        warn("%s 设置碰撞失败：%s" % (label, exc))
    _PLACEHOLDER_ACTORS[label] = actor
    return True, label


def place_placeholder(config, item, template, seq, level_id, batch, dry_run=False):
    """放一个占位体块（机关 / 敌人 / 场景）。底面贴 marker 的 pos.z，中心抬半个高度。"""
    shape_name = str(item.get("shape") or "box")
    if shape_name not in PLACEHOLDER_KIND_MAP:
        return False, "未知占位形状：%s" % shape_name
    pos = item.get("pos")
    size = item.get("size") or [1.0, 1.0, 1.0]
    if not isinstance(pos, (list, tuple)) or len(pos) != 3:
        return False, "pos 非法"
    try:
        size_cm = [max(1.0, float(size[0]) * 100.0), max(1.0, float(size[1]) * 100.0), max(1.0, float(size[2]) * 100.0)]
        center_cm = [float(pos[0]) * 100.0, float(pos[1]) * 100.0, (float(pos[2]) + float(size[2]) / 2.0) * 100.0]
    except (TypeError, ValueError, IndexError):
        return False, "pos/size 非数值"

    blueprint_name, size_prop = PLACEHOLDER_KIND_MAP[shape_name]
    klass = str(item.get("class") or "scene")
    area = str(item.get("areaId") or "NA")
    naming = config.get("naming") or {}
    label = level_source.placeholder_label(naming.get("labelTemplate"), area, klass, seq, str(item.get("id") or ""))
    folder = level_source.placeholder_folder(naming.get("folderTemplate"), area, klass)

    if dry_run:
        return True, label

    if klass in NATIVE_CYLINDER_CLASSES:
        collide = item.get("collide")
        if collide is None:
            warn("%s 缺 collide 字段，按关处理" % label)
            collide = False
        return _spawn_native_cylinder(config, label, folder, center_cm, size_cm,
                                      bool(collide), batch, level_id)

    cls = template.get(blueprint_name)
    if cls is None:
        cls = load_blockout_class(config, blueprint_name)
        template[blueprint_name] = cls

    actor = spawn(cls, unreal.Vector(center_cm[0], center_cm[1], center_cm[2]), unreal.Rotator(0.0, 0.0, 0.0))
    if actor is None:
        return False, "生成 actor 失败"

    set_label(actor, label)
    set_folder(actor, folder)
    set_tag(actor, config.get("tag") or TAG, batch, level_id)

    # 颜色优先用构建包算好的（与工作台同一张表）；没有就退回类兜底色
    rgb = _hex_to_rgb(item.get("color"))
    if rgb:
        apply_color(actor, rgb)

    # 圆柱/圆锥的尺寸属性名各版本可能不同：拿不到就走缩放纠偏
    used_prop = set_size_property(actor, size_prop, size_cm)
    if used_prop and not rerun_construction(actor):
        used_prop = None
    fit_actor(actor, center_cm, size_cm, used_prop)

    # 占位碰撞按构建包 payload 的 collide（§6.1：本轮只有 enemy 开）。
    # 显式设 True / False 两头都写：Blockout 蓝图的默认碰撞状态在本仓库查不到，
    # 只删「一律关」那一句会出现「蓝图默认开 → 本应关的占位反而挡路」。
    # 缺字段按「关」兜底（保持旧行为），不静默开。
    collide = item.get("collide")
    if collide is None:
        warn("%s 缺 collide 字段，按关处理" % label)
        collide = False
    try:
        actor.set_actor_enable_collision(bool(collide))
    except Exception as exc:
        warn("%s 设置碰撞失败：%s" % (label, exc))
    # TASK-052（PIE 实测踩到的坑）：AActor::bActorEnableCollision 是 **Transient**，PIE 复制 actor 时
    # 不复制它，所以只关 actor 级碰撞在 PIE 里会「复活」——实测玩家被 NPC 占位挡住。
    # 真正进运行时的是组件的 collision_enabled（序列化属性），所以 collide=False 时逐组件关掉。
    if not collide:
        try:
            components = actor.get_components_by_class(unreal.PrimitiveComponent)
        except Exception:
            components = []
        if not components:
            warn("%s 关碰撞：actor 上没有 PrimitiveComponent，跳过" % label)
        for component in components or []:
            # SetCollisionEnabled 是 BlueprintCallable；属性名 collision_enabled 读得到、写不进去（实测）
            try:
                component.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
            except Exception as exc:
                warn("%s 关组件碰撞失败：%s" % (label, exc))
    # TASK-052：登记 label → actor，NPC / 任务点的地面文字与任务点 actor 都用它
    _PLACEHOLDER_ACTORS[label] = actor
    return True, label



# 地面文字颜色：故意用饱和蓝，浅灰地面上才看得清（不是美术，是可读性）
# 地面文字的颜色。注意 unreal.Color 的四个分量是 **0–255**（不是 0–1）：
# 上一版写 (0.10, 0.45, 0.95, 1.0) 实际渲染成近黑 (0,0,0)，属单位写错。
# 本轮（裁决 A14-①）文字改为「深色字 + 不受光的浅色底板」，所以这里给显式深色。
MECHANISM_LABEL_COLOR = (0.0, 0.0, 0.0, 255.0)

# 文字材质是受光的（MSM_DEFAULT_LIT），落在 400–600 cm 墙体拉出的暗带里就是暗底暗字。
# 「浅色底板」这条路本轮试过并放弃：底板要「不受光」就必须用 unlit 材质，而
#   ① 动态材质实例（MID）是 transient，存盘就丢（实测存盘后底板整块消失）；
#   ② LabelText_M 的贴图参数未绑定时 opaticy=0，整块全透明；
#   ③ 新建一个材质资产属于 Content 写入，在白名单外。
# 所以改为「关掉高构件的阴影、让地面均匀受光」（见 flatten_tall_shadows）。
# 这里保留 tag 常量，仅用于清掉本轮试做留下的底板 actor，保证重跑幂等。
TEXT_BACKPLATE_TAG = "WB_TEXTBG"
# 高于这个高度（cm）的生成物不投阴影：它们正是 4 m 暗带的来源
MECH_TEXT_SHADOW_CUT_CM = 300.0

# TASK-052：NPC / 任务点的占位 actor（label → actor），供地面文字 / 任务点 actor 复用
_PLACEHOLDER_ACTORS = {}

# TASK-052（PIE 实测踩到的坑）：Blockout 蓝图在 PIE 里会**重建组件**，把生成期设的
# 「关碰撞」覆盖回 QUERY_AND_PHYSICS（实测玩家被 NPC 占位挡住，actor 级与组件级设置都没保住）。
# 所以「不挡路」的两类（NPC / 任务点）改用原生 StaticMeshActor + 引擎圆柱：没有构造脚本，
# 关碰撞是真关，PIE 里也穿得过去。label / 文件夹 / tag / 冒烟口径全不变（仍是 PH_ 占位）。
NATIVE_CYLINDER_CLASSES = ("npc", "quest")
ENGINE_CYLINDER_MESH = "/Engine/BasicShapes/Cylinder"


def _project_module_names():
    """按 .uproject 的 Modules[].Name 拿工程模块名（读不到返回空列表）。"""
    names = []
    try:
        uproject = unreal.Paths.get_project_file_path()
        if uproject and os.path.exists(uproject):
            with open(uproject, "r", encoding="utf-8-sig") as handle:
                names = [str(item.get("Name")) for item in (json.load(handle).get("Modules") or [])
                         if isinstance(item, dict) and item.get("Name")]
    except Exception as exc:
        warn("读 .uproject 模块名失败：%s" % exc)
    if not names:
        try:
            names = [os.path.splitext(f)[0] for f in os.listdir(project_dir()) if f.endswith(".uproject")]
        except Exception:
            names = []
    return names


def _load_prototype_class(actor_class_name):
    """按原型类名找类：依次尝试 /Script/<工程模块>.<Name>，再回退 unreal.<Name>。"""
    name = str(actor_class_name or "").strip()
    if not name:
        raise RuntimeError("actorClass 为空")
    tried = []
    for module in _project_module_names():
        if module in tried:
            continue
        tried.append(module)
        try:
            cls = unreal.load_class(None, "/Script/%s.%s" % (module, name))
            if cls:
                return cls
        except Exception:
            pass
    cls = getattr(unreal, name, None)
    if cls is not None:
        return cls
    raise RuntimeError("找不到原型类 %s（已尝试模块：%s）" % (name, ", ".join(tried) or "无"))


def _as_engine_value(param_value):
    """纯数据 → 引擎值：三项列表变 FVector，其余原样。"""
    if isinstance(param_value, (list, tuple)) and len(param_value) == 3:
        return unreal.Vector(float(param_value[0]), float(param_value[1]), float(param_value[2]))
    return param_value


# 地面文字（TASK-049 §6.1）：字号 / 折行的实测比例（world_size=64 时每字 52.45 cm、
# 单行高 83.69 cm —— 2026-12-14 用 TextRenderComponent.get_text_world_size() 量出来的）。
MECH_TEXT_MAX_WORLD_SIZE = 64.0
MECH_TEXT_MIN_WORLD_SIZE = 22.0
MECH_TEXT_CHAR_WIDTH_RATIO = 0.82
MECH_TEXT_LINE_HEIGHT_RATIO = 1.31


def _collision_box(actor):
    """只取碰撞几何的包围盒（编辑器 Sprite 会把 actor 包围盒撑成 128 的立方体）。"""
    try:
        origin, extent = actor.get_actor_bounds(True)
    except Exception:
        return None
    ex, ey, ez = float(extent.x), float(extent.y), float(extent.z)
    if ex <= 0.1 or ey <= 0.1:
        return None
    return {"minX": origin.x - ex, "maxX": origin.x + ex,
            "minY": origin.y - ey, "maxY": origin.y + ey,
            "minZ": origin.z - ez, "maxZ": origin.z + ez,
            "area": ex * ey}


def _bounds_box(actor):
    """没有碰撞的原型（如掉落物 / 传送点）用全包围盒兜底；Sprite 会撑出 128，按保守值用。"""
    try:
        origin, extent = actor.get_actor_bounds(False)
    except Exception:
        return None
    ex, ey, ez = float(extent.x), float(extent.y), float(extent.z)
    if ex <= 0.1 or ey <= 0.1:
        return None
    return {"minX": origin.x - ex, "maxX": origin.x + ex,
            "minY": origin.y - ey, "maxY": origin.y + ey,
            "minZ": origin.z - ez, "maxZ": origin.z + ez,
            "area": ex * ey}

def find_support_floor(location, config):
    """找脚下那块展台地板：碰撞盒包含落点、顶面接近落点 Z、面积最大。"""
    tag = config.get("tag") or TAG
    best = None
    for actor in all_level_actors():
        if not actor_is_generated(actor, tag):
            continue
        box = _collision_box(actor)
        if box is None:
            continue
        if not (box["minX"] <= location.x <= box["maxX"] and box["minY"] <= location.y <= box["maxY"]):
            continue
        if box["maxZ"] > location.z + 300.0 or box["maxZ"] < location.z - 300.0:
            continue
        if best is None or box["area"] > best[1]["area"]:
            best = (actor, box)
    return best


# 机关的文字块之间 / 与机关本体之间至少要留的空隙（cm）
MECH_TEXT_GAP_CM = 30.0
MECH_TEXT_OBSTACLE_MARGIN_CM = 60.0
# 文字离地板边界的余量（cm）。**保持 TASK-049 的 2.0**：改大它会挪动候选网格的起点，
# 把 M110–M121 十二条既有标记整体挪位（实测偏 38–1662 cm），违反裁决 A9-④。
# 「真实包围盒越出地板」改由 _nudge_text_inside_floor 只挪真的越界的那一条。
MECH_TEXT_FLOOR_CLEAR_CM = 2.0
# TextRenderActor 的真实包围盒（get_actor_bounds）在 ±X 各比字形多 128：编辑器 Sprite 的撑量，
# 5.9 实测。第 1 轮 M124 就是 est 盒通过、真实包围盒越出地板上沿。
MECH_TEXT_ACTOR_SPRITE_CM = 128.0
# D01 的展台行距是 550 cm：文字长边取 520 以内才不会和邻行文字叠字
MECH_TEXT_ROW_BUDGET_CM = 520.0
# 候选位置网格步长（cm）。100 是 TASK-049 起的原值：全局改成 50 实测会让先排的文字抢占近处空位，
# 反而把 6 条推到 10–28 m 外（第 2 轮实测），所以保持 100，另加下面的「离家太远时细网格复挑」。
MECH_TEXT_GRID_CM = 100.0
# 细网格（只在「离家太远」的单条上复挑时用）：M118 自己机关旁的可用带宽只有 216 cm
# （墙 X≤3060 +60 / M114 扫掠盒 3339− 夹出来），100 cm 的列正好跨过去。
MECH_TEXT_FINE_GRID_CM = 25.0
# 质量守卫（**不是判据**）：文字排到离家超过这个距离时，用细网格重找一次，只有更近才采纳。
# 第 1 轮 M118 被排到 25 m 外、落在 M113 门的行程上（ACCEPT-055 §4-A1）。
MECH_TEXT_FAR_CM = 1500.0
# TASK-055：折行口径搬到 scripts/blockout_text.py —— 宿主渲染脚本（render_mech_text.py）
# 与这里的排版必须**同一份实现**，否则 PNG 的折行会和引擎里的尺寸对不上。
_text_tokens = btext.text_tokens
_wrap_tokens = btext.wrap_tokens


def _choose_text_layout(text, max_length, max_height):
    """先折行、再定字号：在 (max_length × max_height) 内放得下就返回 (world_size, lines)。"""
    tokens = _text_tokens(text)
    if not tokens:
        return None, None
    total = sum(len(token) for token in tokens) + max(0, len(tokens) - 1)
    for line_count in (2, 3, 4, 5, 6):
        per_line = max(1, (total + line_count - 1) // line_count)
        lines = _wrap_tokens(tokens, per_line)
        if len(lines) > line_count:
            continue
        longest = max(len(line) for line in lines)
        by_length = max_length / max(1.0, longest * MECH_TEXT_CHAR_WIDTH_RATIO)
        by_height = max_height / max(1.0, len(lines) * MECH_TEXT_LINE_HEIGHT_RATIO)
        world_size = min(MECH_TEXT_MAX_WORLD_SIZE, by_length, by_height)
        if world_size >= MECH_TEXT_MIN_WORLD_SIZE:
            return max(MECH_TEXT_MIN_WORLD_SIZE, world_size), lines
    return None, None


def _external_obstacles(config):
    """§12-A6 可选外部障碍盒：PIE 里读到的「静止盒 + 驱动姿态盒」（pie-boxes.json）。

    来源 = 环境变量 `LW_EXTRA_OBSTACLES` 或 config 的 `extraObstacles`；**不传就返回空表**，
    行为与 TASK-049 完全一致（幂等、无隐藏分支）。
    文件格式：{"rest": [box...], "pose": {label: [box...]}}，box 用 minX/maxX/minY/maxY/minZ/maxZ。
    """
    path = os.environ.get("LW_EXTRA_OBSTACLES") or str(config.get("extraObstacles") or "")
    if not path:
        return []
    if not os.path.exists(path):
        warn("额外障碍盒文件不存在（%s）：文字只按静态盒排，可能压到机关行程 —— "
             "先跑一次探针把 pie-boxes.json 落盘，再重跑生成器" % path)
        return []
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            data = json.load(handle) or {}
    except Exception as exc:
        warn("额外障碍盒读取失败（%s）：%s" % (path, exc))
        return []

    # TASK-055 第 2 轮（裁决 A1）：按「一台机关」把 rest ∪ 所有 pose 合并成**极值盒**再判 60 cm，
    # 与探针 textAuditPie 的口径逐字一致（TASK-050 起这块检查就是权威口径）。
    # 逐张盒各判 60 cm 会放过「落在行程中间」的位置 —— 第 1 轮 M118 压在 M113 门行程上就是这么漏的。
    boxes = btext.merge_pie_boxes(data)
    if boxes:
        log("扫掠障碍盒 %d 台（rest ∪ pose 合并，四边含 %.1f cm 浮点保护）"
            % (len(boxes), btext.PIE_BOX_PAD_CM))
    return boxes


def _text_obstacles(config, floor_label):
    """文字不允许与之 XY 重叠的生成物：除「脚下那块地板」外的所有机关 / 墙体 / 构件。

    TASK-049 第 2 轮教训：功能机关落在 z=0（被 40 cm 地板埋住），按 Z 区间筛会漏掉它们，
    文字就排到了机关头顶。这里改按 XY 判，并显式排除脚下地板。
    """
    tag = config.get("tag") or TAG
    boxes = []
    for actor in all_level_actors():
        if not actor_is_generated(actor, tag):
            continue
        try:
            label_now = str(actor.get_actor_label())
        except Exception:
            label_now = ""
        if label_now == floor_label or label_now.endswith("_text"):
            continue
        # TASK-055 第 2 轮：**触发区是空体积**（AWBTriggerZone，看不见、不挡人、只在里面判条件），
        # 不是 §6.5 说的「机关本体 / 墙体 / 构件」；三类审计（textAudit 的 mechOverlaps /
        # textOverlaps、textAuditPie 的 swept 盒）都不看它。TASK-051-B 加进触发区之后，这里把
        # 它们当障碍是「顺手多算」，结果把 M118 自己机关旁的 216 cm 空档吃掉、文字被排到 25 m 外。
        if "_TRIG_" in label_now:
            continue
        box = _collision_box(actor) or _bounds_box(actor)
        if box is None:
            continue
        # 会动的原型（移动平台）：按 PathStart / PathEnd 扩成扫掠盒，文字不能落在它的行程上
        half_x = (box["maxX"] - box["minX"]) * 0.5
        half_y = (box["maxY"] - box["minY"]) * 0.5
        for prop in ("PathStart", "PathEnd"):
            try:
                point = mechanism_spawn.read_prop(actor, prop)
            except KeyError:
                continue
            except Exception:
                continue
            if point is None:
                continue
            box["minX"] = min(box["minX"], float(point.x) - half_x)
            box["maxX"] = max(box["maxX"], float(point.x) + half_x)
            box["minY"] = min(box["minY"], float(point.y) - half_y)
            box["maxY"] = max(box["maxY"], float(point.y) + half_y)
        try:
            box["label"] = str(actor.get_actor_label())
        except Exception:
            box["label"] = ""
        boxes.append(box)
    # §12-A6：把可选的外部盒（PIE 静止盒 + 每台所有驱动姿态盒）并进来，同一 60 cm 余量
    boxes.extend(_external_obstacles(config))
    return boxes


def _first_overlap(box, others, margin):
    for other in others:
        if (box["minX"] < other["maxX"] + margin and box["maxX"] > other["minX"] - margin
                and box["minY"] < other["maxY"] + margin and box["maxY"] > other["minY"] - margin):
            return other
    return None


# --------------------------------------------------------------------------
# 触发区（TASK-051-B §6.3 / §12-A3 / §12-A5 / §12-A10）
# --------------------------------------------------------------------------
# 触发区是**空体积** actor（AWBTriggerZone），只做重叠查询、不挡人；label `{areaId}_TRIG_{id}`，
# 与构件 / 机关一样打 LW_GEN，重跑时由 clear_generated 一起清掉（幂等）。
#
# mech_state 的谓词由**生成器**翻译成「bool 属性名 + 期望值」写进触发区 UPROPERTY（引擎侧不做
# 字符串 → 类型推断）。表的口径逐字照抄 TASK-051 §12-A4；属性名与引擎里的 UPROPERTY 同名。
TRIGGER_STATE_PROPS = {
    "WBKeyDoor": {"closed": ("bIsOpen", "0"), "open": ("bIsOpen", "1")},
    "WBPermissionDoor": {"closed": ("bIsOpen", "0"), "open": ("bIsOpen", "1")},
    "WBOneWayDoor": {"closed": ("bIsOpen", "0"), "open": ("bIsOpen", "1")},
    "WBSwitchBridge": {"retracted": ("bIsExtended", "0"), "extended": ("bIsExtended", "1")},
    "WBBreakable": {"intact": ("bIsBroken", "0"), "broken": ("bIsBroken", "1")},
    "WBKillDrop": {
        "idle": ("bIsDropped|bIsPicked", "0|0"),
        "dropped": ("bIsDropped|bIsPicked", "1|0"),
        "picked": ("bIsPicked", "1"),
    },
    "WBTeleport": {"idle": ("bIsTeleporting", "0"), "teleporting": ("bIsTeleporting", "1")},
    "WBStepElevator": {"idle": ("bIsMoving", "0"), "moving": ("bIsMoving", "1")},
    "WBMovingPlatform": {
        "idle": ("bIsMoving|bIsAtEnd", "0|0"),
        "moving": ("bIsMoving", "1"),
        "at_end": ("bIsAtEnd", "1"),
    },
    "WBPushable": {"idle": ("bIsMoving", "0"), "moving": ("bIsMoving", "1")},
    "WBPeriodicHazard": {
        "idle": ("bIsWarning|bIsActive", "0|0"),
        "warning": ("bIsWarning", "1"),
        "active": ("bIsActive", "1"),
    },
    "WBConveyor": {"stopped": ("bIsRunning", "0"), "running": ("bIsRunning", "1")},
    "WBJumpPad": {"armed": ("bIsArmed", "1"), "spent": ("bIsArmed", "0")},
    "WBClimbLadder": {
        "idle": ("bIsClimbing|bIsAtTop", "0|0"),
        "climbing": ("bIsClimbing", "1"),
        "at_top": ("bIsAtTop", "1"),
    },
    "WBWater": {"dry": ("bCharacterOnWater", "0"), "on_water": ("bCharacterOnWater", "1")},
    "WBWind": {"off": ("bIsActive", "0"), "blowing": ("bIsActive", "1")},
}


def trigger_zones_of(doc):
    """顶层 `triggerZones[]`；doc 里没有就按 `_path` 重读源文件。

    `level_source.load_package` 拼出的 doc 不含这个块（该文件不在本任务白名单），而构建包文件本身
    带 `triggerZones`——所以这里按源文件兜一次，生成与回读都对同一份数据。
    """
    zones = doc.get("triggerZones")
    if isinstance(zones, list):
        return [item for item in zones if isinstance(item, dict)]
    path = doc.get("_path")
    if not path or not os.path.exists(path):
        return []
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            raw = json.load(handle)
    except Exception as exc:
        warn("读触发区失败（%s）：%s" % (path, exc))
        return []
    zones = raw.get("triggerZones")
    return [item for item in zones if isinstance(item, dict)] if isinstance(zones, list) else []


def marker_maps(ph_items, zones):
    """标记 id → 区域 id；另把触发区自己的 id → 区域 id 也收进来（zone 目标要用）。

    旧机关类型表已删除，class_map 不再从旧 mtype / dtype 解析原型类，恒为空表；
    触发区的 mech_state 条件因此走「翻不出谓词」的警告分支（不抛错）。
    """
    class_map = {}
    area_map = {}
    for item in ph_items or []:
        if not isinstance(item, dict):
            continue
        mid = str(item.get("id") or "")
        if not mid:
            continue
        area_map[mid] = str(item.get("areaId") or "")
    for zone in zones or []:
        zid = str(zone.get("id") or "")
        if zid:
            area_map[zid] = str(zone.get("areaId") or "")
    return class_map, area_map


def trigger_conditions(zone, class_map):
    """数据里的条件 → 引擎 UPROPERTY 五元组（mech_state 翻成属性名 + 期望值）。"""
    rows = []
    zid = str(zone.get("id") or "?")
    for cond in zone.get("conditions") or []:
        if not isinstance(cond, dict):
            continue
        kind = str(cond.get("kind") or "")
        ref = str(cond.get("ref") or "")
        state = str(cond.get("state") or "")
        prop_names = ""
        prop_expect = ""
        if kind == "mech_state":
            klass = class_map.get(ref, "")
            entry = (TRIGGER_STATE_PROPS.get(klass) or {}).get(state)
            if entry is None:
                warn("触发区 %s 的 mech_state 条件翻不出谓词（ref=%s 类=%s state=%s），引擎侧按不满足处理"
                     % (zid, ref, klass or "未知", state or "空"))
            else:
                prop_names, prop_expect = entry
        rows.append({"Kind": kind, "Ref": ref, "State": state,
                     "PropNames": prop_names, "PropExpect": prop_expect})
    return rows


def trigger_targets(zone, class_map, area_map):
    """数据里的目标 → (引擎三字段, 报告一行里的解析结果)。

    `show` / `audio` 是预留类型：ref 允许为空，引擎侧只跳过并计数，这里如实写回。
    """
    rows = []
    notes = []
    for target in zone.get("targets") or []:
        if not isinstance(target, dict):
            continue
        ref = str(target.get("ref") or "")
        ttype = str(target.get("type") or "")
        try:
            order = int(target.get("order") or 0)
        except (TypeError, ValueError):
            order = 0
        rows.append({"Ref": ref, "Type": ttype, "Order": order})
        if ttype in ("show", "audio"):
            notes.append("%d. %s %s（预留类型，引擎侧跳过）" % (order, ttype, ref or "空 ref"))
            continue
        if not ref:
            notes.append("%d. %s 缺 ref（断链）" % (order, ttype))
            continue
        area = area_map.get(ref, "")
        label = "%s_%s_%s" % (area or "NA", "TRIG" if ttype == "zone" else "MECH", ref)
        notes.append("%d. %s %s → %s" % (order, ttype, ref, label))
    rows.sort(key=lambda item: item["Order"])
    return rows, notes


def _trigger_struct(unreal_module, struct_name, values):
    """造一个 USTRUCT 实例（拿不到类型就退回 dict，让引擎自己报错，不静默吞掉）。"""
    cls = getattr(unreal_module, struct_name, None)
    if cls is None:
        return dict(values)
    obj = cls()
    for key, value in values.items():
        for name in (key, key[:1].lower() + key[1:]):
            try:
                obj.set_editor_property(name, value)
                break
            except Exception:
                continue
        else:
            warn("触发区结构体字段写不进去：%s.%s" % (struct_name, key))
    return obj


def place_trigger_zone(config, zone, class_map, area_map, level_id, batch, dry_run=False):
    """spawn 一个 AWBTriggerZone 并把盒体 / 条件 / 目标写进去。返回 (ok, 报告行)。"""
    zid = str(zone.get("id") or "")
    area = str(zone.get("areaId") or "NA")
    label = "%s_TRIG_%s" % (area, zid)
    box = zone.get("box") or {}
    center = box.get("center") or [0, 0, 0]
    size = box.get("size") or [6, 6, 3]
    cond_rows = trigger_conditions(zone, class_map)
    target_rows, target_notes = trigger_targets(zone, class_map, area_map)
    row = {
        "id": zid,
        "label": label,
        "center": [float(v) for v in center],
        "size": [float(v) for v in size],
        "conditions": ["%s %s%s" % (cond["Kind"], cond["Ref"],
                                    ("/" + cond["State"]) if cond["State"] else "")
                       for cond in cond_rows] or ["无"],
        "targets": target_notes or ["无"],
    }

    try:
        location = unreal.Vector(float(center[0]) * 100.0, float(center[1]) * 100.0,
                                 float(center[2]) * 100.0)
        extent = unreal.Vector(float(size[0]) * 50.0, float(size[1]) * 50.0, float(size[2]) * 50.0)
    except (TypeError, ValueError, IndexError):
        return False, "box 非数值"

    if dry_run:
        return True, row

    cls = _load_prototype_class("WBTriggerZone")
    actor = spawn(cls, location, unreal.Rotator(0.0, 0.0, 0.0))
    if actor is None:
        return False, "生成触发区 actor 失败"

    set_label(actor, label)
    set_folder(actor, "WB/%s/TRIG" % area)
    set_tag(actor, config.get("tag") or TAG, batch, level_id)

    if not mechanism_spawn.set_prop(actor, "ZoneId", zid):
        warn("%s 写 ZoneId 失败（原型上找不到这个属性）" % label)
    if not mechanism_spawn.set_prop(actor, "BoxExtent", extent):
        warn("%s 写 BoxExtent 失败（原型上找不到这个属性）" % label)

    conds = [_trigger_struct(unreal, "WBTriggerCondition", values) for values in cond_rows]
    targs = [_trigger_struct(unreal, "WBTriggerTarget", values) for values in target_rows]
    if not mechanism_spawn.set_prop(actor, "Conditions", conds):
        warn("%s 写 Conditions 失败（原型上找不到这个属性）" % label)
    if not mechanism_spawn.set_prop(actor, "Targets", targs):
        warn("%s 写 Targets 失败（原型上找不到这个属性）" % label)

    return True, row

def _text_candidates(mech, floor_box, half_length, half_height, step=None):
    """A9 三级优先级 + 网格穷举：① −X 侧 ② ±Y 侧 ③ +X 侧，同级按离机关中心由近到远。"""
    gap = MECH_TEXT_GAP_CM
    _step = float(step or MECH_TEXT_GRID_CM)
    cx = (mech["minX"] + mech["maxX"]) * 0.5
    cy = (mech["minY"] + mech["maxY"]) * 0.5
    # 边界余量沿用 2.0（见 MECH_TEXT_FLOOR_CLEAR_CM 注释：改大会挪动既有 12 条）
    clear = MECH_TEXT_FLOOR_CLEAR_CM
    min_x = floor_box["minX"] + half_height + clear
    max_x = floor_box["maxX"] - half_height - clear
    min_y = floor_box["minY"] + half_length + clear
    max_y = floor_box["maxY"] - half_length - clear
    if min_x > max_x or min_y > max_y:
        return []
    ranked = []
    y = min_y
    while y <= max_y + 0.01:
        x = min_x
        while x <= max_x + 0.01:
            if x + half_height <= mech["minX"] - gap:
                rank = 0
            elif y + half_length <= mech["minY"] - gap or y - half_length >= mech["maxY"] + gap:
                rank = 1
            elif x - half_height >= mech["maxX"] + gap:
                rank = 2
            else:
                rank = 3
            if rank < 3:
                dist = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
                ranked.append((rank, dist, x, y))
            x += _step
        y += _step
    ranked.sort()
    return [(item[2], item[3]) for item in ranked]

def _text_measure(comp, lines, world_size):
    """文字自身世界尺寸 (长, 高)：读组件；读不到按实测比例估（0.82 / 1.31 倍字号）。"""
    try:
        size = comp.get_text_world_size()
        length = float(size.y)
        height = float(size.x)
        if length > 1.0 and height > 1.0:
            return length, height
    except Exception:
        pass
    longest = max(len(line) for line in lines) if lines else 1
    return (longest * world_size * MECH_TEXT_CHAR_WIDTH_RATIO,
            len(lines) * world_size * MECH_TEXT_LINE_HEIGHT_RATIO)


def _shift_box_x(box, dx):
    return {"minX": box["minX"] + dx, "maxX": box["maxX"] + dx,
            "minY": box["minY"], "maxY": box["maxY"],
            "minZ": box["minZ"], "maxZ": box["maxZ"], "label": box.get("label")}


def _nudge_text_inside_floor(cx, cy, box, floor_box, obstacles, placed_boxes, label,
                            sprite_cm=MECH_TEXT_ACTOR_SPRITE_CM):
    """把文字挪到「actor 真实包围盒」也落在地板内 —— **只动真的越界的那条**（§12-A14）。

    TextRenderActor 的真实包围盒（get_actor_bounds）在 ±X 各比字形多 128（编辑器 Sprite 撑量，
    5.9 实测）。第 1 轮 M124 就是 est 盒通过、真实包围盒越出地板上沿；其余 15 条本来就在地板内，
    这里原样返回，绝不把 M110–M121 挪位（裁决 A9-④）。
    挪的步长 20 cm，每一步都重新查机关 / 其它文字的 60 cm 余量；挪不开就保持原位并 warn，
    由探针的 textAuditBounds 如实报出来。
    """
    # 贴图文字的平面没有编辑器 Sprite 撑量，传 sprite_cm=0 就只留地板内的 2 cm 余量
    pad = float(sprite_cm) + 2.0
    lo = floor_box["minX"] + pad
    hi = floor_box["maxX"] - pad
    if lo > hi:
        return cx, cy, box, 0.0
    target = min(max(cx, lo), hi)
    if abs(target - cx) < 0.01:
        return cx, cy, box, 0.0
    step_dir = -1.0 if target < cx else 1.0
    for _attempt in range(80):
        dx = target - cx
        cand = _shift_box_x(box, dx)
        if (_first_overlap(cand, obstacles, MECH_TEXT_OBSTACLE_MARGIN_CM) is None
                and _first_overlap(cand, placed_boxes, MECH_TEXT_OBSTACLE_MARGIN_CM) is None):
            cand["label"] = box.get("label")
            log("%s 真实包围盒越界：沿 X 挪 %.1f cm（%.1f → %.1f）" % (label, -dx, cx, cx + dx))
            return cx + dx, cy, cand, dx
        nxt = target + step_dir * 20.0
        if (step_dir < 0 and nxt < lo) or (step_dir > 0 and nxt > hi):
            break
        target = nxt
    warn("%s 真实包围盒贴到地板边界、回退方向又避不开其它构件，保持原位（审计会报）" % label)
    return cx, cy, box, 0.0


def place_mechanism_text(config, entry, actor, floor_box, floor_label, placed_boxes, batch, level_id,
                        folder_noun="MECH"):
    """地面文字的总入口（TASK-055）：按 `blockoutTextMode` 分派到贴图文字 / TextRender 两条实现。

    - `texture`（默认）：PIL 渲的 PNG → 贴图 → 地面平面（见 _place_texture_text）；
    - `textrender`：TASK-049 起的 TextRenderActor 老路径（见 _place_textrender_text，行为不变）。
    """
    if _text_mode(config) == "textrender":
        return _place_textrender_text(config, entry, actor, floor_box, floor_label,
                                      placed_boxes, batch, level_id, folder_noun)
    return _place_texture_text(config, entry, actor, floor_box, floor_label,
                               placed_boxes, batch, level_id, folder_noun)


def _place_textrender_text(config, entry, actor, floor_box, floor_label, placed_boxes, batch,
                           level_id, folder_noun="MECH"):
    """§6.1（§12-A16 收紧后）：在机关 **−X 一侧** 的地板上放一块可读文字。

    约束（全部按碰撞盒判，余量 10 cm）：
      - 落在所属展台地板内（2 cm 内边距）、底面贴地板顶面 +1 cm；
      - 不与任何机关本体 / 构件重叠（按 Z 区间筛出压得到的生成物）；
      - 不与其它已排好的文字块重叠。
    放不下时先折行、再缩字号；缩到 MECH_TEXT_MIN_WORLD_SIZE 仍放不下 → 报错、不硬放。
    """
    text = str(entry.get("text") or "")
    label = "%s_text" % str(entry.get("label") or "MECH")
    if not text:
        return None
    if floor_box is None:
        error("%s 找不到脚下地板，地面文字不生成" % label)
        return None
    mech = _collision_box(actor) or _bounds_box(actor)
    if mech is None:
        error("%s 读不到机关碰撞盒，地面文字不生成" % label)
        return None

    area = str(entry.get("areaId") or "NA")
    z = floor_box["maxZ"] + 1.0
    left_room = mech["minX"] - (floor_box["minX"] + MECH_TEXT_GAP_CM)
    right_room = (floor_box["maxX"] - MECH_TEXT_GAP_CM) - mech["maxX"]
    max_length = min(MECH_TEXT_ROW_BUDGET_CM, floor_box["maxY"] - floor_box["minY"] - 4.0)
    max_height = max(60.0, min(260.0, max(left_room, right_room)))
    world_size, lines = _choose_text_layout(text, max_length, max_height)
    if world_size is None:
        error("%s 文案太长：缩到 %.0f cm 字号仍放不进 %.0f×%.0f cm，未生成"
              % (label, MECH_TEXT_MIN_WORLD_SIZE, max_length, max_height))
        return None

    wrapped = "\n".join(lines)
    text_actor = None
    try:
        text_actor = spawn(unreal.TextRenderActor,
                           unreal.Vector((mech["minX"] + mech["maxX"]) * 0.5,
                                         (mech["minY"] + mech["maxY"]) * 0.5, z),
                           unreal.Rotator(0.0, 90.0, 180.0))
        if text_actor is None:
            error("%s 地面文字生成失败（TextRenderActor 为空）" % label)
            return None
        set_label(text_actor, label)
        set_folder(text_actor, "WB/%s/%s/text" % (area, folder_noun or "MECH"))
        set_tag(text_actor, config.get("tag") or TAG, batch, level_id)

        comp = text_actor.get_component_by_class(unreal.TextRenderComponent)
        if comp is None:
            error("%s 地面文字没有 TextRenderComponent" % label)
            destroy_actor(text_actor)
            return None
        try:
            comp.set_text(wrapped)
        except Exception as exc:
            warn("%s 设置文字失败：%s" % (label, exc))
        for prop, value in (
            ("text_render_color", unreal.Color(*MECHANISM_LABEL_COLOR)),
            ("cast_shadow", False),
        ):
            try:
                comp.set_editor_property(prop, value)
            except Exception:
                pass
        for enum_name, prop_name, enum_value in (
            ("HorizTextAligment", "horizontal_alignment", "EHTA_CENTER"),
            ("VerticalTextAligment", "vertical_alignment", "EVTA_CENTER"),
        ):
            enum = getattr(unreal, enum_name, None)
            value = getattr(enum, enum_value, None) if enum is not None else None
            if value is not None:
                try:
                    comp.set_editor_property(prop_name, value)
                except Exception:
                    pass

        # 中文：TextRender 默认字体没有汉字字形，沿用标尺的离线字体
        font_path = str(config.get("rulerFont") or "")
        if font_path:
            font = unreal.load_asset(font_path)
            if font is None:
                warn("找不到字体资产 %s（机关文字中文会显示成方块）" % font_path)
            else:
                try:
                    comp.set_editor_property("font", font)
                except Exception:
                    try:
                        comp.set_font(font)
                    except Exception as exc:
                        warn("%s 设置字体失败：%s" % (label, exc))

        # 5.9 实测：text_render_color 要**再走一次 SetText** 才写进文字几何（vertex color），
        # 只改属性不改几何的话颜色完全不生效（第 1 轮改了颜色、截图一字没变就是这个原因）。
        # 放在字体设置之后：SetText 会按当前字体重新排版，否则中文会掉回默认字体的方块。
        try:
            comp.set_text(wrapped)
        except Exception as exc:
            warn("%s 重设文字（应用颜色）失败：%s" % (label, exc))

        obstacles = _text_obstacles(config, floor_label)
        chosen = None
        size_try = world_size
        for _attempt in range(7):
            try:
                comp.set_editor_property("world_size", size_try)
            except Exception:
                pass
            length, height = _text_measure(comp, lines, size_try)
            half_l, half_h = length * 0.5, height * 0.5
            for cx, cy in _text_candidates(mech, floor_box, half_l, half_h):
                box = {"minX": cx - half_h, "maxX": cx + half_h,
                       "minY": cy - half_l, "maxY": cy + half_l,
                       "minZ": z, "maxZ": z + 5.0}
                if (box["minX"] < floor_box["minX"] + MECH_TEXT_FLOOR_CLEAR_CM
                        or box["maxX"] > floor_box["maxX"] - MECH_TEXT_FLOOR_CLEAR_CM):
                    continue
                if (box["minY"] < floor_box["minY"] + MECH_TEXT_FLOOR_CLEAR_CM
                        or box["maxY"] > floor_box["maxY"] - MECH_TEXT_FLOOR_CLEAR_CM):
                    continue
                hit = _first_overlap(box, obstacles, MECH_TEXT_OBSTACLE_MARGIN_CM)
                if hit is not None:
                    continue
                hit = _first_overlap(box, placed_boxes, MECH_TEXT_OBSTACLE_MARGIN_CM)
                if hit is not None:
                    continue
                chosen = (cx, cy, box, size_try)
                break
            if chosen is not None:
                break
            size_try *= 0.85
            if size_try < MECH_TEXT_MIN_WORLD_SIZE:
                break

        if chosen is None:
            error("%s 附近放不下地面文字（已折 %d 行、缩到 %.0f cm），未生成"
                  % (label, len(lines), size_try))
            destroy_actor(text_actor)
            return None

        cx, cy, box, final_size = chosen
        # A14：按 actor **真实包围盒** 复核「是否越出地板」，只挪真的越界的那一条
        cx, cy, box, nudge_cm = _nudge_text_inside_floor(
            cx, cy, box, floor_box, obstacles, placed_boxes, label)
        text_actor.set_actor_location(unreal.Vector(cx, cy, z), False, False)
        if abs(nudge_cm) > 0.01:
            entry["text_nudge_cm"] = round(nudge_cm, 2)
        box["label"] = label
        placed_boxes.append(box)
        entry["text_layout"] = {
            "textBox": box,
            "nudgeCm": entry.get("text_nudge_cm"),
            "mechBox": dict(mech),
            "obstacles": [dict(item) for item in obstacles
                          if abs(((item["minX"] + item["maxX"]) * 0.5) - cx) < 800.0
                          and abs(((item["minY"] + item["maxY"]) * 0.5) - cy) < 800.0],
        }
        entry["text_box"] = {"x": round(cx, 2), "y": round(cy, 2), "z": round(z, 2),
                             "length": round(box["maxY"] - box["minY"], 2),
                             "height": round(box["maxX"] - box["minX"], 2),
                             "worldSize": round(final_size, 2), "lines": len(lines)}
        return box
    except Exception as exc:
        warn("%s 地面文字失败：%s" % (label, exc))
        if text_actor is not None:
            try:
                destroy_actor(text_actor)
            except Exception:
                pass
        return None


# ---------------------------------------------------------------------------
# TASK-055：贴图文字（blockoutTextMode = "texture"，默认）
#
# 为什么换：TextRender 走离线缓存 UFont（/Game/Font/MSYHBD_Font），5.9 上汉字字形映射不可靠
# —— M112「掉落物」渲成「掉吽物」、「→」渲成「湯」、「可以阻挡」渲成「可以但塌」。
# 做法沿用标尺关已验证的流水线：宿主 PIL 渲 PNG → 导入贴图 → 贴到 /Engine/BasicShapes/Plane。
#
# 资产落点（TASK-055 §6.2，硬约束）：贴图与材质实例**一律**落 /Game/Whitebox/MechText，
# 绝不碰 /Game/Whitebox/LabelText/Text（那里是标尺关的 T_R*，replace_existing 会覆盖）。
# ---------------------------------------------------------------------------

MECH_TEXT_TEX_PATH_DEFAULT = "/Game/Whitebox/MechText"
MECH_TEXT_MAT_PATH_DEFAULT = "/Game/Whitebox/LabelText/LabelText_M"
MECH_TEXT_PARAM = "TextTex"
ENGINE_PLANE_MESH = "/Engine/BasicShapes/Plane"
# 单字高下限（cm）：TASK-055 §6.4「单字高不得低于 20 cm，低于就报错而不是硬压」
MECH_TEXT_MIN_GLYPH_CM = 20.0
_TEXT_MANIFEST_CACHE = {}


def _text_mode(config):
    """blockoutTextMode：texture（默认）/ textrender；写错按默认并告警。"""
    mode = str(config.get("blockoutTextMode") or "texture").strip().lower()
    if mode not in ("texture", "textrender"):
        warn("blockoutTextMode=%r 不认识，按 texture 处理" % mode)
        return "texture"
    return mode


def _text_manifest_path(config):
    rel = str(config.get("blockoutTextManifest") or "BuildWhiteboxTool/文字/manifest.json")
    return rel if os.path.isabs(rel) else os.path.join(project_dir(), rel)


def _load_text_manifest(config):
    """读 render_mech_text.py 的 manifest：label → {text, lines, px, w, h, widthCm, heightCm, png}。

    读不到就返回空表（随后每条文字都会**报错**而不是静默跳过）—— 贴图是必需的输入，
    不允许「没有清单就悄悄退回 TextRender」。
    """
    path = _text_manifest_path(config)
    if path in _TEXT_MANIFEST_CACHE:
        return _TEXT_MANIFEST_CACHE[path]
    table = {}
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            payload = json.load(handle) or {}
        for item in payload.get("items") or []:
            if isinstance(item, dict) and item.get("label"):
                table[str(item["label"])] = item
        log("文字贴图清单 %s：%d 条（cm_per_px=%s）" % (path, len(table), payload.get("cmPerPx")))
    except Exception as exc:
        warn("文字贴图清单读取失败（%s）：%s —— 先跑 python scripts/render_mech_text.py"
             % (path, exc))
    _TEXT_MANIFEST_CACHE[path] = table
    return table


def _import_text_texture(png_path, asset_name, tex_path):
    """PNG → 贴图资产（参数与标尺关 _import_label_texture 同一套，只有落点不同）。"""
    if not png_path or not os.path.exists(png_path):
        raise RuntimeError("文字 PNG 不存在：%s" % png_path)
    task = unreal.AssetImportTask()
    task.set_editor_property("filename", png_path)
    task.set_editor_property("destination_path", tex_path)
    task.set_editor_property("destination_name", asset_name)
    task.set_editor_property("automated", True)
    task.set_editor_property("replace_existing", True)
    task.set_editor_property("save", True)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    objects = task.get_objects()
    texture = objects[0] if objects else unreal.load_asset(tex_path + "/" + asset_name)
    if texture is None:
        raise RuntimeError("导入文字贴图失败：%s" % png_path)
    for prop, value in (("mip_gen_settings", unreal.TextureMipGenSettings.TMGS_NO_MIPMAPS),
                        ("compression_settings", unreal.TextureCompressionSettings.TC_EDITOR_ICON),
                        ("compression_no_alpha", False),
                        ("srgb", True)):
        try:
            texture.set_editor_property(prop, value)
        except Exception:
            pass
    unreal.EditorAssetLibrary.save_loaded_asset(texture)
    return texture


def _ensure_text_material_instance(config, instance_name, texture):
    """材质实例资产（父 = LabelText_M，纹理参数 TextTex）。

    §6.2：父材质**只读**（load_asset 一次，不改属性、不 recompile、不 save_loaded_asset）。
    用资产而不是动态材质实例是因为 blockout-ue.md:108 已记「MID 存盘即丢」（TASK-050 实测）。
    """
    tex_path = str(config.get("mechTextTexturePath") or MECH_TEXT_TEX_PATH_DEFAULT)
    mat_path = str(config.get("mechTextMaterial") or MECH_TEXT_MAT_PATH_DEFAULT)
    asset_path = tex_path + "/" + instance_name
    instance = unreal.load_asset(asset_path)
    if instance is None:
        parent = unreal.load_asset(mat_path)
        if parent is None:
            raise RuntimeError("找不到文字父材质 %s" % mat_path)
        instance = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
            instance_name, tex_path, unreal.MaterialInstanceConstant,
            unreal.MaterialInstanceConstantFactoryNew())
        if instance is None:
            raise RuntimeError("创建材质实例失败：%s" % asset_path)
        ok_parent = False
        try:
            ok_parent = bool(unreal.MaterialEditingLibrary.set_material_instance_parent(instance, parent))
        except Exception as exc:
            warn("%s set_material_instance_parent 抛错：%s" % (asset_path, exc))
        if not ok_parent:
            try:
                instance.set_editor_property("parent", parent)
            except Exception as exc:
                raise RuntimeError("设置父材质失败：%s" % exc)
    ok_param = False
    try:
        ok_param = bool(unreal.MaterialEditingLibrary.set_material_instance_texture_parameter_value(
            instance, MECH_TEXT_PARAM, texture))
    except Exception as exc:
        warn("%s 写纹理参数抛错：%s" % (asset_path, exc))
    if not ok_param:
        warn("%s 写纹理参数 %s 返回 False" % (asset_path, MECH_TEXT_PARAM))
    bound = None
    try:
        bound = instance.get_texture_parameter_value(MECH_TEXT_PARAM)
    except Exception:
        bound = None
    if bound is None:
        warn("%s 的 %s 回读为空（平面会全透明）" % (asset_path, MECH_TEXT_PARAM))
    elif bound.get_name() != texture.get_name():
        warn("%s 的 %s 回读 %s，写的是 %s" % (asset_path, MECH_TEXT_PARAM,
                                            bound.get_name(), texture.get_name()))
    unreal.EditorAssetLibrary.save_loaded_asset(instance)
    return instance


def _place_texture_text(config, entry, actor, floor_box, floor_label, placed_boxes, batch, level_id,
                        folder_noun="MECH"):
    """贴图文字：一张 PNG 贴到地面平面上（无碰撞），四条排版约束与 TextRender 完全一致。

    与老路径唯一的差别是**尺寸来源**：不再调 get_text_world_size() 试缩字号，而是直接取
    manifest 的「像素 × cm_per_px」。字号在渲染 PNG 时就定好了（字高不足 20 cm 的条目在
    渲染脚本里就报错，这里再复核一次）。
    """
    text = str(entry.get("text") or "")
    entry_label = str(entry.get("label") or "")
    label = "%s_text" % (entry_label or "MECH")
    if not text:
        return None
    if floor_box is None:
        error("%s 找不到脚下地板，地面文字不生成" % label)
        return None
    mech = _collision_box(actor) or _bounds_box(actor)
    if mech is None:
        error("%s 读不到机关碰撞盒，地面文字不生成" % label)
        return None

    info = _load_text_manifest(config).get(entry_label)
    if info is None:
        error("%s 的文字贴图清单里没有这一条（先跑 python scripts/render_mech_text.py）" % label)
        return None
    if str(info.get("text") or "") != text:
        error("%s 文案与贴图清单不一致（清单 %r / 数据 %r）—— 重跑 render_mech_text.py"
              % (label, info.get("text"), text))
        return None
    # 每条文字可能有多档字号变体（装置行的可用进深只有 ~90 cm）：按「大 → 小」试，
    # 第一个能过四约束的就用。资产名不随变体变（仍是 T_<label> / MI_<label>）。
    variants = [v for v in (info.get("variants") or [info])
                if isinstance(v, dict)
                and float(v.get("widthCm") or 0.0) > 0.0 and float(v.get("heightCm") or 0.0) > 0.0]
    if not variants:
        error("%s 的文字贴图尺寸无效（清单里没有可用变体）" % label)
        return None

    area = str(entry.get("areaId") or "NA")
    z = floor_box["maxZ"] + 1.0
    obstacles = _text_obstacles(config, floor_label)

    mech_cx = (mech["minX"] + mech["maxX"]) * 0.5
    mech_cy = (mech["minY"] + mech["maxY"]) * 0.5

    def _scan(variant, step):
        """在给定网格步长下找第一个过四约束的位置（四约束与排名顺序都不变）。"""
        width_now = float(variant["widthCm"])
        height_now = float(variant["heightCm"])
        half_l_now = width_now * 0.5
        half_h_now = height_now * 0.5
        for cx, cy in _text_candidates(mech, floor_box, half_l_now, half_h_now, step=step):
            box = {"minX": cx - half_h_now, "maxX": cx + half_h_now,
                   "minY": cy - half_l_now, "maxY": cy + half_l_now,
                   "minZ": z, "maxZ": z + 5.0}
            if (box["minX"] < floor_box["minX"] + MECH_TEXT_FLOOR_CLEAR_CM
                    or box["maxX"] > floor_box["maxX"] - MECH_TEXT_FLOOR_CLEAR_CM
                    or box["minY"] < floor_box["minY"] + MECH_TEXT_FLOOR_CLEAR_CM
                    or box["maxY"] > floor_box["maxY"] - MECH_TEXT_FLOOR_CLEAR_CM):
                counters["outOfFloor"] = counters.get("outOfFloor", 0) + 1
                continue
            if _first_overlap(box, obstacles, MECH_TEXT_OBSTACLE_MARGIN_CM) is not None:
                counters["hitObstacle"] = counters.get("hitObstacle", 0) + 1
                continue
            if _first_overlap(box, placed_boxes, MECH_TEXT_OBSTACLE_MARGIN_CM) is not None:
                counters["hitOtherText"] = counters.get("hitOtherText", 0) + 1
                continue
            return cx, cy, box
        return None

    def _away(cx, cy):
        return ((cx - mech_cx) ** 2 + (cy - mech_cy) ** 2) ** 0.5

    chosen = None
    rejected = []
    counters = {}
    for variant in variants:
        glyph_cm = float(variant.get("glyphHeightCm") or 0.0)
        if glyph_cm < MECH_TEXT_MIN_GLYPH_CM:
            rejected.append("px=%s 字高 %.1f cm < %.0f"
                            % (variant.get("px"), glyph_cm, MECH_TEXT_MIN_GLYPH_CM))
            continue
        found = _scan(variant, MECH_TEXT_GRID_CM)
        if found is not None and _away(found[0], found[1]) > MECH_TEXT_FAR_CM:
            # 质量守卫（不是判据）：排到离家太远时用细网格再找一次，**只有更近才采纳**。
            # 第 1 轮 M118 就这么被排到 25 m 外、压在 M113 门的行程上（ACCEPT-055 §4-A1）。
            fine = _scan(variant, MECH_TEXT_FINE_GRID_CM)
            if fine is not None and _away(fine[0], fine[1]) < _away(found[0], found[1]):
                log("%s 原位置离家 %.0f cm，细网格重挑到 %.0f cm"
                    % (label, _away(found[0], found[1]), _away(fine[0], fine[1])))
                found = fine
        if found is not None:
            chosen = (variant,) + tuple(found)
            break
        rejected.append("px=%s（%.0f×%.0f cm）放不下"
                        % (variant.get("px"), float(variant["widthCm"]),
                           float(variant["heightCm"])))
    if chosen is None:
        error("%s 附近放不下地面文字（%d 个字号变体都试过：%s；候选被拒：%s），未生成"
              % (label, len(variants), "；".join(rejected),
                 "、".join("%s %d" % (key, value) for key, value in sorted(counters.items())) or "无"))
        return None

    variant, cx, cy, box = chosen
    width_cm = float(variant["widthCm"])
    height_cm = float(variant["heightCm"])
    cx, cy, box, nudge_cm = _nudge_text_inside_floor(
        cx, cy, box, floor_box, obstacles, placed_boxes, label, sprite_cm=0.0)

    plane_actor = None
    try:
        plane_mesh = unreal.load_asset(ENGINE_PLANE_MESH)
        if plane_mesh is None:
            error("%s 找不到 %s" % (label, ENGINE_PLANE_MESH))
            return None
        tex_path = str(config.get("mechTextTexturePath") or MECH_TEXT_TEX_PATH_DEFAULT)
        texture = _import_text_texture(str(variant.get("png") or ""),
                                       btext.texture_asset_name(entry_label), tex_path)
        instance = _ensure_text_material_instance(
            config, btext.material_instance_name(entry_label), texture)

        plane_actor = spawn(unreal.StaticMeshActor, unreal.Vector(cx, cy, z),
                            unreal.Rotator(0.0, 0.0, btext.TEXT_PLANE_YAW_DEG))
        if plane_actor is None:
            error("%s 地面文字平面生成失败（StaticMeshActor 为空）" % label)
            return None
        set_label(plane_actor, label)
        set_folder(plane_actor, "WB/%s/%s/text" % (area, folder_noun or "MECH"))
        set_tag(plane_actor, config.get("tag") or TAG, batch, level_id)

        comp = plane_actor.get_component_by_class(unreal.StaticMeshComponent)
        if comp is None:
            error("%s 地面文字平面没有 StaticMeshComponent" % label)
            destroy_actor(plane_actor)
            return None
        comp.set_static_mesh(plane_mesh)
        # 缩放按下标来：局部 +X 是贴图横向（widthCm）、局部 +Y 是贴图纵向（heightCm）。
        # 写成 (height, width) 会把图拉扁、占位尺寸也转 90°（本轮实测踩到：文字块 X 向 504 cm 越出地板）。
        try:
            comp.set_editor_property("relative_scale3d",
                                     unreal.Vector(width_cm / 100.0, height_cm / 100.0, 1.0))
        except Exception as exc:
            warn("%s 设平面缩放失败：%s" % (label, exc))
        comp.set_material(0, instance)
        comp.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
        try:
            comp.set_editor_property("cast_shadow", False)
        except Exception:
            pass
        try:
            plane_actor.set_actor_enable_collision(False)
        except Exception:
            pass

        box["label"] = label
        placed_boxes.append(box)
        entry["text_layout"] = {
            "textBox": box,
            "nudgeCm": round(nudge_cm, 2) if abs(nudge_cm) > 0.01 else None,
            "mechBox": dict(mech),
            "obstacles": [dict(item) for item in obstacles
                          if abs(((item["minX"] + item["maxX"]) * 0.5) - cx) < 800.0
                          and abs(((item["minY"] + item["maxY"]) * 0.5) - cy) < 800.0],
            "texture": btext.texture_asset_name(entry_label),
            "materialInstance": btext.material_instance_name(entry_label),
        }
        entry["text_box"] = {"x": round(cx, 2), "y": round(cy, 2), "z": round(z, 2),
                             "length": round(width_cm, 2), "height": round(height_cm, 2),
                             "worldSize": None, "lines": len(variant.get("lines") or []),
                             "texturePx": variant.get("px"), "mode": "texture"}
        return box
    except Exception as exc:
        warn("%s 贴图文字失败：%s" % (label, exc))
        if plane_actor is not None:
            try:
                destroy_actor(plane_actor)
            except Exception:
                pass
        return None


# ---------------------------------------------------------------------------
# TASK-052：NPC / 任务点（内容类）。
#   - 地面文字：复用机关文字的排版 / 字体 / 折行逻辑（place_mechanism_text），
#     文案由「NPC 类别 + hint」/「任务 qid + 角色」拼成，落在占位脚下。
#   - 任务点 actor（AWBQuestPoint）：交付点出提示条，状态可回读（探针用）。
#     它自己不画几何、不挡人 —— 体块由占位（Blockout 圆柱，collide:false）负责。
# ---------------------------------------------------------------------------

# TASK-055：文案词表搬到 scripts/blockout_text.py —— 宿主渲染脚本要用同一份，不复制第二套
NPC_ROLE_LABEL = btext.NPC_ROLE_LABEL
QUEST_ROLE_LABEL = btext.QUEST_ROLE_LABEL


def _marker_index(doc, config=None):
    """标记 id → 标记。

    源是 level.json 时直接取；源是构建包时 doc 里没有 markers（A5：本轮不改 build_package 的
    payload），按 config.levelJson 的源文件补读一次 —— 只读 attrs 文案（nrole / hint / qrole /
    qid），不参与几何 / 占位派生。读不到就返回空表（文案退回类别，任务点属性留空）。
    """
    out = {}

    def _collect(source):
        for marker in ((source or {}).get("birdseye") or {}).get("markers") or []:
            if isinstance(marker, dict) and marker.get("id"):
                out.setdefault(str(marker["id"]), marker)

    _collect(doc)
    if out:
        return out
    path = ""
    if config:
        try:
            path = level_source.resolve_level_json(config, project_dir())
        except Exception:
            path = str(config.get("levelJson") or "")
    if path and os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8-sig") as handle:
                _collect(json.load(handle))
        except (OSError, ValueError):
            pass
    return out


_marker_attrs = btext.marker_attrs


# TASK-053（批 5）保留三类的地面文字口径。单位一律换成米（玩家看得懂）：
#   演出 → 时长 / 能不能跳 / 节拍条目；镜头 → 臂长 / 净空；音频 → 类型 / 半径。
AUDIO_TYPE_LABEL = btext.AUDIO_TYPE_LABEL
_meters = btext.meters
_fmt_num = btext.fmt_num


# TASK-055：文案拼装搬到 scripts/blockout_text.py（宿主渲染脚本渲 PNG 时用同一份，不复制第二套）
content_text_of = btext.content_text_of


def place_content_text(config, item, marker, actor, placed_boxes, batch, level_id):
    """NPC / 任务点的地面文字：复用机关文字的排版，只是换文件夹与文案。"""
    label = str(item.get("label") or "PH")
    text = content_text_of(item, marker)
    if not text:
        return None
    try:
        floor_info = find_support_floor(actor.get_actor_location(), config)
    except Exception:
        floor_info = None
    entry = {"label": label, "areaId": item.get("areaId"), "text": text}
    return place_mechanism_text(config, entry, actor,
                                floor_info[1] if floor_info else None,
                                floor_info[0].get_actor_label() if floor_info else "",
                                placed_boxes, batch, level_id, folder_noun="PH")


def place_quest_point(config, item, marker, level_id, batch, dry_run=False):
    """spawn 一个 AWBQuestPoint（交付点提示条）。返回 (ok, 报告行)。"""
    mid = str(item.get("id") or "")
    area = str(item.get("areaId") or "NA")
    label = "%s_QUEST_%s" % (area, mid)
    attrs = _marker_attrs(marker)
    qid = str(attrs.get("qid") or "").strip()
    qrole = str(attrs.get("qrole") or "").strip()
    hint = content_text_of(item, marker)
    pos = item.get("pos") or [0, 0, 0]
    radius = 250.0
    if str(item.get("class")) == "quest":
        radius = 250.0
    row = {"id": mid, "label": label, "qid": qid, "qrole": qrole,
           "pos": [float(v) for v in pos], "radius": radius, "hint": hint}

    if dry_run:
        return True, row

    try:
        location = unreal.Vector(float(pos[0]) * 100.0, float(pos[1]) * 100.0, float(pos[2]) * 100.0)
    except (TypeError, ValueError, IndexError):
        return False, "pos 非数值"

    try:
        cls = _load_prototype_class("WBQuestPoint")
    except RuntimeError as exc:
        return False, str(exc)
    actor = spawn(cls, location, unreal.Rotator(0.0, 0.0, 0.0))
    if actor is None:
        return False, "生成任务点 actor 失败"

    set_label(actor, label)
    set_folder(actor, "WB/%s/QUEST" % area)
    set_tag(actor, config.get("tag") or TAG, batch, level_id)

    for prop, value in (("QuestId", qid), ("QuestRole", qrole), ("QuestHint", hint),
                        ("InteractRadius", radius)):
        if not mechanism_spawn.set_prop(actor, prop, value):
            warn("%s 写 %s 失败（原型上找不到这个属性）" % (label, prop))
    return True, row


def flatten_tall_shadows(config):
    """让高于 MECH_TEXT_SHADOW_CUT_CM 的生成物不投阴影（§12-A14 的落地做法）。

    背景光是一盏俯角 −50° 的定向光，400–600 cm 的墙体 / 机关会在地面上拉出 4 m 宽的暗带；
    文字材质受光，暗带里就是「暗底暗字」。文字位置不许动（M110–M121），所以本轮改光照：
    把高构件的 CastShadow 关掉，地面变成均匀受光，深色字在任何位置都清楚。
    只改静态网格组件的 cast_shadow，不动几何 / 碰撞 / 数据。
    """
    changed = []
    tag = config.get("tag") or TAG
    for actor in all_level_actors():
        if not actor_is_generated(actor, tag):
            continue
        box = _collision_box(actor)
        if box is None:
            continue
        height = box["maxZ"] - box["minZ"]
        if height < MECH_TEXT_SHADOW_CUT_CM:
            continue
        label = ""
        try:
            label = actor.get_actor_label()
            comps = actor.get_components_by_class(unreal.StaticMeshComponent)
        except Exception:
            comps = []
        done = False
        for comp in comps:
            try:
                comp.set_editor_property("cast_shadow", False)
                done = True
            except Exception as exc:
                warn("%s 关阴影失败：%s" % (label, exc))
        if done:
            changed.append("%s(%.0f cm)" % (label, height))
    if changed:
        log("已关闭 %d 个高构件（≥%.0f cm）的阴影：%s"
            % (len(changed), MECH_TEXT_SHADOW_CUT_CM, "、".join(changed)))
    # 蓝图墙体（Blockout_Box_C 等）的 CastShadow 会被构造脚本重置回 True（实测），
    # 所以再补一手：把背景定向光抬到近乎垂直（俯角 −84°），600 cm 高的墙体影子缩到约 60 cm，
    # 不会再压到 200 cm 开外的地面上。灯是我们自己生成的普通 actor，rotation 会正常存盘。
    for actor in all_level_actors():
        try:
            if str(actor.get_actor_label()) != "BG_DirectionalLight":
                continue
            rot = actor.get_actor_rotation()
            actor.set_actor_rotation(unreal.Rotator(0.0, -84.0, float(rot.yaw)), False)
            log("背景定向光俯角改为 −84°（原 %.1f°），消除 4 m 暗带" % float(rot.pitch))
        except Exception as exc:
            warn("背景定向光调整失败：%s" % exc)
    return changed


BG_DIR_LABEL = "BG_DirectionalLight"
BG_SKY_LABEL = "BG_SkyLight"
BG_ATMO_LABEL = "BG_SkyAtmosphere"
BG_PP_LABEL = "BG_PostProcess"
BG_LIGHT_COLOR = (255, 224, 190)
BG_EXPOSURE_BIAS = -1.5


def _find_background_actor(label):
    for actor in all_level_actors():
        try:
            if str(actor.get_actor_label()) == label:
                return actor
        except Exception:
            pass
    return None


def _ensure_background_actor(label, actor_class, location, rotation):
    """按 label 复用 / 补建背景 actor（幂等：重复生成不堆叠）。"""
    actor = _find_background_actor(label)
    if actor is None:
        actor = spawn(actor_class, location, rotation)
        if actor is not None:
            set_label(actor, label)
            set_folder(actor, "WB/_BG")
            log("补建背景 actor %s" % label)
    else:
        try:
            set_folder(actor, "WB/_BG")
        except Exception:
            pass
    return actor


def sunlight_from_package(level_doc):
    """只读构建包顶层 sunlight（照 lights[] 的既有做法）。

    读 level.json 回退时（_source != "package"）没有构建包 sunlight → 返回 None（不生成自然光）。
    """
    if not isinstance(level_doc, dict) or level_doc.get("_source") != "package":
        return None
    path = level_doc.get("_path") or ""
    if not path or not os.path.exists(path):
        return None
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            raw = json.load(handle)
    except Exception as exc:
        warn("读取构建包 sunlight 失败：%s" % exc)
        return None
    item = raw.get("sunlight") if isinstance(raw, dict) else None
    if not isinstance(item, dict) or not item:
        return None
    return item


def resolve_sunlight(level_doc):
    """解析本关整关自然光（构建包 sunlight + 工程级已验证参数 自然光.json）。

    返回 sunlight_spec.resolve 的结果：mode / preset / requested / enabled / source / params / error。
    uniform / 缺省 → enabled=False（现行行为一字不变）；error 非空 = 数据错（不静默降级、不启用）。
    """
    try:
        return sunlight_spec.resolve(sunlight_from_package(level_doc), project_dir())
    except Exception as exc:
        return {
            "mode": "uniform", "preset": "day", "requested": False, "enabled": False,
            "source": "自然光参数解析失败", "params": None,
            "error": "解析自然光参数失败：%s" % exc,
        }


def sunlight_flatten_needed(sunlight_info):
    """是否执行 flatten_tall_shadows：uniform（缺省）照旧关高件阴影 + 压 −84°；natural 跳过。"""
    return not bool((sunlight_info or {}).get("enabled"))


def spawn_background_lighting(config, batch, level_id, sunlight_info=None):
    """补足场景侧背景光照（TASK-067）：方向光 + 天空大气 + 实时捕获天空光 + 曝光偏置。

    幂等：按 label 复用 / 补建四个背景 actor，新建关卡与复跑已有地图都走这里，重复生成不堆叠。
    **不打 LW_GEN tag**：它们不是数据生成物，冒烟 / 差异审计不应把它们算进「生成物」；
    只放进 `WB/_BG` 文件夹方便识别（差异审计归「手摆 / 非生成 actor」桶）。
    天空光只有捕获场景、场景里没有天空大气时抓到的是黑图（环境光为 0）；配 SkyAtmosphere 并开
    实时捕获、把天空光调成暖中性，才能让地形默认受光材质（DynamicMesh 无法线时引擎按 +Y 打光）
    回到图例灰；PostProcessVolume 的 −1.5 EV 偏置压住白盒过曝。

    整关自然光（2026-12-27，sunlight_info.enabled）：太阳按 sunAzimuthDeg / sunElevationDeg 摆位、
    SkyLight 强度 / 颜色按 skyIntensity / skyColor、天光下半球用纯色底色 = skyColor 的线性值 ×
    floorLight（lower_hemisphere_is_black = True + lower_hemisphere_color；缺省 0 = 现行纯黑）、
    太阳方向光强度按可选 sunIntensity（params 写了才把方向光组件 intensity 写成该值；缺省继续 6.0）、
    太阳方向光颜色按可选 sunColor（params 写了才把方向光组件 light_color 写成该值；缺省不写 = 保持引擎默认白）、
    PostProcessVolume 改固定曝光（关掉引擎自动曝光，
    AEM_Manual + 不用物理相机曝光）并写 exposureBias（画面亮度只由参数决定）；
    天光仍 Movable + real_time_capture（不遮蔽，防死黑硬前提，不得改）；ambientFloor 托住天光强度
    （写进 SkyLight 的强度 = max(skyIntensity, ambientFloor)）。
    uniform / 缺省时上面每一项都与改前一字不变。返回引擎回读（自然光报告用；uniform 时为空 dict）。
    """
    natural = bool((sunlight_info or {}).get("enabled"))
    params = (sunlight_info or {}).get("params") if natural else None
    readback = {}
    try:
        if natural:
            # 真实太阳方位 / 高度（0 = +X、逆时针为正 → 与 UE yaw 同号）
            sun_pitch, sun_yaw = sunlight_spec.sun_rotation(params)
            dir_rotation = unreal.Rotator(0.0, float(sun_pitch), float(sun_yaw))
        else:
            dir_rotation = unreal.Rotator(0.0, -50.0, -35.0)
        dir_light = _ensure_background_actor(
            BG_DIR_LABEL, unreal.DirectionalLight,
            unreal.Vector(0.0, 0.0, 1200.0), dir_rotation)
        if dir_light is not None:
            if natural:
                # 复用的旧方向光也摆到本关太阳方位（新建的已是这个朝向，写同一份值，幂等）
                try:
                    dir_light.set_actor_rotation(dir_rotation, False)
                except Exception as exc:
                    warn("背景定向光摆位失败：%s" % exc)
            comp = dir_light.get_component_by_class(unreal.DirectionalLightComponent)
            if comp is not None:
                # 可选 sunIntensity：natural 且参数写了才用该值；缺省（含 uniform）继续写 6.0
                dir_intensity = 6.0
                if natural and params.get("sunIntensity") is not None:
                    dir_intensity = float(params["sunIntensity"])
                try:
                    comp.set_editor_property("intensity", dir_intensity)
                except Exception:
                    pass
                if natural and params.get("sunColor") is not None:
                    # 可选 sunColor：natural 且参数写了才写方向光 light_color；缺省（含 uniform）不写（保持引擎默认白）
                    try:
                        sun_color = [int(v) for v in params["sunColor"]]
                        comp.set_editor_property("light_color", unreal.Color(
                            r=sun_color[0], g=sun_color[1], b=sun_color[2], a=255))
                    except Exception:
                        pass

        if natural:
            sky_intensity = float(sunlight_spec.effective_sky_intensity(params))
            sky_color = [int(v) for v in params["skyColor"]]
        else:
            sky_intensity = 1.0
            sky_color = BG_LIGHT_COLOR
        sky_light = _ensure_background_actor(
            BG_SKY_LABEL, unreal.SkyLight,
            unreal.Vector(0.0, 0.0, 600.0), unreal.Rotator(0.0, 0.0, 0.0))
        if sky_light is not None:
            comp = sky_light.get_component_by_class(unreal.SkyLightComponent)
            if comp is not None:
                try:
                    comp.set_mobility(unreal.ComponentMobility.MOVABLE)
                except Exception:
                    pass
                try:
                    comp.set_editor_property("intensity", sky_intensity)
                except Exception:
                    pass
                try:
                    comp.set_editor_property("light_color", unreal.Color(
                        r=sky_color[0], g=sky_color[1], b=sky_color[2], a=255))
                except Exception:
                    pass
                # 天光不遮蔽（防死黑硬前提）：实时捕获照旧开，不加 DFAO / occlusion
                try:
                    comp.set_editor_property("real_time_capture", True)
                except Exception:
                    pass
                if natural:
                    # 天光下半球底色（2026-12-27，floorLight）：纯色 = skyColor 的线性值 × floorLight，
                    # 让朝下的面（天花板 / 屋檐底 / 门洞顶）不再是死黑；uniform / 缺省不写这两项。
                    try:
                        comp.set_editor_property("lower_hemisphere_is_black", True)
                    except Exception as exc:
                        warn("背景天光下半球纯色开关设置失败：%s" % exc)
                    try:
                        floor_rgb = sunlight_spec.floor_light_color(params)
                        comp.set_editor_property("lower_hemisphere_color", unreal.LinearColor(
                            r=float(floor_rgb[0]), g=float(floor_rgb[1]), b=float(floor_rgb[2]), a=1.0))
                    except Exception as exc:
                        warn("背景天光下半球底色设置失败：%s" % exc)
                try:
                    comp.recapture_sky()
                except Exception:
                    pass

        _ensure_background_actor(
            BG_ATMO_LABEL, unreal.SkyAtmosphere,
            unreal.Vector(0.0, 0.0, 0.0), unreal.Rotator(0.0, 0.0, 0.0))

        exposure_bias = float(params["exposureBias"]) if natural else BG_EXPOSURE_BIAS
        pp = _ensure_background_actor(
            BG_PP_LABEL, unreal.PostProcessVolume,
            unreal.Vector(0.0, 0.0, 0.0), unreal.Rotator(0.0, 0.0, 0.0))
        if pp is not None:
            try:
                pp.set_editor_property("unbound", True)
                pp.set_editor_property("priority", 10.0)
                settings = pp.get_editor_property("settings")
                if natural:
                    # 固定曝光（2026-12-27）：关掉引擎自动曝光，画面亮度只由参数决定、不随视角 / 场景自适应
                    sunlight_spec.apply_fixed_exposure(settings, unreal, params)
                else:
                    settings.set_editor_property("override_auto_exposure_bias", True)
                    settings.set_editor_property("auto_exposure_bias", exposure_bias)
                pp.set_editor_property("settings", settings)
            except Exception as exc:
                warn("背景后处理曝光偏置设置失败：%s" % exc)
        if natural:
            readback = sunlight_spec.collect_readback(unreal, dir_light, sky_light, pp, params)
            log("背景灯光（自然光）：太阳方位 %.1f° / 高度 %.1f°，天光强度 %.2f，曝光偏置 %+.2f EV（固定曝光），"
                "环境光下限 %.2f（按 label 复用，未打 tag）" % (
                    float(params["sunAzimuthDeg"]), float(params["sunElevationDeg"]),
                    sky_intensity, exposure_bias, float(params["ambientFloor"])))
        else:
            log("背景灯光：方向光 + 天空大气 + 实时天空光 + 曝光偏置 %.1f EV（按 label 复用，未打 tag）"
                % BG_EXPOSURE_BIAS)
    except Exception as exc:
        warn("背景灯光生成失败：%s" % exc)
    return readback


def save_level():
    subsys = level_subsystem()
    if subsys is not None and hasattr(subsys, "save_current_level"):
        try:
            if subsys.save_current_level():
                return True
        except Exception as exc:
            warn("保存关卡失败：%s" % exc)
    try:
        return bool(unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True))
    except Exception as exc:
        warn("保存包失败：%s" % exc)
    return False


# --------------------------------------------------------------------------
# P0-4：按 spawn 标记自动生成 PlayerStart
#   - 位置 = marker.pos（米 × 100）；朝向 = facing（度，0 = +X、逆时针为正 → 直接作为 UE yaw，
#     与仓库既有 rot / obb.yaw 口径同号，不做额外换算）。
#   - 主出生点 = birdseye.markers 数组中第一条 kind=spawn 的标记（规则写在 level_source 里，
#     生成 / 冒烟共用同一份）；多个 spawn 只生成这一个 PlayerStart。
#   - 稳定 label = naming.labelTemplate 的 kind 位写 PlayerStart、id 取 marker.id。
#   - 重跑：先按 config.tag 清掉旧批次；再按 PLAYER_START_TAG / 同一 label 找到旧的那一个并删掉，
#     生成新的一个 —— 永远只有 1 个，不丢不重。dry-run 不 spawn。
# --------------------------------------------------------------------------

def _player_start_class():
    cls = getattr(unreal, "PlayerStart", None)
    if cls is not None:
        return cls
    try:
        cls = unreal.load_class(None, "/Script/Engine.PlayerStart")
        if cls:
            return cls
    except Exception:
        pass
    raise RuntimeError("找不到 unreal.PlayerStart，无法生成出生点")


def _is_player_start_actor(actor, label, tag):
    try:
        tags = {str(item) for item in actor.tags}
    except Exception:
        tags = set()
    if PLAYER_START_TAG in tags:
        return True
    if tag not in tags:
        return False
    try:
        return str(actor.get_actor_label()) == label
    except Exception:
        return False


def ensure_player_start(config, marker, level_id, batch, dry_run=False):
    """生成（或重建）主出生点的唯一 PlayerStart。返回 (ok, detail dict)。"""
    detail = level_source.player_start_spec({"birdseye": {"markers": [marker]}},
                                            config)
    detail["generated"] = 0
    if not detail.get("valid", True):
        return False, detail
    if dry_run:
        detail["skipped"] = "dry_run"
        return True, detail
    try:
        cls = _player_start_class()
        location = detail["locationCm"]
        tag = config.get("tag") or TAG
        # 先记下旧的那一个（clear_generated 之后一般已没有；deleteBeforeGenerate=false 时才走到这里）
        stale_actors = []
        for old in list(all_level_actors()):
            try:
                if _is_player_start_actor(old, detail["label"], tag):
                    stale_actors.append(old)
            except Exception:
                pass
        actor = spawn(cls, unreal.Vector(location[0], location[1], location[2]),
                      unreal.Rotator(0.0, 0.0, detail["yaw"]))
        if actor is None:
            detail["error"] = "生成 PlayerStart actor 失败"
            return False, detail
        set_label(actor, detail["label"])
        set_folder(actor, detail["folder"])
        set_tag(actor, config.get("tag") or TAG, batch, level_id)
        try:
            actor.tags.append(unreal.Name(PLAYER_START_TAG))
        except Exception:
            pass
        detail["generated"] = 1
        # 新 actor 落地后再删旧的那一个 / 旧 label 的重复 —— 生成失败时不丢旧的。
        for stale in stale_actors:
            try:
                destroy_actor(stale)
            except Exception as exc:
                warn("清理旧 PlayerStart 失败：%s" % exc)
        return True, detail
    except Exception as exc:
        detail["error"] = str(exc)
        return False, detail


def _report_stems(level_doc, config):
    """白盒报告的 stem（不含 .json / .md）列表：优先 level_doc，失败时退回 config。"""
    doc = level_doc if isinstance(level_doc, dict) else {}
    target_dir = os.path.dirname(str(doc.get("_path") or ""))
    level_id = str((doc.get("meta") or {}).get("levelId") or "")
    if config and (not target_dir or not level_id):
        try:
            path = level_source.resolve_level_json(config, project_dir())
        except Exception:
            path = ""
        if path:
            target_dir = target_dir or os.path.dirname(path)
            if not level_id and os.path.exists(path):
                try:
                    with open(path, "r", encoding="utf-8-sig") as handle:
                        level_id = str((json.load(handle).get("meta") or {}).get("levelId") or "")
                except (OSError, ValueError):
                    level_id = ""
            if not level_id:
                base = os.path.basename(path)
                if base.endswith("_Level.json"):
                    level_id = base[: -len("_Level.json")]
                elif base:
                    level_id = os.path.splitext(base)[0]
    if not target_dir:
        env_config = os.environ.get("LW_CONFIG") or ""
        target_dir = (os.path.dirname(env_config) if env_config
                      else os.path.join(project_dir(), "BuildWhiteboxTool"))
    if level_id:
        return [os.path.join(target_dir, "%s_白盒报告" % level_id)]
    # 连关卡号都拿不到：把该目录里已有的白盒报告全部覆盖成这次失败（不留旧「通过」）。
    try:
        return [os.path.join(target_dir, name[: -len(".json")])
                for name in os.listdir(target_dir) if name.endswith("_白盒报告.json")]
    except OSError:
        return []


def _write_markdown(path, lines):
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")


def write_failure_report(config, level_doc, batch, started, exc, dry_run=False):
    """异常 / 半途失败：用当次 batch 与真实原因覆盖同一路径的旧报告（JSON + MD）。"""
    effective = dict(level_doc or {})
    if not effective.get("_path") and config:
        try:
            level_path = level_source.resolve_level_json(config, project_dir())
        except Exception:
            level_path = ""
        if level_path:
            effective["_path"] = level_path
    payload = {
        "status": "failed",
        "ok": False,
        "batch": batch,
        "dryRun": bool(dry_run),
        "error": str(exc),
        "errors": list(_errors) + ([str(exc)] if str(exc) not in _errors else []),
        "warnings": list(_warnings),
        "levelPath": str((config or {}).get("levelPath") or ""),
        "levelJson": str(effective.get("_path") or ""),
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
        "durationMs": int((time.time() - started) * 1000),
    }
    written = []
    for stem in _report_stems(level_doc, config):
        try:
            with open(stem + ".json", "w", encoding="utf-8") as handle:
                json.dump(payload, handle, ensure_ascii=False, indent=2)
            _write_markdown(stem + ".md", [
                "# 白盒生成报告",
                "",
                "- 结果：失败",
                "- 批次：%s" % batch,
                "- 关卡：%s" % payload["levelPath"],
                "- 错误：%s" % exc,
                "- 耗时：%.1f s" % (payload["durationMs"] / 1000.0),
                "",
                "本次生成未完成，以上是本次批次的失败原因；上一批的报告已作废。",
            ])
            written.append(stem + ".json")
        except OSError as write_exc:
            try:
                unreal.log_error(LOG_PREFIX + "失败报告写入失败：%s" % write_exc)
            except Exception:
                pass
    return written


def write_report(level_doc, level_path, batch, counts, started, dry_run, ph_counts=None,
                 zone_rows=None, quest_rows=None, terrain=None, player_start=None, unmaterialized=None,
                 concept_cards=None, sunlight=None):
    ph_counts = ph_counts or {}
    # 整关自然光报告栏（2026-12-27）：没传就按 uniform（缺省）上报，老调用点不炸
    sun_block = sunlight or sunlight_spec.report_block(None, None)
    zone_rows = zone_rows or []
    quest_rows = quest_rows or []
    failed = bool(_errors)
    if dry_run:
        status = "failed" if failed else "dry_run"
    else:
        status = "failed" if failed else "passed"
    payload = {
        "status": status,
        "ok": status == "passed",
        "error": _errors[0] if _errors else "",
        "batch": batch,
        "levelPath": level_path,
        "levelJson": level_doc.get("_path", ""),
        "source": level_doc.get("_source", "level"),
        "packageHash": level_doc.get("_packageHash", ""),
        "levelVersion": (level_doc.get("meta") or {}).get("version"),
        "dryRun": bool(dry_run),
        "generated": sum(counts.values()),
        "byKind": counts,
        "placeholders": {
            "generated": sum(ph_counts.values()),
            "byClass": dict(sorted(ph_counts.items())),
        },
        # TASK-051-B §12-A3：触发区的「目标 id → 实际解析到的 label」写进报告，供冒烟 / 差异审计对账
        "triggerZones": {
            "generated": len(zone_rows),
            "zones": zone_rows,
        },
        # TASK-052：任务点 actor（AWBQuestPoint）的写盘值，供冒烟回读对账
        "questPoints": {
            "generated": len(quest_rows),
            "points": quest_rows,
        },
        # P0-4：按 spawn 标记载入的 PlayerStart（主出生点规则见 level_source.PLAYER_START_PRIMARY_RULE）
        "playerStart": dict(player_start or {"expected": 0, "generated": 0}),
        # P0-4：未物化的可选区 / 未接通的通道单列，不混在「已建好」里。
        "unmaterialized": {
            "optionalAreas": list((unmaterialized or {}).get("optionalAreas") or []),
            "mainRouteUnbuiltAreas": list((unmaterialized or {}).get("mainRouteUnbuiltAreas") or []),
            "unconnectedChannels": list((unmaterialized or {}).get("unconnectedChannels") or []),
        },
        # 整关自然光（2026-12-27）：模式、预设、是否启用、参数来源、参数、引擎回读
        "sunlight": sun_block,
        "warnings": _warnings,
        "errors": _errors,
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
        "durationMs": int((time.time() - started) * 1000),
    }
    if terrain:
        # TASK-066 §6.7：地形计数（水 / 瀑布；无地形关卡不加这个键，老报告不变）。
        # 3c 起山体不在此段（走构件主循环的 mesh 路径，打 MOUNTAIN_TAG）。
        payload["terrain"] = {
            "water": int(terrain.get("water", 0)),
            "waterfalls": int(terrain.get("waterfalls", 0)),
            "expected": dict(terrain.get("expected") or {}),
            "cleared": int(terrain.get("cleared", 0)),
            "problems": list(terrain.get("problems") or []),
        }
    if concept_cards:
        # 概念图 3D UI（2026-12-22）：无概念图标记的老关卡不加这个键，老报告不变。
        payload["conceptCards"] = {
            "expected": int(concept_cards.get("expected", 0)),
            "generated": int(concept_cards.get("generated", 0)),
            "missing": int(concept_cards.get("missing", 0)),
            "dryRun": bool(concept_cards.get("dryRun")),
            "rows": list(concept_cards.get("rows") or []),
        }
    target_dir = os.path.dirname(level_doc.get("_path", "")) or project_dir()
    level_id = str((level_doc.get("meta") or {}).get("levelId") or "L")
    stem = os.path.join(target_dir, "%s_白盒报告" % level_id)
    global _REPORT_MD_NAME
    _REPORT_MD_NAME = os.path.basename(stem) + ".md"
    json_path = stem + ".json"
    with open(json_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)

    lines = [
        "# 白盒生成报告",
        "",
        "- 批次：%s" % batch,
        "- 关卡：%s" % level_path,
        "- 数据来源：%s" % ("构建包" if payload["source"] == "package" else "level.json"),
        "- 输入：%s（v%s）" % (payload["levelJson"], payload["levelVersion"]),
        "- 结果：%s" % ("失败" if failed else ("dry-run（只解析，未生成）" if dry_run else "通过")),
    ]
    if payload["packageHash"]:
        lines.append("- 包哈希：`%s`" % payload["packageHash"])
    lines += [
        "- 生成：%d 个" % payload["generated"],
        "- 占位：%d 个" % payload["placeholders"]["generated"],
        "- 触发区：%d 个" % len(zone_rows),
        "- 任务点：%d 个" % len(quest_rows),
    ]
    ps = payload["playerStart"]
    if ps.get("expected"):
        state_text = "已生成" if ps.get("generated") else ("dry-run 未生成" if dry_run else "未生成")
        lines.append("- PlayerStart：%d 个（%s；主出生点 %s @ %s，yaw %s°；spawn 标记 %d 个，规则：%s）" % (
            int(ps.get("generated") or 0), state_text,
            ps.get("id") or "?", ps.get("areaId") or "?",
            ("%g" % float(ps.get("yaw") or 0.0)), int(ps.get("spawnCount") or 0),
            ps.get("rule") or level_source.PLAYER_START_PRIMARY_RULE))
    else:
        lines.append("- PlayerStart：0 个（数据里没有 spawn 标记）")
    if terrain:
        lines.append("- 地形：水 %d / 瀑布 %d" % (
            payload["terrain"]["water"], payload["terrain"]["waterfalls"]))
    if concept_cards:
        lines.append("- 概念图 3D UI：%d / %d 张（缺图 %d 张）" % (
            int(concept_cards.get("generated", 0)), int(concept_cards.get("expected", 0)),
            int(concept_cards.get("missing", 0))))
    lines += [
        "- 耗时：%.1f s" % (payload["durationMs"] / 1000.0),
        "",
        "## 按类型",
    ]
    for kind in sorted(counts):
        lines.append("- %s：%d" % (kind, counts[kind]))
    if zone_rows:
        lines += ["", "## 触发区（盒尺寸 / 条件 / 目标 → 解析到的 label）"]
        for row in zone_rows:
            lines.append("- %s（%s）：center %s / size %s；条件 %s；目标 %s" % (
                row["label"], row["id"], row["center"], row["size"],
                "；".join(row["conditions"]), "；".join(row["targets"])))
    lines += ["", "## 按类（占位：敌人 / 场景）"]
    if ph_counts:
        for klass in sorted(ph_counts):
            lines.append("- %s：%d" % (klass, ph_counts[klass]))
    else:
        lines.append("- 无（该关 markers 里没有走占位的类）")
    lines += ["", "## 未物化的可选区 / 未接通的通道"]
    optional_areas = payload["unmaterialized"]["optionalAreas"]
    if optional_areas:
        lines.append("- 未物化的可选区（不在主线路线、数据里没有可走面）：" + "、".join(
            "%s %s" % (a.get("id"), a.get("name") or "") for a in optional_areas))
    else:
        lines.append("- 未物化的可选区：无")
    main_unbuilt = payload["unmaterialized"]["mainRouteUnbuiltAreas"]
    if main_unbuilt:
        lines.append("- 主线路线里没有可走面的区：" + "、".join(
            "%s %s" % (a.get("id"), a.get("name") or "") for a in main_unbuilt))
    channels = payload["unmaterialized"]["unconnectedChannels"]
    if channels:
        end_label = {"start": "起点", "end": "终点"}
        lines.append("- 未接通的通道 / 桥：" + "；".join(
            "%s（%s，%s）%s未接通" % (
                c.get("id"), c.get("type"), c.get("areaId") or "?",
                "、".join(end_label.get(end, str(end)) for end in c.get("unconnectedEnds") or []))
            for c in channels))
    else:
        lines.append("- 未接通的通道 / 桥：无")
    lines.append("")
    lines.append("> 以上是数据里没有物化 / 没接通的部分，**不算已建好**；不计入上面的生成数量。")
    if concept_cards and concept_cards.get("rows"):
        lines += ["", "## 概念图 3D UI（图片 / 尺寸 / 位置）"]
        for row in concept_cards.get("rows") or []:
            lines.append("- %s（%s）：%s；中心 %s 米；%s × %s cm；离放置点 %s m%s" % (
                row.get("label"), row.get("id"), "缺图占位" if row.get("missing") else "已导入图片",
                row.get("center"), row.get("widthCm"), row.get("heightCm"), row.get("liftM"),
                "；静态朝向 %s°" % row.get("yaw")))
    lines += [""] + sunlight_spec.md_lines(sun_block)
    if _warnings:
        lines += ["", "## 警告"] + ["- %s" % w for w in _warnings]
    if _errors:
        lines += ["", "## 错误"] + ["- %s" % e for e in _errors]
    lines += ["", "> 回滚：删除带 tag `%s` 的 actor，或用改前备份覆盖关卡。" % (TAG)]
    md_path = stem + ".md"
    with open(md_path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")
    return json_path


def main():
    started = time.time()
    del _warnings[:]
    del _errors[:]
    dry_run = os.environ.get("LW_DRY_RUN", "") in ("1", "true", "TRUE")
    batch = time.strftime("%Y%m%d-%H%M%S")
    report_state = {"config": None, "level_doc": None}
    try:
        config = load_config()
        report_state["config"] = config
        level_doc = load_source(config)
        report_state["level_doc"] = level_doc
        log("读取%s：%s" % ("构建包" if level_doc.get("_source") == "package" else " level.json",
                           level_doc["_path"]))

        if dry_run:
            log("dry-run：只解析，不改关卡")
            level_path = config.get("levelPath", "")
        else:
            level_path = ensure_level(config)
            clear_generated(config)

        legend = level_doc.get("legend") or {}
        level_id = (level_doc.get("meta") or {}).get("levelId", "L")
        # P0-4：完整 level.json（读构建包时按 config.levelJson 补读）——出生点规则与未物化清单的来源。
        full_doc = level_source.full_level_doc(level_doc, config, project_dir())
        unmaterialized = level_source.unmaterialized_of(full_doc)
        player_start = level_source.player_start_spec(full_doc, config)
        player_start["generated"] = 0
        if player_start["expected"]:
            primary_marker = level_source.primary_spawn_marker(full_doc)
            try:
                ps_ok, ps_detail = ensure_player_start(
                    config, primary_marker, level_id, batch, dry_run=dry_run)
            except Exception as exc:
                ps_ok, ps_detail = False, {"error": str(exc)}
            player_start["generated"] = int(ps_detail.get("generated") or 0)
            if ps_detail.get("error"):
                player_start["error"] = ps_detail["error"]
            if not ps_ok:
                error("%s PlayerStart 生成失败：%s" % (
                    player_start.get("id"), ps_detail.get("error") or "未知原因"))
            elif dry_run:
                player_start["skipped"] = "dry_run"
            else:
                log("PlayerStart：%s（主出生点 %s @ %s，yaw %g°）" % (
                    player_start.get("label"), player_start.get("id"),
                    player_start.get("areaId"), float(player_start.get("yaw") or 0.0)))
        # 整关自然光（2026-12-27）：只读构建包顶层 sunlight；uniform / 缺省 → 现行行为一字不变。
        sunlight_info = resolve_sunlight(level_doc)
        if sunlight_info.get("error"):
            # 数据错就停：不静默降级成 uniform、不部分启用自然光
            raise RuntimeError("自然光数据错（未启用自然光）：%s" % sunlight_info["error"])
        if sunlight_info.get("enabled"):
            sun_params = sunlight_info["params"]
            log("自然光：预设 %s，参数来源 %s（太阳方位 %g° / 高度 %g° / 天光强度 %g / 曝光偏置 %g EV / 环境光下限 %g）"
                % (sunlight_info.get("preset"), sunlight_info.get("source"),
                   float(sun_params["sunAzimuthDeg"]), float(sun_params["sunElevationDeg"]),
                   float(sun_params["skyIntensity"]), float(sun_params["exposureBias"]),
                   float(sun_params["ambientFloor"])))
        bg_readback = {}
        # TASK-067：背景光照改为每次非 dry-run 都按 label 幂等维护（新建关卡补建、已有地图更新）
        if not dry_run:
            bg_readback = spawn_background_lighting(config, batch, level_id, sunlight_info=sunlight_info)
        shapes = ((level_doc.get("birdseye") or {}).get("shapes") or [])
        # 3c：构建包归一化 shapes 时 level_source.load_package 只带 mesh / plan，不带 collision / mountain；
        # 从包原文件按 id 补回山体的碰撞代理网格与元数据（只在内存里补，不改包 / 不落盘）。
        mountain_extras = package_mountain_extras(level_doc)
        if mountain_extras:
            for shape in shapes:
                if not isinstance(shape, dict) or shape.get("kind") != "mountain":
                    continue
                extra = mountain_extras.get(str(shape.get("id") or ""))
                if not extra:
                    continue
                if isinstance(extra.get("collision"), dict) and not isinstance(shape.get("collision"), dict):
                    shape["collision"] = extra["collision"]
                if isinstance(extra.get("mountain"), dict) and not isinstance(shape.get("mountain"), dict):
                    shape["mountain"] = extra["mountain"]
        template = {}
        counts = {}
        seq_by_kind = {}

        for index, shape in enumerate(shapes, start=1):
            kind = shape.get("kind", "?")
            if kind == "cut":
                # 工作台剔除标记：不进引擎（墙 / 栏杆的几何已经按剔除后的块生成）。
                continue
            # 山体（3c）：改成普通网格构件路径（shape 带 mesh + collision），不再跳过。
            seq_by_kind[kind] = seq_by_kind.get(kind, 0) + 1
            try:
                ok, detail = place_shape(
                    config, shape, template, seq_by_kind[kind], level_id,
                    batch, legend, dry_run=dry_run,
                )
            except Exception as exc:
                ok, detail = False, "%s: %s" % (exc, traceback.format_exc(limit=2))
            if ok:
                counts[kind] = counts.get(kind, 0) + 1
            else:
                error("%s 生成失败：%s" % (shape.get("id", index), detail))

        # 占位（敌人 / 场景 / NPC / 任务等）：从构建包的 placeholders 读，没有包就现场从 markers 派生。
        # 旧 class=="mechanism" 的占位一律跳过（reason="device"），不生成占位；其它类照旧生成。
        ph_items = level_source.placeholders_of(level_doc, config.get("tag") or TAG)
        split = mechanism_spawn.split_placeholders(ph_items)
        # TASK-052：NPC / 任务的 attrs 文案只在源是 level.json 时读得到（读构建包时按类别兜底）
        doc_markers = _marker_index(level_doc, config)
        ph_counts = {}
        ph_seq = {}

        for entry in split["skip"]:
            item = entry["item"]
            if entry["reason"] == "device":
                # 旧机关占位：不生成 Blockout 占位
                continue
            klass = item.get("class", "?")
            ph_seq[klass] = ph_seq.get(klass, 0) + 1
            try:
                ok, detail = place_placeholder(
                    config, item, template, ph_seq[klass], level_id, batch, dry_run=dry_run,
                )
            except Exception as exc:
                ok, detail = False, "%s: %s" % (exc, traceback.format_exc(limit=2))
            if ok:
                ph_counts[klass] = ph_counts.get(klass, 0) + 1
            else:
                error("%s 占位生成失败：%s" % (item.get("id", 0), detail))

        # 触发区（TASK-051-B §6.3）：空体积 actor，label `{areaId}_TRIG_{id}`，与构件同一套 LW_GEN
        # tag，重跑时由 clear_generated 一并清掉（幂等，不堆 actor）。
        zone_rows = []
        zone_list = trigger_zones_of(level_doc)
        class_map, area_map = marker_maps(ph_items, zone_list)
        for zone in zone_list:
            try:
                ok, detail = place_trigger_zone(config, zone, class_map, area_map, level_id, batch,
                                               dry_run=dry_run)
            except Exception as exc:
                ok, detail = False, "%s: %s" % (exc, traceback.format_exc(limit=2))
            if ok:
                zone_rows.append(detail)
            else:
                error("%s 触发区生成失败：%s" % (zone.get("id"), detail))

        # 任务点（TASK-052 §6.3）：三个点各 spawn 一个 AWBQuestPoint（交付点出提示条）。
        # 与触发区同样：空体积、不挡人；label 形如 区域_QUEST_标记id，重跑时由 clear_generated 一并清掉。
        quest_rows = []
        for entry in split["skip"]:
            item = entry["item"]
            if entry.get("reason") != "placeholder" or str(item.get("class")) != "quest":
                continue
            marker = doc_markers.get(str(item.get("id") or ""))
            try:
                ok, detail = place_quest_point(config, item, marker, level_id, batch, dry_run=dry_run)
            except Exception as exc:
                ok, detail = False, "%s: %s" % (exc, traceback.format_exc(limit=2))
            if ok:
                quest_rows.append(detail)
            else:
                error("%s 任务点生成失败：%s" % (item.get("id"), detail))

        # 内容类地面文字（§6.1 / §12-A16）：等所有占位都落地后再排，才能避开所有本体与其它文字
        placed_text_boxes = []
        if not dry_run:
            # NPC / 任务点的地面文字（TASK-052）：沿用同一套排版
            for entry in split["skip"]:
                item = entry["item"]
                if entry.get("reason") != "placeholder":
                    continue
                # TASK-053：批 5 六类也出地面文字（几何占位 + 文字牌 = 第 ① 档）
                if str(item.get("class")) not in ("npc", "quest", "cutscene", "camera", "audio"):
                    continue
                label = str(item.get("label") or "")
                actor = _PLACEHOLDER_ACTORS.get(label)
                if actor is None:
                    continue
                try:
                    place_content_text(config, item, doc_markers.get(str(item.get("id") or "")),
                                       actor, placed_text_boxes, batch, level_id)
                except Exception as exc:
                    warn("%s 地面文字失败：%s" % (label, exc))

        # flatten_tall_shadows（关高件阴影 + 压 −84°）只在 uniform / 缺省执行；natural 跳过（2026-12-27）
        if not dry_run and sunlight_flatten_needed(sunlight_info):
            flatten_tall_shadows(config)
        # 光源（TASK-060 批 2）：按构建包顶层 lights[] 生成；独立 tag LW_GEN_LIGHT，不碰既有生成物。
        if not dry_run:
            try:
                place_lights(config, level_doc, batch, level_id)
            except Exception as exc:
                error("光源生成失败：%s" % exc)
                error(traceback.format_exc(limit=2))
        # 地形：水景 / 瀑布不生成到 UE（工作台仍可编辑数据与只读预览）。
        # 山体（3c 起）走上方构件主循环的网格路径（MOUNTAIN_TAG = LW_GEN_MOUNTAIN），不在这一段。
        terrain_report = None
        try:
            terrain_report = place_terrain(config, level_doc, batch, level_id, dry_run=dry_run)
        except Exception as exc:
            error("地形生成失败：%s" % exc)
            error(traceback.format_exc(limit=2))
        # 概念图 3D UI（2026-12-22）：按构建包 concepts[] 生成 WBConceptCardActor；同一 config.tag，重跑幂等。
        concept_report = None
        try:
            concept_report = spawn_concept_cards(config, level_doc, level_path, batch, level_id,
                                                  dry_run=dry_run)
        except Exception as exc:
            error("概念图 3D UI 生成失败：%s" % exc)
            error(traceback.format_exc(limit=2))
        if not dry_run:
            save_level()

        report = write_report(level_doc, level_path, batch, counts, started, dry_run, ph_counts,
                              zone_rows, quest_rows,
                              terrain=terrain_report, player_start=player_start,
                              unmaterialized=unmaterialized, concept_cards=concept_report,
                              sunlight=sunlight_spec.report_block(sunlight_info, bg_readback))
        log("完成：生成 %d 个构件 + %d 个占位 + %d 个触发区，报告 %s" % (
            sum(counts.values()), sum(ph_counts.values()), len(zone_rows), report))
        if _errors:
            log_error_hint()
    except Exception as exc:
        try:
            write_failure_report(report_state.get("config"), report_state.get("level_doc"),
                                 batch, started, exc, dry_run=dry_run)
        except Exception:
            pass
        error(str(exc))
        error(traceback.format_exc())
        try:
            unreal.log_error(LOG_PREFIX + "生成中断，详见上面的堆栈")
        except Exception:
            pass
        raise


def log_error_hint():
    try:
        unreal.log_error(LOG_PREFIX + "有 %d 个构件生成失败，见 %s" % (len(_errors), _REPORT_MD_NAME))
    except Exception:
        pass


# --------------------------------------------------------------------------
# 光源（TASK-060 批 2）：按构建包顶层 lights[] 生成
#   模型（模型库 glb → StaticMesh）+ 自发光材质 + 点光源 + 按 blocks 的隐藏碰撞盒
# 口径（任务书 §6）：pos 是地面 / 墙基落点，壁灯实际安装高度 = pos.z + mountHeightM；
# rot 0 = +X、逆时针为正；light.color 0–255；不读 light-types.json；
# 独立 tag LW_GEN_LIGHT（不混进 LW_GEN 构件 tag，先删后建保证幂等）。
# --------------------------------------------------------------------------

LIGHT_TAG = "LW_GEN_LIGHT"
# TASK-066：地形 actor 的独立 tag（精确匹配；绝不打 config.tag = LW_GEN）
TERRAIN_TAG = terrain_ue.TERRAIN_TAG
LIGHT_MODEL_ROOT = "/Game/Whitebox/ModelLibrary"
LIGHT_GLOW_MAT_DIR = "/Game/Whitebox/ModelLibrary/Materials"
LIGHT_GLOW_MATERIALS = {
    "warm": {"name": "M_LightGlow_Warm", "color": (1.0, 0.50, 0.10), "strength": 5.0},
    "orange": {"name": "M_LightGlow_Orange", "color": (1.0, 0.18, 0.02), "strength": 5.0},
}
# 模型本地几何口径（沿用 TASK-058 批 0 实测）：
# glow = 自发光材质键；light_offset = 点光源本地偏移（米，随 yaw 旋转）；
# collision = 挡路隐藏碰撞盒（size / offset 本地米），None = 不加。
LIGHT_MODEL_SPECS = {
    "builtin.light.street_lamp_a": {
        "glow": "warm",
        "light_offset": (0.21, 0.0, 3.34),
        "collision": {"size": (0.32, 0.32, 3.60), "offset": (-0.30, 0.0, 1.80)},
    },
    "builtin.light.bollard_a": {
        "glow": "warm",
        "light_offset": (0.0, 0.0, 0.96),
        "collision": {"size": (0.50, 0.50, 0.80), "offset": (0.0, 0.0, 0.40)},
    },
    "builtin.light.wall_lamp_a": {
        "glow": "warm",
        "light_offset": (0.55, 0.0, 0.26),
        "collision": None,
    },
    "builtin.light.wall_torch_a": {
        "glow": "orange",
        "light_offset": (0.60, 0.0, 0.62),
        "collision": None,
    },
    "builtin.light.campfire_a": {
        "glow": "orange",
        "light_offset": (0.0, 0.0, 0.42),
        "collision": {"size": (1.00, 1.00, 0.60), "offset": (0.0, 0.0, 0.30)},
    },
}


def _light_rot(yaw=0.0):
    """Rotator 用关键字构造（避免位置参数 (roll, pitch, yaw) 顺序踩坑）。"""
    return unreal.Rotator(pitch=0.0, yaw=float(yaw), roll=0.0)


def _light_apply_tag(actor, label, folder, batch, level_id):
    set_label(actor, label)
    set_folder(actor, folder)
    set_tag(actor, LIGHT_TAG, batch, level_id)


def package_mountain_extras(level_doc):
    """构建包里的山体条目（id → primitive），补 shape 缺失的 collision / mountain。

    level_source.load_package 归一化 shapes 时只透传 mesh / plan；山体的 collision（碰撞代理）
    与 mountain 元数据只在包原文件 primitives[] 里，这里重开包按 id 取（与 lights_from_package 同做法）。
    """
    if not isinstance(level_doc, dict) or level_doc.get("_source") != "package":
        return {}
    path = level_doc.get("_path") or ""
    if not path or not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            raw = json.load(handle)
    except Exception as exc:
        warn("读取构建包山体条目失败：%s" % exc)
        return {}
    out = {}
    for item in raw.get("primitives") or []:
        if not isinstance(item, dict) or item.get("kind") != "mountain":
            continue
        sid = str(item.get("id") or "")
        if sid:
            out[sid] = item
    return out


def lights_from_package(level_doc):
    """只读构建包顶层 lights[]（§6.1：光参数已合并，不再读 light-types.json 覆盖）。"""
    if not isinstance(level_doc, dict) or level_doc.get("_source") != "package":
        return []
    path = level_doc.get("_path") or ""
    if not path or not os.path.exists(path):
        return []
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            raw = json.load(handle)
    except Exception as exc:
        warn("读取构建包 lights[] 失败：%s" % exc)
        return []
    items = raw.get("lights") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return []
    return [item for item in items if isinstance(item, dict)]


def light_install_location_m(item):
    """落点（米）：地面 = pos；壁灯安装高度 = pos.z + mountHeightM（§6.2）。"""
    pos = item.get("pos") if isinstance(item, dict) else None
    if not isinstance(pos, (list, tuple)) or len(pos) != 3:
        return None
    try:
        x, y, z = (float(v) for v in pos)
    except (TypeError, ValueError):
        return None
    if str(item.get("mount") or "") == "wall":
        try:
            z += float(item.get("mountHeightM") or 0.0)
        except (TypeError, ValueError):
            pass
    return [x, y, z]


def _light_rotate_offset(offset, yaw_deg):
    """本地偏移按 yaw 旋转（0 = +X、逆时针为正 → 与 UE yaw 一致）。"""
    rad = math.radians(float(yaw_deg))
    ox, oy, oz = offset
    return (ox * math.cos(rad) - oy * math.sin(rad),
            ox * math.sin(rad) + oy * math.cos(rad),
            oz)


def clear_generated_lights():
    """只清理带 LW_GEN_LIGHT 的旧光源生成物（模型 / 点光源 / 碰撞盒）。"""
    removed = 0
    for actor in all_level_actors():
        try:
            if LIGHT_TAG in [str(item) for item in actor.tags]:
                destroy_actor(actor)
                removed += 1
        except Exception as exc:
            warn("清理旧光源生成物失败：%s" % exc)
    if removed:
        log("已清理上一批带 %s 的光源生成物 %d 个" % (LIGHT_TAG, removed))
    return removed


def _ensure_light_material(key):
    """复用 / 重建自发光材质（沿用批 0：Emissive = base × 5）；存在就原地重建，不删资产。"""
    info = LIGHT_GLOW_MATERIALS[key]
    name = info["name"]
    asset_path = "%s/%s" % (LIGHT_GLOW_MAT_DIR, name)
    existing = unreal.load_asset(asset_path)
    created = False
    if existing is None:
        if not unreal.EditorAssetLibrary.does_directory_exist(LIGHT_GLOW_MAT_DIR):
            unreal.EditorAssetLibrary.make_directory(LIGHT_GLOW_MAT_DIR)
        asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
        existing = asset_tools.create_asset(name, LIGHT_GLOW_MAT_DIR, unreal.Material,
                                            unreal.MaterialFactoryNew())
        if existing is None:
            raise RuntimeError("创建材质失败：%s" % asset_path)
        created = True
    else:
        try:
            unreal.MaterialEditingLibrary.delete_all_material_expressions(existing)
        except Exception as exc:
            warn("重建材质 %s 前清空表达式失败：%s" % (name, exc))
    material = existing
    mel = unreal.MaterialEditingLibrary
    color = mel.create_material_expression(material, unreal.MaterialExpressionConstant3Vector, -520, 0)
    color.set_editor_property("constant", unreal.LinearColor(info["color"][0], info["color"][1],
                                                            info["color"][2], 1.0))
    mul = mel.create_material_expression(material, unreal.MaterialExpressionMultiply, -260, -80)
    strength = mel.create_material_expression(material, unreal.MaterialExpressionConstant, -520, 180)
    strength.set_editor_property("r", float(info["strength"]))
    mel.connect_material_expressions(color, "", mul, "A")
    mel.connect_material_expressions(strength, "", mul, "B")
    mel.connect_material_property(color, "", unreal.MaterialProperty.MP_BASE_COLOR)
    mel.connect_material_property(mul, "", unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    mel.recompile_material(material)
    unreal.EditorAssetLibrary.save_loaded_asset(material)
    log("%s自发光材质 %s（颜色 %s，强度 %.1f）"
        % ("已创建" if created else "已更新", asset_path, info["color"], info["strength"]))
    return material, created


def _import_light_mesh(model_id):
    """导入单个照明模型 GLB 为 StaticMesh（沿用批 0：每模型独立子目录 + 单 StaticMesh 校验）。"""
    rel = "builtin/%s/model.glb" % model_id
    glb = model_refs.BUILTIN_ROOT / rel
    if not glb.is_file():
        raise RuntimeError("模型文件不存在：%s" % glb)
    sha = model_refs.sha256_file(glb)
    safe = re.sub(r"[^A-Za-z0-9_]", "_", model_id)
    dest = "%s/%s" % (LIGHT_MODEL_ROOT, safe)
    asset_name = "%s_%s" % (safe, sha[:8])
    task = unreal.AssetImportTask()
    task.set_editor_property("filename", str(glb))
    task.set_editor_property("destination_path", dest)
    task.set_editor_property("destination_name", asset_name)
    task.set_editor_property("automated", True)
    task.set_editor_property("replace_existing", True)
    task.set_editor_property("save", True)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    meshes = []
    try:
        for obj in task.get_objects() or []:
            if obj is not None and obj.get_class().get_name() == "StaticMesh":
                meshes.append(obj)
    except Exception as exc:
        warn("%s 读导入返回对象失败：%s" % (model_id, exc))
    if not meshes:
        try:
            for path in unreal.EditorAssetLibrary.list_assets(dest, recursive=True, include_folder=False):
                obj = unreal.load_asset(str(path))
                if obj is not None and obj.get_class().get_name() == "StaticMesh":
                    meshes.append(obj)
        except Exception as exc:
            warn("%s 扫描导入目录失败：%s" % (model_id, exc))
    if not meshes:
        raise RuntimeError("导入模型网格失败：%s（目录 %s）" % (model_id, dest))
    if len(meshes) > 1:
        warn("%s 导入出 %d 个 StaticMesh，取第一个：%s"
             % (model_id, len(meshes), [m.get_name() for m in meshes]))
    mesh = meshes[0]
    asset_path = "%s/%s" % (dest, mesh.get_name())
    return mesh, asset_path, sha, dest


def _light_glow_slots(mesh):
    """列出 StaticMesh 的材质槽：(index, slotName, materialName)。"""
    slots = []
    try:
        mats = list(mesh.get_editor_property("static_materials"))
    except Exception as exc:
        warn("%s 读取材质槽失败：%s" % (mesh.get_name(), exc))
        return slots
    for index, static_material in enumerate(mats):
        slot_name = ""
        mat_name = ""
        try:
            slot_name = str(static_material.get_editor_property("material_slot_name"))
        except Exception:
            pass
        try:
            mat = static_material.get_editor_property("material_interface")
            mat_name = str(mat.get_name()) if mat is not None else ""
        except Exception:
            pass
        slots.append((index, slot_name, mat_name))
    return slots


def _light_color_rgba(value):
    """把引擎 Color 结构读成 {r,g,b,a} 数值（属性直取失败走 get_editor_property）。"""
    out = {}
    for key in ("r", "g", "b", "a"):
        val = getattr(value, key, None)
        if val is None:
            try:
                val = value.get_editor_property(key)
            except Exception:
                val = 255 if key == "a" else 0
        try:
            out[key] = int(val)
        except Exception:
            out[key] = 255 if key == "a" else 0
    return out


def _spawn_light_point(label, loc_cm, params, folder, batch, level_id):
    """点光源：CANDELAS、attenuation_radius = rangeM × 100、light_color 用关键字参数。"""
    actor = spawn(unreal.PointLight, unreal.Vector(*loc_cm), _light_rot(0.0))
    if actor is None:
        raise RuntimeError("生成点光源失败：%s" % label)
    _light_apply_tag(actor, label, folder, batch, level_id)
    comp = actor.get_component_by_class(unreal.PointLightComponent)
    actual = {}
    if comp is not None:
        try:
            comp.set_mobility(unreal.ComponentMobility.MOVABLE)
        except Exception as exc:
            warn("%s 设可移动失败：%s" % (label, exc))
        color = params["color"]
        settings = (
            ("intensity_units", unreal.LightUnits.CANDELAS),
            ("intensity", float(params["intensity"])),
            ("attenuation_radius", float(params["range_m"]) * 100.0),
            ("light_color", unreal.Color(r=int(color[0]), g=int(color[1]), b=int(color[2]), a=255)),
            ("cast_shadows", True),
            ("source_radius", 10.0),
            ("soft_source_radius", 15.0),
        )
        for prop, value in settings:
            try:
                comp.set_editor_property(prop, value)
            except Exception as exc:
                warn("%s 设 %s 失败：%s" % (label, prop, exc))
        for prop in ("intensity_units", "intensity", "attenuation_radius", "light_color", "cast_shadows"):
            try:
                value = comp.get_editor_property(prop)
                if prop == "light_color":
                    # FColor 的 str() 带结构体内存地址（不可逐字比对），改记 r/g/b/a 数值
                    actual[prop] = _light_color_rgba(value)
                else:
                    actual[prop] = str(value)
            except Exception:
                actual[prop] = "(读取失败)"
    return {
        "label": label,
        "locationCm": [round(v, 1) for v in loc_cm],
        "params": {"intensity": params["intensity"], "color": list(params["color"]),
                   "range_m": params["range_m"]},
        "readback": actual,
    }


def _spawn_light_collision_box(label, center_cm, size_m, folder, batch, level_id):
    """隐藏碰撞盒：不渲染、只挡人（BlockAll）；模型 actor 本身保持关碰撞。"""
    cube = unreal.load_asset("/Engine/BasicShapes/Cube")
    if cube is None:
        raise RuntimeError("找不到 /Engine/BasicShapes/Cube")
    actor = spawn(unreal.StaticMeshActor, unreal.Vector(*center_cm), _light_rot(0.0))
    if actor is None:
        raise RuntimeError("生成碰撞盒失败：%s" % label)
    _light_apply_tag(actor, label, folder, batch, level_id)
    comp = actor.static_mesh_component
    comp.set_static_mesh(cube)
    comp.set_world_scale3d(unreal.Vector(size_m[0], size_m[1], size_m[2]))
    readback = {}
    try:
        comp.set_collision_profile_name("BlockAll")
        comp.set_collision_enabled(unreal.CollisionEnabled.QUERY_AND_PHYSICS)
        actor.set_actor_enable_collision(True)
    except Exception as exc:
        warn("%s 设碰撞失败：%s" % (label, exc))
    try:
        comp.set_visibility(False, True)
    except Exception as exc:
        warn("%s 隐藏组件失败：%s" % (label, exc))
    for prop, value in (("hidden_in_game", True), ("cast_shadow", False),
                        ("affect_distance_field_lighting", False)):
        try:
            comp.set_editor_property(prop, value)
        except Exception:
            pass
    try:
        actor.set_actor_hidden_in_game(True)
    except Exception:
        pass
    for prop, method in (("collision_enabled", "get_collision_enabled"),
                         ("collision_profile_name", "get_collision_profile_name")):
        try:
            fn = getattr(comp, method, None)
            readback[prop] = str(fn()) if callable(fn) else str(comp.get_editor_property(prop))
        except Exception:
            try:
                readback[prop] = str(comp.get_editor_property(prop))
            except Exception:
                readback[prop] = "(读取失败)"
    try:
        readback["visible"] = bool(comp.is_visible())
    except Exception:
        pass
    return {
        "label": label,
        "centerCm": [round(v, 1) for v in center_cm],
        "size_m": list(size_m),
        "readback": readback,
    }


def lights_report_path(level_doc, level_id):
    explicit = os.environ.get("LW_LIGHT_REPORT") or os.environ.get("LW_LIGHT_GEN_REPORT")
    if explicit:
        return os.path.abspath(explicit)
    base_dir = os.path.dirname(level_doc.get("_path", "") or "") or project_dir()
    return os.path.join(base_dir, "%s_光源报告.json" % (level_id or "L"))


def _place_one_light(item, report, materials, meshes, batch, level_id):
    lid = str(item.get("id") or "")
    model_id = str(item.get("model") or "")
    spec = LIGHT_MODEL_SPECS.get(model_id)
    loc_m = light_install_location_m(item)
    if spec is None:
        raise RuntimeError("模型 %s 没有引擎侧摆放口径（LIGHT_MODEL_SPECS）" % model_id)
    if loc_m is None:
        raise RuntimeError("pos 非数值")
    blocks = bool(item.get("blocks"))
    col_spec = spec.get("collision")
    if blocks and not isinstance(col_spec, dict):
        raise RuntimeError("blocks=true 但模型 %s 没有碰撞盒口径" % model_id)
    yaw = float(item.get("rot") or 0.0)
    short = model_id.rsplit(".", 1)[-1]
    loc_cm = [loc_m[0] * 100.0, loc_m[1] * 100.0, loc_m[2] * 100.0]

    # 模型资产（每模型导入一次）与自发光材质（每风格一次）
    if model_id not in meshes:
        meshes[model_id] = _import_light_mesh(model_id)
    mesh, mesh_asset_path, sha, dest = meshes[model_id]
    glow_key = spec["glow"]
    if glow_key not in materials:
        materials[glow_key], _created = _ensure_light_material(glow_key)
    glow_mat = materials[glow_key]

    slots = _light_glow_slots(mesh)
    glow_indexes = [idx for idx, slot_name, mat_name in slots
                    if "glow" in slot_name.lower() or "glow" in mat_name.lower()]
    if not glow_indexes:
        warn("%s 的模型 %s 没有匹配到自发光材质槽（槽：%s）" % (lid, model_id, slots))

    model_actor = spawn(unreal.StaticMeshActor, unreal.Vector(*loc_cm), _light_rot(yaw))
    if model_actor is None:
        raise RuntimeError("生成模型 actor 失败")
    model_label = "LIGHT_%s" % lid
    _light_apply_tag(model_actor, model_label, "WB/Lights/%s" % short, batch, level_id)
    comp = model_actor.static_mesh_component
    comp.set_static_mesh(mesh)
    applied_slots = []
    for idx in glow_indexes:
        try:
            comp.set_material(idx, glow_mat)
            got = comp.get_material(idx)
            applied_slots.append({"slot": idx, "material": got.get_name() if got is not None else None})
        except Exception as exc:
            warn("%s 自发光材质槽 %d 覆盖失败：%s" % (model_label, idx, exc))
    collision_state = "NO_COLLISION"
    try:
        model_actor.set_actor_enable_collision(False)
        comp.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
        try:
            collision_state = str(comp.get_collision_enabled())
        except Exception:
            pass
    except Exception as exc:
        warn("%s 关碰撞失败：%s" % (model_label, exc))
    actual_loc = None
    actual_yaw = yaw
    try:
        al = model_actor.get_actor_location()
        actual_loc = [round(float(al.x), 1), round(float(al.y), 1), round(float(al.z), 1)]
    except Exception:
        actual_loc = [round(v, 1) for v in loc_cm]
    try:
        rot_obj = model_actor.get_actor_rotation()
        actual_yaw = round(float(rot_obj.yaw), 3)
    except Exception:
        pass
    mesh_actual = None
    try:
        got_mesh = comp.static_mesh
        mesh_actual = got_mesh.get_path_name() if hasattr(got_mesh, "get_path_name") else str(got_mesh)
    except Exception:
        mesh_actual = mesh_asset_path

    # 点光源：模型本地偏移按 yaw 旋转
    off = _light_rotate_offset(spec["light_offset"], yaw)
    pl_cm = [loc_cm[0] + off[0] * 100.0, loc_cm[1] + off[1] * 100.0, loc_cm[2] + off[2] * 100.0]
    lp = item.get("light") if isinstance(item.get("light"), dict) else {}
    raw_color = lp.get("color")
    color = [int(v) for v in raw_color][:3] if isinstance(raw_color, (list, tuple)) and len(raw_color) >= 3 \
        else [255, 255, 255]
    params = {
        "intensity": float(lp.get("intensityCd") or 0.0),
        "color": color,
        "range_m": float(lp.get("rangeM") or 0.0),
    }
    point_row = _spawn_light_point("LIGHT_src_%s" % lid, pl_cm, params,
                                   "WB/Lights/%s/_Source" % short, batch, level_id)

    # 碰撞盒：只按构建包 blocks 字段（壁灯 blocks=false 自然不加）
    collision_row = None
    if blocks:
        col_off = _light_rotate_offset(col_spec["offset"], yaw)
        col_center_cm = [
            (loc_m[0] + col_off[0]) * 100.0,
            (loc_m[1] + col_off[1]) * 100.0,
            (loc_m[2] + col_off[2]) * 100.0,
        ]
        collision_row = _spawn_light_collision_box(
            "LIGHT_col_%s" % lid, col_center_cm, col_spec["size"],
            "WB/Lights/%s/_Collision" % short, batch, level_id)

    row = {
        "id": lid,
        "type": item.get("type"),
        "style": item.get("style"),
        "model": model_id,
        "mount": item.get("mount"),
        "blocks": blocks,
        "mountHeightM": item.get("mountHeightM"),
        "rot": item.get("rot"),
        "host": item.get("host"),
        "package": {"pos": item.get("pos"), "light": lp},
        "expected": {
            "locationCm": [round(v, 1) for v in loc_cm],
            "yaw": yaw,
            "pointLightLocationCm": [round(v, 1) for v in pl_cm],
            "collisionCenterCm": collision_row["centerCm"] if collision_row else None,
        },
        "modelActor": {
            "label": model_label,
            "locationCm": actual_loc,
            "yaw": actual_yaw,
            "meshAsset": mesh_actual,
            "meshImportDir": dest,
            "glbSha256": sha,
            "collision": collision_state,
            "glowMaterial": glow_mat.get_name(),
            "glowSlots": glow_indexes,
            "applied": applied_slots,
        },
        "pointLight": point_row,
        "collision": collision_row,
        "ok": True,
    }
    return row


def place_lights(config, level_doc, batch, level_id):
    """按构建包顶层 lights[] 生成光源；幂等 + 回读报告落盘。返回报告 dict。"""
    items = lights_from_package(level_doc)
    report = {
        "levelPath": config.get("levelPath", ""),
        "packagePath": level_doc.get("_path", ""),
        "packageHash": level_doc.get("_packageHash", ""),
        "source": level_doc.get("_source", ""),
        "tag": LIGHT_TAG,
        "batch": batch,
        "packageLights": len(items),
        "generated": 0,
        "cleared": 0,
        "models": [],
        "lights": [],
        "warnings": [],
        "errors": [],
    }
    try:
        if level_doc.get("_source") != "package":
            log("数据来源不是构建包，跳过光源生成（无 lights[]）")
            return report
        if config.get("deleteBeforeGenerate", True):
            report["cleared"] = clear_generated_lights()
        materials = {}
        meshes = {}
        for item in items:
            lid = str(item.get("id") or "")
            try:
                row = _place_one_light(item, report, materials, meshes, batch, level_id)
                report["lights"].append(row)
                report["generated"] += 1
            except Exception as exc:
                msg = "光源 %s 生成失败：%s" % (lid, exc)
                warn(msg)
                report["errors"].append(msg)
                report["lights"].append({"id": lid, "ok": False, "error": str(exc),
                                         "model": item.get("model"), "package": item})
        for mid, (mesh, mesh_asset_path, sha, dest) in meshes.items():
            report["models"].append({"id": mid, "meshPath": mesh_asset_path,
                                     "assetName": mesh.get_name(), "glbSha256": sha,
                                     "importDir": dest})
        log("光源生成：构建包灯数 %d / 引擎生成 %d（清理旧光源 %d 个）"
            % (report["packageLights"], report["generated"], report["cleared"]))
        return report
    finally:
        report["warnings"] = list(_warnings)
        try:
            out = lights_report_path(level_doc, level_id)
            os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
            with open(out, "w", encoding="utf-8") as handle:
                json.dump(report, handle, ensure_ascii=False, indent=2, default=str)
            log("光源回读报告 -> %s" % out)
        except Exception as exc:
            warn("写光源报告失败：%s" % exc)


# --------------------------------------------------------------------------
# 地形（TASK-066 批 2b-2）：按构建包地形四集合生成山 / 水 / 瀑布
# 独立 tag LW_GEN_TERRAIN（仿光源 LW_GEN_LIGHT）：不进冒烟现有 7 类计数，
# 不被 clear_generated 删除，自带 clear_generated_terrain；期望值全部来自 terrain_ue。
# --------------------------------------------------------------------------

def clear_generated_terrain():
    """只清理带 LW_GEN_TERRAIN 的旧地形生成物（山 / 水 / 瀑布）。"""
    removed = 0
    for actor in all_level_actors():
        try:
            if TERRAIN_TAG in [str(item) for item in actor.tags]:
                destroy_actor(actor)
                removed += 1
        except Exception as exc:
            warn("清理旧地形生成物失败：%s" % exc)
    if removed:
        log("已清理上一批带 %s 的地形生成物 %d 个" % (TERRAIN_TAG, removed))
    return removed


def _engine_footprint(points):
    """[[x, y, z], ...] → TArray<FVector>（_as_engine_value 只转单个三元列表，不覆盖数组）。"""
    vectors = [unreal.Vector(float(p[0]), float(p[1]), float(p[2])) for p in (points or [])]
    try:
        return unreal.Array(unreal.Vector, vectors)
    except Exception:
        try:
            arr = unreal.Array(unreal.Vector)
            for vec in vectors:
                arr.append(vec)
            return arr
        except Exception:
            return vectors


def _terrain_prop_value(name, value):
    if name == "Footprint":
        return _engine_footprint(value)
    return _as_engine_value(value)


def _apply_terrain_tint(actor, tint):
    """十六进制 sRGB 已在 terrain_ue 转成线性，类里是 Tint.ToFColor(true)（线性 → sRGB）。

    TASK-066 §14.2（F2）：写 Tint 失败必须抛异常（不许悄悄退回类缺省色）。
    """
    try:
        actor.set_editor_property(
            "Tint", unreal.LinearColor(float(tint[0]), float(tint[1]), float(tint[2]), 1.0))
    except Exception as exc:
        raise RuntimeError("写 Tint 失败：%s" % exc)


def _spawn_terrain_spec(spec, batch, level_id):
    """按 spec spawn 一个地形 actor，写属性 / 颜色并触发一次构造刷新。失败抛异常。"""
    label = str(spec.get("label") or "")
    cls = _load_prototype_class(spec.get("cls"))
    location = spec.get("location_cm") or [0.0, 0.0, 0.0]
    actor = spawn(cls, unreal.Vector(float(location[0]), float(location[1]), float(location[2])),
                  unreal.Rotator(0.0, 0.0, 0.0))
    if actor is None:
        raise RuntimeError("spawn %s 失败" % spec.get("cls"))
    try:
        for prop, value in (spec.get("props") or {}).items():
            if not mechanism_spawn.set_prop(actor, prop, _terrain_prop_value(prop, value)):
                raise RuntimeError("写属性 %s 失败" % prop)
        _apply_terrain_tint(actor, spec.get("tint_linear") or [0.0, 0.0, 0.0])
        if not rerun_construction(actor):
            # 原生 AActor 没有 Blueprint 的 rerun_construction_script：set_editor_property 已触发
            # PostEditChange / OnConstruction 刷新几何（TASK-065 探针实测三角形随属性更新），这里只是补一次显式刷新。
            log("%s 无 rerun_construction_script（原生类，属性写入已刷新几何）" % label)
        set_label(actor, label)
        set_folder(actor, spec.get("folder") or "")
        set_tag(actor, TERRAIN_TAG, batch, level_id)
    except Exception:
        # 半成品（未打 tag，下次清理也清不掉）先销毁再上抛，由 place_terrain 记 error。
        try:
            destroy_actor(actor)
        except Exception as exc:
            warn("清理半成品地形 actor 失败：%s" % exc)
        raise
    return actor


def place_terrain(config, level_doc, batch, level_id, dry_run=False):
    """水景 / 瀑布不生成到 UE（工作台仍可编辑数据、2D / 3D 只读预览）。

    保留函数入口：引擎构建照常完成，其他地形（山体等）不受影响；这里直接跳过，不 spawn、不清理。
    """
    return None


# --------------------------------------------------------------------------
# 概念图 3D UI（2026-12-22）：构建包 concepts[] → WBConceptCardActor 立牌
#   · 纹理：白盒 design/<编号>_概念图/ 的图（缺图 → 内嵌「引用图片已删除」占位卡）
#   · 材质：父材质 Unlit + Translucent + TwoSided（LabelText_M 或兜底 M_ConceptCard）
#   · 朝向：C++ 在 Tick 里只绕竖轴 FacePlayer，始终竖直
#   · 幂等：与普通构件同一个 config.tag，由 clear_generated 先清后建
# --------------------------------------------------------------------------

CONCEPT_TEX_DIR = "/Game/Whitebox/ConceptCards"
CONCEPT_MAT_PATH = "/Game/Whitebox/ConceptCards/M_ConceptCard"
CONCEPT_ACTOR_CLASS = "WBConceptCardActor"


def concept_items(level_doc):
    """构建包 concepts[]；没有包（直接读 level.json）时用 build_package.concepts 现场算。"""
    raw = level_doc.get("concepts")
    if isinstance(raw, list):
        return [item for item in raw if isinstance(item, dict)]
    try:
        return bpkg.concepts(level_doc, project_dir())
    except Exception as exc:
        warn("概念图清单读取失败：%s" % exc)
        return []


def _safe_asset_part(text):
    return re.sub(r"[^0-9A-Za-z_]+", "_", str(text or "L")).strip("_") or "L"


def _load_concept_actor_class():
    """按 .uproject 的 Modules[].Name 找 /Script/<模块>.WBConceptCardActor。"""
    names = _project_module_names()
    for module in names:
        try:
            cls = unreal.load_class(None, "/Script/%s.%s" % (module, CONCEPT_ACTOR_CLASS))
            if cls:
                return cls
        except Exception:
            pass
    raise RuntimeError(
        "找不到概念图立牌类 %s。先运行：python scripts/install_ue_concept_card.py --project-dir <工程目录>"
        % CONCEPT_ACTOR_CLASS)


def _ensure_concept_material(config):
    """优先复用工程已有文字父材质（Unlit / Translucent / TwoSided / TextTex 参数）；没有就建一张。"""
    candidates = [
        config.get("conceptCardMaterial"),
        config.get("mechTextMaterial"),
        MECH_TEXT_MAT_PATH_DEFAULT,
        CONCEPT_MAT_PATH,
    ]
    for candidate in candidates:
        if not candidate:
            continue
        try:
            material = unreal.load_asset(str(candidate))
            if material is not None:
                return material
        except Exception:
            pass
    existing = unreal.load_asset(CONCEPT_MAT_PATH)
    if existing is not None:
        return existing
    tools = unreal.AssetToolsHelpers.get_asset_tools()
    material = tools.create_asset("M_ConceptCard", CONCEPT_TEX_DIR, unreal.Material, unreal.MaterialFactoryNew())
    if material is None:
        raise RuntimeError("创建概念图父材质失败：%s" % CONCEPT_MAT_PATH)
    for prop, value in (("blend_mode", unreal.BlendMode.BLEND_TRANSLUCENT),
                        ("shading_model", unreal.MaterialShadingModel.MSM_UNLIT),
                        ("two_sided", True)):
        try:
            material.set_editor_property(prop, value)
        except Exception:
            pass
    mel = unreal.MaterialEditingLibrary
    sample = mel.create_material_expression(material, unreal.MaterialExpressionTextureSampleParameter2D, -400, 0)
    sample.set_editor_property("parameter_name", "TextTex")
    mel.connect_material_property(sample, "RGB", unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    mel.connect_material_property(sample, "A", unreal.MaterialProperty.MP_OPACITY)
    mel.recompile_material(material)
    unreal.EditorAssetLibrary.save_loaded_asset(material)
    return material


def _import_concept_texture(png_path, asset_name):
    if not png_path or not os.path.exists(png_path):
        raise RuntimeError("概念图 PNG 不存在：%s" % png_path)
    task = unreal.AssetImportTask()
    task.set_editor_property("filename", png_path)
    task.set_editor_property("destination_path", CONCEPT_TEX_DIR)
    task.set_editor_property("destination_name", asset_name)
    task.set_editor_property("automated", True)
    task.set_editor_property("replace_existing", True)
    task.set_editor_property("save", True)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    objects = task.get_objects()
    texture = objects[0] if objects else unreal.load_asset(CONCEPT_TEX_DIR + "/" + asset_name)
    if texture is None:
        raise RuntimeError("导入概念图纹理失败：%s" % png_path)
    for prop, value in (("srgb", True),):
        try:
            texture.set_editor_property(prop, value)
        except Exception:
            pass
    try:
        unreal.EditorAssetLibrary.save_loaded_asset(texture)
    except Exception:
        pass
    return texture


def _missing_card_texture(level_id):
    """写内嵌占位卡 PNG（BuildWhiteboxTool/概念图缺图.png）并导入；每关一个共享资产。"""
    import base64
    out_dir = os.path.join(project_dir(), "BuildWhiteboxTool")
    try:
        os.makedirs(out_dir, exist_ok=True)
    except Exception:
        pass
    png_path = os.path.join(out_dir, "概念图缺图.png")
    try:
        with open(png_path, "wb") as handle:
            handle.write(base64.b64decode(concept_missing.MISSING_CARD_PNG_B64))
    except Exception:
        pass
    return _import_concept_texture(png_path, "T_Concept_%s_Missing" % _safe_asset_part(level_id))


def spawn_concept_cards(config, level_doc, level_path, batch, level_id, dry_run=False):
    """把构建包 concepts[] 生成成 3D UI 立牌；返回报告 dict（无概念图标记返回 None）。"""
    items = concept_items(level_doc)
    if not items:
        return None
    report = {"expected": len(items), "generated": 0, "missing": 0, "rows": [],
              "dryRun": bool(dry_run)}
    if dry_run:
        report["missing"] = sum(1 for item in items if item.get("missing"))
        return report
    material = _ensure_concept_material(config)
    actor_class = _load_concept_actor_class()
    # 图片路径相对 level.json 所在目录（BuildWhiteboxTool/）；不要用 UE 的 /Game 关卡路径。
    base_dir = os.path.dirname(level_doc.get("_path") or "") or os.path.dirname(level_path or "") or project_dir()
    textures = {}
    missing_texture = None
    for item in items:
        cid = str(item.get("id") or "")
        area = str(item.get("areaId") or "NA")
        try:
            image = str(item.get("image") or "")
            png_path = os.path.normpath(os.path.join(base_dir, image)) if image else ""
            missing = bool(item.get("missing")) or not png_path or not os.path.isfile(png_path)
            if missing:
                if missing_texture is None:
                    missing_texture = _missing_card_texture(level_id)
                texture = missing_texture
                report["missing"] += 1
            else:
                key = os.path.normcase(png_path)
                texture = textures.get(key)
                if texture is None:
                    asset_name = "T_Concept_%s_%s" % (_safe_asset_part(level_id), _safe_asset_part(cid))
                    texture = _import_concept_texture(png_path, asset_name)
                    textures[key] = texture
            width_m = float(item.get("widthM") or 2.0)
            height_m = float(item.get("heightM") or (width_m * 9.0 / 16.0))
            lift_m = float(item.get("liftM") or 0.0)
            pos = item.get("pos") or [0.0, 0.0, 0.0]
            yaw = float(item.get("yaw") or 0.0)
            center = unreal.Vector(float(pos[0]) * 100.0, float(pos[1]) * 100.0,
                                   (float(pos[2]) + lift_m + height_m * 0.5) * 100.0)
            actor = spawn(actor_class, center, unreal.Rotator(0.0, 0.0, yaw))
            if actor is None:
                error("概念图 %s 生成失败：spawn 返回空" % cid)
                continue
            label = "CONCEPT_%s_%s" % (area, cid)
            set_label(actor, label)
            set_folder(actor, "WB/%s/CONCEPT" % area)
            set_tag(actor, config.get("tag") or TAG, batch, level_id)
            actor.set_editor_property("card_texture", texture)
            actor.set_editor_property("card_material", material)
            actor.set_editor_property("width_cm", width_m * 100.0)
            actor.set_editor_property("height_cm", height_m * 100.0)
            method = getattr(actor, "refresh_card", None)
            if callable(method):
                method()
            report["generated"] += 1
            report["rows"].append({
                "id": cid, "label": label, "areaId": area,
                "pos": [float(pos[0]), float(pos[1]), float(pos[2])],
                "center": [round(center.x / 100.0, 3), round(center.y / 100.0, 3), round(center.z / 100.0, 3)],
                "widthCm": round(width_m * 100.0, 2), "heightCm": round(height_m * 100.0, 2),
                "liftM": lift_m, "yaw": yaw, "missing": missing,
                "texture": str(texture.get_path_name()) if texture is not None else "",
            })
        except Exception as exc:
            error("概念图 %s 生成失败：%s" % (cid, exc))
            error(traceback.format_exc(limit=2))
    log("概念图 3D UI：期望 %d 张 / 生成 %d 张 / 缺图 %d 张"
        % (report["expected"], report["generated"], report["missing"]))
    return report


if __name__ == "__main__":
    main()

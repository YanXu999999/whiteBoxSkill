# -*- coding: utf-8 -*-
"""在 Unreal Editor 内运行：按 `标尺_Ruler.json` 生成 / 更新 3C 标尺关卡。

运行方式（二选一）：
1. 编辑器菜单 Tools → Execute Python Script…，选择本文件。
2. 命令行：UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript -script="<本文件>" -unattended -nosplash -nop4

前置：
- 工程启用 BlockoutToolsPlugin 与 PythonScriptPlugin；
- 已用 `scripts/ruler_spec.py` 生成 `<工程>/BuildWhiteboxTool/标尺/标尺_Ruler.json`。

纪律：
- 幂等：只清理带 `LW_RULER` 标签的 actor，不碰手工内容。
- 尺寸靠 AABB + 回读纠偏（复用 `gen_ue_blockout.place_shape`），不目测。
- 地面文字用 TextRenderActor 平铺；旋转取规格里的 pitch/yaw/roll。
- 一出错就写报告，不静默跳过。
"""

import json
import os
import sys
import time
import traceback

import unreal  # type: ignore  # 仅存在于 UE 内

_HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ""
if _HERE and _HERE not in sys.path:
    sys.path.insert(0, _HERE)

try:
    import gen_ue_blockout as wb  # noqa: E402  复用生成与纠偏逻辑
except Exception:  # pragma: no cover - 只有在脚本被单独拷走时才会发生
    wb = None

import sunlight_spec  # noqa: E402  整关自然光：参数解析 / 太阳摆位换算 / 回读（纯逻辑层，2026-12-27）

TAG = "LW_RULER"
LEVEL_ID = "RULER"
DEFAULT_LEVEL_PATH = "/Game/Whitebox/标尺"
DEFAULT_SPEC = "BuildWhiteboxTool/标尺/标尺_Ruler.json"
DEFAULT_CONFIG = {
    "levelPath": "/Game/Whitebox/L_WB_L01",
    "blockoutRoot": "/BlockoutToolsPlugin/Blueprints",
    "naming": {
        "labelTemplate": "{id}",
        "folderTemplate": "WB/RULER/{area}/{kind}",
    },
    "tag": TAG,
    "deleteBeforeGenerate": True,
    "rulerLevelPath": DEFAULT_LEVEL_PATH,
    "rulerSpec": DEFAULT_SPEC,
}
LABEL_COLOR = (255, 235, 59, 255)
SPAWN_Z_CM = 100.0

_warnings = []
_errors = []


# --------------------------------------------------------------------------
# 基础
# --------------------------------------------------------------------------

def log(message):
    unreal.log("[level-whitebox/ruler] " + str(message))


def warn(message):
    _warnings.append(str(message))
    unreal.log_warning("[level-whitebox/ruler] " + str(message))


def error(message):
    _errors.append(str(message))
    unreal.log_error("[level-whitebox/ruler] " + str(message))


def project_dir():
    try:
        return unreal.Paths.convert_relative_path_to_full(
            unreal.Paths.project_dir()).replace("\\", "/").rstrip("/")
    except Exception:
        return unreal.Paths.project_dir().replace("\\", "/").rstrip("/")


def load_config():
    candidates = [os.environ.get("LW_CONFIG") or "",
                  project_dir() + "/BuildWhiteboxTool/level-whitebox.config.json"]
    merged = json.loads(json.dumps(DEFAULT_CONFIG))
    for path in candidates:
        if not path or not os.path.exists(path):
            continue
        with open(path, "r", encoding="utf-8-sig") as handle:
            merged.update(json.load(handle) or {})
        merged.setdefault("naming", DEFAULT_CONFIG["naming"])
        return merged
    return merged


def load_spec(config):
    path = os.environ.get("LW_RULER_SPEC") or config.get("rulerSpec") or DEFAULT_SPEC
    if not os.path.isabs(path):
        path = project_dir() + "/" + path.lstrip("/")
    if not os.path.exists(path):
        raise RuntimeError(
            "找不到标尺规格：%s\n请先运行 scripts/ruler_spec.py 生成 标尺_Ruler.json。" % path
        )
    with open(path, "r", encoding="utf-8-sig") as handle:
        spec = json.load(handle)
    spec["_path"] = path
    if not spec.get("stations") or not spec.get("shapes"):
        raise RuntimeError("标尺规格为空或不完整：%s" % path)
    return spec


def ruler_level_path(config):
    return config.get("rulerLevelPath") or DEFAULT_LEVEL_PATH


# --------------------------------------------------------------------------
# 文字
# --------------------------------------------------------------------------

def _try_set(component, prop, value, label):
    try:
        component.set_editor_property(prop, value)
        return True
    except Exception as exc:
        warn("设置 %s 失败（%s）：%s" % (prop, label, exc))
        return False


def _set_alignment(component, horizontal, vertical, label):
    for prop, enum_name, value_name in (
        ("horizontal_alignment", "HorizTextAligment", horizontal),
        ("vertical_alignment", "VerticalTextAligment", vertical),
    ):
        enum = getattr(unreal, enum_name, None)
        value = getattr(enum, value_name, None) if enum is not None else None
        if value is None:
            warn("找不到枚举 %s.%s（%s）" % (enum_name, value_name, label))
            continue
        _try_set(component, prop, value, label)


def spawn_label(item, config, batch, seq):
    try:
        location = unreal.Vector(float(item.get("x", 0.0)) * 100.0,
                                 float(item.get("y", 0.0)) * 100.0,
                                 float(item.get("z", 0.0)) * 100.0)
        # 注意：UE Python 的 Rotator 构造参数顺序是 (roll, pitch, yaw)，与 FRotator(Pitch, Yaw, Roll) 不同。
        rotation = unreal.Rotator(float(item.get("roll", 0.0)),
                                  float(item.get("pitch", -90.0)),
                                  float(item.get("yaw", 0.0)))
        actor = wb.spawn(unreal.TextRenderActor, location, rotation)
        if actor is None:
            return False, "生成 TextRenderActor 失败"
        label = "%s_text_%03d" % (item.get("stationId", "R00"), seq)
        wb.set_label(actor, label)
        wb.set_folder(actor, "WB/RULER/%s/text" % item.get("stationId", "R00"))
        wb.set_tag(actor, TAG, batch, LEVEL_ID)

        comp = actor.get_component_by_class(unreal.TextRenderComponent)
        if comp is None:
            return False, "TextRenderActor 没有 TextRenderComponent"
        try:
            comp.set_text(str(item.get("text", "")))
        except Exception as exc:
            warn("设置文字失败（%s）：%s" % (label, exc))
        _try_set(comp, "world_size", float(item.get("size", 44.0)), label)
        _try_set(comp, "text_render_color", unreal.Color(*LABEL_COLOR), label)
        _try_set(comp, "cast_shadow", False, label)
        _set_alignment(comp, "EHTA_CENTER", "EVRTA_TEXT_CENTER", label)

        # 中文：TextRender 默认字体没有汉字字形；照 文字3d 工程的做法，
        # 用离线字体（MSYHBD_Font）+ 配套文字材质（Font_msyh）。
        font_path = str(config.get("rulerFont") or "")
        if font_path:
            font = unreal.load_asset(font_path)
            if font is None:
                warn("找不到字体资产 %s（中文会显示成方块/空白）" % font_path)
            else:
                ok = _try_set(comp, "font", font, label)
                if not ok:
                    try:
                        comp.set_font(font)
                    except Exception as exc:
                        warn("设置字体失败（%s）：%s" % (label, exc))
        material_path = str(config.get("rulerFontMaterial") or "")
        if material_path:
            material = unreal.load_asset(material_path)
            if material is None:
                warn("找不到文字材质 %s" % material_path)
            else:
                _try_set(comp, "text_material", material, label)
        return True, label
    except Exception as exc:
        return False, "%s: %s" % (exc, traceback.format_exc(limit=2))


# --------------------------------------------------------------------------
# 灯光
# --------------------------------------------------------------------------

def _set_mobility(component, label):
    for method in ("set_mobility",):
        try:
            getattr(component, method)(unreal.ComponentMobility.MOVABLE)
            return True
        except Exception:
            pass
    for props in ({"mobility": unreal.ComponentMobility.MOVABLE},):
        try:
            component.set_editor_property("mobility", props["mobility"])
            return True
        except Exception as exc:
            warn("设置灯光 mobility 失败（%s）：%s" % (label, exc))
    return False


RULER_SUN_LABEL = "RULER_sun_001"
RULER_SKY_LABEL = "RULER_skylight_001"
RULER_PP_LABEL = "RULER_postprocess_001"
RULER_SUNLIGHT_ENV = "LW_RULER_SUNLIGHT"  # 标尺关自然光预设选择（day / night）；不设 = 现行默认太阳


def ruler_sunlight_preset(config):
    """标尺关自然光预设：环境变量 LW_RULER_SUNLIGHT 优先，其次配置 rulerSunlight；空 = 不指定。"""
    raw = os.environ.get(RULER_SUNLIGHT_ENV)
    if raw is None:
        raw = (config or {}).get("rulerSunlight")
    return str(raw or "").strip().lower()


def resolve_ruler_sunlight(config):
    """解析标尺关自然光（标尺关是自然光的唯一验收场，不占十站编号）。

    - 未指定预设：enabled=False（沿用现行默认太阳，行为一字不变）；
    - day / night：参数来源同生成器 —— 只读工程级已验证参数 自然光.json 对应一套；
    - 其他值 / 文件缺失 / 参数不完整：error 非空，不启用自然光（不静默降级）。
    """
    preset = ruler_sunlight_preset(config)
    if not preset:
        return {"mode": "uniform", "preset": "day", "requested": False, "enabled": False,
                "source": "未指定预设（沿用标尺现行默认太阳）", "params": None, "error": None}
    if preset not in ("day", "night"):
        return {"mode": "natural", "preset": preset, "requested": True, "enabled": False,
                "source": "%s=%s" % (RULER_SUNLIGHT_ENV, preset), "params": None,
                "error": "标尺自然光预设只能是 day / night：%r" % preset}
    return sunlight_spec.resolve({"mode": "natural", "preset": preset}, project_dir())


def spawn_lighting(config, batch, sunlight_info=None):
    """空关卡默认全黑：给标尺补一套能看清的基础照明（动态，不用烘焙）。

    自然光（sunlight_info.enabled）：太阳按 sunAzimuthDeg / sunElevationDeg 摆位，SkyLight 强度 /
    颜色按 skyIntensity / skyColor（强度 = max(skyIntensity, ambientFloor)，环境光下限托底），
    天光下半球用纯色底色 = skyColor 的线性值 × floorLight（lower_hemisphere_is_black = True +
    lower_hemisphere_color，朝下的面不再死黑；floorLight 缺省 0 = 现行纯黑），
    太阳方向光强度按可选 sunIntensity（params 写了才写方向光组件 intensity；缺省不写 = 保持引擎默认），
    太阳方向光颜色按可选 sunColor（params 写了才写方向光组件 light_color；缺省不写 = 保持引擎默认白），
    另补一个整关 PostProcessVolume 写 exposureBias 并改固定曝光（关掉自动曝光，AEM_Manual +
    不用物理相机曝光，画面亮度只由参数决定）；天光仍 Movable + real_time_capture（不遮蔽，
    防死黑硬前提，不得改）。未启用时与改前一字不变（俯角 −45° / 偏航 25°、天光默认强度，
    也不写下半球这两项）。
    返回 (created, readback)；readback 只在自然光启用时非空。
    """
    natural = bool((sunlight_info or {}).get("enabled"))
    params = (sunlight_info or {}).get("params") if natural else None
    created = 0
    sun = None
    sky = None
    pp = None
    if natural:
        sun_pitch, sun_yaw = sunlight_spec.sun_rotation(params)
    else:
        sun_pitch, sun_yaw = -45.0, 25.0
    try:
        sun = wb.spawn(unreal.DirectionalLight, unreal.Vector(600.0, 0.0, 3000.0),
                       unreal.Rotator(0.0, float(sun_pitch), float(sun_yaw)))
        if sun is not None:
            wb.set_label(sun, RULER_SUN_LABEL)
            wb.set_folder(sun, "WB/RULER/light")
            wb.set_tag(sun, TAG, batch, LEVEL_ID)
            component = sun.get_component_by_class(unreal.DirectionalLightComponent)
            if component is not None:
                _set_mobility(component, "sun")
                try:
                    component.set_editor_property("atmosphere_sun_light", True)
                except Exception:
                    pass
                if natural and params.get("sunIntensity") is not None:
                    # 可选 sunIntensity：只在参数写了才写方向光 intensity；缺省不写 = 保持引擎默认
                    try:
                        component.set_editor_property("intensity", float(params["sunIntensity"]))
                    except Exception as exc:
                        warn("设置太阳方向光强度失败：%s" % exc)
                if natural and params.get("sunColor") is not None:
                    # 可选 sunColor：只在参数写了才写方向光 light_color；缺省不写 = 保持引擎默认白
                    try:
                        color = [int(v) for v in params["sunColor"]]
                        component.set_editor_property("light_color", unreal.Color(
                            r=color[0], g=color[1], b=color[2], a=255))
                    except Exception as exc:
                        warn("设置太阳方向光颜色失败：%s" % exc)
            created += 1
    except Exception as exc:
        warn("生成平行光失败：%s" % exc)

    try:
        atmosphere = wb.spawn(unreal.SkyAtmosphere, unreal.Vector(600.0, 0.0, 0.0), unreal.Rotator(0.0, 0.0, 0.0))
        if atmosphere is not None:
            wb.set_label(atmosphere, "RULER_skyatmo_001")
            wb.set_folder(atmosphere, "WB/RULER/light")
            wb.set_tag(atmosphere, TAG, batch, LEVEL_ID)
            created += 1
    except Exception as exc:
        warn("生成 SkyAtmosphere 失败：%s" % exc)

    try:
        sky = wb.spawn(unreal.SkyLight, unreal.Vector(600.0, 0.0, 800.0), unreal.Rotator(0.0, 0.0, 0.0))
        if sky is not None:
            wb.set_label(sky, RULER_SKY_LABEL)
            wb.set_folder(sky, "WB/RULER/light")
            wb.set_tag(sky, TAG, batch, LEVEL_ID)
            component = sky.get_component_by_class(unreal.SkyLightComponent)
            if component is not None:
                _set_mobility(component, "skylight")
                if natural:
                    try:
                        component.set_editor_property(
                            "intensity", float(sunlight_spec.effective_sky_intensity(params)))
                    except Exception as exc:
                        warn("设置天光强度失败：%s" % exc)
                    try:
                        color = [int(v) for v in params["skyColor"]]
                        component.set_editor_property("light_color", unreal.Color(
                            r=color[0], g=color[1], b=color[2], a=255))
                    except Exception as exc:
                        warn("设置天光颜色失败：%s" % exc)
                # 天光不遮蔽（防死黑硬前提）：实时捕获照旧开
                try:
                    component.set_editor_property("real_time_capture", True)
                except Exception:
                    pass
                if natural:
                    # 天光下半球底色（2026-12-27，floorLight）：纯色 = skyColor 的线性值 × floorLight，
                    # 让朝下的面（天花板 / 屋檐底 / 门洞顶）不再是死黑；uniform / 缺省不写这两项。
                    try:
                        component.set_editor_property("lower_hemisphere_is_black", True)
                    except Exception as exc:
                        warn("设置天光下半球纯色开关失败：%s" % exc)
                    try:
                        floor_rgb = sunlight_spec.floor_light_color(params)
                        component.set_editor_property("lower_hemisphere_color", unreal.LinearColor(
                            r=float(floor_rgb[0]), g=float(floor_rgb[1]), b=float(floor_rgb[2]), a=1.0))
                    except Exception as exc:
                        warn("设置天光下半球底色失败：%s" % exc)
            created += 1
    except Exception as exc:
        warn("生成 SkyLight 失败：%s" % exc)

    if natural:
        try:
            pp = wb.spawn(unreal.PostProcessVolume, unreal.Vector(0.0, 0.0, 0.0),
                          unreal.Rotator(0.0, 0.0, 0.0))
            if pp is not None:
                wb.set_label(pp, RULER_PP_LABEL)
                wb.set_folder(pp, "WB/RULER/light")
                wb.set_tag(pp, TAG, batch, LEVEL_ID)
                pp.set_editor_property("unbound", True)
                pp.set_editor_property("priority", 10.0)
                settings = pp.get_editor_property("settings")
                # 固定曝光（2026-12-27）：关掉引擎自动曝光，画面亮度只由参数决定、不随视角 / 场景自适应
                sunlight_spec.apply_fixed_exposure(settings, unreal, params)
                pp.set_editor_property("settings", settings)
        except Exception as exc:
            warn("生成曝光后处理失败：%s" % exc)

    readback = {}
    if natural:
        readback = sunlight_spec.collect_readback(unreal, sun, sky, pp, params)
        log("自然光灯光：太阳方位 %.1f° / 高度 %.1f°，天光强度 %.2f，曝光偏置 %+.2f EV（固定曝光），环境光下限 %.2f" % (
            float(params["sunAzimuthDeg"]), float(params["sunElevationDeg"]),
            float(sunlight_spec.effective_sky_intensity(params)), float(params["exposureBias"]),
            float(params["ambientFloor"])))
    return created, readback


# --------------------------------------------------------------------------
# 出生点
# --------------------------------------------------------------------------

def spawn_player_start(spec, config, batch):
    spawn = (spec.get("layout") or {}).get("spawn") or {}
    try:
        location = unreal.Vector(float(spawn.get("x", 0.0)) * 100.0,
                                 float(spawn.get("y", 0.0)) * 100.0,
                                 float(spawn.get("z", 1.0)) * 100.0)
        yaw = float(spawn.get("yaw", 0.0))
        actor = wb.spawn(unreal.PlayerStart, location, unreal.Rotator(0.0, 0.0, yaw))
        if actor is None:
            return False
        wb.set_label(actor, "RULER_playerstart_001")
        wb.set_folder(actor, "WB/RULER/spawn")
        wb.set_tag(actor, TAG, batch, LEVEL_ID)
        return True
    except Exception as exc:
        warn("生成 PlayerStart 失败：%s" % exc)
        return False


# --------------------------------------------------------------------------
# 地形
# --------------------------------------------------------------------------

def spawn_terrain(spec, config, batch):
    """按规格在走道下方 1 m 画一块平地（地形工具），让 blockout 走道形成视觉路径。"""
    terrain = (spec.get("layout") or {}).get("terrain") or {}
    if not terrain.get("enabled"):
        return False
    subsystem = unreal.get_editor_subsystem(unreal.LandscapeEditorSubsystem)
    if subsystem is None:
        warn("找不到 LandscapeEditorSubsystem，跳过地形")
        return False
    try:
        shapes = spec.get("shapes") or []
        boxes = [shape["aabb"] for shape in shapes if len(shape.get("aabb") or []) == 6]
        axis = str((spec.get("layout") or {}).get("axis") or "x").lower()
        if axis == "y":
            # 旋到 +Y 后：aabb[0..1] 是世界 X 范围，aabb[2..3] 是世界 Y 范围。
            x_pairs = [(box[0], box[1]) for box in boxes]
            y_pairs = [(box[2], box[3]) for box in boxes]
        else:
            x_pairs = [(box[0], box[1]) for box in boxes]
            y_pairs = [(box[2], box[3]) for box in boxes]
        target_x = (min(pair[0] for pair in x_pairs) + max(pair[1] for pair in x_pairs)) / 2.0
        target_y = (min(pair[0] for pair in y_pairs) + max(pair[1] for pair in y_pairs)) / 2.0
        size_m = float(terrain.get("sizeM", 300.0))
        quads, sections = 63, 2
        comps = max(2, int((size_m + quads * sections - 1) // (quads * sections)))
        span_m = comps * quads * sections
        landscape = subsystem.create_landscape(
            location=unreal.Vector(0.0, 0.0, float(terrain.get("z", -2.0)) * 100.0),
            rotation=unreal.Rotator(0.0, 0.0, 0.0),
            scale=unreal.Vector(100.0, 100.0, 100.0),
            component_count=unreal.IntPoint(comps, comps),
            sections_per_component=sections,
            quads_per_section=quads,
        )
        if landscape is None:
            warn("生成地形失败")
            return False
        # 生成的落点按 SDK 语义不一定是被要求的位置，回读包围盒把中心对齐到标尺区域。
        origin, _extent = landscape.get_actor_bounds(True)
        location = landscape.get_actor_location()
        landscape.set_actor_location(unreal.Vector(
            location.x + target_x * 100.0 - origin.x,
            location.y + target_y * 100.0 - origin.y,
            location.z,
        ), False, False)
        wb.set_label(landscape, "RULER_landscape_001")
        wb.set_folder(landscape, "WB/RULER/ground")
        wb.set_tag(landscape, TAG, batch, LEVEL_ID)
        log("地形：%d×%d 构件，%0.0f m 见方，中心 (%0.0f, %0.0f)，z=%s m"
            % (comps, comps, span_m, target_x, target_y, terrain.get("z")))
        return True
    except Exception as exc:
        warn("生成地形失败：%s" % exc)
        return False


# --------------------------------------------------------------------------
# 贴图文字（TextRender 的中文离线字体在 5.9 上不可靠：改用地面上贴中文 PNG）
# --------------------------------------------------------------------------

LABEL_TEX_PATH = "/Game/Whitebox/LabelText/Text"
LABEL_MAT_PATH = "/Game/Whitebox/LabelText/LabelText_M"
LABEL_CM_PER_PX = 0.4


def _ensure_label_material():
    material = unreal.load_asset(LABEL_MAT_PATH)
    if material is not None:
        return material
    tools = unreal.AssetToolsHelpers.get_asset_tools()
    material = tools.create_asset("LabelText_M", "/Game/Whitebox/LabelText",
                                  unreal.Material, unreal.MaterialFactoryNew())
    if material is None:
        raise RuntimeError("创建文字材质失败")
    for prop, value in (("blend_mode", unreal.BlendMode.BLEND_TRANSLUCENT),
                        ("shading_model", unreal.MaterialShadingModel.MSM_UNLIT),
                        ("two_sided", True)):
        try:
            material.set_editor_property(prop, value)
        except Exception:
            pass
    sample = unreal.MaterialEditingLibrary.create_material_expression(
        material, unreal.MaterialExpressionTextureSampleParameter2D, -400, 0)
    sample.set_editor_property("parameter_name", "TextTex")
    unreal.MaterialEditingLibrary.connect_material_property(
        sample, "RGB", unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    unreal.MaterialEditingLibrary.connect_material_property(
        sample, "A", unreal.MaterialProperty.MP_OPACITY)
    unreal.MaterialEditingLibrary.recompile_material(material)
    unreal.EditorAssetLibrary.save_loaded_asset(material)
    return material


def _import_label_texture(png_path, asset_name):
    task = unreal.AssetImportTask()
    task.set_editor_property("filename", png_path)
    task.set_editor_property("destination_path", LABEL_TEX_PATH)
    task.set_editor_property("destination_name", asset_name)
    task.set_editor_property("automated", True)
    task.set_editor_property("replace_existing", True)
    task.set_editor_property("save", True)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    objects = task.get_objects()
    texture = objects[0] if objects else unreal.load_asset(LABEL_TEX_PATH + "/" + asset_name)
    if texture is None:
        raise RuntimeError("导入文字贴图失败：%s" % png_path)
    for prop, value in (("mip_gen_settings", unreal.TextureMipGenSettings.TMGS_NO_MIPMAPS),
                        ("compression_settings", unreal.TextureCompressionSettings.TC_EDITOR_ICON),
                        ("srgb", True)):
        try:
            texture.set_editor_property(prop, value)
        except Exception:
            pass
    unreal.EditorAssetLibrary.save_loaded_asset(texture)
    return texture


def spawn_texture_labels(spec, config, batch):
    """每个测站的文字做成一张中文 PNG，贴到地面平面上（不依赖 TextRender 字体）。"""
    manifest_path = project_dir() + "/BuildWhiteboxTool/标尺/text/manifest.json"
    if not os.path.exists(manifest_path):
        raise RuntimeError("找不到文字贴图清单：%s" % manifest_path)
    with open(manifest_path, "r", encoding="utf-8-sig") as handle:
        manifest = {item["id"]: item for item in (json.load(handle).get("manifest") or [])}
    material = _ensure_label_material()
    plane = unreal.load_asset("/Engine/BasicShapes/Plane")
    created = 0
    for index, item in enumerate(spec.get("labels") or [], start=1):
        info = manifest.get(item.get("id"))
        if not info:
            warn("文字贴图清单里没有 %s" % item.get("id"))
            continue
        try:
            texture = _import_label_texture(info["path"], "T_" + str(item.get("id")))
            width_cm = float(info["w"]) * LABEL_CM_PER_PX
            height_cm = float(info["h"]) * LABEL_CM_PER_PX
            location = unreal.Vector(float(item.get("x", 0.0)) * 100.0,
                                     float(item.get("y", 0.0)) * 100.0,
                                     float(item.get("z", 0.0)) * 100.0)
            actor = wb.spawn(unreal.StaticMeshActor, location,
                             unreal.Rotator(0.0, 0.0, float(item.get("yaw", 0.0)) - 90.0))
            if actor is None:
                warn("文字平面 %s 生成失败" % item.get("id"))
                continue
            wb.set_label(actor, "%s_text_%03d" % (item.get("stationId", "R00"), index))
            wb.set_folder(actor, "WB/RULER/%s/text" % item.get("stationId", "R00"))
            wb.set_tag(actor, TAG, batch, LEVEL_ID)
            component = actor.get_component_by_class(unreal.StaticMeshComponent)
            component.set_static_mesh(plane)
            component.set_editor_property(
                "relative_scale3d", unreal.Vector(width_cm / 100.0, height_cm / 100.0, 1.0))
            dynamic = component.create_dynamic_material_instance(
                element_index=0, source_material=material)
            dynamic.set_texture_parameter_value("TextTex", texture)
            component.set_material(0, dynamic)
            component.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
            created += 1
        except Exception as exc:
            error("文字平面 %s 生成失败：%s" % (item.get("id"), exc))
    return created


# --------------------------------------------------------------------------
# 报告
# --------------------------------------------------------------------------

STATUS_TEXT = {
    "ok": "通过（本次生成完成；回读校验由 ruler_check 另出报告，实测仍由你跑关）",
    "failed": "失败（这次没有建成完整的标尺，原因见下）",
    "running": "进行中（本次还没跑完，不算通过）",
    "dry-run": "演练（未改动关卡，不算通过）",
}


def _guess_report_dir(config=None):
    """报告固定写到规格同目录（默认 BuildWhiteboxTool/标尺/）；还没有规格也能定位。"""
    try:
        raw = os.environ.get("LW_RULER_SPEC") or ((config or {}).get("rulerSpec")) or DEFAULT_SPEC
        if not os.path.isabs(raw):
            raw = os.path.join(project_dir(), str(raw).lstrip("/"))
        return os.path.dirname(raw) or project_dir()
    except Exception:
        try:
            return os.path.join(project_dir(), "BuildWhiteboxTool", "标尺")
        except Exception:
            return os.getcwd()


def write_report(spec, level_path, batch, counts, started, status="ok", target_dir=None,
                 sunlight=None):
    metrics = spec.get("metrics") or {}
    # 整关自然光报告栏（2026-12-27）：没传就按未指定预设（现行默认太阳）上报
    sun_block = sunlight or sunlight_spec.report_block(None, None)
    payload = {
        "status": status,
        "ok": status == "ok",
        "batch": batch,
        "levelPath": level_path,
        "spec": spec.get("_path", ""),
        "metrics": metrics,
        "stations": len(spec.get("stations") or []),
        "shapes": counts.get("shapes", 0),
        "labels": counts.get("labels", 0),
        "playerStart": counts.get("playerStart", 0),
        "lights": counts.get("lights", 0),
        # 整关自然光（2026-12-27）：模式、预设、是否启用、参数来源、参数、引擎回读
        "sunlight": sun_block,
        "warnings": _warnings,
        "errors": _errors,
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
        "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "durationMs": int((time.time() - started) * 1000),
    }
    target_dir = target_dir or os.path.dirname(spec.get("_path", "")) or project_dir()
    os.makedirs(target_dir, exist_ok=True)
    with open(os.path.join(target_dir, "标尺_建造报告.json"), "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)

    lines = [
        "# 3C 标尺关卡生成报告",
        "",
        "- 结果：%s" % STATUS_TEXT.get(status, status),
        "- 批次：%s（%s 开始）" % (batch, payload["startedAt"]),
        "- 关卡：%s" % level_path,
        "- 规格：%s" % payload["spec"],
        "- 测站：%d" % payload["stations"],
        "- 构件：%d / 地面文字：%d / 出生点：%d / 灯光：%d" % (
            payload["shapes"], payload["labels"], payload["playerStart"], payload["lights"]),
        "- 耗时：%.1f s" % (payload["durationMs"] / 1000.0),
        "",
        "## 3C",
        "",
        "| 字段 | 值 |",
        "|---|---|",
    ]
    for key in ("capsuleRadius", "capsuleHalfHeight", "walkSpeed", "runSpeed",
                "jumpZ", "gravity", "maxStep", "maxSlopeDeg"):
        lines.append("| `%s` | %s |" % (key, metrics.get(key)))
    lines += [
        "",
        "> 回滚：删除带 `%s` 标签的 actor，或用改前备份覆盖关卡。" % TAG,
        "> 地面文字朝向：真机回读只验证“平铺 + 旋转值”，正反是否可读需在编辑器俯视图或跑关时确认；",
        "> 若读起来是镜像，把规格里 `labels[].pitch` 取反（或改 `layout.labelRotation.pitch`）后重跑。",
    ]
    lines += [""] + sunlight_spec.md_lines(sun_block)
    if _warnings:
        lines += ["", "## 警告"] + ["- %s" % item for item in _warnings]
    if _errors:
        lines += ["", "## 错误"] + ["- %s" % item for item in _errors]
    with open(os.path.join(target_dir, "标尺_建造报告.md"), "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")
    return os.path.join(target_dir, "标尺_建造报告.md")


# --------------------------------------------------------------------------
# 主流程
# --------------------------------------------------------------------------

def main():
    started = time.time()
    batch = time.strftime("%Y%m%d-%H%M%S")
    dry_run = os.environ.get("LW_DRY_RUN", "") in ("1", "true", "TRUE")
    counts = {"shapes": 0, "labels": 0, "playerStart": 0, "lights": 0}
    sunlight_info = None
    sunlight_readback = {}
    spec = None
    level_path = ""
    target_dir = None
    stage = "读工程配置"
    try:
        config = load_config()
        target_dir = _guess_report_dir(config)
        # 先把手上的旧报告覆盖成「进行中」：这一批要是中途失败 / 被杀，旧「通过」不会再留在原地。
        write_report({"metrics": {}, "_path": os.path.join(target_dir, "标尺_Ruler.json")},
                     "", batch, counts, started, status="running", target_dir=target_dir)
        if wb is None:
            raise RuntimeError("找不到 gen_ue_blockout.py，请把 scripts/ 整个目录一起带着跑")
        stage = "读规格"
        spec = load_spec(config)
        level_path = ruler_level_path(config)
        log("标尺规格：%s（%d 站）" % (spec["_path"], len(spec["stations"])))

        runtime_config = json.loads(json.dumps(config))
        runtime_config.update({
            "levelPath": level_path,
            "tag": TAG,
            "deleteBeforeGenerate": True,
            "naming": {
                # 标尺关固定用 shape.id（如 R01_s01）：id 已含站位，不再拼 area/kind。
                "labelTemplate": "{id}",
                "folderTemplate": "WB/RULER/{area}/{kind}",
            },
        })

        stage = "清理旧标尺 / 地形"
        if not dry_run:
            wb.ensure_level(runtime_config)
            removed = wb.clear_generated(runtime_config)
            log("清理上一批：%d 个" % removed)
            spawn_terrain(spec, config, batch)

        stage = "生成构件"
        legend = spec.get("legend") or {}
        template = {}
        seq_by_kind = {}

        for shape in spec.get("shapes") or []:
            kind = shape.get("kind", "?")
            seq_by_kind[kind] = seq_by_kind.get(kind, 0) + 1
            try:
                ok, detail = wb.place_shape(runtime_config, shape, template, seq_by_kind[kind],
                                            LEVEL_ID, batch, legend, dry_run=dry_run)
            except Exception as exc:
                ok, detail = False, "%s: %s" % (exc, traceback.format_exc(limit=2))
            if ok:
                counts["shapes"] += 1
            else:
                error("构件 %s 生成失败：%s" % (shape.get("id"), detail))

        stage = "生成地面文字"
        text_mode = str(config.get("rulerTextMode") or "textrender").lower()
        for index, item in enumerate(spec.get("labels") or [], start=1):
            if dry_run:
                counts["labels"] += 1
                continue
            if text_mode == "texture":
                continue
            ok, detail = spawn_label(item, runtime_config, batch, index)
            if ok:
                counts["labels"] += 1
            else:
                error("地面文字 %s 生成失败：%s" % (item.get("id"), detail))

        if not dry_run and text_mode == "texture":
            try:
                counts["labels"] = spawn_texture_labels(spec, runtime_config, batch)
            except Exception as exc:
                error("贴图文字生成失败：%s" % exc)

        stage = "解析自然光参数"
        if not dry_run:
            sunlight_info = resolve_ruler_sunlight(config)
            if sunlight_info.get("error"):
                raise RuntimeError("自然光数据错（未启用自然光）：%s" % sunlight_info["error"])
            if sunlight_info.get("enabled"):
                sun_params = sunlight_info["params"]
                log("自然光：预设 %s，参数来源 %s（太阳方位 %g° / 高度 %g° / 天光强度 %g / 曝光偏置 %g EV / 环境光下限 %g）"
                    % (sunlight_info.get("preset"), sunlight_info.get("source"),
                       float(sun_params["sunAzimuthDeg"]), float(sun_params["sunElevationDeg"]),
                       float(sun_params["skyIntensity"]), float(sun_params["exposureBias"]),
                       float(sun_params["ambientFloor"])))

        stage = "生成出生点 / 灯光"
        if not dry_run and spawn_player_start(spec, runtime_config, batch):
            counts["playerStart"] = 1
        if not dry_run:
            counts["lights"], sunlight_readback = spawn_lighting(runtime_config, batch, sunlight_info)

        stage = "保存关卡"
        if not dry_run:
            if wb.save_level():
                log("关卡已保存")
            else:
                error("关卡保存失败：这一批没有落盘，不能算完成")

        # 把 place_shape 的告警并进本报告：否则尺寸纠偏告警只留在 gen_ue_blockout 的全局里，
        # 标尺报告会显示「无告警」，回读才发现尺寸全错（5.9 实测踩过）。
        for message in getattr(wb, "_warnings", []) or []:
            if message not in _warnings:
                _warnings.append(message)

        # 数量对不上就是这一批没建齐：不管有没有抛异常都写「失败」。
        if not dry_run:
            if counts["shapes"] != len(spec.get("shapes") or []):
                error("构件只生成 %d / %d 个" % (counts["shapes"], len(spec.get("shapes") or [])))
            if counts["labels"] != len(spec.get("labels") or []):
                error("地面文字只生成 %d / %d 条" % (counts["labels"], len(spec.get("labels") or [])))
            if counts["playerStart"] != 1:
                error("出生点没生成（预期 1 个，实际 %d 个）" % counts["playerStart"])

        if dry_run:
            status = "dry-run"
        elif _errors:
            status = "failed"
        else:
            status = "ok"
        report = write_report(spec, level_path, batch, counts, started, status=status,
                              target_dir=target_dir,
                              sunlight=sunlight_spec.report_block(sunlight_info, sunlight_readback))
        log("完成：%d 构件 / %d 文字，状态 %s，报告 %s" % (
            counts["shapes"], counts["labels"], status, report))
        if status == "failed":
            raise RuntimeError("标尺生成失败：%d 个错误，见 %s" % (len(_errors), report))
    except Exception as exc:
        message = str(exc)
        if message and message not in _errors:
            error("%s：%s" % (stage, message))
        try:
            if spec is None:
                spec = {"metrics": {}, "_path": os.path.join(target_dir or "", "标尺_Ruler.json")}
            write_report(spec, level_path, batch, counts, started, status="failed",
                         target_dir=target_dir)
        except Exception:
            pass
        error(traceback.format_exc())
        raise


if __name__ == "__main__":
    main()

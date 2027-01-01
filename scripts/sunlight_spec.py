# -*- coding: utf-8 -*-
"""整关自然光（sunlight）：生成器 / 标尺关共用的参数解析、太阳摆位换算与回读整理。

纯逻辑层，不 import unreal（引擎对象由调用方传入）。
口径（不得改动）：references/data-model.md §3.22、references/自然光流程.md。

- 生成器只读构建包顶层 `sunlight`（照 lights[] 的既有做法；读 level.json 回退时没有构建包
  sunlight → 不生成自然光）。
- `uniform` / 缺省：不启用自然光，现行行为一字不变。
- `natural` + `preset: day / night`：继承工程级已验证参数 `<工程>/BuildWhiteboxTool/标尺/自然光.json`
  对应一套（本模块只读，不写）。
- `natural` + `preset: custom`：用构建包 `params` 六个必填字段（+ 可选 `floorLight`，缺省 0）。
- 六个必填字段缺一 / 工程级文件缺失或坏：不启用自然光并给出 error（不静默降级、不部分启用）。
- `floorLight`（可选，≥ 0 不设上限，缺省 0 = 现行行为）：自然光下把天光组件下半球写成
  「天光颜色线性值 × floorLight」的纯色（`lower_hemisphere_is_black = True` + `lower_hemisphere_color`），
  朝下的面（天花板 / 屋檐底 / 门洞顶）不再是死黑；`uniform` / 缺省分支一字不变。
- `sunIntensity`（可选，≥ 0 不设上限，缺省 = 不写这个键）：自然光下把太阳方向光组件的 `intensity`
  写成该值（落点：方向光组件 intensity）；缺省不写 = 保持引擎默认（标尺关缺省不写方向光 intensity，
  背景光缺省继续写 6.0）；`uniform` / 缺省分支一字不变。`day` / `night` 的取值写在工程级
  自然光.json 对应一套里；`custom` 可在关卡 params 里写。
- `sunColor`（可选，3 个 0–255 的整数数组 sRGB，形态与 `skyColor` 同款，缺省 = 不写这个键）：自然光下把
  太阳方向光组件的 `light_color` 写成该值（落点：方向光组件 light_color）；缺省不写 = 不写方向光
  light_color、保持引擎默认白；`uniform` / 缺省分支一字不变。`day` / `night` 的取值写在工程级
  自然光.json 对应一套里；`custom` 可在关卡 params 里写。
"""
from __future__ import annotations

import json
import math
import os
import re

SCHEMA = "level-whitebox/sunlight/1"
SUNLIGHT_REL = "BuildWhiteboxTool/标尺/自然光.json"  # 工程级已验证参数（相对工程根）
MODES = ("uniform", "natural")
PRESETS = ("day", "night", "custom")
PARAM_KEYS = ("sunAzimuthDeg", "sunElevationDeg", "skyIntensity", "skyColor",
              "exposureBias", "ambientFloor")  # 六字段（custom 必填；day/night 同名同义）
OPTIONAL_PARAM_KEYS = ("floorLight", "sunIntensity", "sunColor")  # 可选（仅 custom；缺省不写 = 现行行为）
ALL_PARAM_KEYS = PARAM_KEYS + OPTIONAL_PARAM_KEYS
RANGES = {
    "sunAzimuthDeg": (0.0, 360.0),   # 度，0 = +X、逆时针为正（与 facing / UE yaw 同号）
    "sunElevationDeg": (0.0, 90.0),  # 度，0 = 地平线、90 = 头顶
    "skyIntensity": (0.0, None),     # 天光强度，>= 0，不设上限
    "exposureBias": (-10.0, 10.0),   # 曝光偏置（EV）
    "ambientFloor": (0.0, 1.0),      # 整关级环境光下限（相对值）
    "floorLight": (0.0, None),       # 天光下半球底色倍数，>= 0，不设上限（0 = 现行行为）
    "sunIntensity": (0.0, None),     # 太阳方向光强度，>= 0，不设上限（缺省不写 = 引擎默认）
}
TOL_DEG = 1.0    # 回读比对：太阳方位 / 高度容差（度）
TOL_NUM = 0.01   # 回读比对：天光强度 / 曝光偏置容差
TOL_FLOOR_COLOR = 0.005  # 回读比对：天光下半球底色逐通道绝对差容差（线性 0–1）
TOL_FLOOR_LIGHT = 0.02   # 回读比对：floorLight 反算值容差
FIXED_EXPOSURE_METHOD = "AEM_MANUAL"  # 固定曝光：自然光模式关掉自动曝光（2026-12-27）


def exposure_method_name(value):
    """把引擎回读的曝光方式（枚举 / 字符串 / 整数）归一成 AEM_* 名字；读不到返回 None。"""
    if value is None:
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return {0: "AEM_HISTOGRAM", 1: "AEM_BASIC", 2: "AEM_MANUAL"}.get(value)
    text = getattr(value, "name", None)
    if not isinstance(text, str):
        text = str(value)
    text = text.strip()
    if not text or text == "None":
        return None
    match = re.search(r"AEM_[A-Za-z_]+", text)
    if match:
        return match.group(0).rstrip("_").upper()
    return text.rsplit(".", 1)[-1].strip("<>: ").upper() or None


def apply_fixed_exposure(settings, unreal_module, params):
    """把固定曝光写进 PostProcessSettings（自然光模式专用，2026-12-27）。

    UE 5.9：曝光方式 = AEM_Manual（关掉自动曝光 / 眼睛适应，画面亮度不随视角 / 场景明暗自适应）；
    物理相机曝光关掉（固定基准 EV100 0，否则默认 f/4、1/60s、ISO100 会把基准压暗约 10 档）；
    曝光偏置 = 参数 exposureBias，叠在固定基准上。画面亮度只由参数决定。
    调用方负责把 settings 写回 PostProcessVolume（uniform 分支不调用本函数）。
    """
    settings.set_editor_property("override_auto_exposure_bias", True)
    settings.set_editor_property("auto_exposure_bias", float(params["exposureBias"]))
    settings.set_editor_property("override_auto_exposure_method", True)
    settings.set_editor_property("auto_exposure_method", unreal_module.AutoExposureMethod.AEM_MANUAL)
    settings.set_editor_property("override_auto_exposure_apply_physical_camera_exposure", True)
    settings.set_editor_property("auto_exposure_apply_physical_camera_exposure", False)


def param_value(key, value):
    """单个显式参数的取值校验与归一；非法返回 None（与 build_package._sunlight_param 同口径）。"""
    if key in ("skyColor", "sunColor"):
        if not isinstance(value, (list, tuple)) or len(value) != 3:
            return None
        out = []
        for item in value:
            if isinstance(item, bool) or not isinstance(item, (int, float)):
                return None
            number = float(item)
            if not math.isfinite(number) or number < 0.0 or number > 255.0:
                return None
            out.append(int(round(number)))
        return out
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number):
        return None
    low, high = RANGES[key]
    if number < low or (high is not None and number > high):
        return None
    return number


def clean_params(raw):
    """只保留六个必填字段 + 可选 floorLight / sunIntensity / sunColor 里的合法项（坏值 / 缺字段不写）。"""
    out = {}
    if not isinstance(raw, dict):
        return out
    for key in ALL_PARAM_KEYS:
        value = param_value(key, raw.get(key))
        if value is not None:
            out[key] = value
    return out


def missing_params(params):
    """还缺哪几个字段（空列表 = 六个齐了）。"""
    params = params or {}
    return [key for key in PARAM_KEYS if key not in params or params[key] is None]


def sunlight_file(project_dir):
    """工程级已验证参数路径：<工程>/BuildWhiteboxTool/标尺/自然光.json。"""
    return os.path.join(str(project_dir or "").replace("\\", "/").rstrip("/"), SUNLIGHT_REL)


def load_verified(project_dir):
    """读工程级已验证参数（只读）。返回 (data, error)。"""
    path = sunlight_file(project_dir)
    if not os.path.exists(path):
        return None, "找不到工程级已验证自然光参数：%s" % path
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            data = json.load(handle)
    except Exception as exc:
        return None, "工程级已验证自然光参数读不出来（%s）：%s" % (path, exc)
    if not isinstance(data, dict):
        return None, "工程级已验证自然光参数不是对象：%s" % path
    if data.get("schema") != SCHEMA:
        return None, "工程级已验证自然光参数 schema 不是 %s：%r" % (SCHEMA, data.get("schema"))
    return data, None


def resolve(package_sunlight, project_dir):
    """解析整关自然光。返回 dict：

    {mode, preset, requested, enabled, source, params, error}
      - mode：uniform / natural（坏值按默认 uniform）；
      - enabled：是否真的启用自然光（缺参数 / 缺文件时 False，error 非空）；
      - source：参数来源（写进报告的文字）；
      - params：启用时为六个字段的字典，否则 None。
    """
    base = {
        "mode": "uniform",
        "preset": "day",
        "requested": False,
        "enabled": False,
        "source": "构建包无 sunlight（uniform 缺省，现行均匀受光）",
        "params": None,
        "error": None,
    }
    if not isinstance(package_sunlight, dict) or not package_sunlight:
        return base
    mode = package_sunlight.get("mode") or "uniform"
    preset = package_sunlight.get("preset") or "day"
    base["preset"] = preset if preset in PRESETS else "day"
    if mode != "natural":
        base["source"] = "构建包 sunlight.mode=%s（现行均匀受光）" % mode
        return base
    base["requested"] = True
    base["mode"] = "natural"
    if preset not in PRESETS:
        base["source"] = "构建包 sunlight.preset=%s（未识别）" % preset
        base["error"] = "sunlight.preset 未知：%r（应为 day / night / custom），不启用自然光" % preset
        return base
    if preset in ("day", "night"):
        base["source"] = "%s/%s（工程级已验证参数）" % (SUNLIGHT_REL, preset)
        data, error = load_verified(project_dir)
        if error:
            base["error"] = "%s，不启用自然光" % error
            return base
        section = data.get(preset)
        if not isinstance(section, dict):
            base["error"] = "自然光.json 缺少 %s 这一套参数，不启用自然光" % preset
            return base
        params = clean_params(section)
    else:
        base["source"] = "构建包 sunlight.params（preset=custom 本关覆盖，未验证）"
        params = clean_params(package_sunlight.get("params") or {})
    missing = missing_params(params)
    if missing:
        base["error"] = "%s 的六个参数不完整，缺：%s（不启用自然光）" % (base["source"], "、".join(missing))
        return base
    base["params"] = params
    base["enabled"] = True
    return base


def sun_rotation(params):
    """太阳方位 / 高度 → UE DirectionalLight 的 (pitch, yaw)（度；roll = 0）。

    UE 方向光的 +X 朝向就是「光的行进方向」：太阳高度 E → pitch = -E（-90° 指正下方）；
    太阳在方位 A（0 = +X、逆时针为正）时，光从 A 反向照过来 → yaw = A + 180°（取 0–360）。
    """
    azimuth = float(params["sunAzimuthDeg"])
    elevation = float(params["sunElevationDeg"])
    return -elevation, (azimuth + 180.0) % 360.0


def rotation_to_sun(pitch, yaw):
    """回读：UE 方向光 (pitch, yaw) → (sunAzimuthDeg, sunElevationDeg)。"""
    return (float(yaw) - 180.0) % 360.0, -float(pitch)


def effective_sky_intensity(params):
    """写进 SkyLight 的天光强度 = max(skyIntensity, ambientFloor)。

    环境光下限（整关一份，相对值 0–1）是托住天光的底：天光保持不遮蔽（Movable + 实时捕获），
    天光强度不低于它，夜晚 / 室内阴影处才不会死黑。
    """
    if not params:
        return 0.0
    return max(float(params["skyIntensity"]), float(params["ambientFloor"]))


def srgb_to_linear(channel):
    """0–255 的 sRGB 通道 → 线性 0–1（IEC 61966-2-1 分段，与 scripts/sunlight_stats.py 同式）。"""
    value = float(channel) / 255.0
    if value <= 0.04045:
        return value / 12.92
    return ((value + 0.055) / 1.055) ** 2.4


def floor_light_color(params):
    """天光下半球底色（线性 [r,g,b]）：srgb_to_linear(skyColor[i]) × floorLight。

    floorLight 缺省 / 非法 = 0 → [0, 0, 0]（现行行为：下半球纯黑）。
    """
    if not params:
        return [0.0, 0.0, 0.0]
    color = params.get("skyColor")
    if not isinstance(color, (list, tuple)) or len(color) != 3:
        return [0.0, 0.0, 0.0]
    try:
        factor = float(params.get("floorLight", 0.0) or 0.0)
    except (TypeError, ValueError):
        factor = 0.0
    if not math.isfinite(factor) or factor < 0.0:
        factor = 0.0
    return [srgb_to_linear(channel) * factor for channel in color]


def invert_floor_light(lower_color, sky_color):
    """回读的线性底色 + skyColor → 反算 floorLight 倍数；反算不了返回 None。"""
    if not isinstance(lower_color, (list, tuple)) or len(lower_color) != 3:
        return None
    if not isinstance(sky_color, (list, tuple)) or len(sky_color) != 3:
        return None
    ratios = []
    for value, channel in zip(lower_color, sky_color):
        try:
            number = float(value)
            base = srgb_to_linear(channel)
        except (TypeError, ValueError):
            return None
        if base > 1e-9 and math.isfinite(number):
            ratios.append(number / base)
    if not ratios:
        return None
    return round(sum(ratios) / len(ratios), 4)


def readback_values(params, rotation=None, dir_intensity=None, sun_color=None, sky_intensity=None,
                    sky_color=None, real_time_capture=None,
                    sky_lower_hemisphere_is_black=None, sky_lower_hemisphere_color=None,
                    exposure_bias=None, exposure_method=None,
                    exposure_apply_physical_camera_exposure=None):
    """把引擎回读到的原始值整理成报告「引擎回读」字段（纯数据）。"""
    out = {
        "sunAzimuthDeg": None,
        "sunElevationDeg": None,
        "sunIntensity": None,
        "sunColor": None,
        "skyIntensity": None,
        "skyColor": None,
        "skyRealTimeCapture": None,
        "skyLowerHemisphereIsBlack": None,
        "skyLowerHemisphereColor": None,
        "floorLight": None,
        "exposureBias": None,
        "exposureMethod": None,
        "exposureFixed": None,
        "exposureApplyPhysicalCameraExposure": None,
        "ambientFloor": float(params["ambientFloor"]) if params else None,
        "ambientFloorSkyIntensity": None,
    }
    if rotation is not None:
        try:
            azimuth, elevation = rotation_to_sun(float(rotation[0]), float(rotation[1]))
            out["sunAzimuthDeg"] = round(azimuth, 1)
            out["sunElevationDeg"] = round(elevation, 1)
        except (TypeError, ValueError):
            pass
    if dir_intensity is not None:
        try:
            out["sunIntensity"] = float(dir_intensity)
        except (TypeError, ValueError):
            pass
    if isinstance(sun_color, (list, tuple)) and len(sun_color) == 3:
        try:
            out["sunColor"] = [int(round(float(v))) for v in sun_color]
        except (TypeError, ValueError):
            pass
    if sky_intensity is not None:
        try:
            out["skyIntensity"] = round(float(sky_intensity), 4)
        except (TypeError, ValueError):
            pass
    if isinstance(sky_color, (list, tuple)) and len(sky_color) == 3:
        try:
            out["skyColor"] = [int(round(float(v))) for v in sky_color]
        except (TypeError, ValueError):
            pass
    if real_time_capture is not None:
        out["skyRealTimeCapture"] = bool(real_time_capture)
    if exposure_bias is not None:
        try:
            out["exposureBias"] = round(float(exposure_bias), 3)
        except (TypeError, ValueError):
            pass
    method = exposure_method_name(exposure_method)
    if method is not None:
        out["exposureMethod"] = method
        out["exposureFixed"] = method == FIXED_EXPOSURE_METHOD
    if exposure_apply_physical_camera_exposure is not None:
        try:
            out["exposureApplyPhysicalCameraExposure"] = bool(exposure_apply_physical_camera_exposure)
        except (TypeError, ValueError):
            pass
    if sky_lower_hemisphere_is_black is not None:
        try:
            out["skyLowerHemisphereIsBlack"] = bool(sky_lower_hemisphere_is_black)
        except (TypeError, ValueError):
            pass
    if isinstance(sky_lower_hemisphere_color, (list, tuple)) and len(sky_lower_hemisphere_color) == 3:
        try:
            out["skyLowerHemisphereColor"] = [round(float(v), 4) for v in sky_lower_hemisphere_color]
        except (TypeError, ValueError):
            pass
    if params and out["skyLowerHemisphereColor"] is not None:
        out["floorLight"] = invert_floor_light(out["skyLowerHemisphereColor"], params.get("skyColor"))
    if params:
        out["ambientFloorSkyIntensity"] = round(effective_sky_intensity(params), 4)
    return out


def collect_readback(unreal, dir_light, sky_light, pp, params):
    """从引擎 actor / 组件回读自然光实际值（字段读不到留 None，不抛异常）。

    dir_light = DirectionalLight actor；sky_light = SkyLight actor；pp = PostProcessVolume actor。
    """
    rotation = None
    dir_intensity = None
    sun_color = None
    sky_intensity = None
    sky_color = None
    real_time_capture = None
    lower_is_black = None
    lower_color = None
    exposure_bias = None
    exposure_method = None
    exposure_apply_physical = None
    if dir_light is not None:
        try:
            rot = dir_light.get_actor_rotation()
            rotation = (float(rot.pitch), float(rot.yaw))
        except Exception:
            pass
        try:
            comp = dir_light.get_component_by_class(unreal.DirectionalLightComponent)
            if comp is not None:
                dir_intensity = comp.get_editor_property("intensity")
        except Exception:
            pass
        try:
            comp = dir_light.get_component_by_class(unreal.DirectionalLightComponent)
            if comp is not None:
                sun_light_color = comp.get_editor_property("light_color")
                if sun_light_color is not None:
                    sun_color = [sun_light_color.r, sun_light_color.g, sun_light_color.b]
        except Exception:
            pass
    if sky_light is not None:
        try:
            comp = sky_light.get_component_by_class(unreal.SkyLightComponent)
            if comp is not None:
                sky_intensity = comp.get_editor_property("intensity")
                real_time_capture = comp.get_editor_property("real_time_capture")
                color = comp.get_editor_property("light_color")
                sky_color = [color.r, color.g, color.b]
        except Exception:
            pass
        try:
            comp = sky_light.get_component_by_class(unreal.SkyLightComponent)
            if comp is not None:
                lower_is_black = comp.get_editor_property("lower_hemisphere_is_black")
        except Exception:
            pass
        try:
            comp = sky_light.get_component_by_class(unreal.SkyLightComponent)
            if comp is not None:
                low = comp.get_editor_property("lower_hemisphere_color")
                lower_color = [low.r, low.g, low.b]
        except Exception:
            pass
    if pp is not None:
        settings = None
        try:
            settings = pp.get_editor_property("settings")
        except Exception:
            settings = None
        if settings is not None:
            try:
                exposure_bias = settings.get_editor_property("auto_exposure_bias")
            except Exception:
                pass
            try:
                exposure_method = settings.get_editor_property("auto_exposure_method")
            except Exception:
                pass
            try:
                exposure_apply_physical = settings.get_editor_property(
                    "auto_exposure_apply_physical_camera_exposure")
            except Exception:
                pass
    return readback_values(params, rotation=rotation, dir_intensity=dir_intensity,
                            sun_color=sun_color,
                            sky_intensity=sky_intensity, sky_color=sky_color,
                            real_time_capture=real_time_capture,
                            sky_lower_hemisphere_is_black=lower_is_black,
                            sky_lower_hemisphere_color=lower_color,
                            exposure_bias=exposure_bias,
                            exposure_method=exposure_method,
                            exposure_apply_physical_camera_exposure=exposure_apply_physical)


def compare_readback(params, readback):
    """把引擎回读值与期望六字段逐项比对，返回不符项文字列表（空 = 一致）。"""
    problems = []
    readback = readback or {}
    azimuth = readback.get("sunAzimuthDeg")
    if azimuth is None:
        problems.append("回读不到太阳方位（方向光缺失或旋转读不到）")
    else:
        delta = abs((float(azimuth) - float(params["sunAzimuthDeg"]) + 180.0) % 360.0 - 180.0)
        if delta > TOL_DEG:
            problems.append("太阳方位回读 %.1f° 与参数 %.1f° 不符" % (float(azimuth), float(params["sunAzimuthDeg"])))
    elevation = readback.get("sunElevationDeg")
    if elevation is None:
        problems.append("回读不到太阳高度（方向光缺失或旋转读不到）")
    elif abs(float(elevation) - float(params["sunElevationDeg"])) > TOL_DEG:
        problems.append("太阳高度回读 %.1f° 与参数 %.1f° 不符" % (float(elevation), float(params["sunElevationDeg"])))
    if params.get("sunIntensity") is not None:
        # 可选：参数写了 sunIntensity 才比对方向光强度；缺省（不写）= 保持引擎默认，不比对、不报错。
        expected_sun = float(params["sunIntensity"])
        sun = readback.get("sunIntensity")
        if sun is None:
            problems.append("回读不到太阳方向光强度（方向光缺失或 intensity 读不到）")
        else:
            try:
                if abs(float(sun) - expected_sun) > TOL_NUM:
                    problems.append("太阳方向光强度回读 %g 与参数 %g 不符" % (float(sun), expected_sun))
            except (TypeError, ValueError):
                problems.append("太阳方向光强度回读格式不对：%r" % (sun,))
    if params.get("sunColor") is not None:
        # 可选：参数写了 sunColor 才比对方向光颜色（逐通道整数相等）；缺省（不写）= 保持引擎默认白，不比对、不报错。
        expected_sun_color = [int(round(float(v))) for v in params["sunColor"]]
        sun_color = readback.get("sunColor")
        if sun_color is None:
            problems.append("回读不到太阳方向光颜色（方向光缺失或 light_color 读不到）")
        elif list(sun_color) != expected_sun_color:
            problems.append("太阳方向光颜色回读 %s 与参数 %s 不符" % (list(sun_color), expected_sun_color))
    expected_sky = effective_sky_intensity(params)
    sky = readback.get("skyIntensity")
    if sky is None:
        problems.append("回读不到天光强度（SkyLight 缺失）")
    elif abs(float(sky) - expected_sky) > TOL_NUM:
        problems.append("天光强度回读 %.3f 与参数 %.3f（max(skyIntensity, ambientFloor)）不符"
                        % (float(sky), expected_sky))
    color = readback.get("skyColor")
    expected_color = [int(round(float(v))) for v in params["skyColor"]]
    if color is None:
        problems.append("回读不到天光颜色（SkyLight 缺失）")
    elif list(color) != expected_color:
        problems.append("天光颜色回读 %s 与参数 %s 不符" % (list(color), expected_color))
    expected_floor_color = floor_light_color(params)
    floor_color = readback.get("skyLowerHemisphereColor")
    if floor_color is None:
        problems.append("回读不到天光下半球底色（SkyLight 缺失或 lower_hemisphere_color 读不到）")
    else:
        try:
            actual_floor_color = [float(v) for v in floor_color]
        except (TypeError, ValueError):
            actual_floor_color = None
        if actual_floor_color is None or len(actual_floor_color) != 3:
            problems.append("天光下半球底色回读格式不对：%r" % (floor_color,))
        elif any(abs(a - b) > TOL_FLOOR_COLOR
                 for a, b in zip(actual_floor_color, expected_floor_color)):
            problems.append("天光下半球底色回读 %s 与期望 %s（skyColor × floorLight 的线性值）不符" % (
                [round(v, 4) for v in actual_floor_color],
                [round(v, 4) for v in expected_floor_color]))
    if readback.get("skyLowerHemisphereIsBlack") is not True:
        problems.append("天光 lower_hemisphere_is_black 回读 %r 不是 True（下半球必须用纯色底色）"
                        % (readback.get("skyLowerHemisphereIsBlack"),))
    expected_factor = float(params.get("floorLight", 0.0) or 0.0)
    actual_factor = readback.get("floorLight")
    if actual_factor is None:
        problems.append("回读不到 floorLight（下半球底色与 skyColor 反算不出倍数）")
    else:
        try:
            if abs(float(actual_factor) - expected_factor) > TOL_FLOOR_LIGHT:
                problems.append("floorLight 回读 %.4f（由下半球底色反算）与参数 %.4f 不符"
                                % (float(actual_factor), expected_factor))
        except (TypeError, ValueError):
            problems.append("floorLight 回读格式不对：%r" % (actual_factor,))
    if readback.get("skyRealTimeCapture") is False:
        problems.append("天光 real_time_capture 被关掉了（天光必须不遮蔽，防死黑硬前提）")
    bias = readback.get("exposureBias")
    if bias is None:
        problems.append("回读不到曝光偏置（没有 PostProcessVolume）")
    elif abs(float(bias) - float(params["exposureBias"])) > TOL_NUM:
        problems.append("曝光偏置回读 %.2f EV 与参数 %.2f EV 不符" % (float(bias), float(params["exposureBias"])))
    method = readback.get("exposureMethod")
    if method is None:
        problems.append("回读不到曝光方式（没有 PostProcessVolume）")
    elif method != FIXED_EXPOSURE_METHOD:
        problems.append("曝光方式回读 %s 不是固定曝光 %s（自动曝光会把天光 / 曝光偏置的差异抹平）"
                        % (method, FIXED_EXPOSURE_METHOD))
    physical = readback.get("exposureApplyPhysicalCameraExposure")
    if physical is None:
        problems.append("回读不到物理相机曝光开关（auto_exposure_apply_physical_camera_exposure）")
    elif bool(physical):
        problems.append("物理相机曝光没关（auto_exposure_apply_physical_camera_exposure=true）：固定曝光基准会随镜头参数漂移")
    return problems


def report_block(resolved=None, readback=None):
    """报告「自然光」栏（JSON 侧）：模式、预设、是否启用、参数来源、参数、错误、回读。"""
    info = resolved or {}
    return {
        "mode": info.get("mode") or "uniform",
        "preset": info.get("preset") or "day",
        "enabled": bool(info.get("enabled")),
        "applied": bool(readback),
        "source": info.get("source") or "",
        "error": info.get("error") or "",
        "params": info.get("params"),
        "readback": dict(readback or {}),
    }


def _fmt(value, unit=""):
    if value is None:
        return "—"
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(str(v) for v in value) + "]"
    if isinstance(value, bool):
        return "是" if value else "否"
    if isinstance(value, float) and value.is_integer():
        return "%g%s" % (value, unit)
    return "%s%s" % (value, unit)


def md_lines(block):
    """报告「自然光」栏（Markdown 侧）行列表，第一行是 `## 自然光`。"""
    block = block or {}
    enabled = bool(block.get("enabled"))
    mode = block.get("mode") or "uniform"
    if mode == "natural":
        mode_text = "natural（真实太阳方位与阴影）"
    else:
        mode_text = "uniform（现行均匀受光）"
    lines = [
        "## 自然光",
        "- 模式：%s" % mode_text,
        "- 预设：%s" % (block.get("preset") or "day"),
        "- 是否启用：%s" % ("是" if enabled else "否"),
        "- 参数来源：%s" % (block.get("source") or "—"),
    ]
    if block.get("error"):
        lines.append("- 未启用原因：%s" % block["error"])
    readback = block.get("readback") or {}
    expected = block.get("expected")
    sun_params = expected if isinstance(expected, dict) else (
        block.get("params") if isinstance(block.get("params"), dict) else {})
    if isinstance(sun_params, dict) and sun_params.get("sunIntensity") is not None:
        sun_text = "由参数指定 sunIntensity=%s" % _fmt(sun_params.get("sunIntensity"))
    else:
        sun_text = "引擎默认，参数未写 sunIntensity"
    if isinstance(sun_params, dict) and sun_params.get("sunColor") is not None:
        sun_color_text = "由参数指定 sunColor=%s" % _fmt(sun_params.get("sunColor"))
    else:
        sun_color_text = "引擎默认，参数未写 sunColor"
    if enabled and block.get("applied") and readback:
        lines.append("- 引擎回读：太阳方位 %s° / 高度 %s° / 天光强度 %s / 曝光偏置 %s EV / 环境光下限 %s" % (
            _fmt(readback.get("sunAzimuthDeg")), _fmt(readback.get("sunElevationDeg")),
            _fmt(readback.get("skyIntensity")), _fmt(readback.get("exposureBias")),
            _fmt(readback.get("ambientFloor"))))
        lines.append("- 太阳方向光强度回读：%s（%s）" % (_fmt(readback.get("sunIntensity")), sun_text))
        lines.append("- 太阳方向光颜色回读：%s（%s）" % (_fmt(readback.get("sunColor")), sun_color_text))
        lines.append("- 天光回读：强度 %s（环境光下限托底后 %s）/ 颜色 %s / 实时捕获（不遮蔽）%s" % (
            _fmt(readback.get("skyIntensity")), _fmt(readback.get("ambientFloorSkyIntensity")),
            _fmt(readback.get("skyColor")), _fmt(readback.get("skyRealTimeCapture"))))
        lines.append("- 天光底色回读：下半球纯色（lower_hemisphere_is_black）%s / 底色 %s（线性）/ floorLight %s" % (
            _fmt(readback.get("skyLowerHemisphereIsBlack")),
            _fmt(readback.get("skyLowerHemisphereColor")),
            _fmt(readback.get("floorLight"))))
        lines.append("- 曝光方式：%s（固定曝光：%s；自然光模式关掉自动曝光）/ 物理相机曝光：%s" % (
            _fmt(readback.get("exposureMethod")), _fmt(readback.get("exposureFixed")),
            _fmt(readback.get("exposureApplyPhysicalCameraExposure"))))
    elif enabled:
        lines.append("- 说明：dry-run，未写进引擎")
    if isinstance(expected, dict):
        lines.append("- 期望参数：太阳方位 %s° / 高度 %s° / 天光强度 %s / 天光颜色 %s / 曝光偏置 %s EV / 环境光下限 %s" % (
            _fmt(expected.get("sunAzimuthDeg")), _fmt(expected.get("sunElevationDeg")),
            _fmt(expected.get("skyIntensity")), _fmt(expected.get("skyColor")),
            _fmt(expected.get("exposureBias")), _fmt(expected.get("ambientFloor"))))
        if expected.get("sunIntensity") is not None:
            lines.append("- 期望太阳强度：sunIntensity %s（方向光组件 intensity）"
                         % _fmt(expected.get("sunIntensity")))
        if expected.get("sunColor") is not None:
            lines.append("- 期望太阳颜色：sunColor %s（方向光组件 light_color）"
                         % _fmt(expected.get("sunColor")))
        lines.append("- 期望底色：floorLight %s → 底色 %s（线性，skyColor × floorLight）" % (
            _fmt(expected.get("floorLight", 0.0)),
            _fmt([round(v, 4) for v in floor_light_color(expected)])))
        if block.get("matches") is not None:
            lines.append("- 回读与期望：%s" % ("一致" if block.get("matches") else "不一致（见问题）"))
    return lines

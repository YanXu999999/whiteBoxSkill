# -*- coding: utf-8 -*-
"""在 UE 独立游戏进程里运行：标尺关自然光验收截图（day / night × 3 格）。

运行形态（不是 commandlet；有 game viewport、每帧 tick，天光实时捕获/曝光/后处理与玩家一致）：
    UnrealEditor-Cmd.exe <工程>.uproject -game -RenderOffScreen -ResX=1280 -ResY=720 \
        -unattended -nosplash -nop4 -map=<标尺地图> \
        -ExecCmds="py <本文件>"

环境变量（流水线会传；手工跑也可设）：
    LW_RULER_SUNLIGHT=day|night   本次截图对应的自然光预设（脚本会与关卡实际回读核对，不一致就失败）
    LW_PROJECT_DIR=<工程根>       不传用 unreal.Paths.project_dir()
    LW_RULER_SHOTS_OUT=<输出目录> 不传用 <工程>/BuildWhiteboxTool/标尺/sunlight-shots
    LW_RULER_SHOTS_MAP=<地图路径> 不传读工程配置 rulerLevelPath，再缺省 /Game/Whitebox/标尺

产物（3 张 PNG + 1 份元数据；由宿主侧 scripts/sunlight_stats.py 统计并合并成验收报告）：
    {preset}-outdoor.png  户外展台（R01 门，站心 y = 0）
    {preset}-r09.png      R09 室内天花板（站心 y = 192，净高 432 cm）
    {preset}-crouch.png   蹲伏矮门（X01，站心 y = 240，净高 125 / 净宽 104 cm）
    capture-{preset}.json 截图来源、实际灯光回读、相机位置与分辨率

纪律：
- 只读关卡、不保存关卡、不改关卡里任何 actor 的持久数据；运行时只传送 DefaultPawn、设 PlayerController 朝向。
- 相机高度按角色视角：站立 165 cm、室内 160 cm、蹲伏 90 cm（相机位置即眼睛位置；DefaultPawn base_eye_height=0）。
- FOV 用游戏默认玩家相机 FOV（90°）。
- 跑完 / 出错 / 超时都会用控制台 quit 自己退出，不留挂着的游戏进程。
- 截图前会先核对实际灯光回读 == 指定预设；核对不上直接失败，不出图。
"""
from __future__ import annotations

import json
import math
import os
import time
import traceback
from datetime import datetime

import unreal  # type: ignore  # 仅存在于 UE 内

SCHEMA = "level-whitebox/sunlight-capture/1"
DEFAULT_LEVEL = "/Game/Whitebox/标尺"
DEFAULT_OUT_REL = "BuildWhiteboxTool/标尺/sunlight-shots"
RES_X = 1280
RES_Y = 720
SETTLE_SECONDS = 2.0
SHOT_TIMEOUT_SECONDS = 12.0
GLOBAL_TIMEOUT_SECONDS = 110.0
TOL_DEG = 1.5
TOL_SKY = 0.03
TOL_BIAS = 0.05
TOL_COLOR = 2.0
TOL_FLOOR = 0.02  # floorLight 反算值容差（天光下半球底色，2026-12-27）
FIXED_EXPOSURE_METHOD = "AEM_MANUAL"  # 固定曝光：自然光模式关掉自动曝光（2026-12-27）


def _exposure_method_name(value):
    """把引擎回读的曝光方式（枚举 / 字符串 / 整数）归一成 AEM_* 名字；读不到返回 None。"""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return {0: "AEM_HISTOGRAM", 1: "AEM_BASIC", 2: "AEM_MANUAL"}.get(value)
    text = getattr(value, "name", None)
    if not isinstance(text, str):
        text = str(value)
    text = text.strip()
    if not text or text == "None":
        return None
    upper = text.upper()
    for name in ("AEM_MANUAL", "AEM_HISTOGRAM", "AEM_BASIC"):
        if name in upper:
            return name
    return text.rsplit(".", 1)[-1].strip("<>: ").upper() or None

# 相机位置 / 目标点（单位 cm，UE 世界坐标：+X 东、+Y 北、+Z 上；玩家从 -X 侧进站）
# 每格都保证画面里同时有受光面与阴影处；相机高度按角色视角（站 165 / 室内 160 / 蹲 90）。
SHOT_SPECS = (
    {
        "point": "outdoor",
        "label": "户外展台",
        "cameraCm": (-650.0, 450.0, 165.0),
        "targetCm": (0.0, 0.0, 130.0),
        "note": "R01 门（站心 y=0）：西北侧斜看，受光西面 + 背光北面 + 地面投影同时入画",
    },
    {
        "point": "r09",
        "label": "R09 室内天花板",
        "cameraCm": (220.0, 19380.0, 160.0),
        "targetCm": (-250.0, 19180.0, 120.0),
        "note": "R09 室内（站心 y=192，净高 432 cm）：从室内东南侧看门洞，天花板、受光地面光斑与阴影墙面同框",
    },
    {
        "point": "crouch",
        "label": "蹲伏矮门",
        "cameraCm": (650.0, 23600.0, 90.0),
        "targetCm": (0.0, 24000.0, 90.0),
        "note": "X01 蹲伏矮门（站心 y=240，净高 125 / 净宽 104 cm）：蹲姿 90 cm 高度，受光南面 + 背光东面 + 投影同框",
    },
)

_LOG_LINES = []


def log(message):
    text = "[level-whitebox/sunlight-shots] " + str(message)
    _LOG_LINES.append(text)
    try:
        unreal.log(text)
    except Exception:
        pass


def log_error(message):
    text = "[level-whitebox/sunlight-shots] ERROR: " + str(message)
    _LOG_LINES.append(text)
    try:
        unreal.log_error(text)
    except Exception:
        pass


def _env(name, default=""):
    value = os.environ.get(name)
    return str(value).strip() if value is not None and str(value).strip() else default


def project_dir():
    raw = _env("LW_PROJECT_DIR")
    if not raw:
        try:
            raw = unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_dir())
            if not raw:
                raw = unreal.Paths.project_dir()
        except Exception:
            raw = os.getcwd()
    return str(raw).replace("\\", "/").rstrip("/")


def level_path():
    raw = _env("LW_RULER_SHOTS_MAP")
    if raw:
        return raw
    config_path = project_dir() + "/BuildWhiteboxTool/level-whitebox.config.json"
    try:
        if os.path.isfile(config_path):
            with open(config_path, "r", encoding="utf-8-sig") as handle:
                config = json.load(handle) or {}
            value = str(config.get("rulerLevelPath") or "").strip()
            if value:
                return value
    except Exception as exc:
        log("读工程配置失败（用默认地图路径）：%s" % exc)
    return DEFAULT_LEVEL


def shots_dir():
    raw = _env("LW_RULER_SHOTS_OUT")
    if raw:
        return raw.replace("\\", "/").rstrip("/")
    return project_dir() + "/" + DEFAULT_OUT_REL


def _load_verified(project):
    path = project + "/BuildWhiteboxTool/标尺/自然光.json"
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            data = json.load(handle)
        if isinstance(data, dict):
            return data
    except Exception as exc:
        log("读 自然光.json 失败：%s" % exc)
    return {}


def _find_world(map_path):
    asset = map_path.replace("\\", "/").rstrip("/").rsplit("/", 1)[-1]
    for candidate in (map_path + "." + asset, map_path):

        try:
            obj = unreal.find_object(None, candidate)
        except Exception:
            obj = None
        if obj is not None:
            try:
                cls = obj.get_class().get_name()
            except Exception:
                cls = ""
            if cls == "World":
                return obj
    return None


def _actor_label(actor):
    try:
        return str(actor.get_actor_label())
    except Exception:
        return ""


def _color_rgb(color):
    if color is None:
        return None
    try:
        return [int(round(float(color.r))), int(round(float(color.g))), int(round(float(color.b)))]
    except Exception:
        return None


def _linear_rgb(color):
    """线性底色（lower_hemisphere_color）→ [r,g,b] 浮点（留 4 位小数）。"""
    if color is None:
        return None
    try:
        return [round(float(color.r), 4), round(float(color.g), 4), round(float(color.b), 4)]
    except Exception:
        return None


def _srgb_to_linear(channel):
    """0–255 的 sRGB 通道 → 线性 0–1（IEC 61966-2-1 分段，与 scripts/sunlight_spec.py 同式）。"""
    value = float(channel) / 255.0
    if value <= 0.04045:
        return value / 12.92
    return ((value + 0.055) / 1.055) ** 2.4


def _floor_light_factor(lower_color, sky_color):
    """回读的线性底色 + skyColor → 反算 floorLight 倍数；反算不了返回 None。"""
    if not isinstance(lower_color, (list, tuple)) or len(lower_color) != 3:
        return None
    if not isinstance(sky_color, (list, tuple)) or len(sky_color) != 3:
        return None
    ratios = []
    for value, channel in zip(lower_color, sky_color):
        base = _srgb_to_linear(channel)
        if base > 1e-9:
            ratios.append(float(value) / base)
    if not ratios:
        return None
    return sum(ratios) / len(ratios)


def read_readback(world):
    """从关卡实际 actor 回读自然光参数（只读）。"""
    out = {
        "sunAzimuthDeg": None,
        "sunElevationDeg": None,
        "sunIntensity": None,
        "skyIntensity": None,
        "skyColor": None,
        "skyRealTimeCapture": None,
        "skyLowerHemisphereIsBlack": None,
        "skyLowerHemisphereColor": None,
        "exposureBias": None,
        "exposureMethod": None,
        "exposureFixed": None,
        "exposureApplyPhysicalCameraExposure": None,
        "found": {},
    }
    try:
        actors = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor)
    except Exception as exc:
        log("列 actor 失败：%s" % exc)
        return out
    by_label = {}
    for actor in actors:
        label = _actor_label(actor)
        if label in ("RULER_sun_001", "RULER_skylight_001", "RULER_postprocess_001", "RULER_playerstart_001"):
            by_label[label] = actor
            out["found"][label] = True
    sun = by_label.get("RULER_sun_001")
    if sun is not None:
        try:
            rot = sun.get_actor_rotation()
            out["sunAzimuthDeg"] = round((float(rot.yaw) - 180.0) % 360.0, 2)
            out["sunElevationDeg"] = round(-float(rot.pitch), 2)
        except Exception as exc:
            log("回读太阳旋转失败：%s" % exc)
        try:
            comp = sun.get_component_by_class(unreal.DirectionalLightComponent)
            if comp is not None:
                out["sunIntensity"] = round(float(comp.get_editor_property("intensity")), 4)
        except Exception as exc:
            log("回读太阳强度失败：%s" % exc)
    sky = by_label.get("RULER_skylight_001")
    if sky is not None:
        try:
            comp = sky.get_component_by_class(unreal.SkyLightComponent)
            if comp is not None:
                out["skyIntensity"] = round(float(comp.get_editor_property("intensity")), 4)
                out["skyColor"] = _color_rgb(comp.get_editor_property("light_color"))
                out["skyRealTimeCapture"] = bool(comp.get_editor_property("real_time_capture"))
        except Exception as exc:
            log("回读天光失败：%s" % exc)
        try:
            comp = sky.get_component_by_class(unreal.SkyLightComponent)
            if comp is not None:
                out["skyLowerHemisphereIsBlack"] = bool(
                    comp.get_editor_property("lower_hemisphere_is_black"))
        except Exception as exc:
            log("回读天光下半球纯色开关失败：%s" % exc)
        try:
            comp = sky.get_component_by_class(unreal.SkyLightComponent)
            if comp is not None:
                out["skyLowerHemisphereColor"] = _linear_rgb(
                    comp.get_editor_property("lower_hemisphere_color"))
        except Exception as exc:
            log("回读天光下半球底色失败：%s" % exc)
    pp = by_label.get("RULER_postprocess_001")
    if pp is not None:
        settings = None
        try:
            settings = pp.get_editor_property("settings")
        except Exception as exc:
            log("回读后处理失败：%s" % exc)
        if settings is not None:
            try:
                out["exposureBias"] = round(float(settings.get_editor_property("auto_exposure_bias")), 4)
            except Exception as exc:
                log("回读曝光偏置失败：%s" % exc)
            try:
                method = _exposure_method_name(settings.get_editor_property("auto_exposure_method"))
                out["exposureMethod"] = method
                out["exposureFixed"] = method == FIXED_EXPOSURE_METHOD
            except Exception as exc:
                log("回读曝光方式失败：%s" % exc)
            try:
                out["exposureApplyPhysicalCameraExposure"] = bool(
                    settings.get_editor_property("auto_exposure_apply_physical_camera_exposure"))
            except Exception as exc:
                log("回读物理相机曝光开关失败：%s" % exc)
    return out


def _matches(readback, params):
    if not isinstance(params, dict):
        return False
    az = readback.get("sunAzimuthDeg")
    el = readback.get("sunElevationDeg")
    sky = readback.get("skyIntensity")
    bias = readback.get("exposureBias")
    color = readback.get("skyColor")
    if az is None or el is None or sky is None or bias is None or not color:
        return False
    delta_az = abs(((float(az) - float(params["sunAzimuthDeg"]) + 180.0) % 360.0) - 180.0)
    expected_sky = max(float(params["skyIntensity"]), float(params["ambientFloor"]))
    expected_floor = max(0.0, float(params.get("floorLight", 0.0) or 0.0))
    factor = _floor_light_factor(readback.get("skyLowerHemisphereColor"), params["skyColor"])
    return (
        delta_az <= TOL_DEG
        and abs(float(el) - float(params["sunElevationDeg"])) <= TOL_DEG
        and abs(float(sky) - expected_sky) <= TOL_SKY
        and abs(float(bias) - float(params["exposureBias"])) <= TOL_BIAS
        and all(abs(float(a) - float(b)) <= TOL_COLOR for a, b in zip(color, params["skyColor"]))
        and factor is not None
        and abs(factor - expected_floor) <= TOL_FLOOR
        and readback.get("exposureMethod") == FIXED_EXPOSURE_METHOD
        and readback.get("exposureApplyPhysicalCameraExposure") is False
    )


def resolve_preset(readback, verified):
    """优先用 LW_RULER_SUNLIGHT；未设时用实际回读去匹配 自然光.json 的 day / night。"""
    requested = _env("LW_RULER_SUNLIGHT").lower()
    if requested:
        if requested not in ("day", "night"):
            return None, "LW_RULER_SUNLIGHT=%r 未识别（应为 day / night）" % requested
        params = verified.get(requested)
        if not isinstance(params, dict):
            return None, "自然光.json 缺少 %s 这一套参数，无法核对截图预设" % requested
        if not _matches(readback, params):
            return None, "关卡实际自然光回读与指定预设 %s 不一致：readback=%r expected=%r" % (
                requested, readback, params)
        return requested, ""
    matches = []
    for preset in ("day", "night"):
        params = verified.get(preset)
        if isinstance(params, dict) and _matches(readback, params):
            matches.append(preset)
    if len(matches) == 1:
        return matches[0], ""
    if not matches:
        return None, "关卡实际自然光回读匹配不上 自然光.json 的 day / night，且未设 LW_RULER_SUNLIGHT：%r" % (readback,)
    return None, "关卡实际自然光回读同时匹配 day / night，请设 LW_RULER_SUNLIGHT 明确指定"


def _write_json(path, payload):
    try:
        directory = os.path.dirname(path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        return True
    except Exception as exc:
        log_error("写元数据失败 %s：%s" % (path, exc))
        return False


def _now_iso():
    return datetime.now().astimezone().isoformat(timespec="seconds")


class ShotRunner(object):
    def __init__(self):
        self.project = project_dir()
        self.map_path = level_path()
        self.out_dir = shots_dir()
        self.requested_preset = _env("LW_RULER_SUNLIGHT").lower()
        self.phase = "wait_world"
        self.start_t = time.time()
        self.phase_t = self.start_t
        self.world = None
        self.pc = None
        self.pawn = None
        self.eye_height = 0.0
        self.original_pawn = None
        self.original_rotation = None
        self.preset = None
        self.readback = {}
        self.meta_path = None
        self.meta = None
        self.index = 0
        self.shots = []
        self.error = ""
        self.shot_path = ""
        self.shot_requested_t = 0.0
        self.last_size = -1
        self.last_change_t = 0.0
        self.view_point = None
        self.fov = None
        self.done = False

    def _write_meta(self, status):
        if not self.meta_path:
            return
        if self.meta is None:
            return
        self.meta["status"] = status
        self.meta["error"] = self.error
        self.meta["updatedAt"] = _now_iso()
        self.meta["shots"] = self.shots
        self.meta["readback"] = self.readback
        _write_json(self.meta_path, self.meta)

    def fail(self, message):
        self.error = str(message)
        log_error(self.error)
        self._write_meta("failed")
        self._teardown_and_quit()

    def _teardown_and_quit(self, restore=False):
        if restore and self.pawn is not None and self.original_pawn is not None:
            try:
                self.pawn.set_actor_location_and_rotation(
                    unreal.Vector(*self.original_pawn), unreal.Rotator(
                        pitch=float(self.original_rotation[0]),
                        yaw=float(self.original_rotation[1]),
                        roll=float(self.original_rotation[2])), False, True)
            except Exception:
                pass
        try:
            unreal.SystemLibrary.execute_console_command(None, "quit")
        except Exception as exc:
            log_error("quit 失败：%s" % exc)
        self.phase = "done"
        self.done = True

    def _setup(self):
        os.makedirs(self.out_dir, exist_ok=True)
        self.world = _find_world(self.map_path)
        if self.world is None:
            return False
        self.pc = unreal.GameplayStatics.get_player_controller(self.world, 0)
        self.pawn = unreal.GameplayStatics.get_player_pawn(self.world, 0)
        if self.pc is None or self.pawn is None:
            self.world = None
            self.pc = None
            self.pawn = None
            return False
        try:
            self.eye_height = float(self.pawn.get_editor_property("base_eye_height"))
        except Exception:
            self.eye_height = 0.0
        try:
            loc = self.pawn.get_actor_location()
            rot = self.pawn.get_actor_rotation()
            self.original_pawn = (float(loc.x), float(loc.y), float(loc.z))
            self.original_rotation = (float(rot.pitch), float(rot.yaw), float(rot.roll))
        except Exception:
            self.original_pawn = None
        self.readback = read_readback(self.world)
        verified = _load_verified(self.project)
        preset, error = resolve_preset(self.readback, verified)
        if error:
            self.fail(error)
            return False
        self.preset = preset
        for label in ("RULER_sun_001", "RULER_skylight_001", "RULER_postprocess_001"):
            if not self.readback.get("found", {}).get(label):
                self.fail("关卡里找不到自然光 actor %s（标尺关没有按自然光生成？）" % label)
                return False
        if self.readback.get("skyRealTimeCapture") is not True:
            self.fail("天光 real_time_capture 不是 True（天光会被遮蔽，不能作为验收截图）")
            return False
        if self.readback.get("exposureMethod") != FIXED_EXPOSURE_METHOD:
            self.fail("曝光方式不是固定曝光 %s（实际 %s）：自动曝光会把自然光参数差异抹平，不能作为验收截图"
                      % (FIXED_EXPOSURE_METHOD, self.readback.get("exposureMethod")))
            return False
        if self.readback.get("exposureApplyPhysicalCameraExposure") is True:
            self.fail("物理相机曝光没关（auto_exposure_apply_physical_camera_exposure=true），不能作为验收截图")
            return False
        self.meta_path = os.path.join(self.out_dir, "capture-%s.json" % self.preset)
        self.meta = {
            "schema": SCHEMA,
            "status": "running",
            "preset": self.preset,
            "requestedPreset": self.requested_preset or None,
            "mapPath": self.map_path,
            "projectDir": self.project,
            "outputDir": self.out_dir,
            "capturedAt": _now_iso(),
            "resolution": [RES_X, RES_Y],
            "method": "UnrealEditor-Cmd.exe -game -RenderOffScreen + 世界上下文 HighResShot；PlayerController/DefaultPawn 玩家视角",
            "cameraHeightsCm": {"standing": 165.0, "indoor": 160.0, "crouch": 90.0},
            "fov": None,
            "pawnEyeHeightCm": self.eye_height,
            "readback": self.readback,
            "shots": [],
        }
        self._write_meta("running")
        log("world=%s preset=%s pc=%s pawn=%s eye=%.1f" % (
            self.map_path, self.preset, self.pc.get_name(), self.pawn.get_name(), self.eye_height))
        try:
            if self.pc.get_view_target() != self.pawn:
                self.pc.set_view_target_with_blend(self.pawn, 0.0)
        except Exception as exc:
            log("设 view target 警告：%s" % exc)
        try:
            self.fov = float(self.pc.player_camera_manager.get_fov())
            self.meta["fov"] = self.fov
        except Exception:
            self.fov = None
        return True

    def _place(self, spec):
        cam = spec["cameraCm"]
        target = spec["targetCm"]
        dx = float(target[0]) - float(cam[0])
        dy = float(target[1]) - float(cam[1])
        dz = float(target[2]) - float(cam[2])
        yaw = math.degrees(math.atan2(dy, dx))
        pitch = math.degrees(math.atan2(dz, math.hypot(dx, dy)))
        loc = unreal.Vector(float(cam[0]), float(cam[1]), float(cam[2]) - self.eye_height)
        rot = unreal.Rotator(pitch=float(pitch), yaw=float(yaw), roll=0.0)
        self.pawn.set_actor_location_and_rotation(loc, rot, False, True)
        self.pc.set_control_rotation(rot)
        self.view_point = None
        return {"cameraCm": list(cam), "targetCm": list(target), "pitch": round(pitch, 3), "yaw": round(yaw, 3)}

    def tick(self):
        if self.done or self.phase == "done":
            return
        now = time.time()
        if now - self.start_t > GLOBAL_TIMEOUT_SECONDS:
            self.fail("全局超时（%.0f 秒）" % GLOBAL_TIMEOUT_SECONDS)
            return
        try:
            if self.phase == "wait_world":
                if self._setup():
                    self.phase = "place"
                    self.phase_t = now
                elif self.error:
                    return
                elif now - self.start_t > 25.0:
                    self.fail("等不到游戏世界 / 玩家控制器 / Pawn（地图 %s）" % self.map_path)
                return
            if self.phase == "place":
                if self.index >= len(SHOT_SPECS):
                    self._finish()
                    return
                spec = SHOT_SPECS[self.index]
                self.current_placement = self._place(spec)
                self.phase = "settle"
                self.phase_t = now
                return
            if self.phase == "settle":
                try:
                    self.view_point = self.pc.get_player_view_point()
                except Exception:
                    pass
                if now - self.phase_t < SETTLE_SECONDS:
                    return
                spec = SHOT_SPECS[self.index]
                path = os.path.join(self.out_dir, "%s-%s.png" % (self.preset, spec["point"]))
                try:
                    if os.path.exists(path):
                        os.remove(path)
                except Exception as exc:
                    log("清旧截图失败（继续尝试覆盖）：%s" % exc)
                self.shot_path = path
                self.last_size = -1
                self.last_change_t = now
                self.shot_requested_t = now
                try:
                    cmd = "HighResShot %dx%d filename=%s" % (RES_X, RES_Y, path)
                    log("request %s" % cmd)
                    unreal.SystemLibrary.execute_console_command(self.world, cmd)
                except Exception as exc:
                    self.fail("调用 HighResShot 失败：%s" % exc)
                    return
                self.phase = "wait_file"
                self.phase_t = now
                return
            if self.phase == "wait_file":
                path = self.shot_path
                if os.path.isfile(path):
                    size = os.path.getsize(path)
                    if size != self.last_size:
                        self.last_size = size
                        self.last_change_t = now
                    if size > 1000 and now - self.last_change_t >= 0.25:
                        self._record_shot(path, size, now)
                        self.index += 1
                        self.phase = "place"
                        self.phase_t = now
                        return
                if now - self.shot_requested_t > SHOT_TIMEOUT_SECONDS:
                    self.fail("截图超时未落盘：%s" % path)
                return
        except Exception:
            self.fail("tick 异常：%s" % traceback.format_exc())

    def _record_shot(self, path, size, now):
        spec = SHOT_SPECS[self.index]
        placement = dict(self.current_placement or {})
        vp = None
        if self.view_point is not None:
            try:
                vp = {
                    "locationCm": [round(float(self.view_point[0].x), 2), round(float(self.view_point[0].y), 2),
                                   round(float(self.view_point[0].z), 2)],
                    "rotation": [round(float(self.view_point[1].pitch), 2), round(float(self.view_point[1].yaw), 2),
                                 round(float(self.view_point[1].roll), 2)],
                }
            except Exception:
                vp = None
        shot = {
            "point": spec["point"],
            "label": spec["label"],
            "file": os.path.basename(path),
            "relativePath": "%s/%s" % (DEFAULT_OUT_REL, os.path.basename(path)),
            "path": path,
            "bytes": int(size),
            "note": spec["note"],
            "placement": placement,
            "viewPoint": vp,
            "fov": self.fov,
            "elapsedSec": round(now - self.shot_requested_t, 2),
            "capturedAt": _now_iso(),
        }
        self.shots.append(shot)
        log("shot ok %s (%d bytes, %.2fs)" % (shot["file"], size, shot["elapsedSec"]))

    def _finish(self):
        self.meta["shots"] = self.shots
        self.meta["finishedAt"] = _now_iso()
        self._write_meta("ok")
        log("done %s: %d shots -> %s" % (self.preset, len(self.shots), self.out_dir))
        self._teardown_and_quit(restore=True)


_RUNNER = ShotRunner()


def _tick(_delta_seconds):
    try:
        _RUNNER.tick()
    except Exception:
        try:
            _RUNNER.fail("回调异常：%s" % traceback.format_exc())
        except Exception:
            pass


try:
    unreal.register_slate_post_tick_callback(_tick)
    log("registered; project=%s map=%s out=%s preset_env=%r" % (
        project_dir(), level_path(), shots_dir(), _env("LW_RULER_SUNLIGHT")))
except Exception:
    log_error("注册 tick 回调失败：%s" % traceback.format_exc())

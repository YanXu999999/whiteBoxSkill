# -*- coding: utf-8 -*-
"""在 Unreal Editor 内运行：把目标关卡备份一份，再交给生成脚本。

为什么单独一步：改白盒前必须备份关卡（硬规则 6）。备份失败就不许开始生成，
否则手调过的内容会被覆盖且找不回来。

运行方式：
1. 编辑器菜单 Tools → Execute Python Script…，选择本文件。
2. 命令行：UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript -script="<本文件>"

输出：
- 资产：`<backupRoot>/<关卡资产名>_<时间戳>`（默认 `/Game/Whitebox/_Backup`）
- 记录：`<工程>/BuildWhiteboxTool/backup/_备份记录.json`（追加一行）
"""

import json
import os
import time
import traceback

import unreal  # type: ignore  # 仅存在于 UE 内

LOG_PREFIX = "[LW-BACKUP] "
DEFAULT_CONFIG = {
    "levelPath": "/Game/Whitebox/L_WB_L01",
    "backupRoot": "/Game/Whitebox/_Backup",
    "levelJson": "BuildWhiteboxTool/L01_Level.json",
}


def log(message):
    unreal.log(LOG_PREFIX + message)


def warn(message):
    unreal.log_warning(LOG_PREFIX + message)


def error(message):
    unreal.log_error(LOG_PREFIX + message)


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
        raise RuntimeError("找不到配置：%s" % path)
    with open(path, "r", encoding="utf-8-sig") as handle:
        config = json.load(handle)
    merged = json.loads(json.dumps(DEFAULT_CONFIG))
    merged.update(config or {})
    return merged


def asset_name(level_path):
    return str(level_path or "").rstrip("/").rsplit("/", 1)[-1]


def backup_asset_path(level_path, backup_root, stamp):
    """备份资产路径：`<backupRoot>/<关卡名>_<时间戳>`。"""
    root = str(backup_root or "/Game/Whitebox/_Backup").rstrip("/")
    return "%s/%s_%s" % (root, asset_name(level_path), stamp)


def record_file():
    return project_dir() + "/BuildWhiteboxTool/backup/_备份记录.json"


def append_record(path, entry):
    """追加一行备份记录，读不到旧文件就当空列表。"""
    rows = []
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8-sig") as handle:
                data = json.load(handle)
            if isinstance(data, list):
                rows = data
        except Exception:
            warn("旧备份记录读不动，按空列表重写：%s" % path)
            rows = []
    rows.append(entry)
    folder = os.path.dirname(path)
    if folder and not os.path.exists(folder):
        os.makedirs(folder)
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(rows, handle, ensure_ascii=False, indent=2)
    return path


def main():
    started = time.time()
    stamp = time.strftime("%Y%m%d-%H%M%S")
    try:
        config = load_config()
        level_path = str(config.get("levelPath") or "").rstrip("/")
        if not level_path.startswith("/Game/"):
            raise RuntimeError("levelPath 必须以 /Game/ 开头：%s" % level_path)

        library = unreal.EditorAssetLibrary
        if not library.does_asset_exist(level_path):
            raise RuntimeError("关卡资产不存在：%s（先建关卡或改 config.levelPath）" % level_path)

        root = str(config.get("backupRoot") or DEFAULT_CONFIG["backupRoot"]).rstrip("/")
        if not library.does_directory_exist(root):
            library.make_directory(root)

        target = backup_asset_path(level_path, root, stamp)
        if library.does_asset_exist(target):
            target = "%s_b" % target
        ok = library.duplicate_asset(level_path, target)
        if not ok:
            raise RuntimeError("备份失败：%s → %s" % (level_path, target))

        entry = {
            "at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(started)),
            "levelPath": level_path,
            "backupPath": target,
            "levelJson": str(config.get("levelJson") or ""),
            "engine": "unreal",
            "ok": True,
        }
        path = append_record(record_file(), entry)
        log("已备份 %s → %s（记录 %s）" % (level_path, target, path))
    except Exception as exc:
        error(str(exc))
        error(traceback.format_exc())
        raise


if __name__ == "__main__":
    main()

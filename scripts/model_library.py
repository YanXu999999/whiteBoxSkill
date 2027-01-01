# -*- coding: utf-8 -*-
"""模型库路径与校验工具。

只保留现行生成链要用的两件事：内置模型库根目录（model-library/）与文件 SHA-256 校验；
生成器导入内置灯光模型 GLB 时用它定位文件并核对指纹。旧机关模型库的读写、匹配与校验已停用。
"""
from __future__ import annotations

import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILTIN_ROOT = ROOT / "model-library"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()

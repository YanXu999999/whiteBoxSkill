#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""流程图 / 气泡图的 5 份滚动备份。

每关独立：只拍「此刻的流程状态」——level.json 的 flow + bubble，以及流程图 .drawio。
不备份别的图 / 别的关卡；超过 5 份从最旧的删。恢复 = 整份流程状态一起回去
（流程图、气泡图位置 / 大小 / 嵌套 / 通道、流程内容）。恢复前会先把当前状态也存一份。

用法（都给单行 JSON 输出）：
    python flow_backup.py save    <level.json> <flow.drawio> [--reason 说明] [--keep 5]
    python flow_backup.py list    <level.json>
    python flow_backup.py read    <level.json> <backup.json>
    python flow_backup.py restore <level.json> <flow.drawio> <backup.json>

备份在 <level 同目录>/backup/flow/<关卡文件名>_flow-<时间>.json。
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

FORMAT = "lw-flow-backup/1"
KEEP = 5


def _read_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def _write_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def backup_dir(level_path: Any) -> Path:
    return Path(level_path).parent / "backup" / "flow"


def _prefix(level_path: Any) -> str:
    return Path(level_path).stem + "_flow-"


def _now() -> datetime:
    return datetime.now().astimezone()


def _state_payload(level_path: Any, drawio_path: Any, reason: str = "") -> Optional[Dict[str, Any]]:
    lp = Path(level_path)
    if not lp.exists():
        return None
    try:
        level = _read_json(lp)
    except (OSError, json.JSONDecodeError):
        return None
    drawio = Path(drawio_path) if drawio_path else None
    try:
        drawio_text = drawio.read_text(encoding="utf-8") if drawio and drawio.exists() else ""
    except OSError:
        drawio_text = ""
    meta = level.get("meta") or {}
    return {
        "format": FORMAT,
        "at": _now().isoformat(timespec="seconds"),
        "reason": str(reason or ""),
        "levelId": str(meta.get("levelId") or ""),
        "levelVersion": int(meta.get("version") or 0),
        "flow": copy.deepcopy(level.get("flow") if isinstance(level.get("flow"), dict) else {}),
        "bubble": copy.deepcopy(level.get("bubble") if isinstance(level.get("bubble"), dict) else {}),
        "drawio": drawio_text,
    }


def _signature(snap: Dict[str, Any]) -> str:
    body = json.dumps(
        {"flow": snap.get("flow") or {}, "bubble": snap.get("bubble") or {}, "drawio": snap.get("drawio") or ""},
        ensure_ascii=False, sort_keys=True, separators=(",", ":"),
    )
    return hashlib.sha256(body.encode("utf-8")).hexdigest()


def _snapshot_files(level_path: Any) -> List[Path]:
    d = backup_dir(level_path)
    if not d.is_dir():
        return []
    prefix = _prefix(level_path)
    files = [p for p in d.glob(prefix + "*.json") if p.is_file()]
    files.sort(key=lambda p: (p.stat().st_mtime, p.name))
    return files


def _summary(path: Path, snap: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if snap is None:
        try:
            snap = _read_json(path)
        except (OSError, json.JSONDecodeError):
            snap = {}
    flow = snap.get("flow") or {}
    bubble = snap.get("bubble") or {}
    return {
        "file": str(path),
        "name": path.name,
        "at": str(snap.get("at") or ""),
        "reason": str(snap.get("reason") or ""),
        "version": int(snap.get("levelVersion") or 0),
        "flowNodes": len(flow.get("nodes") or []),
        "flowEdges": len(flow.get("edges") or []),
        "bubbleNodes": len(bubble.get("nodes") or []),
        "bubbleEdges": len(bubble.get("edges") or []),
        "hasDrawio": bool(snap.get("drawio")),
        "size": path.stat().st_size,
        "signature": _signature(snap),
    }


def prune(level_path: Any, keep: int = KEEP) -> List[str]:
    """超过 keep 的删最旧的（按时间 / 文件名升序）；返回删掉的文件名。"""
    keep = max(1, int(keep))
    files = _snapshot_files(level_path)
    removed: List[str] = []
    while len(files) > keep:
        victim = files.pop(0)
        try:
            victim.unlink()
            removed.append(victim.name)
        except OSError:
            pass
    return removed


def save(level_path: Any, drawio_path: Any, reason: str = "", keep: int = KEEP,
         only_if_changed: bool = True) -> Dict[str, Any]:
    lp = Path(level_path)
    if not lp.exists():
        return {"ok": False, "errors": [f"找不到关卡：{lp}"]}
    snap = _state_payload(lp, drawio_path, reason)
    if snap is None:
        return {"ok": False, "errors": ["读不到关卡数据"]}
    sig = _signature(snap)
    files = _snapshot_files(lp)
    if only_if_changed and files:
        try:
            last = _summary(files[-1])
            if last.get("signature") == sig:
                return {"ok": True, "skipped": True, "reason": "unchanged", "count": len(files), "file": ""}
        except OSError:
            pass
    d = backup_dir(lp)
    d.mkdir(parents=True, exist_ok=True)
    stamp = _now().strftime("%Y%m%d-%H%M%S-%f")[:-3]
    out = d / f"{_prefix(lp)}{stamp}.json"
    n = 1
    while out.exists():
        out = d / f"{_prefix(lp)}{stamp}-{n}.json"
        n += 1
    _write_json(out, snap)
    removed = prune(lp, keep)
    return {"ok": True, "file": str(out), "name": out.name, "count": len(_snapshot_files(lp)),
            "removed": removed, "summary": _summary(out, snap)}


def list_backups(level_path: Any) -> Dict[str, Any]:
    files = _snapshot_files(level_path)
    items = [_summary(p) for p in reversed(files)]
    return {"ok": True, "backups": items, "count": len(items)}


def read_backup(level_path: Any, file_path: Any) -> Dict[str, Any]:
    p = Path(file_path)
    if not p.exists():
        return {"ok": False, "errors": [f"备份不存在：{p}"]}
    try:
        snap = _read_json(p)
    except (OSError, json.JSONDecodeError) as exc:
        return {"ok": False, "errors": [str(exc)]}
    if snap.get("format") != FORMAT:
        return {"ok": False, "errors": ["不是流程备份文件"]}
    flow = snap.get("flow") or {}
    bubble = snap.get("bubble") or {}
    labels = [str(n.get("label") or n.get("id") or "") for n in (flow.get("nodes") or []) if isinstance(n, dict)]
    bub = [str(n.get("label") or n.get("id") or "") for n in (bubble.get("nodes") or []) if isinstance(n, dict)]
    return {
        "ok": True,
        "at": snap.get("at") or "",
        "reason": snap.get("reason") or "",
        "version": snap.get("levelVersion") or 0,
        "flowLayout": flow.get("layout") or "",
        "labels": labels,
        "bubbleLabels": bub[:30],
        "flowNodes": len(flow.get("nodes") or []),
        "flowEdges": len(flow.get("edges") or []),
        "bubbleNodes": len(bubble.get("nodes") or []),
        "bubbleEdges": len(bubble.get("edges") or []),
        "hasDrawio": bool(snap.get("drawio")),
        "file": str(p),
    }


def _stamp_drawio_version(text: str, version: int) -> str:
    if not text:
        return text
    if re.search(r'data-lw-version="[^"]*"', text):
        return re.sub(r'data-lw-version="[^"]*"', f'data-lw-version="{version}"', text, count=1)
    return text.replace("<mxfile", f'<mxfile data-lw-version="{version}"', 1)


def restore(level_path: Any, drawio_path: Any, backup_file: Any) -> Dict[str, Any]:
    lp = Path(level_path)
    bp = Path(backup_file)
    rp = Path(drawio_path)
    if not lp.exists():
        return {"ok": False, "errors": [f"找不到关卡：{lp}"]}
    if not bp.exists():
        return {"ok": False, "errors": [f"备份不存在：{bp}"]}
    try:
        snap = _read_json(bp)
    except (OSError, json.JSONDecodeError) as exc:
        return {"ok": False, "errors": [str(exc)]}
    if snap.get("format") != FORMAT:
        return {"ok": False, "errors": ["不是流程备份文件"]}
    before = save(lp, rp, "恢复前", keep=KEEP, only_if_changed=False)
    level = _read_json(lp)
    meta = level.get("meta") or {}
    meta["version"] = int(meta.get("version") or 0) + 1
    meta["updatedAt"] = _now().isoformat(timespec="seconds")
    level["meta"] = meta
    level["flow"] = copy.deepcopy(snap.get("flow") if isinstance(snap.get("flow"), dict) else {})
    level["bubble"] = copy.deepcopy(snap.get("bubble") if isinstance(snap.get("bubble"), dict) else {})
    _write_json(lp, level)
    text = _stamp_drawio_version(str(snap.get("drawio") or ""), meta["version"])
    if text:
        rp.parent.mkdir(parents=True, exist_ok=True)
        tmp = rp.with_suffix(rp.suffix + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(rp)
    return {
        "ok": True,
        "version": meta["version"],
        "restoredFrom": bp.name,
        "backupBefore": before.get("file") if before.get("ok") else "",
        "count": len(_snapshot_files(lp)),
    }


def main(argv: Optional[List[str]] = None) -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    parser = argparse.ArgumentParser(description="流程图 / 气泡图滚动备份（每关最多 5 份）")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_save = sub.add_parser("save")
    p_save.add_argument("level")
    p_save.add_argument("drawio")
    p_save.add_argument("--reason", default="")
    p_save.add_argument("--keep", type=int, default=KEEP)
    p_save.add_argument("--force", action="store_true")
    p_list = sub.add_parser("list")
    p_list.add_argument("level")
    p_read = sub.add_parser("read")
    p_read.add_argument("level")
    p_read.add_argument("file")
    p_restore = sub.add_parser("restore")
    p_restore.add_argument("level")
    p_restore.add_argument("drawio")
    p_restore.add_argument("file")
    args = parser.parse_args(argv)
    try:
        if args.cmd == "save":
            res = save(args.level, args.drawio, args.reason, args.keep, not args.force)
        elif args.cmd == "list":
            res = list_backups(args.level)
        elif args.cmd == "read":
            res = read_backup(args.level, args.file)
        else:
            res = restore(args.level, args.drawio, args.file)
    except Exception as exc:  # noqa: BLE001
        res = {"ok": False, "errors": [str(exc)]}
    print(json.dumps(res, ensure_ascii=False))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""原型工坊的数据工具（母版原型库 + 当前工程副本）。

原型库只放原型：角色能力 / 基础机关 / 玩法机关。它不是某个关卡的机关标记系统；
不新增或恢复 level.json 的 marker.kind。关卡侧的“需要什么、摆在哪”由工作台读写
level.json 的可选顶层 prototypes，并由本工具做引用检查。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

LIBRARY_SCHEMA = "level-whitebox-prototype-library/1"
PROJECT_SCHEMA = "level-whitebox-project-prototypes/1"
CATALOG_NAME = "原型清单.json"
PROJECT_LIB_DIR = Path("BuildWhiteboxTool") / "原型库"
KINDS = {"ability": "角色能力", "basic": "基础机关", "gameplay": "玩法机关"}
STATUS_LABELS = {
    "draft": "方案中",
    "in_progress": "制作中",
    "candidate": "待你验收",
    "approved": "已入册·可复用",
    "rework": "退回修改",
    "preserved": "本工程改版留档",
}
CORE_FIELDS = (
    "name", "kind", "note", "doc", "testLevel", "dependencies",
    "params", "measurements", "parts", "model",
    "actorClass", "states", "defaultState", "paramSpecs",
)


class ProtoError(Exception):
    pass


def _now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def sha256_text(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def catalog_path(library_dir):
    return Path(library_dir) / CATALOG_NAME


def project_data_path(project_dir):
    return Path(project_dir) / PROJECT_LIB_DIR / "工程原型.json"


def project_copy_dir(project_dir, copy_id):
    return Path(project_dir) / PROJECT_LIB_DIR / "工程副本" / str(copy_id)


def _safe_rel(root, rel):
    """库内相对路径：不能逃出库根，不能是绝对路径。"""
    if not isinstance(rel, str) or not rel.strip():
        return None
    root = Path(root).resolve()
    p = (root / rel).resolve()
    try:
        p.relative_to(root)
    except ValueError:
        return None
    return p


def init_library(library_dir, allow_create=False):
    """初始化空母版原型库。已有库直接复用；创建新库必须显式 allow_create。"""
    file = catalog_path(library_dir)
    if file.exists():
        return load_library(library_dir)
    if not allow_create:
        raise ProtoError("母版原型库还不存在。必须先征得用户同意，再带 --confirm-create 创建。")
    data = {"schema": LIBRARY_SCHEMA, "updatedAt": _now(), "entries": []}
    write_json(file, data)
    return data


def load_library(library_dir):
    file = catalog_path(library_dir)
    if not file.exists():
        raise ProtoError(f"找不到母版原型清单：{file}")
    data = read_json(file)
    if not isinstance(data, dict) or data.get("schema") != LIBRARY_SCHEMA:
        raise ProtoError("不是有效的母版原型清单（schema 不符）")
    if not isinstance(data.get("entries"), list):
        data["entries"] = []
    return data


def save_library(library_dir, data):
    data["schema"] = LIBRARY_SCHEMA
    data["updatedAt"] = _now()
    write_json(catalog_path(library_dir), data)


def _entry_id(entry):
    return f'{entry.get("id")}@v{entry.get("version")}'


def find_entry(data, proto_id, version=None):
    rows = [e for e in data.get("entries", []) if e.get("id") == proto_id]
    if version is not None:
        rows = [e for e in rows if int(e.get("version") or 0) == int(version)]
    if not rows:
        raise ProtoError(f"原型清单里找不到 {proto_id}" + (f" 第 {version} 版" if version is not None else ""))
    if version is None:
        rows.sort(key=lambda e: int(e.get("version") or 0), reverse=True)
    return rows[0]


def core_fields(entry):
    return {k: entry.get(k) for k in CORE_FIELDS}


def _normalise_list(value):
    if value is None:
        return []
    if isinstance(value, list):
        return value
    raise ProtoError("字段应为列表")


def register_entry(library_dir, *, proto_id, kind, name, version=1, test_level="",
                   note="", doc="", dependencies=None, params=None,
                   measurements=None, parts=None, model=None, status="draft",
                   step=1, source=None, allow_create=False,
                   actor_class="", states=None, default_state="", param_specs=None):
    data = init_library(library_dir, allow_create=allow_create) if not catalog_path(library_dir).exists() else load_library(library_dir)
    if not proto_id or not name:
        raise ProtoError("编号和名称必填")
    if kind not in KINDS:
        raise ProtoError("类别只能是 ability / basic / gameplay")
    if status not in ("draft", "in_progress"):
        raise ProtoError("登记只创建草稿或制作中项；待验收要走 submit")
    if any(e.get("id") == proto_id and int(e.get("version") or 0) == int(version) for e in data["entries"]):
        raise ProtoError(f"{proto_id} 第 {version} 版已经在清单里")
    entry = {
        "id": proto_id, "version": int(version), "name": name, "kind": kind,
        "status": status, "step": int(step), "note": note,
        "doc": doc, "testLevel": test_level,
        "dependencies": _normalise_list(dependencies),
        "params": _normalise_list(params), "measurements": _normalise_list(measurements),
        "parts": _normalise_list(parts),
        "model": model if isinstance(model, dict) else {},
        "actorClass": str(actor_class or ""),
        "states": _normalise_list(states),
        "defaultState": str(default_state or ""),
        "paramSpecs": _normalise_list(param_specs),
        "history": [{"at": _now(), "action": "register", "by": "agent", "note": "登记，未入册"}],
        "createdAt": _now(), "updatedAt": _now(),
    }
    if source:
        entry["source"] = source
    data["entries"].append(entry)
    save_library(library_dir, data)
    return entry


def submit_entry(library_dir, proto_id, version, *, note=""):
    """自检完成，交给你验收：只把 draft / in_progress 改为 candidate。"""
    data = load_library(library_dir)
    entry = find_entry(data, proto_id, version)
    if entry.get("status") not in ("draft", "in_progress"):
        raise ProtoError("只有草稿或制作中的原型能提交验收")
    entry["status"] = "candidate"
    entry["step"] = 5
    entry["updatedAt"] = _now()
    entry.setdefault("history", []).append({"at": _now(), "action": "submit", "by": "agent", "note": note})
    save_library(library_dir, data)
    return entry


def update_entry(library_dir, proto_id, version, patch):
    """制作中的草稿可补齐字段；待验收 / 已入册不可被默默改写。"""
    data = load_library(library_dir)
    entry = find_entry(data, proto_id, version)
    if entry.get("status") not in ("draft", "in_progress", "rework"):
        raise ProtoError("待验收或已入册的原型不能原地改；先退回，或开下一版草稿重走六步")
    if not isinstance(patch, dict):
        raise ProtoError("更新内容应为对象")
    for key in ("name", "note", "doc", "testLevel"):
        if key in patch:
            entry[key] = str(patch.get(key) or "")
    if not str(entry.get("name") or "").strip():
        raise ProtoError("名称不能为空")
    if "kind" in patch:
        if patch["kind"] not in KINDS:
            raise ProtoError("类别只能是 ability / basic / gameplay")
        entry["kind"] = patch["kind"]
    for key in ("dependencies", "params", "measurements", "parts"):
        if key in patch:
            entry[key] = _normalise_list(patch.get(key))
    if "model" in patch:
        entry["model"] = patch["model"] if isinstance(patch.get("model"), dict) else {}
    if "actorClass" in patch:
        entry["actorClass"] = str(patch.get("actorClass") or "")
    if "defaultState" in patch:
        entry["defaultState"] = str(patch.get("defaultState") or "")
    for key in ("states", "paramSpecs"):
        if key in patch:
            entry[key] = _normalise_list(patch.get(key))
    if "status" in patch:
        if patch["status"] not in ("draft", "in_progress"):
            raise ProtoError("编辑只支持 draft / in_progress；待验收请用 submit")
        entry["status"] = patch["status"]
        entry["step"] = 3 if patch["status"] == "in_progress" else 2
    entry["updatedAt"] = _now()
    entry.setdefault("history", []).append({"at": _now(), "action": "update", "by": "agent"})
    save_library(library_dir, data)
    return entry


def approval_problems(library_dir, entry):
    """入册前硬检查：让“看得到、能量、有说明”成为可验证的数据条件。"""
    problems = []
    root = Path(library_dir)
    if not str(entry.get("testLevel") or "").strip():
        problems.append("缺专用测试关卡")
    if not str(entry.get("doc") or "").strip() or _safe_rel(root, entry.get("doc")) is None:
        problems.append("缺说明文档")
    elif not _safe_rel(root, entry.get("doc")).is_file():
        problems.append("说明文档文件不存在")
    model = entry.get("model") if isinstance(entry.get("model"), dict) else {}
    glb = _safe_rel(root, model.get("glb"))
    if glb is None or not glb.is_file():
        problems.append("缺可查看的三维模型文件")
    if not isinstance(entry.get("measurements"), list) or not entry.get("measurements"):
        problems.append("缺实测值")
    if entry.get("kind") == "gameplay" and not entry.get("parts"):
        problems.append("玩法机关必须按玩法拆出至少一个部件")
    if entry.get("kind") in ("basic", "gameplay"):
        if not str(entry.get("actorClass") or "").strip():
            problems.append("机关原型必须登记会跑的机关在引擎里的类（actorClass）")
        # 初始状态与可调参数：可以有 0 个，但给了就必须说清楚
        for i, st in enumerate(entry.get("states") or []):
            if not isinstance(st, dict) or not str(st.get("value") or "").strip():
                problems.append(f"第 {i + 1} 个可选初始状态缺 value")
        for i, spec in enumerate(entry.get("paramSpecs") or []):
            if not isinstance(spec, dict) or not str(spec.get("key") or "").strip():
                problems.append(f"第 {i + 1} 个可调参数缺 key")
                continue
            if spec.get("min") is not None and spec.get("max") is not None:
                try:
                    if float(spec.get("min")) > float(spec.get("max")):
                        problems.append(f"可调参数 {spec.get('key')} 的下限大于上限")
                except (TypeError, ValueError):
                    problems.append(f"可调参数 {spec.get('key')} 的上下限要是数字")
        default_state = str(entry.get("defaultState") or "")
        states = [str(st.get("value")) for st in (entry.get("states") or []) if isinstance(st, dict)]
        if states and default_state and default_state not in states:
            problems.append("defaultState 不在 states 里")
        if states and not default_state:
            problems.append("有可选的初始状态就必须给 defaultState")
    return problems


def decide_entry(library_dir, proto_id, version, action, *, reason="", expected_sha=None):
    """入册 / 退回 —— 只能由用户在对话或工作台明确拍板后调用。"""
    file = catalog_path(library_dir)
    data = load_library(library_dir)
    if expected_sha is not None and sha256_text(file.read_text(encoding="utf-8-sig")) != expected_sha:
        raise ProtoError("原型清单已被别人改过，请重新载入后再操作")
    entry = find_entry(data, proto_id, version)
    if entry.get("status") != "candidate":
        raise ProtoError("只有待验收的候选原型才能入册或退回")
    if action == "approve":
        problems = approval_problems(library_dir, entry)
        if problems:
            raise ProtoError("还不能入册：" + "；".join(problems))
        entry["status"] = "approved"
        entry["step"] = 6
        entry["approvedBy"] = "user"
        entry["approvedAt"] = _now()
        entry.pop("reworkReason", None)
        entry.setdefault("history", []).append({"at": _now(), "action": "approved", "by": "user"})
    elif action == "rework":
        entry["status"] = "rework"
        entry["step"] = 2
        entry["reworkReason"] = str(reason or "需要修改").strip()[:500]
        entry["updatedAt"] = _now()
        entry.setdefault("history", []).append({"at": _now(), "action": "rework", "by": "user", "note": entry["reworkReason"]})
    else:
        raise ProtoError("动作只能是 approve 或 rework")
    save_library(library_dir, data)
    return entry


def new_revision(library_dir, proto_id, *, from_version=None):
    """复制出下一版草稿（旧版原样保留）；改版要从登记、方案重走六步。"""
    data = load_library(library_dir)
    rows = [e for e in data.get("entries", []) if e.get("id") == proto_id]
    if not rows:
        raise ProtoError(f"找不到原型 {proto_id}")
    if from_version is not None:
        base = find_entry(data, proto_id, from_version)
    else:
        rows.sort(key=lambda e: int(e.get("version") or 0), reverse=True)
        base = rows[0]
    next_v = max(int(e.get("version") or 0) for e in rows) + 1
    entry = json.loads(json.dumps(base, ensure_ascii=False))
    entry.update({
        "version": next_v, "status": "draft", "step": 1,
        "history": [{"at": _now(), "action": "new-revision", "by": "agent",
                     "note": f"基于第 {base.get('version')} 版；改版须从登记、方案重走六步"}],
        "createdAt": _now(), "updatedAt": _now(),
    })
    entry.pop("approvedBy", None)
    entry.pop("approvedAt", None)
    entry.pop("reworkReason", None)
    entry["source"] = {"id": proto_id, "version": base.get("version")}
    data["entries"].append(entry)
    save_library(library_dir, data)
    return entry


def _default_project(project_dir):
    return {"schema": PROJECT_SCHEMA, "copies": []}


def load_project(project_dir):
    file = project_data_path(project_dir)
    if not file.exists():
        return _default_project(project_dir)
    data = read_json(file)
    if not isinstance(data, dict) or data.get("schema") != PROJECT_SCHEMA:
        raise ProtoError("不是有效的工程原型副本数据")
    if not isinstance(data.get("copies"), list):
        data["copies"] = []
    return data


def save_project(project_dir, data):
    data["schema"] = PROJECT_SCHEMA
    write_json(project_data_path(project_dir), data)


def _copy_into_project(library_dir, project_dir, entry, copy_id):
    root = Path(library_dir)
    target = project_copy_dir(project_dir, copy_id)
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True, exist_ok=True)
    local = core_fields(entry)
    model = entry.get("model") if isinstance(entry.get("model"), dict) else {}
    for field in ("glb", "top", "thumb"):
        rel = model.get(field)
        if isinstance(rel, str) and rel:
            src = _safe_rel(root, rel)
            if src is not None and src.is_file():
                dst = target / src.name
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
                model[field] = src.name
    doc = entry.get("doc")
    if isinstance(doc, str) and doc:
        src = _safe_rel(root, doc)
        if src is not None and src.is_file():
            shutil.copy2(src, target / "说明.md")
            local["doc"] = "说明.md"
    local["model"] = model
    glb = target / (model.get("glb") or "")
    sha = sha256_file(glb) if model.get("glb") and glb.is_file() else ""
    return local, sha


def import_copy(library_dir, project_dir, proto_id, version=None, *, copy_id=None):
    data = load_library(library_dir)
    entry = find_entry(data, proto_id, version)
    if entry.get("status") != "approved":
        raise ProtoError("只有用户通过并入册的原型才能领取到工程")
    pdata = load_project(project_dir)
    existing_ids = {c.get("id") for c in pdata["copies"]}
    if not copy_id:
        n = 1
        while f"PC{n:03d}" in existing_ids:
            n += 1
        copy_id = f"PC{n:03d}"
    if copy_id in existing_ids:
        raise ProtoError(f"副本编号已存在：{copy_id}")
    local, sha = _copy_into_project(library_dir, project_dir, entry, copy_id)
    copy = {
        "id": copy_id,
        "name": local.get("name") or entry.get("name") or copy_id,
        "kind": local.get("kind") or entry.get("kind"),
        "source": {"id": proto_id, "version": int(entry.get("version") or 1)},
        "baseline": json.loads(json.dumps(local, ensure_ascii=False)),
        "baselineModelSha": sha,
        "local": local,
        "preserved": False,
        "createdAt": _now(),
    }
    pdata["copies"].append(copy)
    save_project(project_dir, pdata)
    return copy


# ---------- 内置机关（2026-12-31）：新建关卡时自动带上，不依赖外部母版原型库 ----------
# 数据在 skill 仓库里：<仓库>/builtin-prototypes/原型清单.json（结构同母版清单，只含已入册的内置机关）。
# 副本沿用普通工程副本的数据结构（core_fields + model.glb + 说明.md），只是编号固定用 BI01–BI05，
# 不占「加入本关 / import-copy」用的 PC00x，避免两套编号互相踩。
BUILTIN_LIBRARY_DIRNAME = "builtin-prototypes"
BUILTIN_COPY_PREFIX = "BI"
MECHANISM_KINDS = ("basic", "gameplay")


def builtin_library_dir():
    """仓库里的内置机关原型库目录；找不到返回 None（与母版原型库是否可用无关）。"""
    candidates = []
    env = os.environ.get("LW_BUILTIN_PROTOTYPES")
    if env:
        candidates.append(Path(env))
    here = Path(__file__).resolve()
    if len(here.parents) >= 2:
        candidates.append(here.parents[1] / BUILTIN_LIBRARY_DIRNAME)   # <仓库>/scripts/x.py → <仓库>/builtin-prototypes
    if len(here.parents) >= 3:
        candidates.append(here.parents[2] / BUILTIN_LIBRARY_DIRNAME)   # 打包版 <resources>/runtime/scripts/x.py
    for root in candidates:
        if catalog_path(root).is_file():
            return root
    return None


def load_builtin_library():
    root = builtin_library_dir()
    if root is None:
        return None, {"schema": LIBRARY_SCHEMA, "entries": []}
    return root, load_library(root)


def seed_builtin_copies(project_dir, *, prefix=None):
    """把内置机关领成本工程副本（固定 BI01–BI05，不占 PC00x）。已经有同来源副本就直接沿用。

    返回 [{entryId, version, copyId, name, kind, created}]；重复调用不会重复建副本。
    """
    root, data = load_builtin_library()
    if root is None:
        return []
    prefix = prefix or BUILTIN_COPY_PREFIX
    pdata = load_project(project_dir)
    existing = {c.get("id") for c in pdata["copies"]}
    id_by_source = {}
    for c in pdata["copies"]:
        src_id = (c.get("source") or {}).get("id")
        if src_id and src_id not in id_by_source:
            id_by_source[src_id] = c.get("id")
    out = []
    for entry in data.get("entries", []):
        if entry.get("status") != "approved":
            continue
        proto_id = entry.get("id")
        version = int(entry.get("version") or 1)
        if proto_id in id_by_source:
            out.append({"entryId": proto_id, "version": version, "copyId": id_by_source[proto_id],
                        "name": entry.get("name") or "", "kind": entry.get("kind") or "", "created": False})
            continue
        n = 1
        while f"{prefix}{n:02d}" in existing:
            n += 1
        copy_id = f"{prefix}{n:02d}"
        copy = import_copy(root, project_dir, proto_id, version, copy_id=copy_id)
        existing.add(copy_id)
        id_by_source[proto_id] = copy_id
        out.append({"entryId": proto_id, "version": version, "copyId": copy_id,
                    "name": copy.get("name") or "", "kind": copy.get("kind") or "", "created": True})
    return out


def _empty_mechanism_design():
    """机关设计卡 7 项：内置机关自动登记时留空（待补），仍由用户拍板，不自动替他写。"""
    return {"areaId": "", "purpose": "", "discover": "", "trigger": "",
            "feedback": "", "failure": "", "depends": [], "acceptance": ""}


def _next_need_id(needs):
    used = {str(n.get("id") or "") for n in needs if isinstance(n, dict)}
    n = 1
    while f"PN{n:02d}" in used:
        n += 1
    return f"PN{n:02d}"


def seed_builtin_needs(level_doc, copies):
    """把内置机关登记成本关的机关设计卡并绑上对应副本。已经绑着该副本的卡不重复建。"""
    block = level_doc.get("prototypes")
    if not isinstance(block, dict):
        block = {}
        level_doc["prototypes"] = block
    needs = block.get("needs")
    if not isinstance(needs, list):
        needs = []
        block["needs"] = needs
    if not isinstance(block.get("placements"), list):
        block["placements"] = []
    bound = {}
    for need in needs:
        if isinstance(need, dict) and need.get("copyId"):
            bound.setdefault(str(need.get("copyId")), str(need.get("id") or ""))
    out = []
    for row in copies:
        copy_id = str(row.get("copyId") or "")
        if not copy_id:
            continue
        if copy_id in bound:
            out.append({"needId": bound[copy_id], "copyId": copy_id, "name": row.get("name") or "", "created": False})
            continue
        need_id = _next_need_id(needs)
        need = {"id": need_id, "kind": row.get("kind") or "basic", "name": row.get("name") or copy_id,
                "copyId": copy_id, "note": ""}
        if need["kind"] in MECHANISM_KINDS:
            need["design"] = _empty_mechanism_design()
        needs.append(need)
        bound[copy_id] = need_id
        out.append({"needId": need_id, "copyId": copy_id, "name": need["name"], "created": True})
    return out


def seed_builtin_prototypes(project_dir, level_doc, *, prefix=None):
    """新建关卡时一次性落好内置机关：工程副本（BuildWhiteboxTool/原型库/工程副本/BI0x）+ 本关机关设计卡。

    只写本工程与本关卡，不读写母版原型库：母版路径为空、目录不存在、清单读不到都照常可用。
    重复调用幂等（已有副本 / 已有绑卡的都不重复建）。
    """
    root, _data = load_builtin_library()
    if root is None:
        return {"ok": False, "error": f"仓库里没有内置机关原型库（{BUILTIN_LIBRARY_DIRNAME}/{CATALOG_NAME}）",
                "copies": [], "needs": []}
    copies = seed_builtin_copies(project_dir, prefix=prefix)
    needs = seed_builtin_needs(level_doc, copies)
    return {"ok": True, "library": str(root), "copies": copies, "needs": needs}


def copy_modified(project_dir, copy):
    if copy.get("preserved"):
        return False
    if copy.get("localVariant"):
        return True
    if json.dumps(copy.get("local"), ensure_ascii=False, sort_keys=True) != json.dumps(copy.get("baseline"), ensure_ascii=False, sort_keys=True):
        return True
    directory = project_copy_dir(project_dir, copy.get("id"))
    model = (copy.get("local") or {}).get("model") or {}
    glb = directory / str(model.get("glb") or "")
    return bool(copy.get("baselineModelSha")) and (not glb.is_file() or sha256_file(glb) != copy.get("baselineModelSha"))


def master_updates(library_dir, project_dir):
    """对每个工程副本，列出母版上同 id 的更高已通过版本。只提示，不切换。"""
    lib = load_library(library_dir)
    pdata = load_project(project_dir)
    out = []
    for c in pdata.get("copies", []):
        if c.get("preserved"):
            continue
        src = c.get("source") or {}
        versions = sorted(int(e.get("version") or 0) for e in lib["entries"]
                          if e.get("id") == src.get("id") and e.get("status") == "approved"
                          and int(e.get("version") or 0) > int(src.get("version") or 0))
        if versions:
            out.append({"copyId": c.get("id"), "sourceId": src.get("id"),
                        "fromVersion": src.get("version"), "toVersion": versions[-1],
                        "modified": copy_modified(project_dir, c)})
    return out


def switch_copy(library_dir, project_dir, copy_id, version, *, force=False, preserve=False):
    """切母版新版：有本地改动先要明确确认；可先另存一项本工程改版，绝不静默覆盖。"""
    lib = load_library(library_dir)
    pdata = load_project(project_dir)
    copy = next((c for c in pdata["copies"] if c.get("id") == copy_id), None)
    if not copy:
        raise ProtoError("工程副本里找不到 " + str(copy_id))
    src = copy.get("source") or {}
    target = find_entry(lib, src.get("id"), version)
    if target.get("status") != "approved":
        raise ProtoError("只能切到已通过入册的版本")
    modified = copy_modified(project_dir, copy)
    if modified and not force:
        return {"ok": False, "needConfirm": True,
                "message": "当前工程副本已有本地改动，切换新版会覆盖它，请确认。"}
    if preserve and modified:
        old = json.loads(json.dumps(copy, ensure_ascii=False))
        n = 1
        ids = {c.get("id") for c in pdata["copies"]}
        while f"{copy_id}-local{n}" in ids:
            n += 1
        keep_id = f"{copy_id}-local{n}"
        old_dir = project_copy_dir(project_dir, copy_id)
        keep_dir = project_copy_dir(project_dir, keep_id)
        if old_dir.exists() and old_dir.resolve() != keep_dir.resolve():
            if keep_dir.exists():
                shutil.rmtree(keep_dir)
            shutil.copytree(old_dir, keep_dir)
        old["id"] = keep_id
        old["name"] = f'{old.get("name") or copy_id}（本工程改版留档）'
        old["preserved"] = True
        old["preservedAt"] = _now()
        old["source"] = dict(src)
        pdata["copies"].append(old)
    local, sha = _copy_into_project(library_dir, project_dir, target, copy_id)
    copy["source"] = {"id": target.get("id"), "version": int(target.get("version") or version)}
    copy["baseline"] = json.loads(json.dumps(local, ensure_ascii=False))
    copy["baselineModelSha"] = sha
    copy["local"] = local
    copy.pop("localVariant", None)
    copy.pop("inheritedFrom", None)
    copy["name"] = local.get("name") or copy_id
    copy["kind"] = local.get("kind") or target.get("kind")
    save_project(project_dir, pdata)
    return {"ok": True, "copy": copy, "preserved": bool(preserve and modified)}


def adopt_local_copy(source_project, copy_id, target_project, *, accept_modified=False):
    """其他工程想直接用某工程的局部改版时：必须提示已修改并由用户坚持使用。

    坚持使用的副本带 localVariant=true：在目标工程仍显示“本工程已改”，不会被误认为母版通过版。
    若用户不坚持使用，就走新原型 / 母版新版的完整六步（本函数不代替）。
    """
    src = load_project(source_project)
    copy = next((c for c in src.get("copies", []) if c.get("id") == copy_id), None)
    if not copy:
        raise ProtoError("来源工程里找不到这个副本")
    modified = copy_modified(source_project, copy)
    if modified and not accept_modified:
        return {"ok": False, "warning": "modified",
                "message": "这份副本已经修改过（不是母版通过版）。请选择坚持使用这份本工程改版，或按新原型走完整六步。"}
    pdata = load_project(target_project)
    ids = {c.get("id") for c in pdata["copies"]}
    n = 1
    new_id = ""
    while not new_id or new_id in ids:
        new_id = f"PC{n:03d}"
        n += 1
    src_dir = project_copy_dir(source_project, copy_id)
    dst_dir = project_copy_dir(target_project, new_id)
    if dst_dir.exists():
        shutil.rmtree(dst_dir)
    dst_dir.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(src_dir, dst_dir)
    new_copy = json.loads(json.dumps(copy, ensure_ascii=False))
    new_copy["id"] = new_id
    new_copy["name"] = f'{copy.get("name") or copy_id}（沿用改版）'
    new_copy["createdAt"] = _now()
    new_copy["inheritedFrom"] = {"project": str(Path(source_project).resolve()), "copyId": copy_id}
    new_copy["localVariant"] = True
    new_copy.pop("preserved", None)
    pdata["copies"].append(new_copy)
    save_project(target_project, pdata)
    return {"ok": True, "copy": new_copy}


def validate_level_links(level_doc, project_data, library_dir=""):
    """只查原型需求/摆放引用是否闭合、机关设计卡与落点是否合约定，不参与旧关卡标记校验。"""
    issues = []
    block = level_doc.get("prototypes") if isinstance(level_doc, dict) else None
    if not isinstance(block, dict):
        return issues
    copies = {c.get("id"): c for c in project_data.get("copies", [])}
    needs = block.get("needs") if isinstance(block.get("needs"), list) else []
    placements = block.get("placements") if isinstance(block.get("placements"), list) else []
    areas = [a for a in (level_doc.get("areas") or []) if isinstance(a, dict)] if isinstance(level_doc, dict) else []
    area_ids = {str(a.get("id")) for a in areas if a.get("id")}
    MECH_KINDS = ("basic", "gameplay")
    DESIGN_TEXT = ("areaId", "purpose", "discover", "trigger", "feedback", "failure", "acceptance")
    need_ids = set()
    needs_by_id = {}
    for i, n in enumerate(needs):
        if not isinstance(n, dict) or not n.get("id"):
            issues.append(f"原型需求第 {i + 1} 条缺编号")
            continue
        if n["id"] in need_ids:
            issues.append(f"原型需求编号重复：{n['id']}")
        need_ids.add(n["id"])
        needs_by_id[n["id"]] = n
        if n.get("kind") not in KINDS:
            issues.append(f"原型需求 {n['id']} 的类别不对")
        copy_id = n.get("copyId")
        if copy_id:
            c = copies.get(copy_id)
            if not c:
                issues.append(f"原型需求 {n['id']} 指向的本工程副本不存在：{copy_id}")
            elif c.get("kind") != n.get("kind"):
                issues.append(f"原型需求 {n['id']} 的类别与副本不一致")
        if n.get("kind") in MECH_KINDS:
            design = n.get("design") if isinstance(n.get("design"), dict) else {}
            missing = [k for k in DESIGN_TEXT if not str(design.get(k) or "").strip()]
            if not isinstance(design.get("depends"), list):
                missing.append("depends")
                dep_bad = True
            else:
                dep_bad = False
            if missing:
                issues.append(f"MECHANISM_DESIGN_INCOMPLETE 机关设计卡 {n['id']} 还缺：" + "、".join(missing))
            if not dep_bad:
                for dep in design.get("depends") or []:
                    if (not isinstance(dep, dict) or dep.get("kind") not in ("ability", "key", "mechanism")
                            or not str(dep.get("ref") or "").strip()):
                        issues.append(f"MECHANISM_DEPENDS_BAD 机关设计卡 {n['id']} 的依赖要写 {{kind: ability|key|mechanism, ref}}")
            if design.get("areaId") and area_ids and str(design.get("areaId")) not in area_ids:
                issues.append(f"MECHANISM_AREA_UNKNOWN 机关设计卡 {n['id']} 的 areaId 不在本关区域里：{design.get('areaId')}")
        if n.get("kind") in MECH_KINDS and n.get("copyId"):
            c = copies.get(n.get("copyId"))
            if c:
                local = c.get("local") if isinstance(c.get("local"), dict) else {}
                if not str(local.get("actorClass") or "").strip():
                    issues.append(f"MECHANISM_ACTOR_CLASS_MISSING 机关设计卡 {n['id']} 的原型副本 {n.get('copyId')} 还没登记引擎类（actorClass）")
                for j, st in enumerate(local.get("states") or []):
                    val = st.get("value") if isinstance(st, dict) else st
                    if not str(val or "").strip():
                        issues.append(f"MECHANISM_STATE_BAD 原型副本 {n.get('copyId')} 第 {j + 1} 个可选初始状态没有 value")
                for j, spec in enumerate(local.get("paramSpecs") or []):
                    if not isinstance(spec, dict) or not str(spec.get("key") or "").strip():
                        issues.append(f"MECHANISM_PARAM_SPEC_BAD 原型副本 {n.get('copyId')} 第 {j + 1} 个可调参数缺 key")
    for i, p in enumerate(placements):
        if not isinstance(p, dict) or not p.get("id"):
            issues.append(f"原型摆放第 {i + 1} 条缺编号")
            continue
        if p.get("copyId") not in copies:
            issues.append(f"原型摆放 {p['id']} 指向的本工程副本不存在")
        if p.get("needId") and p["needId"] not in need_ids:
            issues.append(f"原型摆放 {p['id']} 指向的需求不存在")
        pos = p.get("pos")
        if not (isinstance(pos, list) and len(pos) == 3 and all(isinstance(v, (int, float)) for v in pos)):
            issues.append(f"原型摆放 {p['id']} 的落点不合法")
        yaw = p.get("yaw", 0)
        if not isinstance(yaw, (int, float)) or not (-360 <= yaw <= 360):
            issues.append(f"原型摆放 {p['id']} 的朝向不合法")
        need = needs_by_id.get(p.get("needId")) if p.get("needId") else None
        if not need:
            if not p.get("needId"):
                issues.append(f"MECHANISM_PLACEMENT_NEED_MISSING 原型摆放 {p['id']} 没有挂机关设计卡")
            continue
        if need.get("kind") not in MECH_KINDS:
            continue
        copy = copies.get(p.get("copyId"))
        local = (copy or {}).get("local") if isinstance(copy, dict) else None
        if isinstance(local, dict):
            states = local.get("states") or []
            state_values = [str(st.get("value") if isinstance(st, dict) else st) for st in states]
            if state_values:
                initial = str(p.get("initialState") or "")
                if not initial:
                    issues.append(f"MECHANISM_INITIAL_STATE_MISSING 机关摆放 {p['id']} 还没选初始状态")
                elif initial not in state_values:
                    issues.append(f"MECHANISM_INITIAL_STATE_UNKNOWN 机关摆放 {p['id']} 的初始状态不在原型列出的状态里：{initial}")
            specs = {str(s.get("key")): s for s in (local.get("paramSpecs") or []) if isinstance(s, dict) and s.get("key")}
            params = p.get("params") if isinstance(p.get("params"), dict) else None
            if params is None and p.get("params") is not None:
                issues.append(f"MECHANISM_PARAMS_BAD 机关摆放 {p['id']} 的 params 应是参数名到数值的表")
            for key, value in (params or {}).items():
                spec = specs.get(str(key))
                if not spec:
                    issues.append(f"MECHANISM_PARAM_UNKNOWN 机关摆放 {p['id']} 用了原型没有的可调参数：{key}")
                    continue
                try:
                    num = float(value)
                except (TypeError, ValueError):
                    issues.append(f"MECHANISM_PARAM_RANGE 机关摆放 {p['id']} 的参数 {key} 要是数字")
                    continue
                lo, hi = spec.get("min"), spec.get("max")
                try:
                    if lo is not None and lo != "" and num < float(lo):
                        issues.append(f"MECHANISM_PARAM_RANGE 机关摆放 {p['id']} 的参数 {key}={value} 小于下限 {lo}")
                    if hi is not None and hi != "" and num > float(hi):
                        issues.append(f"MECHANISM_PARAM_RANGE 机关摆放 {p['id']} 的参数 {key}={value} 大于上限 {hi}")
                except (TypeError, ValueError):
                    pass
            for target in (p.get("controls") or []):
                if target == p.get("id"):
                    issues.append(f"MECHANISM_CONTROL_SELF 机关摆放 {p['id']} 不能控制自己")
                elif target not in {q.get("id") for q in placements if isinstance(q, dict)}:
                    issues.append(f"MECHANISM_CONTROL_UNKNOWN 机关摆放 {p['id']} 控制的落点不存在：{target}")
    return issues


def main(argv=None):
    parser = argparse.ArgumentParser(description="原型工坊：母版原型库与工程副本")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("init-library"); p.add_argument("--library", required=True); p.add_argument("--confirm-create", action="store_true")
    p = sub.add_parser("list"); p.add_argument("--library", required=True); p.add_argument("--project")
    p = sub.add_parser("register"); p.add_argument("--library", required=True); p.add_argument("--id", required=True); p.add_argument("--kind", choices=tuple(KINDS), required=True); p.add_argument("--name", required=True); p.add_argument("--version", type=int, default=1); p.add_argument("--data-json", help="其它字段的 JSON 文件"); p.add_argument("--confirm-create", action="store_true")
    p = sub.add_parser("update"); p.add_argument("--library", required=True); p.add_argument("--id", required=True); p.add_argument("--version", type=int, required=True); p.add_argument("--data-json", required=True)
    p = sub.add_parser("submit"); p.add_argument("--library", required=True); p.add_argument("--id", required=True); p.add_argument("--version", type=int, required=True)
    p = sub.add_parser("new-revision"); p.add_argument("--library", required=True); p.add_argument("--id", required=True); p.add_argument("--from-version", type=int)
    p = sub.add_parser("decide"); p.add_argument("--library", required=True); p.add_argument("--id", required=True); p.add_argument("--version", type=int, required=True); p.add_argument("--action", choices=("approve", "rework"), required=True); p.add_argument("--reason", default="")
    p = sub.add_parser("import-copy"); p.add_argument("--library", required=True); p.add_argument("--project", required=True); p.add_argument("--id", required=True); p.add_argument("--version", type=int); p.add_argument("--copy-id")
    p = sub.add_parser("switch-copy"); p.add_argument("--library", required=True); p.add_argument("--project", required=True); p.add_argument("--copy", required=True); p.add_argument("--version", type=int, required=True); p.add_argument("--force", action="store_true"); p.add_argument("--preserve", action="store_true")
    p = sub.add_parser("updates"); p.add_argument("--library", required=True); p.add_argument("--project", required=True)
    p = sub.add_parser("adopt-local"); p.add_argument("--from-project", required=True); p.add_argument("--copy", required=True); p.add_argument("--to-project", required=True); p.add_argument("--accept-modified", action="store_true")
    p = sub.add_parser("check"); p.add_argument("--library", required=True); p.add_argument("--project")
    p = sub.add_parser("check-level"); p.add_argument("--level", required=True); p.add_argument("--project", required=True); p.add_argument("--library")
    p = sub.add_parser("seed-builtin"); p.add_argument("--project", required=True); p.add_argument("--level", required=True)
    a = parser.parse_args(argv)
    try:
        if a.cmd == "init-library":
            init_library(a.library, allow_create=a.confirm_create)
            print(f"原型库已就绪：{catalog_path(a.library)}")
        elif a.cmd == "register":
            extra = read_json(a.data_json) if a.data_json else {}
            if not isinstance(extra, dict):
                raise ProtoError("--data-json 的内容应为对象")
            kw = {k: extra[k] for k in ("test_level", "note", "doc", "dependencies", "params", "measurements", "parts", "model", "status", "step") if k in extra}
            kw["test_level"] = kw.pop("test_level", extra.get("testLevel", ""))
            if "actorClass" in extra:
                kw["actor_class"] = extra.get("actorClass")
            for key in ("states", "defaultState", "paramSpecs"):
                if key in extra:
                    kw["param_specs" if key == "paramSpecs" else ("default_state" if key == "defaultState" else "states")] = extra.get(key)
            e = register_entry(a.library, proto_id=a.id, kind=a.kind, name=a.name, version=a.version,
                               allow_create=a.confirm_create, **kw)
            print(f'已登记草稿 {e["id"]} v{e["version"]}；未经用户确认不能入册。')
        elif a.cmd == "update":
            patch = read_json(a.data_json)
            update_entry(a.library, a.id, a.version, patch)
            print(f'已更新草稿 {a.id} v{a.version}；待验收或入册前仍可由工作台 / decide 处理。')
        elif a.cmd == "list":
            data = load_library(a.library)
            for e in data["entries"]:
                print(f'{e.get("id")} v{e.get("version")} [{KINDS.get(e.get("kind"), e.get("kind"))}] {e.get("name")} — {STATUS_LABELS.get(e.get("status"), e.get("status"))}')
            if a.project:
                pdata = load_project(a.project)
                for c in pdata["copies"]:
                    print(f'  本工程副本 {c.get("id")} {c.get("name")}（源 {c.get("source", {}).get("id")} v{c.get("source", {}).get("version")}）' + (" · 本工程已改" if copy_modified(a.project, c) else ""))
        elif a.cmd == "submit":
            submit_entry(a.library, a.id, a.version)
            print("已提交验收；入册须用户明确拍板。")
        elif a.cmd == "new-revision":
            e = new_revision(a.library, a.id, from_version=a.from_version)
            print(f'已开新版草稿 {e["id"]} v{e["version"]}；从登记、方案重走六步。')
        elif a.cmd == "decide":
            e = decide_entry(a.library, a.id, a.version, a.action, reason=a.reason)
            print(f'{e["id"]} v{e["version"]} → {STATUS_LABELS.get(e["status"], e["status"])}')
        elif a.cmd == "import-copy":
            c = import_copy(a.library, a.project, a.id, a.version, copy_id=a.copy_id)
            print(f'已领取到本工程：{c["id"]}（{c["name"]}，源 v{c["source"]["version"]}）')
        elif a.cmd == "switch-copy":
            out = switch_copy(a.library, a.project, a.copy, a.version, force=a.force, preserve=a.preserve)
            print(json.dumps(out, ensure_ascii=False, indent=2))
            if isinstance(out, dict) and out.get("needConfirm"):
                return 3
        elif a.cmd == "updates":
            print(json.dumps(master_updates(a.library, a.project), ensure_ascii=False, indent=2))
        elif a.cmd == "adopt-local":
            out = adopt_local_copy(a.from_project, a.copy, a.to_project, accept_modified=a.accept_modified)
            print(json.dumps(out, ensure_ascii=False, indent=2))
            if not out.get("ok"):
                return 3
        elif a.cmd == "check":
            data = load_library(a.library)
            issues = []
            for e in data["entries"]:
                if e.get("status") == "approved":
                    issues += [f'{_entry_id(e)}：{x}' for x in approval_problems(a.library, e)]
            if a.project:
                pdata = load_project(a.project)
                for c in pdata["copies"]:
                    src = c.get("source") or {}
                    if not any(e.get("id") == src.get("id") and e.get("status") == "approved" for e in data["entries"]):
                        pass  # 副本来自别处也可以；不因为母版缺它而判坏
            if issues:
                print("\n".join(issues)); return 1
            print("原型库检查通过")
        elif a.cmd == "check-level":
            doc = read_json(a.level)
            pdata = load_project(a.project)
            issues = validate_level_links(doc, pdata, a.library or "")
            if issues:
                print("\n".join(issues)); return 1
            print("关卡原型需求/摆放引用检查通过")
        elif a.cmd == "seed-builtin":
            doc = read_json(a.level)
            out = seed_builtin_prototypes(a.project, doc)
            if not out.get("ok"):
                print(f'错误：{out.get("error")}', file=sys.stderr); return 2
            write_json(a.level, doc)
            print(json.dumps({"copies": out["copies"], "needs": out["needs"]}, ensure_ascii=False, indent=2))
        return 0
    except ProtoError as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())

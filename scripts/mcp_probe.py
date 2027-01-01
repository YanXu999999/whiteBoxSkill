#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""探测 Unreal MCP 服务器（UE 5.9+）：确认白盒流程能走「agent 直接操作编辑器」这条路。

用法：
    python scripts/mcp_probe.py                                  # 默认 http://127.0.0.1:8000/mcp
    python scripts/mcp_probe.py --url http://127.0.0.1:8001/mcp  # 多编辑器时换端口
    python scripts/mcp_probe.py --toolsets                       # 额外调用 list_toolsets
    python scripts/mcp_probe.py --require-toolset Actor          # 没找到含该词的工具集就返回 1
    python scripts/mcp_probe.py --out <工程>/BuildWhiteboxTool/MCP报告.md --json

只做三件事，不依赖任何第三方包：
1. initialize —— 拿到 serverInfo 与实例信息（引擎版本、项目名），确认连的是哪个编辑器。
2. tools/list —— 确认工具清单。**工具搜索开启时只返回 4 个元工具**，这是正常现象，不是故障。
3. 可选 tools/call list_toolsets —— 列出可用工具集，作为「能干什么」的取证。

退出码：0 = 连接与协议正常；1 = 不可达 / 协议错误 / 缺少必需工具集；2 = 参数错误。

注意：本脚本只读，不调用任何写操作工具。
"""

from __future__ import annotations

import argparse
import json
import re
import socket
import sys
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional

PROBE_VERSION = "0.10.0"
DEFAULT_URL = "http://127.0.0.1:8000/mcp"
PROTOCOL_VERSION = "2025-06-18"
META_TOOLS = ("list_toolsets", "describe_toolsets", "describe_toolset", "describe_tools", "call_tool")
INSTANCE_META_KEY = "com.epicgames.unrealengine/instance"
_TOOLSET_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*$")


class ProbeError(RuntimeError):
    """探测失败：不可达、协议不符、响应解析不了。"""


# ---------------------------------------------------------------------------
# HTTP / JSON-RPC
# ---------------------------------------------------------------------------

def _headers(session_id: Optional[str]) -> Dict[str, str]:
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    if session_id:
        headers["Mcp-Session-Id"] = session_id
        headers["MCP-Protocol-Version"] = PROTOCOL_VERSION
    return headers


def _post(url: str, payload: Dict[str, Any], session_id: Optional[str], timeout: float):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(url, data=data, headers=_headers(session_id), method="POST")
    return urllib.request.urlopen(request, timeout=timeout)


def _parse_body(text: str, want_id: Any) -> Dict[str, Any]:
    """普通 JSON 响应；兼容服务器返回数组（batch）的情况。"""
    text = text.strip()
    if not text:
        raise ProbeError("服务器返回空响应")
    try:
        loaded = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ProbeError(f"响应不是合法 JSON：{exc}") from exc
    if isinstance(loaded, list):
        for item in loaded:
            if isinstance(item, dict) and item.get("id") == want_id:
                return item
        raise ProbeError("批量响应里没有匹配的 id")
    if isinstance(loaded, dict):
        return loaded
    raise ProbeError("响应结构不是 JSON-RPC")


def _read_sse(response, want_id: Any, timeout: float) -> Dict[str, Any]:
    """Streamable HTTP 的 text/event-stream 响应：逐行读 data: 段，取匹配 id 的那条。"""
    deadline = time.time() + timeout
    buffered: List[str] = []
    while time.time() < deadline:
        try:
            raw = response.readline()
        except (socket.timeout, TimeoutError) as exc:
            raise ProbeError(f"读取 SSE 响应超时（{timeout:g}s 内没有完整响应）") from exc
        if not raw:
            break
        line = raw.decode("utf-8", "replace").rstrip("\r\n")
        if line.startswith("data:"):
            buffered.append(line[5:].strip())
            continue
        if line == "" and buffered:
            text = "\n".join(buffered)
            buffered.clear()
            try:
                message = json.loads(text)
            except json.JSONDecodeError:
                continue
            if isinstance(message, dict) and message.get("id") == want_id:
                return message
    raise ProbeError("SSE 流结束前没有收到匹配 id 的响应")


def _request(url: str, payload: Dict[str, Any], session_id: Optional[str],
             timeout: float) -> tuple[Dict[str, Any], Optional[str]]:
    """发一条 JSON-RPC 请求，返回 (消息, 会话 id)。"""
    want_id = payload.get("id")
    try:
        with _post(url, payload, session_id, timeout) as response:
            new_session = response.headers.get("Mcp-Session-Id") or session_id
            content_type = (response.headers.get("Content-Type") or "").lower()
            if "text/event-stream" in content_type:
                return _read_sse(response, want_id, timeout), new_session
            return _parse_body(response.read().decode("utf-8", "replace"), want_id), new_session
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", "replace").strip()
        except Exception:  # pragma: no cover - 只是尽力取错误体
            pass
        raise ProbeError(f"HTTP {exc.code} {exc.reason}{('：' + detail[:400]) if detail else ''}") from exc
    except urllib.error.URLError as exc:
        raise ProbeError(f"连不上 {url}：{exc.reason}") from exc
    except (socket.timeout, TimeoutError) as exc:
        raise ProbeError(f"连接 {url} 超时（{timeout:g}s）") from exc


def _notify(url: str, method: str, session_id: Optional[str], timeout: float) -> None:
    """通知类消息（无 id）：失败不算错，服务器未必回复。"""
    payload = {"jsonrpc": "2.0", "method": method}
    try:
        with _post(url, payload, session_id, timeout) as response:
            response.read()
    except Exception:
        pass


# ---------------------------------------------------------------------------
# 探测
# ---------------------------------------------------------------------------

def _instance_info(message: Dict[str, Any]) -> Dict[str, Any]:
    result = message.get("result") or {}
    meta = result.get("_meta") or {}
    info = meta.get(INSTANCE_META_KEY)
    return info if isinstance(info, dict) else {}


def _toolset_names(payload: Any) -> List[str]:
    """list_toolsets 的返回结构随版本变化：文本列表（"- Name: 描述"）、JSON 数组或 {"toolsets": {...}}。

    实测 UE 5.9.0：返回一整段文本，每条以 "- " 开头、名称在第一个冒号前，描述可能折成多行。
    """
    names: List[str] = []

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            for key in ("toolsets", "items", "result"):
                if key in node:
                    value = node[key]
                    if isinstance(value, dict):
                        names.extend(str(k) for k in value)
                    else:
                        walk(value)
                    return
            name = node.get("name") or node.get("toolset") or node.get("id")
            if isinstance(name, str):
                names.append(name)
        elif isinstance(node, list):
            for item in node:
                walk(item)
        elif isinstance(node, str):
            for line in node.splitlines():
                text = line.strip()
                if not text.startswith("-"):
                    continue  # 描述折行，跳过
                text = text[1:].strip()
                if ":" not in text:
                    continue  # 没有描述的条目不是工具集清单项（多是文档列表项）
                name = text.split(":", 1)[0].strip()
                # 实测 5.9 的清单里混着 "- D:\..."、"- fully qualified path" 这类文档行，用命名规则滤掉
                if len(name) >= 2 and _TOOLSET_NAME_RE.match(name):
                    names.append(name)

    walk(payload)
    seen: List[str] = []
    for name in names:
        if name not in seen:
            seen.append(name)
    return seen


def _toolset_payload(message: Dict[str, Any]) -> Any:
    result = message.get("result") or {}
    content = result.get("content")
    if isinstance(content, list):
        texts = [block.get("text") for block in content
                 if isinstance(block, dict) and isinstance(block.get("text"), str)]
        joined = "\n".join(texts).strip()
        if joined:
            try:
                return json.loads(joined)
            except json.JSONDecodeError:
                return joined
    structured = result.get("structuredContent")
    if structured is not None:
        return structured
    return result


def _extract_toolset_tools(payload: Any) -> Dict[str, List[str]]:
    """从 describe_toolsets 的返回里取 {工具集: [工具名]}。"""
    out: Dict[str, List[str]] = {}
    if not isinstance(payload, dict):
        return out
    toolsets = payload.get("toolsets") if isinstance(payload.get("toolsets"), dict) else payload
    if not isinstance(toolsets, dict):
        return out
    for name, schema in toolsets.items():
        if not isinstance(schema, dict):
            continue
        names: List[str] = []
        for entry in schema.get("tools") or []:
            if isinstance(entry, dict):
                tool = entry.get("name") or entry.get("tool")
            else:
                tool = entry
            if isinstance(tool, str) and tool:
                names.append(tool)
        if names:
            out[str(name)] = names
    return out


def probe(url: str = DEFAULT_URL, timeout: float = 10.0, want_toolsets: bool = False,
          describe: Optional[List[str]] = None) -> Dict[str, Any]:
    """探测一次，返回结构化结果；失败时 ok=False 且 error 有具体原因。"""
    report: Dict[str, Any] = {
        "ok": False,
        "url": url,
        "probeVersion": PROBE_VERSION,
        "server": {},
        "instance": {},
        "protocolVersion": None,
        "toolSearch": None,
        "tools": [],
        "toolsets": [],
        "toolsetsRequested": bool(want_toolsets or describe),
        "toolsetTools": {},
        "error": None,
    }
    try:
        init, session_id = _request(url, {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "level-whitebox-mcp-probe", "version": PROBE_VERSION},
            },
        }, None, timeout)
        if "error" in init:
            raise ProbeError(f"initialize 返回错误：{json.dumps(init['error'], ensure_ascii=False)}")
        result = init.get("result") or {}
        report["server"] = result.get("serverInfo") or {}
        report["protocolVersion"] = result.get("protocolVersion")
        report["instance"] = _instance_info(init)

        _notify(url, "notifications/initialized", session_id, timeout)

        listing, session_id = _request(url, {
            "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {},
        }, session_id, timeout)
        if "error" in listing:
            raise ProbeError(f"tools/list 返回错误：{json.dumps(listing['error'], ensure_ascii=False)}")
        tools = (listing.get("result") or {}).get("tools") or []
        report["tools"] = [tool.get("name") for tool in tools if isinstance(tool, dict)]
        names = set(report["tools"])
        report["toolSearch"] = bool(names) and names.issubset(set(META_TOOLS))

        if want_toolsets:
            called, _ = _request(url, {
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {"name": "list_toolsets", "arguments": {}},
            }, session_id, timeout)
            if "error" in called:
                report["toolsetsError"] = called["error"]
            else:
                report["toolsets"] = _toolset_names(_toolset_payload(called))

        if describe:
            called, _ = _request(url, {
                "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                "params": {"name": "describe_toolsets",
                           "arguments": {"toolset_names": list(describe),
                                         "include_schemas": False}},
            }, session_id, timeout)
            if "error" in called:
                report["describeError"] = called["error"]
            else:
                payload = _toolset_payload(called)
                report["toolsetTools"] = _extract_toolset_tools(payload)
                if not report["toolsetTools"]:
                    report["describeError"] = "describe_toolsets 返回里没解析出工具名"
                    report["describeRaw"] = str(payload)[:2000]

        report["ok"] = True
    except ProbeError as exc:
        report["error"] = str(exc)
    return report


# ---------------------------------------------------------------------------
# 输出
# ---------------------------------------------------------------------------

def render_markdown(report: Dict[str, Any]) -> str:
    lines = ["# Unreal MCP 探测报告", ""]
    lines.append(f"- 地址：`{report['url']}`")
    if report.get("ok"):
        server = report.get("server") or {}
        instance = report.get("instance") or {}
        lines.append(f"- 结论：✅ 连接成功（protocol `{report.get('protocolVersion')}`）")
        if server:
            lines.append(f"- 服务器：{server.get('name', '?')} {server.get('version', '')}".rstrip())
        if instance:
            engine = instance.get("engineVersion") or instance.get("EngineVersion") or "?"
            project = instance.get("projectName") or instance.get("ProjectName") or "?"
            pid = instance.get("processId") or instance.get("ProcessId") or "?"
            lines.append(f"- 实例：UE {engine} ｜ 项目 {project} ｜ PID {pid}")
        else:
            lines.append("- 实例：服务器没返回实例信息（`_meta` 里没有 instance），确认连的是哪个编辑器")
        lines.append(f"- 工具数：{len(report.get('tools') or [])}")
        if report.get("toolSearch"):
            lines.append("  - 工具搜索已开启：只列出 4 个元工具，这是正常行为")
        for name in report.get("tools") or []:
            lines.append(f"  - `{name}`")
        if report.get("toolsetsRequested"):
            toolsets = report.get("toolsets") or []
            if report.get("toolsetsError"):
                lines.append(f"- 工具集：调用 list_toolsets 失败 —— {json.dumps(report['toolsetsError'], ensure_ascii=False)}")
            else:
                lines.append(f"- 工具集：{len(toolsets)} 个")
                for name in toolsets[:80]:
                    lines.append(f"  - `{name}`")
                if len(toolsets) > 80:
                    lines.append(f"  - …另有 {len(toolsets) - 80} 个，用 `--json` 看全量")
        described = report.get("toolsetTools") or {}
        if described:
            lines.append(f"- 抽样工具集：{len(described)} 个，共 {sum(len(v) for v in described.values())} 个工具")
            for name, tools in described.items():
                lines.append(f"  - `{name}`（{len(tools)}）：{', '.join(tools[:12])}"
                             + (" …" if len(tools) > 12 else ""))
        if report.get("describeError"):
            lines.append(f"- 抽样失败：{report['describeError']}")
    else:
        lines.append(f"- 结论：❌ 探测失败 —— {report.get('error')}")
        lines.append("")
        lines.append("## 排查顺序")
        lines.append("")
        lines.append("1. 编辑器是否开着，且工程已启用插件 `Unreal MCP`（标识符 `ModelContextProtocol`）与 `AllToolsets`。")
        lines.append("2. 编辑器偏好设置 → Agentic Workflows → Model Context Protocol：确认端口（默认 8000）与 URL 路径（默认 `/mcp`）。")
        lines.append("3. 关闭了自动启动时，在编辑器控制台执行 `ModelContextProtocol.StartServer 8000`。")
        lines.append("4. 端口被占用就换端口，并用 `--url` 指过来；同时用 `ModelContextProtocol.GenerateClientConfig` 重新生成客户端配置。")
        lines.append("5. 连接正常但工具没出现：控制台执行 `ModelContextProtocol.RefreshTools`，然后重新探测。")
    return "\n".join(lines)


def _configure_stdout() -> None:
    if sys.stdout.isatty():
        return
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        try:
            reconfigure(encoding="utf-8")
        except Exception:
            pass


def main(argv: Optional[List[str]] = None) -> int:
    _configure_stdout()
    parser = argparse.ArgumentParser(description="探测 Unreal MCP 服务器（UE 5.9+）")
    parser.add_argument("--url", default=DEFAULT_URL, help=f"MCP 服务器地址，默认 {DEFAULT_URL}")
    parser.add_argument("--timeout", type=float, default=10.0, help="单次请求超时秒数，默认 10")
    parser.add_argument("--toolsets", action="store_true", help="额外调用 list_toolsets 列出工具集")
    parser.add_argument("--describe-toolset", action="append", default=[], dest="describe_toolsets",
                        help="抽查指定工具集的工具名（可重复），如 EditorToolset.ActorToolset")
    parser.add_argument("--require-toolset", action="append", default=[],
                        help="必需工具集（子串匹配，可重复）；缺少时返回 1")
    parser.add_argument("--out", help="把 Markdown 报告写到该路径")
    parser.add_argument("--json", action="store_true", help="以 JSON 输出探测结果")
    args = parser.parse_args(argv)

    report = probe(args.url, timeout=args.timeout, want_toolsets=args.toolsets,
                   describe=args.describe_toolsets)
    missing = []
    if args.require_toolset and report.get("ok"):
        if not args.toolsets:
            report = probe(args.url, timeout=args.timeout, want_toolsets=True,
                           describe=args.describe_toolsets)
        haystack = " ".join(report.get("toolsets") or [])
        missing = [needle for needle in args.require_toolset if needle.lower() not in haystack.lower()]
        if missing:
            report["ok"] = False
            report["error"] = f"缺少必需工具集：{', '.join(missing)}（已启用 AllToolsets 吗？）"

    markdown = render_markdown(report)
    if args.out:
        from pathlib import Path
        path = Path(args.out)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(markdown + "\n", encoding="utf-8")
        print(f"已写入报告：{path}")

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(markdown)
    return 0 if report.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用本地假 MCP 服务器测试 mcp_probe（不连 UE、不开网络）。

覆盖：JSON 传输、SSE 传输、会话头、工具清单、list_toolsets 解析、
连不上时的失败路径、--require-toolset 缺失时返回非 0。
"""

from __future__ import annotations

import contextlib
import io
import json
import socket
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import mcp_probe  # noqa: E402

META_TOOLS = [
    {"name": "list_toolsets", "description": "List toolsets"},
    {"name": "describe_toolsets", "description": "Describe toolsets"},
    {"name": "describe_tools", "description": "Describe tools"},
    {"name": "call_tool", "description": "Call a tool"},
]
TOOLSETS = ["EditorToolset.ActorToolset", "EditorToolset.AssetToolset", "ModelContextProtocol.BuiltinTools"]


def _rpc_body(request_id, result):
    return json.dumps({"jsonrpc": "2.0", "id": request_id, "result": result}, ensure_ascii=False)


class FakeMcpHandler(BaseHTTPRequestHandler):
    transport = "json"      # json / sse
    session_id = "test-session-1"

    def log_message(self, fmt, *args):  # 静音
        return

    # -- 响应工具 --
    def _write(self, code, body, content_type="application/json"):
        payload = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        if self.session_id:
            self.send_header("Mcp-Session-Id", self.session_id)
        self.end_headers()
        self.wfile.write(payload)

    def _accept_notification(self):
        self.send_response(202)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length).decode("utf-8") if length else ""
        try:
            message = json.loads(raw or "{}")
        except json.JSONDecodeError:
            self._write(400, "bad json")
            return

        method = message.get("method")
        request_id = message.get("id")

        if request_id is None:
            self._accept_notification()
            return

        if method == "initialize":
            body = _rpc_body(request_id, {
                "protocolVersion": "2025-06-18",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "unreal-mcp", "version": "5.9.0"},
                "_meta": {
                    "com.epicgames.unrealengine/instance": {
                        "engineVersion": "5.9.0-0000",
                        "projectName": "YourProject",
                        "processId": 4242,
                    }
                },
            })
        elif method == "tools/list":
            body = _rpc_body(request_id, {"tools": META_TOOLS})
        elif method == "tools/call":
            params = message.get("params") or {}
            name = params.get("name")
            args = params.get("arguments") or {}
            if name == "list_toolsets":
                text = "\n".join([
                    "- EditorToolset.ActorToolset: Adds and edits actors.",
                    "  Reads back bounds.",
                    "- EditorToolset.LevelToolset: Creates, finds and removes actors.",
                    "- editor_toolset.toolsets.python_scripting.PythonScriptingTools: Runs Python.",
                    "  Example paths:",
                    "  - /Game/Mannequin/Animations/ThirdPersonIdle",
                    "  - fully qualified path",
                ])
                body = _rpc_body(request_id, {"content": [{"type": "text", "text": text}]})
            elif name == "describe_toolsets":
                requested = args.get("toolset_names") or []
                toolsets = {name: {"tools": [{"name": f"{name}.ToolA"}, {"name": f"{name}.ToolB"}]}
                            for name in requested}
                body = _rpc_body(request_id, {"content": [
                    {"type": "text", "text": json.dumps({"toolsets": toolsets}, ensure_ascii=False)}]})
            else:
                body = _rpc_body(request_id, {"content": [{"type": "text", "text": "{}"}]})
        else:
            self._write(200, json.dumps({"jsonrpc": "2.0", "id": request_id,
                                         "error": {"code": -32601, "message": f"unknown method {method}"}}))
            return

        if self.transport == "sse":
            payload = f"event: message\ndata: {body}\n\n".encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(payload)))
            if self.session_id:
                self.send_header("Mcp-Session-Id", self.session_id)
            self.end_headers()
            self.wfile.write(payload)
        else:
            self._write(200, body)


class FakeServer:
    """上下文管理器：起一个假 MCP 服务器，暴露 url。"""

    def __init__(self, transport="json"):
        handler = type("Handler", (FakeMcpHandler,), {"transport": transport})
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        host, port = self.server.server_address[:2]
        self.url = f"http://{host}:{port}/mcp"
        return self

    def __exit__(self, *exc_info):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        return False


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class JsonTransportTest(unittest.TestCase):
    def test_initialize_and_tools(self):
        with FakeServer("json") as fake:
            report = mcp_probe.probe(fake.url, timeout=5)
        self.assertTrue(report["ok"], report.get("error"))
        self.assertEqual("unreal-mcp", report["server"]["name"])
        self.assertEqual(4, len(report["tools"]))
        self.assertTrue(report["toolSearch"])
        self.assertEqual("5.9.0-0000", report["instance"]["engineVersion"])
        self.assertEqual("YourProject", report["instance"]["projectName"])

    def test_toolsets_listed(self):
        with FakeServer("json") as fake:
            report = mcp_probe.probe(fake.url, timeout=5, want_toolsets=True)
        self.assertTrue(report["ok"], report.get("error"))
        self.assertEqual(
            ["EditorToolset.ActorToolset", "EditorToolset.LevelToolset",
             "editor_toolset.toolsets.python_scripting.PythonScriptingTools"],
            report["toolsets"],
        )
        # 实测 5.9 的清单里混着文档行，必须被滤掉
        self.assertNotIn("fully qualified path", report["toolsets"])
        self.assertNotIn("/Game/Mannequin/Animations/ThirdPersonIdle", report["toolsets"])

    def test_describe_toolset_counts_tools(self):
        with FakeServer("json") as fake:
            report = mcp_probe.probe(fake.url, timeout=5,
                                     describe=["EditorToolset.ActorToolset"])
        self.assertTrue(report["ok"], report.get("error"))
        self.assertEqual(["EditorToolset.ActorToolset.ToolA",
                          "EditorToolset.ActorToolset.ToolB"],
                         report["toolsetTools"]["EditorToolset.ActorToolset"])
        markdown = mcp_probe.render_markdown(report)
        self.assertIn("抽样工具集", markdown)

    def test_toolset_text_payload_parsing(self):
        text = ("- A.B: desc one\n"
                "  continuation line\n"
                "- C.D: desc two\n"
                "- fully qualified path\n"
                "- D:\\Content\\x.uasset\n"
                "- /Game/Mannequin/Animations/Idle\n")
        self.assertEqual(["A.B", "C.D"], mcp_probe._toolset_names(text))

    def test_toolset_json_payload_parsing(self):
        payload = {"toolsets": {"X.Y": {"tools": []}, "Z.W": {"tools": []}}}
        self.assertEqual(["X.Y", "Z.W"], mcp_probe._toolset_names(payload))

    def test_markdown_mentions_instance_and_toolsets(self):
        with FakeServer("json") as fake:
            report = mcp_probe.probe(fake.url, timeout=5, want_toolsets=True)
        markdown = mcp_probe.render_markdown(report)
        self.assertIn("连接成功", markdown)
        self.assertIn("YourProject", markdown)
        self.assertIn("EditorToolset.ActorToolset", markdown)
        self.assertIn("工具搜索已开启", markdown)


class SseTransportTest(unittest.TestCase):
    def test_sse_response_is_parsed(self):
        with FakeServer("sse") as fake:
            report = mcp_probe.probe(fake.url, timeout=5, want_toolsets=True)
        self.assertTrue(report["ok"], report.get("error"))
        self.assertEqual(4, len(report["tools"]))
        self.assertIn("EditorToolset.ActorToolset", report["toolsets"])


class FailurePathTest(unittest.TestCase):
    def test_unreachable_server(self):
        report = mcp_probe.probe(f"http://127.0.0.1:{_free_port()}/mcp", timeout=2)
        self.assertFalse(report["ok"])
        self.assertIn("连不上", report["error"])
        markdown = mcp_probe.render_markdown(report)
        self.assertIn("探测失败", markdown)
        self.assertIn("ModelContextProtocol.StartServer", markdown)

    def test_main_returns_nonzero_when_missing_toolset(self):
        with FakeServer("json") as fake:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = mcp_probe.main(["--url", fake.url, "--toolsets",
                                       "--require-toolset", "NoSuchToolset", "--json"])
        self.assertEqual(1, code)
        payload = json.loads(out.getvalue())
        self.assertFalse(payload["ok"])
        self.assertIn("NoSuchToolset", payload["error"])

    def test_main_returns_zero_on_success(self):
        with FakeServer("json") as fake:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = mcp_probe.main(["--url", fake.url, "--toolsets",
                                       "--require-toolset", "ActorToolset"])
        self.assertEqual(0, code)
        self.assertIn("连接成功", out.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=2)

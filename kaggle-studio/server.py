#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Kaggle 生图系统 · 独立 Web 服务（仅监听 127.0.0.1:8801）。

与原有 8799 插画监控台完全独立：不同端口、不同进程、不同存储目录。
接口：
  GET  /                 生图工坊页面
  GET  /api/backends     后端可用性
  GET  /api/kaggle       Kaggle 状态卡
  GET  /api/jobs         任务历史
  GET  /api/presets      提示词预设
  GET  /api/gallery      作品库
  GET  /media?name=      图片文件
  GET  /api/ping         心跳
  POST /api/generate     提交生图任务
  POST /api/presets      保存预设
  POST /api/kaggle/setup 设置 kernel slug
"""
import json
import os
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
HTML = os.path.join(HERE, "index.html")
PORT = int(os.environ.get("KG_STUDIO_PORT", "8801"))
sys.path.insert(0, HERE)
import bridge as B  # noqa: E402


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="text/plain; charset=utf-8"):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:  # noqa: BLE001
            pass

    def _json(self, obj):
        self._send(200, json.dumps(obj, ensure_ascii=False), "application/json; charset=utf-8")

    def do_GET(self):
        raw = self.path
        path = raw.split("?", 1)[0]
        qs = urllib.parse.parse_qs(raw.split("?", 1)[1]) if "?" in raw else {}
        if path in ("/", "/index.html"):
            if os.path.exists(HTML):
                self._send(200, open(HTML, "rb").read(), "text/html; charset=utf-8")
            else:
                self._send(404, "index.html 不存在")
        elif path == "/api/ping":
            self._json({"pong": True, "system": "kaggle-studio", "port": PORT})
        elif path == "/api/backends":
            self._json(B.backends_status())
        elif path == "/api/kaggle":
            self._json(B.kaggle_status())
        elif path == "/api/jobs":
            self._json({"jobs": B.jobs()})
        elif path == "/api/presets":
            self._json(B.presets_get())
        elif path == "/api/gallery":
            self._json({"images": B.gallery()})
        elif path == "/media":
            name = qs.get("name", [""])[0]
            got = B.studio_media(name)
            if not got:
                self._send(404, "not found")
                return
            fp, ctype = got
            self._send(200, open(fp, "rb").read(), ctype)
        else:
            self._send(404, "not found")

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        n = int(self.headers.get("Content-Length", 0))
        rawbody = self.rfile.read(n).decode("utf-8", "replace").strip() if n else ""
        try:
            payload = json.loads(rawbody) if rawbody else {}
        except Exception:  # noqa: BLE001
            payload = {}
        if path == "/api/generate":
            try:
                self._json(B.submit(payload))
            except Exception as e:  # noqa: BLE001
                self._json({"ok": False, "err": str(e)[:200]})
        elif path == "/api/presets":
            try:
                self._json(B.presets_save(payload))
            except Exception as e:  # noqa: BLE001
                self._json({"ok": False, "err": str(e)[:200]})
        elif path == "/api/kaggle/setup":
            try:
                self._json(B.setup_kernel(payload.get("slug", "")))
            except Exception as e:  # noqa: BLE001
                self._json({"ok": False, "err": str(e)[:200]})
        else:
            self._send(404, "not found")


class S(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    print("[kaggle-studio] 独立生图系统已启动：http://127.0.0.1:%d/" % PORT, flush=True)
    print("[kaggle-studio] 存储目录：%s" % os.path.join(HERE, "state"), flush=True)
    S(("127.0.0.1", PORT), H).serve_forever()

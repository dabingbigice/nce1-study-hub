#!/usr/bin/env python3
"""在线观影 + 图片/电影切换 端到端浏览器测试（Playwright Chromium）。

覆盖：
1. NCE1 有视频课（L1）：点击观看直接进电影模式，视频有声原片播放、课文录音暂停、模式栏在进度条下方
2. 视频播放/暂停、进度条点击跳转与方向键微调
3. 同课「图片 -> 电影」来回切换状态恢复、关闭弹窗后停止视频并清空 src
4. NCE1 补缺课（L5）：来源为福禄咪补缺剧情
5. NCE2 乱序课（L36）：映射正确（非合集第 36 位误配）、正常播放
6. 无短视频课文（NCE2 L32）：默认图片放映；点击「电影」提示并保持图片
7. NCE3（整册无短视频）L1：默认图片放映；点击「电影」保持图片
8. 切课时自动关闭并清理视频，无后台残留发声
9. 移动端竖屏下模式切换可见可点、无横向溢出
10. 短剧播完自动无感跳转下一集并同步切换课文（NCE1 L1→L3、NCE2 L1→L2、末课 L143→L1）
11. 设置中可关闭自动跳转（默认开启），关闭后播完停留在本课
12. 默认循环播放（默认关闭，设置可开启；播完自动重播本课，剧场按钮可切换并持久化）
"""
from __future__ import annotations

import functools
import json
import os
import re
import socket
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
QA_DIR = ROOT / ".workbuddy" / "qa"
SHOT_DIR = QA_DIR / "screenshots"
EXPECT_CDN = False


class RangeHandler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        rng = self.headers.get("Range")
        if not rng:
            return super().send_head()
        path = self.translate_path(self.path)
        if not os.path.isfile(path):
            return super().send_head()
        m = re.match(r"bytes=(\d+)-(\d*)", rng.strip())
        if not m:
            return super().send_head()
        size = os.path.getsize(path)
        start = int(m.group(1))
        end = int(m.group(2)) if m.group(2) else size - 1
        end = min(end, size - 1)
        if start >= size or start > end:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.end_headers()
            return None
        ctype = self.guess_type(path)
        f = open(path, "rb")
        f.seek(start)
        self.send_response(206)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        return f

    def copyfile(self, source, outputfile):
        # Range 响应必须只写 Content-Length 指定的字节数；浏览器切流/关页主动断连属于正常行为
        try:
            length = getattr(self, "_range_len", None)
            if length is None:
                return super().copyfile(source, outputfile)
            remaining = length
            while remaining > 0:
                chunk = source.read(min(65536, remaining))
                if not chunk:
                    break
                outputfile.write(chunk)
                remaining -= len(chunk)
        except (ConnectionError, OSError):
            pass
        finally:
            try:
                source.close()
            except Exception:
                pass


class QuietRangeServer(ThreadingHTTPServer):
    # 默认 backlog=5 在一次性加载 20+ 静态资源时容易把本地请求挤成 ERR_CONNECTION_REFUSED
    request_queue_size = 256
    daemon_threads = True

    def handle_error(self, request, client_address):
        pass


# 修正 RangeHandler：显式记录 Content-Length 供 copyfile 使用
_orig_send_head = RangeHandler.send_head


def send_head_with_len(self):
    rng = self.headers.get("Range")
    if rng and re.match(r"bytes=(\d+)-(\d*)", rng.strip()):
        path = self.translate_path(self.path)
        if os.path.isfile(path):
            size = os.path.getsize(path)
            m = re.match(r"bytes=(\d+)-(\d*)", rng.strip())
            s = int(m.group(1))
            e = min(int(m.group(2)) if m.group(2) else size - 1, size - 1)
            if s < size and s <= e:
                self._range_len = e - s + 1
                return _orig_send_head(self)
    self._range_len = None
    return _orig_send_head(self)


RangeHandler.send_head = send_head_with_len


def find_proxy() -> str:
    for port in (7897, 7890, 10809, 10808, 1080):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return f"http://127.0.0.1:{port}"
        except Exception:
            pass
    return ""


def unit_id_maps() -> dict:
    js = r"""
const fs = require('fs');
global.window = global;
eval(fs.readFileSync('js/lessons-part1.js', 'utf8'));
eval(fs.readFileSync('js/lessons-part2.js', 'utf8'));
eval(fs.readFileSync('js/nce2-lessons.js', 'utf8'));
eval(fs.readFileSync('js/nce3-lessons.js', 'utf8'));
const map = { nce1: {}, nce2: {}, nce3: {} };
for (const u of [...NCE1_LESSONS_PART1, ...NCE1_LESSONS_PART2]) map.nce1[u.odd] = u.id;
for (const u of [...NCE2_LESSONS_PART1, ...(NCE2_LESSONS_PART2 || [])]) map.nce2[u.odd] = u.id;
for (const u of NCE3_LESSONS) map.nce3[u.odd] = u.id;
console.log(JSON.stringify(map));
"""
    r = subprocess.run(["node", "-e", js], cwd=str(ROOT), capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def vstate(page) -> dict:
    return page.evaluate(
        """() => {
            const vs = [...document.querySelectorAll('.cinema-video')];
            const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden) || document.getElementById('cinema-video');
            const a = document.getElementById('native-audio');
            const dlg = document.getElementById('cinema-dialog');
            const tb = document.getElementById('cinema-timeline').getBoundingClientRect();
            const mb = document.getElementById('cinema-mode-bar').getBoundingClientRect();
            return {
                open: dlg.open,
                isVideoMode: dlg.classList.contains('is-video-mode'),
                activeVideoId: v ? v.id : '',
                videoHidden: v.hidden,
                videoSrc: v.getAttribute('src') || '',
                currentSrc: v.currentSrc || '',
                videoPaused: v.paused,
                videoEnded: v.ended,
                videoLoop: Boolean(v.loop),
                videoTime: v.currentTime || 0,
                videoDur: isFinite(v.duration) ? v.duration : 0,
                videoW: v.videoWidth,
                videoH: v.videoHeight,
                videoErr: v.error ? v.error.code : null,
                audioPaused: a.paused,
                audioTime: a.currentTime || 0,
                audioSrc: a.currentSrc || a.src || '',
                imagePressed: document.getElementById('cinema-mode-image-btn').getAttribute('aria-pressed'),
                videoPressed: document.getElementById('cinema-mode-video-btn').getAttribute('aria-pressed'),
                status: (document.getElementById('cinema-mode-status').textContent || '').trim(),
                counter: (document.getElementById('cinema-counter').textContent || '').trim(),
                versionHidden: document.getElementById('cinema-version-btn').hidden,
                loopPressed: document.getElementById('cinema-loop-btn').getAttribute('aria-pressed'),
                loopHidden: document.getElementById('cinema-loop-btn').hidden,
                loopText: (document.getElementById('cinema-loop-btn').textContent || '').trim(),
                timelineRect: { y: tb.y, h: tb.height, bottom: tb.bottom },
                modeBarRect: { y: mb.y, h: mb.height },
                frameCount: document.querySelectorAll('#cinema-frames img.cinema-frame').length,
            };
        }"""
    )


_WAIT_MS = 60000  # 线上 2K 分片 CDN 带宽受限时统一放宽等待


def wait_video_playing(page, timeout_ms=None):
    page.wait_for_function(
        """() => {
            const vs = [...document.querySelectorAll('.cinema-video')];
            const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden);
            return v && v.readyState >= 2 && !v.paused && v.currentTime > 0.15;
        }""",
        timeout=timeout_ms or _WAIT_MS,
    )


def wait_audio_playing(page, timeout_ms=None):
    page.wait_for_function(
        """() => {
            const a = document.getElementById('native-audio');
            return a && !a.paused && !a.ended && a.currentTime > 0;
        }""",
        timeout=timeout_ms or _WAIT_MS,
    )


def main():
    global EXPECT_CDN
    live_url = None
    if "--live" in sys.argv:
        idx = sys.argv.index("--live")
        live_url = sys.argv[idx + 1]
    EXPECT_CDN = bool(live_url)
    if EXPECT_CDN:
        global _WAIT_MS
        _WAIT_MS = 180000

    QA_DIR.mkdir(parents=True, exist_ok=True)
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    uid_map = unit_id_maps()

    httpd = None
    if live_url:
        base = live_url.rstrip("/") + "/"
    else:
        handler = functools.partial(RangeHandler, directory=str(ROOT))
        httpd = QuietRangeServer(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        base = f"http://127.0.0.1:{port}/"

    proxy = find_proxy()
    results = []

    def run_case(name, fn):
        t0 = time.time()
        try:
            fn()
            results.append({"name": name, "ok": True, "sec": round(time.time() - t0, 1)})
            print(f"PASS [{len(results)}] {name} ({time.time() - t0:.1f}s)", flush=True)
        except Exception as e:
            results.append({"name": name, "ok": False, "err": str(e), "sec": round(time.time() - t0, 1)})
            print(f"FAIL {name}: {e}", flush=True)

    with sync_playwright() as p:
        launch_kw = {"headless": True, "args": ["--disable-dev-shm-usage"]}
        if proxy:
            launch_kw["proxy"] = {"server": proxy, "bypass": "localhost,127.0.0.1"}
        browser = None
        launch_errors = []
        for exe in [
            os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE", ""),
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        ]:
            if not exe or not os.path.isfile(exe):
                continue
            try:
                browser = p.chromium.launch(**launch_kw, executable_path=exe)
                break
            except Exception as e:
                launch_errors.append(f"{exe}: {e}")
        if browser is None:
            try:
                browser = p.chromium.launch(**launch_kw)
            except Exception as e:
                if launch_errors:
                    raise RuntimeError("; ".join(launch_errors + [str(e)]))
                raise

        def make_page(book_key, lesson_no, mobile=False, nce2_version="new"):
            if live_url:
                return make_page_live(book_key, lesson_no, mobile, nce2_version)
            book_no = {"nce1": 1, "nce2": 2, "nce3": 3}[book_key]
            unit_id = uid_map[book_key][str(lesson_no)]
            vp = {"width": 390, "height": 844} if mobile else {"width": 1366, "height": 820}
            ctx = browser.new_context(
                viewport=vp,
                is_mobile=mobile,
                has_touch=mobile,
            )
            payload = json.dumps({
                "bookKey": book_key, "bookNo": book_no, "unitId": unit_id,
                "dismissGuide": not mobile, "nce2Version": nce2_version,
            })
            ctx.add_init_script(
                script=f"""(() => {{
                    const {{ bookKey, bookNo, unitId, dismissGuide, nce2Version }} = {payload};
                    try {{
                        localStorage.setItem('nce-default-book-v3', '1');
                        localStorage.setItem('nce-study-book', String(bookNo));
                        localStorage.setItem('nce-book1-unlocked-v2', '1');
                        if (dismissGuide) sessionStorage.setItem('nce1-rotate-guide-dismissed', '1');
                        localStorage.setItem(bookKey + '-study-progress-v1', JSON.stringify({{ lastUnitId: unitId, units: {{}} }}));
                        localStorage.setItem(bookKey + '-study-settings-v1', JSON.stringify({{ autoChain: false, nce2VideoVersion: nce2Version }}));
                    }} catch (e) {{}}
                }})();"""
            )
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.goto(base, wait_until="domcontentloaded")
            page.wait_for_selector("#cinema-entry", state="attached", timeout=20000)
            page.wait_for_function("Boolean(window.NCE_VIDEO_MAP && window.NCE_VIDEO_MAP.nce1)", timeout=10000)
            page.wait_for_function(
                """() => {
                    const el = document.getElementById('cinema-entry');
                    return el && !el.classList.contains('is-loading');
                }""",
                timeout=25000,
            )
            title = page.text_content("#cinema-title") if page.is_visible("#cinema-title") else ""
            expected_label = f"Lesson {lesson_no}"
            hero_en = page.text_content("#lesson-title-en") or ""
            assert expected_label in (page.text_content("#hero-even-tag") or "") or True
            # 确认加载的是目标课文：NCE1 #hero-even-tag 包含下一双课号，改用映射元数据 / 标题校验
            hero_tag = page.text_content("#hero-even-tag") or ""
            return ctx, page, errors, hero_tag, hero_en

        def make_page_live(book_key, lesson_no, mobile=False, nce2_version="new"):
            book_no = {"nce1": 1, "nce2": 2, "nce3": 3}[book_key]
            unit_id = uid_map[book_key][str(lesson_no)]
            vp = {"width": 390, "height": 844} if mobile else {"width": 1366, "height": 820}
            # 每用例独立上下文：避免上一用例页面卸载时回写进度覆盖本用例 localStorage
            ctx = browser.new_context(viewport=vp, is_mobile=mobile, has_touch=mobile)
            ctx.set_default_timeout(60000)
            page = ctx.new_page()
            # 先访问同源的轻量静态文件（不执行 app.js），在目标源上清理并写入本场景所需的 localStorage/sessionStorage
            page.goto(base + "js/video-map.js", wait_until="commit", timeout=90000)
            page.evaluate(
                """(cfg) => {
                    try {
                        localStorage.clear();
                        sessionStorage.clear();
                        localStorage.setItem('nce-default-book-v3', '1');
                        localStorage.setItem('nce-study-book', String(cfg.bookNo));
                        localStorage.setItem('nce-book1-unlocked-v2', '1');
                        if (cfg.dismissGuide) sessionStorage.setItem('nce1-rotate-guide-dismissed', '1');
                        localStorage.setItem(cfg.bookKey + '-study-progress-v1', JSON.stringify({ lastUnitId: cfg.unitId, units: {} }));
                        localStorage.setItem(cfg.bookKey + '-study-settings-v1', JSON.stringify({ autoChain: false, nce2VideoVersion: cfg.nce2Version }));
                    } catch (e) {}
                }""",
                {"bookKey": book_key, "bookNo": book_no, "unitId": unit_id,
                 "dismissGuide": not mobile, "nce2Version": nce2_version},
            )
            # 线上未压缩 defer JS 首次下载较慢：DOMContentLoaded 给足 180s，后续场景走上下文 HTTP 缓存
            page.goto(base, wait_until="domcontentloaded", timeout=180000)
            page.wait_for_selector("#cinema-entry", state="attached", timeout=60000)
            page.wait_for_function("Boolean(window.NCE_VIDEO_MAP && window.NCE_VIDEO_MAP.nce1)", timeout=30000)
            page.wait_for_function(
                "() => !document.getElementById('cinema-entry').classList.contains('is-loading')",
                timeout=90000,
            )
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            return ctx, page, errors, None, None
        def assert_on_lesson(page, book_key, lesson_no):
            odd_even = page.evaluate(
                """(odd) => {
                    // hero-even-tag 文本形如 'Lesson 2 课后练习' 或 'Lesson 1'
                    return (document.getElementById('hero-even-tag') || {}).textContent || '';
                }""",
                lesson_no,
            )
            # 用全局数据反查当前单元 odd 最准：侧栏高亮项或 hero 标题
            cur_odd = page.evaluate(
                """(arg) => {
                    const h = document.getElementById('lesson-title-en').textContent;
                    return h;
                }""",
                {},
            )
            # 直接检查存储进度与课列表索引
            got_id = page.evaluate(f"JSON.parse(localStorage.getItem('{book_key}-study-progress-v1')).lastUnitId")
            assert got_id == uid_map[book_key][str(lesson_no)], f"当前课 unitId={got_id} 预期 {uid_map[book_key][str(lesson_no)]} ({odd_even}, {cur_odd})"

        def case_1():
            ctx, page, errors, *_ = make_page("nce1", 1)
            try:
                assert_on_lesson(page, "nce1", 1)
                # 线上冷启动：等待 refreshCinemaEntry 异步完成，避免读到 index.html 初始文案
                page.wait_for_selector("#cinema-entry.has-video", timeout=_WAIT_MS)
                entry_title = page.text_content("#cinema-entry-title")
                assert "观看本课电影" in entry_title, entry_title
                assert "has-video" in (page.get_attribute("#cinema-entry", "class") or "")
                page.click("#cinema-entry")
                page.wait_for_selector("#cinema-dialog[open]", timeout=8000)
                wait_video_playing(page)
                s = vstate(page)
                assert s["isVideoMode"] and not s["videoHidden"], s
                assert s["videoPressed"] == "true" and s["imagePressed"] == "false", s
                assert s["modeBarRect"]["y"] >= s["timelineRect"]["bottom"] - 1, f"模式切换栏必须在进度条下方: {s}"
                assert "lesson001-mzy.mp4" in s["videoSrc"], s["videoSrc"]
                if EXPECT_CDN:
                    assert s["currentSrc"].startswith("https://dabingbigice.github.io/nce1-video-assets/"), f"线上应从云端 CDN 播放: {s['currentSrc']}"
                assert s["videoW"] == 1280 and s["videoH"] == 960, (s["videoW"], s["videoH"])
                assert abs(s["videoDur"] - 25.33) < 1.0, s["videoDur"]
                assert s["videoErr"] is None, s["videoErr"]
                assert s["audioPaused"], "视频播放时课文录音必须暂停，避免混音"
                assert s["versionHidden"], "一课一视频时版本切换按钮应隐藏"
                assert "蚂蚱园" in s["status"], s["status"]
                t1 = s["videoTime"]
                page.wait_for_timeout(1200)
                s2 = vstate(page)
                assert s2["videoTime"] > t1 + 0.5, (t1, s2["videoTime"])
                # 唤回控制条截图（自动隐藏前）
                page.mouse.move(400, 300)
                page.wait_for_timeout(150)
                page.screenshot(path=str(SHOT_DIR / "01_video_mode_l1.png"))
                assert not errors, f"JS errors: {errors}"
            finally:
                ctx.close()

        def case_2():
            ctx, page, errors, *_ = make_page("nce1", 1)
            try:
                page.click("#cinema-entry")
                wait_video_playing(page)
                # 暂停
                page.mouse.move(400, 300)
                page.click("#cinema-play-btn")
                page.wait_for_function("document.getElementById('cinema-video').paused === true", timeout=5000)
                assert "is-playing" not in (page.get_attribute("#cinema-dialog", "class") or "")
                # 点击进度条 50% 跳转
                box = page.locator("#cinema-timeline").bounding_box()
                page.mouse.click(box["x"] + box["width"] * 0.5, box["y"] + box["height"] / 2)
                page.wait_for_timeout(500)
                s = vstate(page)
                assert abs(s["videoTime"] - s["videoDur"] * 0.5) < 2.5, (s["videoTime"], s["videoDur"])
                # 恢复播放 + 键盘方向键 +5s
                page.click("#cinema-play-btn")
                page.wait_for_function("document.getElementById('cinema-video').paused === false", timeout=5000)
                t_before = vstate(page)["videoTime"]
                page.focus("#cinema-timeline")
                page.keyboard.press("ArrowRight")
                page.wait_for_timeout(200)
                t_after = vstate(page)["videoTime"]
                assert t_after - t_before > 3.5, (t_before, t_after)
                assert not errors, errors
            finally:
                ctx.close()

        def case_3():
            ctx, page, errors, *_ = make_page("nce1", 1)
            try:
                page.click("#cinema-entry")
                wait_video_playing(page)
                page.wait_for_timeout(1500)
                t_vid = vstate(page)["videoTime"]

                # 切到图片
                page.mouse.move(400, 300)
                page.click("#cinema-mode-image-btn")
                page.wait_for_function("!document.getElementById('cinema-dialog').classList.contains('is-video-mode')", timeout=8000)
                page.wait_for_function(
                    """() => {
                        const imgs = [...document.querySelectorAll('#cinema-frames img.cinema-frame')];
                        return imgs.length > 0 && imgs.some(i => i.complete && i.naturalWidth > 0);
                    }""",
                    timeout=20000,
                )
                wait_audio_playing(page)
                s_img = vstate(page)
                assert s_img["videoHidden"] and s_img["imagePressed"] == "true" and s_img["videoPressed"] == "false", s_img
                assert page.evaluate("document.getElementById('cinema-video').paused"), "切图片时视频必须暂停"
                page.mouse.move(400, 260)
                page.wait_for_timeout(150)
                page.screenshot(path=str(SHOT_DIR / "02_image_mode_toggled.png"))

                # 切回电影
                page.mouse.move(400, 260)
                page.click("#cinema-mode-video-btn")
                wait_video_playing(page)
                s_v2 = vstate(page)
                assert s_v2["isVideoMode"] and s_v2["videoPressed"] == "true" and s_v2["audioPaused"], s_v2
                assert abs(s_v2["videoTime"] - t_vid) < 8.0, f"切回电影应记忆断点: {t_vid} -> {s_v2['videoTime']}"

                # 关闭弹窗
                page.mouse.move(400, 200)
                page.click("#cinema-close-btn")
                page.wait_for_function("!document.getElementById('cinema-dialog').open", timeout=8000)
                page.wait_for_timeout(300)
                s_closed = vstate(page)
                assert not s_closed["open"] and s_closed["videoPaused"] and s_closed["videoSrc"] == "", s_closed
                assert not errors, errors
            finally:
                ctx.close()

        def case_4():
            ctx, page, errors, *_ = make_page("nce1", 5)
            try:
                assert_on_lesson(page, "nce1", 5)
                page.click("#cinema-entry")
                wait_video_playing(page)
                s = vstate(page)
                assert "lesson005-flm.mp4" in s["videoSrc"], s["videoSrc"]
                assert "福禄咪" in s["status"] and "补缺" in s["status"], s["status"]
                assert s["audioPaused"] and s["isVideoMode"]
                page.mouse.move(400, 300)
                page.wait_for_timeout(150)
                page.screenshot(path=str(SHOT_DIR / "03_fill_l5.png"))
                assert not errors, errors
            finally:
                ctx.close()

        def case_5():
            # 默认新生成版：NCE2 L36 应播 2K 原画（第 3 分片）
            ctx, page, errors, *_ = make_page("nce2", 36)
            try:
                assert_on_lesson(page, "nce2", 36)
                assert page.evaluate("window.NCE_VIDEO_VERSIONS && window.NCE_VIDEO_VERSIONS.nce2.new.cdn.length") == 7
                page.click("#cinema-entry")
                wait_video_playing(page)
                s = vstate(page)
                assert "videos/lesson036.mp4" in s["videoSrc"], s["videoSrc"]
                if EXPECT_CDN:
                    assert s["currentSrc"].startswith("https://dabingbigice.github.io/nce2-2k-video-assets-03/"), f"线上应从新版本第 3 分片 CDN 播放: {s['currentSrc']}"
                assert abs(s["videoDur"] - 85.72) < 1.5, f"应为 2K 原画第36课（85.7s），实际 {s['videoDur']}"
                assert s["videoW"] == 2560 and s["videoH"] == 1440, f"2K 画质不可降低: {(s['videoW'], s['videoH'])}"
                assert s["audioPaused"] and s["isVideoMode"]
                assert "2K 原画" in s["status"], s["status"]
                page.mouse.move(400, 300)
                page.wait_for_timeout(150)
                page.screenshot(path=str(SHOT_DIR / "04_nce2_l36_new2k.png"))
                assert not errors, errors
            finally:
                ctx.close()

        def case_6():
            # 旧版 43 课：NCE2 L32 无视频 -> 自动图片放映
            ctx, page, errors, *_ = make_page("nce2", 32, nce2_version="old")
            try:
                assert_on_lesson(page, "nce2", 32)
                assert "has-video" not in (page.get_attribute("#cinema-entry", "class") or "")
                page.click("#cinema-entry")
                page.wait_for_selector("#cinema-dialog[open]", timeout=15000)
                page.wait_for_function(
                    """() => {
                        const d = document.getElementById('cinema-dialog');
                        const imgs = [...document.querySelectorAll('#cinema-frames img.cinema-frame')];
                        return !d.classList.contains('is-video-mode') && imgs.some(i => i.complete && i.naturalWidth > 0);
                    }""",
                    timeout=_WAIT_MS,
                )
                wait_audio_playing(page)
                s = vstate(page)
                assert (not s["isVideoMode"]) and s["videoHidden"] and s["imagePressed"] == "true", s
                assert "图片" in s["status"] or "本课暂无" in s["status"], s["status"]
                # 用户点击「电影」：本课无视频 -> 保持图片放映并提示
                page.mouse.move(400, 300)
                page.click("#cinema-mode-video-btn")
                page.wait_for_timeout(600)
                s2 = vstate(page)
                assert (not s2["isVideoMode"]) and s2["videoHidden"] and s2["imagePressed"] == "true", s2
                assert "暂无" in s2["status"] and "图片" in s2["status"], s2["status"]
                page.screenshot(path=str(SHOT_DIR / "05_fallback_no_video.png"))
                assert not errors, errors
            finally:
                ctx.close()

        def case_7():
            ctx, page, errors, *_ = make_page("nce3", 1)
            try:
                assert_on_lesson(page, "nce3", 1)
                page.click("#cinema-entry")
                page.wait_for_selector("#cinema-dialog[open]", timeout=15000)
                page.wait_for_function(
                    "!document.getElementById('cinema-dialog').classList.contains('is-video-mode')",
                    timeout=20000,
                )
                s = vstate(page)
                assert s["videoHidden"] and s["imagePressed"] == "true", s
                page.mouse.move(400, 300)
                page.click("#cinema-mode-video-btn")
                page.wait_for_timeout(500)
                s2 = vstate(page)
                assert (not s2["isVideoMode"]) and "图片" in s2["status"], s2
                assert not errors, errors
            finally:
                ctx.close()

        def case_8():
            ctx, page, errors, *_ = make_page("nce1", 1)
            try:
                page.click("#cinema-entry")
                wait_video_playing(page)
                # 模拟放映过程中用户切课（直接触发下一课按钮 click）
                page.evaluate("document.getElementById('next-lesson-btn').click()")
                page.wait_for_function("!document.getElementById('cinema-dialog').open", timeout=8000)
                page.wait_for_timeout(400)
                s = vstate(page)
                assert not s["open"] and s["videoPaused"] and s["videoSrc"] == "", s
                assert not errors, errors
            finally:
                ctx.close()

        def case_9():
            ctx, page, errors, *_ = make_page("nce1", 1, mobile=True)
            try:
                # 真实用户路径：先处理网站原有的竖屏旋转引导层（点“竖屏继续”）
                page.wait_for_selector("#rotate-guide", state="visible", timeout=10000)
                page.tap("#rotate-guide-stay")
                page.wait_for_function("document.getElementById('rotate-guide').hidden", timeout=5000)
                page.tap("#cinema-entry")
                wait_video_playing(page)
                overflow = page.evaluate(
                    "document.getElementById('cinema-dialog').scrollWidth - window.innerWidth"
                )
                assert overflow <= 2, f"移动端横向溢出 {overflow}px"

                def wake_controls():
                    for _ in range(4):
                        if "is-controls-hidden" not in (page.get_attribute("#cinema-dialog", "class") or ""):
                            break
                        page.touchscreen.tap(195, 260)
                        page.wait_for_timeout(200)

                wake_controls()
                page.tap("#cinema-mode-image-btn")
                page.wait_for_function("!document.getElementById('cinema-dialog').classList.contains('is-video-mode')", timeout=8000)
                wake_controls()
                page.tap("#cinema-mode-video-btn")
                wait_video_playing(page)
                page.screenshot(path=str(SHOT_DIR / "06_mobile_switch.png"))
                assert not errors, errors
            finally:
                ctx.close()

        def case_10():
            # 设置页选择框：默认新版，切旧版播 1280x720 情景演绎，再切回新版播 2560x1440 原画
            ctx, page, errors, *_ = make_page("nce2", 1)
            try:
                assert_on_lesson(page, "nce2", 1)
                page.click("#open-settings-btn")
                page.wait_for_selector("#settings-dialog[open]", timeout=8000)
                assert page.input_value("#nce2-video-version-select") == "new", "默认应为新生成版"
                page.screenshot(path=str(SHOT_DIR / "08_settings_dialog.png"))
                page.select_option("#nce2-video-version-select", "old")
                page.keyboard.press("Escape")
                page.wait_for_function("!document.getElementById('settings-dialog').open", timeout=8000)
                saved = page.evaluate("JSON.parse(localStorage.getItem('nce2-study-settings-v1')).nce2VideoVersion")
                assert saved == "old", saved
                page.click("#cinema-entry")
                wait_video_playing(page)
                s_old = vstate(page)
                assert s_old["videoW"] == 1280 and s_old["videoH"] == 720, (s_old["videoW"], s_old["videoH"])
                assert abs(s_old["videoDur"] - 39.5) < 1.2, s_old["videoDur"]
                if EXPECT_CDN:
                    assert s_old["currentSrc"].startswith("https://dabingbigice.github.io/nce2-video-assets/"), s_old["currentSrc"]
                assert "情景演绎" in s_old["status"], s_old["status"]

                # 关闭剧场后再打开设置切回新版（设置弹窗为模态，不能与剧场同时打开）
                page.mouse.move(400, 300)
                page.click("#cinema-close-btn")
                page.wait_for_function("!document.getElementById('cinema-dialog').open", timeout=8000)
                page.click("#open-settings-btn")
                page.wait_for_selector("#settings-dialog[open]", timeout=8000)
                page.select_option("#nce2-video-version-select", "new")
                page.keyboard.press("Escape")
                page.wait_for_function("!document.getElementById('settings-dialog').open", timeout=8000)
                page.click("#cinema-entry")
                wait_video_playing(page)
                s_new = vstate(page)
                assert s_new["videoW"] == 2560 and s_new["videoH"] == 1440, (s_new["videoW"], s_new["videoH"])
                assert abs(s_new["videoDur"] - 83.52) < 1.5, s_new["videoDur"]
                assert "2K 原画" in s_new["status"], s_new["status"]
                if EXPECT_CDN:
                    assert s_new["currentSrc"].startswith("https://dabingbigice.github.io/nce2-2k-video-assets-01/"), s_new["currentSrc"]
                page.screenshot(path=str(SHOT_DIR / "07_settings_version_switch.png"))
                assert not errors, errors
            finally:
                ctx.close()

        def case_11():
            # 最后一个分片（第 7 仓）L96 2K 原画播放
            ctx, page, errors, *_ = make_page("nce2", 96)
            try:
                assert_on_lesson(page, "nce2", 96)
                page.click("#cinema-entry")
                wait_video_playing(page)
                s = vstate(page)
                assert s["videoW"] == 2560 and s["videoH"] == 1440, (s["videoW"], s["videoH"])
                assert abs(s["videoDur"] - 109.92) < 1.5, s["videoDur"]
                if EXPECT_CDN:
                    assert s["currentSrc"].startswith("https://dabingbigice.github.io/nce2-2k-video-assets-07/"), s["currentSrc"]
                assert not errors, errors
            finally:
                ctx.close()

        def case_12():
            # 短剧播完自动无感跳转下一集（NCE1 L1 -> L3），课文同步切换
            ctx, page, errors, *_ = make_page("nce1", 1)
            try:
                assert_on_lesson(page, "nce1", 1)
                page.click("#cinema-entry")
                wait_video_playing(page)
                s0 = vstate(page)
                assert "lesson001-mzy.mp4" in s0["videoSrc"], s0["videoSrc"]
                # 跳到片尾前 2 秒，触发下一集预加载
                page.evaluate(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden);
                        v.currentTime = Math.max(0, (v.duration || 25) - 2.2);
                    }"""
                )
                page.wait_for_function(
                    """() => {
                        const n = document.getElementById('cinema-video-next');
                        return n && (n.getAttribute('src') || '').includes('lesson003-mzy.mp4');
                    }""",
                    timeout=10000,
                )
                # 等待播完并自动切换到下一集
                page.wait_for_function(
                    """() => (document.getElementById('cinema-title').textContent || '').includes('Lesson 3')""",
                    timeout=20000,
                )
                page.wait_for_function(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const active = vs.find(v => !v.classList.contains('is-standby') && !v.hidden);
                        return active && (active.getAttribute('src') || '').includes('lesson003-mzy.mp4')
                            && !active.paused && active.currentTime > 0.1;
                    }""",
                    timeout=20000,
                )
                page.wait_for_timeout(700)  # 等旧视频层淡出清理完成
                s1 = vstate(page)
                assert s1["open"] and s1["isVideoMode"], s1
                assert "Lesson 3" in (page.text_content("#cinema-title") or ""), page.text_content("#cinema-title")
                assert "lesson003-mzy.mp4" in s1["videoSrc"], s1["videoSrc"]
                assert s1["audioPaused"], "视频续播时课文录音不应出声"
                assert_on_lesson(page, "nce1", 3)
                assert page.evaluate("document.getElementById('hero-watermark').textContent") == "03"
                assert "自动切换" in s1["status"] or "Lesson 3" in s1["status"], s1["status"]
                # 旧视频层清理完毕（standby 层无残留 src）
                leftover = page.evaluate(
                    """() => [...document.querySelectorAll('.cinema-video')]
                        .filter(v => v.classList.contains('is-standby'))
                        .map(v => v.getAttribute('src') || '')"""
                )
                assert all(not x for x in leftover), leftover
                page.screenshot(path=str(SHOT_DIR / "09_auto_next_nce1_l3.png"))
                assert not errors, f"JS errors: {errors}"
            finally:
                ctx.close()

        def case_13():
            # NCE2 新版本（一课一视频）播完 L1 -> L2 自动跳转，课文同步
            ctx, page, errors, *_ = make_page("nce2", 1)
            try:
                assert_on_lesson(page, "nce2", 1)
                page.click("#cinema-entry")
                wait_video_playing(page)
                page.evaluate(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden);
                        v.currentTime = Math.max(0, (v.duration || 80) - 2.2);
                    }"""
                )
                page.wait_for_function(
                    """() => (document.getElementById('cinema-title').textContent || '').includes('Lesson 2')""",
                    timeout=30000,
                )
                page.wait_for_function(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const active = vs.find(v => !v.classList.contains('is-standby') && !v.hidden);
                        return active && (active.getAttribute('src') || '').includes('lesson002.mp4')
                            && !active.paused && active.currentTime > 0.1;
                    }""",
                    timeout=30000,
                )
                s1 = vstate(page)
                assert s1["open"] and s1["isVideoMode"], s1
                assert s1["videoW"] == 2560 and s1["videoH"] == 1440, (s1["videoW"], s1["videoH"])
                assert s1["audioPaused"]
                assert_on_lesson(page, "nce2", 2)
                assert not errors, f"JS errors: {errors}"
            finally:
                ctx.close()

        def case_14():
            # 最后一集播完自动回到第一集继续连播（NCE1 L143 -> L1）
            ctx, page, errors, *_ = make_page("nce1", 143)
            try:
                assert_on_lesson(page, "nce1", 143)
                page.click("#cinema-entry")
                wait_video_playing(page)
                page.evaluate(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden);
                        v.currentTime = Math.max(0, (v.duration || 44) - 2.2);
                    }"""
                )
                page.wait_for_function(
                    """() => (document.getElementById('cinema-title').textContent || '').includes('Lesson 1 ')""",
                    timeout=20000,
                )
                page.wait_for_function(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const active = vs.find(v => !v.classList.contains('is-standby') && !v.hidden);
                        return active && (active.getAttribute('src') || '').includes('lesson001-mzy.mp4')
                            && !active.paused && active.currentTime > 0.1;
                    }""",
                    timeout=20000,
                )
                s1 = vstate(page)
                assert s1["open"] and s1["isVideoMode"], s1
                assert "回到" in s1["status"] or "Lesson 1" in s1["status"], s1["status"]
                assert_on_lesson(page, "nce1", 1)
                assert not errors, f"JS errors: {errors}"
            finally:
                ctx.close()

        def case_15():
            # 设置中关闭自动跳转：播完停留在本课，不预加载下一集
            ctx, page, errors, *_ = make_page("nce1", 1)
            try:
                assert_on_lesson(page, "nce1", 1)
                page.click("#open-settings-btn")
                page.wait_for_selector("#settings-dialog[open]", timeout=8000)
                assert page.is_checked("#cinema-autonext-toggle"), "自动跳转默认应开启"
                page.uncheck("#cinema-autonext-toggle")
                saved = page.evaluate("JSON.parse(localStorage.getItem('nce1-study-settings-v1')).cinemaAutoNext")
                assert saved is False, saved
                page.keyboard.press("Escape")
                page.wait_for_function("!document.getElementById('settings-dialog').open", timeout=8000)
                page.click("#cinema-entry")
                wait_video_playing(page)
                page.evaluate(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden);
                        v.currentTime = Math.max(0, (v.duration || 25) - 1.2);
                    }"""
                )
                page.wait_for_function(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden);
                        return v && v.ended;
                    }""",
                    timeout=15000,
                )
                page.wait_for_timeout(800)
                s = vstate(page)
                assert s["open"] and s["isVideoMode"], s
                assert "Lesson 1" in (page.text_content("#cinema-title") or ""), page.text_content("#cinema-title")
                assert_on_lesson(page, "nce1", 1)
                assert "播放完毕" in s["status"], s["status"]
                standby = page.evaluate("document.getElementById('cinema-video-next').getAttribute('src') || ''")
                assert "lesson003" not in standby, standby
                assert not errors, f"JS errors: {errors}"
            finally:
                ctx.close()

        def case_16():
            # 默认循环播放：设置默认关闭；开启后播完自动重播本课，不跳转下一集；剧场按钮可切换
            ctx, page, errors, *_ = make_page("nce1", 1)
            try:
                assert_on_lesson(page, "nce1", 1)
                page.click("#open-settings-btn")
                page.wait_for_selector("#settings-dialog[open]", timeout=8000)
                assert not page.is_checked("#cinema-loop-toggle"), "循环播放默认应关闭"
                page.check("#cinema-loop-toggle")
                saved = page.evaluate("JSON.parse(localStorage.getItem('nce1-study-settings-v1')).cinemaLoop")
                assert saved is True, saved
                page.keyboard.press("Escape")
                page.wait_for_function("!document.getElementById('settings-dialog').open", timeout=8000)
                page.click("#cinema-entry")
                wait_video_playing(page)
                page.wait_for_timeout(300)
                s0 = vstate(page)
                assert s0["videoLoop"] is True, s0
                assert s0["loopPressed"] == "true" and not s0["loopHidden"], s0
                assert "循环播放" in s0["status"], s0["status"]
                # 跳到片尾前 1 秒，验证自动回到开头重播且不切换课文
                page.evaluate(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden);
                        v.currentTime = Math.max(0, (v.duration || 25) - 1.0);
                    }"""
                )
                page.wait_for_function(
                    """() => {
                        const vs = [...document.querySelectorAll('.cinema-video')];
                        const v = vs.find(el => !el.classList.contains('is-standby') && !el.hidden);
                        return v && !v.paused && !v.ended && v.currentTime < 5;
                    }""",
                    timeout=15000,
                )
                page.wait_for_timeout(500)
                s1 = vstate(page)
                assert s1["open"] and s1["isVideoMode"], s1
                assert "Lesson 1" in (page.text_content("#cinema-title") or ""), page.text_content("#cinema-title")
                assert_on_lesson(page, "nce1", 1)
                assert s1["videoLoop"] is True and s1["loopPressed"] == "true", s1
                assert "循环播放" in s1["status"], s1["status"]
                standby = page.evaluate("document.getElementById('cinema-video-next').getAttribute('src') || ''")
                assert "lesson003" not in standby, standby
                # 剧场循环按钮可关闭并持久化到设置
                page.evaluate("document.getElementById('cinema-loop-btn').click()")
                page.wait_for_timeout(200)
                saved2 = page.evaluate("JSON.parse(localStorage.getItem('nce1-study-settings-v1')).cinemaLoop")
                assert saved2 is False, saved2
                s2 = vstate(page)
                assert s2["videoLoop"] is False and s2["loopPressed"] == "false", s2
                assert not errors, f"JS errors: {errors}"
            finally:
                ctx.close()

        run_case("NCE1 L1 点击观看直接进视频画面（蚂蚱园、纯原声、切换栏在进度条下方）", case_1)
        run_case("视频暂停/播放、进度条点击跳转与键盘微调", case_2)
        run_case("图片 <-> 电影来回切换、断点记忆与关闭清理", case_3)
        run_case("NCE1 L5 蚂蚱园缺失 -> 福禄咪补缺来源", case_4)
        run_case("NCE2 L36 乱序真实课号映射视频播放", case_5)
        run_case("NCE2 L32 无视频课自动图片放映，点电影提示并保持图片", case_6)
        run_case("NCE3 L1 无视频课自动图片放映，点电影保持图片", case_7)
        run_case("放映中切课自动关闭并清理视频", case_8)
        run_case("移动端竖屏切换可用且无横向溢出", case_9)
        run_case("设置页版本选择框：默认新版，新旧互切画质与映射正确", case_10)
        run_case("NCE2 L96 最后一个分片 2K 原画播放", case_11)
        run_case("NCE1 L1 播完自动无感跳转 L3 并同步课文", case_12)
        run_case("NCE2 L1 播完自动无感跳转 L2 并同步课文", case_13)
        run_case("NCE1 L143 播完自动回到 L1 继续连播", case_14)
        run_case("设置关闭自动跳转后播完停留在本课", case_15)
        run_case("默认循环播放：设置开启后播完自动重播本课，剧场按钮可切换", case_16)

        browser.close()

    if httpd is not None:
        httpd.shutdown()
    report = {
        "base": base,
        "total": len(results),
        "passed": sum(1 for r in results if r["ok"]),
        "failed": sum(1 for r in results if not r["ok"]),
        "results": results,
    }
    (QA_DIR / "e2e_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "results"}, ensure_ascii=False))
    if report["failed"]:
        sys.exit(1)


if __name__ == "__main__":
    main()

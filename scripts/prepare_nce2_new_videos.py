#!/usr/bin/env python3
"""新概念第二册「分课」96 课 2K 原画短视频：逐字节原样复制 -> 7 个 GitHub Pages 分片 -> 版本映射。

硬约束（用户 2026-12-26 明确要求）：
  - 不转码、不降采样、不重封装、不修改任何原始视频字节（只做 MD5 校验后复制）
  - 空间不够就多开仓库（每片 < 950MB，接近塞满但留在 GitHub Pages 1GB 上限内）
  - 单文件最大 95.4MB < GitHub 100MB 限制

用法：
  python scripts/prepare_nce2_new_videos.py prepare   # 复制原片 + 生成海报 + 分片 + 映射 JS
  python scripts/prepare_nce2_new_videos.py report    # 校验原片字节一致并打印分片报告
"""
from __future__ import annotations

import concurrent.futures as futures
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(r"D:\nce1-study-hub")
SRC_DIR = Path(r"D:\抖音下载\新概念英语第2册\分课")
LOCAL_RAW_DIR = ROOT / "video" / "douyin-source-nce2-new"
LOCAL_WEB_DIR = ROOT / "video" / "douyin-web" / "nce2-new"
WORK_ROOT = Path(r"D:\nce2-2k-video-assets")
MAP_JS = ROOT / "js" / "video-map-nce2-new.js"

SHARD_COUNT = 7
SHARD_TARGET_MB = 950.0  # 单仓上限目标（GitHub Pages 1GB 内留安全余量）
REPOS = [f"nce2-2k-video-assets-{i:02d}" for i in range(1, SHARD_COUNT + 1)]
SHARD_DIRS = [WORK_ROOT / name for name in REPOS]
CDN_BASES = [f"https://dabingbigice.github.io/{name}/" for name in REPOS]
LOCAL_BASE = "video/douyin-web/nce2-new/"


def md5(path: Path) -> str:
    h = hashlib.md5()
    with open(path, "rb") as fp:
        for chunk in iter(lambda: fp.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def probe(path: Path) -> dict:
    r = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries",
         "stream=codec_type,codec_name,width,height,r_frame_rate:format=duration,size",
         "-of", "json", str(path)],
        capture_output=True, text=True, encoding="utf-8", errors="replace", check=True,
    )
    j = json.loads(r.stdout)
    v = next(s for s in j["streams"] if s["codec_type"] == "video")
    a = next((s for s in j["streams"] if s["codec_type"] == "audio"), None)
    return {
        "duration": round(float(j["format"]["duration"]), 3),
        "w": int(v["width"]), "h": int(v["height"]),
        "vcodec": v["codec_name"], "acodec": a["codec_name"] if a else "",
        "size": int(j["format"]["size"]),
    }


def scan_sources() -> list[dict]:
    files = sorted(f for f in os.listdir(SRC_DIR) if f.lower().endswith(".mp4"))
    items = []
    for f in files:
        m = re.match(r"第(\d+)课\s+(.*)\.mp4$", f)
        if not m:
            raise ValueError(f"文件名无法解析课号: {f}")
        lesson = int(m.group(1))
        src = SRC_DIR / f
        p = probe(src)
        items.append({
            "lesson": lesson, "name": f, "src": src,
            "file": f"videos/lesson{lesson:03d}.mp4",
            "poster": f"posters/lesson{lesson:03d}.jpg",
            "duration": p["duration"], "w": p["w"], "h": p["h"],
            "vcodec": p["vcodec"], "acodec": p["acodec"], "size": p["size"],
        })
    items.sort(key=lambda x: x["lesson"])
    lessons = [x["lesson"] for x in items]
    assert lessons == list(range(1, 97)), f"课号非 1..96 全覆盖: {lessons}"
    # 连续课号、最小化最大分片体积的动态规划（7 仓尽量塞满且均衡，每片 < 950MB）
    sizes = [x["size"] / 1048576 for x in items]
    n = len(items)
    inf = 1e18
    dp = [[inf] * (n + 1) for _ in range(SHARD_COUNT + 1)]
    pre = [[0] * (n + 1) for _ in range(SHARD_COUNT + 1)]
    dp[0][0] = 0.0
    for k in range(1, SHARD_COUNT + 1):
        for i in range(1, n + 1):
            s = 0.0
            for j in range(i, 0, -1):
                s += sizes[j - 1]
                cand = max(dp[k - 1][j - 1], s)
                if cand < dp[k][i]:
                    dp[k][i] = cand
                    pre[k][i] = j - 1
    assert dp[SHARD_COUNT][n] < SHARD_TARGET_MB, f"单仓预估 {dp[SHARD_COUNT][n]:.1f}MB 超过 {SHARD_TARGET_MB}MB"
    cuts: list[tuple[int, int]] = []
    i = n
    for k in range(SHARD_COUNT, 0, -1):
        j = pre[k][i]
        cuts.append((j + 1, i))
        i = j
    cuts.reverse()
    for r, (start, end) in enumerate(cuts):
        for idx in range(start - 1, end):
            items[idx]["r"] = r
    return items


def reorganize_existing(items: list[dict]) -> None:
    """把早期 10 分片布局的已复制文件搬到新的 7 分片位置，避免重复复制 5.7GB。"""
    import shutil
    target = {it["file"]: (it["r"], SHARD_DIRS[it["r"]] / it["file"]) for it in items}
    target.update({it["poster"]: (it["r"], SHARD_DIRS[it["r"]] / it["poster"]) for it in items})
    backup = ROOT / ".workbuddy" / "nce2_old_shards_backup"
    moved = 0
    for d in sorted(WORK_ROOT.glob("nce2-2k-video-assets-*")) if WORK_ROOT.exists() else []:
        if not d.is_dir():
            continue
        for sub in ("videos", "posters"):
            folder = d / sub
            if not folder.exists():
                continue
            for p in list(folder.iterdir()):
                if not p.is_file():
                    continue
                rel = f"{sub}/{p.name}"
                want_r, dst = target.get(rel, (None, None))
                if dst is None:
                    fallback = backup / d.name / sub / p.name
                    fallback.parent.mkdir(parents=True, exist_ok=True)
                    shutil.move(str(p), str(fallback))
                    moved += 1
                    continue
                if p.resolve() == dst.resolve():
                    continue
                dst.parent.mkdir(parents=True, exist_ok=True)
                if dst.exists():
                    fallback = backup / d.name / sub / p.name
                    fallback.parent.mkdir(parents=True, exist_ok=True)
                    shutil.move(str(p), str(fallback))
                else:
                    shutil.move(str(p), str(dst))
                moved += 1
    if moved:
        print(f"已重排 {moved} 个既有文件到 {SHARD_COUNT} 个分片", flush=True)


def copy_and_poster(it: dict) -> dict:
    src: Path = it["src"]
    raw_dst = LOCAL_RAW_DIR / src.name
    shard_dir = SHARD_DIRS[it["r"]]
    shard_mp4 = shard_dir / it["file"]
    shard_poster = shard_dir / it["poster"]
    local_mp4 = LOCAL_WEB_DIR / it["file"]
    local_poster = LOCAL_WEB_DIR / it["poster"]

    raw_dst.parent.mkdir(parents=True, exist_ok=True)
    shard_mp4.parent.mkdir(parents=True, exist_ok=True)
    shard_poster.parent.mkdir(parents=True, exist_ok=True)
    local_mp4.parent.mkdir(parents=True, exist_ok=True)
    local_poster.parent.mkdir(parents=True, exist_ok=True)

    # 1) 工程内逐字节原样备份（校验 MD5 完全一致）
    if not (raw_dst.exists() and raw_dst.stat().st_size == src.stat().st_size and md5(raw_dst) == md5(src)):
        import shutil
        shutil.copy2(src, raw_dst)
    assert md5(raw_dst) == md5(src), f"原片复制字节不一致: {src.name}"

    # 2) 分片仓库内逐字节原样复制（绝不修改视频）
    if not (shard_mp4.exists() and shard_mp4.stat().st_size == src.stat().st_size and md5(shard_mp4) == md5(src)):
        import shutil
        shutil.copy2(raw_dst, shard_mp4)
    assert md5(shard_mp4) == md5(src), f"分片视频字节不一致: {shard_mp4}"

    # 3) 本地预览硬链接（不额外占空间）
    if not local_mp4.exists():
        os.link(shard_mp4, local_mp4)

    # 4) 生成海报（独立 jpg，不动原视频）
    if not (shard_poster.exists() and shard_poster.stat().st_size > 1024):
        t = min(12.0, max(1.0, it["duration"] * 0.18))
        r = subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-ss", f"{t:.2f}", "-i", str(raw_dst),
             "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", str(shard_poster)],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        if r.returncode != 0:
            raise RuntimeError(f"海报生成失败 {it['name']}: {r.stderr[-300:]}")
    if not local_poster.exists():
        os.link(shard_poster, local_poster)

    it["src_md5"] = md5(src)
    it["shard_md5"] = md5(shard_mp4)
    assert it["src_md5"] == it["shard_md5"], "MD5 不一致"
    return it


def write_meta(items: list[dict]) -> None:
    by_shard = {i: [] for i in range(SHARD_COUNT)}
    for it in items:
        by_shard[it["r"]].append(it)
    for r, lst in by_shard.items():
        if not lst:
            continue
        d = SHARD_DIRS[r]
        d.mkdir(parents=True, exist_ok=True)
        (d / ".nojekyll").write_text("", encoding="utf-8")
        (d / "index.html").write_text(
            f'<!doctype html><meta charset="utf-8"><title>{REPOS[r]}</title>'
            f'<h1>{REPOS[r]}</h1><p>NCE2 2K original short video assets (GitHub Pages).</p>\n',
            encoding="utf-8",
        )
        (d / "index.json").write_text(json.dumps({
            "book": "nce2", "version": "new", "shard": r, "count": len(lst),
            "videos": [{"file": x["file"], "poster": x["poster"], "lesson": x["lesson"],
                        "duration": x["duration"], "w": x["w"], "h": x["h"],
                        "size": x["size"], "md5": x.get("src_md5", "")} for x in lst],
        }, ensure_ascii=False, indent=2), encoding="utf-8")

    vmap = {}
    for it in items:
        vmap[str(it["lesson"])] = [{
            "id": f"lesson{it['lesson']:03d}-2k",
            "src": it["file"],
            "poster": it["poster"],
            "r": it["r"],
            "duration": it["duration"],
            "w": it["w"],
            "h": it["h"],
            "source": "新概念第二册·分课",
            "tag": "2K 原画",
        }]

    payload = {
        "version": "new",
        "cdn": CDN_BASES,
        "local": LOCAL_BASE,
        "map": vmap,
    }
    js = (
        "/* 自动生成：scripts/prepare_nce2_new_videos.py —— 新概念第二册分课 96 课 2K 原画（逐字节原样上传）\n"
        " * 不转码、不降采样；按课号顺序均衡分片到 7 个 GitHub Pages 仓库，每片 < 950MB。\n"
        " * 不要手工编辑；重新生成请运行 python scripts/prepare_nce2_new_videos.py prepare。\n"
        " */\n"
        "(function (global) {\n"
        "  global.NCE_VIDEO_VERSIONS = global.NCE_VIDEO_VERSIONS || {};\n"
        f"  global.NCE_VIDEO_VERSIONS.nce2 = global.NCE_VIDEO_VERSIONS.nce2 || {{}};\n"
        f"  global.NCE_VIDEO_VERSIONS.nce2.new = {json.dumps(payload, ensure_ascii=False, separators=(',', ':'))};\n"
        "})(typeof window !== \"undefined\" ? window : globalThis);\n"
    )
    MAP_JS.write_text(js, encoding="utf-8")
    print(f"已生成 {MAP_JS} ({len(js)} bytes)")


def cmd_prepare() -> None:
    t0 = time.time()
    items = scan_sources()
    print(f"扫描到 {len(items)} 课原片，总大小 {sum(x['size'] for x in items)/1048576:.1f} MB", flush=True)
    reorganize_existing(items)
    done = 0
    with futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(copy_and_poster, it): it for it in items}
        for fut in futures.as_completed(futs):
            it = futs[fut]
            r = fut.result()
            done += 1
            if done % 12 == 0 or done == len(items):
                print(f"[{done}/{len(items)}] 已复制校验（{time.time()-t0:.0f}s）", flush=True)
    write_meta(items)
    cmd_report()


def cmd_report() -> None:
    items = scan_sources()
    bad = []
    for it in items:
        for p in (LOCAL_RAW_DIR / it["name"], SHARD_DIRS[it["r"]] / it["file"]):
            if not p.exists() or p.stat().st_size != it["size"] or md5(p) != md5(it["src"]):
                bad.append(str(p))
    print(f"原片字节一致性校验: {len(items)*2 - len(bad)}/{len(items)*2} 通过")
    assert not bad, f"字节不一致: {bad[:5]}"
    by_shard = {i: [] for i in range(SHARD_COUNT)}
    for it in items:
        by_shard[it["r"]].append(it)
    for r, lst in by_shard.items():
        if lst:
            mb = sum(x["size"] for x in lst) / 1048576
            print(f"  {REPOS[r]}: {len(lst):2d} 课, {mb:6.1f} MB, L{lst[0]['lesson']:02d}-L{lst[-1]['lesson']:02d}")
    print(f"合计 {len(items)} 课 / {sum(x['size'] for x in items)/1048576:.1f} MB / {len([x for x in by_shard.values() if x])} 个仓库")


if __name__ == "__main__":
    {"prepare": cmd_prepare, "report": cmd_report}[sys.argv[1] if len(sys.argv) > 1 else "prepare"]()

#!/usr/bin/env python3
"""抖音新概念英语短视频：只复制各合集「原画」目录 -> 转码 H.264 -> 课文映射 -> 站点映射表。

用法：
  python scripts/prepare_douyin_videos.py inspect     # 解析元数据 + 打印映射核对报告 + 抽帧核对图
  python scripts/prepare_douyin_videos.py copy        # 只复制「原画」mp4 到工程 video/douyin-source/
  python scripts/prepare_douyin_videos.py transcode   # 转码 H.264 MP4 + 海报，硬链接到资源仓库工作区
  python scripts/prepare_douyin_videos.py write-map   # 生成 js/video-map.js 与资源仓库 index.json
  python scripts/prepare_douyin_videos.py all         # copy + transcode + write-map
"""
from __future__ import annotations

import concurrent.futures as futures
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(r"D:\nce1-study-hub")
SRC_ROOT = Path(r"D:\抖音下载")
LOCAL_RAW_DIR = ROOT / "video" / "douyin-source"
LOCAL_WEB_DIR = ROOT / "video" / "douyin-web"

BOOKS = {
    "mzy": {
        "dir": "新概念英语沉浸版短剧（蚂蚱园）",
        "book": "nce1",
        "source": "蚂蚱园",
        "repo_dir": Path(r"D:\nce1-video-assets-work"),
        "cdn": "https://dabingbigice.github.io/nce1-video-assets/",
    },
    "flm": {
        "dir": "新概念英语第一册",
        "book": "nce1",
        "source": "福禄咪",
        "repo_dir": Path(r"D:\nce1-video-assets-work"),
        "cdn": "https://dabingbigice.github.io/nce1-video-assets/",
    },
    "n2": {
        "dir": "新概念英语第二册（情景演绎）",
        "book": "nce2",
        "source": "情景演绎",
        "repo_dir": Path(r"D:\nce2-video-assets-work"),
        "cdn": "https://dabingbigice.github.io/nce2-video-assets/",
    },
}

# GitHub Pages 每站建议控制在 1GB 以内：每册一个视频资源仓库（与 nce-assets/nce2-assets 一致）。
# 严格一课一视频、绝不重复上传：NCE1 共 72 课（56 蚂蚱园 + 16 福禄咪补缺），NCE2 共 43 课，合计 115 个。
CDN_SHARDS = [
    "https://dabingbigice.github.io/nce1-video-assets/",
    "https://dabingbigice.github.io/nce2-video-assets/",
]
SHARD_REPO_DIRS = [
    Path(r"D:\nce1-video-assets-work"),
    Path(r"D:\nce2-video-assets-work"),
]


# 蚂蚱园 56 集：按「合集信息.json」idx 逐条人工核对后的课文课号（注意 51/52 顺序颠倒为 105/103）。
MAZY_LESSON_BY_IDX = {
    1: 1, 2: 3, 3: 7, 4: 9, 5: 11, 6: 13, 7: 15, 8: 17, 9: 19, 10: 21,
    11: 23, 12: 25, 13: 27, 14: 29, 15: 31, 16: 33, 17: 35, 18: 37, 19: 39, 20: 41,
    21: 43, 22: 45, 23: 47, 24: 49, 25: 51, 26: 53, 27: 55, 28: 57, 29: 59, 30: 61,
    31: 63, 32: 65, 33: 67, 34: 69, 35: 71, 36: 73, 37: 75, 38: 77, 39: 79, 40: 81,
    41: 83, 42: 85, 43: 87, 44: 89, 45: 91, 46: 93, 47: 95, 48: 97, 49: 99, 50: 101,
    51: 105, 52: 103, 53: 107, 54: 109, 55: 111, 56: 113,
}

# 第二册 43 集：合集按更新时间排序（36 课在 idx21、21 课在 idx27），逐条核对真实课号。
N2_LESSON_BY_IDX = {
    1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10,
    11: 11, 12: 12, 13: 13, 14: 14, 15: 15, 16: 16, 17: 17, 18: 18, 19: 19, 20: 20,
    21: 36, 22: 37, 23: 38, 24: 39, 25: 40, 26: 41, 27: 21, 28: 42, 29: 22, 30: 43,
    31: 23, 32: 44, 33: 24, 34: 45, 35: 46, 36: 25, 37: 47, 38: 26, 39: 27, 40: 28,
    41: 29, 42: 30, 43: 31,
}

CN_DIGITS = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def cn_to_int(s: str) -> int:
    s = s.strip()
    if s.isdigit():
        return int(s)
    if "十" in s:
        a, b = s.split("十", 1)
        return (CN_DIGITS.get(a, 1) if a else 1) * 10 + (CN_DIGITS.get(b, 0) if b else 0)
    return CN_DIGITS[s]


def parse_n2_regex(desc: str) -> int | None:
    for pat in (
        r"情景演绎\s*(\d+)",
        r"第二册的\s*(\d+)\s*课",
        r"第二册[，,\s]+(\d+)\s*课",
        r"第二册第([一二三四五六七八九十]+)课",
    ):
        m = re.search(pat, desc)
        if m:
            return cn_to_int(m.group(1))
    return None


def parse_flm_regex(desc: str) -> int:
    m = re.search(r"[Ll]esson\s*(\d+)", desc) or re.search(r"(\d{1,3})\s*课", desc)
    if not m:
        raise ValueError(f"福禄咪课号解析失败: {desc}")
    return int(m.group(1))


def run_json(cmd: list[str]) -> dict:
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"命令失败: {' '.join(cmd[:3])}\n{r.stderr[:500]}")
    return json.loads(r.stdout)


def probe(path: Path) -> dict:
    j = run_json([
        "ffprobe", "-v", "error",
        "-show_entries", "stream=codec_type,codec_name,width,height,pix_fmt:format=duration,size",
        "-of", "json", str(path),
    ])
    v = next((s for s in j.get("streams", []) if s.get("codec_type") == "video"), {})
    a = next((s for s in j.get("streams", []) if s.get("codec_type") == "audio"), None)
    return {
        "codec": v.get("codec_name"),
        "pix_fmt": v.get("pix_fmt"),
        "w": int(v.get("width") or 0),
        "h": int(v.get("height") or 0),
        "duration": round(float(j["format"]["duration"]), 3),
        "size": int(j["format"]["size"]),
        "has_audio": a is not None,
    }


def build_inventory() -> list[dict]:
    items: list[dict] = []
    for key, cfg in BOOKS.items():
        meta_path = SRC_ROOT / cfg["dir"] / "合集信息.json"
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        for ep in meta["剧集"]:
            raw = Path(ep["raw"])
            # 硬性约束：只取「原画」目录中的 mp4，绝不碰 16比9横屏
            if raw.parent.name != "原画" or raw.suffix.lower() != ".mp4":
                raise ValueError(f"非原画路径混入: {raw}")
            if not raw.exists():
                raise FileNotFoundError(raw)
            idx = int(ep["idx"])
            desc = ep.get("desc") or ""
            if key == "mzy":
                lesson = MAZY_LESSON_BY_IDX[idx]
                if "番外" in desc:
                    tag, rank = "番外演绎", 3
                elif "魔改" in desc:
                    tag, rank = "创意短剧", 3
                else:
                    tag, rank = "沉浸短剧", 3
                suffix = "mzy"
            elif key == "flm":
                lesson = parse_flm_regex(desc)
                is_kid = "少儿" in desc
                tag, rank = ("少儿版", 3) if is_kid else ("课文剧情", 1)
                suffix = "flm-kid" if is_kid else "flm"
            else:
                lesson = N2_LESSON_BY_IDX[idx]
                auto_lesson = parse_n2_regex(desc)
                if auto_lesson != lesson:
                    raise ValueError(f"第二册课号双重校验不一致 idx={idx}: map={lesson} regex={auto_lesson} desc={desc}")
                tag, rank = "情景演绎", 1
                suffix = ""
            if lesson <= 0 or lesson > (144 if cfg["book"] == "nce1" else 96):
                raise ValueError(f"课号越界: {key} idx={idx} lesson={lesson}")
            if cfg["book"] == "nce1" and lesson % 2 == 0:
                raise ValueError(f"第一册短剧应对应奇数主课文，得到偶数课 {lesson}: {desc}")

            slug = f"lesson{lesson:03d}" + (f"-{suffix}" if suffix else "")
            items.append({
                "key": key,
                "book": cfg["book"],
                "lesson": lesson,
                "idx": idx,
                "slug": slug,
                "source": cfg["source"],
                "tag": tag,
                "rank": rank,
                "desc": desc,
                "aweme_id": str(ep.get("aweme_id") or ""),
                "src_raw": str(raw),
                "raw_name": raw.name,
                "raw_size": raw.stat().st_size,
                "src_dir_rel": f"{cfg['dir']}/原画/{raw.name}",
                "file": f"videos/{slug}.mp4",
                "poster": f"posters/{slug}.jpg",
            })

    slugs = [it["slug"] for it in items]
    if len(slugs) != len(set(slugs)):
        dup = sorted({s for s in slugs if slugs.count(s) > 1})
        raise ValueError(f"输出文件名冲突: {dup}")
    return items


def select_deploy_items(all_items: list[dict] | None = None) -> list[dict]:
    """精选去重规则（每个课文只允许 1 个线上视频）：
    - NCE1：优先「蚂蚱园」原画；蚂蚱园没有的课号，才用「福禄咪」普通剧情版补缺。
      结果正好覆盖全部 72 个奇数主课文（56 蚂蚱园 + 16 福禄咪补缺），零重复。
    - NCE2：第二册情景演绎原画 43 集，天然一课一集。
    """
    src = all_items if all_items is not None else build_inventory()
    mzy_by_l = {it["lesson"]: it for it in src if it["book"] == "nce1" and it["key"] == "mzy"}
    flm_by_l: dict[int, dict] = {}
    for it in src:
        if it["book"] == "nce1" and it["key"] == "flm" and it["tag"] != "少儿版":
            flm_by_l.setdefault(it["lesson"], it)

    n1_selected: list[dict] = []
    for lesson in range(1, 144, 2):
        if lesson in mzy_by_l:
            n1_selected.append(dict(mzy_by_l[lesson]))
        elif lesson in flm_by_l:
            n1_selected.append(dict(flm_by_l[lesson], tag="补缺剧情"))
        else:
            raise ValueError(f"第一册第 {lesson} 课在两个合集都无视频可补缺")

    n2_selected = sorted(
        [dict(it) for it in src if it["book"] == "nce2"],
        key=lambda x: x["lesson"],
    )
    selected = n1_selected + n2_selected

    # 硬性去重与来源校验
    assert len(n1_selected) == 72, f"NCE1 精选数异常: {len(n1_selected)}"
    assert len({x["lesson"] for x in n1_selected}) == 72, "NCE1 存在重复课号!"
    assert sum(1 for x in n1_selected if x["key"] == "mzy") == 56, "蚂蚱园来源数量异常"
    assert sum(1 for x in n1_selected if x["key"] == "flm") == 16, "福禄咪补缺数量异常"
    for x in n1_selected:
        if x["key"] == "flm":
            assert x["lesson"] not in mzy_by_l, f"第 {x['lesson']} 课蚂蚱园已有，不应使用补缺!"
    assert len(n2_selected) == 43 and len({x["lesson"] for x in n2_selected}) == 43, "NCE2 存在重复课号!"
    assert len(selected) == 115
    assert len({x["file"] for x in selected}) == 115, "输出文件名重复"
    return selected


def cmd_inspect() -> None:
    items = build_inventory()
    print(f"原画视频总数: {len(items)}")
    for book in ("nce1", "nce2"):
        sub = [it for it in items if it["book"] == book]
        lessons = sorted({it["lesson"] for it in sub})
        multi = {L: sum(1 for it in sub if it["lesson"] == L) for L in lessons}
        multi = {L: n for L, n in multi.items() if n > 1}
        print(f"{book}: {len(sub)} 个视频 -> {len(lessons)} 课: {lessons}")
        print(f"  多版本课({len(multi)}): {multi}")
    nce1_lessons = {it["lesson"] for it in items if it["book"] == "nce1"}
    missing1 = [L for L in range(1, 144, 2) if L not in nce1_lessons]
    print("第一册奇数主课文缺视频课号:", missing1)
    nce2_lessons = {it["lesson"] for it in items if it["book"] == "nce2"}
    print("第二册有视频课号:", sorted(nce2_lessons))

    # 生成第二册抽帧核对拼图（2.5s 与 12s），便于肉眼核对真实课文内容
    sheet_dir = Path(r"D:\tmp\nce2_sheets")
    sheet_dir.mkdir(parents=True, exist_ok=True)
    from PIL import Image, ImageDraw
    thumbs = []
    for it in [x for x in items if x["book"] == "nce2"]:
        # items 顺序与 idx 不一致时按 idx 排序输出拼图，上面标签同时标 idx 与解析 lesson
        pass
    n2_items = sorted([x for x in items if x["book"] == "nce2"], key=lambda x: x["idx"])
    for it in n2_items:
        row = []
        for t in (2.5, 12.0):
            out = sheet_dir / f"tmp_{it['idx']}_{int(t)}.jpg"
            subprocess.run([
                "ffmpeg", "-y", "-v", "error", "-ss", str(t), "-i", it["src_raw"],
                "-frames:v", "1", "-vf", "scale=480:-2", str(out),
            ], check=True)
            row.append(Image.open(out).convert("RGB"))
        w = sum(im.width for im in row)
        h = max(im.height for im in row)
        canvas = Image.new("RGB", (w, h + 32), (20, 20, 20))
        x = 0
        for im in row:
            canvas.paste(im, (x, 32))
            x += im.width
        ImageDraw.Draw(canvas).text(
            (8, 8), f"idx={it['idx']}  parsed_L={it['lesson']}  dur={round(probe_cache_duration(it['src_raw']), 1)}s",
            fill=(255, 220, 80),
        )
        thumbs.append(canvas)
    for page in range(0, len(thumbs), 9):
        chunk = thumbs[page:page + 9]
        cw = max(im.width for im in chunk)
        ch = max(im.height for im in chunk)
        sheet = Image.new("RGB", (cw * 3, ch * 3), (0, 0, 0))
        for i, im in enumerate(chunk):
            sheet.paste(im, ((i % 3) * cw, (i // 3) * ch))
        out = sheet_dir / f"sheet_{page // 9 + 1}.jpg"
        sheet.save(out, quality=82)
        print("sheet:", out)


_DUR_CACHE: dict[str, float] = {}


def probe_cache_duration(path: str) -> float:
    if path not in _DUR_CACHE:
        _DUR_CACHE[path] = probe(Path(path))["duration"]
    return _DUR_CACHE[path]


def cmd_copy() -> None:
    items = build_inventory()
    t0 = time.time()
    copied = 0
    skipped = 0
    for it in items:
        src = Path(it["src_raw"])
        dst = LOCAL_RAW_DIR / it["src_dir_rel"]
        dst.parent.mkdir(parents=True, exist_ok=True)
        if dst.exists() and dst.stat().st_size == src.stat().st_size:
            skipped += 1
        else:
            shutil.copy2(src, dst)
            copied += 1
        # 二次校验：落盘文件大小一致
        if dst.stat().st_size != src.stat().st_size:
            raise IOError(f"复制后大小不一致: {dst}")

    # 确保目标目录下没有任何 16比9横屏 文件夹
    wide_dirs = list(LOCAL_RAW_DIR.rglob("16比9横屏"))
    if wide_dirs:
        raise AssertionError(f"不应存在横屏复制目录: {wide_dirs}")

    mp4s = list(LOCAL_RAW_DIR.rglob("*.mp4"))
    total_bytes = sum(p.stat().st_size for p in mp4s)
    manifest = {
        "source_root": str(SRC_ROOT),
        "rule": "只复制各合集「原画」文件夹中的 .mp4；不复制 16比9横屏",
        "count": len(mp4s),
        "total_bytes": total_bytes,
        "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "files": [
            {
                "local": it["src_dir_rel"],
                "source": it["source"],
                "lesson": it["lesson"],
                "book": it["book"],
                "size": it["raw_size"],
                "tag": it["tag"],
            }
            for it in items
        ],
    }
    (LOCAL_RAW_DIR / "copy-manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"复制完成: 共 {len(mp4s)} 个 mp4（新复制 {copied}，已存在跳过 {skipped}），"
          f"{total_bytes / 1024 / 1024:.1f} MB，耗时 {time.time() - t0:.1f}s")


def is_transcoded_ok(out: Path, poster: Path, src_probe: dict, src: Path) -> bool:
    stamp_dir = ROOT / ".workbuddy" / "video_done"
    stamp = stamp_dir / (out.stem + ".json")
    if not (out.exists() and poster.exists() and stamp.exists()):
        return False
    try:
        meta = json.loads(stamp.read_text(encoding="utf-8"))
        if meta.get("src_size") != src_probe["size"] or meta.get("src_mtime_ns") != src.stat().st_mtime_ns:
            return False
        if meta.get("preset") != "medium":
            return False
        p = probe(out)
        return p["codec"] == "h264" and abs(p["duration"] - src_probe["duration"]) < 0.6 and out.stat().st_size > 1024
    except Exception:
        return False


def transcode_one(it: dict) -> dict:
    src = Path(it["src_raw"])
    # 规范转码产物直接放工程本地镜像根（video/douyin-web/<book>/videos/...），之后硬链接进各分片仓库
    mirror_base = LOCAL_WEB_DIR / it["book"]
    out = mirror_base / it["file"]
    poster = mirror_base / it["poster"]
    out.parent.mkdir(parents=True, exist_ok=True)
    poster.parent.mkdir(parents=True, exist_ok=True)

    sp = probe(src)
    if not is_transcoded_ok(out, poster, sp, src):
        import uuid
        # 每次进程唯一临时名：绝不调用 unlink（safe-delete 会拦截并抛错），避免并发同名冲突
        tmp = out.with_name(f"{out.stem}.part.{os.getpid()}.{uuid.uuid4().hex[:8]}.mp4")
        cmd = [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(src),
            "-map", "0:v:0", "-map", "0:a:0?",
            "-vf", "scale='min(1280,iw)':-2:flags=lanczos",
            "-c:v", "libx264", "-preset", "medium", "-crf", "23",
            "-pix_fmt", "yuv420p", "-profile:v", "high", "-level:v", "4.1",
            "-threads", "2",
            "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
            "-movflags", "+faststart",
            str(tmp),
        ]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if r.returncode != 0:
            raise RuntimeError(f"ffmpeg 转码失败 {src.name}:\n{r.stderr[-800:]}")
        os.replace(tmp, out)
        tp = probe(out)
        if tp["codec"] != "h264" or abs(tp["duration"] - sp["duration"]) >= 0.6:
            raise RuntimeError(f"转码后校验失败 {out}: src={sp['duration']} out={tp}")
        poster_t = min(2.0, max(0.2, tp["duration"] * 0.15))
        subprocess.run([
            "ffmpeg", "-y", "-v", "error", "-ss", f"{poster_t:.2f}", "-i", str(out),
            "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", str(poster),
        ], check=True)
        stamp_dir = ROOT / ".workbuddy" / "video_done"
        stamp_dir.mkdir(parents=True, exist_ok=True)
        (stamp_dir / (out.stem + ".json")).write_text(
            json.dumps({
                "src_size": sp["size"], "src_mtime_ns": src.stat().st_mtime_ns,
                "preset": "medium", "probe": tp,
            }),
            encoding="utf-8",
        )

    tp = probe(out)
    return {
        "slug": it["slug"],
        "book": it["book"],
        "lesson": it["lesson"],
        "file": it["file"],
        "poster": it["poster"],
        "duration": tp["duration"],
        "w": tp["w"],
        "h": tp["h"],
        "size": tp["size"],
        "source": it["source"],
        "tag": it["tag"],
        "rank": it["rank"],
        "desc": it["desc"],
        "src_codec": sp["codec"],
    }


def cmd_transcode(workers: int = 6) -> None:
    items = select_deploy_items()
    t0 = time.time()
    results_by_slug: dict[str, dict] = {}
    pending = list(items)

    for attempt in (1, 2):
        if not pending:
            break
        failed: list[dict] = []
        lock_print = __import__("threading").Lock()
        with futures.ThreadPoolExecutor(max_workers=workers) as ex:
            futs = {ex.submit(transcode_one, it): it for it in pending}
            for fut in futures.as_completed(futs):
                it = futs[fut]
                try:
                    r = fut.result()
                    results_by_slug[r["slug"]] = r
                    with lock_print:
                        print(f"[{len(results_by_slug)}/{len(items)}] {it['book']} L{it['lesson']} {it['slug']} "
                              f"{r['src_codec']}->{r['w']}x{r['h']} {r['duration']:.1f}s {r['size']/1048576:.2f}MB "
                              f"({time.time() - t0:.0f}s elapsed)", flush=True)
                except Exception as e:
                    failed.append(it)
                    with lock_print:
                        print(f"FAILED attempt {attempt} {it['slug']}: {e}", file=sys.stderr, flush=True)
        pending = failed

    if pending:
        raise SystemExit("以下视频两轮转码均失败: " + ", ".join(x["slug"] for x in pending))

    results = sorted(results_by_slug.values(), key=lambda x: (x["book"], x["lesson"], x["rank"], x["slug"]))
    (ROOT / ".workbuddy").mkdir(exist_ok=True)
    (ROOT / ".workbuddy" / "video_transcode_results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    by_book = {}
    for r in results:
        by_book.setdefault(r["book"], []).append(r)
    for b, lst in by_book.items():
        mb = sum(x["size"] for x in lst) / 1048576
        print(f"{b}: {len(lst)} 个 MP4, 合计 {mb:.1f} MB, 最大单文件 {max(x['size'] for x in lst)/1048576:.2f} MB")
    print(f"转码全部完成，总耗时 {time.time() - t0:.1f}s")


def link_into_repo(repo_dir: Path, rel: str, src: Path) -> None:
    import uuid
    dst = repo_dir / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.stat().st_ino == src.stat().st_ino:
        return
    # 先建唯一临时硬链接再 os.replace 原子替换：不调用 unlink，兼容 safe-delete 拦截环境
    tmp = dst.with_name(dst.name + f".ltmp.{os.getpid()}.{uuid.uuid4().hex[:6]}")
    os.link(src, tmp)
    os.replace(tmp, dst)


def write_shard_meta(repo_dir: Path, shard_cdn: str, entries: list[dict]) -> None:
    payload = {
        "count": len(entries),
        "cdn": shard_cdn,
        "videos": [
            {
                "file": e["file"],
                "poster": e["poster"],
                "book": e["book"],
                "lesson": e["lesson"],
                "duration": e["duration"],
                "w": e["w"],
                "h": e["h"],
                "source": e["source"],
                "tag": e["tag"],
            }
            for e in entries
        ],
    }
    (repo_dir / "index.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    (repo_dir / ".nojekyll").write_text("", encoding="utf-8")
    html = (
        "<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\">"
        "<title>NCE Video Assets</title><body style=\"font-family:sans-serif;padding:24px\">"
        f"<h1>NCE Video Assets</h1><p>{len(entries)} H.264 MP4 videos + posters served via GitHub Pages.</p>"
        "<p><a href=\"index.json\">index.json</a></p></body></html>\n"
    )
    (repo_dir / "index.html").write_text(html, encoding="utf-8")


def build_partial_results() -> list[dict]:
    results = []
    for it in select_deploy_items():
        web = LOCAL_WEB_DIR / it["book"] / it["file"]
        poster = LOCAL_WEB_DIR / it["book"] / it["poster"]
        if not (web.exists() and poster.exists()):
            continue
        p = probe(web)
        if p["codec"] != "h264":
            continue
        results.append({
            "slug": it["slug"], "book": it["book"], "lesson": it["lesson"],
            "file": it["file"], "poster": it["poster"], "duration": p["duration"],
            "w": p["w"], "h": p["h"], "size": p["size"], "source": it["source"],
            "tag": it["tag"], "rank": it["rank"], "desc": it["desc"],
        })
    return results


def cmd_write_map(allow_partial: bool = False) -> None:
    cache_file = ROOT / ".workbuddy" / "video_transcode_results.json"
    if allow_partial:
        results = build_partial_results()
        print(f"[partial] 基于当前已转码的 {len(results)} 个文件生成预览映射（仅本地测试用）")
        emit_js_map(results, do_shard_links=False)
        return
    if not cache_file.exists():
        raise SystemExit("请先运行 transcode 生成全部视频")
    results = json.loads(cache_file.read_text(encoding="utf-8"))
    expected = len(select_deploy_items())
    if len(results) != expected:
        raise SystemExit(f"转码结果数量异常: {len(results)} != {expected}")
    emit_js_map(results, do_shard_links=True)


def emit_js_map(results: list[dict], do_shard_links: bool = True) -> None:
    n1_list = sorted([r for r in results if r["book"] == "nce1"], key=lambda x: x["lesson"])
    n2_list = sorted([r for r in results if r["book"] == "nce2"], key=lambda x: x["lesson"])
    for r in n1_list:
        r["r"] = 0
    for r in n2_list:
        r["r"] = 1
    # 硬断言：绝不重复上传同一课文（每册内课号唯一，且分属不同仓库）
    assert len({x["lesson"] for x in n1_list}) == len(n1_list), "NCE1 上传列表有重复课号"
    assert len({x["lesson"] for x in n2_list}) == len(n2_list), "NCE2 上传列表有重复课号"

    targets = [] if not do_shard_links else [(0, n1_list), (1, n2_list)]
    for shard_idx, entries in targets:
        repo_dir = SHARD_REPO_DIRS[shard_idx]
        repo_dir.mkdir(parents=True, exist_ok=True)
        for e in entries:
            mirror_base = LOCAL_WEB_DIR / e["book"]
            for rel in (e["file"], e["poster"]):
                link_into_repo(repo_dir, rel, mirror_base / rel)
        write_shard_meta(repo_dir, CDN_SHARDS[shard_idx], entries)
        print(f"仓库 {shard_idx} ({repo_dir.name}): {len(entries)} 个视频, "
              f"{sum(e['size'] for e in entries)/1048576:.1f} MB")

    vmap: dict[str, dict[str, list[dict]]] = {"nce1": {}, "nce2": {}, "nce3": {}}
    by_book: dict[str, list[dict]] = {"nce1": n1_list, "nce2": n2_list, "nce3": []}
    for b, lst in by_book.items():
        by_lesson: dict[int, list[dict]] = {}
        for r in lst:
            by_lesson.setdefault(int(r["lesson"]), []).append(r)
        for lesson in sorted(by_lesson):
            group = sorted(by_lesson[lesson], key=lambda x: (x["rank"], x["slug"]))
            assert len(group) == 1, f"{b} L{lesson} 有 {len(group)} 个视频，禁止重复!"
            vmap[b][str(lesson)] = [
                {
                    "id": g["slug"],
                    "src": g["file"],
                    "poster": g["poster"],
                    "r": int(g["r"]),
                    "duration": g["duration"],
                    "w": g["w"],
                    "h": g["h"],
                    "source": g["source"],
                    "tag": g["tag"],
                }
                for g in group
            ]

    local_base = {
        "nce1": "video/douyin-web/nce1/",
        "nce2": "video/douyin-web/nce2/",
        "nce3": "",
    }
    out_js = (
        "/* 自动生成：scripts/prepare_douyin_videos.py —— 抖音新概念原画短视频与课文映射\n"
        " * 键名规则：nce1/nce2/nce3 -> unit.odd（NCE1 为奇数主课文号，NCE2 为课号）。\n"
        " * 每课严格 1 个视频（无重复）：NCE1 蚂蚱园优先、缺失用福禄咪补缺；NCE2 情景演绎。\n"
        " * 不要手工编辑；重新转码后运行 python scripts/prepare_douyin_videos.py write-map。\n"
        " */\n"
        "(function (global) {\n"
        f"  global.NCE_VIDEO_CDN = {json.dumps(CDN_SHARDS, ensure_ascii=False, separators=(',', ':'))};\n"
        f"  global.NCE_VIDEO_LOCAL = {json.dumps(local_base, ensure_ascii=False, separators=(',', ':'))};\n"
        f"  global.NCE_VIDEO_MAP = {json.dumps(vmap, ensure_ascii=False, separators=(',', ':'))};\n"
        "})(typeof window !== \"undefined\" ? window : globalThis);\n"
    )
    out_path = ROOT / "js" / "video-map.js"
    out_path.write_text(out_js, encoding="utf-8")
    print(f"已生成 {out_path} ({len(out_js)} bytes)")
    for b in ("nce1", "nce2", "nce3"):
        print(f"  {b}: {sum(len(v) for v in vmap[b].values())} 个版本 / {len(vmap[b])} 课")


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "inspect"
    if cmd == "inspect":
        cmd_inspect()
    elif cmd == "copy":
        cmd_copy()
    elif cmd == "transcode":
        w = int(sys.argv[2]) if len(sys.argv) > 2 else 6
        cmd_transcode(w)
    elif cmd == "write-map":
        cmd_write_map(allow_partial="--partial" in sys.argv[2:])
    elif cmd == "all":
        cmd_copy()
        cmd_transcode(5)
        cmd_write_map()
    else:
        raise SystemExit(f"未知子命令: {cmd}")


if __name__ == "__main__":
    main()

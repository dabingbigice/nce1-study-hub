#!/usr/bin/env python3
"""转码质量检查：画质指标(SSIM/PSNR)、原片对比帧、编码/音轨/faststart/黑屏/卡帧全量校验。

用法：
  python scripts/quality_check_videos.py pilot        # 4 个代表小样转码 + SSIM/PSNR + 对比帧
  python scripts/quality_check_videos.py full         # 全部 168 个已转码文件技术质检 + 抽样 SSIM
  python scripts/quality_check_videos.py frames       # 从已转码成片抽帧拼 6 张核对图供人工目检
"""
from __future__ import annotations

import concurrent.futures as futures
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prepare_douyin_videos as prep  # noqa: E402

QA_DIR = prep.ROOT / ".workbuddy" / "qa"


def run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")


def ffmpeg_stderr(cmd: list[str]) -> str:
    r = run(cmd)
    return r.stderr


def transcode_file(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    r = run([
        "ffmpeg", "-y", "-v", "error", "-i", str(src),
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", "scale='min(1280,iw)':-2:flags=lanczos",
        "-c:v", "libx264", "-preset", "medium", "-crf", "23",
        "-pix_fmt", "yuv420p", "-profile:v", "high", "-level:v", "4.1",
        "-threads", "2",
        "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
        "-movflags", "+faststart", str(dst),
    ])
    if r.returncode != 0:
        raise RuntimeError(r.stderr[-1000:])


def ssim_psnr(src: Path, web: Path) -> dict:
    # 原片与转码片各自对齐到转码分辨率后，分别计算整片 SSIM 与 PSNR（避免标签复用问题）
    w = prep.probe(web)["w"]
    scale_vf = f"scale={w}:-2:flags=lanczos,format=yuv420p"
    r_s = run([
        "ffmpeg", "-nostats", "-i", str(web), "-i", str(src),
        "-lavfi", f"[0:v]format=yuv420p[v0];[1:v]{scale_vf}[v1];[v0][v1]ssim",
        "-an", "-f", "null", "-",
    ])
    r_p = run([
        "ffmpeg", "-nostats", "-i", str(web), "-i", str(src),
        "-lavfi", f"[0:v]format=yuv420p[v0];[1:v]{scale_vf}[v1];[v0][v1]psnr",
        "-an", "-f", "null", "-",
    ])
    ssim_all = re.findall(r"All:([0-9.]+)\s*\(([0-9.]+)\)", r_s.stderr)
    psnr_all = re.findall(r"average:([0-9.inf]+)", r_p.stderr)
    return {
        "ssim": float(ssim_all[-1][0]) if ssim_all else None,
        "psnr_db": (999.0 if psnr_all and psnr_all[-1] == "inf" else (float(psnr_all[-1]) if psnr_all else None)),
    }


def audio_levels(path: Path) -> dict:
    err = ffmpeg_stderr([
        "ffmpeg", "-nostats", "-i", str(path), "-vn", "-af", "volumedetect", "-f", "null", "-"
    ])
    m_mean = re.search(r"mean_volume:\s*(-?[0-9.]+)\s*dB", err)
    m_max = re.search(r"max_volume:\s*(-?[0-9.]+)\s*dB", err)
    return {
        "mean_db": float(m_mean.group(1)) if m_mean else None,
        "max_db": float(m_max.group(1)) if m_max else None,
    }


def has_faststart(path: Path) -> bool:
    data = path.read_bytes()[:262144]
    m_moov = data.find(b"moov")
    m_mdat = data.find(b"mdat")
    # 文件头 256KB 内 moov 存在，且（若 mdat 已在头部出现）moov 在 mdat 之前
    return m_moov != -1 and (m_mdat == -1 or m_moov < m_mdat)


def black_freeze(path: Path, check_freeze: bool = True) -> dict:
    vf = "blackdetect=d=0.8:pix_th=0.10"
    if check_freeze:
        vf += ",freezedetect=n=-55dB:d=6"
    err = ffmpeg_stderr([
        "ffmpeg", "-nostats", "-i", str(path),
        "-vf", vf, "-an", "-f", "null", "-",
    ])
    blacks = re.findall(r"black_start:([0-9.]+)\s+black_end:([0-9.]+)", err)
    freezes = re.findall(r"freeze_start:\s*([0-9.]+)", err) if check_freeze else []
    return {
        "black_segments": [{"start": float(a), "end": float(b)} for a, b in blacks],
        "freeze_starts": [float(x) for x in freezes],
    }


def new_black_segments(web_blacks: list[dict], src_blacks: list[dict]) -> list[dict]:
    """只把「转码片新出现、原片没有重叠黑场」的长黑段算异常（原片刻意转场黑场不算）。"""
    extra = []
    for wb in web_blacks:
        dur = wb["end"] - wb["start"]
        if dur < 3.0:
            continue
        overlapped = False
        for sb in src_blacks:
            ov = min(wb["end"], sb["end"]) - max(wb["start"], sb["start"])
            if ov >= 0.6 * dur:
                overlapped = True
                break
        if not overlapped:
            extra.append(wb)
    return extra


def cmd_pilot() -> None:
    QA_DIR.mkdir(parents=True, exist_ok=True)
    items = prep.build_inventory()
    # 代表小样：HEVC 暗景(蚂蚱园L1)、高动态赛车(蚂蚱园L69)、H264 720p 横屏(福禄咪L85)、4K HEVC(NCE2 idx9)
    picks = [
        next(x for x in items if x["slug"] == "lesson001-mzy"),
        next(x for x in items if x["slug"] == "lesson069-mzy"),
        next(x for x in items if x["slug"] == "lesson085-flm"),
        next(x for x in items if x["book"] == "nce2" and x["idx"] == 9),
    ]
    report = []
    for it in picks:
        src = Path(it["src_raw"])
        web = QA_DIR / "pilot" / f"{it['slug']}.mp4"
        transcode_file(src, web)
        sp = prep.probe(src)
        wp = prep.probe(web)
        sp_fps = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate", "-of", "csv=p=0", str(src)]).stdout.strip()
        wp_fps = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate", "-of", "csv=p=0", str(web)]).stdout.strip()
        sp_rate = run(["ffprobe", "-v", "error", "-show_entries", "format=bit_rate", "-of", "csv=p=0", str(src)]).stdout.strip()
        metrics = ssim_psnr(src, web)
        aud_web = audio_levels(web)
        bf = black_freeze(web)
        t_mid = round(sp["duration"] * 0.45, 2)
        for tag, p in (("src", src), ("web", web)):
            out_img = QA_DIR / "pilot" / f"{it['slug']}_{tag}.jpg"
            run([
                "ffmpeg", "-y", "-v", "error", "-ss", str(t_mid), "-i", str(p),
                "-frames:v", "1", "-vf", "scale=1280:-2:flags=lanczos", "-q:v", "2", str(out_img),
            ])
        row = {
            "slug": it["slug"],
            "src_codec": sp["codec"],
            "src_res": f"{sp['w']}x{sp['h']}",
            "web_res": f"{wp['w']}x{wp['h']}",
            "fps_src": sp_fps,
            "fps_web": wp_fps,
            "src_mb": round(sp["size"] / 1048576, 2),
            "web_mb": round(wp["size"] / 1048576, 2),
            "src_mbps": round(int(sp_rate) / 1e6, 2),
            "web_bitrate_kbps": round(wp["size"] * 8 / wp["duration"] / 1000, 0),
            "duration_diff_s": round(wp["duration"] - sp["duration"], 3),
            "faststart": has_faststart(web),
            "audio": aud_web,
            "black_freeze": bf,
            **metrics,
        }
        report.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    (QA_DIR / "pilot_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")


def full_one(it: dict) -> dict:
    web = prep.LOCAL_WEB_DIR / it["book"] / it["file"]
    src = Path(it["src_raw"])
    if not web.exists():
        return {"slug": it["slug"], "ok": False, "errors": ["missing transcoded file"]}
    sp = prep.probe(src)
    wp = prep.probe(web)
    fps_src = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate", "-of", "csv=p=0", str(src)]).stdout.strip()
    fps_web = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate", "-of", "csv=p=0", str(web)]).stdout.strip()
    aud = audio_levels(web)
    bf = black_freeze(web)
    errs = []
    if wp["codec"] != "h264":
        errs.append(f"codec={wp['codec']}")
    if wp["pix_fmt"] != "yuv420p":
        errs.append(f"pix_fmt={wp['pix_fmt']}")
    expected_w = min(1280, sp["w"])
    if wp["w"] != expected_w or wp["h"] % 2 != 0 or wp["w"] > sp["w"]:
        errs.append(f"res={wp['w']}x{wp['h']} expected_w={expected_w} src_w={sp['w']}")
    src_ar = sp["w"] / sp["h"]
    web_ar = wp["w"] / wp["h"]
    if abs(src_ar - web_ar) / src_ar > 0.02:
        errs.append(f"aspect changed {src_ar:.3f}->{web_ar:.3f}")
    if abs(wp["duration"] - sp["duration"]) > 0.35:
        errs.append(f"duration diff {wp['duration'] - sp['duration']:.3f}s")
    if fps_src != fps_web:
        errs.append(f"fps changed {fps_src}->{fps_web}")
    if not wp["has_audio"] and sp["has_audio"]:
        errs.append("audio stream lost")
    if not has_faststart(web):
        errs.append("not faststart (moov after mdat)")
    if wp["size"] < 1024 * 50:
        errs.append("file suspiciously tiny")
    if aud["max_db"] is None or aud["max_db"] < -35 or aud["mean_db"] is None or aud["mean_db"] < -45:
        errs.append(f"audio too quiet/silent: {aud}")
    # 黑场：只把原片没有、转码后新出现的 >=3s 黑场判为异常（避免把原片转场黑场误判）
    src_bf = black_freeze(src, check_freeze=False)
    long_blacks = new_black_segments(bf["black_segments"], src_bf["black_segments"])
    if long_blacks:
        errs.append(f"unexpected long black segments: {long_blacks}")
    return {
        "slug": it["slug"],
        "book": it["book"],
        "lesson": it["lesson"],
        "ok": not errs,
        "errors": errs,
        "res": f"{wp['w']}x{wp['h']}",
        "size_mb": round(wp["size"] / 1048576, 2),
        "bitrate_kbps": round(wp["size"] * 8 / wp["duration"] / 1000, 0),
        "fps": fps_web,
        "duration_diff_s": round(wp["duration"] - sp["duration"], 3),
        "audio": aud,
        "black_count": len(bf["black_segments"]),
        "freeze_count": len(bf["freeze_starts"]),
    }


def cmd_full() -> None:
    items = prep.select_deploy_items()
    results = []
    with futures.ThreadPoolExecutor(max_workers=5) as ex:
        for i, r in enumerate(ex.map(full_one, items), 1):
            results.append(r)
            if i % 10 == 0 or not r["ok"]:
                bad = [x["slug"] for x in results if not x["ok"]]
                print(f"[QA {i}/{len(items)}] failures so far: {len(bad)} {bad[:8]}", flush=True)
    bad = [r for r in results if not r["ok"]]

    # 画质保真抽样：覆盖 HEVC 转码、4K 降采样、高动态赛车、长片、补缺课、二册等 12 个代表样本整片 SSIM/PSNR
    inv = prep.select_deploy_items()
    wanted = [
        ("nce1", 1, "mzy"), ("nce1", 69, "mzy"), ("nce1", 83, "mzy"), ("nce1", 27, "mzy"),
        ("nce1", 5, "flm"), ("nce1", 117, "flm"), ("nce1", 137, "flm"),
        ("nce2", 1, None), ("nce2", 9, None), ("nce2", 36, None), ("nce2", 45, None), ("nce2", 43, None),
    ]
    sample_items = []
    for book, L, key in wanted:
        for it in inv:
            if it["book"] == book and it["lesson"] == L and (key is None or it["key"] == key):
                sample_items.append(it)
                break

    def measure_ssim(it):
        web = prep.LOCAL_WEB_DIR / it["book"] / it["file"]
        m = ssim_psnr(Path(it["src_raw"]), web)
        return {"slug": it["slug"], "src_codec": prep.probe(Path(it["src_raw"]))["codec"], **m}

    ssim_samples = []
    with futures.ThreadPoolExecutor(max_workers=3) as ex:
        for r in ex.map(measure_ssim, sample_items):
            ssim_samples.append(r)
            print(f"  SSIM sample {r['slug']} ({r['src_codec']}): SSIM={r['ssim']} PSNR={r['psnr_db']}dB", flush=True)
    ssim_vals = [x["ssim"] for x in ssim_samples if x["ssim"] is not None]
    psnr_vals = [x["psnr_db"] for x in ssim_samples if x["psnr_db"] is not None]

    summary = {
        "total": len(results),
        "passed": len(results) - len(bad),
        "failed": len(bad),
        "failures": bad,
        "max_freeze_count": max(r.get("freeze_count", 0) for r in results),
        "total_mb_nce1": round(sum(r.get("size_mb", 0) for r in results if r["book"] == "nce1"), 1),
        "total_mb_nce2": round(sum(r.get("size_mb", 0) for r in results if r["book"] == "nce2"), 1),
        "max_file_mb": round(max(r.get("size_mb", 0) for r in results), 2),
        "ssim_samples": ssim_samples,
        "ssim_min": min(ssim_vals) if ssim_vals else None,
        "ssim_avg": round(sum(ssim_vals) / len(ssim_vals), 5) if ssim_vals else None,
        "psnr_min_db": min(psnr_vals) if psnr_vals else None,
        "results": results,
    }
    QA_DIR.mkdir(parents=True, exist_ok=True)
    (QA_DIR / "full_technical_report.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in summary.items() if k != "results" and k != "failures"}, ensure_ascii=False, indent=2))
    if bad:
        for b in bad[:20]:
            print("FAIL:", b["slug"], b["errors"])
        sys.exit(2)


def cmd_frames() -> None:
    from PIL import Image, ImageDraw
    items = prep.select_deploy_items()
    out_dir = QA_DIR / "frames"
    out_dir.mkdir(parents=True, exist_ok=True)
    thumbs = []
    for it in items:
        web = prep.LOCAL_WEB_DIR / it["book"] / it["file"]
        dur = prep.probe(web)["duration"]
        im_path = out_dir / f"{it['slug']}.jpg"
        run([
            "ffmpeg", "-y", "-v", "error", "-ss", f"{min(3.0, dur * 0.2):.2f}", "-i", str(web),
            "-frames:v", "1", "-vf", "scale=480:-2", str(im_path),
        ])
        im = Image.open(im_path).convert("RGB")
        canvas = Image.new("RGB", (480, im.height + 26), (0, 0, 0))
        canvas.paste(im, (0, 26))
        ImageDraw.Draw(canvas).text((6, 6), f"{it['slug']} ({it['src_dir_rel'][:18]})", fill=(255, 230, 0))
        thumbs.append(canvas)
    for page in range(0, len(thumbs), 24):
        chunk = thumbs[page:page + 24]
        cw, ch = 480, max(x.height for x in chunk)
        sheet = Image.new("RGB", (cw * 4, ch * 6), (15, 15, 15))
        for i, im in enumerate(chunk):
            sheet.paste(im, ((i % 4) * cw, (i // 4) * ch))
        p = out_dir / f"web_sheet_{page // 24 + 1}.jpg"
        sheet.save(p, quality=85)
        print(p)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "pilot"
    {"pilot": cmd_pilot, "full": cmd_full, "frames": cmd_frames}[cmd]()

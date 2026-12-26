#!/usr/bin/env python3
"""把新概念第二册分课 96 课 2K 原画视频（逐字节原样）部署到 7 个 GitHub Pages 分片仓库。

用法：
  python scripts/deploy_nce2_new_videos.py init      # 建仓库 + 开 Pages
  python scripts/deploy_nce2_new_videos.py publish   # 批量推送 + 等待构建 + 全量在线校验
  python scripts/deploy_nce2_new_videos.py verify    # 全量在线校验
"""
from __future__ import annotations

import concurrent.futures as futures
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import deploy_video_assets as dep  # noqa: E402
import prepare_nce2_new_videos as prep  # noqa: E402

dep.REPOS = prep.REPOS
dep.REPO_DIRS = prep.SHARD_DIRS


def cmd_init() -> None:
    dep.cmd_init()


def cmd_verify() -> None:
    tasks = []
    posters = []
    for base, d in zip(prep.CDN_BASES, prep.SHARD_DIRS):
        idx = json.loads((d / "index.json").read_text(encoding="utf-8"))
        print(f"{base} index.json: {idx['count']} videos")
        for it in idx["videos"]:
            tasks.append((base, it["file"]))
            posters.append((base, it["poster"]))
    assert len(tasks) == 96, f"线上清单应为 96 课，实际 {len(tasks)}"
    bad = []
    with futures.ThreadPoolExecutor(max_workers=3) as ex:
        for r in ex.map(dep.verify_one, tasks):
            if not r["ok"]:
                bad.append(r)
    print(f"MP4 在线 HEAD 校验: {len(tasks) - len(bad)}/{len(tasks)} 通过")
    if bad:
        for b in bad[:10]:
            print("BAD:", b)
        raise SystemExit(2)

    samples = tasks[::max(1, len(tasks) // 14)][:14]
    for base, rel in samples:
        code, n, headers = dep.http_range(base + rel)
        if code not in (200, 206):
            raise RuntimeError(f"Range 请求失败 {base + rel}: {code}")
        if "accept-ranges" in headers and headers["accept-ranges"] != "bytes":
            raise RuntimeError(f"Accept-Ranges 异常: {headers['accept-ranges']}")
    print(f"Range 流式拖动抽检 {len(samples)} 个全部通过")

    poster_bad = []
    with futures.ThreadPoolExecutor(max_workers=3) as ex:
        for r in ex.map(dep.verify_one_poster, posters):
            if not r["ok"]:
                poster_bad.append(r)
    print(f"海报在线校验: {len(posters) - len(poster_bad)}/{len(posters)} 通过")
    if poster_bad:
        for b in poster_bad[:10]:
            print("BAD POSTER:", b)
        raise SystemExit(2)


def cmd_publish() -> None:
    seen = set()
    total = 0
    for r, d in enumerate(prep.SHARD_DIRS):
        mp4s = list((d / "videos").glob("*.mp4"))
        idx = json.loads((d / "index.json").read_text(encoding="utf-8"))
        lessons = [v["lesson"] for v in idx["videos"]]
        assert len(mp4s) == len(lessons), f"{d.name} 文件与清单不一致"
        assert len(set(lessons)) == len(lessons), f"{d.name} 有重复课号"
        assert not (set(lessons) & seen), f"{d.name} 跨分片重复课号"
        seen.update(lessons)
        total += len(mp4s)
        mb = sum(p.stat().st_size for p in mp4s) / 1048576
        assert mb < 980, f"{d.name} 超过 980MB，需增加分片"
        print(f"{prep.REPOS[r]}: {len(mp4s)} 课, {mb:.1f} MB", flush=True)
    assert seen == set(range(1, 97)), f"课号非 1..96 全集: {sorted(seen)}"
    print(f"去重校验通过：{total} 个唯一课号，{len(prep.REPOS)} 个仓库，原片逐字节上传")

    def push_with_retry(d: Path, name: str, refspec: str = "main", tries: int = 8) -> None:
        last_err = None
        for attempt in range(1, tries + 1):
            try:
                dep.run_git(["push", "origin", refspec], d)
                return
            except Exception as e:
                last_err = e
                print(f"[{name}] push {refspec} 第 {attempt} 次失败，重扫代理后重试… {str(e)[:160]}", flush=True)
                time.sleep(min(10, attempt * 3))
        raise RuntimeError(f"{name} push {refspec} 多次失败: {last_err}")

    def push_pending_commits(d: Path, name: str) -> None:
        """逐提交增量推送：避免把多个大提交合并成一个 >800MB 的 pack 触发代理断连。"""
        dep.run_git(["fetch", "origin", "main"], d, check=False)
        r = dep.run_git(["rev-parse", "--verify", "origin/main"], d, check=False)
        base = r.stdout.strip() if r.returncode == 0 else ""
        rev_range = f"{base}..HEAD" if base else "HEAD"
        shas = dep.run_git(["rev-list", "--reverse", rev_range], d).stdout.split()
        for sha in shas:
            msg = dep.run_git(["log", "-1", "--format=%s", sha], d).stdout.strip()
            print(f"[{name}] pushing commit {sha[:7]} {msg}", flush=True)
            push_with_retry(d, name, refspec=f"{sha}:main")
        dep.run_git(["push", "-u", "origin", "main"], d, check=False)

    def push_one(pair):
        name, d = pair
        dep.setup_git_dir(d, name)
        idx = json.loads((d / "index.json").read_text(encoding="utf-8"))
        entries = idx["videos"]
        batch_size = 1  # 单课单提交（≤95MB），避免代理大包瞬断并缩小失败重传代价
        dep.run_git(["add", ".nojekyll", "index.html", "index.json"], d)
        dep.run_git(["commit", "-m", "chore: update 2K video manifest"], d, check=False)
        for i in range(0, len(entries), batch_size):
            batch = entries[i:i + batch_size]
            paths = []
            for e in batch:
                paths.extend([e["file"], e["poster"]])
            dep.run_git(["add", "--", *paths], d)
            r = dep.run_git(["diff", "--cached", "--quiet"], d, check=False)
            if r.returncode != 0:
                dep.run_git(["commit", "-m", f"feat: add 2K original video batch {i // batch_size + 1}"], d)
                print(f"[{name}] committing batch {i // batch_size + 1}/{(len(entries)+batch_size-1)//batch_size} ({len(batch)} videos)…", flush=True)
            # 每批推送未推送的本地提交（含断点续传场景）
            push_pending_commits(d, name)
        dep.run_git(["add", "-A"], d)
        dep.run_git(["diff", "--cached", "--quiet"], d, check=False)
        if dep.run_git(["status", "--porcelain"], d).stdout.strip():
            dep.run_git(["commit", "-m", "chore: finalize 2K video assets"], d, check=False)
        push_pending_commits(d, name)
        dep.enable_pages(name)
        return name

    # 串行推送：5.7GB 总包经代理并发易触发 connection reset，串行最稳且可断点续传
    for pair in zip(prep.REPOS, prep.SHARD_DIRS):
        push_one(pair)
    print("git push 完成，等待 GitHub Pages 构建…")
    dep.wait_pages_built(prep.REPOS, timeout_s=2400)
    cmd_verify()


if __name__ == "__main__":
    {"init": cmd_init, "publish": cmd_publish, "verify": cmd_verify}[sys.argv[1] if len(sys.argv) > 1 else "publish"]()

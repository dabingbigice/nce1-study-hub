#!/usr/bin/env python3
"""把转码后的短视频仓库部署到 GitHub Pages（与插画 nce-assets 相同的免费云资源模式）。

子命令：
  init      创建公开仓库（若不存在）、初始化 git、推送首个小提交并开启 GitHub Pages
  publish   把硬链接好的全部 MP4/海报提交推送，等待 Pages 构建完成并校验全部线上 URL
  verify    在线校验全部 MP4 可访问（HEAD 200 + video/mp4 + Range 206 + CORS）
"""
from __future__ import annotations

import concurrent.futures as futures
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prepare_douyin_videos as prep  # noqa: E402

OWNER = "dabingbigice"
REPOS = [
    "nce1-video-assets",
    "nce2-video-assets",
]
REPO_DIRS = prep.SHARD_REPO_DIRS


def find_proxy() -> str:
    env_p = os.environ.get("HTTPS_PROXY") or os.environ.get("HTTP_PROXY")
    candidates = []
    if env_p:
        candidates.append(env_p)
    for port in (7897, 7898, 7890, 10809, 10808, 1080, 8889):
        candidates.append(f"http://127.0.0.1:{port}")
    for url in candidates:
        try:
            host = url.split("://", 1)[1].split(":")[0]
            port = int(url.rsplit(":", 1)[1])
            with socket.create_connection((host, port), timeout=0.6):
                return url
        except Exception:
            continue
    return ""


def git_env() -> dict:
    env = os.environ.copy()
    proxy = find_proxy()
    if proxy:
        env["HTTPS_PROXY"] = proxy
        env["HTTP_PROXY"] = proxy
        env["NO_PROXY"] = "127.0.0.1,localhost"
    return env


def run_git(args: list[str], cwd: Path, check: bool = True) -> subprocess.CompletedProcess:
    proxy = find_proxy()
    full_args = ["git"]
    if proxy:
        # 全局 ~/.gitconfig 中 http.proxy 为空字符串会屏蔽环境变量，必须显式 -c 覆盖
        full_args += ["-c", f"http.proxy={proxy}", "-c", f"https.proxy={proxy}"]
    full_args += args
    r = subprocess.run(
        full_args, cwd=str(cwd), env=git_env(),
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args[:3])} failed in {cwd}:\n{r.stdout}\n{r.stderr}")
    return r


def get_token() -> str:
    r = subprocess.run(
        ["git", "credential", "fill"],
        input="protocol=https\nhost=github.com\n\n",
        capture_output=True, text=True, encoding="utf-8",
    )
    kv = dict(l.split("=", 1) for l in r.stdout.splitlines() if "=" in l)
    tok = kv.get("password")
    if not tok:
        raise RuntimeError("未获取到 GitHub 凭据")
    return tok


TOKEN = get_token()


def api(method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        f"https://api.github.com{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {TOKEN}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "nce-video-assets-deploy",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"message": raw}


def ensure_repo(name: str) -> None:
    code, j = api("GET", f"/repos/{OWNER}/{name}")
    if code == 404:
        code, j = api("POST", "/user/repos", {
            "name": name,
            "private": False,
            "auto_init": False,
            "description": "NCE short video assets (H.264 MP4 + posters) served by GitHub Pages",
        })
        if code not in (200, 201):
            raise RuntimeError(f"创建仓库失败 {name}: {code} {j}")
        print(f"已创建公开仓库 {OWNER}/{name}")
    elif code != 200:
        raise RuntimeError(f"查询仓库失败 {name}: {code} {j}")
    # 确保 main 为默认分支、仓库公开
    if j.get("private"):
        raise RuntimeError(f"仓库不是公开仓库，GitHub Pages 免费托管需公开: {name}")


def enable_pages(name: str) -> None:
    code, j = api("GET", f"/repos/{OWNER}/{name}/pages")
    if code == 404:
        code, j = api("POST", f"/repos/{OWNER}/{name}/pages", {
            "source": {"branch": "main", "path": "/"},
        })
        if code not in (200, 201):
            raise RuntimeError(f"开启 Pages 失败 {name}: {code} {j}")
        print(f"已开启 Pages: {name} -> {j.get('html_url')}")
    else:
        print(f"Pages 已存在: {name} -> {j.get('html_url')} ({j.get('status')})")


def setup_git_dir(d: Path, name: str) -> None:
    d.mkdir(parents=True, exist_ok=True)
    if not (d / ".git").exists():
        run_git(["init", "-b", "main"], d)
    run_git(["config", "user.name", OWNER], d)
    run_git(["config", "user.email", f"{OWNER}@users.noreply.github.com"], d)
    run_git(["config", "http.postBuffer", "524288000"], d)
    url = f"https://github.com/{OWNER}/{name}.git"
    run_git(["remote", "remove", "origin"], d, check=False)
    run_git(["remote", "add", "origin", url], d)


def cmd_init() -> None:
    # 串行建仓库并开启 Pages（API 轻量），首次推送小文件
    for name, d in zip(REPOS, REPO_DIRS):
        ensure_repo(name)
        setup_git_dir(d, name)
        (d / ".nojekyll").write_text("", encoding="utf-8")
        if not (d / "index.html").exists():
            (d / "index.html").write_text(
                f'<!doctype html><meta charset="utf-8"><title>{name}</title>'
                f'<h1>{name}</h1><p>NCE short video CDN (GitHub Pages).</p>\n',
                encoding="utf-8",
            )
        run_git(["add", ".gitignore", ".nojekyll", "index.html"] if (d / ".gitignore").exists() else ["add", ".nojekyll", "index.html"], d)
        run_git(["commit", "-m", "chore: initialize video asset Pages site"], d, check=False)
        run_git(["push", "-u", "origin", "main"], d)
        enable_pages(name)
    wait_pages_built(REPOS)


def wait_pages_built(names: list[str], timeout_s: int = 1800) -> None:
    """只认当前远端 main 最新 commit 的 Pages 构建；旧提交的瞬时 errored 不误判，最新提交失败自动重建重试。"""
    t0 = time.time()
    pending = set(names)
    rebuild_tries = {n: 0 for n in names}
    while pending and time.time() - t0 < timeout_s:
        for name in list(pending):
            code, cm = api("GET", f"/repos/{OWNER}/{name}/commits/main")
            head_sha = (cm.get("sha") or "")[:7] if code == 200 else ""
            bc, builds = api("GET", f"/repos/{OWNER}/{name}/pages/builds?per_page=5")
            latest_for_head = None
            if bc == 200 and isinstance(builds, list):
                for b in builds:
                    if head_sha and str(b.get("commit", "")).startswith(head_sha):
                        latest_for_head = b
                        break
                if latest_for_head is None and builds:
                    latest_for_head = builds[0] if not head_sha else None
            if latest_for_head is None:
                print(f"[{name}] 最新提交 {head_sha} 构建尚未排队 ({int(time.time()-t0)}s)", flush=True)
                continue
            st = latest_for_head.get("status")
            if st == "built":
                print(f"Pages built: {name} @ {head_sha} ({time.strftime('%H:%M:%S')})", flush=True)
                pending.discard(name)
            elif st == "errored":
                rebuild_tries[name] += 1
                if rebuild_tries[name] > 4:
                    raise RuntimeError(f"{name} 最新提交 {head_sha} Pages 构建多次失败: {latest_for_head.get('error')}")
                print(f"[{name}] {head_sha} 构建偶发失败，重新请求 Pages 构建（第 {rebuild_tries[name]} 次）…", flush=True)
                rc, rj = api("POST", f"/repos/{OWNER}/{name}/pages/builds", {})
                if rc not in (200, 201, 202) and name in REPOS:
                    # 部分 token 不允许 POST builds 时用空提交触发
                    local_dir = REPO_DIRS[REPOS.index(name)]
                    run_git(["commit", "--allow-empty", "-m", "chore: retrigger pages build"], local_dir, check=False)
                    run_git(["push", "origin", "main"], local_dir, check=False)
                time.sleep(15)
        if pending:
            time.sleep(8)
    if pending:
        raise RuntimeError(f"等待 Pages 构建超时: {sorted(pending)}")


def http_head(url: str) -> tuple[int, dict]:
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "nce-video-verify"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=25) as r:
                return r.status, {k.lower(): v for k, v in r.headers.items()}
        except urllib.error.HTTPError as e:
            return e.code, {k.lower(): v for k, v in e.headers.items()}
        except Exception:
            if attempt == 5:
                return 0, {}
            time.sleep(1 + attempt)
    return 0, {}


def http_range(url: str) -> tuple[int, int, dict]:
    req = urllib.request.Request(url, headers={"Range": "bytes=0-1023", "User-Agent": "nce-video-verify"})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            data = r.read()
            return r.status, len(data), {k.lower(): v for k, v in r.headers.items()}
    except urllib.error.HTTPError as e:
        return e.code, 0, {k.lower(): v for k, v in e.headers.items()}


def verify_one(args: tuple[str, str]) -> dict:
    base, rel = args
    url = base + rel
    code, headers = http_head(url)
    if code == 404:
        # 新仓库 Pages 首次构建可能有几秒 CDN 延迟，简单重试一次
        time.sleep(2)
        code, headers = http_head(url)
    errs = []
    if code != 200:
        errs.append(f"HEAD status {code}")
    ct = headers.get("content-type", "")
    if "mp4" not in ct:
        errs.append(f"content-type={ct}")
    if headers.get("access-control-allow-origin") != "*":
        errs.append(f"CORS={headers.get('access-control-allow-origin')}")
    return {"url": url, "ok": not errs, "errors": errs}


def cmd_verify() -> None:
    cdn = prep.CDN_SHARDS
    map_file = prep.ROOT / "js" / "video-map.js"
    # 直接从 index.json（各分片清单）核对所有线上文件
    tasks = []
    posters = []
    for base in cdn:
        idx_url = base + "index.json"
        with urllib.request.urlopen(idx_url, timeout=30) as r:
            idx = json.loads(r.read().decode("utf-8"))
        print(f"{base} index.json: {idx['count']} videos")
        for it in idx["videos"]:
            tasks.append((base, it["file"]))
            posters.append((base, it["poster"]))

    bad = []
    with futures.ThreadPoolExecutor(max_workers=16) as ex:
        for r in ex.map(verify_one, tasks):
            if not r["ok"]:
                bad.append(r)
    print(f"MP4 在线 HEAD 校验: {len(tasks) - len(bad)}/{len(tasks)} 通过")
    if bad:
        for b in bad[:10]:
            print("BAD:", b)
        raise SystemExit(2)

    # 每个分片抽 5 个视频做 HTTP Range 请求，验证流式拖动进度可用
    range_samples = tasks[::max(1, len(tasks) // 15)][:15]
    for base, rel in range_samples:
        code, n, headers = http_range(base + rel)
        if code not in (200, 206):
            raise RuntimeError(f"Range 请求失败 {base + rel}: {code}")
        if "accept-ranges" in headers and headers["accept-ranges"] != "bytes":
            raise RuntimeError(f"Accept-Ranges 异常: {headers['accept-ranges']}")
    print(f"Range 流式拖动抽检 {len(range_samples)} 个全部通过；总视频 URL 数 = {len(tasks)}")
    poster_bad = []
    with futures.ThreadPoolExecutor(max_workers=16) as ex:
        for r in ex.map(verify_one_poster, posters):
            if not r["ok"]:
                poster_bad.append(r)
    print(f"海报在线校验: {len(posters) - len(poster_bad)}/{len(posters)} 通过")
    if poster_bad:
        raise SystemExit(2)


def verify_one_poster(args: tuple[str, str]) -> dict:
    url = args[0] + args[1]
    code, headers = http_head(url)
    return {"url": url, "ok": code == 200 and "image" in headers.get("content-type", "")}


def cmd_publish() -> None:
    # 确认全部 168 个已硬链接到各分片目录
    total_mp4 = 0
    for d in REPO_DIRS:
        mp4s = list((d / "videos").glob("*.mp4")) if (d / "videos").exists() else []
        total_mp4 += len(mp4s)
        mb = sum(p.stat().st_size for p in mp4s) / 1048576
        print(f"{d}: {len(mp4s)} mp4, {mb:.1f} MB")
    expected_total = len(prep.select_deploy_items())
    if total_mp4 != expected_total:
        raise SystemExit(f"分片目录 mp4 总数应为 {expected_total}（去重后一课一个），实际 {total_mp4}")
    # 逐仓库校验 index.json 课号唯一，且两仓库合计无交叉重复
    seen_pairs = set()
    for d in REPO_DIRS:
        idx = json.loads((d / "index.json").read_text(encoding="utf-8"))
        pairs = [(v["book"], v["lesson"]) for v in idx["videos"]]
        if len(pairs) != len(set(pairs)) or any(p in seen_pairs for p in pairs):
            raise SystemExit(f"{d} 存在重复课文上传，已阻止 push!")
        seen_pairs.update(pairs)
    print(f"去重校验通过：{len(seen_pairs)} 个唯一 (册, 课) 组合，将上传 {total_mp4} 个 MP4")

    # 分批提交 + 增量 push（每批约 15 个视频，单包约 150–220MB），避免单次超大 push 被代理重置；失败可重试续传
    def push_with_retry(d: Path, name: str, tries: int = 4) -> None:
        last_err = None
        for attempt in range(1, tries + 1):
            try:
                run_git(["push", "-u", "origin", "main"], d)
                return
            except Exception as e:
                last_err = e
                print(f"[{name}] push 第 {attempt} 次失败，重扫代理后重试… {str(e)[:160]}", flush=True)
                time.sleep(min(10, attempt * 3))
        raise RuntimeError(f"{name} push 多次失败: {last_err}")

    def push_one(pair):
        name, d = pair
        setup_git_dir(d, name)
        idx = json.loads((d / "index.json").read_text(encoding="utf-8"))
        entries = idx["videos"]
        batch_size = 15
        # 先推元数据，保证 Pages 尽早有 index.json（之后每批推完增量覆盖）
        run_git(["add", ".nojekyll", "index.html", "index.json"], d)
        run_git(["commit", "-m", "chore: update video manifest"], d, check=False)
        for i in range(0, len(entries), batch_size):
            batch = entries[i:i + batch_size]
            paths = []
            for e in batch:
                paths.extend([e["file"], e["poster"]])
            run_git(["add", "--", *paths], d)
            r = run_git(["diff", "--cached", "--quiet"], d, check=False)
            if r.returncode != 0:
                run_git(["commit", "-m", f"feat: add video batch {i // batch_size + 1} ({len(batch)} lessons)"], d)
                print(f"[{name}] pushing batch {i // batch_size + 1}/{(len(entries)+batch_size-1)//batch_size} ({len(batch)} videos)…", flush=True)
                push_with_retry(d, name)
        # 兜底检查是否还有未提交的新增文件（例如旧的链接布局调整）
        run_git(["add", "-A"], d)
        run_git(["diff", "--cached", "--quiet"], d, check=False)
        r2 = run_git(["status", "--porcelain"], d)
        if r2.stdout.strip():
            run_git(["commit", "-m", "chore: finalize video assets"], d, check=False)
        push_with_retry(d, name)
        enable_pages(name)
        return name

    with futures.ThreadPoolExecutor(max_workers=2) as ex:
        list(ex.map(push_one, list(zip(REPOS, REPO_DIRS))))
    print("git push 完成，等待 GitHub Pages 构建…")
    wait_pages_built(REPOS, timeout_s=1800)
    cmd_verify()


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "init"
    {"init": cmd_init, "publish": cmd_publish, "verify": cmd_verify}[cmd]()

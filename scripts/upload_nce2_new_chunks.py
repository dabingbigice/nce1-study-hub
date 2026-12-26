#!/usr/bin/env python3
"""第二册 2K 原片断点续传：小分片经 GitHub Git Data API 上传，
再由 GitHub Actions 在云端按字节拼回原始 MP4（MD5 校验一致）。

用法：
  python scripts/upload_nce2_new_chunks.py --limit 1   # 试传 1 课
  python scripts/upload_nce2_new_chunks.py             # 上传全部剩余课
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures as futures
import hashlib
import json
import os
import sys
import time
from pathlib import Path

# 直连 api.github.com：实测 32MB 分片 2.5-4MB/s，稳定且不受代理节点限制
for _k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
    os.environ.pop(_k, None)

sys.path.insert(0, str(Path(__file__).resolve().parent))
import deploy_video_assets as dep  # noqa: E402
import prepare_nce2_new_videos as prep  # noqa: E402

CHUNK_SIZE = 32 * 1024 * 1024  # 32MB 原始 -> 42.7MB base64，低于 GitHub 50MB API 限制
WORKFLOW_NAME = ".github/workflows/assemble-2k.yml"
GOOD_NODES = [
    "[Japan] 日本4-极速稳定",
    "[Singapore] 新加坡2-极速稳定 [推荐]",
    "[Hong Kong] 香港3 [超高速]",
    "[Japan] 日本4 [超高速]",
]
PIPE_NAME = r"\\.\pipe\verge-mihomo-sidecar-release-587cfa0ad1e779c17c3cfee2b39da99f3bca900aab5adac359117fa1636f4c9d"
_node_idx = 0


def switch_clash_node(name: str) -> None:
    import win32file
    h = win32file.CreateFile(PIPE_NAME, win32file.GENERIC_READ | win32file.GENERIC_WRITE,
                             0, None, win32file.OPEN_EXISTING, 0, None)
    body = json.dumps({"name": name}).encode("utf-8")
    req = (f"PUT /proxies/LIVPN.com HTTP/1.1\r\nHost: localhost\r\n"
           f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n"
           f"Connection: close\r\n\r\n").encode("ascii") + body
    win32file.WriteFile(h, req)
    win32file.CloseHandle(h)


def api_retry(method: str, path: str, body: dict | None = None, tries: int = 12) -> tuple[int, dict]:
    global _node_idx
    last = None
    for i in range(1, tries + 1):
        try:
            c, j = dep.api(method, path, body)
            if c < 500 and c != 429:
                return c, j
            last = f"HTTP {c}: {str(j)[:120]}"
        except Exception as e:
            last = str(e)[:160]
        time.sleep(min(5, i * 1.0))
    raise RuntimeError(f"{method} {path} 失败 {tries} 次: {last}")


def current_head(repo: str) -> tuple[str, str]:
    c, j = api_retry("GET", f"/repos/{dep.OWNER}/{repo}/git/ref/heads/main")
    if c != 200:
        raise RuntimeError(f"无法获取 main ref: {c} {j}")
    return j["object"]["sha"], j["object"]["sha"]


def upload_blob(repo: str, raw: bytes) -> str:
    c, j = api_retry("POST", f"/repos/{dep.OWNER}/{repo}/git/blobs",
                     {"content": base64.b64encode(raw).decode("ascii"), "encoding": "base64"})
    if c != 201:
        raise RuntimeError(f"blob 上传失败: {c} {j}")
    return j["sha"]


def commit_entries(repo: str, head_sha: str, entries: list[dict], msg: str) -> str:
    c, j = api_retry("GET", f"/repos/{dep.OWNER}/{repo}/git/trees/{head_sha}")
    if c != 200:
        raise RuntimeError(f"读取 base tree 失败: {c} {j}")
    c, j = api_retry("POST", f"/repos/{dep.OWNER}/{repo}/git/trees",
                     {"base_tree": j["sha"], "tree": entries})
    if c != 201:
        raise RuntimeError(f"创建 tree 失败: {c} {j}")
    tree_sha = j["sha"]
    c, j = api_retry("POST", f"/repos/{dep.OWNER}/{repo}/git/commits",
                     {"message": msg, "tree": tree_sha, "parents": [head_sha]})
    if c != 201:
        raise RuntimeError(f"创建 commit 失败: {c} {j}")
    new_sha = j["sha"]
    c, j = api_retry("PATCH", f"/repos/{dep.OWNER}/{repo}/git/refs/heads/main", {"sha": new_sha})
    if c != 200:
        raise RuntimeError(f"更新 ref 失败: {c} {j}")
    return new_sha


WORKFLOW = r'''name: Assemble 2K lesson chunks
on:
  push:
    branches: [main]
    paths: ['chunks/**']
  workflow_dispatch:
permissions:
  contents: write
jobs:
  assemble:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Concatenate chunks into exact original MP4
        run: |
          python3 - <<'PY'
          import hashlib, json, os, shutil, subprocess
          changed = False
          if os.path.isdir('chunks'):
            for lesson in sorted(os.listdir('chunks')):
              d = os.path.join('chunks', lesson)
              mf = os.path.join(d, 'manifest.json')
              if not os.path.isfile(mf):
                continue
              m = json.load(open(mf, encoding='utf-8'))
              parts = m['parts']
              if not all(os.path.isfile(os.path.join(d, p)) for p in parts):
                continue
              target = m['target']
              os.makedirs(os.path.dirname(target), exist_ok=True)
              h = hashlib.md5()
              with open(target, 'wb') as out:
                for p in parts:
                  data = open(os.path.join(d, p), 'rb').read()
                  out.write(data)
                  h.update(data)
              assert os.path.getsize(target) == m['size'], f'size mismatch {target}'
              assert h.hexdigest() == m['md5'], f'md5 mismatch {target}'
              print('assembled', target, m['size'], m['md5'])
              shutil.rmtree(d)
              changed = True
            if not os.listdir('chunks'):
              os.rmdir('chunks')
          subprocess.run(['git', 'config', 'user.name', 'github-actions[bot]'], check=True)
          subprocess.run(['git', 'config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com'], check=True)
          if subprocess.check_output(['git', 'status', '--porcelain']).strip():
            subprocess.run(['git', 'add', '-A'], check=True)
            subprocess.run(['git', 'commit', '-m', 'chore: assemble 2K original videos from verified chunks'], check=True)
            subprocess.run(['git', 'push'], check=True)
          else:
            print('nothing to assemble')
          PY
'''


def ensure_workflow(repo: str) -> None:
    path = f"/repos/{dep.OWNER}/{repo}/contents/{WORKFLOW_NAME}"
    c, j = api_retry("GET", path)
    sha = j.get("sha") if c == 200 else None
    body = {"message": "chore: add 2K chunk assembly workflow",
            "content": base64.b64encode(WORKFLOW.encode("utf-8")).decode("ascii")}
    if sha:
        body["sha"] = sha
    c, j = api_retry("PUT", path, body)
    if c not in (200, 201):
        raise RuntimeError(f"写入 workflow 失败: {c} {j}")
    print(f"[{repo}] workflow 就绪", flush=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="最多上传课数（0=全部）")
    args = ap.parse_args()

    idx_by_repo = {}
    for r, d in enumerate(prep.SHARD_DIRS):
        idx = json.loads((d / "index.json").read_text(encoding="utf-8"))
        idx_by_repo[prep.REPOS[r]] = (d, idx["videos"])

    done = 0
    for repo, (d, entries) in idx_by_repo.items():
        c, j = api_retry("GET", f"/repos/{dep.OWNER}/{repo}/git/trees/main?recursive=1")
        remote_paths = {x["path"] for x in j.get("tree", [])}
        pending = [e for e in entries if e["file"] not in remote_paths]
        print(f"[{repo}] 待上传 {len(pending)}/{len(entries)} 课", flush=True)
        if not pending:
            ensure_workflow(repo)
            continue
        head = current_head(repo)[0]
        for e in pending:
            if args.limit and done >= args.limit:
                print("达到 --limit，停止", flush=True)
                return
            mp4 = d / e["file"]
            raw_all = mp4.read_bytes()
            md5 = hashlib.md5(raw_all).hexdigest()
            assert len(raw_all) == mp4.stat().st_size
            lesson = Path(e["file"]).stem
            parts = [f"part{i:03d}" for i in range((len(raw_all) + CHUNK_SIZE - 1) // CHUNK_SIZE)]
            prefix = f"chunks/{lesson}"
            todo = [(p, raw_all[i * CHUNK_SIZE:(i + 1) * CHUNK_SIZE])
                    for i, p in enumerate(parts)
                    if f"{prefix}/{p}" not in remote_paths]
            t0 = time.time()
            with futures.ThreadPoolExecutor(max_workers=4) as ex:
                shas = list(ex.map(lambda item: upload_blob(repo, item[1]), todo))
            entries_tree = [
                {"path": f"{prefix}/{p}", "mode": "100644", "type": "blob", "sha": sha}
                for (p, _), sha in zip(todo, shas)
            ]
            manifest = {"lesson": lesson, "target": e["file"], "size": len(raw_all),
                        "md5": md5, "parts": parts}
            c, j = api_retry("POST", f"/repos/{dep.OWNER}/{repo}/git/blobs",
                             {"content": base64.b64encode(json.dumps(manifest).encode()).decode(),
                              "encoding": "base64"})
            entries_tree.append({"path": f"{prefix}/manifest.json", "mode": "100644",
                                 "type": "blob", "sha": j["sha"]})
            head = commit_entries(repo, head, entries_tree,
                                  f"chore: upload 2K chunks for {lesson}")
            remote_paths.update(x["path"] for x in entries_tree)
            done += 1
            print(f"[{repo}] {lesson}: {len(todo)}/{len(parts)} 分片 {len(raw_all)/1048576:.1f}MB "
                  f"md5={md5[:8]} 用时 {time.time()-t0:.1f}s (累计 {done})", flush=True)
        ensure_workflow(repo)
    print(f"分片上传完成：{done} 课，等待 GitHub Actions 拼接", flush=True)


if __name__ == "__main__":
    main()

# -*- coding: utf-8 -*-
"""向已加载模型的 Kaggle 内核注入 4 张测试图，下载后供人工/视觉检查。"""
import json
import os
import subprocess
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
TASKS = r"C:/Users/Administrator/AppData/Local/Temp/nce_batch_tasks.json"
TMP = os.path.join(HERE, ".kg_tmp", "test_regen")
os.makedirs(TMP, exist_ok=True)
PROXY = open(os.path.join(HERE, ".kaggle_proxy_url"), encoding="utf-8").read().strip().rstrip("/")
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
TEST = ["lesson143-s08.jpg", "lesson095-g12.jpg", "lesson084-g03.jpg", "lesson011-s03.jpg"]


def fetch(url, dst=None, timeout=60):
    try:
        r = OPENER.open(url, timeout=timeout)
        data = r.read()
        if dst:
            open(dst, "wb").write(data)
        return r.status == 200, data
    except Exception as e:
        return False, repr(e)[:120]


def main():
    tasks = json.load(open(TASKS, encoding="utf-8"))
    by = {os.path.basename(t["out"]): t for t in tasks if str(t.get("book")) in ("1", "2")}
    batch = []
    for i, name in enumerate(TEST):
        t = by[name]
        key = "T|%s" % name
        batch.append((key, t.get("prompt_en") or t["prompt"], t["line"]))
        print(i, name, "|", t["line"])
        print("   ", batch[-1][1][:220])

    code = "PROMPTS_BATCH = " + repr(batch) + "\n"
    code += open(os.path.join(HERE, ".kk_gen_regen.py"), encoding="utf-8").read()
    cf = os.path.join(HERE, ".kg_tmp", "_inject_test.py")
    open(cf, "w", encoding="utf-8").write(code)
    env = os.environ.copy()
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
        env.pop(k, None)
    r = subprocess.run(["node", os.path.join(HERE, ".kk_submit.js"), cf, "60"],
                       capture_output=True, text=True, env=env, timeout=120)
    print("submit:", (r.stdout or "") + (r.stderr or ""))

    deadline = time.time() + 600
    done = set()
    while time.time() < deadline:
        ok, _ = fetch(PROXY + "/files/outputs/manifest_regen.json",
                      os.path.join(TMP, "manifest_regen.json"), timeout=30)
        if ok:
            try:
                mf = json.load(open(os.path.join(TMP, "manifest_regen.json"), encoding="utf-8"))
            except Exception:
                mf = []
            for e in mf:
                if e.get("ok") and e.get("key") not in done and e.get("file"):
                    ok2, _ = fetch(PROXY + "/files/outputs/" + e["file"],
                                   os.path.join(TMP, e["file"]), timeout=60)
                    if ok2:
                        done.add(e["key"])
                        print("LANDED", e["key"], e["file"])
            if len(done) >= len(batch):
                break
        time.sleep(15)
    print("DONE", len(done), "/", len(batch), "->", TMP)


if __name__ == "__main__":
    main()

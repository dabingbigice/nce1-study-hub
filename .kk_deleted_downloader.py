# -*- coding: utf-8 -*-
"""NCE1/NCE2 补图纯下载器：只轮询 Kaggle 的 manifest_regen.json 并落地，不重复提交。"""
import datetime
import importlib.util
import json
import os
import sys
import time
import urllib.request
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ILL = os.path.join(HERE, "illustrations")
TASKS = r"C:/Users/Administrator/AppData/Local/Temp/nce_batch_tasks.json"
LOG = os.path.join(ILL, "kk_deleted_downloader.log")
PROG = os.path.join(ILL, "kaggle_deleted_regen_progress.json")
TMP = os.path.join(HERE, ".kg_tmp")
PROXY_F = os.path.join(HERE, ".kaggle_proxy_url")
os.makedirs(TMP, exist_ok=True)
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def log(msg):
    line = "[%s] %s" % (datetime.datetime.now().strftime("%H:%M:%S"), msg)
    print(line, flush=True)
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def fetch(url, dst=None, timeout=90):
    # 先试系统代理；新会话的 jupyter-proxy 常出现 SSL EOF，失败立即回退直连
    px = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or ""
    for use in ([px, ""] if px else [""]):
        op = urllib.request.build_opener(
            urllib.request.ProxyHandler({"https": use, "http": use}) if use
            else urllib.request.ProxyHandler({}))
        try:
            r = op.open(url, timeout=timeout)
            data = r.read()
            if dst:
                with open(dst, "wb") as f:
                    f.write(data)
            return r.status == 200, data
        except Exception:
            continue
    return False, None


def landed(t):
    o = t.get("out", "")
    return os.path.exists(o) and os.path.getsize(o) > 20000


def write_prog(**kw):
    try:
        obj = {}
        if os.path.exists(PROG):
            obj = json.load(open(PROG, encoding="utf-8")) or {}
        obj.update(kw)
        obj["updated_at"] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        tmp = PROG + ".tmp"
        json.dump(obj, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        os.replace(tmp, PROG)
    except Exception:
        pass


def main():
    p = open(PROXY_F, encoding="utf-8").read().strip().rstrip("/")
    tasks = json.load(open(TASKS, encoding="utf-8"))
    targets = [t for t in tasks if str(t.get("book")) in ("1", "2") and not landed(t)]
    targets.sort(key=lambda t: (int(t["book"]), int(t["lesson"]), int(t["scene"])))
    keymap = {"D|%s|%s|%s" % (t["book"], t["lesson"], t["scene"]): t for t in targets}
    log("START remaining=%d" % len(targets))
    if not targets:
        write_prog(state="complete", done=0, remaining=0, note="没有缺图")
        return

    spec = importlib.util.spec_from_file_location("addsub", os.path.join(HERE, ".add_subtitle.py"))
    SUB = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(SUB)

    mf_local = os.path.join(TMP, "manifest_deleted.json")
    deadline = time.time() + 6 * 3600
    last = -1
    while time.time() < deadline:
        ok, _ = fetch(p + "/files/outputs/manifest_regen.json", mf_local, timeout=30)
        if ok and os.path.exists(mf_local):
            try:
                manifest = json.load(open(mf_local, encoding="utf-8"))
            except Exception:
                manifest = []
            for e in manifest:
                if not e.get("ok"):
                    continue
                t = keymap.get(e.get("key"))
                if not t or landed(t):
                    continue
                fn = e.get("file")
                if not fn:
                    continue
                src = os.path.join(TMP, "dl_" + fn)
                okimg, _ = fetch(p + "/files/outputs/" + fn, src, timeout=90)
                if not okimg:
                    continue
                try:
                    im = Image.open(src).convert("RGB")
                    os.makedirs(os.path.dirname(t["out"]), exist_ok=True)
                    im.save(t["out"], "JPEG", quality=92, optimize=True)
                    SUB.add_subtitle(t["out"], t.get("line", ""))
                    log("LANDED %s" % os.path.basename(t["out"]))
                except Exception as ex:
                    log("IMG_FAIL %s %s" % (fn, repr(ex)[:160]))
        done = sum(1 for t in keymap.values() if landed(t))
        if done != last:
            write_prog(book="NCE1+NCE2", state="running", total=len(keymap), done=done,
                       remaining=len(keymap) - done, note="Kaggle 生成中")
            log("progress %d/%d" % (done, len(keymap)))
            last = done
        if done >= len(keymap):
            break
        time.sleep(15)

    done = sum(1 for t in keymap.values() if landed(t))
    write_prog(state="complete" if done >= len(keymap) else "partial",
               done=done, remaining=len(keymap) - done,
               note="完成" if done >= len(keymap) else "超时，可重跑续传")
    log("DONE %d/%d" % (done, len(keymap)))


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    main()

# -*- coding: utf-8 -*-
"""把 NCE1/NCE2 缺图任务提交到已加载模型的 Kaggle 交互内核，并落地 + 叠字幕。

特点：
- 只处理任务表中 book=1/2 且目标 jpg 不存在（<20KB）的任务，天然断点续传；
- 使用独立 manifest_regen.json / rg_NNN.png，避免与其它批次冲突；
- 逐张下载、转 JPG、叠英文字幕，写进度文件供监控台读取。
"""
import datetime
import importlib.util
import json
import os
import subprocess
import sys
import time
import urllib.request
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ILL = os.path.join(HERE, "illustrations")
TASKS = r"C:/Users/Administrator/AppData/Local/Temp/nce_batch_tasks.json"
LOG = os.path.join(ILL, "kk_deleted_regen.log")
PROG = os.path.join(ILL, "kaggle_deleted_regen_progress.json")
CUR = os.path.join(ILL, "kaggle_deleted_regen_current.json")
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
    try:
        r = _OPENER.open(url, timeout=timeout)
        data = r.read()
        if dst:
            with open(dst, "wb") as f:
                f.write(data)
        return r.status == 200, data
    except Exception:
        return False, None


def proxy():
    return open(PROXY_F, encoding="utf-8").read().strip().rstrip("/")


def kernel_state(p):
    ok, data = fetch(p + "/api/kernels", timeout=15)
    if ok and data:
        try:
            d = json.loads(data)
            return d[0]["execution_state"] if d else "none"
        except Exception:
            return "err"
    return "err"


def submit_code(code, busy_wait=90):
    cf = os.path.join(TMP, "_inject_deleted.py")
    open(cf, "w", encoding="utf-8").write(code)
    env = os.environ.copy()
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
        env.pop(k, None)
    try:
        r = subprocess.run(["node", os.path.join(HERE, ".kk_submit.js"), cf, str(busy_wait)],
                           capture_output=True, text=True, env=env, timeout=busy_wait + 30)
        return (r.stdout or "") + (r.stderr or "")
    except Exception as e:
        return "SUBMIT_ERR " + repr(e)[:160]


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


def set_current(**kw):
    try:
        obj = {}
        if os.path.exists(CUR):
            obj = json.load(open(CUR, encoding="utf-8")) or {}
        obj.update(kw)
        obj["updated_at"] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        tmp = CUR + ".tmp"
        json.dump(obj, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        os.replace(tmp, CUR)
    except Exception:
        pass


def main():
    p = proxy()
    tasks = json.load(open(TASKS, encoding="utf-8"))
    todo = [t for t in tasks if str(t.get("book")) in ("1", "2") and not landed(t)]
    todo.sort(key=lambda t: (int(t["book"]), int(t["lesson"]), int(t["scene"])))
    log("START todo=%d" % len(todo))
    write_prog(book="NCE1+NCE2", state="running", total=len(todo), done=0,
               remaining=len(todo), note="提交 Kaggle 补图")
    if not todo:
        write_prog(state="complete", done=0, remaining=0, note="没有缺图")
        log("NOTHING TO DO")
        return

    spec = importlib.util.spec_from_file_location("addsub", os.path.join(HERE, ".add_subtitle.py"))
    SUB = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(SUB)

    batch, keymap = [], {}
    for t in todo:
        key = "D|%s|%s|%s" % (t["book"], t["lesson"], t["scene"])
        prompt = str(t.get("prompt_en") or t.get("prompt") or "").strip()
        if not prompt:
            log("SKIP empty prompt %s" % t["out"])
            continue
        batch.append((key, prompt, t.get("line", "")))
        keymap[key] = t
    log("batch=%d bytes=%d" % (len(batch), len(repr(batch))))

    # kernel 已确认空闲；若忙则直接排队，避免等待循环被网络抖动卡住
    st = kernel_state(p)
    log("kernel state=%s" % st)

    inj = "PROMPTS_BATCH = " + repr(batch) + "\n"
    inj += open(os.path.join(HERE, ".kk_gen_regen.py"), encoding="utf-8").read()
    res = ""
    for attempt in range(4):
        res = submit_code(inj, busy_wait=90)
        log("submit try %d: %s" % (attempt + 1, res.strip()[-200:]))
        if "SUBMITTED_BUSY" in res:
            break
        time.sleep(10)
    if "SUBMITTED_BUSY" not in res and "KERNEL_ERROR" in res:
        write_prog(state="error", note=res[-300:])
        return

    mf_local = os.path.join(TMP, "manifest_deleted.json")
    try:
        os.remove(mf_local)
    except Exception:
        pass
    done = set()
    deadline = time.time() + max(3600, len(batch) * 180)
    last = -1
    while time.time() < deadline:
        ok, _ = fetch(p + "/files/outputs/manifest_regen.json", mf_local, timeout=30)
        if ok and os.path.exists(mf_local):
            try:
                manifest = json.load(open(mf_local, encoding="utf-8"))
            except Exception:
                manifest = []
            for e in manifest:
                key = e.get("key")
                if key in done or not e.get("ok"):
                    continue
                t = keymap.get(key)
                if not t or landed(t):
                    done.add(key)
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
                    done.add(key)
                    log("LANDED %s (%d/%d)" % (os.path.basename(t["out"]), len(done), len(batch)))
                    set_current(lesson=t["lesson"], scene=t["scene"], file=os.path.basename(t["out"]))
                    write_prog(done=len(done), remaining=len(batch) - len(done))
                except Exception as ex:
                    log("IMG_FAIL %s %s" % (fn, repr(ex)[:160]))
        if len(done) != last:
            write_prog(done=len(done), remaining=len(batch) - len(done))
            last = len(done)
        if len(done) >= len(batch):
            break
        time.sleep(15)

    write_prog(state="complete" if len(done) >= len(batch) else "partial",
               done=len(done), remaining=len(batch) - len(done),
               note="完成" if len(done) >= len(batch) else "超时/中断，可重跑续传")
    log("DONE %d/%d" % (len(done), len(batch)))


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    main()

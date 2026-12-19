# -*- coding: utf-8 -*-
"""Kaggle 生图系统（独立）后端桥接。

完全独立于原有 8799 插画监控台：自己的端口(8801)、自己的状态目录、自己的作品库。
只复用 kaggle-gen skill 作为执行引擎，不 import 原有系统的任何模块。

接口：
  backends_status() / kaggle_status() / jobs() / submit(payload)
  presets_get() / presets_save() / gallery() / studio_media()
"""
import json
import os
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PY = r"C:/Users/Administrator/.workbuddy/binaries/python/versions/3.13.12/python.exe"
SKILL = r"C:/Users/Administrator/.workbuddy/skills/kaggle-gen"
K_SCRIPTS = os.path.join(SKILL, "scripts")
K_OUT = os.path.join(SKILL, "outputs", "image")

# 独立存储（与原有 illustrations/ 完全隔离）
STATE_DIR = os.path.join(HERE, "state")
OUT_DIR = os.path.join(HERE, "outputs")
JOBS_PATH = os.path.join(STATE_DIR, "jobs.json")
PRESETS_PATH = os.path.join(STATE_DIR, "presets.json")
CONFIG_PATH = os.path.join(STATE_DIR, "config.json")

BACKENDS = {
    "kaggle": {"name": "Kaggle · FLUX.2 Klein 4B", "desc": "免费 GPU · 每周 30h · 批量出图", "color": "#39c5cf"},
    "colab": {"name": "Colab · FLUX.2 Klein 4B", "desc": "L4 隧道 · 约 3 秒/张 · 需按需开机", "color": "#a371f7"},
    "bailian": {"name": "百炼 Wan2.7-Image", "desc": "阿里云 API · 0.2 元/张 · 稳定", "color": "#58a6ff"},
}

_LOCK = threading.RLock()
_THREADS = {}

for _d in (STATE_DIR, OUT_DIR):
    os.makedirs(_d, exist_ok=True)


def _jload(p, default):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return default


def _jsave(p, obj):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
    os.replace(tmp, p)


def _now():
    return time.strftime("%Y-%m-%d %H:%M:%S")


def _kclient():
    if K_SCRIPTS not in sys.path:
        sys.path.insert(0, K_SCRIPTS)
    import kaggle_client as K  # noqa: PLC0415
    return K


def _upsert(job):
    with _LOCK:
        jobs = _jload(JOBS_PATH, [])
        jobs = [j for j in jobs if j.get("id") != job["id"]]
        jobs.insert(0, job)
        del jobs[200:]
        _jsave(JOBS_PATH, jobs)


def jobs():
    return _jload(JOBS_PATH, [])


# ------------------------------------------------------------------ 后端状态

def backends_status():
    out = {}
    K = _kclient()
    cs = K.credentials_status()
    cfg = _jload(CONFIG_PATH, {})
    slug = cfg.get("kernel_slug") or K.jload(K.CONFIG_PATH, {}).get("kernel_slug", "")
    out["kaggle"] = {
        **BACKENDS["kaggle"],
        "available": bool(cs.get("configured")),
        "detail": cs.get("help", ""),
        "username": cs.get("username", ""),
        "kernel": slug,
    }
    colab_on = False
    try:
        op = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with op.open("http://127.0.0.1:8000/system_stats", timeout=3) as r:
            colab_on = r.status == 200
    except Exception:  # noqa: BLE001
        pass
    out["colab"] = {
        **BACKENDS["colab"], "available": colab_on,
        "detail": "隧道在线，可生成" if colab_on else "未开机，生成时按需拉起（需代理）",
    }
    env_path = os.path.join(ROOT, ".env")
    bailian_on = False
    try:
        txt = open(env_path, encoding="utf-8").read()
        bailian_on = "BAILIAN_API_KEY=" in txt and len(txt.split("BAILIAN_API_KEY=", 1)[1].splitlines()[0].strip()) > 4
    except Exception:  # noqa: BLE001
        pass
    out["bailian"] = {
        **BACKENDS["bailian"], "available": bailian_on,
        "detail": "API Key 已配置" if bailian_on else "未配置 BAILIAN_API_KEY（.env）",
    }
    return out


def kaggle_status():
    K = _kclient()
    cs = K.credentials_status()
    # 本地 config 可覆盖 skill 的 kernel_slug
    local_cfg = _jload(CONFIG_PATH, {})
    skill_cfg = K.jload(K.CONFIG_PATH, {})
    slug = local_cfg.get("kernel_slug") or skill_cfg.get("kernel_slug", "")
    kernel = {"status": "not_configured"}
    logs = []
    if cs.get("configured") and "/" in slug and "REPLACE_ME" not in slug:
        try:
            kernel = K.kernel_status(slug)
            logs = K.kernel_logs(slug, 40)
        except Exception as e:  # noqa: BLE001
            kernel = {"status": "error", "error": str(e)[:200]}
    kjobs = [j for j in jobs() if j.get("backend") == "kaggle"]
    pngs = [f for f in os.listdir(OUT_DIR) if f.lower().endswith(".png")] if os.path.isdir(OUT_DIR) else []
    return {
        "credentials": cs,
        "config": {"kernel_slug": slug, "model": skill_cfg.get("model"),
                   "accelerator": skill_cfg.get("accelerator"),
                   "default_steps": skill_cfg.get("default_steps"),
                   "batch_size": skill_cfg.get("batch_size")},
        "kernel": kernel,
        "logs": logs,
        "local_outputs": len(pngs),
        "jobs": kjobs[:12],
    }


def setup_kernel(slug):
    """写本地 config 并调用 skill 的 kg.py setup。"""
    slug = str(slug or "").strip()
    if "/" not in slug or " " in slug:
        return {"ok": False, "err": "slug 格式应为 用户名/kernel名"}
    cfg = _jload(CONFIG_PATH, {})
    cfg["kernel_slug"] = slug
    _jsave(CONFIG_PATH, cfg)
    # 同步到 skill（执行引擎读它自己的 config）
    K = _kclient()
    skill_cfg = K.jload(K.CONFIG_PATH, {})
    skill_cfg["kernel_slug"] = slug
    K.jsave(K.CONFIG_PATH, skill_cfg)
    K.ensure_metadata(slug)
    return {"ok": True, "slug": slug}


# ------------------------------------------------------------------ 预设

def presets_get():
    return _jload(PRESETS_PATH, {"presets": []})


def presets_save(payload):
    presets = payload.get("presets", []) if isinstance(payload, dict) else []
    cleaned = []
    for p in presets[:200]:
        if isinstance(p, dict) and str(p.get("text", "")).strip():
            cleaned.append({
                "id": str(p.get("id") or int(time.time() * 1000)),
                "name": str(p.get("name") or "未命名")[:60],
                "text": str(p["text"])[:4000],
            })
    _jsave(PRESETS_PATH, {"presets": cleaned})
    return {"ok": True, "count": len(cleaned)}


# ------------------------------------------------------------------ 生成

def _size_to_wh(size):
    presets = {
        "16:9": (1024, 576), "9:16": (576, 1024), "1:1": (1024, 1024),
        "4:3": (1024, 768), "3:4": (768, 1024), "3:2": (1152, 768), "2:3": (768, 1152),
    }
    if size in presets:
        return presets[size]
    if size and "x" in size:
        try:
            w, h = size.lower().split("x")
            return int(w), int(h)
        except ValueError:
            pass
    return presets["16:9"]


def submit(payload):
    backend = payload.get("backend", "kaggle")
    if backend not in BACKENDS:
        return {"ok": False, "err": "未知后端 %s" % backend}
    prompts = [str(p).strip() for p in payload.get("prompts", []) if str(p).strip()]
    if not prompts:
        return {"ok": False, "err": "提示词为空"}
    size = payload.get("size") or "16:9"
    w, h = _size_to_wh(size)
    job_id = "%s_%s" % (backend, time.strftime("%Y%m%d-%H%M%S"))
    job = {
        "id": job_id, "backend": backend, "status": "queued", "stage": "已提交",
        "prompts": prompts[:200], "prompt": prompts[0][:200], "count": len(prompts),
        "size": size, "width": w, "height": h,
        "steps": int(payload.get("steps") or 12), "seed": int(payload.get("seed") or -1),
        "created_at": _now(), "started_at": None, "finished_at": None,
        "files": [], "error": "", "progress": 0,
    }
    _upsert(job)
    t = threading.Thread(target=_run_job, args=(job,), daemon=True, name="kgstudio-%s" % job_id)
    _THREADS[job_id] = t
    t.start()
    return {"ok": True, "job": job, "id": job_id}


def _patch(job_id, **kw):
    job = next((j for j in jobs() if j.get("id") == job_id), None)
    if job:
        job.update(kw)
        _upsert(job)


def _run_job(job):
    jid = job["id"]
    _patch(jid, status="running", started_at=_now(), stage="执行中")
    try:
        {"kaggle": _run_kaggle, "colab": _run_colab, "bailian": _run_bailian}[job["backend"]](job)
    except Exception as e:  # noqa: BLE001
        _patch(jid, status="failed", stage="失败", error=str(e)[:400], finished_at=_now())


def _run_kaggle(job):
    jid = job["id"]
    K = _kclient()
    cs = K.credentials_status()
    if not cs.get("configured"):
        _patch(jid, status="failed", stage="未配置凭证", error=cs.get("help"), finished_at=_now())
        return
    local_cfg = _jload(CONFIG_PATH, {})
    skill_cfg = K.jload(K.CONFIG_PATH, {})
    slug = local_cfg.get("kernel_slug") or skill_cfg.get("kernel_slug", "")
    if not slug or "/" not in slug or "REPLACE_ME" in slug:
        _patch(jid, status="failed", stage="未配置 kernel",
               error="请先在页面设置 Kaggle kernel（用户名/kernel名）", finished_at=_now())
        return
    # 把本地覆盖的 slug 同步给执行引擎
    if slug != skill_cfg.get("kernel_slug"):
        skill_cfg["kernel_slug"] = slug
        K.jsave(K.CONFIG_PATH, skill_cfg)
    batch_size = int(skill_cfg.get("batch_size") or 8)
    prompts = job["prompts"]
    total = (len(prompts) + batch_size - 1) // batch_size
    all_files = []
    for bi in range(total):
        part = prompts[bi * batch_size:(bi + 1) * batch_size]
        _patch(jid, stage="批次 %d/%d · 推送 kernel" % (bi + 1, total),
               progress=int(bi / total * 100))
        K.write_notebook(part, steps=job["steps"], width=job["width"], height=job["height"], seed=job["seed"])
        K.ensure_metadata(slug)
        K.push_kernel()
        _patch(jid, stage="批次 %d/%d · 云端运行中" % (bi + 1, total))
        deadline = time.time() + int(skill_cfg.get("job_timeout_sec") or 3600)
        while time.time() < deadline:
            st = K.kernel_status(slug)
            s = st.get("status", "")
            if st.get("hasError") or s in ("error", "failed", "cancelled"):
                raise RuntimeError(st.get("failureMessage") or ("kernel %s" % s))
            if st.get("isComplete") or s in ("complete", "completed"):
                break
            time.sleep(int(skill_cfg.get("poll_interval_sec") or 15))
        else:
            raise RuntimeError("等待 kernel 超时")
        names = K.kernel_output(slug, K_OUT)
        pngs = [n for n in names if n.lower().endswith(".png")]
        # 复制到本系统独立作品库
        import shutil  # noqa: PLC0415
        for n in pngs:
            src = os.path.join(K_OUT, n)
            dst = os.path.join(OUT_DIR, n)
            if os.path.abspath(src) != os.path.abspath(dst) and os.path.exists(src):
                shutil.copy2(src, dst)
            all_files.append(os.path.join(OUT_DIR, n))
        _patch(jid, progress=int((bi + 1) / total * 100))
    _patch(jid, status="succeeded", stage="完成", files=all_files, progress=100, finished_at=_now())


def _run_colab(job):
    jid = job["id"]
    import importlib.util  # noqa: PLC0415
    spec = importlib.util.spec_from_file_location("comfy_gen", os.path.join(ROOT, ".comfy_gen.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    out = []
    for i, p in enumerate(job["prompts"]):
        _patch(jid, stage="Colab 生成 %d/%d" % (i + 1, job["count"]),
               progress=int(i / job["count"] * 100))
        res = mod.generate(p, OUT_DIR, size=(job["width"], job["height"]),
                           steps=job["steps"], seed=(job["seed"] + i) if job["seed"] >= 0 else -1)
        if res.get("status") == "ok":
            out.append(res["local_path"])
        else:
            raise RuntimeError(res.get("detail") or res.get("error_class", "生成失败"))
    _patch(jid, status="succeeded", stage="完成", files=out, progress=100, finished_at=_now())


def _run_bailian(job):
    jid = job["id"]
    wrapper = os.path.join(ROOT, ".bailian_gen.py")
    out = []
    for i, p in enumerate(job["prompts"]):
        _patch(jid, stage="百炼生成 %d/%d" % (i + 1, job["count"]),
               progress=int(i / job["count"] * 100))
        proc = subprocess.run(
            [PY, wrapper, p, "--out", OUT_DIR, "--size", "%dx%d" % (job["width"], job["height"])],
            capture_output=True, text=True, timeout=300)
        try:
            res = json.loads(proc.stdout.strip().splitlines()[-1])
        except Exception:  # noqa: BLE001
            raise RuntimeError("百炼返回解析失败：%s" % (proc.stdout or proc.stderr)[-200:])
        if res.get("status") == "ok":
            out.append(res.get("local_path"))
        else:
            raise RuntimeError(res.get("detail", "生成失败"))
    _patch(jid, status="succeeded", stage="完成", files=out, progress=100, finished_at=_now())


# ------------------------------------------------------------------ 作品库

def gallery(limit=120):
    items = []
    for fn in os.listdir(OUT_DIR):
        if not fn.lower().endswith((".png", ".jpg", ".jpeg")):
            continue
        fp = os.path.join(OUT_DIR, fn)
        try:
            st = os.stat(fp)
        except OSError:
            continue
        items.append({"name": fn, "src": "studio", "mtime": st.st_mtime, "size": st.st_size,
                      "url": "/media?name=" + urllib.parse.quote(fn),
                      "time": time.strftime("%m-%d %H:%M", time.localtime(st.st_mtime))})
    items.sort(key=lambda x: x["mtime"], reverse=True)
    return items[:limit]


def studio_media(name):
    safe = os.path.basename(name)
    if not safe or safe != name:
        return None
    fp = os.path.join(OUT_DIR, safe)
    if not os.path.isfile(fp):
        return None
    return fp, ("image/png" if fp.lower().endswith(".png") else "image/jpeg")

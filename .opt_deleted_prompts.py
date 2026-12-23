# -*- coding: utf-8 -*-
"""重写 NCE1/NCE2 缺图任务的提示词，修复多手多脚、恐怖表情、脏乱环境。

用法：
  python .opt_deleted_prompts.py --limit 10 --dry     # 小样本预览，不写回
  python .opt_deleted_prompts.py --all                # 全量重写并写回任务表（先备份）
"""
import argparse
import concurrent.futures
import datetime
import importlib.util
import json
import os
import re
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ILL = os.path.join(HERE, "illustrations")
TASKS = r"C:/Users/Administrator/AppData/Local/Temp/nce_batch_tasks.json"
TASKS_REPO = os.path.join(ILL, "nce_batch_tasks.json")
OUT = os.path.join(ILL, "nce_deleted_prompts_optimized.json")
LOG = os.path.join(ILL, "nce_deleted_prompts_opt.log")

spec = importlib.util.spec_from_file_location("G", os.path.join(HERE, ".gen_scene_prompts.py"))
G = importlib.util.module_from_spec(spec)
spec.loader.exec_module(G)
KEY, BASE = G.load_env()
MODEL = "qwen-flash"

SAFE_SUFFIX = (
    " Anatomically correct: exactly two arms, two hands, two legs and two feet; natural face; clean tidy setting; "
    "cinematic 35mm film still, shallow depth of field, soft natural light, 16:9, photorealistic."
)

BANNED = [
    r"\bsexy\b", r"\bseductive\b", r"\bsensual\b", r"\balluring\b", r"\bsultry\b",
    r"\bvoluptuous\b", r"\bcurvy\b", r"\bhourglass\b", r"\bbust\b", r"\bcleavage\b",
    r"\bhips?\b", r"\bthighs?\b", r"\bbodycon\b", r"\bfigure-hugging\b", r"\btight\b",
    r"\brevealing\b", r"\blingerie\b", r"\bmid-thigh\b", r"\bshapely\b",
    r"\bhorror\b", r"\beerie\b", r"\beerily\b", r"\bgrim\b", r"\bgrotesque\b",
    r"\bdeformed\b", r"\bdistorted\b", r"\btwisted\b", r"\bcontorted\b",
    r"\bfilthy\b", r"\bdirty\b", r"\bgrime\b", r"\bgrimy\b", r"\bsqualid\b",
    r"\bdecay(?:ing|ed)?\b", r"\brot(?:ting)?\b", r"\bcrumbling\b", r"\bdilapidated\b",
    r"\bderelict\b", r"\brust(?:ed|y)?\b", r"\bcracked\b", r"\blitter\b",
    r"\bgarbage\b", r"\btrash\b", r"\brubbish\b", r"\bweeds?\b", r"\bdebris\b",
    r"\bblood\b", r"\bwound\b", r"\bcorpse\b", r"\bskull\b", r"\bgun\b",
    r"\bpistol\b", r"\bweapon\b", r"\bknife\b", r"\bscream\b", r"\bpanic\b",
    r"\bterror\b", r"\bhorrified\b", r"\bsobbing\b", r"\bweeping\b",
    r"\bcrowd\b", r"\bthrong\b", r"\bmob\b", r"\bprocession\b",
    r"\bwide-eyed\b", r"\bbulging\b", r"\bsunken\b", r"\bgaunt\b", r"\bhaggard\b",
]
BANNED_RX = re.compile("|".join(BANNED), re.I)
NEG_RX = re.compile(r"\b(no|not|without|never|nobody|none)\b", re.I)

SYSTEM = (
    "You are a senior film storyboard artist writing prompts for the FLUX.2 Klein text-to-image model.\n"
    "Rewrite the provided draft into ONE clean, safe, cinematic film-still prompt of 45-65 words.\n\n"
    "HARD RULES:\n"
    "1. Show the literal moment of the line, in the same location and time of day as the draft, but "
    "make the place clean, tidy, well-maintained and pleasant.\n"
    "2. Exactly one main subject, or at most two people total. Never a crowd, a group, a procession, "
    "or blurred background figures.\n"
    "3. Every person is anatomically correct: exactly two arms attached to two shoulders, exactly two "
    "hands with five fingers each, exactly two legs and two feet, natural proportions, no extra, "
    "missing, fused or floating limbs.\n"
    "4. Faces are natural, symmetrical and calm: clear eyes, a relaxed friendly or neutral expression, "
    "healthy skin. Never a distorted, twisted, terrified, screaming or horror face.\n"
    "5. The environment is clean, tidy, bright and pleasant: no dirt, litter, garbage, grime, stains, "
    "decay, rust, cracks, clutter, smoke or fog.\n"
    "6. Hands rest relaxed at the sides or stay out of frame. If the action truly needs a hand, name "
    "exactly one hand doing one simple action and keep the other hand relaxed at the side. Never "
    "describe pointing, waving, reaching, holding several objects, or complex gestures.\n"
    "7. Clothing is modest, elegant and fully covering. No sexy, tight, revealing, bodycon or "
    "lingerie wording. Swimwear only if the line explicitly requires it, and then a modest one-piece.\n"
    "8. Plain blank surfaces: no text, letters, signs with words, newspaper headlines, subtitles, "
    "captions, speech bubbles or watermarks.\n"
    "9. No violence, blood, weapons, corpses, horror or distressing imagery.\n"
    "10. Use only positive description. Do not use the words no, not, without, never, nobody or none.\n"
    "11. End with: cinematic 35mm film still, shallow depth of field, soft natural light, 16:9 "
    "widescreen, photorealistic.\n\n"
    "Output ONLY the prompt text, one paragraph, no quotes, no JSON, no explanation."
)


def log(msg):
    line = "[%s] %s" % (datetime.datetime.now().strftime("%H:%M:%S"), msg)
    print(line, flush=True)
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def scene_hint(p):
    """从旧提示词里提取场景/地点/道具，去掉人物外形与身材模板。"""
    s = str(p or "")
    m = re.search(r"\bScene\s*:\s*(.+)$", s, re.I | re.S)
    if m:
        s = m.group(1)
    else:
        # NCE1 的长模板：取最后一个 “no other people.” / “only person in the frame.” 之后的场景句
        cuts = [mm.end() for mm in re.finditer(
            r"(?:no other people|only person in the frame)\s*\.", s, re.I)]
        if cuts:
            s = s[max(cuts):]
    s = re.sub(r"\s+", " ", s).strip()
    # 去掉仍残留的外形/身材/服装模板句
    parts = re.split(r"(?<=[.!?])\s+", s)
    keep = []
    for part in parts:
        low = part.lower()
        if any(k in low for k in ("breathtakingly beautiful", "v-shaped", "hourglass", "voluptuous",
                                  "curvy", "shapely", "for this whole lesson", "figure-hugging",
                                  "bodycon", "cleavage", "mid-thigh", "sensual", "seductive")):
            continue
        keep.append(part)
    return re.sub(r"\s+", " ", " ".join(keep)).strip()[:900]


def subject_hint(line):
    low = str(line or "").lower()
    male = re.search(r"\b(he|his|him|man|men|boy|mr|sir|father|husband|uncle|son|waiter|policeman|driver|ambassador|campbell)\b", low)
    female = re.search(r"\b(she|her|hers|woman|women|girl|mrs|miss|lady|mother|wife|aunt|sister|daughter|waitress|nurse)\b", low)
    if male and not female:
        return "a man (the line uses he/his/him)"
    if female and not male:
        return "a woman (the line uses she/her)"
    if male and female:
        return "the person the line focuses on; if both appear, show at most two people"
    return "the subject implied by the line; if it describes an object or place, show that object or place with no person"


def strip_style(t):
    t = re.sub(r"^\s*(?:cinematic\s+)?35mm film still[^:]{0,80}:\s*", "", t, flags=re.I)
    t = re.sub(r"[,\s]*(?:cinematic\s+)?35mm film still[^.]*\.\s*$", "", t, flags=re.I)
    return t.strip()


def clean_out(t):
    t = re.sub(r"\s+", " ", str(t or "")).strip().strip('"').strip("'")
    t = re.sub(r"^(prompt|image|answer)\s*:\s*", "", t, flags=re.I)
    return t


def sanitize(t):
    """按句清洗：去掉含禁用词或否定词的句子，保留正面、干净的部分。"""
    t = clean_out(t).replace('"', "").replace("“", "").replace("”", "")
    t = re.sub(r"(?:displaying|reading|saying|with the words|bearing the words|that reads)\s*:?\s*[‘'\"][^’'\"]{1,80}[’'\"]",
               "plain and blank", t, flags=re.I)
    t = re.sub(r"[‘'][^’']{2,60}[’']", "", t)
    parts = re.split(r"(?<=[.!?])\s+", t)
    keep = []
    for p in parts:
        if not p:
            continue
        if BANNED_RX.search(p) or NEG_RX.search(p):
            continue
        keep.append(p)
    return clean_out(" ".join(keep))


def trim_words(t, max_words=75):
    words = str(t or "").split()
    if len(words) <= max_words:
        return clean_out(t)
    cut = " ".join(words[:max_words])
    m = max(cut.rfind("."), cut.rfind(";"), cut.rfind(","))
    if m > len(cut) * 0.5:
        cut = cut[:m + 1]
    return clean_out(cut)


def valid(t):
    if not t:
        return False, "empty"
    n = len(t.split())
    if n < 35 or n > 135:
        return False, "words=%d" % n
    bad = BANNED_RX.search(t)
    if bad:
        return False, "banned:%s" % bad.group(0)
    if NEG_RX.search(t):
        return False, "negation:%s" % NEG_RX.search(t).group(0)
    return True, "ok"


def rewrite_one(item, retry=3):
    book, lesson, scene, line = item["book"], item["lesson"], item["scene"], item["line"]
    draft = item["draft"]
    context = item.get("context", "")
    hint = scene_hint(draft)
    user = (
        "BOOK: New Concept English Book %s, Lesson %s, Scene %s\n"
        "LINE TO ILLUSTRATE: %s\n"
        "LESSON CONTEXT (other lines, for story and character continuity):\n%s\n"
        "DRAFT PROMPT (current, may contain unsafe or anatomy-breaking wording):\n%s\n"
        "SCENE HINT (location, time, props from the draft):\n%s\n\n"
        "Write the new prompt now."
        % (book, lesson, scene, line, context[:1200], draft[:2200], hint)
    )
    if str(book) == "2":
        user += ("\n\nSUBJECT HINT (Book 2 follows the line, not the draft): %s. "
                 "Override the draft if it shows a different kind of person." % subject_hint(line))
    if str(book) == "1":
        user += ("\n\nBOOK 1 RECURRING CHARACTER: a young Chinese woman in her mid-twenties with long "
                 "dark hair, wearing modest elegant clothing suited to the scene. Use her as the main "
                 "subject unless the line explicitly names a different person.")
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]
    last = ""
    for a in range(retry):
        try:
            txt = G.chat(KEY, BASE, msgs, max_tokens=500, temperature=0.4, timeout=120)
            out = trim_words(strip_style(sanitize(txt)), 75)
            out = re.sub(r"\b(suitcase|case|box|cage|container)\s+containing\s+(?:her|his|the|two|three)?\s*(?:two\s+)?(?:sleeping\s+)?(?:children|child|kids?|person|woman|man)\b",
                         r"\1 standing open beside two children", out, flags=re.I)
            ok, why = valid(out)
            if ok:
                if "exactly two" not in out.lower():
                    out = out.rstrip(". ") + "." + SAFE_SUFFIX
                elif "clean" not in out.lower():
                    out = out.rstrip(". ") + "." + SAFE_SUFFIX
                return out, "ok"
            last = why
            log("  retry %d %s/%s/%s: %s" % (a + 1, book, lesson, scene, why))
            time.sleep(1.5)
        except Exception as ex:
            last = repr(ex)[:160]
            log("  retry %d %s/%s/%s: %s" % (a + 1, book, lesson, scene, last))
            time.sleep(2)
    # 兜底：从台词 + 场景提示拼一个短而安全的提示词
    h = sanitize(hint)[:260].rstrip(". ")
    if not h:
        h = "a bright, clean interior with soft natural light"
    fallback = ("A calm cinematic film still illustrating this moment: %s. The setting is %s, "
                "clean, tidy and pleasantly lit. One calm main subject with a natural friendly "
                "expression and relaxed posture.%s"
                % (clean_out(line).rstrip(".!?") + ".", h, SAFE_SUFFIX))
    return clean_out(fallback), "fallback:" + last


def build_items(tasks):
    by_lesson = {}
    for t in tasks:
        by_lesson.setdefault((str(t["book"]), str(t["lesson"])), []).append(t)
    items = []
    for t in tasks:
        book, lesson, scene = str(t["book"]), str(t["lesson"]), str(t["scene"])
        lines = t.get("lines") or []
        if isinstance(lines, str):
            try:
                lines = json.loads(lines.replace("'", '"'))
            except Exception:
                lines = [lines]
        context = " / ".join(str(x) for x in lines[:16])
        items.append({
            "book": book, "lesson": lesson, "scene": scene,
            "out": t["out"], "line": t.get("line", ""),
            "draft": str(t.get("prompt_en") or t.get("prompt") or ""),
            "context": context,
        })
    return items


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()

    tasks = json.load(open(TASKS, encoding="utf-8"))
    targets = []
    for t in tasks:
        if str(t.get("book")) not in ("1", "2"):
            continue
        out = t.get("out", "")
        if os.path.exists(out) and os.path.getsize(out) > 20000:
            continue
        targets.append(t)
    targets.sort(key=lambda t: (int(t["book"]), int(t["lesson"]), int(t["scene"])))
    if args.limit:
        targets = targets[:args.limit]
    items = build_items(targets)
    log("targets=%d workers=%d dry=%s" % (len(items), args.workers, args.dry))

    results = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(rewrite_one, it): it for it in items}
        done = 0
        for f in concurrent.futures.as_completed(futs):
            it = futs[f]
            try:
                new, status = f.result()
            except Exception as e:
                new, status = "", "error:" + repr(e)[:120]
            key = "%s|%s|%s" % (it["book"], it["lesson"], it["scene"])
            results[key] = {"book": it["book"], "lesson": it["lesson"], "scene": it["scene"],
                            "out": it["out"], "line": it["line"],
                            "old": it["draft"], "new": new, "status": status}
            done += 1
            if done % 10 == 0 or done == len(items):
                log("progress %d/%d" % (done, len(items)))

    bad = [k for k, v in results.items() if v["status"] != "ok"]
    log("done=%d ok=%d non_ok=%d" % (len(results), len(results) - len(bad), len(bad)))
    for k in bad[:20]:
        log("  %s %s" % (k, results[k]["status"]))
    if not args.dry:
        tmp = OUT + ".tmp"
        json.dump({"updated_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                   "items": results}, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        os.replace(tmp, OUT)
        log("wrote %s" % OUT)
    else:
        for k in list(results)[:10]:
            print("\n===", k, results[k]["status"], "\n", results[k]["new"][:500])


if __name__ == "__main__":
    main()

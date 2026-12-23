# -*- coding: utf-8 -*-
"""对优化后的提示词做最后一轮确定性修正：多人场景、手部动作、风格残片、大小写。"""
import datetime
import json
import os
import re
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
OPT = os.path.join(HERE, "illustrations", "nce_deleted_prompts_optimized.json")
TASKS = r"C:/Users/Administrator/AppData/Local/Temp/nce_batch_tasks.json"
TASKS_REPO = os.path.join(HERE, "illustrations", "nce_batch_tasks.json")

MANUAL = {
    "lesson001-g05.jpg": (
        "An over-the-shoulder view of a clean, well-maintained theatre auditorium in the evening: "
        "a young man and a young woman sit close together in the row behind, whispering to each other, "
        "both with calm natural faces; only the narrator's shoulder is visible in the soft foreground. "
        "Anatomically correct: exactly two arms, two hands, two legs and two feet; natural face; clean "
        "tidy setting; cinematic 35mm film still, shallow depth of field, soft natural light, 16:9, "
        "photorealistic."
    ),
    "lesson031-g09.jpg": (
        "A middle-aged man stands in a bright, tidy living room just after the door opens, his face "
        "relaxed and warm with a gentle smile as his elderly wife enters; she wears a simple floral "
        "dress and her grey hair is neatly tied in a bun. A child's bicycle leans against the wall "
        "beside them, and both stand with hands relaxed at their sides. Anatomically correct: exactly "
        "two arms, two hands, two legs and two feet; natural face; clean tidy setting; cinematic 35mm "
        "film still, shallow depth of field, soft natural light, 16:9, photorealistic."
    ),
    "lesson031-g10.jpg": (
        "Frank's wife, an elderly woman in a modest floral dress, stands calmly in a warm, sunlit "
        "living room beside a child's bicycle leaning against the wall. A neat toolbox rests on a "
        "polished wooden table nearby, and her expression is kindly and composed, hands relaxed at "
        "her sides. Anatomically correct: exactly two arms, two hands, two legs and two feet; natural "
        "face; clean tidy setting; cinematic 35mm film still, shallow depth of field, soft natural "
        "light, 16:9, photorealistic."
    ),
    "lesson054-g12.jpg": (
        "A middle-aged man in a crisp postal uniform stands calmly at the kitchen door, a registered "
        "letter resting on the clean counter beside him, his hands relaxed at his sides. He meets the "
        "viewer's gaze with a neutral, composed expression; the kitchen is bright, tidy and "
        "uncluttered. Anatomically correct: exactly two arms, two hands, two legs and two feet; natural "
        "face; clean tidy setting; cinematic 35mm film still, shallow depth of field, soft natural "
        "light, 16:9, photorealistic."
    ),
    "lesson072-g06.jpg": (
        "Sir Malcolm Campbell sits calmly on a clean folding chair beside the gleaming Bluebird car, a "
        "blank printed results sheet resting on his lap, his hands relaxed at his sides. The salt flats "
        "stretch smoothly under a bright blue sky, sunlight illuminating the tidy, well-maintained test "
        "track; a single engineer stands nearby, facing away with a neutral expression. Anatomically "
        "correct: exactly two arms, two hands, two legs and two feet; natural face; clean tidy setting; "
        "cinematic 35mm film still, shallow depth of field, soft natural light, 16:9, photorealistic."
    ),
    "lesson085-g04.jpg": (
        "A middle-aged man in a neatly pressed dark suit stands calmly beside a sunlit school doorway, "
        "a teenage boy in a crisp school uniform standing beside him; both have hands relaxed at their "
        "sides, and the boy looks up with quiet gratitude. Warm autumn light streams through tall trees "
        "across the clean stone path. Anatomically correct: exactly two arms, two hands, two legs and "
        "two feet; natural face; clean tidy setting; cinematic 35mm film still, shallow depth of field, "
        "soft natural light, 16:9, photorealistic."
    ),
}


def dehand(t):
    t = re.sub(r"\b(?:his|her|their)\s+(?:right|left)\s+hand\s+(?:gently\s+)?"
               r"(?:resting|touching|holding|reaching|gesturing|pointing|waving|extended)[^.;]*",
               "hands relaxed at their sides", t, flags=re.I)
    t = re.sub(r"\b(?:holding|carrying|clutching|gripping)\s+(?:a|an|the|his|her|their)\s+[^.;]{0,60}",
               "standing calmly", t, flags=re.I)
    t = re.sub(r"\b(?:gesturing|pointing|reaching|waving)\s+(?:forward|toward|at|to)[^.;]*",
               "standing calmly", t, flags=re.I)
    t = re.sub(r"\s{2,}", " ", t)
    t = re.sub(r"\s+([.,;:])", r"\1", t)
    t = re.sub(r",\s*,", ",", t)
    return t.strip()


def tidy(t):
    t = re.sub(r"^\s*\d+\s+widescreen,\s*photorealistic[:.]\s*", "", t, flags=re.I)
    t = re.sub(r"^\s*[A-Za-z0-9 ,]{0,30}widescreen,\s*photorealistic[:.]\s*", "", t, flags=re.I)
    t = re.sub(r"\bshowing\s*[.,]\s*", "plain and blank. ", t, flags=re.I)
    t = re.sub(r"\bdisplaying\s*[.,]\s*", "plain and blank. ", t, flags=re.I)
    t = re.sub(r"\s{2,}", " ", t).strip()
    if t:
        t = t[0].upper() + t[1:]
    return t


def main():
    data = json.load(open(OPT, encoding="utf-8"))["items"]
    for k, v in data.items():
        base = os.path.basename(str(v.get("out", "")))
        v["new"] = tidy(dehand(MANUAL.get(base, v["new"])))
        v["words"] = len(v["new"].split())
        if base in MANUAL:
            v["status"] = "manual"

    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    for path in (TASKS, TASKS_REPO):
        tasks = json.load(open(path, encoding="utf-8"))
        n = 0
        for t in tasks:
            key = "%s|%s|%s" % (str(t.get("book")), str(t.get("lesson")), str(t.get("scene")))
            v = data.get(key)
            if not v or not v.get("new"):
                continue
            t["prompt_en"] = v["new"]
            t["prompt"] = v["new"]
            n += 1
        shutil.copyfile(path, path + ".bak-prompt-fix-" + stamp)
        tmp = path + ".tmp"
        json.dump(tasks, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        os.replace(tmp, path)
        print("UPDATED", path, n)

    tmp = OPT + ".tmp"
    json.dump({"updated_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
               "items": data}, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, OPT)
    print("DONE", len(data), "max_words", max(v["words"] for v in data.values()))


if __name__ == "__main__":
    main()

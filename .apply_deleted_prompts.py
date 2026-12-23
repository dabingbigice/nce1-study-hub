# -*- coding: utf-8 -*-
"""把优化后的提示词写回任务表（临时任务表 + 仓库副本），并修掉少量机械残留。"""
import datetime
import json
import os
import re
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
OPT = os.path.join(HERE, "illustrations", "nce_deleted_prompts_optimized.json")
TASKS = r"C:/Users/Administrator/AppData/Local/Temp/nce_batch_tasks.json"
TASKS_REPO = os.path.join(HERE, "illustrations", "nce_batch_tasks.json")


def fix(t):
    t = str(t or "").strip()
    t = re.sub(r"\b(?:showing|displaying)\s*[.,]\s*", "plain and blank. ", t, flags=re.I)
    t = re.sub(r"^\s*(?:\d+\s*)?widescreen,\s*photorealistic\.\s*", "", t, flags=re.I)
    t = re.sub(r"^\s*[A-Za-z0-9 ,]{0,30}widescreen,\s*photorealistic\.\s*", "", t, flags=re.I)
    t = re.sub(r"\b(suitcase|case|box|cage|container)\s+containing\s+[^.;]{0,70}",
               r"\1 standing open beside two children", t, flags=re.I)
    t = re.sub(r"\s{2,}", " ", t).strip()
    t = re.sub(r"\s+([.,;:])", r"\1", t)
    return t


def main():
    data = json.load(open(OPT, encoding="utf-8"))["items"]
    # 手工兜底一条（API 连续返回空）
    if "2|73|7" in data:
        data["2|73|7"]["new"] = (
            "A man in a clean, bright boat cabin wakes in the morning and looks out through a round "
            "porthole at the calm sea near Calais, his expression calm and thoughtful. Sunlight fills "
            "the tidy cabin; a folded blanket and a small travel bag rest on the bench beside him. "
            "Anatomically correct: exactly two arms, two hands, two legs and two feet; natural face; "
            "clean tidy setting; cinematic 35mm film still, shallow depth of field, soft natural "
            "light, 16:9, photorealistic."
        )
        data["2|73|7"]["status"] = "manual"

    for v in data.values():
        v["new"] = fix(v["new"])
        v["words"] = len(v["new"].split())

    # 更新两份任务表
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    total = 0
    for path in (TASKS, TASKS_REPO):
        if not os.path.exists(path):
            print("MISS", path)
            continue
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
        bak = path + ".bak-prompt-opt-" + stamp
        shutil.copyfile(path, bak)
        tmp = path + ".tmp"
        json.dump(tasks, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        os.replace(tmp, path)
        total += n
        print("UPDATED", path, n, "backup", os.path.basename(bak))

    tmp = OPT + ".tmp"
    json.dump({"updated_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
               "items": data}, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, OPT)
    print("DONE updated", total, "prompt fields; records", len(data))


if __name__ == "__main__":
    main()

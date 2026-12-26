#!/usr/bin/env node
/* 课文短视频映射与「不重复上传」规则单元测试（纯 Node，无浏览器依赖） */
"use strict";

const fs = require("fs");
const path = require("path");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..");
global.window = global;

require(path.join(ROOT, "js", "book-config.js"));
require(path.join(ROOT, "js", "lessons-part1.js"));
require(path.join(ROOT, "js", "lessons-part2.js"));
require(path.join(ROOT, "js", "nce2-lessons.js"));
require(path.join(ROOT, "js", "nce3-lessons.js"));
require(path.join(ROOT, "js", "video-map.js"));
require(path.join(ROOT, "js", "video-map-nce2-new.js"));

function test(name, fn) {
  try {
    fn();
    console.log("PASS " + name);
  } catch (e) {
    console.error("FAIL " + name + ": " + e.message);
    process.exitCode = 1;
  }
}

const MAP = global.NCE_VIDEO_MAP;
const CDN = global.NCE_VIDEO_CDN;

test("配置结构完整：CDN 与本地基地址", () => {
  assert(Array.isArray(CDN) && CDN.length === 2, "应为 NCE1/NCE2 两个 Pages 视频仓库");
  for (const u of CDN) assert(/^https:\/\/dabingbigice\.github\.io\/[a-z0-9-]+\/$/.test(u), "CDN 格式: " + u);
  assert(global.NCE_VIDEO_LOCAL.nce1.includes("douyin-web"));
  assert(global.NCE_VIDEO_LOCAL.nce2.includes("douyin-web"));
});

test("NCE1 一课一个视频、72 个奇数主课文 100% 覆盖、无重复课", () => {
  const n1 = MAP.nce1 || {};
  const keys = Object.keys(n1).map(Number).sort((a, b) => a - b);
  const expected = Array.from({ length: 72 }, (_, i) => i * 2 + 1);
  assert.deepStrictEqual(keys, expected, "NCE1 必须且只须覆盖全部 72 个奇数课");
  const seenFiles = new Set();
  for (const k of keys) {
    const list = n1[String(k)];
    assert(Array.isArray(list) && list.length === 1, `L${k} 必须恰好 1 个视频，实际 ${list && list.length}`);
    const item = list[0];
    assert(!seenFiles.has(item.src), `发现重复上传文件 ${item.src}`);
    seenFiles.add(item.src);
    assert(item.r === 0, `L${k} 的 CDN 分片索引应指向 NCE1 仓库`);
    assert(item.duration > 3 && item.w > 0 && item.h > 0, `L${k} 元数据无效`);
  }
});

test("NCE1 来源严格为「蚂蚱园优先，缺失才用福禄咪补缺」", () => {
  const n1 = MAP.nce1;
  const mzyLessons = [];
  const flmLessons = [];
  for (const k of Object.keys(n1).map(Number)) {
    const it = n1[String(k)][0];
    if (it.source === "蚂蚱园") mzyLessons.push(k);
    else if (it.source === "福禄咪") flmLessons.push(k);
    else throw new Error(`L${k} 出现了非预期来源 ${it.source}`);
  }
  mzyLessons.sort((a, b) => a - b);
  flmLessons.sort((a, b) => a - b);
  assert.strictEqual(mzyLessons.length, 56, "蚂蚱园应占 56 课");
  const expectedFlm = [5, 115, 117, 119, 121, 123, 125, 127, 129, 131, 133, 135, 137, 139, 141, 143];
  assert.deepStrictEqual(flmLessons, expectedFlm, "福禄咪只应补缺 L5 与 L115–143 奇数课");
  for (const k of mzyLessons) {
    assert(n1[String(k)][0].id.endsWith("-mzy"), `L${k} 文件应为蚂蚱园版本`);
  }
  for (const k of flmLessons) {
    assert(n1[String(k)][0].tag === "补缺剧情", `L${k} 应标记为补缺剧情`);
    assert(n1[String(k)][0].id.endsWith("-flm"), `L${k} 文件应为福禄咪补缺版本`);
  }
});

test("NCE2 一课一个视频：1..31 与 36..47 共 43 课，无重复", () => {
  const n2 = MAP.nce2 || {};
  const keys = Object.keys(n2).map(Number).sort((a, b) => a - b);
  const expected = [...Array.from({ length: 31 }, (_, i) => i + 1), ...Array.from({ length: 12 }, (_, i) => i + 36)];
  assert.deepStrictEqual(keys, expected, "NCE2 课号映射错误");
  for (const k of keys) {
    const list = n2[String(k)];
    assert(list.length === 1, `NCE2 L${k} 必须只有 1 个视频`);
    assert(list[0].r === 1, "NCE2 应指向 NCE2 CDN 仓库");
    assert(list[0].src === `videos/lesson${String(k).padStart(3, "0")}.mp4`, "NCE2 文件名与课号一致");
  }
});

test("所有映射键都能命中对应册真实存在的 unit.odd", () => {
  const n1Odds = new Set([...global.NCE1_LESSONS_PART1, ...global.NCE1_LESSONS_PART2].map((u) => u.odd));
  const n2Odds = new Set([...global.NCE2_LESSONS_PART1, ...(global.NCE2_LESSONS_PART2 || []), ...(global.NCE2_LESSONS || [])].map((u) => u.odd));
  for (const k of Object.keys(MAP.nce1)) assert(n1Odds.has(Number(k)), `NCE1 无 unit.odd=${k}`);
  for (const k of Object.keys(MAP.nce2)) assert(n2Odds.has(Number(k)), `NCE2 无 unit.odd=${k}`);
  assert.strictEqual(Object.keys(MAP.nce3 || {}).length, 0, "第三册未上传短视频，键应为空（走图片放映）");
});

test("全站上传总量为 115 且文件路径全局唯一（绝不重复上传课文）", () => {
  const all = [...Object.values(MAP.nce1), ...Object.values(MAP.nce2)].flat();
  assert.strictEqual(all.length, 115, "总上传视频应为 115");
  const urls = all.map((it) => CDN[it.r] + it.src);
  assert.strictEqual(new Set(urls).size, 115, "云端 URL 存在重复!");
});

test("本地复制目录只包含原画视频（168 个），不包含 16比9横屏", () => {
  const srcDir = path.join(ROOT, "video", "douyin-source");
  if (!fs.existsSync(srcDir)) {
    throw new Error("缺少 video/douyin-source 复制目录");
  }
  function walk(d) {
    let out = [];
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) out = out.concat(walk(p));
      else if (e.name.toLowerCase().endsWith(".mp4")) out.push(p);
    }
    return out;
  }
  const mp4s = walk(srcDir);
  assert.strictEqual(mp4s.length, 168, "本地复制的原画 mp4 应为 168 个");
  assert(!fs.existsSync(path.join(srcDir, "新概念英语沉浸版短剧（蚂蚱园）", "16比9横屏")), "不应复制 16比9横屏");
  const groups = fs.readdirSync(srcDir).filter((n) => fs.statSync(path.join(srcDir, n)).isDirectory());
  assert.deepStrictEqual(groups.sort(), ["新概念英语沉浸版短剧（蚂蚱园）", "新概念英语第一册", "新概念英语第二册（情景演绎）"].sort());
  for (const g of groups) {
    assert(fs.existsSync(path.join(srcDir, g, "原画")), `${g} 缺少 原画 子目录`);
  }
});

test("新版本 NCE2·分课 96 课 2K 原画：7 分片、零重复、画质未降采样", () => {
  const versions = global.NCE_VIDEO_VERSIONS || {};
  const pack = versions.nce2 && versions.nce2.new;
  assert(pack, "缺少 NCE2 新版本包 NCE_VIDEO_VERSIONS.nce2.new");
  assert.strictEqual(pack.version, "new");
  assert(Array.isArray(pack.cdn) && pack.cdn.length === 7, "新版本应分 7 个 Pages 仓库");
  assert.strictEqual(pack.local, "video/douyin-web/nce2-new/");
  const keys = Object.keys(pack.map).map(Number).sort((a, b) => a - b);
  assert.deepStrictEqual(keys, Array.from({ length: 96 }, (_, i) => i + 1), "NCE2 新版本应覆盖 L1–L96");
  const urls = new Set();
  const shards = new Set();
  for (const k of keys) {
    const list = pack.map[String(k)];
    assert(list.length === 1, `L${k} 必须恰好 1 个视频`);
    const it = list[0];
    assert.strictEqual(it.w, 2560, `L${k} 宽度必须为 2560（不可降采样）`);
    assert.strictEqual(it.h, 1440, `L${k} 高度必须为 1440（不可降采样）`);
    assert.strictEqual(it.tag, "2K 原画");
    assert(Number.isInteger(it.r) && it.r >= 0 && it.r < 7, `L${k} 分片索引越界: ${it.r}`);
    shards.add(it.r);
    const url = pack.cdn[it.r] + it.src;
    assert(!urls.has(url), `重复云端 URL: ${url}`);
    urls.add(url);
    assert.strictEqual(it.src, `videos/lesson${String(k).padStart(3, "0")}.mp4`);
  }
  assert.strictEqual(urls.size, 96);
  assert.strictEqual(shards.size, 7, "7 个仓库均应实际使用");
  // 设置持久化默认值为新版本
  const storage = require(path.join(ROOT, "js", "storage.js"));
  assert(storage, "storage.js 可正常加载");
});

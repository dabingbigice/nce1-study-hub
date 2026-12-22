"use strict";
// 从真实浏览器脚本中提取批改函数，断言句子归属、分数与错误复盘文本。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const start = source.indexOf("  function normalizeTranslation(");
const end = source.indexOf("  // 记录一次批改中的错误", start);
assert.ok(start >= 0 && end > start, "笔译引擎代码区间存在");
const ctx = {};
vm.createContext(ctx);
vm.runInContext(source.slice(start, end) + "\nthis.grade = gradeTranslation;", ctx);

function check(label, references, input, expected) {
  const result = ctx.grade(input, references.map((answer, i) => ({ answer, cn: `句${i + 1}` })));
  const actual = {
    correct: result.correct,
    attempted: result.attempted,
    flags: result.results.map((r) => r.ok),
    unattempted: result.results.map((r) => r.unattempted),
    snippets: result.errors.map((e) => e.user)
  };
  // vm 数组属于独立 Realm，序列化为普通对象后再逐字段比较。
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, label);
  console.log("PASS", label);
}
const lines = ["A good day.", "It is very nice.", "Let us go home."];
check("连续输入不要求句号", lines, "A good day It is very nice Let us go home", {
  correct: 3, attempted: 3, flags: [true, true, true], unattempted: [false, false, false], snippets: []
});
check("中间错句不连坐", lines, "A good day. It was very nice. Let us go home.", {
  correct: 2, attempted: 3, flags: [true, false, true], unattempted: [false, false, false], snippets: ["It was very nice"]
});
check("中间漏句不连坐且不存参考答案", lines, "A good day. Let us go home.", {
  correct: 2, attempted: 2, flags: [true, false, true], unattempted: [false, true, false], snippets: []
});
check("首句多写词记入本句", lines, "A good day today. It is very nice. Let us go home.", {
  correct: 2, attempted: 3, flags: [false, true, true], unattempted: [false, false, false], snippets: ["A good day today"]
});
check("末句多写词不得满分且记录完整", lines, "A good day. It is very nice. Let us go home tonight.", {
  correct: 2, attempted: 3, flags: [true, true, false], unattempted: [false, false, false], snippets: ["Let us go home tonight"]
});
check("首句前多写词要归首句", lines, "Yesterday A good day. It is very nice. Let us go home.", {
  correct: 2, attempted: 3, flags: [false, true, true], unattempted: [false, false, false], snippets: ["Yesterday A good day"]
});
check("末句全错要记录至输入结尾", lines, "A good day. It is very nice. It was not good at all.", {
  correct: 2, attempted: 3, flags: [true, true, false], unattempted: [false, false, false], snippets: ["It was not good at all"]
});
check("全空输入不记错句", lines, "", {
  correct: 0, attempted: 0, flags: [false, false, false], unattempted: [true, true, true], snippets: []
});
check("缩写标点不应拆散句子", ["Mr. Smith is here.", "Please sit down."], "Mr. Smith is here Please sit down", {
  correct: 2, attempted: 2, flags: [true, true], unattempted: [false, false], snippets: []
});

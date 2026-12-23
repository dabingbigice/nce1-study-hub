"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");

// Minimal localStorage stub before requiring study-boost.js
const store = new Map();
global.localStorage = {
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k, v) { store.set(k, String(v)); },
  removeItem(k) { store.delete(k); }
};
global.NCEBook = { getBook() { return { key: "NCE2" }; } };

const boost = require(path.join(__dirname, "../js/study-boost.js"));

// 1. Level computation
assert.equal(boost.computeLevelInfo(0).level, 1);
assert.equal(boost.computeLevelInfo(99).level, 1);
assert.equal(boost.computeLevelInfo(100).level, 2);
assert.equal(boost.computeLevelInfo(350).level, 3);
assert.equal(boost.computeLevelInfo(2500).level, 6);
assert.equal(boost.computeLevelInfo(2500).progressPct, 100);
console.log("PASS computeLevelInfo levels and bounds");

// 2. Date shifting & streak tracking
assert.equal(boost.shiftDateKey("2026-12-23", -1), "2026-12-22");
assert.equal(boost.shiftDateKey("2026-03-01", -1), "2026-02-28");
assert.equal(boost.shiftDateKey("2024-03-01", -1), "2024-02-29");
const st = boost.normalizeState({});
assert.equal(boost.applyStreakForDate(st, "2026-12-20"), 1);
assert.equal(boost.applyStreakForDate(st, "2026-12-20"), 1); // same day idempotent
assert.equal(boost.applyStreakForDate(st, "2026-12-21"), 2);
assert.equal(boost.applyStreakForDate(st, "2026-12-22"), 3);
assert.equal(st.bestStreak, 3);
assert.equal(boost.getActiveStreak(st, "2026-12-22"), 3);
assert.equal(boost.getActiveStreak(st, "2026-12-23"), 3); // still alive yesterday
assert.equal(boost.getActiveStreak(st, "2026-12-24"), 0); // broken after 2-day gap
assert.equal(boost.applyStreakForDate(st, "2026-12-25"), 1);
assert.equal(st.bestStreak, 3);
console.log("PASS streak progression, leap year, and gap reset");

// 3. Badge unlocking via XP/listen/dictation/translation
boost.importState({});
boost.recordListenCompleted("NCE2", 1);
assert.ok(boost.getState().unlockedBadges.first_listen, "first_listen unlocked");
assert.equal(boost.getState().xp, 15);
boost.recordListenCompleted("NCE2", 1);
assert.equal(boost.getState().xp, 20, "same-day repeat listen gives reduced XP");

boost.recordDictationScore("NCE2", 1, 100, 10, 10);
assert.ok(boost.getState().unlockedBadges.dictation_100, "dictation_100 unlocked");
assert.equal(boost.getBestScores("NCE2", 1).dictation, 100);
boost.recordDictationScore("NCE2", 1, 60, 6, 10);
assert.equal(boost.getBestScores("NCE2", 1).dictation, 100, "best score never decreases");

boost.recordTranslationScore("NCE2", 1, 95, 19, 20);
assert.ok(boost.getState().unlockedBadges.translation_90, "translation_90 unlocked");
assert.equal(boost.getBestScores("NCE2", 1).translation, 95);
assert.ok(boost.getState().xp >= 50, "daily goal hit");
console.log("PASS XP awards, best scores, and badge unlocking");

// 4. Starred words per book + vocab_10 badge
for (let i = 1; i <= 10; i++) {
  const added = boost.toggleStarWord("NCE2", { w: "word" + i, cn: "释义" + i }, i);
  assert.equal(added, true);
}
assert.equal(boost.getStarredWords("NCE2").length, 10);
assert.equal(boost.getStarredWords("NCE3").length, 0);
assert.ok(boost.getState().unlockedBadges.vocab_10, "vocab_10 unlocked");
assert.equal(boost.isWordStarred("NCE2", "WORD1"), true, "case-insensitive lookup");
assert.equal(boost.toggleStarWord("NCE2", { w: "word1" }), false);
assert.equal(boost.getStarredWords("NCE2").length, 9);
console.log("PASS starred words CRUD, isolation, and vocab_10 badge");

// 5. Corrupt/partial backup normalization
const cleaned = boost.normalizeState({ xp: -50, dailyGoal: 999, streak: "bad", starredByBook: { NCE2: { ok: { w: "ok" } } } });
assert.equal(cleaned.xp, 0);
assert.equal(cleaned.dailyGoal, 50);
assert.equal(cleaned.streak, 0);
assert.equal(Object.keys(cleaned.starredByBook.NCE2).length, 1);
console.log("PASS normalizeState sanitizes corrupt inputs");

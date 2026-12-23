/* ==========================================================================
   学习动力与生词互动模块 (NCEBoost)
   - 连续打卡天数 (Streak) · 今日 XP 与目标 · 6 级成长等级 · 8 枚成就勋章 · 14 天热力图
   - 跨课生词本收藏（按册存储，联动课文新词筛选）
   - 3D 翻面闪卡速记 & 听音选义/看英选义闯关游戏
   - 轻量通知 Toast 与微粒子撒花庆祝（自动尊重 prefers-reduced-motion）
   ========================================================================== */
(function (global) {
  "use strict";

  var BOOST_KEY = "nce-study-boost-v1";
  var DAILY_GOALS = [30, 50, 80, 120];
  var DEFAULT_DAILY_GOAL = 50;

  var LEVELS = [
    { level: 1, minXp: 0, title: "初窥门径" },
    { level: 2, minXp: 100, title: "渐入佳境" },
    { level: 3, minXp: 300, title: "语感觉醒" },
    { level: 4, minXp: 650, title: "脱口而出" },
    { level: 5, minXp: 1200, title: "精听大师" },
    { level: 6, minXp: 2000, title: "英语达人" }
  ];

  var BADGES = [
    { id: "first_listen", icon: "🎧", name: "初听入耳", desc: "完整精听任意 1 遍课文" },
    { id: "streak_3", icon: "🔥", name: "三日连击", desc: "连续学习满 3 天" },
    { id: "streak_7", icon: "📅", name: "七日打卡", desc: "连续学习满 7 天" },
    { id: "dictation_100", icon: "✍️", name: "听写满分", desc: "任一课听写取得 100%" },
    { id: "translation_90", icon: "🌟", name: "笔译达人", desc: "任一课中英笔译 ≥ 90%" },
    { id: "vocab_10", icon: "📚", name: "收藏词匠", desc: "生词本累计收藏 ≥ 10 词" },
    { id: "master_10", icon: "🏅", name: "十课通关", desc: "累计标记掌握 ≥ 10 课" },
    { id: "stage_clear", icon: "👑", name: "阶段霸主", desc: "完整掌握任意一个学习阶段" }
  ];

  var BADGE_MAP = {};
  BADGES.forEach(function (b) { BADGE_MAP[b.id] = b; });

  function getLocalDateKey(date) {
    var d = date || new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function shiftDateKey(dateKey, deltaDays) {
    var parts = String(dateKey || getLocalDateKey()).split("-");
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    d.setDate(d.getDate() + deltaDays);
    return getLocalDateKey(d);
  }

  function defaultState() {
    return {
      xp: 0,
      dailyGoal: DEFAULT_DAILY_GOAL,
      streak: 0,
      bestStreak: 0,
      lastActiveDate: "",
      dailyLog: {},         // "YYYY-MM-DD" -> xp earned
      dailyGoalCelebrated: "",
      totalListens: 0,
      perfectDictations: 0,
      highTranslations: 0,
      vocabGames: 0,
      bestDictation: {},    // "NCE2:1" -> pct
      bestTranslation: {},  // "NCE2:1" -> pct
      rewardedLessons: {},  // "YYYY-MM-DD:listen:NCE2:1" or "mastered:NCE2:1" -> true
      unlockedBadges: {},   // badgeId -> timestamp
      starredByBook: { NCE1: {}, NCE2: {}, NCE3: {} },
      clearedStageCount: 0,
      masteredTotalCache: 0
    };
  }

  function normalizeState(raw) {
    var base = defaultState();
    if (!raw || typeof raw !== "object") return base;
    base.xp = Math.max(0, Number(raw.xp) || 0);
    base.dailyGoal = DAILY_GOALS.indexOf(Number(raw.dailyGoal)) !== -1 ? Number(raw.dailyGoal) : DEFAULT_DAILY_GOAL;
    base.streak = Math.max(0, Number(raw.streak) || 0);
    base.bestStreak = Math.max(base.streak, Number(raw.bestStreak) || 0);
    base.lastActiveDate = typeof raw.lastActiveDate === "string" ? raw.lastActiveDate : "";
    base.dailyLog = raw.dailyLog && typeof raw.dailyLog === "object" ? Object.assign({}, raw.dailyLog) : {};
    base.dailyGoalCelebrated = typeof raw.dailyGoalCelebrated === "string" ? raw.dailyGoalCelebrated : "";
    base.totalListens = Math.max(0, Number(raw.totalListens) || 0);
    base.perfectDictations = Math.max(0, Number(raw.perfectDictations) || 0);
    base.highTranslations = Math.max(0, Number(raw.highTranslations) || 0);
    base.vocabGames = Math.max(0, Number(raw.vocabGames) || 0);
    base.bestDictation = raw.bestDictation && typeof raw.bestDictation === "object" ? Object.assign({}, raw.bestDictation) : {};
    base.bestTranslation = raw.bestTranslation && typeof raw.bestTranslation === "object" ? Object.assign({}, raw.bestTranslation) : {};
    base.rewardedLessons = raw.rewardedLessons && typeof raw.rewardedLessons === "object" ? Object.assign({}, raw.rewardedLessons) : {};
    base.unlockedBadges = raw.unlockedBadges && typeof raw.unlockedBadges === "object" ? Object.assign({}, raw.unlockedBadges) : {};
    base.clearedStageCount = Math.max(0, Number(raw.clearedStageCount) || 0);
    base.masteredTotalCache = Math.max(0, Number(raw.masteredTotalCache) || 0);
    if (raw.starredByBook && typeof raw.starredByBook === "object") {
      ["NCE1", "NCE2", "NCE3"].forEach(function (k) {
        if (raw.starredByBook[k] && typeof raw.starredByBook[k] === "object") {
          base.starredByBook[k] = Object.assign({}, raw.starredByBook[k]);
        }
      });
    }
    return base;
  }

  function loadState() {
    try {
      var s = global.localStorage && global.localStorage.getItem(BOOST_KEY);
      return normalizeState(s ? JSON.parse(s) : null);
    } catch (e) {
      return defaultState();
    }
  }

  function saveState(st) {
    try {
      if (global.localStorage) global.localStorage.setItem(BOOST_KEY, JSON.stringify(st));
    } catch (e) {}
  }

  function computeLevelInfo(xp) {
    var total = Math.max(0, Number(xp) || 0);
    var cur = LEVELS[0];
    var next = null;
    for (var i = 0; i < LEVELS.length; i++) {
      if (total >= LEVELS[i].minXp) {
        cur = LEVELS[i];
        next = LEVELS[i + 1] || null;
      }
    }
    var pct = 100;
    if (next) {
      pct = Math.min(100, Math.max(0, Math.round(((total - cur.minXp) / (next.minXp - cur.minXp)) * 100)));
    }
    return {
      level: cur.level,
      title: cur.title,
      minXp: cur.minXp,
      nextMinXp: next ? next.minXp : null,
      progressPct: pct
    };
  }

  function applyStreakForDate(st, dateKey) {
    var today = dateKey || getLocalDateKey();
    if (st.lastActiveDate === today) {
      if (st.streak < 1) st.streak = 1;
    } else if (st.lastActiveDate === shiftDateKey(today, -1)) {
      st.streak = (st.streak || 0) + 1;
      st.lastActiveDate = today;
    } else {
      st.streak = 1;
      st.lastActiveDate = today;
    }
    if (st.streak > st.bestStreak) st.bestStreak = st.streak;
    return st.streak;
  }

  function getActiveStreak(st, dateKey) {
    var today = dateKey || getLocalDateKey();
    if (!st.lastActiveDate) return 0;
    if (st.lastActiveDate === today || st.lastActiveDate === shiftDateKey(today, -1)) {
      return st.streak || 0;
    }
    return 0;
  }

  function countStarredTotal(st) {
    var total = 0;
    ["NCE1", "NCE2", "NCE3"].forEach(function (k) {
      total += Object.keys((st.starredByBook && st.starredByBook[k]) || {}).length;
    });
    return total;
  }

  function pruneOldRewardKeys(st, today) {
    var cutoff = shiftDateKey(today, -14);
    var keys = Object.keys(st.rewardedLessons);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (/^\d{4}-\d{2}-\d{2}:/.test(key) && key.slice(0, 10) < cutoff) {
        delete st.rewardedLessons[key];
      }
    }
  }

  var state = loadState();
  var hooks = null;

  function currentBookKey() {
    if (global.NCEBook && global.NCEBook.getBook) return global.NCEBook.getBook().key;
    return "NCE2";
  }

  function wordKey(word) {
    return String(word || "").trim().toLowerCase();
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isBrowser() {
    return typeof document !== "undefined" && typeof window !== "undefined";
  }

  /* ------------------------------------------------------------------------
     Toast 与轻量化撒花效果
     ------------------------------------------------------------------------ */
  function ensureToastStack() {
    if (!isBrowser()) return null;
    var stack = document.getElementById("boost-toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "boost-toast-stack";
      stack.className = "boost-toast-stack";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    return stack;
  }

  function showToast(title, detail, kind) {
    if (!isBrowser()) return;
    var stack = ensureToastStack();
    if (!stack) return;
    var el = document.createElement("div");
    el.className = "boost-toast" + (kind ? " is-" + kind : "");
    el.innerHTML =
      '<div class="boost-toast-title">' + escapeHtml(title) + "</div>" +
      (detail ? '<div class="boost-toast-detail">' + escapeHtml(detail) + "</div>" : "");
    stack.appendChild(el);
    requestAnimationFrame(function () { el.classList.add("is-visible"); });
    window.setTimeout(function () {
      el.classList.remove("is-visible");
      window.setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 280);
    }, kind === "badge" || kind === "goal" ? 4200 : 2800);
  }

  function launchConfetti() {
    if (!isBrowser()) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var canvas = document.createElement("canvas");
    canvas.className = "boost-confetti-canvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    document.body.appendChild(canvas);
    var ctx = canvas.getContext("2d");
    if (!ctx) { canvas.remove(); return; }
    var colors = ["#6d5efc", "#22d3ee", "#f59e0b", "#10b981", "#f43f5e", "#a78bfa"];
    var parts = [];
    for (var i = 0; i < 64; i++) {
      parts.push({
        x: canvas.width * (0.25 + Math.random() * 0.5),
        y: canvas.height * 0.36 + (Math.random() - 0.5) * 40,
        vx: (Math.random() - 0.5) * 11,
        vy: -6 - Math.random() * 7,
        size: 5 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.25,
        color: colors[i % colors.length],
        life: 0,
        maxLife: 70 + Math.random() * 35
      });
    }
    var frame = function () {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      var alive = 0;
      for (var j = 0; j < parts.length; j++) {
        var p = parts[j];
        p.life++;
        if (p.life >= p.maxLife) continue;
        alive++;
        p.vy += 0.24;
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.985;
        p.rot += p.vr;
        var alpha = Math.max(0, 1 - p.life / p.maxLife);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
        ctx.restore();
      }
      if (alive > 0) requestAnimationFrame(frame);
      else canvas.remove();
    };
    requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------------------
     徽章评估与 XP 发放
     ------------------------------------------------------------------------ */
  function evaluateBadges(st, opts) {
    var newly = [];
    var checks = {
      first_listen: st.totalListens >= 1,
      streak_3: st.bestStreak >= 3,
      streak_7: st.bestStreak >= 7,
      dictation_100: st.perfectDictations >= 1,
      translation_90: st.highTranslations >= 1,
      vocab_10: countStarredTotal(st) >= 10,
      master_10: st.masteredTotalCache >= 10,
      stage_clear: st.clearedStageCount >= 1
    };
    BADGES.forEach(function (b) {
      if (checks[b.id] && !st.unlockedBadges[b.id]) {
        st.unlockedBadges[b.id] = Date.now();
        newly.push(b);
      }
    });
    if ((!opts || !opts.silent) && newly.length) {
      newly.forEach(function (b) {
        showToast(b.icon + " 解锁新勋章：" + b.name, b.desc, "badge");
      });
      launchConfetti();
    }
    return newly;
  }

  function awardXP(amount, reasonLabel, opts) {
    var pts = Math.max(0, Math.round(Number(amount) || 0));
    var today = getLocalDateKey();
    var beforeLevel = computeLevelInfo(state.xp).level;
    var beforeToday = Number(state.dailyLog[today] || 0);
    if (pts > 0) {
      state.xp += pts;
      state.dailyLog[today] = beforeToday + pts;
      applyStreakForDate(state, today);
      pruneOldRewardKeys(state, today);
    }
    var afterLevel = computeLevelInfo(state.xp);
    var afterToday = Number(state.dailyLog[today] || 0);
    var hitGoal = pts > 0 && afterToday >= state.dailyGoal && state.dailyGoalCelebrated !== today;
    if (hitGoal) state.dailyGoalCelebrated = today;
    var newBadges = evaluateBadges(state, opts);
    saveState(state);
    renderSidebarWidget();

    if (!opts || !opts.silent) {
      if (pts > 0 && reasonLabel) {
        showToast("+" + pts + " XP · " + reasonLabel, "今日 " + afterToday + "/" + state.dailyGoal + " XP", "xp");
      }
      if (afterLevel.level > beforeLevel) {
        showToast("🎉 升级到 Lv." + afterLevel.level + " " + afterLevel.title, "继续保持这份学习节奏！", "badge");
        launchConfetti();
      } else if (hitGoal) {
        showToast("🎯 今日目标达成！", "今天已拿下 " + afterToday + " XP，连学 " + state.streak + " 天！", "goal");
        launchConfetti();
      }
    }
    return { xp: state.xp, todayXp: afterToday, hitGoal: hitGoal, newBadges: newBadges };
  }

  function computeAllBookMastered() {
    var masteredTotal = 0;
    var clearedStages = 0;
    var bookDefs = [
      { key: "NCE1", lsKey: "nce1-study-progress-v1", lessons: [].concat(global.NCE1_LESSONS || []) },
      { key: "NCE2", lsKey: "nce2-study-progress-v1", lessons: [].concat(global.NCE2_LESSONS || []) },
      { key: "NCE3", lsKey: "nce3-study-progress-v1", lessons: [].concat(global.NCE3_LESSONS || []) }
    ];
    bookDefs.forEach(function (bd) {
      var units = {};
      try {
        var raw = global.localStorage && global.localStorage.getItem(bd.lsKey);
        var parsed = raw ? JSON.parse(raw) : null;
        if (parsed && parsed.units && typeof parsed.units === "object") units = parsed.units;
      } catch (e) {}
      var modCounts = {};
      var modMastered = {};
      bd.lessons.forEach(function (u) {
        modCounts[u.module] = (modCounts[u.module] || 0) + 1;
        if (units[u.id] && units[u.id].status === "mastered") {
          masteredTotal++;
          modMastered[u.module] = (modMastered[u.module] || 0) + 1;
        }
      });
      Object.keys(modCounts).forEach(function (mId) {
        if (modCounts[mId] > 0 && modMastered[mId] === modCounts[mId]) clearedStages++;
      });
    });
    return { masteredTotal: masteredTotal, clearedStages: clearedStages };
  }

  function syncMasteredProgress(bookKey, unitId, status) {
    var summary = computeAllBookMastered();
    state.masteredTotalCache = summary.masteredTotal;
    state.clearedStageCount = summary.clearedStages;
    if (status === "mastered" && unitId) {
      var rk = "mastered:" + bookKey + ":" + unitId;
      if (!state.rewardedLessons[rk]) {
        state.rewardedLessons[rk] = true;
        awardXP(20, "掌握一课");
        launchConfetti();
        return;
      }
    }
    evaluateBadges(state);
    saveState(state);
    renderSidebarWidget();
  }

  function recordListenCompleted(bookKey, unitId) {
    state.totalListens += 1;
    var today = getLocalDateKey();
    var rk = today + ":listen:" + bookKey + ":" + unitId;
    var pts = state.rewardedLessons[rk] ? 5 : 15;
    state.rewardedLessons[rk] = true;
    awardXP(pts, "完成精听 1 遍");
  }

  function recordDictationScore(bookKey, unitId, pct, correct, total) {
    if (!total) return;
    var key = bookKey + ":" + unitId;
    var prevBest = Number(state.bestDictation[key] || 0);
    var isNewBest = pct > prevBest;
    if (isNewBest) state.bestDictation[key] = pct;
    if (pct === 100) {
      state.perfectDictations += 1;
      launchConfetti();
    }
    var today = getLocalDateKey();
    var rk = today + ":dict:" + key;
    var pts = pct === 100 ? 25 : (pct >= 80 ? 15 : (pct >= 50 ? 10 : 5));
    if (state.rewardedLessons[rk] && !isNewBest) pts = 0;
    state.rewardedLessons[rk] = true;
    if (pts > 0) {
      awardXP(pts, pct === 100 ? "听写满分！" : (isNewBest ? "听写刷新纪录" : "完成听写"));
    } else {
      evaluateBadges(state);
      saveState(state);
      renderSidebarWidget();
    }
  }

  function recordTranslationScore(bookKey, unitId, pct, correct, total) {
    if (!total) return;
    var key = bookKey + ":" + unitId;
    var prevBest = Number(state.bestTranslation[key] || 0);
    var isNewBest = pct > prevBest;
    if (isNewBest) state.bestTranslation[key] = pct;
    if (pct >= 90) {
      state.highTranslations += 1;
      launchConfetti();
    }
    var today = getLocalDateKey();
    var rk = today + ":trans:" + key;
    var pts = pct >= 90 ? 30 : (pct >= 70 ? 20 : 12);
    if (state.rewardedLessons[rk] && !isNewBest) pts = 0;
    state.rewardedLessons[rk] = true;
    if (pts > 0) {
      awardXP(pts, pct >= 90 ? "笔译高分！" : (isNewBest ? "笔译刷新纪录" : "完成笔译"));
    } else {
      evaluateBadges(state);
      saveState(state);
      renderSidebarWidget();
    }
  }

  function recordVocabGameCompleted(mode, score, total, maxCombo) {
    if (!total) return;
    state.vocabGames += 1;
    var pct = Math.round((score / total) * 100);
    var pts = mode === "flashcard" ? 15 : (pct >= 80 ? 20 : 12);
    if (pct === 100 || maxCombo >= 5) launchConfetti();
    awardXP(pts, mode === "flashcard" ? "完成闪卡速记" : "完成单词闯关");
  }

  function getBestScores(bookKey, unitId) {
    var key = bookKey + ":" + unitId;
    return {
      dictation: state.bestDictation[key] !== undefined ? Number(state.bestDictation[key]) : null,
      translation: state.bestTranslation[key] !== undefined ? Number(state.bestTranslation[key]) : null
    };
  }

  /* ------------------------------------------------------------------------
     生词本收藏（按册存储）
     ------------------------------------------------------------------------ */
  function isWordStarred(bookKey, word) {
    var bk = bookKey || currentBookKey();
    var map = (state.starredByBook && state.starredByBook[bk]) || {};
    return Boolean(map[wordKey(word)]);
  }

  function toggleStarWord(bookKey, entry, unitId) {
    var bk = bookKey || currentBookKey();
    if (!state.starredByBook[bk]) state.starredByBook[bk] = {};
    var k = wordKey(entry && entry.w);
    if (!k) return false;
    var added = false;
    if (state.starredByBook[bk][k]) {
      delete state.starredByBook[bk][k];
    } else {
      state.starredByBook[bk][k] = {
        w: entry.w || "",
        ipa: entry.ipa || "",
        pos: entry.pos || "",
        cn: entry.cn || "",
        ex: entry.ex || "",
        exCn: entry.exCn || "",
        a: entry.a || "",
        exSrc: entry.exSrc || "",
        lessonId: unitId || entry.lessonId || 1,
        savedAt: Date.now()
      };
      added = true;
    }
    evaluateBadges(state);
    saveState(state);
    renderSidebarWidget();
    return added;
  }

  function getStarredWords(bookKey) {
    var bk = bookKey || currentBookKey();
    var map = (state.starredByBook && state.starredByBook[bk]) || {};
    return Object.keys(map)
      .map(function (k) { return map[k]; })
      .sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
  }

  /* ------------------------------------------------------------------------
     侧边栏紧凑学习卡片
     ------------------------------------------------------------------------ */
  function renderSidebarWidget() {
    if (!isBrowser()) return;
    var card = document.getElementById("boost-sidebar-card");
    if (!card) return;
    var today = getLocalDateKey();
    var todayXp = Number(state.dailyLog[today] || 0);
    var streak = getActiveStreak(state, today);
    var lv = computeLevelInfo(state.xp);
    var goalPct = Math.min(100, Math.round((todayXp / state.dailyGoal) * 100));
    var unlockedCount = Object.keys(state.unlockedBadges).length;

    var streakEl = document.getElementById("boost-streak-val");
    var todayEl = document.getElementById("boost-today-xp");
    var lvEl = document.getElementById("boost-level-pill");
    var barEl = document.getElementById("boost-daily-bar");
    var badgeEl = document.getElementById("boost-badge-count");

    if (streakEl) streakEl.textContent = streak > 0 ? streak + " 天连学" : "今日未打卡";
    if (todayEl) todayEl.textContent = todayXp + " / " + state.dailyGoal + " XP";
    if (lvEl) lvEl.textContent = "Lv." + lv.level + " " + lv.title;
    if (barEl) barEl.style.width = goalPct + "%";
    if (badgeEl) badgeEl.textContent = unlockedCount + "/" + BADGES.length;
    card.classList.toggle("is-goal-met", todayXp >= state.dailyGoal);
  }

  /* ------------------------------------------------------------------------
     学习成就与统计弹窗
     ------------------------------------------------------------------------ */
  function ensureStatsDialog() {
    if (!isBrowser()) return null;
    var dlg = document.getElementById("stats-dialog");
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.id = "stats-dialog";
    dlg.setAttribute("closedby", "any");
    dlg.setAttribute("aria-labelledby", "stats-dialog-title");
    dlg.innerHTML =
      '<div class="dialog-shell">' +
        '<div class="dialog-header">' +
          '<h1 id="stats-dialog-title">学习成长与生词本</h1>' +
          '<form method="dialog"><button type="submit" class="icon-btn" aria-label="关闭成长面板">' +
            '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
          "</button></form>" +
        "</div>" +
        '<div class="dialog-body scroller" id="stats-dialog-body"></div>' +
        '<div class="dialog-footer">' +
          '<button type="button" id="stats-practice-starred-btn" class="btn btn-soft">闪卡复习生词本</button>' +
          '<form method="dialog"><button type="submit" class="btn btn-primary" autofocus>继续学习</button></form>' +
        "</div>" +
      "</div>";
    document.body.appendChild(dlg);
    dlg.querySelector("#stats-practice-starred-btn").addEventListener("click", function () {
      var list = getStarredWords(currentBookKey());
      if (!list.length) {
        showToast("生词本还是空的", "在「课文新词」点星标收藏常忘单词吧", "xp");
        return;
      }
      dlg.close();
      openVocabGame("flashcard", { scope: "starred" });
    });
    return dlg;
  }

  function openStatsDialog() {
    var dlg = ensureStatsDialog();
    if (!dlg) return;
    var body = dlg.querySelector("#stats-dialog-body");
    var today = getLocalDateKey();
    var todayXp = Number(state.dailyLog[today] || 0);
    var streak = getActiveStreak(state, today);
    var lv = computeLevelInfo(state.xp);
    var summary = computeAllBookMastered();
    state.masteredTotalCache = summary.masteredTotal;
    state.clearedStageCount = summary.clearedStages;
    evaluateBadges(state, { silent: true });
    saveState(state);

    var bookKey = currentBookKey();
    var starred = getStarredWords(bookKey);
    var starredTotal = countStarredTotal(state);

    // 14-day heatmap
    var daysHtml = "";
    for (var i = 13; i >= 0; i--) {
      var dk = shiftDateKey(today, -i);
      var xp = Number(state.dailyLog[dk] || 0);
      var intensity = xp === 0 ? 0 : (xp < 20 ? 1 : (xp < state.dailyGoal ? 2 : 3));
      daysHtml +=
        '<div class="boost-heat-cell lv-' + intensity + '" title="' + dk + " · " + xp + ' XP">' +
          '<span class="boost-heat-day">' + dk.slice(8) + "</span>" +
        "</div>";
    }

    var badgesHtml = BADGES.map(function (b) {
      var unlocked = Boolean(state.unlockedBadges[b.id]);
      return (
        '<div class="boost-badge-card' + (unlocked ? " is-unlocked" : "") + '">' +
          '<span class="boost-badge-icon" aria-hidden="true">' + b.icon + "</span>" +
          '<div class="boost-badge-meta">' +
            "<strong>" + escapeHtml(b.name) + "</strong>" +
            "<small>" + escapeHtml(b.desc) + "</small>" +
          "</div>" +
          '<span class="boost-badge-state">' + (unlocked ? "已点亮" : "未解锁") + "</span>" +
        "</div>"
      );
    }).join("");

    var goalButtonsHtml = DAILY_GOALS.map(function (g) {
      return '<button type="button" class="boost-goal-chip" data-goal="' + g + '" aria-pressed="' + (state.dailyGoal === g) + '">' + g + " XP</button>";
    }).join("");

    var starredHtml = starred.length
      ? '<ul class="boost-starred-list">' + starred.slice(0, 30).map(function (entry) {
          return (
            '<li class="boost-starred-row">' +
              '<div class="boost-starred-word">' +
                '<strong lang="en">' + escapeHtml(entry.w) + "</strong>" +
                (entry.ipa ? '<span lang="en">' + escapeHtml(entry.ipa) + "</span>" : "") +
                "<small>" + escapeHtml(entry.cn) + "</small>" +
              "</div>" +
              '<div class="boost-starred-actions">' +
                (entry.lessonId ? '<button type="button" class="btn btn-ghost-sm" data-jump-lesson="' + entry.lessonId + '">L' + entry.lessonId + "</button>" : "") +
                '<button type="button" class="btn btn-ghost-sm" data-unstar="' + escapeHtml(entry.w) + '">移除</button>' +
              "</div>" +
            "</li>"
          );
        }).join("") + "</ul>"
      : '<p class="boost-empty-note">当前册生词本为空，点击「课文新词」卡片右上角的 ☆ 即可收藏。</p>';

    body.innerHTML =
      '<div class="boost-stats-hero">' +
        '<div class="boost-lv-block">' +
          '<span class="boost-lv-badge">Lv.' + lv.level + "</span>" +
          '<div>' +
            '<h2 class="boost-lv-title">' + escapeHtml(lv.title) + "</h2>" +
            '<p class="boost-lv-sub">累计 <strong>' + state.xp + " XP</strong>" + (lv.nextMinXp ? " · 距下一级还差 " + (lv.nextMinXp - state.xp) + " XP" : " · 已达最高等级！") + "</p>" +
          "</div>" +
        "</div>" +
        '<div class="boost-progress-track"><div class="boost-progress-fill" style="width:' + lv.progressPct + '%"></div></div>' +
      "</div>" +
      '<div class="boost-kpi-grid">' +
        '<div class="boost-kpi"><strong>' + streak + " 天</strong><span>当前连学（最佳 " + state.bestStreak + "）</span></div>" +
        '<div class="boost-kpi"><strong>' + todayXp + " / " + state.dailyGoal + "</strong><span>今日 XP 目标</span></div>" +
        '<div class="boost-kpi"><strong>' + state.totalListens + " 遍</strong><span>累计完成精听</span></div>" +
        '<div class="boost-kpi"><strong>' + summary.masteredTotal + " 课</strong><span>三册已掌握</span></div>" +
        '<div class="boost-kpi"><strong>' + state.perfectDictations + " 次</strong><span>听写满分</span></div>" +
        '<div class="boost-kpi"><strong>' + starredTotal + " 词</strong><span>三册收藏生词</span></div>" +
      "</div>" +
      '<section class="boost-section">' +
        '<div class="boost-section-head"><h3>每日 XP 目标</h3><div class="boost-goal-row">' + goalButtonsHtml + "</div></div>" +
      "</section>" +
      '<section class="boost-section">' +
        '<div class="boost-section-head"><h3>近 14 天学习热力图</h3><small>颜色越深代表当日学习越投入</small></div>' +
        '<div class="boost-heatmap">' + daysHtml + "</div>" +
      "</section>" +
      '<section class="boost-section">' +
        '<div class="boost-section-head"><h3>成就勋章（' + Object.keys(state.unlockedBadges).length + "/" + BADGES.length + "）</h3></div>" +
        '<div class="boost-badge-grid">' + badgesHtml + "</div>" +
      "</section>" +
      '<section class="boost-section">' +
        '<div class="boost-section-head"><h3>' + escapeHtml(bookKey) + " 生词本（" + starred.length + "）</h3></div>" +
        starredHtml +
      "</section>";

    body.querySelectorAll("[data-goal]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.dailyGoal = Number(btn.dataset.goal) || DEFAULT_DAILY_GOAL;
        saveState(state);
        renderSidebarWidget();
        openStatsDialog();
      });
    });
    body.querySelectorAll("[data-unstar]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        toggleStarWord(bookKey, { w: btn.dataset.unstar });
        if (hooks && hooks.refreshWords) hooks.refreshWords();
        openStatsDialog();
      });
    });
    body.querySelectorAll("[data-jump-lesson]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = Number(btn.dataset.jumpLesson);
        dlg.close();
        if (id && hooks && hooks.loadUnit) hooks.loadUnit(id);
      });
    });

    var practiceBtn = dlg.querySelector("#stats-practice-starred-btn");
    if (practiceBtn) practiceBtn.disabled = starred.length === 0;
    if (!dlg.open && typeof dlg.showModal === "function") dlg.showModal();
  }

  /* ------------------------------------------------------------------------
     闪卡速记 & 听音闯关游戏弹窗
     ------------------------------------------------------------------------ */
  var game = {
    mode: "flashcard",    // "flashcard" | "quiz"
    quizType: "audio",    // "audio" | "en"
    scope: "lesson",      // "lesson" | "starred"
    deck: [],
    queue: [],
    total: 0,
    done: 0,
    flipped: false,
    score: 0,
    combo: 0,
    maxCombo: 0,
    wrongEntries: [],
    answered: false,
    audio: null,
    timerId: 0
  };

  function getBookWordPool() {
    var bk = currentBookKey();
    var allByUnit = (hooks && hooks.getAllWords && hooks.getAllWords()) || {};
    var pool = [];
    var seen = {};
    Object.keys(allByUnit).forEach(function (uid) {
      (allByUnit[uid] || []).forEach(function (it) {
        var k = wordKey(it && it.w);
        if (!k || seen[k]) return;
        seen[k] = true;
        pool.push(Object.assign({}, it, { lessonId: Number(uid) }));
      });
    });
    getStarredWords(bk).forEach(function (it) {
      var k = wordKey(it && it.w);
      if (k && !seen[k]) {
        seen[k] = true;
        pool.push(it);
      }
    });
    return pool;
  }

  function playGameWordAudio(entry) {
    if (!isBrowser() || !entry) return;
    if (hooks && hooks.pauseMainPlayback) hooks.pauseMainPlayback();
    if (!game.audio) game.audio = new Audio();
    var bk = currentBookKey().toLowerCase();
    var accent = (hooks && hooks.getAccent && hooks.getAccent() === "en-US") ? "a" : "e";
    var fallbackTts = function () {
      if (hooks && hooks.speakTextOnce && entry.w) hooks.speakTextOnce(entry.w);
    };
    if (!entry.a) { fallbackTts(); return; }
    game.audio.pause();
    game.audio.src = "audio-words/" + bk + "/" + entry.a + "_" + accent + ".mp3";
    game.audio.currentTime = 0;
    game.audio.onerror = fallbackTts;
    var p = game.audio.play();
    if (p && typeof p.catch === "function") p.catch(fallbackTts);
  }

  function stopGameAudio() {
    clearTimeout(game.timerId);
    game.timerId = 0;
    if (game.audio) {
      try { game.audio.pause(); } catch (e) {}
    }
  }

  function shuffle(arr) {
    var out = arr.slice();
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function ensureVocabGameDialog() {
    if (!isBrowser()) return null;
    var dlg = document.getElementById("vocab-game-dialog");
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.id = "vocab-game-dialog";
    dlg.className = "vocab-game-dialog";
    dlg.setAttribute("closedby", "any");
    dlg.setAttribute("aria-labelledby", "vocab-game-title");
    dlg.innerHTML =
      '<div class="dialog-shell vocab-game-shell">' +
        '<div class="dialog-header">' +
          '<div>' +
            '<h1 id="vocab-game-title">单词互动工坊</h1>' +
            '<p class="vocab-game-sub" id="vocab-game-sub"></p>' +
          "</div>" +
          '<form method="dialog"><button type="submit" class="icon-btn" aria-label="关闭单词互动">' +
            '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
          "</button></form>" +
        "</div>" +
        '<div class="vocab-game-toolbar">' +
          '<div class="vocab-game-seg" role="group" aria-label="玩法切换">' +
            '<button type="button" class="seg-btn-sm" data-vg-mode="flashcard" aria-pressed="true">闪卡速记</button>' +
            '<button type="button" class="seg-btn-sm" data-vg-mode="quiz" aria-pressed="false">听音闯关</button>' +
          "</div>" +
          '<div class="vocab-game-seg" role="group" aria-label="词表范围">' +
            '<button type="button" class="seg-btn-sm" data-vg-scope="lesson" aria-pressed="true">本课新词</button>' +
            '<button type="button" class="seg-btn-sm" data-vg-scope="starred" aria-pressed="false">生词本</button>' +
          "</div>" +
          '<button type="button" class="btn btn-ghost-sm" id="vg-quiz-type-btn" hidden>切到看英选义</button>' +
        "</div>" +
        '<div class="vocab-game-progress-wrap">' +
          '<div class="vocab-game-progress-meta"><span id="vg-progress-text">0 / 0</span><span id="vg-combo-pill" hidden></span></div>' +
          '<div class="boost-progress-track"><div class="boost-progress-fill" id="vg-progress-fill" style="width:0%"></div></div>' +
        "</div>" +
        '<div class="dialog-body scroller" id="vocab-game-body"></div>' +
      "</div>";
    document.body.appendChild(dlg);

    dlg.addEventListener("close", stopGameAudio);
    dlg.querySelectorAll("[data-vg-mode]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        startVocabGameRound(btn.dataset.vgMode, game.scope);
      });
    });
    dlg.querySelectorAll("[data-vg-scope]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        startVocabGameRound(game.mode, btn.dataset.vgScope);
      });
    });
    dlg.querySelector("#vg-quiz-type-btn").addEventListener("click", function () {
      game.quizType = game.quizType === "audio" ? "en" : "audio";
      startVocabGameRound("quiz", game.scope);
    });
    dlg.addEventListener("keydown", function (e) {
      if (!game.queue.length) return;
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      if (game.mode === "quiz") {
        if (e.key >= "1" && e.key <= "4" && !game.answered) {
          var btns = dlg.querySelectorAll(".vg-choice-btn");
          var pick = btns[Number(e.key) - 1];
          if (pick) pick.click();
        } else if (e.key.toLowerCase() === "r") {
          playGameWordAudio(game.queue[0]);
        }
        return;
      }
      if (game.mode !== "flashcard") return;
      if (e.code === "Space") {
        e.preventDefault();
        game.flipped = !game.flipped;
        renderGameBody();
      } else if (e.key === "1" && game.flipped) {
        rateFlashcard(false);
      } else if (e.key === "2" && game.flipped) {
        rateFlashcard(true);
      } else if (e.key.toLowerCase() === "r") {
        playGameWordAudio(game.queue[0]);
      }
    });
    return dlg;
  }

  function startVocabGameRound(mode, scope) {
    stopGameAudio();
    game.mode = mode || "flashcard";
    game.scope = scope || "lesson";
    var bk = currentBookKey();
    var lessonWords = (hooks && hooks.getLessonWords && hooks.getLessonWords()) || [];
    var starredWords = getStarredWords(bk);
    var src = game.scope === "starred" ? starredWords : lessonWords;

    game.deck = src.map(function (it) { return Object.assign({}, it); });
    game.queue = shuffle(game.deck);
    game.total = game.queue.length;
    game.done = 0;
    game.flipped = false;
    game.score = 0;
    game.combo = 0;
    game.maxCombo = 0;
    game.wrongEntries = [];
    game.answered = false;

    var dlg = ensureVocabGameDialog();
    if (!dlg) return;
    dlg.querySelectorAll("[data-vg-mode]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.vgMode === game.mode));
    });
    dlg.querySelectorAll("[data-vg-scope]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.vgScope === game.scope));
      if (b.dataset.vgScope === "starred") b.textContent = "生词本 (" + starredWords.length + ")";
    });
    var typeBtn = dlg.querySelector("#vg-quiz-type-btn");
    if (typeBtn) {
      typeBtn.hidden = game.mode !== "quiz";
      typeBtn.textContent = game.quizType === "audio" ? "切到看英选义" : "切到听音选义";
    }
    var sub = dlg.querySelector("#vocab-game-sub");
    if (sub) {
      sub.textContent = game.mode === "flashcard"
        ? "快捷键：Space 翻卡 · 1 还不熟 · 2 记住了 · R 重听发音"
        : (game.quizType === "audio" ? "听真人单词发音，选出正确中文释义" : "看英文单词，快速选出正确中文释义");
    }
    renderGameBody();
  }

  function rateFlashcard(known) {
    if (!game.queue.length) return;
    var cur = game.queue.shift();
    if (known) {
      game.done += 1;
      game.score += 1;
    } else {
      // 重排到队列后面稍后再复习一次
      var insertAt = Math.min(game.queue.length, 2);
      game.queue.splice(insertAt, 0, cur);
    }
    game.flipped = false;
    if (!game.queue.length) {
      recordVocabGameCompleted("flashcard", game.score, game.total, game.maxCombo);
    }
    renderGameBody();
  }

  function pickQuizChoices(correctEntry) {
    var pool = getBookWordPool().filter(function (it) {
      return wordKey(it.w) !== wordKey(correctEntry.w) && it.cn && it.cn !== correctEntry.cn;
    });
    var distractors = shuffle(pool).slice(0, 3);
    return shuffle([correctEntry].concat(distractors));
  }

  function renderGameBody() {
    var dlg = document.getElementById("vocab-game-dialog");
    if (!dlg) return;
    var body = dlg.querySelector("#vocab-game-body");
    var pText = dlg.querySelector("#vg-progress-text");
    var pFill = dlg.querySelector("#vg-progress-fill");
    var comboEl = dlg.querySelector("#vg-combo-pill");

    var pct = game.total ? Math.round((game.done / game.total) * 100) : 0;
    if (pText) pText.textContent = game.done + " / " + game.total;
    if (pFill) pFill.style.width = pct + "%";
    if (comboEl) {
      comboEl.hidden = !(game.mode === "quiz" && game.combo >= 2);
      comboEl.textContent = "🔥 " + game.combo + " 连对";
    }

    if (!game.total) {
      body.innerHTML =
        '<div class="vg-empty">' +
          '<p>' + (game.scope === "starred" ? "生词本暂时是空的，先在「课文新词」点 ☆ 收藏几个单词吧！" : "本课暂无新词可练习。") + "</p>" +
        "</div>";
      return;
    }

    if (!game.queue.length) {
      var acc = Math.round((game.score / game.total) * 100);
      body.innerHTML =
        '<div class="vg-summary">' +
          '<div class="vg-summary-emoji" aria-hidden="true">' + (acc >= 90 ? "🏆" : (acc >= 70 ? "🎉" : "💪")) + "</div>" +
          "<h2>" + (game.mode === "flashcard" ? "本轮闪卡全部记住！" : "闯关完成 · 正确率 " + acc + "%") + "</h2>" +
          '<p class="vg-summary-meta">' +
            (game.mode === "flashcard"
              ? "共掌握 " + game.total + " 个单词"
              : "答对 " + game.score + " / " + game.total + " 题 · 最高连对 " + game.maxCombo) +
          "</p>" +
          '<div class="vg-summary-actions">' +
            (game.wrongEntries.length
              ? '<button type="button" class="btn btn-soft" id="vg-star-wrong-btn">错词加入生词本 (' + game.wrongEntries.length + ")</button>"
              : "") +
            '<button type="button" class="btn btn-primary" id="vg-replay-btn">再来一轮</button>' +
          "</div>" +
        "</div>";
      var starWrongBtn = body.querySelector("#vg-star-wrong-btn");
      if (starWrongBtn) {
        starWrongBtn.addEventListener("click", function () {
          var bk = currentBookKey();
          var added = 0;
          game.wrongEntries.forEach(function (it) {
            if (!isWordStarred(bk, it.w)) { toggleStarWord(bk, it); added++; }
          });
          if (hooks && hooks.refreshWords) hooks.refreshWords();
          starWrongBtn.disabled = true;
          starWrongBtn.textContent = added ? "已加入生词本 (" + added + ")" : "已在生词本中";
          showToast("生词本已更新", added ? "已收藏 " + added + " 个易错词" : "这些错词都已在生词本里", "xp");
        });
      }
      body.querySelector("#vg-replay-btn").addEventListener("click", function () {
        startVocabGameRound(game.mode, game.scope);
      });
      return;
    }

    var cur = game.queue[0];
    var bk = currentBookKey();
    var starred = isWordStarred(bk, cur.w);
    var wordNotes = (global.NCE_WORD_NOTES && global.NCE_WORD_NOTES[wordKey(cur.w)]) || null;

    if (game.mode === "flashcard") {
      body.innerHTML =
        '<div class="vg-flashcard-wrap">' +
          '<button type="button" class="vg-flashcard' + (game.flipped ? " is-flipped" : "") + '" id="vg-flashcard" aria-label="点击翻面查看释义">' +
            '<div class="vg-fc-inner">' +
              '<div class="vg-fc-face vg-fc-front">' +
                '<span class="vg-fc-hint">点击翻面 · Space</span>' +
                '<strong class="vg-fc-word" lang="en">' + escapeHtml(cur.w) + "</strong>" +
                '<div class="vg-fc-meta">' +
                  (cur.ipa ? '<span class="vg-fc-ipa" lang="en">' + escapeHtml(cur.ipa) + "</span>" : "") +
                  (cur.pos ? '<span class="word-pos">' + escapeHtml(cur.pos) + "</span>" : "") +
                "</div>" +
                '<span class="vg-fc-tip">点下面「重听发音」先听再回忆中文</span>' +
              "</div>" +
              '<div class="vg-fc-face vg-fc-back">' +
                '<span class="vg-fc-hint">' + escapeHtml(cur.w) + " " + escapeHtml(cur.ipa || "") + "</span>" +
                '<strong class="vg-fc-cn">' + escapeHtml(cur.cn || "") + "</strong>" +
                (cur.ex ? '<p class="vg-fc-ex" lang="en">' + escapeHtml(cur.ex) + "</p>" : "") +
                (cur.exCn ? '<p class="vg-fc-ex-cn">' + escapeHtml(cur.exCn) + "</p>" : "") +
                (wordNotes && wordNotes.fix ? '<p class="vg-fc-note">避坑：' + escapeHtml(wordNotes.fix) + "</p>" : "") +
              "</div>" +
            "</div>" +
          "</button>" +
          '<div class="vg-fc-tools">' +
            '<button type="button" class="btn btn-soft btn-sm" id="vg-audio-btn">🔊 听发音 (R)</button>' +
            '<button type="button" class="btn btn-soft btn-sm' + (starred ? " is-starred" : "") + '" id="vg-star-btn">' + (starred ? "★ 已收藏" : "☆ 收藏生词") + "</button>" +
          "</div>" +
          '<div class="vg-fc-rate">' +
            '<button type="button" class="btn vg-btn-again" id="vg-again-btn">还不熟 · 稍后重来 (1)</button>' +
            '<button type="button" class="btn vg-btn-known" id="vg-known-btn">记住了 · 下一张 (2)</button>' +
          "</div>" +
        "</div>";

      body.querySelector("#vg-flashcard").addEventListener("click", function () {
        game.flipped = !game.flipped;
        renderGameBody();
      });
      body.querySelector("#vg-audio-btn").addEventListener("click", function () { playGameWordAudio(cur); });
      body.querySelector("#vg-star-btn").addEventListener("click", function () {
        var now = toggleStarWord(bk, cur);
        if (hooks && hooks.refreshWords) hooks.refreshWords();
        var btn = body.querySelector("#vg-star-btn");
        btn.classList.toggle("is-starred", now);
        btn.textContent = now ? "★ 已收藏" : "☆ 收藏生词";
      });
      body.querySelector("#vg-again-btn").addEventListener("click", function () { rateFlashcard(false); });
      body.querySelector("#vg-known-btn").addEventListener("click", function () { rateFlashcard(true); });
      return;
    }

    // Quiz mode
    var choices = pickQuizChoices(cur);
    game.answered = false;
    body.innerHTML =
      '<div class="vg-quiz-wrap">' +
        '<div class="vg-quiz-prompt">' +
          (game.quizType === "audio"
            ? '<button type="button" class="vg-quiz-audio-big" id="vg-quiz-play-btn" aria-label="重播单词发音">🔊 点击听音辨词</button>'
            : '<strong class="vg-quiz-word" lang="en">' + escapeHtml(cur.w) + "</strong>" +
              (cur.ipa ? '<span class="vg-fc-ipa" lang="en">' + escapeHtml(cur.ipa) + "</span>" : "")) +
        "</div>" +
        '<div class="vg-quiz-choices">' +
          choices.map(function (ch, idx) {
            return (
              '<button type="button" class="vg-choice-btn" data-choice-w="' + escapeHtml(ch.w) + '">' +
                '<span class="vg-choice-key">' + (idx + 1) + "</span>" +
                '<span class="vg-choice-cn">' + escapeHtml(ch.cn || ch.w) + "</span>" +
              "</button>"
            );
          }).join("") +
        "</div>" +
        '<div class="vg-quiz-feedback" id="vg-quiz-feedback" hidden></div>' +
      "</div>";

    var playBtn = body.querySelector("#vg-quiz-play-btn");
    if (playBtn) {
      playBtn.addEventListener("click", function () { playGameWordAudio(cur); });
      playGameWordAudio(cur);
    }

    var fb = body.querySelector("#vg-quiz-feedback");
    body.querySelectorAll(".vg-choice-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (game.answered) return;
        game.answered = true;
        var pickedCorrect = wordKey(btn.dataset.choiceW) === wordKey(cur.w);
        body.querySelectorAll(".vg-choice-btn").forEach(function (b) {
          b.disabled = true;
          if (wordKey(b.dataset.choiceW) === wordKey(cur.w)) b.classList.add("is-correct");
        });
        if (pickedCorrect) {
          btn.classList.add("is-correct");
          game.score += 1;
          game.combo += 1;
          if (game.combo > game.maxCombo) game.maxCombo = game.combo;
          fb.className = "vg-quiz-feedback is-ok";
          fb.textContent = "✓ 正确！" + cur.w + " " + (cur.ipa || "") + " — " + cur.cn;
        } else {
          btn.classList.add("is-wrong");
          game.combo = 0;
          game.wrongEntries.push(cur);
          fb.className = "vg-quiz-feedback is-err";
          fb.textContent = "✕ 正确答案：" + cur.w + " " + (cur.ipa || "") + " — " + cur.cn;
        }
        fb.hidden = false;
        game.done += 1;
        game.queue.shift();
        game.timerId = window.setTimeout(function () {
          if (!game.queue.length) {
            recordVocabGameCompleted("quiz", game.score, game.total, game.maxCombo);
          }
          renderGameBody();
        }, pickedCorrect ? 780 : 1450);
      });
    });
  }

  function openVocabGame(mode, options) {
    var dlg = ensureVocabGameDialog();
    if (!dlg) return;
    startVocabGameRound(mode || "flashcard", (options && options.scope) || "lesson");
    if (!dlg.open && typeof dlg.showModal === "function") dlg.showModal();
  }

  function init(appHooks) {
    hooks = appHooks || null;
    if (!isBrowser()) return;
    var summary = computeAllBookMastered();
    state.masteredTotalCache = summary.masteredTotal;
    state.clearedStageCount = summary.clearedStages;
    evaluateBadges(state, { silent: true });
    saveState(state);
    renderSidebarWidget();

    var card = document.getElementById("boost-sidebar-card");
    if (card) {
      card.addEventListener("click", openStatsDialog);
    }
  }

  var api = {
    LEVELS: LEVELS,
    BADGES: BADGES,
    init: init,
    getState: function () { return state; },
    getLocalDateKey: getLocalDateKey,
    shiftDateKey: shiftDateKey,
    computeLevelInfo: computeLevelInfo,
    applyStreakForDate: applyStreakForDate,
    getActiveStreak: getActiveStreak,
    normalizeState: normalizeState,
    evaluateBadges: evaluateBadges,
    awardXP: awardXP,
    recordListenCompleted: recordListenCompleted,
    recordDictationScore: recordDictationScore,
    recordTranslationScore: recordTranslationScore,
    recordVocabGameCompleted: recordVocabGameCompleted,
    syncMasteredProgress: syncMasteredProgress,
    getBestScores: getBestScores,
    isWordStarred: isWordStarred,
    toggleStarWord: toggleStarWord,
    getStarredWords: getStarredWords,
    renderSidebarWidget: renderSidebarWidget,
    openStatsDialog: openStatsDialog,
    openVocabGame: openVocabGame,
    launchConfetti: launchConfetti,
    showToast: showToast,
    exportState: function () { return normalizeState(state); },
    importState: function (raw) {
      state = normalizeState(raw);
      saveState(state);
      renderSidebarWidget();
    }
  };

  global.NCEBoost = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);

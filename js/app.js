/* ==========================================================================
   新概念英语 1 · 精听工坊 — 主应用逻辑
   ========================================================================== */

(function () {
  const Book = window.NCEBook;
  const BOOK = Book ? Book.getBook() : { key: "NCE1", name: "新概念英语 1", mark: "NCE·1", sub: "", unitLabel: "单元", totalUnits: 72, manifestDir: "audio" };
  const LESSONS = Book ? (Book.data("LESSONS") || []) : (window.NCE1_LESSONS || []);
  const MODULES = Book ? (Book.data("MODULES") || []) : (window.NCE1_MODULES || []);
  const STAGE_NOTES = Book ? (Book.data("STAGE_NOTES") || {}) : (window.NCE1_STAGE_NOTES || {});
  const GRAMMAR_NOTES = Book ? (Book.data("GRAMMAR_NOTES") || {}) : (window.NCE1_GRAMMAR_NOTES || {});
  const WORDS = Book ? (Book.data("WORDS") || {}) : (window.NCE1_WORDS || {});
  const WORD_NOTES = window.NCE_WORD_NOTES || {};
  const CULTURE = Book ? (Book.data("CULTURE") || {}) : {};
  const Storage = window.NCEStorage;

  /* ------------------------------------------------------------------------
     全局状态
     ------------------------------------------------------------------------ */
  const state = {
    currentUnitId: 1,
    filter: "all",
    searchQuery: "",
    collapsedModules: new Set(),

    progress: Storage.loadProgress(),
    notes: Storage.loadNotes(),
    settings: Storage.loadSettings(),

    // IndexedDB 与本地 ./audio 目录的音频/LRC 索引
    idbAudioIds: new Set(),
    idbLrcIds: new Set(),
    manifestAudio: {}, // unitId -> { url, fileName }
    manifestLrc: {},   // unitId -> { url, fileName }
    manifestSourceType: null,

    // 当前课程加载好的资源
    currentAudioUrl: null,
    currentAudioBlobUrl: null,
    currentAudioOrigin: null, // 'idb' | 'manifest' | null
    currentLrcLines: null,    // parsed array | null
    currentLrcRaw: "",

    // 播放引擎状态
    sourceMode: "tts",        // 'official' | 'tts'
    isPlaying: false,
    isAudioLoading: false,   // 音频缓冲中（点击播放后、真正可播放前）
    audioLoadingGuardId: null,
    activeLineIndex: -1,
    // 点击台词舞台/单句点读后短暂锁定字幕同步，避免 seek 前后两帧互相抢高亮造成闪烁
    lyricSeekGuardUntil: 0,
    lyricSeekTargetIndex: -1,
    shadowMode: false,
    autoChain: true,         // 自动连播默认开启：每课 5 遍后自动下一课
    autoChainPlays: 0,

    // A-B 复读状态 (仅 official 模式)
    abState: "idle", // 'idle' | 'a-set' | 'looping'
    abStart: null,
    abEnd: null,

    // 影子跟读定时器
    shadowTimerId: null,
    shadowRafId: null,
    shadowEndTs: 0,
    shadowDurationMs: 0,

    // 语音合成状态
    ttsVoices: [],
    ttsSessionToken: 0,
    ttsPlayingSingleLine: false,

    // 听写答案数据
    dictationItems: [],

    // 中英笔译数据（全文模式：一句中文一段，整篇英文连续输入）
    translationItems: [],
    translationResults: [],   // 最近一次批改的逐句结果（显示答案时用于还原）
    translationHistoryOpen: false,
    translationHistoryPage: 0,

    // 课文新词（口语优先）
    wordsItems: [],
    wordsHideCn: false,
    wordsFilter: "all",
    wordsRenderedUnit: null,
    wordsPlayingIndex: -1,
    wordsPlayAll: false,

    // 文化故事（第二册 / 第三册）
    cultureShowCn: false,
    cultureSpeaking: false,
    cultureSpeakToken: 0,
    cultureUsingAudio: false,   // 文化故事当前是否用真人音质 MP3 播放
    cultureRenderedUnit: null,

    // 自动保存笔记定时器
    notesSaveTimer: null
  };

  // 连播状态以用户设置为准：除非用户手动关闭，否则始终开启
  state.autoChain = state.settings.autoChain !== false;

  /* ------------------------------------------------------------------------
     DOM 引用缓存
     ------------------------------------------------------------------------ */
  // 已从界面移除的控件：仍保留空对象，避免旧逻辑在缺失元素时报错
  const NOOP_EL = {
    style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, click() {}, focus() {},
    scrollIntoView() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    insertAdjacentHTML() {}, textContent: "", innerHTML: "", value: "", hidden: false
  };
  const REMOVED_IDS = new Set([
    "open-import-btn", "lesson-quick-import-btn", "source-tts-btn",
    "grammar-detail-text", "pattern-list", "vocab-grid",
    "custom-lrc-input",
    "save-custom-lrc-btn", "clear-custom-lrc-btn", "auto-scroll-check", "hero-listen-count",
    "import-dialog", "modal-audio-count", "modal-lrc-count", "modal-current-lesson-label",
    "rescan-folder-btn", "drop-zone", "folder-picker-input", "files-picker-input",
    "single-lesson-audio-input", "import-log", "coverage-grid", "clear-all-audio-btn",
    "callout-import-btn",
    "hero-lesson-badge", "hero-module-badge", "hero-audio-source-badge"
  ]);
  const $ = (id) => document.getElementById(id) || (REMOVED_IDS.has(id) ? NOOP_EL : null);

  const dom = {
    liveAnnouncer: $("live-announcer"),
    sidebar: $("lesson-sidebar"),
    sidebarToggleBtn: $("sidebar-toggle-btn"),
    sidebarCollapseBtn: $("sidebar-collapse-btn"),
    bgOpacitySlider: $("bg-opacity-slider"),
    bgOpacityValue: $("bg-opacity-value"),
    bgOpacityTip: $("bg-opacity-tip"),
    bgOpacityTipClose: $("bg-opacity-tip-close"),
    bgIntervalSlider: $("bg-interval-slider"),
    bgIntervalValue: $("bg-interval-value"),
    bgIntervalDialogSlider: $("bg-interval-dialog-slider"),
    bgIntervalDialogValue: $("bg-interval-dialog-value"),
    bgAutoplayToggle: $("bg-autoplay-toggle"),
    sidebarCollapseLabel: $("sidebar-collapse-label"),
    sidebarBackdrop: $("sidebar-backdrop"),
    lessonSearch: $("lesson-search"),
    lessonTree: $("lesson-tree"),
    brandMark: $("brand-mark"),
    brandName: $("brand-name"),
    brandSub: $("brand-sub"),
    bookSwitchBtns: Array.from(document.querySelectorAll("#book-switch-group [data-book]")),
    statTotal: $("stat-total"),
    statAudioTotal: $("stat-audio-total"),
    statUnitLabel: $("stat-unit-label"),
    filterChips: Array.from(document.querySelectorAll(".filter-chip[data-filter]")),
    randomLessonBtn: $("random-lesson-btn"),

    statMasteredCount: $("stat-mastered-count"),
    statAudioCount: $("stat-audio-count"),
    overallProgressText: $("overall-progress-text"),
    overallProgressBar: $("overall-progress-bar"),

    heroLessonBadge: $("hero-lesson-badge"),
    heroModuleBadge: $("hero-module-badge"),
    heroAudioSourceBadge: $("hero-audio-source-badge"),
    heroWatermark: $("hero-watermark"),
    lessonStatusBtn: $("lesson-status-btn"),
    lessonStatusDot: $("lesson-status-dot"),
    lessonStatusLabel: $("lesson-status-label"),
    biliCourseBtn: $("bili-course-btn"),
    biliCourseBtnMeta: $("bili-course-btn-meta"),
    lessonQuickImportBtn: $("lesson-quick-import-btn"),
    lessonTitleEn: $("lesson-title-en"),
    lessonTitleCn: $("lesson-title-cn"),
    heroEvenTag: $("hero-even-tag"),
    heroEvenEn: $("hero-even-en"),
    heroEvenCn: $("hero-even-cn"),
    heroCompanion: document.querySelector(".hero-companion"),
    heroGrammar: $("hero-grammar"),
    heroCoreSummary: $("hero-core-summary"),
    heroListenCount: $("hero-listen-count"),
    prevLessonBtn: $("prev-lesson-btn"),
    nextLessonBtn: $("next-lesson-btn"),
    prevLessonLabel: $("prev-lesson-label"),
    nextLessonLabel: $("next-lesson-label"),
    lessonFooterStatusBtn: $("lesson-footer-status-btn"),

    audio: $("native-audio"),
    sourceOfficialBtn: $("source-official-btn"),
    officialStatusTag: $("official-status-tag"),
    sourceTtsBtn: $("source-tts-btn"),
    ttsAccentGroup: $("tts-accent-group"),
    accentBtns: Array.from(document.querySelectorAll("#tts-accent-group [data-accent]")),
    nce2VideoVersionSelect: $("nce2-video-version-select"),
    cinemaAutoNextToggle: $("cinema-autonext-toggle"),
    cinemaLoopToggle: $("cinema-loop-toggle"),

    timeCurrent: $("time-current"),
    timeTotal: $("time-total"),
    scrubber: $("audio-scrubber"),
    abRangeFill: $("ab-range-fill"),

    shadowingBar: $("shadowing-bar"),
    shadowingFill: $("shadowing-fill"),
    shadowingSec: $("shadowing-sec"),

    prevLineBtn: $("prev-line-btn"),
    playPauseBtn: $("play-pause-btn"),
    autoChainBtn: $("auto-chain-btn"),
    iconPlay: $("icon-play"),
    iconPause: $("icon-pause"),
    playSpinner: $("play-spinner"),
    audioLoading: $("audio-loading"),
    audioLoadingText: $("audio-loading-text"),
    nextLineBtn: $("next-line-btn"),
    stopBtn: $("stop-btn"),
    speedSelect: $("playback-speed"),
    speedValue: $("speed-value"),
    quickSpeedBtn: $("quick-speed-btn"),
    quickShadowBtn: $("quick-shadow-btn"),
    shadowModeRange: $("shadow-mode-range"),
    shadowModeValue: $("shadow-mode-value"),
    abLoopBtn: $("ab-loop-btn"),

    tabs: Array.from(document.querySelectorAll('[role="tab"]')),
    panels: Array.from(document.querySelectorAll('[role="tabpanel"]')),

    viewModeChips: Array.from(document.querySelectorAll(".mode-chip")),
    scriptSourceCaption: $("script-source-caption"),
    noOfficialCallout: $("no-official-callout"),
    calloutImportBtn: $("callout-import-btn"),
    calloutSwitchTtsBtn: $("callout-switch-tts-btn"),
    audioNoLrcNote: $("audio-no-lrc-note"),
    sentenceList: $("sentence-list"),
    lyricLines: $("lyric-lines"),

    dictationList: $("dictation-list"),
    dictationCheckBtn: $("dictation-check-btn"),
    dictationRevealBtn: $("dictation-reveal-btn"),
    dictationResetBtn: $("dictation-reset-btn"),
    dictationHintBtn: $("dictation-hint-btn"),
    dictationRetryWrongBtn: $("dictation-retry-wrong-btn"),
    dictationBestPill: $("dictation-best-pill"),
    dictationDifficultyBtns: Array.from(document.querySelectorAll("#dictation-difficulty-group [data-dictation-level]")),
    dictationScoreBanner: $("dictation-score-banner"),
    translationList: $("translation-list"),
    translationSource: $("translation-source"),
    translationInput: $("translation-input"),
    translationCheckBtn: $("translation-check-btn"),
    translationRevealBtn: $("translation-reveal-btn"),
    translationHistoryToggle: $("translation-history-toggle"),
    translationResetBtn: $("translation-reset-btn"),
    translationScoreBanner: $("translation-score-banner"),
    translationProgress: $("translation-progress"),
    translationBestPill: $("translation-best-pill"),
    translationHistory: $("translation-history"),
    translationHistoryCount: $("translation-history-count"),
    translationHistoryList: $("translation-history-list"),
    translationHistoryPager: $("translation-history-pager"),
    lessonGrammarNote: $("lesson-grammar-note"),
    originalTextList: $("original-text-list"),
    originalTitle: $("original-title"),
    originalSubtitle: $("original-subtitle"),
    originalStats: $("original-stats"),
    origViewChips: Array.from(document.querySelectorAll("[data-orig-view]")),
    origPopover: null,
    openCurrentStageReviewBtn: $("open-current-stage-review-btn"),
    reviewDialog: $("review-dialog"),
    reviewDialogTitle: $("review-dialog-title"),
    reviewDialogBody: $("review-dialog-body"),

    grammarDetailText: $("grammar-detail-text"),
    patternList: $("pattern-list"),
    vocabGrid: $("vocab-grid"),

    lessonNotesInput: $("lesson-notes-input"),
    notesSaveState: $("notes-save-state"),
    customLrcInput: $("custom-lrc-input"),
    saveCustomLrcBtn: $("save-custom-lrc-btn"),
    clearCustomLrcBtn: $("clear-custom-lrc-btn"),

    // Dialogs
    openImportBtn: $("open-import-btn"),
    importDialog: $("import-dialog"),
    modalAudioCount: $("modal-audio-count"),
    modalLrcCount: $("modal-lrc-count"),
    modalCurrentLessonLabel: $("modal-current-lesson-label"),
    rescanFolderBtn: $("rescan-folder-btn"),
    dropZone: $("drop-zone"),
    folderPickerInput: $("folder-picker-input"),
    filesPickerInput: $("files-picker-input"),
    singleLessonAudioInput: $("single-lesson-audio-input"),
    importLog: $("import-log"),
    coverageGrid: $("coverage-grid"),
    clearAllAudioBtn: $("clear-all-audio-btn"),

    openSettingsBtn: $("open-settings-btn"),
    settingsDialog: $("settings-dialog"),
    themeRadios: Array.from(document.querySelectorAll('input[name="theme-mode"]')),
    systemThemeHint: $("system-theme-hint"),
    autoScrollCheck: $("auto-scroll-check"),
    exportProgressBtn: $("export-progress-btn"),
    importProgressInput: $("import-progress-input"),

    openStyleBtn: $("open-style-btn"),
    styleTriggerLabel: $("style-trigger-label"),
    styleTriggerCount: $("style-trigger-count"),
    styleDialog: $("style-dialog"),
    styleCards: Array.from(document.querySelectorAll("[data-style-pick]")),
    schemePills: Array.from(document.querySelectorAll("[data-scheme-pick]")),

    openShortcutsBtn: $("open-shortcuts-btn"),
    shortcutsDialog: $("shortcuts-dialog"),

    // 全页背景幻灯片（复用课文分镜）
    lessonSceneBackdrop: $("lesson-scene-backdrop"),
    lessonSceneFrameA: $("lesson-scene-frame-a"),
    lessonSceneFrameB: $("lesson-scene-frame-b"),

    // 本课剧场 Lesson Cinema
    cinemaFab: $("cinema-fab"),
    cinemaEntry: $("cinema-entry"),
    cinemaEntryCover: $("cinema-entry-cover"),
    cinemaEntryCoverB: $("cinema-entry-cover-b"),
    cinemaEntryTitle: $("cinema-entry-title"),
    cinemaEntryMeta: $("cinema-entry-meta"),
    cinemaDialog: $("cinema-dialog"),
    cinemaStage: $("cinema-stage"),
    cinemaFrames: $("cinema-frames"),
    cinemaVideo: $("cinema-video"),
    cinemaVideoNext: $("cinema-video-next"),
    cinemaVeil: $("cinema-veil"),
    cinemaTitle: $("cinema-title"),
    cinemaKicker: $("cinema-kicker"),
    cinemaCloseBtn: $("cinema-close-btn"),
    cinemaPlayBtn: $("cinema-play-btn"),
    cinemaTimeline: $("cinema-timeline"),
    cinemaTimelineFill: $("cinema-timeline-fill"),
    cinemaTime: $("cinema-time"),
    cinemaCounter: $("cinema-counter"),
    cinemaModeBar: $("cinema-mode-bar"),
    cinemaModeImageBtn: $("cinema-mode-image-btn"),
    cinemaModeVideoBtn: $("cinema-mode-video-btn"),
    cinemaVersionBtn: $("cinema-version-btn"),
    cinemaLoopBtn: $("cinema-loop-btn"),
    cinemaModeStatus: $("cinema-mode-status"),
    cinemaRotateTip: $("cinema-rotate-tip"),
    cinemaRotateTipText: $("cinema-rotate-tip-text"),

    // 竖屏横屏引导层
    rotateGuide: $("rotate-guide"),
    rotateGuideHint: $("rotate-guide-hint"),
    rotateGuideSteps: $("rotate-guide-steps"),
    rotateGuideLandscapeBtn: $("rotate-guide-landscape"),
    rotateGuideStayBtn: $("rotate-guide-stay"),

    // 课文新词（口语优先）
    wordsPanel: $("words-panel"),
    wordsDesc: $("words-desc"),
    wordsStats: $("words-stats"),
    wordsFilters: $("words-filters"),
    wordsFilterBtns: Array.from(document.querySelectorAll("#words-filters [data-words-filter]")),
    wordsList: $("words-list"),
    wordsPlayAllBtn: $("words-play-all-btn"),
    wordsHideCnBtn: $("words-hide-cn-btn"),
    wordsFlashcardBtn: $("words-flashcard-btn"),
    wordsQuizBtn: $("words-quiz-btn"),
    wordAccentBtns: Array.from(document.querySelectorAll("#words-accent-group [data-word-accent]")),

    // 文化故事（第二册 / 第三册）
    cultureTab: $("tab-culture"),
    culturePanel: $("culture-panel"),
    cultureBadges: $("culture-badges"),
    cultureTitleEn: $("culture-title-en"),
    cultureTitleCn: $("culture-title-cn"),
    cultureStats: $("culture-stats"),
    cultureBody: $("culture-body"),
    cultureHint: $("culture-hint"),
    cultureSpeakBtn: $("culture-speak-btn"),
    cultureToggleCnBtn: $("culture-toggle-cn-btn")
  };

  /* ------------------------------------------------------------------------
     工具函数
     ------------------------------------------------------------------------ */
  function lessonLabel(unit) {
    return unit.odd === unit.even ? ("Lesson " + unit.odd) : ("Lesson " + unit.odd + " & " + unit.even);
  }

  function shortLessonLabel(u) {
    return u.odd === u.even ? ("L" + u.odd) : ("L" + u.odd + " & " + u.even);
  }

  function applyBookChrome() {
    if (!dom.brandMark) return;
    dom.brandMark.textContent = BOOK.mark;
    dom.brandName.textContent = BOOK.name + " · 精听工坊";
    dom.brandSub.textContent = BOOK.sub;
    const sidebarNav = document.querySelector(".sidebar-nav");
    if (sidebarNav) sidebarNav.setAttribute("aria-label", BOOK.name + "课程目录");
    if (dom.statTotal) dom.statTotal.textContent = String(BOOK.totalUnits);
    if (dom.statAudioTotal) dom.statAudioTotal.textContent = String(BOOK.totalUnits);
    if (dom.statUnitLabel) dom.statUnitLabel.textContent = BOOK.unitLabel;
    var currentId = Book ? Book.getBookId() : 1;
    for (const btn of dom.bookSwitchBtns) {
      const isCurrent = Number(btn.dataset.book) === currentId;
      btn.setAttribute("aria-pressed", String(isCurrent));
      btn.classList.toggle("is-active", isCurrent);
    }
  }

  function openBookPasswordDialog() {
    const dlg = document.getElementById("book-password-dialog");
    if (!dlg) return;
    const input = document.getElementById("book-password-input");
    const err = document.getElementById("book-password-error");
    if (input) input.value = "";
    if (err) { err.textContent = "密码错误，请重试。"; err.hidden = true; }
    if (typeof dlg.showModal === "function") dlg.showModal();
    else dlg.setAttribute("open", "");
    if (input) setTimeout(() => input.focus(), 0);
  }

  function announce(msg) {
    if (!dom.liveAnnouncer) return;
    dom.liveAnnouncer.textContent = "";
    requestAnimationFrame(() => {
      dom.liveAnnouncer.textContent = msg;
    });
  }

  function getUnitById(id) {
    return LESSONS.find((u) => u.id === id) || LESSONS[0];
  }

  function getUnitProgress(unitId) {
    if (!state.progress.units[unitId]) {
      state.progress.units[unitId] = { status: "none", listens: 0 };
    }
    return state.progress.units[unitId];
  }

  function hasOfficialAudio(unitId) {
    return state.idbAudioIds.has(unitId) || Boolean(state.manifestAudio[unitId]);
  }

  function hasImportedLrc(unitId) {
    return state.idbLrcIds.has(unitId) || Boolean(state.manifestLrc[unitId]);
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatRichText(str) {
    return escapeHtml(str).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  }

  function stripRichMarkers(str) {
    return String(str || "").replace(/\*\*([^*\n]+)\*\*/g, "$1");
  }

  function isBoilerplateLine(en) {
    return /^listen\s+to\s+the\s+tape\s+then\s+answer\s+this\s+question\.?$/i.test((en || "").trim());
  }

  function stripBoilerplateLines(lines) {
    return (lines || []).filter((l) => !isBoilerplateLine(l.en));
  }

  function getActiveScriptLines() {
    if (state.currentLrcLines && state.currentLrcLines.length > 0) {
      return state.currentLrcLines;
    }
    const unit = getUnitById(state.currentUnitId);
    return stripBoilerplateLines(unit.practiceLines).map((l) => ({
      time: null,
      endTime: null,
      speaker: l.speaker,
      en: l.en,
      cn: l.cn
    }));
  }

  function isTimedLrcActive() {
    return Boolean(
      state.currentLrcLines &&
      state.currentLrcLines.length > 0 &&
      state.currentLrcLines.some((l) => l.time !== null)
    );
  }

  /* ------------------------------------------------------------------------
     主题系统 (3态明暗覆盖 + 5套旗舰官网视觉风格)
     ------------------------------------------------------------------------ */
  /* 顺序必须与风格工坊卡片（index.html #style-gallery）的展示顺序一致，T 键轮换才会按视觉顺序切换 */
  const UI_STYLES = [
    { id: "linear", name: "曜石星穹" },
    { id: "apple", name: "苹果琉璃" },
    { id: "stripe", name: "极光官网" },
    { id: "porsche", name: "黑金奢华" },
    { id: "cyber", name: "未来光刃" },
    { id: "vercel", name: "极夜黑白" },
    { id: "spotify", name: "霓虹律动" },
    { id: "anthropic", name: "暖砂书院" },
    { id: "github", name: "星云深空" },
    { id: "figma", name: "多巴胺几何" },
    /* PRO 主题集（css/themes-pro.css · js/themes-pro.js） */
    { id: "quantum", name: "量子座舱" },
    { id: "aurora", name: "流光岛屿" },
    { id: "bento", name: "便当矩阵" },
    { id: "cyberpunk", name: "赛博朋克" },
    { id: "synthwave", name: "复古日落" },
    { id: "swiss", name: "瑞士商务" },
    { id: "ink", name: "墨金国风" },
    { id: "deepsea", name: "深海荧光" },
    { id: "nvidia", name: "绿芯算力" },
    { id: "spacex", name: "星舰黑幕" },
    { id: "fluent", name: "云母微软" },
    { id: "nothing", name: "透明点阵" },
    { id: "rolex", name: "皇冠绿金" },
    { id: "notion", name: "墨笔札记" },
    { id: "openai", name: "鼠尾草" },
    { id: "airbnb", name: "珊瑚暖居" },
    { id: "playstation", name: "蓝光殿堂" }
  ];

  const darkMedia = window.matchMedia("(prefers-color-scheme: dark)");

  function updateSystemThemeHint() {
    if (dom.systemThemeHint) {
      dom.systemThemeHint.textContent = darkMedia.matches ? "(当前深色)" : "(当前浅色)";
    }
  }

  function applyColorScheme(mode, persist = true) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (mode === "light" || mode === "dark") {
      if (meta) meta.content = mode;
      if (persist) {
        try { localStorage.setItem("nce1-color-scheme", mode); } catch (e) {}
      }
    } else {
      if (meta) meta.content = "light dark";
      if (persist) {
        try { localStorage.removeItem("nce1-color-scheme"); } catch (e) {}
      }
    }
    syncThemeRadios();
  }

  function syncThemeRadios() {
    let saved = null;
    try { saved = localStorage.getItem("nce1-color-scheme"); } catch (e) {}
    const current = saved === "light" || saved === "dark" ? saved : "system";
    for (const r of dom.themeRadios) {
      r.checked = r.value === current;
    }
    for (const pill of dom.schemePills) {
      pill.setAttribute("aria-pressed", String(pill.dataset.schemePick === current));
    }
  }

  function getSavedVisualStyle() {
    let saved = "linear";
    try { saved = localStorage.getItem("nce-ui-style") || "linear"; } catch (e) {}
    return UI_STYLES.some((s) => s.id === saved) ? saved : "linear";
  }

  function applyVisualStyle(styleId, persist = true, silent = false) {
    const target = UI_STYLES.find((s) => s.id === styleId) || UI_STYLES[0];
    document.documentElement.dataset.style = target.id;
    if (persist) {
      try { localStorage.setItem("nce-ui-style", target.id); } catch (e) {}
    }
    syncMobileHeaderHeight();
    if (dom.styleTriggerLabel) {
      dom.styleTriggerLabel.textContent = "切换主题";
    }
    if (dom.styleTriggerCount) {
      dom.styleTriggerCount.textContent = `${UI_STYLES.length}款`;
    }
    if (dom.openStyleBtn) {
      const hint = `当前：${target.name}。点击打开主题工坊（共 ${UI_STYLES.length} 款主题）`;
      dom.openStyleBtn.title = hint;
      dom.openStyleBtn.setAttribute("aria-label", hint);
    }
    for (const card of dom.styleCards) {
      card.setAttribute("aria-pressed", String(card.dataset.stylePick === target.id));
    }
    if (!silent) {
      announce(`已切换界面风格：${target.name}`);
    }
  }

  function cycleVisualStyle(step = 1) {
    const cur = getSavedVisualStyle();
    const idx = UI_STYLES.findIndex((s) => s.id === cur);
    const next = UI_STYLES[(idx + step + UI_STYLES.length) % UI_STYLES.length];
    applyVisualStyle(next.id, true, false);
    // 风格工坊打开时，轮换后把当前生效的卡片滚入可见范围，便于准确确认/继续切换
    if (dom.styleDialog && dom.styleDialog.open) {
      const activeCard = dom.styleDialog.querySelector('.style-card[aria-pressed="true"]');
      if (activeCard && typeof activeCard.scrollIntoView === "function") {
        activeCard.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
  }

  darkMedia.addEventListener("change", updateSystemThemeHint);
  window.addEventListener("storage", (e) => {
    if (e.key === "nce1-color-scheme") {
      applyColorScheme(e.newValue || "system", false);
    } else if (e.key === "nce-ui-style") {
      applyVisualStyle(e.newValue || "linear", false, true);
    }
  });

  /* ------------------------------------------------------------------------
     Dialog Light-Dismiss Fallback (Safari 无 closedby 支持时生效)
     ------------------------------------------------------------------------ */
  function setupDialogFallbacks() {
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e, dialog) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
        let pressedOutside = false;
        dialog.addEventListener("pointerdown", (e) => {
          pressedOutside = outside(e, dialog);
        });
        dialog.addEventListener("pointerup", (e) => {
          if (pressedOutside && outside(e, dialog)) dialog.close();
        });
      }
    }
    for (const dialog of document.querySelectorAll("dialog")) {
      dialog.addEventListener("close", () => {
        dialog.returnValue = "";
      });
    }
  }

  /* ------------------------------------------------------------------------
     Accessible Tabs (Keyboard ArrowLeft/Right/Home/End + beforematch)
     ------------------------------------------------------------------------ */
  function selectTab(targetTab, focusTab = false) {
    if (dom.cultureTab && targetTab !== dom.cultureTab && state.cultureSpeaking) {
      stopCultureSpeak();
    }
    for (const tab of dom.tabs) {
      const isSelected = tab === targetTab;
      tab.setAttribute("aria-selected", String(isSelected));
      tab.tabIndex = isSelected ? 0 : -1;
    }
    for (const panel of dom.panels) {
      const matches = panel.getAttribute("aria-labelledby") === targetTab.id;
      if (matches) {
        panel.removeAttribute("hidden");
      } else {
        panel.hidden = "until-found";
      }
    }
    if (focusTab) {
      targetTab.focus();
      targetTab.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  function setupTabs() {
    const sidebarNav = document.querySelector(".sidebar-nav");
    if (sidebarNav && BOOK && BOOK.name) {
      sidebarNav.setAttribute("aria-label", `${BOOK.name}课程目录`);
    }
    const hasCulture = Object.keys(CULTURE).length > 0;
    if (dom.cultureTab) {
      dom.cultureTab.hidden = !hasCulture;
    }
    const visibleTabs = () => dom.tabs.filter((t) => !t.hidden);
    for (const tab of dom.tabs) {
      tab.addEventListener("click", () => selectTab(tab, false));
      tab.addEventListener("keydown", (e) => {
        const list = visibleTabs();
        const idx = list.indexOf(tab);
        if (idx === -1) return;
        let nextIdx = null;
        if (e.key === "ArrowRight") nextIdx = (idx + 1) % list.length;
        else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + list.length) % list.length;
        else if (e.key === "Home") nextIdx = 0;
        else if (e.key === "End") nextIdx = list.length - 1;
        if (nextIdx !== null) {
          e.preventDefault();
          selectTab(list[nextIdx], true);
        }
      });
    }

    // 支持浏览器原生 Ctrl+F 查找隐藏的 tabpanel 时自动切过去
    for (const panel of dom.panels) {
      panel.addEventListener("beforematch", () => {
        const tabId = panel.getAttribute("aria-labelledby");
        const tab = document.getElementById(tabId);
        if (tab && !tab.hidden) selectTab(tab, false);
      });
    }
  }

  /* ------------------------------------------------------------------------
     统计与侧边栏目录渲染
     ------------------------------------------------------------------------ */
  function updateGlobalStats() {
    let masteredCount = 0;
    let audioCount = 0;
    for (const u of LESSONS) {
      if (getUnitProgress(u.id).status === "mastered") masteredCount++;
      if (hasOfficialAudio(u.id)) audioCount++;
    }
    const pct = Math.round((masteredCount / LESSONS.length) * 100);
    if (dom.statMasteredCount) dom.statMasteredCount.textContent = String(masteredCount);
    if (dom.statAudioCount) dom.statAudioCount.textContent = String(audioCount);
    dom.overallProgressText.textContent = `${pct}% (${masteredCount}/${BOOK.totalUnits})`;
    // 进度条上限必须跟随当前册别课数（72 / 96 / 60），否则第二、三册进度比例会失真
    dom.overallProgressBar.max = LESSONS.length;
    dom.overallProgressBar.value = masteredCount;
    dom.overallProgressBar.textContent = `${pct}%`;

    // 同步导入弹窗计数
    let lrcCount = 0;
    for (const u of LESSONS) {
      if (hasImportedLrc(u.id)) lrcCount++;
    }
    dom.modalAudioCount.textContent = String(audioCount);
    dom.modalLrcCount.textContent = String(lrcCount);
  }

  function renderSidebar() {
    const query = state.searchQuery.trim().toLowerCase();
    const fragment = document.createDocumentFragment();
    let visibleTotal = 0;

    for (const mod of MODULES) {
      const modLessons = LESSONS.filter((u) => {
        if (u.module !== mod.id) return false;
        const prog = getUnitProgress(u.id);
        if (state.filter === "audio" && !hasOfficialAudio(u.id)) return false;
        if (state.filter === "mastered" && prog.status !== "mastered") return false;
        if (state.filter === "learning" && prog.status === "mastered") return false;

        if (query) {
          const note = GRAMMAR_NOTES[u.id];
          const wordList = (WORDS[u.id] || []).map((w) => w.w + " " + (w.cn || "")).join(" ");
          const hay = `l${u.odd} l${u.even} lesson ${u.odd} ${u.even} ${u.titleEn} ${u.titleCn} ${u.evenTitleEn || ""} ${u.evenTitleCn || ""} ${u.grammar} ${note ? note.headline + " " + note.mnemonic : ""} ${wordList}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      if (modLessons.length === 0) continue;
      visibleTotal += modLessons.length;

      const group = document.createElement("div");
      group.className = "module-group";

      const isCollapsed = !query && state.collapsedModules.has(mod.id);

      const allModUnits = LESSONS.filter((u) => u.module === mod.id);
      const modMastered = allModUnits.filter((u) => getUnitProgress(u.id).status === "mastered").length;

      const h = document.createElement("h2");
      h.className = "module-heading";
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "module-toggle";
      toggleBtn.setAttribute("aria-expanded", String(!isCollapsed));
      toggleBtn.innerHTML = `
        <span>${escapeHtml(mod.title)}</span>
        <span class="module-meta-right">
          <span class="module-mastered-pill${modMastered > 0 ? " has-progress" : ""}" title="本阶段已掌握 ${modMastered}/${allModUnits.length}">${modMastered}/${allModUnits.length}</span>
          <span class="module-range">${escapeHtml(mod.range)}</span>
        </span>
      `;
      toggleBtn.addEventListener("click", () => {
        if (state.collapsedModules.has(mod.id)) {
          state.collapsedModules.delete(mod.id);
        } else {
          state.collapsedModules.add(mod.id);
        }
        renderSidebar();
      });
      const reviewBtn = document.createElement("button");
      reviewBtn.type = "button";
      reviewBtn.className = "module-review-btn";
      reviewBtn.textContent = "复习";
      reviewBtn.title = "查看本阶段语法复习";
      reviewBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openStageReview(mod);
      });
      h.appendChild(toggleBtn);
      h.appendChild(reviewBtn);
      group.appendChild(h);

      const ul = document.createElement("ul");
      ul.className = "module-list";
      if (isCollapsed) ul.hidden = true;

      for (const u of modLessons) {
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lesson-nav-btn";
        if (u.id === state.currentUnitId) {
          btn.setAttribute("aria-current", "page");
        }

        const prog = getUnitProgress(u.id);
        const audioDot = hasOfficialAudio(u.id)
          ? '<span class="nav-dot nav-dot-audio" title="已载入原版音频"></span>'
          : "";
        let statusDot = "";
        if (prog.status === "mastered") statusDot = '<span class="nav-dot nav-dot-mastered" title="已掌握"></span>';
        else if (prog.status === "learning") statusDot = '<span class="nav-dot nav-dot-learning" title="学习中"></span>';

        btn.innerHTML = `
          <span class="nav-num">L${String(u.odd).padStart(3, "0")}</span>
          <span class="nav-titles">
            <span class="nav-en" lang="en">${escapeHtml(u.titleEn)}</span>
            <span class="nav-cn">${escapeHtml(u.titleCn)}</span>
          </span>
          <span class="nav-badges">${audioDot}${statusDot}</span>
        `;

        btn.addEventListener("click", () => {
          loadUnit(u.id);
          closeMobileSidebar();
        });

        li.appendChild(btn);
        ul.appendChild(li);
      }

      group.appendChild(ul);
      fragment.appendChild(group);
    }

    dom.lessonTree.innerHTML = "";
    if (visibleTotal === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-search-msg";
      empty.textContent = "没有找到匹配的课程，试试清除筛选条件或换个关键词。";
      dom.lessonTree.appendChild(empty);
    } else {
      dom.lessonTree.appendChild(fragment);
    }
  }

  /* ------------------------------------------------------------------------
     加载并渲染当前课程单元
     ------------------------------------------------------------------------ */
  let loadUnitSeq = 0;

  async function loadUnit(unitId, autoFocusHeading = false, options = {}) {
    // 快速连续切课时只允许最后一次加载继续写入状态，避免旧课的音频/字幕异步返回后覆盖新课文
    const loadSeq = ++loadUnitSeq;
    // 剧场自动连播下一集时传入 keepCinema: true，课文后台切换但放映不中断
    if (!options.keepCinema) closeCinema({ keepPlaying: true });
    stopAllPlayback();
    resetABLoop();
    state.autoChainPlays = 0;
    updateAutoChainUI();

    state.currentUnitId = unitId;
    state.activeLineIndex = 0;
    state.lyricSeekGuardUntil = 0;
    state.lyricSeekTargetIndex = -1;
    state.progress.lastUnitId = unitId;
    Storage.saveProgress(state.progress);

    const unit = getUnitById(unitId);
    const mod = MODULES.find((m) => m.id === unit.module);

    // 动态更新文档标题 (WCAG 2.4.2)
    document.title = `${lessonLabel(unit)} ${unit.titleEn} | ${BOOK.name} · 精听学习工坊`;

    // 确保对应模块展开
    state.collapsedModules.delete(unit.module);

    // 释放上一个 Blob URL
    if (state.currentAudioBlobUrl) {
      URL.revokeObjectURL(state.currentAudioBlobUrl);
      state.currentAudioBlobUrl = null;
    }
    state.currentAudioUrl = null;
    state.currentAudioOrigin = null;
    state.currentLrcLines = null;
    state.currentLrcRaw = "";

    // 1. 尝试从 IndexedDB 或 manifest 加载音频
    try {
      const idbAudio = await Storage.idbGet(Storage.STORE_AUDIO, unitId);
      if (loadSeq !== loadUnitSeq) return;
      if (idbAudio && idbAudio.blob) {
        state.currentAudioBlobUrl = URL.createObjectURL(idbAudio.blob);
        state.currentAudioUrl = state.currentAudioBlobUrl;
        state.currentAudioOrigin = "idb";
      } else if (state.manifestAudio[unitId]) {
        state.currentAudioUrl = state.manifestAudio[unitId].url;
        state.currentAudioOrigin = "manifest";
      }
    } catch (e) {
      if (loadSeq !== loadUnitSeq) return;
      if (state.manifestAudio[unitId]) {
        state.currentAudioUrl = state.manifestAudio[unitId].url;
        state.currentAudioOrigin = "manifest";
      }
    }

    // 2. 尝试从 IndexedDB 或 manifest 加载 LRC
    try {
      const idbLrc = await Storage.idbGet(Storage.STORE_LRC, unitId);
      if (loadSeq !== loadUnitSeq) return;
      if (idbLrc && idbLrc.text) {
        state.currentLrcRaw = idbLrc.text;
        state.currentLrcLines = stripBoilerplateLines(Storage.parseLRC(idbLrc.text));
      } else if (state.manifestLrc[unitId]) {
        const resp = await fetch(state.manifestLrc[unitId].url);
        if (loadSeq !== loadUnitSeq) return;
        if (resp.ok) {
          const text = await resp.text();
          if (loadSeq !== loadUnitSeq) return;
          state.currentLrcRaw = text;
          state.currentLrcLines = stripBoilerplateLines(Storage.parseLRC(text));
        }
      }
    } catch (e) {}

    // 绑定 <audio>
    if (state.currentAudioUrl) {
      dom.audio.src = state.currentAudioUrl;
      dom.audio.playbackRate = Number(state.settings.speed) || 1;
      dom.audio.load();
      state.sourceMode = "official";
    } else {
      dom.audio.removeAttribute("src");
      dom.audio.load();
      state.sourceMode = "tts";
    }

    // 更新 Hero 区
    dom.heroLessonBadge.textContent = lessonLabel(unit);
    dom.heroModuleBadge.textContent = mod ? mod.title.split("·")[0].trim() : `模块 ${unit.module}`;
    if (dom.heroWatermark) {
      dom.heroWatermark.textContent = String(unit.odd).padStart(2, "0");
    }
    dom.lessonTitleEn.textContent = unit.titleEn;
    dom.lessonTitleCn.textContent = unit.titleCn;
    dom.heroEvenTag.textContent = `Lesson ${unit.even} 句型操练`;
    dom.heroEvenEn.textContent = unit.evenTitleEn;
    dom.heroEvenCn.textContent = unit.evenTitleCn;
    if (dom.heroCompanion) {
      dom.heroCompanion.hidden = (unit.odd === unit.even);
    }
    const curNote = GRAMMAR_NOTES[unit.id];
    const heroExamples = (curNote && curNote.examples && curNote.examples.length)
      ? curNote.examples.slice(0, 2)
      : (unit.patterns || []).slice(0, 2);
    const exampleLines = heroExamples.map((p) =>
      '<div class="grammar-example"><span lang="en">' + escapeHtml(p.en) + '</span>' +
      (p.cn ? '<span class="grammar-example-cn">' + escapeHtml(p.cn) + '</span>' : '') + '</div>'
    ).join("");
    dom.heroGrammar.innerHTML = exampleLines || escapeHtml(curNote ? curNote.headline : unit.grammar);
    if (dom.heroCoreSummary) {
      dom.heroCoreSummary.textContent = curNote
        ? `${stripRichMarkers(curNote.headline)} · ${stripRichMarkers(curNote.mnemonic)}`
        : (unit.grammar || "") + (unit.grammarDetail ? " · " + unit.grammarDetail : "");
    }
    if (dom.openCurrentStageReviewBtn && mod) {
      const stageShort = mod.title.split("·")[0].trim();
      dom.openCurrentStageReviewBtn.textContent = `${stageShort}总复习`;
      dom.openCurrentStageReviewBtn.title = `打开${mod.title} (${mod.range}) 单元总复习`;
    }
    dom.modalCurrentLessonLabel.textContent = shortLessonLabel(unit);

    const unitIdx = LESSONS.findIndex((u) => u.id === unitId);
    const prevUnit = unitIdx > 0 ? LESSONS[unitIdx - 1] : null;
    const nextUnit = unitIdx >= 0 && unitIdx < LESSONS.length - 1 ? LESSONS[unitIdx + 1] : null;
    if (dom.prevLessonBtn) dom.prevLessonBtn.disabled = !prevUnit;
    if (dom.nextLessonBtn) dom.nextLessonBtn.disabled = !nextUnit;
    if (dom.prevLessonLabel) dom.prevLessonLabel.textContent = prevUnit ? `${shortLessonLabel(prevUnit)} ${prevUnit.titleCn || prevUnit.titleEn}` : "已是第一课";
    if (dom.nextLessonLabel) dom.nextLessonLabel.textContent = nextUnit ? `${shortLessonLabel(nextUnit)} ${nextUnit.titleCn || nextUnit.titleEn}` : "已是最后一课";

    updateLessonStatusUI();
    updateSourceModeUI();
    renderSentenceList();
    renderDictation();
    renderTranslation();
    renderCulture();
    renderWords();
    renderGrammarAndVocab();
    renderGrammarNotes();
    renderOriginalText();
    renderNotesAndCustomLrc();
    renderSidebar();
    updateGlobalStats();
    refreshCinemaEntry(unit);
    updateBiliCourseBtn(unit);

    if (autoFocusHeading) {
      dom.lessonTitleEn.focus();
    }
    // 切换或打开课文时保持主内容区在顶部，确保标题、状态按钮与 B站视频入口完整可见
    const mainScroller = document.getElementById("main-content");
    if (mainScroller) mainScroller.scrollTop = 0;
    const activeNav = dom.lessonTree && dom.lessonTree.querySelector('[aria-current="page"]');
    if (activeNav && typeof activeNav.scrollIntoView === "function") {
      activeNav.scrollIntoView({ block: "nearest" });
    }
    announce(`已切换到第 ${unit.odd} 课 ${unit.titleEn}`);
  }

  /* ------------------------------------------------------------------------
     B 站配套课程入口：按课号跳到该课的第一个分 P（一课多节时取最前面一节）
     第二册分上下两个合集，按课号自动选择对应 BV。
     ------------------------------------------------------------------------ */
  function resolveBiliCourse(bookCfg, lessonNo) {
    if (!bookCfg) return null;
    if (bookCfg.courses) {
      for (const course of bookCfg.courses) {
        if (course.pages && course.pages[lessonNo]) {
          return { course: course, page: course.pages[lessonNo] };
        }
      }
      return null;
    }
    if (bookCfg.pages && bookCfg.pages[lessonNo]) {
      return { course: bookCfg, page: bookCfg.pages[lessonNo] };
    }
    return null;
  }

  function updateBiliCourseBtn(unit) {
    const btn = dom.biliCourseBtn;
    if (!btn) return;
    const bookCfg = (window.NCE_BILIBILI || {})[BOOK.key];
    const resolved = resolveBiliCourse(bookCfg, unit.odd);
    if (!resolved) {
      btn.hidden = true;
      btn.removeAttribute("href");
      btn.removeAttribute("title");
      return;
    }
    const course = resolved.course;
    const page = resolved.page;
    const rawPart = (course.parts && course.parts[unit.odd]) || "";
    // 按钮文案按要求把含「单词」的分 P 标签显示为「语法」；合并分 P 中重复的标签只保留一次
    const partTokens = rawPart
      .replace(/^L?\d{3}(?:\s*[+ ]\s*\d{3})?\s*/, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const seenParts = new Set();
    const displayParts = [];
    for (const token of partTokens) {
      const label = token.includes("单词") ? "语法" : token;
      if (!seenParts.has(label)) {
        seenParts.add(label);
        displayParts.push(label);
      }
    }
    const partLabel = displayParts.join(" ") || "合辑";
    const sep = course.url.indexOf("?") === -1 ? "?" : "&";
    btn.href = course.url + sep + "p=" + page;
    btn.hidden = false;
    if (dom.biliCourseBtnMeta) {
      dom.biliCourseBtnMeta.textContent = "Lesson " + unit.odd + " · " + partLabel;
    }
    btn.setAttribute("aria-label", "在 B 站观看第 " + unit.odd + " 课视频（" + partLabel + "），新标签页打开");
    btn.title = (course.title || bookCfg.title || "B 站配套课程") + " · 第 " + unit.odd + " 课";
  }

  function updateLessonStatusUI() {
    const prog = getUnitProgress(state.currentUnitId);
    const map = {
      none: "未开始",
      learning: "学习中",
      mastered: "已掌握 ✓"
    };
    dom.lessonStatusDot.dataset.state = prog.status;
    dom.lessonStatusLabel.textContent = map[prog.status] || "未开始";
    dom.lessonStatusBtn.classList.toggle("is-mastered-pop", prog.status === "mastered");
    if (dom.lessonFooterStatusBtn) {
      dom.lessonFooterStatusBtn.textContent = prog.status === "mastered" ? "已掌握 ✓" : "标记已掌握";
      dom.lessonFooterStatusBtn.setAttribute("aria-pressed", String(prog.status === "mastered"));
    }
    dom.heroListenCount.textContent = String(prog.listens || 0);
  }

  function updateSourceModeUI() {
    const hasAudio = Boolean(state.currentAudioUrl);
    const hasLrc = Boolean(state.currentLrcLines && state.currentLrcLines.length > 0);

    dom.sourceOfficialBtn.setAttribute("aria-pressed", String(state.sourceMode === "official"));
    dom.sourceTtsBtn.setAttribute("aria-pressed", String(state.sourceMode === "tts"));

    dom.officialStatusTag.textContent = hasAudio ? (hasLrc ? "音频+LRC" : "已载入") : "未导入";
    dom.officialStatusTag.classList.toggle("has-audio", hasAudio);

    // 英/美口音切换已移入设置弹窗，保持正常可点击状态
    if (dom.ttsAccentGroup) dom.ttsAccentGroup.style.opacity = "1";
    dom.abLoopBtn.hidden = !(state.sourceMode === "official" && hasAudio);

    if (hasAudio && state.sourceMode === "official") {
      if (state.currentAudioOrigin === "idb") {
        dom.heroAudioSourceBadge.textContent = hasLrc ? "用户导入 MP3 + 同步字幕" : "用户导入 MP3 音频";
      } else if (state.manifestSourceType === "practice-neural-tts") {
        dom.heroAudioSourceBadge.textContent = hasLrc ? "配套英音 MP3 + LRC（测试演练）" : "配套英音 MP3（测试演练）";
      } else {
        dom.heroAudioSourceBadge.textContent = hasLrc ? "课文音频 + 同步字幕" : "课文音频";
      }
      dom.heroAudioSourceBadge.classList.add("is-official");
    } else {
      dom.heroAudioSourceBadge.textContent = "浏览器实时语音朗读";
      dom.heroAudioSourceBadge.classList.remove("is-official");
    }

    // 提示横幅控制
    dom.noOfficialCallout.hidden = !(state.sourceMode === "official" && !hasAudio);
    dom.audioNoLrcNote.hidden = !(state.sourceMode === "official" && hasAudio && !hasLrc);

    if (hasLrc) {
      dom.scriptSourceCaption.textContent = isTimedLrcActive()
        ? "已启用 LRC 同步字幕 · 点击任意一句单句点读"
        : "已载入自定义双语字幕 · 点击任意一句朗读";
    } else {
      dom.scriptSourceCaption.textContent = "配套核心语法精听句型 · 点击任意一句单句点读 · Space 播放/暂停";
    }

    // 初始化进度条读数
    if (state.sourceMode === "tts") {
      const lines = getActiveScriptLines();
      dom.scrubber.min = 0;
      dom.scrubber.max = Math.max(lines.length, 1);
      dom.scrubber.step = 1;
      dom.scrubber.value = Math.max(state.activeLineIndex + 1, 0);
      dom.timeCurrent.textContent = `${Math.max(state.activeLineIndex + 1, 0)}/${lines.length}`;
      dom.timeTotal.textContent = "句";
    } else {
      dom.scrubber.min = 0;
      dom.scrubber.max = Number.isFinite(dom.audio.duration) ? dom.audio.duration : 100;
      dom.scrubber.step = 0.1;
      dom.scrubber.value = dom.audio.currentTime || 0;
      dom.timeCurrent.textContent = formatTime(dom.audio.currentTime || 0);
      dom.timeTotal.textContent = Number.isFinite(dom.audio.duration) ? formatTime(dom.audio.duration) : "00:00";
    }
    syncRangeFallbackProgress(dom.scrubber);
  }

  /* ------------------------------------------------------------------------
     精听字幕列表渲染
     ------------------------------------------------------------------------ */
  function renderLyricStage() {
    if (!dom.lyricLines) return;
    const lines = getActiveScriptLines();
    if (!lines.length) {
      dom.lyricLines.innerHTML = '<div class="lyric-empty">暂无课文</div>';
      return;
    }
    // 复用同一个台词节点：重渲染不再重建 DOM，也就不会重新触发入场动画
    let el = dom.lyricLines.querySelector(".lyric-line");
    if (!el) {
      el = document.createElement("div");
      el.className = "lyric-line is-active";
      el.addEventListener("click", () => playFromLine(Math.max(0, state.activeLineIndex), false));
      dom.lyricLines.replaceChildren(el);
    }
    highlightLyricLine(Math.max(0, state.activeLineIndex));
  }

  // 台词切换直接替换文本内容，不做任何位移/透明度/重播动画，避免播放时模块闪烁
  function highlightLyricLine(index) {
    if (!dom.lyricLines) return;
    const lines = getActiveScriptLines();
    const el = dom.lyricLines.querySelector(".lyric-line");
    if (!el || !lines.length) return;
    let i = Math.max(0, Math.min(index, lines.length - 1));
    // 跳过 LRC 里的 "Lesson N" 编号行，台词框直接显示课文内容
    while (i < lines.length && /^Lesson\s+\d+$/i.test((lines[i].en || "").trim())) i++;
    if (i >= lines.length) i = Math.max(0, Math.min(index, lines.length - 1));
    const nextText = lines[i].en || "";
    if (el.textContent !== nextText) el.textContent = nextText;
  }

  // 每次打开/切换课文后，把主内容区定位到「LIVE STUDIO STAGE 台词区底部贴齐视口底部」，
  // 让标题、剧场封面、播放器和完整台词区尽量同屏呈现（顶部状态按钮不参与定位）
  function lyricStageScrollTarget() {
    const stage = document.getElementById("lyric-stage");
    const scroller = document.getElementById("main-content");
    if (!stage || !scroller) return null;
    const scRect = scroller.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    let target = scroller.scrollTop + (stageRect.bottom - scRect.bottom);
    // 若只差几像素就会裁掉课文标题，优先保证标题完整露出（台词区底部仍贴近视口底部）
    const title = document.getElementById("lesson-title-en");
    if (title) {
      const titleOffset = title.getBoundingClientRect().top - scRect.top + scroller.scrollTop;
      const keepTitle = titleOffset - 4;
      if (target > keepTitle && target - keepTitle <= 16) target = keepTitle;
    }
    return Math.max(0, Math.min(maxScroll, target));
  }

  function scrollToLyricStage() {
    const scroller = document.getElementById("main-content");
    const target = lyricStageScrollTarget();
    if (!scroller || target === null) return;
    scroller.scrollTop = target;
  }

  function scheduleScrollToLyricStage() {
    // 冷启动时样式/字体/封面可能稍晚生效导致布局高度变化：
    // 在短时间内多次对齐（并等待 load 与 fonts.ready），用户一旦手动滚动/触摸/点击就立即停止
    const scroller = document.getElementById("main-content");
    if (!scroller) return;
    let cancelled = false;
    let timer = 0;
    const cancel = () => {
      cancelled = true;
      clearTimeout(timer);
    };
    ["wheel", "touchstart", "pointerdown"].forEach((ev) => {
      scroller.addEventListener(ev, cancel, { passive: true, once: true });
    });
    const offsets = [0, 60, 140, 280, 480, 760, 1100];
    const run = (index) => {
      if (cancelled) return;
      scrollToLyricStage();
      if (index + 1 < offsets.length) {
        timer = setTimeout(() => run(index + 1), offsets[index + 1] - offsets[index]);
      }
    };
    requestAnimationFrame(() => run(0));
    const realign = () => {
      if (!cancelled) scrollToLyricStage();
    };
    if (document.readyState !== "complete") {
      window.addEventListener("load", realign, { once: true });
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(realign).catch(() => {});
    }
  }

  function renderSentenceList() {
    const lines = getActiveScriptLines();
    renderLyricStage();
    dom.sentenceList.dataset.view = state.settings.viewMode || "bilingual";
    dom.sentenceList.innerHTML = "";

    const fragment = document.createDocumentFragment();
    lines.forEach((line, idx) => {
      const li = document.createElement("li");
      li.className = "sentence-item";
      li.dataset.index = String(idx);
      if (idx === state.activeLineIndex) li.classList.add("is-active");

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "line-play-btn";
      playBtn.setAttribute("aria-label", `播放第 ${idx + 1} 句`);
      playBtn.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        playFromLine(idx, false);
      });

      const body = document.createElement("div");
      body.className = "line-body";
      const metaParts = [];
      if (line.speaker) metaParts.push(`<span class="line-speaker">${escapeHtml(line.speaker)}</span>`);
      if (line.time !== null) metaParts.push(`<span class="line-time">${formatTime(line.time)}</span>`);
      const metaHtml = metaParts.length ? `<div class="line-meta">${metaParts.join("")}</div>` : "";

      body.innerHTML = `
        ${metaHtml}
        <p class="line-en" lang="en">${escapeHtml(line.en)}</p>
        ${line.cn ? `<p class="line-cn">${escapeHtml(line.cn)}</p>` : ""}
      `;

      body.addEventListener("click", () => {
        if (state.settings.viewMode === "blind" && !li.classList.contains("is-revealed")) {
          li.classList.add("is-revealed");
        }
        playFromLine(idx, false);
      });

      li.appendChild(playBtn);
      li.appendChild(body);
      fragment.appendChild(li);
    });

    dom.sentenceList.appendChild(fragment);
  }

  function highlightActiveLine(index) {
    state.activeLineIndex = index;
    highlightLyricLine(index);
    const items = dom.sentenceList.querySelectorAll(".sentence-item");
    items.forEach((el, idx) => {
      el.classList.toggle("is-active", idx === index);
    });
    if (dom.originalTextList) {
      dom.originalTextList.querySelectorAll(".orig-sent").forEach((el) => {
        el.classList.toggle("is-active", Number(el.dataset.index) === index);
      });
    }
    if (state.sourceMode === "tts") {
      const lines = getActiveScriptLines();
      dom.scrubber.value = Math.max(index + 1, 0);
      dom.timeCurrent.textContent = `${Math.max(index + 1, 0)}/${lines.length}`;
      syncRangeFallbackProgress(dom.scrubber);
    }
  }

  /* ------------------------------------------------------------------------
     影子跟读倒计时控制器
     ------------------------------------------------------------------------ */
  function clearShadowPause() {
    if (state.shadowTimerId) {
      clearTimeout(state.shadowTimerId);
      state.shadowTimerId = null;
    }
    if (state.shadowRafId) {
      cancelAnimationFrame(state.shadowRafId);
      state.shadowRafId = null;
    }
    dom.shadowingBar.hidden = true;
  }

  function runShadowPause(durationMs, onDone) {
    clearShadowPause();
    const clampedMs = Math.max(1500, Math.min(durationMs, 9000));
    state.shadowDurationMs = clampedMs;
    state.shadowEndTs = performance.now() + clampedMs;
    dom.shadowingBar.hidden = false;

    function tick() {
      const remain = Math.max(0, state.shadowEndTs - performance.now());
      const ratio = remain / state.shadowDurationMs;
      dom.shadowingFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
      dom.shadowingSec.textContent = `${(remain / 1000).toFixed(1)}s`;
      if (remain > 0 && state.isPlaying) {
        state.shadowRafId = requestAnimationFrame(tick);
      }
    }
    tick();

    state.shadowTimerId = setTimeout(() => {
      clearShadowPause();
      if (state.isPlaying) onDone();
    }, clampedMs);
  }

  /* ------------------------------------------------------------------------
     双引擎音频播放系统：Engine 1 (<audio>) + Engine 2 (Web Speech API)
     ------------------------------------------------------------------------ */
  function updatePlayButtonUI() {
    const loading = state.isAudioLoading;
    dom.playPauseBtn.classList.toggle("is-playing", state.isPlaying);
    dom.playPauseBtn.classList.toggle("is-loading", loading);
    dom.playPauseBtn.setAttribute("aria-busy", String(loading));
    dom.playPauseBtn.setAttribute("aria-label", loading ? "音频加载中" : (state.isPlaying ? "暂停播放" : "开始播放"));
    document.body.classList.toggle("is-audio-playing", state.isPlaying);
    if (dom.audioLoading) dom.audioLoading.hidden = !loading;
  }

  let audioLoadingDelayId = null;
  function clearAudioLoadingDelay() {
    if (audioLoadingDelayId) {
      clearTimeout(audioLoadingDelayId);
      audioLoadingDelayId = null;
    }
  }

  // 统一切换音频加载态：按钮转圈 + 可见提示文字。sourceMode 为 tts 时不显示（语音合成无缓冲）
  function setAudioLoading(on, text = "音频加载中…") {
    const next = Boolean(on) && state.sourceMode === "official";
    if (!next) clearAudioLoadingDelay();
    if (state.isAudioLoading === next && !text) return;
    state.isAudioLoading = next;
    if (dom.audioLoading) dom.audioLoading.classList.remove("is-notice");
    if (dom.audioLoadingText) dom.audioLoadingText.textContent = text;
    updatePlayButtonUI();
  }

  // 可见的短时提示（失败/无音频等），复用加载提示条，2.6 秒后自动收起
  let audioNoticeTimerId = null;
  function showAudioNotice(text) {
    announce(text);
    clearAudioLoadingDelay();
    if (!dom.audioLoading) return;
    state.isAudioLoading = false;
    updatePlayButtonUI();
    dom.audioLoading.classList.add("is-notice");
    if (dom.audioLoadingText) dom.audioLoadingText.textContent = text;
    dom.audioLoading.hidden = false;
    clearTimeout(audioNoticeTimerId);
    audioNoticeTimerId = setTimeout(() => {
      dom.audioLoading.classList.remove("is-notice");
      dom.audioLoading.hidden = true;
    }, 2600);
  }

  // 统一播放官方音频：点击后立即进入加载态给视觉反馈，play() 成功/失败后再收起
  function playOfficial({ onError = null, silent = false, quiet = false } = {}) {
    stopWordAudio();
    dom.audio.playbackRate = Number(state.settings.speed) || 1;
    state.isPlaying = true;
    // 离线音频通常瞬间起播：延迟 220ms 才显示加载条，避免快速起播时闪一下；
    // 加载条本身悬浮在卡片内（position:absolute），不会把播放器/台词区顶得上下跳动
    clearAudioLoadingDelay();
    if (!quiet) {
      audioLoadingDelayId = setTimeout(() => {
        audioLoadingDelayId = null;
        // play() 已把 paused 置为 false，加载中需看 readyState 是否仍不足以起播
        if (state.isPlaying && state.sourceMode === "official" && dom.audio.readyState < 3) {
          setAudioLoading(true, "音频加载中…");
        }
      }, 220);
    }

    // 兜底：极端情况下 play() 既不 resolve 也不 reject，避免永久转圈
    clearTimeout(state.audioLoadingGuardId);
    state.audioLoadingGuardId = setTimeout(() => {
      if (state.isAudioLoading && state.isPlaying) {
        setAudioLoading(false);
        showAudioNotice("音频加载较慢，请稍后重试或检查网络");
      }
    }, 12000);

    let p;
    try {
      p = dom.audio.play();
    } catch (err) {
      p = null;
    }
    if (p && typeof p.then === "function") {
      p.then(() => {
        clearTimeout(state.audioLoadingGuardId);
        setAudioLoading(false);
        state.isPlaying = !dom.audio.paused;
        updatePlayButtonUI();
      }).catch((err) => {
        clearTimeout(state.audioLoadingGuardId);
        // 主动 pause/切课导致的中断不算播放失败
        if (err && err.name === "AbortError") {
          setAudioLoading(false);
          updatePlayButtonUI();
          return;
        }
        setAudioLoading(false);
        state.isPlaying = false;
        updatePlayButtonUI();
        if (onError) onError();
        else if (!silent) showAudioNotice("音频播放失败，请检查文件格式或网络");
      });
    }
  }

  function updateAutoChainUI() {
    if (!dom.autoChainBtn) return;
    dom.autoChainBtn.setAttribute("aria-pressed", String(state.autoChain));
    const doneCount = Math.min(state.autoChainPlays, 5);
    if (state.autoChain) {
      const pips = Array.from({ length: 5 }, (_, i) =>
        `<span class="chain-pip${i < doneCount ? " is-done" : ""}"></span>`
      ).join("");
      dom.autoChainBtn.innerHTML = `<span>连播 ${doneCount}/5</span><span class="chain-pips" aria-hidden="true">${pips}</span>`;
    } else {
      dom.autoChainBtn.textContent = "连播 ×5";
    }
  }

  function playOfficialFromStart() {
    dom.audio.currentTime = 0;
    highlightActiveLine(0);
    playOfficial();
  }

  function goToNextLessonForChain() {
    const idx = LESSONS.findIndex((u) => u.id === state.currentUnitId);
    const next = LESSONS[idx + 1];
    const target = next || LESSONS[0];
    if (!next) announce("已到最后一课，自动回到第一课继续连播");
    loadUnit(target.id).then(() => {
      if (!state.autoChain || state.currentUnitId !== target.id) return;
      if (state.sourceMode === "official" && state.currentAudioUrl) playOfficialFromStart();
      else playTtsSequence(0, false);
    });
  }

  function restartCurrentLesson() {
    if (state.sourceMode === "official" && state.currentAudioUrl) playOfficialFromStart();
    else playTtsSequence(0, false);

    // 兜底：若浏览器阻止了 ended 事件后的自动 play，稍后重试一次
    setTimeout(() => {
      if (!state.autoChain || state.isPlaying) return;
      if (state.sourceMode === "official") {
        if (!dom.audio.ended) return;
        dom.audio.currentTime = 0;
        playOfficial({ silent: true });
      } else if ("speechSynthesis" in window && !window.speechSynthesis.speaking) {
        playTtsSequence(0, false);
      }
    }, 900);
  }

  function handlePlaybackCompleted() {
    recordCompletedListen();
    if (!state.autoChain) return;
    state.autoChainPlays += 1;
    updateAutoChainUI();
    if (state.autoChainPlays < 5) {
      restartCurrentLesson();
    } else {
      state.autoChainPlays = 0;
      updateAutoChainUI();
      announce("本课已播放 5 遍，自动进入下一课");
      goToNextLessonForChain();
    }
  }

  function recordCompletedListen() {
    const prog = getUnitProgress(state.currentUnitId);
    prog.listens = (prog.listens || 0) + 1;
    if (prog.status === "none") prog.status = "learning";
    Storage.saveProgress(state.progress);
    updateLessonStatusUI();
    renderSidebar();
    updateGlobalStats();
    if (window.NCEBoost && typeof window.NCEBoost.recordListenCompleted === "function") {
      window.NCEBoost.recordListenCompleted(BOOK.key, state.currentUnitId);
    }
  }

  function stopAllPlayback() {
    stopWordAudio();
    stopCultureSpeak();
    state.ttsSessionToken++;
    state.ttsPlayingSingleLine = false;
    clearShadowPause();

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (!dom.audio.paused) {
      dom.audio.pause();
    }
    state.isPlaying = false;
    setAudioLoading(false);
    updatePlayButtonUI();
  }

  function togglePlayPause() {
    if (state.sourceMode === "official") {
      if (!state.currentAudioUrl) {
        showAudioNotice("本课暂无离线音频，请切换到浏览器朗读");
        return;
      }
      if (state.isPlaying) {
        clearShadowPause();
        setAudioLoading(false);
        dom.audio.pause();
        state.isPlaying = false;
        updatePlayButtonUI();
      } else {
        playOfficial();
      }
      return;
    }

    // TTS 模式
    if (state.isPlaying) {
      stopAllPlayback();
    } else {
      const startIdx = state.activeLineIndex >= 0 ? state.activeLineIndex : 0;
      playTtsSequence(startIdx, false);
    }
  }

  function playFromLine(idx, singleOnly = false) {
    const lines = getActiveScriptLines();
    if (idx < 0 || idx >= lines.length) return;

    clearShadowPause();
    lastShadowTriggeredLine = -1;

    if (state.sourceMode === "official" && state.currentAudioUrl && isTimedLrcActive() && lines[idx].time !== null) {
      // seek 后 400ms 内不让 timeupdate 把高亮抢回去，否则会看到两句来回闪
      state.lyricSeekGuardUntil = performance.now() + 400;
      state.lyricSeekTargetIndex = idx;
      dom.audio.currentTime = lines[idx].time;
      highlightActiveLine(idx, { animate: false });
      state.ttsPlayingSingleLine = singleOnly;
      playOfficial({ silent: true, quiet: true });
      return;
    }

    // 若官方模式无时间轴或当前是 TTS 模式，则使用语音合成单句/连续朗读
    if (state.sourceMode === "official" && state.currentAudioUrl && !isTimedLrcActive() && !singleOnly) {
      // 无 LRC 时，点击句子用语音合成读该句
      speakTextOnce(lines[idx].en);
      highlightActiveLine(idx, { animate: false });
      return;
    }

    playTtsSequence(idx, singleOnly, { animateFirst: false });
  }

  function pickPreferredVoice(accent) {
    const voices = state.ttsVoices.length
      ? state.ttsVoices
      : ("speechSynthesis" in window ? window.speechSynthesis.getVoices() : []);
    if (!voices.length) return null;

    const target = accent.toLowerCase();
    const exact = voices.filter((v) => v.lang.toLowerCase().replace("_", "-") === target);
    const preferredOrder = (list) =>
      list.find((v) => /natural|neural|google|libby|sonia|aria|jenny|samantha|daniel/i.test(v.name)) || list[0];

    if (exact.length) return preferredOrder(exact);
    const langPrefix = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
    return langPrefix.length ? preferredOrder(langPrefix) : null;
  }

  function speakTextOnce(text) {
    if (!("speechSynthesis" in window)) {
      announce("当前浏览器不支持语音合成，请导入本地 MP3 音频播放");
      return;
    }
    stopWordAudio();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voice = pickPreferredVoice(state.settings.accent || "en-GB");
    if (voice) u.voice = voice;
    u.lang = state.settings.accent || "en-GB";
    u.rate = Number(state.settings.speed) || 1;
    window.speechSynthesis.speak(u);
  }

  function playTtsSequence(startIdx, singleOnly = false, { animateFirst = true } = {}) {
    if (!("speechSynthesis" in window)) {
      announce("当前浏览器不支持语音合成");
      return;
    }

    stopAllPlayback();
    const lines = getActiveScriptLines();
    if (!lines.length) return;

    const token = ++state.ttsSessionToken;
    state.isPlaying = true;
    state.ttsPlayingSingleLine = singleOnly;
    updatePlayButtonUI();

    function speakIndex(idx) {
      if (token !== state.ttsSessionToken || !state.isPlaying) return;
      if (idx >= lines.length) {
        state.isPlaying = false;
        updatePlayButtonUI();
        if (!singleOnly) handlePlaybackCompleted();
        return;
      }

      highlightActiveLine(idx, { animate: animateFirst || idx !== startIdx });
      const line = lines[idx];
      const u = new SpeechSynthesisUtterance(line.en);
      const voice = pickPreferredVoice(state.settings.accent || "en-GB");
      if (voice) u.voice = voice;
      u.lang = state.settings.accent || "en-GB";
      u.rate = Number(state.settings.speed) || 1;

      const startedAt = performance.now();

      u.onend = () => {
        if (token !== state.ttsSessionToken || !state.isPlaying) return;
        const spokenMs = Math.max(1400, performance.now() - startedAt);

        if (singleOnly) {
          state.isPlaying = false;
          updatePlayButtonUI();
          return;
        }

        const nextAction = () => {
          if (token !== state.ttsSessionToken || !state.isPlaying) return;
          speakIndex(idx + 1);
        };

        if (state.shadowMode) {
          const gapMs = spokenMs * (Number(state.settings.shadowGapRatio) || 1.2);
          runShadowPause(gapMs, nextAction);
        } else {
          state.shadowTimerId = setTimeout(nextAction, 350);
        }
      };

      u.onerror = () => {
        if (token !== state.ttsSessionToken) return;
        state.isPlaying = false;
        updatePlayButtonUI();
      };

      window.speechSynthesis.speak(u);
    }

    speakIndex(startIdx);
  }

  /* ------------------------------------------------------------------------
     Native <audio> 事件监听（进度同步、LRC 字幕高亮、A-B 复读、影子跟读）
     ------------------------------------------------------------------------ */
  let lastShadowTriggeredLine = -1;

  dom.audio.addEventListener("loadedmetadata", () => {
    if (state.sourceMode === "official") {
      dom.scrubber.max = dom.audio.duration || 100;
      dom.timeTotal.textContent = formatTime(dom.audio.duration);
    }
  });

  // 缓冲/停滞时显示加载动画，真正开始播放后收起（手机端网络音频尤其需要）
  dom.audio.addEventListener("waiting", () => {
    if (state.sourceMode !== "official" || !state.isPlaying) return;
    // 点击台词重听会产生 seek 后的 waiting/playing 抖动，这段窗口不显示加载条
    if (performance.now() < state.lyricSeekGuardUntil) return;
    setAudioLoading(true, "音频缓冲中…");
  });
  dom.audio.addEventListener("playing", () => {
    clearTimeout(state.audioLoadingGuardId);
    setAudioLoading(false);
    state.isPlaying = true;
    updatePlayButtonUI();
  });
  dom.audio.addEventListener("error", () => {
    if (state.sourceMode !== "official") return;
    setAudioLoading(false);
    state.isPlaying = false;
    updatePlayButtonUI();
    showAudioNotice("音频加载失败，请检查网络或重新导入音频");
  });

  dom.audio.addEventListener("ended", () => {
    clearShadowPause();
    lastShadowTriggeredLine = -1;
    const wasSingle = state.ttsPlayingSingleLine;
    state.ttsPlayingSingleLine = false;
    state.isPlaying = false;
    setAudioLoading(false);
    updatePlayButtonUI();
    if (wasSingle) return;
    handlePlaybackCompleted();
  });

  dom.audio.addEventListener("timeupdate", () => {
    if (state.sourceMode !== "official") return;
    const t = dom.audio.currentTime;
    const dur = dom.audio.duration || 0;

    dom.scrubber.value = t;
    dom.timeCurrent.textContent = formatTime(t);
    syncRangeFallbackProgress(dom.scrubber);

    // 1. A-B 区间复读检查
    if (state.abState === "looping" && state.abEnd !== null && t >= state.abEnd) {
      dom.audio.currentTime = state.abStart;
      return;
    }

    // 2. LRC 字幕同步 + 影子跟读停顿
    if (isTimedLrcActive()) {
      const lines = state.currentLrcLines;
      let matchedIdx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].time !== null && t >= lines[i].time - 0.08) {
          matchedIdx = i;
        }
      }

      const activeIdx = state.activeLineIndex;
      if (activeIdx >= 0 && lines[activeIdx]) {
        const curLine = lines[activeIdx];
        const endT = curLine.endTime !== null ? curLine.endTime : dur;

        // 听写单句试听自动停止
        if (state.ttsPlayingSingleLine && endT && t >= endT - 0.06) {
          dom.audio.pause();
          state.isPlaying = false;
          state.ttsPlayingSingleLine = false;
          updatePlayButtonUI();
          return;
        }

        // 影子跟读模式：到达本句结尾时暂停留白
        if (state.shadowMode && !dom.audio.paused && endT && t >= endT - 0.08 && lastShadowTriggeredLine !== activeIdx) {
          lastShadowTriggeredLine = activeIdx;
          const lineDurMs = Math.max(1200, (endT - curLine.time) * 1000 / (dom.audio.playbackRate || 1));
          const gapMs = lineDurMs * (Number(state.settings.shadowGapRatio) || 1.2);
          dom.audio.pause();
          runShadowPause(gapMs, () => {
            if (state.isPlaying) {
              dom.audio.play().catch(() => {});
            }
          });
          return;
        }
      }

      // 单句点读/点击台词舞台后，seek 前后可能各来一次 timeupdate；
      // 这段窗口内以用户点击的目标句为准，避免高亮在两句之间来回切换。
      if (performance.now() < state.lyricSeekGuardUntil && state.lyricSeekTargetIndex >= 0) {
        matchedIdx = state.lyricSeekTargetIndex;
      }
      if (matchedIdx !== state.activeLineIndex) {
        lastShadowTriggeredLine = -1;
        highlightActiveLine(matchedIdx);
      }
    }
  });

  /* ------------------------------------------------------------------------
     A-B 复读控制
     ------------------------------------------------------------------------ */
  function resetABLoop() {
    state.abState = "idle";
    state.abStart = null;
    state.abEnd = null;
    dom.abLoopBtn.setAttribute("aria-pressed", "false");
    dom.abLoopBtn.textContent = "A-B 复读";
    dom.abRangeFill.style.display = "none";
  }

  function cycleABLoop() {
    if (state.sourceMode !== "official" || !state.currentAudioUrl) return;
    const dur = dom.audio.duration || 0;
    const cur = dom.audio.currentTime || 0;

    if (state.abState === "idle") {
      state.abState = "a-set";
      state.abStart = cur;
      dom.abLoopBtn.setAttribute("aria-pressed", "true");
      dom.abLoopBtn.textContent = `设 B 点 (A:${formatTime(cur)})`;
      announce(`已设定 A 点 ${formatTime(cur)}，请再次点击设定 B 点`);
    } else if (state.abState === "a-set") {
      if (cur <= state.abStart + 0.3) {
        announce("B 点需要晚于 A 点");
        return;
      }
      state.abState = "looping";
      state.abEnd = cur;
      dom.abLoopBtn.textContent = `A-B ${formatTime(state.abStart)}–${formatTime(state.abEnd)}`;
      if (dur > 0) {
        const leftPct = (state.abStart / dur) * 100;
        const widthPct = ((state.abEnd - state.abStart) / dur) * 100;
        dom.abRangeFill.style.left = `${leftPct}%`;
        dom.abRangeFill.style.width = `${widthPct}%`;
        dom.abRangeFill.style.display = "block";
      }
      dom.audio.currentTime = state.abStart;
      if (dom.audio.paused) togglePlayPause();
      announce(`开始 A-B 区间复读`);
    } else {
      resetABLoop();
      announce("已关闭 A-B 复读");
    }
  }

  const SHADOW_MIN = 0;
  const SHADOW_MAX = 2.5;

  function formatShadowGap(val) {
    return val > 0 ? `${Number(val).toFixed(1)}×` : "关";
  }

  // 把影子跟读开关 + 停顿倍率同步到播放条滑块、数值标签与设置面板
  function syncShadowControl() {
    const on = !!state.shadowMode;
    const raw = Number(state.settings.shadowGapRatio);
    const ratio = Number.isFinite(raw) ? Math.min(SHADOW_MAX, Math.max(0.8, raw)) : 1.2;
    const shown = on ? ratio : 0;

    if (dom.shadowModeRange) {
      dom.shadowModeRange.value = String(shown);
      const pct = ((shown - SHADOW_MIN) / (SHADOW_MAX - SHADOW_MIN)) * 100;
      dom.shadowModeRange.style.setProperty("--speed-progress", `${pct}%`);
    }
    if (dom.shadowModeValue) dom.shadowModeValue.textContent = formatShadowGap(on ? ratio : 0);
    if (dom.quickShadowBtn) {
      dom.quickShadowBtn.setAttribute("aria-pressed", String(on));
      dom.quickShadowBtn.textContent = on ? `影子 ${ratio.toFixed(1)}×` : "影子跟读";
    }
  }

  function setShadowMode(val) {
    state.shadowMode = !!val;
    if (!state.shadowMode) clearShadowPause();
    syncShadowControl();
  }

  /* ------------------------------------------------------------------------
     听写挖空训练引擎
     ------------------------------------------------------------------------ */
  const STOP_WORDS = new Set([
    "this", "that", "these", "those", "with", "from", "have", "they", "them",
    "their", "there", "here", "what", "when", "where", "which", "your", "will",
    "been", "were", "very", "just", "some", "into", "about", "would", "could",
    "should", "more", "than", "then", "also", "only", "much", "many"
  ]);

  let lastFocusedDictationIdx = -1;

  function syncDictationDifficultyUI() {
    const level = state.settings.dictationLevel || "standard";
    for (const b of dom.dictationDifficultyBtns) {
      b.setAttribute("aria-pressed", String(b.dataset.dictationLevel === level));
    }
  }

  function updateDictationBestPill() {
    if (!dom.dictationBestPill) return;
    const best = window.NCEBoost && window.NCEBoost.getBestScores
      ? window.NCEBoost.getBestScores(BOOK.key, state.currentUnitId).dictation
      : null;
    if (best === null) {
      dom.dictationBestPill.hidden = true;
    } else {
      dom.dictationBestPill.textContent = `历史最佳 ${best}%`;
      dom.dictationBestPill.hidden = false;
    }
  }

  function hintDictationBlank() {
    if (!state.dictationItems.length) return;
    let target = state.dictationItems[lastFocusedDictationIdx];
    if (!target || target.input.value.trim().toLowerCase() === target.answer.toLowerCase()) {
      target = state.dictationItems.find((it) => it.input.value.trim().toLowerCase() !== it.answer.toLowerCase());
    }
    if (!target) return;
    const cur = target.input.value.trim();
    const nextLen = cur.length < target.answer.length && target.answer.toLowerCase().startsWith(cur.toLowerCase())
      ? cur.length + 1
      : 1;
    target.input.value = target.answer.slice(0, nextLen);
    target.input.classList.remove("is-correct", "is-wrong");
    target.corrSpan.hidden = true;
    target.input.focus();
    announce(`已提示前 ${nextLen} 个字母`);
  }

  function retryWrongDictationBlanks() {
    let first = null;
    for (const item of state.dictationItems) {
      const ok = item.input.value.trim().toLowerCase() === item.answer.toLowerCase();
      if (!ok) {
        item.input.value = "";
        item.input.classList.remove("is-correct", "is-wrong");
        item.corrSpan.hidden = true;
        if (!first) first = item.input;
      }
    }
    if (dom.dictationRetryWrongBtn) dom.dictationRetryWrongBtn.hidden = true;
    if (dom.dictationScoreBanner) dom.dictationScoreBanner.hidden = true;
    if (first) first.focus();
    announce("已清空错题空格，请重新听写");
  }

  function renderDictation() {
    const lines = getActiveScriptLines();
    dom.dictationList.innerHTML = "";
    dom.dictationScoreBanner.hidden = true;
    if (dom.dictationRetryWrongBtn) dom.dictationRetryWrongBtn.hidden = true;
    state.dictationItems = [];
    lastFocusedDictationIdx = -1;
    dictationRevealed = false;
    setDictationRevealLabel(false);
    syncDictationDifficultyUI();
    updateDictationBestPill();
    const level = state.settings.dictationLevel || "standard";

    const fragment = document.createDocumentFragment();

    lines.forEach((line, lineIdx) => {
      // 跳过 "Lesson N" 课次标题行：它不是课文内容，混进听写里很累赘
      // 注意保留原始 lineIdx，播放按钮依赖它对应 LRC 音频时间轴
      if (/^Lesson\s+\d+$/i.test((line.en || "").trim())) return;
      const li = document.createElement("li");
      li.className = "dictation-row";

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "line-play-btn";
      playBtn.setAttribute("aria-label", `听第 ${lineIdx + 1} 句`);
      playBtn.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
      playBtn.addEventListener("click", () => {
        if (state.sourceMode === "official" && state.currentAudioUrl && isTimedLrcActive() && line.time !== null) {
          playFromLine(lineIdx, true);
        } else {
          speakTextOnce(line.en);
        }
      });

      const content = document.createElement("div");
      const textWrap = document.createElement("div");
      textWrap.className = "dictation-text";
      textWrap.lang = "en";

      // 拆词并智能挑选 1–2 个关键词挖空
      const tokens = line.en.split(/(\s+)/);
      const candidateIndices = [];
      tokens.forEach((tok, ti) => {
        const clean = tok.replace(/^[^A-Za-z']+|[^A-Za-z']+$/g, "");
        if (clean.length >= 4 && !STOP_WORDS.has(clean.toLowerCase()) && !clean.includes("'")) {
          candidateIndices.push(ti);
        }
      });

      const blankSet = new Set();
      const maxPerLine = level === "easy" ? 1 : (level === "hard" ? 3 : 2);
      const targetBlanks = Math.min(maxPerLine, candidateIndices.length >= 6 ? 3 : (candidateIndices.length >= 3 ? 2 : (candidateIndices.length >= 1 ? 1 : 0)));
      const pool = [...candidateIndices];
      for (let b = 0; b < targetBlanks && pool.length > 0; b++) {
        const pick = Math.floor(Math.random() * pool.length);
        blankSet.add(pool.splice(pick, 1)[0]);
      }

      tokens.forEach((tok, ti) => {
        if (!blankSet.has(ti)) {
          textWrap.appendChild(document.createTextNode(tok));
          return;
        }
        const m = tok.match(/^([^A-Za-z']*)([A-Za-z']+)([^A-Za-z']*)$/);
        if (!m) {
          textWrap.appendChild(document.createTextNode(tok));
          return;
        }
        const [, pre, word, post] = m;
        if (pre) textWrap.appendChild(document.createTextNode(pre));

        const input = document.createElement("input");
        input.type = "text";
        input.className = "cloze-input";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.style.width = `${Math.max(word.length + 2, 6)}ch`;
        input.setAttribute("aria-label", `第 ${lineIdx + 1} 句填空`);

        const corrSpan = document.createElement("span");
        corrSpan.className = "cloze-correction";
        corrSpan.hidden = true;

        const itemIndex = state.dictationItems.length;
        state.dictationItems.push({ input, answer: word, corrSpan, lineIdx, line });
        const selfItem = state.dictationItems[itemIndex];

        input.addEventListener("focus", () => {
          lastFocusedDictationIdx = itemIndex;
        });

        input.addEventListener("input", () => {
          // 用户一旦手动改动，就退出“显示答案”状态；同时把其他空还原为显示前的值，
          // 避免按钮已回到“显示答案”但其余空仍保留正确答案、直接批改就能拿高分
          if (dictationRevealed) {
            dictationRevealed = false;
            setDictationRevealLabel(false);
            for (const it of state.dictationItems) {
              const snap = it.beforeReveal;
              if (it !== selfItem && snap) {
                it.input.value = snap.value;
                it.input.classList.toggle("is-correct", snap.correct);
                it.input.classList.toggle("is-wrong", snap.wrong);
                it.corrSpan.textContent = snap.corrText;
                it.corrSpan.hidden = snap.corrHidden;
              }
              it.beforeReveal = null;
            }
          }
          input.classList.remove("is-correct", "is-wrong");
          corrSpan.hidden = true;
        });

        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const next = state.dictationItems[itemIndex + 1];
            if (next) next.input.focus();
            else checkDictationAnswers();
          } else if (e.altKey && e.key.toLowerCase() === "r") {
            e.preventDefault();
            if (state.sourceMode === "official" && state.currentAudioUrl && isTimedLrcActive() && line.time !== null) {
              playFromLine(lineIdx, true);
            } else {
              speakTextOnce(line.en);
            }
          } else if (e.altKey && e.key.toLowerCase() === "h") {
            e.preventDefault();
            lastFocusedDictationIdx = itemIndex;
            hintDictationBlank();
          }
        });

        textWrap.appendChild(input);
        textWrap.appendChild(corrSpan);
        if (post) textWrap.appendChild(document.createTextNode(post));
      });

      content.appendChild(textWrap);
      if (line.cn) {
        const cnP = document.createElement("p");
        cnP.className = "dictation-cn";
        cnP.textContent = line.cn;
        content.appendChild(cnP);
      }

      li.appendChild(playBtn);
      li.appendChild(content);
      fragment.appendChild(li);
    });

    dom.dictationList.appendChild(fragment);
  }

  function checkDictationAnswers() {
    if (!state.dictationItems.length) return;
    // 批改会重新判定对错，先退出“显示答案”状态，避免快照与批改结果冲突
    if (dictationRevealed) {
      dictationRevealed = false;
      setDictationRevealLabel(false);
      for (const it of state.dictationItems) it.beforeReveal = null;
    }
    const filledCount = state.dictationItems.filter((it) => it.input.value.trim().length > 0).length;
    if (!filledCount) {
      dom.dictationScoreBanner.textContent = "请先听句并填入单词，再点击「批改答案」";
      dom.dictationScoreBanner.classList.add("is-empty");
      dom.dictationScoreBanner.hidden = false;
      announce(dom.dictationScoreBanner.textContent);
      return;
    }
    dom.dictationScoreBanner.classList.remove("is-empty");
    let correct = 0;
    for (const item of state.dictationItems) {
      const val = item.input.value.trim().toLowerCase();
      const ans = item.answer.toLowerCase();
      if (val === ans) {
        correct++;
        item.input.classList.add("is-correct");
        item.input.classList.remove("is-wrong");
        item.corrSpan.hidden = true;
      } else {
        item.input.classList.add("is-wrong");
        item.input.classList.remove("is-correct");
        item.corrSpan.textContent = `(${item.answer})`;
        item.corrSpan.hidden = false;
      }
    }
    const total = state.dictationItems.length;
    const pct = Math.round((correct / total) * 100);
    dom.dictationScoreBanner.textContent = correct === total
      ? `🎉 听写满分！${correct} / ${total}（100%）`
      : `听写成绩：${correct} / ${total}（正确率 ${pct}%）`;
    dom.dictationScoreBanner.hidden = false;
    if (dom.dictationRetryWrongBtn) dom.dictationRetryWrongBtn.hidden = (correct === total);
    if (window.NCEBoost && typeof window.NCEBoost.recordDictationScore === "function") {
      window.NCEBoost.recordDictationScore(BOOK.key, state.currentUnitId, pct, correct, total);
      updateDictationBestPill();
    }
    announce(dom.dictationScoreBanner.textContent);
  }

  // 听写“显示答案”切换状态：显示前保存用户原输入与批改痕迹，再点一次完整还原。
  let dictationRevealed = false;

  function setDictationRevealLabel(revealed) {
    if (!dom.dictationRevealBtn) return;
    dom.dictationRevealBtn.textContent = revealed ? "隐藏答案" : "显示答案";
    dom.dictationRevealBtn.setAttribute("aria-pressed", revealed ? "true" : "false");
  }

  function revealDictationAnswers() {
    const revealing = !dictationRevealed;
    if (revealing) {
      // 进入显示：逐项快照当前值/类名/纠错提示，再填入正确答案
      for (const item of state.dictationItems) {
        item.beforeReveal = {
          value: item.input.value,
          correct: item.input.classList.contains("is-correct"),
          wrong: item.input.classList.contains("is-wrong"),
          corrText: item.corrSpan.textContent,
          corrHidden: item.corrSpan.hidden
        };
        item.input.value = item.answer;
        item.input.classList.remove("is-wrong");
        item.input.classList.add("is-correct");
        item.corrSpan.hidden = true;
      }
    } else {
      // 退出显示：还原到点“显示答案”之前的状态
      for (const item of state.dictationItems) {
        const snap = item.beforeReveal;
        if (!snap) continue;
        item.input.value = snap.value;
        item.input.classList.toggle("is-correct", snap.correct);
        item.input.classList.toggle("is-wrong", snap.wrong);
        item.corrSpan.textContent = snap.corrText;
        item.corrSpan.hidden = snap.corrHidden;
        item.beforeReveal = null;
      }
    }
    dictationRevealed = revealing;
    setDictationRevealLabel(revealing);
  }

  /* ------------------------------------------------------------------------
     中英笔译训练引擎（全文翻译模式）
     - 上方连续展示中文全文，下方一个连续英文输入框，整篇对照着翻译
     - 批改时按词序列对齐逐句判定，可反复修改重新提交
     - “显示答案”是开关：再点一次完整还原用户译文与批改结果
     ------------------------------------------------------------------------ */
  // 显示答案切换状态：显示前快照草稿与批改结果，再点一次完整还原
  let translationRevealed = false;
  let translationRevealSnapshot = null;

  function setTranslationRevealLabel(revealed) {
    if (!dom.translationRevealBtn) return;
    dom.translationRevealBtn.textContent = revealed ? "隐藏答案" : "显示答案";
    dom.translationRevealBtn.setAttribute("aria-pressed", revealed ? "true" : "false");
  }

  function exitTranslationReveal() {
    if (!translationRevealed) return;
    translationRevealed = false;
    const snap = translationRevealSnapshot;
    translationRevealSnapshot = null;
    setTranslationRevealLabel(false);
    if (!snap) return;
    dom.translationInput.value = snap.value;
    dom.translationInput.readOnly = false;
    renderTranslationResult(snap.results || []);
    if (dom.translationScoreBanner) {
      dom.translationScoreBanner.textContent = snap.bannerText;
      dom.translationScoreBanner.hidden = snap.bannerHidden;
      dom.translationScoreBanner.classList.toggle("is-empty", snap.bannerEmpty);
    }
    autoSizeTranslation();
    updateTranslationProgress();
  }

  function handleTranslationInput() {
    // 任何改写都会使上次批改失效；显示答案期间的输入同样退出预览模式。
    if (translationRevealed) {
      translationRevealed = false;
      translationRevealSnapshot = null;
      setTranslationRevealLabel(false);
      dom.translationInput.readOnly = false;
    }
    state.translationResults = [];
    dom.translationList.innerHTML = "";
    if (dom.translationScoreBanner) dom.translationScoreBanner.hidden = true;
    updateTranslationProgress();
    saveTranslationDrafts();
    autoSizeTranslation();
  }

  function translationBookKey() {
    return (Book && Book.getBook ? Book.getBook().key : "NCE1").toLowerCase();
  }

  function translationStorageKey() {
    return translationBookKey() + "-translation-" + state.currentUnitId;
  }

  function translationErrorsKey() {
    return translationBookKey() + "-translation-errors-" + state.currentUnitId;
  }

  function loadTranslationDrafts() {
    try {
      let raw = localStorage.getItem(translationStorageKey());
      // 兼容旧版未按册隔离的草稿键（仅第一册迁移，避免第二、三册串读第一册内容）
      if (raw === null && translationBookKey() === "nce1") {
        raw = localStorage.getItem("nce-translation-" + state.currentUnitId);
      }
      return typeof raw === "string" ? raw : "";
    } catch (e) { return ""; }
  }

  function saveTranslationDrafts() {
    try {
      localStorage.setItem(translationStorageKey(), dom.translationInput.value);
    } catch (e) { /* ignore */ }
  }

  // —— 翻译错误持久化：按册 + 按课存，最多保留 5 版 ——
  function loadTranslationErrors() {
    try {
      let raw = localStorage.getItem(translationErrorsKey());
      if (raw === null && translationBookKey() === "nce1") {
        raw = localStorage.getItem("nce-translation-errors-" + state.currentUnitId);
      }
      const arr = raw ? JSON.parse(raw) : null;
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function saveTranslationErrors(list) {
    try {
      // 只保留最近 5 版
      localStorage.setItem(translationErrorsKey(), JSON.stringify(list.slice(0, 5)));
    } catch (e) { /* ignore */ }
  }

  function updateTranslationProgress() {
    if (!dom.translationProgress) return;
    const total = state.translationItems.length;
    const raw = dom.translationInput ? dom.translationInput.value.trim() : "";
    const hasText = raw.length > 0;
    const wordCount = hasText ? raw.split(/\s+/).filter(Boolean).length : 0;
    dom.translationProgress.textContent = hasText ? `已写 ${wordCount} 词 · 共 ${total} 句` : `共 ${total} 句`;
    dom.translationProgress.classList.toggle("is-done", hasText);
    dom.translationProgress.setAttribute("aria-label", `共 ${total} 句`);
  }

  function updateTranslationBestPill() {
    if (!dom.translationBestPill) return;
    const best = (typeof window !== "undefined" && window.NCEBoost && window.NCEBoost.getBestScores)
      ? window.NCEBoost.getBestScores(translationBookKey().toUpperCase(), state.currentUnitId).translation
      : null;
    if (best === null) {
      dom.translationBestPill.hidden = true;
    } else {
      dom.translationBestPill.textContent = `最佳 ${best}%`;
      dom.translationBestPill.hidden = false;
    }
  }

  function normalizeTranslation(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/[^a-z0-9' ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // 把文本切成小写词序列，并保留每个词在原文中的位置（用于回取用户写的那一句）
  function translationTokenSpans(text) {
    const src = String(text || "").replace(/’/g, "'");
    const spans = [];
    const re = /[A-Za-z0-9]+(?:'[A-Za-z]+)*/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      spans.push({ tok: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length });
    }
    return spans;
  }

  // 在用户词序列中从 from 起向后找 ref 词序列；limit 限制回看范围，避免把远处重复短语误当本句
  function findTranslationRun(user, ref, from, limit) {
    const last = Math.min(user.length - ref.length, from + limit);
    for (let p = from; p <= last; p++) {
      let hit = true;
      for (let k = 0; k < ref.length; k++) {
        if (user[p + k] !== ref[k]) { hit = false; break; }
      }
      if (hit) return p;
    }
    return -1;
  }

  // 逐句判定：按顺序在用户译文里找每句的参考词序列。
  // 用户怎么断句、有没有 Mr./Dr. 缩写点都不影响结果；一句译错或漏写只影响这一句，
  // 不会再像旧的“按标点切分 + 按序号比对”那样让后面整篇跟着错位。
  function gradeTranslation(text, items) {
    const userTokens = translationTokenSpans(text);
    const userWords = userTokens.map((t) => t.tok);
    const refRuns = items.map((item) => translationTokenSpans(item.answer).map((t) => t.tok));

    const results = new Array(items.length);
    const firstUser = new Array(items.length).fill(-1);
    const lastUser = new Array(items.length).fill(-1);
    let cursor = 0;

    items.forEach((item, i) => {
      const ref = refRuns[i];
      let ok = false;
      if (ref.length) {
        const limit = Math.max(ref.length * 2 + 20, 60);
        const p = findTranslationRun(userWords, ref, cursor, limit);
        if (p >= 0) {
          // 先标记精确命中；相邻命中之间的多余词在下方归给前一句，
          // 不能因为上一句有误就把下一句也判错。
          ok = true;
          firstUser[i] = p;
          lastUser[i] = p + ref.length - 1;
          cursor = p + ref.length;
        }
      }
      results[i] = { ok, answer: item.answer };
    });

    // 向右找下一个命中的句子；未命中的部分用相邻边界定位，不用标点切分。
    const nextStart = new Array(items.length).fill(userWords.length);
    let next = userWords.length;
    for (let i = items.length - 1; i >= 0; i--) {
      nextStart[i] = next;
      if (firstUser[i] >= 0) next = firstUser[i];
    }

    // 先确认每句归属，再统计正确数与错误记录。不可在累计分数后才追溯修改前一句。
    let prevEnd = -1;
    let lastMatched = -1;
    const spans = [];
    items.forEach((item, i) => {
      const ownFirst = firstUser[i];
      const ownLast = lastUser[i];
      let start = ownFirst >= 0 ? ownFirst : prevEnd + 1;
      const end = ownLast >= 0 ? ownLast : nextStart[i] - 1;
      if (ownFirst >= 0) {
        const extra = ownFirst - (prevEnd + 1);
        // 多余词不仅影响分数，也必须纳入对应句的错误记录。
        if (extra > 0 && i === 0) {
          results[i].ok = false;
          start = 0;
        } else if (extra > 0 && i === lastMatched + 1 && lastMatched >= 0) {
          results[lastMatched].ok = false;
          spans[lastMatched].end = ownFirst - 1;
        }
        lastMatched = i;
      }
      const hasText = userWords.length > 0 && start >= 0 && end >= start && start < userWords.length;
      if (ownLast >= 0) prevEnd = ownLast;
      else if (hasText) prevEnd = end;
      spans.push({ start, end, hasText });
    });
    // 最后一个命中句之后多写的词也属于该句；既扣分又记录完整输入。
    if (lastMatched === items.length - 1 && prevEnd < userWords.length - 1) {
      results[lastMatched].ok = false;
      spans[lastMatched].end = userWords.length - 1;
    }

    const errors = [];
    let correct = 0;
    let attempted = 0;
    items.forEach((item, i) => {
      const { start, end, hasText } = spans[i];
      results[i].unattempted = !hasText && !results[i].ok;
      if (hasText) attempted++;
      if (results[i].ok) correct++;
      else if (hasText) {
        const snippet = String(text || "").slice(userTokens[start].start, userTokens[end].end).trim();
        if (snippet) errors.push({
          cn: item.cn,
          user: snippet,
          answer: item.answer,
          type: classifyTranslationError(snippet, item.answer)
        });
      }
    });
    return { results, errors, correct, attempted, total: items.length };
  }

  // 错误分类：单词高度重叠但整体不对 → 语法错误；否则 → 用词/翻译错误
  function classifyTranslationError(user, answer) {
    const uw = new Set(normalizeTranslation(user).split(" ").filter(Boolean));
    const aw = new Set(normalizeTranslation(answer).split(" ").filter(Boolean));
    if (!uw.size || !aw.size) return "wording";
    let overlap = 0;
    for (const w of uw) if (aw.has(w)) overlap++;
    const ratio = overlap / Math.max(aw.size, uw.size);
    return ratio >= 0.5 ? "grammar" : "wording";
  }

  // 记录一次批改中的错误（仅当存在错误时写入，最多保留 5 版）
  function recordTranslationErrors(errors, draft) {
    if (!errors || !errors.length) return;
    const list = loadTranslationErrors();
    // 同一份草稿重复点击“批改”不算新的一次错误；改写后仍可重新记入。
    if (list[0] && list[0].draft === draft) return;
    list.unshift({
      ts: Date.now(),
      total: state.translationItems.length,
      wrong: errors.length,
      draft,
      errors: errors.slice(0, 40)
    });
    saveTranslationErrors(list);
    renderTranslationHistory();
  }

  function renderTranslationHistory() {
    if (!dom.translationHistory) return;
    const list = loadTranslationErrors();

    // —— 按句子聚合：统计每句错误次数，保留最近一次的错误详情 ——
    const statMap = new Map();
    list.forEach((ver) => {
      (ver.errors || []).forEach((e) => {
        const key = String(e.cn || "").trim();
        if (!key) return;
        const rec = statMap.get(key) || { cn: key, count: 0, user: e.user, answer: e.answer, type: e.type };
        rec.count += 1;
        // 保留最近一次（list 本身按时间倒序，先遇到的即最新）的用户译文与类型
        if (!rec.seen) {
          rec.user = e.user;
          rec.answer = e.answer;
          rec.type = e.type;
          rec.seen = true;
        }
        statMap.set(key, rec);
      });
    });

    // —— 按错误次数倒序 ——
    const stats = Array.from(statMap.values()).sort((a, b) => b.count - a.count);

    if (dom.translationHistoryCount) {
      dom.translationHistoryCount.textContent = `共 ${stats.length} 句易错`;
    }

    // —— 分页：每页 5 句 ——
    const PER_PAGE = 5;
    const totalPages = Math.max(1, Math.ceil(stats.length / PER_PAGE));
    if (state.translationHistoryPage >= totalPages) state.translationHistoryPage = totalPages - 1;
    const start = state.translationHistoryPage * PER_PAGE;
    const pageStats = stats.slice(start, start + PER_PAGE);

    const frag = document.createDocumentFragment();
    pageStats.forEach((s) => {
      const li = document.createElement("div");
      li.className = "translation-history-item";

      const head = document.createElement("div");
      head.className = "translation-history-item-head";
      head.innerHTML =
        `<span class="translation-history-cn">${escapeHtml(s.cn)}</span>` +
        `<span class="translation-history-wrong">错 ${s.count} 次</span>`;

      const body = document.createElement("div");
      body.className = "translation-history-errors";
      const isGrammar = s.type === "grammar";
      body.innerHTML =
        `<span class="the-badge ${isGrammar ? "is-grammar" : "is-wording"}">${isGrammar ? "语法" : "用词"}</span>` +
        `<span class="the-user" lang="en">${escapeHtml(s.user)}</span>` +
        `<span class="the-arrow">→</span>` +
        `<span class="the-ref" lang="en">${escapeHtml(s.answer)}</span>`;

      li.appendChild(head);
      li.appendChild(body);
      frag.appendChild(li);
    });
    dom.translationHistoryList.innerHTML = "";
    dom.translationHistoryList.appendChild(frag);

    renderTranslationHistoryPager(totalPages);
    // 默认收起，不随渲染自动展开
    syncTranslationHistoryToggle();
  }

  function renderTranslationHistoryPager(totalPages) {
    if (!dom.translationHistoryPager) return;
    if (totalPages <= 1) {
      dom.translationHistoryPager.innerHTML = "";
      dom.translationHistoryPager.hidden = true;
      return;
    }
    dom.translationHistoryPager.hidden = false;
    const cur = state.translationHistoryPage;
    const frag = document.createDocumentFragment();

    const prev = document.createElement("button");
    prev.type = "button";
    prev.className = "history-page-btn";
    prev.textContent = "上一页";
    prev.disabled = cur <= 0;
    prev.addEventListener("click", () => {
      if (state.translationHistoryPage > 0) {
        state.translationHistoryPage -= 1;
        renderTranslationHistory();
      }
    });
    frag.appendChild(prev);

    const info = document.createElement("span");
    info.className = "history-page-info";
    info.textContent = `${cur + 1} / ${totalPages}`;
    frag.appendChild(info);

    const next = document.createElement("button");
    next.type = "button";
    next.className = "history-page-btn";
    next.textContent = "下一页";
    next.disabled = cur >= totalPages - 1;
    next.addEventListener("click", () => {
      if (state.translationHistoryPage < totalPages - 1) {
        state.translationHistoryPage += 1;
        renderTranslationHistory();
      }
    });
    frag.appendChild(next);

    dom.translationHistoryPager.innerHTML = "";
    dom.translationHistoryPager.appendChild(frag);
  }

  function syncTranslationHistoryToggle() {
    const open = state.translationHistoryOpen === true;
    const has = loadTranslationErrors().length > 0;
    if (dom.translationHistory) dom.translationHistory.hidden = !(open && has);
    if (dom.translationHistoryToggle) {
      dom.translationHistoryToggle.setAttribute("aria-pressed", String(open));
      dom.translationHistoryToggle.setAttribute("aria-expanded", String(open && has));
      dom.translationHistoryToggle.classList.toggle("is-active", open);
    }
  }

  function toggleTranslationHistory() {
    state.translationHistoryOpen = !state.translationHistoryOpen;
    syncTranslationHistoryToggle();
  }

  function renderTranslation() {
    if (!dom.translationSource || !dom.translationInput || !dom.translationList) return;
    const unit = getUnitById(state.currentUnitId);
    const titleEn = String((unit && unit.titleEn) || "").trim().toLowerCase();
    const titleCn = String((unit && unit.titleCn) || "").trim();
    const allLines = getActiveScriptLines();
    const lines = allLines.filter((l, i) => {
      if (!l || !l.cn || !String(l.cn).trim()) return false;
      const en = String(l.en || "").trim();
      if (/^Lesson\s+\d+$/i.test(en)) return false;
      // 课文标题不参与笔译：标题紧跟 Lesson N，且中英都与课文标题一致。
      // 不能只按英文匹配，否则会误删正文首句（如正文 "Excuse me! | 请问！"
      // 与标题 "Excuse me! | 对不起！" 英文相同、中文不同）。
      if (titleEn && en.toLowerCase() === titleEn &&
          (String(l.cn).trim() === titleCn ||
           (i > 0 && /^Lesson\s+\d+$/i.test(String(allLines[i - 1].en || "").trim())))) {
        return false;
      }
      return true;
    });
    state.translationItems = [];
    state.translationHistoryOpen = false;
    state.translationHistoryPage = 0;
    translationRevealed = false;
    translationRevealSnapshot = null;
    state.translationResults = [];
    setTranslationRevealLabel(false);
    dom.translationInput.readOnly = false;
    dom.translationSource.innerHTML = "";
    dom.translationList.innerHTML = "";
    if (dom.translationScoreBanner) dom.translationScoreBanner.hidden = true;

    const sourceFragment = document.createDocumentFragment();

    lines.forEach((line, idx) => {
      const key = String(idx);

      // —— 中文全文：连续段落，句末带小序号便于逐句核对 ——
      const cnSeg = document.createElement("span");
      cnSeg.className = "translation-seg";
      cnSeg.dataset.idx = key;
      const cnText = document.createElement("span");
      cnText.className = "translation-seg-cn";
      cnText.textContent = String(line.cn).trim();
      const num = document.createElement("sup");
      num.className = "translation-seg-num";
      num.textContent = String(idx + 1);
      num.setAttribute("aria-hidden", "true");
      cnSeg.appendChild(cnText);
      cnSeg.appendChild(num);
      sourceFragment.appendChild(cnSeg);

      state.translationItems.push({ key, answer: String(line.en || "").trim(), cn: String(line.cn || "").trim() });
    });

    dom.translationSource.appendChild(sourceFragment);

    // 恢复草稿
    dom.translationInput.value = loadTranslationDrafts();
    autoSizeTranslation();
    updateTranslationProgress();
    updateTranslationBestPill();
    renderTranslationHistory();
  }

  function autoSizeTranslation() {
    if (!dom.translationInput) return;
    dom.translationInput.style.height = "auto";
    dom.translationInput.style.height = Math.max(120, dom.translationInput.scrollHeight) + "px";
  }

  function renderTranslationResult(results) {
    if (!dom.translationList) return;
    dom.translationList.innerHTML = "";
    const fragment = document.createDocumentFragment();
    results.forEach((r, i) => {
      const li = document.createElement("li");
      const revealed = r.revealed === true;
      li.className = "translation-row" + (revealed ? " is-revealed" : (r.ok ? " is-correct" : (r.unattempted ? " is-unattempted" : " is-wrong")));

      const num = document.createElement("span");
      num.className = "translation-num";
      num.textContent = String(i + 1);
      num.setAttribute("aria-hidden", "true");

      const body = document.createElement("div");
      body.className = "translation-body";

      const tag = document.createElement("span");
      tag.className = "fb-tag";
      tag.textContent = revealed ? "答案" : (r.ok ? "正确" : (r.unattempted ? "未作答" : "参考"));

      body.appendChild(tag);

      if (!r.ok && !r.unattempted) {
        const ans = document.createElement("span");
        ans.className = "fb-answer";
        ans.lang = "en";
        ans.textContent = r.answer;
        body.appendChild(ans);
      }

      li.appendChild(num);
      li.appendChild(body);
      fragment.appendChild(li);
    });
    dom.translationList.appendChild(fragment);
  }

  function checkTranslationAnswers() {
    if (!state.translationItems.length) return;
    // 显示答案状态下批改：先还原用户原译文，避免“看一眼答案就满分”
    if (translationRevealed) exitTranslationReveal();

    const grade = gradeTranslation(dom.translationInput.value, state.translationItems);
    state.translationResults = grade.results;
    // 空白输入时不透露全课参考答案；未写的句子只标记“未作答”。
    if (grade.attempted) renderTranslationResult(grade.results);
    else dom.translationList.innerHTML = "";
    if (grade.errors.length) recordTranslationErrors(grade.errors, dom.translationInput.value);

    const total = grade.total;
    if (dom.translationScoreBanner) {
      if (!grade.attempted) {
        dom.translationScoreBanner.textContent = "先翻译再批改";
        dom.translationScoreBanner.classList.add("is-empty");
      } else if (grade.attempted < total) {
        dom.translationScoreBanner.textContent = `正确 ${grade.correct} / ${total} · 按参考词序对齐 ${grade.attempted} 句，未对齐 ${total - grade.attempted} 句（含可能错译）`;
        dom.translationScoreBanner.classList.remove("is-empty");
      } else {
        const pct = Math.round((grade.correct / total) * 100);
        dom.translationScoreBanner.textContent = `正确 ${grade.correct} / ${total} · ${pct}%`;
        dom.translationScoreBanner.classList.remove("is-empty");
      }
      dom.translationScoreBanner.hidden = false;
      announce(dom.translationScoreBanner.textContent);
    }
    if (grade.attempted > 0 && typeof window !== "undefined" && window.NCEBoost && typeof window.NCEBoost.recordTranslationScore === "function") {
      const pct = Math.round((grade.correct / total) * 100);
      window.NCEBoost.recordTranslationScore(translationBookKey().toUpperCase(), state.currentUnitId, pct, grade.correct, total);
      updateTranslationBestPill();
    }
  }

  function revealTranslationAnswers() {
    if (translationRevealed) {
      // 再点一次：还原到显示前的用户译文与批改结果
      exitTranslationReveal();
      saveTranslationDrafts();
      announce("已隐藏参考答案");
      return;
    }
    if (!state.translationItems.length) return;

    // 快照用户草稿与当前批改结果，退出显示时原样还原
    translationRevealSnapshot = {
      value: dom.translationInput.value,
      results: state.translationResults.slice(),
      bannerText: dom.translationScoreBanner ? dom.translationScoreBanner.textContent : "",
      bannerHidden: dom.translationScoreBanner ? dom.translationScoreBanner.hidden : true,
      bannerEmpty: dom.translationScoreBanner ? dom.translationScoreBanner.classList.contains("is-empty") : false
    };

    // 每句自带句末标点（. ! ?）时不再额外追加，避免出现 “Excuse me!.” 这类重复标点
    const full = state.translationItems
      .map((it) => {
        const ans = String(it.answer || "").trim();
        if (!ans) return "";
        return /[.!?]$/.test(ans) ? ans : ans + ".";
      })
      .filter(Boolean)
      .join(" ");
    dom.translationInput.value = full;
    dom.translationInput.readOnly = true;  // 显示期间禁止改写，避免误触覆盖用户原译文
    translationRevealed = true;
    setTranslationRevealLabel(true);
    autoSizeTranslation();
    updateTranslationProgress();
    // 只做预览：标“答案”、不计分，也不写入草稿
    renderTranslationResult(state.translationItems.map((it) => ({ ok: false, answer: it.answer, revealed: true })));
    if (dom.translationScoreBanner) {
      dom.translationScoreBanner.textContent = `参考答案已显示 · 共 ${state.translationItems.length} 句，点「隐藏答案」返回你的译文`;
      dom.translationScoreBanner.classList.remove("is-empty");
      dom.translationScoreBanner.hidden = false;
    }
    announce("已显示参考答案，再点一次可隐藏");
  }

  function resetTranslation() {
    if (translationRevealed) {
      translationRevealed = false;
      translationRevealSnapshot = null;
      setTranslationRevealLabel(false);
    }
    dom.translationInput.readOnly = false;
    dom.translationInput.value = "";
    state.translationResults = [];
    autoSizeTranslation();
    dom.translationList.innerHTML = "";
    if (dom.translationScoreBanner) dom.translationScoreBanner.hidden = true;
    updateTranslationProgress();
    saveTranslationDrafts();
  }

  /* ------------------------------------------------------------------------
     课文新词（口语优先）：音标 + 英/美音单词音频 + 口语例句
     ------------------------------------------------------------------------ */
  const WORD_SPEAK_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
  const WORD_EXAMPLE_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
  let wordAudio = null;
  let wordAudioToken = 0;

  function wordAudioUrl(entry, accent) {
    const dir = (BOOK && BOOK.key ? BOOK.key : "NCE1").toLowerCase();
    const suffix = accent === "en-US" ? "a" : "e";
    return `audio-words/${dir}/${entry.a}_${suffix}.mp3`;
  }

  function getWordAudio() {
    if (!wordAudio) {
      wordAudio = new Audio();
      wordAudio.preload = "auto";
      wordAudio.addEventListener("ended", () => {
        if (!state.wordsPlayAll) {
          clearWordSpeaking();
          return;
        }
        playWord(state.wordsPlayingIndex + 1, { chain: true });
      });
      wordAudio.addEventListener("error", () => {
        handleWordAudioError(wordAudioToken);
      });
    }
    return wordAudio;
  }

  function handleWordAudioError(token) {
    if (token !== wordAudioToken) return;
    const entry = state.wordsItems[state.wordsPlayingIndex];
    if (state.wordsPlayAll) {
      state.wordsPlayAll = false;
      updateWordsPlayAllUI();
    }
    clearWordSpeaking();
    if (entry && entry.w) speakTextOnce(entry.w);
  }

  function clearWordSpeaking() {
    state.wordsPlayingIndex = -1;
    if (dom.wordsList) {
      dom.wordsList.querySelectorAll(".word-card.is-speaking").forEach((el) => el.classList.remove("is-speaking"));
    }
  }

  function setWordSpeaking(index) {
    state.wordsPlayingIndex = index;
    if (!dom.wordsList) return;
    dom.wordsList.querySelectorAll(".word-card").forEach((el) => {
      el.classList.toggle("is-speaking", Number(el.dataset.index) === index);
    });
  }

  function updateWordsPlayAllUI() {
    if (!dom.wordsPlayAllBtn) return;
    dom.wordsPlayAllBtn.setAttribute("aria-pressed", String(state.wordsPlayAll));
    dom.wordsPlayAllBtn.textContent = state.wordsPlayAll ? "停止连读" : "连读全部";
  }

  function stopWordAudio() {
    wordAudioToken++;
    if (state.wordsPlayAll) {
      state.wordsPlayAll = false;
      updateWordsPlayAllUI();
    }
    clearWordSpeaking();
    if (wordAudio) {
      try { wordAudio.pause(); } catch (e) {}
      try { wordAudio.currentTime = 0; } catch (e) {}
    }
  }

  // 点单词发音 / 连读时让课文播放器暂时停下，避免两路英文叠在一起
  function pauseLessonForWord() {
    if (!state.isPlaying) return;
    clearShadowPause();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (state.sourceMode === "official" && dom.audio && !dom.audio.paused) dom.audio.pause();
    state.isPlaying = false;
    setAudioLoading(false);
    updatePlayButtonUI();
  }

  function playWord(index, { chain = false } = {}) {
    const items = state.wordsItems;
    if (!items.length) return;
    if (index < 0 || index >= items.length) {
      stopWordAudio();
      return;
    }
    const entry = items[index];
    const accent = state.settings.accent === "en-US" ? "en-US" : "en-GB";
    const audio = getWordAudio();
    const token = ++wordAudioToken;
    if (!chain) pauseLessonForWord();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setWordSpeaking(index);
    audio.src = wordAudioUrl(entry, accent);
    audio.playbackRate = 1;
    let p;
    try { p = audio.play(); } catch (e) { p = null; }
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        if (token !== wordAudioToken) return;
        handleWordAudioError(token);
      });
    }
  }

  function togglePlayAllWords() {
    if (!state.wordsItems.length) return;
    if (state.wordsPlayAll) {
      stopWordAudio();
      return;
    }
    state.wordsPlayAll = true;
    updateWordsPlayAllUI();
    playWord(0, { chain: true });
  }

  function speakWordExample(entry) {
    if (!entry || !entry.ex) return;
    stopWordAudio();
    speakTextOnce(entry.ex);
  }

  function syncWordHideCnUI() {
    if (dom.wordsPanel) dom.wordsPanel.classList.toggle("is-hiding-cn", state.wordsHideCn);
    if (dom.wordsHideCnBtn) {
      dom.wordsHideCnBtn.setAttribute("aria-pressed", String(state.wordsHideCn));
      dom.wordsHideCnBtn.textContent = state.wordsHideCn ? "显示释义" : "遮住释义";
    }
  }

  function toggleWordsHideCn() {
    state.wordsHideCn = !state.wordsHideCn;
    syncWordHideCnUI();
    if (!state.wordsHideCn && dom.wordsList) {
      dom.wordsList.querySelectorAll(".word-card.is-cn-shown").forEach((el) => el.classList.remove("is-cn-shown"));
    }
    announce(state.wordsHideCn ? "已遮住中文释义，点击单词卡片可单独揭示" : "已显示中文释义");
  }

  function applyWordsFilter() {
    const mode = state.wordsFilter || "all";
    for (const btn of dom.wordsFilterBtns) {
      btn.setAttribute("aria-pressed", String(btn.dataset.wordsFilter === mode));
    }
    if (!dom.wordsList) return;
    dom.wordsList.querySelectorAll(".word-card").forEach((el) => {
      if (mode === "all") {
        el.hidden = false;
      } else if (mode === "starred") {
        el.hidden = el.dataset.starred !== "1";
      } else if (mode === "note") {
        el.hidden = el.dataset.hasNote !== "1";
      } else if (mode === "fix") {
        el.hidden = el.dataset.hasFix !== "1";
      }
    });
  }

  function renderWords() {
    if (!dom.wordsList) return;
    stopWordAudio();
    if (state.wordsRenderedUnit !== state.currentUnitId) {
      state.wordsRenderedUnit = state.currentUnitId;
      state.wordsFilter = "all";
    }
    const items = WORDS[state.currentUnitId] || [];
    state.wordsItems = items;
    dom.wordsList.innerHTML = "";
    syncWordHideCnUI();
    updateWordsPlayAllUI();
    if (!items.length) {
      if (dom.wordsDesc) dom.wordsDesc.textContent = "本课暂无新词数据。";
      if (dom.wordsStats) dom.wordsStats.innerHTML = "";
      if (dom.wordsFilters) dom.wordsFilters.hidden = true;
      dom.wordsList.innerHTML = '<li class="words-empty">本课暂无新词数据</li>';
      return;
    }
    const getNote = (w) => WORD_NOTES[String(w || "").trim().toLowerCase()];
    const exCount = items.filter((it) => it.ex).length;
    const oralCount = items.filter((it) => it.exSrc === "oral").length;
    const noteCount = items.filter((it) => getNote(it.w)).length;
    const fixCount = items.filter((it) => { const n = getNote(it.w); return n && n.fix; }).length;
    if (dom.wordsDesc) {
      const extras = [];
      if (noteCount) extras.push(`${noteCount} 个附地道口语解说`);
      if (fixCount) extras.push(`${fixCount} 个标出中式英语避坑`);
      dom.wordsDesc.textContent = `本课官方新词 ${items.length} 个，${exCount} 个带口语例句${extras.length ? `，${extras.join("，")}` : ""}；点喇叭听单词发音，点例句跟着读。`;
    }
    if (dom.wordsStats) {
      dom.wordsStats.innerHTML =
        `<span class="words-stat">本课新词 <strong>${items.length}</strong> 个</span>` +
        `<span class="words-stat">口语例句 <strong>${exCount}</strong> 句${oralCount ? `（常用词 ${oralCount}）` : ""}</span>` +
        (noteCount ? `<span class="words-stat">地道解说 <strong>${noteCount}</strong> 个</span>` : "") +
        (fixCount ? `<span class="words-stat">避坑中式 <strong>${fixCount}</strong> 个</span>` : "") +
        `<span class="words-stat">英音 / 美音可切换</span>`;
    }
    const isStarred = (w) => Boolean(window.NCEBoost && window.NCEBoost.isWordStarred && window.NCEBoost.isWordStarred(BOOK.key, w));
    const starredCount = items.filter((it) => isStarred(it.w)).length;
    if (dom.wordsFilters) {
      const counts = { all: items.length, starred: starredCount, note: noteCount, fix: fixCount };
      const labels = { all: "全部", starred: "已收藏", note: "地道解说", fix: "避坑中式" };
      dom.wordsFilters.hidden = items.length === 0;
      for (const btn of dom.wordsFilterBtns) {
        const key = btn.dataset.wordsFilter;
        const n = counts[key] || 0;
        btn.textContent = `${labels[key] || key} (${n})`;
        btn.disabled = key !== "all" && n === 0;
      }
      if (state.wordsFilter !== "all" && (counts[state.wordsFilter] || 0) === 0) {
        state.wordsFilter = "all";
      }
    }
    const frag = document.createDocumentFragment();
    items.forEach((entry, idx) => {
      const li = document.createElement("li");
      li.className = "word-card";
      li.dataset.index = String(idx);
      const badge = entry.exSrc === "oral" ? "口语例句" : "课文原句";
      const note = getNote(entry.w);
      const starred = isStarred(entry.w);
      li.dataset.hasNote = note ? "1" : "0";
      li.dataset.hasFix = note && note.fix ? "1" : "0";
      li.dataset.starred = starred ? "1" : "0";
      let noteHtml = "";
      if (note) {
        const noteParts = [];
        if (note.sp) noteParts.push(`<div class="word-note word-note-sp"><span class="word-note-tag">地道口语</span><p>${escapeHtml(note.sp)}</p></div>`);
        if (note.fix) noteParts.push(`<div class="word-note word-note-fix"><span class="word-note-tag">避坑中式</span><p>${escapeHtml(note.fix)}</p></div>`);
        if (note.tip) noteParts.push(`<div class="word-note word-note-tip"><span class="word-note-tag">口语注意</span><p>${escapeHtml(note.tip)}</p></div>`);
        if (noteParts.length) noteHtml = `<div class="word-notes">${noteParts.join("")}</div>`;
      }
      const exHtml = entry.ex
        ? `<div class="word-example">` +
            `<div class="word-example-head">` +
              `<span class="word-example-badge${entry.exSrc === "oral" ? " is-oral" : ""}">${badge}</span>` +
              `<button type="button" class="word-example-play" aria-label="朗读例句：${escapeHtml(entry.ex)}" title="朗读例句">${WORD_EXAMPLE_ICON}</button>` +
            `</div>` +
            `<p class="word-example-en" lang="en">${escapeHtml(entry.ex)}</p>` +
            (entry.exCn ? `<p class="word-example-cn">${escapeHtml(entry.exCn)}</p>` : "") +
          `</div>`
        : "";
      li.innerHTML =
        `<div class="word-top">` +
          `<div class="word-lead">` +
            `<span class="word-text" lang="en">${escapeHtml(entry.w)}</span>` +
            `<span class="word-ipa" lang="en">${escapeHtml(entry.ipa || "")}</span>` +
            (entry.pos ? `<span class="word-pos">${escapeHtml(entry.pos)}</span>` : "") +
          `</div>` +
          `<div class="word-card-actions">` +
            `<button type="button" class="word-star-btn${starred ? " is-starred" : ""}" aria-pressed="${starred}" aria-label="${starred ? "取消收藏" : "收藏生词"} ${escapeHtml(entry.w)}" title="${starred ? "从生词本移除" : "加入生词本"}">${starred ? "★" : "☆"}</button>` +
            `<button type="button" class="word-play-btn" aria-label="朗读单词 ${escapeHtml(entry.w)}" title="听单词发音">${WORD_SPEAK_ICON}</button>` +
          `</div>` +
        `</div>` +
        `<div class="word-cn">${escapeHtml(entry.cn || "")}</div>` +
        exHtml +
        noteHtml;
      li.querySelector(".word-star-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        if (!window.NCEBoost || !window.NCEBoost.toggleStarWord) return;
        const nowStarred = window.NCEBoost.toggleStarWord(BOOK.key, entry, state.currentUnitId);
        li.dataset.starred = nowStarred ? "1" : "0";
        const sb = e.currentTarget;
        sb.classList.toggle("is-starred", nowStarred);
        sb.setAttribute("aria-pressed", String(nowStarred));
        sb.textContent = nowStarred ? "★" : "☆";
        sb.title = nowStarred ? "从生词本移除" : "加入生词本";
        const nextCount = dom.wordsList ? dom.wordsList.querySelectorAll('.word-card[data-starred="1"]').length : 0;
        const starredFilterBtn = dom.wordsFilterBtns.find((b) => b.dataset.wordsFilter === "starred");
        if (starredFilterBtn) {
          starredFilterBtn.textContent = `已收藏 (${nextCount})`;
          starredFilterBtn.disabled = nextCount === 0;
          if (state.wordsFilter === "starred" && nextCount === 0) {
            state.wordsFilter = "all";
          }
        }
        applyWordsFilter();
        announce(nowStarred ? `已将 ${entry.w} 加入生词本` : `已将 ${entry.w} 移出生词本`);
      });
      li.querySelector(".word-play-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        playWord(idx, { chain: false });
      });
      const exBtn = li.querySelector(".word-example-play");
      if (exBtn) {
        exBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          speakWordExample(entry);
        });
      }
      li.addEventListener("click", () => {
        if (state.wordsHideCn) li.classList.toggle("is-cn-shown");
      });
      frag.appendChild(li);
    });
    dom.wordsList.appendChild(frag);
    applyWordsFilter();
  }

  function syncAccentButtons() {
    const cur = state.settings.accent === "en-US" ? "en-US" : "en-GB";
    for (const b of dom.accentBtns) b.setAttribute("aria-pressed", String(b.dataset.accent === cur));
    for (const b of dom.wordAccentBtns) b.setAttribute("aria-pressed", String(b.dataset.wordAccent === cur));
  }

  /* ------------------------------------------------------------------------
     文化故事（第二册 / 第三册）：默认纯英文，点击按钮在英文下方显示地道中文
     ------------------------------------------------------------------------ */
  function clearCultureSpeaking() {
    state.cultureSpeaking = false;
    if (dom.cultureSpeakBtn) {
      dom.cultureSpeakBtn.setAttribute("aria-pressed", "false");
      dom.cultureSpeakBtn.textContent = "朗读英文";
    }
    if (dom.cultureBody) {
      dom.cultureBody.querySelectorAll(".culture-para.is-speaking").forEach((el) => el.classList.remove("is-speaking"));
    }
  }

  // 文化故事真人音质音频：edge-tts 神经英音 MP3，路径 audio-culture/nce{2|3}/<lesson>-<para>.mp3
  let cultureAudio = null;
  let cultureGuardTimer = 0;
  function getCultureAudio() {
    if (!cultureAudio) {
      cultureAudio = new Audio();
      cultureAudio.preload = "auto";
    }
    return cultureAudio;
  }
  function cultureAudioUrl(bookKey, lesson, paraIdx) {
    const key = String(bookKey || (BOOK && BOOK.key) || "NCE1").toLowerCase();
    const rel = `audio-culture/${key}/${lesson}-${paraIdx}.mp3?v=20261223g`;
    return (window.NCEAudioSource && window.NCEAudioSource.resolve)
      ? window.NCEAudioSource.resolve(rel) : rel;
  }

  function stopCultureSpeak() {
    state.cultureSpeakToken++;
    if (cultureGuardTimer) {
      clearTimeout(cultureGuardTimer);
      cultureGuardTimer = 0;
    }
    if (cultureAudio) {
      cultureAudio.onended = null;
      cultureAudio.onerror = null;
      cultureAudio.oncanplay = null;
      try { cultureAudio.pause(); } catch (e) {}
      try { cultureAudio.currentTime = 0; } catch (e) {}
    }
    if (state.cultureSpeaking && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    state.cultureUsingAudio = false;
    clearCultureSpeaking();
  }

  // 用浏览器 TTS 朗读单段（MP3 不可用时的回退）
  function speakCultureParaTts(text, accent, rate, onend, onerror) {
    const u = new SpeechSynthesisUtterance(text || "");
    const voice = pickPreferredVoice(accent);
    if (voice) u.voice = voice;
    u.lang = accent;
    u.rate = rate;
    u.onend = onend;
    u.onerror = onerror;
    window.speechSynthesis.speak(u);
  }

  function speakCultureParas(paras, startIdx = 0, singleOnly = false) {
    stopAllPlayback();
    if (!paras || !paras.length || startIdx < 0 || startIdx >= paras.length) return;
    const token = ++state.cultureSpeakToken;
    state.cultureSpeaking = true;
    if (dom.cultureSpeakBtn) {
      dom.cultureSpeakBtn.setAttribute("aria-pressed", "true");
      dom.cultureSpeakBtn.textContent = "停止朗读";
    }
    const accent = state.settings.accent === "en-US" ? "en-US" : "en-GB";
    const rate = Number(state.settings.speed) || 1;
    const bookKey = (window.NCEBook && window.NCEBook.getBook().key) || (BOOK && BOOK.key) || "NCE1";
    const lesson = String(state.currentUnitId);
    const audio = getCultureAudio();

    const highlight = (idx) => {
      if (dom.cultureBody) {
        dom.cultureBody.querySelectorAll(".culture-para").forEach((el) => {
          el.classList.toggle("is-speaking", Number(el.dataset.paraIdx) === idx);
        });
      }
    };

    // 逐段播放：真人 MP3 优先，失败回退 TTS
    const step = (idx) => {
      if (token !== state.cultureSpeakToken) return;
      if (idx >= paras.length) {
        state.cultureUsingAudio = false;
        clearCultureSpeaking();
        return;
      }
      highlight(idx);
      const url = cultureAudioUrl(bookKey, lesson, idx);
      const text = paras[idx].en || "";

      const next = () => {
        if (token !== state.cultureSpeakToken) return;
        if (singleOnly) {
          state.cultureUsingAudio = false;
          clearCultureSpeaking();
        } else {
          step(idx + 1);
        }
      };

      // 优先用真人音质 MP3
      state.cultureUsingAudio = true;
      let settled = false;
      const fallback = () => {
        if (settled || token !== state.cultureSpeakToken) return;
        settled = true;
        state.cultureUsingAudio = false;
        try { audio.pause(); } catch (e) {}
        if (!("speechSynthesis" in window)) { clearCultureSpeaking(); return; }
        speakCultureParaTts(text, accent, rate, next, () => {
          if (token === state.cultureSpeakToken) clearCultureSpeaking();
        });
      };

      audio.onended = null;
      audio.onerror = null;
      audio.oncanplay = null;
      audio.onended = () => {
        if (settled || token !== state.cultureSpeakToken) return;
        settled = true;
        next();
      };
      audio.onerror = fallback;
      // 8 秒内未能播放（404/超时）则回退 TTS
      if (cultureGuardTimer) clearTimeout(cultureGuardTimer);
      cultureGuardTimer = setTimeout(fallback, 8000);
      audio.oncanplay = () => { if (cultureGuardTimer) { clearTimeout(cultureGuardTimer); cultureGuardTimer = 0; } };
      try {
        audio.src = url;
        audio.playbackRate = rate;
        const p = audio.play();
        if (p && typeof p.catch === "function") {
          p.then(() => { if (cultureGuardTimer) { clearTimeout(cultureGuardTimer); cultureGuardTimer = 0; } }).catch(fallback);
        }
      } catch (e) {
        if (cultureGuardTimer) { clearTimeout(cultureGuardTimer); cultureGuardTimer = 0; }
        fallback();
      }
    };
    step(startIdx);
  }

  function toggleSpeakCulture() {
    if (state.cultureSpeaking) {
      stopCultureSpeak();
      return;
    }
    const story = CULTURE[String(state.currentUnitId)];
    if (!story || !Array.isArray(story.paras) || !story.paras.length) return;
    speakCultureParas(story.paras, 0, false);
  }

  function syncCultureCnUI() {
    const show = !!state.cultureShowCn;
    if (dom.cultureToggleCnBtn) {
      dom.cultureToggleCnBtn.setAttribute("aria-pressed", String(show));
      dom.cultureToggleCnBtn.textContent = show ? "隐藏中文" : "显示中文";
    }
    if (dom.cultureTitleCn) dom.cultureTitleCn.hidden = !show;
    if (dom.cultureBody) {
      dom.cultureBody.querySelectorAll(".culture-cn").forEach((el) => {
        el.hidden = !show;
      });
    }
  }

  function toggleCultureCn() {
    state.cultureShowCn = !state.cultureShowCn;
    syncCultureCnUI();
    announce(state.cultureShowCn ? "已显示中文译文" : "已隐藏中文译文，恢复纯英文阅读");
  }

  function renderCulture() {
    if (!dom.cultureBody) return;
    stopCultureSpeak();
    if (state.cultureRenderedUnit !== state.currentUnitId) {
      state.cultureRenderedUnit = state.currentUnitId;
      state.cultureShowCn = false;
    }
    const story = CULTURE[String(state.currentUnitId)];
    dom.cultureBody.innerHTML = "";
    if (!story || !Array.isArray(story.paras) || !story.paras.length) {
      if (dom.cultureBadges) dom.cultureBadges.innerHTML = "";
      if (dom.cultureTitleEn) dom.cultureTitleEn.textContent = "Cultural Story";
      if (dom.cultureTitleCn) { dom.cultureTitleCn.textContent = ""; dom.cultureTitleCn.hidden = true; }
      if (dom.cultureStats) dom.cultureStats.innerHTML = "";
      if (dom.cultureSpeakBtn) dom.cultureSpeakBtn.disabled = true;
      if (dom.cultureToggleCnBtn) dom.cultureToggleCnBtn.disabled = true;
      if (dom.cultureHint) dom.cultureHint.hidden = true;
      dom.cultureBody.innerHTML = '<div class="culture-empty">本课暂无文化故事，切换到第二册或第三册即可阅读。</div>';
      return;
    }
    if (dom.cultureSpeakBtn) dom.cultureSpeakBtn.disabled = false;
    if (dom.cultureToggleCnBtn) dom.cultureToggleCnBtn.disabled = false;
    if (dom.cultureHint) dom.cultureHint.hidden = false;

    const enWords = story.paras.map((p) => p.en || "").join(" ").trim().split(/\s+/).filter(Boolean).length;
    const cnChars = story.paras.map((p) => p.cn || "").join("").length;
    const readMin = Math.max(1, Math.round(enWords / 130));
    const isLesson = story.source === "lesson";

    if (dom.cultureBadges) {
      dom.cultureBadges.innerHTML =
        `<span class="culture-badge ${isLesson ? "is-source-lesson" : "is-source-extended"}">${isLesson ? "结合课文" : "欧美文化拓展"}</span>` +
        (story.tag ? `<span class="culture-badge">${escapeHtml(story.tag)}</span>` : "");
    }
    if (dom.cultureTitleEn) dom.cultureTitleEn.textContent = story.titleEn || "";
    if (dom.cultureTitleCn) dom.cultureTitleCn.textContent = story.titleCn || "";
    if (dom.cultureStats) {
      dom.cultureStats.innerHTML =
        `<span class="culture-stat">英文 <strong>${enWords}</strong> 词</span>` +
        `<span class="culture-stat">中文约 <strong>${cnChars}</strong> 字</span>` +
        `<span class="culture-stat">阅读约 <strong>${readMin}</strong> 分钟</span>` +
        `<span class="culture-stat">难度匹配本课 · 可切换中文</span>`;
    }

    const frag = document.createDocumentFragment();
    story.paras.forEach((p, idx) => {
      const card = document.createElement("article");
      card.className = "culture-para";
      card.dataset.paraIdx = String(idx);
      card.innerHTML =
        `<div class="culture-para-en-row">` +
          `<p class="culture-en" lang="en">${escapeHtml(p.en || "")}</p>` +
          `<button type="button" class="culture-para-play" aria-label="朗读第 ${idx + 1} 段" title="朗读本段">${WORD_EXAMPLE_ICON}</button>` +
        `</div>` +
        `<p class="culture-cn" lang="zh-CN"${state.cultureShowCn ? "" : " hidden"}>${escapeHtml(p.cn || "")}</p>`;
      card.querySelector(".culture-para-play").addEventListener("click", () => {
        speakCultureParas(story.paras, idx, true);
      });
      frag.appendChild(card);
    });
    dom.cultureBody.appendChild(frag);
    syncCultureCnUI();
  }

  function setAccent(accent) {
    state.settings.accent = accent === "en-US" ? "en-US" : "en-GB";
    Storage.saveSettings(state.settings);
    syncAccentButtons();
    announce(`已切换为${state.settings.accent === "en-US" ? "美音" : "英音"}发音`);
  }

  /* ------------------------------------------------------------------------
     语法与核心词汇渲染
     ------------------------------------------------------------------------ */
  function renderGrammarNotes() {
    if (!dom.lessonGrammarNote) return;
    const unit = getUnitById(state.currentUnitId);
    const note = GRAMMAR_NOTES[unit.id];

    if (!note) {
      const patterns = (unit.patterns || []).map((p) =>
        `<li><span lang="en">${escapeHtml(p.en)}</span><span>${escapeHtml(p.cn)}</span></li>`
      ).join("");
      const keyPattern = (unit.patterns && unit.patterns[0]) ? unit.patterns[0].en : "";
      dom.lessonGrammarNote.innerHTML = `
        <div class="grammar-note-block">
          <h3>核心语法</h3>
          <p class="note-lead">${escapeHtml(unit.grammar)}</p>
        </div>
        <div class="grammar-note-block">
          <h3>语法精讲</h3>
          <p>${escapeHtml(unit.grammarDetail)}</p>
        </div>
        <div class="grammar-note-block">
          <h3>关键句型</h3>
          <ul class="note-pattern-list">${patterns}</ul>
        </div>
        <div class="grammar-note-block note-summary">
          <h3>一句话速记</h3>
          <p>${escapeHtml(unit.grammar)} —— 记住：${escapeHtml(keyPattern)}</p>
        </div>
      `;
      return;
    }

    const formulasHtml = (note.formulas || []).map((f) => `
      <li class="note-formula-item">
        <span class="note-formula-tag">${escapeHtml(f.label)}</span>
        <div class="note-formula-body">
          <code class="note-formula-expr" lang="en">${escapeHtml(f.expr)}</code>
          ${f.note ? `<span class="note-formula-sub">${escapeHtml(f.note)}</span>` : ""}
        </div>
      </li>
    `).join("");

    const pointsHtml = (note.points || []).map((pt, idx) => `
      <li class="note-point-item">
        <span class="note-point-num" aria-hidden="true">${idx + 1}</span>
        <div class="note-point-body">
          <h4>${formatRichText(pt.heading)}</h4>
          <p>${formatRichText(pt.explain)}</p>
        </div>
      </li>
    `).join("");

    const examplesHtml = (note.examples || []).map((ex, idx) => `
      <li class="note-example-item">
        <button type="button" class="note-example-speak-btn" data-example-idx="${idx}" aria-label="朗读例句：${escapeHtml(ex.en)}" title="点击朗读这一句">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
          </svg>
        </button>
        <div class="note-example-body">
          <p class="note-example-en" lang="en">${escapeHtml(ex.en)}</p>
          <p class="note-example-cn">${escapeHtml(ex.cn)}</p>
          ${ex.tip ? `<p class="note-example-tip"><span>看点</span>${formatRichText(ex.tip)}</p>` : ""}
        </div>
      </li>
    `).join("");

    const pitfallItems = Array.isArray(note.pitfalls) && note.pitfalls.length
      ? note.pitfalls
      : (note.pitfall ? [note.pitfall] : []);

    const pitfallHtml = pitfallItems.length ? `
      <div class="grammar-note-block note-pitfall-block">
        <h3>
          中国人最容易犯的错（避坑清单）
          <span class="pitfall-count-badge">共 ${pitfallItems.length} 处易错点</span>
        </h3>
        <ol class="note-pitfall-list">
          ${pitfallItems.map((pf, idx) => `
            <li class="note-pitfall-card">
              <div class="pitfall-card-head">
                <span class="pitfall-index-badge">坑 ${idx + 1}</span>
                ${pf.tag ? `<span class="pitfall-tag-badge">${escapeHtml(pf.tag)}</span>` : ""}
              </div>
              <div class="pitfall-compare">
                <div class="pitfall-row pitfall-wrong">
                  <span class="pitfall-mark" aria-label="错误示范">✕ 别说</span>
                  <span class="pitfall-text" lang="en">${escapeHtml(pf.wrong)}</span>
                </div>
                <div class="pitfall-row pitfall-right">
                  <span class="pitfall-mark" aria-label="正确说法">✓ 要说</span>
                  <span class="pitfall-text" lang="en">${escapeHtml(pf.right)}</span>
                </div>
              </div>
              <p class="pitfall-why">${formatRichText(pf.why)}</p>
            </li>
          `).join("")}
        </ol>
      </div>
    ` : "";

    dom.lessonGrammarNote.innerHTML = `
      <div class="grammar-note-block note-hero-block">
        <span class="note-kicker">本课搞懂这一件事 · ${lessonLabel(unit)}</span>
        <h3 class="note-headline">${formatRichText(note.headline)}</h3>
        <p class="note-oneliner">${formatRichText(note.oneLiner)}</p>
      </div>

      ${formulasHtml ? `
        <div class="grammar-note-block">
          <h3>套壳公式（照着就能造句）</h3>
          <ul class="note-formula-list">${formulasHtml}</ul>
        </div>
      ` : ""}

      ${pointsHtml ? `
        <div class="grammar-note-block">
          <h3>大白话拆解</h3>
          <ol class="note-points-list">${pointsHtml}</ol>
        </div>
      ` : ""}

      ${examplesHtml ? `
        <div class="grammar-note-block">
          <h3>课文原句现学现用 <span class="note-block-hint">点击左侧小喇叭可点读</span></h3>
          <ul class="note-example-list">${examplesHtml}</ul>
        </div>
      ` : ""}

      ${pitfallHtml}

      ${note.mnemonic ? `
        <div class="grammar-note-block note-summary note-mnemonic-block">
          <h3>一句口诀秒记</h3>
          <p class="note-mnemonic-text">${formatRichText(note.mnemonic)}</p>
        </div>
      ` : ""}
    `;

    const speakBtns = dom.lessonGrammarNote.querySelectorAll(".note-example-speak-btn");
    speakBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.exampleIdx);
        const ex = note.examples && note.examples[idx];
        if (ex && ex.en) speakTextOnce(ex.en);
      });
    });
  }

  /* ------------------------------------------------------------------------
     课文原文（整篇阅读 + 点击句子弹出翻译）
     ------------------------------------------------------------------------ */
  var ORIG_SPEAK_ICON =
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/>' +
    '<path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';

  var originalLineMap = {};   // 原始行号 -> { en, cn, time }
  var originalOpenSpan = null;

  function countWords(text) {
    return (String(text || "").trim().match(/\S+/g) || []).length;
  }

  function isOriginalHeadingLine(text) {
    return /^lesson\s*\d+\s*$/i.test(String(text || "").trim());
  }

  /* 是否对话体：第一册是对话课文，逐句成段；第二、三册是散文，按词数预算成段 */
  function isOriginalDialogue(lines) {
    var bookId = Book && Book.getBookId ? Book.getBookId() : 1;
    if (bookId === 1) return true;
    /* 兜底：册别信息缺失时，按短句占比判断 */
    if (!lines.length) return false;
    var shortCount = lines.filter(function (l) { return countWords(l.en) <= 7; }).length;
    return lines.length > 3 && shortCount / lines.length > 0.75;
  }

  /* 把逐句数据合并成自然段 */
  function buildOriginalParagraphs(lines) {
    if (!lines.length) return [];
    if (isOriginalDialogue(lines)) return lines.map(function (l) { return [l]; });

    var paragraphs = [];
    var rest = lines;

    /* 散文课文开头常有一句理解性问题，单独成段 */
    if (lines.length > 2 && /\?\s*$/.test(lines[0].en)) {
      paragraphs.push([lines[0]]);
      rest = lines.slice(1);
    }

    var current = [];
    var words = 0;
    rest.forEach(function (line) {
      var w = countWords(line.en);
      if (current.length && (words + w > 62 || current.length >= 4)) {
        paragraphs.push(current);
        current = [];
        words = 0;
      }
      current.push(line);
      words += w;
    });
    if (current.length) paragraphs.push(current);
    return paragraphs;
  }

  function syncOrigViewChips(view) {
    if (!dom.origViewChips) return;
    for (var i = 0; i < dom.origViewChips.length; i++) {
      var chip = dom.origViewChips[i];
      chip.setAttribute("aria-pressed", String(chip.dataset.origView === view));
    }
  }

  function renderOriginalText() {
    if (!dom.originalTextList) return;

    var unit = getUnitById(state.currentUnitId);
    var all = getActiveScriptLines();
    var titleKey = String(unit.titleEn || "").trim().toLowerCase();
    var view = state.settings.originalView || "en";
    dom.originalTextList.dataset.view = view;

    if (dom.originalTitle) dom.originalTitle.textContent = unit.titleEn || "";
    if (dom.originalSubtitle) dom.originalSubtitle.textContent = unit.titleCn || "";

    /* 过滤：磁带提示句、Lesson N 标题行；标题行在散文体中由面板头部展示 */
    var raw = [];
    all.forEach(function (line, i) {
      if (!line || !line.en) return;
      var en = String(line.en).trim();
      if (!en) return;
      if (/^listen\s+to\s+the\s+tape/i.test(en)) return;
      if (isOriginalHeadingLine(en)) return;
      raw.push({ en: en, cn: line.cn || "", time: line.time, index: i });
    });

    var isProse = !isOriginalDialogue(raw);
    var lines = raw.filter(function (l, i) {
      return !(isProse && i <= 2 && l.en.toLowerCase() === titleKey);
    });

    if (!lines.length) {
      dom.originalTextList.innerHTML = '<li class="original-empty">本课暂无课文原文</li>';
      if (dom.originalStats) dom.originalStats.innerHTML = "";
      originalLineMap = {};
      return;
    }

    var paragraphs = buildOriginalParagraphs(lines);
    var totalWords = lines.reduce(function (n, l) { return n + countWords(l.en); }, 0);

    if (dom.originalStats) {
      dom.originalStats.innerHTML =
        '<div class="original-stat"><dt>段落</dt><dd>' + paragraphs.length + "</dd></div>" +
        '<div class="original-stat"><dt>句子</dt><dd>' + lines.length + "</dd></div>" +
        '<div class="original-stat"><dt>单词</dt><dd>' + totalWords + "</dd></div>";
    }

    originalLineMap = {};
    lines.forEach(function (l) { originalLineMap[l.index] = l; });

    var frag = document.createDocumentFragment();
    paragraphs.forEach(function (para) {
      var li = document.createElement("li");
      li.className = "original-para";
      if (para.length === 1 && /\?\s*$/.test(para[0].en) && paragraphs.length > 1 && para === paragraphs[0]) {
        li.classList.add("is-question");
      }

      var enP = document.createElement("p");
      enP.className = "original-para-en";
      enP.lang = "en";

      para.forEach(function (line, k) {
        var span = document.createElement("span");
        span.className = "orig-sent";
        span.dataset.index = String(line.index);
        span.tabIndex = 0;
        span.setAttribute("role", "button");
        span.setAttribute("aria-label", "查看本句翻译：" + line.en);
        span.textContent = line.en;
        if (line.index === state.activeLineIndex) span.classList.add("is-active");

        span.addEventListener("click", function (e) {
          e.stopPropagation();
          toggleOriginalPopover(span);
        });
        span.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            toggleOriginalPopover(span);
          }
        });

        enP.appendChild(span);
        if (k < para.length - 1) enP.appendChild(document.createTextNode(" "));
      });

      li.appendChild(enP);

      var cnText = para.map(function (l) { return l.cn; }).filter(Boolean).join("");
      if (cnText) {
        var cnP = document.createElement("p");
        cnP.className = "original-para-cn";
        cnP.textContent = cnText;
        li.appendChild(cnP);
      }

      frag.appendChild(li);
    });

    dom.originalTextList.replaceChildren(frag);
    syncOrigViewChips(view);
    hideOriginalPopover();
  }

  /* ------------------------------ 翻译弹窗 ------------------------------ */
  function ensureOrigPopover() {
    if (dom.origPopover) return dom.origPopover;
    var el = document.createElement("div");
    el.className = "orig-popover";
    el.id = "orig-popover";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "本句翻译");
    el.hidden = true;
    el.innerHTML =
      '<p class="orig-popover-cn"></p>' +
      '<div class="orig-popover-foot">' +
      '<button type="button" class="orig-popover-speak">' + ORIG_SPEAK_ICON + "<span>朗读本句</span></button>" +
      '<span class="orig-popover-time"></span>' +
      "</div>";
    document.body.appendChild(el);
    dom.origPopover = el;
    return el;
  }

  function positionOrigPopover(span) {
    var pop = dom.origPopover;
    if (!pop || !span) return;
    var r = span.getBoundingClientRect();
    var pw = pop.offsetWidth;
    var ph = pop.offsetHeight;
    var gap = 12;

    var top = r.bottom + gap;
    if (top + ph > window.innerHeight - 12) {
      top = r.top - ph - gap;
      pop.classList.add("is-above");
    } else {
      pop.classList.remove("is-above");
    }

    var left = Math.min(Math.max(12, r.left), Math.max(12, window.innerWidth - pw - 12));
    pop.style.top = Math.max(12, top) + "px";
    pop.style.left = left + "px";

    var arrow = Math.min(Math.max(20, r.left - left + Math.min(36, r.width / 2)), Math.max(20, pw - 20));
    pop.style.setProperty("--arrow-left", arrow + "px");
  }

  function hideOriginalPopover() {
    if (originalOpenSpan) {
      originalOpenSpan.classList.remove("is-selected");
      originalOpenSpan = null;
    }
    if (dom.origPopover) dom.origPopover.hidden = true;
  }

  function showOriginalPopover(span) {
    var line = originalLineMap[Number(span.dataset.index)];
    if (!line) return;
    var pop = ensureOrigPopover();

    if (originalOpenSpan && originalOpenSpan !== span) {
      originalOpenSpan.classList.remove("is-selected");
    }
    originalOpenSpan = span;
    span.classList.add("is-selected");

    pop.querySelector(".orig-popover-cn").textContent = line.cn || "（本句暂无翻译）";
    pop.querySelector(".orig-popover-time").textContent =
      line.time !== null && line.time !== undefined ? formatTime(line.time) : "";

    var speakBtn = pop.querySelector(".orig-popover-speak");
    speakBtn.onclick = function (e) {
      e.stopPropagation();
      speakTextOnce(line.en);
    };

    pop.hidden = false;
    positionOrigPopover(span);
  }

  function toggleOriginalPopover(span) {
    if (originalOpenSpan === span && dom.origPopover && !dom.origPopover.hidden) {
      hideOriginalPopover();
      return;
    }
    showOriginalPopover(span);
  }

  function openStageReview(mod) {
    if (!dom.reviewDialog || !dom.reviewDialogBody) return;
    const units = LESSONS.filter((u) => u.module === mod.id);
    const stage = STAGE_NOTES[mod.id];

    dom.reviewDialogTitle.textContent = `${mod.title} · 单元语法总复习`;

    if (!stage) {
      const points = [...new Set(units.map((u) => u.grammar))];
      const items = units.map((u) => `
        <li>
          <strong>${shortLessonLabel(u)} ${escapeHtml(u.titleEn)}</strong>
          <span class="review-grammar">${escapeHtml(u.grammar)}</span>
          <p>${escapeHtml(u.grammarDetail)}</p>
        </li>
      `).join("");
      dom.reviewDialogBody.innerHTML = `
        <div class="review-intro">
          <p class="review-subtitle">${escapeHtml(mod.subtitle)}</p>
          <p>本阶段覆盖 ${escapeHtml(mod.range)}，共 ${units.length} ${BOOK.unitLabel}。</p>
          <div class="review-points">${points.map((p) => `<span>${escapeHtml(p)}</span>`).join("")}</div>
        </div>
        <h2 class="panel-title">逐课语法清单</h2>
        <ol class="review-list">${items}</ol>
      `;
      dom.reviewDialog.showModal();
      return;
    }

    const takeawaysHtml = (stage.keyTakeaways || []).map((t, idx) => `
      <article class="review-takeaway-card">
        <div class="review-takeaway-head">
          <h3><span class="review-step-badge">${idx + 1}</span>${formatRichText(t.title)}</h3>
          <span class="review-lesson-span">${escapeHtml(t.lessons)}</span>
        </div>
        <p class="review-takeaway-explain">${formatRichText(t.explain)}</p>
        ${t.formula ? `<div class="review-takeaway-formula"><span>核心公式</span><code>${escapeHtml(t.formula)}</code></div>` : ""}
      </article>
    `).join("");

    const tablesHtml = (stage.tables || []).map((tbl, idx) => {
      const captionId = `stage-tbl-caption-${mod.id}-${idx}`;
      const thHtml = (tbl.headers || []).map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("");
      const rowsHtml = (tbl.rows || []).map((row) => {
        const cells = row.map((cell, ci) =>
          ci === 0
            ? `<th scope="row">${escapeHtml(cell)}</th>`
            : `<td>${escapeHtml(cell)}</td>`
        ).join("");
        return `<tr>${cells}</tr>`;
      }).join("");
      return `
        <div class="review-table-section">
          <h3 id="${captionId}" class="review-table-title">${escapeHtml(tbl.title)}</h3>
          <div class="note-table-wrap" tabindex="0" role="region" aria-labelledby="${captionId}">
            <table class="note-table">
              <thead><tr>${thHtml}</tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    }).join("");

    const pitfallsHtml = (stage.pitfalls || []).map((pf) => `
      <li class="review-pitfall-item">
        <div class="pitfall-compare">
          <div class="pitfall-row pitfall-wrong">
            <span class="pitfall-mark">✕ 别说</span>
            <span class="pitfall-text" lang="en">${escapeHtml(pf.wrong)}</span>
          </div>
          <div class="pitfall-row pitfall-right">
            <span class="pitfall-mark">✓ 要说</span>
            <span class="pitfall-text" lang="en">${escapeHtml(pf.right)}</span>
          </div>
        </div>
        <p class="pitfall-why">${formatRichText(pf.why)}</p>
      </li>
    `).join("");

    const lessonIndexHtml = units.map((u) => {
      const note = GRAMMAR_NOTES[u.id];
      const headline = note ? note.headline : u.grammar;
      const mnemonic = note ? note.mnemonic : u.grammarDetail;
      const isCurrent = u.id === state.currentUnitId;
      return `
        <li>
          <button type="button" class="review-lesson-jump${isCurrent ? " is-current" : ""}" data-unit-id="${u.id}">
            <div class="review-lesson-top">
              <span class="review-lesson-num">${shortLessonLabel(u)}</span>
              <strong class="review-lesson-title" lang="en">${escapeHtml(u.titleEn)}</strong>
              <span class="review-lesson-cn">${escapeHtml(u.titleCn)}</span>
              ${isCurrent ? '<span class="review-current-pill">当前课</span>' : '<span class="review-jump-arrow" aria-hidden="true">去学习 →</span>'}
            </div>
            <div class="review-lesson-headline">${formatRichText(headline)}</div>
            <p class="review-lesson-mnemonic">${formatRichText(mnemonic)}</p>
          </button>
        </li>
      `;
    }).join("");

    dom.reviewDialogBody.innerHTML = `
      <div class="review-intro">
        <div class="review-meta-row">
          <span class="review-range-pill">${escapeHtml(mod.range)} · 共 ${units.length} 课</span>
          <span class="review-subtitle">${escapeHtml(mod.subtitle)}</span>
        </div>
        <p class="review-summary-text">${formatRichText(stage.summary)}</p>
        ${stage.mnemonic ? `
          <div class="review-master-mnemonic">
            <span class="mnemonic-pill">本单元总口诀</span>
            <p>${formatRichText(stage.mnemonic)}</p>
          </div>
        ` : ""}
      </div>

      <section class="review-section">
        <h2 class="review-section-title">一、本单元核心语法脉络（串起来记）</h2>
        <div class="review-takeaways">${takeawaysHtml}</div>
      </section>

      ${tablesHtml ? `
        <section class="review-section">
          <h2 class="review-section-title">二、一表看懂 · 高频速查对照表</h2>
          ${tablesHtml}
        </section>
      ` : ""}

      ${pitfallsHtml ? `
        <section class="review-section">
          <h2 class="review-section-title">三、本单元中国人最常踩的坑</h2>
          <ul class="review-pitfall-list">${pitfallsHtml}</ul>
        </section>
      ` : ""}

      <section class="review-section">
        <h2 class="review-section-title">四、逐课一句话速查 <span class="note-block-hint">点击任意一课可直接跳转</span></h2>
        <ol class="review-list review-lesson-index">${lessonIndexHtml}</ol>
      </section>
    `;

    dom.reviewDialogBody.querySelectorAll(".review-lesson-jump").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = Number(btn.dataset.unitId);
        dom.reviewDialog.close();
        if (targetId && targetId !== state.currentUnitId) {
          loadUnit(targetId);
        }
      });
    });

    dom.reviewDialog.showModal();
    dom.reviewDialogBody.scrollTop = 0;
  }

  function renderGrammarAndVocab() {
    const unit = getUnitById(state.currentUnitId);
    dom.grammarDetailText.textContent = unit.grammarDetail;

    dom.patternList.innerHTML = "";
    for (const p of unit.patterns) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pattern-btn";
      btn.innerHTML = `
        <span>
          <span class="pattern-en" lang="en">${escapeHtml(p.en)}</span>
          <span class="pattern-cn">${escapeHtml(p.cn)}</span>
        </span>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
        </svg>
      `;
      btn.addEventListener("click", () => speakTextOnce(p.en));
      li.appendChild(btn);
      dom.patternList.appendChild(li);
    }

    dom.vocabGrid.innerHTML = "";
    for (const v of unit.vocab) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vocab-card-btn";
      btn.setAttribute("aria-label", `朗读单词 ${v.word}`);
      btn.innerHTML = `
        <span class="vocab-word" lang="en">${escapeHtml(v.word)}</span>
        <span class="vocab-ipa">${escapeHtml(v.ipa)}</span>
        <span class="vocab-cn">${escapeHtml(v.cn)}</span>
      `;
      btn.addEventListener("click", () => speakTextOnce(v.word));
      li.appendChild(btn);
      dom.vocabGrid.appendChild(li);
    }
  }

  /* ------------------------------------------------------------------------
     个人笔记与自定义 LRC 面板
     ------------------------------------------------------------------------ */
  function renderNotesAndCustomLrc() {
    dom.lessonNotesInput.value = state.notes[state.currentUnitId] || "";
    dom.notesSaveState.textContent = "自动保存";
    dom.customLrcInput.value = state.currentLrcRaw || "";
  }

  /* ------------------------------------------------------------------------
     批量导入音频与 LRC (IndexedDB 离线持久化)
     ------------------------------------------------------------------------ */
  function renderCoverageGrid() {
    dom.coverageGrid.innerHTML = "";
    const fragment = document.createDocumentFragment();
    for (const u of LESSONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cov-cell";
      const hasA = hasOfficialAudio(u.id);
      const hasL = hasImportedLrc(u.id);
      if (hasA && hasL) btn.classList.add("has-both");
      else if (hasA) btn.classList.add("has-audio");

      btn.textContent = `L${u.odd}`;
      btn.title = `${lessonLabel(u)}: ${u.titleEn} (${hasA ? "已有音频" : "未导入音频"}${hasL ? " + LRC" : ""})`;
      btn.addEventListener("click", () => {
        dom.importDialog.close();
        loadUnit(u.id);
      });
      fragment.appendChild(btn);
    }
    dom.coverageGrid.appendChild(fragment);
  }

  async function importFileList(files, forceUnitId = null) {
    if (!files || !files.length) return;
    let audioAdded = 0;
    let lrcAdded = 0;
    const unmatched = [];

    if (forceUnitId !== null) {
      for (const file of files) {
        const ext = (file.name.split(".").pop() || "").toLowerCase();
        const isAudio = ["mp3", "m4a", "wav", "ogg", "aac", "flac", "webm"].includes(ext) || (file.type && file.type.startsWith("audio/"));
        const isLrc = ["lrc", "txt"].includes(ext);
        if (isAudio) {
          await Storage.idbPut(Storage.STORE_AUDIO, {
            unitId: forceUnitId,
            fileName: file.name,
            mimeType: file.type || "audio/mpeg",
            blob: file,
            updatedAt: Date.now()
          });
          state.idbAudioIds.add(forceUnitId);
          audioAdded++;
        } else if (isLrc) {
          const text = await file.text();
          await Storage.idbPut(Storage.STORE_LRC, {
            unitId: forceUnitId,
            fileName: file.name,
            text,
            updatedAt: Date.now()
          });
          state.idbLrcIds.add(forceUnitId);
          lrcAdded++;
        }
      }
    } else {
      const matched = Storage.matchBatchFilesToUnits(Array.from(files));
      for (const item of matched) {
        if (!item.unitId) {
          unmatched.push(item.file.name);
          continue;
        }
        if (item.isAudio) {
          await Storage.idbPut(Storage.STORE_AUDIO, {
            unitId: item.unitId,
            fileName: item.file.name,
            mimeType: item.file.type || "audio/mpeg",
            blob: item.file,
            updatedAt: Date.now()
          });
          state.idbAudioIds.add(item.unitId);
          audioAdded++;
        } else if (item.isLrc) {
          const text = await item.file.text();
          await Storage.idbPut(Storage.STORE_LRC, {
            unitId: item.unitId,
            fileName: item.file.name,
            text,
            updatedAt: Date.now()
          });
          state.idbLrcIds.add(item.unitId);
          lrcAdded++;
        }
      }
    }

    dom.importLog.hidden = false;
    let msg = `导入完成：成功匹配 ${audioAdded} 个音频文件、${lrcAdded} 个 LRC 字幕文件。`;
    if (unmatched.length) {
      msg += `（另有 ${unmatched.length} 个文件名未含课号未能自动匹配：${unmatched.slice(0, 4).join("、")}${unmatched.length > 4 ? " 等" : ""}，可使用「绑定到当前课」单独指定）`;
    }
    dom.importLog.textContent = msg;
    announce(msg);

    updateGlobalStats();
    renderCoverageGrid();
    await loadUnit(state.currentUnitId);
  }

  async function readDroppedEntries(dataTransfer) {
    const items = Array.from(dataTransfer.items || []);
    const collected = [];

    async function traverse(entry) {
      if (entry.isFile) {
        await new Promise((resolve) => {
          entry.file((f) => {
            collected.push(f);
            resolve();
          }, resolve);
        });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readAll = () =>
          new Promise((resolve) => {
            reader.readEntries(async (entries) => {
              if (!entries.length) {
                resolve();
                return;
              }
              for (const sub of entries) await traverse(sub);
              await readAll();
              resolve();
            }, resolve);
          });
        await readAll();
      }
    }

    let usedEntry = false;
    for (const item of items) {
      if (typeof item.webkitGetAsEntry === "function") {
        const entry = item.webkitGetAsEntry();
        if (entry) {
          usedEntry = true;
          await traverse(entry);
        }
      }
    }

    return usedEntry ? collected : Array.from(dataTransfer.files || []);
  }

  /* ------------------------------------------------------------------------
     移动端抽屉侧边栏
     ------------------------------------------------------------------------ */
  function syncMobileHeaderHeight() {
    const header = document.querySelector(".app-header");
    if (!header) return;
    const bottom = Math.ceil(header.getBoundingClientRect().bottom);
    if (bottom > 0) {
      document.documentElement.style.setProperty("--mobile-header-h", bottom + "px");
    }
  }

  function openMobileSidebar() {
    syncMobileHeaderHeight();
    dom.sidebar.classList.add("is-open");
    dom.sidebarBackdrop.hidden = false;
    dom.sidebarToggleBtn.setAttribute("aria-expanded", "true");
  }

  function closeMobileSidebar() {
    dom.sidebar.classList.remove("is-open");
    dom.sidebarBackdrop.hidden = true;
    dom.sidebarToggleBtn.setAttribute("aria-expanded", "false");
  }

  /* 桌面端侧边栏折叠：收起后课文主区铺满整页 */
  function setSidebarCollapsed(collapsed, remember = true) {
    document.documentElement.classList.toggle("sidebar-collapsed", collapsed);
    if (dom.sidebarCollapseBtn) {
      dom.sidebarCollapseBtn.setAttribute("aria-pressed", String(collapsed));
      dom.sidebarCollapseBtn.setAttribute("aria-label", collapsed ? "展开课程目录" : "收起课程目录");
      dom.sidebarCollapseBtn.title = collapsed ? "展开课程目录，显示侧栏" : "收起课程目录，只看课文内容";
    }
    if (dom.sidebarCollapseLabel) {
      dom.sidebarCollapseLabel.textContent = collapsed ? "展开目录" : "收起目录";
    }
    if (remember) {
      try { localStorage.setItem("nce-sidebar-collapsed", collapsed ? "1" : "0"); } catch (e) { /* ignore */ }
    }
    // 折叠/展开目录时不强制滚动主区，避免遮挡课文标题或打断当前阅读位置
  }

  function toggleSidebarCollapsed() {
    setSidebarCollapsed(!document.documentElement.classList.contains("sidebar-collapsed"), false);
  }

  function restoreSidebarCollapsed() {
    // 打开网页时侧栏默认展开；折叠仅由全屏联动或用户当次点击控制，不做跨会话记忆
    setSidebarCollapsed(false, false);
    try { localStorage.removeItem("nce-sidebar-collapsed"); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------------
     进度光轨百分比同步 & 光标追光 / 3D 微倾物理交互
     ------------------------------------------------------------------------ */
  function syncRangeFallbackProgress(slider) {
    if (!slider) return;
    const min = Number(slider.min) || 0;
    const max = Number(slider.max) || 100;
    const val = Number(slider.value) || 0;
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    const pctStr = `${pct.toFixed(2)}%`;
    slider.style.setProperty("--scrubber-pct", pctStr);
    slider.style.setProperty("--progress", pctStr);
  }

  function setupInteractiveLighting() {
    if (!window.matchMedia("(hover: hover)").matches) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const cards = document.querySelectorAll(".spotlight-card, .tilt-card");

    cards.forEach((card) => {
      let rafId = 0;
      let lastX = 0;
      let lastY = 0;

      card.addEventListener("pointermove", (e) => {
        lastX = e.clientX;
        lastY = e.clientY;
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          const rect = card.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const x = lastX - rect.left;
          const y = lastY - rect.top;
          card.style.setProperty("--mx", `${x.toFixed(1)}px`);
          card.style.setProperty("--my", `${y.toFixed(1)}px`);

          if (card.classList.contains("tilt-card") && !reducedMotion.matches) {
            const nx = (x / rect.width) - 0.5;
            const ny = (y / rect.height) - 0.5;
            const isSmall = rect.width < 420;
            const maxX = isSmall ? 5.2 : 2.2;
            const maxY = isSmall ? 6.2 : 2.6;
            card.style.setProperty("--rx", `${(-ny * maxX).toFixed(2)}deg`);
            card.style.setProperty("--ry", `${(nx * maxY).toFixed(2)}deg`);
          }
        });
      }, { passive: true });

      card.addEventListener("pointerleave", () => {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (card.classList.contains("tilt-card")) {
          card.style.setProperty("--rx", "0deg");
          card.style.setProperty("--ry", "0deg");
        }
      });
    });
  }

  /* ------------------------------------------------------------------------
     播放倍速（0.5× - 2× 滑块 + 快捷循环按钮）
     ------------------------------------------------------------------------ */
  const SPEED_MIN = 0.5;
  const SPEED_MAX = 2;
  const SPEED_STEP = 0.05;
  const QUICK_SPEED_PRESETS = [0.75, 0.9, 1, 1.15, 1.25, 1.5, 2];

  function formatSpeed(val) {
    return `${val.toFixed(2)}×`;
  }

  // 将 state.settings.speed 同步到滑块、数值标签、快捷按钮与音频/TTS 播放速率
  function syncSpeedControl() {
    const raw = Number(state.settings.speed);
    const val = Number.isFinite(raw)
      ? Number(Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round(raw / SPEED_STEP) * SPEED_STEP)).toFixed(2))
      : 1;
    state.settings.speed = val;

    if (dom.speedSelect) {
      dom.speedSelect.value = String(val);
      const pct = ((val - SPEED_MIN) / (SPEED_MAX - SPEED_MIN)) * 100;
      dom.speedSelect.style.setProperty("--speed-progress", `${pct}%`);
    }
    if (dom.speedValue) dom.speedValue.textContent = formatSpeed(val);
    if (dom.quickSpeedBtn) dom.quickSpeedBtn.textContent = formatSpeed(val);

    dom.audio.playbackRate = val;
  }

  /* ------------------------------------------------------------------------
     事件绑定
     ------------------------------------------------------------------------ */
  function bindEvents() {
    // 移动端抽屉
    dom.sidebarToggleBtn.addEventListener("click", () => {
      if (dom.sidebar.classList.contains("is-open")) closeMobileSidebar();
      else openMobileSidebar();
    });
    dom.sidebarBackdrop.addEventListener("click", closeMobileSidebar);
    if (dom.sidebarCollapseBtn) dom.sidebarCollapseBtn.addEventListener("click", toggleSidebarCollapsed);

    // 搜索与筛选
    dom.lessonSearch.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderSidebar();
    });

    for (const chip of dom.filterChips) {
      chip.addEventListener("click", () => {
        state.filter = chip.dataset.filter;
        for (const c of dom.filterChips) {
          c.setAttribute("aria-pressed", String(c === chip));
        }
        renderSidebar();
      });
    }
    if (dom.randomLessonBtn) {
      dom.randomLessonBtn.addEventListener("click", () => {
        if (!LESSONS.length) return;
        const pool = LESSONS.filter((u) => u.id !== state.currentUnitId);
        const pick = (pool.length ? pool : LESSONS)[Math.floor(Math.random() * (pool.length || LESSONS.length))];
        loadUnit(pick.id, true);
        closeMobileSidebar();
        announce(`随机漫游到第 ${pick.odd} 课 ${pick.titleCn || pick.titleEn}`);
      });
    }

    // 课程状态切换 (未开始 -> 学习中 -> 已掌握)
    const toggleLessonStatus = () => {
      const prog = getUnitProgress(state.currentUnitId);
      const order = ["none", "learning", "mastered"];
      prog.status = order[(order.indexOf(prog.status) + 1) % order.length];
      Storage.saveProgress(state.progress);
      updateLessonStatusUI();
      renderSidebar();
      updateGlobalStats();
      if (window.NCEBoost && typeof window.NCEBoost.syncMasteredProgress === "function") {
        window.NCEBoost.syncMasteredProgress(BOOK.key, state.currentUnitId, prog.status);
      }
      announce(`本课状态已更新为：${dom.lessonStatusLabel.textContent}`);
    };
    dom.lessonStatusBtn.addEventListener("click", toggleLessonStatus);
    if (dom.lessonFooterStatusBtn) {
      dom.lessonFooterStatusBtn.addEventListener("click", () => {
        const prog = getUnitProgress(state.currentUnitId);
        prog.status = prog.status === "mastered" ? "learning" : "mastered";
        Storage.saveProgress(state.progress);
        updateLessonStatusUI();
        renderSidebar();
        updateGlobalStats();
        if (window.NCEBoost && typeof window.NCEBoost.syncMasteredProgress === "function") {
          window.NCEBoost.syncMasteredProgress(BOOK.key, state.currentUnitId, prog.status);
        }
        announce(`本课状态已更新为：${dom.lessonStatusLabel.textContent}`);
      });
    }

    function switchBookTo(id) {
      if (!Book) return;
      const target = Book.BOOKS[id];
      if (!target) return;
      if (Book.getBookId() === id) return; // 已在该册
      closeMobileSidebar();
      if (id === 1 && localStorage.getItem("nce-book1-unlocked-v2") !== "1") {
        openBookPasswordDialog();
        return;
      }
      Book.setBook(id);
      location.reload();
    }
    for (const btn of dom.bookSwitchBtns) {
      btn.addEventListener("click", () => switchBookTo(Number(btn.dataset.book)));
    }
    const pwConfirm = document.getElementById("book-password-confirm");
    const pwInput = document.getElementById("book-password-input");
    const pwDialog = document.getElementById("book-password-dialog");
    const pwError = document.getElementById("book-password-error");
    if (pwConfirm) {
      pwConfirm.addEventListener("click", () => {
        const val = (pwInput && pwInput.value || "").trim();
        if (val === "lab273") {
          try { localStorage.setItem("nce-book1-unlocked-v2", "1"); } catch (e) {}
          if (pwDialog && typeof pwDialog.close === "function") pwDialog.close();
          Book.setBook(1);
          location.reload();
        } else {
          if (pwError) {
            pwError.textContent = "密码错误，请重试。";
            pwError.hidden = false;
          }
          if (pwInput) { pwInput.value = ""; pwInput.focus(); }
        }
      });
    }
    if (pwInput) {
      pwInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && pwConfirm) {
          e.preventDefault();
          pwConfirm.click();
        }
      });
    }

    dom.prevLessonBtn.addEventListener("click", () => {
      if (state.currentUnitId > 1) loadUnit(state.currentUnitId - 1, true);
    });
    dom.nextLessonBtn.addEventListener("click", () => {
      if (state.currentUnitId < LESSONS.length) loadUnit(state.currentUnitId + 1, true);
    });

    // 音源与口音切换
    dom.sourceOfficialBtn.addEventListener("click", () => {
      stopAllPlayback();
      state.sourceMode = "official";
      updateSourceModeUI();
    });
    dom.sourceTtsBtn.addEventListener("click", () => {
      stopAllPlayback();
      state.sourceMode = "tts";
      updateSourceModeUI();
    });

    for (const btn of dom.accentBtns) {
      btn.addEventListener("click", () => setAccent(btn.dataset.accent));
    }

    // 课文新词：口音切换（与播放器口音共用同一设置）、连读全部、遮住释义
    for (const btn of dom.wordAccentBtns) {
      btn.addEventListener("click", () => {
        setAccent(btn.dataset.wordAccent);
        if (state.wordsPlayingIndex >= 0) {
          playWord(state.wordsPlayingIndex, { chain: state.wordsPlayAll });
        }
      });
    }
    if (dom.wordsPlayAllBtn) dom.wordsPlayAllBtn.addEventListener("click", togglePlayAllWords);
    if (dom.wordsHideCnBtn) dom.wordsHideCnBtn.addEventListener("click", toggleWordsHideCn);
    if (dom.wordsFlashcardBtn) {
      dom.wordsFlashcardBtn.addEventListener("click", () => {
        if (window.NCEBoost && window.NCEBoost.openVocabGame) {
          window.NCEBoost.openVocabGame("flashcard", { scope: "lesson" });
        }
      });
    }
    if (dom.wordsQuizBtn) {
      dom.wordsQuizBtn.addEventListener("click", () => {
        if (window.NCEBoost && window.NCEBoost.openVocabGame) {
          window.NCEBoost.openVocabGame("quiz", { scope: "lesson" });
        }
      });
    }
    if (dom.cultureToggleCnBtn) dom.cultureToggleCnBtn.addEventListener("click", toggleCultureCn);
    if (dom.cultureSpeakBtn) dom.cultureSpeakBtn.addEventListener("click", toggleSpeakCulture);
    for (const btn of dom.wordsFilterBtns) {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        state.wordsFilter = btn.dataset.wordsFilter || "all";
        applyWordsFilter();
        const visible = dom.wordsList ? dom.wordsList.querySelectorAll(".word-card:not([hidden])").length : 0;
        announce(`已筛选为${btn.textContent}，共 ${visible} 个单词`);
      });
    }

    // 播放器控制
    dom.playPauseBtn.addEventListener("click", togglePlayPause);
    dom.autoChainBtn.addEventListener("click", () => {
      state.autoChain = !state.autoChain;
      state.autoChainPlays = 0;
      state.settings.autoChain = state.autoChain;
      Storage.saveSettings(state.settings);
      updateAutoChainUI();
      announce(state.autoChain ? "已开启自动连播：每课 5 遍后进入下一课" : "已关闭自动连播");
      // 开启后立即从头播放，避免停在结束状态看起来"没有重复"
      if (state.autoChain && !state.isPlaying) restartCurrentLesson();
    });
    dom.stopBtn.addEventListener("click", () => {
      stopAllPlayback();
      lastShadowTriggeredLine = -1;
      if (state.sourceMode === "official") dom.audio.currentTime = 0;
      highlightActiveLine(-1);
    });

    dom.prevLineBtn.addEventListener("click", () => {
      const lines = getActiveScriptLines();
      if (state.sourceMode === "official" && state.currentAudioUrl && !isTimedLrcActive()) {
        dom.audio.currentTime = Math.max(0, dom.audio.currentTime - 5);
        return;
      }
      const nextIdx = Math.max(0, (state.activeLineIndex <= 0 ? 0 : state.activeLineIndex - 1));
      playFromLine(nextIdx, false);
    });

    dom.nextLineBtn.addEventListener("click", () => {
      const lines = getActiveScriptLines();
      if (state.sourceMode === "official" && state.currentAudioUrl && !isTimedLrcActive()) {
        dom.audio.currentTime = Math.min(dom.audio.duration || 0, dom.audio.currentTime + 5);
        return;
      }
      const nextIdx = Math.min(lines.length - 1, state.activeLineIndex + 1);
      playFromLine(nextIdx, false);
    });

    dom.scrubber.addEventListener("input", (e) => {
      const val = Number(e.target.value);
      lastShadowTriggeredLine = -1;
      syncRangeFallbackProgress(dom.scrubber);
      if (state.sourceMode === "official" && state.currentAudioUrl) {
        dom.audio.currentTime = val;
        dom.timeCurrent.textContent = formatTime(val);
      } else {
        const idx = Math.max(0, Math.min(getActiveScriptLines().length - 1, Math.round(val) - 1));
        playFromLine(idx, false);
      }
    });

    dom.speedSelect.addEventListener("input", (e) => {
      state.settings.speed = Number(e.target.value);
      syncSpeedControl();
      Storage.saveSettings(state.settings);
    });
    dom.speedSelect.addEventListener("change", () => {
      announce(`播放倍速已调整为 ${formatSpeed(state.settings.speed)}`);
    });
    if (dom.quickSpeedBtn) {
      dom.quickSpeedBtn.addEventListener("click", () => {
        const cur = Number(state.settings.speed) || 1;
        let nextIdx = QUICK_SPEED_PRESETS.findIndex((p) => p > cur + 0.01);
        if (nextIdx === -1) nextIdx = 0;
        state.settings.speed = QUICK_SPEED_PRESETS[nextIdx];
        syncSpeedControl();
        Storage.saveSettings(state.settings);
        announce(`播放倍速已切换为 ${formatSpeed(state.settings.speed)}`);
      });
    }
    if (dom.quickShadowBtn) {
      dom.quickShadowBtn.addEventListener("click", () => {
        setShadowMode(!state.shadowMode);
        announce(state.shadowMode ? "已开启影子跟读模式" : "已关闭影子跟读模式");
      });
    }

    dom.shadowModeRange.addEventListener("input", (e) => {
      const val = Number(e.target.value) || 0;
      if (val <= 0) {
        setShadowMode(false);
      } else {
        // 与 syncShadowControl 的下限 0.8× 保持一致，避免滑块显示值与实际停顿倍率不一致
        state.settings.shadowGapRatio = Math.max(0.8, val);
        setShadowMode(true);
        Storage.saveSettings(state.settings);
      }
    });
    dom.shadowModeRange.addEventListener("change", () => {
      announce(state.shadowMode
        ? `影子跟读已开启，停顿 ${Number(state.settings.shadowGapRatio).toFixed(1)}× 句长`
        : "已关闭影子跟读模式");
    });

    dom.abLoopBtn.addEventListener("click", cycleABLoop);

    // 字幕显示模式切换
    for (const chip of dom.viewModeChips) {
      chip.addEventListener("click", () => {
        state.settings.viewMode = chip.dataset.view;
        Storage.saveSettings(state.settings);
        for (const c of dom.viewModeChips) {
          c.setAttribute("aria-pressed", String(c === chip));
        }
        dom.sentenceList.dataset.view = state.settings.viewMode;
        if (state.settings.viewMode === "blind") {
          dom.sentenceList.querySelectorAll(".sentence-item").forEach((el) => el.classList.remove("is-revealed"));
        }
      });
    }

    // Callout 按钮
    dom.calloutImportBtn.addEventListener("click", openImportModal);
    dom.calloutSwitchTtsBtn.addEventListener("click", () => {
      state.sourceMode = "tts";
      updateSourceModeUI();
    });

    // 听写按钮
    dom.dictationCheckBtn.addEventListener("click", checkDictationAnswers);
    dom.dictationRevealBtn.addEventListener("click", revealDictationAnswers);
    dom.dictationResetBtn.addEventListener("click", renderDictation);
    if (dom.dictationHintBtn) dom.dictationHintBtn.addEventListener("click", hintDictationBlank);
    if (dom.dictationRetryWrongBtn) dom.dictationRetryWrongBtn.addEventListener("click", retryWrongDictationBlanks);
    for (const btn of dom.dictationDifficultyBtns) {
      btn.addEventListener("click", () => {
        state.settings.dictationLevel = btn.dataset.dictationLevel || "standard";
        Storage.saveSettings(state.settings);
        renderDictation();
        announce(`已切换听写难度：${btn.textContent}`);
      });
    }
    // 中英笔译按钮
    if (dom.translationCheckBtn) dom.translationCheckBtn.addEventListener("click", checkTranslationAnswers);
    if (dom.translationRevealBtn) dom.translationRevealBtn.addEventListener("click", revealTranslationAnswers);
    if (dom.translationResetBtn) dom.translationResetBtn.addEventListener("click", resetTranslation);
    if (dom.translationHistoryToggle) dom.translationHistoryToggle.addEventListener("click", toggleTranslationHistory);
    if (dom.translationInput) {
      dom.translationInput.addEventListener("input", handleTranslationInput);
      dom.translationInput.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          checkTranslationAnswers();
        }
      });
    }
    // 课文原文显示模式（纯英文 / 中英对照）
    if (dom.origViewChips) {
      for (const chip of dom.origViewChips) {
        chip.addEventListener("click", () => {
          state.settings.originalView = chip.dataset.origView;
          Storage.saveSettings(state.settings);
          syncOrigViewChips(state.settings.originalView);
          if (dom.originalTextList) dom.originalTextList.dataset.view = state.settings.originalView;
        });
      }
    }

    // 翻译弹窗：点击外部 / Esc 关闭，滚动与缩放时跟随定位
    document.addEventListener("click", (e) => {
      if (!originalOpenSpan) return;
      if (dom.origPopover && dom.origPopover.contains(e.target)) return;
      if (e.target.closest && e.target.closest(".orig-sent")) return;
      hideOriginalPopover();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && originalOpenSpan) hideOriginalPopover();
    });
    const repositionOrigPopover = () => {
      if (originalOpenSpan && dom.origPopover && !dom.origPopover.hidden) {
        positionOrigPopover(originalOpenSpan);
      }
    };
    window.addEventListener("scroll", repositionOrigPopover, true);
    window.addEventListener("resize", repositionOrigPopover);

    // 本课语法笔记面板内：快捷打开当前单元总复习
    if (dom.openCurrentStageReviewBtn) {
      dom.openCurrentStageReviewBtn.addEventListener("click", () => {
        const unit = getUnitById(state.currentUnitId);
        const mod = MODULES.find((m) => m.id === unit.module);
        if (mod) openStageReview(mod);
      });
    }

    // 笔记自动保存
    dom.lessonNotesInput.addEventListener("input", () => {
      dom.notesSaveState.textContent = "保存中...";
      clearTimeout(state.notesSaveTimer);
      state.notesSaveTimer = setTimeout(() => {
        state.notes[state.currentUnitId] = dom.lessonNotesInput.value;
        Storage.saveNotes(state.notes);
        dom.notesSaveState.textContent = "已保存";
      }, 350);
    });

    // 自定义 LRC 保存与清除
    dom.saveCustomLrcBtn.addEventListener("click", async () => {
      const raw = dom.customLrcInput.value.trim();
      if (!raw) {
        announce("请输入字幕内容后再保存");
        return;
      }
      await Storage.idbPut(Storage.STORE_LRC, {
        unitId: state.currentUnitId,
        fileName: "custom.lrc",
        text: raw,
        updatedAt: Date.now()
      });
      state.idbLrcIds.add(state.currentUnitId);
      state.currentLrcRaw = raw;
      state.currentLrcLines = stripBoilerplateLines(Storage.parseLRC(raw));
      updateSourceModeUI();
      renderSentenceList();
      renderDictation();
      renderTranslation();
      updateGlobalStats();
      announce("已保存本课自定义字幕并更新精听与笔译区");
    });

    dom.clearCustomLrcBtn.addEventListener("click", async () => {
      await Storage.idbDelete(Storage.STORE_LRC, state.currentUnitId);
      state.idbLrcIds.delete(state.currentUnitId);
      await loadUnit(state.currentUnitId);
      announce("已恢复默认配套句型");
    });

    // 导入弹窗
    function openImportModal() {
      dom.importLog.hidden = true;
      updateGlobalStats();
      renderCoverageGrid();
      dom.importDialog.showModal();
    }

    dom.openImportBtn.addEventListener("click", openImportModal);
    dom.lessonQuickImportBtn.addEventListener("click", openImportModal);

    // 让 label 按钮也响应键盘 Enter/Space
    for (const lbl of document.querySelectorAll('label[tabindex="0"]')) {
      lbl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          const targetId = lbl.getAttribute("for");
          if (targetId) $(targetId)?.click();
        }
      });
    }

    dom.folderPickerInput.addEventListener("change", (e) => {
      importFileList(e.target.files, null);
      e.target.value = "";
    });
    dom.filesPickerInput.addEventListener("change", (e) => {
      importFileList(e.target.files, null);
      e.target.value = "";
    });
    dom.singleLessonAudioInput.addEventListener("change", (e) => {
      importFileList(e.target.files, state.currentUnitId);
      e.target.value = "";
    });

    dom.dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dom.dropZone.classList.add("is-dragover");
    });
    dom.dropZone.addEventListener("dragleave", () => {
      dom.dropZone.classList.remove("is-dragover");
    });
    dom.dropZone.addEventListener("drop", async (e) => {
      e.preventDefault();
      dom.dropZone.classList.remove("is-dragover");
      const files = await readDroppedEntries(e.dataTransfer);
      await importFileList(files, null);
    });

    dom.rescanFolderBtn.addEventListener("click", async () => {
      const res = await Storage.fetchLocalAudioManifest();
      state.manifestAudio = res.audioMap;
      state.manifestLrc = res.lrcMap;
      state.manifestSourceType = res.sourceType || null;
      const aCount = Object.keys(res.audioMap).length;
      const lCount = Object.keys(res.lrcMap).length;
      dom.importLog.hidden = false;
      if (!res.available) {
        dom.importLog.textContent = "未检测到 audio/manifest.json。若已将音频放入 audio/ 目录，请先运行项目根目录的 start-study-hub.ps1 启动本地服务，或直接使用上方按钮选择本地文件夹导入。";
      } else {
        dom.importLog.textContent = `已扫描 ./audio 目录：发现 ${aCount} 个音频文件、${lCount} 个 LRC 字幕文件。`;
      }
      updateGlobalStats();
      renderCoverageGrid();
      await loadUnit(state.currentUnitId);
    });

    dom.clearAllAudioBtn.addEventListener("click", async () => {
      if (!confirm("确定要清空浏览器 IndexedDB 中缓存的全部导入音频与字幕吗？（不会删除您硬盘上的原文件）")) return;
      await Storage.idbClearAll();
      state.idbAudioIds.clear();
      state.idbLrcIds.clear();
      dom.importLog.hidden = false;
      dom.importLog.textContent = "已清空浏览器离线音频缓存。";
      updateGlobalStats();
      renderCoverageGrid();
      await loadUnit(state.currentUnitId);
    });

    // 设置与快捷键弹窗
    dom.openSettingsBtn.addEventListener("click", () => {
      updateSystemThemeHint();
      syncThemeRadios();
      dom.autoScrollCheck.checked = Boolean(state.settings.autoScroll);
      if (dom.nce2VideoVersionSelect) {
        dom.nce2VideoVersionSelect.value = getActiveVideoVersion("nce2");
      }
      if (dom.cinemaAutoNextToggle) {
        dom.cinemaAutoNextToggle.checked = isCinemaAutoNextEnabled();
      }
      if (dom.cinemaLoopToggle) {
        dom.cinemaLoopToggle.checked = isCinemaLoopEnabled();
      }
      dom.settingsDialog.showModal();
    });

    if (dom.cinemaLoopToggle) {
      dom.cinemaLoopToggle.addEventListener("change", (e) => {
        setCinemaLoopEnabled(e.target.checked);
      });
    }

    if (dom.cinemaAutoNextToggle) {
      dom.cinemaAutoNextToggle.addEventListener("change", (e) => {
        state.settings.cinemaAutoNext = Boolean(e.target.checked);
        Storage.saveSettings(state.settings);
        if (!state.settings.cinemaAutoNext) {
          // 关闭时立即取消下一集预加载，避免后台继续下载
          if (cinema.open && cinema.mode === "video") resetCinemaNextPreload();
        }
        announce(state.settings.cinemaAutoNext
          ? "已开启短剧播完自动跳转下一集"
          : "已关闭短剧播完自动跳转下一集");
      });
    }

    if (dom.nce2VideoVersionSelect) {
      dom.nce2VideoVersionSelect.addEventListener("change", (e) => {
        const v = e.target.value === "old" ? "old" : "new";
        state.settings.nce2VideoVersion = v;
        Storage.saveSettings(state.settings);
        const unit = getUnitById(state.currentUnitId);
        if (cinema.open && unit) {
          // 已打开剧场时立即按新版本重开当前课，避免继续播旧版本
          const videos = getCinemaVideos(unit);
          const wasVideo = cinema.mode === "video";
          closeCinema({ keepPlaying: true });
          refreshCinemaEntry(unit);
          if (wasVideo && videos.length) openCinema();
        } else if (unit) {
          refreshCinemaEntry(unit);
        }
        announce(v === "new" ? "第二册电影已切换为新生成版（2K 原画 96 课）" : "第二册电影已切换为旧版（情景演绎 43 课）");
      });
    }

    dom.openShortcutsBtn.addEventListener("click", () => {
      dom.shortcutsDialog.showModal();
    });

    // 风格工坊弹窗与即时风格切换
    if (dom.openStyleBtn && dom.styleDialog) {
      dom.openStyleBtn.addEventListener("click", () => {
        syncThemeRadios();
        applyVisualStyle(getSavedVisualStyle(), false, true);
        dom.styleDialog.showModal();
      });
    }

    for (const card of dom.styleCards) {
      card.addEventListener("click", () => {
        const picked = card.dataset.stylePick;
        if (picked) applyVisualStyle(picked, true, false);
      });
    }

    for (const pill of dom.schemePills) {
      pill.addEventListener("click", () => {
        const picked = pill.dataset.schemePick;
        if (picked) applyColorScheme(picked, true);
      });
    }

    for (const r of dom.themeRadios) {
      r.addEventListener("change", () => {
        if (r.checked) applyColorScheme(r.value, true);
      });
    }

    dom.autoScrollCheck.addEventListener("change", (e) => {
      state.settings.autoScroll = e.target.checked;
      Storage.saveSettings(state.settings);
    });

    // 导出 / 导入学习进度备份（含三册进度、笔记、设置、翻译草稿/错误与学习成长数据）
    dom.exportProgressBtn.addEventListener("click", () => {
      const extraKeys = {};
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && /^nce[123]?-(?:study-(?:progress|notes|settings)-v1|translation-(?:errors-)?\d+)$/.test(k)) {
            extraKeys[k] = localStorage.getItem(k);
          }
        }
      } catch (e) {}
      const payload = {
        exportedAt: new Date().toISOString(),
        app: "NCE-Study-Hub",
        bookKey: BOOK.key,
        progress: state.progress,
        notes: state.notes,
        settings: state.settings,
        boost: (window.NCEBoost && window.NCEBoost.exportState) ? window.NCEBoost.exportState() : null,
        storageDump: extraKeys
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `nce-study-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      announce("全部学习进度与生词本备份已导出");
    });

    dom.importProgressInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (data.storageDump && typeof data.storageDump === "object") {
          for (const [k, v] of Object.entries(data.storageDump)) {
            if (typeof v === "string" && /^nce[123]?-(?:study-(?:progress|notes|settings)-v1|translation-(?:errors-)?\d+)$/.test(k)) {
              try { localStorage.setItem(k, v); } catch (err) {}
            }
          }
          state.progress = Storage.loadProgress();
          state.notes = Storage.loadNotes();
          state.settings = Storage.loadSettings();
        } else {
          if (data.progress && typeof data.progress === "object") {
            const units = data.progress.units && typeof data.progress.units === "object" ? data.progress.units : {};
            const lastUnitId = Number(data.progress.lastUnitId);
            state.progress = {
              lastUnitId: Number.isFinite(lastUnitId) && lastUnitId >= 1 ? Math.floor(lastUnitId) : 1,
              units
            };
            Storage.saveProgress(state.progress);
          }
          if (data.notes) {
            state.notes = data.notes;
            Storage.saveNotes(state.notes);
          }
          if (data.settings) {
            state.settings = Object.assign(state.settings, data.settings);
            Storage.saveSettings(state.settings);
          }
        }
        if (data.boost && window.NCEBoost && window.NCEBoost.importState) {
          window.NCEBoost.importState(data.boost);
        }
        await loadUnit(state.progress.lastUnitId || 1);
        announce("已成功导入学习进度备份");
      } catch (err) {
        alert("备份文件格式无效，无法导入。");
      }
      e.target.value = "";
    });

    // 全局键盘快捷键（输入框或弹窗打开时避让；空格避让聚焦中的按钮/链接，方向键避让 Tab 列表，
    // 避免劫持控件自身行为；字母快捷键与 [ ] 在按钮聚焦时仍可用）
    document.addEventListener("keydown", (e) => {
      const active = document.activeElement;
      const tag = active?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (active && active.isContentEditable) return;
      const openDialog = document.querySelector("dialog[open]");
      if (openDialog) {
        // 风格工坊内允许 T 键即时轮换风格（与工坊提示一致）；其他弹窗仍避让全部快捷键
        if (openDialog.id === "style-dialog" && e.key.toLowerCase() === "t" && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          cycleVisualStyle(e.shiftKey ? -1 : 1);
        }
        return;
      }
      const interactive = Boolean(active && active.closest && active.closest('button, a[href], summary, [role="button"], [role="tab"], [contenteditable="true"]'));
      if (e.code === "Space" && interactive) return;
      const onTab = Boolean(active && active.closest && active.closest('[role="tab"]'));
      if (onTab && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        dom.prevLineBtn.click();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        dom.nextLineBtn.click();
      } else if (e.key.toLowerCase() === "s") {
        setShadowMode(!state.shadowMode);
        announce(state.shadowMode ? "已开启影子跟读模式" : "已关闭影子跟读模式");
      } else if (e.key.toLowerCase() === "b") {
        const nextView = state.settings.viewMode === "blind" ? "bilingual" : "blind";
        const chip = dom.viewModeChips.find((c) => c.dataset.view === nextView);
        if (chip) chip.click();
      } else if (e.key.toLowerCase() === "t" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        cycleVisualStyle(e.shiftKey ? -1 : 1);
      } else if (e.key === "[") {
        if (state.currentUnitId > 1) loadUnit(state.currentUnitId - 1, true);
      } else if (e.key === "]") {
        if (state.currentUnitId < LESSONS.length) loadUnit(state.currentUnitId + 1, true);
      }
    });
  }

  /* ------------------------------------------------------------------------
     本课剧场 · Lesson Cinema
     - 自动检索 illustrations/<册别>/lessonNNN-sNN.jpg（无需手工维护清单）
     - 封面 = 本课第一张插画；全屏双帧交叉淡入，随音频 currentTime 切图
     ------------------------------------------------------------------------ */
  const CINEMA_CACHE_TTL = 10000;
  const CINEMA_CACHE_TTL_FOUND = 300000; // 已验证存在的分镜缓存 5 分钟，避免切回重复发 HEAD 探测
  const CINEMA_MAX_SCENES = 64;
  const CINEMA_CONTROLS_IDLE_MS = 3000;
  const CINEMA_SCENE_LEAD = 0; // 不提前切换：分镜时间就是台词开始时间（=上一句读完的时刻），音频读完才换画面
  const CINEMA_FADE_MS = 1600;    // 与 cinema.css 的 opacity transition 时长保持一致
  const CINEMA_FADE_CLEANUP_MS = 1950;
  const CINEMA_VEIL_MAX = 0.36;   // 过渡中点轻微压暗，柔化两图重叠与亮度跳变
  const CINEMA_AUTONEXT_PRELOAD_LEAD = 10; // 片尾前 10 秒开始预加载下一集，实现无感切换
  const CINEMA_AUTONEXT_FADE_MS = 450;     // 与 cinema.css 视频层交叉淡入淡出时长一致
  const cinemaSceneCache = new Map();
  const cinema = {
    open: false,
    opening: false,
    unitId: null,
    baseTitle: "",
    mode: "image",
    videos: [],
    videoIndex: 0,
    videoPositions: {},
    videoCandidates: [],
    videoPosters: [],
    videoCandidateIdx: 0,
    videoResumeTime: 0,
    videoWantPlay: false,
    videoLoadTimer: 0,
    videoStatusTimer: 0,
    videoSlot: 0,
    nextPreload: null,
    advanceToken: 0,
    scenesReady: false,
    imagePendingAutoplay: false,
    scenes: [],
    index: -1,
    layers: [],
    veil: 0,
    switchToken: 0,
    rafId: 0,
    wasPlayingBefore: false,
    playingUI: null,
    preload: new Map(),
    controlsTimerId: 0,
    rotateTipTimerId: 0
  };
  let cinemaEntryToken = 0;

  function cinemaDir() {
    const b = Book && Book.getBook ? Book.getBook() : null;
    return (b && b.key ? b.key : "NCE1").toLowerCase();
  }

  /* 插画资源源策略：默认走站点相对路径（本地/同源可直接展示）；
     相对路径取不到时，再回退到独立资源仓库的 Pages CDN。
     这里按册登记已迁移到资源仓库的册别及其 CDN 前缀；未登记的册只用相对路径。 */
  const CINEMA_ASSET_ORIGINS = {
    nce1: "https://dabingbigice.github.io/nce-assets/",
    nce2: "https://dabingbigice.github.io/nce2-assets/",
    nce3: "https://dabingbigice.github.io/nce3-assets/"
  };

  /* 去字幕背景图专用源：每课的背景幻灯片/入口封面使用 nosub 版本（无字幕压字，
     更适合作全页背景）。NCE1/NCE2/NCE3 都提供了 nosub 图集，分别放在各自资源仓库的
     illustrations/nosub/<册>/ 下；本地开发时也优先用站点相对路径的 nosub 目录。 */
  const NOSUB_ASSET_ORIGINS = {
    nce1: "https://dabingbigice.github.io/nce-assets/",
    nce2: "https://dabingbigice.github.io/nce2-assets/",
    nce3: "https://dabingbigice.github.io/nce3-assets/"
  };

  function cinemaSceneUrlFor(unit, sceneNo, prefix, base) {
    const lesson = String(unit.odd).padStart(3, "0");
    const scene = String(sceneNo).padStart(2, "0");
    return (base || "") + "illustrations/" + cinemaDir() + "/lesson" + lesson + "-" + (prefix || "s") + scene + ".jpg";
  }

  // 把一张分镜 url 转换为同名的去字幕背景图 url（仅改目录：.../nce1/ → .../nosub/nce1/）
  function nosubUrlFromSceneUrl(url) {
    if (!url) return url;
    const dir = cinemaDir();
    return url.replace("illustrations/" + dir + "/", "illustrations/nosub/" + dir + "/");
  }

  function cinemaSceneUrl(unit, sceneNo, prefix) {
    return cinemaSceneUrlFor(unit, sceneNo, prefix, "");
  }

  /* 合并分镜（-gNN）起始台词表：window.NCE_CINEMA_SCENE_START 由 js/cinema-map.js 提供，
     下标 = g 编号，值 = 该图覆盖的第一句台词序号。缺表时返回 null（回退旧的顺位逻辑）。 */
  function cinemaSceneStartMap(lessonNo) {
    const all = typeof window !== "undefined" ? window.NCE_CINEMA_SCENE_START : null;
    if (!all) return null;
    const bookMap = all[cinemaDir()];
    if (!bookMap) return null;
    const arr = bookMap[String(lessonNo)];
    return Array.isArray(arr) ? arr : null;
  }

  function probeCinemaUrl(url) {
    return fetch(url, { method: "HEAD", cache: "no-store" })
      .then((res) => res.ok)
      .catch(() => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = url;
      }));
  }

  function discoverCinemaScenes(unit) {
    const key = cinemaDir() + ":" + unit.odd;
    const cached = cinemaSceneCache.get(key);
    const ttl = (cached && cached.result && cached.result.length > 0) ? CINEMA_CACHE_TTL_FOUND : CINEMA_CACHE_TTL;
    if (cached && Date.now() - cached.at < ttl) return cached.promise;

    const lines = getActiveScriptLines();
    const contentCount = (lines || []).filter((l) =>
      l && l.time !== null && !/^Lesson\s+\d+$/i.test(String(l.en || "").trim())
    ).length;
    const maxScenes = Math.min(CINEMA_MAX_SCENES, Math.max(1, contentCount || (lines ? lines.length : 0) || 24));
    const entry = { at: Date.now(), done: false, result: [], promise: null };
    entry.promise = (async () => {
      try {
        // 资源源 × 前缀 组合探测：本地优先、CDN 次之。
        // 合并图册（NCE2/NCE3，有 cinema-map 映射表）优先 -g00：每张 g 图覆盖一段连续台词，
        //   起始句号取自映射表（不能按"第几张图"顺位，否则每遇多句合并图就会提前切图并累积漂移）；
        // 逐句图册（NCE1）优先 -s01：文件名序号本身就是起始句号。
        const origin = CINEMA_ASSET_ORIGINS[cinemaDir()] || null;
        const bases = origin ? ["", origin] : [""];
        const startMap = cinemaSceneStartMap(unit.odd);
        let base = null;
        let prefix = "s";
        let firstIdx = 1;
        for (const b of bases) {
          if (startMap) {
            if (await probeCinemaUrl(cinemaSceneUrlFor(unit, 0, "g", b))) {
              base = b; prefix = "g"; firstIdx = 0; break;
            }
            if (await probeCinemaUrl(cinemaSceneUrlFor(unit, 1, "s", b))) {
              base = b; prefix = "s"; firstIdx = 1; break;
            }
          } else {
            if (await probeCinemaUrl(cinemaSceneUrlFor(unit, 1, "s", b))) {
              base = b; prefix = "s"; firstIdx = 1; break;
            }
            if (await probeCinemaUrl(cinemaSceneUrlFor(unit, 0, "g", b))) {
              base = b; prefix = "g"; firstIdx = 0; break;
            }
          }
        }
        if (base === null) return [];

        // 单张分镜的起始台词序号：逐句图 = 文件名序号；合并图 = 映射表里的覆盖起点。
        const sceneStartOf = (n) => {
          if (prefix === "g" && startMap) {
            const v = Number(startMap[n]);
            if (Number.isFinite(v) && v >= 1) return v;
          }
          return n - firstIdx + 1;
        };

        const list = [{ s: sceneStartOf(firstIdx), url: cinemaSceneUrlFor(unit, firstIdx, prefix, base) }];
        const checks = [];
        const endIdx = firstIdx + maxScenes - 1;
        for (let n = firstIdx + 1; n <= endIdx; n++) {
          const url = cinemaSceneUrlFor(unit, n, prefix, base);
          checks.push(probeCinemaUrl(url).then((ok) => (ok ? { s: sceneStartOf(n), url } : null)));
        }
        const rest = (await Promise.all(checks)).filter(Boolean);
        rest.sort((a, b) => a.s - b.s);
        list.push(...rest);
        entry.result = list;
        return list;
      } catch (e) {
        entry.result = [];
        return [];
      } finally {
        entry.done = true;
      }
    })();
    cinemaSceneCache.set(key, entry);
    return entry.promise;
  }

  // 背景图专用分镜：与剧场分镜同序号，但指向 nosub 去字幕图集。
  // 逐张探测 nosub 是否存在，存在就用它，否则回退原图（带字幕），保证有背景可显示。
  const backdropSceneCache = new Map();
  function discoverBackdropScenes(unit, cinemaScenes) {
    const dir = cinemaDir();
    const key = dir + ":nosub:" + unit.odd;
    const cached = backdropSceneCache.get(key);
    if (cached && Date.now() - cached.at < CINEMA_CACHE_TTL) return cached.promise;
    if (!NOSUB_ASSET_ORIGINS[dir] || !cinemaScenes || !cinemaScenes.length) {
      return Promise.resolve(cinemaScenes || []);
    }
    const origin = NOSUB_ASSET_ORIGINS[dir];
    const entry = { at: Date.now(), promise: null };
    entry.promise = (async () => {
      const out = await Promise.all(cinemaScenes.map(async (sc) => {
        // 背景/封面只用 nosub 去字幕图：本地相对路径优先，CDN 次之。
        // 关键：nosub 图集每课只覆盖前几张分镜，缺失的场景绝不能回退到带字幕原图，
        // 否则背景轮播里会混入字幕。这里只返回 nosub 实际存在的场景。
        const localUrl = nosubUrlFromSceneUrl(sc.url);
        if (await probeCinemaUrl(localUrl)) return { s: sc.s, url: localUrl };
        const cdnUrl = origin + "illustrations/nosub/" + dir + "/" + localUrl.split("/").pop();
        if (await probeCinemaUrl(cdnUrl)) return { s: sc.s, url: cdnUrl };
        return null; // 该场景没有 nosub 版本 → 丢弃，不用带字幕原图
      }));
      const nosubScenes = out.filter(Boolean);
      // 极端兜底：整课 nosub 一张都取不到（如资源仓库临时故障）才用原图，保证有背景可显示。
      return nosubScenes.length ? nosubScenes : cinemaScenes;
    })();
    backdropSceneCache.set(key, entry);
    return entry.promise;
  }

  /* ------------------------------------------------------------------------
     背景深浅调节：用户滑块驱动 --lesson-scene-opacity，所有主题共用同一值
     ------------------------------------------------------------------------ */
  const BG_OPACITY_KEY = "nce-bg-opacity";
  const BG_OPACITY_TIP_KEY = "nce-bg-opacity-tip-seen";
  const BG_OPACITY_DEFAULT = 1; // 默认 100% 全显示插画；用户可在顶栏滑块自行调低

  function loadBgOpacity() {
    try {
      const raw = localStorage.getItem(BG_OPACITY_KEY);
      if (raw === null || raw === "") return BG_OPACITY_DEFAULT;
      const v = Number(raw);
      return Number.isFinite(v) ? Math.min(1, Math.max(0.2, v)) : BG_OPACITY_DEFAULT;
    } catch (e) {
      return BG_OPACITY_DEFAULT;
    }
  }

  function applyBgOpacity(v, persist = false) {
    const value = Math.min(1, Math.max(0.2, Number(v) || BG_OPACITY_DEFAULT));
    document.documentElement.style.setProperty("--lesson-scene-opacity", String(value));
    if (dom.bgOpacitySlider) dom.bgOpacitySlider.value = String(value);
    if (dom.bgOpacityValue) dom.bgOpacityValue.textContent = Math.round(value * 100) + "%";
    if (persist) {
      try { localStorage.setItem(BG_OPACITY_KEY, String(value)); } catch (e) {}
    }
  }

  function hideBgOpacityTip() {
    try { localStorage.setItem(BG_OPACITY_TIP_KEY, "1"); } catch (e) {}
    if (dom.bgOpacityTip) dom.bgOpacityTip.hidden = true;
  }

  function setupBgOpacityControl() {
    applyBgOpacity(loadBgOpacity(), false);
    if (!dom.bgOpacitySlider) return;
    dom.bgOpacitySlider.addEventListener("input", (e) => {
      applyBgOpacity(e.target.value, true);
      hideBgOpacityTip(); // 用户一旦自己调节，说明已了解此控件，不再提示
    });

    // 引导提示：默认 100% 时首次显示，提示用户可自行调低背景深浅
    let tipSeen = false;
    let hasCustom = false;
    try {
      tipSeen = localStorage.getItem(BG_OPACITY_TIP_KEY) === "1";
      hasCustom = localStorage.getItem(BG_OPACITY_KEY) !== null;
    } catch (e) {}
    if (dom.bgOpacityTip) {
      dom.bgOpacityTip.hidden = tipSeen || hasCustom;
      if (dom.bgOpacityTipClose) {
        dom.bgOpacityTipClose.addEventListener("click", (e) => {
          e.preventDefault();
          hideBgOpacityTip();
        });
      }
    }
  }

  /* ------------------------------------------------------------------------
     背景图自动切换间隔：滑块 20–60 秒，默认 60 秒；设置弹窗滑块实时生效
     ------------------------------------------------------------------------ */
  const BG_INTERVAL_KEY = "nce-bg-interval";
  const BG_INTERVAL_MIN = 20;
  const BG_INTERVAL_MAX = 60;
  const BG_INTERVAL_STEP = 5;
  const BG_INTERVAL_DEFAULT = 60;
  let lessonSceneIntervalMs = BG_INTERVAL_DEFAULT * 1000;

  function normalizeBgInterval(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return BG_INTERVAL_DEFAULT;
    const clamped = Math.min(BG_INTERVAL_MAX, Math.max(BG_INTERVAL_MIN, n));
    return Math.round((clamped - BG_INTERVAL_MIN) / BG_INTERVAL_STEP) * BG_INTERVAL_STEP + BG_INTERVAL_MIN;
  }

  function loadBgInterval() {
    try {
      const raw = localStorage.getItem(BG_INTERVAL_KEY);
      if (raw === null || raw === "") return BG_INTERVAL_DEFAULT;
      return normalizeBgInterval(raw);
    } catch (e) {
      return BG_INTERVAL_DEFAULT;
    }
  }

  function applyBgInterval(v, persist = false) {
    const sec = normalizeBgInterval(v);
    lessonSceneIntervalMs = sec * 1000;
    if (dom.bgIntervalSlider) dom.bgIntervalSlider.value = String(sec);
    if (dom.bgIntervalValue) dom.bgIntervalValue.textContent = sec + "s";
    if (dom.bgIntervalDialogSlider) dom.bgIntervalDialogSlider.value = String(sec);
    if (dom.bgIntervalDialogValue) dom.bgIntervalDialogValue.textContent = sec + " 秒";
    if (persist) {
      try { localStorage.setItem(BG_INTERVAL_KEY, String(sec)); } catch (e) {}
    }
    // 当前有等待中的背景切换定时器时立即按新间隔重排
    rescheduleLessonSceneInterval();
  }

  function setupBgIntervalControl() {
    applyBgInterval(loadBgInterval(), false);
    const bind = (el) => {
      if (!el) return;
      el.addEventListener("input", (e) => applyBgInterval(e.target.value, true));
    };
    bind(dom.bgIntervalSlider);
    bind(dom.bgIntervalDialogSlider);
  }

  /* ------------------------------------------------------------------------
     背景图自动播放开关（默认开启，localStorage 持久化）
     关闭：立即停止轮播定时器，保留当前背景画面不再切换；重新开启后按间隔续播
     ------------------------------------------------------------------------ */
  const BG_AUTOPLAY_KEY = "nce-bg-autoplay";
  let bgAutoplayEnabled = true;

  function loadBgAutoplay() {
    try {
      const raw = localStorage.getItem(BG_AUTOPLAY_KEY);
      if (raw === "0") return false;
      if (raw === "1") return true;
    } catch (e) {}
    return true;
  }

  // 仅有等待中的轮播任务且背景处于激活态时才续排定时器（切课时由 startLessonSceneBackdrop 重新起轮）
  function startLessonSceneTimer() {
    if (!lessonScene.step || lessonScene.timerId || !bgAutoplayEnabled) return;
    if (!document.documentElement.classList.contains("has-lesson-scene")) return;
    lessonScene.timerId = setTimeout(lessonScene.step, lessonSceneIntervalMs);
  }

  function applyBgAutoplay(on, persist = false) {
    bgAutoplayEnabled = on !== false;
    if (dom.bgAutoplayToggle) dom.bgAutoplayToggle.checked = bgAutoplayEnabled;
    if (persist) {
      try { localStorage.setItem(BG_AUTOPLAY_KEY, bgAutoplayEnabled ? "1" : "0"); } catch (e) {}
    }
    if (!bgAutoplayEnabled) {
      clearTimeout(lessonScene.timerId);
      lessonScene.timerId = 0;
    } else {
      startLessonSceneTimer();
    }
  }

  function setupBgAutoplayControl() {
    applyBgAutoplay(loadBgAutoplay(), false);
    if (!dom.bgAutoplayToggle) return;
    dom.bgAutoplayToggle.addEventListener("change", (e) => {
      applyBgAutoplay(e.target.checked, true);
    });
  }

  /* ------------------------------------------------------------------------
     全页背景幻灯片：复用课文分镜，柔和交叉淡入铺满整个页面（像电影一样切换）
     ------------------------------------------------------------------------ */
  const lessonScene = { token: 0, timerId: 0, front: null, step: null };

  // 随机挑一张分镜；exclude >= 0 时避开当前这张，避免"随机"到同一图看起来没切换
  function pickRandomSceneIndex(length, exclude = -1) {
    if (length <= 0) return -1;
    if (length === 1 || exclude < 0) return Math.floor(Math.random() * length);
    let i = Math.floor(Math.random() * (length - 1));
    if (i >= exclude) i += 1;
    return i;
  }

  function stopLessonSceneBackdrop() {
    lessonScene.token++;
    clearTimeout(lessonScene.timerId);
    lessonScene.timerId = 0;
    lessonScene.step = null;
    [dom.lessonSceneFrameA, dom.lessonSceneFrameB].forEach((img) => {
      if (!img) return;
      img.classList.remove("is-visible");
      img.removeAttribute("src");
    });
    if (dom.lessonSceneBackdrop) dom.lessonSceneBackdrop.classList.remove("is-active");
    document.documentElement.classList.remove("has-lesson-scene");
    lessonScene.front = null;
  }

  // 调整切换间隔时：若当前有等待中的轮播定时器就立即按新间隔重排；
  // 若正处在本轮切图 await 中（timerId 已清零），等它结束时自然会用最新间隔
  function rescheduleLessonSceneInterval() {
    if (!lessonScene.timerId || !lessonScene.step) return;
    clearTimeout(lessonScene.timerId);
    lessonScene.timerId = setTimeout(lessonScene.step, lessonSceneIntervalMs);
  }

  async function startLessonSceneBackdrop(scenes, unitId) {
    const layers = [dom.lessonSceneFrameA, dom.lessonSceneFrameB].filter(Boolean);
    if (!dom.lessonSceneBackdrop || !layers.length || !scenes.length) return;
    const token = ++lessonScene.token;
    clearTimeout(lessonScene.timerId);
    lessonScene.timerId = 0;
    lessonScene.step = null;

    // 随机选一张作为初始背景，不再固定第 0 张
    let index = pickRandomSceneIndex(scenes.length);
    let front = layers[0];
    const ok = await prepareCinemaFrame(front, scenes[index].url);
    if (!ok || token !== lessonScene.token || state.currentUnitId !== unitId) return;
    void front.offsetWidth;
    front.classList.add("is-visible");
    lessonScene.front = front;
    dom.lessonSceneBackdrop.classList.add("is-active");
    document.documentElement.classList.add("has-lesson-scene");

    if (scenes.length < 2) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const step = async () => {
      lessonScene.timerId = 0;
      if (token !== lessonScene.token || state.currentUnitId !== unitId) return;
      if (!bgAutoplayEnabled) return;
      // 打开剧场时暂停背景切换，避免两层动画叠加
      if (!document.hidden && !cinema.open) {
        // 随机切换到另一张（避开当前这张）
        index = pickRandomSceneIndex(scenes.length, index);
        const incoming = front === layers[0] ? layers[1] : layers[0];
        const outgoing = front;
        incoming.classList.remove("is-visible");
        const loaded = await prepareCinemaFrame(incoming, scenes[index].url);
        if (loaded && token === lessonScene.token && state.currentUnitId === unitId && bgAutoplayEnabled) {
          void incoming.offsetWidth;
          incoming.classList.add("is-visible");
          front = incoming;
          lessonScene.front = front;
          setTimeout(() => {
            if (token === lessonScene.token && front !== outgoing) outgoing.classList.remove("is-visible");
          }, 1700);
        }
      }
      if (token === lessonScene.token && bgAutoplayEnabled) lessonScene.timerId = setTimeout(lessonScene.step, lessonSceneIntervalMs);
    };
    lessonScene.step = step;
    if (bgAutoplayEnabled) lessonScene.timerId = setTimeout(lessonScene.step, lessonSceneIntervalMs);
  }

  const CINEMA_COVER_INTERVAL = 4200;
  const cinemaCover = { timerId: 0 };

  function stopCinemaCover() {
    clearTimeout(cinemaCover.timerId);
    cinemaCover.timerId = 0;
    [dom.cinemaEntryCover, dom.cinemaEntryCoverB].forEach((img) => {
      if (!img) return;
      img.classList.remove("is-visible");
      img.removeAttribute("src");
    });
  }

  async function startCinemaCover(scenes, token, unitId) {
    const layers = [dom.cinemaEntryCover, dom.cinemaEntryCoverB].filter(Boolean);
    if (!layers.length || !scenes.length) return;
    // 随机选一张作为初始封面，不再固定第 0 张
    let index = pickRandomSceneIndex(scenes.length);
    let front = layers[0];
    const ok = await prepareCinemaFrame(front, scenes[index].url);
    if (!ok || token !== cinemaEntryToken || state.currentUnitId !== unitId) return;
    void front.offsetWidth;
    front.classList.add("is-visible");
    if (scenes.length < 2) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const step = async () => {
      if (token !== cinemaEntryToken || state.currentUnitId !== unitId) return;
      if (!document.hidden && !cinema.open) {
        // 随机切换到另一张（避开当前这张）
        index = pickRandomSceneIndex(scenes.length, index);
        const incoming = front === layers[0] ? layers[1] : layers[0];
        const outgoing = front;
        incoming.classList.remove("is-visible");
        const loaded = await prepareCinemaFrame(incoming, scenes[index].url);
        if (loaded && token === cinemaEntryToken && state.currentUnitId === unitId) {
          void incoming.offsetWidth;
          incoming.classList.add("is-visible");
          front = incoming;
          setTimeout(() => {
            if (token === cinemaEntryToken && front !== outgoing) outgoing.classList.remove("is-visible");
          }, 1350);
        }
      }
      if (token === cinemaEntryToken) cinemaCover.timerId = setTimeout(step, CINEMA_COVER_INTERVAL);
    };
    cinemaCover.timerId = setTimeout(step, CINEMA_COVER_INTERVAL);
  }

  async function refreshCinemaEntry(unit) {
    if (!dom.cinemaEntry) return;
    const token = ++cinemaEntryToken;
    const videos = getCinemaVideos(unit);
    const hasVideo = videos.length > 0;
    stopCinemaCover();
    stopLessonSceneBackdrop();
    dom.cinemaEntry.classList.remove("has-cover", "is-empty", "has-video");
    if (hasVideo) dom.cinemaEntry.classList.add("has-video");
    if (dom.cinemaEntryTitle) {
      dom.cinemaEntryTitle.textContent = hasVideo ? "观看本课电影 · 短剧在线放映" : "跟着录音，走进课文画面";
    }
    dom.cinemaEntry.classList.add("is-loading");
    dom.cinemaEntryMeta.textContent = hasVideo
      ? `${videos.length} 个短视频版本 · 点击观看，可切换图片`
      : "正在检索本课分镜…";
    dom.cinemaEntry.setAttribute("aria-label", hasVideo
      ? `观看本课电影：${lessonLabel(unit)} ${unit.titleEn}，含 ${videos.length} 个短视频版本`
      : "本课图片剧场加载中");

    try {
      const scenes = await discoverCinemaScenes(unit);
      if (token !== cinemaEntryToken || state.currentUnitId !== unit.id) return;
      if (scenes.length) {
        dom.cinemaEntry.classList.add("has-cover");
        dom.cinemaEntryMeta.textContent = hasVideo
          ? `${videos.length} 个短视频版本 · ${scenes.length} 张分镜可切换`
          : `${scenes.length} 张电影分镜 · 跟随录音图片放映`;
        dom.cinemaEntry.setAttribute("aria-label", hasVideo
          ? `播放本课剧场：${lessonLabel(unit)} ${unit.titleEn}，${videos.length} 个短视频版本或 ${scenes.length} 张图片分镜`
          : `播放本课图片剧场：${lessonLabel(unit)} ${unit.titleEn}，共 ${scenes.length} 张分镜`);
        // 封面与全页背景使用去字幕版图集（nosub），剧场放映仍用带字幕原图。
        const backdropScenes = await discoverBackdropScenes(unit, scenes);
        if (token !== cinemaEntryToken || state.currentUnitId !== unit.id) return;
        startCinemaCover(backdropScenes, token, unit.id);
        startLessonSceneBackdrop(backdropScenes, unit.id);
      } else if (hasVideo) {
        dom.cinemaEntryMeta.textContent = `${videos.length} 个短视频版本 · 点击观看本课电影`;
        dom.cinemaEntry.setAttribute("aria-label", `观看本课短视频电影：${lessonLabel(unit)} ${unit.titleEn}`);
      } else {
        dom.cinemaEntry.classList.add("is-empty");
        dom.cinemaEntryMeta.textContent = "本课画面制作中 · 生成后将自动出现封面";
        dom.cinemaEntry.setAttribute("aria-label", "本课剧场画面制作中");
      }
    } catch (e) {
      if (token !== cinemaEntryToken) return;
      if (hasVideo) {
        dom.cinemaEntryMeta.textContent = `${videos.length} 个短视频版本 · 点击观看本课电影`;
        return;
      }
      dom.cinemaEntry.classList.add("is-empty");
      dom.cinemaEntryMeta.textContent = "本课剧场暂时无法加载";
      dom.cinemaEntry.setAttribute("aria-label", "本课剧场暂时无法加载");
    } finally {
      if (token === cinemaEntryToken) dom.cinemaEntry.classList.remove("is-loading");
    }
  }

  /* ------------------------------------------------------------------------
     在线观影（短视频电影）与图片放映双模式
     - 有匹配短视频：点击观看默认进入电影模式，播放短视频自带原声（自动暂停课文录音）
     - 无匹配短视频：默认图片放映；点击「电影」给出提示并保持图片模式
     - 进度条下方提供「图片 / 电影」切换；同课多版本提供「换一版」
     ------------------------------------------------------------------------ */
  // 短剧播完自动跳转下一集：默认开启，可在设置中关闭
  function isCinemaAutoNextEnabled() {
    return !(state.settings && state.settings.cinemaAutoNext === false);
  }

  // 短剧默认循环播放：默认关闭，可在设置中开启；开启后播完自动重播本课，不跳转下一集
  function isCinemaLoopEnabled() {
    return Boolean(state.settings && state.settings.cinemaLoop === true);
  }

  // 第二册Film版本：默认新生成版（2K 原画 96 课），可在设置中切回旧版（情景演绎 43 课）
  function getActiveVideoVersion(bookDir) {
    if (bookDir === "nce2") {
      const v = state.settings && state.settings.nce2VideoVersion;
      return v === "old" ? "old" : "new";
    }
    return "old";
  }

  function getActiveVideoVersionPack(bookDir) {
    if (typeof window === "undefined") return null;
    const ver = getActiveVideoVersion(bookDir);
    const versions = window.NCE_VIDEO_VERSIONS;
    return (ver === "new" && versions && versions[bookDir] && versions[bookDir].new) || null;
  }

  function getCinemaVideos(unit) {
    if (!unit || typeof window === "undefined") return [];
    const bookDir = cinemaDir();
    const pack = getActiveVideoVersionPack(bookDir);
    const bookMap = pack ? pack.map : (window.NCE_VIDEO_MAP && window.NCE_VIDEO_MAP[bookDir]);
    if (!bookMap) return [];
    const list = bookMap[String(unit.odd)];
    return Array.isArray(list) ? list.slice() : [];
  }

  // 双视频层：active 层负责当前播放，standby 层预加载下一集；切换时交叉淡入淡出
  function activeCinemaVideo() {
    if (cinema.videoSlot === 1 && dom.cinemaVideoNext) return dom.cinemaVideoNext;
    return dom.cinemaVideo;
  }

  function standbyCinemaVideo() {
    if (cinema.videoSlot === 1) return dom.cinemaVideo;
    return dom.cinemaVideoNext || dom.cinemaVideo;
  }

  // 把「默认循环播放」同步到当前正在播放的视频层
  function applyCinemaLoopToActiveVideo() {
    const v = activeCinemaVideo();
    if (v) v.loop = isCinemaLoopEnabled();
  }

  // 设置开关与剧场循环按钮共用：切换并持久化「默认循环播放」
  function setCinemaLoopEnabled(on) {
    state.settings.cinemaLoop = Boolean(on);
    Storage.saveSettings(state.settings);
    if (dom.cinemaLoopToggle) dom.cinemaLoopToggle.checked = state.settings.cinemaLoop;
    applyCinemaLoopToActiveVideo();
    if (state.settings.cinemaLoop) {
      // 开启循环后取消下一集预加载，避免后台继续下载
      if (cinema.open && cinema.mode === "video") resetCinemaNextPreload();
    }
    if (cinema.open) {
      syncCinemaModeChrome();
      if (cinema.mode === "video") {
        const v = activeCinemaVideo();
        if (state.settings.cinemaLoop && v && v.ended) {
          try { v.currentTime = 0; } catch (e) {}
          cinema.videoWantPlay = true;
          const p = v.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
        setCinemaStatus(defaultCinemaStatusText());
      }
    }
    announce(state.settings.cinemaLoop ? "已开启短剧循环播放" : "已关闭短剧循环播放");
  }

  // 找到本册当前课之后下一集「有短视频」的课文；最后一集播完后回到第一集继续连播
  function findNextCinemaUnit(unitId) {
    const idx = LESSONS.findIndex((u) => u.id === unitId);
    if (idx < 0) return null;
    for (let step = 1; step <= LESSONS.length; step++) {
      const wrapped = idx + step >= LESSONS.length;
      const unit = LESSONS[(idx + step) % LESSONS.length];
      const videos = getCinemaVideos(unit);
      if (videos.length) return { unit, videos, wrapped };
    }
    return null;
  }

  function resetCinemaNextPreload() {
    cinema.nextPreload = null;
    const s = standbyCinemaVideo();
    if (!s) return;
    s.classList.remove("is-enter", "is-leaving");
    s.classList.add("is-standby");
    try { s.pause(); } catch (e) {}
    s.removeAttribute("src");
    s.removeAttribute("poster");
    try { s.load(); } catch (e) {}
  }

  function preloadNextCinemaVideo() {
    if (!cinema.open || cinema.mode !== "video") return;
    const target = findNextCinemaUnit(cinema.unitId);
    if (!target) return;
    const s = standbyCinemaVideo();
    const item = target.videos[0];
    if (!s || !item) return;
    // 同一目标只预加载一次（失败也不在每一帧重复重试）
    if (cinema.nextPreload && cinema.nextPreload.unitId === target.unit.id) return;
    const bases = cinemaVideoCandidateBases(item);
    const candidates = bases.map((b) => b + item.src);
    const posters = bases.map((b) => b + (item.poster || ""));
    if (!candidates.length) return;
    cinema.nextPreload = {
      unitId: target.unit.id,
      wrapped: target.wrapped,
      videos: target.videos,
      item,
      candidates,
      posters,
      candidateIdx: 0,
      ready: false,
      failed: false
    };
    s.classList.remove("is-enter", "is-leaving");
    s.classList.add("is-standby");
    s.hidden = false;
    s.preload = "auto";
    if (posters[0]) s.poster = posters[0];
    else s.removeAttribute("poster");
    s.src = candidates[0];
    try { s.load(); } catch (e) {}
  }

  function handleCinemaPreloadFailure() {
    const pre = cinema.nextPreload;
    const s = standbyCinemaVideo();
    if (!pre || !s || pre.failed) return;
    if (pre.candidateIdx + 1 < pre.candidates.length) {
      pre.candidateIdx++;
      const poster = pre.posters[pre.candidateIdx];
      if (poster) s.poster = poster;
      else s.removeAttribute("poster");
      s.src = pre.candidates[pre.candidateIdx];
      try { s.load(); } catch (e) {}
      return;
    }
    pre.failed = true;
  }

  function isLocalCinemaPage() {
    try {
      return location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    } catch (e) {
      return false;
    }
  }

  // 本地开发优先本地镜像、云端 CDN 兜底；线上优先 GitHub Pages CDN、本地路径最后兜底
  function cinemaVideoCandidateBases(item) {
    const bookDir = cinemaDir();
    const pack = getActiveVideoVersionPack(bookDir);
    const cdnAll = pack && Array.isArray(pack.cdn) ? pack.cdn
      : ((typeof window !== "undefined" && Array.isArray(window.NCE_VIDEO_CDN)) ? window.NCE_VIDEO_CDN : []);
    const localAll = pack ? { [bookDir]: pack.local || "" }
      : ((typeof window !== "undefined" && window.NCE_VIDEO_LOCAL) ? window.NCE_VIDEO_LOCAL : {});
    const rIdx = Math.max(0, Number(item && item.r) || 0);
    const cdn = cdnAll[rIdx] || cdnAll[0] || "";
    const local = localAll[bookDir] || "";
    const bases = isLocalCinemaPage() ? [local, cdn] : [cdn, local];
    return bases.filter((b, i, arr) => Boolean(b) && arr.indexOf(b) === i);
  }

  function defaultCinemaStatusText() {
    if (cinema.mode === "video") {
      const item = cinema.videos[cinema.videoIndex];
      if (!item) return "";
      return `${item.source} · ${item.tag}${isCinemaLoopEnabled() ? " · 循环播放" : ""}`;
    }
    return cinema.videos.length ? "图片放映 · 与课文录音同步" : "本课暂无短视频 · 图片放映";
  }

  function setCinemaStatus(text, autoClearMs = 0) {
    if (!dom.cinemaModeStatus) return;
    dom.cinemaModeStatus.textContent = text || "";
    clearTimeout(cinema.videoStatusTimer);
    cinema.videoStatusTimer = 0;
    if (text && autoClearMs > 0) {
      cinema.videoStatusTimer = setTimeout(() => {
        cinema.videoStatusTimer = 0;
        if (cinema.open && dom.cinemaModeStatus && dom.cinemaModeStatus.textContent === text) {
          dom.cinemaModeStatus.textContent = defaultCinemaStatusText();
        }
      }, autoClearMs);
    }
  }

  function isCinemaPlaying() {
    if (!cinema.open) return false;
    if (cinema.mode === "video") {
      const v = activeCinemaVideo();
      return Boolean(v && !v.paused && !v.ended);
    }
    return state.sourceMode === "official" && dom.audio && !dom.audio.paused && !dom.audio.ended;
  }

  function updateCinemaVideoCounter() {
    if (!dom.cinemaCounter) return;
    if (cinema.videos.length > 1) {
      dom.cinemaCounter.textContent = `版本 ${cinema.videoIndex + 1}/${cinema.videos.length}`;
    } else {
      dom.cinemaCounter.textContent = "短视频";
    }
  }

  function syncCinemaModeChrome() {
    const isVideo = cinema.mode === "video";
    if (dom.cinemaDialog) dom.cinemaDialog.classList.toggle("is-video-mode", isVideo);
    if (dom.cinemaVideo) dom.cinemaVideo.hidden = !isVideo;
    if (dom.cinemaVideoNext) dom.cinemaVideoNext.hidden = !isVideo;
    for (const [btn, active] of [[dom.cinemaModeImageBtn, !isVideo], [dom.cinemaModeVideoBtn, isVideo]]) {
      if (!btn) continue;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    if (dom.cinemaKicker) {
      dom.cinemaKicker.textContent = isVideo ? "LESSON CINEMA · 在线观影" : "LESSON CINEMA · 图片剧场";
    }
    const hasMulti = isVideo && cinema.videos.length > 1;
    if (dom.cinemaVersionBtn) {
      dom.cinemaVersionBtn.hidden = !hasMulti;
      if (hasMulti) {
        const item = cinema.videos[cinema.videoIndex] || {};
        dom.cinemaVersionBtn.textContent = `版本 ${cinema.videoIndex + 1}/${cinema.videos.length} · 换一版`;
        dom.cinemaVersionBtn.title = `当前：${item.source || ""} · ${item.tag || ""}（点击切换本课其他版本）`;
        dom.cinemaVersionBtn.setAttribute("aria-label", `切换视频版本，当前第 ${cinema.videoIndex + 1} 版，共 ${cinema.videos.length} 版`);
      }
    }
    if (dom.cinemaLoopBtn) {
      const loop = isCinemaLoopEnabled();
      dom.cinemaLoopBtn.hidden = !isVideo || !cinema.videos.length;
      dom.cinemaLoopBtn.classList.toggle("is-active", loop);
      dom.cinemaLoopBtn.setAttribute("aria-pressed", String(loop));
      dom.cinemaLoopBtn.textContent = loop ? "循环中" : "循环播放";
      dom.cinemaLoopBtn.title = loop
        ? "循环播放已开启：播完自动重播本课（点击关闭）"
        : "循环播放已关闭：播完按设置自动跳转下一集或停留（点击开启）";
      dom.cinemaLoopBtn.setAttribute("aria-label", loop ? "关闭循环播放" : "开启循环播放");
    }
  }

  function applyCinemaVideoCandidate() {
    const v = activeCinemaVideo();
    if (!v || !cinema.open || cinema.mode !== "video") return;
    const src = cinema.videoCandidates[cinema.videoCandidateIdx] || "";
    const poster = cinema.videoPosters[cinema.videoCandidateIdx] || "";
    clearTimeout(cinema.videoLoadTimer);
    cinema.videoLoadTimer = 0;
    if (!src) return;
    if (poster) v.poster = poster;
    else v.removeAttribute("poster");
    v.loop = isCinemaLoopEnabled();
    if (v.getAttribute("src") !== src) v.src = src;
    try { v.load(); } catch (e) {}
    if (cinema.videoWantPlay) {
      const p = v.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          if (cinema.open && cinema.mode === "video" && v.paused) {
            cinema.videoWantPlay = false;
            setCinemaStatus("视频已就绪，点击播放按钮开始观看");
            showCinemaControls(false);
          }
        });
      }
    }
    // 弱网兜底：18 秒内仍未出画面则切备用线路或回退图片放映
    cinema.videoLoadTimer = setTimeout(() => {
      cinema.videoLoadTimer = 0;
      if (cinema.open && cinema.mode === "video" && v.readyState < 2) handleCinemaVideoFailure();
    }, 18000);
  }

  function loadCurrentCinemaVideo({ resumeTime = 0, autoplay = true } = {}) {
    const item = cinema.videos[cinema.videoIndex];
    const v = activeCinemaVideo();
    if (!item || !v) return;
    const bases = cinemaVideoCandidateBases(item);
    cinema.videoCandidates = bases.map((b) => b + item.src);
    cinema.videoPosters = bases.map((b) => b + item.poster);
    cinema.videoCandidateIdx = 0;
    cinema.videoResumeTime = Math.max(0, Number(resumeTime) || 0);
    cinema.videoWantPlay = Boolean(autoplay);
    v.pause();
    applyCinemaVideoCandidate();
    updateCinemaVideoCounter();
    cinema.playingUI = null;
    syncCinemaUI();
  }

  function handleCinemaVideoFailure() {
    if (!cinema.open || cinema.mode !== "video") return;
    clearTimeout(cinema.videoLoadTimer);
    cinema.videoLoadTimer = 0;
    const v = activeCinemaVideo();
    const pos = v && Number.isFinite(v.currentTime) ? v.currentTime : 0;
    if (cinema.videoCandidateIdx + 1 < cinema.videoCandidates.length) {
      cinema.videoCandidateIdx++;
      cinema.videoResumeTime = pos;
      setCinemaStatus("当前线路加载失败，正在切换备用线路…");
      applyCinemaVideoCandidate();
      return;
    }
    // 所有视频线路均失败：绝不黑屏，自动回退到图片放映
    enterCinemaImageMode({ autoplay: true });
    setCinemaStatus("短视频暂时无法加载，已为你切换图片放映", 6000);
  }

  function enterCinemaVideoMode({ autoplay = true } = {}) {
    if (!cinema.open) return false;
    if (!cinema.videos.length) {
      // 课文没有视频：切换到图片放映并明确告知
      enterCinemaImageMode({ autoplay });
      setCinemaStatus("本课暂无匹配短视频 · 已切换为图片放映", 5000);
      return false;
    }
    // 先停课文录音与 TTS，避免与视频原声混音
    stopAllPlayback();
    cinema.mode = "video";
    cinema.imagePendingAutoplay = false;
    cinema.playingUI = null;
    resetCinemaNextPreload();
    const active = activeCinemaVideo();
    if (active) active.classList.remove("is-standby", "is-enter", "is-leaving");
    applyCinemaLoopToActiveVideo();
    syncCinemaModeChrome();
    updateCinemaVideoCounter();
    const item = cinema.videos[cinema.videoIndex];
    const dur = Number(item.duration) || 0;
    let pos = Number(cinema.videoPositions[item.id]) || 0;
    if (pos >= dur - 1.2) pos = 0;
    setCinemaStatus(defaultCinemaStatusText());
    loadCurrentCinemaVideo({ resumeTime: pos, autoplay });
    showCinemaControls(autoplay);
    return true;
  }

  function ensureCinemaScenes(unit) {
    if (!unit) return Promise.resolve([]);
    return discoverCinemaScenes(unit).then((scenes) => {
      if (!cinema.open || cinema.unitId !== unit.id) return [];
      const timeline = (scenes && scenes.length) ? buildCinemaTimeline(scenes) : [];
      cinema.scenes = timeline.some((s) => s.time !== null) ? timeline : [];
      cinema.scenesReady = cinema.scenes.length > 0;
      if (cinema.mode === "image" && cinema.scenesReady) {
        cinema.imagePendingAutoplay = false;
        showCinemaScene(0);
        setCinemaStatus(defaultCinemaStatusText());
        if (state.sourceMode === "official" && state.currentAudioUrl && dom.audio.paused) {
          if (dom.audio.ended) { try { dom.audio.currentTime = 0; } catch (e) {} }
          playOfficial({ quiet: true });
        }
        showCinemaControls(true);
      } else if (cinema.mode === "image" && !cinema.scenesReady) {
        dom.cinemaCounter.textContent = "暂无分镜";
        setCinemaStatus("本课图片分镜尚未生成，可切回电影观看");
      }
      return cinema.scenes;
    }).catch(() => []);
  }

  function enterCinemaImageMode({ autoplay = true } = {}) {
    if (!cinema.open) return false;
    const v = activeCinemaVideo();
    const curItem = cinema.videos[cinema.videoIndex];
    if (v && curItem && Number.isFinite(v.currentTime)) {
      cinema.videoPositions[curItem.id] = v.currentTime;
    }
    cinema.videoWantPlay = false;
    if (v) v.pause();
    resetCinemaNextPreload();
    clearTimeout(cinema.videoLoadTimer);
    cinema.videoLoadTimer = 0;

    cinema.mode = "image";
    cinema.playingUI = null;
    syncCinemaModeChrome();
    if (cinema.baseTitle) dom.cinemaTitle.textContent = cinema.baseTitle;

    if (!cinema.scenes.length) {
      dom.cinemaCounter.textContent = "分镜加载中";
      dom.cinemaTimelineFill.style.transform = "scaleX(0)";
      setCinemaStatus("正在加载本课图片分镜…");
      const unit = getUnitById(cinema.unitId);
      if (unit) ensureCinemaScenes(unit);
      return false;
    }
    cinema.scenesReady = true;
    const startIdx = cinemaSceneIndexAt(Number(dom.audio.currentTime) || 0);
    showCinemaScene(startIdx);
    setCinemaStatus(defaultCinemaStatusText());
    if (autoplay && state.sourceMode === "official" && state.currentAudioUrl) {
      if (dom.audio.ended) { try { dom.audio.currentTime = 0; } catch (e) {} }
      if (dom.audio.paused) playOfficial({ quiet: true });
    } else {
      showCinemaControls(false);
    }
    showCinemaControls(Boolean(autoplay && state.sourceMode === "official"));
    return true;
  }

  function cycleCinemaVideoVersion() {
    if (!cinema.open || cinema.videos.length < 2) return;
    const cur = activeCinemaVideo();
    const curItem = cinema.videos[cinema.videoIndex];
    if (cur && curItem && Number.isFinite(cur.currentTime)) {
      cinema.videoPositions[curItem.id] = cur.currentTime;
    }
    cinema.videoIndex = (cinema.videoIndex + 1) % cinema.videos.length;
    if (cinema.mode !== "video") {
      enterCinemaVideoMode({ autoplay: true });
      return;
    }
    syncCinemaModeChrome();
    const item = cinema.videos[cinema.videoIndex];
    const pos = Number(cinema.videoPositions[item.id]) || 0;
    setCinemaStatus(defaultCinemaStatusText());
    loadCurrentCinemaVideo({ resumeTime: pos, autoplay: true });
    showCinemaControls(true);
  }

  // 短剧播完自动无感跳转到下一集：课文同步切换 + 双视频层交叉淡入淡出 + 自动续播
  function advanceCinemaToNextLesson() {
    if (!cinema.open || cinema.mode !== "video") return false;
    const target = findNextCinemaUnit(cinema.unitId);
    if (!target) return false;
    const nextUnit = target.unit;
    const nextVideos = target.videos;
    const item = nextVideos[0];
    if (!item) return false;
    const token = ++cinema.advanceToken;

    const oldItem = cinema.videos[cinema.videoIndex];
    if (oldItem) cinema.videoPositions[oldItem.id] = 0;

    // 1) 课文同步跳到下一课（keepCinema 保持剧场弹窗、全屏与播放不中断）
    loadUnit(nextUnit.id, false, { keepCinema: true }).catch(() => {});

    // 2) 剧场状态切到下一集
    cinema.unitId = nextUnit.id;
    cinema.videos = nextVideos;
    cinema.videoIndex = 0;
    cinema.videoPositions = {};
    cinema.scenes = [];
    cinema.scenesReady = false;
    cinema.index = -1;
    cinema.playingUI = null;
    clearCinemaLayers();
    cinema.baseTitle = `${lessonLabel(nextUnit)} · ${nextUnit.titleEn}`;
    if (dom.cinemaTitle) dom.cinemaTitle.textContent = cinema.baseTitle;
    updateCinemaVideoCounter();
    syncCinemaModeChrome();
    setCinemaStatus(
      target.wrapped
        ? `已播完最后一集，自动回到 ${lessonLabel(nextUnit)} 继续播放`
        : `已自动切换下一集：${lessonLabel(nextUnit)} ${nextUnit.titleEn}`,
      5000
    );
    // 下一课分镜后台准备，随时可切回图片放映
    ensureCinemaScenes(nextUnit);

    const pre = cinema.nextPreload;
    const standby = standbyCinemaVideo();
    const oldActive = activeCinemaVideo();
    const preloadUsable = Boolean(
      pre && !pre.failed && standby && pre.unitId === nextUnit.id &&
      pre.candidates && standby.getAttribute("src") === pre.candidates[pre.candidateIdx]
    );

    if (preloadUsable) {
      // 3) 双视频层无缝交叉淡入：旧画面停在最后一帧，新集在独立层上就绪即播
      cinema.nextPreload = null;
      oldActive.classList.add("is-leaving");
      standby.classList.remove("is-standby", "is-leaving");
      standby.classList.add("is-enter");
      standby.hidden = false;
      standby.loop = isCinemaLoopEnabled();
      cinema.videoSlot = cinema.videoSlot === 1 ? 0 : 1;
      cinema.videoCandidates = pre.candidates.slice();
      cinema.videoPosters = pre.posters.slice();
      cinema.videoCandidateIdx = pre.candidateIdx || 0;
      cinema.videoResumeTime = 0;
      cinema.videoWantPlay = true;
      try { standby.currentTime = 0; } catch (e) {}
      void standby.offsetWidth;
      requestAnimationFrame(() => {
        if (cinema.open && activeCinemaVideo() === standby) standby.classList.remove("is-enter");
      });
      const p = standby.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          if (!cinema.open || cinema.mode !== "video" || activeCinemaVideo() !== standby) return;
          if (standby.paused) {
            cinema.videoWantPlay = false;
            setCinemaStatus("下一集已就绪，点击播放按钮继续观看");
            showCinemaControls(false);
          }
        });
      }
      clearTimeout(cinema.videoLoadTimer);
      cinema.videoLoadTimer = setTimeout(() => {
        cinema.videoLoadTimer = 0;
        if (cinema.open && cinema.mode === "video" && activeCinemaVideo() === standby && standby.readyState < 2) {
          handleCinemaVideoFailure();
        }
      }, 18000);
      setTimeout(() => {
        if (cinema.advanceToken !== token) return;
        if (activeCinemaVideo() === standby) {
          try { oldActive.pause(); } catch (e) {}
          oldActive.classList.remove("is-leaving", "is-enter");
          oldActive.classList.add("is-standby");
          oldActive.hidden = true;
          oldActive.removeAttribute("src");
          oldActive.removeAttribute("poster");
          try { oldActive.load(); } catch (e) {}
        }
      }, CINEMA_AUTONEXT_FADE_MS + 60);
      syncCinemaUI();
      showCinemaControls(true);
      return true;
    }

    // 预加载不可用（网络慢/未触发）：弹窗不关闭，直接加载下一集并自动播放
    cinema.nextPreload = null;
    if (standby && standby !== oldActive) {
      standby.classList.remove("is-enter", "is-leaving");
      standby.classList.add("is-standby");
      standby.hidden = true;
      standby.removeAttribute("src");
      standby.removeAttribute("poster");
      try { standby.load(); } catch (e) {}
    }
    if (oldActive) oldActive.classList.remove("is-leaving", "is-enter");
    loadCurrentCinemaVideo({ resumeTime: 0, autoplay: true });
    showCinemaControls(true);
    return true;
  }

  function seekCinemaByRatio(ratio) {
    if (!cinema.open) return;
    const r = Math.max(0, Math.min(1, Number(ratio) || 0));
    if (cinema.mode === "video" && activeCinemaVideo()) {
      const v = activeCinemaVideo();
      const item = cinema.videos[cinema.videoIndex];
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (item && Number(item.duration)) || 0;
      if (dur > 0) {
        try { v.currentTime = r * dur; } catch (e) {}
        syncCinemaUI();
      }
      return;
    }
    if (state.sourceMode === "official" && dom.audio && Number.isFinite(dom.audio.duration) && dom.audio.duration > 0) {
      try { dom.audio.currentTime = r * dom.audio.duration; } catch (e) {}
      syncCinemaUI();
    }
  }

  function buildCinemaTimeline(scenes) {
    const lines = getActiveScriptLines().filter((l) =>
      l && l.time !== null && !/^Lesson\s+\d+$/i.test(String(l.en || "").trim())
    );
    // 分镜按 scene 编号对齐台词（合并面板会缺号，不能按数组下标对齐）
    return scenes.map((scene) => {
      const idx = (Number(scene.s) || 0) - 1;
      const line = idx >= 0 ? (lines[idx] || null) : null;
      return {
        url: scene.url,
        time: line ? Number(line.time) : null,
        en: line ? (line.en || "") : "",
        cn: line ? (line.cn || "") : ""
      };
    });
  }

  function cinemaSceneIndexAt(t) {
    const list = cinema.scenes;
    if (!list.length) return 0;
    let idx = 0;
    for (let i = 0; i < list.length; i++) {
      const st = list[i].time;
      if (st === null || st === undefined) continue;
      // 分镜时间 = 该图对应台词的首句开始时间，也恰好是"上一张画面的音频读完、下一句开始"的时刻。
      // 不提前切换（CINEMA_SCENE_LEAD=0）：音频读完当前句才换到下一张，画面与朗读严格对齐。
      if (t >= st + CINEMA_SCENE_LEAD) idx = i;
      else break;
    }
    return idx;
  }

  function preloadCinemaScene(url) {
    if (!url || cinema.preload.has(url)) return;
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    // 提前解码，切图边界可直接挂载，无需再等 load/decode
    if (typeof img.decode === "function") img.decode().catch(() => {});
    cinema.preload.set(url, img);
  }

  // 取出已预加载完成的图片元素作为新图层；未就绪时返回 null，走常规异步加载兜底
  function takePreloadedCinemaScene(url) {
    if (!url) return null;
    const img = cinema.preload.get(url);
    if (!img) return null;
    if (!(img.complete && img.naturalWidth > 0)) return null;
    cinema.preload.delete(url);
    return img;
  }

  function prepareCinemaFrame(frame, url) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        frame.removeEventListener("load", onLoad);
        frame.removeEventListener("error", onError);
        resolve(ok);
      };
      const onLoad = () => {
        if (frame.decode) frame.decode().then(() => finish(true)).catch(() => finish(true));
        else finish(true);
      };
      const onError = () => finish(false);
      frame.addEventListener("load", onLoad);
      frame.addEventListener("error", onError);
      if (frame.getAttribute("src") === url) {
        if (frame.complete && frame.naturalWidth > 0) onLoad();
        else if (frame.complete) onError();
        return;
      }
      frame.src = url;
    });
  }

  async function showCinemaScene(index) {
    if (!cinema.open) return;
    const scene = cinema.scenes[index];
    if (!scene) return;
    const token = ++cinema.switchToken;
    cinema.index = index;
    dom.cinemaCounter.textContent = `${index + 1} / ${cinema.scenes.length}`;
    preloadCinemaScene((cinema.scenes[index + 1] || {}).url);
    preloadCinemaScene((cinema.scenes[index + 2] || {}).url);

    // 每个分镜使用独立图层：新图在旧图上方缓慢淡入，旧图保持完整可见直到新图完全盖住，
    // 句间很短时也不会复用未退场的帧或出现黑场/跳变。
    const isInitial = cinema.layers.length === 0;
    // 优先复用已预加载并解码好的图片元素：在越过台词边界的这一帧同步插入并开始淡入，
    // 避免 await load/decode 把切图时刻往后拖。
    let layer = takePreloadedCinemaScene(scene.url);
    if (layer) {
      layer.className = "cinema-frame" + (isInitial ? " is-enter" : "");
      layer.alt = "";
    } else {
      layer = document.createElement("img");
      layer.className = "cinema-frame" + (isInitial ? " is-enter" : "");
      layer.alt = "";
      layer.decoding = "async";
      const ok = await prepareCinemaFrame(layer, scene.url);
      if (!ok || !cinema.open || token !== cinema.switchToken) return;
    }
    if (!cinema.open || token !== cinema.switchToken) return;

    dom.cinemaFrames.appendChild(layer);
    void layer.offsetWidth;
    layer.classList.add("is-visible");

    const reduceMotion = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const entry = { el: layer, timer: 0, veil: !isInitial && !reduceMotion, fadeStart: performance.now() };
    entry.timer = setTimeout(() => {
      entry.timer = 0;
      if (!cinema.open) return;
      const cutoff = cinema.layers.indexOf(entry);
      if (cutoff <= 0) return;
      const older = cinema.layers.splice(0, cutoff);
      older.forEach((old) => {
        if (old.timer) clearTimeout(old.timer);
        old.timer = 0;
        old.el.remove();
      });
    }, CINEMA_FADE_CLEANUP_MS);
    cinema.layers.push(entry);
  }

  function toggleCinemaPlayback() {
    if (!cinema.open) return;
    if (cinema.mode === "video" && activeCinemaVideo()) {
      const v = activeCinemaVideo();
      if (v.paused || v.ended) {
        if (v.ended) { try { v.currentTime = 0; } catch (e) {} }
        cinema.videoWantPlay = true;
        const p = v.play();
        if (p && typeof p.catch === "function") p.catch(() => setCinemaStatus("暂时无法播放，请重试", 3000));
      } else {
        cinema.videoWantPlay = false;
        v.pause();
      }
      syncCinemaUI();
      return;
    }
    if (!(state.sourceMode === "official" && state.currentAudioUrl)) return;
    if (!state.isPlaying && dom.audio.ended) {
      try { dom.audio.currentTime = 0; } catch (e) {}
    }
    togglePlayPause();
  }

  // 播放中自动隐藏顶栏/进度条；鼠标移动、点击或键盘聚焦时唤回
  function showCinemaControls(autoHide = true) {
    if (!cinema.open) return;
    dom.cinemaDialog.classList.remove("is-controls-hidden");
    clearTimeout(cinema.controlsTimerId);
    cinema.controlsTimerId = 0;
    if (!autoHide) return;
    cinema.controlsTimerId = setTimeout(() => {
      cinema.controlsTimerId = 0;
      if (!cinema.open) return;
      if (isCinemaPlaying()) {
        dom.cinemaDialog.classList.add("is-controls-hidden");
      }
    }, CINEMA_CONTROLS_IDLE_MS);
  }

  function syncCinemaUI() {
    if (!cinema.open) return;
    if (cinema.mode === "video") {
      const v = activeCinemaVideo();
      if (!v) return;
      const playing = !v.paused && !v.ended;
      if (playing !== cinema.playingUI) {
        cinema.playingUI = playing;
        dom.cinemaDialog.classList.toggle("is-playing", playing);
        dom.cinemaPlayBtn.setAttribute("aria-label", playing ? "暂停视频" : "播放视频");
        if (playing) showCinemaControls(true);
        else showCinemaControls(false);
      }
      const item = cinema.videos[cinema.videoIndex];
      const t = Number(v.currentTime) || 0;
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (item && Number(item.duration)) || 0;
      const progress = dur ? Math.max(0, Math.min(1, t / dur)) : 0;
      dom.cinemaTimelineFill.style.transform = `scaleX(${progress.toFixed(4)})`;
      if (dom.cinemaTimeline) dom.cinemaTimeline.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
      const timeText = formatTime(t) + " / " + (dur ? formatTime(dur) : "00:00");
      if (dom.cinemaTime.textContent !== timeText) dom.cinemaTime.textContent = timeText;
      if (item && t > 0) cinema.videoPositions[item.id] = t;
      // 接近片尾时提前在备用视频层预加载下一集，播完即可无缝起播（循环播放时不预加载）
      if (isCinemaAutoNextEnabled() && !isCinemaLoopEnabled() && dur > 0 && !v.ended && !cinema.nextPreload && dur - t <= CINEMA_AUTONEXT_PRELOAD_LEAD) {
        preloadNextCinemaVideo();
      }
      if (Math.abs(cinema.veil) > 0.001) {
        cinema.veil = 0;
        dom.cinemaVeil.style.opacity = "0";
      }
      return;
    }
    const audio = dom.audio;
    const playing = state.sourceMode === "official" && !audio.paused && !audio.ended;
    if (playing !== cinema.playingUI) {
      cinema.playingUI = playing;
      dom.cinemaDialog.classList.toggle("is-playing", playing);
      dom.cinemaPlayBtn.setAttribute("aria-label", playing ? "暂停放映" : "播放放映");
      if (playing) {
        showCinemaControls(true);
      } else if (!audio.ended && !state.isPlaying) {
        // 用户主动暂停：控制条常驻
        showCinemaControls(false);
      } else if (audio.ended && !state.autoChain) {
        showCinemaControls(false);
      }
    }
    const t = Number(audio.currentTime) || 0;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const progress = dur ? Math.max(0, Math.min(1, t / dur)) : 0;
    dom.cinemaTimelineFill.style.transform = `scaleX(${progress.toFixed(4)})`;
    if (dom.cinemaTimeline) dom.cinemaTimeline.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    const timeText = formatTime(t) + " / " + (dur ? formatTime(dur) : "00:00");
    if (dom.cinemaTime.textContent !== timeText) dom.cinemaTime.textContent = timeText;

    const nextIdx = cinemaSceneIndexAt(t);
    if (nextIdx !== cinema.index) showCinemaScene(nextIdx);

    // 过渡压暗遮罩：跟随进行中的淡入进度形成 0 → 峰值 → 0 的柔和包络
    const now = performance.now();
    let env = 0;
    for (let i = 0; i < cinema.layers.length; i++) {
      const layer = cinema.layers[i];
      if (!layer.veil) continue;
      const p = (now - layer.fadeStart) / CINEMA_FADE_MS;
      if (p > 0 && p < 1) {
        env = 1 - (1 - env) * (1 - Math.sin(Math.PI * p));
      }
    }
    const veil = CINEMA_VEIL_MAX * env;
    if (Math.abs(veil - cinema.veil) > 0.002) {
      cinema.veil = veil;
      dom.cinemaVeil.style.opacity = veil.toFixed(3);
    }
  }

  function cinemaLoop() {
    if (!cinema.open) return;
    syncCinemaUI();
    cinema.rafId = requestAnimationFrame(cinemaLoop);
  }

  function cinemaFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  // 点开剧场时请求浏览器全屏（等效 F11，隐藏地址栏/标签栏/任务栏）
  function enterCinemaFullscreen() {
    // iOS Safari 不支持对普通元素使用 Fullscreen API：强行调用 webkitRequestFullscreen
    // 会产生异常的 fullscreenchange，导致侧栏反复折叠 + 滚动对齐反复重启 = 页面抖动。
    // 剧场 dialog 本身已用 position:fixed + 100dvh 铺满，无需原生全屏。
    if (isIOS()) return;
    // Chrome 禁止 <dialog> 本身进入全屏，改为让弹窗内的全屏舞台元素请求全屏
    const el = dom.cinemaStage || dom.cinemaDialog;
    if (!el || cinemaFullscreenElement() === el) return;
    try {
      if (typeof el.requestFullscreen === "function") {
        const p = el.requestFullscreen({ navigationUI: "hide" });
        if (p && typeof p.then === "function") p.then(lockLandscape).catch(() => {});
      } else if (typeof el.webkitRequestFullscreen === "function") {
        el.webkitRequestFullscreen();
      }
    } catch (e) {}
  }

  function exitCinemaFullscreen() {
    if (isIOS()) return;
    if (!cinemaFullscreenElement()) return;
    unlockOrientation();
    try {
      if (typeof document.exitFullscreen === "function") {
        const p = document.exitFullscreen();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } else if (typeof document.webkitExitFullscreen === "function") {
        document.webkitExitFullscreen();
      }
    } catch (e) {}
  }

  function clearCinemaLayers() {
    cinema.layers.forEach((entry) => {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = 0;
      entry.el.remove();
    });
    cinema.layers = [];
    cinema.veil = 0;
    if (dom.cinemaFrames) dom.cinemaFrames.replaceChildren();
    if (dom.cinemaVeil) dom.cinemaVeil.style.opacity = "0";
  }

  function startCinema(unit, scenes, options = {}) {
    if (cinema.open) closeCinema({ keepPlaying: true });
    const videos = Array.isArray(options.videos) ? options.videos : getCinemaVideos(unit);
    cinema.open = true;
    cinema.unitId = unit.id;
    cinema.scenes = Array.isArray(scenes) ? scenes : [];
    cinema.scenesReady = cinema.scenes.length > 0;
    cinema.videos = videos;
    cinema.videoIndex = 0;
    cinema.videoPositions = {};
    cinema.videoCandidates = [];
    cinema.videoPosters = [];
    cinema.videoCandidateIdx = 0;
    cinema.videoResumeTime = 0;
    cinema.videoWantPlay = false;
    cinema.imagePendingAutoplay = false;
    cinema.index = -1;
    cinema.switchToken = 0;
    cinema.playingUI = null;
    cinema.preload = new Map();
    cinema.videoSlot = 0;
    cinema.nextPreload = null;
    cinema.advanceToken++;
    for (const v of [dom.cinemaVideo, dom.cinemaVideoNext]) {
      if (!v) continue;
      v.classList.remove("is-enter", "is-leaving");
      v.classList.toggle("is-standby", v !== dom.cinemaVideo);
      v.hidden = true;
    }
    cinema.wasPlayingBefore = Boolean(dom.audio && !dom.audio.paused && !dom.audio.ended);
    clearCinemaLayers();

    cinema.baseTitle = `${lessonLabel(unit)} · ${unit.titleEn}`;
    dom.cinemaTitle.textContent = cinema.baseTitle;
    dom.cinemaCounter.textContent = cinema.scenes.length ? `1 / ${cinema.scenes.length}` : (videos.length ? "短视频" : "0 / 0");
    dom.cinemaTime.textContent = "00:00 / 00:00";
    dom.cinemaTimelineFill.style.transform = "scaleX(0)";
    if (dom.cinemaTimeline) dom.cinemaTimeline.setAttribute("aria-valuenow", "0");
    dom.cinemaDialog.classList.remove("is-playing", "is-controls-hidden", "is-video-mode");
    clearTimeout(cinema.controlsTimerId);
    cinema.controlsTimerId = 0;

    if (typeof dom.cinemaDialog.showModal === "function") dom.cinemaDialog.showModal();
    else dom.cinemaDialog.setAttribute("open", "");
    enterCinemaFullscreen();
    updateCinemaRotateTip();

    const initialMode = options.mode || (videos.length ? "video" : "image");
    if (initialMode === "video" && videos.length) {
      // 同步进入视频播放（保留点击手势以允许有声自动播放）；图片分镜后台准备供随时切换
      enterCinemaVideoMode({ autoplay: true });
      if (!cinema.scenes.length) ensureCinemaScenes(unit);
    } else {
      cinema.mode = "image";
      syncCinemaModeChrome();
      if (cinema.scenes.length) {
        const startIdx = cinemaSceneIndexAt(Number(dom.audio.currentTime) || 0);
        showCinemaScene(startIdx);
        setCinemaStatus(defaultCinemaStatusText());
        if (dom.audio.paused && state.sourceMode === "official" && state.currentAudioUrl) {
          playOfficial({ quiet: true });
        }
      } else {
        dom.cinemaCounter.textContent = "分镜加载中";
        setCinemaStatus("正在加载本课图片分镜…");
        ensureCinemaScenes(unit);
      }
    }
    cancelAnimationFrame(cinema.rafId);
    cinema.rafId = requestAnimationFrame(cinemaLoop);
  }

  function closeCinema({ keepPlaying = false } = {}) {
    if (!dom.cinemaDialog) return;
    if (!cinema.open) {
      if (dom.cinemaDialog.open) {
        try { dom.cinemaDialog.close(); } catch (e) { dom.cinemaDialog.removeAttribute("open"); }
      }
      return;
    }
    const shouldPause = !keepPlaying && !cinema.wasPlayingBefore;
    cinema.open = false;
    cancelAnimationFrame(cinema.rafId);
    cinema.rafId = 0;
    clearTimeout(cinema.controlsTimerId);
    cinema.controlsTimerId = 0;
    clearTimeout(cinema.videoLoadTimer);
    cinema.videoLoadTimer = 0;
    clearTimeout(cinema.videoStatusTimer);
    cinema.videoStatusTimer = 0;
    cinema.switchToken++;
    cinema.advanceToken++;
    cinema.preload.clear();
    clearCinemaLayers();
    for (const v of [dom.cinemaVideo, dom.cinemaVideoNext]) {
      if (!v) continue;
      v.pause();
      v.classList.remove("is-enter", "is-leaving");
      v.classList.add("is-standby");
      v.removeAttribute("src");
      v.removeAttribute("poster");
      try { v.load(); } catch (e) {}
      v.hidden = true;
    }
    cinema.videoSlot = 0;
    cinema.nextPreload = null;
    cinema.mode = "image";
    cinema.videos = [];
    cinema.videoPositions = {};
    cinema.videoCandidates = [];
    cinema.videoPosters = [];
    cinema.videoWantPlay = false;
    cinema.scenesReady = false;
    cinema.imagePendingAutoplay = false;
    dom.cinemaDialog.classList.remove("is-playing", "is-controls-hidden", "is-video-mode");
    syncCinemaModeChrome();
    if (dom.cinemaDialog.open) {
      try { dom.cinemaDialog.close(); } catch (e) { dom.cinemaDialog.removeAttribute("open"); }
    }
    exitCinemaFullscreen();
    clearTimeout(cinema.rotateTipTimerId);
    cinema.rotateTipTimerId = 0;
    if (dom.cinemaRotateTip) dom.cinemaRotateTip.hidden = true;
    if (shouldPause && state.sourceMode === "official" && !dom.audio.paused) {
      dom.audio.pause();
      state.isPlaying = false;
      updatePlayButtonUI();
    }
    cinema.scenes = [];
    cinema.index = -1;
  }

  function launchCinemaWithScenes(unit, scenes, videos = getCinemaVideos(unit)) {
    const hasVideo = Boolean(videos && videos.length);
    const timeline = (scenes && scenes.length) ? buildCinemaTimeline(scenes) : [];
    const validTimeline = timeline.some((s) => s.time !== null) ? timeline : [];
    if (hasVideo) {
      // 有短视频时直接可进电影模式：不依赖课文音频 URL 或分镜是否已加载完
      startCinema(unit, validTimeline, { mode: "video", videos });
      return;
    }
    if (!scenes || !scenes.length) {
      showAudioNotice("本课暂无短视频，图片分镜仍在生成中，敬请期待");
      return;
    }
    if (!(state.sourceMode === "official" && state.currentAudioUrl)) {
      showAudioNotice("本课音频未载入，暂时无法同步放映");
      return;
    }
    if (!validTimeline.length) {
      showAudioNotice("本课缺少同步时间轴，暂时无法放映");
      return;
    }
    if (dom.audio.ended) {
      try { dom.audio.currentTime = 0; } catch (e) {}
    }
    startCinema(unit, validTimeline, { mode: "image", videos: [] });
  }

  function openCinema() {
    if (cinema.open || cinema.opening) return;
    const unit = getUnitById(state.currentUnitId);
    if (!dom.cinemaDialog || !unit) return;
    const videos = getCinemaVideos(unit);
    const entry = cinemaSceneCache.get(cinemaDir() + ":" + unit.odd);
    if (videos.length) {
      // 有视频立即打开，避免等待分镜 HEAD 探测导致浏览器丢失有声自动播放手势
      const cachedScenes = entry && entry.done ? (entry.result || []) : [];
      launchCinemaWithScenes(unit, cachedScenes, videos);
      return;
    }
    if (entry && entry.done && (entry.result.length > 0 || Date.now() - entry.at < CINEMA_CACHE_TTL)) {
      launchCinemaWithScenes(unit, entry.result || [], []);
      return;
    }
    cinema.opening = true;
    discoverCinemaScenes(unit).then((scenes) => {
      cinema.opening = false;
      if (state.currentUnitId !== unit.id) return;
      launchCinemaWithScenes(unit, scenes || [], []);
    }).catch(() => {
      cinema.opening = false;
    });
  }

  /* ------------------------------------------------------------------------
     屏幕方向引导 + 全屏锁横屏
     - 触屏设备竖屏时弹引导层，用户可选"横屏观看"或"竖屏继续"
     - Android Chrome 支持进入全屏后 screen.orientation.lock('landscape') 锁横屏
     - iOS Safari 不支持 orientation.lock，退化为提示用户手动旋转
     - 所有 lock/unlock 均做能力检测 + try/catch，失败静默降级
     ------------------------------------------------------------------------ */
  const ROTATE_GUIDE_DISMISSED_KEY = "nce1-rotate-guide-dismissed";

  function isTouchDevice() {
    return (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) || navigator.maxTouchPoints > 0;
  }
  function isPortrait() {
    return window.innerHeight > window.innerWidth;
  }
  function canLockOrientation() {
    return Boolean(window.screen && screen.orientation && typeof screen.orientation.lock === "function");
  }
  // iOS（含 iPad/Edge，全部走 WebKit）不支持 orientation.lock，也无法对普通元素可靠全屏
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  // 进入全屏后尝试锁定横屏（失败静默，不阻断主流程）
  function lockLandscape() {
    if (!canLockOrientation()) return;
    try {
      const p = screen.orientation.lock("landscape");
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch (e) {}
  }
  // 退出全屏时解锁方向锁定（Android 上若不解锁，竖屏会被一直锁住）
  function unlockOrientation() {
    if (!canLockOrientation()) return;
    try {
      if (typeof screen.orientation.unlock === "function") screen.orientation.unlock();
    } catch (e) {}
  }

  function showRotateGuide() {
    if (!dom.rotateGuide) return;
    // iOS 无法自动锁横屏：给出可操作的三步手动引导；Android 显示简短提示
    const manual = isIOS() || !canLockOrientation();
    if (dom.rotateGuideHint) dom.rotateGuideHint.hidden = !manual;
    if (dom.rotateGuideSteps) dom.rotateGuideSteps.hidden = !manual;
    if (dom.rotateGuideLandscapeBtn) {
      dom.rotateGuideLandscapeBtn.textContent = manual ? "我知道了" : "横屏观看";
    }
    dom.rotateGuide.hidden = false;
  }
  function hideRotateGuide() {
    if (dom.rotateGuide) dom.rotateGuide.hidden = true;
  }

  function setupOrientationGuide() {
    if (!dom.rotateGuide) return;
    let dismissed = false;
    try { dismissed = sessionStorage.getItem(ROTATE_GUIDE_DISMISSED_KEY) === "1"; } catch (e) {}
    let lastGuideVisible = null;
    // 记住“本次会话不再提示”：同时更新内存标记，否则随后的 resize 会按旧的 dismissed=false 再次弹出引导
    const markDismissed = () => {
      dismissed = true;
      lastGuideVisible = false;
      try { sessionStorage.setItem(ROTATE_GUIDE_DISMISSED_KEY, "1"); } catch (e) {}
    };

    // 仅在触屏 + 竖屏 + 本次会话未选择"竖屏继续"时显示
    if (isTouchDevice() && isPortrait() && !dismissed) {
      showRotateGuide();
      lastGuideVisible = true;
    }

    // 主按钮：Android 请求全屏并锁横屏；iOS 无此能力，按钮为"我知道了"仅关闭引导
    if (dom.rotateGuideLandscapeBtn) {
      dom.rotateGuideLandscapeBtn.addEventListener("click", () => {
        hideRotateGuide();
        // iOS / 不支持方向锁：按钮为"我知道了"，记住本次会话不再提示，不请求全屏
        if (isIOS() || !canLockOrientation()) {
          markDismissed();
          return;
        }
        lastGuideVisible = false;
        const el = document.documentElement;
        try {
          const p = el.requestFullscreen
            ? el.requestFullscreen({ navigationUI: "hide" })
            : (el.webkitRequestFullscreen ? el.webkitRequestFullscreen() : null);
          if (p && typeof p.then === "function") {
            p.then(lockLandscape).catch(() => {});
          } else if (p && typeof p.catch === "function") {
            p.catch(() => {});
          }
        } catch (e) {}
      });
    }

    // 竖屏继续：本次会话不再提示
    if (dom.rotateGuideStayBtn) {
      dom.rotateGuideStayBtn.addEventListener("click", () => {
        hideRotateGuide();
        markDismissed();
      });
    }

    // 方向变化：横屏自动收起；竖屏若未 dismiss 且非全屏则重新提示。
    // iOS 旋转时 orientationchange 与 resize 会密集重复触发，用防抖 + 幂等状态缓存，
    // 避免引导层动画反复重播造成抖动。
    let orientTimer = 0;
    const applyOrientationState = () => {
      const portrait = isPortrait();
      const fullscreen = Boolean(cinemaFullscreenElement()) || cinema.open ||
        document.documentElement.classList.contains("is-fullscreen");
      const visible = portrait && !dismissed && !fullscreen;
      if (visible === lastGuideVisible) {
        // 引导层状态没变时，仍更新剧场提示（它有自己的 10s 计时）
        updateCinemaRotateTip();
        return;
      }
      lastGuideVisible = visible;
      if (visible) showRotateGuide();
      else hideRotateGuide();
      updateCinemaRotateTip();
    };
    const onOrientationChange = () => {
      clearTimeout(orientTimer);
      orientTimer = setTimeout(applyOrientationState, 120);
    };
    window.addEventListener("orientationchange", onOrientationChange);
    window.addEventListener("resize", onOrientationChange);
  }

  // 剧场内旋转提示：仅触屏竖屏放映时显示，10 秒后自动消失
  function updateCinemaRotateTip() {
    if (!dom.cinemaRotateTip) return;
    clearTimeout(cinema.rotateTipTimerId);
    cinema.rotateTipTimerId = 0;
    const show = Boolean(cinema.open && isTouchDevice() && isPortrait());
    dom.cinemaRotateTip.hidden = !show;
    if (!show) return;
    if (dom.cinemaRotateTipText) {
      dom.cinemaRotateTipText.textContent = isIOS()
        ? "关闭旋转锁定并横屏，画面更完整"
        : "横屏观看画面更完整";
    }
    // 10 秒后自动收起，避免一直挂着遮挡画面
    cinema.rotateTipTimerId = setTimeout(() => {
      dom.cinemaRotateTip.hidden = true;
      cinema.rotateTipTimerId = 0;
    }, 10000);
  }

  // 页面级全屏按钮：对整个网页请求 F11 全屏，ESC 退出
  function setupFullscreenFab() {
    if (!dom.cinemaFab) return;
    // iOS 走 CSS 全屏降级（不调用 Fullscreen API）：只折叠侧栏让内容铺满，
    // 避免原生全屏在 Safari 上反复触发 fullscreenchange 造成页面抖动
    let cssFullscreen = false;
    let lastFullscreenOn = null; // 上一次实际生效的全屏状态，用于幂等去重
    const sync = (force = false) => {
      const nativeOn = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      const on = isIOS() ? cssFullscreen : nativeOn;
      // 状态未变化则不做任何副作用：防止重复 fullscreenchange 反复触发布局/滚动抖动
      if (!force && on === lastFullscreenOn) return;
      lastFullscreenOn = on;
      // 用户用 ESC / 系统手势退出全屏时，也要解除方向锁定
      if (!on) unlockOrientation();
      document.documentElement.classList.toggle("is-fullscreen", on);
      dom.cinemaFab.setAttribute("aria-pressed", String(on));
      dom.cinemaFab.setAttribute("aria-label", on ? "退出全屏" : "进入全屏学习");
      dom.cinemaFab.title = on ? "退出全屏（按 ESC）" : "进入全屏学习（按 ESC 退出）";
      // 进入全屏自动折叠侧栏（不记忆），退出全屏恢复展开
      setSidebarCollapsed(on, false);
    };
    dom.cinemaFab.addEventListener("click", () => {
      if (isIOS()) {
        cssFullscreen = !cssFullscreen;
        sync(true);
        return;
      }
      try {
        if (document.fullscreenElement || document.webkitFullscreenElement) {
          unlockOrientation();
          const p = document.exitFullscreen ? document.exitFullscreen()
            : (document.webkitExitFullscreen ? document.webkitExitFullscreen() : null);
          if (p && typeof p.catch === "function") p.catch(() => {});
        } else {
          const el = document.documentElement;
          const p = el.requestFullscreen
            ? el.requestFullscreen({ navigationUI: "hide" })
            : (el.webkitRequestFullscreen ? el.webkitRequestFullscreen() : null);
          if (p && typeof p.then === "function") p.then(lockLandscape).catch(() => {});
          else if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } catch (e) {}
    });
    // 包一层避免把事件对象误传给 sync 的 force 参数（否则幂等判断失效）
    document.addEventListener("fullscreenchange", () => sync());
    document.addEventListener("webkitfullscreenchange", () => sync());
    sync(true);
  }

  function setupCinema() {
    if (!dom.cinemaEntry || !dom.cinemaDialog) return;
    dom.cinemaEntry.addEventListener("click", openCinema);
    dom.cinemaCloseBtn.addEventListener("click", () => closeCinema({ keepPlaying: false }));
    dom.cinemaPlayBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleCinemaPlayback();
    });

    // 进度条下方：图片 / 电影 模式切换与多版本切换
    if (dom.cinemaModeImageBtn) {
      dom.cinemaModeImageBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        enterCinemaImageMode({ autoplay: true });
      });
    }
    if (dom.cinemaModeVideoBtn) {
      dom.cinemaModeVideoBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        enterCinemaVideoMode({ autoplay: true });
      });
    }
    if (dom.cinemaVersionBtn) {
      dom.cinemaVersionBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        cycleCinemaVideoVersion();
      });
    }
    if (dom.cinemaLoopBtn) {
      dom.cinemaLoopBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        setCinemaLoopEnabled(!isCinemaLoopEnabled());
        showCinemaControls(true);
      });
    }

    // 进度条点击 / 拖动跳转 + 键盘微调（两种模式各自作用于 <video> 或课文 <audio>）
    if (dom.cinemaTimeline) {
      let dragging = false;
      const ratioFromEvent = (ev) => {
        const rect = dom.cinemaTimeline.getBoundingClientRect();
        if (!rect.width) return 0;
        return (ev.clientX - rect.left) / rect.width;
      };
      dom.cinemaTimeline.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragging = true;
        try { dom.cinemaTimeline.setPointerCapture(e.pointerId); } catch (err) {}
        seekCinemaByRatio(ratioFromEvent(e));
        showCinemaControls(true);
      });
      dom.cinemaTimeline.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        seekCinemaByRatio(ratioFromEvent(e));
      });
      const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        try { dom.cinemaTimeline.releasePointerCapture(e.pointerId); } catch (err) {}
      };
      dom.cinemaTimeline.addEventListener("pointerup", endDrag);
      dom.cinemaTimeline.addEventListener("pointercancel", endDrag);
      dom.cinemaTimeline.addEventListener("click", (e) => e.stopPropagation());
      dom.cinemaTimeline.addEventListener("keydown", (e) => {
        if (["ArrowLeft", "ArrowRight", "Home", "End"].indexOf(e.key) === -1) return;
        e.preventDefault();
        e.stopPropagation();
        const isVideo = cinema.mode === "video";
        const media = isVideo ? activeCinemaVideo() : dom.audio;
        const dur = media && Number.isFinite(media.duration) ? media.duration : 0;
        if (!dur) return;
        let next = Number(media.currentTime) || 0;
        if (e.key === "ArrowLeft") next = Math.max(0, next - 5);
        else if (e.key === "ArrowRight") next = Math.min(dur, next + 5);
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = Math.max(0, dur - 0.2);
        try { media.currentTime = next; } catch (err) {}
        showCinemaControls(true);
      });
    }

    // 短视频元素事件：同步播放 UI、记忆断点、多线路故障转移、全失败回退图片
    // 双视频层（当前播放 + 下一集预加载）共用同一套事件处理，仅 active 层驱动界面与续播
    const bindCinemaVideoEvents = (videoEl) => {
      if (!videoEl) return;
      const isActive = () => videoEl === activeCinemaVideo();
      videoEl.addEventListener("loadedmetadata", () => {
        if (!cinema.open || cinema.mode !== "video" || !isActive()) return;
        clearTimeout(cinema.videoLoadTimer);
        cinema.videoLoadTimer = 0;
        const resume = Number(cinema.videoResumeTime) || 0;
        cinema.videoResumeTime = 0;
        if (resume > 0.3 && Number.isFinite(videoEl.duration) && resume < videoEl.duration - 0.5) {
          try { videoEl.currentTime = resume; } catch (e) {}
        }
        syncCinemaUI();
      });
      const markPreloadReady = () => {
        if (!cinema.open || cinema.mode !== "video" || isActive()) return;
        const pre = cinema.nextPreload;
        if (!pre || videoEl !== standbyCinemaVideo()) return;
        if (pre.candidates && videoEl.getAttribute("src") === pre.candidates[pre.candidateIdx]) {
          pre.ready = true;
        }
      };
      videoEl.addEventListener("loadeddata", () => {
        if (!cinema.open || cinema.mode !== "video") return;
        if (!isActive()) {
          markPreloadReady();
          return;
        }
        clearTimeout(cinema.videoLoadTimer);
        cinema.videoLoadTimer = 0;
        if (dom.cinemaModeStatus && dom.cinemaModeStatus.textContent.indexOf("加载") !== -1) {
          setCinemaStatus(defaultCinemaStatusText());
        }
        if (cinema.videoWantPlay && videoEl.paused) {
          const p = videoEl.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
        syncCinemaUI();
      });
      videoEl.addEventListener("canplay", markPreloadReady);
      videoEl.addEventListener("playing", () => {
        if (!cinema.open || cinema.mode !== "video" || !isActive()) return;
        cinema.videoWantPlay = true;
        clearTimeout(cinema.videoLoadTimer);
        cinema.videoLoadTimer = 0;
        syncCinemaUI();
        showCinemaControls(true);
      });
      videoEl.addEventListener("pause", () => {
        if (!cinema.open || cinema.mode !== "video" || !isActive()) return;
        syncCinemaUI();
        if (!videoEl.ended) showCinemaControls(false);
      });
      videoEl.addEventListener("ended", () => {
        if (!cinema.open || cinema.mode !== "video" || !isActive()) return;
        cinema.videoWantPlay = false;
        const item = cinema.videos[cinema.videoIndex];
        if (item) cinema.videoPositions[item.id] = 0;
        // 循环播放兜底：极少数情况下 loop 未生效时手动回到开头续播
        if (isCinemaLoopEnabled()) {
          try { videoEl.currentTime = 0; } catch (e) {}
          cinema.videoWantPlay = true;
          const p = videoEl.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
          syncCinemaUI();
          showCinemaControls(true);
          return;
        }
        // 短剧播完：自动跳转下一集，课文同步切换，放映不中断（可在设置中关闭）
        if (isCinemaAutoNextEnabled() && advanceCinemaToNextLesson()) return;
        syncCinemaUI();
        showCinemaControls(false);
        setCinemaStatus("本片播放完毕 · 点播放重看，或切换图片 / 版本", 6000);
      });
      videoEl.addEventListener("error", () => {
        if (!cinema.open || cinema.mode !== "video") return;
        // src 被 closeCinema 清空时的 error 忽略（mode/open 已先行复位）
        if (!videoEl.getAttribute("src")) return;
        if (!isActive()) {
          if (videoEl === standbyCinemaVideo()) handleCinemaPreloadFailure();
          return;
        }
        handleCinemaVideoFailure();
      });
    };
    bindCinemaVideoEvents(dom.cinemaVideo);
    bindCinemaVideoEvents(dom.cinemaVideoNext);

    dom.cinemaStage.addEventListener("click", (e) => {
      if (e.target.closest && e.target.closest("button, a, [role='slider'], .cinema-mode-bar")) return;
      // 控制条隐藏时，第一次点击只唤回控制条，不打断播放
      if (dom.cinemaDialog.classList.contains("is-controls-hidden")) {
        showCinemaControls(true);
        return;
      }
      toggleCinemaPlayback();
    });
    dom.cinemaDialog.addEventListener("pointermove", (e) => {
      if (!cinema.open || e.pointerType === "touch") return;
      showCinemaControls(isCinemaPlaying());
    }, { passive: true });
    dom.cinemaDialog.addEventListener("focusin", (e) => {
      if (!cinema.open) return;
      if (e.target && e.target.closest && e.target.closest("button, [role='slider']")) showCinemaControls(true);
    });
    dom.cinemaDialog.addEventListener("keydown", (e) => {
      if (e.key !== " " && e.code !== "Space") return;
      if (e.target && e.target.closest && e.target.closest("button, [role='slider']")) return;
      e.preventDefault();
      toggleCinemaPlayback();
    });
    dom.cinemaDialog.addEventListener("close", () => {
      if (cinema.open) closeCinema({ keepPlaying: false });
    });
    const onFullscreenChange = () => {
      if (!cinema.open) return;
      // iOS 走 CSS 全屏、从不进入原生全屏，忽略此类事件以免误关放映
      if (isIOS()) return;
      if (!cinemaFullscreenElement()) {
        // 用户用 Esc / 系统手势退出浏览器全屏：视为退出放映
        closeCinema({ keepPlaying: false });
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
  }

  /* ------------------------------------------------------------------------
     初始化应用
     ------------------------------------------------------------------------ */
  async function init() {
    applyBookChrome();
    applyVisualStyle(getSavedVisualStyle(), false, true);
    syncMobileHeaderHeight();
    const appHeader = document.querySelector(".app-header");
    if (appHeader && typeof ResizeObserver === "function") {
      new ResizeObserver(syncMobileHeaderHeight).observe(appHeader);
    }
    window.addEventListener("resize", syncMobileHeaderHeight, { passive: true });
    window.addEventListener("orientationchange", () => setTimeout(syncMobileHeaderHeight, 120), { passive: true });
    setupBgOpacityControl();
    setupBgIntervalControl();
    setupBgAutoplayControl();
    syncThemeRadios();
    closeMobileSidebar();
    restoreSidebarCollapsed();
    setupDialogFallbacks();
    setupTabs();
    setupInteractiveLighting();
    bindEvents();
    setupFullscreenFab();
    setupCinema();
    setupOrientationGuide();

    // 恢复保存的播放/视图偏好
    syncSpeedControl();
    syncShadowControl();
    syncAccentButtons();
    for (const c of dom.viewModeChips) {
      c.setAttribute("aria-pressed", String(c.dataset.view === (state.settings.viewMode || "bilingual")));
    }

    // 加载语音合成发音人列表
    if ("speechSynthesis" in window) {
      const loadVoices = () => {
        state.ttsVoices = window.speechSynthesis.getVoices();
      };
      loadVoices();
      window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    }

    // 扫描 IndexedDB 已缓存音频 & LRC
    try {
      const [audioKeys, lrcKeys] = await Promise.all([
        Storage.idbGetAllKeys(Storage.STORE_AUDIO),
        Storage.idbGetAllKeys(Storage.STORE_LRC)
      ]);
      state.idbAudioIds = new Set(audioKeys);
      state.idbLrcIds = new Set(lrcKeys);
    } catch (e) {}

    // 检测 ./audio/manifest.json（HTTP 本地服务模式）
    const manifest = await Storage.fetchLocalAudioManifest();
    state.manifestAudio = manifest.audioMap;
    state.manifestLrc = manifest.lrcMap;
    state.manifestSourceType = manifest.sourceType || null;

    if (window.NCEBoost && typeof window.NCEBoost.init === "function") {
      window.NCEBoost.init({
        getAllWords: () => WORDS,
        getLessonWords: () => state.wordsItems || [],
        getAccent: () => state.settings.accent || "en-GB",
        speakTextOnce,
        pauseMainPlayback: pauseLessonForWord,
        refreshWords: renderWords,
        loadUnit
      });
    }

    const initialUnit = Math.min(Math.max(1, state.progress.lastUnitId || 1), LESSONS.length);
    await loadUnit(initialUnit);
  }

  init();
})();

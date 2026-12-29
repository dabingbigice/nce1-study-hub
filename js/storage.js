/* ==========================================================================
   IndexedDB 离线音频/LRC 存储、智能文件名匹配器、LRC 解析器与本地进度存储
   ========================================================================== */

(function (global) {
  const DB_NAME = "NCE1StudyAudioDB";
  const DB_VERSION = 1;
  const STORE_AUDIO = "audioFiles";
  const STORE_LRC = "lrcFiles";

  function storageKey(base) {
    var book = global.NCEBook && global.NCEBook.getBook ? global.NCEBook.getBook() : null;
    return (book ? book.key.toLowerCase() : "nce1") + "-study-" + base + "-v1";
  }
  function lsProgressKey() { return storageKey("progress"); }
  function lsSettingsKey() { return storageKey("settings"); }
  function lsNotesKey() { return storageKey("notes"); }

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!("indexedDB" in global)) {
        reject(new Error("当前浏览器不支持 IndexedDB"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_AUDIO)) {
          db.createObjectStore(STORE_AUDIO, { keyPath: "unitId" });
        }
        if (!db.objectStoreNames.contains(STORE_LRC)) {
          db.createObjectStore(STORE_LRC, { keyPath: "unitId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function idbPut(storeName, record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbGet(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGetAllKeys(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbDelete(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbClearAll() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_AUDIO, STORE_LRC], "readwrite");
      tx.objectStore(STORE_AUDIO).clear();
      tx.objectStore(STORE_LRC).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /* ------------------------------------------------------------------------
     智能文件名解析：将各种新概念英语1音频/LRC命名精准映射到 Unit 1..72
     ------------------------------------------------------------------------ */
  function extractRawNumberFromName(fileName) {
    const base = fileName.replace(/\.[^.]+$/, "").trim();

    // 1. 优先匹配显式双课命名: 01&02, 001-002, 1_2, 01＆02
    const pairMatch = base.match(/(?:^|[^\d])(?:(?:nce)?1[-_\s]+)?0*(\d{1,3})\s*[&＆\-_~]\s*0*(\d{1,3})(?:[^\d]|$)/i);
    if (pairMatch) {
      const a = parseInt(pairMatch[1], 10);
      const b = parseInt(pairMatch[2], 10);
      if (b === a + 1 && a >= 1 && a <= 143) {
        return { num: a, isLessonNumber: true };
      }
    }

    // 2. 匹配带 "Lesson" / "L" 前缀: Lesson 1, Lesson_003, L015, 第1课
    const lessonTagMatch = base.match(/(?:lesson|les|l|第)\s*[-_.]?\s*0*(\d{1,3})/i);
    if (lessonTagMatch) {
      const n = parseInt(lessonTagMatch[1], 10);
      if (n >= 1 && n <= 144) return { num: n, isLessonNumber: true };
    }

    // 3. 匹配带册号前缀: 1-001, 1_03, NCE1-005, B1_007, Book1-09
    const bookPrefixMatch = base.match(/^(?:nce|book|b)?\s*1\s*[-_.\s]\s*0*(\d{1,3})(?:[^\d]|$)/i);
    if (bookPrefixMatch) {
      const n = parseInt(bookPrefixMatch[1], 10);
      if (n >= 1 && n <= 144) return { num: n, isLessonNumber: true };
    }

    // 4. 匹配文件名开头的纯数字: 001.mp3, 01 Excuse me.mp3, 143－A walk.mp3
    const leadingNumMatch = base.match(/^0*(\d{1,3})(?:[^\d]|$)/);
    if (leadingNumMatch) {
      const n = parseInt(leadingNumMatch[1], 10);
      if (n >= 1 && n <= 144) return { num: n, isLessonNumber: false };
    }

    // 5. 兜底提取文件名中第一个合法数字
    const anyNumMatch = base.match(/0*(\d{1,3})/);
    if (anyNumMatch) {
      const n = parseInt(anyNumMatch[1], 10);
      if (n >= 1 && n <= 144) return { num: n, isLessonNumber: false };
    }

    return null;
  }

  /**
   * 批量解析文件列表到对应的 unitId (1..72)
   * 自动兼容：
   *  - 标准新概念一册奇数课编号 (1, 3, 5 ... 143 -> Unit 1..72)
   *  - 1..144 全课号编号 (1/2 -> Unit 1, 3/4 -> Unit 2 ...)
   *  - 1..72 连续顺序编号 (若一批文件中全部 <=72 且同时出现大量连续奇偶数)
   */
  function matchBatchFilesToUnits(fileList) {
    const parsed = [];
    for (const file of fileList) {
      const ext = (file.name.split(".").pop() || "").toLowerCase();
      const isAudio = ["mp3", "m4a", "wav", "ogg", "aac", "flac", "webm"].includes(ext) || (file.type && file.type.startsWith("audio/"));
      const isLrc = ["lrc", "txt"].includes(ext);
      if (!isAudio && !isLrc) continue;

      const info = extractRawNumberFromName(file.name);
      parsed.push({ file, ext, isAudio, isLrc, info });
    }

    const book = global.NCEBook ? global.NCEBook.getBook() : null;
    const maxUnits = book ? book.totalUnits : 72;
    const singleLesson = !!(book && book.singleLesson);

    // 判断这批文件是否为连续顺序编号（而非课号）
    const nums = parsed.filter(p => p.info && !p.info.isLessonNumber).map(p => p.info.num);
    const maxNum = nums.length ? Math.max(...nums) : 0;
    const evenCount = nums.filter(n => n % 2 === 0).length;
    const oddCount = nums.filter(n => n % 2 === 1).length;
    const isSequential = singleLesson
      ? (nums.length >= 8 && maxNum <= maxUnits)
      : (nums.length >= 8 && maxNum <= 72 && evenCount >= 4 && oddCount >= 4);

    return parsed.map(item => {
      if (!item.info) return { ...item, unitId: null };
      const n = item.info.num;
      let unitId;
      if (isSequential && !item.info.isLessonNumber) {
        unitId = n;
      } else {
        unitId = singleLesson ? n : Math.ceil(n / 2);
      }
      if (unitId < 1 || unitId > maxUnits) unitId = null;
      return { ...item, unitId };
    });
  }

  /* ------------------------------------------------------------------------
     LRC 同步字幕解析器（支持单语、内联 | 双语、同时间戳双行双语及纯文本）
     ------------------------------------------------------------------------ */
  function parseLRC(rawText) {
    if (!rawText || !rawText.trim()) return [];

    const lines = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const timeRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const timedEntries = [];
    const plainEntries = [];

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      // 忽略 LRC 元数据标签如 [ti:...], [ar:...], [al:...], [by:...]
      if (/^\[(ti|ar|al|by|offset|re|ve):/i.test(trimmed)) continue;

      const matches = [...trimmed.matchAll(timeRegex)];
      if (matches.length > 0) {
        const content = trimmed.replace(timeRegex, "").trim();
        if (!content) continue;
        for (const m of matches) {
          const min = parseInt(m[1], 10);
          const sec = parseInt(m[2], 10);
          let frac = 0;
          if (m[3]) {
            frac = m[3].length === 3 ? parseInt(m[3], 10) / 1000 : parseInt(m[3], 10) / 100;
          }
          const time = min * 60 + sec + frac;
          timedEntries.push({ time, content });
        }
      } else {
        plainEntries.push(trimmed);
      }
    }

    function splitBilingual(text) {
      // 支持 "|" / "｜" / "\t" 分隔双语
      const sepMatch = text.match(/^(.*?)\s*[|｜\t]\s*(.+)$/);
      if (sepMatch) {
        return { en: sepMatch[1].trim(), cn: sepMatch[2].trim() };
      }
      return { en: text.trim(), cn: "" };
    }

    const hasCJK = (str) => /[\u4e00-\u9fff]/.test(str);

    if (timedEntries.length > 0) {
      timedEntries.sort((a, b) => a.time - b.time);

      // 合并同一时间戳（误差 < 0.08s）的英文+中文双行字幕
      const merged = [];
      for (const entry of timedEntries) {
        const prev = merged[merged.length - 1];
        if (prev && Math.abs(prev.time - entry.time) < 0.08 && !prev.cn && hasCJK(entry.content)) {
          prev.cn = entry.content;
        } else {
          const parts = splitBilingual(entry.content);
          merged.push({
            time: entry.time,
            endTime: null,
            speaker: "",
            en: parts.en,
            cn: parts.cn
          });
        }
      }

      // 计算每句的结束时间
      for (let i = 0; i < merged.length; i++) {
        merged[i].endTime = i < merged.length - 1 ? merged[i + 1].time : null;
      }
      return merged;
    }

    // 纯文本逐行解析
    return plainEntries.map((line) => {
      const parts = splitBilingual(line);
      return {
        time: null,
        endTime: null,
        speaker: "",
        en: parts.en,
        cn: parts.cn
      };
    });
  }

  /* ------------------------------------------------------------------------
     LocalStorage 读写（学习进度、个人笔记、应用设置）
     ------------------------------------------------------------------------ */
  function safeReadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function safeWriteJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      // 忽略隐私模式或配额异常
    }
  }

  function loadProgress() {
    return safeReadJSON(lsProgressKey(), {
      lastUnitId: 1,
      units: {} // unitId -> { status: 'none'|'learning'|'mastered', listens: 0 }
    });
  }

  function saveProgress(data) {
    safeWriteJSON(lsProgressKey(), data);
  }

  function loadNotes() {
    return safeReadJSON(lsNotesKey(), {}); // unitId -> string
  }

  function saveNotes(data) {
    safeWriteJSON(lsNotesKey(), data);
  }

  function loadSettings() {
    return Object.assign(
      {
        accent: "en-GB",
        speed: 1,
        viewMode: "bilingual",
        shadowGapRatio: 1.2,
        autoScroll: true,
        autoChain: true,
        cinemaAutoNext: true,
        cinemaLoop: false,
        nce2VideoVersion: "new"
      },
      safeReadJSON(lsSettingsKey(), {})
    );
  }

  function saveSettings(data) {
    safeWriteJSON(lsSettingsKey(), data);
  }

  /* ------------------------------------------------------------------------
     本地 ./audio/manifest.json 自动检测（通过 HTTP 启动时生效）
     ------------------------------------------------------------------------ */
  async function fetchLocalAudioManifest() {
    if (global.location.protocol === "file:") {
      return { audioMap: {}, lrcMap: {}, available: false };
    }
    try {
      var book = global.NCEBook && global.NCEBook.getBook ? global.NCEBook.getBook() : { manifestDir: "audio" };
      var resolveUrl = (global.NCEAudioSource && global.NCEAudioSource.resolve)
        ? global.NCEAudioSource.resolve
        : function (p) { return p; };
      const resp = await fetch(resolveUrl(book.manifestDir + "/manifest.json"), { cache: "no-store" });
      if (!resp.ok) return { audioMap: {}, lrcMap: {}, available: false };
      const data = await resp.json();
      const files = Array.isArray(data) ? data : (Array.isArray(data.files) ? data.files : []);
      const pseudoFiles = files.map((name) => ({ name, type: "" }));
      const matched = matchBatchFilesToUnits(pseudoFiles);

      const audioMap = {};
      const lrcMap = {};
      for (const m of matched) {
        if (!m.unitId) continue;
        const encoded = m.file.name.split("/").map(encodeURIComponent).join("/");
        const url = resolveUrl(`${book.manifestDir}/${encoded}`);
        if (m.isAudio && !audioMap[m.unitId]) audioMap[m.unitId] = { url, fileName: m.file.name };
        if (m.isLrc && !lrcMap[m.unitId]) lrcMap[m.unitId] = { url, fileName: m.file.name };
      }
      return {
        audioMap,
        lrcMap,
        available: true,
        sourceType: (data && data.sourceType) || "local-folder"
      };
    } catch (e) {
      return { audioMap: {}, lrcMap: {}, available: false, sourceType: null };
    }
  }

  global.NCEStorage = {
    STORE_AUDIO,
    STORE_LRC,
    idbPut,
    idbGet,
    idbGetAllKeys,
    idbDelete,
    idbClearAll,
    matchBatchFilesToUnits,
    parseLRC,
    loadProgress,
    saveProgress,
    loadNotes,
    saveNotes,
    loadSettings,
    saveSettings,
    fetchLocalAudioManifest
  };
})(window);

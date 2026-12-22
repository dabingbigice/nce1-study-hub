/* ==========================================================================
   册别配置：新概念英语 1 / 2 / 3 切换
   ========================================================================== */
(function (global) {
  var BOOKS = {
    1: {
      key: "NCE1",
      name: "新概念英语 1",
      mark: "NCE·1",
      sub: "First Things First · 144 课双课学习台",
      unitLabel: "单元",
      totalUnits: 72,
      singleLesson: false,
      manifestDir: "audio"
    },
    2: {
      key: "NCE2",
      name: "新概念英语 2",
      mark: "NCE·2",
      sub: "Practice and Progress · 96 课精读学习台",
      unitLabel: "课",
      totalUnits: 96,
      singleLesson: true,
      manifestDir: "audio2"
    },
    3: {
      key: "NCE3",
      name: "新概念英语 3",
      mark: "NCE·3",
      sub: "Developing Skills · 60 课进阶精读台",
      unitLabel: "课",
      totalUnits: 60,
      singleLesson: true,
      manifestDir: "audio3"
    }
  };

  var ORDER = [1, 2, 3];

  var current = 2;
  try {
    var ls = global.localStorage;
    // 一次性迁移到「默认第二册第一课」：忽略旧浏览器残留的册别与课次，
    // 并把第二册当前课次复位到 L1（保留已学单元记录，不丢进度）。
    if (ls.getItem("nce-default-book-v3") !== "1") {
      current = 2;
      ls.setItem("nce-study-book", "2");
      try {
        var p2 = JSON.parse(ls.getItem("nce2-study-progress-v1") || "{}");
        p2.lastUnitId = 1;
        if (!p2.units || typeof p2.units !== "object") p2.units = {};
        ls.setItem("nce2-study-progress-v1", JSON.stringify(p2));
      } catch (e2) {}
      ls.removeItem("nce-book1-unlocked");
      ls.setItem("nce-default-book-v3", "1");
    } else {
      var saved = parseInt(ls.getItem("nce-study-book") || "2", 10);
      if (ORDER.indexOf(saved) !== -1) current = saved;
    }
    // 防绕过：未通过 lab273 密码验证的浏览器不允许直接落在第一册
    if (current === 1 && ls.getItem("nce-book1-unlocked-v2") !== "1") {
      current = 2;
      ls.setItem("nce-study-book", "2");
    }
  } catch (e) {}

  function getBook() { return BOOKS[current]; }
  function getBookId() { return current; }
  function setBook(id) {
    if (ORDER.indexOf(id) === -1) return;
    current = id;
    try { global.localStorage.setItem("nce-study-book", String(id)); } catch (e) {}
  }
  function nextBookId() {
    var idx = ORDER.indexOf(current);
    return ORDER[(idx + 1) % ORDER.length];
  }
  function data(prefix) {
    var key = getBook().key + "_" + prefix;
    return global[key];
  }

  global.NCEBook = {
    BOOKS: BOOKS, ORDER: ORDER, getBook: getBook, getBookId: getBookId,
    setBook: setBook, nextBookId: nextBookId, data: data
  };
})(window);

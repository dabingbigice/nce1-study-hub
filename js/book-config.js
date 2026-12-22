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
    var saved = parseInt(global.localStorage.getItem("nce-study-book") || "2", 10);
    if (ORDER.indexOf(saved) !== -1) current = saved;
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

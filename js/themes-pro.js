/* NCE 精听工坊 · PRO 主题交互层：量子粒子星网 / 流体极光 / 便当漂浮几何 Canvas 特效 + 卡片追光倾斜 + 点击火花 + 滚动渐入 */
(function () {
  "use strict";
  var root = document.documentElement;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var mouse = { x: -999, y: -999 };
  window.addEventListener("pointermove", function (e) { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });

  var PRO = [{id:"nvidia"},{id:"spacex"},{id:"fluent"},{id:"nothing"},{id:"rolex"},{id:"notion"},{id:"openai"},{id:"airbnb"},{id:"playstation"},{id:"cyberpunk"},{id:"synthwave"},{id:"swiss"},{id:"ink"},{id:"deepsea"},{id:"quantum"},{id:"aurora"},{id:"bento"}];
  /* ---------------- Canvas 特效引擎 ---------------- */
  var stage = document.querySelector(".ambient-stage");
  var cv = document.createElement("canvas");
  cv.className = "pro-fx"; cv.setAttribute("aria-hidden", "true");
  if (stage) stage.appendChild(cv);
  var ctx = cv.getContext("2d"), W = 0, H = 0, VW = 0, VH = 0, dpr = 1, raf = 0, state = {};
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    // 用舞台自身尺寸（fixed inset:0，即当前可视视口）而非 innerWidth/innerHeight：
    // iOS 旋转/地址栏伸缩时 inner* 会先跳动，画布跟着改尺寸会让整页背景反复重绘闪烁
    VW = stage ? stage.clientWidth : innerWidth;
    VH = stage ? stage.clientHeight : innerHeight;
    if (VW <= 0 || VH <= 0) return;
    cv.style.width = VW + "px"; cv.style.height = VH + "px";
    W = cv.width = Math.round(VW * dpr); H = cv.height = Math.round(VH * dpr);
    state = {};
  }
  // 旋转时 Safari 会连续触发一串 resize，防抖到视口稳定后再重建画布
  var resizeTimer = 0;
  function queueResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  }
  window.addEventListener("resize", queueResize);
  window.addEventListener("orientationchange", queueResize);

  var fx = {
    nvidia: function (t) {
      var s = state, g = 40 * dpr;
      if (!s.p) { s.p = []; for (var i = 0; i < 26; i++) s.p.push({ x: Math.floor(Math.random() * W / g) * g, y: Math.floor(Math.random() * H / g) * g, dx: 1, dy: 0, trail: [], life: 0 }); }
      ctx.fillStyle = "rgba(0,0,0,.06)"; ctx.globalCompositeOperation = "destination-out"; ctx.fillRect(0, 0, W, H); ctx.globalCompositeOperation = "source-over";
      s.p.forEach(function (o) {
        var sp = 2 * dpr; o.x += o.dx * sp; o.y += o.dy * sp; o.life++;
        if (o.x % g === 0 && o.y % g === 0 && Math.random() < .3) { var r = Math.random(); if (o.dx) { o.dx = 0; o.dy = r < .5 ? 1 : -1; } else { o.dy = 0; o.dx = r < .5 ? 1 : -1; } }
        if (o.x < 0 || o.x > W || o.y < 0 || o.y > H || o.life > 600) { o.x = Math.floor(Math.random() * W / g) * g; o.y = Math.floor(Math.random() * H / g) * g; o.life = 0; }
        ctx.fillStyle = "rgba(118,185,0,.7)"; ctx.fillRect(o.x - dpr, o.y - dpr, 2 * dpr, 2 * dpr);
        if (o.life % 40 === 0) { ctx.strokeStyle = "rgba(118,185,0,.5)"; ctx.strokeRect(o.x - 3 * dpr, o.y - 3 * dpr, 6 * dpr, 6 * dpr); }
      });
    },
    spacex: function (t) {
      var s = state;
      if (!s.st) { s.st = []; for (var i = 0; i < 260; i++) s.st.push({ x: (Math.random() - .5) * W * 2, y: (Math.random() - .5) * H * 2, z: Math.random() * W }); }
      ctx.clearRect(0, 0, W, H);
      var cx = W / 2 + (mouse.x > 0 ? (mouse.x * dpr - W / 2) * -.05 : 0), cy = H / 2 + (mouse.y > 0 ? (mouse.y * dpr - H / 2) * -.05 : 0);
      s.st.forEach(function (o) {
        o.z -= 1.2 * dpr; if (o.z < 1) { o.z = W; o.x = (Math.random() - .5) * W * 2; o.y = (Math.random() - .5) * H * 2; }
        var k = 300 * dpr / o.z, x = cx + o.x * k, y = cy + o.y * k, r = Math.max(.3, (1 - o.z / W) * 1.8) * dpr;
        if (x < 0 || x > W || y < 0 || y > H) return;
        ctx.fillStyle = "rgba(255,255,255," + (1 - o.z / W) + ")"; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
      });
    },
    nothing: function (t) {
      var gap = 22 * dpr, mx = mouse.x * dpr, my = mouse.y * dpr;
      if (!state.cs || t - state.cs > 1000) { state.cs = t; state.dark = getComputedStyle(root).colorScheme.indexOf("light") !== 0 || matchMedia("(prefers-color-scheme: dark)").matches && getComputedStyle(root).colorScheme !== "light"; }
      var dark = state.dark;
      ctx.clearRect(0, 0, W, H);
      for (var y = gap / 2; y < H; y += gap) for (var x = gap / 2; x < W; x += gap) {
        var d = Math.hypot(x - mx, y - my), k = Math.max(0, 1 - d / (180 * dpr));
        var pulse = .5 + .5 * Math.sin(t / 700 + (x + y) / (90 * dpr));
        var a = .07 + k * .75 + pulse * .04;
        ctx.fillStyle = (k > .6 ? "rgba(215,25,33," : (dark ? "rgba(255,255,255," : "rgba(0,0,0,")) + a + ")";
        ctx.beginPath(); ctx.arc(x, y, (1 + k * 1.6) * dpr, 0, 6.283); ctx.fill();
      }
    },
    playstation: function (t) {
      var s = state;
      if (!s.p) { s.p = []; for (var i = 0; i < 28; i++) s.p.push({ x: Math.random() * W, y: Math.random() * H, r: (6 + Math.random() * 12) * dpr, k: i % 4, v: (.2 + Math.random() * .4) * dpr, a: Math.random() * 6, ph: Math.random() * 6 }); }
      ctx.clearRect(0, 0, W, H); ctx.lineWidth = 1.5 * dpr;
      var cols = ["rgba(0,214,143,", "rgba(255,90,122,", "rgba(130,170,255,", "rgba(220,120,255,"];
      s.p.forEach(function (o) {
        o.y -= o.v; o.a += .004; if (o.y < -40) { o.y = H + 40; o.x = Math.random() * W; }
        var dx = o.x - mouse.x * dpr, dy = o.y - mouse.y * dpr, d = Math.hypot(dx, dy); if (d < 150 * dpr) { o.x += dx / d * 1.8; o.y += dy / d * 1.8; }
        var al = .25 + .2 * Math.sin(t / 1200 + o.ph);
        ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(o.a); ctx.strokeStyle = cols[o.k] + al + ")"; ctx.beginPath();
        if (o.k === 0) { ctx.moveTo(0, -o.r); ctx.lineTo(o.r * .87, o.r * .5); ctx.lineTo(-o.r * .87, o.r * .5); ctx.closePath(); }
        else if (o.k === 1) { ctx.arc(0, 0, o.r, 0, 6.283); }
        else if (o.k === 2) { ctx.moveTo(-o.r, -o.r); ctx.lineTo(o.r, o.r); ctx.moveTo(o.r, -o.r); ctx.lineTo(-o.r, o.r); }
        else { ctx.rect(-o.r * .8, -o.r * .8, o.r * 1.6, o.r * 1.6); }
        ctx.stroke(); ctx.restore();
      });
    },
    cyberpunk: function (t) {
      var s = state;
      if (!s.d) { s.d = []; for (var i = 0; i < 70; i++) s.d.push({ x: Math.random() * W, y: Math.random() * H, l: (20 + Math.random() * 60) * dpr, v: (3 + Math.random() * 6) * dpr, c: ["#ff2a9d", "#00f0ff", "#fcee0a"][i % 3] }); }
      ctx.clearRect(0, 0, W, H); ctx.lineWidth = 1.5 * dpr;
      s.d.forEach(function (o) {
        o.y += o.v; if (o.y - o.l > H) { o.y = -10; o.x = Math.random() * W; }
        var g = ctx.createLinearGradient(0, o.y - o.l, 0, o.y); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, o.c);
        ctx.strokeStyle = g; ctx.globalAlpha = .55; ctx.beginPath(); ctx.moveTo(o.x, o.y - o.l); ctx.lineTo(o.x, o.y); ctx.stroke();
      });
      ctx.globalAlpha = 1;
    },
    deepsea: function (t) {
      var s = state;
      if (!s.b) { s.b = []; for (var i = 0; i < 46; i++) s.b.push({ x: Math.random() * W, y: Math.random() * H, r: (2 + Math.random() * 7) * dpr, v: (.3 + Math.random() * .8) * dpr, ph: Math.random() * 6 }); }
      ctx.clearRect(0, 0, W, H);
      s.b.forEach(function (o) {
        o.y -= o.v; o.x += Math.sin(t / 900 + o.ph) * .4 * dpr; if (o.y < -20) { o.y = H + 20; o.x = Math.random() * W; }
        var dx = o.x - mouse.x * dpr, dy = o.y - mouse.y * dpr, d = Math.hypot(dx, dy); if (d < 120 * dpr) { o.x += dx / d * 2.2; o.y += dy / d * 2.2; }
        ctx.strokeStyle = "rgba(120,255,235,.55)"; ctx.fillStyle = "rgba(120,255,235,.07)"; ctx.lineWidth = dpr;
        ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, 6.283); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,.6)"; ctx.beginPath(); ctx.arc(o.x - o.r * .3, o.y - o.r * .3, o.r * .22, 0, 6.283); ctx.fill();
      });
    },
    ink: function (t) {
      var s = state;
      if (!s.p) { s.p = []; for (var i = 0; i < 34; i++) s.p.push({ x: Math.random() * W, y: Math.random() * H, r: (2 + Math.random() * 3) * dpr, vy: (.25 + Math.random() * .5) * dpr, ph: Math.random() * 6, a: Math.random() * 6 }); }
      ctx.clearRect(0, 0, W, H);
      s.p.forEach(function (o) {
        o.y += o.vy; o.x += Math.sin(t / 1400 + o.ph) * .6 * dpr; o.a += .02; if (o.y > H + 20) { o.y = -20; o.x = Math.random() * W; }
        ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(o.a); ctx.scale(1, .55); ctx.fillStyle = "rgba(217,164,65,.5)";
        ctx.beginPath(); ctx.arc(0, 0, o.r * 1.6, 0, 6.283); ctx.fill(); ctx.restore();
      });
    },
    quantum: function (t) {
      var s = state;
      if (!s.p) {
        s.p = []; var n = Math.min(110, Math.floor(VW * VH / 14000));
        for (var i = 0; i < n; i++) s.p.push({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - .5) * .5 * dpr, vy: (Math.random() - .5) * .5 * dpr });
      }
      ctx.clearRect(0, 0, W, H);
      var mx = mouse.x * dpr, my = mouse.y * dpr, link = 150 * dpr;
      s.p.forEach(function (a, i) {
        a.x += a.vx; a.y += a.vy;
        if (a.x < 0 || a.x > W) a.vx *= -1; if (a.y < 0 || a.y > H) a.vy *= -1;
        var dx = a.x - mx, dy = a.y - my, d = Math.hypot(dx, dy);
        if (d < 140 * dpr) { a.x += dx / d * 1.6; a.y += dy / d * 1.6; }
        ctx.fillStyle = "rgba(0,229,255,.8)"; ctx.beginPath(); ctx.arc(a.x, a.y, 1.5 * dpr, 0, 6.283); ctx.fill();
        for (var j = i + 1; j < s.p.length; j++) {
          var b = s.p[j], l = Math.hypot(a.x - b.x, a.y - b.y);
          if (l < link) { ctx.strokeStyle = "rgba(0,229,255," + (1 - l / link) * .28 + ")"; ctx.lineWidth = dpr; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
        }
        if (d < 200 * dpr) { ctx.strokeStyle = "rgba(124,77,255," + (1 - d / (200 * dpr)) * .6 + ")"; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(mx, my); ctx.stroke(); }
      });
    },
    aurora: function (t) {
      var s = state;
      if (!s.b) s.b = [["#8b5cf6", .3, .3], ["#22d3ee", .7, .35], ["#f472b6", .5, .8], ["#6366f1", .2, .75]].map(function (c, i) { return { c: c[0], x: c[1], y: c[2], ph: i * 1.7 }; });
      ctx.clearRect(0, 0, W, H); ctx.globalCompositeOperation = "lighter";
      var mxn = mouse.x > 0 ? mouse.x / (VW || innerWidth) : .5, myn = mouse.y > 0 ? mouse.y / (VH || innerHeight) : .5;
      s.b.forEach(function (b, i) {
        var x = (b.x + Math.sin(t / 3400 + b.ph) * .14 + (mxn - .5) * .08 * (i + 1)) * W;
        var y = (b.y + Math.cos(t / 4100 + b.ph) * .12 + (myn - .5) * .08 * (i + 1)) * H;
        var r = Math.max(W, H) * .42, g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, b.c + "66"); g.addColorStop(1, b.c + "00");
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      });
      ctx.globalCompositeOperation = "source-over";
    },
    bento: function (t) {
      var s = state;
      if (!s.sh) { s.sh = []; var cols = ["#ff5a36", "#ffc233", "#3b82f6", "#a855f7", "#14a05b"];
        for (var i = 0; i < 14; i++) s.sh.push({ x: Math.random() * W, y: Math.random() * H, r: (14 + Math.random() * 30) * dpr, k: i % 3, c: cols[i % 5], v: (.15 + Math.random() * .3) * dpr, a: Math.random() * 6.28 }); }
      ctx.clearRect(0, 0, W, H);
      s.sh.forEach(function (o) {
        o.y -= o.v; o.a += .004; if (o.y < -60 * dpr) { o.y = H + 60 * dpr; o.x = Math.random() * W; }
        var dx = o.x - mouse.x * dpr, dy = o.y - mouse.y * dpr, d = Math.hypot(dx, dy);
        if (d < 160 * dpr) { o.x += dx / d * 2; o.y += dy / d * 2; }
        ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(o.a); ctx.globalAlpha = .16; ctx.fillStyle = o.c;
        if (o.k === 0) { ctx.beginPath(); ctx.arc(0, 0, o.r, 0, 6.283); ctx.fill(); }
        else if (o.k === 1) { ctx.fillRect(-o.r, -o.r, o.r * 2, o.r * 2); }
        else { ctx.beginPath(); ctx.moveTo(0, -o.r); ctx.lineTo(o.r, o.r); ctx.lineTo(-o.r, o.r); ctx.closePath(); ctx.fill(); }
        ctx.restore();
      });
    }
  };

  function loop(t) {
    var f = fx[root.dataset.style];
    // 非 Pro 主题 / 页面隐藏 / 减少动态时停掉 rAF，避免 iOS 上白跑 60fps 空循环
    if (!f || document.hidden || reduce.matches) { raf = 0; return; }
    f(t);
    raf = requestAnimationFrame(loop);
  }
  function startLoop() {
    if (!raf && !reduce.matches && fx[root.dataset.style] && !document.hidden) raf = requestAnimationFrame(loop);
  }
  function stopLoop() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }
  var lastStyle = "";
  function onStyle() {
    var s = root.dataset.style;
    if (s === lastStyle) return; lastStyle = s;
    state = {}; ctx.clearRect(0, 0, W, H);
    var on = Boolean(fx[s]) && !reduce.matches;
    cv.style.display = on ? "" : "none";
    if (on) startLoop(); else stopLoop();
  }
  resize(); onStyle();
  new MutationObserver(onStyle).observe(root, { attributes: true, attributeFilter: ["data-style"] });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) stopLoop(); else startLoop();
  });

  /* ---------------- 卡片：光标追光 + 3D 倾斜（仅 Pro 主题） ---------------- */
  function isPro() { return PRO.some(function (p) { return p.id === root.dataset.style; }); }
  document.addEventListener("pointermove", function (e) {
    if (!isPro()) return;
    var card = e.target.closest && e.target.closest(".card");
    if (!card) return;
    var r = card.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    card.style.setProperty("--gx", (px * 100) + "%"); card.style.setProperty("--gy", (py * 100) + "%");
    if (root.dataset.style === "aurora" && r.height < 520) {
      card.style.setProperty("--ry", ((px - .5) * 6) + "deg"); card.style.setProperty("--rx", ((.5 - py) * 5) + "deg");
    }
  }, { passive: true });
  document.addEventListener("pointerout", function (e) {
    var card = e.target.closest && e.target.closest(".card");
    if (card && !card.contains(e.relatedTarget)) { card.style.removeProperty("--rx"); card.style.removeProperty("--ry"); }
  });

  /* ---------------- 点击火花 ---------------- */
  document.addEventListener("click", function (e) {
    if (!isPro() || reduce.matches || !e.target.closest("button, .btn, a")) return;
    for (var i = 0; i < 8; i++) {
      var sp = document.createElement("i"); sp.className = "pro-spark";
      var a = Math.PI * 2 * i / 8, d = 22 + Math.random() * 22;
      sp.style.left = e.clientX + "px"; sp.style.top = e.clientY + "px";
      sp.style.setProperty("--dx", Math.cos(a) * d + "px"); sp.style.setProperty("--dy", Math.sin(a) * d + "px");
      document.body.appendChild(sp); setTimeout(function (n) { n.remove(); }.bind(null, sp), 750);
    }
  });

  /* ---------------- 滚动渐入 ---------------- */
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } });
    }, { threshold: .05 });
    var tag = function () {
      [].forEach.call(document.querySelectorAll(".study-container > .card, .study-container > section"), function (el) {
        if (!el.dataset.proR) { el.dataset.proR = 1; if (isPro() && !reduce.matches) { el.classList.add("pro-reveal"); io.observe(el); } }
      });
    };
    tag();
  }
})();

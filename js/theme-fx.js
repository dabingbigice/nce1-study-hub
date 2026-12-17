/* ==========================================================================
   主题切换转场增强（零拦截 · 纯附加）
   - 不拦截任何点击/按键，完全不改动 app.js 的切换逻辑
   - 通过 MutationObserver 监听 <html data-style> 变化，播放一次主题色「传送门」转场
   - 用户开启「减少动态效果」时自动跳过
   ========================================================================== */
(function () {
  "use strict";

  var root = document.documentElement;
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var lastStyle = root.dataset.style || "";

  function playVeil() {
    if (reduceMotion.matches) return;
    if (!document.body) return;

    var veil = document.createElement("div");
    veil.className = "theme-veil";
    veil.setAttribute("aria-hidden", "true");
    document.body.appendChild(veil);

    var remove = function () {
      if (veil.parentNode) veil.parentNode.removeChild(veil);
    };
    veil.addEventListener("animationend", remove, { once: true });
    window.setTimeout(remove, 900);
  }

  function onStyleChange() {
    var now = root.dataset.style || "";
    if (now === lastStyle) return;
    lastStyle = now;
    playVeil();
  }

  /* 监听 data-style 属性变化（点击胶囊、风格工坊卡片、T 键轮换都会触发） */
  try {
    new MutationObserver(onStyleChange).observe(root, {
      attributes: true,
      attributeFilter: ["data-style"]
    });
  } catch (err) {
    /* 极老浏览器不支持 MutationObserver 时静默降级 */
  }
})();

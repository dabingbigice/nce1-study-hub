/* ==========================================================================
   音频源配置
   --------------------------------------------------------------------------
   BASE 留空：使用站点本地目录（本地开发 / 127.0.0.1:8765 模式，行为不变）。
   把音频上传到对象存储（如 Cloudflare R2）后，把 BASE 改成公开访问根地址，
   例如 "https://pub-xxxxxxxx.r2.dev"，线上页面即会从该地址加载音频与字幕。

   目录结构需与本地一致：<BASE>/audio/manifest.json、<BASE>/audio/001.mp3 ...
   远程桶需要允许本站跨域读取（CORS：Allow GET，Origin 含 GitHub Pages 域名）。
   ========================================================================== */
(function (global) {
  var BASE = ""; // ← 上传完成后填入 R2 公开域名，例如 "https://pub-xxxxxxxx.r2.dev"

  function resolve(path) {
    var p = String(path || "");
    if (!BASE) return p; // 本地模式：保持相对路径
    return BASE.replace(/\/+$/, "") + "/" + p.replace(/^\/+/, "");
  }

  global.NCEAudioSource = {
    get base() { return BASE; },
    resolve: resolve,
    enabled: function () { return !!BASE; }
  };
})(window);

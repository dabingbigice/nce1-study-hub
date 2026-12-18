<div align="center">

# 🎧 新概念英语精听学习工坊

**NCE 1 · NCE 2 · NCE 3 —— 纯前端精听、跟读、听写与语法复习学习台**

[![Live Demo](https://img.shields.io/badge/Live_Demo-lab273.pw-6d5efc?style=for-the-badge&logo=googlechrome&logoColor=white)](https://lab273.pw)
[![GitHub Stars](https://img.shields.io/github/stars/dabingbigice/nce1-study-hub?style=for-the-badge&color=f5a623&logo=github&logoColor=white)](https://github.com/dabingbigice/nce1-study-hub/stargazers)
[![Last Commit](https://img.shields.io/github/last-commit/dabingbigice/nce1-study-hub?style=for-the-badge&logo=git&logoColor=white)](https://github.com/dabingbigice/nce1-study-hub/commits/main)

[![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white)](#)
[![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white)](#)
[![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat-square&logo=javascript&logoColor=black)](#)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-2ea44f?style=flat-square)](#)
[![GitHub Pages](https://img.shields.io/badge/Deployed-GitHub_Pages-222?style=flat-square&logo=github&logoColor=white)](https://lab273.pw)
[![Audio](https://img.shields.io/badge/Audio_%2B_LRC-228_Pairs-ff69b4?style=flat-square&logo=audiomack&logoColor=white)](#)

</div>

> 面向《新概念英语》第一至三册的**纯前端**精听、跟读、听写与语法复习学习台。原生 HTML / CSS / JavaScript 编写，**无框架、无构建、无后端**——课文、语法笔记、MP3 录音与双语 LRC 字幕随站点静态部署，学习进度保存在浏览器本地。

<p align="center">
  <a href="https://lab273.pw"><b>🌐 在线体验</b></a> ·
  <a href="https://github.com/dabingbigice/nce1-study-hub"><b>⭐ GitHub 仓库</b></a> ·
  <a href="https://github.com/dabingbigice/nce1-study-hub/issues"><b>🐛 反馈问题</b></a>
</p>

## ✨ 亮点速览

| 🎧 精听播放器 | 🎤 跟读舞台 | 📝 听写与语法 | 🎨 主题外观 |
| :--- | :--- | :--- | :--- |
| 内置 MP3 + LRC 自动同步<br>1.00×–2.00× 倍速<br>影子跟读 · 自动连播 ×5 | LIVE STUDIO STAGE<br>歌词式逐句高亮<br>点击任意句重听 | 精听与字幕 / 听写填空<br>语法笔记 / 课文原文<br>每阶段语法总复习 | 18 套主题风格<br>跟随系统 / 浅色 / 深色<br>PRO Canvas 动效 |

## 📚 教材与内置内容

| 册别 | 原名 | 学习单元 | 阶段 | 内置音频（目录） |
| :--- | :--- | :--- | :---: | :--- |
| **第一册 NCE 1** | First Things First | 144 课 / 72 个双课单元（奇数为课文，偶数为句型操练） | 6 | 72 组 MP3 + LRC（`audio/`） |
| **第二册 NCE 2** | Practice and Progress | 96 课 | 6 | 96 组 MP3 + LRC（`audio2/`） |
| **第三册 NCE 3** | Developing Skills | 60 课 | 6 | 60 组 MP3 + LRC（`audio3/`） |

- 合计 **228 段课文录音 + 228 份逐句中英对照 LRC**（约 463 MB），全部为真实课文配套音频，随仓库直接部署。
- 每课均内置中英对照课文、逐句时间轴、语法笔记；每个阶段另配阶段语法总复习。

## 🚀 功能特性

### 🗂️ 三册切换与课程管理

- 顶栏一键在 **NCE 1 → NCE 2 → NCE 3** 间循环切换，三册的课文、音频清单与学习进度各自独立。
- 侧栏支持按课号、英文/中文标题或语法要点实时搜索，并显示全书通关进度、阶段分组与各阶段已掌握课数。
- 每课学习状态可在「未开始 → 学习中 → 已掌握 ✓」间切换，侧栏同步显示状态圆点，并自动记住上次学到的课次。
- 侧栏阶段标题与「语法笔记」页均可打开「阶段语法总复习」。

### 🎵 精听播放器

- **音源**：自动读取对应册别的 `manifest.json`，播放内置 MP3 并同步 LRC 字幕；无音频或直接以 `file://` 打开时，自动改用浏览器语音朗读，可选英音 UK / 美音 US。
- **播放控制**：播放 / 暂停、停止、上一句 / 下一句（或后退 / 前进 5 秒）、进度拖动。
- **倍速**：1.00×–2.00×，步进 0.05×。
- **影子跟读**：0–2.5× 句长停顿留白（0 为关闭），每句播完自动暂停并显示倒计时条。
- **自动连播 ×5**（默认开启）：整课完整播放 5 遍后自动进入下一课继续播放，最后一课播完回到第一课；按钮实时显示已播遍数（`n/5`）。

### 🎤 歌词式跟读舞台（LIVE STUDIO STAGE）

- 播放器下方常驻纯英文歌词式台词区，朗读到当前句时自动高亮并滚动。
- 点击任意一句即可从该句重听，内置防闪烁锁定，避免点击瞬间高亮被同步逻辑抢回。

### 📝 四标签学习工作区

| 标签 | 说明 |
| :--- | :--- |
| **精听与字幕** | 中英对照 / 纯英文 / 纯中文 / 盲听遮罩 4 种视图；逐句列表点击即可单句点读。 |
| **听写填空** | 逐句挖空关键词，句首小喇叭单句试听；支持「批改答案」「显示答案」「重新出题」并展示得分。 |
| **语法笔记** | 每课大白话语法笔记，包含公式、课文原句、避坑对比与记忆口诀；可跳转本阶段总复习。 |
| **课文原文** | 中英对照 / 纯英文 / 纯中文阅读视图，附带课文统计；点击任意一句弹出该句翻译，弹窗内可朗读本句。 |

### 🎨 18 套主题风格

- **旗舰官网 10 套**（`css/themes.css` + `css/themes-extra.css`）：曜石星穹、苹果液态玻璃、极光官网、黑金奢华、未来光刃、极夜黑白、霓虹律动、暖砂书院、星云深空、多巴胺几何。
- **PRO 主题 8 套**（`css/themes-pro.css` + `js/themes-pro.js`）：量子座舱、流光岛屿、便当矩阵、赛博朋克、复古日落、瑞士商务、墨金国风、深海荧光。
- 通过顶栏快捷胶囊、右上角「风格工坊」弹窗或按 `T` 键轮换；风格工坊内还可选择「风格默认 / 强制浅色 / 强制深色」。
- 设置弹窗支持「跟随系统 / 浅色纸感 / 深色护眼」三态明暗。
- PRO 主题附带 Canvas 特效（粒子星网、流体极光、漂浮几何、霓虹线雨、深海气泡、金箔等）、卡片追光与 3D 倾斜、点击火花、滚动渐入；主题切换带传送门转场，并遵循系统「减少动态效果」偏好。

### 💾 本地保存、备份与多端适配

- 学习进度、上次课次和播放偏好按册独立保存于 `localStorage`，主题风格与明暗模式保存在浏览器本地。
- 设置弹窗支持导出学习进度 JSON 备份与导入恢复。
- 适配桌面与手机：窄屏下侧栏变为抽屉导航，标签栏与播放控件自动重排，触控目标不小于 44px 并适配屏幕安全区。
- 支持键盘快捷键，并提供语义化标签页 / 弹窗、跳转主内容链接与 ARIA 实时播报等无障碍支持。

## ⌨️ 键盘快捷键

| 按键 | 功能 |
| :---: | :--- |
| <kbd>Space</kbd> | 播放 / 暂停 |
| <kbd>←</kbd> / <kbd>→</kbd> | 上一句 / 下一句（或后退 / 前进 5 秒） |
| <kbd>S</kbd> | 开启 / 关闭影子跟读 |
| <kbd>B</kbd> | 盲听遮罩一键显隐 |
| <kbd>T</kbd> | 轮换主题风格 |
| <kbd>[</kbd> / <kbd>]</kbd> | 上一课 / 下一课 |

> 焦点位于输入框或弹窗打开时，快捷键自动避让。

## 🚀 快速开始

### 在线使用

直接访问 **<https://lab273.pw>**（GitHub Pages 托管，`CNAME` 指向自定义域名）。

### 本地运行

在项目根目录启动任意静态 HTTP 服务，例如：

```bash
python -m http.server 8765
```

然后浏览器打开 <http://127.0.0.1:8765/>。

> [!IMPORTANT]
> 内置音频通过 `manifest.json` 异步扫描并按相对路径加载，必须经由 `http(s)` 访问。直接双击 `index.html`（`file://`）不会读取到音频与 LRC，页面会自动退回浏览器朗读模式。

## 📁 项目结构

```text
.
├── index.html                 # 单页应用骨架：播放器、跟读舞台、四个标签页与弹窗
├── css/
│   ├── styles.css             # 布局、组件、响应式与动效
│   ├── themes.css             # 5 套基础旗舰风格
│   ├── themes-extra.css       # 5 套扩展官网风格
│   └── themes-pro.css         # 8 套 PRO 风格
├── js/
│   ├── book-config.js         # 三册配置与切换
│   ├── lessons-part1.js       # 第一册课文数据（前半）
│   ├── lessons-part2.js       # 第一册课文数据（后半，合并为完整 72 单元）
│   ├── nce2-lessons.js        # 第二册 96 课数据
│   ├── nce3-lessons.js        # 第三册 60 课数据
│   ├── grammar-notes-part1.js # 第一册语法笔记（前半）
│   ├── grammar-notes-part2.js # 第一册语法笔记与阶段复习（后半）
│   ├── nce2-grammar-notes.js  # 第二册语法笔记与阶段复习
│   ├── nce3-grammar-notes.js  # 第三册语法笔记与阶段复习
│   ├── audio-source.js        # 音频源 BASE 配置（本地相对路径 / 对象存储）
│   ├── storage.js             # LRC 解析、本地进度与 IndexedDB 缓存
│   ├── app.js                 # 应用主逻辑：播放器、听写、复习、主题与备份
│   ├── theme-fx.js            # 主题切换转场
│   └── themes-pro.js          # PRO 主题 Canvas 特效与卡片交互
├── audio/                     # 第一册：72 组 MP3 + LRC + manifest.json
├── audio2/                    # 第二册：96 组 MP3 + LRC + manifest.json
├── audio3/                    # 第三册：60 组 MP3 + LRC + manifest.json
├── CNAME                      # GitHub Pages 自定义域名
└── README.md
```

## 🛠️ 技术栈

- **原生三件套**：HTML5 + CSS3（CSS 变量、`light-dark()`、独立主题样式层）+ 原生 JavaScript，无第三方运行时依赖。
- **播放与字幕**：HTMLAudioElement 播放 MP3，配合 LRC 时间轴实现逐句高亮与点击重听；Web Speech API 作为朗读降级方案。
- **动效与主题**：Canvas 2D 绘制 PRO 主题动态背景，`IntersectionObserver` / `MutationObserver` 驱动滚动渐入与主题转场。
- **本地持久化**：`localStorage` 保存学习进度与设置，`IndexedDB` 兼容旧版离线缓存的音频 / 字幕。

## 🎧 音频与部署

- 音频目录结构统一：`<册别目录>/<三位编号>.mp3` 与同名 `.lrc`，并由 `manifest.json` 列出全部文件；应用按编号自动匹配课次。第一册按奇数课编号（`001`、`003` … `143`），第二、三册按实际课号编号。
- 在线版当前由 GitHub Pages 直接托管仓库内的全部音频与字幕（约 463 MB），打开页面后自动扫描对应册别的 `manifest.json` 并同步字幕。
- 音频加载地址集中在 `js/audio-source.js` 的 `BASE` 变量：留空表示从本站相对路径加载；若改由对象存储（如 Cloudflare R2）分发，将 `BASE` 设为公开访问根地址，并配置允许站点跨域读取的 CORS 即可，本地行为不变。

## 📄 版权说明

《新概念英语》原版教材课文与配套录音版权归朗文出版公司（Pearson Longman）及外语教学与研究出版社（外研社）所有。本仓库 `audio/`、`audio2/`、`audio3/` 中的双语 LRC 与音频来自公开社区学习资源，仅供个人学习研究使用，请勿用于商业传播；如需正版音频，请通过正版图书随书二维码、「外研通」App 或公共图书馆数字资源获取。本项目为非官方学习工具，与上述权利人无关。

---

<div align="center">

如果这个项目对你的英语学习有帮助，欢迎点一个 ⭐ **Star** 支持一下！

<sub>Made with ❤️ for NCE learners</sub>

</div>

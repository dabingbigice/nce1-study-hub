# Kaggle 生图系统（独立）

一套**独立于原有 8799 插画监控台**的 Kaggle 生图系统。两者互不影响：

| | 原批量监控台 | 本系统（Kaggle 生图） |
|---|---|---|
| 端口 | 8799 | 8801 |
| 进程 | illustrations/.progress_server.py | kaggle-studio/server.py |
| 存储 | illustrations/ | kaggle-studio/state/, outputs/ |
| 用途 | NCE 课文批量插画流水线 | 自由提示词生图 / 预设 / 作品库 |
| 后端 | 模型链（comfy/百炼/nano…） | Kaggle / Colab / 百炼 可选 |

## 启动

双击 `启动Kaggle生图系统.bat`，或命令行：
```bash
cd D:/nce1-study-hub/kaggle-studio
C:/Users/Administrator/.workbuddy/binaries/python/versions/3.13.12/python.exe server.py
```
浏览器打开 http://127.0.0.1:8801/ 。页面右上角可切换回原 8799 监控台。

## 首次配置（一次性）

1. Kaggle → Account → Create New API Token，下载 `kaggle.json`；
2. 放到 `C:/Users/Administrator/.kaggle/kaggle.json`；
3. 页面 Kaggle 状态卡里填 kernel 名（如 `你的用户名/nce-gen`）→ 点「设置 Kernel」；
4. 输入提示词 → 选 Kaggle 后端 → 开始生成。首次约 3–8 分钟（装依赖+下权重）。

不用装 `kaggle` CLI，系统自带纯 REST 实现。执行引擎在 `~/.workbuddy/skills/kaggle-gen/`。

## 目录

```
kaggle-studio/
  server.py         独立 Web 服务（8801）
  bridge.py         后端桥接（Kaggle/Colab/百炼）
  index.html        生图工坊页面
  启动Kaggle生图系统.bat
  state/            jobs.json / presets.json / config.json（独立状态）
  outputs/          本系统作品库（独立）
```

所有状态与作品都在本目录内，不读写原有系统的任何文件（仅调用同级 skill 作为 Kaggle 执行引擎， Colab/百炼复用根目录已有包装器的只读调用）。

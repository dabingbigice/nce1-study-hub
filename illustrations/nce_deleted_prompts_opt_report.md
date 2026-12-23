# NCE1/NCE2 删除补图：提示词优化与 Kaggle 重跑报告

- 时间：2026-12-23 00:40（Asia/Shanghai）
- 范围：新概念 1 册 89 张 + 新概念 2 册 96 张，共 **185 张**缺图
- 状态：已提交 Kaggle；生成完成后由 `.postgen_pipeline.py` 自动推送并测试，最终结果见 `illustrations/postgen_push_test_report.md`

## 1. 本次做了什么

1. **终止 NCE3 生图**：重启 Kaggle 内核清空当前批次和排在后面的旧 NCE1 队列；本地 NCE3 下载器、NCE1 下载器/看门狗已停止。NCE3 进度保留在 `illustrations/kaggle_nce3_progress.json`（state=stopped，1025/1351）。
2. **重写 185 条提示词**：NCE1 89 条、NCE2 96 条，全部替换任务表中的 `prompt_en` 和 `prompt`。
3. **提交 Kaggle 重跑**：185 张打包注入已加载 FLUX.2 Klein 的内核，输出到 `manifest_regen.json` / `rg_NNN.png`，本地逐张转 JPG、叠英文字幕并写回 `illustrations/nce1|nce2/`。

## 2. 针对四类问题的修复规则

| 原问题 | 提示词层面的修复 |
|---|---|
| 多手、多脚、多臂、肢体融合 | 明确写死 “exactly two arms, two hands, two legs and two feet”，并限定画面最多 2 人；删除 crowds / blurred background figures |
| 表情恐怖、五官扭曲 | 改为 “natural symmetrical face, calm friendly expression, clear eyes”；删除 panic / terror / twisted / screaming 等触发词 |
| 环境恶心、脏乱、破败 | 统一改为 “clean, tidy, well-lit, pleasant”；删除 litter / garbage / grime / decay / rust / cracked / abandoned 等描述 |
| 画面文字、乱码、报纸标题 | 所有纸张、报纸、标牌、屏幕改为 blank and plain；删除 headline / displaying / that reads 等短语 |
| 手部动作导致多手 | 双手默认 relaxed at their sides；必须用手时只写一只手做一个简单动作，另一只手放松 |
| 过度性感化措辞 | 删除 sexy / seductive / voluptuous / hourglass / bodycon / cleavage / mid-thigh 等模板，改为 modest elegant clothing |
| 多人/拥挤场景 | 最多 2 人；NCE2 按台词判断主角性别，不再默认年轻女性 |

## 3. 覆盖范围

- NCE1：89 张 = 删除清单中 77 张 + 任务表中另外 12 张缺图
- NCE2：96 张 = 删除清单中仍缺的 96 张
- 未纳入：8 张旧 `-sNN` 命名的 NCE2 文件（`lesson002-s01` 等），当前任务表已不使用该命名，无对应任务
- 人工修正 7 条：多人剧院、自行车/客厅、邮差信件、Campbell 赛车、Mr. Page 学校等高风险场景

## 4. 示例

**NCE1 L143-s08（原：废弃空地/垃圾/破败）**
- 旧：`abandoned clearing... cracked concrete... rusted metal sign... crumpled paper... eerily quiet`
- 新：`A young Chinese woman... stands calmly in a sunlit woodland clearing... modest elegant linen dress... hands relaxed at her sides... clean tidy setting...`

**NCE2 L95-g12（原：恐慌表情/灭火器喷溅）**
- 旧：`his face twisted in panic as he aims the device... chaotic white fog`
- 新：`A young man in a crisp, modest suit stands calmly in a bright, clean office... one hand resting at his side, the other gently raising a fire extinguisher... face relaxed and composed`

**NCE2 L1-g05（原：3 人同框）**
- 旧：前景年轻女性 + 背景一对男女，共 3 人
- 新：`over-the-shoulder view... a young man and a young woman sit close together in the row behind... only the narrator's shoulder is visible`

## 5. 产物与进度

- 优化结果：`illustrations/nce_deleted_prompts_optimized.json`（185 条，含 old/new/status/words）
- 任务表备份：
  - `illustrations/nce_batch_tasks.json.bak-prompt-opt-20261223-001052`
  - `illustrations/nce_batch_tasks.json.bak-prompt-fix-20261223-001342`
  - 临时任务表同目录同名备份
- 提交脚本：`.kk_regen_deleted.py`
- 下载/落地：`.kk_deleted_downloader.py`
- 实时进度：`illustrations/kaggle_deleted_regen_progress.json`
- 日志：`illustrations/kk_deleted_downloader.log`

## 6. 验收

- 185 条提示词全部通过：无禁用词、最长 105 词、无未替换的旧模板
- 抽检 4 张 NCE1 成品（`lesson003-s14`、`lesson009-s13`、`lesson011-s01`、`lesson011-s03`）：无多手多脚、五官自然、环境干净；仅有预期的底部台词字幕
- 测试批 NCE2 场景（森林、办公室灭火器、机场）同样通过

## 7. 后续

- 批次预计约 4 小时跑完（185 张 × 约 78 秒/张）；`kaggle_deleted_regen_progress.json` 会持续更新
- 若下载器中断，重跑 `python .kk_deleted_downloader.py` 即可续传（已落地的图会自动跳过）
- 若个别图仍有问题，把对应 `lessonNNN-gNN.jpg` 加入重画队列即可单独重跑

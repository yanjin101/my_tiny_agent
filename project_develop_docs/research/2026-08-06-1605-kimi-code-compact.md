# kimi code compact 机制调研 + agent 压缩趋势洞察

> 创建日期: 2026-08-06 16:05
> 场景: 用户灵感——调查 kimi code 的 compact 机制是否利用"信息热度/使用频率"做算法优化，还是纯 LLM compact。调研结论：**纯 LLM 摘要 + recency 结构保留，无热度/频率评分**。延伸洞察：随着上下文窗口增长 + 思维链进步，**compact 复杂度被 LLM 吸收，agent 层只做 trivial compact**。背景：mypi 有 `src/compaction/`，需对比确认方向是否一致。源码：`D:/learn/agent/kimi-code`（monorepo，agent-core v1 + agent-core-v2）。

---

## 1. kimi code compact 机制（源码调研结论）

### 1.1 架构

| 职责 | v1 (agent-core) | v2 (agent-core-v2，现行) |
|---|---|---|
| 触发判断 | `src/agent/compaction/strategy.ts:41` `DefaultCompactionStrategy.shouldCompact/shouldBlock` | `src/agent/fullCompaction/strategy.ts:100`（+:40 `RuntimeCompactionStrategy`） |
| 压缩执行 | `src/agent/compaction/full.ts:70` `FullCompaction`，核心 `compactionRound()` (:400) | `src/agent/fullCompaction/fullCompactionService.ts:142`，核心 `compactionRound()` (:594) |
| 摘要指令 | `compaction-instruction.md`（第一人称交接笔记） | 同左 |
| 保留/重建 | `handoff.ts` + `context/index.ts:314` `applyCompaction()` | `contextMemory/compactionHandoff.ts` + `contextMemoryService.ts:97` |

### 1.2 触发条件

- **自动**：`usedSize >= maxSize * triggerRatio`（默认 **0.85**）或接近 `reservedContextSize = 50_000`（v1 strategy.ts:25-31,51-57）；turn 步进前/后判断（full.ts:270,277）；守卫 `lastCompactedTokenCount`（无新内容不重复压缩）
- **溢出恢复**：捕获 `APIContextOverflowError`/HTTP 413 → 自动压缩，一轮最多 3 次
- **手动**：`/compact` 命令（TUI/ACP/SDK 三入口，`source: 'manual'`）

### 1.3 算法核心（重点）

**压缩本体 = 纯 LLM 摘要**：摘要请求 = `systemPrompt + loopTools + 全部消息历史 + 追加 user 指令`（v1 full.ts:453-469,481-488），提示词要求写"第一人称交接笔记"——**摘要质量由 LLM 决定，无算法打分**。唯一前置裁剪 = `stripDynamicToolContext`（动态工具协议上下文不喂）。

**有算法，但是 recency + token 预算，不是热度/频率**：
1. **溢出裁剪**：`takeRecentMessagesWithinTokenBudget`——从尾部往回按预算（比例 [0.7,0.5,0.35]）保留最近完整消息（full.ts:702-765）
2. **413 media 降级**：图片/音视频 → `[image]` 标记重试
3. **compact 后选择性保留**：真实用户消息 verbatim（≤20k：head 2k + tail 18k，中间 elision 标记）（handoff.ts:257-339）

**无热度/频率维度**：
- 全库搜 `hotness/accessCount/lastUsed/entropy/relevance/frequency`（agent 循环范围）**无消息级热度评分**
- 消息唯一元数据 = `origin: PromptOrigin`（**语义分类**：user/injection/shell_command/cron/hook/retry…，context/types.ts:8-65）——用于"保留还是丢弃"判定，**不是访问计数或热度分**
- token 估算 `estimateTokens` = 纯字符启发式（ASCII ~4 字符/token、非 ASCII ~1 字符/token）

**算法化压缩的历史与现状**：
- **Micro compaction**（真正的选择性压缩：按 cutoff 截断旧大 tool 结果）**已禁用**，flag 已从 registry 移除（micro.ts:50-54,110-114；flags/registry.ts:19-22）
- v2 `computeCompactCount`（部分压缩：maxRecentMessages 4 / maxRecentSizeRatio 0.2）**未启用**（死代码，仅测试引用，strategy.ts:131-221）

### 1.4 保留策略

compact 后 live context = **保留用户消息 + 1 条摘要消息**：
- **保留 verbatim**：真实用户消息（origin=user/user-slash），预算 ≤20k：最旧 2k（head 保任务初衷）+ 最新 18k（tail），中间裁掉插 `<system-reminder>` elision 标记
- **全部丢弃**：assistant / tool call/result / 非真实用户输入（injection/shell/cron/hook/retry）/ 动态工具 schema
- **追加摘要**：`COMPACTION_SUMMARY_PREFIX` + LLM 摘要 + 自动附带的待办列表
- **豁免**：system prompt / 工具定义（不属于消息历史，每次重发）；摘要消息带 `origin.kind='compaction_summary'` 防嵌套压缩

---

## 2. 行业洞察：compact 被 LLM 吃掉

**Agent 技术一年的演化**：langchain（脚手架式，框架发明重要性判断：窗口/热度/相关性）→ claude code（auto compaction）→ kimi code（现行）。**kimi code 与 claude code 的压缩机制无根本性区别**——都是"LLM 盲摘要 + recency 结构保留"。

**本质解释**：compact 要解决的唯一问题是"什么重要、什么可丢"。这个**重要性判断**正从 agent 算法（统计特征）**转移到 LLM（语义理解）**——LLM 读完整段历史，语义上自然知道哪个决定关键、哪个教训要留；任何统计特征（热度/频率）都比不上语义理解。

**实证**：kimi 的 Micro compaction（算法化裁剪）**被禁用**、computeCompactCount **是死代码**——他们真实尝试过算法化压缩，结论是"不如直接让 LLM 摘要"。这是行业用脚投票。

**推论**：随着上下文窗口增长 + 思维链方式提升，compact 会越来越 trivial（LLM 盲摘要 + 简单 recency 保留），**压缩复杂度被 LLM 吸收**。agent 层只做 LLM 做不了/做不好的**确定性活**：
- 结构性保留（system/tools 豁免、用户消息 head/tail 预算）
- token 预算硬约束（413 恢复、溢出裁剪）
- 跨会话记忆（单会话 compact 之外的另一层）

**对 mypi 的启示**：mypi 的 `src/compaction/` **不需要**在"热度/频率算法"上差异化（那是被 LLM 吃掉的方向）；保持 trivial 路线（LLM 摘要 + 简单保留）方向正确。

---

## 3. mypi agent runtime compaction 现状对比

### 3.1 实现（src/compaction/index.ts）

| 环节 | mypi 实现 | trivial? |
|---|---|---|
| 触发 | `shouldCompact`：token 估算 > (maxContextSize - reservedContextSize) * thresholdRatio（同 kimi 阈值触发） | ✅ |
| 压缩本体 | `compactHistory`：**纯 LLM 摘要**（buildSummaryPrompt → callLLM） | ✅ |
| 保留 | `applyCompaction`：保留最近 4 条（2 user + 2 assistant）+ 摘要 + system（recency 保留，同 kimi） | ✅ |
| LLM 输入增强 | `extractConcepts`（**关键词启发式**：中文/英文硬编码关键词）/ `extractTasks`（正则）——给摘要 prompt 提供 primaryRequest/keyConcepts/pendingTasks/currentState | ⚠️ 小残留 |
| 降级 | `buildFallbackSummary`（LLM 全失败时统计摘要） | ✅ |
| 重试 | `classifyError`（Deterministic/Transient 分类 + 退避） | ✅ |

### 3.2 结论

**mypi 的 agent runtime（compaction）已经够 trivial**——纯 LLM 摘要 + recency 保留 + 简单启发式输入增强，**无热度/频率/复杂算法**，方向与 kimi code 一致，符合"compact 被 LLM 吃掉"的趋势。

**唯一小观察**：`extractConcepts` 是关键词硬编码启发式（"compaction/token/context/压缩/上下文/窗口/摘要/重试"）——它是**摘要 prompt 的输入增强**（不是压缩决策），价值有限但不算过度设计；若未来要精简，可直接去掉（LLM 摘要自己会处理概念提取）。

---

## 4. 结论

1. **kimi code compact = 纯 LLM 摘要 + recency 结构保留**，不存在"信息热度/使用频率"评分参与决策（Micro compaction 已禁用、computeCompactCount 未启用为实证）
2. **compact 复杂度被 LLM 吸收**——agent 层只做 trivial compact（LLM 盲摘要 + 结构性保留 + token 预算）
3. **mypi compaction 已在这条 trivial 路线上**，无需在压缩算法上差异化；如需改进，方向是"LLM 做不了的确定性活"（跨会话记忆、预算硬约束），不是热度/频率算法

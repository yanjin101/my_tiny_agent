# devlog: compaction（模块过程记忆——决策/坑/演进/未决）

> 本文件是 compaction 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

（暂无/待补充）

## 决策记录

- **保持 trivial，不做热度/频率算法压缩**（2026-08-06）：走"纯 LLM 摘要 + recency 保留"路线。依据 = kimi code compact 实证（research `2026-08-06-1605-kimi-code-compact.md`）——曾试算法化压缩（Micro compaction）已禁用、部分压缩（computeCompactCount）未启用，行业实证"算法化压缩不如 LLM 摘要"。本质：重要性判断从 agent 算法转移给 LLM（语义理解），agent 层只做确定性活（结构性保留 + token 预算硬约束）。**防重开**：勿再引入热度/频率评分。
- **失败分类**：Deterministic（4xx/auth/context_length/invalid）立即停不重试；Transient 退避重试（1s/2s 递增，≤maxRetries）。
- **结构语义**：system 消息豁免（阈值判定/压缩范围 filter role!=="system"，写回原样保留最前）；保留最近 4 条不压缩（keepRecent=4）——当前输入/进行中 tool call 不能被压掉。
- **摘要写回契约**：`[Context Compaction]` 前缀 + assistant role（applyCompaction）——供后续识别压缩来源；LLM 输出强制 `<summary>` 标签，control token 中和（`</summary>` → 零宽空格）防误解析。

## 坑记录

（暂无/待补充——未从现有材料提炼到本模块专属坑；模块自身纪律见 agent.md 开发纪律 1~10）

## 演进里程碑

- **2026-08-06**：设计决策定案（research kimi-code-compact 实证"纯 LLM 摘要 + recency"）
- **2026-08-08（plan 01）**：随 agent 核心从 mypi 移植（types/prompt/clean/index 四件套，`src/agent.ts` 唯一调用方）

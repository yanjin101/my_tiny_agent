# agent.md: compaction（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是上下文压缩（Full-Replace 纯 LLM 摘要）——Agent 上下文接近上限时把历史消息压缩成摘要写回。给开发本模块的 AI：先读本文件，再读 README 设计决策。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: 无独立 spec——设计决策见 `src/compaction/README.md` §设计决策 + research（文档地图）
> 关联 README: `src/compaction/README.md`（外部认知——流程/设计决策）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| 本模块全部导出（index/types/prompt/clean） | 无状态（纯函数） | 无模块级状态/副作用，输入输出全参数传递；被压缩的 messages 归 Agent，模块不持有 |
| messages / config.compaction（`src/agent.ts:17,26`） | Agent | 压缩对象与配置由 Agent 实例持有；`src/agent.ts` 是唯一调用方 |

> 本模块不拥有状态（Scope 自检句：模块销毁不丢任何状态）；改动 Scope 归属必须同步本表。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**压缩流程/入口** → `index.ts` 导出（shouldCompact/compactHistory/applyCompaction 三件套 + 内部重试循环）
- 新增**类型/配置/token 估算** → `types.ts`（CompactResult/CompactionConfig/FailureKind/estimateTokens，签名单一事实源）
- 新增**prompt 结构** → `prompt.ts`（buildSummaryPrompt，4 节：Primary Request/Key Concepts/Pending Tasks/Current State）
- 新增**摘要清洗规则** → `clean.ts`（cleanSummary：标签提取/control token 中和/退化检测）
- 调用方唯一挂点 = `src/agent.ts`（Agent 循环内 shouldCompact→compactHistory→applyCompaction，勿在模块内加副作用）

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. system 消息豁免：阈值判定/压缩范围必须排除 system（shouldCompact/compactHistory 均 filter role!=="system"）；applyCompaction 写回时 system 原样保留最前
2. 保留最近 4 条不压缩（keepRecent=4，2 user+2 assistant）——当前输入/进行中 tool call 不能被压掉，勿改此语义
3. 失败分类：Deterministic（4xx/auth/context_length/invalid）立即停不重试；Transient 退避重试（1s/2s 递增，≤maxRetries）
4. 退化检测：cleanSummary 后 summary < minSummaryLength → degenerate → 重试；耗尽仍空 → buildFallbackSummary 降级，不丢上下文
5. 摘要写回必须带 `[Context Compaction]` 前缀 + assistant role（applyCompaction）——供后续识别压缩来源
6. LLM 输出强制 `<summary>...</summary>` 标签；cleanSummary 提取（兼容 `<!-- summary -->`），无标签回退原文本
7. control token 中和：`</summary>` → 零宽空格版（clean.ts neutralizeControlTokens）——防摘要内标签误解析
8. 保持 trivial：纯 LLM 摘要 + recency 保留，不做热度/频率算法压缩（README 决策）；extractConcepts 关键词启发式仅作 prompt 输入增强，非压缩决策
9. token 估算固定用 estimateTokens/estimateMessagesTokens（中文 1.5/其他 0.3 + 10 overhead/条），勿引入精确 tokenizer
10. 新增错误必须带 `ERR_` 前缀（AGENTS.md 硬规则；现有 1 处裸 Error "没有可压缩的消息" 属存量）

## 文档地图

- README: `src/compaction/README.md`（外部认知——流程/目录/设计决策）
- research: `project_develop_docs/research/2026-08-06-1605-kimi-code-compact.md`（设计依据：kimi code compact 实证，算法压缩 < LLM 摘要）
- 测试: `src/test/compaction.test.ts`（模块测试，位于 src/test/ 下非模块目录内）

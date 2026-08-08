# compaction

上下文压缩模块——当 Agent 上下文接近上限时压缩历史消息。

## 是什么

参照 grok compact 的精简内联版。`shouldCompact` 判断是否需要压缩，`compactHistory` 用 LLM 生成摘要，`applyCompaction` 将摘要写回消息历史，带重试循环与失败降级。

## 目录

```
src/compaction/
├── types.ts   ← CompactResult、CompactionConfig、SummaryPromptInput、FailureKind
├── prompt.ts  ← 摘要 prompt 构建
├── clean.ts   ← 摘要清理（去除 prompt 残留）
└── index.ts   ← 入口编排 + 重试循环
```

## 关键流程

```mermaid
flowchart TD
    A["shouldCompact<br/>context percent > 阈值?"] -- "否" --> E["不压缩"]
    A -- "是" --> B["compactHistory<br/>消息 → LLM 摘要"]
    B --> C{"失败?"}
    C -- "是（重试）" --> B
    C -- "否" --> D["applyCompaction<br/>摘要写回历史（保留 system 消息）"]
```

```
shouldCompact(percent > 阈值)
  → compactHistory(消息 → LLM 摘要，失败重试)
  → applyCompaction(摘要写回历史，保留 system 消息)
```

## 设计决策：保持 trivial，不做热度/频率算法压缩（2026-08-06）

**结论**：compaction 走"纯 LLM 摘要 + recency 结构保留"的 trivial 路线，**不做**信息热度/使用频率等算法优化。

**依据**（`project_develop_docs/research/2026-08-06-1605-kimi-code-compact.md`）：
- kimi code compact = 纯 LLM 摘要 + recency 保留，**无热度/频率评分**——曾试算法化压缩（Micro compaction）已禁用、预留的部分压缩（computeCompactCount）未启用——行业实证"算法化压缩不如 LLM 摘要"
- 本质：compact 的"重要性判断"从 agent 算法（统计特征）**转移给 LLM（语义理解）**——上下文窗口增长 + 思维链进步，压缩复杂度被 LLM 吸收，agent 层只做 trivial compact
- agent 层只做 LLM 做不了的**确定性活**：结构性保留（system/tools 豁免、用户消息 head/tail 预算）、token 预算硬约束

**含义**：本模块保持简单（纯 LLM 摘要 + recency 保留 + 简单启发式输入增强）；`extractConcepts` 关键词启发式是摘要 prompt 的**输入增强**（非压缩决策），可精简可保留。

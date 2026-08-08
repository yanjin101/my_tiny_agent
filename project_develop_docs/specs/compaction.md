# Compaction 模块规格
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 spec（compaction 模块规格说明）

## 业务场景

长对话中上下文不断累积，接近模型上限时性能下降且成本上升。Compaction 模块在上下文占用超过阈值时，用 LLM 将历史消息压缩为摘要，释放上下文空间。

## 核心定义

- **`CompactionConfig`** — `maxContextSize`（模型上下文上限）+ `reservedContextSize`（保留余量）
- **`CompactResult`** — 压缩结果（success / summary / retainedMessageCount 等）
- **`FailureKind`** — 压缩失败分类（重试/降级依据）

## 接口

- `shouldCompact(currentTokens, maxTokens)` — 判断是否触发压缩
- `compactHistory(messages, config)` — LLM 摘要压缩（带重试循环）
- `applyCompaction(messages, summary)` — 摘要写回历史（保留 system 消息）

## 数据流

```
上下文占用 > 阈值
  → shouldCompact 触发
  → compactHistory（buildSummaryPrompt → callLLM → cleanSummary，失败重试）
  → applyCompaction（摘要替换旧消息，保留 system）
```

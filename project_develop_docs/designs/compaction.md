# Compaction 模块设计
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 design（compaction 模块设计说明）

## 设计要点

- **参照 grok compact**：mypi 内联精简版（不引入外部依赖）
- **prompt 与清理分离**：`prompt.ts` 负责摘要 prompt 构建，`clean.ts` 负责去除 LLM 输出中的 prompt 残留——各司其职
- **重试循环**：压缩失败按 `FailureKind` 分类重试，最终失败降级（保留原文）
- **保留 system**：applyCompaction 时 system 消息永不被压缩丢弃

## 文件

```
src/compaction/
├── types.ts   ← CompactResult、CompactionConfig、SummaryPromptInput、FailureKind
├── prompt.ts  ← 摘要 prompt 构建
├── clean.ts   ← 摘要清理
└── index.ts   ← shouldCompact / compactHistory / applyCompaction
```

## 调用方

`src/agent.ts`（run loop 中 `emitContextUsage` 后判断，接近阈值时触发）

# Compaction 模块实施计划
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 plan（compaction 模块开发记录）

## 目标

实现上下文压缩：阈值触发 → LLM 摘要 → 写回历史。

## 步骤（已实施）

1. `types.ts` — CompactResult / CompactionConfig / FailureKind
2. `prompt.ts` — buildSummaryPrompt
3. `clean.ts` — cleanSummary（去 prompt 残留）
4. `index.ts` — shouldCompact / compactHistory（重试）/ applyCompaction
5. agent.ts 接入：上下文占用超阈值时触发

## 验证

- `npm test`（compaction 测试）
- 冒烟：mock 长对话触发压缩，确认摘要写回且 system 保留

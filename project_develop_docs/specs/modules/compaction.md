# Spec: compaction（上下文压缩模块）

> 创建日期: 2026-08-15 15:30
> 场景: 2026-08-10 模块名规则上线时登记为存量（无独立 spec，内容由 README 覆盖）。2026-08-15 用户拍板"补简单 spec 做解释说明，执行模块 README"——补本文件使模块名有 spec 定义（暂行方式减少 check warning）。

## 业务场景

上下文压缩——当 Agent 上下文接近上限时压缩历史消息。参照 grok compact 的精简内联版：`shouldCompact` 判断是否需要压缩，`compactHistory` 用 LLM 生成摘要，`applyCompaction` 将摘要写回消息历史，带重试循环与失败降级。

## 功能范围

- `shouldCompact`：压缩时机判断（上下文接近上限）
- `compactHistory`：LLM 摘要生成
- `applyCompaction`：摘要写回消息历史（重试循环 + 失败降级）

### 什么不做

- 不做全量替换之外的压缩策略（当前 Full-Replace）
- 压缩策略细节以 README/agent.md 为准

## 核心决策

| 决策 | 内容 | 理由 | 落点 |
|------|------|------|------|
| 压缩方式 | 全量替换（Full-Replace，LLM 摘要写回） | 参照 grok compact 精简内联版 | README「是什么」 |
| 失败处理 | 重试循环 + 降级 | 压缩失败不阻断会话 | README「是什么」 |

## 测试接缝

核心测试在 `src/test/`（run-all 聚合）——本模块为存量，详细测试见模块 README。

## 接口定义 / 详细文档

详见模块 README：`src/compaction/README.md`（外部认知）+ `src/compaction/agent.md`（内部开发指南）。

## 成功标准

- [x] 模块名在 spec 有用户讨论的定义（2026-08-15 补 spec 拍板）
- [x] spec 指向模块 README（详细文档单一事实源在 README，本文件为解释说明）

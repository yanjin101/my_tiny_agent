# Postmortem: 记忆系统下一阶段实现
> 场景: 复盘记忆系统下一阶段的设计与实现过程

> 时间：2026-07-30
> 工作流：vibe-design-first
> 实施人：researcher → designer → implementer → verifier

## 做了什么

按设计调研结果实施方案 C（混合推进），完成 5 项：

1. **统一 token 估算算法** — 删掉 `agent.ts` 的独立 `estimateTokenCount()`，改为使用 `compaction/types.ts` 的 `estimateMessagesTokens()`，消除双算法不一致
2. **创建 `src/memory/` 模块骨架** — `MemoryStore` 类（read / append / buildMemoryBlock），存储到 `~/.mypi/memory/{project-hash}/MEMORY.md`
3. **创建 `memoryAppendTool`** — LLM 可调用的写记忆工具，注册到工具系统
4. **Compaction 测试** — 8 个测试覆盖 token 估算、压缩触发、压缩应用
5. **更新设计文档** — `memory-architecture.md` 标记 compaction / memory 新状态

## 自检结果

| 检查项 | 结果 |
|--------|------|
| AGENTS.md 更新 | ❌ 项目结构没变，但 `src/memory/` 新增了目录，需要补 |
| README 更新 | ❌ 未涉及 |
| spec/design 一致 | ✅ memory-architecture.md 已同步 |
| 测试覆盖 | ✅ 全部 60 测试通过（新增 8 个 compaction 测试） |
| package.json 依赖 | ✅ 无新增依赖 |

## 发现的问题

1. `src/memory/` 新建后 AGENTS.md 未同步，补一下
2. `memoryAppendTool` 注册后还要在 `src/index.ts` 中 `createTools()` 注册才可用
3. 启动时记忆注入（`buildMemoryBlock` → system prompt）还未接入

## 改进措施

1. 新增目录后立即更新 AGENTS.md 的项目结构树
2. 工具注册后立即在入口验证可用性

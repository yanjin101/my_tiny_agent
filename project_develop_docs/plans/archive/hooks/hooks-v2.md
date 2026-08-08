# Hook 系统 v2 实施计划
> 创建日期: 2026-07-31 11:10
> 场景: 按 spec/design 将 src/hooks 重构为 observe-only 事件订阅系统并迁移 hook 定义
> 依据: specs/modules/hooks.md（v2 语义）、designs/hooks.md（v2 设计）

## 目标

- src/hooks/ 从 Gate 阻断语义 → observe-only 事件订阅语义
- agent.ts 零改动，通过 `subscribe()` 接线
- 4 个 hook 目录清理：2 删除（纯文档）、2 保留（kimi-code 外部）、1 新增（内部首例 tool-trace）
- check 的 hooks-structure 规则增强

## 步骤

### Phase 1 — src/hooks 重构（5 个文件 + 1 新增）

1. `src/hooks/types.ts` 重写：删 GateKind/HookCheck/HookEventContext/HookResult；加 `HookEventName = AgentEvent["type"]`、`HookEvent {ts, event}`、`Matcher {pattern, field?}`、新 `Hook`、`HookLoadResult.skipped`、`ERR_HOOK_HANDLER_MISSING/LOAD`
2. `src/hooks/events.ts` 重写：事件名从 AgentEvent 派生；删 defaultGate；加 describeEvent
3. `src/hooks/loader.ts` 改造：扫 `*/hook.md`；install.mjs → skipped；handler.mjs 缺失 → 报错；新格式 ## On（`event pattern@field`）/## Observe/## SideEffect
4. `src/hooks/registry.ts` 改造：findMatching(event, agentEvent) 支持 matcher.field
5. `src/hooks/bridge.ts` 新增：createHookBridge — subscribe + 动态 import handler + 异步派发（5s 超时、错误不冒泡）+ unsubscribe
6. `src/hooks/index.ts` 更新导出
7. `src/hooks/README.md` 更新（新语义 + 事件清单 + 判别规则）
8. `src/hooks/hooks.test.ts` 重写（loader/events/registry/bridge 覆盖）

### Phase 2 — hook 目录迁移

9. 删 `.agents/skills/mypi-hooks/reasoning-self-check/`，内容并入 `.agents/skills/develop-workflow/`（新增"AI 输出行为约束"节）
10. 删 `.agents/skills/mypi-hooks/codereview/`
11. 新增 `.agents/skills/mypi-hooks/tool-trace/`（hook.md + handler.mjs：订阅 tool_execution_start/end，追加 .mypi/traces/tool-calls.jsonl）
12. 更新 `.agents/skills/mypi-hooks/README.md`（两类 hook 表格 + 判别规则）

### Phase 3 — check 规则增强

13. `built-in-cli/check/src/checkers/hooks-structure.ts`：每个目录必须 hook.md +（handler.mjs 或 install.mjs）；纯文档目录报 error
14. 若 hooksStructure 配置需要新字段，同步 `built-in-cli/check/default-config.json` 与 `built-in-cli/check/src/config.ts`

### Phase 4 — 验证

15. `npx tsx test/hooks.test.ts` 全绿
16. `npx tsx built-in-cli/check/bin/check.js --checks hooks-structure` 通过
17. 冒烟：跑一个 mock agent 会话 → tool-trace 写入 .mypi/traces/tool-calls.jsonl
18. `npm run typecheck` 通过

## 风险

- 迁移删除 reasoning-self-check 前需确认其内容已完整并入 develop-workflow（git 可恢复，非破坏性）
- handler.mjs 动态 import 在 tsx/Node 下均可用（ESM + pathToFileURL）
- agent.ts subscribe 是同步回调，bridge 内 fire-and-forget 保证不阻塞 emit

## 验收

- [ ] spec 成功标准 1-6 全部满足
- [ ] check + 测试 + 冒烟全过

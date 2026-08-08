# Plan: Hook 系统 v3 实施（接线 + 可观测性解耦 + 双端兼容）

> 创建日期: 2026-08-02 09:00
> 场景: 实现 `specs/modules/hooks.md`（v3）+ `designs/hooks.md`——v2 死代码接线、trace 去耦合（hook 记录 + CLI 消费）、compliance 双端兼容、审计缺陷修复
> 依据: `research/2026-08-02-0838-eve-observability.md`

> 状态：已完成（2026-08-02）
> 实现偏差说明：
> - compliance 程序文件命名：plan 写 `check.mjs`，实际统一为 `handler.mjs`（loader 判别要求 handler.mjs；kimi-code config.toml 指向 handler.mjs）
> - trace hook spanId：design 写"递增序号"，实现用 4 位补零（0001…），保证同 trace 排序稳定
> - hook-spec/On 多事件：实现为"On 节每行一个事件 + loader 展开为多条 Hook 记录（registry key = name::event）"

> **Plan 期开放点**（已定案，见 Design §4.3/§4.4/§6.2）：
> 1. bridge 给 HookEvent 加 `ctx.sessionId`（开闭原则，只增字段）
> 2. tools 层 `traceId` 字段删除（统一 sessionId；traceId 是消费层 CLI 的事）
> 3. compliance 双端兼容：MVP 至少实现 `UserPromptSubmit` 触发（用户提交输入提示）；`Stop` 在 mypi 端语义 = **不阻断 + 记录检查结果到审计日志，由人/check CLI 处置**（随 agent_end 实现，语义不缩水）

## 变更范围

**设计取舍记录**（design 只写终态，取舍背景放此供执行者理解）：
- **llm span 不产生**（design §4.1）：精确记录 LLM 耗时需新增 `llm_call_start/end` 事件 = 改 agent loop，与零侵入约束冲突；取舍：LLM 调用不产生独立 span，token 量级由 `context_usage` 事件写入 run span attrs
- **Stop 映射**（design §6.2）：语义为"不阻断 + 记录审计日志"；触发实现随 agent_end（MVP 至少实现 UserPromptSubmit）
- **trace hook 需订阅 4 事件** → loader `## On` 需支持多事件声明（v2 仅单事件），推荐多行格式；这是 v3 的 loader 扩展点

**新增：**
```
.agents/skills/mypi-hooks/trace/        — trace hook（hook.md + handler.mjs，纯 JS 自包含）
src/hooks/compat.ts                    — kimi-code 兼容事件映射层
built-in-cli/trace/                    — trace 消费 CLI（@mypi/trace：ls / show / help --json）
```

**修改：**
```
src/index.ts                   — hook 接线（loadHooks + register + createHookBridge + compatBridge）
src/hooks/bridge.ts            — HookEvent 增加 ctx: { sessionId }（createHookBridge 增加 context provider 参数）
src/hooks/types.ts             — HookEvent 增加 ctx 字段；HookLoadResult 增加 compatible
src/hooks/loader.ts            — 判别第三类 compatible（On 节 kimi-code 事件白名单）
.agents/skills/mypi-hooks/overseer/hook.md      — 修复格式（日期/场景 + Observe/SideEffect）
.agents/skills/mypi-hooks/compliance-self-check/check.mjs  — 双模式改造（import handle + CLI main，合并完整版）
.agents/skills/mypi-hooks/README.md / src/hooks/README.md / .agents/skills/develop-workflow/hook-spec.md  — 同步 v3
specs/modules/hooks.md        — 状态改为已完成（实现后）
```

**删除：**
```
.agents/skills/mypi-hooks/tool-trace/          — 职责并入 trace hook
.mypi/traces/tool-calls.jsonl                  — 冗余记录
src/trace/（types/tracer/collector/index）     — 内嵌可观测性移除
src/agent.ts 的 trace 内嵌（import + span 调用）
src/llm.ts 的 tracerAls 依赖
src/tools/types/context.ts:8 + registry.ts:60 + types/tool.ts:51 的 traceId
.agents/skills/mypi-hooks/compliance-self-check/install.mjs   — 从未使用，项目自包含
.kimi-code/hooks/check.mjs                     — 副本，合并回源目录后删除
```

## 分步实施

### P1：接线 + 基础修复

**Step 1.1 — bridge 增加 ctx.sessionId**
- `src/hooks/types.ts`：`HookEvent` 增加 `ctx: { sessionId: string }`
- `src/hooks/bridge.ts`：`createHookBridge(agent, registry, options)` 的 options 增加 `sessionId?: string`；构造 hookEvent 时带上 `ctx: { sessionId: options.sessionId ?? "" }`
- 现有测试适配（hooks.test.ts 的 mock 传 sessionId）

**Step 1.2 — src/index.ts 接线**
- import `loadHooks, HookRegistry, createHookBridge`；agent 创建后、TUI 启动前接线
- 传 `sessionId: session.sessionId`（SessionManager 实例已有，agent 主键模式下 = agentId）
- 加载错误/跳过仅 warn，不影响启动
- **验证**：启动 mypi 无报错；overseer 计数文件在工具调用后生成

**Step 1.3 — overseer/hook.md 修复**
- 补 `> 创建日期: 2026-08-02 09:00` + `> 场景`
- `## Check`/`## Action`/`## Gate` → `## Observe`/`## SideEffect`（保留原检测链路描述）
- **验证**：`npm run check` 的 hooks-structure / doc-completeness 通过

**Step 1.4 — 删除 tool-trace + 清理冗余**
- 删 `.agents/skills/mypi-hooks/tool-trace/`、`.mypi/traces/tool-calls.jsonl`
- hooks.test.ts 中依赖 tool-trace 的测试用例同步调整

### P2：trace hook + agent loop 剥离

**Step 2.1 — 新建 trace hook**
- `.agents/skills/mypi-hooks/trace/hook.md`：`## On` = `turn_start`/`turn_end`/`tool_execution_start`/`tool_execution_end`（多事件：hook.md 的 On 支持一行一个事件，loader 按行解析）
  - ⚠️ 注意：现有 loader 的 ON_RE 是单事件解析（v2 spec："绑定单个事件类型"）。trace hook 需订阅 4 个事件——**loader 需支持多事件声明**（On 节多行，每行一个事件；或逗号分隔）。这是 v3 的 loader 扩展点之一，实现时确认格式（推荐：多行，每行 `## On` 下独立一行事件）。
- `handler.mjs`：栈维护 run/tool span，`hookEvent.ctx.sessionId` 作 traceId，落盘 .mypi/traces/ 下按 traceId 分目录、每 span 一文件
  - spanId：递增序号（`001`/`002`…），保证同 trace 排序稳定
  - run attrs：`context_usage` 事件的 tokens（订阅 `context_usage`，记最近一次，`turn_end` 时写入 attrs）
- **验证**：功能测试——mock 事件序列（`turn_start` → tool_start → tool_end → `turn_end`）→ span 文件存在、树结构正确（tool 的 parentSpanId = 对应 run span 的 spanId）

**Step 2.2 — agent.ts 剥离 trace**
- 删 import（createTracer/FileSpanCollector/Span）、run() 内 collector/tracer 创建、`turnSpan`/`llmSpan`/`toolSpan` 全部创建与 end 调用
- 保留：AgentEvent 发射（现状不变）
- **验证**：typecheck 通过；grep `src/agent.ts` 无 `startSpan`/`withSpan`/`tracer` 残留

**Step 2.3 — llm.ts 剥离 trace**
- 删 `import { tracerAls }`、170/211 行 `tracerAls.getStore()` 逻辑
- **验证**：typecheck；grep 无 `tracerAls` 残留

**Step 2.4 — 删除 src/trace/ + tools 层 traceId**
- 删 `src/trace/` 整个目录
- 删 `src/tools/types/context.ts:8`、`src/tools/registry.ts:60`、`src/tools/types/tool.ts:51` 的 traceId
- **验证**：typecheck；grep 全 src 无 `src/trace`/`traceId`/`tracerAls` 残留（除 hooks 模块自身）

### P3：trace CLI 消费

**Step 3.1 — built-in-cli/trace/ 包**
- `package.json`（@mypi/trace，bin: mypi-trace）、`built-in-cli/trace/src/types.ts`（Span 类型，与 trace hook JSON 格式对齐）、`built-in-cli/trace/src/reader.ts`（读 .mypi/traces/，listTrace / readTrace / 重建树）、`built-in-cli/trace/src/index.ts`（命令分发）、`built-in-cli/trace/bin/trace.js`（入口，仿 check/bin/check.js）
- 命令：
  - `mypi-trace ls [--json]` — 列 trace（traceId/sessionId/span 数/起止/耗时），新→旧
  - `mypi-trace show <traceId|prefix> [--json]` — 重建 span 树（缩进树状）；精确 → 前缀 → 歧义报错（参考 eve trace.ts）
  - `mypi-trace help --json` — CLI Harness 合规
- **验证**：对 P2 生成的 span 目录手动跑 ls/show；`help --json` 输出含命令与参数 schema

### P4：compliance 双端兼容

**Step 4.1 — loader 第三类 compatible**
- `src/hooks/events.ts` 或 loader：定义 kimi-code 事件白名单 `COMPAT_EVENT_NAMES = ["UserPromptSubmit", "Stop"]`
- `loader.ts`：目录含 handler.mjs 且 On 节是兼容事件 → `result.compatible`；On 节是未知事件（非 AgentEvent 非兼容）→ 仍 `ERR_HOOK_UNKNOWN_EVENT`
- `types.ts`：`HookLoadResult` 增加 `compatible: Hook[]`
- **验证**：单元测试——compliance 目录计入 compatible，不报错

**Step 4.2 — src/hooks/compat.ts**
- `createCompatBridge(agent, registry, { onUserSubmit })`：index.ts 在 `tui.onSubmit`（用户提交输入）时，对 compatible 列表中订阅 UserPromptSubmit 的 hook 调用 `handler.handle({ id, ts, event: { type: "UserPromptSubmit", input, cwd }, ctx: { sessionId } })`
- **Stop 映射（observe-only，不阻断）**：agent_end 事件触发时，对订阅 Stop 的兼容 hook 调用 `handler.handle({ id, ts, event: { type: "Stop" }, ctx: { sessionId } })`，hook 内部记录检查结果到审计日志（`.mypi/` 或 stdout 提示），由人/check CLI 处置——mypi 端绝无 exit 阻断
- 返回 unsubscribe / 无需（进程生命周期）
- **验证**：功能测试——模拟用户提交 → compliance handler 被调用（副作用：输出提示）；模拟 agent_end → Stop handler 被调用且不阻断

**Step 4.3 — check.mjs 双模式改造**
- 合并 `.kimi-code/hooks/check.mjs`（完整版）的逻辑到源目录 `compliance-self-check/check.mjs`：
  - 导出 `handle(hookEvent)`：`event.type === "UserPromptSubmit"` 时执行检查提示（mypi 端）；`event.type === "Stop"` 时**仅记录检查结果到审计日志**（mypi 端 observe-only，绝无 exit 阻断——exit 2 阻断只在 kimi-code 的 CLI 执行上下文里）
  - main 分支：读 stdin JSON `hook_event_name === "UserPromptSubmit"` 时执行同一逻辑（kimi-code 端）
  - 共享核心函数 `runComplianceCheck({ projectRoot, input, cwd })`
- **验证**：`node check.mjs` 无 stdin 时 2s 超时退出 0（不阻塞）；模拟 stdin UserPromptSubmit JSON 输出提示 JSON

**Step 4.4 — 副本清理与注册指向**
- 删 `.kimi-code/hooks/check.mjs` 副本
- 用户级 `~/.kimi-code/config.toml` 的 Stop hook `command` 改为 `node D:/learn/mypi/.agents/skills/mypi-hooks/compliance-self-check/check.mjs`
  - ⚠️ 修改用户主目录外文件，批准后执行；只动 hooks 段
- 删 `install.mjs`（从未使用）
- **验证**：config.toml 引用路径存在；grep 无第二份 check.mjs

### P5：文档收敛 + 闭环验证

**Step 5.1 — 文档同步**
- `src/hooks/README.md`：更新 HookEvent.ctx、compatible 类别、接线说明
- `.agents/skills/mypi-hooks/README.md`：三 hook 表格更新（trace 新增、tool-trace 删除、compliance 双端兼容）、判别规则更新（compatible）
- `.agents/skills/develop-workflow/hook-spec.md`：On 节多事件支持、compatible 类别、HookEvent.ctx
- `specs/modules/hooks.md`：状态 → 已完成（实现后）

**Step 5.2 — 测试补齐**
- `src/hooks/hooks.test.ts`：新增 ctx.sessionId、compatible 判别、多事件 On 解析用例
- 新增 trace hook 功能测试（P2 验证用）
- 新增 compat 功能测试（P4 验证用）

**Step 5.3 — 全量验证**
```bash
npm run typecheck
npm test
npm run check
```
- grep 机检：`agent.ts`/`llm.ts` 无 `startSpan`/`withSpan`/`tracerAls`；`tool-calls.jsonl` 无写入者

## 验证策略（闭环）

1. 每个 Phase 末尾有独立验证命令（见各 Step）
2. 最终 `npm run check` 14 项全绿 + `npm test` 全绿
3. 手动闭环：启动 mypi → 对话 → `mypi-trace ls` 见 span → `mypi-trace show <id>` 重建树
4. 双端闭环：kimi-code 触发 UserPromptSubmit（手动）→ 提示输出；mypi 用户提交 → 提示输出

## 风险与注意

- **On 节多事件**是 loader 新能力（v2 单事件），实现时确认格式（推荐多行）并同步 hook-spec
- **handler.mjs ctx 是新字段**：旧 handler（overseer）不读 ctx，无破坏；测试 mock 需适配
- **config.toml 修改**：用户主目录外文件，涉及 `command` 路径；只改 hooks 段
- **删除 src/trace/ 前**：确认无测试/文档引用（grep `src/trace`、`trace/README`）
- 不引入新依赖（node:fs/node:path/node:url 即可）

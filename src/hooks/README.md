# Hook 系统 — mypi observe-only 事件订阅（v3）

## 是什么

Hook 系统为 mypi 提供**程序化事件订阅**：hook 绑定 `AgentEvent`，事件触发时执行 observe-only 处理器（`handler.mjs`）。

三条语义（不可违背）：
1. **observe-only** — 只观察事件、只做副作用；不拦截、不阻断、不注入模型上下文
2. **程序化订阅** — hook 必须有真实执行程序；没有 handler 的 `.hook.md` 是 skill，不是 hook
3. **零侵入** — 经 `Agent.subscribe()` 接线（`bridge.ts`），agent.ts 主循环零改动

## 模块结构

```
src/hooks/
├── types.ts       ← HookEventName、HookEvent {id, ts, event, ctx}、Hook、HookLoadResult（含 compatible）
├── events.ts      ← 事件名集合从 AgentEvent 派生；COMPAT_EVENT_NAMES（kimi-code 兼容事件白名单）
├── loader.ts      ← 扫描 .agents/skills/mypi-hooks/{name}/hook.md；判别内部/compatible/外部 hook
├── registry.ts    ← 注册（key = name::event，多事件展开可共存）、按事件 + matcher 过滤
├── bridge.ts      ← createHookBridge(agent, registry)：subscribe + 并发派发（超时/失败隔离、ctx.sessionId 注入）
├── compat.ts      ← createCompatDispatcher：kimi-code 兼容事件映射层（UserPromptSubmit/Stop 驱动）
└── index.ts       ← 公开 API
```

## 事件源

`src/types.ts` 的 `AgentEvent`（agent.ts 已发射、已可订阅）。hook 事件名与之一一对应（typed 定点订阅）。

| 事件 | 语义 |
|------|------|
| `agent_start` / `agent_end` | 会话生命周期 |
| `turn_start` / `turn_end` | 单轮 |
| `message_stream` / `stream_end` | 流式输出 |
| `tool_execution_start` / `tool_execution_end` | 工具调用 |
| `context_usage` | 上下文占用 |
| `error` | 错误 |

**兼容事件（COMPAT_EVENT_NAMES）**：`UserPromptSubmit` / `Stop`——kimi-code 引擎专属事件，mypi 运行时没有；声明它们的 hook 计入 `HookLoadResult.compatible`，由 `compat.ts` 在等价业务时序点显式驱动（见"双端兼容"）。

## 事件流（加载 → 接线 → 派发）

```mermaid
flowchart TD
    subgraph 启动
        A["loadHooks 扫描<br/>.agents/skills/mypi-hooks/{name}/"] --> B{"判别规则"}
        B -- "内部（On 是 AgentEvent）" --> C["hooks[] → registry 注册"]
        B -- "双端兼容（On 是兼容事件）" --> D["compatible[]"]
        B -- "install.mjs（kimi-code 外部）" --> E["skipped，不加载"]
        B -- "无 handler" --> F["ERR_HOOK_HANDLER_MISSING"]
    end

    subgraph 运行时
        G["Agent.subscribe()<br/>（bridge.ts 接线，agent 主循环零改动）"] --> H["AgentEvent 触发"]
        H --> I["registry 按事件 + matcher 过滤"]
        I --> J["并发派发 handler.mjs<br/>（超时/失败隔离，ctx.sessionId 注入）"]
        D --> K["compat.ts 显式驱动<br/>（UserPromptSubmit/Stop 时序点）"]
    end
```

## 接线方式（src/index.ts）

```typescript
import { loadHooks, HookRegistry, createHookBridge } from "./hooks/index.ts";
import { createCompatDispatcher } from "./hooks/compat.ts";

const { hooks, errors, skipped, compatible } = loadHooks(".agents/skills/mypi-hooks");
const registry = new HookRegistry();
for (const h of hooks) registry.register(h);

const agent = new Agent(config, tools);
const hookBridge = createHookBridge(agent, registry, { sessionId });      // AgentEvent 派发
const compat = createCompatDispatcher(compatible, { sessionId });          // 兼容事件派发
compat.fireUserPromptSubmit(input);                                        // 用户提交输入时
// agent_end 时：agent.subscribe 里调 compat.fireStop()（不阻断，handler 记录审计）
```

- 加载失败不影响 agent 启动：错误仅 warn，跳过该 hook
- **不修改 agent.ts 主循环**（约束 3）

## HookEvent 结构

```typescript
interface HookEvent {
  id: string;          // evt_N 递增序列（幂等键）
  ts: number;          // 派发时附加
  event: AgentEvent;   // 原始事件
  ctx: { sessionId: string };  // 会话级上下文（bridge 注入；trace hook 用其作 traceId）
}
```

## 判别规则（loader）

- 目录含 `handler.mjs`，On 节是 AgentEvent → **内部 hook**，`hooks[]`，bridge 派发
- 目录含 `handler.mjs`，On 节是兼容事件（UserPromptSubmit/Stop）→ **双端兼容 hook**，`compatible[]`，compat 层驱动
- 目录含 `install.mjs` → kimi-code 外部 hook，`skipped`，不加载
- 两者皆无 → `ERR_HOOK_HANDLER_MISSING`（纯文档目录不是 hook）

## On 节（v3：支持多事件）

```
## On
turn_start
turn_end
tool_execution_start
tool_execution_end
```

每行一个事件声明（可带 `pattern@field` matcher）。多事件展开为多个 Hook 记录（同名同 handler，不同 event），registry 以 `name::event` 共存。

## 双端兼容

mypi 内部 hook 与 kimi-code 外部 hook 不再互斥——双端兼容 hook 用**双模式单文件 handler**：
- mypi 端：动态 import，`export function handle(hookEvent)`（observe-only，不阻断）
- kimi-code 端：`node handler.mjs` 拉起读 stdin（`hook_event_name`），Stop 可 exit 2 阻断（引擎能力）

例：`compliance-self-check`（规范合规自检）。

## 验证

```bash
npm test            # 覆盖 loader / registry / bridge / compat（src/hooks/hooks.test.ts）
npm run typecheck   # 类型检查
```

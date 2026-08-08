# Hook 系统规范（v3: observe-only 事件订阅 + 双端兼容）

> 本文件是 `develop-workflow` skill 的支撑文件，随 skill 一起分发，可移植。
> 语义 v3 依据 `project_develop_docs/specs/modules/hooks.md`。

mypi 的程序化事件订阅系统。每个 Hook 绑定 `AgentEvent`（或 kimi-code 兼容事件），事件触发时执行 observe-only 处理器。

## 核心语义（三条，不可违背）

1. **observe-only（只观察）**：hook 只读事件、只做副作用（写日志、写记忆、发通知），**不能**拦截事件、**不能**阻断 agent 动作、**不能**修改/注入模型上下文。
2. **程序化订阅（程序，不是文档）**：hook 必须包含真实执行程序 `handler.mjs`。没有执行程序的 `.hook.md` 不是 hook，是 skill（知识型规范）。
3. **零侵入（不碰 agent loop）**：hook 通过 `Agent.subscribe()` 订阅事件流，agent.ts 主循环零改动。hook 的启动/错误/超时绝不影响 agent 的返回结果。

## 目录结构

```
.agents/skills/mypi-hooks/
├── {name}/
│   ├── hook.md        ← 声明（元数据，供人/AI 阅读，必选）
│   └── handler.mjs    ← 程序（observe-only 处理器，必选；双端兼容时同文件含 CLI main）
└── README.md
```

**判别规则**：目录含 `handler.mjs` → 按 On 节事件判别——AgentEvent → mypi 内部 hook（`src/hooks` bridge 驱动）；兼容事件 → 双端兼容 hook（`compat.ts` 驱动）。目录含 `install.mjs` → kimi-code 外部 hook（mypi 加载器跳过）；两者皆无 → 纯文档目录，不是 hook。

## 文件格式（hook.md）

```markdown
# Hook: <名称>
> 创建日期: YYYY-MM-DD HH:MM
> 场景: <为什么需要这个 hook>

## On
<AgentEvent 事件名 | kimi-code 兼容事件> [pattern[@field]]
<第二行：另一个事件>          ← v3：On 节支持多行，每行一个事件

## Observe
观察行为描述——记录什么、输出到哪里、消费哪些字段。

## SideEffect
handler.mjs 的副作用说明（写哪个文件、存哪个存储、调用哪些 API）。
```

- **必须包含 `> 创建日期` / `> 场景` 头部**；**禁止 `## Check` / `## Action` / `## Gate`**（v1 阻断语义残留）。
- **v3：On 节多事件**——每行一个事件声明（如 trace hook 订阅 `turn_start`/`turn_end`/`tool_execution_start`/`tool_execution_end`）。loader 展开为多个 Hook 记录（同名同 handler，不同 event）。
- `@field` 可匹配字段：`toolName` / `content` / `tokenType` / `result` / `message`。
- 例：`tool_execution_start .*Bash.*@toolName` → 仅匹配工具名为 Bash 的调用。

## 事件列表（= AgentEvent["type"]）

| 事件 | 载荷字段（可匹配） | 触发时机 |
|------|------|---------|
| `agent_start` | — | 会话启动 |
| `agent_end` | — | 会话结束 |
| `turn_start` | — | 单轮开始 |
| `turn_end` | content, toolResults | 单轮结束 |
| `message_stream` | content, tokenType | 流式 token 输出 |
| `stream_end` | — | 流式结束 |
| `tool_execution_start` | toolName, args | 工具调用前 |
| `tool_execution_end` | toolName, result, isError | 工具调用后 |
| `context_usage` | percent, tokens, maxTokens | 上下文占用 |
| `error` | message | 错误 |

**兼容事件（COMPAT_EVENT_NAMES）**：`UserPromptSubmit` / `Stop`——kimi-code 引擎专属，mypi 运行时没有；声明它们的 hook 经 `compat.ts` 在等价时序点驱动（UserPromptSubmit ← 用户提交输入；Stop ← agent_end，observe-only 不阻断）。

**v1 假事件（BeforeConclusion/BeforeToolUse/BeforeAudit 等）已废除**——agent.ts 不发射它们，声明了也无法触发。

## handler.mjs 格式

**单模式（mypi 内部 hook）：**

```javascript
/** @param {{id: string, ts: number, event: import("/src/types.ts").AgentEvent, ctx: {sessionId: string}}} hookEvent */
export function handle(hookEvent) {
  // observe-only：只读 hookEvent，只做副作用
  // hookEvent.ctx.sessionId = 会话 id（跨会话稳定，trace hook 用其作 traceId）
}
```

**双模式（双端兼容 hook，一份代码两端用）：**

```javascript
export function handle(hookEvent) {
  // mypi 端：observe-only（不阻断）
  if (hookEvent.event.type === "UserPromptSubmit") runCheck(...);
  // Stop → 记录审计日志，不 exit
}

// main 分支（kimi-code 端）：读 stdin JSON 的 hook_event_name
//   UserPromptSubmit → 提示；Stop → 严重问题 exit 2 阻断（引擎能力，仅 kimi-code 端）
```

- 命名导出 `handle`（缺失则加载失败，仅记录日志）；异步执行、默认 5s 超时；抛错/超时只记录，**不冒泡**。
- 双端兼容 hook 的 kimi-code 注册（`~/.kimi-code/config.toml`）：`command = "node <mypi根>/.agents/skills/mypi-hooks/{name}/handler.mjs"`。

## 接线（src/index.ts）

```typescript
const { hooks, errors, skipped, compatible } = loadHooks(".agents/skills/mypi-hooks");
const registry = new HookRegistry();
for (const h of hooks) registry.register(h);
const hookBridge = createHookBridge(agent, registry, { sessionId });   // AgentEvent 派发
const compat = createCompatDispatcher(compatible, { sessionId });      // 兼容事件派发
compat.fireUserPromptSubmit(input);                                    // 用户提交输入时
```

## 验证

- `npm run check` 的 `hooks-structure` 项校验每个 hook 目录有 `hook.md` 且含 `handler.mjs`
- `npm test` 覆盖 loader / registry / bridge / compat

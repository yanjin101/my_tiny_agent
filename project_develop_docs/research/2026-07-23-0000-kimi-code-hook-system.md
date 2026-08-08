# kimi-code Hook 系统研究报告
> 创建日期: 2026-07-23 00:00
> 场景: 研究 kimi-code 的程序化 Hook 系统设计

> 日期：2026-07-23
> 源码路径：`packages/agent-core/src/session/hooks/`

## 背景

本项目 `hooks/` 目录下已有 `.hook.md` 文件（`reasoning-self-check.hook.md`、`codereview.hook.md`、`compliance-self-check.hook.md`），但这些文件是**给 AI Agent 读的 Markdown 指令**，通过 `AGENTS.md` 中的说明让 AI 在适当时机执行检查。

kimi-code 还有另一套**程序化 Hook 系统**，通过 shell 命令在特定事件点触发。

---

## 1. 两套 Hook 机制的区别

| 维度 | `.hook.md`（AI 指令） | `[[hooks]]`（程序钩子） |
|------|----------------------|------------------------|
| **载体** | Markdown 文件 | shell 命令（bash/node/python） |
| **谁执行** | AI Agent 自己读并执行 | kimi-code 进程 spawn 子进程 |
| **配置位置** | `hooks/*.hook.md` | `~/.kimi-code/config.toml` 的 `[[hooks]]` 表 |
| **事件** | `BeforeConclusion`、`BeforeAudit` 等 AI 理解的事件 | `PreToolUse`、`PostToolUse`、`Stop` 等代码级事件 |
| **阻断能力** | 靠 AI 自觉遵守 Gate 类型 | 退出码 2 硬阻断 |
| **输入** | 无（AI 自己看上下文） | JSON payload 通过 stdin 传入 |
| **输出** | AI 输出的文本 | stdout JSON / 退出码 |

---

## 2. 程序化 Hook 系统详解

### 2.1 配置方式

在 `~/.kimi-code/config.toml` 中定义：

```toml
[[hooks]]
event = "PreToolUse"
matcher = "Shell"
command = "node ./hooks/check-command.mjs"
timeout = 10
```

### 2.2 HookDef 字段

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `event` | string | 是 | 触发事件（见下表） |
| `matcher` | string | 否 | 正则匹配，空字符串匹配全部 |
| `command` | string | 是 | shell 命令，通过 `shell: true` 执行 |
| `timeout` | int | 否 | 超时秒数，默认 30 |
| `cwd` | string | 否 | 工作目录，默认 session cwd |
| `env` | object | 否 | 额外环境变量 |

### 2.3 事件类型（17 个）

| 事件 | 触发时机 | matcher 匹配目标 | 可阻断 |
|------|---------|-----------------|--------|
| `PreToolUse` | 工具执行前 | 工具名（Shell/Read/Edit...） | ✅ |
| `PostToolUse` | 工具执行成功后 | 工具名 | ❌ |
| `PostToolUseFailure` | 工具执行失败后 | 工具名 | ❌ |
| `PermissionRequest` | 权限请求时 | — | ❌ |
| `PermissionResult` | 权限结果时 | — | ❌ |
| `UserPromptSubmit` | 用户提交输入 | 用户输入文本 | ✅ |
| `Stop` | LLM 停止时 | 空（匹配全部） | ✅ |
| `StopFailure` | LLM 停止失败 | — | ❌ |
| `Interrupt` | 用户中断（Esc/Ctrl+C） | 空 | ❌ |
| `SessionStart` | 会话启动（startup/resume） | `startup` 或 `resume` | ❌ |
| `SessionEnd` | 会话关闭（exit） | `exit` | ❌ |
| `SubagentStart` | 子 agent 启动 | agent profile 名（coder/explore） | ❌ |
| `SubagentStop` | 子 agent 完成 | agent profile 名 | ❌ |
| `PreCompact` | 上下文压缩前 | 压缩触发器（auto/manual） | ❌ |
| `PostCompact` | 上下文压缩后 | 压缩触发器 | ❌ |
| `Notification` | 通用通知 | 通知类型 | ❌ |

### 2.4 Hook 协议（stdin 输入）

来源：`engine.ts:178-184` — `toHookInputData()`

所有键由 camelCase 自动转换为 snake_case 后通过 stdin JSON 发送。

#### PreToolUse 示例

```json
{
  "hook_event_name": "PreToolUse",
  "session_id": "session-xxx",
  "cwd": "<project-root>",
  "tool_name": "Shell",
  "tool_input": {"command": "rm -rf /"},
  "tool_call_id": "tc-xxx"
}
```

#### Stop 示例

```json
{
  "hook_event_name": "Stop",
  "session_id": "session-xxx",
  "cwd": "<project-root>",
  "finish_reason": "stop"
}
```

#### UserPromptSubmit 示例

```json
{
  "hook_event_name": "UserPromptSubmit",
  "session_id": "session-xxx",
  "cwd": "<project-root>",
  "prompt": "用户输入内容"
}
```

#### SessionStart 示例

```json
{
  "hook_event_name": "SessionStart",
  "session_id": "session-xxx",
  "cwd": "<project-root>",
  "source": "startup"
}
```

### 2.5 Hook 协议（stdout 输出 + 退出码）

来源：`runner.ts:118-151` — `resultFromExitCode()`

| 退出码 | 含义 | 结果 |
|--------|------|------|
| 0 | 放行 | `allow` |
| 1 | 出错但放行 | `allow`（stderr 被记录） |
| **2** | **阻断** | **`block`**（stderr 成为阻断原因） |

退出码 0 时，可输出 JSON 到 stdout 实现结构化阻断：

```json
{
  "message": "可选的提示信息",
  "hookSpecificOutput": {
    "message": "可选消息",
    "permissionDecision": "deny",
    "permissionDecisionReason": "阻断原因"
  }
}
```

如果 `permissionDecision` 为 `"deny"`，等同于退出码 2 的阻断效果。

### 2.6 触发方式

源码 `engine.ts`：

```typescript
// 等待所有匹配 hook 完成（观察事件）
trigger(event, { matcherValue, inputData })

// 等待并检查是否有阻断（可阻断事件）
triggerBlock(event, { matcherValue, inputData }) → { block: true, reason } | undefined

// 触发但不等待（fire-and-forget，用于后处理事件）
fireAndForgetTrigger(event, { matcherValue, inputData })
```

---

## 3. 如何在 mypi 中使用

### 方案 A：注册到用户级 config.toml

在 `~/.kimi-code/config.toml` 中添加：

```toml
[[hooks]]
event = "PostToolUse"
matcher = "Write|Edit"
command = "node ./hooks/check-agents-update.mjs"
timeout = 10
```

### 方案 B：注册到项目级 config.toml

在项目根 `config.toml` 中添加（kimi-code 支持项目级配置）：

```toml
[[hooks]]
event = "Stop"
matcher = ""
command = "node ./hooks/compliance-check.mjs"
timeout = 30
cwd = "<project-root>"
```

### 方案 C：SubagentStop 触发自检

```toml
[[hooks]]
event = "SubagentStop"
matcher = "implementer|coder"
command = "node ./hooks/self-check.mjs"
timeout = 30
```

---

## 4. 两套 Hook 的分工与协作模式

```
┌─────────────────────────────────────────────────────────────┐
│  [[hooks]] 程序钩子（check.mjs）                              │
│  事件: UserPromptSubmit                                      │
│  职责: 快速文件系统检查（dev-workflows 是否存在、AGENTS.md 同步）│
│  输出: stdout JSON → 渲染为对话中的 markdown 消息              │
│  局限: 子进程，不能调用 Agent 工具启动子 Agent                  │
└──────────────────────────┬──────────────────────────────────┘
                           │ 输出 → AI 看到
                           ▼
┌─────────────────────────────────────────────────────────────┐
│  .hook.md AI 指令（hook.md）                                  │
│  事件: BeforeConclusion                                      │
│  职责: 告诉 AI 在适当时机用 Agent 工具启动子 Agent 做深层检查    │
│  能力: AI 有 Agent 工具，可以 spawn 子 Agent                   │
│  注入: prompt 中包含 dev-workflows 文件内容作为上下文             │
└─────────────────────────────────────────────────────────────┘
```

### 最佳实践：Hook 启动子 Agent 做规范检查

程序钩子（check.mjs）做表层检查 → AI 看到结果 → .hook.md 指示 AI 调 Agent 工具启动子 Agent 做深层检查：

```
你提交消息
  ↓
check.mjs 跑文件检查 → 输出 ✅/📋 到对话
  ↓
AI 看到输出 → .hook.md 指示 AI 在 BeforeConclusion 时：
  1. 用 Agent 工具启动一个 explore 子 Agent
  2. prompt 中注入 dev-workflows/ 内容作为检查依据
  3. 子 Agent 检查当前任务是否遵循了工作流
  4. 返回合规报告
  5. AI 根据报告决定是否调用 TodoList
```

### Agent 工具调用格式

```json
{
  "prompt": "检查当前项目是否遵循了开发工作流。工作流文件内容：\n...（注入 dev-workflows/ 内容）\n\n当前任务：...",
  "description": "工作流合规检查",
  "subagent_type": "explore"
}
```

### 关键源码路径

| 文件 | 作用 |
|------|------|
| `packages/agent-core/src/tools/builtin/collaboration/agent.ts` | Agent 工具定义（prompt/description/subagent_type/resume 参数） |
| `packages/agent-core/src/tools/builtin/collaboration/agent.md` | Agent 工具说明文档（给 AI 看） |
| `packages/agent-core/src/session/subagent-host.ts:381-405` | SubagentStart/SubagentStop Hook 触发 |
| `packages/agent-core/src/agent/turn/index.ts:625-667` | UserPromptSubmit hook 事件处理 |
| `packages/agent-core/src/agent/turn/index.ts:770-787` | Stop hook 事件处理（阻断 + 注入上下文） |

---

## 关键源码路径

| 文件 | 作用 |
|------|------|
| `packages/agent-core/src/session/hooks/types.ts` | HookDef、HookResult、HookEventType 类型 |
| `packages/agent-core/src/session/hooks/engine.ts` | HookEngine 类：注册、匹配、触发、聚合 |
| `packages/agent-core/src/session/hooks/runner.ts` | Hook 进程执行：spawn、stdin、超时、退出码 |
| `packages/agent-core/src/config/schema.ts` | HookDefSchema（Zod 校验） |
| `packages/agent-core/src/config/toml.ts` | TOML 序列化/反序列化 |

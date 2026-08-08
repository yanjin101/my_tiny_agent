# 调研：grok-build 的子 Agent 与 Hook 验证机制
> 场景: 调研 grok-build 的子 Agent 与 Hook 验证机制

> 来源: https://github.com/xai-org/grok-build | 文档: `crates/codegen/xai-grok-pager/docs/user-guide/`
> 调研日期: 2026-07-27

---

## 子 Agent 系统

**有，设计完整且成熟。** grok-build 有一套独立的子 Agent 架构，通过 `spawn_subagent` 工具（内部称为 `task` 工具）与协调器（Subagent Coordinator）实现。

### 架构概览

```
主 Agent ──spawn_subagent()──▶ Subagent Coordinator (actor)
                                  ├── 启动子 Session (独立 context window)
                                  ├── 管理生命周期 (spawn/query/cancel)
                                  ├── 处理完成摘要缓冲
                                  └── 深度限制 (最多1层，不能递归)
```

### Agent Types（内置角色）

| 类型 | 描述 | 工具权限 |
|------|------|----------|
| `general-purpose` | 通用型，默认 | 完整工具集（读写执行） |
| `explore` | 调研 Agent | 只读：搜索、读取、grep、shell 命令，**不能编辑文件** |
| `plan` | 规划 Agent | 调研代码库、产出实现计划，**不能编辑文件** |

### 角色约束继承

子 Agent 没有独立的"profile 文件"系统，但有以下约束层：

1. **Agent Type** — 决定基础工具集（如 explore 无写权限）
2. **Capability Mode** — 粗粒度工具过滤器：
   - `read-only` — 只读（无编辑/执行）
   - `read-write` — 可读写（无 shell）
   - `execute` — 可执行（无编辑）
   - `all` — 无限制
3. **Personas** — 行为覆盖层（注入 `<system-reminder>`）
   - 在 `config.toml` 或 `.grok/personas/*.toml` 中定义
   - 字段：`instructions`、`instructions_file`、`description`、`model`、`reasoning_effort`、`default_isolation`
   - 可声明 Input/Output Contract（输入端/输出端规格）
4. **Roles** — 每个子 Agent 类型可配置默认 capability mode 和模型
   - 在 `[subagents.roles]` 中定义

---

## 门控/Hook 阻断机制

**有，grok-build 的 Hook 系统极为成熟。** 它使用 JSON 配置文件定义，支持 shell 脚本和 HTTP 回调两种执行方式。

### 事件列表

| 事件 | 触发时机 | 是否可阻断 |
|------|---------|-----------|
| `SessionStart` | Session 启动时 | 否 |
| `UserPromptSubmit` | 用户提交 prompt | 否 |
| `PreToolUse` | 工具即将执行 | **是 — 可 deny** |
| `PostToolUse` | 工具成功完成 | 否 |
| `PostToolUseFailure` | 工具执行失败 | 否 |
| `PermissionDenied` | 权限系统拒绝工具 | 否 |
| `Stop` | Agent 回合正常结束 | **是 — 可 block** |
| `StopFailure` | API 错误导致结束 | 否 |
| `SubagentStart` | 子 Agent 启动 | 否 |
| `SubagentStop` | 子 Agent 回合结束 | **是 — 可 block** |
| `Notification` | Agent 发送通知 | 否 |
| `PreCompact` | 上下文压缩即将开始 | 否 |
| `PostCompact` | 上下文压缩完成 | 否 |

### PreToolUse 前置检查协议

Hook 脚本从 stdin 接收 JSON 事件负载，向 stdout 输出决策：

**输入（stdin）：**
```json
{
  "hookEventName": "pre_tool_use",
  "sessionId": "abc-123",
  "cwd": "/Users/you/project",
  "workspaceRoot": "/Users/you/project",
  "toolName": "run_terminal_command",
  "toolInput": { "command": "npm test" },
  "timestamp": "2026-04-14T12:00:00Z"
}
```

**输出（stdout）协议：**
- `{"decision": "allow"}` — 允许
- `{"decision": "deny", "reason": "Unsafe command detected"}` — 拒绝

**Matcher 机制：** hook 配置中的 `matcher` 字段支持正则匹配工具名（如 `"Bash|Write|Edit"`），Claude 兼容的工具名别名自动映射。

**失败策略：** 默认"fail-open"——hook 脚本崩溃/超时不会阻断工具执行，只有显式的 deny 决策才会阻断。

---

## Stop 门控模式（关键）

**这是 grok-build 最值得借鉴的机制。** Stop 门控是一个"后置验证"钩子，在 Agent 回合即将自然结束前执行检查。

### 工作流程

```
Agent 回合完成 ──▶ Stop 事件触发 ──▶ Hook 脚本运行
                                        │
                                    ┌───┴───┐
                                    │ block │───▶ reason 作为用户消息发给 Agent，
                                    └───────┘      Agent 继续工作（不离场）
                                        │
                                    ┌───┴───┐
                                    │ allow │───▶ Agent 正常结束回合
                                    └───────┘
```

### Stop 门控协议

**输入特有字段：** `stopHookActive`（是否因前一次 block 重试）、`lastAssistantMessage`（当前回合的最终回复）、`backgroundTasks`（后台任务列表）、`sessionCrons`（定时任务列表）

**输出（stdout）：**
```json
{"decision": "block", "reason": "测试套件还未运行完，请在结束时运行 cargo test"}
```
- `block` + `reason` → reason 作为用户消息注入，Agent 继续
- `continue: false` + `stopReason` → 强制结束，覆盖所有 block
- 无输出/exit 0 → 通过

### 安全机制

| 机制 | 说明 |
|------|------|
| 8 次上限 | 同一回合内最多 block 8 次后强制结束（防止死循环） |
| 计数器按回合重置 | 下一个用户 prompt 回来后重新计数 |
| timeout 600s | Stop 门控默认超时 600 秒（适合跑测试套件） |
| fail-open | hook 超时/崩溃不会卡住 Agent，自动放行 |
| 过滤中断 | `Esc/Ctrl+C`/max-turns 中断不触发 Stop |
| stopHookActive | 脚本可检查是否已被 block 过，避免检查不会成功的条件 |

### 关键场景：修改代码后自动验证

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "bin/verify.sh", "timeout": 300 }
        ]
      }
    ]
  }
}
```

```bash
#!/bin/bash
# bin/verify.sh
input=$(cat)
# 只拦截真正的回合结束（不是 session 结束的系统事件）
if [ "$(echo "$input" | jq -r '.reason')" != "end_turn" ]; then exit 0; fi

if ! cargo test >/dev/null 2>&1; then
  echo '{"decision": "block", "reason": "测试失败，先修复再结束"}'
fi
```

这个模式实现了"写完代码必须通过测试才能继续"的验证链路。

---

## 完成自检流程

### 内置机制

1. **Stop 门控**（见上）— 最核心的后置验证，可在 Agent 结束前插入任何检查
2. **Plan Mode** — 结构化规划与审批流程：
   - Agent 进入 `plan` 模式（只读，仅可编辑 plan 文件）
   - 调研代码 → 设计方案 → 调用 `exit_plan_mode` 展示计划
   - 用户审批后才能进入实现阶段
   - Plan Mode 期间编辑其他文件的尝试会被拒绝
3. **Permission System** — 权限系统本身就是一个阻断层：
   - 支持 `--allow`/`--deny` 规则（glob 模式匹配）
   - 规则前缀：`Bash(...)`、`Edit(...)`、`Write(...)`、`Read(...)` 等
   - Deny 规则优先级高于 Allow
4. **Capability Mode** — 子 Agent 的粗粒度工具过滤器

### 后置验证链路示意图

```
Agent 编码完成后
    │
    ├── PostToolUse (被动记录)
    │
    ├── Stop 门控 ──▶ verify.sh ──▶ block? ──▶ Agent 继续修复
    │                                              │
    │                                              └── 再次验证
    │
    └── Plan Mode exit ──▶ 用户审批 ──▶ 进入实现阶段
```

### SubagentStop 门控

子 Agent 也有自己的 Stop 门控，事件名为 `SubagentStop`。父 Agent 的 `Stop` hook 会自动映射到子 Agent 的 `SubagentStop`。子 Agent 运行验证规则后，不通过可以阻止子 Agent 结束并让子 Agent 继续工作。

---

## 对我 mypi 的参考价值

### 可直接借鉴的设计

1. **Stop 门控（最高价值）**
   - 这是 mypi 最缺的"后置验证"机制
   - 实现建议：在 `hooks` 系统中增加 `Stop` 事件，注入 `reason` 作为用户消息
   - 参考 8 次上限 + 按回合重置的防死循环设计
   - 策略：shell 脚本 + stdout JSON 协议，而不是自定义 DSL

2. **Capability Mode 粗粒度过滤**
   - explore 类型天然只读，不需要 profile 文件来约束
   - 子 Agent 按类型继承工具权限，而不是按 profile 路由

3. **Subagent 协调器架构**
   - 通过 `SubagentEvent` 枚举和 actor 模式管理所有子 Agent 生命周期
   - 深度限制（最多 1 层）防止失控递归
   - 完成摘要缓冲 + 后台任务 completion 回调

4. **Plan Mode 的 Plan Gate**
   - 非代码文件（plan 文件）可编辑 vs 代码文件不可编辑的隔离
   - 通过 `enter_plan_mode`/`exit_plan_mode` 工具切换模式

5. **子 Agent 的 MCP 继承策略**
   - `all` / `none` / `named` / `except` 四种继承模式
   - 插件 Agent 禁止声明自己的 `mcpServers` 和 `hooks`

### 不直接适用但可参考的设计

1. **Hook 事件命名和输入协议** — grok-build 的 camelCase JSON stdin 协议已在 Claude Code 生态验证，但 mypi 的 `.hook.md` 文件格式不需要改成 JSON
2. **Permission Rules 的 glob 模式** — mypi 已有自己的权限系统，不需要照搬 `Bash(rm*)` 语法
3. **Persona 系统** — mypi 的 profile 更强（可换模型/工具/系统提示），Persona 作为浅层覆盖层的概念可补充但非必需

---

## 差异点

### mypi 不需要照搬的地方

1. **Agent Type 扁平命名 vs mypi 的 Profile 分层**
   - grok-build 只用 `explore`/`plan`/`general-purpose` 三个角色名
   - mypi 的 profile 系统（`researcher`/`spec-writer`/`designer`/`implementer`/`verifier`）已经更丰富，且通过 YAML 文件定义了模型、工具、约束等完整配置
   - **结论：** mypi 保持自己的 profile 系统，但可引入类似 Capability Mode 的粗粒度工具过滤层

2. **Hook 配置的 JSON 文件格式**
   - grok-build 用 `.json` 文件和 TOML 内联定义 hook
   - mypi 用 `.hook.md` Markdown + frontmatter
   - **结论：** mypi 的 hook 格式更可读，保持即可

3. **Plan Mode 的 TUI 审批流程**
   - grok-build 的 plan 审批有滚动预览、行注释、approve/request changes 交互
   - mypi 作为 CLI agent 不需要全屏 TUI
   - **结论：** 简化版 plan 审批（文本输出 + y/n 确认）足够

4. **MCP Server 继承策略**
   - grok-build 的子 Agent 默认继承父 MCP 服务器
   - mypi 目前没有 MCP 概念，不需要

5. **Agent Profile 文件格式**
   - grok-build 使用 `.md` 文件（frontmatter + 系统提示）定义 agent
   - mypi 使用 YAML profile
   - **结论：** 保持 YAML 不动

### 关键提炼

| 功能 | grok-build | mypi | 建议 |
|------|-----------|------|------|
| 子 Agent 角色 | 3 种内置 + 自定义 | 6 种 profile | 在现有 profile 上增加 capability mode |
| Hook 后置验证 | **Stop 门控** | 无 | **高价值，优先实现** |
| PreToolUse 阻断 | JSON stdin/stdout 协议 | `.hook.md` Check 门 | 协议格式可互补 |
| Plan Mode | enter/exit + 用户审批 | 规划阶段（无门控） | 增加 `exit_plan_mode` 审批门 |
| 完成自检 | Stop + Plan 双机制 | 仅在 profile 中定义自检清单 | 增加 Stop 门控执行自检 |
| 深度限制 | 1 层，不递归 | 无限制 | 建议加最大深度限制 |

---

## 实现建议优先级

1. **Stop 门控** — 在 hooks 系统中增加 `Stop` 事件，支持 shell 脚本验证
2. **Plan Mode 审批门** — 规划完成后增加 `exit_plan_mode` 审批步骤
3. **Capability Mode** — 在 profile 中增加 `capability_mode`，粗粒度过滤子 Agent 工具
4. **子 Agent 深度限制** — 防止递归失控

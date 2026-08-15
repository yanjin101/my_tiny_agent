# Stop Hook Block 机制设计
> 创建日期: 2026-07-29 00:00
> 场景: 设计 Stop Hook Block 强制合规检查机制

> 日期：2026-07-29
> 工作流：vibe-design-first
> 阶段：designer

## 1. 背景

当前规范合规检查依赖两套机制：

1. **程序钩子**（`check.mjs`）注册到 `UserPromptSubmit` 事件，输出 ✅/📋 到对话
2. **AI 指令**（`hook.md`）在 `BeforeConclusion` 时指示 AI 调 `Agent` 工具启动子 Agent 做深层检查

**问题**：`hook.md` 是文本指令，靠 AI 自觉执行。用户反馈"不能靠自觉"，需要**强制**机制——每次任务完成后自动开子 Agent 做合规检查。

## 2. 方案对比

### 方案 A：UserPromptSubmit 阻断（当前方案）

| 维度 | 评估 |
|------|------|
| 原理 | 用户在下一轮输入时触发 hook，阻断并注入消息 |
| 强制力 | ❌ 用户不输入就不触发 |
| 时效性 | ❌ 滞后一轮（本轮的检查要下轮才看到） |
| 实现成本 | 低（已实现） |

### 方案 B：Stop 事件 + 退出码 2 block（选定方案）

| 维度 | 评估 |
|------|------|
| 原理 | LLM 停止时触发 `Stop` hook，脚本退出码 2 → 注入 `system_trigger` → 强制 AI 多走一步 |
| 强制力 | ✅ 每轮 LLM 停止后自动触发 |
| 时效性 | ✅ 当轮生效 |
| 实现成本 | 中（修改 `check.mjs` + 注册新 hook + 更新 `hook.md`） |

### 方案 C：子 Agent 自身的完成回调

| 维度 | 评估 |
|------|------|
| 原理 | 子 Agent 结束时通过 `SubagentStop` 事件触发父 Agent 检查 |
| 强制力 | ✅ 实现后自动触发 |
| 时效性 | ✅ 当轮生效 |
| 实现成本 | 高（需要改 kimi-code 的行为或用 MCP 代理） |
| 可移植性 | ❌ 强依赖 kimi-code 内部实现 |

## 3. 选定方案：Stop 事件 + exit code 2 block

### 3.1 原理

kimi-code `turn/index.ts:770-785` 的实现：

```
LLM 停止
  → triggerBlock('Stop', ...)   // 跑所有 Stop hook
    → hook 退出码 2 (block)
      → context.appendSystemReminder(blockReason, { name: 'stop_hook' })
      → return { continue: true }  // 强制 AI 再走一步
```

### 3.2 执行流程

```
本轮 LLM 回复完成
  ↓
Stop hook 触发（check.mjs）
  ↓
检查项目规范状态
  ↓
┌─ 有合规问题？ ──→ 退出码 2，block reason 写入：
│                   "本轮任务完成后需要进行规范合规检查。
│                    请立即启动一个 explore 子 Agent，注入
│                    project_develop_docs/dev-workflows/ 内容作为上下文，
│                    检查是否遵循了开发工作流。"
│                   ↓
│                   system_trigger 注入 AI 上下文
│                   ↓
│                   AI 强制多走一步 → 用 Agent 工具启动子 Agent
│                   ↓
│                   子 Agent 返回合规报告 → 调用 TodoList 记录
│
└─ 无合规问题？ ──→ 退出码 0，放行
```

### 3.3 check.mjs 改动

| 改动项 | 说明 |
|--------|------|
| 新增 `Stop` 事件处理 | 当前只处理 `UserPromptSubmit`，新增 `Stop` 分支 |
| `Stop` 模式检测逻辑 | 检测本轮是否有代码变更、是否缺 postmortem、AGENTS.md 是否同步 |
| 有合规问题时的行为 | 输出 JSON block 指令到 stdout，退出码 2 |
| 无合规问题时的行为 | 退出码 0，放行 |
| `UserPromptSubmit` 模式保留 | 保持现有的 ✅/📋 输出风格不变 |

### 3.4 hook.md 改动

| 改动项 | 说明 |
|--------|------|
| 事件 | 从 `BeforeConclusion` 改为 `BeforeConclusion` + `Stop` |
| 新增指令 | 当看到 `stop_hook` 的 `system_trigger` 消息时，**必须**执行其指令 |
| 执行优先级 | `stop_hook` 的 system_trigger 优先级高于所有其他 pending 事项 |

### 3.5 config.toml 注册

```toml
# Stop hook block 强制合规检查（每轮 LLM 停止后自动触发）
[[hooks]]
event = "Stop"
matcher = ""
command = "node C:/Users/<USER>/.kimi-code/hooks/compliance-self-check/check.mjs"
timeout = 15
```

### 3.6 边界情况

| 场景 | 行为 |
|------|------|
| 首次安装，无 project_develop_docs | block reason 提示"缺少项目文档，请先创建工作流定义" |
| 所有检查项通过 | 退出码 0，不打扰 |
| Stop hook 超时（15s） | kimi-code 内部处理，不阻断 |
| 用户 Ctrl+C 中断 | `Interrupt` 事件触发，不走 Stop hook |
| 多轮连续 Stop hook | 每轮都触发，独立检查 |
| stopHookContinuation 已使用（第 2 次 Stop） | 不再触发 block（kimi-code 内部限制） |

## 4. 依赖与风险

| 依赖/风险 | 说明 | 缓解措施 |
|-----------|------|---------|
| kimi-code Stop hook block 行为 | 已确认源码行为稳定 | 无需额外措施 |
| check.mjs 执行超时 | 文件系统检查可能慢 | timeout=15s 足够 |
| 检查项过严导致频繁打断 | 用户反感 | 初期只做关键检查（postmortem 缺失、AGENTS.md 不同步） |

## 5. 实现状态

| 组件 | 状态 | 说明 |
|------|------|------|
| `check.mjs` — Stop 事件处理 | ✅ 已实现 | 退出码 2 block 模式，检测合规问题后输出结构化指令 |
| `check.mjs` — UserPromptSubmit 保留 | ✅ 已实现 | 保持 ✅/📋 输出风格不变 |
| `hook.md` — 对齐新机制 | ✅ 已实现 | 增加 `stop_hook` system_trigger 优先级说明 |
| `config.toml` — Stop hook 注册 | ✅ 已实现 | 注册到 `C:\Users\<USER>\.kimi-code\config.toml` |
| 验证 | ✅ 已通过 | 手动注入 Stop JSON → 合规问题时 exit 2 + block reason |

# 调研：TMA1 — Agent 可观测性与上下文注入工具
> 场景: 调研 TMA1 的 Agent 可观测性与上下文注入工具

> 时间：2026-07-28
> 来源：https://github.com/tma1-ai/tma1

## 项目概况

TMA1 是一个本地优先的 Agent 可观测性工具。单二进制、无需 Docker、无需云账号。
它记录每个 LLM 调用，然后将观察结果注入到 agent 的下一轮上下文中。

名字来自《2001 太空漫游》中的 TMA-1（第谷磁场异常一号）—— 埋在月球表面默默记录一切。

## 核心能力

### 1. Hook 事件监听

| 事件 | 触发时机 | TMA1 行为 |
|------|---------|----------|
| `UserPromptSubmit` | 用户新输入前 | 注入 `<tma1-context>` 块（会话状态、异常、构建状态） |
| `PostToolUse` | 每个工具调用后 | 记录工具调用数据，检测异常模式 |
| `Stop` | Agent 想结束时 | 有未解决异常时返回 `{"decision":"block","reason":"…"}` |
| `SessionStart` | 新会话启动 | 注入前序会话摘要 |
| `PreCompact` | 上下文压缩前 | 标记需保留的关键上下文 |

### 2. Context 注入内容

```
<tma1-context>
project: mypi
session: a1b2c3d4
duration: 12 min
tool_calls: 47
tokens: in=84210 out=312045
tools: Bash×18, Edit×12, Read×9
recent_files: .../agent.ts, .../config.ts
anomalies:
  - [MEDIUM] human_modified_during_session — 重新读取相关文件
</tma1-context>
```

空字段不显示，保持注入块在 ~20 行以内。

### 3. Anomaly 检测

通过 Detector 规则引擎检测异常模式，按严重级别路由：
- HIGH → `Stop` hook（阻断 agent 继续）
- MEDIUM → `UserPromptSubmit`（注入提醒）

### 4. Stop 门控

与 grok-build 的 Stop 门控相同模式：
- Agent 想结束时触发 Stop hook
- TMA1 检查是否有未解决异常
- 有 → `{"decision":"block","reason":"测试还没跑完"}` → agent 继续
- 8 次上限防止死循环

## 与其他工具对比

| 工具 | ★ | 类型 | 能否注入 agent 循环 |
|------|---|------|-------------------|
| comet-ml/opik | 20.9k | LLM 评估/监控面板 | ❌ |
| RagaAI-Catalyst | 16k | Agent 可观测性 | ❌ |
| katanemo/plano | 6.9k | AI 网关护栏 | ⚠️ 请求层 |
| openlit | 2.6k | OTEL 可观测性 | ❌ |
| TMA1 | 114 | 本地 agent 上下文注入 | ✅ |
| mypi Hook 系统 | — | 自定义 | ✅ |

TMA1 的独特价值在于"注入回 agent 循环"的能力，其他大星项目都是给人看的仪表盘。

## Kimi Code 对接方案

Kimi Code 的 HookEngine 支持同样的 HookDef 接口（event + command + matcher），通过 `config.toml` 的 `[[hooks]]` 数组加载。

TMA1 原生安装适配 Claude Code（写 `~/.claude/settings.json`），需要手动映射到 Kimi Code 的 `config.toml`。

详见 `project_develop_docs/designs/tma1-integration.md`（待编写）。

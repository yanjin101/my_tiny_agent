# Phase 1 — 最小可用 Agent React Loop（主索引）
> 创建日期: 2026-07-23 00:00
> 场景: 制定 Phase 1 最小可用 Agent React Loop 主索引计划

> 状态：已完成（2026-08-01）
> 关联 spec: `specs/product.md`
> 关联 design: `dev-workflows/agent-core/README.md`, `dev-workflows/tool-system/README.md`, `dev-workflows/context-management/README.md`
> 关联 config: `src/config.ts`（参考 kimi-code `config.toml` 体系设计）
> 预估代码量：~650 行 TypeScript（多模块）

---

## 文档索引

| 文件 | 内容 | 行数 |
|------|------|------|
| `phase-1-setup.md` | Step 1-2: 项目初始化 + 配置系统 | ~130 行 |
| `phase-1-foundation.md` | Step 3-4: 核心类型 + 工具系统 | ~110 行 |
| `phase-1-llm-layer.md` | Step 5-6: LLM 客户端 + 输出解析器 | ~120 行 |
| `phase-1-agent-runtime.md` | Step 7-8: Agent Loop + CLI 入口 | ~210 行 |
| `phase-1-verification.md` | 验证清单 + 测试场景 | ~80 行 |

---

## 变更范围

- **新增文件**：
  - `package.json`, `tsconfig.json` — 项目骨架
  - `config.toml` — **主配置文件**（参考 kimi-code 体系，支持多 Provider/多模型/运行控制）
  - `src/types.ts` — 核心类型定义
  - `src/config.ts` — **配置解析模块**（TOML 加载 + 环境变量覆盖 + 多路径搜索）
  - `src/tools/calculator.ts` — 计算器工具
  - `src/tools/search.ts` — 搜索工具（mock）
  - `src/tools/todo.ts` — 待办工具
  - `src/tool-registry.ts` — 工具注册器
  - `src/llm.ts` — LLM 客户端（流式 + 非流式双模式，DeepSeek 开箱即用）
  - `src/parser.ts` — 输出解析器（function calling + XML 双模式）
  - `src/agent.ts` — Agent 事件系统 + React Loop 核心
  - `src/index.ts` — CLI 入口（基于配置加载）
- **不改动**：Session 持久化、Context 压缩（留 Phase 2/3）

---

## 前置条件

- [x] spec 已确认（`specs/product.md` 已完成）
- [ ] Node.js 18+ / TypeScript 环境已就绪
- [ ] DeepSeek API Key（或任何 OpenAI 兼容 API）

---

## 技术选型

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 语言 | TypeScript | 模仿 pi agent 技术栈，类型安全 |
| API 格式 | OpenAI 兼容 | DeepSeek / OpenAI / Ollama / 国内大模型通用 |
| LLM 输出解析 | **原生 function calling + XML 标签双模式** | DeepSeek 支持 function calling，质量更高；XML 标签作为 fallback |
| LLM 调用方式 | **流式（SSE）为主**，非流式为备 | 流式降低首 token 延迟，用户体验更好 |
| 项目结构 | 多模块（~650 行） | 每个模块职责清晰，后续容易扩展 |
| 事件系统 | 简化版 EventEmitter | 供 UI/日志消费生命周期事件，类似 pi agent 的 `AgentEvent` |
| 配置文件 | TOML（内置解析器，零外部依赖） | 参考 kimi-code `smol-toml` + `snakeToCamel` 模式。API Key 放 `~/.agent/config.toml`，项目内不暴露 |

---

## 文件结构

```
mypi/
├── package.json
├── tsconfig.json
├── config.toml                 # 主配置文件
├── src/
│   ├── index.ts               # CLI 入口
│   ├── types.ts               # 共享类型
│   ├── config.ts              # 配置解析模块
│   ├── tool-registry.ts       # 工具注册器
│   ├── tools/
│   │   ├── calculator.ts      # 计算器
│   │   ├── search.ts          # Mock 搜索
│   │   └── todo.ts            # 待办
│   ├── llm.ts                 # LLM 客户端（流式）
│   ├── parser.ts              # 输出解析器
│   └── agent.ts               # Agent React Loop
```

---

## 架构数据流

```
用户输入 (stdin)
    │
    ▼
┌──────────────────────────────────────────────┐
│  Agent.run()                                 │
│  1. emit("agent_start")                      │
│  2. emit("turn_start")                       │
│  ┌─ 内层 loop ──────────────────────────────┐│
│  │  3. streamAssistantResponse() (LLM SSE)  ││
│  │  4. parseToolCalls()                     ││
│  │     ├─ 原生 function calling（首选）       ││
│  │     └─ XML 标签 fallback                  ││
│  │  5. executeToolCalls()                   ││
│  │  6. emit("turn_end")                     ││
│  │  7. 有 tool_call → 回到 3                ││
│  └──────────────────────────────────────────┘│
│  8. emit("agent_end")                        │
│  9. 返回最终答案                              │
└──────────────────────────────────────────────┘
```

---

## 执行顺序

| 步骤 | 文件 | 建议顺序 |
|------|------|----------|
| `phase-1-setup.md` | `package.json`, `tsconfig.json`, `config.toml`, `src/config.ts` | 1st |
| `phase-1-foundation.md` | `src/types.ts`, `src/tool-registry.ts`, `src/tools/*.ts` | 2nd |
| `phase-1-llm-layer.md` | `src/llm.ts`, `src/parser.ts` | 3rd |
| `phase-1-agent-runtime.md` | `src/agent.ts`, `src/index.ts` | 4th |
| `phase-1-verification.md` | 测试验证 | Last |

---

## 生产级能力清单

| 特性 | pi agent | mypi Phase 1 | 实现方式 |
|------|----------|-------------|----------|
| 流式 LLM 调用 | EventStream | ✅ | SSE 逐 token 输出 |
| 原生 function calling | ✅ | ✅ 首选 | DeepSeek OpenAI 兼容格式 |
| XML 标签 fallback | ❌ | ✅ 备选 | `<thinking>` / `<tool_call>` / `<answer>` |
| 工具注册机制 | `ToolDefinition[]` | ✅ `ToolRegistry` | 名称 + 描述 + Schema |
| 工具执行 Trace | `tool_execution_start/end` | ✅ AgentEvent | 控制台彩色日志 |
| 事件订阅系统 | `Agent.subscribe()` | ✅ | 简版 EventEmitter |
| 最大轮次限制 | 隐式 | ✅ 显式 `MAX_ROUNDS` | 循环计数 break |
| 异常处理 | `beforeToolCall` hook | ✅ try-catch | 工具级别 + 全局 |
| 配置文件体系 | `config.toml` + zod | ✅ `config.toml` | 内置 TOML 解析，多 Provider/模型控制 |
| 多路径搜索 | 固定路径 | ✅ 3 级搜索 | `$MYPI_CONFIG` → `./config.toml` → `~/.mypi/config.toml` |
| 配置优先级 | 环境变量 > 文件 | ✅ 同 | 环境变量覆盖 provider.apiKey |
| snake_case 转换 | `snakeToCamel()` | ✅ 同 | 内置转换，同 kimi-code 模式 |

---

## pi agent 参考对照

| mypi 模块 | pi agent 参考文件 | 核心函数/类 |
|-----------|-------------------|-------------|
| `config.ts` | `config/toml.ts` + `config/schema.ts` | `parseToml()` / `transformTomlData()` / `snakeToCamel()` / `loadRuntimeConfig()` |
| `agent.ts` | `agent-loop.ts` | `runLoop()` 内层 while |
| `agent.ts` | `agent.ts` | `Agent` 类 + `prompt()`/`continue()` |
| `llm.ts` | `agent-loop.ts` | `streamAssistantResponse()` |
| `parser.ts` | `types.ts` | `AgentToolCall` / `convertToLlm` |
| `tool-registry.ts` | `tools/index.ts` | `createAllToolDefinitions()` |
| `src/index.ts` | `cli.ts` + `agent-session.ts:975` | `_runAgentPrompt()` |

---

## 后续 Phase 规划

| 特性 | 计划 |
|------|------|
| Session 持久化（JSONL） | Phase 2 |
| Context 压缩 | Phase 2 |
| 多 Session 管理 | Phase 2 |
| 自动重试 | Phase 2 |
| 并行工具执行 | Phase 3 |
| Steering/FollowUp 队列 | Phase 3 |
| 扩展系统 | Phase 4 |

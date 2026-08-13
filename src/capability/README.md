# capability — 依赖 cordis 的独立模块（AI-native 开发范式）

> 创建日期: 2026-08-14 02:10
> 场景: 引入 Cordis 插件框架，capability 成为依赖 cordis 的独立模块（原 agent-gateway 迁入 runtime 子模块），给 coding agent"复制模板填业务"的开发范式。外部主体对模块的认知（内部自我认知见 `agent.md`，过程记忆见 `devlog.md`）。

## 定位（一句话）

capability 模块对外提供 `ctx.capabilities` 服务（capability 声明 + 委派执行），内部 `runtime/` 子模块容纳原 agent-gateway 的 capability-loader/KimiProvider（作为 capability 的 agent runtime 依赖）。消费方（主 agent / workflow）同进程装配 cordis ctx 即用。

## 领域设计（placement tree）

- `domain: capability（App 级服务 + Workspace 级落盘）`
- `serves`：主 agent / workflow（接入方式 = 同进程 cordis ctx 装配；`npm install` 后 import + `ctx.plugin`）
- `exposes`：
  - `apply(ctx)` — 注册 ctx.capabilities（cordis Service）
  - `ctx.capabilities.list()` — 列出 runtime/capabilities/ 声明的 profile
  - `ctx.capabilities.load(name)` — 加载 capability 声明
  - `ctx.capabilities.delegate(task, {capability, cwd, timeoutMs})` — 委派执行（spawn kimi，返回 DelegationResult）
- `depends`：@deepseek-ai/cordis（+2 传递依赖）、node:child_process、node:fs；**不依赖** workflow / openhands-client / openhands-mcp（模块边界 check 强制）

## 暴露端点白名单（服务方法）

| 方法 | 形态 | 参数 | 说明 |
|------|------|------|------|
| `ctx.capabilities.list()` | cordis 服务方法 | 无 | 列出 runtime/capabilities/ 声明的 profile（name/description） |
| `ctx.capabilities.load(name)` | cordis 服务方法 | `name: string` | 加载 capability 声明（CapabilityDeclaration \| undefined） |
| `ctx.capabilities.delegate(task, opts)` | cordis 服务方法 | `task: string` + `opts: {capability, cwd?, timeoutMs?}` | 委派执行：复用 runtime/KimiProvider spawn kimi；返回 `{ok, output, sessionDir, exitCode, elapsedMs, error?}` |

> 未知能力名 → delegate 返回 error（ERR_CAPABILITY_UNKNOWN_CAPABILITY）。**裸能力 wrap**：任务书经 task 参数注入，capability 声明文件路径由 runtime 内部定位。

## capability 声明（核心概念）

capability 声明 = **kimi Agent 文件超集**（`src/capability/runtime/capabilities/{name}.md`）：
- kimi 认的字段（原样透传）：`name`/`description`/`tools`/`disallowedTools`/`subagents`/正文
- capability 扩展字段（kimi 忽略未知字段）：`timeoutMs`/`outputContract`
- 新增 profile = 新增 .md 文件，不改代码

**现有 profile（plan 50 终态）**：
- `coder.md` — 模块开发 coder agent（写代码，tools 含写工具）
- `verifier.md` — 验证裁决 agent（**只读验证**：tools 白名单 Read/Grep/Glob 无写工具；输出一行裁决 JSON `{"ok": true|false, "reason": "判据"}`——judge 判据 `judge: judge: verifier` 真实委派它，对齐 judge-engine parseJudgeVerdict 契约）

## 插件骨架模板（templates/，coder 复制填业务）

| 模板 | 用途 |
|------|------|
| `apply-plugin.ts` | 函数插件（无依赖的 apply(ctx)） |
| `service-plugin.ts` | 服务插件（Service 子类 + super(ctx,'name') + declare module 类型合并） |
| `consumer-plugin.ts` | 消费插件（inject: ['服务名'] + apply 内使用） |

> 模板头部写 scope 纪律（对齐 kimi align.md）：服务状态按身份归 App/Session/Agent；只注入自己 scope 或祖先。

## 模块间接线（谁连谁）

```text
主 agent / workflow
  └─ 同进程 import + cordis ctx 装配（new Context() + ctx.plugin(CapabilitiesService)）
      ├─ ctx.capabilities.list()/load() → runtime/capability-loader（读 runtime/capabilities/*.md）
      └─ ctx.capabilities.delegate(task, opts) → runtime/KimiProvider（spawn kimi --agent-file <decl> -p "<task>"）
           → 结果落盘 .mypi/capability/ → DelegationResult
```

> **关键实现事实（探针实测 2026-08-13）**：kimi 调用形态必须是 `kimi --agent-file <path> -p "<task>"`——--agent-file 在 -p **之前**；cwd 走 spawn 选项（kimi 无 --cwd 参数）。

## 迁移说明（agent-gateway → capability）

- 原 `src/agent-gateway/` 已迁 `src/capability/runtime/`（git mv 保历史）：capability-loader.ts + kimi-provider.ts + capabilities/*.md + 核心测试
- **CLI 层移除**：原 cli.ts/main.ts/bin.js/registry.ts/output.ts/commands/ 废弃（workflow 进程内消费，不再 spawn CLI）；package.json bin 的 agent-gateway 注册移除
- 错误码重命名：ERR_GATEWAY_* → ERR_CAPABILITY_*（语义不变）
- 原 agent-gateway spec/design 归档（plan 42 剩余项转移由 plan 44 承接）

## 边界（不属于本模块）

- workflow 编排（src/workflow/ 职责——本模块只被其消费 delegate 通道）
- goal 集成（后台/恢复/审批——openhands-client goal API 职责）
- agent-core 后端 provider（后续可插拔，runtime/ 的 DelegationProvider seam）
- 其他存量模块迁移（本模块是新能力通道，不做存量迁移）

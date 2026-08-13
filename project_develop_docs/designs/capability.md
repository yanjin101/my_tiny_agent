# capability 模块（cordis 插件化，AI-native 开发范式）设计

> 创建日期: 2026-08-14 02:00
> 场景: 引入 Cordis 插件框架（@deepseek-ai/cordis v4.0.1），capability 成为依赖 cordis 的独立模块（原 agent-gateway 迁入 runtime 子模块），workflow 委派通道改进程内服务调用。给 coding agent"复制模板填业务"的 AI-native 开发范式。
> 关联 spec: `project_develop_docs/specs/modules/capability.md`
> 更新（2026-08-14, plan 50）：**verifier capability 声明**——新增 `runtime/capabilities/verifier.md`（验证裁决 agent profile：只输出裁决 JSON {ok, reason} + outputContract 契约），judge 判据真实委派它（不再全 mock）。

## 目标终态

`@deepseek-ai/cordis` 在 dependencies；`src/capability/` 模块：`apply(ctx)` 注册 `ctx.capabilities` 服务（list/load/delegate），`runtime/` 子模块容纳原 agent-gateway 的 capability-loader/KimiProvider（agent runtime 依赖），`templates/` 三份插件骨架模板；workflow 执行器同进程 ctx 装配 + `ctx.capabilities.delegate()`（不再 spawn agent-gateway CLI）。

**capability 声明目录（plan 50 终态）**：`runtime/capabilities/` 含 `coder.md`（开发 agent）+ `verifier.md`（验证裁决 agent——正文写裁决纪律只输出 JSON `{ok, reason}`，outputContract 声明裁决契约）；新增 profile = 新增声明文件不改代码。

## 架构

```mermaid
graph TD
    subgraph "cordis 框架（node_modules，隔离第三方）"
        CORDIS["@deepseek-ai/cordis<br/>Context/Service/plugin/inject"]
    end
    subgraph "capability 模块（src/capability，依赖 cordis）"
        IDX["index.ts<br/>apply ctx 注册 ctx.capabilities"]
        SVC["services/capabilities.ts<br/>CapabilitiesService extends Service<br/>list/load/delegate"]
        RT["runtime/ 子模块<br/>capability-loader.ts + KimiProvider.ts<br/>（原 agent-gateway 迁入）"]
        TPL["templates/<br/>apply/Service/consumer 三模板"]
        TYPES["types.ts 单一事实源"]
    end
    subgraph "消费方"
        WF["src/workflow/<br/>executor 同进程 ctx 装配<br/>ctx.capabilities.delegate"]
        MA["主 agent<br/>直接 ctx 装配使用"]
    end
    CORDIS --> IDX
    IDX --> SVC
    SVC -->|list/load| RT
    SVC -->|delegate| RT
    WF -->|进程内 import + ctx 装配| IDX
    MA -->|进程内 import + ctx 装配| IDX
    TYPES --> SVC
```

## 类型定义（先于实现，types.ts）

```ts
import type { Context, Service } from "@deepseek-ai/cordis";

/** capability 声明（对齐原 agent-gateway——kimi Agent 文件 frontmatter 超集） */
export interface CapabilityDeclaration {
  name: string;
  description: string;
  whenToUse?: string;
  tools?: string[];
  disallowedTools?: string[];
  subagents?: string[];
  timeoutMs?: number;
  outputContract?: string;
  rawFrontmatter: Record<string, unknown>;
  body: string;
}

/** 委派结果（对齐原 agent-gateway RunResult——经 KimiProvider 产出） */
export interface DelegationResult {
  ok: boolean;
  output: string;
  sessionDir: string;
  exitCode: number;
  elapsedMs: number;
  error?: { code: string; message: string };
}

/** capability 服务（cordis Service，ctx.capabilities） */
export interface CapabilitiesService extends Service {
  list(): { name: string; description: string }[];
  load(name: string): CapabilityDeclaration | undefined;
  delegate(task: string, opts: { capability: string; cwd?: string; timeoutMs?: number }): Promise<DelegationResult>;
}

/** 错误码（沿用原 agent-gateway GATEWAY_ERROR_CODES 语义，重命名为 CAPABILITY_*） */
export const CAPABILITY_ERROR_CODES = {
  UNKNOWN_CAPABILITY: "ERR_CAPABILITY_UNKNOWN_CAPABILITY",
  KIMI_UNAVAILABLE: "ERR_CAPABILITY_KIMI_UNAVAILABLE",
  TIMEOUT: "ERR_CAPABILITY_TIMEOUT",
  DELEGATION_FAILED: "ERR_CAPABILITY_DELEGATION_FAILED",
  INVALID_PARAMS: "ERR_CAPABILITY_INVALID_PARAMS",
} as const;
export type CapabilityErrorCode = (typeof CAPABILITY_ERROR_CODES)[keyof typeof CAPABILITY_ERROR_CODES];
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| capability 服务（ctx.capabilities：list/load/delegate） | workflow 编排（src/workflow/ 职责） |
| runtime/ 子模块（capability-loader + KimiProvider，agent runtime 依赖） | agent-core 后端 provider（后续可插拔） |
| 插件骨架模板（templates/，coder 复制源） | 模板内容演化（随业务插件实践迭代） |
| 依赖：@deepseek-ai/cordis（+2 传递依赖）、node:child_process、node:fs | 不依赖 workflow / openhands-client / openhands-mcp（模块边界 check 强制） |

> **module-boundaries 登记**：`from: capability, to: openhands-client|openhands-mcp|openhands-tools|screen-tools|screen-mcp|ocr`（对齐原 agent-gateway 红线）；`from: workflow, to: capability` 允许（委派通道进程内消费）——check.config.json 更新。

## 关键流程

### workflow 委派（改造后：同进程 ctx 装配）

```mermaid
sequenceDiagram
    participant WF as workflow executor
    participant CTX as cordis Context
    participant SVC as CapabilitiesService
    participant RT as runtime/KimiProvider
    participant KIMI as kimi CLI 进程

    WF->>CTX: new Context() + ctx.plugin(CapabilitiesService)
    CTX->>SVC: apply(ctx) → 注册 ctx.capabilities
    WF->>SVC: ctx.capabilities.delegate(task, {capability, cwd})
    SVC->>RT: KimiProvider.run(decl, task, {cwd, timeoutMs})
    RT->>KIMI: spawn kimi --agent-file <decl> -p "<task>"
    KIMI-->>RT: stdout + exit code
    RT-->>SVC: DelegationResult
    SVC-->>WF: DelegationResult
```

### 插件模板（templates/，coder 复制填业务）

1. **服务插件模板**：`Service` 子类 + `super(ctx,'name')` + `declare module` 类型合并
2. **消费插件模板**：`inject: ['服务名']` + apply 内使用
3. **函数插件模板**：无依赖的 `apply(ctx)` 函数

> 模板头部写"scope 纪律"注释（对齐 align.md）：服务状态按身份归 App/Session/Agent；只注入自己 scope 或祖先。

## 设计原则

1. **模板即约束**（用户洞察核心）——插件骨架模板让 coder"只能这么写"，结构强制替代文档 LLM 自觉
2. **capability = 依赖 cordis 的独立模块**（用户拍板）——对外 ctx.capabilities 服务；runtime/ = 其 agent runtime 依赖（原 agent-gateway）
3. **隔离第三方框架**（用户拍板）——cordis 在 node_modules，src/capability/ 是业务代码区
4. **workflow 进程内消费**（用户拍板）——同进程 ctx 装配，快、无进程开销；仅改委派通道不整体插件化
5. **增量不迁移**——除 agent-gateway（迁入 runtime/）外，其他存量模块保持现状
6. **与 workflow 互补**——workflow（编排层）决定"做什么"，模板（本模块）决定"怎么写"

## 迁移映射（agent-gateway → capability）

| 原 src/agent-gateway/ | 目标 src/capability/ | 处置 |
|----------------------|---------------------|------|
| types.ts | types.ts（重命名错误码 GATEWAY_→CAPABILITY_） | 迁移改写 |
| capability-loader.ts | runtime/capability-loader.ts | 迁移（原样） |
| kimi-provider.ts | runtime/kimi-provider.ts | 迁移（原样） |
| capabilities/*.md | runtime/capabilities/*.md（或顶层 capabilities/） | 迁移 |
| cli.ts/main.ts/bin.js/registry.ts/output.ts/commands/ | **移除**（CLI 入口废弃——workflow 不再 spawn） | 删除 |
| agent-gateway.test.ts | runtime/ 保留核心测试（loader/provider） | 迁移裁剪 |
| agent.md/README.md/devlog.md | 重写为新模块三件套 | 重写 |
| spec/design/plan 42 | 归档（plan 42 标"剩余项转移"） | 归档 |

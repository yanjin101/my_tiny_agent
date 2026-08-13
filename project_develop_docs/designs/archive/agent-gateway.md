# agent-gateway（本地委派网关）设计

> 已归档：2026-08-14（agent-gateway 迁入 `src/capability/runtime/`，由 plan 44 承接——见 `project_develop_docs/specs/modules/capability.md`）
> 创建日期: 2026-08-13 15:50
> 场景: workflow 委派 coder 依赖 kimi 原生 agent 工具 + 随机性 prompt，能力不可观察、不可扩展。做一层本地委派网关：capability 声明式封装子 agent 委派，第一后端 = kimi CLI（--agent-file），后续 agent-core 可插拔。
> 关联 spec: `project_develop_docs/specs/modules/archive/agent-gateway.md`

## 目标终态

`agent-gateway` 是一个 CLI 委派网关（CLI Harness 标准）：主 agent（或 workflow）通过它按 capability profile 委派子 agent。capability 声明 = kimi Agent 文件（md + frontmatter），新增 profile = 新增声明文件（不改代码）。委派执行 = 独立 kimi 进程（`kimi --agent-file <decl> -p "<task>"`——**--agent-file 必须在 -p 之前**，探针实测 2026-08-13），结构化结论 JSON 返回，会话落盘 `.mypi/agent-gateway/`。provider 接口（seam：Definition/Provider/Consumer）为 agent-core 后端预留。

## 架构

模块落点 `src/agent-gateway/`（仿 openhands-mcp 结构：main.ts 入口 + cli.ts 纯逻辑 + registry.ts 命令注册表 + commands/ + bin.js 全局命令包装 + types.ts）。全局命令 `agent-gateway` 注册到 package.json `bin`。

```mermaid
graph TD
    subgraph "调用方"
        MA[主 agent / workflow] -->|bash 后台 + task notification| CLI
    end
    subgraph "agent-gateway 模块 src/agent-gateway/"
        CLI[bin.js → main.ts → cli.ts]
        CLI --> REG[registry.ts 命令注册表]
        REG --> RUN[commands/run.ts 委派执行]
        REG --> LIST[commands/list.ts capability 列表]
        REG --> HELP[commands/help.ts help --json]
        RUN --> CAP[capability 加载器<br/>读声明 md frontmatter]
        RUN --> KIMI[kimi 后端适配<br/>spawn kimi --agent-file -p]
        RUN --> OUT[输出解析<br/>结论 JSON 校验]
    end
    subgraph "声明（capabilities/ 目录）"
        CAP --> C1[coder.md<br/>tools/disallowedTools/subagents + 正文]
        C1 -->|新增 profile 不改代码| C2[更多 .md]
    end
    subgraph "外部"
        KIMI --> KC[kimi CLI 进程<br/>--agent-file 加载声明<br/>（--agent-file 在 -p 之前）]
        KC -->|stdout + exit code| OUT
        OUT -->|结构化结论 JSON| RUN
    end
```

## 类型定义（先于实现，types.ts）

```ts
/** capability 声明 = kimi Agent 文件 frontmatter 的超集（kimi 认的字段 + agent-gateway 扩展字段） */
export interface CapabilityDeclaration {
  /** kimi Agent 文件字段（kimi --agent-file 直接消费） */
  name: string;                 // kebab-case 唯一标识
  description: string;          // 用途（主 agent 挑选时可见）
  whenToUse?: string;
  tools?: string[];             // 工具面白名单（kimi 双重强制检查 = 确定性门控）
  disallowedTools?: string[];   // 禁用列表
  subagents?: string[];         // 允许委派的子 agent
  /** agent-gateway 扩展字段（kimi 忽略未知字段——官方文档明示） */
  timeoutMs?: number;           // 委派等待超时（默认配置值）
  outputContract?: string;      // 结论 JSON 格式要求（注入提示词）
  /** 原始 frontmatter（kimi 未知字段原样保留，防 kimi 新字段丢失） */
  rawFrontmatter: Record<string, unknown>;
  /** 正文（系统提示词模板，kimi 渲染 ${var} 占位符） */
  body: string;
}

/** 委派结果（结构化结论 JSON——对齐 headless TurnEndReason 思路） */
export interface RunResult {
  ok: boolean;
  output: string;               // 子 agent 最终输出（结论文本/JSON）
  sessionDir: string;           // 落盘目录
  exitCode: number;             // kimi 进程退出码（0 = completed）
  elapsedMs: number;
  error?: { code: string; message: string };
}

/** provider 接口（seam：Definition/Provider/Consumer，为 agent-core 预留） */
export interface DelegationProvider {
  readonly kind: "kimi" | "agent-core";   // 本期只实现 kimi
  run(decl: CapabilityDeclaration, task: string, opts: RunOptions): Promise<RunResult>;
  listCapabilities(): CapabilityDeclaration[];  // 从声明目录扫描
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const GATEWAY_ERROR_CODES = {
  UNKNOWN_CAPABILITY: "ERR_GATEWAY_UNKNOWN_CAPABILITY",   // capability 声明不存在
  KIMI_UNAVAILABLE: "ERR_GATEWAY_KIMI_UNAVAILABLE",       // kimi CLI 不可执行
  TIMEOUT: "ERR_GATEWAY_TIMEOUT",                          // 委派超时
  DELEGATION_FAILED: "ERR_GATEWAY_DELEGATION_FAILED",      // kimi 非 0 退出
  INVALID_PARAMS: "ERR_GATEWAY_INVALID_PARAMS",            // 参数校验失败
} as const;
export type GatewayErrorCode = (typeof GATEWAY_ERROR_CODES)[keyof typeof GATEWAY_ERROR_CODES];
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| capability 声明加载/装配（读 md frontmatter + 扩展字段） | capability 内容编写（那是 profile 拥有者，如 workflow） |
| kimi 后端适配（spawn `kimi --agent-file <decl> -p "<task>"` + 超时 + 输出收集） | kimi 会话管理/审批（那是 agent-server/kimi 原生） |
| 委派结果结构化 + 落盘 `.mypi/agent-gateway/` | 监督/纠偏/验证判定（judge/steer/followup 职责） |
| provider 接口定义（seam 三角色） | agent-core provider 实现（后续阶段） |
| 依赖：kimi CLI（外部命令）、node:child_process、node:fs | 不依赖 agent-server / openhands-mcp / kimi runtime 进程 |

## 关键流程

### 委派执行流程（run 命令）

```mermaid
sequenceDiagram
    participant MA as 主 agent
    participant CLI as agent-gateway CLI
    participant CAP as capability 加载器
    participant KC as kimi CLI 进程
    participant DISK as .mypi/agent-gateway/

    MA->>CLI: agent-gateway run --capability coder --task "..." (bash 后台)
    CLI->>CAP: 加载 coder.md 声明
    alt capability 不存在
        CAP-->>CLI: ERR_GATEWAY_UNKNOWN_CAPABILITY
    else 存在
        CAP-->>CLI: CapabilityDeclaration
        CLI->>KC: spawn kimi --agent-file <decl> -p "<task>"（cwd 走 spawn 选项，非 --cwd 参数）
        alt kimi CLI 不可执行
            KC-->>CLI: ERR_GATEWAY_KIMI_UNAVAILABLE
        else 超时
            KC-->>CLI: ERR_GATEWAY_TIMEOUT (kill 子进程)
        else 正常结束
            KC-->>CLI: stdout + exit code
        end
        CLI->>CLI: 解析输出（outputContract 校验）→ RunResult
        CLI->>DISK: 落盘结论 JSON
        CLI-->>MA: 结构化结论 JSON（exit 0/1）
    end
```

### capability 声明 → kimi Agent 文件映射

`coder.md` frontmatter 中 kimi 认的字段（name/description/tools/disallowedTools/subagents）**原样透传**给 `--agent-file`；agent-gateway 扩展字段（timeoutMs/outputContract）由网关自己消费（kimi 忽略未知字段）。正文即系统提示词模板（kimi 渲染 `${var}`）。**零转换**——声明文件本身就是 kimi Agent 文件。

## 设计原则

1. **capability = 声明，不是代码**——新增 profile 只加 md 文件（dsh"从配置组合、无特权核心"）；工具面白名单走 kimi 官方双重强制检查（确定性门控，不靠 LLM 自觉）
2. **零转换复用官方机制**——声明 = kimi Agent 文件超集，`--agent-file` 直接加载；不造自己的声明层/生成器（spec 决策 #6 排除）
3. **独立进程**——每次委派一个 kimi 进程，跑完退出；生命周期归调用方（主 agent 后台 bash + task notification），网关不常驻
4. **结构化结论**——输出契约注入提示词，网关解析校验；错误走 CLI Harness 错误码（ERR_GATEWAY_*）
5. **seam 可插拔**——DelegationProvider 接口为 agent-core 后端预留（换 Provider = 换执行世界，dsh seam 思想）
6. **Scope 归属**——委派结果落盘 `.mypi/agent-gateway/`（Workspace 级，工作区独立）；网关自身无状态（App 级纯函数 + 本地一次性进程）

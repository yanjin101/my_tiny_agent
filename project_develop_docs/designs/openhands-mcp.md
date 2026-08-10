# openhands-mcp 设计

> 创建日期: 2026-08-08 20:20
> 场景: openhands-client 核心骨架落地后，首个消费方——控制面 CLI（CLI Harness 标准），主 agent（大脑）经命令行操控被管会话
> 关联 spec: `project_develop_docs/specs/modules/openhands-mcp.md`

## 目标终态

`src/openhands-mcp/` 是一个自包含的控制面 CLI 模块：大脑在终端敲 `openhands-mcp <command>` 操控 openhands-client 被管会话，命令经**注册表**分发到 handler，handler 经门面 `createOpenHandsClient`（call 级实例 + App 级 transport 复用）执行并返回 `StateSnapshot`，统一 JSON 输出。模块纯逻辑（runCli 注入 clientFactory/log），可测不依赖真实壳。

## 架构

```
┌─────────────┐   argv    ┌──────────────────────────────────────────┐
│ 大脑/用户    │ ────────► │ src/openhands-mcp/                        │
└─────────────┘           │  bin.js ─► runCli(args, CliOptions)       │
                          │    │                                      │
                          │    ▼                                      │
                          │  registry.ts（命令注册表，15 命令）        │
                          │  command-help.ts / command-run.ts / ...   │
                          │    │                                      │
                          │    ▼                                      │
                          │  makeClient(stateDir, workflowRef)        │
                          │    │  OPENHANDS_BASE_URL?                 │
                          │    ├──► OpenHandsTransport（App 级复用）   │
                          │    └──► InMemoryTransport（默认/测试）     │
                          │    ▼                                      │
                          └───► createOpenHandsClient（call 级实例）   │
                                │                                      │
                                ▼                                      │
                        src/openhands-client/（门面 + 状态机 + 读写）    │
                                │                                      │
                                ▼                                      │
                        openhands-acp-agent-server（壳，REST/WS）      │
└──────────────────────────────────────────────────────────────────┘
```

```mermaid
graph TD
    U[大脑/用户] -->|argv| B[bin.js]
    B --> R[runCli]
    R --> REG[registry.ts 命令注册表]
    REG --> H[handler]
    H --> MC[makeClient]
    MC -->|OPENHANDS_BASE_URL| T1[OpenHandsTransport App级]
    MC -->|默认| T2[InMemoryTransport]
    MC --> F[createOpenHandsClient 门面]
    F --> C[OpenHandsClient call级]
    C -->|REST/WS| S[openhands-acp-agent-server]
```

## 类型定义（先于实现）

```typescript
// src/openhands-mcp/types.ts — 模块类型单一事实源
import type { OpenHandsClient } from "../openhands-client/index.ts";

export interface CliOptions {
  /** 状态/Fact 落盘目录（call 级注入：每次命令新建 client，状态机从 engine.state 文件恢复） */
  stateDir: string;
  /** 项目根（OpenHandsTransport workspace.path） */
  projectRoot?: string;
  /** 默认 workflow 引用 */
  workflowRef?: string;
  /** 测试注入：client 工厂（默认 createOpenHandsClient） */
  clientFactory?: (opts: { dir: string; workflowRef: string | null }) => OpenHandsClient;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

export interface CliResult {
  exitCode: number;
  out: string;
}

/** 命令定义（注册表项）——开闭原则：新增命令 = 注册表加一项 */
export interface CliCommand {
  name: string;
  description: string;
  /** JSON Schema（help --json 输出，参数 properties 不带 -- 前缀） */
  params: Record<string, unknown>;
  handler: (ctx: CliContext) => Promise<CliResult> | CliResult;
}

export interface CliContext {
  /** 位置参数（命令名之后、--flag 之前） */
  positionals: string[];
  /** 解析后的 flags（--key value / --json 合并） */
  flags: Record<string, string | undefined>;
  client: OpenHandsClient;
  log: (msg: string) => void;
}

export interface CliHelp {
  /** 协议版本（cli-harness scanner 契约） */
  version: string;
  cli: string;
  description: string;
  /** 项目根（scanner 消费：CLIHelpResponse.base_dir 必填） */
  base_dir: string;
  commands: Array<{ name: string; description: string; params: Record<string, unknown> }>;
}
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| 命令路由（注册表分发）+ 参数解析（--flag/--json） | 命令执行逻辑（openhands-client 状态机/读写模型） |
| JSON 输出契约 + ERR_OPENHANDS_MCP_* 错误码 | 审批判定（ToolStateTracker，消费方判定层，serve/cu_* 再挂） |
| Transport 选择（OPENHANDS_BASE_URL → OpenHandsTransport） | 屏幕工具服务进程管控（tool-service，未移植外设） |
| 全局 bin 入口（package.json bin + cmd 三件套） | screen MCP 配置（mcp-config） |

## 关键流程

### run 命令（call 级 client 生命周期）

```mermaid
sequenceDiagram
    participant U as 大脑/用户
    participant B as bin.js
    participant R as runCli
    participant RG as registry
    participant C as client(call级)
    participant S as agent-server

    U->>B: openhands-mcp run --workflow wf.md
    B->>R: runCli(["run","--workflow","wf.md"], opts)
    R->>RG: 查 "run" handler
    RG-->>R: command-run handler
    R->>C: makeClient(stateDir, "wf.md")
    Note over R,C: OPENHANDS_BASE_URL? 复用 transport : InMemory
    R->>C: client.run({workflowRef})
    C->>S: POST /api/conversations + /events
    S-->>C: StateSnapshot(RUNNING)
    C-->>R: snapshot
    R-->>B: {status:"ok", data:snapshot}
    B-->>U: JSON + exitCode 0
```

### 命令分发（注册表，开闭原则）

```mermaid
graph TD
    A[runCli] -->|cmd = args[0]| B{registry.lookup(cmd)}
    B -->|命中| C[handler(ctx)]
    B -->|未命中/help| D[help handler]
    C --> E[CliResult JSON]
```

## 设计原则

- **注册表分发（开闭原则）**：`registry.ts` 为命令名 → `CliCommand` 的映射，`runCli` 只做查表 + 组 ctx；新增命令 = 注册表加一项，分发函数零改动（`if (cmd ===` 仅 help 别名特判在 runCli，命令分发无命令名分支，grep 可验证）
- **纯逻辑可测**：runCli 不直接碰 process I/O（log 注入），handler 经 `clientFactory` 注入 mock，测试无网络/无壳
- **参数双形态**：`--flag value`（人肉）与 `--json '{"k":"v"}'`（Agent）合并为同一 flags 表；`--json` 键不带 `--` 前缀，与 help schema properties 一致（cli-harness-spec）；**位置参数（goal action / navigate event_id）双支持**——既吃位置参数也吃 `--json` 键
- **help 契约对齐 scanner**：`version:"1.0"`（协议版本）+ `base_dir`（CLIHelpResponse 必填）+ params = 标准 JSON Schema（properties 键不带 `--`），弃参考源形态
- **Scope 原语**：client call 级（每次命令 new，从 state 恢复，用完即弃）；transport App 级（OPENHANDS_BASE_URL 时单例复用连接）；无模块级可变 let 存"最近会话"；**单会话**（stateDir 定位当前会话，无 --session）
- **门面单向**：只 import `src/openhands-client/index.ts`（门面），门面不反向 import；无 ESM 环
- **裁剪不背债**：tool-service/mcp-config/readWorkflowVersion 本次不移植（spec 拍板），不留死注入点

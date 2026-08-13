# openhands-mcp 设计

> 创建日期: 2026-08-08 20:20
> 场景: openhands-client 核心骨架落地后，首个消费方——控制面 CLI（CLI Harness 标准），主 agent（大脑）经命令行操控被管会话
> 关联 spec: `project_develop_docs/specs/modules/openhands-mcp.md`
> 更新: 2026-08-10 **v2 service 形态**（用户拍板：service 级 + HTTP JSON API + 内部托管 followup mcp + computer_use = goal 命令封装）——serve 移除后主 agent 会话操控入口回归本模块

## 目标终态（v2）

`src/openhands-mcp/` 是自包含的控制面模块，**双形态**：
- **CLI 形态**（v1 保留）：大脑在终端敲 `openhands-mcp <command>`，命令经**注册表**分发到 handler，handler 经门面 `createOpenHandsClient` 执行，统一 JSON 输出
- **service 形态**（v2 新增，用户拍板）：`--http --port` 长驻 HTTP 服务（service manager 托管 8130），暴露 **HTTP JSON API**（`POST /api/command {name,args}` → `{status,data}`）——**包 runCli 逻辑**（args 转 flags/positionals → 注册表 handler → JSON 输出，与 CLI 同一套 runCli，零逻辑分叉）；**内部托管 followup mcp**（followup_start/followup_status 注册进工具面，独立 8127 停用）；**computer_use 工具（主 agent 工具面）= goal 命令封装**（后端 openhands-mcp，不用保留 computer_use 名字）

## v2 service 架构

```
┌──────────────┐  fetch POST /api/command   ┌───────────────────────────────────────────────┐
│ computer_use │ ──── {name:"goal",args} ──► │ openhands-mcp service（--http --port 8130）   │
│ 工具（主 agent）│                            │  http-server.ts（长驻 HTTP）                   │
└──────────────┘                              │    │ POST /api/command {name,args}           │
┌──────────────┐                              │    ▼                                        │
│ 大脑          │ ── followup_start/status ─────► │  runCli 逻辑复用（args→flags→registry→JSON）  │
│（被管会话）    │    （内部托管 followup）          │    │                                        │
└──────────────┘                              │    ▼                                        │
│                                            │  registry.ts（命令注册表：lifecycle/judgment/  │
│                                            │    goal/judge/followup）                         │
│                                            │    │                                        │
│                                            │    ▼                                        │
│                                            │  makeClient(stateDir)                        │
│                                            │    │  OPENHANDS_BASE_URL?                    │
│                                            │    ├──► OpenHandsTransport（App 级复用）      │
│                                            │    └──► InMemoryTransport（默认/测试）        │
│                                            │    ▼                                        │
│                                            └───► createOpenHandsClient（call 级实例）      │
│                                                  │                                        │
│                                                  ▼                                        │
│                                          src/openhands-client/（门面 + 状态机 + 读写）      │
│                                                  │                                        │
│                                                  ▼                                        │
│                                          openhands-acp-agent-server（壳，REST/WS）          │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

```mermaid
graph TD
    CU[computer_use 工具 主agent] -->|POST /api/command goal| HS[http-server]
    BR[大脑 被管会话] -->|followup_start/followup_status| HS
    HS -->|args→flags| RC[runCli 复用]
    RC --> REG[registry 注册表]
    REG --> H[handler: lifecycle/judgment/goal/judge/followup]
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

---

## v2：service 形态设计（2026-08-10 用户拍板）

### service 端点（http-server.ts 新增）

```typescript
// src/openhands-mcp/http-server.ts — service 模式入口（--http --port，service manager 托管）
export interface HttpApiServerOptions {
  port: number;
  stateDir: string;
  projectRoot?: string;
  clientFactory?: (opts: { dir: string; workflowRef: string | null }) => OpenHandsClient; // 测试注入
  log?: (msg: string) => void;
}
export interface HttpApiServer { port: number; close(): Promise<void>; }

// POST /api/command {name, args} → {status:"ok",data} / {status:"error",code,message}
// 处理：name → 注册表查命令；args（Record<string,string>）→ 转 flags（key 不带 --）；
//   → 复用 runCli 核心（抽 runCommand(name, flags, options) 纯函数——CLI 与 HTTP 共享）
// 非 GET 端点仅 /api/command 一个（简单；不搞 REST 资源化）
```

**关键决策：runCli 复用**——抽 `runCommand(name, flags, positionals, options)` 纯函数（返回 `{status, data?} | {status, code, message}`），CLI 入口（bin.js）与 HTTP 入口（/api/command）都调它，**零逻辑分叉**。help 是 CLI 专属（help --json 顶层契约），HTTP 不暴露 help。

### followup 内部托管（原 steer，2026-08-13 改名）

- **followup 命令**（`commands/followup.ts` 新增，复用原 openhands-tools/steer-mcp 的委派实现逻辑（2026-08-13 改名）——sessionOps 直连 + 任务书注入 + 状态查询）注册进 registry：`followup_start {task, session?}` / `followup_status {task_id}`
- service 模式：`POST /api/command {name:"followup_start"|"followup_status", args}` 即大脑纠偏入口（术语表：openhands-mcp 托管 followup mcp）
- 独立 `src/openhands-tools/steer-mcp/` server（http 8127）**停用移除**：service-manager 删 key，PORTS.steerMcp 删除，ORPHAN_PATTERNS 调整；steer-mcp 测试迁移到 openhands-mcp（现 followup 命令测试）
- CLI 形态：`openhands-mcp followup_start --task "..." --session "..."` 也可用（主 agent 手动监督）

### computer_use 工具改造（主 agent 工具面 = goal 封装）

- `src/tools/builtins/computer-use/computer-use.ts`：后端 `OPENHANDS_SERVE_URL`（serve 已删）→ **`OPENHANDS_MCP_URL`**（默认 `http://127.0.0.1:8130`）
- **语义 = goal 命令封装**（用户拍板："就是 goal 命令的封装"）：fetch `POST {OPENHANDS_MCP_URL}/api/command`，body `{name:"goal", args:{action, objective, "max-iterations"?}}` → 返回 `{status, data}`；**不用保留 computer_use 这个名字**（工具改名，见下）
- **工具改名**：computer_use → **`goal_control`**（2026-08-10 用户拍板——主 agent 工具面"下发目标/控制 goal 循环"的入口）；action = start/stop/resume（goal 子操作）+ objective 参数
- 删除：`events` 长轮询动作（serve 专属端点，openhands-mcp 无 events 命令）、`OPENHANDS_SERVE_URL` 引用、/api/command + /api/events 旧端点映射
- 测试：`computer-use.test.ts` 改造——mock fetch 到 OPENHANDS_MCP_URL，断言 goal 参数透传 + {status,data} 契约

### v2 关键流程（/api/command 请求）

```mermaid
sequenceDiagram
    participant CU as computer_use 工具（主 agent）
    participant HS as http-server（service 8130）
    participant RC as runCommand（runCli 复用）
    participant C as client(call级)
    participant S as agent-server

    CU->>HS: POST /api/command {name:"goal",args:{action:"start",objective:"..."}}
    HS->>RC: runCommand("goal", flags, [])
    RC->>C: makeClient → client.goalStart({objective})
    C->>S: POST /api/conversations/goal_start
    S-->>C: StateSnapshot(RUNNING)
    C-->>RC: snapshot
    RC-->>HS: {status:"ok",data:snapshot}
    HS-->>CU: JSON
```

### v2 边界

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| CLI 命令面（v1）+ HTTP JSON API（v2 service） | 命令执行逻辑（openhands-client 状态机/读写模型） |
| 内部托管 followup（followup_start/followup_status） | followup 委派语义（委派会话行为——supervisor.agent.md 角色定义） |
| computer_use 工具改造为 goal 封装（OPENHANDS_MCP_URL） | 大脑侧工具面（cu_*/e2e_* 仍属 openhands-tools） |
| service 注册（service-manager PORTS.openhandsMcp=8130） | agent-server 托管（壳，外部引用） |

### v2 设计原则（增量）

- **runCli 复用零分叉**：HTTP 不重复实现命令逻辑——抽 runCommand 纯函数，CLI/HTTP 共享
- **service 是 CLI 的超集形态**：同一注册表、同一 handler、同一 client 生命周期（call 级）；service 只是把命令面变成 HTTP JSON 契约
- **followup 从 openhands-tools 移入 openhands-mcp**（原 steer，2026-08-13 改名）：术语表"openhands-mcp 托管 followup mcp"；openhands-tools 不再持有 followup server（原独立 steer server 8127 移除）
- **computer_use 不背 serve 债**：旧动作（events/OPENHANDS_SERVE_URL）删除，不留死代码；goal 语义 + OPENHANDS_MCP_URL

# openhands-tools 设计（cu_*/e2e_* 工具面，MCP server 形态）

> 创建日期: 2026-08-09 03:45
> 场景: openhands-client 门面 + CLI（04）+ serve（05）落地后，第三个消费方形态——**工具面**：cu_*（大脑控制小脑）+ e2e_*（主 agent 观测），经 MCP server 暴露。参考源 = MYPI_REF（`openhand_service/tools/brain-control.ts` + `e2e-mcp.ts` + `http-mcp.ts` + `timeout.ts`），按"复制实现 + 适配层解耦"移植；screen 工具服务链路裁剪（computer-use 未注册拍板延续）。
> 关联 spec: `project_develop_docs/specs/modules/openhands-tools.md`

## 目标终态

`src/openhands-tools/` 是一个自包含的 MCP 工具面模块：`brain-link`（手写 stdio MCP，cu_* 11 工具控制小脑）+ `e2e-mcp`（官方 SDK MCP，e2e_* 5 工具观测大脑闭环）+ `http-mcp`（共享 streamable-http 传输层）+ `timeout`（超时包装）。全部消费 openhands-client 门面（App 级无状态句柄，per-session keyed），**不注册到工具面**（computer-use 未注册拍板），硬编码路径全 env 注入，测试零外部依赖可跑。

## 架构

```
┌────────────────────────────────────────────────────────────────┐
│ agent（大脑 / 主 agent）——消费方                                │
│   cu_*（控制小脑）  e2e_*（观测大脑闭环）                        │
└───────────────┬───────────────────────┬────────────────────────┘
                │ MCP stdio / http      │ MCP（SDK）
                ▼                       ▼
┌──────────────────────────┐  ┌──────────────────────────┐
│ brain-link.ts         │  │ e2e-mcp.ts               │
│ 手写 stdio JSON-RPC      │  │ McpServer + SDK transport│
│ cu_* 11 工具（cerebellum+ │  │ e2e_* 5 工具             │
│   review 分区）           │  │   goal 循环 + errHits 验收│
└──────────────┬───────────┘  └─────────────┬────────────┘
               │                            │
               └──────────┬─────────────────┘
                          ▼
┌──────────────────────────────────────────┐
│ http-mcp.ts（streamable-http 传输，共享） │
│ timeout.ts（withTimeout，零依赖）        │
└──────────────────┬───────────────────────┘
                   │ createOpenHandsClient / OpenHandsTransport / 命令集
                   ▼
┌──────────────────────────────────────────┐
│ openhands-client（门面 + 状态机 + 读写）   │
└──────────────────┬───────────────────────┘
                   ▼
          openhands-acp-agent-server（壳）
```

```mermaid
graph TD
    A[agent 大脑/主 agent] -->|MCP stdio| B[brain-link: cu_* 11 工具]
    A -->|MCP SDK| C[e2e-mcp: e2e_* 5 工具]
    B --> H[http-mcp: streamable-http 共享传输]
    C --> H
    B -->|createOpenHandsClient| F[openhands-client 门面]
    C -->|createOpenHandsClient| F
    F --> S[openhands-acp-agent-server 壳]
    B --> T[timeout: withTimeout]
    C --> T
```

## 类型定义（先于实现）

```typescript
// src/openhands-tools/types.ts — 模块类型单一事实源
export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** brain-link：手写 stdio MCP server 入口（虚拟流注入测试） */
export interface BrainLinkServerOptions {
  input: Readable;
  output: Writable;
  toolTimeoutMs?: number;       // 默认 30s
  // cu_review 已移除（plan 40 收尾——复盘走 review skill + cu_save_*，不再有 goalMemoryRoot 注入）
}
export function startBrainLinkServer(opts: BrainLinkServerOptions): void;

/** e2e-mcp：客户端工厂注入（测试 mock）+ 直接 handleCall */
export type ClientFactory = (workDir: string) => OpenHandsClient;
export function setClientFactory(factory: ClientFactory | null): void;
export function handleCall(tool: string, args: Record<string, unknown>): Promise<unknown>;

/** http-mcp：streamable-http 传输层 */
export function startHttpMcpServer(opts: { port: number; server: McpServer }): void;
/** timeout：超时包装 */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T>;
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| cu_* 11 工具（cerebellum 控制 + review 复盘） | screen 工具服务（dispatch/digest/layout，computer-use 链路裁剪） |
| e2e_* 5 工具（goal 循环 + errHits 验收 + 复盘确认 + e2e_events 事件流审计 pit82） | 自动审批（ToolStateTracker，判定权在消费方） |
| MCP server 形态（stdio 手写 / SDK / http 传输） | 工具注册接入（computer-use 未注册，后续按需） |
| 硬编码路径 env 注入（OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR） | goal_memory 目录结构约定（本项目后续定） |
| per-session keyed client 管理 | 模块级隐式持有（参考源 `let brainClient` 反模式，消除） |

## 关键流程

### cu_run：agent → MCP → brain-link → openhands-client → 壳

```mermaid
sequenceDiagram
    participant A as agent（大脑）
    participant B as brain-link（cu_*）
    participant C as openhands-client
    participant S as 壳 agent-server

    A->>B: MCP call cu_run {workflow 全文, instruction?}
    B->>B: 状态校验（IDLE→RUNNING）+ 事件缓冲订阅
    B->>C: client.run({instruction: workflow 路径读取注入全文})
    C->>S: sessionNew + prompt
    S-->>C: StateSnapshot(RUNNING)
    C-->>B: snapshot
    B-->>A: {ok, data: snapshot}
```

### e2e_spawn：主 agent → e2e-mcp → 大脑会话（goal 循环）

```mermaid
sequenceDiagram
    participant A as 主 agent
    participant E as e2e-mcp（e2e_*）
    participant B as 大脑 client（per-session）
    participant S as 壳

    A->>E: e2e_spawn {goal, acceptance, workDir}
    E->>E: 建大脑会话 client（per-session keyed，消除 let brainClient）
    E->>B: goalStart({objective: SKILL 模板注入闭环流程})
    B->>S: 官方 goal 循环启动
    S-->>B: session_id
    B-->>E: session_id
    E-->>A: {session_id}
```

## 设计原则

- **MCP 形态分离**：brain-link 手写 stdio JSON-RPC（协议版本 2024-11-05，零 SDK 依赖）；e2e-mcp 官方 SDK（McpServer + StdioServerTransport + streamableHttp）——两形态各自独立，共享 http-mcp 传输层
- **不注册（骨架 + 测试可跑）**：computer-use 未注册拍板延续；MCP server 可独立启动（stdio/--http），接入由后续按需
- **Scope 原语**：client 实例 App 级无状态句柄（per-session keyed，state 在壳/engine.state 文件）；**消除模块级 `let brainClient`**（参考源反模式边缘，e2e-mcp.ts:130）→ Map<sessionId, client> 显式持有，session 结束清理
- **裁剪不背债**：screen 工具服务 13 文件裁剪（依赖未移植外设）；OH_CEREBELLUM_MCP_CONFIG 留空；SKILL.md 模板内联（无外部资产依赖）
- **env 注入不硬编码**：OH_BASE_URL/OH_PROJECT_ROOT/OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR 全环境变量（no-user-path，参考源 4 处硬编码全清）
- **测试零外部依赖**：brain-link 虚拟 stdio PairIO；e2e-mcp mock client 注入（setClientFactory）——不连真实壳，单测全覆盖工具面/白名单/验收三分支
- **错误码**：ERR_OPENHANDS_TOOLS_* 前缀（UNKNOWN_TOOL / REVIEW_PATH 越界）

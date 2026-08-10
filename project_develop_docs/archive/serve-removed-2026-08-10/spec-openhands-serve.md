# Spec: openhands-serve（大脑介入通道 HTTP 常驻端点）

> 创建日期: 2026-08-08 17:40
> 场景: openhands-client 核心骨架（02/03）+ 首个消费方 CLI（04）落地后，第二个消费方——主 agent（大脑）经 HTTP 常驻端点长轮询读被管会话事件、经 POST 命令操控。参考源 = MYPI_REF（`openhand_service/serve.ts` + `serve.test.ts`），按"复制实现 + 适配层解耦"移植。
> **状态: 已移除（2026-08-10 用户拍板）**——serve 模块无用户拍板（主 agent 依据"移植清单有 serve 名字"自行设计的 spec/design/plan，spec 决策表无 serve 模块本身的用户原话）。用户拍板："把serve模块移除 使用agent-server"——serve 职责回归 agent-server（壳）+ openhands-client 消费层：观测/介入走 openhands-cli（消费层封装，直连壳里的 kimi runtime），监督/委派走 subagent-mcp（直连消费层）。本 spec 保留作历史记录（模块名规则见 `specs/project/check.config.json` module-structure 扩展 + AGENTS.md 硬规则）。

## 业务场景

大脑/主 agent 经 HTTP 常驻端点介入小脑被管会话（openhands-client 状态机）：`GET /api/status` 读快照（无副作用）、`GET /api/events` 长轮询读事件增量（MA→主方向：escalate→WAITING 的 engine.upgrade 落盘可读）、`POST /api/command` 发决策矩阵命令（主→MA 方向）。与 CLI 互补：**CLI 临时**（命令即用即走），**serve 常驻**（持续事件订阅 + 长轮询可观测性端点）。共享状态目录（engine.state / engine.facts.jsonl）——serve 常驻、CLI 临时，可共存。

## 功能范围

### 什么要做

- `src/openhands-serve/` 模块（消费方独立目录，与 `openhands-cli` 对称）：`startServe(options): Promise<ServeServer>` + 测试
- **7 端点**：
  - `GET /api/status` — 快照（无副作用）
  - `GET /api/events?after=<seq>&timeout=<ms>` — 事件长轮询（进程内环形缓冲增量；混合触发：事件到达即时返回 / 看门狗静默兜底）
  - `POST /api/command {name, args}` — 决策矩阵命令分发（注册表）
  - `GET /static/*` — 观测页静态托管（2026-08-10 D2 收编：观测页归本项目 serve；路径穿越防护 + SHELL_BASE_URL 注入）
  - `GET /api/sessions?limit=N` — 会话列表（观测面板消费层端点，client.list() 投影壳 conversations/search）
  - `GET /api/sessions/{id}/events?limit=N` — 会话历史事件（观测面板消费层端点，client.sessionEvents 投影壳 events/search）
  - `POST /api/steer/check {task?, session?}` — 监督端点（subagent-bridge，plan 22：监督者 kimi 会话 + 任务书 + 提醒；plan 25 从 judge 命名解耦——steer = 监督纠偏；详见 `specs/modules/subagent-bridge.md`）
- **命令面（9 命令，参考源一致）**：run / resume / pause / interrupt / abort / confirm / finish / cleanup / status
- **命令分发 = 注册表**（`Record<string, CommandHandler>`，开闭原则：新增命令 = 注册表加一项，分发零改动）
- **事件缓冲**：环形（最近 200 条）+ waiters 通知 + 看门狗混合触发（默认 30s 静默兜底，请求超时内 min(timeout, watchdog)）
- **零新依赖**：`node:http`；测试友好：port 0 随机 + clientFactory 注入
- **Transport 可插拔**：`OPENHANDS_BASE_URL` → `OpenHandsTransport`（真实壳）；否则 `InMemoryTransport`
- **门面适配**：`createOpenHandsClient({dir, workflowRef?, transport?})`（03 修正后签名，无 allowPrefixes）

### 什么不做（Out of Scope，本次明确不做）

- **mcp-config**（`makeScreenToolsMcpConfig`，screen 工具服务 MCP 转发）——computer-use 外设，CLI 已拍板不移植；serve 默认构造**不挂** screen 工具转发
- **allowPrefixes / 自动审批**（ToolStateTracker 白名单审批）——03 门面已无此参数，审批策略在消费方判定层；serve 是控制面通道，不持审批
- **tool-service 进程管控**（screen 工具服务 spawn/cleanup）——未移植外设
- **goals 命令**（goalStart/Stop/Resume/list/result）——CLI 已有 goal 命令面；serve 命令面保持参考源 9 命令，按需注册表扩展
- **多会话 / 认证 / HTTPS / 跨进程事件持久化**——事件缓冲进程内即可（serve 常驻场景事件都在本进程）
- 不新增 openhands-client 门面导出（门面只 re-export 核心，无 serve 反向引用——ESM 环消除，03 决策继承）

> **trace-recorder 注记（2026-08-10 修正）**：早期"完全裁剪"决策已过时——serve.ts 现支持 `tracesDir` 显式传入才挂 `TraceRecorder`（记录端 B 壳内小脑链路，不传则不挂，测试可不挂），与 openhands-client 模块同生命周期（close 时 dispose）。不是无条件裁剪，是显式挂载。

## 约束

- **依赖方向**：openhands-serve → openhands-client（import 门面/transport）；门面不反向依赖（ESM 环消除，保持）
- **Scope 原语**：client 实例 = **App 级无状态句柄**（serve 常驻持有，状态在 engine.state 文件——任务状态每轮恢复、会话身份跨 run 复用，无跨 run 任务状态累积）；事件缓冲/waiters = **App 级**（进程 lifetime，长轮询必需）；run 复用既有会话（小脑会话复用，design 继承）
- **no-user-path**：路径经环境变量注入（`OPENHANDS_STATE_DIR` / `OPENHANDS_BASE_URL`），不硬编码盘符/主目录
- **错误码**：`ERR_XXX` 明确（`ERR_OPENHANDS_SERVE_*` 前缀）
- **测试**：mock clientFactory 注入 + 真实 HTTP（port 0）+ fetch 断言，不依赖真实壳/网络
- **零新依赖**：node:http 即可，不引框架

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 模块命名/放置 | `src/openhands-serve/`（消费方独立目录） | 目录即信息：适配层（openhands-client）与消费方（openhands-cli / openhands-serve）分离；serve 是第二个消费方，与 CLI 对称 | §功能范围 |
| trace-recorder 裁剪 | **完全裁剪**，不留 tracesDir/recorder 注入点 | 延续 CLI"裁剪不背债"拍板（2026-08-08）：trace-recorder 是 computer-use 链路可观测性组件，消费端 built-in-cli/trace 未移植；参考源 serve 中为可选挂载，剥离后 serve 核心逻辑无缺失 | §Out of Scope |
| mcp-config 裁剪 | serve 默认构造**不挂** screen 工具转发 | computer-use 外设未移植（CLI spec 拍板）；`OPENHANDS_BASE_URL` 分支仅建 OpenHandsTransport，不拼 mcpConfig | §Out of Scope |
| allowPrefixes 删除 | 适配层不持审批（03 决策继承） | 03 门面 `createOpenHandsClient({dir, workflowRef?, transport?})` 无 allowPrefixes；审批在消费方 ToolStateTracker，serve 是控制面通道不判定 | §Out of Scope |
| client 实例 scope | App 级持有**无状态句柄**（非 Session 级复用） | serve 常驻需要持续 onEngine/onSignal 订阅（事件缓冲依赖）；client 无跨 run 状态（状态在 engine.state 文件，每次 run 恢复），持有实例 ≠ 状态泄漏 | §约束 |
| 命令分发形态 | **注册表**（命令名→handler），非 if/else 链 | 开闭原则（CLI spec 决策继承）；新增命令 = 注册表加一项 | §功能范围 |
| 端口 | 默认 17892（参考源沿用） | 区别于旧引擎 HTTP MCP 17891；host 默认 127.0.0.1 | §接口定义 |
| 观测页收编（D2 推翻） | 观测页静态资产归本项目 serve（static/ 托管 + /api/sessions + /api/sessions/{id}/events 消费层端点） | 用户 2026-08-10："前端静态资产不是 SDK 代码，只是恰好放壳目录——收编进本项目"（解决"忽略外部资产"反复问题）；REST 走消费层端点不反代；WS 直连壳（浏览器 WebSocket 不受 CORS 限制） | §功能范围 + specs/computer-use/brain-dashboard.md D2 |

## 测试接缝（Seam）

- **主接缝** = `src/openhands-serve/serve.test.ts`：mock clientFactory（假 client 记录命令 + 可触发引擎事件）+ 真实 HTTP（port 0）+ fetch 断言，覆盖 **12 个 test**：
  1. `GET /api/status` → 快照（无副作用）
  2. `POST /api/command run` → 执行 + 快照返回
  3. `POST /api/command` 未知命令 → 404 ERR_OPENHANDS_SERVE_UNKNOWN_CMD
  4. `GET /api/events` 长轮询（无事件超时返回空 / 有事件即时返回 / seq 前进）
  5. 看门狗混合触发（静默到阈值兜底返回 / 事件到达立即返回不被延后）
  6. 命令执行面全 9 命令分发（run/resume/pause/interrupt/abort/confirm/finish/cleanup/status + 参数透传断言）
  7. 静态托管（D2 收编：静态文件 200 + SHELL_BASE_URL 注入 + 路径穿越 404 + 目录请求 404 不崩进程）
  8. shellBaseUrl 注入转义（`</script>` 逃逸防护）
  9. `GET /api/sessions` 会话列表（消费层端点投影）
  10. `GET /api/sessions/{id}/events` 历史事件（消费层端点投影）
  11. limit 非法参数 → 400（不静默空/绕过上限）
  12. `GET /api/sessions/{id}/events` 无 id → 404
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 模块放置 | `src/openhands-client/serve.ts`（模块内）/ `src/openhands-serve/`（独立消费方目录） | **`src/openhands-serve/`** | 目录即信息：适配层薄（openhands-client）不含消费方；CLI 已独立成目录，serve 对称独立；只 import 门面，无 ESM 环 |
| 2 | trace-recorder | 照抄移植（261 行）/ **完全裁剪** | **完全裁剪** | 消费端 built-in-cli/trace 未移植（落盘格式事实源不存在）；参考源 serve 中可选挂载；剥离后 serve 核心无缺失，不留死代码 |
| 3 | mcp-config | 移植 / **不移植** | **不移植** | 同 CLI spec 拍板（2026-08-08）：screen 工具服务外设未移植，转发配置是死代码 |
| 4 | allowPrefixes | 保留（参考源门面签名）/ **删除** | **删除** | 03 门面已无此参数（审批在消费方）；serve 参考源 clientFactory 签名随之适配：`(opts: {dir, workflowRef}) => OpenHandsClient`（对齐 CLI） |
| 5 | 命令面 | 参考源 9 命令 / 加 goals 命令 | **9 命令（参考源）** | goals 命令面 CLI 已有；serve 保持参考源决策矩阵；注册表天然可扩展，按需再加 |
| 6 | client 实例 scope | 每次命令新建（对齐 CLI call 级）/ **进程常驻持有** | **进程常驻持有** | serve 常驻依赖持续事件订阅（onEngine 缓冲）；CLI 是临时进程每次新建，serve 常驻持有无状态句柄（状态在文件，无泄漏）——两种形态都是"状态在文件、call 级恢复" |
| 7 | 事件缓冲实现 | 进程内环形 + waiters（参考源）/ 跨进程持久化 | **进程内环形 + waiters** | serve 场景事件都在本进程（命令也走 /api/command）；CLI 壳是另一条使用路径，跨进程共享状态但事件流各自 |
| 8 | 端口/主机 | 17892 / 17891（旧引擎 MCP） | **17892** | 参考源沿用，区别于旧引擎 HTTP MCP 17891；host 127.0.0.1 本机 |

## 接口定义

```typescript
// src/openhands-serve/types.ts（模块 types 单一事实源）
import type { OpenHandsClient } from "../openhands-client/index.ts";

export interface ServeOptions {
  /** 状态/Fact 落盘目录（与 CLI 壳共享） */
  stateDir: string;
  projectRoot?: string;                 // OpenHandsTransport workspace.path
  /** 观测页静态目录（默认 src/openhands-serve/static——D2 收编：观测页归本项目 serve 托管） */
  staticDir?: string;
  /** 壳 baseUrl（观测页 WS 直连目标；env SHELL_BASE_URL 兜底 127.0.0.1:8000——页面 window.SHELL_BASE_URL 注入） */
  shellBaseUrl?: string;
  /** 监听端口（默认 17892） */
  port?: number;
  host?: string;                        // 默认 127.0.0.1
  /** 默认 workflow 引用 */
  workflowRef?: string;
  /** 测试注入：client 工厂（默认 createOpenHandsClient） */
  clientFactory?: (opts: { dir: string; workflowRef: string | null }) => OpenHandsClient;
  /** 长轮询超时（默认 10s） */
  eventTimeoutMs?: number;
  /** 看门狗静默兜底（默认 30s——静默到阈值强制唤醒一次） */
  watchdogMs?: number;
  log?: (msg: string) => void;          // stderr
}

export interface ServeServer {
  baseUrl: string;
  /** 持有 client（测试/调试） */
  getClient(): OpenHandsClient;
  close(): Promise<void>;
}

// 命令分发（注册表，开闭原则）：run resume pause interrupt abort confirm finish cleanup status
type CommandHandler = (c: OpenHandsClient, args: Record<string, unknown>) => Promise<unknown>;
```

```bash
# 端点形态
GET  /api/status                          → {ok:true, data:{execution_status, session_id, workflow_ref, stage, escalation, updated_at}}
GET  /api/events?after=<seq>&timeout=<ms> → {ok:true, events:[{seq, type, at, data}], next_seq}
POST /api/command {name, args}            → {ok:true, data:...} | {ok:false, code, message}
GET  /static/*                            → 静态文件（观测页托管；html 注入 window.SHELL_BASE_URL）| 404
GET  /api/sessions?limit=N                → {ok:true, sessions:[{id, execution_status, title, created_at, updated_at}]}
GET  /api/sessions/{id}/events?limit=N    → {ok:true, items:[...]}

# 错误码
ERR_OPENHANDS_SERVE_UNKNOWN_CMD / ERR_OPENHANDS_SERVE_NOT_FOUND / ERR_OPENHANDS_SERVE_COMMAND（兜底）
ERR_OPENHANDS_SERVE_SESSIONS / ERR_OPENHANDS_SERVE_SESSION_EVENTS（观测端点兜底）
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] serve.test.ts 全绿（12 test：status / command 分发 9 命令 + 未知 404 / 长轮询 / 看门狗 / 静态托管 + 注入转义 / sessions / events / limit 校验）
- [ ] 无 mcp-config import：`grep -rn "mcp-config" src/openhands-serve/` 无 import 命中（注释说明可命中）；trace-recorder 为显式 tracesDir 挂载（非无条件裁剪）
- [ ] 注册表分发无命令名分支：`src/openhands-serve/` 命令分发函数无 `if (name ===` 链（记录查表）
- [ ] 门面无 serve 反向 import（`src/openhands-client/index.ts` 无 openhands-serve）
- [ ] 零新依赖：package.json dependencies 无新增（node:http 内置）

## 待办/开放问题

- 主 agent 消费 serve 端点的接线（长轮询客户端）属大脑侧，后续按需
- cu_\*/e2e_\* 消费方：后续按需 spec→design→plan，不预建目录
- goals 命令进 serve 命令面：按需注册表扩展（CLI 已有实现可复用 handler 形态）

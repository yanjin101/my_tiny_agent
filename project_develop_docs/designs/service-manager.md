# service-manager 设计（App 级进程管理——长驻服务统一 start/stop/status）

> 创建日期: 2026-08-09 23:50
> 场景: 用户拍板方案 B（2026-08-09）——移植参考源 `infra/service-manager.mts`（344 行）为独立 CLI，统一管理长驻服务（screen-tools 常驻 + agent-server 外部引用），进程生命周期程序化管控（坑 51/55：不靠 agent 自觉拉起/关闭）。
> 关联 spec: `project_develop_docs/specs/modules/service-manager.md`

## 目标终态

`built-in-cli/service/` 是 App 级进程管理 CLI：`start`（拉起全部已注册长驻服务 + pid 文件 + 就绪探测）、`stop`（taskkill /T 杀整树 + 孤儿兜底）、`status`（活性查询）。**唯一停止路径 = service stop**——常驻服务（screen-tools OCR 引擎等）一次拉起，多消费方共享（实测复用 50ms vs 冷启动 2s）。

## 架构

```mermaid
graph TD
    U[用户 / 子 agent] -->|mytiny-service start/stop/status| CLI[built-in-cli/service CLI]
    CLI -->|import| SM[service-manager.ts]
    SM -->|Start-Process 脱离父进程| ST[screen-tools http 8123]
    SM -->|引用外部 SDK| AS[agent-server 8000 OpenHands SDK]
    SM -->|附带拉起（2026-08-11）| WD[idle-watchdog<br/>轮询 /server_info idle_time]
    WD -->|超时 → taskkill| AS
    ST -->|spawn| MCP[screen-mcp 引擎（OCR）]
    SM -->|pid 文件| PF[.mypi/service/service.pid.json]
    SM -->|taskkill /T 杀整树| KILL[进程树清理]
    SM -->|PowerShell 枚举| ORPHAN[孤儿兜底清理]
    SM -->|端口预检| PORT[netstat LISTEN 检查]
    SM -->|readyCheck 轮询| READY[就绪探测]
```

### 生命周期流程（start/stop 时序）

```mermaid
sequenceDiagram
    participant U as 用户 / agent
    participant CLI as service CLI
    participant SM as service-manager
    participant OS as Windows 进程机制

    U->>CLI: mytiny-service start
    CLI->>SM: serviceStart()
    SM->>SM: 防重检查（pid 文件 + 进程存活）<br/>stale → 清理重拉；存活 → ERR_SERVICE_RUNNING
    SM->>OS: 端口预检 netstat（残留占端口 → ERR_SERVICE_PORT_BUSY）
    SM->>OS: Start-Process 全部服务（脱离父进程，拿 PID）
    SM->>SM: readyCheck 轮询（90s 预算）
    alt 未就绪且端口空闲
        SM-->>CLI: ERR_SERVICE_READY（启动失败，不静默 ok）
    else 就绪
        SM->>SM: PID 校验（端口响应者 = 本次启动进程树，<br/>坑 57 v2：pidDescendsFrom 防残留误判）
        SM->>OS: 写 pid 文件 .mypi/service/service.pid.json
        CLI-->>U: { status: ok, procs }
    end

    U->>CLI: mytiny-service stop
    CLI->>SM: serviceStop()
    SM->>OS: taskkill /T 杀整树（按 pid 文件，坑 51）
    SM->>OS: 孤儿兜底（PowerShell 枚举 commandline 匹配，<br/>坑 51：entry.ts/win-ocr/http-entry-screen/agent_server）
    SM->>OS: 删 pid 文件
    CLI-->>U: { status: ok, killed, orphans }
```

## 空闲回收 watchdog（2026-08-11 用户拍板）

**定位**：service manager = 外部编排器（对齐官方 runtime-api 模式）——agent-server 是纯常驻（无自退参数），空闲回收是编排器职责。**仅回收 agent-server**（screen-tools/openhands-mcp/brain-dashboard 常驻，复用价值 40 倍差）。

**形态**：`service start` 附带拉起独立 watchdog 子进程（`built-in-cli/service/idle-watchdog.ts`，node:http 零依赖）：
- 轮询 agent-server `/server_info`（间隔 30s）→ `idle_time`（空闲秒数，取证 `server_details_router.py:117` = now - last_event_time）> 阈值 → **taskkill agent-server 进程**（按 pid 文件取 PID）+ 从 pid 文件移除 agent-server 条目（下次 start 重新拉起）
- 阈值：`SERVICE_IDLE_TIMEOUT_SECONDS`（默认 600 = 10min，用户拍板；官方 runtime-api 惯例 20min）
- 轮询自身不刷新空闲钟（server_details 系列端点不调 `update_last_execution_time`——取证确认，安全）
- ACP 场景 30s 心跳（干活时 idle_time 不增）——空闲判定正确
- watchdog 自身生命周期归 service：pid 文件记录（key `idle-watchdog`）+ `service stop` 杀整树 + ORPHAN_PATTERNS 加 `idle-watchdog`

**回收后**：agent-server 从 pid 文件移除 → 下次 `service start` 重新拉起（按需自动拉起涉及消费方触发，复杂度高，不做——2026-08-11 用户确认方向）。

### 级联回收（2026-08-13 用户拍板，plan 39）

**动机**：用户质疑"service（壳）被回收了，e2e-mcp 还常驻 = 生命周期不规范"——e2e-mcp/brain-link/openhands-mcp 都是依赖壳的工具面（e2e_spawn/cu_run/goal 建会话全走壳 API），壳被 watchdog 回收后它们挂着但全部不可用。拍板：**随壳级联回收**，范围 = 所有依赖壳的服务。

**级联清单**（依赖壳的工具面服务）：

| key | 端口 | 依赖壳的方式 | 回收理由 |
|-----|------|-------------|---------|
| e2e-mcp | 8126 | e2e_spawn/observe/events/intervene/result 连壳 | 壳回收后全不可用 |
| brain-link | 8125 | cu_run 建小脑会话连壳 | 同上 |
| openhands-mcp | 8130 | goal/run 走壳 API | 同上 |
| brain-dashboard | 8124 | **保留** | 静态页自包含托管（node:http），壳不可达只影响薄转发（结构化错误），壳回来自动恢复 |

**机制**（复用现有增量补拉闭环，零新状态）：
1. watchdog 回收 agent-server 时，**级联 taskkill 清单内服务**（按 pid 文件 PID 杀整树）+ 从 pid 文件**移除对应条目**（含 agent-server 自身）
2. 下次 `service start` 增量补拉：pid 文件缺失条目（agent-server + 级联服务）→ 全部重新拉起（serviceStart 缺失判定 `service-manager.ts:483` 已有，测试 `service.test.ts:177` 覆盖"回收后补拉"模式）——**壳与工具面同生共死闭环**
3. 级联 taskkill 失败处理对齐 F2 语义的判定原则：Get-Process 确认——死 → 仍移除条目（计入 cascade）；活 → 保留条目 + 记 stderr + 计入 cascadeFailed（**watchdog 一次性使命：agent-server 已回收、下轮 tick 必 exit，不留重试**——条目保留使残留进程仍在 service 管理下：service status 可查 / stop 可杀 / 下次 start 存活复用或补拉）
4. watchdog 自身生命周期不变：回收完成即退出（pid 文件记录 + stop 杀整树 + ORPHAN_PATTERNS）

## 关键机制（移植保留，坑预防不丢）

1. **Start-Process 脱离父进程**（坑 51/55）：PowerShell Start-Process 启动独立进程（无 Job 继承），父进程退出子进程存活；taskkill /T 杀整树仍有效——不随父进程死而变孤儿
2. **端口预检**（坑 57）：start 前 netstat 查端口 LISTEN PID，残留占端口直接 ERR_SERVICE_PORT_BUSY 报错（不静默拉起）
3. **readyCheck 后 PID 校验**（坑 57 v2）：就绪后验证端口响应者 = 本次启动 PID（pidDescendsFrom 进程树归属判断）——防残留旧进程误判成功
4. **孤儿兜底**（坑 51）：stop 时 PowerShell 枚举 commandline 匹配的进程（entry.ts/win-ocr/agent_server/http-entry-screen），taskkill /T 清理
5. **唯一停止路径**：service stop（pid 文件 + 孤儿兜底），不靠 agent 自觉
6. **并发 start 防重**：已有 pid 文件且进程存活 → ERR_SERVICE_RUNNING（不静默重拉）

## 边界与依赖

- **built-in-cli/service/ 零依赖**：不 import src/ 业务模块（服务定义只含命令/端口/readyCheck——配置驱动，不 import 实现）
- **→ 外部**：agent-server（OpenHands SDK Python 包，serviceDefs 引用 env 路径）
- **→ Windows 机制**：taskkill /T / Start-Process / PowerShell（仅 Win32）
- **env**：`SERVICE_PROJECT_ROOT`（项目根）；`SERVICE_AGENT_SERVER_PY`（agent-server Python 路径，未设时该服务定义跳过或报提示）
- **数据**：pid 文件 `.mypi/service/service.pid.json`；日志各服务进程自写

## 服务定义（单一事实源）

| key | 端口 | 命令 | 形态 |
|-----|------|------|------|
| screen-tools | 8123 | node tsx src/screen-tools/http-entry-screen.ts | http 常驻 MCP（真实消费方） |
| agent-server | 8000 | python -m openhands.agent_server | 外部 OpenHands SDK（引用） |
| openhands-mcp | 8130 | node tsx src/openhands-mcp/main.ts --http | http 常驻控制面（plan 27） |
| brain-dashboard | 8124 | node tsx built-in-cli/service/brain-dashboard-server.ts | http 常驻观测页（plan 28） |
| idle-watchdog | — | node tsx built-in-cli/service/idle-watchdog.ts | 无端口（随 agent-server 附带，plan 29） |

### e2e-mcp 服务定义（2026-08-12 约束 2 落地，plan 33）

> 背景：e2e-mcp 有实现（4 工具 + http 入口 `--http --port 8126`）但 service 不托管、主 agent 无挂载——spec「主 agent 只挂 e2e MCP」未接线。用户拍板主 agent = kimi code（用户对话端），走原项目路线（参考源 `infra/service-manager.mts` e2e-mcp 服务定义同款，参考源 = MYPI_REF）。

| key | 端口 | 命令 | 形态 |
|-----|------|------|------|
| e2e-mcp | 8126 | node tsx src/openhands-tools/e2e-mcp.ts --http --port 8126 | http 常驻 MCP（主 agent 观测通道） |

- **env 注入**（对齐原项目，本阶段裁剪）：
  - `OH_BASE_URL` = `http://127.0.0.1:8000`（e2e_spawn 连壳必需——**默认 8000，可 env 覆盖 `OH_BASE_URL`** 指向自定义/远程壳，agent-server 是外部引用，对齐 brain-dashboard `SHELL_BASE_URL` 模式）
  - `OH_PROJECT_ROOT` = 项目根（状态/复盘落盘定位）
  - **不注入 `OH_BRAIN_MCP_CONFIG`**（本阶段——那是约束 1「大脑挂 brain-link」的事；约束 2 只保证 e2e-mcp 作为观测通道被托管。术语对齐：原项目注入 `brain-control`（旧命名），本项目统一 brain-link / cu_*）
- **readyCheck**：POST `http://127.0.0.1:8126/mcp` ping → 200（对齐 screen-tools readyCheck 模式）
- **主 agent 挂载**：项目根建 `.kimi-code/mcp.json`（对齐原项目 `.kimi-code/mcp.json`，项目级配置不污染用户全局）：
  ```json
  { "mcpServers": { "e2e": { "transport": "http", "url": "http://127.0.0.1:8126/mcp" } } }
  ```
- **效果**：主 agent（kimi code）会话可见 e2e_* 4 工具，cu_*/screen_* 仍不可见（挂载层消灭越权形态——spec「主 agent 只挂 e2e MCP」落地）

### brain-link 服务定义（2026-08-12 约束 1 落地，plan 34）

> 背景：brain-link.ts **已有 http 入口**（`--http --port 8125`，`startHttpMcpServer`，brain-link.ts:410-437）但 service 不托管；e2e-mcp.ts `createBrainClient` / brain-link.ts `createTarget` 均已读 `OH_BRAIN_MCP_CONFIG` / `OH_CEREBELLUM_MCP_CONFIG`——缺的只是 service 托管 + 两条 env 接线。

| key | 端口 | 命令 | 形态 |
|-----|------|------|------|
| brain-link | 8125 | node tsx src/openhands-tools/brain-link.ts --http --port 8125 | http 常驻 MCP（大脑 cu_* 工具面服务） |

- **env 注入**（brain-link 进程读，注入小脑会话）：
  - `OH_BASE_URL` = `http://127.0.0.1:8000`（cu_run 连壳建小脑会话必需——**默认 8000，可 env 覆盖 `OH_BASE_URL`**，同 e2e-mcp）
  - `OH_PROJECT_ROOT` = 项目根（工作目录基准）
  - `OH_CEREBELLUM_MCP_CONFIG` = `{"mcpServers":{"screen_tools":{"transport":"http","url":"http://127.0.0.1:8123/mcp"}}}`——cu_run 建小脑会话挂 screen_* 白名单（坑 2/34：小脑必须屏幕操作，禁 bash 脚本作弊）
- **readyCheck**：POST `http://127.0.0.1:8125/mcp` ping → 200（对齐 screen-tools readyCheck 模式）
- **接线关系**：
  - e2e-mcp 服务定义 env **加** `OH_BRAIN_MCP_CONFIG` = `{"mcpServers":{"brain_link":{"transport":"http","url":"http://127.0.0.1:8125/mcp"}}}`——e2e_spawn 建大脑会话挂 cu_* 工具面（e2e-mcp.ts `createBrainClient` 读该 env，plan 33 登记"本阶段不注入"——本轮补上）
  - 双 env 语义：`OH_BRAIN_MCP_CONFIG`（e2e-mcp 进程读，注入大脑会话）/ `OH_CEREBELLUM_MCP_CONFIG`（brain-link 进程读，注入小脑会话）——都是"下一级会话挂 MCP"
- **效果**：大脑（e2e_spawn 会话）可 cu_run/cu_abort/cu_get_events 驱动小脑；小脑（cu_run 会话）只见 screen_* 工具（屏幕操作，无 bash）——双会话 MCP 接线闭合，约束 1 落地
- **已知限制（对抗式审查登记）**：
  - **单活跃大脑共享 brain-link 单例**：service 托管 = 进程级单例 8125，所有 e2e_spawn 会话挂同一实例（参考源是每大脑一进程）。brain-link 进程内 `targets` 只有固定 key `cerebellum`（创建后缓存），事件环形缓冲（200 条）跨会话保留——连续两个大脑会话时，后一个 `cu_get_events(after=0)` 会看到前一个的残留事件；并发双大脑会互相覆盖。当前 e2e-mcp 是单活跃会话语义（e2e-mcp.ts BRAIN_STATE_DIR 目录共享 + spawn 覆盖最近），顺序场景可用；**并发/多大脑隔离留待后续**（需 per-session 重 key 或 cu_run 时清事件缓冲）。
  - **readyCheck 浅检查**：POST /mcp ping → 200 只验传输层活性（MCP streamable-http 对未 initialize 的请求也返 200），不验工具面就绪（tools/list 含 cu_run）。与 e2e-mcp/screen-tools readyCheck 同款，属统一浅检查模式；工具面完整性靠 service.test 断言 + 集成验证兜底。

serve：已归档移除（2026-08-10 用户拍板，archive/serve-removed-2026-08-10/）——大脑介入通道职责回归 agent-server 消费层。

## 类型定义（先于实现）

```typescript
// built-in-cli/service/types.ts
export interface ServiceProc {
  key: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  readyCheck?: () => Promise<boolean>;
  port?: number;
}
export interface PidFile {
  started_at: string;
  procs: Record<string, { pid: number; port?: number }>;
}
```

## 验证策略

| 接缝 | 方式 | 依赖 |
|------|------|------|
| 单元测试 | service.test.ts（mock：pid 读写/端口预检/进程树/孤儿枚举） | 无 |
| 真实冒烟 | service start → status → stop（screen-tools 拉起 8123 可达 → 活性 → 杀整树无残留） | Windows |

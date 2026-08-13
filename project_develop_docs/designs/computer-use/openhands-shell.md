# Design: computer-use 交互层架构（agent-server + 消费层 + brain-control MCP 工具面 + 进程生命周期管理）

> 创建日期: 2026-08-06 07:15
> 场景: 按 spec `specs/computer-use/architecture.md`（D6 混合触发：事件驱动主通道 + cron 看门狗兜底；D8 大脑走 ACP 解耦）设计 computer-use 交互层——agent-server（openhands-acp-agent-server）统一管理大脑/小脑双被管会话，openhands-client 消费层作为两级交互公共通道，brain-control MCP 作为统一业务工具面，**进程生命周期由 App 级 service 统一管理**（坑 51-55 架构级防复发）。
> 版本: v3（2026-08-06 supervision-hardening 重写；v2 = 归档 `designs/archive/openhands-shell-2026-08-06-code-fact.md`，v1 = `openhands-shell-2026-08-04.md`）
> 关联 plan: `plans/computer-use-supervision-hardening.md`；前序 D8 plan 已归档 `plans/archive/computer-use-brain-acp.md`

---

## 0. 一句话（trivial）

三层分工：**openhands agent-server = 会话 + ACP 主进程生命周期**；**openhands-client 消费层 = 两级交互公共通道（命令 + 状态翻译 + 事件长轮询）**；**App 级 service = 所有长驻进程（agent-server / http MCP server）**。大脑/小脑是被管会话，经 brain-control MCP 工具面交互（主 agent↔大脑用 `brain_*`，大脑↔小脑用 `cu_*`）。

**核心原则（2026-08-06 定版）**：进程生命周期归属 = 状态 identity + lifetime（agent-core-v2 `service-design.md` §2 Scope 原则）。**跨会话复用的服务必须上移到最长可用 scope**——MCP server 从 kimi 会话 scope 上移到 App 级 service，用 http 长驻形态（kimi 只做客户端，不 spawn 子进程，孤儿无来源）。

---

## 1. 架构角色

| 角色 | 形态 | 职责 |
|------|------|------|
| **agent-server agent-server**（openhands-acp-agent-server，:8000） | 外部项目（openhands-sdk），App 级常驻 | **统一 agent 抽象层**：会话生命周期（create/close/delete）+ 状态机 + 事件流 + 审批 + ACP 主进程 spawn/terminate/kill |
| **openhands-client 消费层**（`openhand_service/`，2026-08-06 目录重构由 `src/openhands-client/` 抽离） | mypi 源码 | **两级交互公共通道**：9 命令 + 状态翻译 + 事件长轮询 + 业务逻辑；对agent-server = REST/WS client；对主 agent = 进程内 client.* / brain-control MCP；对大脑 = brain-control MCP 工具面 |
| **brain-control MCP**（`openhand_service/tools/brain-control.ts`，http 长驻 :8125） | mypi 源码，http 长驻（service 管理） | **统一业务工具面**：主 agent 管理大脑（`brain_*`）/ 大脑控制小脑（`cu_*`）/ 复盘沉淀（`cu_review`）——同一 MCP server，按 target 会话分区 |
| **screen-tools MCP**（`openhand_service/tools/http-entry-screen.ts`，http 长驻 :8123） | mypi 源码，http 长驻（service 管理） | 小脑 screen_* 工具面（11 个 screen_*，workflow 白名单）。stdio 旧入口 `tools/entry.ts` 遗留（孤儿兜底枚举模式，`ORPHAN_PATTERNS` 含 `entry.ts`） |
| **win-ocr**（`openhand_service/tools/win-ocr.py` + `win-ocr.ts` 封装） | mypi 脚本，**非独立长驻进程** | OCR 服务（screen-tools 依赖）：win-ocr.ts 内封装调用 python 脚本，不归 service 管理 |
| **check-stall CLI**（`mcp_service/mcp_tools/computer-use/script/computer-use.js check-stall`） | mypi CLI，无常驻进程 | 判停滞确定性快照（execution_status/idle_seconds），主 agent cron fire 后调用 |
| **service**（`mcp_service/mcp_tools/computer-use/script/computer-use.js service`） | mypi CLI | **App 级进程管理**：start/stop/status 管理 agent-server + http MCP server（pid 文件 + taskkill /T） |
| **主 agent**（kimi code 会话） | 用户侧 | 经 brain-control MCP `brain_*` 管理大脑；建 cron 兜底监督；转达结果 |
| **大脑**（agent-server 内被管会话 1，kimi acp） | agent-server spawnwn | 策略层：观察小脑 → 决策（续跑/中止/换分支）→ 复盘迭代 workflow |
| **小脑**（agent-server 内被管会话 2，kimi acp） | agent-server spawnwn | 执行层：跑 workflow（screen_* 白名单） |

```mermaid
graph TD
    subgraph "模块本体（mcp_service/mcp_tools/computer-use/）"
        CLI[computer-use.js<br/>service / check-stall / check-workflow]
        WFCHECK[goal_runtime/scripts/workflow-check.ts]
    end

    subgraph "交互层（openhand_service/）"
        CLIENT[index.ts client 入口<br/>createOpenHandsClient]
        BCT[brain-control.ts :8125<br/>brain_* / cu_* / cu_review]
        STT[http-entry-screen.ts :8123<br/>screen_* 工具面]
        WIN[win-ocr.ts]
        TR[transport-openhands.ts<br/>REST/WS 通道]
        CMDS[commands.ts（9 命令）]
        SM[state-machine.ts（8 态）]
        EV[events.ts（长轮询）]
        SRV[serve.ts<br/>/api/events + 静态宿主]
    end

    subgraph "基础设施（mypi 内部）"
        SMGR[infra/service-manager.mts<br/>App 级进程管理]
        SMCP[screen-mcp 独立包<br/>双通道 OCR 引擎]
        WPY[win-ocr.py（venv）]
    end

    subgraph "外部"
        SHELL[openhands agent-server :8000<br/>会话 + ACP + 状态机 + 事件流]
        KIMI[kimi CLI（acp 后端）]
        MCP_SDK["@modelcontextprotocol/sdk"]
    end

    CLI --> WFCHECK
    CLI --> SMGR
    BCT --> CLIENT
    STT --> CLIENT
    CLIENT --> TR
    CLIENT --> CMDS
    CLIENT --> SM
    CLIENT --> EV
    BCT --> MCP_SDK
    STT --> MCP_SDK
    STT --> WIN
    WIN --> WPY
    STT --> SMCP
    TR --> SHELL
    SHELL --> KIMI
    SMGR -. "管理进程" .-> SHELL
    SMGR -.-> BCT
    SMGR -.-> STT
```

> **依赖拓扑图**（coderead-birdview 取证版，来源 `coderead/computer-use/birdview.md`）：实线 = 代码 import 依赖（逐条有证据，如 `brain-control.ts → index.ts → transport-openhands.ts → agent-server`）；虚线 = service-manager 进程管理（pid 文件 + taskkill /T）。**本图是代码级依赖视角**——运行时实体（大脑/小脑被管会话、goal_memory 状态仓库、workflow、观测面板、check-stall）不在 import 拓扑内，见上方角色表 + `coderead/computer-use/birdview.md` 骨架图/时序图（端到端闭环 11 步）。

---

## 2. openhands 交互层功能边界（源码取证，2026-08-06 定版）

> **先决事实**：openhands 交互层（agent-server agent-server）的功能边界 = **只管理"会话 + ACP 主进程"**，不管理 MCP server 子进程。这是坑 51-55 的架构根源，本 design 以此为第一原则。

| 管什么 | 不管什么 | 证据 |
|--------|---------|------|
| 会话生命周期（create/close/delete） | MCP server 子进程 | `acp_agent.py:562` "the ACP subprocess connects to those servers **itself**" |
| ACP 主进程（kimi）spawn/terminate/kill | kimi 拉起的子进程回收 | `delete_conversation:1564` `# Children are orphaned, not cascaded` |
| 状态机 + 事件流 + 审批 | — | `acp_agent.py:4092` terminate→kill 两级清理 |

**推论**：
- **stdio MCP（`command` 字段）由 kimi 拉起，kimi 被杀不回收** → 孤儿（坑 51 实测 5 entry.ts + 6 win-ocr）
- **http MCP（`url` 字段）由agent-server转发为 HttpMcpServer**，kimi 只做客户端连接，不 spawn → **无孤儿**
- kimi acp 支持 `mcpCapabilities: {http:true, sse:true}`（kimi-code `server.ts:318`），agent-server `_mcp_config_to_acp_servers:598-606` 转发 url 形态

---

## 3. 进程生命周期管理（App 级 service，2026-08-06 新增章节）

### 3.1 Scope 原则（理论依据）

agent-core-v2 `service-design.md` §2：**Scope = 状态的身份 + 生命周期**。自检："当此 scope 销毁时，状态应随之消失吗？须存活 → scope 太短，上移一层"。

- MCP server 状态（OCR 模型 8s+ 加载）**必须跨会话存活** → 不能挂 kimi 会话 scope → **上移到 App 级 service**
- 反模式同构：坑 51 孤儿进程 = "App Service 里存 `Map<sessionId, …>`"的进程版——会话级状态错误地依赖会话级进程管理

### 3.2 设计决策：MCP http 长驻 + service 统一管理

| 项 | stdio（现状，废弃） | **http 长驻（目标）** |
|----|-------------------|---------------------|
| 进程归属 | kimi 拉起（McpServerStdio） | **service 统一管理**（pid 文件 + taskkill /T） |
| 生命周期 | 随 kimi 会话，死则孤儿 | **跨会话复用**（OCR 模型只加载一次，坑 15 教训） |
| 超时关闭 | 无 | **service stop 统一关** |
| kimi 侧形态 | `command` 字段 | **`url` 字段**（HttpMcpServer 转发） |
| 孤儿风险 | 🔴 高（坑 51） | 🟢 无（kimi 只是客户端，不 spawn） |

**service 管理面**（`computer-use.js service start/stop/status`，CLI 管确定性运维）：
- `start`：agent-server + **http 长驻 MCP（screen-tools / brain-control）** → pid 文件 `.run/service.pid.json`（{agent_server_pid, mcp_pids, started_at, params}）→ 轮询agent-server 8000 就绪后输出 ok
- `stop`：按 pid 文件 `taskkill /F /T` 杀整树 + 孤儿兜底枚举（commandline 匹配 `entry.ts|win-ocr|agent_server`）→ 清 pid 文件 → 校验无残留
- `status`：pid 存活 + agent-server 8000 可达 → 输出 JSON

**边界划分**（最终）：
- **openhands 交互层** = 会话 + ACP 主进程（kimi）生命周期
- **mypi service（App 级）** = 所有长驻进程（agent-server / http MCP server）
- **kimi 会话内** = 只引用 http MCP（url），不 spawn 任何子进程

### 3.3 brain-control 取舍（2026-08-06 定版：统一 http 长驻）

brain-control MCP 有两类消费者：
- **大脑会话**（agent-server 内被管会话）经agent-server mcpServers 挂载——**必须 http**（kimi 不 spawn，孤儿无来源）
- **主 agent** 经 `.kimi-code/mcp.json` 注册——主 agent 是 kimi 宿主进程，stdio 无孤儿问题；但**统一 http 长驻**（一致性最好：一套进程、一套管理路径、一套 URL）

**定版：brain-control 也 http 长驻**（service 管理），主 agent 与大脑都经 `url` 连接同一实例。

### 3.4 超时关闭

- **service stop**：唯一停止路径（pid 文件 + taskkill /T 杀整树）
- **service status**：活性检查（pid 存活 + agent-server可达）
- 不设 idle 超时自动退出（长驻服务生命周期由 service 显式管理，不靠进程自退出——避免"以为关了实际还活着"的隐蔽状态）

---

## 4. brain-control MCP 工具面（统一业务工具面）

### 4.1 形态

消费层包装成 MCP server（http 长驻），工具面按 `target` 会话分区：

| 工具 | target | 语义 | 载荷 |
|------|--------|------|------|
| `cu_run` | cerebellum（小脑） | 启动小脑 run | workflow + instruction |
| `cu_abort` / `cu_resume` / `cu_pause` / `cu_interrupt` / `cu_confirm` / `cu_finish` / `cu_cleanup` / `cu_status` | cerebellum | 小脑控制 | — |
| `cu_get_events?after=cursor` | cerebellum | 小脑事件长轮询（30s 阻塞，有事件即返/超时兜底） | cursor |
| `cu_review` | brain（大脑） | **复盘沉淀**：写 goal_memory 的 workflow 修订 / 坑记录 / 审计（业务层工具面） | 内容 + 目标路径 |

> 工具命名 `cu_` = computer-use 前缀。**2026-08-07 更新**：`brain_*` 监督工具（brain_spawn/observe/intervene/get_events）已删——主 agent 监督大脑入口统一 e2e-mcp（`e2e_spawn`/`e2e_observe`/`e2e_intervene`/`e2e_result`，见 designs/computer-use/e2e-supervision.md），brain-control 只保留大脑专属工具面（cu_* 控制小脑 + cu_review 复盘）。

### 4.2 挂载（agent-server 统一管理多会话配置）

**多会话配置由agent-server 统一管理**（2026-08-06 查证：`POST /api/conversations` 每个会话独立传 `workspace` + `agent_settings`）：

```
大脑会话创建（主 agent 经 e2e_spawn，官方 goal 循环）:
  POST /api/conversations
    workspace: <goal workspace>
    agent_settings: { agent_kind: "acp", acp_command: ["kimi","acp"],
                      mcp_config: { "brain-control": { url: "http://127.0.0.1:<port>/mcp" } } }

小脑会话创建:
  POST /api/conversations
    workspace: <goal workspace>
    agent_settings: { agent_kind: "acp", acp_command: ["kimi","acp"],
                      mcp_config: { "screen-tools": { url: "http://127.0.0.1:<port>/mcp" } } }
```

agent-server conversationversation_service resolve_agent_profile → acp_agent new_session → `_mcp_config_to_acp_servers`（url → HttpMcpServer，kimi 连接）→ turn 里暴露工具。

主 agent 侧：**`.kimi-code/mcp.json`（工作区根，kimi code 原生 MCP 源）** 注册 brain-control（2026-08-06 查证：kimi code 读 `mcp.json` 源 = 用户 home / 项目根 `.mcp.json` / 项目 `.kimi-code/mcp.json`，`agent-core-v2/src/workspace/workspaceMcpConfig/config-loader.ts:47-49`；**不是 config.toml `[mcp]`——那是 mypi 引擎自己的配置，kimi 不读，坑 38**）。

**brain-control MCP 内部构造**（消费层实现）：
- 进程 = 一个 tsx 入口（`openhand_service/tools/brain-control.ts --http --port 8125`），复用 `createOpenHandsClient` + `OpenHandsTransport`（连agent-server REST/WS）
- **不落本地状态文件**——状态从agent-server `GET /api/conversations/{id}` 拿（agent-server 统一管理，§2 状态归属）
- 事件长轮询复用 serve.ts `/api/events` 同逻辑（client.onEngine 缓冲 → after 游标增量返回）

### 4.3 事件观察 = MCP 长轮询

MCP 工具是请求-响应，事件流是持续推送——用**长轮询工具**桥接（serve.ts `/api/events` 已有同逻辑）：

```
大脑：cu_get_events?after=cursor  （阻塞 ≤30s）
       ├─ 有事件 → 立即返回增量事件 + next_cursor
       └─ 超时/看门狗兜底 → 返回空 + next_cursor
大脑：拿到事件 → 判断（STUCK 信号/阶段汇报/结论）→ 决定介入
```

判停滞 = 主 agent cron + check-stall CLI（A1：调用方设定时）——cron fire 唤醒主 agent，主 agent 跑 `computer-use.js check-stall` 拿无状态快照（execution_status/idle_seconds），按业务阈值判定；大脑自身观察小脑不依赖 watchdog 信号（坑 44 防"靠自觉轮询"由 A1 承接）。

---

## 5. 监督机制（坑 51-55 防复发定版）

| 机制 | 形态 | 职责 | 归属 |
|------|------|------|------|
| **check-stall CLI** | mypi CLI，无常驻进程（主 agent cron fire 后调用） | 判停滞确定性快照（execution_status / idle_seconds，无状态，判断权在调用方按业务阈值） | **程序化**（主 agent） |
| **主 agent cron** | CronCreate（kimi 有 CronManager） | 每分钟兜底：活性检查 + 超时接管 + 结果转达 | **程序化**（主 agent） |
| **大脑 cu_get_events** | 长轮询 | 观察小脑执行 + 消费信号 → 介入 | 大脑自身 |

**禁止**（坑 53）：
- 禁止脚本 while+setTimeout 轮询监督（脚本 = 一次性动作，监督 = 主 agent cron + check-stall）
- 禁止 bash 后台任务管常驻服务（坑 51：TaskStop 只杀顶层 → 孤儿；唯一停止路径 = service stop）
- 禁止主 agent 直接调 screen_* 工具（坑 34：大脑兼小脑）

**参数单一事实源**（坑 52，A1）：check-stall 无阈值参数（返回原始快照 execution_status/idle_seconds），业务阈值由调用方 cron prompt 决定——"只有调用方知道具体业务才能设定时机制"（用户 2026-08-06 拍板）。

---

## 6. 大脑闭环（D8 定版）

1. **start**：收集任务前置知识（任务模型由大脑自己建立，用户只给目标）；读坑记录/审计（加载外化状态）；读 workflow 版本 + 验收标准；**不建 cron**（agent-server 内会话无 CronManager）——定时保证由主 agent cron + check-stall 承担
2. **observe**：`cu_get_events` 长轮询（after 游标增量，阻塞 ≤30s）——禁止 sleep 阻塞轮询（坑 44）；判停滞由大脑基于 cu_get_events 自行判断
3. **conclude**：结论验收以agent-server 事件流为准（`cu_get_events` 的 engine.output / observation 结论）
4. **review**：`cu_review` 复盘沉淀——坑记录（发现即记）+ 复盘审计
5. **iterate**：修订 workflow（版本递增 + 变更历史）→ `cu_abort` + `cu_run` 重跑 → 循环；目标达成或用户叫停才停

**介入纪律**（坑 40）：优先让小脑自然执行到 finish；确需介入用 `cu_abort` + `cu_run`（带修订指令），不用 interrupt+resume（agent-server ACP 连接重建 bug）。

---

## 7. 状态机（openhands-client 消费层，不变）

消费层状态机 = 自己的任务状态表（记着小脑会话在哪一步，是大脑决策信号源 + 命令合法性闸门）。8 态 + 自研决策边（`STUCK→FINISHED` / `WAITING→FINISHED`）——见归档版 §3.6（本重写不复制，状态机语义未变）。

---

## 8. 事件流

| 事件 | 触发 | 载荷 | D8 变化 |
|------|------|------|---------|
| `engine.state` | 状态转换 | {from, to, at} | 大脑/小脑各一套（带 session_id） |
| `engine.upgrade` | WAITING/STUCK | {level, state, reason, stage, context} | 不变 |
| `engine.tool_call` | 工具调用 | {tool_call_id, tool_name, status, raw_input, raw_output} | 大脑的 tool_call 也进来（brain-control 工具调用） |
| `engine.stage_report` | 阶段汇报 | {stage, result, detail, next} | 不变 |
| `engine.output` | 结论 | {status, detail} | 大脑结论（brain report）也经此 |
| `agent_thought_chunk`（透传） | 思维链增量 | {text} | D8：agent-server 侧小改，大脑思考实时流出 |

---

## 9. 外部依赖（静态 + 运行时动态，2026-08-06 区分）

| 依赖 | 类型 | 谁提供 | 说明 |
|------|------|--------|------|
| kimi CLI（kimi acp） | 静态 | 用户环境 | 大脑 + 小脑两个被管会话的 ACP 后端 |
| openhands-sdk | 静态 | 外部项目 | agent-server agent-server（App 级，service 管理） |
| agent-server agent-server :8000 | 运行时动态 | **service** | REST/WS/静态宿主；管理两会话 |
| brain-control MCP | 运行时动态 | **service**（http 长驻） | 主 agent `.kimi-code/mcp.json` + 大脑会话 mcpServers |
| screen-tools MCP | 运行时动态 | **service**（http 长驻） | 小脑 screen_* 工具面 |
| win-ocr | 运行时动态 | **screen-tools 内部**（win-ocr.ts 封装 python 脚本，非独立长驻进程） | OCR 服务 |
| check-stall CLI | 静态（mypi CLI） | 主 agent（cron fire 后调用） | 判停滞确定性快照（无常驻进程） |

> **静态依赖** = 用户环境提供（kimi CLI / openhands-sdk 代码）；**运行时动态依赖** = 由 mypi `service` 统一管理（建会话前 `service start`，结束 `service stop`），杜绝孤儿进程（坑 51）。

---

## 10. 已实现 vs 待办

**已实现**（D8，代码事实）：agent-server 侧 reasoning 透传（AgentThoughtChunk → StreamingDeltaEvent）；brain-control MCP server（cu_* + cu_review，brain-control.ts——2026-08-07 brain_* 监督工具已删）；大脑会话创建（经 e2e-mcp `e2e_spawn`，官方 goal 循环）；SKILL.md 大脑闭环机制；brain-closure 退役；观测面板（brain-dashboard.html + control-panel.html 统一控制面）。

**supervision-hardening 落地状态**（2026-08-07 代码事实核对，源 plan `plans/computer-use-supervision-hardening.md`）：

| # | 项 | 状态 | 代码事实 |
|---|----|------|---------|
| 1 | MCP http 长驻化（screen-tools / brain-control） | ✅ 完成 | `openhand_service/tools/http-mcp.ts`（共享传输层）+ `http-entry-screen.ts`（:8123）+ `brain-control.ts --http`（:8125）；win-ocr 非 http 长驻（见 §1 修正） |
| 2 | service CLI | ✅ 完成 | `computer-use.js service start/stop/status` → `infra/service-manager.mts`（serviceDefs 三进程 + pid 文件 + taskkill /T + `ORPHAN_PATTERNS` 孤儿兜底） |
| 3 | 主 agent 注册 | ✅ 完成 | `.kimi-code/mcp.json`：e2e `transport: http`，url 8126（2026-08-07 主 agent 监督入口统一 e2e——brain-control 只挂大脑会话） |
| 4 | 临时脚本清理 | ✅ 完成 | `.run/spawn-brain.mts` 已删除（逻辑并入 e2e_spawn / 官方 goal 接口） |
| 5 | SKILL.md/agent.md 对齐 | ✅ 完成 | goal_runtime/SKILL.md「主 agent 职责」= e2e_spawn 工具 + service + check-stall（非 CLI/临时脚本，坑 53） |
| 6 | **闭环验证** | ⏳ 未完成 | service start → e2e_spawn（官方 goal）→ cron 监督 → 小脑 errHits 非空 → service stop（无残留）——待端到端跑通 |

## 验收标准（对照坑 51-55）

1. MCP server 全部 http 长驻（service 管理），kimi 会话 mcpServers 全 `url` 无 `command` → **孤儿无来源**
2. `service stop` 后无任何残留进程（entry.ts/win-ocr/agent_server）
3. 主 agent 经 `e2e_spawn` MCP 工具建大脑会话（官方 goal 循环；无临时脚本、无 CLI brain-spawn 子命令）
4. 监督 = 主 agent cron + check-stall（无脚本轮询）；业务阈值由调用方 cron prompt 决定（A1）
5. 全量测试 + check 全绿；端到端 errHits 非空

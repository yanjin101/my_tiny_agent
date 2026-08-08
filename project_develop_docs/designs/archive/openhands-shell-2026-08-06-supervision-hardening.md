# Design: computer-use 壳（agent-server 统一抽象 + openhands-client 消费层 + 大脑/小脑双被管会话）——D8 目标架构版

> 创建日期: 2026-08-06 04:30
> 场景: spec D8（2026-08-06 拍板"大脑走 ACP 解耦"）落地设计——大脑从"主 agent spawn 的 kimi 子 agent"改为**壳内第二个被管 ACP 会话**，消费层成为两级交互（主 agent↔大脑、大脑↔小脑）的公共通道。**本文是 D8 目标架构设计（未实现）**；当前代码事实（D8 前形态）已归档 `designs/archive/openhands-shell-2026-08-06-code-fact.md`。WHAT/WHY 见 `specs/computer-use/architecture.md`（不复制）。

## 0. 一句话（trivial）

- **壳（agent-server）= 统一 agent 抽象层**：管"被管会话"（生命周期/8 态/事件流/审批），大脑和小脑都是它的被管会话
- **openhands-client（消费层）= 两级交互的公共通道**：主 agent 用它控制大脑，大脑用它控制小脑
- **大脑 = 壳内被管会话**（kimi acp，与 mcpServers 小脑并列）：思维链/消息/工具调用全经壳 WS 可观测，不再靠 brain-closure 日志
- **大脑控制小脑 = 经消费层包装的 MCP 工具面**（brain-control）：消费层 9 命令 + 事件长轮询 → MCP 工具，挂大脑会话 mcpServers

**对齐行业**（research/2026-08-06-0445）：壳 = agent-server / Agent Runtime（统一 agent 抽象层）；消费层 = consumer / client（业务消费方）。

## 1. 架构角色（D8 目标）

| 角色 | 组件 | 职责 |
|------|------|------|
| 壳 = agent-server（统一 agent 抽象层） | openhands-acp-agent-server（Python，`:8000`） | 管理被管会话：生命周期 + 8 态状态机 + 事件流 + 审批 + 静态宿主；任意 agent 后端（kimi acp / SDK agent）归一为被管会话 |
| 大脑 = 被管会话 1 | kimi acp（独立进程，壳内 ACPAgent spawn） | 策略层：观察小脑执行 → 决策（续跑/中止/换分支）→ 复盘迭代 workflow |
| 小脑 = 被管会话 2 | kimi acp（独立进程，壳内 ACPAgent spawn） | 执行层：跑 workflow（screen_* 工具白名单），低功耗语义判断 |
| openhands-client = 消费层 | `src/openhands-client/` | 两级交互公共通道：9 命令 + 状态翻译 + 事件长轮询 + 业务逻辑；对壳 = REST/WS client；对主 agent = 进程内调用 / serve / MCP；对大脑 = brain-control MCP 工具面 |
| 工具服务 | `src/openhands-client/tools/`（MCP stdio server） | screen_* 工具（小脑执行用）；brain-control MCP（大脑控制小脑用）——两个 MCP server，消费层同构、业务工具面不同（spec D8 ⑥） |
| 主 agent | mypi / kimi 会话（进程） | 经消费层与大脑交互：spawn 大脑会话 / 注入任务 / 观察思考 / 超时介入；转达结论给用户 |

### 架构总览（D8 目标）

```mermaid
flowchart LR
    subgraph 主agent[主 agent（mypi 进程）]
        P["用户 + 主 agent<br/>决策 · 转达"]
    end
    subgraph CL[消费层 openhands-client]
        CM["9 命令 + 状态翻译<br/>事件长轮询"]
        MCP["brain-control MCP 工具面<br/>（挂大脑会话 mcpServers）"]
    end
    subgraph 壳[壳 agent-server :8000<br/>统一 agent 抽象层]
        OH1["被管会话 1：大脑<br/>kimi acp"]
        OH2["被管会话 2：小脑<br/>kimi acp"]
    end
    subgraph 工具[工具服务]
        ST["screen_* MCP<br/>（挂小脑会话）"]
    end

    P -->|"进程内调用 / serve / MCP"| CM
    CM -->|REST/WS| 壳
    壳 -->|ACP spawn + 事件流| OH1
    壳 -->|ACP spawn + 事件流| OH2
    OH1 -->|"MCP stdio（brain-control）"| MCP
    MCP -->|"run/abort/指令（经消费层原语）"| 壳
    OH2 -->|"MCP stdio（screen_*）"| ST
```

**两级交互（spec D8 ③）**：
- **主 agent → 大脑**：经消费层（进程内 `client.*` 或 brain-control MCP）——spawn 大脑会话、注入任务、观察大脑思考、介入
- **大脑 → 小脑**：经 brain-control MCP 工具面——run 小脑（注入 workflow）、观察执行、abort + 新 run

## 2. 消费层原语（同构，两级共用）

**9 命令**（`commands.ts`，请求-响应，天然适配 MCP）：

| 命令 | 状态转换 | 语义 |
|------|---------|------|
| `run` | IDLE→RUNNING | 建会话 + 注入 instruction/workflow |
| `resume` | PAUSED/WAITING/STUCK/ERROR→RUNNING | 续跑（带指令） |
| `pause` / `interrupt` | RUNNING→PAUSED | 温和暂停 / 立即打断 |
| `confirm` | WAITING→RUNNING | 审批放行 + 注入指令 |
| `abort` | STUCK/WAITING→IDLE | 放弃重置 |
| `finish` | STUCK/WAITING→FINISHED | 中止收尾（WAITING 拒绝挂起确认） |
| `cleanup` | 任意→IDLE | 清理 |
| `status` | — | 状态快照 |

**事件长轮询**（`serve.ts /api/events` 同逻辑）：`engine.state`（状态转换）/ `engine.upgrade`（WAITING/STUCK）/ `engine.tool_call` / `engine.stage_report`（阶段汇报）/ `engine.output`（结论）。

**消费层原语不做业务判断**（spec D8 ⑥）：不知道也不关心目标是大脑还是小脑——业务语义全在工具面。

**状态归属（2026-08-06 查证修正）**：多 agent 的会话/状态/配置**由壳统一管理**——壳对每个被管会话自动维护 `base_state.json`（`local_conversation.py:834` autosave）+ EventLog 事件存储，`GET /api/conversations/{id}` 返回状态，`POST /api/conversations` 创建时传 `workspace` + `agent_settings`（大脑会话配 brain-control MCP、小脑会话配 screen-tools，各自独立）。**消费层不再硬编码本地状态文件**——MVP 时代的 `engine.state`/`engine.facts.jsonl` 本地镜像（为 CLI 临时进程补的）在 D8 常驻壳后退役，消费层只消费壳的会话 API。

## 3. brain-control MCP 工具面（大脑控制小脑 / 主 agent 控制大脑）

### 3.1 形态

消费层包装成 MCP stdio server，工具面按 `target` 会话分区：

| 工具 | target | 语义 | 载荷 |
|------|--------|------|------|
| `cu_run` | cerebellum（小脑） | 启动小脑 run | workflow + instruction |
| `cu_abort` / `cu_resume` / `cu_pause` / `cu_interrupt` / `cu_confirm` / `cu_finish` / `cu_cleanup` / `cu_status` | cerebellum | 小脑控制 | — |
| `cu_get_events?after=cursor` | cerebellum | 小脑事件长轮询（30s 阻塞，有事件即返/超时兜底） | cursor |
| `brain_spawn` / `brain_observe` / `brain_intervene` | brain（大脑） | 主 agent 管理大脑会话（spawn/观察思考/介入） | instruction |
| `brain_get_events?after=cursor` | brain | 大脑事件长轮询（含 `agent_thought_chunk` 思维链） | cursor |
| `cu_review` | brain（大脑） | **复盘沉淀**：写 goal_doc 的 workflow 修订 / 坑记录 / 审计（业务层工具面，2026-08-06 确认——复盘是工具面职责，消费层原语不管） | 内容 + 目标路径 |

> 工具命名 `cu_` = computer-use 前缀（待 design 评审敲定，避免 `brain_` 与"目标会话"混淆——工具面是 brain 用的，但 target 可以是 brain 或 cerebellum）。

### 3.2 挂载（壳统一管理多会话配置，已验证可行）

**多会话配置由壳统一管理**（2026-08-06 查证：`POST /api/conversations` 每个会话独立传 `workspace` + `agent_settings`，壳对每个会话独立维护状态/事件流）：

```
大脑会话创建（主 agent 经消费层）:
  POST /api/conversations
    workspace: <goal workspace>
    agent_settings: { agent_kind: "acp", acp_command: ["kimi","acp"],
                      mcp_config: { "brain-control": { command:"node", args:[<brain-control 入口>] } } }

小脑会话创建:
  POST /api/conversations
    workspace: <goal workspace>
    agent_settings: { agent_kind: "acp", acp_command: ["kimi","acp"],
                      mcp_config: { "screen-tools": { ... } } }   # 复用 makeScreenToolsMcpConfig
```

壳 conversation_service resolve_agent_profile → acp_agent new_session → `_mcp_config_to_acp_servers`（McpServerStdio 无条件转发）→ 被管会话的 kimi acp 子进程连对应 MCP → turn 里暴露工具。

主 agent 侧：**`.kimi-code/mcp.json`（工作区根，kimi code 原生 MCP 源）** 注册 brain-control（2026-08-06 查证：kimi code 读 `mcp.json` 源 = 用户 home / 项目根 `.mcp.json` / 项目 `.kimi-code/mcp.json`，见 `agent-core-v2/src/workspace/workspaceMcpConfig/config-loader.ts:47-49`；**不是 config.toml `[mcp]`——那是 mypi 引擎自己的配置，kimi 不读，坑 38**）——主 agent 经 `brain_spawn` / `brain_get_events` / `brain_intervene` 管理大脑。

**brain-control MCP 内部构造**（消费层实现）：
- 进程 = 一个 tsx 入口（`src/openhands-client/tools/brain-control.ts` 之类），复用 `createOpenHandsClient` + `OpenHandsTransport`（连壳 REST/WS）
- **不落本地状态文件**——状态从壳 `GET /api/conversations/{id}` 拿（壳统一管理，见 §2 状态归属）
- 事件长轮询复用 serve.ts `/api/events` 同逻辑（client.onEngine 缓冲 → after 游标增量返回）

### 3.4 进程生命周期管理（openhands 交互层功能边界 + service 统一管理）——2026-08-06 新增

> **先决事实（源码取证）**：openhands 交互层（壳 agent-server）的功能边界 = **只管理"会话 + ACP 主进程"**，不管理 MCP server 子进程：
> - 壳管：会话生命周期（create/close/delete）、ACP 主进程（kimi）spawn/terminate/kill（`acp_agent.py:4092` terminate→kill 两级）
> - 壳不管：kimi 自己拉起的 MCP server 子进程（`acp_agent.py:562` 原文 "the ACP subprocess connects to those servers **itself**"）
> - **delete_conversation 第 1564 行注释是铁证**：`# Children are orphaned, not cascaded` —— **子进程孤儿化，不级联清理**
>
> **后果**：`command` 形式（McpServerStdio）的 MCP 由 kimi 拉起，kimi 被杀时**不回收** → 孤儿进程（坑 51 实测：5 个 entry.ts + 6 个 win-ocr.py 残留）。entry.ts 虽有 SIGTERM 处理，但 kimi 被杀不触发；win-ocr.py 靠 stdin EOF，kimi 断连不 EOF。

**设计决策（2026-08-06 拍板）**：MCP server 生命周期**从 kimi 会话 scope 上移到 service（App 级）管理**——对齐 agent-core-v2 `service-design.md` §2 Scope 原则（"当此 scope 销毁时，状态应随之消失吗？须存活 → scope 太短，上移一层"）：

| 项 | stdio（现状，废弃） | **http 长驻（目标）** |
|----|-------------------|---------------------|
| 进程归属 | kimi 拉起（McpServerStdio） | **service 统一管理**（pid 文件 + taskkill /T） |
| 生命周期 | 随 kimi 会话，死则孤儿 | **跨会话复用**（OCR 模型只加载一次，坑 15 教训） |
| 超时关闭 | 无 | **service stop 统一关** |
| kimi 侧形态 | `command` 字段 | **`url` 字段**（kimi acp 支持 `mcpCapabilities: {http:true, sse:true}`，`server.ts:318`；壳 `_mcp_config_to_acp_servers:598-606` 把 url 转发为 HttpMcpServer） |
| 孤儿风险 | 🔴 高（坑 51） | 🟢 无（kimi 只是客户端，不 spawn） |

**service 管理面**（`computer-use.js service start/stop/status`，CLI 管确定性运维）：
- `start`：agent-server + watchdog + **http 长驻 MCP（screen-tools / win-ocr）** 三件套 → pid 文件 `.run/service.pid.json`
- `stop`：按 pid 文件 `taskkill /F /T` 杀整树 + 孤儿兜底枚举（commandline 匹配 `entry.ts|win-ocr|watchdog|agent_server`）
- `status`：pid 存活 + 壳 8000 可达

**边界划分**：
- **openhands 交互层** = 会话 + ACP 主进程（kimi）生命周期
- **mypi service** = 所有长驻进程（agent-server / watchdog / http MCP server）
- **kimi 会话内** = 只引用 http MCP（url），不 spawn 任何子进程

### 3.3 事件观察 = MCP 长轮询

MCP 工具是请求-响应，事件流是持续推送——用**长轮询工具**桥接（serve.ts `/api/events` 已有同逻辑）：

```
大脑：cu_get_events?after=cursor  （阻塞 ≤30s）
       ├─ 有事件 → 立即返回增量事件 + next_cursor
       └─ 超时/看门狗兜底 → 返回空 + next_cursor
大脑：拿到事件 → 判断（STUCK 信号/阶段汇报/结论）→ 决定介入
```

watchdog 判停滞保留（独立进程订阅事件流，信号进事件流给大脑消费）——不靠大脑自觉轮询（坑 44）。

## 4. 大脑闭环（D8 后，与当前差异）

| 环节 | 当前（D8 前） | D8 目标 |
|------|--------------|---------|
| 大脑形态 | kimi 子 agent（主 agent spawn，进程内） | 壳内被管会话（kimi acp） |
| 大脑思维链观测 | brain-closure 日志（自觉落盘，摘要） | 壳 WS `agent_thought_chunk`（原始思维链） |
| 主 agent→大脑 | spawn 子 agent + cron 兜底 | 经消费层建大脑会话 + brain_get_events |
| 大脑→小脑 | Bash 跑 tsx 脚本（run-brain-only.mts） | brain-control MCP 工具（cu_run 等） |
| 大脑观察小脑 | 读壳事件文件 + watchdog 日志 | cu_get_events 长轮询 + watchdog 信号 |
| 大脑介入 | abort + 新 run（脚本） | cu_abort + cu_run（工具） |
| 大脑复盘 | 写 goal_doc（workflow/坑/审计） | **不变，且经 `cu_review` 工具**（业务层工具面：MCP description 写明"复盘沉淀"语义，大脑调它写 goal_doc；复盘是工具面职责，消费层原语不管） |

**保留**：goal_doc 无状态大脑机制（workflow + 坑记录 + 审计按 goal 隔离）；watchdog 判停滞；workflow 版本管理。

**需改（壳侧小改）**：`AgentThoughtChunk` → StreamingDeltaEvent reasoning 透传（当前 acp_agent.py 只累积不实时转发）。

## 5. 状态机（不变，`state-machine.ts` 代码事实）

8 态枚举与转换表**不变**——D8 不改状态机，只改"谁是被管会话"（大脑加入后，状态机对每个被管会话各自实例化）。转换表见归档版 §3（`archive/openhands-shell-2026-08-06-code-fact.md`）。

## 6. 读写模型（不变，代码事实）

五原语映射 + 双轨持久化（engine.state 快照 + engine.facts.jsonl）**不变**——大脑会话和小脑会话各自独立的状态/Fact 文件（按 session 隔离）。详见归档版 §6。

## 7. 事件流（扩展）

| 事件 | 触发 | 载荷 | D8 变化 |
|------|------|------|---------|
| `engine.state` | 状态转换 | {from, to, at} | 大脑/小脑各一套（带 session_id） |
| `engine.upgrade` | WAITING/STUCK | {level, state, reason, stage, context} | 不变 |
| `engine.tool_call` | 工具调用 | {tool_call_id, tool_name, status, raw_input, raw_output} | 大脑的 tool_call 也进来（brain-control 工具调用） |
| `engine.stage_report` | 阶段汇报 | {stage, result, detail, next} | 不变 |
| `engine.output` | 结论 | {status, detail} | 大脑结论（brain report）也经此 |
| **`agent_thought_chunk`（新增透传）** | 思维链增量 | {text} | **D8 新增**：壳侧小改，大脑思考实时流出 |

## 8. 大脑介入决策矩阵（不变）

| 状态 | 决策 | 命令 |
|------|------|------|
| WAITING | 给指令续跑 | resume --instruction |
| WAITING/STUCK | 中止收尾 | finish |
| WAITING/STUCK | 放弃重置 | abort |
| STUCK | 回退换分支 | navigate <event_id> |
| RUNNING | 暂停 | pause / interrupt |
| PAUSED | 恢复 | resume |

## 9. 外部依赖（D8 目标运行时）

| 依赖 | 谁提供 | 说明 |
|------|--------|------|
| 壳 agent-server :8000 | mypi service（disable_timeout） | REST/WS/静态宿主；管理大脑+小脑两会话 |
| kimi acp ×2 | kimi CLI（用户级） | 大脑 + 小脑两个被管会话 |
| brain-control MCP | mypi（消费层包装） | http 长驻（service 管理）；挂大脑会话 mcpServers + 主 agent `.kimi-code/mcp.json` |
| screen-tools MCP（自研） | mypi（http 长驻，service 管理） | 小脑 screen_* 工具面（原 stdio 由 kimi 拉起 → 孤儿，废弃） |
| win-ocr | mypi（http 长驻，service 管理） | OCR 服务（原 stdio 由 kimi 拉起 → 孤儿，废弃） |
| watchdog | mypi（service 管理） | 判停滞 + 大脑活性（独立进程，20s 轮询） |

> **外部依赖 = 静态依赖 + 运行时动态依赖**（2026-08-06 区分）：静态依赖（kimi CLI / openhands-sdk）由主 agent 环境提供；**运行时动态依赖（壳 / MCP server / watchdog）由 mypi `service` 统一管理**——建会话前 `service start`，结束 `service stop`，杜绝孤儿进程（坑 51）。

## 10. 已实现 vs 待办（D8 视角）

**已实现**（D8 前，代码事实，归档版 §10）：11 命令 + 状态机 + 双轨持久化 + serve 通道 + 真实壳 transport + 工具服务 + trace-recorder + 大脑闭环（子 agent 版）。

**D8 待办**：
1. 壳侧小改：AgentThoughtChunk → StreamingDeltaEvent reasoning 透传（外部项目 openhands-sdk）——✅ 已实现
2. brain-control MCP server 实现（消费层 9 命令 + 长轮询包装，`cu_*` 工具）——✅ 已实现（brain-control.ts）
3. 大脑会话创建：主 agent 经 brain_spawn MCP 工具 spawn 大脑（agent_settings.mcp_config 挂 brain-control）——⏳ 主 agent 侧 `.kimi-code/mcp.json` 注册待做（原 plan 误写 config.toml，2026-08-06 修正）
4. SKILL.md 更新：spawn 大脑子 agent → 建大脑会话（prompt 模板/心跳机制改造）——✅ 已实现
5. brain-closure 日志退役（大脑思考经壳 WS）——✅ 已实现
6. 观测面板（brain-dashboard.md）：统一消费壳 API（两会话事件流）——✅ 已实现
7. **进程生命周期管理（§3.4，2026-08-06 新增）**：MCP http 长驻化 + `service start/stop/status`——⏳ 待做（坑 51-54 防复发）
8. **坑 51-54 防复发**：主 agent 监督 = watchdog + CronCreate（禁脚本轮询）；参数单一事实源——⏳ 待做

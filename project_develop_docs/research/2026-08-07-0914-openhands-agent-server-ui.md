# 调研：openhands-sdk 自带前端资产（agent-server UI + 控制面 API）

> 场景: 调研 openhands-sdk 的前端资产，判断能否复用作 mypi 多 agent 统一控制面

> 来源: 本地源码 `D:/learn/agent/openhands-sdk`（openhands-agent-server 包 + scripts/agent_server_ui/）
> 调研日期: 2026-08-07

## 核心发现（一句话）

openhands-sdk **自带一套完整的会话管理前端 + 全套 REST 控制面 API**（含官方 goal 循环接口），mypi 不需要自研控制面——之前自研的 e2e-mcp goal 逻辑在重复官方已实现的能力，应退化为官方 API 的薄封装。

## 1. 资产清单：SDK 里有什么

`openhands-sdk/scripts/agent_server_ui/` 是 agent-server 的官方 UI 目录，agent-server 启动时通过环境变量 `OH_STATIC_FILES_PATH` 把它挂到 `/static` 路径（源码 `api.py:469 _setup_static_files`：该 env 存在即挂载）。

```
scripts/agent_server_ui/
├── run.sh              ← 官方启动脚本（OH_STATIC_FILES_PATH=static + python -m openhands.agent_server）
└── static/
    ├── index.html      ← 官方英文会话管理 UI（侧边栏 Conversations 列表 + New Chat + 删除按钮 + 聊天区）
    ├── app.js          ← 官方前端逻辑（已确认 deleteConversation() 删除会话）
    ├── styles.css      ← 官方样式
    ├── favicon.*       ← 图标
    ├── brain-dashboard.html   ← 【自研】中文观测面板 v2（三列：大脑/小脑/结论事件流）
    ├── control-panel.html    ← 【自研】统一控制面（会话列表 + 关闭/暂停/恢复 + goal 控制 + 行为链观测）
    ├── test-acceptance.html  ← 【自研】验收测试页
    └── archive/              ← 自研旧版归档（brain-dashboard-mvp）
```

> 区分：`index.html/app.js` 是官方资产（OpenHands 品牌 SVG logo，英文）；`brain-dashboard/control-panel/test-acceptance` 是 mypi 之前会话放进去的自研资产（官方仓库没有中文面板）。

## 2. 官方前端（index.html + app.js）：会话管理 UI

官方前端是**英文会话管理界面**，不是多 agent 编排面板，但它已有你要的三件事之一"看 + 关"：

| 能力 | 实现 |
|------|------|
| 列出会话 | 侧边栏 Conversations 列表（`app.js` 调 `GET /api/conversations/search`） |
| 新建会话 | New Chat 按钮（POST /api/conversations） |
| 删除会话 | 删除按钮（`deleteConversation()`，确认后 DELETE /api/conversations/{id}） |
| 聊天区 | 主区展示选中会话消息 |

**定位**：它把 conversation 当"聊天窗口"管，不是把 agent 当"被管对象"管——缺 goal 控制、缺多 agent 状态矩阵、缺行为链观测。所以 mypi 需要自研控制面（control-panel.html），但**复用官方 REST API 做后端**，不重复造轮子。

## 3. 官方控制面 API：全套会话生命周期端点

`openhands-agent-server/openhands/agent_server/conversation_router.py` 提供了完整控制面（`/api/conversations` 前缀）：

| 你要的能力 | 官方端点 | 方法 |
|-----------|---------|------|
| 看到有哪些 agent | `/api/conversations/search` | GET（分页，`status` 过滤，`sort_order` 排序） |
| 单会话详情 | `/api/conversations/{id}` | GET |
| 新建 agent 会话 | `/api/conversations` | POST（agent_settings 传 ACP 配置） |
| 手动关闭 agent | `/api/conversations/{id}` | DELETE |
| 暂停/中断 | `/api/conversations/{id}/pause` / `interrupt` | POST |
| 启动运行 | `/api/conversations/{id}/run` | POST |
| **goal 循环启动** | `/api/conversations/{id}/goal` | POST（body: `{objective, max_iterations}`） |
| **goal 循环停止** | `/api/conversations/{id}/goal/stop` | POST |
| **goal 循环恢复** | `/api/conversations/{id}/goal/resume` | POST |
| 拿最终结论 | `/api/conversations/{id}/agent_final_response` | GET（返回 `{response}` 文本） |
| 分支/回退 | `/api/conversations/{id}/fork` / `navigate` | POST |
| 事件流 | `/api/events` + WS `/sockets/events/{id}` | GET / WS |

**关键发现（goal 接口）**：官方**原生有 goal 循环**——`start_goal_in_conversation`（`conversation_router.py:315`）调 `event_service.start_goal_loop(objective, max_iterations)`，是"在既有会话内追加消息 + 启动 agent run"的后台自治循环，且 start/stop/resume 三态由官方管理。mypi 之前纠结"为什么不能直接做 goal 接口"——官方实现了。

**会话信息字段**（`ConversationInfo`，列表投影用）：`id` / `execution_status`（8 态字符串）/ `title` / `created_at` / `updated_at` / `forked_from_conversation_id`（平行宇宙识别）。

## 4. mypi 自研资产：control-panel.html（统一控制面）

基于官方 API 的薄前端（放 SDK static/ 目录，与官方 UI 同源，无 CORS）：

```
┌─────────────────────────────────────────────┐
│ OpenHands 统一控制面   ● 已连接   N 会话      │
├──────────────┬──────────────────────────────┤
│ 会话列表     │ 行为链观测                    │
│ [状态] id    │ 选中会话 id                   │
│  标题        │ [goal objective 输入]         │
│  更新时间    │ [goal启动][goal停止][goal恢复]│
│ [观测][暂停] │ 事件流（工具调用两行渲染）     │
│ [恢复][关闭] │ 推理思考累积块 + 结论高亮     │
└──────────────┴──────────────────────────────┘
```

- **左栏**：`GET /api/conversations/search` 轮询列表（15s），状态徽章（运行中=绿/暂停=橙/卡住=红/错误=红）+ id + 标题 + 更新时间 + 操作按钮（观测/暂停/恢复/关闭）
- **右栏**：选中会话 WS `/sockets/events/{id}` 实时事件流——复用 brain-dashboard 的渲染逻辑（工具调用固定两行：中文动作 + 英文工具名；推理思考累积块；结论红色高亮）
- **goal 控制条**：objective 输入 → `POST /{id}/goal` 启动官方循环 / `goal/stop` / `goal/resume`

## 5. 与 mypi 的关系：控制面分层

```mermaid
flowchart TD
    U["人（用户）"] -->|"浏览器打开"| CP["control-panel.html<br/>统一控制面（自研薄前端）"]
    MA["主 agent（kimi code）"] -->|"e2e MCP 工具"| E2E["e2e-mcp.ts<br/>监督工具面（官方 API 薄封装）"]
    BR["大脑（壳内被管会话）"] -->|"cu_* 工具"| BC["brain-control MCP<br/>大脑专属工具面"]
    CB["小脑（壳内被管会话）"] -->|"screen_* 工具"| ST["screen-tools MCP<br/>感知执行"]
    CP -->|"GET/POST /api/*"| AS["壳 agent-server :8000<br/>openhands REST + WS"]
    E2E -->|"goal/list/result 薄封装"| AS
    BC -->|"REST/WS"| AS
    ST -->|"REST/WS"| AS
    AS -->|"ACP session/event"| BR
    AS -->|"ACP session/event"| CB
```

**确定性工程 × Agent 混合驱动**：官方 REST 是确定性控制面（不重复造轮子——会话生命周期/goal 三态/结论读取全部官方管理）；Agent 只做动态决策（判停滞/介入时机/复盘沉淀）。mypi 消费层（openhand_service/）补 `goal`/`list`/`result` 三个 CLI 命令 = 官方端点薄封装。

## 6. 结论

| 判断 | 说明 |
|------|------|
| **官方前端资产存在但不够** | index.html 是聊天式会话管理，缺 goal 控制/多 agent 矩阵/行为链观测——mypi 需自研 control-panel.html（薄前端） |
| **官方 REST API 是完整控制面** | 会话生命周期 + goal 三态 + final_response 全有——**不要自研控制面后端** |
| **goal 接口官方原生** | mypi 自研 e2e-mcp 的 goal 注入逻辑重复造轮子，应退化为官方端点薄封装（2026-08-07 已实施：e2e_spawn 改 client.goalStart，方案 B） |
| **前端资产放 SDK static/** | `OH_STATIC_FILES_PATH` 挂载机制（api.py _setup_static_files），与官方 UI 同源无 CORS——自研面板放同目录 |

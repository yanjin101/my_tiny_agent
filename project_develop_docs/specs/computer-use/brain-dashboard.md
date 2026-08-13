# Spec: 大脑观测面板（brain-dashboard）——computer-use 三页面实时观测

> 创建日期: 2026-08-06 03:19
> 场景: 端到端测试时用户需要**实时看到大脑的思考情况**（不只是等结果）——D8 后大脑 = agent-server 内被管会话，思考经agent-server WS `agent_thought_chunk` 流出。用户拍板做三页面布局：kimi 终端 + **大脑观测网页** + VS Code 操作面。本 spec 记录路线决策与功能规格。

## 0. 核心决策

> 决策锚定架构路线，后续改动不得冲突（改动需先推翻决策）。依据讨论：2026-08-06 用户与主 agent 讨论（openhands 前端资产调研后拍板）。**P 编号 = 待评审决策点**（未拍板，呈现备选供用户评审；拍板后转 D 编号并入决策表）。

| # | 决策 | 内容 | 理由（用户） | 落点 |
|---|------|------|-------------|------|
| D1 | **消费后端 API 路线（不消费原始日志）** | 观测页消费**agent-server（agent-server 8000）的 API**：REST（`/api/conversations/*`）+ WS 事件流（`/sockets/events/{id}`）+ agent-server 静态宿主（`OH_STATIC_FILES_PATH`）——**零额外服务**（agent-server = 后端 API + 静态宿主一个进程全包） | 用户拍板"走消费后端 api"（2026-08-06）；openhands 前端资产调研结论：agent-server自带 agent_server_ui 即消费agent-server API 的现成前端模式（`apiBaseUrl = origin + /api` + WS），无"消费日志的观测面板"脚手架；**复用agent-server的 API/静态宿主基础设施** | designs/computer-use/brain-dashboard.md §1/§2 |
| D2 | **观测页归属 = openhands-client 模块 + service manager 静态托管（2026-08-11 拍板，替代 serve 托管——serve 已移除）** | 观测页静态资产**归 openhands-client 模块**（`src/openhands-client/brain-dashboard/`）；由 **service manager 新增静态托管服务（brain-dashboard，端口 8124）** 托管（静态文件 + 同源 REST 端点：`/api/sessions` + `/api/sessions/{id}/events`）；**WS 直连agent-server**（`ws://{SHELL_BASE_URL}/sockets/events/{id}`——浏览器 WebSocket 不受 CORS 限制，agent-server 无 Origin 校验）；agent-server仅作后端数据源 | 用户 2026-08-10："为什么不能整合进本项目依赖呢 本项目高度依赖 openhand-sdk 这种忽略外部资产的问题已经发生过很多次了"——前端静态资产不是 SDK 代码，只是恰好放agent-server目录；收编 = 版本可控 + 随仓库走。**2026-08-11 serve 移除后拍板终态**：内容归 openhands-client（观测页 = agent-server的人眼消费面，与程序消费层同域），进程归 service manager（内容与进程分离，同 screen-tools/screen-mcp 分工）；REST 经托管服务消费层端点（复用 openhands-client 调agent-server），不反代（用户反对"反代"形态：本项目是观测宿主不是agent-server的附庸） | §2 部署 + designs/computer-use/brain-dashboard.md §2 |
| D3 | **大脑思考通道 = agent-server WS `agent_thought_chunk`（2026-08-06 修订：原 P1 A/B 被 D8 消解）** | 原方案（大脑子 agent 不是被管会话，思考需单独通道：A agent-server加 brain-events 端点 / B mypi 服务读日志）**被 D8 取代**——D8 后大脑 = agent-server 内被管会话，思考经 ACP → agent-server WS `agent_thought_chunk` 流出，观测页统一消费agent-server API 即可，**无需 brain-events 端点**。agent-server 侧需小改：AgentThoughtChunk 透传（acp_agent.py 当前只累积不实时转发，见 openhands-shell.md §7） | 用户拍板 D8"大脑走 ACP 解耦"（2026-08-06）——大脑成为被管会话后，思考天然在agent-server 事件流里，读日志方案整体退役 | designs/computer-use/brain-dashboard.md §3 |
| D4 | **三页面布局（B 方案）** | 左半再分：kimi 终端（~640px）+ 观测网页（~640px）；右半 VS Code 操作面（1280px）**不动** | 用户拍板 B："不影响右半操作面 以防影响识别情况"（2026-08-06）——小脑 OCR 感知右半区域，布局不能扰动 | designs §4 |
| D5 | **双面板 + 时间线对齐** | 观测页两个面板：**小脑执行**（WS 事件：状态机/工具调用/阶段汇报/结论 JSON）+ **大脑思考**（agent-server WS `agent_thought_chunk`：观察/判断/决策/沉淀），统一时间线排序；顶部状态区（被管会话状态/当前阶段/最近动作） | 用户："不能都加吗 openhand client应该有这些日志字段"（2026-08-06）——内容都要：实时日志流 + 状态面板；小白可看（阶段/工具/结论大字展示，非开发者原始 dump） | designs §5 |

**决策关系**：D1 是纲（消费agent-server API，复用基础设施）；D2 是 D1 的落地（观测页收编进本项目——2026-08-10 推翻原"agent-server 静态宿主"为 serve 托管，2026-08-11 serve 移除后再拍板**归 openhands-client 模块 + service manager 静态托管**，WS 直连agent-server）；D3 是 D8 消解后的统一（大脑思考经agent-server WS，无额外通道）；D4 是物理布局约束（防干扰小脑感知）；D5 是内容规格（两会话双源合一，小白可读）。

### P1 消解说明（2026-08-06）

原 P1（brain-events 归属 A/B）**已被 spec architecture.md D8 消解**——大脑从 kimi 子 agent 改为agent-server 内被管会话后，思考经agent-server WS `agent_thought_chunk` 直接流出，观测页统一消费agent-server API，不再需要 brain-events 读日志端点。旧 P1 A/B 方案图与差异表见归档 `designs/archive/brain-dashboard-2026-08-06-p1-ab.md`（历史，仅追溯）。

## 1. 需求/目标

**WHY**：端到端闭环中，大脑的思考过程（观察/判断/决策/沉淀）D8 后经agent-server WS 流出（`agent_thought_chunk`）——用户希望**实时可视**（三页面：终端对话 + 大脑思考网页 + 小脑操作面），且**小白可读**（不是开发者向的原始事件 dump）。

**目标**：
1. 大脑思考**实时**出现在网页（agent-server WS `agent_thought_chunk` → 网页滚动刷新）
2. 小脑执行**实时**出现在网页（状态机变化/工具调用/阶段汇报/结论 JSON）
3. 两会话**时间线对齐**（大脑思考与小脑执行按时间交错呈现）
4. 小白友好：阶段（A-E）/状态（running/finished/STUCK）/结论（errHits）大字醒目，非开发者日志
5. 不影响小脑 OCR 感知（布局约束 D4）

## 2. 功能规格

### 2.1 页面结构（brain-dashboard.html）

| 区 | 内容 | 数据源 |
|----|------|--------|
| 顶部状态区 | 被管会话状态（running/finished/STUCK）+ 当前阶段（A-E）+ 最近动作 + 连接指示 | REST 轮询 + WS |
| 左面板：小脑执行 | 事件流：状态机变化（idle→running→...）、工具调用（screen_* 名）、阶段汇报（stage JSON）、结论（errHits/evidence） | WS `/sockets/events/{id}` + REST 历史 |
| 右面板：大脑思考 | agent_thought_chunk 思维链流 + 大脑消息/决策，按类型着色 | WS `/sockets/events/{大脑会话}` |

### 2.2 会话选择

- 页面顶部：会话选择器（托管服务 `/api/sessions` 列活跃会话——D8 后大脑+小脑两会话，默认选最新）
- 选中会话 → WS 连接 + 历史事件加载（托管服务 `/api/sessions/{id}/events`）

### 2.3 大脑思考（agent_thought_chunk）渲染规则

D8 后大脑是agent-server 内会话，思考经agent-server WS `agent_thought_chunk` 实时流出（kimi `thinking.delta` → ACP → agent-server → WS）：
- 渲染：增量文本流按事件分块展示（长思考可折叠）
- 辅助着色：`agent_message_chunk`（大脑决策/结论）与 `tool_call`（brain-control 介入动作）区分类型
- agent-server 侧前置：AgentThoughtChunk 透传（openhands-shell.md §7，D8 待办 1）——**已验证（plan 19，2026-08-10）**：端到端链路通（kimi thinking.delta → ACP agent_thought_chunk → agent-server AgentThoughtChunk → StreamingDeltaEvent.reasoning_content → agent-server WS → 观测页）；消费层补 `thought_chunk` 投影（TransportEvent）

## 3. 边界与外部依赖

| 依赖 | 类型 | 谁提供 | 说明 |
|------|------|--------|------|
| agent-server agent-server（8000） | 动态 | service manager（service start） | 后端 API + WS；D8 后管理大脑+小脑两会话；**不再是观测页宿主**（D2 推翻） |
| brain-dashboard 托管服务（8124） | 动态 | service manager | 观测页静态托管 + 同源 REST 端点（/api/sessions、/api/sessions/{id}/events）——消费层端点，复用 openhands-client 调agent-server，不反代 |
| agent-server WS `agent_thought_chunk` | 外部项目小改（openhands-sdk） | 主 agent 评估后修改 | 观测页 WS 直连agent-server（浏览器 WebSocket 不受 CORS 限制）；无透传时降级（大脑面板只显示消息） |
| 大脑会话 | D8 落地产物 | 消费层 spawn | agent-server 内被管会话（kimi acp） |

**改动边界（openhands-sdk 外部项目）**：仅 AgentThoughtChunk 透传一处小改；不触碰agent-server现有会话/事件逻辑；mypi 侧不 import agent-server代码（只消费 API）。**观测页资产归本项目**（前端静态 HTML/JS，非 SDK 代码——2026-08-10 用户拍板收编，解决"忽略外部资产"反复问题）。

## 4. 验收标准（闭环验证）

1. **观测页归本项目**：`src/openhands-client/brain-dashboard/brain-dashboard.html` 存在；service start 后 `http://127.0.0.1:8124/brain-dashboard.html` 可访问（不再依赖agent-server 静态宿主）
2. **REST 经托管服务**：`GET /api/sessions` 列两会话（**薄转发agent-server REST**——built-in-cli 独立包不 import openhands-client，module-boundaries 红线，plan 28 实现为 `brain-dashboard-server.ts` 直 fetch agent-server `/api/conversations/search`）；`GET /api/sessions/{id}/events` 返回历史事件（同源，无 CORS）
3. **大脑实时**：建大脑会话后，观测页大脑面板 ≤2s 内出现其思考（agent_thought_chunk 透传生效）
4. **小脑实时**：小脑 run 后，观测页小脑面板实时出现状态机变化 + 工具调用 + 阶段汇报
5. **时间线对齐**：大脑/小脑两会话事件按时间交错排序呈现
6. **小白可读**：阶段/状态/结论（errHits 非空）大字醒目；无原始事件 dump 噪音
7. **零干扰**：三页面布局下小脑 OCR 感知（右半）不受影响（e2e 照常跑通）
8. **agent-server改动最小**：AgentThoughtChunk 透传独立、不影响agent-server既有功能（agent-server 启动回归正常）

## 5. 待办/开放问题

- ~~**D8 前置**：大脑 = agent-server 内被管会话 + agent-server AgentThoughtChunk 透传（openhands-shell.md §10 待办 1/3）——观测页依赖这两项落地~~ → **已完成（plan 19，2026-08-10）**：端到端实测agent-server WS 发布 StreamingDeltaEvent——第 2 轮 24 个中 22 个 reasoning_content 非空（大脑思考）+ 2 个 content-only（回复增量，与 🟡-1"content 通道独立存在"互证）；观测页 brain-dashboard.html 消费同一事件渲染大脑思考面板；消费层 parseWsEvent 补 `StreamingDeltaEvent → thought_chunk` 投影 + commands 透传 `engine.agent_thought`（transport-openhands.test 17 绿）。验证证据 `.mypi/temp/verify-thought-result-nonempty.json` + `verify-thought-result.json`（临时，不入库）
- **观测页重定位（2026-08-11 拍板，plan 28 承接）**：观测页随 serve 移除已删除——重建到 `src/openhands-client/brain-dashboard/`（openhands-client 模块资产），service manager 新增 brain-dashboard 静态托管服务（8124）；重建后按 §4 验收跑闭环
- **阶段 badge 提取（plan 28 审查 🟡-8 登记）**：agent-server `ConversationState` 无 stage 字段（stage 是消费层概念，来自 engine.stage_report/escalate 参数）——当前顶部"阶段"大概率常驻"-"；后续从阶段汇报 JSON（agent_message_chunk）regex 提取喂给 setStage
- 多会话并行时大脑/小脑归属：按会话选择器切换（多大脑场景后续扩展）
- **阶段 3 目标（2026-08-10 登记）**：openhands-sdk 最终 **import 为本项目依赖**（infra 类代码收编，不裸 REST/WS 消费 SDK 内部能力）——"外部引用不搬代码"是阶段性决策（先搞好业务层机制），非永久；当前保持外部引用，登记为演进目标

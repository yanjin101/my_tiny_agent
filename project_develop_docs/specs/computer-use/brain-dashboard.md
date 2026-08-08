# Spec: 大脑观测面板（brain-dashboard）——computer-use 三页面实时观测

> 创建日期: 2026-08-06 03:19
> 场景: 端到端测试时用户需要**实时看到大脑的思考情况**（不只是等结果）——D8 后大脑 = 壳内被管会话，思考经壳 WS `agent_thought_chunk` 流出。用户拍板做三页面布局：kimi 终端 + **大脑观测网页** + VS Code 操作面。本 spec 记录路线决策与功能规格。

## 0. 核心决策

> 决策锚定架构路线，后续改动不得冲突（改动需先推翻决策）。依据讨论：2026-08-06 用户与主 agent 讨论（openhands 前端资产调研后拍板）。**P 编号 = 待评审决策点**（未拍板，呈现备选供用户评审；拍板后转 D 编号并入决策表）。

| # | 决策 | 内容 | 理由（用户） | 落点 |
|---|------|------|-------------|------|
| D1 | **消费后端 API 路线（不消费原始日志）** | 观测页消费**壳（agent-server 8000）的 API**：REST（`/api/conversations/*`）+ WS 事件流（`/sockets/events/{id}`）+ 壳静态宿主（`OH_STATIC_FILES_PATH`）——**零额外服务**（壳 = 后端 API + 静态宿主一个进程全包） | 用户拍板"走消费后端 api"（2026-08-06）；openhands 前端资产调研结论：壳自带 agent_server_ui 即消费壳 API 的现成前端模式（`apiBaseUrl = origin + /api` + WS），无"消费日志的观测面板"脚手架；**复用壳的 API/静态宿主基础设施** | designs/computer-use/brain-dashboard.md §1/§2 |
| D2 | **观测页宿主 = 壳静态目录** | 观测页（`brain-dashboard.html/.js`）放壳 `OH_STATIC_FILES_PATH` 静态目录 → 壳自动 serve `/static/brain-dashboard.html`，同源消费壳 API（无 CORS） | 壳 FastAPI 已内置静态 serve（`api.py:469` `_setup_static_files`，`run.sh` 设 `OH_STATIC_FILES_PATH="static"`）；同源 = 零跨域配置；借鉴 agent_server_ui 部署模式（run.sh） | designs §2 部署 |
| D3 | **大脑思考通道 = 壳 WS `agent_thought_chunk`（2026-08-06 修订：原 P1 A/B 被 D8 消解）** | 原方案（大脑子 agent 不是壳会话，思考需单独通道：A 壳加 brain-events 端点 / B mypi 服务读日志）**被 D8 取代**——D8 后大脑 = 壳内被管会话，思考经 ACP → 壳 WS `agent_thought_chunk` 流出，观测页统一消费壳 API 即可，**无需 brain-events 端点**。壳侧需小改：AgentThoughtChunk 透传（acp_agent.py 当前只累积不实时转发，见 openhands-shell.md §7） | 用户拍板 D8"大脑走 ACP 解耦"（2026-08-06）——大脑成为壳会话后，思考天然在壳事件流里，读日志方案整体退役 | designs/computer-use/brain-dashboard.md §3 |
| D4 | **三页面布局（B 方案）** | 左半再分：kimi 终端（~640px）+ 观测网页（~640px）；右半 VS Code 操作面（1280px）**不动** | 用户拍板 B："不影响右半操作面 以防影响识别情况"（2026-08-06）——小脑 OCR 感知右半区域，布局不能扰动 | designs §4 |
| D5 | **双面板 + 时间线对齐** | 观测页两个面板：**小脑执行**（WS 事件：状态机/工具调用/阶段汇报/结论 JSON）+ **大脑思考**（brain-events：观察/判断/决策/沉淀），统一时间线排序；顶部状态区（壳会话状态/当前阶段/最近动作） | 用户："不能都加吗 openhand client应该有这些日志字段"（2026-08-06）——内容都要：实时日志流 + 状态面板；小白可看（阶段/工具/结论大字展示，非开发者原始 dump） | designs §5 |

**决策关系**：D1 是纲（消费壳 API，复用基础设施）；D2 是 D1 的落地（静态宿主）；D3 是 D8 消解后的统一（大脑思考经壳 WS，无额外通道）；D4 是物理布局约束（防干扰小脑感知）；D5 是内容规格（两会话双源合一，小白可读）。

### P1 消解说明（2026-08-06）

原 P1（brain-events 归属 A/B）**已被 spec architecture.md D8 消解**——大脑从 kimi 子 agent 改为壳内被管会话后，思考经壳 WS `agent_thought_chunk` 直接流出，观测页统一消费壳 API，不再需要 brain-events 读日志端点。旧 P1 A/B 方案图与差异表见归档 `designs/archive/brain-dashboard-2026-08-06-p1-ab.md`（历史，仅追溯）。

## 1. 需求/目标

**WHY**：端到端闭环中，大脑的思考过程（观察/判断/决策/沉淀）D8 后经壳 WS 流出（`agent_thought_chunk`）——用户希望**实时可视**（三页面：终端对话 + 大脑思考网页 + 小脑操作面），且**小白可读**（不是开发者向的原始事件 dump）。

**目标**：
1. 大脑思考**实时**出现在网页（壳 WS `agent_thought_chunk` → 网页滚动刷新）
2. 小脑执行**实时**出现在网页（状态机变化/工具调用/阶段汇报/结论 JSON）
3. 两会话**时间线对齐**（大脑思考与小脑执行按时间交错呈现）
4. 小白友好：阶段（A-E）/状态（running/finished/STUCK）/结论（errHits）大字醒目，非开发者日志
5. 不影响小脑 OCR 感知（布局约束 D4）

## 2. 功能规格

### 2.1 页面结构（brain-dashboard.html）

| 区 | 内容 | 数据源 |
|----|------|--------|
| 顶部状态区 | 壳会话状态（running/finished/STUCK）+ 当前阶段（A-E）+ 最近动作 + 连接指示 | REST 轮询 + WS |
| 左面板：小脑执行 | 事件流：状态机变化（idle→running→...）、工具调用（screen_* 名）、阶段汇报（stage JSON）、结论（errHits/evidence） | WS `/sockets/events/{id}` + REST 历史 |
| 右面板：大脑思考 | agent_thought_chunk 思维链流 + 大脑消息/决策，按类型着色 | WS `/sockets/events/{大脑会话}` |

### 2.2 会话选择

- 页面顶部：会话选择器（壳 REST `/conversations/search` 列活跃会话——D8 后大脑+小脑两会话，默认选最新）
- 选中会话 → WS 连接 + 历史事件加载（`/conversations/{id}/events/search`）

### 2.3 大脑思考（agent_thought_chunk）渲染规则

D8 后大脑是壳内会话，思考经壳 WS `agent_thought_chunk` 实时流出（kimi `thinking.delta` → ACP → 壳 → WS）：
- 渲染：增量文本流按事件分块展示（长思考可折叠）
- 辅助着色：`agent_message_chunk`（大脑决策/结论）与 `tool_call`（brain-control 介入动作）区分类型
- 壳侧前置：AgentThoughtChunk 透传（openhands-shell.md §7，D8 待办 1）

## 3. 边界与外部依赖

| 依赖 | 类型 | 谁提供 | 说明 |
|------|------|--------|------|
| 壳 agent-server（8000） | 动态 | 主 agent（disable_timeout） | API + WS + 静态宿主；D8 后管理大脑+小脑两会话 |
| `OH_STATIC_FILES_PATH` | 配置 | 主 agent 启动壳时设置 | 指向含观测页的静态目录 |
| 壳 AgentThoughtChunk 透传 | **外部项目小改（openhands-sdk）** | 主 agent 评估后修改 | 最小化：acp_agent.py 把 accumulated_thoughts 接进 WS reasoning 流；无透传时降级（大脑面板只显示消息） |
| 大脑会话 | D8 落地产物 | 消费层 spawn | 壳内被管会话（kimi acp） |

**改动边界（openhands-sdk 外部项目）**：仅 AgentThoughtChunk 透传一处小改；不触碰壳现有会话/事件逻辑；mypi 侧不 import 壳代码（只消费 API）。

## 4. 验收标准（闭环验证）

1. **大脑实时**：建大脑会话后，观测页大脑面板 ≤2s 内出现其思考（agent_thought_chunk 透传生效）
2. **小脑实时**：小脑 run 后，观测页小脑面板实时出现状态机变化 + 工具调用 + 阶段汇报
3. **时间线对齐**：大脑/小脑两会话事件按时间交错排序呈现
4. **小白可读**：阶段/状态/结论（errHits 非空）大字醒目；无原始事件 dump 噪音
5. **零干扰**：三页面布局下小脑 OCR 感知（右半）不受影响（e2e 照常跑通）
6. **壳改动最小**：AgentThoughtChunk 透传独立、不影响壳既有功能（壳启动回归正常）

## 5. 待办/开放问题

- **D8 前置**：大脑 = 壳内被管会话 + 壳 AgentThoughtChunk 透传（openhands-shell.md §10 待办 1/3）——观测页依赖这两项落地
- 多会话并行时大脑/小脑归属：按会话选择器切换（多大脑场景后续扩展）

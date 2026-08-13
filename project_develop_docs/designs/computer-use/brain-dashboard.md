# Design: 大脑观测面板（brain-dashboard）——三页面实时观测（D8 统一消费agent-server API 版）

> 创建日期: 2026-08-06 04:45
> 场景: spec D8（大脑走 ACP 解耦）落地后，观测面板**统一消费agent-server API**——大脑+小脑都是agent-server的被管会话，两会话的事件流（状态机/工具调用/思维链/消息/结论）全经agent-server WS 流出，**不再需要 brain-events 读日志端点（P1 A/B 之争消解）**。旧版（P1 A/B 备选方案版）已归档 `designs/archive/brain-dashboard-2026-08-06-p1-ab.md`。WHAT/WHY 见 `specs/computer-use/brain-dashboard.md`（不复制）。

## 0. 一句话（trivial）

- **三页面布局**：kimi 终端 + 大脑观测网页 + VS Code 操作面（右半不动，防干扰小脑 OCR）
- **观测页只消费托管服务（同源 REST）+ agent-server WS（直连）**——大脑和小脑的会话事件都从agent-server拿（经 service manager 托管的 brain-dashboard 服务消费层端点），零额外服务
- **大脑思考 = agent-server WS 的 `agent_thought_chunk`**（D8 后大脑是agent-server 内会话，思维链实时流出，不再读 brain-closure 日志）
- **观测页归 openhands-client 模块**（2026-08-11 拍板，serve 移除后终态）：静态资产在 `src/openhands-client/brain-dashboard/`，service manager 静态托管（8124）+ 消费层端点；WS 直连agent-server（浏览器 WebSocket 不受 CORS 限制）

## 1. 架构总览

```mermaid
flowchart LR
    subgraph 左半
        T["kimi 终端<br/>（用户对话面，~640px）"]
        D["大脑观测网页<br/>/brain-dashboard.html（openhands-client 模块）<br/>（~640px）"]
    end
    V["VS Code 操作面<br/>（小脑感知/操作区，1280px）"]

    D -->|"REST /api/sessions（同源）"| P["brain-dashboard 服务 :8124<br/>（service manager 托管：静态 + 消费层端点）"]
    P -->|"薄转发agent-server REST"| S["agent-server agent-server :8000<br/>（后端 API）"]
    D -->|"WS /sockets/events/{id}（直连，跨域）"| S
    S -->|"被管会话 1"| B["大脑（kimi acp）<br/>思考经 agent_thought_chunk"]
    S -->|"被管会话 2"| C["小脑（kimi acp）<br/>执行经 agent_message_chunk"]
    C -->|"screen_* 调用"| V
```

**关键点**：
- **观测页归 openhands-client 模块**（D2 拍板）：静态资产在 `src/openhands-client/brain-dashboard/` + 托管服务同源 REST（/api/sessions、/api/sessions/{id}/events）——本项目是观测宿主，agent-server只是数据源；不反代（本项目不是agent-server的附庸）
- **WS 直连agent-server**：浏览器 WebSocket 不受 CORS 限制 + agent-server 无 Origin 校验（Starlette 默认接受，首消息 auth）——零新依赖（serve 无 WS server）
- **两会话事件统一**：观测页按 session 选会话（大脑会话 / 小脑会话），WS 各自连接，时间线合并展示
- **大脑思考通道 = agent-server WS `agent_thought_chunk`**——D8 后大脑是agent-server 内会话，kimi 的 thinking.delta 经 ACP → agent-server → WS 流出（agent-server 侧需小改：AgentThoughtChunk 透传，见 openhands-shell.md §7）

## 2. 部署（service manager 静态托管，2026-08-11）

```
service start 拉起 brain-dashboard（service manager 服务注册表新增，端口 8124，静态托管 src/openhands-client/brain-dashboard/）
浏览器：http://127.0.0.1:8124/brain-dashboard.html
WS 直连：ws://127.0.0.1:8000/sockets/events/{id}（agent-server地址经 env 注入 SHELL_BASE_URL 或页面配置）
```

- 观测页静态资产在 `src/openhands-client/brain-dashboard/`（随仓库版本化，不依赖agent-server 静态目录）
- 托管服务加 `/api/sessions`（**薄转发agent-server REST** `/api/conversations/search`）+ `/api/sessions/{id}/events`（薄转发agent-server `/api/conversations/{id}/events/search`）+ 静态托管——built-in-cli 独立包**不 import openhands-client**（module-boundaries 红线，plan 28 实现）
- 三页面物理布局（spec D4）：左半拆 终端(~640px) + 观测页(~640px)，右半 VS Code(1280px) 不动

## 3. 观测页数据源（本项目 serve + agent-server WS）

| 数据 | 通道 | 说明 |
|------|------|------|
| 会话列表 | 托管服务 `GET /api/sessions`（同源，8124） | 薄转发agent-server conversationversations/search（brain-dashboard-server.ts 直 fetch，不 import openhands-client）；大脑+小脑两会话，默认选最新 |
| 会话历史 | 托管服务 `GET /api/sessions/{id}/events`（同源，8124） | transport 映射agent-server eventsnts/search；初始加载 |
| 小脑实时事件 | WS `/sockets/events/{id}`（小脑会话，直连agent-server） | state_update / tool_call / agent_message_chunk / observation |
| 大脑实时事件 | WS `/sockets/events/{id}`（大脑会话，直连agent-server） | **agent_thought_chunk**（思考）/ agent_message_chunk / tool_call（brain-control） |

**无 brain-events 端点**——D8 前的大脑思考走日志需单独端点（P1 A/B），D8 后大脑是被管会话，思考经agent-server WS 直接流出。

## 4. 页面结构（brain-dashboard.html）

### 4.1 布局

```mermaid
flowchart TD
    H["顶部状态区<br/>两会话状态（大脑/小脑）+ 当前阶段 + 连接指示"]
    H --> L1["左面板：小脑执行<br/>状态机·工具调用·阶段汇报·结论 JSON"]
    H --> L2["右面板：大脑思考<br/>agent_thought_chunk 流（思维链）+ 消息 + 结论"]
```

### 4.2 前端数据流

```mermaid
sequenceDiagram
    participant P as 观测页 JS
    participant R as agent-server REST
    participant W as agent-server WS（两会话）
    participant S as agent-server agent-server

    P->>R: /conversations/search（两会话列表，默认最新）
    R-->>P: 会话 id 列表（大脑 + 小脑）
    P->>W: WS /sockets/events/{大脑id}
    P->>W: WS /sockets/events/{小脑id}
    P->>R: /conversations/{id}/events/search（历史加载，两会话）
    W-->>P: 大脑实时事件（agent_thought_chunk / 消息 / brain-control 工具）
    W-->>P: 小脑实时事件（state_update / tool_call / 阶段汇报 / 结论）
    P->>P: 两会话事件按时间戳合并 → 统一时间线渲染
```

### 4.3 事件 → 面板映射

| WS 事件（kind） | 面板 | 着色 |
|----------------|------|------|
| `state_update`（小脑会话） | 左：状态机变化（idle→running→STUCK...） | 状态色 |
| `tool_call`（小脑会话，screen_*） | 左：屏幕操作 | 工具色 |
| `agent_message_chunk`（小脑会话） | 左：阶段汇报 JSON / 结论 | 阶段色 |
| `agent_thought_chunk`（大脑会话） | 右：思考流 | 紫（思考） |
| `agent_message_chunk`（大脑会话） | 右：大脑决策/结论 | 绿（决策） |
| `tool_call`（大脑会话，brain-control） | 右：大脑介入动作 | 橙（介入） |

## 5. 时间线对齐

- 两面板独立滚动（左小脑 / 右大脑），顶部共享两会话状态
- 每行带 `HH:MM:SS` 时间戳——用户肉眼对齐"大脑思考 → 小脑执行"的因果关系
- v1 不做跨面板合并时间线，双列呈现即可（spec §5 待办登记多会话扩展）

## 6. 外部依赖与边界

| 依赖 | 谁提供 | 改动 |
|------|--------|------|
| agent-server agent-server :8000 | service 拉起（外部 SDK） | **agent-server 侧小改**：AgentThoughtChunk → WS reasoning 透传（openhands-shell.md §7，D8 前置） |
| brain-dashboard 托管服务 :8124 | service manager | 观测页静态托管 + /api/sessions + /api/sessions/{id}/events（消费层端点，薄转发agent-server REST，不 import openhands-client） |
| 观测页静态文件 | **openhands-client 模块**（src/openhands-client/brain-dashboard/brain-dashboard.html） | 归 openhands-client（2026-08-11 拍板，serve 移除后终态）；WS 地址经 env SHELL_BASE_URL 注入 |
| 两会话事件流 | agent-server 原生 WS（直连） | 无（大脑会话 = D8 落地产物） |

**不引入**：无新 npm 依赖（纯静态 HTML/JS/CSS + node:http）；不 import agent-server代码（只消费 API）；无 brain-events 端点（D8 消解）；**无 WS server**（观测页 WS 直连agent-server——浏览器 WebSocket 不受 CORS 限制）。

## 7. 风险与对策

| 风险 | 对策 |
|------|------|
| agent-server 侧小改（AgentThoughtChunk 透传）影响agent-server稳定性 | 独立小改 + agent-server 启动回归验证；无透传时降级（大脑面板只显示消息，不显示思考） |
| 两会话 WS 连接开销 | 页面按需连接（默认只连最新会话，切换再连） |
| 大脑思考不是小白可读 | 类型着色 + 内容截断（长思考折叠），阶段/结论大字 |
| 三页面 640px 网页偏窄 | 面板可折叠（小脑/大脑切换），紧凑样式 |

## 8. 已实现 vs 待办

**已实现**（2026-08-06 重写 v2，plan `plans/brain-dashboard-v2.md`——**原版在agent-server 静态目录，2026-08-10 收编进本项目**）：
1. D8 落地（大脑 = agent-server 内会话）→ 两会话事件流可用 ✅
2. agent-server 侧 AgentThoughtChunk 透传（event_service.py thought_callbacks）✅ 接线存在
3. 观测页实现（brain-dashboard.html v2）✅ 坑 62-1~62-4 修复 + design §4.3 映射
4. 三页面布局（工作区 1392）✅
5. 闭环验证：小脑实时渲染 ✅（状态/工具/时间戳流）；大脑思维链 ✅（**坑 63 已解决，plan 19 端到端验证：agent-server WS StreamingDeltaEvent 24 个/22 个 reasoning_content 非空，观测页 brain-dashboard.html:275 消费渲染**；caveat：thinking 未开启或模型加密思考时 reasoning_content 可能为空 → 面板降级不显示，链路本身通）

**重定位待办（2026-08-11 拍板，serve 移除后——观测页随 serve 删除已移除，plan 28 承接）**：
- 观测页重建到 `src/openhands-client/brain-dashboard/brain-dashboard.html`（openhands-client 模块资产；参考已归档 serve 版本 + plan 19 验证链路）
- service manager 新增 brain-dashboard 静态托管服务（8124）：静态文件 + /api/sessions（client.list()）+ /api/sessions/{id}/events（transport 映射agent-server eventsnts/search）
- 观测页 REST 走托管服务同源；WS 直连agent-server（SHELL_BASE_URL env 注入）
- 坑 63：大脑思维链 reasoning_content 空——**已解决（plan 19，2026-08-10）**：端到端实测 kimi acp 发 thinking.delta（config `[thinking] enabled=true` 生效），agent-server WS StreamingDeltaEvent.reasoning_content 非空；caveat 见 §8 已实现 5

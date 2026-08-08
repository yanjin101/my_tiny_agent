# Design: 大脑观测面板（brain-dashboard）——三页面实时观测（D8 统一消费壳 API 版）

> 创建日期: 2026-08-06 04:45
> 场景: spec D8（大脑走 ACP 解耦）落地后，观测面板**统一消费壳 API**——大脑+小脑都是壳的被管会话，两会话的事件流（状态机/工具调用/思维链/消息/结论）全经壳 WS 流出，**不再需要 brain-events 读日志端点（P1 A/B 之争消解）**。旧版（P1 A/B 备选方案版）已归档 `designs/archive/brain-dashboard-2026-08-06-p1-ab.md`。WHAT/WHY 见 `specs/computer-use/brain-dashboard.md`（不复制）。

## 0. 一句话（trivial）

- **三页面布局**：kimi 终端 + 大脑观测网页 + VS Code 操作面（右半不动，防干扰小脑 OCR）
- **观测页只消费壳 API**（REST + WS）——大脑和小脑的会话事件都从壳拿，零额外服务、零跨域
- **大脑思考 = 壳 WS 的 `agent_thought_chunk`**（D8 后大脑是壳内会话，思维链实时流出，不再读 brain-closure 日志）
- **观测页放壳静态目录**（`OH_STATIC_FILES_PATH`）——同源，无 CORS

## 1. 架构总览

```mermaid
flowchart LR
    subgraph 左半
        T["kimi 终端<br/>（用户对话面，~640px）"]
        D["大脑观测网页<br/>/static/brain-dashboard.html<br/>（~640px）"]
    end
    V["VS Code 操作面<br/>（小脑感知/操作区，1280px）"]

    D -->|"REST /api/conversations/*"| S["壳 agent-server :8000<br/>（OpenHands 静态宿主 + API + WS）"]
    D -->|"WS /sockets/events/{id}（两会话）"| S
    S -->|"OH_STATIC_FILES_PATH<br/>serve 观测页"| D
    S -->|"被管会话 1"| B["大脑（kimi acp）<br/>思考经 agent_thought_chunk"]
    S -->|"被管会话 2"| C["小脑（kimi acp）<br/>执行经 agent_message_chunk"]
    C -->|"screen_* 调用"| V
```

**关键点**：
- 观测页与壳**同源**（壳 serve 静态 + 壳 API/WS，无 CORS、无额外服务）
- **两会话事件统一**：观测页按 session 选会话（大脑会话 / 小脑会话），WS 各自连接，时间线合并展示
- **大脑思考通道 = 壳 WS `agent_thought_chunk`**——D8 后大脑是壳内会话，kimi 的 thinking.delta 经 ACP → 壳 → WS 流出（壳侧需小改：AgentThoughtChunk 透传，见 openhands-shell.md §7）

## 2. 部署（壳静态宿主）

```
启动壳时：OH_STATIC_FILES_PATH=<目录含 brain-dashboard.html> python -m openhands.agent_server
浏览器：http://127.0.0.1:8000/static/brain-dashboard.html
```

- 复用壳 `api.py:469` `_setup_static_files`（`OH_STATIC_FILES_PATH` 存在即挂 `/static`）
- 观测页放静态目录，与 agent_server_ui 的 static/ 共存（或独立目录）
- 三页面物理布局（spec D4）：左半拆 终端(~640px) + 观测页(~640px)，右半 VS Code(1280px) 不动

## 3. 观测页数据源（全部壳 API）

| 数据 | 壳 API | 说明 |
|------|--------|------|
| 会话列表 | REST `GET /api/conversations/search` | 大脑+小脑两会话，默认选最新 |
| 会话历史 | REST `GET /api/conversations/{id}/events/search` | 初始加载 |
| 小脑实时事件 | WS `/sockets/events/{id}`（小脑会话） | state_update / tool_call / agent_message_chunk / observation |
| 大脑实时事件 | WS `/sockets/events/{id}`（大脑会话） | **agent_thought_chunk**（思考）/ agent_message_chunk / tool_call（brain-control） |

**无 brain-events 端点**——D8 前的大脑思考走日志需单独端点（P1 A/B），D8 后大脑是壳会话，思考经壳 WS 直接流出。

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
    participant R as 壳 REST
    participant W as 壳 WS（两会话）
    participant S as 壳 agent-server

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
| 壳 agent-server :8000 | 主 agent（disable_timeout） | **壳侧小改**：AgentThoughtChunk → WS reasoning 透传（openhands-shell.md §7，D8 前置） |
| `OH_STATIC_FILES_PATH` | 主 agent 启动壳时设置 | 指向含观测页的静态目录 |
| 观测页静态文件 | mypi 提供（放壳静态目录） | 新建 brain-dashboard.html/.js/.css |
| 两会话事件流 | 壳原生 WS | 无（大脑会话 = D8 落地产物） |

**不引入**：无新 npm 依赖（纯静态 HTML/JS/CSS）；不 import 壳代码（只消费 API）；无 brain-events 端点（D8 消解）。

## 7. 风险与对策

| 风险 | 对策 |
|------|------|
| 壳侧小改（AgentThoughtChunk 透传）影响壳稳定性 | 独立小改 + 壳启动回归验证；无透传时降级（大脑面板只显示消息，不显示思考） |
| 两会话 WS 连接开销 | 页面按需连接（默认只连最新会话，切换再连） |
| 大脑思考不是小白可读 | 类型着色 + 内容截断（长思考折叠），阶段/结论大字 |
| 三页面 640px 网页偏窄 | 面板可折叠（小脑/大脑切换），紧凑样式 |

## 8. 已实现 vs 待办

**已实现**（2026-08-06 重写 v2，plan `plans/brain-dashboard-v2.md`）：
1. D8 落地（大脑 = 壳内会话）→ 两会话事件流可用 ✅
2. 壳侧 AgentThoughtChunk 透传（event_service.py thought_callbacks）✅ 接线存在
3. 观测页实现（brain-dashboard.html v2）✅ 坑 62-1~62-4 修复 + design §4.3 映射
4. 部署（OH_STATIC_FILES_PATH）+ 三页面布局（工作区 1392）✅
5. 闭环验证：小脑实时渲染 ✅（状态/工具/时间戳流）；大脑思维链 ⚠️（坑 63：reasoning_content 空，壳/kimi 适配层，非前端 bug）

**待办**：
- 坑 63：大脑思维链 reasoning_content 空——验证 kimi acp 对 reasoning 模型是否发 thinking.delta，或换 kimi 原生 reasoning 模型

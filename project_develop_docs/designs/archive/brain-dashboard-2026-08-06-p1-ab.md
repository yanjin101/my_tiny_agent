# Design: 大脑观测面板（brain-dashboard）——三页面实时观测

> 创建日期: 2026-08-06 03:19
> 场景: 按 spec `specs/computer-use/brain-dashboard.md` 落地——三页面布局（kimi 终端 + 大脑观测网页 + VS Code），消费壳 API（REST/WS/静态宿主），大脑思考经壳 `GET /api/brain-events` 端点读过滤日志。

## 1. 架构总览

```mermaid
flowchart LR
    subgraph 左半
        T["kimi 终端<br/>（用户对话面，~640px）"]
        D["大脑观测网页<br/>/static/brain-dashboard.html<br/>（~640px）"]
    end
    V["VS Code 操作面<br/>（小脑感知/操作区，1280px）"]

    D -->|"REST /api/conversations/*"| S["壳 agent-server :8000<br/>（OpenHands 静态宿主 + API + WS）"]
    D -->|"WS /sockets/events/{id}"| S
    D -->|"GET /api/brain-events?after=cursor（轮询 1-2s）"| S

    S -->|"OH_STATIC_FILES_PATH<br/>serve 观测页"| D
    S -->|"ACP spawn + 事件流"| B["小脑<br/>（kimi agent runtime）"]
    S -.->|"读过滤 brain-closure"| L["brain-closure-*.log<br/>（goal_runtime/logs/）"]
    L <-.->|"大脑子 agent 落盘"| A["大脑子 agent<br/>（kimi 子 agent，非壳会话）"]
    B -->|"screen_* 调用"| V
```

**关键点**：观测页与壳**同源**（壳 serve 静态 + 壳 API/WS，无 CORS）；大脑思考（brain-closure）非壳事件流（大脑是 kimi 子 agent），经壳新增端点读过滤日志；壳 = 一个进程全包（API + WS + 静态宿主）。

## 2. 部署（壳静态宿主）

```
启动壳时：OH_STATIC_FILES_PATH=<目录含 brain-dashboard.html> python -m openhands.agent_server
浏览器：http://127.0.0.1:8000/static/brain-dashboard.html
```

- 复用壳 `api.py:469` `_setup_static_files`（`OH_STATIC_FILES_PATH` 存在即挂 `/static`）
- 观测页放静态目录，与 agent_server_ui 的 static/ 共存（或独立目录）
- 三页面物理布局（spec D4）：

```mermaid
flowchart LR
    subgraph 屏幕 2560x1440
        subgraph 左半 1280
            T["终端 ~640px"]
            D["观测网页 ~640px"]
        end
        V["VS Code 1280px<br/>（不动，防干扰小脑 OCR）"]
    end
```

## 3. 壳改动：`GET /api/brain-events`（外部项目最小化）

```mermaid
sequenceDiagram
    participant P as 观测页（轮询 1-2s）
    participant S as 壳 agent-server
    participant L as brain-closure-*.log

    P->>S: GET /api/brain-events?after=<行号>
    S->>L: 读最新 brain-closure-*.log（OH_BRAIN_LOG_DIR）
    L-->>S: 原始行
    S->>S: 过滤解析 [HH:MM:SS] [类型] 内容 → {ts,type,content}
    S-->>P: {"events":[{...}], "next_after": <行号>, "file": "brain-closure-<ts>.log"}
```

**端点规格**：
- 路由：`GET /api/brain-events`（`brain_events.py`，独立模块，不触碰壳现有会话/事件逻辑）
- 配置：`OH_BRAIN_LOG_DIR` 环境变量（默认空 = 端点禁用，404）——指向 mypi `goal_runtime/logs/`
- 行为：找最新 `brain-closure-*.log` → 从 `after`（行号游标）起返回新行 → 过滤解析
- 过滤：行 `[HH:MM:SS] [类型] 内容` → `{ts: "HH:MM:SS", type: 已就绪|进度|观察|动作|沉淀|收尾|其他, content}`；跳过空行/纯噪声
- 安全：只读 `OH_BRAIN_LOG_DIR` 下 `brain-closure-*.log` 模式文件（不泛化通用路径/文件读取）
- 返回：`{"file": <当前文件名>, "events": [...], "next_after": <行号>}`

## 4. 观测页（brain-dashboard.html + brain-dashboard.js）

### 4.1 页面结构

```mermaid
flowchart TD
    H["顶部状态区<br/>壳会话状态 / 当前阶段 A-E / 最近动作 / 连接指示"]
    H --> L1["左面板：小脑执行<br/>状态机·工具调用·阶段汇报·结论 JSON"]
    H --> L2["右面板：大脑思考<br/>[已就绪][进度][观察][动作][沉淀] 按类型着色"]
```

### 4.2 前端数据流

```mermaid
sequenceDiagram
    participant P as 观测页 JS
    participant R as 壳 REST
    participant W as 壳 WS
    participant B as brain-events 端点

    P->>R: /conversations/search（会话列表，默认最新）
    R-->>P: 会话 id 列表
    P->>W: WS /sockets/events/{id}
    P->>R: /conversations/{id}/events/search（历史加载）
    W-->>P: 实时事件（state_update/agent_message_chunk/observation/tool_call）
    loop 轮询 1-2s
        P->>B: /api/brain-events?after=cursor
        B-->>P: 大脑增量事件
    end
    P->>P: 双源合并 → 统一时间线渲染（两面板 + 时间戳）
```

### 4.3 小脑事件 → 面板映射（复用 openhands-client 事件解析语义）

| WS 事件（kind） | 面板显示 | 着色 |
|----------------|---------|------|
| `state_update` | 状态机变化（idle→running→finished/STUCK） | 状态色（running 绿/finished 蓝/STUCK 红） |
| `agent_message_chunk` | 阶段汇报 JSON / 思考文本 | 常规 |
| `observation` | 结论（errHits/evidence 高亮） | 命中 errHits 红/绿 |
| `tool_call`（ACPToolCallEvent） | screen_* 工具名 + 关键参数摘要 | 工具色 |

> 事件解析复用 `src/openhands-client/transport-openhands.ts` 的事件 kind 语义（ACPToolCallEvent/AgentMessageChunk/StateUpdate/RequestPermission），前端独立实现解析（壳 WS 原始事件 → 面板行），不依赖 mypi 代码（观测页是静态独立前端）。

### 4.4 大脑思考面板（brain-events）渲染

| type | 显示 | 着色 |
|------|------|------|
| 已就绪 | 观察计划摘要 | 紫 |
| 进度 | 前置知识收集/子步进度 | 灰 |
| 观察 | 小脑执行观察结论 | 蓝 |
| 动作 | 启动 run/修复/介入 | 橙 |
| 沉淀 | 坑记录/workflow 修订/审计 | 绿 |
| 收尾 | brain report/验收结论 | 绿高亮 |

## 5. 时间线对齐

- 两面板独立滚动（左小脑 / 右大脑），顶部共享会话状态
- 每行带 `HH:MM:SS` 时间戳——用户可肉眼对齐"大脑观察 → 小脑执行"的因果关系
- （v1 不做跨面板合并时间线，双列呈现即可；spec §5 待办登记多会话扩展）

## 6. 外部依赖与边界

| 依赖 | 谁提供 | 改动 |
|------|--------|------|
| 壳 agent-server :8000 | 主 agent（disable_timeout） | 无（仅配置 OH_STATIC_FILES_PATH） |
| 壳 `/api/brain-events` | **openhands-sdk 外部项目** | 新增 `brain_events.py` 独立模块（最小化，见 §3） |
| 观测页静态文件 | mypi 提供（放壳静态目录） | 新建 brain-dashboard.html/.js/.css |
| brain-closure 日志 | 大脑子 agent | 无（已有落盘） |

**不引入**：无新 npm 依赖（纯静态 HTML/JS/CSS）；不 import 壳代码（只消费 API）；不改 openhands-client 核心（事件解析语义复用，但前端独立实现）。

## 7. 风险与对策

| 风险 | 对策 |
|------|------|
| 改外部项目（壳加端点）影响壳稳定性 | 独立模块 + 配置开关（无 OH_BRAIN_LOG_DIR 则 404）+ 壳启动回归验证（spec §4.6） |
| 轮询 1-2s 开销 | 增量游标（after）+ 文件尾部读取（大文件不重读全量） |
| 大脑思考不是小白可读 | 类型着色 + 内容截断（长思考折叠），阶段/结论大字 |
| 三页面 640px 网页偏窄 | 面板可折叠（小脑/大脑切换），紧凑样式 |

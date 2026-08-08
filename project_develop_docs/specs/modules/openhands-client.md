# Spec: openhands-client（mypi 侧消费 OpenHands 接口的消费层）

> 创建日期: 2026-08-04 07:30
> 场景: computer-use 新架构（壳 = OpenHands + 小脑 = kimi acp）落地——mypi 侧需要一层"消费 OpenHands 接口"的模块。架构决策（层模型/状态机/升级机制/两阶段路线）见 `specs/computer-use/architecture.md`（本文为其模块落点，不复制其正文）。

## 模块定位

**openhands-client = 消费 OpenHands 接口的层**（对齐 OpenHands 术语：RemoteConversation / consumer / client）——封装 OpenHands 接口（SDK/openhands-acp-agent-server）+ ACP 事件解析层（解析壳转发的 ACP 事件，不发起 ACP 调用）+ 业务逻辑（workflow 注入 / 事件消费 / 大脑通道 / 审批决策）。

- **不是 LLM agent**（程序模块）
- **不是壳**（壳 = OpenHands，管理被管会话）
- **不是小脑**（小脑 = kimi agent runtime，被管 agent）

## 范围

**范围内**（MVP 骨架，2026-08-04 落地）：
- 读写模型（五原语 + 双轨持久化 + 相位机）——design §5.4
- 8 态状态机 + 控制面命令（run/resume/pause/interrupt/confirm/abort/finish/cleanup/status）
- 事件流（engine.* 事件 + Signal）+ 审批决策器
- Transport 接口（可插拔后端，InMemory 骨架实现）
- screen 工具服务（`tools/`，2026-08-04 落地）——小脑唯一 MCP 面 + nuphus 内部封装

**范围外**（受开放问题阻塞，后续阶段）：
- 真实 openhands-acp-agent-server 集成（REST/WS，Windows 依赖 litellm 无 wheel 阻塞，design §3.5.5 L4 生产任务）
- 真实 kimi ACP 连接（`@agentclientprotocol/sdk`，configOptions/permission 策略未验证——kimi acp 冒烟已过，见 `scripts/smoke-kimi-acp.mjs`）

## 术语对齐

壳 = OpenHands；小脑 = kimi agent runtime；ACP = 壳 ↔ 小脑交互协议；openhands-client = 本模块。术语表见 `project_develop_docs/specs/project/terminology.md` computer-use 组。

## screen 工具服务（tools/，2026-08-04）

**定位**：小脑唯一 MCP 面（MCP stdio server），nuphus 内部封装——**不走两次 MCP**（MVP 是小脑 → engine MCP → nuphus MCP 两层；本服务只暴露一层 screen_*，nuphus 的 desktop_* 调用封装在 `NuphusBridge` 内部）。来源：engine.ts 冻结参考提取（design §10 清单）。

**关键设计**：

| 项 | 内容 |
|----|------|
| 工具面 | 12 个 `screen_*` 工具（`types.ts` SCREEN_TOOLS，tools/list 断言无 desktop_* 外露） |
| nuphus 桥 | `nuphus.ts` NuphusBridge——spawn nuphus-mcp.exe（Rust 无 Node API 的硬约束）+ McpClient 调用；`NUPHUS_BIN` 环境变量覆盖路径，避免硬编码 |
| 确定性信号 | `digest.ts` 指纹跟踪（content_changed / no_progress≥3 / region 50px 网格归一化 / Map 上限 64）+ `throttle.ts` 鼠标节流（MOUSE_MIN_INTERVAL_MS=120，坑 21）+ `layout.ts` window-title（复用 built-in-cli/window-facts CLI）+ win32-place 布局原语 |
| 超时预算 | 每个工具调用 5s（`server.ts` withTimeout，对齐一步 ≤5s 验收标准） |
| 协议 | MCP over stdio（JSON-RPC 2.0，每行一个 JSON；stdout 只走协议，日志走 stderr），对齐 engine MCP server 模式 |

**传递方式**（design D-T-3）：openhands-client 起本服务（MCP stdio server）随会话启停，经壳 `session/new` 的 `mcpServers` 转发给小脑（kimi）。

## 大脑介入通道（serve HTTP，2026-08-04）

**定位**：design §4 控制面 API 形态之一（serve HTTP 常驻）+ §8.5 介入时序的通道——主 agent（大脑）经 HTTP 与 computer-use 会话异步解耦（`src/openhands-client/serve.ts`）。

| 端点 | 语义 |
|------|------|
| `GET /api/status` | 快照（无副作用） |
| `GET /api/events?after=<seq>&timeout=<ms>` | 事件长轮询（进程内缓冲，engine.* 事件增量；serve 常驻场景主 agent 命令也走 serve → 事件同进程） |
| `POST /api/command {name, args}` | design §8.4 决策矩阵命令（run/resume/pause/interrupt/abort/confirm/finish/cleanup/status） |

- 与 CLI 壳共享状态目录（engine.state / engine.facts.jsonl）——serve 常驻，CLI 临时，可共存
- 主 agent 决策逻辑（8.4 矩阵）是 LLM 行为，靠 workflow/skill 引导，不写死代码

## 主 agent 内置工具（computer_use，2026-08-04）

`src/tools/builtins/computer-use/computer-use.ts`——主 agent（大脑）经内置工具消费大脑介入通道（serve HTTP）：

- actions：run/status/resume/pause/abort/confirm/finish/cleanup/events（对齐 design §8.4 决策矩阵）
- `events` 长轮询取事件（`after` 游标）——主 agent 检测 `engine.upgrade`（escalate→WAITING）后按矩阵决策
- 前置：serve 已起（`OPENHANDS_SERVE_URL`，默认 `127.0.0.1:17892`）
- 工具描述：`src/tools/docs/computer-use.md`

## 关联

- 架构 spec：`specs/computer-use/architecture.md`（D1-D5 + §3 状态机）
- 模块 design：`designs/openhands-client.md`（HOW）+ `designs/computer-use/openhands-shell.md`（壳集成总览）
- 实施 plan：`plans/computer-use-openhands-client-core.md` + `plans/computer-use-screen-tools.md` + `plans/computer-use-cli-shell.md` + `plans/computer-use-brain-channel.md`

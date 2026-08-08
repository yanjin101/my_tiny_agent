# Plan: 大脑走 ACP 解耦（computer-use-brain-acp）

> 创建日期: 2026-08-06 05:10
> 场景: 按 spec `specs/computer-use/architecture.md` D8 + design `designs/computer-use/openhands-shell.md`（D8 目标架构版）实施——大脑从"主 agent spawn 的 kimi 子 agent"改为**壳内第二个被管 ACP 会话**，消费层成为两级交互（主 agent↔大脑、大脑↔小脑）的公共通道。本 plan 覆盖 design §10 的 D8 待办 1-6。

## 阶段 0：前置确认（主 agent）

- [ ] 确认壳（openhands-sdk）可改动边界：AgentThoughtChunk → StreamingDeltaEvent reasoning 透传（已查证：`StreamingDeltaEvent` 带 `reasoning_content` 字段，event_service.py:1017；acp_agent.py `accumulated_thoughts` 当前只累积不实时转发——小改）
- [ ] 确认 kimi acp 大脑会话能力：`kimi acp` 可被壳 spawn 多个实例（大脑/小脑各一，`POST /conversations` 独立 agent_settings）
- [ ] 确认消费层 `createOpenHandsClient` 可复用：brain-control MCP 进程内部构造 = client + OpenHandsTransport（不落本地状态文件，状态从壳 `GET /conversations/{id}` 拿）

## 阶段 1：壳侧 AgentThoughtChunk 透传（openhands-sdk 外部项目，最小化）

**文件**（`D:/learn/agent/openhands-sdk/openhands-sdk/openhands/sdk/agent/acp_agent.py`）：
- [ ] 定位 `session_update` 里 `AgentThoughtChunk` 分支（当前只 `accumulated_thoughts.append`）
- [ ] 在累积同时，把增量文本接到 `on_token` 的 reasoning 通道（复用现有 `_publish_stream_delta(reasoning_content=...)` 机制——event_service.py:1001 已支持）
- [ ] 不触碰 AgentMessageChunk 现有行为（消息仍走 content 通道）
- [ ] 壳启动回归验证：壳正常启动，小脑事件流无回归

**验证**：小脑 run 时 WS 收到 `StreamingDeltaEvent` 且 `reasoning_content` 非空（对比改造前后）。

## 阶段 2：brain-control MCP server（消费层 9 命令 + 长轮询包装）

**文件**（`src/openhands-client/tools/`，参考 `entry.ts` 的 MCP stdio 模式）：
- [ ] 新建 `brain-control.ts`：MCP stdio 入口（复用 `src/openhands-client/tools/mcp-client.ts` / `server.ts` 手写 MCP 最小子集）
- [ ] 内部构造：`createOpenHandsClient` + `OpenHandsTransport`（连壳 REST/WS），**不落本地状态**（§2 状态归属）
- [ ] 工具面（按 target 会话分区，design §3.1）：
  - [ ] `cu_run`（cerebellum：run 小脑，注入 workflow+instruction）
  - [ ] `cu_abort` / `cu_resume` / `cu_pause` / `cu_interrupt` / `cu_confirm` / `cu_finish` / `cu_cleanup` / `cu_status`（cerebellum）
  - [ ] `cu_get_events?after=cursor`（cerebellum：事件长轮询 30s 阻塞，复用 serve.ts `/api/events` 同逻辑）
  - [ ] `brain_spawn` / `brain_observe` / `brain_intervene`（brain：主 agent 管理大脑会话）
  - [ ] `brain_get_events?after=cursor`（brain：大脑事件长轮询，含 agent_thought_chunk）
  - [ ] `cu_review`（brain：复盘沉淀，写 goal_doc workflow/坑/审计——业务层工具面）
- [ ] 命令分发复用消费层 9 命令（`commands.ts`），参数透传
- [ ] 测试：单测 mock client 验证工具 → 命令映射（参考 `tools.test.ts` / `openhands-client.test.ts` 模式）

**验证**：`node --import ./bin/register-raw-text-loader.mjs src/openhands-client/tools/brain-control.ts` 启动，MCP 工具列表返回 `cu_*` + `brain_*` 全套。

## 阶段 3：大脑会话创建（主 agent 经消费层 spawn 大脑）

**文件**（`src/openhands-client/commands.ts` + `src/openhands-client/types.ts`）：
- [ ] `RunOptions` 或新增 `SpawnOptions`：支持创建大脑会话（workspace + agent_settings.mcp_config 挂 brain-control）
- [ ] 大脑会话创建流程：`POST /conversations`（agent_kind=acp + acp_command=kimi + mcp_config={brain-control}）→ 记 session_id
- [ ] 主 agent 侧 config.toml `[mcp.servers.brain-control]`（MCP stdio 注册，主 agent 也能调同一套工具）
- [ ] 测试：单测验证会话创建参数构造

**验证**：`POST /conversations` 创建大脑会话成功，壳 WS 能订阅到大脑会话事件流。

## 阶段 4：SKILL.md 更新（spawn 大脑子 agent → 建大脑会话）

**文件**（`built-in-cli/computer-use/computer_use_goal_runtime/SKILL.md` + `agent.md`）：
- [ ] "spawn 大脑子 agent" → "经消费层建大脑会话"（prompt 模板改：大脑是壳内会话，经 brain-control 工具行动）
- [ ] 心跳机制改：主 agent 经 `brain_get_events` 观察大脑落盘（原 brain-closure 落盘检查保留或改）
- [ ] watchdog 更新：判停滞信号进事件流（大脑经 `cu_get_events` 消费，不靠自觉轮询）
- [ ] 坑记录/审计路径保留（goal_doc 无状态大脑机制不变，经 `cu_review` 写）

**验证**：SKILL.md 文档完整性 check 通过。

## 阶段 5：brain-closure 日志退役

- [ ] SKILL.md/agent.md 移除 brain-closure 落盘要求（大脑思考经壳 WS `agent_thought_chunk`）
- [ ] watchdog 的 BRAIN_STALE 检查改：经壳 WS 大脑会话活性判断（替代 brain-closure mtime）
- [ ] 清理 goal_runtime/logs/brain-closure-*.log 遗留（gitignore 保留即可，历史文件不动）

**验证**：check 全绿（term-consistency 无 brain-closure 残留）。

## 阶段 6：观测面板（统一消费壳 API，两会话事件流）

**按 design `brain-dashboard.md`（D8 版）**：
- [ ] `brain-dashboard.html`：顶部状态区（两会话）+ 左面板（小脑执行）+ 右面板（大脑思考 agent_thought_chunk）
- [ ] `brain-dashboard.js`：会话选择器（两会话）+ WS 连接 + 时间线合并
- [ ] 部署：`OH_STATIC_FILES_PATH` 指向含观测页目录 → `/static/brain-dashboard.html`
- [ ] 三页面布局：左半拆 终端(~640px) + 观测页(~640px)，右半 VS Code(1280px) 不动

**验证**：对照 spec §4 验收 6 项——大脑实时 / 小脑实时 / 时间线对齐 / 小白可读 / 零干扰 / 壳改动最小。

## 阶段 7：闭环验证（端到端）

- [ ] 全量测试：`npx tsx --import ./bin/register-raw-text-loader.mjs test/run-all.ts`（现有 72 用例 + 新增 brain-control 单测）
- [ ] `npm run check` 18 项全绿
- [ ] 端到端：主 agent 建大脑会话 → 大脑经 cu_run 启动小脑 → 检测 mermaid 语法错误（errHits 非空）→ 复盘沉淀 → 观测面板实时可见两会话事件流
- [ ] code-review（加载 code-review skill）+ 今日 audit 补充 + 提交

## 验收标准（对照 design §10 D8 待办 1-6 全完成）

1. 壳 WS 事件流含 reasoning_content（大脑思维链实时）
2. brain-control MCP 工具面可用（cu_* + brain_* + cu_review）
3. 大脑 = 壳内被管会话（两会话并列，壳统一管理）
4. SKILL 更新为"建大脑会话"机制
5. brain-closure 日志退役（无残留引用）
6. 观测面板统一消费壳 API 可用

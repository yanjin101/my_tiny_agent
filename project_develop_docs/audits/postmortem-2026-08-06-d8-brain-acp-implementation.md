# Postmortem: D8 大脑走 ACP 解耦实现（brain-control + reasoning 透传 + 观测面板）

> 创建日期: 2026-08-06 05:45
> 场景: 按 plan `plans/computer-use-brain-acp.md` 实施 D8（大脑从 kimi 子 agent → 壳内被管会话），完成 7 阶段全部实现并 e2e 验证。本 postmortem 记录实现内容、验证结果、外部项目改动边界、遗留事项。

## 实现内容（对应 plan 7 阶段）

| 阶段 | 内容 | 提交 |
|------|------|------|
| 1 | 壳侧 AgentThoughtChunk → reasoning 透传（外部项目 openhands-sdk） | 外部项目，未进 mypi git |
| 2 | brain-control MCP server（cu_* + brain_* + cu_review） | `888a40e` |
| 3 | 大脑会话创建（POST /conversations + mcp_config 挂载） | `888a40e`（transport 测试补 mcpConfig 透传） |
| 4 | SKILL.md 更新（spawn 子 agent → 建大脑会话） | `ea49bfa` |
| 5 | brain-closure 日志退役（watchdog 活性改壳会话事件） | `ea49bfa` |
| 6 | 观测面板 brain-dashboard.html（统一消费壳 API） | 外部项目（壳静态目录） |
| 7 | 闭环验证（全量测试 + check + e2e） | 本轮 |

## 外部项目改动（openhands-sdk，非 mypi 仓库）

**阶段 1：AgentThoughtChunk → reasoning 透传**（3 文件）：
- `openhands-sdk/openhands/sdk/agent/acp_agent.py`：新增 `on_thought` 回调 + `AgentThoughtChunk` 分支实时转发（原只累积）+ `step`/`astep` 加 `on_thought` 参数 + `_reset_client_for_turn` 接线（+30 行）
- `openhands-sdk/openhands/sdk/conversation/impl/local_conversation.py`：新增 `thought_callbacks` 参数 + `_on_thought` 属性 + 4 处 step/astep 调用透传（+23 行）
- `openhands-agent-server/openhands/agent_server/event_service.py`：新增 `_thought_streaming_callback`（ACP agent 时挂 thought_callbacks，reasoning 进 StreamingDeltaEvent）

**阶段 6：观测面板**：`scripts/agent_server_ui/static/brain-dashboard.html`（纯静态，消费壳 REST/WS，两会话面板）

## 验证结果（闭环）

- ✅ 全量测试 72 通过（含 brain-control 新增 5 项）
- ✅ check 18 全绿 0 提示
- ✅ brain-control MCP server 真实启动：initialize + tools/list 返回全套工具
- ✅ 小脑 e2e：workflow v5 真实执行（17 次工具调用操作 VS Code）
- ✅ **reasoning 透传 e2e**：大脑会话（推理模型）壳 WS 收到 `reasoning_content` 事件——**D8 核心目标达成**（大脑思考经壳事件流流出）
- ✅ 观测页被壳 serve（/static/brain-dashboard.html → 200）

## 关键技术决策（实现中确认）

1. **消费层多会话 = 每 target 独立 client**：brain-control 进程内 `Map<target, {client, transport}>`，工具按 target 路由——不重构单会话 OpenHandsClient，复用现有逻辑
2. **大脑活性判定改壳会话事件**：watchdog 不再读 brain-closure 文件，改 `GET /api/conversations/search` 的 updated_at（D8 后大脑思考经壳 WS）
3. **reasoning 透传走 on_thought 独立回调**（不是复用 on_token）：消息 content 与思考 reasoning 分通道，避免污染 StreamingDeltaEvent.content

## 遗留事项 / 待办

- **大脑会话完整闭环未跑通**：e2e 验证了 reasoning 透传（大脑思考能流出）+ 小脑执行通路，但"大脑经 brain-control cu_run 驱动小脑"的**完整两级闭环**未做端到端（需真实场景：大脑观察小脑 → 决策介入 → 复盘）
- **观测面板需真实场景验证**：页面对两会话的渲染逻辑（大脑/小脑区分、思维链显示）未在真实两会话场景下肉眼验证
- **壳侧改动未提交外部项目 git**：openhands-sdk 的 4 处改动 + 观测页在外部项目工作区，用户需决定是否提交
- **brain-control 挂载参数待实际验证**：BRAIN_MCP_CONFIG/CEREBELLUM_MCP_CONFIG 环境变量注入的 mcpConfig 结构（进 agent_settings.mcp_config）未在真实大脑会话验证

## 教训

1. **外部项目改动的隔离**：壳侧改动在 `D:/learn/agent/openhands-sdk`（独立 git 仓库），mypi 的 git 提交看不到——需明确"外部项目改动清单"随 postmortem 记录，避免丢失
2. **Windows tsx 绝对路径导入**：需 `file:///` URL 前缀（`ERR_UNSUPPORTED_ESM_URL_SCHEME`），相对路径层级易错（.run/ 到 src 是 5 级）
3. **坑 50 复现**：stale engine.state 阻塞 run——e2e 脚本必须在 client 构造前清理（StateStore 构造时读旧状态）

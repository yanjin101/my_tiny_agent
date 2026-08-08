# Plan: 观测面板重写（brain-dashboard v2）——落实 design 规格（小白可读 + 事件映射 + 布局修正）

> 创建日期: 2026-08-06 09:30
> 场景: 按 spec `specs/computer-use/brain-dashboard.md`（D1-D5 决策）+ design `designs/computer-use/brain-dashboard.md`（D8 统一消费壳 API 版）实现观测面板 v2——**当前 HTML 是 MVP 草稿（201 行），未落实 design 规格**：坑 62-1~62-4（小脑不显示/思维链 JSON 倾倒/任务栏遮挡/会话归类脆弱）。本 plan 重写实现，规格已在 spec/design，不新增决策。
> 前置: 旧 MVP 版已归档 `openhands-sdk/scripts/agent_server_ui/static/archive/brain-dashboard-mvp-2026-08-06.html`（外部项目）。

## 阶段 0：前置确认（主 agent）

- [ ] 确认 WS 事件 kind（2026-08-06 已查证）：`kind = 驼峰类名`（`StreamingDeltaEvent`/`ACPToolCallEvent`/`ConversationStateUpdateEvent`/`ObservationEvent`/`AgentMessageChunkEvent`）
- [ ] 确认大脑思考通道（2026-08-06 已查证）：`StreamingDeltaEvent.reasoning_content`（transient，不落盘，仅 WS 实时流；event_service.py `_thought_streaming_callback`）
- [ ] 确认会话识别（2026-08-06 已查证）：壳 `/api/conversations/search` **不返回 mcp_config**（在 `base_state.json` 的 `agent.mcp_config`）——识别两会话需换来源
- [ ] 确认布局高度（2026-08-06 已查证）：工作区 1392（任务栏 48px 遮挡），布局高度应用工作区非全屏

## 阶段 1：归档旧版 + 重写 brain-dashboard.html（落实 design 规格）

**文件**（`openhands-sdk/scripts/agent_server_ui/static/brain-dashboard.html`，单文件重写）：
- [ ] **会话识别（坑 62-1/62-4 修复）**：不靠 search API 的 mcp_config（不返回）——改用**会话详情 API**（`GET /api/conversations/{id}`，若返回 agent.mcp_config）或**按会话名/最新活跃确定性选择**；大脑/小脑显式区分（如会话名含标识），不做"唯一 screen 会话"假设
- [ ] **事件→面板映射（design §4.3 落实）**：
  - 小脑 feed：`ConversationStateUpdateEvent`（key=execution_status → 状态机变化）、`ACPToolCallEvent`（title=tool 名 → 屏幕操作）、`ObservationEvent`（tool_name=finish → 结论 JSON）
  - 大脑 feed：`StreamingDeltaEvent.reasoning_content`（→ 思维链**纯文本**，trivial）、`ACPToolCallEvent`（brain-control 介入）、`AgentMessageChunkEvent`（决策/结论）
- [ ] **大脑思维链 trivial 渲染（坑 62-2 修复）**：解析 `reasoning_content` 渲染**纯文本**（不 JSON 倾倒）；未知事件降级为"类型 + 短摘要"（非原始 dump）
- [ ] **布局高度修正（坑 62-3 修复）**：观测页窗口高度用**工作区**（1392 非 1440）；feed 容器底部 `padding-bottom`（如 60px）确保最新消息在可视区
- [ ] **顶部状态区**（design §4.1）：两会话状态 dot + 当前阶段 + 结论大字（`ObservationEvent` finish 的 errHits/result 提取）
- [ ] **时间线对齐**（design §5）：两面板独立滚动，每行 `HH:MM:SS` 时间戳
- [ ] **风险对策落实**（design §7）：长思考折叠（内容截断 + 展开）；面板可折叠（640px 偏窄）

**验证**：浏览器打开观测页（壳 serve `/static/brain-dashboard.html`）——两会话识别正确、大脑思维链纯文本、小脑工具/阶段/结论显示、最新消息可见（无任务栏遮挡）。

## 阶段 2：三页面布局（工作区高度）

**文件**（布局命令，非代码）：
- [ ] 观测页窗口摆到工作区高度：`win32-place.py <观测页hwnd> 640 0 640 1392`（非 1440，坑 62-3）
- [ ] 终端 `0 0 640 1392`、VS Code `1280 0 1280 1392`（对齐工作区）
- [ ] 校验：三窗口 rect 高度 1392（无任务栏遮挡）

**验证**：三页面布局后，观测页 feed 滚动到底，最新消息完整可见。

## 阶段 3：闭环验证

- [ ] service start → 会话创建（大脑 + 小脑）→ 观测页加载两会话 → 小脑执行时实时显示（状态机/工具/阶段/结论）→ 大脑思维链实时滚动
- [ ] 复用 e2e（bash 观察方式：workflow 全文注入 + http MCP）验证观测页实时渲染
- [ ] 全量测试 + check 全绿（无 mypi 代码改动——观测页在外部项目，check 不覆盖；mypi 侧无新代码）
- [ ] 提交：外部项目（openhands-sdk）改动需用户决定是否提交；mypi 侧坑记录已提交

## 验收标准（对照 design §8 待办 + 坑 62-1~62-4）

1. 两会话正确识别（小脑 feed 有内容，非空白）——坑 62-1 修复
2. 大脑思维链 = 纯文本（无 JSON dump），trivial 可读——坑 62-2 修复
3. 布局高度 1392（无任务栏遮挡），最新消息可见——坑 62-3 修复
4. 会话归类确定性（无覆盖式赋值错乱）——坑 62-4 修复
5. design §4.3 事件映射全落实（状态机/工具/阶段/结论 + 思维链/决策/介入）

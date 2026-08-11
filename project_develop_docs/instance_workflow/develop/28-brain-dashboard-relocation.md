# Instance Workflow: 28-brain-dashboard-relocation — 观测页重建 + service manager 静态托管

> 创建日期: 2026-08-11 10:17
> 场景: 任务级执行依据（develop-workflow Step 0 实例化）——plan ticket 管项目级状态，本文件管任务级执行聚焦（防丢失/防跑偏）。模板见 `.agents/skills/develop-workflow/SKILL.md` Step 0。

## 当前阶段

| 阶段 | 状态 |
|------|------|
| Spec | ✅ 已完成（D2 拍板 2026-08-11，spec/computer-use/brain-dashboard.md 已更新） |
| Design | ✅ 已完成（designs/computer-use/brain-dashboard.md §0/§1/§2/§3/§6/§8 已更新） |
| Plan | ✅ 已完成（plan 28 已批准 + 认领 + 标"已完成"） |
| Implement | ✅ 已完成（委托 coder agent-97，验收 verify 全绿 + git diff 检查） |
| Review | ✅ 已完成（对抗式审查 agent-98，🔴3 + 🟡6 处置 + 🟡1 登记待办） |
| Verify | ✅ 已完成（npm run verify 全绿 + postmortem 成对落盘） |

## 本任务判据/验收要点（plan 28 聚焦版）

1. `src/openhands-client/brain-dashboard/brain-dashboard.html` 存在（重建版：顶部状态区 + 左小脑执行面板 + 右大脑思考面板 + 会话选择 + 时间戳）
2. service manager `serviceDefs` 含 brain-dashboard（8124）；`service start` 后 `http://127.0.0.1:8124/brain-dashboard.html` 200
3. `GET /api/sessions` + `GET /api/sessions/{id}/events`（薄转发壳 REST，复用 openhands-client 调壳语义；壳不可达 → 结构化错误可查）
4. service.test 新增定义测试 + 全量 `npm run verify --strict` 全绿
5. 文档一致：service README 注册表 + AGENTS.md 结构树同步；`grep -rn "openhands-serve\|17892"` 相关目录零命中
6. 对抗式审查 + postmortem（audits 成对）

## 关键决策/上下文（防压缩丢失）

- **拍板（2026-08-11 用户）**："brain-dashboard 归 openhands-client 模块 你觉得怎么样" → 用户选 **A**（service manager 加静态托管服务 8124）——观测页随 serve 移除已删（plan 26 L34 待确认终态），本任务 = 重建
- **分工链（术语表「服务托管分工」组登记）**：service manager 管进程（壳 + 工具服务常驻）→ openhands-client 管会话（操控壳被管会话）→ 壳（agent-server）托管小脑 agent 干活
- **观测页数据流**：
  - REST 走托管服务同源（8124 `/api/sessions`、`/api/sessions/{id}/events`）——**薄转发壳 REST，不 import openhands-client**（built-in-cli 独立包，module-boundaries 红线）
  - WS 直连壳（`ws://{SHELL_BASE_URL}/sockets/events/{id}`，浏览器 WebSocket 不受 CORS 限制，SHELL_BASE_URL env 注入）
- **事件 → 面板映射（spec §4.3）**：`state_update`/`tool_call`(screen_*)/`agent_message_chunk` → 左小脑执行；`agent_thought_chunk`（思考流）/`agent_message_chunk`/`tool_call`(brain-control) → 右大脑思考
- **已验证链路（plan 19）**：kimi thinking.delta → ACP agent_thought_chunk → 壳 StreamingDeltaEvent.reasoning_content（22/24 非空）→ 观测页渲染——重建复用该链路，无需壳侧再改
- **参考资产**：serve 时代版本在 git 历史 `src/openhands-serve/static/brain-dashboard.html`（serve 已移除，勿复活目录）

## 待确认项

- [ ] plan 28 用户批准（批后：状态行"待实施"→"进行中"认领）
- [ ] 观测页子目录是否需独立 `agent.md`（vs 复用 `src/openhands-client/agent.md` 作任务书——委托前定）
- [ ] SHELL_BASE_URL 默认值（`ws://127.0.0.1:8000`？）

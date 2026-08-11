# 实例 workflow：e2e-goal-closure — 端到端 goal 闭环验证（观测页 8124 重建后）

> 模板: integration-test-workflow（.agents/skills/integration-test-workflow/SKILL.md）
> 创建日期: 2026-08-11 10:43
> 场景: plan 28（观测页重建 + service manager 静态托管 8124）落地后，验证完整闭环——service 拉起全服务 → 观测页可访问 → 给大脑 goal → 大脑/小脑自治执行（观测页实时可见思考与执行）→ 闭环完成 → 清理。e2e-supervision 纪律：主 agent 是观测者（给 goal 后不介入执行，只观察，用户叫停才介入）。
> 状态: ✅ 已完成（2026-08-11 判据 A-G 全绿——goal 闭环完整：真实壳会话 running → 事件流活跃（状态/工具调用/消息）→ finished → 结论 1880 字（窗口探测分析）→ goal_memory 沉淀 window-probe-2026-08-11.md）

## 测试结果（2026-08-11）

| # | 预期行为 | 结果 |
|---|---------|------|
| A | 服务全就绪（4 服务 8123/8130/8124/8000） | ✅ start exit 0，procs 全 alive |
| B | 观测页 200 + SHELL_BASE_URL 注入 | ✅ 200 + `window.SHELL_BASE_URL` grep 命中 |
| C | 会话列表透传（壳可达非 502） | ✅ `ok:true` + sessions 数组 |
| D | 给 goal → 大脑启动 | ✅ goal 会话 `6cc45fc4` running（真实壳 UUID，非 InMemory mem-N——pit 78 修复验证） |
| E | 观测页数据流 | ✅ 事件流活跃（ConversationStateUpdateEvent 5 + ACPToolCallEvent 23+8 + MessageEvent） |
| F | 闭环完成 + 结论 + 沉淀 | ✅ finished + result 1880 字（窗口布局分析）+ goal_memory/window-probe-2026-08-11.md |
| G | stop 清理 | ✅ exit 0 + killed 4 服务 + orphans 空（pit 79 修复验证） |

## 前置条件（环境事实）

- `SERVICE_AGENT_SERVER_PY` 指向 openhands-sdk `.venv` python（自包含，无需装包）；`SERVICE_AGENT_SERVER_CWD` 指向仓库根——已确认（2026-08-10）
- 端口 8000/8123/8130/8124 无占用（若有手动壳先停，判据 E 反对手动拉起形态）
- kimi acp 配置就绪（壳 spawn 大脑/小脑会话 = kimi agent runtime）
- 自测试 = 手动 bash 步骤 + curl 断言（用户拍板：不搞独立 verify CLI 脚本）

## 判据表（预期行为 → 可验证判据，机械判定）

| # | 预期行为 | 可验证判据 |
|---|---------|-----------|
| A | 服务全就绪 | `mytiny-service start` 后 4 服务 procs 全 alive（screen-tools/openhands-mcp/brain-dashboard/agent-server）；8000/8123/8130/8124 就绪探测 200 |
| B | 观测页可访问 | `curl http://127.0.0.1:8124/brain-dashboard.html` → 200 + body 含 `window.SHELL_BASE_URL` 注入 |
| C | 会话列表端点 | 壳启动后 `curl http://127.0.0.1:8124/api/sessions` → `ok:true` + sessions 数组（壳可达透传，非 502） |
| D | 给 goal → 大脑启动 | openhands-mcp goal 命令（goal_start）→ 大脑会话状态 running（壳 API 或观测页顶部状态） |
| E | 观测页数据流 | 观测页大脑面板出现思考（agent_thought_chunk）；小脑面板出现执行事件（state_update/tool_call/阶段汇报） |
| F | 闭环完成 | 大脑结论（goal result / finish observation）返回——观测页小脑结论大字区出现结论（errHits 或内容） |
| G | stop 清理 | `mytiny-service stop` 后 4 服务进程消失 + 端口全释放 + 孤儿兜底零残留 |

## 自测试命令

无独立 CLI 脚本（用户拍板 bash 手动测）——按判据 A-G 逐条 bash 步骤 + curl 断言，日志重定向文件再读（test-guard：不接管道）。

## 熔断

测试中重复踩坑 ≥10 次 或 ≥5 分钟未突破 → 退出 workflow 进审计（integration-test-workflow 熔断机制）。

## 待确认项

1. **goal 内容**：给大脑什么 goal？（原项目有 e2e goal 场景模板——用户提供或按原项目 goal 场景定）
2. **判据 F 完成判定**：goal result（openhands-mcp）还是大脑 finish observation？——默认双确认（goal result + 观测页结论区）
3. 前置确认：当前端口占用情况（8000 是否有手动壳）——执行前查

# Instance Workflow: e2e-trace-restructure-verify — 端到端验证 trace 新格式闭环

> 创建日期: 2026-08-11 22:50
> 场景: plan 30/31 落地后端到端验证——真实 goal 闭环下 trace 新格式（conversations/ + events/ 原始事件）生成 + review 复盘聚合（integration-test-workflow 模板 + e2e-supervision 实例，用户拍板"重跑端到端测试再生成数据"）。

## 前置条件（环境事实）

- 服务：`mytiny-service start` 拉起（agent-server 8000 + openhands-mcp 8130 + brain-dashboard 8124 + screen-tools 8123 + idle-watchdog）
- 大脑会话：openhands-mcp goal 命令下发
- trace 目录：`.mypi/traces/` 已分层（conversations/agent_core/events/archive），存量已归档
- e2e 观测面：brain-dashboard 8124（浏览器）+ e2e MCP（若挂载）

## 判据表（预期行为 → 可验证判据）

| 预期行为 | 可验证判据 |
|---------|-----------|
| 服务拉起 | `mytiny-service status` → agent-server/openhands-mcp/brain-dashboard 全 active；agent-server 8000 readyCheck 通过 |
| goal 下发 | 会话创建 → 壳状态 IDLE→RUNNING；goal 返回会话 id |
| 闭环执行 | 事件流出现小脑工具调用记录（非空转）；brain-dashboard 观测页可见 |
| goal 完成 | 壳结论（FINISHED）；errHits 确定性验收 |
| **trace 新格式生成** | `.mypi/traces/conversations/conversation-{sessionId}.jsonl` 存在（run 根 + tool span）；`.mypi/traces/events/{sessionId}.jsonl` 存在（原始事件，服务端直连落盘——plan 32 起不依赖浏览器转发） |
| **review 复盘** | `mytiny-trace review conversation-{sessionId} --json` 输出 ReviewResult（totalMs/stepCount/avgStepMs/failedTools 等字段齐全） |
| **三分屏-主 agent 观测通道** | e2e MCP `e2e_observe`（或等价只读通道）返回会话状态（RUNNING/阶段），观测期间不介入 |
| **三分屏-前端观测页** | kimi-webbridge CDP DOM 断言（确定性工程，非 OCR）：`http://127.0.0.1:8124/brain-dashboard.html` → `#brain-status`/`#cb-status`/`#stage`/`#conn-status` 从 `-` 变为实际状态（IDLE→RUNNING→FINISHED）；`#brain-feed`/`#cb-feed` 出现事件行（工具调用/思考记录，非空） |

## 关键上下文

- goal 场景：简单可验证任务（如列出工作目录文件并报告）——验证 goal 闭环 + trace 落盘 + review + 三分屏，不需要屏幕操作（screen 场景复杂度高，本次聚焦 trace 链路验证）
- 观测纪律（e2e-supervision）：主 agent 只观测不介入；用户叫停才干预；**观测/等待一律后台 task**（sleep 轮询/长轮询/等就绪必须 `run_in_background: true`，禁止前台 sleep 阻塞当前回合——坑 11/51/56）
- **bug 分流（integration-test-workflow Step 4）**：测试中发现被测代码 bug/环境异常（判据红、session 异常、env 报错）→ **立即停止本测试流程** → 走 `bug-fix-workflow`（复现→定位→最小修复→回归→防复发）→ 修完回归后重进本实例；测试内只允许修测试脚本自身问题，不得顺手改被测代码
- **前端观测面验证手段**：kimi-webbridge（daemon 127.0.0.1:10086 + Chrome 扩展）——`navigate` 开观测页 → `evaluate`/`cdp` DOM 断言读 `#brain-status` 等文本（确定性工程，不用 OCR 猜）；daemon 未连接扩展时先请用户启用扩展
- review 证据驱动：闭环后 review 拿指标，判定 workflow 是否优化（有理有据）

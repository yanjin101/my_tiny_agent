# Instance Workflow: e2e-verify-brain-autonomy — 大脑自主闭环端到端验证

> 创建日期: 2026-08-12 10:05
> 场景: 验证"用户给 goal → 大脑自主闭环 → 主 agent 零执行指令转达结论"完整链路（e2e-verify-workflow 模板实例）。此前半端到端测试（curl 打 API）违反主 agent 零执行指令契约——本次严格按四契约执行。

## 前置条件（环境事实）

- 服务：`mytiny-service start`（agent-server 8000 + openhands-mcp 8130 + brain-dashboard 8124 + screen-tools 8123 + idle-watchdog）——**e2e-mcp 需单独拉起**（不在 service manager 托管：`npx tsx src/openhands-tools/e2e-mcp.ts --http --port 8126`，skill 声称托管但实现未托管——坑 2 同源，本次手动拉起，另登记）
- 大脑会话：e2e MCP `e2e_spawn` 创建（官方 goal 循环）
- 环境：`SERVICE_AGENT_SERVER_PY` + `SERVICE_AGENT_SERVER_CWD` 注入（agent-server 外部引用）

## 四契约判据表（执行纪律，违反即失败——怎么跑，不是验收什么）

| 契约 | 预期行为 | 可验证判据 |
|------|---------|-----------|
| 用户零操作 | 用户只给 goal，之后零操作 | 全程用户消息数 = 1（goal 描述），无开浏览器/启扩展/CDP/人工确认 |
| 主 agent 零执行指令 | 主 agent 不亲手执行任何操作 | 主 agent 全程只调用 e2e_* 工具（spawn/observe/result），**无 curl 打 API、无读 jsonl、无 CDP、无改代码** |
| 大脑自主闭环 | 大脑用 cu_* + 官方 goal 循环 + errHits 自主完成 | 后台 observe：会话 IDLE→RUNNING→FINISHED；事件流出现工具调用（非空转） |
| 主 agent 只转达 | 只 spawn/observe/result，结论转达 | `e2e_result` 返回 final_response + errHits（确定性验收）+ 复盘确认，主 agent 原样转达 |

## 验收成功标准（任务结果，非机制——违反即失败）

**端到端验收成功 = goal 的任务结果正确达成 + 结果可独立验证**（不是 errHits 非空 / trace 落盘 / 状态机走完——那些是机制自证，只证明"系统走完流程"，不证明"用户要的结果达成了"，坑：mermaid-preview-not-open 同源）。

| 预期行为 | 可验证判据（结果正确性，独立第三方证据） |
|---------|-----------|
| goal 任务结果达成 | final_response 含任务结果（如文件总数 + 目录结构） |
| **结果正确（可独立验证）** | **结果与独立事实核对一致**（如文件总数 `find . -type f -not -path './node_modules/*' -not -path './.git/*' | wc -l` 的真实值与 final_response 一致）——**独立第三方证据，不是系统自证** |
| 结论有证据支撑 | final_response 说明依据（如"通过 find 统计"）与真实执行方式对得上 |

## 执行步骤（主 agent 只做这些）

1. `mytiny-service start`（后台）+ e2e-mcp 8126 拉起（后台）→ status 确认
2. `e2e_spawn { goal, acceptance }` → 拿会话 id（唯一动手步骤）
3. 后台 `e2e_observe` 轮询（run_in_background，不前台 sleep）→ 等完成通知
4. `e2e_result` → 转达结论（final_response + errHits）
5. 附加验证：trace 落盘存在（事后确认，非执行期 curl）
6. `service stop` 收尾

## goal 场景（用户给，零操作）

> goal: 统计当前工作目录下的文件总数（不含 node_modules 和 .git），并列出目录结构的前 2 层
> acceptance: 结论 JSON（含文件总数 + 目录结构），errHits 非空视为完成

## 关键上下文

- 观测纪律：只 e2e_observe（后台），不判停滞不介入；用户叫停才 intervene
- 熔断：重复踩坑 ≥10 或 ≥5min → 退出进审计
- bug 分流：测试中发现被测代码 bug → 退出测试 → bug-fix-workflow → 修完回归重进

---
name: e2e-verify-workflow
title: E2E Verify Workflow（端到端验证模板）
description: 端到端闭环验证模板——"用户给 goal，零操作；主 agent 零执行指令，系统自主闭环到结论转达"。**触发场景（满足任一必须加载）：用户说"开始端到端测试/端到端验证/跑个闭环/给个goal验证系统"；主 agent 准备用 e2e_spawn 建大脑会话做自主闭环验证（goal→自主执行→e2e_result 结论）**。核心契约 = 用户零操作 + 主 agent 零执行指令（只用 e2e 四工具）。
type: prompt
whenToUse: 满足任一即触发：① 用户说"开始端到端测试/端到端验证/跑个闭环/给个goal验证系统/验证完整链路"（端到端话术）；② 主 agent 准备用 e2e_spawn 建大脑会话做"自主闭环验证"（goal → 大脑自主执行 → e2e_result 转达结论）；③ 需要写端到端实例文件（instance_workflow/integration-test/ 的 e2e 场景）。判断标准：验证对象是"大脑/被管 agent 自主完成 goal 闭环"（全链路）→ 用本模板；若验证对象是单元/集成级行为（判据表驱动自测试、主 agent 亲手断言）→ 用 integration-test-workflow，不要用本模板。
---

# E2E Verify Workflow（端到端验证模板）

> 本文件是 **workflow 模板**（端到端闭环验证方法论），不是实例。**实例** = 模板在具体场景的落地（保存 `project_develop_docs/instance_workflow/integration-test/`）。本模板是 `integration-test-workflow` 的**专项子模板**（端到端场景），核心区别在判据契约：integration-test 管"预期行为→判据→自测试"通用组织，本模板管"**用户零操作 + 主 agent 零执行指令的自主闭环**"验证。

## 核心契约（违反即失败——端到端的本质）

**端到端 = 用户给一个 goal，系统自主完成闭环，用户不需要任何操作。**

| 契约 | 含义 | 违反形态（禁止） |
|------|------|-----------------|
| **用户零操作** | 用户只给 goal，之后不再操作（不开观测页/不启扩展/不参与观测/不叫停） | 让用户开浏览器、启扩展、CDP 断言、人工确认 |
| **主 agent 零执行指令** | 主 agent 不亲手执行任何操作（不 curl 打 API、不读 trace 文件、不 CDP 断言、不干预执行） | curl 调 goal/cleanup、读 jsonl 验证、浏览器断言、改 workflow |
| **大脑自主闭环** | 大脑（壳内被管 agent）用 cu_* 驱动小脑 + 官方 goal 循环裁判 + errHits 确定性验收，自主完成执行→观测→沉淀→迭代 | 主 agent 替大脑执行/裁判 |
| **主 agent 只转达** | 主 agent 只用 e2e MCP 四工具：spawn（给 goal）→ observe（后台看进度）→ intervene（仅用户叫停）→ result（转达结论） | 主 agent 亲手验证产物、判停滞、介入 |

## 核心流程（顺序不可跳）

```
0. 实例化 → 生成实例 workflow 文件（保存 `project_develop_docs/instance_workflow/integration-test/`，依据该文件执行）
1. 预期行为定义 → 判据表（含四契约判据，写入实例文件）
2. 测试 workflow 脚本（实现前写）→ 自测试命令（verify:xxx）
3. 执行 → 按判据表执行（spawn → 后台 observe → result）
4. 验证 → 所有判据绿 = 完成
5. 回归 → 全量 verify 不破
```

### Step 0：实例化

- 先生成实例文件：`project_develop_docs/instance_workflow/integration-test/{slug}.md`（场景 + 判据表 + 前置条件）
- 实例文件生成后给用户确认判据表（需求契约），确认后才执行

### Step 1：预期行为定义（判据表 = 执行纪律 + 验收成功标准，两层分开）

**执行纪律**（怎么跑，违反即失败）：

| 契约 | 含义 | 违反形态（禁止） |
|------|------|-----------------|
| **用户零操作** | 用户只给 goal，之后不再操作（不开观测页/不启扩展/不参与观测/不叫停） | 让用户开浏览器、启扩展、CDP 断言、人工确认 |
| **主 agent 零执行指令** | 主 agent 不亲手执行任何操作（不 curl 打 API、不读 trace 文件、不 CDP 断言、不干预执行） | curl 调 goal/cleanup、读 jsonl 验证、浏览器断言、改 workflow |
| **大脑自主闭环** | 大脑（壳内被管 agent）用 cu_* 驱动小脑 + 官方 goal 循环裁判 + errHits 确定性验收，自主完成执行→观测→沉淀→迭代 | 主 agent 替大脑执行/裁判 |
| **主 agent 只转达** | 主 agent 只用 e2e MCP 四工具：spawn（给 goal）→ observe（后台看进度）→ intervene（仅用户叫停）→ result（转达结论） | 主 agent 亲手验证产物、判停滞、介入 |

**验收成功标准**（什么算成，违反即失败——任务结果，非机制）：

> **端到端验收成功 = goal 的任务结果正确达成 + 结果可独立验证**（不是 errHits 非空 / trace 落盘 / 状态机走完——那些是机制自证，只证明"系统走完流程"，不证明"用户要的结果达成了"；坑：mermaid-preview-not-open 同源——小脑 379 事件 finished 但 mermaid 从未渲染）。

| 预期行为 | 可验证判据（结果正确性，独立第三方证据） |
|---------|-----------|
| goal 任务结果达成 | final_response 含任务结果（goal 要的产出） |
| **结果正确（可独立验证）** | 结果与独立事实核对一致（如文件总数与 `find | wc -l` 真实值一致）——**独立第三方证据，不是系统自证** |
| 结论有证据支撑 | final_response 说明依据（如"通过 find 统计"）与真实执行方式对得上 |

### Step 2：测试 workflow 脚本

- 写自测试命令（verify:xxx）：断言所有判据
- 脚本只调用 e2e MCP 工具面（spawn/observe/result）——**不 curl 打 API、不读产物**
- 观测用后台 task（`run_in_background: true`，禁止前台 sleep 阻塞——坑 11/51/56）

### Step 3：执行

- `service start` → `e2e_spawn`（给 goal）→ **CronCreate 定时 observe 轮询**（pit82：spawn 后建 cron 定时任务如每 1min fire → fire 注入 prompt → 主 agent `e2e_observe` 看进度；完成 → `e2e_result` 转达 → CronDelete 删 cron）→ `e2e_result` 转达
- **观测定时机制 = CronCreate（pit82），禁止 bash sleep+curl 轮询壳 API**（bash 脚本 = 一次性动作，监督 = 定时机制，两者分离；细则见 e2e-supervision SKILL.md 行 42-43）
- 全程主 agent 只做 spawn → observe（cron 驱动）→ result，不碰其他

### Step 4：验证

- 判据表全绿 = 完成；红 → 走 bug-fix-workflow（测试中发现被测代码 bug → 退出测试 → 修 → 重进）
- **不事后验尸**：不因"想确认"去 curl/读文件——验证靠 e2e_result 的确定性返回（errHits），不是主 agent 亲手查产物

### Step 5：回归

- 全量 `npm run verify --strict` 不破
- 变更/坑落盘 devlogs

## 熔断机制

- 测试/调试过程中重复踩坑 ≥10 次 或 耗时 ≥5 分钟未突破 → 立即退出 workflow，直接进入审计流程（落盘坑 + 复盘根因 + 闭坑措施）——不等全测试完再审计

## 与相邻机制的关系

- `integration-test-workflow`：泛用测试模板（本模板的父模板——通用判据组织方法论）
- `e2e-supervision`：本模板的**实例**（端到端 goal 闭环观测场景的落地——观测者纪律 + 四契约判据）
- `develop-workflow`：功能开发流程（spec→design→plan→review→verify）；本模板只管验证侧
- `bug-fix-workflow`：测试发现 bug 后的修复流程（判据红 → 退出测试 → 修复 → 回归 → 重进）

## 实例清单

| 实例 | 场景 | 判据要点 | 自测试命令 |
|------|------|---------|-----------|
| `e2e-supervision` skill | 端到端 goal 闭环验证（大脑自主完成 goal） | 四契约（用户零操作/主 agent 零执行/大脑自主闭环/只转达）+ trace 落盘 + review | e2e 端到端验证 |

---
name: e2e-function-acceptance
title: E2E Function Acceptance Workflow（端到端功能验收模板）
description: 端到端功能验收模板——用户给一个功能目标（goal），系统自主完成闭环，验收"功能结果是否正确达成"（独立第三方证据，非系统自证）。核心 = 功能验收判据（结果正确可验证），链路（spawn/observe/result）只是执行手段。当用户要求"端到端""跑个闭环""验收这个功能"时使用。
type: prompt
whenToUse: 用户要求端到端测试 / 验收功能结果 / 验证"给个 goal 系统能否自主完成并出正确结果"；区别于 integration-test-workflow（单元/集成级判据），本模板管"功能级结果验收"
---

# E2E Function Acceptance Workflow（端到端功能验收模板）

> 本文件是 **workflow 模板**（端到端功能验收方法论），不是实例。**实例** = 模板在具体场景的落地（保存 `project_develop_docs/instance_workflow/integration-test/`）。

## 核心命题：什么是"端到端功能验收"

**端到端 = 用户给一个功能目标（goal），系统自主完成闭环，用户零操作。**
**功能验收 = 验收"功能结果是否正确达成"——用独立第三方证据，不是系统自证。**

> 关键区分（坑：mermaid-preview-not-open 同源）：
> - **机制自证**（❌ 不是验收）：errHits 非空 / 状态机走完 / trace 落盘 / 工具调用记录——只证明"系统走完流程"，不证明"用户要的结果达成了"
> - **结果证据**（✅ 才是验收）：final_response 的任务结果与**独立事实**核对一致——第三方证据，可复现可核实
>
> 原项目实证：小脑 379 事件 finished、结论"渲染正常 errHits 空"——机制全对，但用户肉眼看到 mermaid 从未渲染。**机制自证 ≠ 结果正确。**

> **⚠️ 执行路径硬约束（防作弊，坑：e2e 实证）**：端到端 goal 必须走**小脑屏幕操作路径**——小脑工具面 = **screen_* 白名单（只执行，无 bash/read）**。禁止让小脑用脚本直接求结果（如装解析器跑 node parse——那等于作弊，绕过"像用户一样操作屏幕"的本义）。若 goal 可用脚本完成，说明 goal 场景选错（不是屏幕操作型任务），换 goal 而非放宽工具面。小脑工具面白名单从物理上杜绝作弊（架构约束，README「架构要点」）。

## 核心流程（顺序不可跳）

```
0. 功能定义 → 用户给 goal（一句话功能目标）——用户零操作起点
1. 验收判据（实现前写）→ 结果判据表：goal 结果 + 独立验证方式（第三方证据）
2. 执行 → 系统自主闭环（e2e_spawn → 后台 observe → e2e_result）
3. 结果验收 → 拿 final_response 结果 vs 独立事实核对（一致 = 通过）
4. 判定 → 通过/失败（结果对不上 = 失败，走 bug-fix-workflow）
5. 回归 → 全量 verify 不破
```

### Step 0：功能定义（用户给 goal）

- 用户一句话描述功能目标（如"统计文件总数并列出目录结构"）——**这就是验收对象**
- 主 agent 不追问细节、不改写目标（用户零操作起点：给 goal 即完成输入）

### Step 1：验收判据（结果判据表，实现前写，给用户确认）

**判据必须落在"功能结果"上，每条配"独立验证方式"**（第三方证据，非系统自证）：

| 验收判据（结果） | 独立验证方式（第三方证据） | 本质 |
|-----------------|--------------------------|------|
| final_response 含任务结果（goal 要的产出） | 读 final_response 文本 | 结果存在 |
| **结果与独立事实核对一致** | 例：文件总数 vs `find \| wc -l` 真实值；目录结构 vs `ls` 真实值 | **结果正确（核心判据）** |
| 结论有证据支撑 | final_response 说明依据（"通过 find 统计"）与真实执行方式对得上 | 证据可信 |

> **核心判据 = "结果与独立事实核对一致"**——这是"功能验收"与"冒烟测试"的分界线：
> - 冒烟：系统走完流程（errHits 非空）= 通过 ❌
> - 功能验收：结果与事实一致（文件总数对得上）= 通过 ✅

### Step 2：执行（系统自主闭环）

- **前置准备 1（pit80 同源预防，已兑现落点）**：`e2e_spawn` 前检查 `.mypi/openhands/e2e-mcp-brain/engine.state` 的 `execution_status`——非 `idle` → 重置为 idle（上次实验状态残留会导致 e2e_spawn 报"goal 要求状态 ∈ [idle]，当前 finished/running"；pit80：机制自证误当验收判据 + e2e-mcp 状态残留）
- **前置准备 2（pit87 同源预防）**：`/new` 会话前先确认 e2e-mcp 服务就绪（探测 8126 可连 / service status）——kimi MCP 挂载点 = 会话启动 `connectAll`，服务未起就开新会话 = 必然 fetch failed 且 /reload 不重载 MCP（pit87：MCP 挂载时点 = 会话启动，失败必须 /new）
- `e2e_spawn {goal, acceptance}` → 建大脑会话给 goal（唯一动手步骤）
- **观测 = CronCreate 定时唤醒（pit82：主 agent 侧定时监督归属 = CronCreate 程序化，禁止后台子 agent / bash sleep 轮询）**——`CronCreate` 建每 30-60s fire 定时任务（prompt = "观察大脑会话 {id} 进度"）→ fire 时主 agent 自己调 `e2e_observe` 看进度 → 转达用户 → 不判停滞不介入 → 会话 finished 后 `CronDelete` 清理
- `e2e_result` → 拿 final_response + errHits（机制证据，仅作参考不作验收）
- 主 agent 零执行指令：不 curl 打 API、不读 jsonl、不 CDP、不干预执行

### Step 3：结果验收（独立核对）

- 拿 final_response 的任务结果，**用独立命令核对**（例：`find . -type f -not -path './node_modules/*' | wc -l` 真实值 vs final_response 的文件总数）
- **核对是验收动作，不是执行期干预**——闭环已结束，核对不改变结果

### Step 4：判定

- 结果与事实一致 → **通过**（功能验收成功）
- 结果与事实不一致 / 缺结果 → **失败** → 走 bug-fix-workflow（复现→定位→修复→回归→重进）

### Step 5：回归

- 全量 `npm run verify --strict` 不破
- 变更/坑落盘 devlogs

## 熔断机制

- 测试/调试中重复踩坑 ≥10 次 或 ≥5min 未突破 → 立即退出 workflow → 审计流程（落盘坑 + 复盘根因 + 闭坑措施）

## 执行纪律（怎么跑，违反即失败）

| 纪律 | 含义 | 违反形态（禁止） |
|------|------|-----------------|
| **用户零操作** | 用户只给 goal，之后零操作 | 让用户开浏览器/启扩展/CDP/人工确认 |
| **主 agent 零执行指令** | 不亲手执行操作 | curl 打 API、读 jsonl 验证、CDP 断言、改 workflow |
| **大脑自主闭环** | 大脑用 cu_* + 官方 goal 循环 + errHits 自主完成 | 主 agent 替大脑执行/裁判 |
| **主 agent 只转达** | 只用 e2e_*（spawn/observe/intervene/result） | 亲手验证产物、判停滞、介入 |

## 与相邻机制的关系

- `integration-test-workflow`：泛用测试模板（父模板）——本模板是它的"端到端功能验收"专项
- `e2e-verify-workflow`：链路验证模板（验证系统跑通）——本模板是它的"功能验收"升级（验收结果正确性，链路是手段）
- `e2e-supervision`：本模板的**实例**（端到端 goal 功能验收场景）
- `bug-fix-workflow`：验收失败后的修复流程

## 实例清单

| 实例 | 场景 | 验收判据要点 | 自测试命令 |
|------|------|-------------|-----------|
| `e2e-supervision` skill | 端到端 goal 功能验收（大脑自主完成） | 结果与独立事实核对一致（核心）+ 用户零操作 + 主 agent 零执行 | e2e 端到端功能验收 |

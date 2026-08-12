---
name: integration-test-workflow
title: Integration Test Workflow（模板）
description: 面向测试的通用开发方法论模板——任何"预期行为 → 可验证判据 → 测试 workflow → 自测试验证"的任务都适用。用于约束主 agent 在做验证类任务时不跑偏（先定义预期行为契约，再写测试脚本，再实现，自测试全判据绿才算完成）。
type: prompt
whenToUse: 开发需要面向测试验证的功能（集成测试/端到端/服务验证/行为约束类任务）；或用户要求"先写测试 workflow 防跑偏"时
---

# Integration Test Workflow（模板）

> 本文件是 **workflow 模板**（泛用方法论），不是实例。**实例** = 模板在具体场景的落地（如 `e2e-supervision` = 本模板的"端到端 goal 闭环观测"实例；agent-server service 验证 = 待实例化）。模板管"怎么面向测试组织开发"，`develop-workflow` 管"怎么走 spec→design→plan→review 开发流程"——功能开发 = 两者都加载。

## 核心流程（防跑偏骨架，顺序不可跳）

```
0. 实例化（显式行为）→ 生成实例 workflow 文件（保存 `project_develop_docs/instance_workflow/integration-test/`，依据该文件执行）
1. 预期行为定义 → 拆成"预期行为 → 可验证判据"表（写入实例文件）
2. 测试 workflow 脚本（实现前写）→ 自测试命令（verify:xxx），断言所有判据
3. 实现 → 按实例文件的判据表实现
4. 自测试验证 → 跑 verify:xxx，所有判据绿 = 完成
5. 回归 → 全量 verify 不破
```

### Step 0：实例化（模板 → 实例文件的显式行为）

- **每次用本模板，必须先生成实例 workflow 文件**：保存到 `project_develop_docs/instance_workflow/integration-test/{slug}.md`（用户拍板位置——任务级执行依据，入库持久；`{slug}` 不带 workflow 后缀）
- 实例文件内容：场景 + 判据表（预期行为 → 可验证判据）+ 自测试命令名 + 前置条件（环境事实/待确认项）
- **依据文件执行**：实现/验收时对照实例文件的判据表，不凭记忆、不跳步——实例文件是执行契约
- 实例文件生成后给用户确认判据表（需求契约），确认后才进入 Step 2
- **与 plan ticket 的关系（粒度互补）**：plan ticket = 项目级（状态/验收/闭环，入库 `project_develop_docs/plans/`，check 强制）；本实例文件 = **任务级执行依据**（当前这一票怎么做，聚焦可看，防长会话丢失）——两者粒度不同、解决的问题不同（plan 管状态，实例管执行），并行不替代（用户拍板）

### Step 1：预期行为定义（需求契约）

- 把目标拆成**可机械判定的判据表**：`| 预期行为 | 可验证判据 |`（如：start 拉起 → `mytiny-service start` 后端口就绪探测 200；stop 杀干净 → 进程消失 + 端口释放）
- **判据写不清 = 需求没想清**——这是给用户确认的契约，用户拍板后才进入 Step 2
- 判据必须是命令/脚本可验证的结果（退出码/输出字段/进程状态），不是"看起来对"

### Step 2：测试 workflow 脚本（TDD——验收脚本先于实现）

- 写自测试命令（如 `npm run verify:agent-server`）：断言 Step 1 的**所有**判据
- **自测试检查所有原始目标**（闭环验证先行——不只测最后改的那一个）
- 环境前置先确认（如外部包/服务/端口占用——缺失先向用户汇报，不假装能跑）

### Step 3：实现

- 按预期行为实现；每实现一项对照判据表自查
- 实现方式遵循 `develop-workflow`（代码规范/文档三件套/委托决策表）

### Step 4：自测试验证

- 跑自测试命令，**所有判据绿才算完成**；红 → 修到绿，不跳过
- **测试中发现 bug 必须退出测试流程，禁止顺手修**（防测试小修小补陷入细节）：判据红/行为异常/环境报错 = 被测代码 bug 或环境问题 → **立即停止测试 workflow** → 走 `bug-fix-workflow`（复现→定位→最小修复→回归→防复发）→ 修完回归后再重进测试。**测试流程内只允许修测试脚本自身的问题**（判据写错/断言 bug/测试前置准备），不允许顺手改被测代码——测试与修 bug 的边界在"改动对象"（测试脚本 vs 被测代码），不在"改动大小"
- 测试输出重定向日志再读（test-guard），不接管道
- **等待/观测类操作一律后台 task**：sleep 轮询、长轮询、等就绪、观测服务状态等**同步阻塞命令**必须 `run_in_background: true`，**禁止前台 sleep 阻塞当前回合**（占死会话、不可并行、用户不可打断）——依据坑 11（`project_develop_docs/devlogs/arch-refactor-pitfalls.md`，service start 前台执行阻塞）+ 坑 51/56 同源（后台任务管理纪律）；测试长观测 = 后台起任务 + 依赖完成通知，不靠前台干等

### 熔断机制（审计触发——防无限试错，用户拍板）

- 测试/调试过程中**重复踩坑 ≥10 次 或 耗时 ≥5 分钟**未突破 → **立即退出 workflow**（不继续跑剩余判据、不无限重试），**直接进入审计流程**——不等全测试完再审计
- **审计** = 落盘坑（devlogs pit{N}）+ 复盘为什么踩坑（调试方法/环境残留/前置缺口）+ 闭坑措施（分流 🔒/📖/案例）
- 审计后决定：带闭坑措施重进 workflow，或暂停交用户决策
- 依据：坑 77 教训（serviceStart powershell 启动反复试错多轮 + 测试污染测试）——熔断强制止损；对齐用户级规则"同一方向最多 2 次尝试"的测试场景硬熔断

### Step 4.5：复盘判定（证据驱动优化——有理有据，用户拍板）

- 测试完成后，**用证据判定是否需要优化测试 workflow**（不是"感觉"）：
  - 可量化指标：trace 复盘聚合（e2e 场景 = `mytiny-trace review <traceId>` 拿 totalMs/avgStepMs/failedTools/perceiveQuality 等，见 `built-in-cli/trace/README.md` review 节）/ 日志 / 判据统计
  - 判定内容：跑得怎么样（耗时/失败）→ 是否值得优化 → 往哪个方向（C1 收益递减 / C2 卡点 / C3 回归 / C4 预算上限——策略迭代闭环，designs/trace.md §8.6）
- **行为规范（软约束）**：优化 workflow 前必须有 review 证据（指标变化对比），无证据不得修改——有理有据
- 不需要优化 → 直接进 Step 5 回归

### Step 5：回归

- 全量 `npm run verify`（--strict）不破
- 变更/坑记录落盘（`develop-workflow` 对话纪律：坑讨论即时落盘 devlogs）

## 实例化方法（模板 → 实例）

1. 复制本模板的流程骨架到实例场景（或实例 skill 引用本模板 + 写场景专属判据）
2. 实例定义：场景 + 判据表 + 自测试命令名
3. 实例实例化后，场景专属细节进实例文件，模板只留方法论（不膨胀）

## 实例清单

| 实例 | 场景 | 判据要点 | 自测试命令 |
|------|------|---------|-----------|
| `e2e-supervision` skill | 端到端 goal 闭环观测（主 agent 给 goal 后不介入、只观测） | 观测者纪律（不介入执行/用户叫停才介入） | e2e 端到端验证 |
| agent-server service 常态化 | service manager 托管壳（SERVICE_AGENT_SERVER_PY） | 配置生效/start 拉起/stop 杀净/status 活性/唯一启动路径 | `npm run verify:agent-server`（待实例化） |

## 与相邻机制的关系

- `develop-workflow`：开发流程（spec→design→plan→review→verify）——本模板管验证侧，两者组合
- `e2e-supervision`：本模板的**实例**（端到端观测场景），不是平级模板
- `check`（CLI）：规范检查引擎——本模板的判据可部分由 check 程序化（能进 check 的判据走 🔒）
- 确定性工程 × Agent 混合驱动：判据 = 确定性工程（命令/退出码/字段），预期行为边界判断 = Agent（模板约束主 agent 先定义契约再动手）

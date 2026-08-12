---
name: bug-fix-workflow
description: 修 bug 通用方法论模板——复现 → 定位根因 → 最小修复 → 回归验证 → 防复发。紧接 integration-test-workflow 之后（测试失败/熔断 → 进入修 bug）；与 develop-workflow 互补（feature 走 spec→design→plan，bug 修复快准狠 + 防复发）。当测试失败、运行报错、审查发现 bug，需要修复时使用。
type: prompt
whenToUse: 测试失败（判据红）/ 集成测试熔断 / 运行报错 / 审查发现 bug，需要定位修复时；用户要求"修一下这个 bug"时
---

# Bug Fix Workflow（模板）

> 本文件是 **workflow 模板**（通用修 bug 方法论）。**修 bug 是开发流程的子集**：feature 走 `develop-workflow`（spec→design→plan→review→verify），bug 修复走本模板（复现→定位→最小修复→回归→防复发）——测试发现 bug 后紧接本 workflow（用户拍板）。
>
> **不实例化**（用户拍板）：修 bug 行为和反馈强相关（bug 现象/根因动态变化），无需写具体实例文件——直接按模板流程走，bug 信息记在 pit 落盘（Step 5）即可。区别于 develop/integration-test-workflow（任务有明确判据，需实例化）。

## 核心流程（顺序不可跳）

```
1. 复现 —— 稳定复现（失败场景/命令/日志）
2. 定位根因 —— 先看 stderr/日志/最小复现，不盲改
3. 最小修复 —— 只改 bug 相关，不 scope creep
4. 回归验证 —— 修复 + 全量 verify 不破
5. 防复发 —— 根因是坑 → 落盘 devlogs pit{N} + 预防分流
```

### Step 1：复现（复现不了 = 信息不足）

- 用 bug 触发场景稳定复现（命令/输入/环境）——**复现不了不修**，先补证据（日志/stderr/最小用例）
- 记录复现信息到实例文件（bug 现象 + 复现命令 + 环境）

### Step 2：定位根因（先证据后动手）

- **先看 stderr/日志/退出码**（坑 77 教训：几次失败只看 e.message 不看 e.stderr，反复试错）
- 最小复现（隔离变量，一次改一个假设）
- **升级判定（不停 bug fix，除非大改）**：同一方向尝试 2 次后评估——
  - **小修复可解决**（重试/隔离/单点小改）→ **继续修，不停**（bug fix 流程持续，不因次数停止）
  - **需要大范围代码修改**（改架构/机制/接口/多模块，为避免 bug 动结构）→ **进入开发流程**（`develop-workflow` spec→design→plan→实施——不 bug 式硬修）
- 定位到根因后写清"为什么"（机制/调用链），不是"改到不报错"

### Step 3：最小修复

- 只改 bug 相关代码，**不 scope creep**（不顺手重构/清理/优化）
- 修复写注释（坑号 + 根因，如"坑 77：powershell 命令行层吞反斜杠"）
- 边界：**修复判定为"需要大范围代码修改"**（Step 2 升级判定）→ 停止 bug 式硬修，进入 `develop-workflow`（补 spec/design/plan 再实施）；**小修复则持续**（bug fix 流程不停，除非大改——用户拍板）

### Step 4：回归验证

- 复现命令重跑（bug 消失）+ 相关测试 + 全量 `npm run verify`（--strict）不破
- 测试输出重定向日志（test-guard），不接管道

### Step 5：防复发（必做，不"修完就忘"）

- 根因是坑 → **落盘 `project_develop_docs/devlogs/pit{N}-{slug}.md`**（现象/根因/修复/预防 + 分流 🔒 check / 📖 agent.md / 📖 workflow / 案例）
- 能程序化 → 进 check（🔒）；不能 → 登记 agent.md 纪律或 workflow（📖）
- 闭坑措施与修复同一批次提交（坑讨论即时落盘纪律）

## 与相邻机制的关系

- `integration-test-workflow`：测试判据红/熔断（≥10 次或 ≥5min 退出测试）→ **紧接本 workflow**（Step 5 防复发 → 落盘）——"开发→测试→修复"闭环。**测试会熔断，bug fix 不停**（除非 Step 2 升级判定大改）。测试模板 Step 4 已显式分流：**测试中发现被测代码 bug / 环境异常 → 退出测试流程 → 走本 workflow**（测试内只允许修测试脚本自身问题），主 agent 不得在测试流程里顺手修被测代码
- `develop-workflow`：feature 开发流程；本模板是 bug 子集（Step 2/3 升级判定：**需要大范围代码修改 → 回 develop-workflow**，小修复持续）
- **不实例化**（见顶部）：修 bug 动态性强，bug 信息进 pit 落盘，不写 instance_workflow 实例文件——区别于 develop/integration-test-workflow（有明确判据需实例化）

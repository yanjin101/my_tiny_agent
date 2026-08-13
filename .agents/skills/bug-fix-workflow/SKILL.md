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
- **⚠️ 前提检查（Step 2 第一动作，2026-08-12 教训）**：定位根因前，先确认**测试环境/配置前提**——尤其行为受模式/开关/配置控制的模块（如审批门控受 kimi `default_permission_mode` 控制：manual 产 ask / yolo/auto 直接 approve）。**环境前提错，所有实验结果都无效**（plan 35 教训：yolo 模式实验导致 6 方向曲解源码）
- 最小复现（隔离变量，一次改一个假设）
- **升级判定（不停 bug fix，除非大改）**：同一方向尝试 2 次后评估——
  - **小修复可解决**（重试/隔离/单点小改）→ **继续修，不停**（bug fix 流程持续，不因次数停止）
  - **需要大范围代码修改**（改架构/机制/接口/多模块，为避免 bug 动结构）→ **进入开发流程**（`develop-workflow` spec→design→plan→实施——不 bug 式硬修）
- **⚠️ "实测失败 ≠ 机制不存在"判定（2026-08-12 教训）**：同一方向失败时，先排查"测试环境/方法/字段提取是否掩盖真相"（如 patch 提取字段 bug → 提取空 → pass → 看起来像机制无效），**再考虑"机制不支持"**。**否定机制必须源码级证据**（grep 源码/协议文档/官方文档），不能凭实测失败断言——用户直觉"机制必存在"往往是正确的，先向"机制存在"方向求证（源码/小实验），而非向"机制不存在"方向定版
- 定位到根因后写清"为什么"（机制/调用链），不是"改到不报错"

### Step 2.5：结论落盘实例文件（用户要求，2026-08-12 新增）

- **每次做结论（尤其否定机制/定版方向/环境判定）落盘到实例 workflow 文件**：`project_develop_docs/instance_workflow/develop/{plan}-{slug}.md` 加「📋 决策点审计记录」节——每个决策点记录：**结论 + 依据 + 环境前提 + 偏离标记**（🔴 偏离 / ✅ 正确）
- 用户对照审计决策点（"哪步偏离了"）——尤其修 bug 时方向判断是否被测试环境/方法误导
- 落盘时机：结论时刻（不是阶段收尾）——下结论前先写"依据 + 环境前提"，防结论脱离前提
- 参考格式：`project_develop_docs/instance_workflow/develop/35-bash-gate.md`「决策点审计记录」节

### Step 3：最小修复

- **委托 coder agent 改代码（md 即知识源，2026-08-13 用户拍板）**：修复代码默认委托 coder agent——任务书给**目标 + 边界**（bug 现象/根因/改动范围），不投喂主 agent 的实现认知；coder 先读目标模块 `agent.md` + `README.md` + `devlog.md` 获取领域知识再改。**主 agent 亲自改代码仅限决策表例外**（深耦合重构，须在 plan 记录理由）——否则"主 agent 下场修修补补"会让模块 md 失去唯一权威（下个 coder 依旧无知）
- **coder 改不好 = md 描述不规范（2026-08-13 用户拍板）**：coder 产出与预期不符/反复改错 → **停止修补，先审查模块 md**——README/agent.md 对机制的描述是否过时/失真/缺失（如"门控首词 bash"错误假设、审批时点形态缺失）。**正确动作 = 修 md（知识固化回流）→ 重试 coder**；主 agent 不下场直接改代码掩盖 md 缺口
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

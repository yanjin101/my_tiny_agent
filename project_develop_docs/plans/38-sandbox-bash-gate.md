# Plan: 38-sandbox-bash-gate — 沙箱门控（大脑 workspace 内文件读写 bash 放行，其他 reject）

> 创建日期: 2026-08-13 03:35
> 场景: 大脑自治闭环需要读写自身 workspace 文件（复盘迭代：workflow/坑记录/审计），当前 Bash 无条件 reject（plan 35）——扩展为**沙箱门控**（底座功能，用户拍板：先做好沙箱，再研究先验知识 API）。
> 状态：已完成（2026-08-13 收尾——实现/审查/处置全绿；**方向重定向：沙箱机制废弃**——集成验证实测发现 ACP 审批时点 tool_call 只有 title='Bash'、无命令内容（kimi 审批先于命令提交），沙箱路径判定拿不到命令不可行；用户拍板"不搞沙箱机制，太重了，通过限制工具面实现"——大脑文件读写改由 **plan 40 cu_save_* 工具面**承接（初拟名 cu_file_*，2026-08-13 拍板定名 cu_save_*：命令内写死路径，见 plan 40）；本 plan 实现（decideBashSandbox）**保留作参考但不再接线**）
> 关联 spec: `project_develop_docs/specs/modules/approval-gate.md`（沙箱门控登记——方向重定向后标注废弃）
> 关联 design: `project_develop_docs/designs/archive/approval-gate-sandbox-2026-08-13-abandoned.md`（plan 38 沙箱机制废弃，2026-08-15 归档）
> Blocked by: plan 37（已完成——沙箱门控为其复测暴露的大脑执行能力底座）

## 变更范围

### 1. approval-gate.ts（TS 判定源，src/openhands-client/approval-gate.ts）

- `decideApprovalGate` Bash 分支：无条件 reject → `decideBashSandbox(command, workspaceRoot)` 判定
- 新增 `decideBashSandbox`（纯函数）：命令拆分（&&/;/|）→ 逐段文件操作白名单 + 路径 workspace 检查 + fail-closed
- 新增 `BASH_FILE_OPS`（文件操作白名单）/ `BASH_DANGEROUS`（危险黑名单）/ `BashSandboxOptions`
- Bash 命令提取：从 tool_call 的 title（"Running: bash -c ..."）/raw_input.command 取完整命令

### 2. Python patch 同步（approvalGatePatchCode 生成）

- `_decide` 的 Bash 分支：同步沙箱判定（文件白名单 + 路径检查 + fail-closed）
- workspaceRoot：patch 生成时内嵌（env `OH_PROJECT_ROOT`）或运行时读

### 3. workspaceRoot 注入

- env `OH_PROJECT_ROOT`（service-manager agent-server def 注入——已有？确认）或 wrapper 配置
- patch 生成处传 workspaceRoot

### 4. 测试

- approval-gate.test.ts：`decideBashSandbox` 用例（白名单命令 workspace 内 approve / 外路径 reject / 非文件命令 reject / 危险命令 reject / 变量路径 fail-closed reject / 通配符基座 workspace 内 approve / 组合命令全检）
- 现有 Bash reject 测试更新（沙箱判定替代无条件 reject）

### 不改动

- 布局保护（brain-dashboard 保留）
- 白名单 screen_* approve
- openhands-sdk 源码（monkey-patch 不变）
- kimi 用户级 config

## 验收标准（必填，可验证）

- [x] 1. `decideBashSandbox` 纯函数落地（文件白名单 + 路径 workspace 检查 + fail-closed）——单测覆盖
- [x] 2. `decideApprovalGate` Bash 分支改沙箱判定（不再无条件 reject）——单测覆盖
- [x] 3. Python patch `_decide` 同步沙箱判定（双端行为等价测试锁——8 用例一致）（双端一致）——patch 内容断言
- [x] 4. workspaceRoot env 注入（buildApprovalGateInjection 内嵌 + patch 断言）（patch 生成时内嵌）——patch 内容断言
- [x] 5. 边界处理（变量 fail-closed/通配符基座/组合全检/危险黑名单 + 审查修复 &> 家族/~/( 进程替换）：变量路径 fail-closed / 通配符基座检查 / 组合命令全检 / 危险命令黑名单——单测覆盖
- [x] 6. `npm run verify --strict` 全绿（2026-08-13）
- [x] 7. 集成验证（环境允许）——**方向重定向作废**：集成验证实测（2026-08-13）发现 ACP 审批时点 tool_call 无命令内容（title='Bash'、raw_input 空）→ 沙箱路径判定不可行 → 用户拍板废弃沙箱机制，大脑文件读写由 plan 40 cu_save_* 工具面承接（初拟 cu_file_*，定名 cu_save_*）（bash 保持无条件 reject，plan 35 原状）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（沙箱门控登记——已同步）
- [x] 对抗式审查已执行（审查报告落盘 audits/）——2026-08-13-sandbox-bash-gate-review.md
- [x] postmortem 已落盘 audits/（成对）——2026-08-13-sandbox-bash-gate-postmortem.md
- [x] 文档三件套一致（spec/design/plan）
- [x] 模块 README 同步（openhands-client/service README + AGENTS + terminology——agent-140 5 文件 16 处）
- [x] AGENTS.md 结构树同步（service/openhands-client 行沙箱门控）

## 前置条件

- [x] 沙箱判定规则用户拍板（只放行 workspace 内文件读写 + fail-closed）
- [x] kimi bash 前提取证（cd workspace && command——cwd = workspace）
- [x] approval-gate 机制取证（tool_call.args 拿命令 + 双端同步结构）

## 分步执行

### Step 1: 委托 coder 实现（openhands-client 域）

- coder 先读 `src/openhands-client/agent.md` + spec + design
- 改动：approval-gate.ts（decideBashSandbox + Bash 分支改造）+ approval-gate.test.ts + patch 生成（workspaceRoot 内嵌）
- 边界：只改代码（.ts），不碰 .md；不改 openhands-sdk
- 验证：approval-gate 单测 + typecheck
- 回滚：git revert

### Step 2: 主 agent 验收

- git diff --stat（范围对照）+ verify --strict + 一致性（decideBashSandbox 符号 grep 同步）

### Step 3: 对抗式审查（new 实例）

- openhandsclient-reviewer / openhandsclient-doc-reviewer——沙箱判定逻辑/双端一致/文档同步
- 处置：🔴 修 / 🟡💭 落盘 audits/

### Step 4: 收尾 + 集成验证

- checklist 全勾 → 状态已完成
- 集成验证（验收 7）：大脑会话 bash 写 workspace 内文件 approve / workspace 外 reject
- 提交（用户确认）

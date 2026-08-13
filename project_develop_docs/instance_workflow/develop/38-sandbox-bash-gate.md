# Instance Workflow: 38-sandbox-bash-gate — 沙箱门控（大脑 workspace 内文件读写 bash 放行）

> 创建日期: 2026-08-13 03:40
> 场景: 任务级执行依据（develop-workflow Step 0 实例化）。大脑自治闭环需要读写自身 workspace 文件（复盘迭代），当前 Bash 无条件 reject——扩展沙箱门控（底座）。
> 关联 plan: `project_develop_docs/plans/38-sandbox-bash-gate.md`

## 当前阶段

| 阶段 | 状态 |
|------|------|
| Spec | ✅ 已完成（approval-gate.md 沙箱登记） |
| Design | ✅ 已完成（designs/modules/approval-gate-sandbox.md） |
| Plan | 🔄 进行中（认领，委托 coder Step 1） |
| Implement | 待办 |
| Review | 待办 |
| Verify | 待办 |

## 本任务判据/验收要点

1. `decideBashSandbox(command, workspaceRoot)` 纯函数：文件操作白名单 + 路径 workspace 检查 + fail-closed
2. `decideApprovalGate` Bash 分支改沙箱判定（不再无条件 reject）
3. Python patch `_decide` 双端同步 + workspaceRoot env 注入（patch 生成内嵌）
4. 边界：变量路径 fail-closed / 通配符基座 / 组合命令全检 / 危险黑名单
5. verify --strict 全绿 + 集成验证（workspace 内 approve / 外 reject）

## 关键决策/上下文

- 用户拍板：只放行 workspace 内文件读写 bash，其他全 reject；fail-closed（安全优先）
- kimi bash 前提（源码取证）：`cd <cwd> && command`（cwd = 会话 working_dir = workspace）
- approval-gate 双端：TS decideApprovalGate（判定源）+ Python patch _decide（执行端，approvalGatePatchCode 生成）
- workspaceRoot：env OH_PROJECT_ROOT（service-manager agent-server def 注入——需确认）
- 背景：大脑复盘迭代需要写 workflow/坑记录/审计（cu_review 白名单只写 goal_memory；沙箱 bash 是通用文件操作底座）

## 待确认项

- workspaceRoot env 注入点：**已定**——buildApprovalGateInjection(projectRoot) 生成 patch 时内嵌 workspaceRoot（plan 验收 4 断言覆盖）

## 执行记录

### Step 1 委托实现（2026-08-13，coder agent-138）

- approval-gate.ts：decideBashSandbox（TS 单一事实源——命令拆分/文件白名单/路径 workspace 检查/fail-closed）+ Bash 分支改造 + patch 生成 Python 副本（_bash_sandbox_decide 镜像 + workspaceRoot 内嵌）——approval-gate 43 + service 44 测试过
- service-manager.ts：buildApprovalGateInjection 传 workspaceRoot
- 主 agent 修复：computer-use-user-interact.ts:86 反引号（plan 37 遗留）、approval-gate.test.ts 类型断言、no-user-path（coder 注释盘符示例）

### Step 2 对抗审查（agent-139）+ 处置

- 🔴-1 &> 重定向家族 / 🔴-2 ~ 波浪线（实测击穿沙箱承诺）→ 双侧修复 + 单测
- 🟡-1 双端行为等价测试（生成 patch → python 执行 _bash_sandbox_decide → 8 用例与 TS 一致）、🟡-2 进程替换 fail-closed、🟡-3 文档同步（agent-140：5 文件 16 处 + 接口登记 + 示例修正）、🟡-4 本 instance 闭环
- 处置后 approval-gate 47 passed + verify 全绿（check 25 项 0 错误）

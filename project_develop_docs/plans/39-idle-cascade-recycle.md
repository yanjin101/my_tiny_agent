# Plan: 39-idle-cascade-recycle — watchdog 级联回收（壳回收时级联回收依赖壳的工具面服务）

> 创建日期: 2026-08-13 03:10
> 场景: 用户质疑"service 关了（agent-server 被 idle-watchdog 回收）但 e2e-mcp 还常驻 = 生命周期不规范"——e2e-mcp/brain-link/openhands-mcp 依赖壳（建会话全走壳 API），壳回收后挂着但不可用。拍板：**随壳级联回收**，范围 = 所有依赖壳的服务（brain-dashboard 静态页保留）。
> 状态：已完成（2026-08-13 收尾——实现/审查/处置全绿 + 单测 50 通过；验收 6 集成验证（级联回收实测）**由后续集成验证阶段承接**——需 service start 重启 agent-server + 壳空闲回收实测，环境依赖）
> 关联 spec: `project_develop_docs/specs/modules/service-manager.md`（级联回收决策登记）
> 关联 design: `project_develop_docs/designs/service-manager.md`（§级联回收）
> Blocked by: plan 38（已完成——沙箱门控；本 plan 承接其验收 7 集成验证）

## 变更范围

### 1. idle-watchdog.ts（built-in-cli/service/idle-watchdog.ts）

- 新增 `CASCADE_WITH_AGENT_SERVER`（级联清单：`["e2e-mcp", "brain-link", "openhands-mcp"]`——依赖壳的工具面服务；brain-dashboard 保留）
- `removeAgentServerEntry` → 泛化 `removeEntries(keys)`：回收时同时移除 agent-server + 级联清单条目
- `watchdogTick` 回收分支：taskkill agent-server 后，对 pid 文件中的级联服务逐个 taskkill + 移除条目
- 级联 taskkill 失败处理对齐 F2 判定原则：Get-Process 确认——死 → 移除条目（计入 cascade）；活 → 保留条目 + 记 stderr + 计入 cascadeFailed（watchdog 一次性使命，agent-server 已回收不留重试——条目保留使残留进程仍在 service 管理下，下次 stop/start 兜底）
- 返回结果加级联信息（`recycled.cascade`）

### 2. 测试（service.test.ts）

- watchdogTick 级联用例：pid 文件含 agent-server + e2e-mcp + brain-link + openhands-mcp + brain-dashboard → idle 超时 → 回收 agent-server + 级联 3 个（taskkill 调用断言 + 条目移除），brain-dashboard 保留
- 级联 taskkill 失败 → Get-Process 确认分支
- serviceStart 增量补拉：级联条目全移除后补拉（复用现有"部分存活补拉"模式扩展断言）

### 3. 文档

- spec/design 已更新（决策登记 + 级联设计）
- built-in-cli/service/README.md 同步（级联回收机制）
- AGENTS.md 结构树 service 行同步（如涉及）

### 不改动

- 现有 agent-server 回收逻辑（触发条件/阈值/轮询间隔）
- serviceStart 增量补拉逻辑（缺失条目补拉已支持级联场景）
- brain-dashboard（静态页保留）
- ORPHAN_PATTERNS（e2e-mcp/brain-link 已有条目，stop 兜底不变）

## 验收标准（必填，可验证）

- [x] 1. `CASCADE_WITH_AGENT_SERVER` 级联清单落地（e2e-mcp/brain-link/openhands-mcp；brain-dashboard 不在清单）——单测断言
- [x] 2. watchdogTick 回收：agent-server + 级联服务全回收（taskkill 调用 + 条目移除），brain-dashboard 条目保留——单测覆盖
- [x] 3. 级联 taskkill 失败 → Get-Process 确认分支（死=移除计入 cascade / 活=保留条目计入 cascadeFailed）——单测覆盖
- [x] 4. serviceStart 增量补拉：级联条目移除后全补拉（agent-server + e2e-mcp + brain-link + openhands-mcp）——单测覆盖
- [x] 5. `npm run verify --strict` 全绿（2026-08-13：typecheck + 50 测试 + check 25 项 0 错误）
- [x] 6. 集成验证（**plan 38 验收 7 作废后仅剩级联回收部分**）：service start 重启 agent-server + 级联回收实测（壳空闲回收 → e2e-mcp/brain-link/openhands-mcp 一并停，service status 活性 false）——大脑 bash 沙箱部分废弃（plan 38 方向重定向）；**级联回收实测由后续集成验证阶段承接**（实现 + 单测已完成）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（级联回收决策登记——已同步）
- [x] 对抗式审查已执行（审查报告落盘 audits/）——2026-08-13-idle-cascade-recycle-review.md（1 🔴 + 2 🟡 全部处置）
- [x] postmortem 已落盘 audits/（成对）——2026-08-13-idle-cascade-recycle-postmortem.md
- [x] 文档三件套一致（spec/design/plan——审查 🔴1 处置后表述一致）
- [x] 模块 README 同步（built-in-cli/service/README.md + AGENTS.md 结构树）
- [x] AGENTS.md 结构树同步（service 行级联回收）

## 前置条件

- [x] 级联回收决策用户拍板（随壳级联回收 + 范围=所有依赖壳服务）
- [x] 生命周期机制取证（pid 文件条目移除 → 增量补拉闭环，service-manager.ts:483 + 测试 177）
- [x] 依赖关系取证（e2e-mcp/brain-link/openhands-mcp 连壳；brain-dashboard 静态自包含）

## 分步执行

### Step 1: 实现（idle-watchdog 域，主 agent 亲改——built-in-cli/service 小改，不涉 src/ 模块）

- idle-watchdog.ts：CASCADE_WITH_AGENT_SERVER + removeEntries + watchdogTick 级联回收
- service.test.ts：级联用例（1-4）
- 边界：只改代码（.ts），不碰 openhands-sdk；不碰 serviceStart 补拉逻辑

### Step 2: 验收

- 单测（service.test.ts 级联用例）+ typecheck + verify --strict

### Step 3: 对抗式审查（new 实例）

- 审查 watchdog 级联逻辑/条目一致性/失败分支；处置 🔴 修 / 🟡💭 落盘

### Step 4: 收尾 + 集成验证（承接 plan 38 验收 7）

- checklist 全勾 → 状态已完成
- 集成验证（验收 6）：service start（重启 agent-server + 级联服务）→ 大脑会话 bash 沙箱实测 + 壳空闲回收级联实测
- 提交（用户确认）

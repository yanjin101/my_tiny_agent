---
title: Plans 写作规范
description: plans/ 目录的文档写作指南 — 定义实施步骤（TASK BREAKDOWN）
type: guide
---

# Plans — 改进计划 (TASK BREAKDOWN)

## 职责

Plan 回答"分几步做"。Design 确认后进入 plan，描述具体的改动步骤、验证方式、回滚方案。

## 文件结构

```
plans/
├── README.md                    # 本文件
├── {plan-name}.md               # 按功能命名的改进计划
└── archive/                     # 历史已完成 plan（被后续重构取代，仅留档）
```

### `archive/` 归档约定

当 plan 引用的路径已迁移/删除（如工具系统 v2 重构、check 迁移至 built-in-cli/），
原 plan 会成为 `plan-status-consistency` 的误报源——**归档而非删除**：

- 移动 `plans/{name}.md` → `plans/archive/{module}/{name}.md`（**按模块分子目录**：每个模块一个目录，目录名 = 模块名；归档 plan 只满足模块的"配套存在性"，不参与时序与路径一致性检查）
- 保留原头部（创建日期/场景）
- 归档理由记录在 `project_develop_docs/specs/project/check.config.json` 的 baseline 中（如有）
- 归档后同步清理 baseline 中已修复的条目（baseline 只减不增）

---

## `plans/<plan-name>.md`

**什么时候写**：design 确认后、改代码之前。

**必须包含的节**：

```markdown
# Plan: <标题>

> 状态：待实施 / 进行中 / 已完成
> 关联 spec: <文件路径>
> 关联 design: <文件路径>
> Blocked by: <依赖的 plan 路径，多个用逗号；无依赖写 "无——可立即开工">

## 变更范围
- 新增/修改文件：哪些文件要改
- 不改动：<明确列出不改的部分>

## 验收标准（必填，可验证）
- [ ] 验收标准 1——端到端可验证的行为，不是实现细节
- [ ] 验收标准 2

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）
- [ ] 决策变更已同步 spec（决策表/成功标准——改了决策没更新 spec = 文档腐化）
- [ ] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [ ] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [ ] 文档三件套一致 / 模块 README 同步 / AGENTS.md 结构树+移植节奏同步

## 前置条件
- [ ] spec 已确认
- [ ] design 已确认

## 分步执行

### Step 1: <步骤名>
- 文件：<哪个文件>
- 改动：<具体改什么>
- 验证：<用什么输入测、看什么输出>
- 回滚方式：<git revert 哪个 commit>

### Step 2: ...
```

**合格标准**：另一个人拿着这份 plan，按步骤改代码，改完就能得到预期结果。

---

## Plan 推进（ticket 机制，仿 mattpocock）

Plan 就是 mypi 的 ticket——状态行（待实施/进行中/已完成）+ Blocked by + 验收标准构成开发流程的推进机制，**过程中驱动 agent 行为**（区别于 check 的事后文档检查）。

### 三态流

| 状态 | 语义 | 对应 mattpocock |
|------|------|----------------|
| 待实施 | 可开工（spec/design 已确认 + 无未完成 blocker） | ready-for-agent |
| 进行中 | 已认领，agent 在干 | claimed |
| 已完成 | 干完，验收标准满足 | resolved |

### 认领（claim，纯软约束，不程序强制）

- **开工前先认领**：把状态行从"待实施"改"进行中"——先认领后开工，防并发会话抢同一张票
- **一次只认领一个 plan**，干完再拿下一个（"never resolve more than one ticket per session"）
- 认领即状态行的修改——程序强制：`plan-ticket-closure` check 拦"双进行中"（>1 张进行中 = error，坑 3 实证 plan 26/27）
- **方向重定向收尾纪律（坑 3 教训）**：用户拍板改变方向导致 plan 剩余项职责转移时（如 serve 移除 → service 化，剩余项被新 plan 承接），**必须先收尾原 plan 再开新 plan**——剩余项逐条标注"由 {新 plan} 承接"+ 状态改"已完成（剩余项转移）"+ 验收/checklist 全勾；否则双进行中 + 新 plan 在 blocker 未解阻时认领

### frontier（前沿 = 下一个可做的）

扫描 `plans/` 下所有 plan：**状态=待实施 且 Blocked by 引用的 plan 全部已完成**。编号/时间最早者优先。没有 frontier 说明要么全干完，要么有 blocker 卡住（向用户汇报）。

### Blocked by（阻塞边）

- 声明"必须先完成哪些 plan，我才能开工"；`无——可立即开工` = 立即可做
- 解阻判定：引用的 plan 状态都=已完成
- 变更 Blocked by 前先跟用户确认——依赖关系错了会破坏 frontier 顺序

### 完成（resolve）

验收标准全部满足 → 状态行改"已完成" → 跑 `npm run check` 验证 → 按项目规矩等待端到端验证后提交。

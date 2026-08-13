---
name: develop-workflow
description: 开发流程规范（入口）— 生命周期图 + 全局红线 + 阶段文件路由。开发新功能/修改代码时加载入口，按当前阶段 Read 对应文件（orient/design/implement/test/verify + 主题 doc-writing/review-check）——上下文只载当前阶段，防"上下文占用过大时遗忘"。当开始开发新功能、修改代码、写 spec/design/plan、整理/移动/归档文档、选择工作流或工具时使用。
type: prompt
whenToUse: 开始开发新功能、修改代码、写 spec/design/plan、整理/移动/归档文档、选择工具或工作流、需要闭环验证时。
---

# 开发流程规范（入口）

> 本文件是**入口（路由表）**，细则在阶段文件。重构依据：`project_develop_docs/research/2026-08-13-2240-workflow-granularity-refactor.md`（agent-core-dev 消费模式——入口注入 + 阶段文件按需 Read）。

## 生命周期

```text
Orient → Design → Implement → Test → Verify
  │        │          │          │        └─ verify.md（闭环验证 + 检查五连 + 提交前 checklist）
  │        │          │          └─ test.md（Resolve SUT + bug 分流）
  │        │          └─ implement.md（coder 边界 + git diff + 工具选型）
  │        └─ design.md（Spec/Design 写作纪律 + README 三节）
  └─ orient.md（实例化 + agent.md + 委托决策）
```

**磨刀不误砍柴工** — 先 spec → design → plan，再写代码。跳过即返工。阶段间非单向：测试失败揭示 scope 错 → 回 design；审查发现文档缺口 → 补文档再验收。

## 阶段文件路由（按当前阶段 Read）

| 阶段 | 读 | 产出 |
|------|-----|------|
| 任务开始 | `orient.md` | 实例文件 + 委托决策 |
| Spec+Design | `design.md`（写作细节不够 → 主题 `doc-writing.md`） | spec/design 文档 |
| 实现 | `implement.md` | 代码 + 测试 |
| 测试 | `test.md` | 测试全绿 |
| 审查 | `review-check.md` | 审查结论落盘 |
| 验证 | `verify.md` | verify 全绿 + 提交 |

## 全局 red lines（跨阶段不变量，提交前重扫一次）

1. 开工前先认领 plan（待实施→进行中，一次一个），干完改已完成。(orient.md)
2. 进模块先读 agent.md；无 agent.md 先补再开发。(orient.md)
3. 新模块/独立子模块必须委托（决策表命中即定）；主 agent 下场须在 plan 记录理由。(orient.md)
4. coder 只改代码文件，不碰 .md；文档唯一修改方 = 主 agent。(implement.md)
5. 验收第一步 git diff --stat 核对改动范围 vs plan 变更范围。(implement.md)
6. spec 必须含用户拍板引用；design 必须含 mermaid 图；写完文档立即 check --strict。(design.md)
7. 测试不 new 生产服务绕过接线——经生产入口解析 SUT，注入点给替身。(test.md)
8. 测试中发现被测代码 bug → 退出测试流程走 bug-fix-workflow，禁止顺手修。(test.md)
9. 自测试检查所有原始目标；验证不过不提交；check 必须 --strict 判绿。(verify.md)
10. 坑讨论即时落盘 devlogs，预防分流 🔒/📖/案例；交付必须终端展示。(verify.md)

## workflow 索引（任务类型命中 → 走模板，优先于阶段顺序）

- 测试/集成/服务验证 → `integration-test-workflow`（入口 + contract/execute/review）
- 修 bug → `bug-fix-workflow`（紧接测试流程之后）；端到端 goal 闭环 → `e2e-verify-workflow` / `e2e-supervision` / `e2e-function-acceptance`
- 阶段复盘 → `retrospective`；研究报告 → `research`；代码审查 → `code-review`；规范检查 → `check`

## 引用（已独立文件，不复制——见各文件）

- CLI Harness 标准 → 同目录 `cli-harness-spec.md`
- Hook 系统规范 → 同目录 `hook-spec.md`
- 完整流程 → `project_develop_docs/复利工程方法论.md` + `模块开发规范.md`
- 文档模板 → `specs/template.md` / `designs/template.md` / `plans/template.md`

## AI 输出行为约束（推理自检，输出定性结论前自觉执行）

1. 有引用原文依据吗？（README 第一段 / AGENTS.md 定位描述 / package.json description / 代码注释明确声明）
2. 结论是推理的 → 是否已去原文验证过？
- 有原文依据 → 在输出中引用原文；推理已验证 → 标注"推理"附验证路径；推理未验证 → 停止输出，先验证再继续

## How to use

跳到当前阶段，Read 对应文件；每个阶段文件**自包含**（只读一个文件 = 拿到做这一步的全部所需）+ 末尾 `## Red lines (this stage)`。**提交前重扫全局红线一次**（catch 跨阶段失误）。源码/文档是事实源——改代码时发现 skill 描述过时，顺手校正（防腐化）。

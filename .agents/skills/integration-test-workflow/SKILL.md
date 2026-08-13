---
name: integration-test-workflow
title: Integration Test Workflow（模板）
description: 面向测试的通用开发方法论模板（入口）— 流程骨架（Step 0-5）+ 熔断红线 + 阶段文件路由。任何"预期行为 → 可验证判据 → 测试 workflow → 自测试验证"的任务适用；加载入口后按当前阶段 Read 对应文件（contract/execute/review）。用于约束主 agent 在做验证类任务时不跑偏。
type: prompt
whenToUse: 开发需要面向测试验证的功能（集成测试/端到端/服务验证/行为约束类任务）；或用户要求"先写测试 workflow 防跑偏"时
---

# Integration Test Workflow（模板入口）

> **workflow 模板**（泛用方法论），不是实例；实例 = 模板落地（如 `e2e-supervision`）。模板管"怎么面向测试组织开发"，`develop-workflow` 管"怎么走 spec→design→plan→review 开发流程"——功能开发两者都加载。重构依据：`project_develop_docs/research/2026-08-13-2240-workflow-granularity-refactor.md`。

## 核心流程（防跑偏骨架，顺序不可跳）

```text
0. 实例化 → 生成实例 workflow 文件 → 依据文件执行（contract.md）
1. 预期行为定义 → 拆"预期行为 → 可验证判据"表（contract.md）
2. 测试 workflow 脚本（实现前写）→ 自测试命令，断言所有判据（execute.md）
3. 实现 → 按判据表实现（execute.md）
4. 自测试验证 → 全判据绿 = 完成；发现被测 bug → 退出走 bug-fix-workflow（execute.md）
4.5 复盘判定 → 证据驱动优化（review.md）
5. 回归 → 全量 verify 不破（review.md）
```

## 阶段文件路由

| 阶段 | 读 | 内容 |
|------|-----|------|
| 契约（Step 0-1） | `contract.md` | 实例化 + 预期行为判据表 |
| 执行（Step 2-4） | `execute.md` | 测试脚本 + 实现 + 自测验证 + 熔断机制 |
| 收尾（Step 4.5-5） | `review.md` | 复盘判定 + 回归 |

## 熔断红线（任何阶段命中即触发）

测试/调试**重复踩坑 ≥10 次 或 耗时 ≥5 分钟**未突破 → 立即退出 workflow，直接进入审计流程（落盘坑 + 复盘 + 闭坑分流）→ 带闭坑措施重进或交用户决策。依据：坑 77 + 用户级规则"同一方向最多 2 次尝试"的测试场景硬熔断。细则见 `execute.md`。

## 实例化与实例清单

- 实例化：复制骨架到实例场景 → 实例 = 场景 + 判据表 + 自测试命令名 → 场景细节进实例文件，模板只留方法论（不膨胀）。细则见 `contract.md`。
- 实例：`e2e-supervision` skill / agent-server service 常态化（`npm run verify:agent-server`，待实例化）
- 相邻机制：`develop-workflow`（开发流程，本模板管验证侧组合加载）；`check`（判据可部分程序化，能进 check 的走 🔒）

## How to use

跳到当前阶段，Read 对应文件；每文件自包含 + 末尾 `## Red lines (this stage)`；熔断红线任何阶段命中即触发。

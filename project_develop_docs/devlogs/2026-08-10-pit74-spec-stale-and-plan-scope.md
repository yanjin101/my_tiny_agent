# 坑 74：spec 命令数过时 + plan 变更范围漏文件

> 创建日期: 2026-08-10 22:30
> 场景: plan 27 文档审查 🟡——spec 写"15 命令"实际 18（judge/steer 增加未同步）；plan 27 变更范围漏 3 个实际改动文件（service/README.md、service.test.ts、computer-use.md）

## 模块

文档新鲜度（spec 命令面 ↔ 实现）+ plan 可复现性（变更范围枚举）

## 输入

- 命令数随 judge/steer 增加，spec 3 处 + 测试描述名未同步（15 → 18）
- plan 变更范围枚举不全（coder 实际改了但 plan 没列）

## 输出问题

- spec 成功标准与测试断言矛盾（"15 命令名齐全" vs 实际 18）
- plan 可复现性受损（另一个人按 plan 做会漏文件）

## 根因

- 改了 registry（加命令）忘更新 spec 命令面（文档新鲜度靠自觉）
- plan 变更范围枚举不全（写作时凭记忆，未对照实现）

## 修复

- spec 命令面/测试接缝/成功标准统一 18（15 基础 + judge + steer_start/steer_status）；测试描述名同步
- plan 27 变更范围补 3 文件 + index.ts 导出同步
- openhands-mcp/agent.md 纪律 13 登记"命令数以 registry 为准"

## 预防

- 📖 **委托验收 git diff 检查**（develop-workflow ⑤，已登记）：主 agent 验收第一步 `git diff --stat` 查改动范围 → 对照 plan 变更范围（缺补进 plan）+ 代码改动 vs 文档一致性（spec 命令面/README/help --json 同步）——git diff 是确定性信息 + 高频习惯动作（组长审批组员代码改动的本能）
- 📖 **命令数以 registry 为准**（openhands-mcp/agent.md 纪律 13）
- 案例：audits/2026-08-10-postmortem-openhands-mcp-service.md（坑 4）

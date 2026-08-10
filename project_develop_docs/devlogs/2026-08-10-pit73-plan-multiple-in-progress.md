# 坑 73：plan 26/27 双"进行中"违规

> 创建日期: 2026-08-10 22:30
> 场景: serve 移除 → service 化方向重定向，plan 26 剩余项（subagent 命令/supervisor agent.md/监督桥）职责被 plan 27 承接，但 plan 26 未收尾（状态仍"进行中"、5 项验收未勾）；plan 27 在 blocker 26 未解阻时抢先认领——文档审查 🔴-1

## 模块

plan ticket 机制（认领/frontier/Blocked by）+ 方向重定向流程

## 输入

- 用户拍板方向改变（serve 移除 → openhands-mcp service 化），plan 26 剩余项职责转移给 plan 27
- 主 agent 直接开 plan 27（Blocked by 26），未先收尾 plan 26

## 输出问题

- 全库 2 张 plan 同时"进行中"（违反"一次只认领一个 plan"）
- plan 26 的 5 项未勾验收标准悬空；plan 27 在 blocker 未解阻时认领
- frontier 扫描被 26 永久卡住

## 根因

- 方向重定向是"plan 职责转移"场景——原 plan 剩余项不是"做完"而是"被新 plan 接管"；收尾动作（标注转移 + 关闭）没有触发机制，主 agent 忘了
- plan-ticket-closure check 不检查"进行中数量"与"Blocked by 解阻"

## 修复

- plan 26 收尾：已完成项勾掉 + 剩余项显式标注"2026-08-10 术语表重定向，由 plan 27 承接" + 状态改"已完成（剩余项转移）" + 验收/checklist 全勾
- plan-ticket-closure 扩展 `PLAN_MULTIPLE_IN_PROGRESS`（>1 张进行中 = error）

## 预防

- 🔒 **plan-ticket-closure `PLAN_MULTIPLE_IN_PROGRESS`**（已程序化）：>1 张"进行中" = error
- 📖 **plans/README 方向重定向收尾纪律**（已登记）：方向重定向时先收尾原 plan（剩余项标注转移 + 关闭）再开新 plan
- 案例：audits/2026-08-10-postmortem-openhands-mcp-service.md（坑 3）

# 坑 72：coder 在功能性文件写开发过程性时间戳

> 创建日期: 2026-08-10 22:30
> 场景: plan 27 委托 coder 实施——coder 把文档写作习惯（"plan 27，2026-08-10 用户拍板"）带进功能性文件注释（steer.ts/http-server.ts/main.ts/computer-use.ts/computer-use.md 共 5 处），no-process-timestamp 拦 5 个 warning

## 模块

委托机制（coder subagent）+ no-process-timestamp check + 功能性文件纪律

## 输入

- coder 在代码注释/工具文档写"2026-08-10"（拍板日期）
- 委托任务书未约束"功能性文件不写日期"

## 输出问题

- steer.ts/http-server.ts/main.ts/computer-use.ts/computer-use.md 注释含日期（开发过程性信息）
- check 报 warning（severity=warning 不 fail，coder 可带 warning 交付，主 agent 验收才清）

## 根因

- coder 把 spec/design/plan 的"日期 + 拍板"头部习惯带进功能性文件（那是有创建日期的过程性文档，代码不是）
- 委托任务书无此约束；no-process-timestamp 是 warning 级（不阻断）

## 修复

- 5 处日期清除（改"用户拍板"无日期表述）
- 委托模板增强：develop-workflow ⑤边界条款背景显式"功能性文件不写开发过程性时间戳"

## 预防

- 🔒 **no-process-timestamp**（已程序化，warning 级拦截）：功能性文件（src/built-in-cli/.agents/skills）出现日期 → 报
- 📖 **委托任务书边界条款**（develop-workflow ④/⑤）：coder 只改代码文件，.md 文档一律不做；功能性文件不写日期
- 案例：audits/2026-08-10-postmortem-openhands-mcp-service.md（坑 2）

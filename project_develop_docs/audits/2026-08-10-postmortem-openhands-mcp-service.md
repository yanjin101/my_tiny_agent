# Postmortem：2026-08-10-postmortem-openhands-mcp-service

> 创建日期: 2026-08-10 21:30
> 场景: plan 27（openhands-mcp service 级 + steer 内部托管 + computer_use → goal_control）+ plan 26 收尾的阶段性复盘——对抗式审查（代码 + 文档双路）后的过程/报错/决策复盘 + 坑预防分流
> 复盘对象: plan 27 全部变更 + plan 26 收尾批次

## 过程概览

1. 用户拍板 4 项（service 级 / HTTP JSON API / steer 内部托管 / computer_use = goal 封装）→ spec v2 + design v2 + plan 27 三件套
2. 委托 coder 实施（6 步全完成，验证绿）
3. 主 agent 验收：抽查关键文件 → 发现 5 处时间戳警告 → 清除 → verify 全绿
4. 双路对抗式审查：代码审查 🔴-1（Windows process.exit 崩溃）+ 文档审查 🔴-1（双 plan 进行中）→ 全部处置
5. 收尾：审查报告 + postmortem 落盘

## 坑与报错复盘

### 坑 1：Windows process.exit(0) + keep-alive 连接 → libuv 断言崩溃（审查 🔴-1）
- **现象**: 全量测试首次跑 exit 127（无 JS 错误输出，停在 http-server 测试标题后）；`--only http-server` 偶发同崩
- **根因**: http-server 测试起真实 node http server + undici fetch（默认 keep-alive）→ server.close()/process.exit 时连接未拆除 → libuv `UV_HANDLE_CLOSING` 断言
- **初修（错误方向）**: 加 100ms 事件循环 drain——用户批评：① 有延迟 ② loop 等待不该在模块细节处做，应由宏观 loop 机制完成 ③ 硬编码 100ms 在 CPU 不足时不健壮
- **正修**: **不强制 process.exit，让事件循环自然退出**（Node 宏观 loop 机制：无活跃 handle 即退出）——main.ts shutdown 只 `await server.close()` + `process.exitCode = 0`；run-all --only 命中设 matched + return 停止执行、未命中 exitCode=1；测试 fetch 加 `connection: close` 防连接堆积
- **验证**: --only http-server/steer exit 0、未命中 exit 1、全量 exit 0 自然退出（无断言崩溃）
- **教训**: 退出语义交给 Node 事件循环（宏观机制），不写自定义 loop/延迟 hack；资源正确关闭（closeAllConnections）让事件循环自然空转
- **预防分流**:
  - 📖 agent.md：openhands-mcp/agent.md 纪律 13 已登记"不强制 process.exit，事件循环自然退出 + connection: close"
  - 案例：本条 postmortem 留档

### 坑 2：coder 在功能性文件写开发过程性时间戳（no-process-timestamp 5 处）
- **现象**: steer.ts/http-server.ts/main.ts/computer-use.ts/computer-use.md 注释含"2026-08-10"
- **根因**: coder 沿用文档写作习惯（拍板日期）写到功能性文件注释
- **教训**: 功能性文件（代码/工具文档）不写开发过程性时间戳——纪律已程序化（no-process-timestamp 🔒），check 拦截为 warning
- **预防**: 已在 check 层拦截（warning）；补充：委托 coder 任务书应显式提"功能性文件不写日期"

### 坑 3：plan 26/27 双"进行中"（文档审查 🔴-1）
- **现象**: plan 26 未收尾（剩余监督功能项悬空）+ plan 27 抢先认领（blocker 未解阻）
- **根因**: 用户拍板方向变化（serve 移除 → service 化），plan 26 的剩余项职责被 plan 27 承接，但 plan 26 未及时关闭
- **教训**: 方向重定向时原 plan 必须收尾（剩余项显式标注转移）再开新 plan——"一次只认领一个 plan"
- **预防分流**:
  - 📖 plans/README.md 已有"一次一个 ticket"纪律（软约束）；本次暴露：**方向重定向时原 plan 收尾动作要跟上**
  - 案例：本条留档

### 坑 4：spec 命令数过时（15 → 18）+ 变更范围漏文件
- **现象**: spec 3 处 + 测试描述名写"15 命令"（实际 18）；plan 27 变更范围漏 3 个实际改动文件
- **根因**: 命令数随 judge/steer 增加未同步；plan 变更范围枚举不全
- **教训**: 文档新鲜度靠审查兜底（doc-reviewer 抓到）；plan 可复现性要求变更范围全枚举
- **预防分流**:
  - 🔒 check：doc-reference-freshness / plan-ticket-closure 已覆盖结构；命令数与实现一致属审查项
  - 📖 agent.md：openhands-mcp/agent.md 应登记"命令数以 registry 为准（18）"

## 决策复盘

- **service 形态 4 项拍板**（用户）→ 三件套一致落地，无偏差 ✅
- **runCommand 抽取**（主 agent 设计）→ 代码审查确认零分叉 ✅
- **goal_control 工具名**（用户拍板）→ 改名彻底（无 computerUseTool 残留）✅
- **http-server 超时 30s**（审查 🟡-1）→ Promise.race 实现 ✅

## 预防分流汇总

| 坑 | 分流去向 | 状态 |
|----|---------|------|
| Windows server+keep-alive 崩溃 | 📖 openhands-mcp/agent.md 纪律 13（不强制 exit + connection: close）+ 案例 | 修复生效（--only/全量 exit 0） |
| 功能性文件时间戳 | 🔒 no-process-timestamp（已程序化） | 拦截生效 |
| 双 plan 进行中 | 📖 plans/README（已有一张票纪律）+ 案例 | 已收尾 plan 26 |
| 命令数/变更范围过时 | 📖 agent.md 登记 + 审查兜底 | 已修 |

## 收尾核验

- [x] plan 26 状态"已完成（剩余项转移）" + 验收/checklist 全勾
- [x] plan 27 checklist 勾选（见 plan 27 文件）
- [x] 审查报告 + 本 postmortem 成对落盘（audits/）
- [x] openhands-mcp/agent.md 纪律 13 登记（不强制 exit + connection: close）

# 2026-08-10-judge-agent-review 审查报告

> 时间：2026-08-10
> 场景: plan 20（judge agent 落地：verdict JSON 模板 + 验证消息模板 + judge CLI）闭环前的双路对抗式审查
> 审查范围：plans/20-judge-agent.md、designs/judge-agent.md、specs/judge-agent.md、src/openhands-cli/{commands/judge,commands/judge.test,registry,openhands-cli.test}.ts、src/openhands-client/{types,commands,index,transport-openhands}.ts、README
> 审查方式：openhandscli-reviewer（代码 1🔴+6🟡+7💭）+ openhandscli-doc-reviewer（流程 0🔴+3🟡+5💭）
> 状态：全部处置完成，plan 20 闭环

## 总体评价

功能实现与测试扎实（judge 18 单测 + 会话隔离 2 测试全绿，真实冒烟 verdict pass 且带事件流证据）。代码审查抓到 **1 个数据完整性 🔴**（sessionOps 直通未真正绕过状态机——judge 会话事件污染被管会话 Fact 日志 + 状态误翻转），已修复并补测试；文档三件套与实现偏差（trace 注入形态、openhands-client 边界）已同步。

## 🔴 阻塞项（1 项，已修）

| # | 问题 | 位置 | 处置 |
|---|------|------|------|
| 1 | **会话直通未绕过状态机**：sessionOps.newSession → connectEventsWs(judgeId) 打开 judge 会话 WS，其 tool_call/state_update 事件流入同一 OpenHandsClient 的 handleTransportEvent（无 sessionId 过滤）——① judge 工具调用写入被管会话共享 facts.jsonl（污染审计）② judge finished 的 state_update 把被管会话 RUNNING→FINISHED 误翻转 | commands.ts handleTransportEvent + transport-openhands.ts connectEventsWs | ✅ 修复：TransportEvent 加 sessionId 标签（交叉类型）+ connectEventsWs 事件打标 + handleTransportEvent 过滤非被管会话事件；补 2 测试（openhands-client 会话隔离 + transport 打标断言），全量绿 |

## 🟡 建议项（9 项，全部已处置）

| # | 问题 | 处置 |
|---|------|------|
| 1（代码） | trace 证据注入与 plan/design 不符（只注入路径，未注入 mytiny-trace 分析输出——spec 承诺 errHits/工具统计） | ✅ judge.ts 加 loadTraceAnalysis：exec mytiny-trace show --json 注入分析，失败回退绝对路径；测试补 --trace 分支 |
| 2（代码） | 事件流 >8KB 截断后 judge 无法深查（事件在服务端不在磁盘，"自行深查"不可兑现） | ✅ >8KB 写临时文件（workdir/.mypi/temp/judge-events-{brain}.json）注入路径，深查真实可执行 |
| 3（代码） | extractVerdict "首个平衡对象" 与实现（首 { 到末 }）不符，尾随 prose 含 } 误判 MALFORMED | ✅ 实现 scanBalancedObject（跳过字符串内括号的深度配对扫描）+ 补 2 测试（尾随 } / 前置 {） |
| 4（代码） | 违反 plan"不改 openhands-client 核心"（实际加 SessionOps 接口 + sessionOps 字段 + re-export） | ✅ plan/design 变更范围补记（薄封装不改状态机语义）+ openhands-client README 核心 API 补 sessionOps |
| 5（代码） | 新错误码 ERR_JUDGE_* 未同步模块文档 + agent.md 前缀约定冲突 | ✅ openhands-cli README 错误码补两码 + agent.md 前缀条注明 judge 专属命名空间 |
| 6（代码） | spec 测试接缝未落地（无真实 agent-server 冒烟，13 单测全 mock） | ✅ 真实冒烟已执行：大脑 1+1 → judge 验证 → verdict pass（3 条事件流证据）；plan 状态行 + spec 成功标准 4 登记 |
| 1（文档） | design/plan 写"mytiny-trace show --json 注入"，实现是"路径注入"（三件套不一致） | ✅ design §1/§4/§5 + plan 验收 3/Step1 同步（分析注入优先 + 回退路径） |
| 2（文档） | 声明"不改 openhands-client 核心"实际改 3 文件 + 新公开 API 未入模块文档（与代码 🟡-4 同源） | ✅ 与 🟡-4 一并处置 |
| 3（文档） | 验收 6 未显式要求真实冒烟 verdict pass 落盘证据 | ✅ 冒烟证据登记（plan 状态行 + 本报告 + spec 成功标准） |

## 💭 观察（选择性处置）

| # | 问题 | 处置 |
|---|------|------|
| 1 | 轮询不快速失败（judge error/stuck 死等满 timeout） | ✅ 轮询终态非 finished（error/stuck/deleting）提前返回 ERR_JUDGE_TIMEOUT 带状态；测试补 |
| 2 | brain 会话 finished 未校验（CLI 信任调用方触发时机） | 📖 接受——spec 决策"触发权在主 agent"，登记本报告 |
| 3 | verdict 字段未按 design §2 必填表校验（只校验枚举） | 📖 接受——"CLI 不做语义判定"边界（字段判读归消费方），登记本报告 |
| 4 | --workdir ≠ cwd 时 trace 相对路径失效 | ✅ trace/临时文件用绝对路径（join(process.cwd()/workdir)） |
| 5 | --events-limit 0 / 负数未校验 | ✅ 补下限 1（≥1 校验） |
| 6 | 测试失败用 process.exitCode（--only 下被 runAll 的 exit(0) 覆盖静默通过） | ✅ judge.test 改 throw（对齐 openhands-cli.test 约定） |
| 7 | verdict sample 含原始文本（可能敏感） | 📖 接受（slice 200 截断，当前可接受） |

## 合规确认（审查肯定项）

- ✅ 注册表分发零 if 分支；spawn 裁剪无 tool-service import；门面单向无 ESM 环
- ✅ 判权归属（CLI 只组装证据+解析枚举，verdict 归 judge LLM + 消费方）；防作弊语义（"不信任大脑自述/证据不一致判 fail/evidence 来源枚举"）
- ✅ 轮询实时查壳（sessionListFull 非本地镜像）；有界超时
- ✅ help --json 契约（顶层 CLIHelpResponse + params 键无 -- + required）；16 命令断言
- ✅ no-user-path / no-process-timestamp / term-consistency / doc-order（spec 03:29 ≤ design 03:40 ≤ plan 03:45）全过
- ✅ 全量 npm test + typecheck + `npm run check -- --strict` 全绿

## 统计

| 级别 | 原数量 | 已处置 |
|------|--------|--------|
| 🔴 阻塞项 | 1 | 1/1 |
| 🟡 建议项 | 9（代码 6 + 文档 3） | 9/9 |
| 💭 观察 | 12（代码 7 + 文档 5） | 处置 4 + 接受登记 3 + 其余并入 |

> 关键教训：**"直通/绕过状态机"的声明必须有实现支撑**——sessionOps 复用同一 transport + 无 sessionId 过滤 = 事件仍流入状态机。修复 = 事件打标签 + 消费方过滤（适配层给判据，判定权在消费方），与"判定权在消费方"原则一致。

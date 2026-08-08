# Postmortem: hook 系统 v3（接线 + 可观测性解耦 + 双端兼容）
> 场景: 复盘 hook 系统 v3 重构的开发过程（P1 已实施，P2–P5 待续）

> 日期: 2026-08-02
> 模块: hook（src/hooks/ + .agents/skills/mypi-hooks/ + built-in-cli/trace/ 规划）
> 工作流: spec → design → plan → implement

## 回顾

v2 只定义了 observe-only 语义与代码结构，但审计确认 `src/index.ts` 无任何 `src/hooks/` 引用——tool-trace / overseer 两个"内部 hook"全是死代码。本轮重定义规格并接线，同时依据 eve 可观测性研究把 trace 从 agent loop 内嵌改为"hook 记录 + CLI 消费"，实现 compliance 双端兼容。

### 做了什么

| 阶段 | 产出 | 状态 |
|------|------|------|
| Research | `research/2026-08-02-0838-eve-observability.md`（eve 三层解耦可观测性取证） | ✅ |
| Spec | `specs/modules/hooks.md`（v3 重写：接线义务/单一事实源/双端兼容） | ✅ |
| Design | `designs/hooks.md`（v3 覆盖 v2：栈重建 span 树/ctx.sessionId/trace CLI/compat 映射层） | ✅ |
| Plan | `plans/hooks-v3.md`（P1–P5 分步，取舍背景入 plan） | ✅ |
| Implement P1 | bridge ctx.sessionId + index.ts 接线 + overseer 格式修复 + 删 tool-trace | ✅ |
| Implement P2–P5 | trace hook / CLI 消费 / compliance 双端 / 文档收敛 | ⏳ 待续 |

### 关键决策

1. **hook 系统必须接线**（v2 失败教训）：成功标准第 1 条"接线可机检"——`src/index.ts` 必须有 createHookBridge 调用，功能测试断言 handler 真实执行
2. **trace 去耦合**：删 agent.ts/llm.ts 内嵌 span，改 trace hook（订阅 AgentEvent 生成 span）+ CLI 消费——eve 模式（lifecycle hook 记录 + `eve traces` CLI 消费），agent loop 零可观测性逻辑
3. **栈重建 span 树，无需扩展 AgentEvent**：agent.ts 工具执行严格串行（start→execute→end 一个接一个），trace hook 用栈配对，不给事件加 callId——零侵入约束下最简实现
4. **ctx.sessionId 注入**：bridge 派发时给 HookEvent 加 `ctx: { sessionId }`（开闭原则只增字段），traceId = sessionId（agent 主键模式下 = agentId，跨会话稳定）
5. **compliance 双端兼容**：check.mjs 双模式单文件（import 导出 handle + CLI 读 stdin），mypi 提供 compat 映射层（UserPromptSubmit ← 用户提交输入；Stop → 不阻断 + 记录审计日志），一个 hook 两端驱动

### 遇到的问题

1. **check 抓到的设计文档违规**：`hooks-v3.md` 用了裸词 "turn"（terminology 禁用词，交互级应 `run()`）——设计文档里描述 span 时误用 turn；修复为 run span，代码标识符 `turnSpan` 反引号豁免
2. **design 时序倒挂**：新建 hooks-v3.md（08-02）导致模块出现双 design，旧 hooks-v2.md plan（07-31）与新 design 时序错乱——合并 hooks-v3.md → hooks.md（模块单一设计文档），登记 baseline（只减不增）
3. **AGENTS.md 树腐化**：删除 tool-trace 目录后结构树未同步（tree-consistency 当场拦截）——删目录必须同改 AGENTS.md
4. **ctx 设计缺陷**：初版把 `ctx.hook` 放进共享的 hookEvent（多 hook 订阅时错误）——修正为 HookEvent.ctx 只放会话级 sessionId，per-hook 的 hook 声明走 handler 第二参数 ctx

### 自检结果（程序化，npm run check）

| 检查项 | 结果 |
|--------|------|
| tree-consistency | ✅ 修复（AGENTS.md 删 tool-trace + overseer 描述修正） |
| term-consistency | ✅ 修复（design/plan 裸 turn → run span；`turnSpan` 反引号豁免） |
| doc-order / workflow-completeness | ✅ 修复（hooks-v3 合并 hooks.md；hooks-v2 plan 登记 baseline） |
| 14 项检查 | ✅ 14 通过 0 错误（11 warning，含 2 条 baseline） |

## 改进措施

1. **删目录/改代码同步 AGENTS.md**：tree-consistency 是程序强制项——删除任何结构树声明的路径，必须同轮更新 AGENTS.md，不等 check 来抓
2. **design 用规范术语写终态**：designs/README 新增"终态优先，无噪音"原则（禁过程标记/实施顺序/演进说明）——避免裸 turn 这类术语违规 + 减少无上下文实现者的困惑
3. **双 design 文件陷阱**：模块 design 必须单一文件（hooks.md），版本演进覆盖不新建——避免 plan/design 时序倒挂

## 经验

- **程序化合规检查的价值**：本轮 6 类缺陷中 3 类（AGENTS.md 树腐化、术语违规、时序倒挂）由 `npm run check` 当场拦截并给出修复方向——hook 机制（compliance-self-check）与 check CLI 的互补：hook 在 Stop 时提示，check 给出精确的违规点与修复路径
- **eve 可观测性启示**：trace 不该耦合 agent loop——"hook 记录 + CLI 消费"是 provider 模式的最小落地，将来加 provider（如 OTel）不碰主循环
- **零侵入的边界**：加事件载荷（ctx）是数据契约演进（开闭原则），不等于侵入主循环——hook 依然只观察

## 遗留（P2–P5 待续）

- ~~P2 trace hook（栈重建 + 落盘）+ agent.ts/llm.ts 剥离 + 删 src/trace/~~ ✅
- ~~P3 built-in-cli/trace/（ls / show / help --json）~~ ✅
- ~~P4 compliance 双端（loader compatible + compat.ts + check.mjs 双模式 + 副本合并）~~ ✅
- ~~P5 文档收敛（README/hook-spec/spec）+ 测试补齐~~ ✅（hooks 36 测试全绿，check 14 项 0 错误）
- hooks.test.ts 运行方式待确认（test/ 目录 vs src/hooks/ 内）→ ✅ 经 `npm test`（test/run-all.ts 汇总）跑通

# 审查报告：2026-08-14 cerebellum-hook-event-driven（openhandstools-reviewer）

> 创建日期: 2026-08-14 12:20
> 场景: plan 53（小脑输入输出化 + hook 事件驱动）coder 实现后对抗式审查——openhandstools-reviewer 对照 spec 决策表/design 终态/plan 验收/agent.md 纪律逐条验证。
> 结论: **需修复后通过**——2 违规（核心决策未结构性落地）+ 5 建议 + 小问题，验证通过项 8 条（hook 检测确定性/事件加工/cu_act 原文注入/唤醒通道/brain-session 共享/模板语义/agent.md 纪律/质量验证）。

## 🔴 违规（必须修）

### 1. 决策「小脑纯执行器无结论」未结构性落地——cu_act 复用 `run()` 无法保证"执行一次"

- 证据：cu_act = `c.run({instruction})`；`run()` 是完整自主 agent loop（注入 prompt → 小脑自主循环执行 screen_* 直到模型自产 final response），内部无"执行一次工具调用即停"机制
- 后果：连续动作场景下小脑 RUNNING 时 cu_act 断言 IDLE 抛错 → 事件驱动闭环断链（spec §待办"连续动作边界"未定稿就被实现"悄悄解决"）
- 修复：① cu_act 对 RUNNING 兜底（resume 语义）；② hook 侧小脑完成首个 screen_* 后程序性 sessionCancel 打断（确定性单步执行器语义）；③ 至少登记开放问题 + e2e 实证

### 2. cu_trace「全量回溯」不成立——壳事件搜索只回最近 limit 条且分页被丢弃

- 证据：`sessionEventsSearch` 调 `GET /events/search?limit=` 只返回 items，`next_page_id` 被丢弃；cu_trace 用切片内位置作游标 → seq 1~400 事件对大脑不可达，游标体系与 cu_get_events 错位
- 修复：透传 next_page_id 分页（或按会话长度自适应 limit）；游标与 cu_get_events 对齐；否则登记"最近 100 条"为已知限制

## 🟡 建议（可改进）

3. hook 注入消息缺 thought 归并块（design BrainInjectionMessage.outputSummary 契约窄于实现）
4. plan「连续 N 步无进展熔断」未实现未登记（实现为 1s 节流，语义不同且会丢弃真实完成事件）
5. 节流竞态：maybeInjectBrain 节流检查在 await readBrainSession 之前、lastInjectedAt 之后置位——同 tick 并发可绕过
6. plan Step 6 文档同步未完成（README/AGENTS.md）
7. brain-session.json stale：abort/finish 只删 Map 不删文件——goal 结束后向死会话注入
8. 测试污染真实 ENV.stateDir（handleCall 硬编码，无注入接缝）

## 💭 小问题

9. BrainLinkServerOptions 注入 stateDir 但不注入 brainSessionFile 时默认不跟随（测试接缝语义不自洽）
10. 错误码 `ERR_OPENHANDS_TOOLS_CU_ACT/CU_TRACE` 未登记 agent.md 错误码清单；agent.md「10 工具固定」过期（现 12）
11. HookCompleteSignal.status 字面 "completed" 与运行时 "completed"|"success" 错位
12. cu_trace 壳事件类型映射 mock 自洽，未对真实壳 REST 事件结构验证（e2e 必须核对）
13. hook step 计数跨 goal 不重置（brain-link 长驻单例，"小脑第 N 步"跨目标连续编号）

## ✅ 验证通过项

- hook 检测确定性（仅 screen_* completed/success 触发；agent_thought/state_update/非 screen_* 不触发，单测真实断言）
- 事件加工生效（thought 碎片 2s 归并 + tool_call top-5 摘要，单测断言）
- cu_act 原文注入（非 workflow 全文，单测断言）
- 大脑唤醒通道（sessionPrompt 硬编码 run=true）
- brain-session 共享文件（prod 两侧 ENV.stateDir 一致，读失败静默不阻断）
- e2e-mcp 模板事件驱动语义（单测断言）
- agent.md 纪律（零新依赖/门面单向 import/screen 零 import/resetTaskState 无调用/per-session Map/错误码前缀/env 注入/测试串行）
- 质量验证（tsc/test/check 25/25 全绿，warning 均 baseline 存量）

## 处置

- 违规 1+2 + 建议 3/4/5/7/8 + 小问题 9-13 → 委派 coder 第二轮修复
- 建议 6（README/AGENTS.md 文档同步）→ 主 agent
- 修复后复审 + 端到端复测（pit88 场景）验证

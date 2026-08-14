# 实例 workflow: cerebellum-hook-event-driven — 小脑输入输出化 + hook 事件驱动（大小脑架构重构）

> 创建日期: 2026-08-14 11:30
> 模板: develop-workflow（.agents/skills/develop-workflow/）
> 场景: 2026-08-14 e2e 实证（pit88）暴露小脑自主执行（workflow 注入后自主跑）思考量过大、跑偏（提前找文件）、大脑轮询（cu_get_events）占线。用户拍板架构重构：**小脑 = 纯执行器（输入→输出，无结论）；大脑 = 唯一决策者；控制通道 = hook 事件驱动**（替代 workflow 自主执行 + steer + 大脑轮询）。

## 当前阶段

- 阶段: Design（写 spec 中）→ 下一步 design.md → plan → implement → test → verify
- 推进: `workflow run --file develop --step <阶段> --instance project_develop_docs/instance_workflow/develop/cerebellum-hook-event-driven.md`

## 本任务判据/验收要点

- [ ] spec 登记本轮全部用户拍板决策（决策原话 + 落点）
- [ ] 架构终态: 小脑单动作输入输出（无 workflow 自主循环、无结论）；大脑事件驱动决策；hook 触发（brain-link 程序检测 → 壳注入大脑）
- [ ] design 含 mermaid 图（架构 + 时序）
- [ ] 实现后: brain-link hook 检测单测 + 端到端复测（computer use goal 闭环）——**复测观测走 CronCreate 定时唤醒（pit82：禁后台子 agent/bash sleep 轮询；fire 时主 agent 自己 e2e_observe 看进度，finished 后 CronDelete）**
- [ ] npm run check --strict / npm test / npm run verify 全绿

## 关键决策/上下文（拍板原话，防压缩丢失）

1. **小脑 = 纯执行器**: "小脑不能有结论 小脑只有输入输出 结论是大脑判断的"——小脑收到单动作指令 → 执行 screen_* → 返回结果，无自主判断/无结论
2. **大脑 = 唯一决策者**: "大脑决策要不要做某件事情"——判断小脑输出、决策下一步动作全归大脑
3. **控制通道 = hook**: "我觉得steer这个不行 要hook才行"——事件驱动（程序检测完成信号 → 触发大脑），替代 steer（注入纠偏）与大脑轮询（cu_get_events 拉取）
4. **大脑实时判断**: "为什么要小脑主动汇报 大脑应该实时判断才对啊"——不依赖小脑主动汇报，大脑基于实时事件流判断
5. **大脑可 trace 小脑上下文**: "大脑的工具面应该能trace小脑的所有上下文内容才对"——brain-link 加全量事件历史查询（壳 events/search 封装）
6. **轮询延迟不可接受**: "30s是不是太久了"——实际 EVENT_TIMEOUT_MS=10s（watchdog 30s 上限），事件到达即时返回；但轮询机制本质 = 大脑节奏驱动，hook = 事件驱动（即时）

## 架构落点（讨论结论）

- 小脑: `cu_run` 改单动作指令语义（或新增 `cu_act`）——注入"下一步做什么"，小脑执行完即回事件流
- hook 宿主: brain-link 服务（已订阅小脑事件 attachEventSink）→ 检测完成信号（确定性: screen_* tool_call completed）→ 壳 `sessionPrompt`（POST /api/conversations/{id}/events, run=true 自动唤醒大脑，已确认端点）注入大脑决策请求
- 大脑: 被注入 → LLM 决策（判断输出 → 决定下一步/要不要做 X）→ cu_run/cu_act 下发
- 事件加工: brain-link 侧 agent_thought 碎片归并 + tool_call 输出摘要（确定性，不给大脑拼图）
- cu_trace: 大脑回溯小脑全量上下文（壳 events/search 封装，与 e2e_events 同源）

## 技术事实（已取证）

- 壳注入端点: `POST /api/conversations/{id}/events`（sessionPrompt, role=user + run=true 自动触发 agent loop）— transport-openhands.ts:125-130
- brain-link 事件缓冲: attachEventSink onEngine/onSignal → seq 递增环形 200（brain-link.ts:137-147）; longPollEvents after 增量 + watchdog（EVENT_TIMEOUT_MS=10s, EVENT_WATCHDOG_MS=30s）
- 小脑工具面 13 个 screen_*（无汇报类工具）
- 事件类型已定义但无触发源: engine.stage_report / engine.output（types.ts:177-178）
- e2e_result 拿的是大脑 final_response（非小脑）— e2e 工具面归属正确

## 待确认项

- [ ] hook 触发后大脑 goal 循环（官方 iteration）与注入消息的协同边界（注入打断 active goal 官方语义）
- [ ] cu_act vs cu_run 单指令改造选型（新增原语 vs 复用改造）
- [ ] 完成信号严格定义（防 hook 风暴：agent_thought 不触发，仅 screen_* completed）

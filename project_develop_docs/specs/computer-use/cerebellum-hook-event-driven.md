# cerebellum-hook-event-driven — 小脑输入输出化 + hook 事件驱动（大小脑架构）

> 创建日期: 2026-08-14 11:35
> 场景: 2026-08-14 e2e 实证（pit88）暴露当前"小脑按 workflow 自主执行 + 大脑轮询观察"架构的结构性问题——① 小脑思考量过大（搭屏第一步 26 窗口逐个 LLM 分析，seq 900+ 未完成）；② 小脑自主执行跑偏（三分屏确认前就进入"找文件"逻辑）；③ 大脑轮询（cu_get_events 长轮询）占线且事件发现靠大脑自觉。用户拍板重构：**小脑 = 纯执行器（输入→输出，无结论）；大脑 = 唯一决策者；控制通道 = hook 事件驱动**。

## 业务场景

大小脑协作从"大脑注入 workflow 全文 → 小脑自主跑完 + 产出结论 → 大脑验收"改为"**大脑单动作决策 → 小脑执行一步 → hook 事件触发大脑 → 大脑再决策**"的事件驱动闭环。小脑不再有自主判断与结论，结论（判断结果、要不要做某件事）只在大脑侧；控制由事件驱动（hook 程序检测完成信号触发大脑），替代 steer 注入纠偏与大脑轮询。

## 功能范围

### 什么要做

1. **小脑输入输出化**：小脑收到**单个动作指令**（下一步做什么）→ 执行 screen_* → 结果回事件流。取消 workflow 全文自主执行循环；取消小脑"结论"语义（小脑不判断"做完了没/对不对"）
1b. **小脑确定性执行（2026-08-14 用户拍板，推翻"小脑 = LLM 执行器"）**：cu_act 执行不再文本注入小脑 LLM 理解执行——**brain-link 直接调 screen-tools（8123）**执行原子动作，结果直接注入大脑（成功/失败/超时）；小脑 kimi acp 会话**暂留不注入文本**（身份保留，后续稳定后清理）；hook 信号源 = brain-link 直接调用的结果（不再依赖小脑会话 WS 事件流检测完成信号）；小脑执行链路无 LLM、无思考、无 token 消耗
2. **hook 事件驱动**：brain-link 程序**检测小脑完成信号**（确定性：screen_* tool_call completed / 会话状态变化）→ **注入大脑决策请求**（agent-server 会话注入，run=true 自动唤醒大脑）
3. **大脑决策循环**：大脑被注入唤醒 → 判断小脑输出 → 决策下一步动作（要不要做某件事/做什么）→ 下发小脑单动作指令
4. **事件加工**：brain-link 侧确定性加工小脑事件——agent_thought 碎片归并成完整思考块、tool_call 输出摘要化（不给大脑拼图/塞原始数据）
5. **cu_trace（大脑回溯通道）**：大脑可查询小脑会话全量事件历史（agent-server 事件搜索封装，与观测通道同源），支持游标/类型过滤——回溯"小脑为什么这么走"

### 什么不做（Out of Scope）

- 不做小脑"结论/自主判断"能力——取消 workflow 自主执行语义，小脑回归纯执行器
- 不做 dsh 式 next-step 注入（协议不支持，见术语表 steer 词条）——**steer 实现为"打断式运行时纠偏"（近似）**：prompt 注入（sessionPrompt run=true 自带打断）+ goal/resume 恢复（2026-08-14 用户拍板，双实测定稿）
- 不改造 agent-server 本体——复用现有会话/事件流/消息注入能力（agent-server 是通用 agent 抽象，不耦合大小脑业务）
- 不引入新外部依赖
- ~~不把小脑替换为纯脚本/确定性执行器——小脑仍是 LLM 执行器（屏幕语义理解不可替代），只是无决策权~~（**2026-08-14 推翻，用户拍板：小脑改确定性执行**——见 §功能范围 1b + 核心决策；小脑 kimi 会话暂留不注入文本，brain-link 直接调 screen-tools）
- 不改变大脑工具面的职责边界（决策 + 控制，不直接感知屏幕）

## 约束

- 大脑不直接感知屏幕（无 screen_* 工具），决策依据 = hook 注入的小脑输出（事件加工后的摘要）
- 小脑工具面保持 screen_* 白名单（禁 bash 作弊路径，物理防捷径）
- hook 触发必须**确定性**（程序检测完成信号，不依赖小脑自觉汇报、不依赖大脑轮询发现）
- 完成信号定义严格：仅 screen_* 工具调用 completed 触发；agent_thought 碎片等不触发（防 hook 风暴）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 小脑形态 | **小脑 = 纯执行器**：输入（单动作指令）→ 输出（执行结果回事件流），**无结论、无自主判断** | "小脑不能有结论 小脑只有输入输出 结论是大脑判断的"——2026-08-14 e2e 实证小脑自主执行思考量过大/跑偏 | §功能范围 1 |
| 决策归属 | **大脑 = 唯一决策者**：判断小脑输出、决策"要不要做某件事"/下一步动作 | "大脑决策要不要做某件事情"——决策权全在大脑，小脑不参与判断 | §功能范围 3 |
| 控制通道 | **hook 事件驱动**（程序检测完成 → 触发大脑），替代 steer 与大脑轮询 | "我觉得steer这个不行 要hook才行"——事件触发自动响应，不靠注入纠偏/轮询拉取 | §功能范围 2 |
| steer 实现 | **steer = 打断式运行时纠偏（近似实现）**：prompt 注入（sessionPrompt run=true 自带打断）+ goal/resume 恢复——hook 触发大脑的执行机制 | "要不你steer一下大脑呢"→"steer我记得有代码实现啊"→用户拍板参考 followup 新加 steer_start；双实测：直接注入→finished→resume→running 恢复成功（c742a29b）；stop→注入→resume 失败（bff66e4a，stop 弄死 agent）——**不用 stop/cancel，用注入自带打断 + resume 恢复** | §功能范围 2 + 术语表 |
| 信息接收 | **大脑实时判断**，不依赖小脑主动汇报 | "为什么要小脑主动汇报 大脑应该实时判断才对啊"——汇报靠小脑自觉不可靠；监督 = 大脑主动观测实时事件流 | §功能范围 4 |
| 监督信息面 | **大脑可 trace 小脑所有上下文**（全量事件历史） | "大脑的工具面应该能trace小脑的所有上下文内容才对"——判断"为什么这么做"需要完整依据 | §功能范围 5 |
| 轮询延迟 | 轮询机制不可接受（事件发现靠大脑节奏），hook 事件驱动即时 | "30s是不是太久了"——实测 EVENT_TIMEOUT_MS=10s、事件到达即时返回，但轮询本质 = 大脑节奏驱动；hook = 事件驱动即时触发 | §功能范围 2 |
| 大脑运行载体 | **纯注入驱动（弃 goal 循环，方案 C，2026-08-14 三测实证定稿）**：大脑 = 普通会话（非 goal loop），注入（sendMessage run=true）即唤醒跑一轮——运行中注入 = supersede 打断（实时 steer）、歇着注入 = 启动新 run；结论由大脑自主判断输出 JSON（final_response 承载） | "消息注入成功了 是不是就不需要resume呢"→"那也不需要stop了"——三轮复测实证：注入与 goal loop 天生互斥（send_message 无条件 stop_goal_loop，event_service.py:702 实证），goal loop 死则结论验收（judge）缺失、大脑停在"等待 hook"；注入本身能唤醒 finished 会话（第三轮 13:43:47 finished→running 实证），resume/stop 全部多余 | §功能范围 2 + 术语表 steer 词条 |
| 动作指令粒度 | **cu_act 结构化 {tool, args}（参考原项目"一步=一个引擎 screen_* 工具调用"粒度标准，2026-08-14 用户拍板）**：大脑决策 = 指定具体工具 + 参数 JSON；小脑只执行传入的原子调用，零判断。**弃自由文本 instruction**——抽象描述（"确认观测页"）把"选工具+填参数"的判断泄漏给小脑，违背"小脑纯执行器"（第四轮实证：小脑收到抽象指令卡住） | "大脑发的搭屏继续指令太抽象 为什么会有这种接口"→"要用什么工具大脑自己不知道吗"——原项目 workflow 每步写死 `screen_perceive {target_hwnd}` 等原子调用，决策方（大脑）本就知道用哪个工具；cu_act 自由文本 = 决策泄漏 | §功能范围 3 + 术语表 |
| 小脑执行形态 | **确定性执行（2026-08-14 用户拍板，推翻"小脑 = LLM 执行器"）**：cu_act {tool, args} → brain-link **直接调 screen-tools（8123）**执行，不经小脑 LLM 文本理解；小脑 kimi 会话暂留不注入；hook 信号源 = 直接调用结果 | "把这个大脑注入小脑工具删了 小脑本身就执行没有决策权"→"删文本注入 小脑改确定性执行"——小脑已降为纯执行器，文本注入（LLM 理解"调用 X"）是多余的一层，且消耗 token、有 LLM 偏差/超时问题（screen_type 人类化间隔超 5s 上限实证）；brain-link 直连 screen-tools = 确定性工程承载（底层已验证的原子动作） | §功能范围 1b |
| 生命周期工具裁剪 | **删大部分生命周期工具（2026-08-14 用户拍板）**：cu_pause/cu_interrupt/cu_resume/cu_abort/cu_confirm/cu_finish/cu_cleanup 删除（小脑无会话 run，无 8 态控制对象）；保留 cu_act（执行）+ cu_status（当前步骤/上次结果）+ cu_trace/cu_get_events（回溯） | "小脑本身就执行没有决策权"——确定性执行后小脑无 LLM run，生命周期控制（pause/interrupt/resume/confirm/finish）失去对象；只留执行 + 观测 | §功能范围 1b |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **最高接缝 = 端到端复测**：e2e_spawn 给 computer use goal → 大脑逐动作决策 → 小脑单步执行（screen_*）→ hook 触发大脑 → 循环至 goal 完成——验收"事件驱动闭环"成立（大脑每步决策、小脑无自主结论）
- **brain-link hook 单测**：mock client + 模拟小脑事件流 → 完成信号（screen_* completed）触发注入大脑（sessionPrompt 调用断言）+ 非完成信号（agent_thought）不触发——hook 检测在此测
- **事件加工单测**：agent_thought 碎片流 → 归并完整思考块断言；tool_call 原始输出 → 摘要化断言——确定性加工在此测
- **cu_trace 单测**：agent-server 事件搜索封装 → 游标/类型过滤断言——回溯通道在此测

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 小脑执行粒度 | workflow 全文自主执行 / 单动作输入输出 | 单动作输入输出 | e2e 实证小脑自主执行思考量过大（26 窗口逐个分析）+ 跑偏（提前找文件）；用户："小脑只有输入输出 结论是大脑判断的" |
| 2 | 小脑结论归属 | 小脑产出 stage_report/output / 大脑判断 | 大脑判断 | 用户："小脑不能有结论"——结论 = 判断结果，判断权归大脑；stage_report/output 事件类型不再由小脑产生 |
| 3 | 控制通道 | 大脑轮询（cu_get_events）/ steer 注入纠偏 / hook 事件驱动 | hook 事件驱动 | 轮询 = 大脑节奏驱动 + 占线（用户："30s是不是太久了"）；steer = 主动注入依赖大脑发现问题（用户："steer这个不行"）；hook = 事件触发自动响应 |
| 3b | steer 实现机制（hook 触发大脑的执行方式） | stop→注入→resume（离线打断）/ 直接注入（run=true 自带打断）→resume / 不实现 | 直接注入 + goal/resume | 双实测（2026-08-14）：直接注入 → finished → resume → running 恢复成功（c742a29b，+2s running、+8s finished）；stop → 注入 → resume 失败（bff66e4a——goal/stop 的 `task.cancel()` 取消 `_goal_loop_task` 时 cancel 传播到进行中 ACP "turn" → agent 不响应 "No response from ACP server"）——**stop/cancel 会弄死 agent，弃用；注入自带打断 + resume 恢复** |
| 4 | 信息接收 | 小脑主动汇报（screen_report）/ 大脑实时判断事件流 | 大脑实时判断 | 主动汇报靠小脑自觉不可靠（LLM 可能忘/失真）；大脑实时判断 = 监督本义（spec 原话"观察 agent-server 事件流 = 信息"） |
| 5 | 监督信息面 | 仅增量事件流 / 全量上下文可回溯 | 全量可回溯 | 判断"为什么这么做"需要完整依据；用户："大脑的工具面应该能trace小脑的所有上下文" |
| 6 | hook 触发宿主 | brain-link 服务内嵌 / 独立 hook 服务 | brain-link 内嵌（初版） | brain-link 已订阅小脑事件流 + 是小脑控制方（下发动作），闭环同侧；独立服务增加进程/接线成本，演进时再拆 |
| 7 | 大脑唤醒 | agent-server 消息注入（sessionPrompt run=true）/ 官方 goal 循环 iteration | agent-server 消息注入 | agent-server 已支持 send_message + run 自动触发 agent loop（会话注入端点已取证）；goal 循环职责收缩为最终验收/完成判定 |
| 8 | 大脑运行载体（方案 C 定稿） | 官方 goal loop（run→judge→followup 循环）/ 纯注入驱动（普通会话，注入即唤醒） | 纯注入驱动 | 三轮复测实证：注入（send_message）无条件 stop_goal_loop（event_service.py:702 `if not _from_goal_loop: stop_goal_loop()`）——注入与 goal loop 天生互斥，goal loop 死了 judge 验收就没了，大脑停在"等待 hook"无结论；而注入本身能唤醒 finished 会话（第三轮 13:43:47 finished→running），且运行中注入 = supersede 打断（实时 steer）。结论 = 大脑自主判断输出 JSON，judge LLM 验收不需要 |
| 9 | 动作指令粒度（cu_act 结构化） | 自由文本 instruction / 结构化 {tool, args} | 结构化 {tool, args} | 第四轮实证：大脑 cu_act 发"搭屏继续：① screen_perceive 确认 DASH 观测页……结合 OCR 内容确认"——抽象描述把"选工具+填参数"的判断泄漏给小脑，小脑收到后卡住（仅 SystemPromptEvent 无动作）。用户："大脑发的搭屏继续指令太抽象 为什么会有这种接口"→"要用什么工具大脑自己不知道吗"。原项目 workflow 粒度标准（SKILL.md:109）"一步 = 一个引擎 screen_* 工具调用"——决策方写死原子调用；cu_act 应接口化该标准：大脑指定 tool+args，小脑只执行 |
| 10 | 小脑执行形态（2026-08-14 二拍） | LLM 执行器（文本注入理解执行）/ 确定性执行（brain-link 直连 screen-tools） | 确定性执行 | 用户："把这个大脑注入小脑工具删了 小脑本身就执行没有决策权"——小脑已降为纯执行器，文本注入（LLM 理解"调用 X"）是多余一层，耗 token + LLM 偏差/超时（screen_type 人类化间隔 52 字符超 5s 实证）；brain-link 直连 screen-tools = 确定性工程承载原子动作；小脑 kimi 会话暂留不注入（降低重构风险，稳定后清理） |

## 接口定义

### 小脑动作指令（cu_act——2026-08-14 二拍：确定性执行，brain-link 直连 screen-tools）

```
cu_act {tool, args}          # 大脑决策：指定 screen_* 工具 + 参数 JSON
  → brain-link 直接调 screen-tools（8123）执行该原子动作（程序调用，不经小脑 LLM）
  → 结果（成功/失败/超时）直接注入大脑决策请求
  → 无小脑 LLM 文本注入（小脑 kimi 会话暂留不注入，稳定后清理）
```

> 二拍前形态（历史参考）：cu_act 文本注入小脑 LLM 理解执行——LLM 黑盒不可控（可能不调工具就结束一轮 → 无完成信号 → 大脑死等），且耗 token、夹带分析文本。确定性执行 = 程序保证"一步 = 一次工具调用"。

### hook 完成信号

```
触发条件（全部满足）：
  - 事件类型 = engine.tool_call，tool_name ∈ screen_* 白名单
  - status = completed（执行完成，非 pending）
不触发：agent_thought / state_update / 非 screen_* 工具
```

### 大脑注入消息格式

```
{role: "user", content: "小脑第 N 步完成。输出摘要: <事件加工后>。请决策下一步动作（要不要做某件事/做什么）。"}
→ agent-server send_message + run=true 自动唤醒大脑 LLM 决策
```

### cu_trace（回溯通道）

```
cu_trace {after?, limit?, type?}   # type 过滤: tool_call / agent_message / state_update / 全部
  → 小脑会话全量事件历史（游标增量 + 类型过滤），与 cu_get_events 增量衔接
```

## 成功标准

- [ ] 小脑无 workflow 自主执行循环——收到的是单动作指令，执行完即回事件流，无自主"结论"产出
- [ ] **小脑确定性执行（2026-08-14 二拍）**：cu_act → brain-link 直接调 screen-tools，不经小脑 LLM 文本注入；工具必然执行（程序调用），结果（成功/失败/超时）确定性注入大脑；小脑 kimi 会话暂留不注入
- [ ] hook 链路可单测：cu_act 执行结果 → 触发注入大脑（直接调用结果，非 WS 事件检测）；小脑 LLM 不再产生"未执行工具即停"的不可控轮次
- [ ] 大脑被注入后决策并下发小脑（决策 → cu_act/cu_run 单动作，闭环可跑通）
- [ ] 事件加工生效：大脑拿到归并后思考块 + 摘要化工具输出（非碎片/原始全量）
- [ ] cu_trace 可回溯小脑全量事件历史（游标 + 类型过滤）
- [ ] 大脑 = 普通会话纯注入驱动（无 goal loop）：spawn 注入初始指令 → hook 注入唤醒决策 → 结论大脑自主判断输出 JSON（final_response）——**弃 goal 循环，resume/stop 全部移除**
- [ ] 端到端复测：e2e_spawn computer use goal → 大脑逐动作决策驱动小脑 → 大脑输出结论 JSON（原 pit88 场景 mermaid 检测）
- [ ] npm run check --strict / npm test / npm run verify 全绿

## 待办/开放问题

- [x] hook 触发后官方 goal 循环（iteration）与注入消息的协同边界——注入打断 active goal 是官方语义，goal 循环职责收缩为最终验收/完成判定，需 design 定稿
- [x] cu_act 新增原语 vs cu_run 单指令改造——选型在 design 定（倾向 cu_run 单指令语义复用，少增工具面）
- [x] 完成信号对"连续动作"的边界（一次注入 = 一个动作，动作间大脑决策——确认无"批量动作"场景）
- [ ] **steer 实现机制定稿登记（2026-08-14 补充）**：打断式运行时纠偏 = prompt 注入 + goal/resume 恢复（双实测）；落地 steer_start 命令（openhands-mcp 命令面，参考 followup.ts 形态）；brain-link hook 注入大脑改走 steer 机制（不再裸 sessionOps.sendMessage）——实现后端到端复测验证

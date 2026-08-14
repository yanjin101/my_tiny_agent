# Plan: 53-cerebellum-hook-event-driven — 小脑输入输出化 + hook 事件驱动

> 创建日期: 2026-08-14 11:55
> 场景: 2026-08-14 e2e 实证（pit88）后用户拍板大小脑架构重构——小脑降为纯执行器（单动作输入输出，无结论），大脑唯一决策者，控制通道 hook 事件驱动（程序检测完成信号 → 注入大脑决策请求），替代 workflow 自主执行 + 大脑轮询。
> 状态：已完成（Step 16 端到端复测结论 JSON 输出成功；hook 卡住 7 分钟为遗留——pit91 已落盘 devlogs，根因诊断由大脑工具修复 plan 承接）
> 关联 spec: project_develop_docs/specs/computer-use/cerebellum-hook-event-driven.md
> 关联 design: project_develop_docs/designs/computer-use/cerebellum-hook-event-driven.md
> Blocked by: 无——可立即开工

## 变更范围

- 新增/修改文件：
  - `src/openhands-tools/brain-link.ts`：① 事件加工（agent_thought 碎片归并 + tool_call 摘要）；② hook 检测（完成信号 → 注入大脑决策请求，sessionPrompt 自动唤醒）；③ `cu_act` 单动作下发（新增工具面原语）；④ `cu_trace` 全量回溯（壳事件搜索封装）
  - `src/openhands-tools/brain-link.test.ts`：hook 检测 / 事件加工 / cu_trace 单测
  - `src/openhands-tools/e2e-mcp.ts`：大脑闭环指令模板改事件驱动语义（被注入后决策，不再"observe 轮询"）
  - `src/openhands-tools/types.ts`：CuActArgs / HookCompleteSignal / ProcessedEvent / CuTraceArgs 类型（design §类型定义）
  - `src/openhands-tools/README.md`：模块 README 三节同步（端点白名单 + 模块间接线）
  - 测试：hook 检测单测 / 事件加工单测 / cu_trace 单测（放 brain-link.test.ts 或独立文件）
- 不改动：
  - agent-server 本体（复用会话/事件/注入能力，不耦合大小脑业务）
  - screen-tools 工具面（13 个 screen_* 白名单不变）
  - 小脑会话形态（ACP 会话保留——小脑仍是 LLM 执行器，只取消决策权/结论语义）
  - e2e 工具面语义（主 agent 观测：spawn/observe/intervene/result 归属不变）
  - 官方 goal 循环机制（职责收缩为最终验收，机制不改）

## 验收标准（必填，可验证）

- [x] `cu_act {instruction}` 单动作下发小脑：小脑执行一次 screen_* → 结果回事件流，无 workflow 自主循环、无自主结论产出（实现：dispatchSingleAction 状态兜底 + hook 完成信号后 interrupt 打断——单步执行器结构性保证）
- [x] hook 检测确定性：screen_* tool_call completed → 注入大脑决策请求（sessionPrompt 调用，run=true 唤醒）；agent_thought / state_update / 非 screen_* → 不触发（防 hook 风暴，单测断言）
- [x] 事件加工生效：大脑拿到归并后思考块 + 摘要化工具输出（thought 碎片 2s 归并 + tool_call top-5 摘要，单测断言）
- [x] `cu_trace {after?, limit?, type?}` 返回小脑全量事件历史（壳分页 next_page_id 翻页 + 类型过滤；游标 = 壳事件列表位置，与 cu_get_events 本地 seq 不互通——注释登记）
- [x] e2e-mcp 大脑闭环指令模板为事件驱动语义（大脑被注入后决策，决策 → cu_act 下发）
- [x] **steer_start 打断式运行时纠偏（Step 7 新增）**：openhands-mcp 命令面 steer_start（参考 followup.ts 形态）——prompt 注入（sessionPrompt run=true 自带打断）+ goal/resume 恢复；brain-link hook 注入大脑改走此机制；**不用 stop/cancel**（双实测：直接注入→resume 成功 c742a29b / stop→注入→resume 失败 bff66e4a）
- [x] **方案 C：纯注入驱动（Step 8 新增，2026-08-14 三轮复测实证定稿）**：大脑 = 普通会话（非 goal loop），注入（sendMessage run=true）即唤醒跑一轮——运行中注入 = supersede 打断（实时 steer）、歇着注入 = 启动新 run；结论由大脑自主判断输出 JSON（final_response 承载）；**弃 goal 循环**（注入无条件 stop_goal_loop 与 goal loop 天生互斥，event_service.py:702 实证）；resume/stop 全部移除（steer_start 返回 {injected, status} 无 resumed）
- [x] 端到端复测（pit88 场景）：e2e_spawn computer use goal → 大脑逐动作决策驱动小脑 → 大脑输出结论 JSON（2026-08-15 复测 139998f3：29 步 cu_act 决策驱动 + 复盘三写点 + 结论 JSON 输出；**遗留：第 26 步后 hook 注入卡 7 分钟——pit91，根因诊断由大脑工具修复 plan 承接**）
- [x] npm run check --strict / npm test / npm run verify 全绿（2026-08-14 修复后 verify EXIT=0）

## 偏离登记（审查修复后，plan 原始 vs 实现）

- 「连续 N 步无进展熔断」实现为：连续 3 步注入摘要无变化 → 停注入 + 日志（保留 1s 节流，改为 pending 合并——窗口内完成信号并入最近注入，只降频不丢关键完成事件）
- 节流窗口内最后一个无后续信号的完成事件不补注（大脑可 cu_trace 自查——注释登记为已知限制）
- cu_trace 游标非绝对 seq（壳 events/search 无数值 seq，事件 id 为 UUID）——用壳事件列表位置，注释登记

### Step 14 偏离（2026-08-14 实施后登记）

- **run 分支加 `c.resetTaskState()`（镜像 stale 复位）**：pit89 场景镜像停在 RUNNING + 壳 finished 时，`c.run()` 因状态机断言"必须 IDLE"抛错，"壳 finished → run 注入分支"无法真实执行。补丁：run 分支内先复位 stale 镜像回 IDLE（保留 session_id 复用同一小脑会话）——让"不再静默吞动作 + 真实下发"成立，"镜像不参与分支决策"贯彻到底
- **404 不特判（按指令"抛错不静默"）**：设计写"会话不存在（404）→ IDLE 走 run"，实现按实施指令——sessionGet 失败（含 404）抛 `ERR_OPENHANDS_CLIENT_TRANSPORT`。后续如需 404 → 建新会话特判，需在 sessionGet 区分状态码（未做，登记为已知边界）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准）
- [x] 对抗式审查已执行（审查报告落盘 audits/，结论回填 plan）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（用户拍板 2026-08-14，spec 登记 7 条决策原话）
- [x] design 已确认（用户拍板，design 含架构/时序 mermaid + 类型先行）

## 分步执行

### Step 1: 事件加工（brain-link 侧确定性：thought 归并 + tool_call 摘要）

- 文件：`src/openhands-tools/brain-link.ts` + `types.ts`
- 改动：新增 ProcessedEvent 类型；attachEventSink 的 record 里加加工管线——agent_thought 碎片按时间窗归并成 thought_block、tool_call raw_output 摘要化（截断/结构提取，如窗口列表只留 top-N 候选）
- 验证：单测——碎片流 → 归并块断言；26 窗口原始输出 → 摘要断言
- 回滚方式：git revert 该步 commit

### Step 2: hook 检测 + 注入大脑

- 文件：`src/openhands-tools/brain-link.ts` + 测试
- 改动：完成信号判定（engine.tool_call, tool_name ∈ screen_* 白名单, status=completed）；触发后 sessionPrompt(大脑会话, BrainInjectionMessage)（run=true 自动唤醒）；**大脑会话 id 获取 = 共享状态文件**（e2e-mcp spawn 大脑时写 `${ENV.stateDir}/brain-session.json`{sessionId, at}，brain-link hook 读——brain-link target 只有 cerebellum，无大脑引用，跨服务经共享文件解耦）；防风暴（agent_thought 不触发；连续 N 步无进展熔断）
- 验证：单测——模拟事件流，screen_* completed → sessionPrompt 调用断言；agent_thought → 不调用
- 回滚方式：git revert 该步 commit

### Step 3: cu_act 单动作下发

- 文件：`src/openhands-tools/brain-link.ts` + `types.ts`
- 改动：新增 cu_act 工具（CuActArgs {instruction}）——注入小脑单动作指令（复用会话 prompt 注入机制），非 workflow 全文；小脑执行一次即回事件流
- 验证：单测——cu_act 调用 → 小脑会话注入单指令断言；工具面 tools/list 含 cu_act
- 回滚方式：git revert 该步 commit

### Step 4: cu_trace 全量回溯

- 文件：`src/openhands-tools/brain-link.ts` + `types.ts`
- 改动：新增 cu_trace 工具（CuTraceArgs/Result）——封装壳事件搜索（与 e2e_events 同源端点），游标 + 类型过滤，返回 ProcessedEvent[]
- 验证：单测——mock 壳搜索 → 游标/过滤断言
- 回滚方式：git revert 该步 commit

### Step 5: e2e-mcp 大脑闭环指令改事件驱动语义 + 大脑会话状态落盘

- 文件：`src/openhands-tools/e2e-mcp.ts`
- 改动：GOAL_INSTRUCTION_TEMPLATE 闭环段——从"observe（cu_get_events 长轮询）"改为"被 hook 注入后决策（判断小脑输出 → 决策下一步 → cu_act 下发）"；收尾协议保留；**spawn 成功时写 `${ENV.stateDir}/brain-session.json`{sessionId, at}（hook 注入大脑的会话 id 来源）**
- 验证：模板内容断言（单测或 grep）；状态文件落盘断言；端到端复测
- 回滚方式：git revert 该步 commit

### Step 6: 测试 + 文档同步

- 文件：测试文件 + `src/openhands-tools/README.md` + AGENTS.md
- 改动：全部单测绿；README 三节同步（cu_act/cu_trace 端点白名单 + hook 接线）；AGENTS.md 结构树/描述同步
- 验证：npm run check --strict / npm test / npm run verify 全绿
- 回滚方式：git revert 该步 commit

### Step 7（2026-08-14 追加，用户拍板）: steer_start 打断式运行时纠偏

- 背景：端到端复测暴露 hook 注入打断 goal 后大脑不持续（injectBrain 裸 sendMessage 无 resume 恢复）；受控实测定稿 steer 机制——**prompt 注入（run=true 自带打断）+ goal/resume 恢复**（双实测：c742a29b 直接注入→finished→resume→running 恢复成功；bff66e4a stop→注入→resume 失败——stop 的 task.cancel() 弄死进行中 ACP "turn"，"No response from ACP server"）。用户拍板：steer 语义 = 运行时纠偏，参考 followup 新加 steer_start，难度不大
- 文件：
  - `src/openhands-mcp/commands/steer.ts`（新增，参考 followup.ts 形态——CliCommand 注册进 registry.ts）
  - `src/openhands-client/types.ts`：SessionOps 加 `promptInject`（任意会话 prompt 注入 run=true，语义对齐 sendMessage 但显式"打断唤醒"）+ `goalResumeAny`（任意会话 goal/resume，不经状态机）
  - `src/openhands-client/commands.ts`：sessionOps 实现补两个方法（transport 直通：sessionPrompt / sessionGoalResume）
  - `src/openhands-tools/brain-link.ts`：injectBrain 改走 steer 机制——prompt 注入 + 状态检查（finished → goalResumeAny 恢复）；不再裸 sendMessage
  - 测试：steer.test.ts（命令注册 + 注入调用断言 + resume 恢复分支）+ brain-link.test.ts 注入分支更新
- 语义：`steer_start {session, content}`——向指定会话注入消息并唤醒（打断式运行时纠偏）；若会话 goal 已 finished → goal/resume 恢复持续运行
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；端到端复测（hook 注入后大脑持续决策，不再"跑几秒又 finished"）
- 回滚方式：git revert 该步 commit

### Step 8（2026-08-14 追加，方案 C——三轮复测实证定稿，用户拍板）: 弃 goal 循环，纯注入驱动

- 背景：三轮端到端复测实证——注入（send_message）无条件 stop_goal_loop（event_service.py:702 `if not _from_goal_loop: await self.stop_goal_loop()`），注入与 goal loop 天生互斥；goal loop 死后 judge 验收缺失、大脑停在"等待 hook"无结论；而注入本身能唤醒 finished 会话（第三轮 ff477271 13:43:47 finished→running），运行中注入 = supersede 打断（实时 steer）。用户拍板（"消息注入成功了 是不是就不需要resume呢"→"那也不需要stop了"）：**大脑 = 普通会话纯注入驱动，弃 goal 循环，resume/stop 全部移除，结论由大脑自主判断输出 JSON**。
- 文件：
  - `src/openhands-tools/e2e-mcp.ts`：spawn 去 goalStart → sessionNew + sessionPrompt 注入初始指令（普通会话）；GOAL_INSTRUCTION_TEMPLATE 加"每次被注入后：若判断已达成验收标准 → 直接输出结论 JSON；未达成 → cu_act 下发下一步"；stop_goal 不动（goalStop 对普通会话是 no-op 无害）
  - `src/openhands-tools/brain-link.ts`：injectBrain 删 goalResumeAny 块（注入即唤醒，无 goal loop 要恢复）
  - `src/openhands-mcp/commands/steer.ts`：steer_start 去 goalResumeAny/resumed 字段（返回 {injected, status}；普通会话 goalResumeAny 报 no_resumable_goal）
  - 测试：e2e-mcp.test.ts（spawn 无 goalStart 断言 + 模板结论语义）、brain-link.test.ts（注入后无 resume 调用断言）、steer.test.ts（无 resumed 字段）
- 语义：大脑闭环 = 纯注入驱动——spawn 注入初始指令（start）→ 小脑动作 → hook 注入唤醒大脑（finished 会话 = 启动新 run）→ 大脑判断：未达成 → cu_act 下发 / 达成 → 输出结论 JSON → e2e_result 从 final_response 解析
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；第四轮端到端复测（pit88 场景：大脑逐动作决策驱动小脑 → 输出结论 JSON）
- 回滚方式：git revert 该步 commit

### Step 9（2026-08-14 追加，用户拍板）: cu_act 结构化 {tool, args} + schema 约束

- 背景：第四轮复测实证——大脑 cu_act 发自由文本抽象指令（"搭屏继续：① screen_perceive 确认 DASH 观测页……结合 OCR 内容确认"），把"选工具+填参数"的判断泄漏给小脑，小脑收到后卡住（仅 SystemPromptEvent 无动作）。用户："大脑发的搭屏继续指令太抽象 为什么会有这种接口"→"要用什么工具大脑自己不知道吗"→"最好写个工具的schema 利用cordis插件配置schema"。原项目 workflow 粒度标准（SKILL.md:109）"一步 = 一个引擎 screen_* 工具调用"——决策方写死原子调用。**cu_act 应接口化该标准：tool 枚举 + args schema 都来自 screen-tools 单一事实源，大脑指定工具+参数，小脑只执行**。
- 文件：
  - `src/openhands-tools/types.ts`：`CuActArgs` 改结构化——`{tool: string; args: Record<string, unknown>}`（弃 instruction 自由文本）；注释登记"tool ∈ screen-tools EXPOSED_TOOL_NAMES，args 按 ScreenToolSchema 校验"
  - `src/openhands-tools/brain-link.ts`：cu_act 工具定义（约 140 行）inputSchema 改 `{tool: string enum 13 个, args: object}`；description 更新；`dispatchSingleAction`（约 439 行）签名改 `(ctx, tool, args)`——注入小脑的指令 = 渲染成"调用 `{tool}` 参数 `{JSON(args)}`"的确定性单动作（小脑零判断）；错误码 ERR_OPENHANDS_TOOLS_CU_ACT 更新（tool 必填/args 校验）
  - `src/screen-tools/types.ts`：确保导出 `EXPOSED_TOOL_NAMES` + 单工具 schema 查询（如 `getScreenToolSchema(name)`——若不存在则加，供 brain-link import 校验 tool 合法 + args 必填字段）
  - 测试：brain-link.test.ts（cu_act 结构化入参 → 注入小脑消息断言：含 tool + args JSON；非法 tool 拒绝）+ types 单测
- 语义：`cu_act {tool, args}`——大脑决策指定工具+参数（确定性），小脑只执行该原子调用（零判断）；tool 枚举/args 校验 = screen-tools schema 单一事实源（声明式，cordis 插件配置 schema 思路）
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；第五轮端到端复测（大脑 cu_act 下发确定性工具调用，小脑不卡住）
- 回滚方式：git revert 该步 commit

### Step 11（2026-08-14 追加，用户拍板）: 小脑 max_iterations=1 实现"一步一停"（壳层确定性）

- 背景：第六轮复测暴露——去掉 interrupt 后小脑**自主多步**执行（14:50:37-14:51:30 连续 6 个 screen_*），非"一步一停"；LLM 收到"调用 X"后自己继续（指令措辞约束不可靠）。用户："小脑怎么一步一停"。查壳实证：`local_conversation.py:1935` `if iteration >= self.max_iteration_per_run: break`——**一个 iteration = 一次 agent.step（一次 LLM 决策 + 一次工具调用）**；`StartConversationRequest.max_iterations`（models.py:138）会话创建时传入，透传到 `max_iteration_per_run`（event_service.py:1059）。**小脑会话 max_iterations=1 → 每次 run 只执行 1 步（1 个工具调用）就停**——壳层硬约束，确定性，无需 interrupt（无竞态）。
- 文件：
  - `src/openhands-client/transport-openhands.ts`：`sessionNew` 请求体加 `max_iterations`（opts 透传，默认不传 = 壳默认 500）
  - `src/openhands-client/types.ts`：`sessionNew` opts 加 `maxIterations?: number`；SessionOps.newSession 同
  - `src/openhands-client/commands.ts`：sessionOps.newSession 透传 maxIterations；`run()`/`goalStart` 的 sessionNew 调用处按需透传（小脑会话传 1，大脑会话不传）
  - `src/openhands-tools/brain-link.ts`：`dispatchSingleAction` / `cu_run` 的 sessionNew（或复用会话时首次创建）传 `maxIterations: 1`（小脑 = 单步执行器）；注释"壳层一步一停（Step 11）——每次 run 只执行 1 步，完成即停，hook 注入大脑"
  - 测试：transport-openhands.test.ts（sessionNew 请求体 max_iterations 断言）、brain-link.test.ts（小脑会话 maxIterations: 1 断言）
- 语义：小脑会话 `max_iterations=1`——cu_act/cu_run 下发后小脑 run 只执行 1 步（1 个工具调用）→ tool_call completed → run 停止（ERROR/FINISHED，事件流有完成信号）→ hook 注入大脑 → 大脑决策 → 再下发。**壳层确定性"一步一停"，无 interrupt、无竞态、不靠 LLM 自觉**
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；第七轮端到端复测（小脑每步只执行 1 个 screen_*，无自主多步，闭环推进）
- 回滚方式：git revert 该步 commit

### Step 12（2026-08-14 追加，用户拍板）: 删 cu_run——大脑工具面唯一下发通道 = cu_act（原子步骤）

- 背景：用户"为什么会有cu_run这个工具"——cu_run 是旧架构（workflow 全文注入 → 小脑自主执行 + 产结论）残留，与 plan 53 拍板（小脑纯执行器、无结论、大脑唯一决策者）**直接冲突**（pit88 原罪）。第七轮实证 max_iterations=1 限交互轮（ACP 一次 prompt 往返）不限工具数（kimi ACP 一轮内自主多工具，acp_agent.py `accumulated_tool_calls`），"一步一停"正解 = **大脑拆原子步骤逐个 cu_act 下发**（原项目 workflow 粒度标准"一步 = 一个引擎 screen_* 工具调用"）。删 cu_run → 大脑工具面唯一下发通道 = cu_act，抽象路径彻底堵死。
- 文件：
  - `src/openhands-tools/brain-link.ts`：删 cu_run 工具定义（约 77-90 行）+ callCerebellum 的 cu_run 分支（约 648-682 行）+ 路由白名单 cu_run（约 635 行）；`dispatchSingleAction` 保留（cu_act 唯一下发通道）
  - `src/openhands-tools/e2e-mcp.ts`：GOAL_INSTRUCTION_TEMPLATE 删"搭屏 = cu_run 小脑执行搭屏 workflow"引导，改"搭屏 = 拆原子 screen_* 步骤逐个 cu_act 下发（每步一个原子调用，判断由大脑做）"；"介入用 cu_abort + cu_run"改"介入用 cu_abort + cu_act"
  - `src/openhands-tools/computer-use-user-interact.ts`：搭屏 workflow 内容生成改原子级（参考原项目阶段 0a：每步一个 screen_* 调用 + 参数，如 screen_window_title {hwnd} / screen_act {hwnd} / screen_hotkey {hwnd, keys} / screen_perceive {target_hwnd}）——或模板引导大脑 cu_act 逐步；删 cu_run 引用
  - `.mypi/temp/workflow-three-screen-v1.md`：搭屏 workflow 改原子级（或废弃——搭屏改 cu_act 逐步后 workflow 不再注入）
  - 测试：brain-link.test.ts（删 cu_run 相关用例）、e2e-mcp.test.ts（模板无 cu_run 断言）
- 语义：大脑工具面唯一下发通道 = `cu_act {tool, args}`（原子单动作）；搭屏 = 大脑拆原子 screen_* 步骤逐个 cu_act 下发（判断/选参归大脑，小脑只执行）；无 cu_run（无 workflow 全文注入 → 无小脑自主执行/产结论）
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；第八轮端到端复测（搭屏 = 大脑 cu_act 逐步下发，小脑一步一停，闭环到结论 JSON）
- 回滚方式：git revert 该步 commit

### Step 13（2026-08-14 追加，第八轮根因修复）: 大脑 cu_act 后立即结束本轮 run() + hook 注入前查大脑状态

- 背景：第八轮复测实证——大脑下发 cu_act 后 kimi **继续推理不结束本轮**（22:01:44→49 持续 5s+ Streaming，最后推理到 "No — discipline"），hook 注入（22:01:49.633）撞上 busy → 壳 supersede→interrupt（event_service.py:717-727，`_mark_running_acp_prompt_superseded` :750——in-flight prompt 未消费最新消息 → 打断）→ kimi ACP 收到 session cancel → 0 token 空完成 "(No response from ACP server)"（stats prompt_tokens=0）。对照：c742a29b（IDLE 注入干净路径成功）/ bff66e4a（busy stop 弄死同症状）。**steer 与 hook 同通道**（都走 sessionOps.sendMessage run=true，steer.ts:54 注释"running 打断 supersede"）——非"API 不对"，是**注入时机**问题：大脑 IDLE 时注入永远成功，busy 时任何打断都弄死 kimi。
- 文件：
  - `src/openhands-tools/e2e-mcp.ts`：GOAL_INSTRUCTION_TEMPLATE 闭环流程第 2 步加**硬纪律**——"每个 cu_act 下发后，立即以一行 `[AWAIT_CEREBELLUM] 已下发第 N 步：{tool}` 作为最终回复**结束本轮 run()**（禁止继续调用工具/推理下一步）；等待'小脑第 N 步完成'注入消息唤醒后再判断/决策"。大脑本轮 run() 在下发后立即结束 → 注入永远落 IDLE 窗口 → 干净路径
  - `src/openhands-tools/computer-use-user-interact.ts`：搭屏模板同步同纪律（buildComputerUseGoalInstruction 的步骤循环段）
  - `src/openhands-tools/brain-link.ts`：`injectBrain` 注入前查大脑会话 execution_status（确定性检查）——RUNNING（busy）→ **延迟重试不注入**（500ms 间隔 ≤10s，仍 busy 挂 pending 等下一完成信号合并）；IDLE/PAUSED/FINISHED → 注入。防大脑不听话（本轮 run() 未结束）时仍打断 kimi
  - 测试：e2e-mcp.test.ts（模板含 [AWAIT_CEREBELLUM] 纪律断言）、brain-link.test.ts（injectBrain 状态检查分支：busy 延迟/不注入，idle 注入）
- 语义：**大脑 = step 级响应器**——每轮 run() = 一次决策（下发 1 个 cu_act 或输出结论），下发后立即结束，等待注入唤醒。注入时机全部落 IDLE 窗口，壳 supersede→interrupt 路径永不触发（kimi 不被 cancel）。hook 侧兜底查状态，双保险
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；第九轮端到端复测（大脑下发 cu_act 后本轮 run() 立即结束，hook 注入不再打断，闭环到结论 JSON errHits 非空）
- 回滚方式：git revert 该步 commit

### Step 14（2026-08-14 追加，pit89 根治——用户"打电话"类比拍板）: WS 事件流可靠性（连接常驻 + 自动重连 + 状态权威源）

- 背景：第九轮复测卡死（pit89）——坑 A：WS 异常断开无自动重连（transport-openhands.ts:374 onclose 只清引用）→ state_update/完成信号永久丢失 → 本地镜像 engine.state 滞后；坑 B：`dispatchSingleAction` 用 `c.status()`（本地镜像）判小脑状态（brain-link.ts:436）→ RUNNING 误判 → 走"动作在途"分支 → **吞掉大脑下发动作**（cu_act completed 但小脑没收到）。用户拍板（"就好像打电话 你帮一个人解决问题 要说一句话挂一次电话吗"→"断了是没错 但就不应该关"）：WS 连接应常驻一通到底，异常断开自动重拨。spec/design 见 `project_develop_docs/specs/openhands-client/ws-event-reliability.md` + `designs/openhands-client/ws-event-reliability.md`。
- 文件：
  - `src/openhands-client/transport-openhands.ts`：① `ws.onclose` 加自动重连（scheduleReconnect——1s 指数退避 ≤30s，按引用判断 + `closingWs` 标志区分主动关/异常断；重连 onopen 重发 auth）；② 新增 `sessionGet`（`GET /api/conversations/{id}` → {execution_status}，壳权威状态）
  - `src/openhands-client/types.ts` + `commands.ts`：SessionOps 加 `sessionGet(sessionId): Promise<{execution_status}>`（transport 直通）
  - `src/openhands-tools/brain-link.ts`：`dispatchSingleAction` 状态判断改查壳实时——先读本地 session_id，`sessionGet(session_id)` 取壳 execution_status 判分支（IDLE/FINISHED→run / RUNNING→快照 / PAUSED/WAITING/STUCK/ERROR→resume）；session_id 为 null → IDLE 走 run；sessionGet 失败 → 报错不静默（不回到镜像误判）
  - 测试：transport-openhands.test.ts（onclose 异常断 → 延迟重连 + auth 重发 + 事件恢复；主动 close 不重连；退避上限；sessionGet 映射）、brain-link.test.ts（dispatchSingleAction mock sessionGet finished → run 注入分支）
  - 文档：openhands-client agent.md（纪律补"WS 常驻 + 异常断自动重连"）+ README（端点白名单加 sessionGet）+ openhands-tools README（dispatchSingleAction 状态源说明）
- 语义：WS 事件流 = 会话建立拨通一通到底（电话不挂），异常断自动重拨（自愈）；状态判断以壳实时为权威（本地镜像仅镜像不参与分支决策）——根治"cu_act completed 但小脑没收到"的静默吞动作
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；第十轮端到端复测（第 2 步真正下发小脑执行，闭环推进到结论 JSON errHits 非空）
- 回滚方式：git revert 该步 commit

### Step 15（2026-08-14 追加，用户三拍板）: 小脑确定性执行——cu_act 直接调 screen-tools（删文本注入）

- 背景：第十轮深挖 + 用户洞察——**小脑 LLM 不可控是比 WS 断连更根本的根因**：小脑是 LLM，可能"未执行工具即结束一轮"（max_iterations=1 只限轮数不限"必须调工具"），无 tool_call completed 信号 → 大脑依赖完成信号推进 = 死等（第十轮停滞实证：小脑每次工具后夹带 LLM 分析文本，行为不可预测）。用户三拍板（AskUserQuestion）：① 小脑 kimi 会话**保留只改通道**（暂不取消，降低重构风险）；② **删大部分生命周期工具**（cu_pause/cu_interrupt/cu_resume/cu_abort/cu_confirm/cu_finish/cu_cleanup——无会话 run 后失去控制对象）；③ **修 screen_type 超时**（人类化间隔 60-150ms/字符 × 52 字符 > 5s 上限实证）。spec/design 已更新（`specs/computer-use/cerebellum-hook-event-driven.md` §1b + 决策表 + `designs/computer-use/cerebellum-hook-event-driven.md` 新终态图）。
- 文件：
  - `src/openhands-tools/brain-link.ts`：① cu_act 执行改**直接调 screen-tools（8123）**——brain-link 加 MCP client（http JSON-RPC tools/call，或复用 @modelcontextprotocol/sdk Client + StreamableHTTPClientTransport；先查 src/screen-tools 或 src/tools/builtins/mcp/ 有无可复用 client）；不经小脑 LLM 文本注入；② 删 7 个生命周期工具（cu_pause/cu_interrupt/cu_resume/cu_abort/cu_confirm/cu_finish/cu_cleanup）——工具面 + 路由 + 测试同步删；③ hook 信号源改**直接调用结果**（成功/失败/超时 → 构造决策请求注入大脑），不再依赖小脑会话 WS 事件流检测 tool_call；④ 小脑会话暂留不注入（engine.state/session 机制保留但不再 run）
  - `src/screen-mcp/`（或 screen-tools）：screen_type 超时修——5s 上限提高（如 30s）或长文本自动提速（humanize 间隔压缩），design 后定
  - 测试：brain-link.test.ts 大改（cu_act mock screen-tools 调用断言 + 删工具断言 + hook 直接结果注入）；screen-type 超时单测
  - 文档：openhands-tools README（cu_* 工具面白名单 11→4：cu_act/cu_status/cu_trace/cu_get_events）+ agent.md
- 语义：**小脑执行链路无 LLM**——cu_act {tool, args} → brain-link 程序直接调 screen-tools，工具必然执行（程序调用，无"未执行即停"），结果（成功/失败/超时）确定性注入大脑；小脑 kimi 会话暂留（身份保留，稳定后清理）；大脑工具面 = cu_act（执行）/ cu_status（状态）/ cu_trace、cu_get_events（回溯）
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；第十一轮端到端复测（新架构闭环：大脑 cu_act → brain-link 直调 screen-tools → 结果注入 → 大脑决策 → 结论 JSON errHits 非空）
- 回滚方式：git revert 该步 commit

### Step 16（2026-08-15 追加，pit90 根治——用户四轮指正定稿）: 共享注入底层 injectBrainMessage + e2e_steer（归档旧 steer）

- 背景：pit90（steer busy 打断 kimi = 必死，会话报废）+ 用户四轮指正定稿——① 复用 hook 注入机制；② steer 消息不进 brain_link hook 队列（"那是洗脑"）；③ brain_link 语义 = 大脑↔小脑控制链接（inner，"小脑是大脑的"，候选改名 brain_inner_link）；④ 深入 brain_link 找到共享底层 agent loop hook 模块入口 = injectBrain（busy 保护 + sendMessage，brain-link.ts:433-490）——抽为通用模块。spec/design 见 `specs/computer-use/brain-inject-scheduler.md` + `designs/computer-use/brain-inject-scheduler.md`。
- 文件：
  - 共享模块 `src/openhands-tools/brain-inject.ts`（新）：`injectBrainMessage(client, brainSessionId, content, opts?: {run?})`——busy 保护（run=true：status 查 agent-server 实时 → RUNNING 延迟重试 500ms ≤10s → 放弃不打断，pit90）+ `sessionOps.sendMessage`（run=true 唤醒 / run=false 纯入队）；从 brain-link injectBrain（433-490 行）抽取 busy 保护段
  - `src/openhands-tools/brain-link.ts`：injectBrain 改用共享模块——构造内容（thought 归并/tool_call 摘要/节流/熔断保留，小脑完成信号专属）→ `injectBrainMessage(run=true)`；删内联 busy 保护段
  - `src/openhands-tools/e2e-mcp.ts`：TOOLS 加 `e2e_steer {goalId?, content}`（工具面 5→6）——handleCall 分支：resolveBrainClient 定位 → `injectBrainMessage(run=false)` 入队 → 返回 { queued: true }
  - 归档：`src/openhands-mcp/commands/steer.ts` + `steer.test.ts` → `project_develop_docs/archive/`（旧实现：命令内直接注入/排队轮询；openhands-mcp 注册表移除 steer_start——或保留空壳转发？按归档语义：整体移除，steer 由 e2e_steer 替代）
  - 测试：brain-inject.test.ts（busy 保护/run 两态/sendMessage 断言）+ brain-link.test.ts（injectBrain 改共享模块断言）+ e2e-mcp.test.ts（e2e_steer 入队断言 + tools/list 6 工具）
  - 文档：openhands-tools README（e2e_steer + 共享模块）+ agent.md + e2e-mcp 工具面说明
- 语义：所有注入（brain_link hook run=true / e2e_steer run=false）走共享底层 injectBrainMessage（busy 保护 + sendMessage）——agent loop 注入统一入口；语义隔离（steer 不进 brain_link hook 队列，防洗脑，术语表「大小脑链接」组已登记）
- 验证：单测绿 + npm run check --strict / npm test / npm run verify；端到端复测（主 agent e2e_steer 大脑布局纠偏 → 入队 → 大脑下一轮消费生效，不打断无 "(No response)"）
- 回滚方式：git revert 该步 commit

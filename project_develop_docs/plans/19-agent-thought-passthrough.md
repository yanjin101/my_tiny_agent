# Plan: 19-agent-thought-passthrough — 观测页大脑思考链路端到端验证 + 消费层投影补全

> 创建日期: 2026-08-10 02:50
> 场景: brain-dashboard spec §5 待办 1（D8 前置）——大脑 = 壳内被管会话 + 壳 AgentThoughtChunk 透传，观测页大脑面板依赖此链路落地。plan 16 收编观测页时明确"壳侧透传仍为外部待办未验证"。本 plan 做**端到端验证**打通"kimi thinking.delta → ACP agent_thought_chunk → 壳 AgentThoughtChunk → StreamingDeltaEvent → 观测页"全链路，并补**本项目消费层投影**（接口解耦完整性：壳 WS 事件模型全量覆盖，default 丢弃不留盲区）。
> 状态：已完成（2026-08-10 实施 + 端到端验证 22/24 reasoning_content 非空 + 消费层 thought_chunk/engine.agent_thought 投影 + 双路对抗式审查 3🔴+7🟡+5💭 全处置 + 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/computer-use/brain-dashboard.md`（§2.3 大脑思考渲染规则 / §5 待办 1）
> 关联 design: `project_develop_docs/designs/computer-use/openhands-shell.md`（§8 事件流 `agent_thought_chunk（透传）` / §10 已实现清单）
> Blocked by: 16-brain-dashboard（已完成，观测页收编 + serve 端点就位）

## 前置取证（2026-08-10 静态查证，勿重查）

**链路代码完整（三方各自已实现，缺端到端验证）**：

| 环节 | 实现位置 | 证据 |
|------|---------|------|
| kimi 内部 `thinking.delta` | agent-core loop `packages/agent-core/src/loop/turn-step.ts`:556（onThinkDelta → dispatchEvent） | grep 命中 |
| kimi ACP 映射 `agent_thought_chunk` | acp-adapter events-map.ts:349-361（thinking.delta → sessionUpdate agent_thought_chunk） | 源码 + 测试 tool-call-stream.test.ts:232 |
| 壳消费 `AgentThoughtChunk` → `on_thought` | openhands-sdk acp_agent.py:1271-1284（累积 + on_thought 实时转发） | 源码 |
| 壳 WS 发布 `StreamingDeltaEvent.reasoning_content` | event_service.py:1038-1042（thought_callbacks，仅 ACPAgent） | 源码 |
| 观测页消费渲染 | src/openhands-serve/static/brain-dashboard.html:275（kind===StreamingDeltaEvent && reasoning_content → brainThinking 累积块） | 源码 |

**已知前提/风险**：
1. kimi ACP thinking 默认 `off`（acp-adapter server.ts:958-966：config.thinking.enabled !== true 且无 thinkingEffort → 'off'）——**验证时大脑会话必须开启 thinking**，否则 kimi 不发 thinking.delta，链路静默
2. kimi 加密思考（thinking.delta visible text empty，kimi-tui-message-flow.test.ts:6511 "Encrypted reasoning"）→ 可能收到空 reasoning_content → 观测页降级（不显示，不报错）
3. 本项目消费层 `parseWsEvent`（transport-openhands.ts:346）**无 StreamingDeltaEvent case**（default 丢弃）——观测页直连壳 WS 不经消费层，故观测页不受影响；但消费层事件模型不完整（serve 若未来转发 WS 实时流给主 agent，思考会丢）

## 变更范围

- 新增/修改文件：
  - `src/openhands-client/types.ts`（TransportEvent 加 `{ kind: "thought_chunk"; text: string }`）
  - `src/openhands-client/transport-openhands.ts`（parseWsEvent 加 StreamingDeltaEvent case：reasoning_content 投影 thought_chunk；无 reasoning_content 返回 null）
  - `src/openhands-client/transport-openhands.test.ts`（补 StreamingDeltaEvent 解析断言）
  - 文档：`project_develop_docs/specs/computer-use/brain-dashboard.md`（§5 待办 1 更新为"已验证"+ 验证结论登记）；`project_develop_docs/designs/computer-use/brain-dashboard.md`（§8 坑 63 标记已解决 + caveat）；serve/消费层模块 README 若事件模型表格涉及则同步
- 不改动：壳代码（openhands-sdk 不 fork）；kimi 代码（不 fork）；观测页 HTML（已实现，端到端验证确认即可）；`src/openhands-client/transport.ts`（InMemoryTransport 事件透传不涉及——仅类型变化，无逻辑改动，typecheck 确认 compile）

## 验收标准（必填，可验证）

- [x] 1. **端到端验证记录**：起壳（service start）→ 建大脑会话（thinking 开启，kimi config `[thinking] enabled=true`）→ run → 壳 WS `/sockets/events/{id}` 观测到 `StreamingDeltaEvent.reasoning_content` 非空（第 2 轮实测 22/24 非空；第 1/3 轮 reasoning 空 = 模型未产思考，链路仍发 StreamingDeltaEvent——降级原因已记录）——证据落盘 `.mypi/temp/verify-thought-result-nonempty.json` + `verify-thought-result.json`
- [x] 2. **消费层投影**：`parseWsEvent` 将 `StreamingDeltaEvent{reasoning_content}` 投影为 `{ kind: "thought_chunk", text }`；transport-openhands.test 新增 1 test 3 断言（reasoning 非空 → thought_chunk；仅 content → 不投递，received.length===1 间接断言 null）全绿
- [x] 3. **spec 待办闭环**：brain-dashboard spec §5 待办 1 更新为验证结论（✅ 链路通：通道工作 + 模型非每次产思考的降级已记录），不再悬挂
- [x] 4. 全量 `npm run test` + `npm run check -- --strict` 全绿（--strict 使 error 时退出码非 0，可机械拦截）——实测 26 组 0 failed + strict check exit 0
- [x] 5. 对抗式审查处置闭环 + postmortem 落盘（审查报告与复盘成对）——audits/2026-08-10-agent-thought-passthrough-review.md + audits/2026-08-10-postmortem-agent-thought-passthrough.md

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（§5 待办 1 结论 + design §8 坑 63 已解决 + 事件模型表格若有变）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/2026-08-10-agent-thought-passthrough-review.md）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-agent-thought-passthrough.md（复盘与审查报告成对——先审查后复盘，两项各自独立勾选；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design §8 终态无过程残留 / plan 验收措辞与实际实现一致——含 transport.ts 挪不改动节、--strict 命令、design 同步步骤）
- [x] 模块 README 同步（消费层事件模型若涉及——已核对无事件模型表，无需同步，判断留痕）
- [x] AGENTS.md 结构树 + 移植节奏同步（如需——无新目录无新模块，无需，判断留痕）

## 前置条件

- [x] spec 已确认（brain-dashboard §5 待办 1，用户 2026-08-10 选择推进）
- [x] design 已确认（openhands-shell §8 事件流已登记 agent_thought_chunk 透传）

## 分步执行

### Step 1: 服务就绪 + 大脑会话 thinking 验证准备

- 文件：无（环境操作）
- 动作：`service start`（起 agent-server :8000 + screen-tools :8123）；确认壳就绪（GET :8000/api 健康检查）
- 验证：`service status` 两进程 alive + 壳 8000 可达

### Step 2: 端到端验证大脑思考链路

- 文件：验证脚本落盘 `.mypi/temp/verify-thought.ts`（tsx 跑）
- 动作：
  - 建大脑会话（POST /api/conversations，ACP kimi + mcp_config 注入；**thinking 开启**——经壳 ACP 参数或 kimi config，验证前提 1）
  - 连壳 WS `/sockets/events/{id}`，run 后收集事件，过滤 `StreamingDeltaEvent`（reasoning_content 非空即链路通）
  - 若空：区分原因（thinking 未开 / 加密空文本 / 模型不支持）——记录证据，不强行修
- 验证：脚本输出事件统计（StreamingDeltaEvent 数量 / reasoning_content 样例片段）

### Step 3: 消费层投影补全

- 文件：`src/openhands-client/types.ts` + `transport-openhands.ts` + `transport-openhands.test.ts`
- 改动：
  - types.ts：TransportEvent 加 `| { kind: "thought_chunk"; text: string }`（注释：壳 StreamingDeltaEvent.reasoning_content 投影，大脑思考增量）
  - transport-openhands.ts parseWsEvent 加 case：`"StreamingDeltaEvent"` → `reasoning_content` 非空返回 `{kind:"thought_chunk",text}`，空返回 null
  - test 补 2 断言（含 reasoning_content → thought_chunk；仅 content → null）
- 验证：`npm run test`（transport 相关）+ `npm run check`

### Step 4: 全量验证 + 文档闭环

- 文件：spec §5 更新 + 模块 README（如需）
- 改动：brain-dashboard spec §5 待办 1 登记验证结论（✅/⚠️ + 证据）；消费层事件模型 README 若有表格补 thought_chunk
- 验证：`npm run test` 全量 + `npm run check` 全绿

### Step 5: 对抗式审查 + postmortem + 闭环

- 文件：audits/2026-08-10-agent-thought-passthrough-review.md + audits/2026-08-10-postmortem-agent-thought-passthrough.md
- 验证：plan 状态改"已完成" + 验收全勾 + 完成 checklist 全勾

## 回滚方式

- `git revert` 对应提交（消费层投影可整体回退；端到端验证为只读观测，无副作用）
- 壳/kimi 零改动（外部项目，无回滚面）
- spec 待办结论更新回退 = 还原 §5 待办 1 原文

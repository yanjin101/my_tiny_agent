# Plan: 30-trace-restructure — trace 模块重构（目录分层 + span 命名对齐 + 原始事件落盘）

> 创建日期: 2026-08-11 20:55
> 场景: trace 模块语义梳理（对齐 openhands-sdk/kimi/术语表）后用户拍板重构：存储目录分层 conversations/agent_core/events + span 命名对齐 run/round + 记录端 C（brain-dashboard）原始事件落盘。术语表已登记 event/conversation/agent core（check 通过）。
> 状态：已完成（2026-08-11 委托 coder A（agent-103 记录端）+ coder B（agent-104 消费端）+ 主 agent 验收（verify --strict 全绿 + handler 前缀修复 + 存量归档 + 文档同步）+ 对抗式审查（agent-105 代码/spec + agent-106 流程/文档，🔴 无，🟡/💭 全处置）+ postmortem 成对落盘 audits/2026-08-11-trace-restructure-{review,postmortem}.md）
> 关联 spec: `project_develop_docs/specs/trace.md`（2026-08-11 更新：目录分层 + 命名 + 记录端 C）
> 关联 design: `project_develop_docs/designs/trace.md`（2026-08-11 更新：决策 8-11）
> Blocked by: 无（基于现有 trace-recorder / trace hook / CLI / brain-dashboard）

## 变更范围

- 修改（记录端 B，src/openhands-client/trace-recorder.ts + trace-recorder.test.ts）：
  - traceId 前缀 `computer-use-` → `conversation-`
  - 根 span：kind/name `subagent` → `run`（壳会话一次 run()，交互级，对齐 openhands-sdk）
  - 落盘目录 → `.mypi/traces/conversations/`
- 修改（记录端 A，.agents/skills/mypi-hooks/trace/handler.mjs）：
  - run span：name/kind `run` → `round`（迭代级，对齐术语表 round）
  - 落盘目录 → `.mypi/traces/agent_core/`
- 新增（记录端 C，src/openhands-client/brain-dashboard/）：
  - brain-dashboard 实时消费 agent-server WS 事件时**顺手原样落盘** `.mypi/traces/events/{sessionId}.jsonl`（不加工、不删除字段，event 语义）
- 修改（消费端，built-in-cli/trace/）：
  - `src/types.ts`：SpanKind 加 `round`、去 `subagent`
  - `src/reader.ts`：递归遍历三个子目录（conversations/agent_core/events/）；ls 按目录分组；traceId 前缀定位文件（conversation-* → conversations/、agent_* → agent_core/、纯 uuid → events/）
  - `show` 对 events/ 文件输出原始事件流视图（不重建 span 树）
  - 测试同步
- 修改（消费端，src/openhands-mcp/commands/judge.test.ts）：fixture traceId 前缀 `computer-use-` → `conversation-` + 落盘目录 `conversations/`（judge.ts 本体无前缀硬编码——traceId 由调用方透传，无需改）
- 存量归档（主 agent）：`.mypi/traces/` 根目录旧文件（computer-use-*.jsonl / agent_*.jsonl / traces-*.html）→ 归档（`.mypi/traces/archive/` 或删除——用户拍板"之前的数据先归档"）
- 文档同步（主 agent）：spec/design 已更新；`built-in-cli/trace/README.md`（目录分层 + ls 分组 + span.kind 语义表 run/round）；AGENTS.md 结构树（.mypi/traces 描述）；参考源映射表无新增

- **实现方式：委托 coder subagent**（跨模块接口变更，spec/design 已定接口边界）——coder A：openhands-client 侧（trace-recorder + brain-dashboard 落盘 + trace hook handler + judge 引用）；coder B：built-in-cli/trace CLI；主 agent 做存量归档 + 文档同步 + 验收
- **不改动**：agent-server SDK；review 复盘聚合器（本次不补，留待后续——用户说"这个是要的"未定本次范围）；span-builder（原始事件 → span 重建是后续能力，本次只落盘 + CLI 原始事件流视图）

## 验收标准（必填，可验证）

- [x] 1. TraceRecorder 落盘 `.mypi/traces/conversations/conversation-{sessionId}.jsonl`，根 span kind=`run`；trace-recorder.test.ts 通过（7/7）
- [x] 2. trace hook 落盘 `.mypi/traces/agent_core/agent_{id}.jsonl`，span name=`round`；handler 冒烟通过（round 根 + agent_ 前缀）
- [x] 3. brain-dashboard 落盘 `.mypi/traces/events/{sessionId}.jsonl`（原始事件原样 JSONL，含事件字段；POST 端点 + safeSessionId 防穿越，service.test 29/29）
- [x] 4. CLI：`ls` 按目录分组展示三类；`show conversation-*` 定位 conversations/；`show` events/ 文件输出原始事件流视图；trace.test 21/21
- [x] 5. judge `--trace conversation-*` 引用正常（judge.test fixture 改，25/25）
- [x] 6. 存量旧文件归档（`.mypi/traces/` 根目录干净，旧文件在 archive/）
- [x] 7. 全量 `npm run verify --strict` 全绿（含 check 25 项 + 测试）
- [x] 8. 文档一致：built-in-cli/trace/README.md + AGENTS.md 结构树（service/trace 两行描述——.mypi 是运行时数据目录不画树）同步；spec/design 回查一致
- [x] 9. 对抗式审查 + postmortem 闭环（audits 成对：2026-08-11-trace-restructure-{review,postmortem}.md）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（目录分层/命名对齐/记录端 C，2026-08-11 已登记）
- [x] 对抗式审查已执行（审查报告落盘 audits/）
- [x] postmortem 已落盘 audits/（成对）
- [x] 文档三件套一致（spec/design/plan）
- [x] 模块 README 同步（built-in-cli/trace/README.md）
- [x] AGENTS.md 结构树同步（service/trace 行描述）

## 前置条件

- [x] spec 已确认（2026-08-11 更新，check 通过）
- [x] design 已确认（2026-08-11 更新，check 通过）
- [x] 术语表已登记（event/conversation/agent core）

## 分步执行

1. 委托 coder A（openhands-client 侧）：trace-recorder 前缀/kind/目录 + brain-dashboard events 落盘 + trace hook handler round/agent_core + judge 引用——读 `src/openhands-client/agent.md`（进模块先读）+ spec/design 任务书；只改代码文件
2. 委托 coder B（CLI）：built-in-cli/trace 子目录遍历 + ls 分组 + 原始事件流视图 + 测试——读 `built-in-cli/trace/README.md` + spec/design
3. 主 agent：git diff 验收（改动范围 vs 任务书 + 文档一致性）→ 存量归档 → 文档同步（README/AGENTS.md）→ 全量 verify --strict
4. 对抗式审查（explore 新实例，读 openhandsclient-reviewer/doc-reviewer + trace 相关）→ 处置
5. postmortem 落盘 + plan 状态改"已完成"

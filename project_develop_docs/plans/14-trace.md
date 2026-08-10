# Plan: 14-trace — trace 工具面移植（记录端 B 壳内链路 + 消费端 CLI）

> 创建日期: 2026-08-10 03:50
> 场景: trace 工具面是 spec 已定义（specs/trace.md + designs/trace.md，知识资产迁移时进来）但实现只有记录端 A（hook）的遗留——记录端 B（壳内小脑链路）与消费端 CLI（ls/show/html）不在移植节奏清单里。用户拍板"开始"补齐（2026-08-10）：移植参考源 `built-in-cli/trace/`（消费端）+ `openhand_service/trace-recorder.ts`（记录端 B），按"复制实现 + scope 原语解耦改造"约定。价值：大脑可观测性——验证大脑行为直接用 trace（不再翻 kimi wire.jsonl），决策链路可回放。
> 状态：已完成（2026-08-10 验收达成：trace-recorder 单测 5/5 + 消费端 ls/show/--json/html 冒烟 + e2e 大脑 subagent/tool 落盘回放 + verify 全绿）
> 关联 spec: `project_develop_docs/specs/trace.md`（记录端 A/B + 消费端三形态定义）
> 关联 design: `project_develop_docs/designs/trace.md`（「壳内小脑链路记录端」节 + 决策 5/6/7）
> Blocked by: 04-openhands-mcp（已完成）——openhands-client 的 onEngine/onSignal/status 接口已就位，trace-recorder 依赖它

## 变更范围

**新增 `src/openhands-client/trace-recorder.ts`**（记录端 B，移植参考源 openhand_service/trace-recorder.ts，261 行）：
- `TraceRecorder` 类：订阅 OpenHandsClient engine.*/signal.* → 配对 subagent/tool span → 落盘 `.mypi/traces/computer-use-<sessionId>.jsonl`
- `TraceSpan` 类型（字段对齐消费端 types.ts——消费端是格式事实源）
- 失败隔离（只 warn 不冒泡）+ 孤儿/pending 容错

**新增 `src/openhands-client/trace-recorder.test.ts`**（移植参考源 trace-recorder.test.ts，253 行）：
- InMemoryTransport.emit 模拟壳事件流，验证 subagent/tool span 配对、孤儿、pending、upgrade attrs

**新增 `built-in-cli/trace/`**（消费端 CLI，移植参考源同目录，708 行）：
- `src/types.ts` — Span/SpanTreeNode/TraceSummary 类型
- `src/reader.ts` — 读 JSONL + 重建 span 树
- `src/html.ts` — 自包含 HTML（小白摘要区 + 决策链路区分层）
- `src/index.ts` — ls/show/html 命令分发（CLI Harness 标准）
- `bin/trace.js` — CLI 入口
- `package.json` / `README.md`

**改动**：
- `package.json` — bin 加 `mytiny-trace`（指向 built-in-cli/trace/bin/trace.js）
- `AGENTS.md` — 结构树补 `built-in-cli/trace/` + `src/openhands-client/trace-recorder.ts` 提及
- `project_develop_docs/specs/project/check.config.json` — module-boundaries 红线（built-in-cli/trace 零依赖；已验证消费端仅 import node:fs/path 内置 + 本包类型，无需加红线——本项为"已验证无需登记"）

**不改动**：src/agent.ts / src/llm.ts（记录端 A hook 已覆盖主 agent 内部链路）；src/openhands-client 现有命令逻辑（recorder 是独立订阅，观察者模式接入）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` 通过（tsc --noEmit 零错误，含新模块）
- [x] `npm run test` 通过（trace-recorder.test.ts 全绿 + 原有测试不回归）
- [x] `npm run check` 通过（module-structure：types.ts 存在；no-user-path 零违规；cli-contract：trace help --json 契约）
- [x] `npm run verify` 通过
- [x] trace-recorder 单测全绿：engine.state 开/关 subagent / signal.tool_progress 开 tool span / engine.tool_call 配对关闭（含孤儿）/ engine.upgrade 写 attrs / closeSubagent 收尾 pending / 失败隔离不冒泡
- [x] 消费端冒烟：`mytiny-trace ls`（列出 .mypi/traces/ 的 computer-use-*.jsonl + agent_*.jsonl）→ `show <traceId>` 文本树 → `show <traceId> --json` 嵌套树 → `html <traceId>` 生成自包含 HTML
- [x] 端到端：大脑 session 跑一轮 → trace-recorder 落盘 `computer-use-<sessionId>.jsonl`（subagent 根 + tool 子 span）→ `mytiny-trace show` 可回放
- [x] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/openhands-client/trace-recorder.ts built-in-cli/trace/` 零命中

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（specs/trace.md 记录端 B/消费端 = 已定义，无需新增决策）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（built-in-cli/trace/README 移植时更新为本项目语境）
- [x] AGENTS.md 结构树 + 机制表同步（built-in-cli/trace/ + 记录端 B）
- [x] 坑记录分流（trace 移植无新增坑；参考源已知坑：Start-Process 不适用、JSONL 坏行容错在 reader）

## 实施步骤（分步，每步可验证）

### 步骤 1：记录端 B（trace-recorder.ts + test）
- [x] 复制参考源 `openhand_service/trace-recorder.ts` → `src/openhands-client/trace-recorder.ts`，适配本项目 client 接口（onEngine/onSignal/status 已确认存在，事件类型一致——预期零适配或极小）
- [x] 复制 `trace-recorder.test.ts` → 适配本项目测试框架（串行 {name,fn} + for await 格式）
- [x] 验证：单测全绿

### 步骤 2：消费端 CLI（built-in-cli/trace/）
- [x] 复制参考源 `built-in-cli/trace/`（src/types|reader|html|index + bin/trace.js + package.json + README）→ 本项目同路径
- [x] 适配：README 更新为本项目语境（命令/路径）；package.json bin 名 `mytiny-trace`
- [x] package.json 根 bin 登记 + cli-contract 检查
- [x] 验证：`mytiny-trace ls/show/html` 对现有 trace 文件（agent_2e41f716.jsonl）冒烟

### 步骤 3：端到端验证
- [x] 大脑 session 跑一轮（复用现有 agent-server）→ 检查 `.mypi/traces/computer-use-<sessionId>.jsonl` 落盘
- [x] `mytiny-trace show` 回放大脑链路（subagent 根 + tool 子 span）
- [x] npm run verify 全过

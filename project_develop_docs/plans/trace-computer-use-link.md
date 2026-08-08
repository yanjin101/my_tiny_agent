# Plan: trace 扩展——壳内小脑链路记录端（subagent/tool span）

> 创建日期: 2026-08-05 08:00
> 场景: computer-use e2e 后补可观测性——小脑在壳（OpenHands）内执行，mypi 内部 hook 看不到其工具调用/阶段汇报；将壳内链路纳入同一 Span Tree（specs/trace.md 2026-08-05 扩展 + designs/trace.md 决策 5/6/7）。
> 状态：已完成（2026-08-05；trace-recorder 单测 4 个全过 + tsc + check 18 项 0 错误 + 样例数据 show/html 渲染验证 + HTML 小白摘要区（spec/design 2026-08-05 增补分层读者）+ 旧 e2e 会话重建 62-span 树验证）
> 关联 spec: `project_develop_docs/specs/trace.md`（2026-08-05 扩展：记录端 B 壳内链路）
> 关联 design: `project_develop_docs/designs/trace.md`（「壳内小脑链路记录端」节 + 决策 5/6/7）

## 变更范围

**新增**：

| 文件 | 内容 |
|------|------|
| `openhand_service/trace-recorder.ts` | TraceRecorder 类：订阅 OpenHandsClient engine.*/signal.* → 配对 subagent/tool span → 落盘 `.mypi/traces/computer-use-*.jsonl`（design「壳内小脑链路记录端」节） |
| `openhand_service/trace-recorder.test.ts` | 单元测试（InMemoryTransport.emit 模拟壳事件流） |

**修改**：

| 文件 | 内容 |
|------|------|
| `openhand_service/serve.ts` | 创建 client 后实例化 TraceRecorder 并挂载（serve 是常驻进程，事件流可靠；CLI 一次性命令进程退出不挂） |
| `built-in-cli/trace/src/html.ts` | `summary()` 增 subagent 分支：显示 workflowRef/stage/工具数 +「小脑」徽标（design §3） |
| `built-in-cli/trace/src/reader.ts` | `renderTree()` 增 subagent 分支：文本树显示 subagent 决策载荷 |
| `test/run-all.ts` | 注册 trace-recorder 测试 |

**不改动**：
- `openhand_service/commands.ts` / `transport-openhands.ts`——recorder 只消费事件投影，不碰 Transport 层（design 决策 6）
- `.agents/skills/mypi-hooks/trace/`——内部 hook 不动（记录端 A 保持现状）
- trace CLI 的 index.ts（命令分发）——`ls/show/html` 已支持任意 traceId，无需改
- 不新增壳内专用前端（design 决策 5）

## 前置条件

- [x] spec 已确认（`specs/trace.md` 2026-08-05 扩展）
- [x] design 已确认（`designs/trace.md` 壳内链路节 + 决策 5/6/7）

## 分步执行

### Step 1: trace-recorder.ts（核心）
- 文件：`openhand_service/trace-recorder.ts`
- 改动：
  - 本地定义 `TraceSpan` 类型（字段对齐 `built-in-cli/trace/src/types.ts`——消费端是格式事实源，业务层不 import CLI 实现，注释标注对齐）
  - `TraceRecorder` 类：构造注入 `client: OpenHandsClient` + `dir: string`（traces 目录）
  - 订阅 `client.onEngine` + `client.onSignal`
  - 事件配对：
    - `engine.state` → RUNNING：开 subagent 根 span（name=`subagent.run`，attrs 含 workflowRef/stage）；FINISHED/IDLE：关根 span
    - `signal.tool_progress`（tool_call_start）：开 tool 子 span（Map<tool_call_id, span>）
    - `engine.tool_call`（terminal）：按 tool_call_id 配对关闭 tool span，补 resultPreview/isError/duration
    - `engine.upgrade`：记入 subagent attrs.upgrades[]
  - traceId = `computer-use-${sessionId}`（sessionId 从 client.status().session_id 取，null 时 fallback `anonymous`）
  - spanId 递增序号（padStart 4 位，与 hook 同法）
  - 落盘：appendFileSync + mkdirSync recursive；失败 try/catch 只 warn（design 决策 7）
  - 事件缺失容忍：terminal 无 start → 孤儿 tool span（parentSpanId=subagent）；start 无 terminal → 留 pending
- 验证：单测（见 Step 2）
- 回滚：git revert 本步骤 commit

### Step 2: trace-recorder.test.ts（单测）
- 文件：`openhand_service/trace-recorder.test.ts`
- 改动：
  - 构造：`createOpenHandsClient({dir: tmpStateDir, transport: new InMemoryTransport()})` + `new TraceRecorder(client, {dir: tmpTracesDir})`
  - 用例 1（基本配对）：`client.run()`（InMemory 返回 session）→ `transport.emit({kind:"tool_call_start"...})` → `transport.emit({kind:"tool_call_terminal"...})` → 断言 `computer-use-<id>.jsonl` 含 subagent 根 + 1 个 tool 子 span、parentSpanId 正确、duration/status 正确
  - 用例 2（升级记录）：emit agent_message_chunk 带 escalate JSON → 断言 subagent attrs.upgrades[] 有记录
  - 用例 3（孤儿容忍）：直接 emit tool_call_terminal 无 start → 断言孤儿 tool span 落盘、不抛错
  - 用例 4（失败隔离）：dir 指向不可写路径 → 断言 recorder 不抛（warn 不冒泡），client 命令仍正常
- 验证：`npx tsx --import ./bin/register-raw-text-loader.mjs test/run-all.ts` 相关用例通过
- 回滚：git revert 本步骤 commit

### Step 3: serve.ts 挂载
- 文件：`openhand_service/serve.ts`
- 改动：创建 client 后 `new TraceRecorder(client, { dir: join(stateDir, "..", ".mypi", "traces") })`——或经 ServeOptions 注入 tracesDir（默认 `.mypi/traces`）；log 一行 `[serve] trace recorder 已挂载`
- 验证：serve 测试（serve.test.ts 现有用例不回归）
- 回滚：git revert 本步骤 commit

### Step 4: 消费端渲染（html.ts + reader.ts）
- 文件：`built-in-cli/trace/src/html.ts`、`built-in-cli/trace/src/reader.ts`
- 改动：
  - html.ts `summary()`：`else if (s.kind === "subagent")` 分支——显示 workflowRef/stage/toolCount/upgrades 数；name 前加「🧠 小脑」徽标（对应内部 run 无徽标）
  - reader.ts `renderTree()`：subagent 分支——`(workflow=xxx stage=E 12 工具)` 文本
- 验证：用已落盘的 computer-use trace（或手工构造 JSONL）跑 `mypi-trace show/html` 看渲染
- 回滚：git revert 本步骤 commit

### Step 4b: HTML 小白摘要区（分层读者，2026-08-05 增补）
- 文件：`built-in-cli/trace/src/html.ts`
- 改动：页首新增**小白摘要区**——从 subagent 根 span attrs 渲染：
  - 结论卡片（`conclusion` 字符串，含 errHits 醒目红标）
  - 执行概况行（workflowRef/stage/toolCount/总耗时/升级数）
  - 升级明细（`upgrades[]` 逐条 level/reason，折叠）
  - 小脑推理（`reasoning`，折叠块）
  - 无 subagent 根 span（纯内部 trace）→ 摘要区优雅降级（不渲染）
  - 决策链路区（span 树）保留在页下，开发者用
- 验证：`mypi-trace html computer-use-9de97a06`（含 conclusion/reasoning attrs）→ 浏览器看摘要区；`mypi-trace html agent_bed779f2`（纯内部）→ 无摘要区不报错
- 回滚：git revert 本步骤 commit

### Step 5: 注册测试 + 全量验证
- 文件：`test/run-all.ts`
- 改动：import/注册 trace-recorder 测试
- 验证：
  1. `npx tsx --import ./bin/register-raw-text-loader.mjs test/run-all.ts`（全量单测）
  2. `npx tsc --noEmit`（类型）
  3. `npm run check`（规范，重点 module-boundaries / workflow-completeness / doc-completeness）
  4. 手工端到端：构造一个 computer-use-*.jsonl 样例 → `mypi-trace show --json` + `mypi-trace html` 确认 subagent 树渲染
- 回滚：git revert 本步骤 commit

## 完成标准（闭环）

1. `test/run-all.ts` 全过（含新 trace-recorder 用例）
2. `npm run check` 0 error
3. 真实壳事件流落盘：跑一次 serve + run，`.mypi/traces/computer-use-*.jsonl` 出现 subagent 根 + 屏幕工具 tool 子 span
4. `mypi-trace html computer-use-*` 渲染出「小脑」subagent 节点树（浏览器可看）
5. 与 mypi 内部链路（`agent_*.jsonl`）并存互不干扰

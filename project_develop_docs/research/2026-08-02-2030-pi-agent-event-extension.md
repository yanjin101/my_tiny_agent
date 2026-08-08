# pi agent 事件订阅 / 扩展 / 结构化记录 / 可视化机制研究

> 创建日期: 2026-08-02 20:30
> 场景: 确认 pi agent 是否有"在 agent loop 中订阅事件并结构化记录、跟踪决策链路、可视化"的机制（等价 mypi 的 hook + trace）；对比 pi 的扩展体系与 mypi 的 hook 系统，提取可借鉴设计

> 来源: pi agent 源码（D:/learn/pi_agent）——packages/agent/src/types.ts（AgentEvent）、agent-loop.ts（发射点）、agent.ts:241（subscribe）、harness/types.ts:500-724（harness 事件 + 可返回值 hook map）、harness/agent-harness.ts:1003-1028（subscribe/on）、coding-agent/src/core/extensions/（loader.ts/runner.ts/types.ts/wrapper.ts/event-bus.ts）、agent-session.ts:515,641（事件桥接）、session-manager.ts:60-149（9 种 SessionEntry）、interactive-mode.ts + custom-entry.ts + export-html/（可视化）
> 调研日期: 2026-08-02

## 一句话总结

**pi 是三层事件架构 + 完整第三方扩展系统（`pi.on(...)` 订阅约 28 种类型化事件，可拦截返回值）+ JSONL 会话树结构化记录（custom 条目供扩展写结构化数据）+ TUI/HTML 可视化——但没有 mypi 那种"observe-only trace 落盘 + 回放 CLI"的专门审计机制。**

## 白话导读

**mypi 的 hook**：观察摄像头（observe-only，只看不拦），录到专用 trace 文件，有 CLI 回放。

**pi 的做法**：不是摄像头，是**四个层次**——
1. agent loop 自己发事件（AgentEvent，同 mypi）
2. 上层 harness 加"可返回值的钩子"（typed on()：能拦截工具、改上下文）
3. 再上层是**完整插件系统**（第三方写 `pi.on("tool_call", ...)`，能订阅 28 种事件）
4. 记录靠**会话树**（每步对话、工具调用、扩展自定义数据都成树条目，JSONL 落盘），可视化靠 TUI 聊天流 + 会话树选择器 + HTML 导出

**关键差异**：pi 的"记录"是**会话转写本身**（message/tool 条目就是记录），不是独立审计存储；mypi 的 trace 是**专门的可观测存储**（span + CLI 回放）——两者定位不同。

## 1. 三层事件模型

| 层 | 事件 | 发射点 | 订阅方 |
|----|------|--------|--------|
| **AgentEvent**（agent/src/types.ts:413） | agent_start/end、turn_start/end、message_start/update/end、tool_execution_start/update/end | agent-loop.ts（~20 处 emit） | Agent.subscribe()（agent.ts:241） |
| **AgentHarnessEvent**（harness/types.ts:634） | 18 种自有：queue_update/save_point/abort、before_agent_start/context/before_provider_*、tool_call/tool_result、session_before_compact/compact/tree、model/thinking_level/tools/resources_update | harness | AgentHarness.subscribe()/on() |
| **ExtensionEvent**（extensions/types.ts:1002） | 追加 session_start/shutdown、model_select、user_bash、input + 按工具细分的 tool_call/tool_result 判别联合（~28 种） | AgentSession 桥接（agent-session.ts:641） | ExtensionAPI.on()（第三方扩展） |

**载荷特点**：tool_result 的 `details` 是任意结构化数据（"for logs or UI rendering"）——事件与持久化的主要载荷通道。

## 2. 扩展/hook/插件机制

### 2a. AgentHarness 双 API（库级）

- **`subscribe(listener)`**（agent-harness.ts:1003）：`"*"` 通配 handler，收**所有**事件，**observe-only**，异步顺序执行，抛错归一 `AgentHarnessError("hook")`——与 mypi hook 语义相同
- **`on(type, handler)`**（1015）：**typed hooks，可返回值改变行为**——`AgentHarnessEventResultMap`（types.ts:704）定义：
  - `tool_call` → `{block, reason}` **阻止工具执行**
  - `context` → **替换发给 LLM 的 messages**
  - `tool_result` → patch 结果
  - `session_before_compact` → cancel 压缩

### 2b. coding-agent Extension 系统（完整插件体系）

- **加载**（loader.ts:651）：项目 `.pi/extensions/` → 全局 `~/.pi/extensions/` → 配置路径；jiti 动态加载 TS/JS；默认导出工厂 `(pi: ExtensionAPI) => void`
- **注册**（loader.ts:213）：`pi.on(event, handler)` 写入 Map；`registerTool/registerCommand/registerShortcut/registerEntryRenderer/...`
- **可订阅**（types.ts:1152）：agent 生命周期全套 + session 生命周期 + tool_call/tool_result（可拦截）+ context（可改）+ message_end（可替换）+ input（可拦截）+ user_bash + provider 请求
- **分发隔离**（runner.ts:766）：逐扩展逐 handler，每个 try/catch 隔离，错误进 `emitError` 不打断其他扩展
- **真实示例**（.pi/extensions/tps.ts）：`pi.on("agent_start")` 记时间、`pi.on("agent_end")` 统计 TPS 并 `ctx.ui.notify`

## 3. 结构化记录决策链路

**会话树条目**（coding-agent 9 种，session-manager.ts:140）：`message` / `thinking_level_change` / `model_change` / `compaction` / `branch_summary` / **`custom`** / `custom_message` / `label` / `session_info`——每条 `id/parentId/timestamp` 成树，JSONL 落盘。

- **`custom` 条目 = 扩展记录结构化事件的通道**（session-manager.ts:90 docstring）："Persist extension state across session reloads. On reload, extensions can scan entries for their customType and reconstruct internal state."——扩展 `pi.appendEntry(customType, data)` 写入，**不进 LLM 上下文**
- **没有专门"决策审计"机制**：决策链 = 会话转写本身（assistant 消息含工具调用+结果+思考）；工具调用被拦截的原因（block reason）在事件里但**不落盘**；"为什么做某决策"要靠扩展自己 `appendEntry` 写

## 4. 可视化

没有 trace/timeline/dashboard 专门视图，但有三种实际可视化：

1. **TUI 聊天流**（interactive-mode.ts）：启动 `renderInitialMessages()` 从 session 条目重建聊天流；自定义条目走 `addCustomEntryToChat` + `CustomEntryComponent`；扩展可 `registerMessageRenderer`/`registerEntryRenderer` 自定义渲染
2. **会话树选择器**（tree-selector.ts）：可视化 fork/branch 导航
3. **HTML 导出**（export-html/，`/export` 命令）：整个 session 注入独立 HTML 页面（marked + highlight.js 渲染）

## 5. 与 mypi hook 系统对比

| 维度 | pi | mypi |
|---|---|---|
| 事件源 | 三层（AgentEvent + harness + extension 28 种） | 单层 AgentEvent |
| 订阅 API | `subscribe`(通配) / `on`(typed 可返回值) / `ExtensionAPI.on` | `src/hooks` bridge（observe-only） |
| 拦截能力 | **有**：tool block / context 改 / message 替换 / compaction cancel | **无**（严格 observe-only，v2/v3 有意决策） |
| 结构化记录 | session 树 JSONL（9/11 条目 + custom + label） | trace span（专用存储） |
| 扩展生态 | 完整插件系统（loader/热重载/自定义渲染） | 无（hook 是内部机制） |
| 可视化 | TUI 聊天流 + 树选择器 + HTML 导出 | mypi-trace CLI（文本树） |
| 失败隔离 | 每 handler try/catch + emitError | hook 失败隔离不碰 loop |

**结论**：
- pi **没有 mypi 那种"observe-only 订阅 + trace 专用落盘 + CLI 回放"的等价单机制**——最接近的是 `AgentHarness.subscribe()`（通配观察），但 pi 的"记录"是会话转写，不是专用审计存储
- 反过来，**pi 的事件/扩展体系整体比 mypi hook 更重更先进**：typed hooks 可返回值拦截 loop、完整第三方插件生态、会话树支持 fork/branch/标签/custom 条目

## 6. 对 mypi 的可借鉴点

| # | pi 设计 | mypi 借鉴 |
|---|--------|----------|
| 1 | **typed `on(type, handler) → EventResultMap`**（harness/types.ts:704）：每个事件类型有明确返回值契约（可 block/patch/cancel） | mypi 的 hook 若未来要"约束"（非阻断）能力，可借鉴此设计——但当前 observe-only 是 v3 定案，暂不引入 |
| 2 | **`custom` 条目两分法**：结构化数据（不进上下文）+ `custom_message`（进上下文） | mypi 的 trace 已是"观察记录不进上下文"——同理；hook 若要持久化自身状态可借鉴 |
| 3 | **ExtensionRunner 逐 handler 错误隔离**（runner.ts:784） | mypi hook bridge 已有失败隔离，语义一致 |
| 4 | **`registerEntryRenderer`**：扩展自定义条目渲染 | mypi-trace CLI 若加自定义 span 渲染可借鉴 |
| 5 | **tool_result 的 `details` 任意结构化载荷** | mypi 的 span attrs 已支持任意结构（trace hook 写 attrs）——一致 |

## 7. 结论（回答用户问题）

**pi agent 有扩展/hook 机制（ExtensionAPI.on 订阅 28 种事件 + AgentHarness typed on）和结构化记录（session 树 + custom 条目）与可视化（TUI + 树选择器 + HTML 导出）**——但这些是"会话转写"性质，**没有 mypi 式的"trace 专用落盘 + 回放 CLI"审计机制**。mypi 的 hook + trace 组合是更专门的"决策链路可观测"工具；pi 的扩展体系是更通用的"插件平台"。两者定位不同，mypi 可借鉴 pi 的 typed 返回值契约和 custom 条目模式（列 Roadmap 评估）。

# OpenHands 研究报告：SDK 架构与可借鉴机制

> 场景: 研究 OpenHands（All-Hands-AI，82.9k★）的 agent SDK 架构，找出对 mypi 可借鉴的机制——事件持久化、规范约束、记忆、压缩、hook

> 来源: https://github.com/All-Hands-AI/OpenHands（前端 agent-canvas）+ https://github.com/OpenHands/software-agent-sdk（Python 核心），本地源码 `D:/learn/agent/openhands` + `D:/learn/agent/openhands-sdk`
> 调研日期: 2026-08-03
> 源码版本: 前端 main@1708efc（2026-08-02）；SDK 浅克隆 main
> 补充: 2026-08-03 协议接入全景（第 13 节，源码取证：conversation_router / sockets / acp_agent）

## 核心发现（一句话）

OpenHands 拆成两层——**React 前端（agent-canvas，纯薄代理）+ Python SDK（software-agent-sdk，真正核心）**；SDK 的持久化（事件树）、规范约束（PathTrigger 规则注入）、记忆（双层 MEMORY.md）、压缩（摘要事件化）是四块与 mypi 直接相关、值得借鉴的机制。

---

## 1. 项目概览

| 项 | 值 |
|----|----|
| stars | 82.9k（TypeScript 主仓库，实际是前端） |
| license | MIT |
| 架构 | 前端（agent-canvas）+ agent-server（Python SDK 4 个 workspace：agent-server / sdk / tools / workspace） |
| 定位 | 云端/本地/自托管三种后端模式的 AI 开发 agent 前端 + 可嵌入 SDK |

**前端 = 薄代理**：`src/api/` 全是服务适配层（event-service / conversation-service / skills-service 等），通过 `@openhands/typescript-client` 走 agent-server REST/WS；真实逻辑（事件持久化、agent loop、记忆、skills、hooks）全部在 Python SDK。mypi 是 TS 单体，直接对标 SDK 层。

---

## 2. 事件模型：树，不是日志（最值得借鉴之一）

**EventLog**（`sdk/conversation/event_store.py`）：事件按 `event-{idx}-{event_id}.json` 每事件一文件存储（FileStore 抽象，可换 InMemory/Local/S3），核心特征：

- **`parent_id` 形成树**，不是线性日志。`leaf_event_id` 是可移动 HEAD（当前活动分支指针）；`path_to_root(leaf)` 回溯当前分支（root-first，可带 limit）
- **`navigate_to(event_id)`**：进程内移动 HEAD 到任意历史节点——在同一会话里"切分支/回退"，不新建会话
- **`fork(from_event_id)`**：从任意历史节点**分支切片**（复制 `path_to_root` 到该点），源会话不可变；比 mypi 当前"整文件复制 wire"的 fork 粒度细得多
- **legacy 兼容**：无 `parent_id` 的旧事件回退为线性链（前一个事件为父），老会话无需重写磁盘
- **View 缓存**：活动分支的投影，线性追加只重放尾部 O(k)；分支切换才全量重建 O(n)——增量优化

> 对 mypi：当前 wire 是线性 JSONL。事件树 + 可移动 HEAD 是"多窗口 / fork / 回退"未来演进的直接参考——fork 语义可以从"复制整个容器"升级为"从任意历史点分支"。

---

## 3. 持久化：状态快照与事件流分离

**ConversationState**（`sdk/conversation/state.py`）：

- `base_state.json`：agent 配置 + workspace + leaf_event_id + stats + secret_registry + hook_config + tags + `agent_state`（agent 自定义运行时 dict，跨迭代持久）
- 事件文件与 base_state **分离存储**——恢复不用全量重放事件，先读快照再按需加载
- **autosave**：`__setattr__` 钩子——public field 变更即自动落盘；`with state:` 上下文批量提交（多字段变更一次 I/O）
- **恢复校验 `verify()`**：agent 类型必须匹配；**工具只增不减**（删工具 = 不兼容，因为 LLM 已被告知过）；其余配置（LLM/context/condenser）可自由换
- 状态机：IDLE / RUNNING / PAUSED / WAITING_FOR_CONFIRMATION / FINISHED / ERROR / STUCK / DELETING

> 对 mypi：state 当前靠 wire 重放重建。快照文件 + 事件文件分离 + verify 校验，值得进入记忆 roadmap 讨论。

---

## 4. 规范约束：PathTrigger 规则注入（直接回答"规范文件自动维护"）

**三种 skill trigger**（`sdk/skills/trigger.py`）：

| Trigger | 激活条件 | 注入时机 |
|---------|---------|---------|
| `KeywordTrigger` | 用户消息含关键词 | `send_message` 时，注入到 user 消息 `extended_content` |
| `TaskTrigger` | 任务类型匹配 | 同上 |
| `PathTrigger` | agent 触碰的文件路径匹配 glob | **每次 ObservationEvent 带文件路径时**（`_maybe_inject_path_rules`） |

**PathTrigger 的规则注入机制**（`local_conversation.py:503` `_maybe_inject_path_rules`）——这正是"vibe coding 稳定性"的自动化答案：

```
agent 调用工具（读/写文件）→ ObservationEvent 带 path
  → 匹配 agent_context 中 path 规则（gitignore 风格 ** glob）
  → 命中 → 规则内容注入该事件的 extended_content（进 LLM 上下文）
  → state.activated_path_rules 去重（同一会话每条规则只注入一次）
```

- 规则即 **PathTrigger 类型的 skill**（`sdk/skills/skill.py`），随 AgentContext.skills 加载
- 注入的是**触碰路径对应**的规则，不是全量 AGENTS.md——按需、路径相关、去重
- 与 mypi 关系：mypi 现在靠 check CLI 兜底（外部强制），OpenHands 是运行期按路径注入（LLM 可见）+ 程序强制（SDK 层可校验）——**两者互补**：注入负责"让 agent 看到"，check 负责"事后拦截"。

---

## 5. 记忆：双层 MEMORY.md 索引注入

**memory.py**（`sdk/context/memory.py`）：

- 两层索引：`~/.openhands/memory/MEMORY.md`（user）+ `<workspace>/.openhands/memory/MEMORY.md`（project），合并注入 `<MEMORY_CONTEXT>` prompt 块
- **预算**：`MEMORY_CHAR_BUDGET = 6000` 字符；超预算**从顶部截断**（保留最新尾部——维护指令要求 agent 追加），层级标题和截断提示始终保留；预算按层公平分配（短层富余滚给另一层）
- 每日日志 `YYYY-MM-DD.md` **不自动加载**，agent 按需读（on-demand）
- 开关：AgentContext.load_memory（默认关）

> 对 mypi：engram 就是单层（agent 级）的 MEMORY.md 索引——架构同构（注入 system prompt 的 memory 块），但 OpenHands 是双层 + 字符预算 + 从顶截断。mypi engram 效果度量 roadmap 可直接参考这套预算模型。

---

## 6. Subagent：Markdown 文件即 agent（与 profiles/roles 同构）

**subagent/**（`sdk/subagent/AGENTS.md` 自述设计不变式）：

- 文件：YAML frontmatter + Markdown body。frontmatter 支持 `name/description/tools/model/color/skills/hooks/mcp_config/condenser`；**body 全文 = system prompt 后缀**（`system_message_suffix`，追加非替换）
- 发现位置与优先级：programmatic > plugin > project（`.agents/agents/*.md` > `.openhands/agents/*.md`）> user（同两目录）> builtin——**first registration wins**，绝不覆盖
- description 中 `<example>...</example>` 标签提取为触发示例（when_to_use）
- 解析失败非致命：警告 + 继续扫其他文件

> 对 mypi：`profiles/roles/*.yaml` 就是同构实现（body→prompt，frontmatter→工具约束）。OpenHands 的"first registration wins + 项目优先于用户"优先级规则和"解析失败不阻塞"值得抄进 profiles 加载器。

---

## 7. Hook 机制：事件集与 mypi 双端兼容层**完全一致**

**hooks/**（`manager.py` + `types.py`）：

```python
HookEventType: PreToolUse / PostToolUse / UserPromptSubmit / SessionStart / SessionEnd / Stop
```

**与 mypi 的 compat 层事件名逐字一致**——mypi 当初按 Claude Code 兼容设计的这套事件集，OpenHands 也完整实现，说明它是行业事实标准。

- **可阻断 vs 观察**：PreToolUse / UserPromptSubmit / Stop 可返回 `should_continue`（阻断）；PostToolUse / SessionStart / SessionEnd 只跑不阻断
- HookEvent 经 stdin JSON 传给子进程脚本（`HookExecutor`），含 `session_id` / `working_dir` / `metadata`
- 阻断原因持久化：`blocked_actions` / `blocked_messages`（action_id/message_id → reason，存在 state 里）
- Stop 语义：agent 想 FINISHED 时跑 Stop hooks，hook 可以**拒绝停止**（把反馈注入 user 消息让 agent 继续）

> 对 mypi：hook 事件集设计已被验证是行业标准，不需要改。OpenHands 的"阻断原因持久化到 state"值得借鉴（mypi 现在是 observe-only）。

---

## 8. Condenser：摘要作为事件（对应 dream 凝合 roadmap）

**LLMSummarizingCondenser**（`sdk/context/condenser/llm_summarizing_condenser.py`）：

- **滚动压缩**：`condensation_requirement` 三触发——token 超限（HARD）、事件数 > max_size（SOFT）、显式请求（HARD）
- `keep_first`（默认 2-4）：开头 N 个事件**永不压缩**；被遗忘区间用**独立 LLM**（condenser.llm，非 agent 主 LLM）生成摘要
- **Condensation 作为事件持久化**：含 `forgotten_event_ids` + `summary` + `summary_offset`，插入历史——"这里压缩过什么"可追溯，压缩是显式事件而非静默丢弃
- 防呆：`minimum_progress`（压缩比例过低报错）、hard_context_reset 失败重试（逐步缩小事件串长度）

> 对 mypi：记忆 roadmap 的"dream 凝合"就是这件事——OpenHands 给了一个成熟参考：摘要不是覆盖旧 wire，而是作为 Condensation 事件插入，保留 forgotten_event_ids 可审计。mypi 当前 compaction 是滑动窗口丢弃，可以对齐升级。

---

## 9. 可观测性：Laminar/OTel 标准接入（provider 模式）

**observability/laminar.py**：

- `@observe` 装饰器：**懒加载**——环境变量未设置时纯 pass-through（零开销）；首次启用才 import lmnr
- RootSpan：长生命周期 span（会话级），`start_span` + `use_span` 模式跨 asyncio/线程/进程重附着（解决了 contextvars 在并发下丢失 trace-context 的问题——注释记录实测约 60% 会话丢失）
- span_type：DEFAULT / LLM / TOOL
- 启用：`LMNR_PROJECT_API_KEY` / `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` 等 env

> 对 mypi：这就是 eve 同款 provider 模式（可观测性解耦，`research/2026-08-02-0838-eve-observability.md` 已讨论）。mypi trace 是自研 hook + CLI 消费，方向一致；OpenHands 的懒加载 + RootSpan 跨进程重附着是成熟细节。

---

## 10. 与 mypi 的对比总结

| 维度 | OpenHands | mypi | 差距 |
|------|-----------|------|------|
| 事件存储 | 事件树（parent_id）+ 可移动 HEAD | wire 线性 JSONL | **树 vs 线性** |
| fork | 任意历史点分支切片 | 整容器深拷贝 | fork 粒度 |
| 会话状态 | base_state 快照 + 事件分离 + autosave | wire 重放重建 | 恢复路径 |
| 规范约束 | PathTrigger 运行期按路径注入 | check CLI 外部强制 | **互补，mypi 缺注入层** |
| 记忆 | 双层 MEMORY.md + 6000 字符预算 | 单层 engram 注入 | 预算模型 |
| 上下文压缩 | LLM 摘要事件化（Condensation） | 滑动窗口丢弃 | 摘要可审计 |
| hook | 6 事件，部分可阻断 + 阻断持久化 | 6 事件（compat），observe-only | 事件集一致，阻断未做 |
| 可观测性 | Laminar/OTel 懒加载 provider | 自研 hook + CLI | 方向一致 |
| subagent | Markdown 文件即 agent（body→suffix） | profiles/roles yaml | 同构 |
| agent 定义 | frontmatter 声明 tools/hooks/condenser | base.yaml + roles | 同构 |

---

## 11. 可借鉴点（按优先级）

**🟢 近期可直接借鉴**
1. **PathTrigger 规则注入**：mypi 的 skill 系统加 path 触发类型——触碰文件时注入对应规则（AGENTS.md 按路径切片注入），配合 check 形成"注入 + 拦截"双保险。这是"规范文件自动维护"的最优解
2. **Hook 阻断原因持久化**：compat 层 Stop 钩子已存在，补 blocked_actions/blocked_messages 持久化（挂到 session state）
3. **Condensation 摘要事件化**：compaction 升级——摘要作为显式事件插入 wire（带 forgotten 范围），可审计 + 供后续 dream 复用

**🟡 中期（进记忆 roadmap 讨论）**
4. **双层记忆 + 字符预算**：engram 加预算模型（6000 字符从顶截断），user 层留待 App 层规划
5. **事件树 + 可移动 HEAD**：fork 升级为"从任意历史点分支"；navigate_to 支持会话内回退
6. **快照 + 事件分离持久化**：恢复先读快照再按需加载事件，替代全量 wire 重放

**⚪ 远期 / 参考**
7. verify() 恢复校验（工具只增不减）
8. RootSpan 跨进程重附着（多窗口 + subagent 场景）
9. state 状态机完备化（PAUSED/STUCK/WAITING_FOR_CONFIRMATION）

## 12. 不能照搬的

- **Python 技术栈**：SDK 是 Python，mypi 是 TS 单体——抄机制不抄实现
- **每事件一文件存储**：FileStore 对 mypi 的 wire.jsonl 太重（除非需要并发多进程写）
- **完整状态机**：mypi 单会话足够简单，8 状态是 server 场景（多用户/远程）需求
- **前端薄代理架构**：mypi 无独立前端，agent 即产品——不需要 agent-canvas 那层

---

## 13. 协议接入全景（源码取证补充 2026-08-03）

> 用户需求："了解 openhands 对协议的接入情况"——mypi 想接入 agent-canvas 控制面，需确认 OpenHands 的协议栈。取证文件：`openhands/src/api/`（前端）、`openhands-sdk/openhands-agent-server/`（REST/WS）、`openhands-sdk/openhands/sdk/agent/acp_agent.py`（ACP）。

### 13.1 两层协议栈

OpenHands 的协议分两层，前端与控制面只见 agent-server，agent 后端藏在 server 后面：

```mermaid
graph TD
    subgraph "控制面（前端 agent-canvas）"
        UI[React 前端]
    end

    subgraph "agent-server（Python SDK）"
        REST[conversation_router REST 端点]
        WS["sockets WS 端点<br/>/sockets/events/{id} + /sockets/bash-events"]
        EVENT[event_service<br/>事件持久化 + WS 推送]
        ACP[ACPAgent<br/>ACP 协议接入]
        LITELLM[Agent<br/>直接 litellm]
    end

    subgraph "第三方 agent（ACP server）"
        CC[claude-code-acp]
        CX[codex-acp]
        GM[gemini-cli]
    end

    UI -->|REST + WS| REST
    UI -->|REST + WS| WS
    REST --> EVENT
    EVENT -->|subprocess stdin/stdout JSON-RPC| ACP
    ACP -->|ClientSideConnection| CC
    ACP -->|ClientSideConnection| CX
    ACP -->|ClientSideConnection| GM
    REST --> LITELLM
```

**关键结论：前端（agent-canvas）只消费 agent-server 的 REST/WS；agent 后端（无论是 ACP 子进程还是直连 litellm）对前端完全不可见。** 想"接入 agent-canvas"只有一条路：让 mypi 成为 agent-server 后面的一个 agent 后端。

### 13.2 控制面 REST 端点（conversation_router.py 取证）

| 类别 | 端点 | 作用 |
|------|------|------|
| 会话生命周期 | `GET/POST /conversations`、`GET /search`、`GET /count`、`GET /{id}`、`batch_get`、`DELETE /{id}`、`PATCH /{id}`（update） | 创建/查询/删除/更新会话 |
| 运行控制 | `POST /{id}/pause`、`POST /{id}/interrupt`、`POST /{id}/run`、`POST /{id}/condense` | 暂停/打断/运行/压缩 |
| 分支 | `POST /{id}/fork`、`POST /{id}/navigate` | 分支切片 / 移动 HEAD |
| 确认 | `POST /{id}/set_confirmation_policy` | 确认策略（管控入口） |
| 模型/配置 | `POST /{id}/switch_acp_model`、`switch_profile`、`switch_llm` | 运行中切换模型/配置 |
| 安全 | `POST /{id}/update_secrets`、`set_security_analyzer` | 密钥/安全分析器 |
| 扩展 | `POST /{id}/load_plugin`、`POST /{id}/ask_agent` | 插件 / 问 agent |
| 目标 | `POST /{id}/stop_goal`、`resume_goal` | 目标暂停/恢复 |

### 13.3 WS 实时端点（sockets.py 取证）

- **`/sockets/events/{conversation_id}`**：实时事件流——第一消息为 `{"type":"auth","session_api_key":...}` 认证，之后推送 `Event`（MessageEvent / ToolCallProgress 等），对应前端实时看决策链路
- **`/sockets/bash-events`**：bash 工具输出流

### 13.4 ACP 协议（acp_agent.py 取证）——第三方 agent 接入方式

**传输**：`asyncio.create_subprocess_exec` 拉起 CLI 子进程 → stdin/stdout 走 JSON-RPC（`ClientSideConnection`）——**不是 HTTP，是子进程管道**。

**协议方法集**（与 agent 的交互面）：

| 阶段 | 方法 | 说明 |
|------|------|------|
| 握手 | `initialize(protocol_version=1)` | 拿 agent_name / agent_version / capabilities / auth_methods / mcp_capabilities |
| 认证 | `authenticate(method_id)` | codex-acp 等要求显式认证；gemini 走 `gemini-api-key` + gateway baseUrl |
| 会话 | `new_session` / `load_session` / `fork_session` | 创建 / 恢复（按 cwd 匹配）/ 分支 |
| 推理 | `prompt(...)` | 发送 prompt，**流式回传**：`session_update` 通知 → `on_event`/`on_token`/`on_activity` 回调（工具调用进度、token、心跳）→ bridge 转成 ConversationEvent 落盘 + WS 推前端 |
| 控制 | `cancel` | 打断 |
| 配置 | `set_session_model` / `set_session_mode` / `set_config_option` | 运行中换模型/模式/配置 |

**事件方向**：ACP server 的 `session_update` → `_OpenHandsACPBridge.on_event`（桥接）→ event_service 持久化 + WS 推送前端——与 mypi 的 hook 事件流同构（事件源 → 桥接 → 落盘 + 消费）。

### 13.5 对 mypi 接入 agent-canvas 的启示

**mypi 接入 agent-canvas 的唯一路径：作为 agent-server 的 agent 后端。** 两种位置：

| 位置 | 做法 | 评估 |
|------|------|------|
| **A. 作为 ACP server（推荐）** | mypi 实现 ACP server 端：被 openhands 的 `ACPAgent` 以子进程拉起，stdin/stdout JSON-RPC 应答 | 与 Claude Code/Codex/Gemini 完全同构；ACP 是 npm 组织（`@agentclientprotocol/*`），mypi 是 TS，库直接可用；**server 端只需实现协议方法 + 流式 session_update** |
| **B. 实现 agent-server 兼容层** | mypi 自己实现 conversation_router REST + WS | 工作量远大于 A：要把整个控制面协议栈搬进 mypi，且与 openhands 版本耦合 |

**推荐 A 的推论**：mypi 现有的 `AgentEvent`（hook 事件流）正好是 ACP `session_update` 的天然对应——把 AgentEvent 桥接成 ACP 的 `on_event`/`on_token` 即可，事件模型不需要重构。trace（OTLP）与 ACP 是两条独立通道：trace 给观测后端看，ACP 给 agent-canvas 看（并承担管控：prompt/cancel/fork）。


## 结论

OpenHands 验证了 mypi 的多项架构决策：hook 事件集（行业标准）、engram 注入（同构）、profiles（同构）、可观测性 provider 模式（与 eve 结论一致）。**最大的增量收获是 PathTrigger 规则注入**——它把"规范文件"从"LLM 自觉读"变成"触碰路径自动注入"，正是 mypi 用 check 外部强制之外的互补机制；其次是 Condensation 摘要事件化（dream roadmap 的直接参考）与事件树 fork（多窗口演进方向）。

**协议接入补充结论（第 13 节）**：OpenHands 是两层协议栈——控制面（前端）只消费 agent-server 的 REST/WS，agent 后端对前端不可见；第三方 agent（Claude Code/Codex/Gemini）经 **ACP 子进程协议**（stdin/stdout JSON-RPC）接入。mypi 想进 agent-canvas：**推荐作为 ACP server 被 `ACPAgent` 拉起**（与三大 agent 同构，TS 生态库可用），现有 AgentEvent 可直接桥接为 ACP 的 `session_update` 事件流，事件模型无需重构；OTLP（观测）与 ACP（管控）是两条独立通道。

# 调研：grok-build 的 Hook / 机制
> 场景: 调研 grok-build 的 Hook 机制

> 时间：2026-07-26
> 来源：https://github.com/xai-org/grok-build

## 项目概况

Grok Build 是 SpaceXAI（x.ai）的终端 AI 编码代理，提供全屏 TUI，支持代码理解、文件编辑、Shell 执行、Web 搜索和长任务管理。运行时支持交互模式、headless 模式（脚本/CI）和通过 ACP 协议嵌入编辑器。核心代码用 Rust 编写，仓库定期从 SpaceXAI 内部 monorepo 同步。

## 架构总览

### 核心 Crate 结构

| Crate | 职责 |
|-------|------|
| `xai-grok-pager-bin` | 组合根，构建 `xai-grok-pager` 二进制 |
| `xai-grok-pager` | TUI：回滚缓冲、提示、弹窗、渲染 |
| `xai-grok-shell` | Agent 运行时 + leader/stdio/headless 入口 |
| `xai-grok-tools` | 工具实现（终端、文件编辑、搜索等） |
| `xai-grok-workspace` | 主机文件系统、VCS、执行、检查点 |
| **`xai-grok-hooks`** | **Hook 系统核心**：发现、配置、调度、执行 |
| **`xai-grok-agent`** | Agent 构建器 + **Compaction 策略** + 系统提示 |
| **`xai-grok-sampler`** | LLM 采样器（流式处理） |
| `xai-hooks-plugins-types` | Hook/Plugin 类型共享定义 |
| **`xai-agent-lifecycle`** | 生命周期贡献者（Session/Turn 生命周期回调） |
| `xai-grok-memory` | 记忆后端（FTS + 向量混合搜索） |
| `xai-grok-mcp` | MCP 服务器集成 |
| `xai-grok-plugin-marketplace` | 插件市场 |

## Hook/拦截器机制

grok-build 拥有**完整的 Hook 系统**，核心实现在 `xai-grok-hooks` crate，架构如下：

### 1. Hook 事件定义

使用宏 `hook_events!` 定义 15 个事件，每个事件附带三个特征（traits）：

| 事件 | 显示名 | 门类型(GateKind) | Matcher 策略 | Hub 转发 |
|------|--------|-------------------|--------------|----------|
| `SessionStart` | session_start | Observe | Tested | ✓ |
| `UserPromptSubmit` | user_prompt_submit | Observe | Ignored | ✓ |
| `PreToolUse` | pre_tool_use | **Tool**（可拒绝） | Tested | ✗ |
| `PostToolUse` | post_tool_use | Observe | Tested | ✓ |
| `PostToolUseFailure` | post_tool_use_failure | Observe | Tested | ✓ |
| `PermissionDenied` | permission_denied | Observe | Tested | ✓ |
| **`Stop`** | stop | **Stop**（可阻止停止） | Ignored | ✓ |
| `StopFailure` | stop_failure | Observe | Tested | ✓ |
| `Notification` | notification | Observe | Tested | ✓ |
| `SubagentStart` | subagent_start | Observe | Tested | ✓ |
| **`SubagentStop`** | subagent_stop | **Stop**（可阻止停止） | Tested | ✓ |
| `SubagentEnd` | subagent_stop（同义别名） | Stop | Tested | ✓ |
| **`PreCompact`** | pre_compact | Observe | Tested | ✓ |
| **`PostCompact`** | post_compact | Observe | Tested | ✓ |
| `SessionEnd` | session_end | Observe | Tested | ✓ |

**GateKind 三种模式：**
- `Observe` — 被动监听，无法阻断操作
- `Tool` — `PreToolUse` 可以 `deny` 拒绝工具调用
- `Stop` — `Stop`/`SubagentStop` 可 `block` 阻止 turn 结束（让 agent 继续工作），或 `continue: false` 强制停止

### 2. Hook 处理器类型

两种处理模式：

- **Command（命令）**：运行本地 Shell 脚本或可执行文件，事件通过 stdin 传入 JSON，支持 `timeout` 和 `env` 映射
- **HTTP**：POST 事件 JSON 到远程 URL 端点

### 3. Hook 发现机制

多级加载，按优先级合并：

| 范围 | 路径 | 是否需要信任 |
|------|------|-------------|
| Global | `~/.grok/hooks/*.json` | 始终信任 |
| Global | `~/.claude/settings.json`（和 `settings.local.json`） | 始终信任 |
| Global | `~/.cursor/hooks.json` | 始终信任 |
| Project | `<project>/.grok/hooks/*.json` | 需要信任 |
| Project | `<project>/.claude/settings.json` | 需要信任 |
| Project | `<project>/.cursor/hooks.json` | 需要信任 |
| Config | `~/.grok/config.toml` 的 `[hooks]` 节 | 始终信任 |
| Config | `managed_config.toml` | 组织推送 |
| Plugin | 插件内嵌的 `hooks/hooks.json` | 按插件信任 |
| Client | ACP 协议 `_meta["x.ai/hooks"]` | 客户端注册 |

**项目信任机制**：首次打开项目时需执行 `/hooks-trust` 或 `--trust` 才能启用项目级 hooks，信任记录在 `~/.grok/trusted_folders.toml`，与 MCP/LSP 共享同一个目录信任网关。

### 4. Matcher 机制

每个 Hook 组可以有一个 `matcher`（正则表达式），用于按条件过滤：

- **PreToolUse** → 匹配工具名（如 `Bash`、`Write`、`Edit`）
- **PostToolUse/PostToolUseFailure/PermissionDenied** → 匹配工具名
- **SessionStart** → 匹配来源（`startup`、`resume` 等）
- **SessionEnd** → 匹配结束原因
- **SubagentStart/SubagentStop** → 匹配子代理类型（如 `explore`）
- **Notification** → 匹配通知类型
- **PreCompact/PostCompact** → 匹配触发方式（`manual` 或 `auto`）
- **StopFailure** → 匹配错误类型（`rate_limit`、`authentication_failed` 等）

支持 Claude 工具名别名的自动映射（如 `Bash` ↔ `run_terminal_command`）。

### 5. 调度与执行

三个调度入口：

```
dispatch_pre_tool_use()   → 返回 PreToolUseResult { decision, results }
dispatch_stop()           → 返回 StopDispatchResult { blocks, additional_context, ... }
dispatch_non_blocking()   → 返回 Vec<HookRunResult>
```

**fail-open 策略**：Hook 超时/崩溃/配置错误不会阻断操作，只有从 stdout 输出 `{"decision":"deny","reason":"..."}` 才明确拒绝。

**Stop 门控细节**：
- `Stop` hook 可输出 `{"decision":"block","reason":"test suite not run yet"}` 让 agent 继续工作
- 也可以输出 `{"continue":false,"stopReason":"budget exhausted"}` 强制终止
- 每轮最多 8 次 continuation，之后强制停止
- `Stop` 默认超时 600 秒（适合运行测试套件）

### 6. Cursor/Claude 兼容性

grok-build hook 格式兼容 Cursor 和 Claude Code 的 hook 格式：
- 支持 camelCase 事件名（`beforeShellExecution` → `PreToolUse`）
- 兼容 `~/.claude/settings.json` 和 `~/.cursor/hooks.json`
- 相同的 `matcher`、`command`、`timeout` 字段
- 相同的 Stop 门控输出词汇表（`decision`、`reason`、`continue`、`stopReason`）

## Plugin 机制

插件是**可分发单元**，打包 skills、slash commands、agents、hooks 和 MCP servers。

插件通过**市场（Marketplace）**分发。市场可以是 GitHub 仓库、Git URL 或本地文件夹。

插件目录结构：
```
my-plugin/
  plugin.json            # 可选清单
  skills/                # SKILL.md 文件
  commands/              # 斜杠命令
  agents/                # 子代理定义
  hooks/hooks.json       # Hook 配置
  .mcp.json              # MCP 服务器
```

安装：`grok plugin install deploy-tools --trust`

插件 Hook 注入环境变量：`GROK_PLUGIN_ROOT`、`GROK_PLUGIN_DATA`，让 Hook 脚本可感知所属插件。

## Lifecycle Contributor（扩展点架构）

`xai-agent-lifecycle` crate 提供了**基于 trait 的扩展机制**，这是内部 Rust 层面的插件架构，与用户层面的 Hook 系统不同：

| Trait | 方法 | 用途 |
|-------|------|------|
| `SessionLifecycleContributor` | `on_session_idle()` | 会话空闲时触发 |
| `TurnLifecycleContributor` | `on_turn_start()` / `on_turn_done()` / `on_turn_abort()` / `on_turn_error()` | Turn 生命周期回调 |
| `TurnInputContributor` | 贡献 `TurnInputFragment` | 向 turn 输入中注入片段 |
| `CommandContributor` | 提供 `CommandSpec` / `CommandInvocation` | 注册斜杠命令 |

这些 Contributor 通过 `ExtensionRegistry` 管理，注册在编译期或启动期，不能热加载。

## Compaction 机制（包含 Hook 集成）

### CompactionPolicy（`xai-grok-agent/src/compaction.rs`）

```rust
pub struct CompactionPolicy {
    /// 触发自动 compation 的上下文窗口使用率（%），默认 85
    pub auto_compact_threshold_percent: u32,
    /// 生成摘要的模型，None = 使用当前 session 模型
    pub compact_model: Option<String>,
    /// compaction 前是否运行内存刷新轮次
    pub memory_flush_enabled: bool,
    /// 每轮 compaction 的墙钟预算（秒）
    pub wall_clock_budget_secs: u64,
    /// 双通道 compaction：后台预摘要 + 最终摘要
    pub two_pass_enabled: bool,
}
```

### Hook 集成点

Compaction 生命周期中暴露两个 Hook 事件：

1. **`PreCompact`** — compaction 即将运行时触发（`source` 字段标明 `"manual"` 或 `"auto"`）
   - Observe 类型，不能阻断
   - 典型用途：在 compaction 前记录会话状态、备份日志、通知外部系统

2. **`PostCompact`** — compaction 完成后触发（同样有 `source` 字段）
   - Observe 类型
   - 典型用途：验证压缩结果、更新外部索引、清理临时资源

这两个 Hook 可以让外部系统感知并观测 conversation compaction 的完整周期。

## 对我 mypi Hook 系统的参考价值

| 可借鉴点 | 说明 |
|----------|------|
| **事件驱动设计** | 15 个事件覆盖 Session/工具/子代理/Compaction 全生命周期，mypi 可定义类似的事件集 |
| **事件三重特征** | GateKind（Observe/Tool/Stop）+ MatcherPolicy（Tested/Ignored）+ HubForward 的设计清晰可控 |
| **分层发现机制** | Global → Project → Plugin → Config → Client 的多级加载和合并模式，解决不同来源 hook 的优先级问题 |
| **fail-open 策略** | Hook 失败不阻断正常操作的设计降低了 hook 对系统稳定性的影响 |
| **matcher 正则过滤** | 按工具名/事件源/错误类型等过滤，避免了每个 hook 自己写条件判断 |
| **Stop 门控模式** | 允许 hook 阻止 agent 停止并返回反馈给模型，实现了"检查通过才能完成"的工作流 |
| **Compaction Hook** | `PreCompact`/`PostCompact` 为 mypi 的 compaction 设计提供了直接参考：在 Full-Replace Compaction 三阶段前后插入 Hook 点 |
| **JSON stdin/json stdout 协议** | Hook 输入输出用 JSON，简洁且可调试 |
| **lifecycle contributor trait 模式** | 内部扩展使用 trait 注册，清晰划分了"代码扩展"和"用户 hook"两个层面 |

## 差异点

| 方面 | grok-build | mypi 不需要照搬 |
|------|-----------|----------------|
| **插件市场** | 完整的插件市场分发系统（marketplace） | mypi 初期不需要插件分发，只需要 hook 系统 |
| **HTTP Hook** | 支持远程 HTTP endpoint | mypi 同进程内运行，HTTP hook 无意义 |
| **Cursor/Claude 兼容** | 需要兼容 Cursor 和 Claude Code 格式 | mypi 不需要兼容其他工具的 hook 格式 |
| **Rust trait 扩展** | `xai-agent-lifecycle` 的 Contributor 系统 | mypi 是 TypeScript，不需要 Rust 的 trait 系统；直接使用接口 + 注册表即可 |
| **逐行正则匹配** | 全部用 `HookMatcher`（正则）过滤 | mypi 可用更简单的函数式匹配（`(toolName) => boolean`） |
| **信任机制** | 项目级 hooks 需要目录信任 | mypi 目前不需要多级信任，单用户运行 |
| **宏定义事件** | events.rs 使用宏减少重复代码 | mypi 用 TypeScript 用 enum + interface 即可 |
| **TUI 管理** | `Ctrl+L` 弹窗管理 hooks | mypi TUI 暂无 hooks 管理面板，后续可加入 |
| **Stop 门控超时 600s** | 适合运行测试套件 | mypi 可按需选默认值 |

## 关键设计总结

```
```
  ┌─────────────────────────┐
  │  Plugin (插件市场分发)     │  ← 可选的组合分发层
  ├─────────────────────────┤
  │  Hook (事件驱动脚本/脚本)  │  ← 用户/团队可配的运行时扩展
  │  ├─ SessionStart         │
  │  ├─ UserPromptSubmit     │
  │  ├─ PreToolUse (阻断)     │
  │  ├─ PostToolUse          │
  │  ├─ Stop (门控)           │
  │  ├─ SubagentStart/Stop   │
  │  ├─ PreCompact           │
  │  ├─ PostCompact          │
  │  └─ SessionEnd           │
  ├─────────────────────────┤
  │  Lifecycle Contributor   │  ← 内部 Rust trait 扩展
  │  (Session/Turn 回调)      │
  ├─────────────────────────┤
  │  CompactionPolicy        │  ← 内置压缩策略
  │  (阈值/模型/双通道)        │
  └─────────────────────────┘
```

mypi 可以从 Hook 事件系统切入，先实现事件驱动的 Hook 机制，后续再考虑插件化分发。Compaction Hook（PreCompact/PostCompact）是直接对标 MISSION.md 中 Full-Replace Compaction 机制的配套设计。

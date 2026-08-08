# Codex computer_use 方案深度取证（源码级 + 分发物级）

> 创建日期: 2026-08-03 14:27
> 更新日期: 2026-08-03 14:46（确认插件闭源 + 混合架构 + harness 存在，修正初版推断性表述）；2026-08-03 14:55（概念澄清：harness 广义 vs 人类操作逻辑的编排）；2026-08-03 15:05（补充 grok_build 对照：computer=工作区沙箱非 GUI，tool_busy/permission_request 两机制）
> 场景: mypi 开发 `computer_use` 工具（带人类操作逻辑编排语义的 nuphus 桌面操作专用通道）前，用户要求深入 codex 的方案（用户点名：codex 用户生态最强）。回答"codex 的 computer_use 到底怎么做、有没有人类操作逻辑的编排（广义 harness 的核心维度）"，对照 nuphus 人类操作逻辑编排内建方向，验证 mypi computer_use 工具设计（接口隔离、busy/锁语义）。
> 前置: `2026-08-03-0856-computer-use-best-practices.md`（第 1.1 节 codex 浅层 API 取证）——本报告源码级深化并修正其"纯 MCP 扩展接入"结论。
> 方法: 本地源码取证（`D:/learn/agent/codex` 浅克隆 main）+ GitHub API 树扫描 + GitHub issues 社区取证（#28934/#25226/#36627/#36603/#34039/#34471/#30049/#36267/#21700）+ 官方文档/博客（changelog/GPT-5.4 公告/Windows sandbox 博客）+ npm registry 校验（闭源确认）。子 agent WebSearch 调研复核。

## 核心结论（一句话）

**codex 的 computer_use 是"云端模型决策 + 本地闭源运行时执行"的混合架构：模型侧（GPT-5.x，经 Responses API）根据截图发出鼠标/键盘命令（坐标点击），执行侧是随桌面应用分发的闭源本地运行时（`cua_node` + 私有包 `@oai/sky`，Windows 在沙箱内用 UIA 发现窗口 + 注入操作），CLI 主仓库只有接线点（Feature 开关/插件登记/需求声明）。"人类操作逻辑的编排"（焦点管理 + 点击前一致性校验 + 控制权授予，广义 harness 的核心维度）内建在本地运行时——与 nuphus 的 InputEngine 同构。**

## 概念澄清：harness（广义）vs 人类操作逻辑的编排

本报告涉及的"编排"概念分两层，先定义避免混淆（此前文档混用 "harness" 一词导致歧义）：

| 概念 | 定义（大白话） | codex | nuphus |
|------|--------------|-------|--------|
| **harness（广义，伞概念）** | agent 驱动电脑操作**全部编排机制**的总称——从输入事件（点击/滚动怎么发、什么节奏）到流程（先看再点、点完验证）到授权（能不能动、谁批准） | `@oai/sky` + helper（闭源） | InputEngine + AutomationLock（开源，源码已取证） |
| **人类操作逻辑的编排**（本报告核心关注，广义 harness 的核心维度） | 让操作流程**"像人"**：先感知确认再动手（不点没看过的窗口）、操作前校验目标/焦点、操作后验证结果、关键操作有授权控制 | Raise + 点击前一致性校验 + 控制权授予（行为证据，闭源未读源码） | `ensure_active`（激活→校验→强制）+ verify 缓存 + 事件级节奏 |

**关键区分**：
- 输入事件层的**节奏/焦点物理实现**（nuphus 点击 50ms、滚轮逐格 10ms、`ensure_active`）是"人类操作逻辑编排"在**事件层**的落地——机器怎么把一次点击发得像人
- 流程层的**感知→操作→验证编排**（点击前一致性校验、操作后核对、授权控制）是"人类操作逻辑编排"的**思想本身**——人分步操作电脑的思维流程

**本报告用词约定**：讲工具层物理实现用"**输入编排**"；讲流程层思想用"**人类操作逻辑的编排**"；两者都是广义 harness 的一部分。

## 1. 事实 vs 推断（严格区分）

### 1.1 事实（有源码/issue/官方资料证据）

| # | 事实 | 证据来源 |
|---|------|---------|
| F1 | codex CLI 主仓库**无 computer_use 实现代码**，只有接线点：Feature 开关（`Feature::ComputerUse`，Stable 默认启用）、插件登记名 `"computer-use@openai-bundled"`、需求声明 `allowLockedComputerUse`、保留命名空间 `computer`/`browser` | 本地源码：`codex-rs/features/src/lib.rs:1229` / `core-plugins/src/discoverable.rs:47` / `app-server-protocol v2` / `core/src/config/mod.rs:3062` |
| F2 | **实现闭源**：核心客户端库 `@oai/sky` 是私有 npm 包（npm registry 返回 Not found），随桌面应用分发 | npm registry 校验（issue #36627/#34471 佐证路径） |
| F3 | **发布历史**：GPT-5.4（2026-03-05）首个原生 computer-use 模型；Codex app 2026-04-16 macOS 首发、2026-05-29 Windows 支持。官方描述："seeing, clicking, and typing"（看见、点击、输入）、"issuing mouse and keyboard commands **in response to screenshots**"、"coordinate-based clicking" | 官方：`openai.com/index/introducing-gpt-5-4/`、`developers.openai.com/codex/changelog` |
| F4 | **本地运行时结构**（Windows）：`%LOCALAPPDATA%\OpenAI\Codex\runtimes\cua_node\<hash>\bin\` 含 `node_repl.exe`（Node REPL MCP server）+ `codex-computer-use.exe`（helper）；插件 wrapper `computer-use-client.mjs`（JS 可读）加载 `@oai/sky` | issue #34039（附 config.toml 证据）、#36627 |
| F5 | **沙箱隔离**：Windows 命令在降权沙箱进程树跑（`codex-windows-sandbox-setup.exe`，`CreateProcessAsUserW` 注入目标会话）；官方有 Windows sandbox 工程博客 | issue #28934、官方 `openai.com/index/building-codex-windows-sandbox/` |
| F6 | **进程通信**：`node_repl` 作为 MCP server 桥接 Codex 会话与本地 helper（named pipe `\\.\pipe\codex-computer-use-<guid>` / macOS Unix socket）；`mcp_servers.node_repl` + `setupComputerUseRuntime` | issue #25226/#36627/#34039 |
| F7 | **桌面控制**：Windows 用 **UIA（UI Automation）** 发现窗口 + 截屏；macOS 用 AppKit 可访问性 | issue #36603、#30049 |
| F8 | **人类操作逻辑编排·焦点管理（issue 行为描述，非源码取证）**：`perform_secondary_action(..., action: "Raise")` 窗口前置聚焦；**点击前目标一致性校验**——拒绝在未激活窗口上输入（"activate the target or take a fresh screenshot before retrying"）；截图与 accessibility tree 来源一致性检查（防截到别的窗口） | issue #36603（社区描述行为，未读源码——闭源 + 本机未装桌面应用） |
| F9 | **控制权授予机制（issue 行为描述，非源码取证）**：Settings > Computer Use 有 Chrome / Locked use / Any application 配置 + 开关；"Codex 接管电脑"可关闭（用户抱怨关不掉反复接管） | issue #30049、#36267（社区描述行为，未读源码） |
| F10 | **Chrome 扩展独立**：Chrome Web Store 扩展 "Codex"（ID `hehggadaopoacecdllhhajmbjkdcmajg`，v1.1.5，"Control Chrome with Codex."），给 computer use Chrome 内部上下文（URL/tab/DOM/登录会话）；与 computer-use 插件并列，共用 node_repl/sandbox 基础设施 | issue #21700、changelog 2026-06-16 |
| F11 | API 侧迁移：`computer-use-preview`（2025 CUA preview）已弃用，官方路径 `gpt-5.5` + `tools: [{type: "computer"}]`，动作从单次变批量 `actions[]` | `developers.openai.com/api/docs/guides/tools-computer-use`（Migration 节） |

### 1.2 推断（无直接证据，标注）

| # | 推断 | 说明 |
|---|------|------|
| I1 | 操作节奏（点击间隔毫秒数）内建在本地运行时 | 子 agent 查证："查不到公开的点击间隔/节流数值"——闭源细节，未取证 |
| I2 | 并发互斥有实现（防多 agent 同时操作） | 只有间接证据（控制权开关 #36267、sandbox policy 经 MCP meta 传递 #29211），无公开实现 |
| I3 | 模型决策链：截图 → 模型理解 → 批量 actions[] → 本地逐条执行 | 由 F3/F11 推断（官方描述"截图驱动"+"批量 actions"），非直接源码证据 |
| I4 | **人类操作逻辑编排的源码归属未取证**：焦点管理/一致性校验的物理实现可能在原生 helper（`codex-computer-use.exe` / macOS helper，UIA 操作需 native），`@oai/sky`（JS）更可能是编排层（流程控制/批量 actions 执行）——两者均为推断 | 未装桌面应用无法取证；如需确证需安装 Codex/ChatGPT 桌面应用后读 `%LOCALAPPDATA%\OpenAI\Codex\runtimes\cua_node\<hash>\` 与 `~/.codex/plugins/cache/openai-bundled/` |

## 2. 方案架构（混合：云端决策 + 本地执行）

```mermaid
flowchart TB
    subgraph "云端（OpenAI 平台）"
        M["GPT-5.x（经 Responses API）<br/>看截图 → 发出鼠标/键盘命令<br/>（coordinate-based clicking）"]
    end
    subgraph "本地（随桌面应用分发，闭源）"
        H["@oai/sky（私有 npm 包）<br/>computer use 核心客户端"]
        N["node_repl.exe（Node REPL MCP server）<br/>named pipe 桥接"]
        S["Windows sandbox（降权进程树）<br/>CreateProcessAsUserW 注入"]
        W["UIA 窗口发现 + 截屏<br/>焦点管理 Raise + 一致性校验"]
    end
    subgraph "CLI 主仓库（openai/codex，开源）"
        C1["Feature 开关（Stable 默认开）"]
        C2["插件登记 computer-use@openai-bundled"]
        C3["需求声明 allowLockedComputerUse"]
    end
    M --> H
    H --> N
    N --> S
    S --> W
    C1 -.-> H
    C2 -.-> H
    C3 -.-> M
```

**职责分层**：
- **决策层（云端）**：模型看截图想"下一步做什么"（点击/输入/滚轮）——视觉理解与决策在云端
- **执行层（本地闭源）**：`@oai/sky` + `node_repl` + helper 实际执行——截屏、UIA 找窗口、注入鼠标键盘、焦点管理，全在本地沙箱
- **接线层（开源 CLI）**：Feature/插件/需求声明——开源仓库对 computer_use 零实现

## 3. 人类操作逻辑的编排分析（广义 harness 的核心维度）

**有，且是完整一层**——不是裸的"截图→坐标点击"循环：

| 编排维度 | codex（证据） | nuphus（对照） |
|--------------|--------------|----------------|
| **焦点管理** | `action: "Raise"` 窗口前置 + **点击前目标一致性校验**（未激活窗口拒绝输入："activate the target or take a fresh screenshot before retrying"）+ 截图/accessibility 树一致性检查 | `ensure_active`：激活→校验→`AttachThreadInput` 强制；`target.verify()` 缓存 |
| **操作节奏** | 有（批量 `actions[]` 由本地运行时逐条执行；间隔数值闭源未公开） | 事件级内建（点击 50ms/滚轮 10ms/键盘 30-50ms） |
| **并发互斥** | 控制权授予机制（Settings 开关，人控）+ sandbox 隔离（间接证据，无公开实现） | `automation_lock` 跨进程文件锁（TTL 90s，busy 拒绝） |
| **隔离** | Windows sandbox 降权进程树（命令级隔离） | 无隔离（直接注入桌面）——nuphus 面向本机单用户场景 |

**结论**：codex 的焦点管理（Raise + 点击前一致性校验）与 nuphus 的 `ensure_active`（激活→校验→强制 + verify 缓存）**同构**——"人类操作逻辑的编排内建在实现层、agent 只声明意图"是两大主流方案的共识，mypi 集成 nuphus 方向正确。

## 4. 对 mypi 的启示（更新版）

### 4.1 接口隔离是行业范式（验证用户决策）

codex 用"Feature 开关 + 插件登记 + 需求声明"三层接线，**CLI 核心工具零改动**——与用户"不改 `mcp_call`、新增 `computer_use` 工具本身"的决策同构。

### 4.2 人类操作逻辑的编排内建在实现层（验证 nuphus 方向）

codex（云端模型 + 本地闭源运行时，编排逻辑在 `@oai/sky`/helper）与 nuphus（编排逻辑在 InputEngine）共同点：**agent 框架层不做操作编排**，视觉/操作/焦点/锁全部下沉到实现层。mypi 集成 nuphus = 本地版同构方案。

### 4.3 锁的语义分层（mypi 只需要本地互斥）

| 框架 | 互斥/控制机制 | 形态 |
|------|--------------|------|
| codex | 控制权开关（人控 Settings）+ 沙箱隔离 | 权限协商 + 隔离 |
| nuphus | `automation_lock` 跨进程文件锁（busy 拒绝） | 运行互斥 |

mypi 全本地单机场景：`computer_use` 工具的 **busy 自动重试 = automation_lock 的客户端配合**——不需要 codex 的控制权开关（无多用户/远程场景）。若未来多 agent 并发，nuphus 锁已覆盖跨进程互斥。

### 4.4 mypi 不需要三层接线（更简单）

codex 需要 Feature/插件/需求声明是因为**实现闭源远程分发**。mypi 的 nuphus 本地已配置（MCP server），一个 `computer_use` 工具即可——比 codex 简单一个数量级。

### 4.5 可借鉴：点击前一致性校验（nuphus verify 缓存的补充思路）

codex 的"未激活窗口拒绝输入 + 截图与 accessibility 树一致性检查"值得记录：nuphus 已有 `ensure_active` 校验，mypi 的 `computer_use` 工具可在返回中透出窗口激活状态，SKILL 层做最终确认（已有 `window-facts active` 校验流程）。

## 5. 补充：grok_build 对照（xAI，开源源码可读）

> 用户要求补充研究 `D:/learn/agent/grok_build` 的 computer use。子 agent 深挖结论 + 纠偏如下。

### 5.1 核心纠偏：grok 的 "computer" ≠ 操作系统 GUI

**grok_build 的 "computer" 是 workspace/沙箱（用户工作区"计算机"），不是本机 GUI**——全仓库无截图/鼠标/点击注入代码。它的 computer use = **在沙箱工作区执行开发工具**（bash/read/write/grep 等 8 个工具），与 codex/nuphus 的"操作本机 GUI"**不是一类**，更接近 codex 的 workspace/container 模型。因此它的 harness 是**工具调用分发器**，不是"人类操作逻辑编排"（逐项确认：焦点管理/操作节奏/点击前校验均无）。

### 5.2 架构：computer-hub 三件套

| crate | 职责 |
|-------|------|
| `xai-computer-hub-core` | 路由核心：`Transport` trait（Local/Remote 两实现）、`ToolRegistry`、`CompoundResolver`（local-shadows-remote）、`Principal` 授权身份 |
| `xai-computer-hub-sdk` | 两端 SDK：agent 侧 `ToolHarness`（3410 行，local-first 分发）+ "计算机"侧 `ToolServer`（注册 handler/执行/接收 hook）；连接池、demux 帧多路、会话 refcount、OIDC 认证、断线重连 |
| `xai-computer-hub-mcp-adapter` | 把任意 MCP server 桥进 hub（`McpBridge` → 每工具 `McpToolHandler`），hub 帧 ⇄ MCP `tools/call` 互转 |

**通信**：agent ↔ hub ↔ 沙箱走**自定义 JSON-RPC over WebSocket**（35 个 wire 方法，带 session_id envelope）；MCP 只是"外挂"——把第三方 MCP 服务器变成 hub 里的工具。

### 5.3 harness.rs（3410 行）= 工具调用分发器

local-first 分发（本地注册命中则进程内执行，未命中走远程，harness.rs:1306）、会话管理（open/bind/attach/unbind/close）、延迟绑定（首次远程调用才触发沙箱供给）、in-flight 流控、双向 hook（cancel/pause/before-after-turn/**permission_request**）、取消（cancel-on-drop）、断线重连重放。

### 5.4 与"人类操作逻辑编排"相关的两个机制（逐项对照）

| 机制 | grok_build | 对照 |
|------|-----------|------|
| 焦点管理/操作节奏/点击前校验 | **无**（它是工作区执行，非 GUI 操作） | codex/nuphus 才有 |
| **并发拒绝（busy）** | `tool_busy`（-32016）：三层 in-flight 上限 session 16 / connection 256 / 进程 1024，超限等 3s 拒绝（server.rs:257-284） | **与 nuphus `automation_lock` busy 同类概念**——并发操作必须拒绝 + 调用方重试。**跨三项目一致（grok/nuphus/codex 控制权）** → 验证 mypi computer_use 工具 busy 重试设计 |
| **授权/控制权** | `permission_request` 双向 hook：服务器→agent 发权限请求，agent 注册 handler 决定放行并 `hook_reply` 应答（harness.rs:1797-1861） | 对应 codex 的"控制权授予"——**可参考的开源授权模式** |

### 5.5 对 mypi 的启示（补充）

1. **busy 拒绝语义跨项目一致**：grok `tool_busy`（in-flight 上限拒绝）/ nuphus `automation_lock`（互斥锁拒绝）/ codex 控制权开关——三项目都做"并发/接管必须显式拒绝 + 调用方重试"。**mypi `computer_use` 工具的 busy 自动重试不是过度设计，是行业通用语义**。
2. **授权模式可选参考**：grok 的 `permission_request` hook（agent 侧 handler 决定放行）是"授权控制"的开源实现模板——若 mypi 未来需要"关键操作需授权"，可参考此模式（当前 nuphus 场景不需要，记录备用）。
3. **工具分发 vs 操作编排要分清**：grok 的 harness 是工具路由/治理（local-first/流控/hook），nuphus/codex 的输入编排是操作执行（焦点/节奏）——两类 harness 维度不同，mypi 用的是后者（nuphus 已内建），不要混淆。

## 6. 参考

**源码**：`D:/learn/agent/codex`（openai/codex，浅克隆 main）；关键位置：`codex-rs/features/src/lib.rs:1229` / `core-plugins/src/discoverable.rs:47` / `core/src/config/mod.rs:3062` / `app-server-protocol v2 ComputerUseRequirements.ts` / `app-server/src/request_processors/config_processor.rs:441`
**补充源码（grok_build，xAI，开源）**：`D:/learn/agent/grok_build/crates/common/xai-computer-hub-{core,sdk,mcp-adapter}/`（harness.rs 3410 行、server.rs in-flight 流控、bridge.rs MCP 桥）

**官方文档/博客**：
- Codex changelog（computer use 发布：2026-04-16 macOS / 2026-05-29 Windows / 2026-06-16 Chrome 扩展 / 2026-07-09 GPT-5.6 加速）：https://developers.openai.com/codex/changelog
- Computer use API 指南（gpt-5.5 + `computer` tool + 批量 actions[] + custom harness 概念）：https://developers.openai.com/api/docs/guides/tools-computer-use
- GPT-5.4 发布（首个原生 computer-use 模型）：https://openai.com/index/introducing-gpt-5-4/
- Windows sandbox 工程博客：https://openai.com/index/building-codex-windows-sandbox/
- Codex harness / App Server 架构：https://openai.com/index/unlocking-the-codex-harness/

**GitHub issues（openai/codex，社区取证）**：#28934（沙箱失败）、#25226（node_repl 桥）、#36627（macOS 桥 + @oai/sky 路径）、#36603（Windows UIA + 焦点管理 Raise/一致性校验）、#34039（Windows 运行时结构）、#34471（插件版本）、#30049（Settings 页面）、#36267（控制权开关）、#21700（Chrome 扩展）

**前置研究**：`2026-08-03-0856-computer-use-best-practices.md`（修正对象）、`2026-08-03-1127-computer-use-non-multimodal-tools.md`、`2026-08-03-1406-nuphus-operation-harness.md`

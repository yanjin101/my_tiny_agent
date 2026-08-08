# Computer Use 研究报告：现有 agent 框架的接入方式与最佳实践

> 场景: mypi 的 check 需要"computer_use 调用接口"（用户决策 B：check 只输出待视觉检测清单，由 agent 决定是否调 computer_use）。研究现有 agent 框架怎么做 computer_use——是 built-in 还是外部工具，找到可参照的最佳实践（用户点名 codex：用户生态最强）。结论将输入 check 新增 computer_use 接口功能的 design。

> 创建日期: 2026-08-03 08:56
> 来源: 本地源码取证（openhands / openhands-sdk / Claude Code 源码）+ GitHub API 取证（openai/codex，103k★，Rust）
> 前置研究: `2026-08-03-0154-openhands-agent-sdk.md`（第 13 节协议接入全景）

## 核心结论（一句话）

**主流 coding agent 的 computer_use 都不是 built-in 工具，而是"MCP server 扩展接入"——agent 框架只提供 MCP 客户端协议层（连接管理/工具目录/认证），computer_use 是用户/生态方通过 MCP server 注入的第三方实现；agent 框架与具体 computer_use 实现完全解耦，实现可随时替换。** 这验证了 check 做"调用接口而非实现"的设计方向。

---

## 1. 各框架取证

### 1.1 codex（openai，103k★，Rust）——用户点名的目标

**结论：无 built-in computer_use 工具，纯 MCP 扩展接入**

- 核心工具集（`codex-rs/core/src/tools/`）只有：apply_patch、shell、mcp、extension_tools、multi_agents（spawn/resume/send_input）、approvals 等——**没有任何 computer/browser/screenshot 工具**
- `ComputerUseRequirements.ts`（app-server-protocol）：仅 `{ allowLockedComputerUse: boolean | null }`——是**桌面应用协议层的需求声明**，不是 agent 工具
- `desktop_app/`（mac.rs/windows.rs）：只是"打开/安装 Codex 桌面应用"的辅助逻辑，不是 computer_use 本体
- **MCP 层是完整的一等公民**（`codex-mcp/`）：connection_manager（连接生命周期/资源/启动）、tool_catalog（工具目录缓存）、elicitation（OAuth 认证）、rmcp_client、server——**协议层做得很全**，说明 computer_use 走 MCP 是设计意图
- 结论：**codex 把"视觉/浏览器能力"完全交给 MCP 生态**，框架只做 MCP 客户端基础设施

### 1.2 OpenHands（本地 SDK 取证）

**结论：包装外部 `browser-use` 库，不是自研**

- `openhands-tools/openhands/tools/browser_use/`：定义.py（工具参数/截图/观察）+ impl.py + server.py
- `server.py` 头部：`from browser_use.dom.markdown_extractor import ...` + `CustomBrowserUseServer(LogSafeBrowserUseServer)`——**继承外部 `browser-use` 库的 server 类**，只加"提取网页为 markdown"和"录制"两个增强
- impl.py docstring："Browser tool executor implementation using **browser-use MCP server wrapper**"——明确是 MCP server 包装
- 工具面：导航/点击/输入/截图/提取 markdown/录制，截图以 base64 进 LLM 上下文（`to_llm_content` → ImageContent）
- 结论：**OpenHands 也是"外部库 + 薄包装"**，自带一个 browser_use MCP server 集成（比 codex 多了一点，因为它是端到端产品），但实现本体仍来自外部 `browser-use` 项目

### 1.3 Claude Code（本地源码取证，旧版）

**结论：工具集无 computer 工具，走 MCPTool**

- 工具目录（src/tools/）：Bash/FileEdit/Glob/Grep/MCPTool/NotebookEdit/REPL/Skill 等——**无 computer/browser 工具**
- 浏览器/计算机能力由 `MCPTool` 接入（用户配置 MCP server，如 browser-use 的 MCP server）
- 结论：**与 codex 一致——MCP 是 computer_use 的接入通道**

### 1.4 kimi-code（本地源码取证）

**结论：无 computer_use 工具，只有读图能力**

- 工具只有 `file/read-media.ts`（读图片）+ `image-compress.ts`——是"读本地图片进上下文"，不是 computer_use
- 结论：**kimi-code 连 MCP 接入都没做全**（MVP 阶段），印证"computer_use 不是 coding agent 的标配 built-in"

---

## 2. 最佳实践总结

### 2.1 三种接入模式对比

| 模式 | 代表 | 特点 | 适用 |
|------|------|------|------|
| **A. MCP server 扩展（主流）** | codex / Claude Code / OpenHands | 框架只做 MCP 客户端层，computer_use 是第三方 MCP server（如 browser-use），实现可换 | 生态最成熟，解耦最彻底 |
| **B. 外部库薄包装** | OpenHands（browser-use） | 框架内置一个集成，但实现本体是外部库，可替换 | 端到端产品想开箱即用 |
| **C. 自研 built-in** | 无（kimi-code 只有读图） | 框架自己写 computer_use | 极少见——工作量大、生态锁死 |

**结论：行业共识是 A/B——computer_use 实现与 agent 框架解耦，通过 MCP 协议接线。**

### 2.2 接口契约要点（来自 codex MCP 层与 OpenHands 工具面）

- **MCP 协议层**（codex 做全的）：连接管理（生命周期/资源/启动）、工具目录（tool_catalog 缓存）、认证（OAuth elicitation）、工具调用（tool_call + progress 通知）
- **视觉结果进 LLM**（OpenHands）：截图 base64 → `to_llm_content` → ImageContent 块——**截图是发给 LLM 看的，不是给人看的**
- **需求声明**（codex）：协议层用 `ComputerUseRequirements` 声明"是否需要锁定的 computer use"——**能力是协商出来的，不是硬编码**

### 2.3 概率性工具的定位（用户决策 B 的支撑）

- 所有框架都把 computer_use 当**工具**而非**检查器**：调用的时机/结果解读是 agent 的职责
- 检测类用法（如"看图判断 mermaid 报错"）是**工具的新消费场景**，但框架层无先例——因为框架把 computer_use 定义为"操作浏览器/桌面"，不是"视觉检测"
- 这与 check 的用法差异：check 要的是**视觉检测**（看截图找报错），不是**视觉操作**（点击/导航）——**接口契约应聚焦"截图 + 结果解读"，复用 computer_use 的截图能力，丢弃操作能力**

---

## 3. 对 mypi check 的启示

### 3.1 设计方向确认（用户决策 B 的正确性）

**check 不做 computer_use 实现，做"调用接口"**——与行业最佳实践一致（agent 框架都只做接线，不做实现）。具体形态：

```
check（确定性）
  ├── @mermaid-js/parser 等确定性校验（主通道）→ error/warning
  └── "待视觉检测清单"输出（新接口）→ info 级
        └── 消费方（agent/人）决定是否调 computer_use 工具
              └── 结果解读：概率性，agent 自行判断（不阻断）
```

### 3.2 接口契约草案（供 design 细化）

| 项 | 草案 |
|----|------|
| 输入 | `{ target: 文件路径 | 图块, kind: "mermaid" | "layout" | "visual", hint?: string }` |
| 输出 | `{ status: "found" \| "not-found" \| "unknown", detail?: string, confidence?: number }` |
| 触发 | check 检测到"确定性校验无法判定"的目标时，输出清单（不自动调） |
| 实现 | 配置声明（哪个 computer_use 工具，如 browser-use MCP / 其他），**可换** |
| 文档标注 | "概率性工具，agent 不要完全信任结果；检测不出来无妨"（info 级语义） |

### 3.3 与 MCP 的关系（下一步研究点）

- mypi 已有 MCP 概念（`src/tools/`？需确认）——若 mypi 已支持 MCP 客户端，check 的 computer_use 接口可以直接走 mypi 的 MCP 层（对齐 codex 模式）
- 若 mypi 未支持 MCP：check 的接口可以先做成"配置外部命令"（spawn 一个 computer_use CLI 拿结果），后续 MCP 化

---

## 3.5 computer_use MCP 市场调研（2026-08-03 补充）

> codex 官方文档无内置推荐列表（它只提供 `codex mcp` 管理命令），实际是社区生态。按用途分三类。

### 3.5.1 浏览器操作类（web 自动化）

| 项目 | ★ | 语言 | 特点 |
|------|---|------|------|
| **browser-use/browser-use** | 107.6k | Python | **行业事实标准**——OpenHands 即包装它；自带 MCP server（`browser_use/mcp/`），可直接被 codex 消费 |
| **hangwin/mcp-chrome** | 12.2k | TS | Chrome 扩展版 MCP（走扩展而非 CDP） |
| **BrowserMCP/mcp** | 6.9k | TS | 浏览器 MCP 提供器（代理模式） |
| **Saik0s/mcp-browser-use** | 955 | Python | browser-use 的 MCP 薄封装 |

### 3.5.2 桌面/系统操作类（computer use 本体）

| 项目 | ★ | 语言 | 特点 |
|------|---|------|------|
| **trycua/cua** | 20.9k | HTML | computer-use 2.0 驱动 + 跨 OS 编排 |
| **CursorTouch/Windows-MCP** | 6.6k | Python | **Windows 桌面控制**（截图/点击/输入）——mypi 在 Windows，直接相关 |
| **mediar-ai/mcp-server-macos-use** | 346 | Python | macOS 桌面控制 |
| **domdomegg/computer-use-mcp** | 340 | TS | 轻量桌面控制（作者自嘲"probably a bad idea"） |

### 3.5.3 多模态 agent 栈（视觉理解 + 操作一体）

| 项目 | ★ | 语言 | 特点 |
|------|---|------|------|
| **bytedance/UI-TARS-desktop** | 38.4k | TS | **开源多模态 agent 栈**——GUI agent 全套（截图/理解/操作），视觉能力最强 |
| **web-infra-dev/midscene** | 14.5k | TS | 视觉驱动 UI 自动化（跨平台） |
| **agent-infra/sandbox** | 5.5k | Python | 浏览器+shell+文件+MCP 一体化沙箱 |

### 3.5.4 对 check 的可用性评估

- **browser-use（107.6k）**：浏览器操作事实标准，自带 MCP server，生态最广；但它是"浏览器自动化"，check 要的"看 VS Code 报错"是**桌面应用截图**，不直接覆盖
- **CursorTouch/Windows-MCP（6.6k）**：Windows 桌面控制，能截屏幕（含 VS Code 窗口），**最贴合"看编辑器里的 mermaid 报错"场景**；mypi 跑在 Windows
- **UI-TARS-desktop（38.4k）**：视觉理解最强，可作为"检测质量优先"时的替代实现

**设计结论**：check 的 computer_use 接口不绑定具体工具——**接口契约（截图/检测 → 结果）通用，实现层配置可换**：初期指向 Windows-MCP（桌面截图），生态更成熟后可换 UI-TARS（视觉理解更强）。与"实现可随时换"的设计一致。

### 3.5.5 预装候选深度研究（2026-08-03 补充，源码取证）

> 用户决策：Windows-MCP 与 browser-use 作为 mypi 的**"出厂预装"第三方 MCP**（类似手机出厂默认应用——预装、可选、可换）。以下为源码取证（clone 到 `D:/learn/agent/windows-mcp`）。

#### ① CursorTouch/Windows-MCP（6.6k★，2M+ 用户，MIT，Python）

**定位**：Windows 桌面 MCP server——UI 自动化（文件/应用/UI 交互/QA 测试）。PyPI 发布（`uvx windows-mcp` 即装即用），已入 MCP Registry，stdio 传输（`uv run windows-mcp serve`）。

**核心机制（对 check 的"视觉检测"场景关键）**：

| 维度 | 事实 |
|------|------|
| 截图技术 | PIL ImageGrab + mss（`desktop/screenshot.py`），可选 UIA 标注叠加（`use_annotation` 画边界框） |
| UI 理解 | **UIA（Windows UI Automation）树**——读取元素结构/文本/坐标（`uia/` 模块：core/controls/patterns/events），非纯视觉识别 |
| 视觉声明 | "Use Any LLM (Vision Optional)——不依赖传统 CV 或微调模型"——同时给 UI 树文本 + 截图，**无视觉模型也能用** |

**工具集**：
- **Screenshot**：快速截图 + 光标位置 + 窗口摘要（跳过 UI 树，快）
- **Snapshot**：截图 + **完整 UI 树**（按钮/文本框/菜单带坐标、可滚动区域）+ `use_vision=True` 返回带光标高亮截图；`use_annotation=False` 得干净截图
- 输入类（Click/Type/Scroll/Move/Shortcut/Wait）、App 控制、剪贴板、进程/注册表——操作能力，check 不需要

**对 check 的适配性**：
- ✅ 能截桌面/VS Code 窗口——直接解决"看编辑器里 mermaid 报错"的输入来源
- ✅ **UI 树文本 + 截图双通道**——检测可先用 UIA 文本找报错（快、较确定），截图兜底（概率性）——比纯截图更稳
- ✅ 接口可换：MCP server 是 stdio 标准，check 只要实现 MCP 客户端调用 `Snapshot/Screenshot`，未来换 UI-TARS 只改配置
- ⚠️ 截图捕获**整个桌面**（含其他窗口）——隐私边界需在 check 文档标注（只截目标窗口或提示用户）
- ⚠️ Python 3.13+ / uv 运行时依赖——check 接口需处理"工具未安装"降级（unknown 状态）
- ⚠️ `use_annotation` 边界框可能遮挡小字——检测场景建议 `use_annotation=False`（干净截图）

#### ② browser-use/browser-use（107.6k★，Python）

**定位**：浏览器操作事实标准（OpenHands 即包装它）。自带 MCP server（`browser_use/mcp/`：server.py / controller.py / client.py / cli_mcp.py），可被任意 MCP 客户端消费。

**对 check 的适配性**：
- ✅ 浏览器场景的 computer use（网页自动化/视觉理解）——若 check 未来要检测"网页渲染的文档/图表"，它覆盖
- ⚠️ **不覆盖桌面应用**（VS Code 不是浏览器）——check 的核心场景"看编辑器报错"仍需 Windows-MCP
- 定位：与 Windows-MCP **互补**——一个管桌面（编辑器），一个管浏览器（网页文档）；两者都作为预装 MCP 时按目标分流

#### ③ 预装定位（手机出厂默认应用类比）

```
mypi 出厂预装 MCP（默认应用，可选/可换/可禁用）
├── Windows-MCP   ← 桌面检测（VS Code 报错、窗口状态）—— check 视觉检测主通道
├── browser-use   ← 浏览器自动化（网页文档/图表检测）—— 补充通道
└── （实现层可换：配置指向任意 MCP server，如 UI-TARS 替换检测质量）
```

- **预装 ≠ 常驻**：预装是指 mypi 提供开箱即用的 MCP 配置（`uvx windows-mcp` 等），agent 按需拉起，不是常驻进程
- **预装 ≠ 依赖**：核心 check 逻辑（确定性校验）不依赖 MCP；MCP 只是"视觉检测"的可选增强通道
- **预装 ≠ 锁定**：配置声明实现（哪个 MCP server），换实现只改配置，与"接口通用、实现可换"一致

---

## 4. 不能照搬的

- **codex 的完整 MCP 客户端层**（connection_manager/elicitation/tool_catalog 数百文件）：mypi check 只需要"调用一个工具拿截图/结果"，不需要管理多个 MCP server 的 OAuth/目录/生命周期
- **OpenHands 的 browser-use 完整集成**（录制/注入脚本/会话管理）：check 只需要"截图 + 视觉解读"，录制/操作能力是 browser-use 的完整产品面，超出 check 需求
- **computer_use 的"操作"语义**：check 要的是"视觉检测"，不是"浏览器操作"——接口只暴露截图/检测能力，不暴露导航/点击（避免 check 变成 browser agent）

## 5. 参考

- codex（openai/codex，103k★，Rust）：https://github.com/openai/codex（API 取证：`codex-rs/core/src/tools/`、`codex-rs/codex-mcp/`、`ComputerUseRequirements.ts`）
- OpenHands SDK browser_use：`D:/learn/agent/openhands-sdk/openhands-tools/openhands/tools/browser_use/`（外部 `browser-use` 库 MCP server 包装）
- Claude Code 源码：`D:/learn/agent/Claude Code/claude-code-source-code/src/tools/`（无 computer 工具，走 MCPTool）
- kimi-code 源码：`D:/learn/agent/kimi-code/packages/agent-core/src/tools/`（只有 read-media/image-compress）
- 生态事实：browser-use（外部库）是多数 agent 的 computer_use 实现来源

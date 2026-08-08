# Design: computer-use 模块（自包含 CLI 插件 — 屏幕操作引擎 + workflow 规范）

> 创建日期: 2026-08-03 23:15
> 场景: computer-use 正式化为 `built-in-cli/computer-use/` 自包含 CLI 并打包为 kimi code 插件（stdio，无需常驻）。本文档根据代码事实重写，替代 `computer-use-layers.md` 与 `computer-use-cli.md`（均已归档）。

## 1. 模块定位

**computer-use = 屏幕操作引擎 + workflow 编写规范**，交付形态是**自包含 CLI**（`built-in-cli/computer-use/`，与 check 同级），可打包为 kimi code 插件（stdio MCP server）或注册进 mypi 项目级 MCP（config.toml [mcp]）。

- 解决：coding agent 需要"看屏幕/操作窗口"（验证渲染、读 UI、操作编辑器/浏览器）时，用一套**消化过、有信号、带节奏**的 screen_* 工具，而不是裸 nuphus OCR 全量元素表（上下文爆炸、触发 Windows bug）
- 不解决：项目规范检查（那是 check）；场景决策（那是主 agent）；通用 GUI 自动化框架（只做 coding agent 场景的适配层）

## 2. 代码结构（事实）

```
built-in-cli/computer-use/          ← 自包含 CLI（独立包 @mypi/computer-use）
├── package.json                   ← tsx ^4 + @nuphus/nuphus-mcp ^0.1.3
├── bin/computer-use.js            ← CLI 入口（help --json / engine / check-workflow / verify / cleanup）
├── install.mjs                    ← 双目标安装器（--target kimi | mypi）
├── kimi.plugin.json               ← kimi 插件清单（skills / agents / mcpServers stdio / commands）
├── SKILL.md                       ← workflow 编写规范 skill（放工具内部，自包含）
├── skills/computer-use-workflow/SKILL.md  ← 同上，install 复制到目标 skill 目录的副本源
├── agents/screen-operator.md      ← 反射弧 agent 定义（tools 白名单仅 mcp__plugin-computer-use_engine__*）
├── commands/start.md              ← 插件命令（/computer-use:start）
├── examples/good-example.md       ← workflow 正例（阶段 C 摘录）
├── examples/bad-example.md        ← workflow 反例（4 种错误形态）
├── workflow.md                    ← 当前已验证 workflow（0154 验证模板，engine run 注入执行）
└── src/
    ├── engine.ts                  ← 引擎（nuphus MCP adapter + run/resume 驱动 + 进程生命周期管理）
    ├── workflow-check.ts (+.test.ts) ← check-workflow 子命令实现
    ├── win32-place.py             ← 布局原语（ShowWindow + SetWindowPos）
    └── mcp/                       ← config.ts（双兼容解析）/ mcp-client.ts / toml.ts / types.ts
```

## 3. 四层架构

| 层 | 组件 | 职责 | 约束 |
|----|------|------|------|
| **L1 手眼** | nuphus MCP | 原子屏幕操作（perceive/mouse/input/window_activate）+ 内建人类操作逻辑（事件级节奏、automation_lock 跨进程互斥） | 只执行不决策 |
| **L2 引擎** | engine.ts（nuphus MCP adapter） | 包装 nuphus 为**消化版 screen_\* 工具**（截断/去噪/报错提取）；窗口级感知；确定性信号（content_changed / no_progress / errHits）；**进程生命周期管理**（反射弧 pid 注册/启动清场/停止清理）；≤5s 超时 | 给可决策信号，不做语义判断 |
| **L3 kimi -p（小脑 + 神经反射弧）** | screen-operator（kimi -p session） | **小脑**（session / wire 记忆）：保持执行上下文（动作怎么编排、上一步结果）；**神经反射弧**（机制）：感知→判断→动作自动环路；workflow 由引擎注入；tools 白名单仅 `mcp__plugin-computer-use_engine__*`（插件引擎通道） | **同一进程两个身份，职责不可混淆**：小脑只记忆不做判断；反射弧只做低层快速判断，不做目标级推理 |
| **L4 大脑** | 主 agent + 用户 | 写 workflow、启动 run/resume、观察输出、转达确认、收尾汇报 | **零 screen_\* 调用**；中断后先 engine cleanup |

**心智模型（人体反射弧）**：大脑（用户+主 agent）= 目标/确认；小脑（kimi -p session wire）= 执行上下文记忆；**神经反射弧（kimi -p 机制）** = 感知刺激→快速判断→动作输出的自动环路；手眼（nuphus）= 原子操作。

**关键语义**：**"判断当前是什么状态"（preview/源码、滚动位置、报错与否）是反射弧固有职责**（感知→动作环路里的低层判断），不是引擎规则判断，也不是小脑高级认知——引擎给信号（刺激），反射弧消费信号做判断+动作。

## 4. 引擎（L2）

### 4.1 运行形态

engine.ts 是**单一进程多命令**：`npx tsx src/engine.ts <cmd>`（或经 bin 转发）。命令：

| 命令 | 用途 |
|------|------|
| `mcp` | **stdio MCP server**（插件/项目级 MCP 通道），kimi 管理生命周期，无需常驻——主形态 |
| `http-mcp` | HTTP MCP server（:17891），常驻调试形态 |
| `serve` | HTTP 命令服务（:17890），调试形态 |
| `run` | 驱动反射弧：读 workflow.md 注入 → spawn `kimi -p`（screen-operator）——**端到端唯一入口** |
| `resume` | 续跑已有反射弧 session（.run/engine.session） |
| `cleanup` | 清残留反射弧进程（读 .run/engine.pid → 进程树 taskkill /T /F） |
| `act/back/type/hotkey/scroll/perceive` | HTTP 客户端命令（连 :17890），调试用 |

### 4.2 工具清单（12 个，MCP 暴露）

| 工具 | 职责 | 信号/机制 |
|------|------|----------|
| `screen_perceive {target_hwnd?}` | 窗口级/全屏感知，消化摘要 | `elements_count` / `texts[前15]` / `targets[前15]` / `errHits` / `content_changed` / `no_progress` |
| `screen_perceive_region {x,y,width,height}` | 区域聚焦感知（局部小字） | 同上（region 维度） |
| `screen_window_title {hwnd}` | Win32 确定性读标题（毫秒级，不受 OCR 影响） | **确认文档/窗口的唯一可靠通道** |
| `screen_act {hwnd}` | 激活目标窗口 | API 激活 + 点击 fallback 双通道（Windows 前台锁）+ 前台校验重试 ≤2 |
| `screen_layout_windows {left_hwnd,right_hwnd}` | 确定性布局（左终端/右目标） | 走 win32-place.py（ShowWindow+SetWindowPos） |
| `screen_clear_obstacles {target_hwnd,target_keyword}` | 清遮挡目标窗口的全屏窗口 | 确定性枚举→移出屏幕（x:-32000） |
| `screen_click {x,y}` | 单击 | 坐标取 targets 元素中心 x+w/2,y+h/2 |
| `screen_scroll_page {x,y,hwnd,direction}` | 键盘翻页滚动（PageDown/Up） | **滚动不感知**，滚动后必须反射弧 perceive 确认 |
| `screen_hotkey {hwnd,keys}` | 快捷键（逗号分隔） | — |
| `screen_type {hwnd,text}` | 逐字符输入+单独回车 | 逐字符 + 过滤稳定 + 单独回车 |
| `screen_back {hwnd}` | 归还前台到用户窗口 | 激活+校验+重试 ≤2，**确认阶段第一步必须调用** |
| `screen_scroll {x,y,amount}` | 鼠标滚轮滚动（不在 agent 白名单） | 保留兼容，白名单 11 工具不含它 |

### 4.3 确定性信号（闭环状态机）

- **`content_changed`**：跨调用感知指纹对比（按 focus 维度：window hwnd / region / fullscreen），动作后 perceive 判断动作是否生效——`false` = 动作无效，换动作
- **`no_progress`**：连续 3 次感知内容相同 → 程序化放弃信号（最高优先级，立即阶段 E，LLM 无法绕过）
- **`errHits`**：OCR 文本命中报错模式（`Parse error`/`Expecting`/`error on line`/`Lexical`）
- **鼠标节流**：任意两次鼠标事件间隔 ≥120ms（源头预防非人类高频注入触发鼠标驱动异常）

### 4.4 进程生命周期管理

- **pid 注册**：engine run/resume spawn 反射弧时写 `.run/engine.pid`（反射弧 kimi 进程）
- **启动前清场**：engine run 第一步 cleanup——读 pid 文件，进程存活则 `taskkill /PID <pid> /T /F` 杀进程树 + 删文件；扫描命令行含 `--agent-file`+`screen-operator` 的 kimi 进程兜底清理
- **停止清理**：runKimi close/error 清 pid 文件；超时杀反射弧走进程树
- **手动兜底**：`engine cleanup` 命令，主 agent 任何中断后程序化清场（不靠 LLM 自觉排查）

### 4.5 路径与环境

- `PROJECT_ROOT` = `COMPUTER_USE_PROJECT_ROOT` 环境变量（插件 stdio 下 cwd 是 managed 副本，由启动方注入）→ 回退 `process.cwd()`
- 读项目 `config.toml [mcp]` 拿 nuphus/windows/browser server 定义（`mcp/config.ts` `loadProjectMcpConfig`，双兼容：项目级 TOML + 模块级 mcp.json）
- `TEMP_DIR = CLI_ROOT/.run`（截图/会话文件）；`.run/engine.session`（反射弧 session_id，resume 用）；`.run/engine.pid`（反射弧 pid，cleanup 用）

## 5. CLI（bin/computer-use.js）

CLI Harness 标准（help --json / JSON 输出 / ERR_XXX 错误码）。命令：

| 命令 | 用途 |
|------|------|
| `help` | 命令 Schema → JSON |
| `engine <mode>` | 启动引擎：`stdio`（映射到 engine.ts `mcp`——bin 层参数名与 engine.ts 命令名需显式映射）或 `http-mcp` |
| `check-workflow --file <path>` | 校验 workflow 结构合规（默认自身 workflow.md）：结构完整 / 工具名白名单 / 状态→动作形态 / 头部日期+场景 |
| `verify` | 自测试：内置 workflow 合规 + 引擎可启动 |
| `cleanup` | 清残留反射弧进程（复用引擎 cleanup） |

## 6. 安装（install.mjs）

**双目标安装器** `node install.mjs --target <kimi|mypi>`，**mypi 绝不污染用户目录**：

| 目标 | 动作 | 形态 |
|------|------|------|
| `--target kimi` | 全量拷贝 CLI 到 `~/.kimi-code/plugins/managed/computer-use/` + `npm install --omit=dev`（自包含依赖）+ 写 `.env`（真实项目根，engine stdio 读它注入 COMPUTER_USE_PROJECT_ROOT）+ 登记 `plugins/installed.json` | **kimi 插件机制**（kimi.plugin.json mcpServers stdio，kimi 管理生命周期） |
| `--target mypi` | 写项目 `config.toml [mcp.servers.engine]`（stdio，指向 `built-in-cli/computer-use/bin/computer-use.js engine stdio`）+ 复制 SKILL 到 `.agents/skills/` + npm install 到 CLI 源目录（自包含） | 项目级 MCP（工具名 `mcp__engine__*`） |

**插件 stdio 约束**：自包含依赖 + 显式项目根（.env 注入）缺一不可；kimi 插件环境 `process.execPath` 指向 kimi 自身（spawn node 必须用 `npm_node_execpath ?? "node"`）。

## 7. 反射弧（L3）与 MCP 通道

- **agent 文件**：`agents/screen-operator.md`，`tools: [mcp__plugin-computer-use_engine__*]`——模型看到前过滤 + 执行前强制，杜绝滑回 Read/Grep/Bash
- **通道事实（实测）**：kimi 的 MCP 配置来源 = 全局插件 + 工作区根 `.kimi-code/mcp.json`；**不读 `config.toml [mcp]`**（那是 mypi 运行时）。反射弧加载全局插件引擎 `plugin-computer-use:engine`（stdio，kimi 管理生命周期），工具名 `mcp__plugin-computer-use_engine__screen_*`（12 个）
- **mypi 侧通道**：`config.toml [mcp.servers.engine]`（stdio）→ mypi 的 mcp_call 用 `mcp__engine__*`，与 kimi 插件通道并存，命名不同不冲突
- **双 nuphus 边界**：主 agent 会话与反射弧会话各自拉起插件引擎（各连一个 nuphus）；主 agent 按执行契约零操作（引擎 idle），反射弧独占操作——不同时抢锁，风险可控

## 8. 执行契约（L4）

- **端到端唯一入口 = `engine run`/`resume`**：workflow.md（或 prompt）由引擎注入，反射弧执行，输出 stream-json 透传给主 agent
- **主 agent 零 screen_\* 调用**（直接操作屏幕 = 背离大小脑架构）
- **进程管控程序化**：engine run 启动前自动清场；中断后 `engine cleanup` 一键清理——不靠 LLM 自觉排查

## 9. 文档地图（本模块相关）

| 文档 | 位置 | 说明 |
|------|------|------|
| 本设计 | `designs/computer-use/engine.md` | 引擎设计（当前文档） |
| OpenHands 壳 design | `designs/computer-use/openhands-shell.md` | 壳集成 + 大脑介入（状态机/控制面/harness） |
| 架构 spec | `specs/computer-use/architecture.md` | 模块架构（层模型/状态机/升级机制） |
| workflow spec | `specs/archive/computer-use-workflow-spec.md` | 三件套（SKILL/example/check-workflow）规格 |
| workflow 模板 | `built-in-cli/computer-use/workflow.md` | 引擎注入执行的可执行模板 |
| 编写规范 skill | `built-in-cli/computer-use/SKILL.md` | workflow 编写规范 |
| 小脑 agent | `built-in-cli/computer-use/agents/screen-operator.md` | L3 定义 |
| 架构闭环 plan | `plans/computer-use-arch-loop.md` | 进程管理/隔离/契约实施步骤 |
| 踩坑记录 | `computer_use_goal_runtime/archive/pitfalls.md` | 坑 1–37（活跃） |
| 旧架构/CLI design | `designs/archive/` | 历史（已归档） |

## 10. 风险与边界

| 项 | 说明 |
|----|------|
| 主 agent 直接调 screen_* 工具 | 背离架构——文档/SKILL 硬约束；程序化兜底：cleanup 清场 |
| 主 agent 会话与反射弧会话双引擎（双 nuphus） | 主 agent 零操作（引擎 idle），反射弧独占——不同时抢锁，风险可控（§7） |
| OCR 概率性 | 感知结果每次不同；关键判断重试 1 次确认；文档确认走 window_title（确定性） |
| screen_scroll 废弃 | 在 MCP_TOOLS 但不在 agent 白名单，保留兼容不冲突 |

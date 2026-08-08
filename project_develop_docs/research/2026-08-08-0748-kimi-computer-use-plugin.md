> 创建日期: 2026-08-08 07:48
> 场景: 研究 kimi code 已安装的 computer-use 插件（`~/.kimi-code/plugins/managed/computer-use`）——解剖"kimi 插件"这一形态：插件清单机制、分层架构、引擎设计、workflow 规范与安装器。**与本项目 `mcp_service/mcp_tools/computer-use/` 模块的内部文档无关**（那是项目内自包含文档中心，研究对象是 kimi 侧已安装的插件实例）。

# kimi code 插件机制解剖——以 computer-use 插件为例

## 核心发现（一句话）

kimi 的 computer-use 插件 = 一个**自包含插件包**（kimi.plugin.json 声明 5 类扩展点：skill / agent / command / MCP server / 界面信息），内部是四层"手眼"分工（主 agent → kimi -p 反射弧子 agent → 引擎 adapter → nuphus MCP），引擎把"屏幕操作"消化成 11 个 `screen_*` 工具，并**用程序化的确定性信号（content_changed / no_progress / errHits）强制闭环**——LLM 只做语义判断，防死循环、防动作无效全部由引擎代码兜底。

## 研究对象与边界

- **研究对象**：`~/.kimi-code/plugins/managed/computer-use/`——一个已安装到 kimi 用户目录的插件实例（`package.json` 中包名为 `@mypi/computer-use` v0.1.0，源码见 `package.json:2`）。
- **"kimi 插件形态"指什么**：插件被 kimi code 识别、加载、调用的整套约定——`kimi.plugin.json` 清单、`~/.kimi-code/plugins/managed/` 目录、`skills/ agents/ commands/ mcpServers` 四类扩展点。这是本篇的视角：**一个插件包在 kimi 生态里长什么样、怎么被使用**。
- **与本项目无关的边界**：mypi 项目内也有 computer-use 业务模块（`mcp_service/mcp_tools/computer-use/`，含 `computer_use_goal_runtime/` 新架构等），本篇**不**研究该模块的内部文档/实现；两者同源（本插件的早期安装副本，`install.mjs:13` 注释仍写"CLI 在 built-in-cli/computer-use/"），但读者如需项目内架构请读模块自己的 agent.md/SKILL.md，不读本篇。

## 来源

研究对象全部为 **primary source**（本机已安装插件的实际文件）：

| 文件 | 作用 |
|------|------|
| `kimi.plugin.json` | 插件清单（5 类扩展点声明） |
| `package.json` / `package-lock.json` | 包身份与依赖（`@nuphus/nuphus-mcp` + `tsx`） |
| `bin/computer-use.js` | CLI 入口（help / engine / check-workflow / verify） |
| `src/engine.ts` | 引擎核心（905 行：原语实现 + 双 MCP server 形态 + run/resume） |
| `src/mcp/config.ts` / `toml.ts` / `types.ts` / `mcp-client.ts` | MCP 配置解析（双兼容）+ 零依赖 MCP 客户端 |
| `src/workflow-check.ts` / `workflow-check.test.ts` | workflow 结构校验器 + 契约测试 |
| `src/win32-place.py` | 纯 Win32 窗口布局原语 |
| `workflow.md` / `SKILL.md` / `skills/computer-use-workflow/SKILL.md` | workflow 规范文档（模板 + 纪律） |
| `agents/screen-operator.md` | kimi -p 子 agent 定义（tools 白名单） |
| `commands/start.md` | slash 命令（启动引擎） |
| `examples/good-example.md` / `bad-example.md` | 正反例 |
| `install.mjs` | 双目标安装器（kimi / mypi） |

> 注：`.env`（13 字节，仅存一行项目根路径，供引擎定位项目 config.toml，见 `install.mjs:51` 写入逻辑）与 `.run/`（运行时 OCR 截图缓存）不展开。

---

## 1. kimi 插件是什么（先用人话说）

**know-what**：kimi code 的"插件"（plugin）是一套**放在固定目录、自带清单、自包含依赖**的扩展包。kimi 启动时扫 `~/.kimi-code/plugins/managed/` 下的每个子目录，读里面的 `kimi.plugin.json`，按清单把该插件的 skill / agent / 命令 / MCP 服务器注册进自己的能力面——注册完，普通 kimi 会话就能用插件声明的东西，**不需要用户手动配置**（`install.mjs:42` "插件自包含，kimi 开箱即用"）。

**know-how**：想看本机装了哪些插件 → `ls ~/.kimi-code/plugins/managed/`；看单个插件声明了什么 → 读它的 `kimi.plugin.json`。

## 2. 插件清单 kimi.plugin.json：五个扩展点

插件的"身份证"就是 `kimi.plugin.json`（`kimi.plugin.json:1-19`），它声明了 5 类东西：

| 字段 | 指向 | 作用（大白话） | 对应文件 |
|------|------|--------------|---------|
| `skills` | `./skills/` | 注入"怎么做"的知识文档（LLM 按需加载） | `skills/computer-use-workflow/SKILL.md` |
| `agents` | `./agents/` | 定义可被 `kimi -p` 启动的**子 agent**（带 tools 白名单） | `agents/screen-operator.md` |
| `mcpServers` | `engine` server | 注册一个 MCP server（AI 与工具的标准化接口），kimi 负责拉起 | `bin/computer-use.js engine stdio` |
| `commands` | `./commands/` | 注册 slash 命令（`/xxx` 让 LLM 执行一段指令） | `commands/start.md` |
| `interface` | 显示名/简介 | 插件管理界面里给人看的名称与描述 | —（纯展示） |

关键点：**一个插件可以同时是 skill + agent + command + MCP server 四合一**——知识（skill）、执行主体（agent）、快捷入口（command）、工具面（MCP）各司其职，`kimi.plugin.json:5-14`。

> 补充：`kimi.plugin.json` 的 `mcpServers.engine` 用的是 `command + args`（stdio 方式，`kimi.plugin.json:8-11`），而引擎源码还支持 `http-mcp` 常驻方式（url 连接），两种形态见第 4 节。

## 3. 整体架构：四层"手眼"分工

插件解决的是"**让 AI 真正操作 Windows 屏幕**"的问题（点哪里、看哪里、按什么键）。它的分工是四层，每一层只干一类事（`workflow.md:17-31` 的 mermaid 图）：

```mermaid
flowchart TB
    U["用户（零操作，只等结果）"]
    A["主 agent（大脑）<br/>普通 kimi 会话，编 workflow"]
    S["screen-operator（反射弧）<br/>kimi -p 子 agent，tools 白名单<br/>只准调 mcp__engine__*"]
    E["引擎 adapter（MCP server）<br/>bin/computer-use.js + engine.ts"]
    N["nuphus MCP（手眼）<br/>@nuphus/nuphus-mcp"]
    W["Windows 桌面（真实屏幕）"]

    U <--> A
    A --"skill/command 加载规范"--> S
    A --"kimi.plugin.json mcpServers<br/>拉起 stdio 或连 http :17891"--> E
    S --"screen_* 工具调用（MCP）"--> E
    E --"desktop_* 原生调用（MCP stdio）"--> N
    N --"Win32 截图 / OCR / 鼠标键盘"--> W
    E --"确定性信号<br/>content_changed / no_progress / errHits"--> S
```

各层职责（大白话）：

- **主 agent（大脑）**：不碰屏幕。负责把任务写成"workflow"（执行指引），启动引擎，把任务丢给反射弧，最后读结论（`workflow.md:4` "由主 agent 编写"）。
- **screen-operator（反射弧）**：一个**被限制工具的 kimi -p 子会话**——`tools` 白名单只有 `mcp__engine__*`（`agents/screen-operator.md:6-8`），**没有 Read/Grep/Bash**。它按 workflow 一步步调 `screen_*` 工具，像神经反射弧：感知 → 判断 → 动作 → 确认。
- **引擎 adapter（手）**：插件的执行核心，把底层 MCP 工具"消化"成 11 个面向反射弧的 `screen_*` 工具，并负责超时、节流、确定性信号（见第 4 节）。`engine.ts:222-331` 列出全部工具。
- **nuphus MCP（眼/手）**：第三方屏幕自动化 MCP（`package.json:14` 依赖 `@nuphus/nuphus-mcp`），提供最底层的截图/OCR/鼠标键盘/窗口操作。引擎通过自研的零依赖 MCP 客户端调用它（`src/mcp/mcp-client.ts`）。

**为什么中间要隔一层引擎，不直接让子 agent 用 nuphus？** 源码注释给了答案（`engine.ts:225`）：nuphus 的原始返回是全量元素表，上下文爆炸、且没有"动作是否生效"的信号——引擎把原始感知**消化**成摘要 + 信号，子 agent 才能做出可确认的决策。这是"确定性工程 × Agent 混合驱动"的落地：**程序负责不能出错的环节（信号、超时、节流），LLM 负责动态语义判断**。

### 两种引擎形态

| 形态 | 启动方式 | 生命周期 | 适用 |
|------|---------|---------|------|
| **stdio MCP** | `bin/computer-use.js engine stdio`（内部映射为 engine.ts `mcp` 模式，`bin/computer-use.js:112`） | 由 kimi 插件系统拉起，进程随会话 | 插件默认路径（`kimi.plugin.json:8-11`） |
| **http-mcp** | `bin/computer-use.js engine http-mcp`（engine.ts `httpMcpServe`，`:721`） | 常驻 `http://127.0.0.1:17891/mcp`，模型只加载一次 | 手动后台启动，url 连接（`commands/start.md:5-11`） |

> 注意：这两种都暴露**同一套** 11 个 `screen_*` 工具，只是传输层不同（stdio 行协议 vs HTTP POST JSON-RPC）。`engine.ts` 里还有一个更早的 `serve` 模式（`:807`，HTTP `/cmd` 自定义协议，给旧 CLI 客户端用），MVP 遗留，插件主路径不走它。

## 4. 引擎 = nuphus MCP adapter：消化 + 确定性信号

引擎是整份插件最有借鉴价值的代码。三个设计点：

### 4.1 消化（上下文友好，`digestPerceive`，`engine.ts:377-408`）

原始 `desktop_perceive` 返回整屏 OCR 元素全量表，直接丢给 LLM 会淹没上下文。引擎消化为：

```jsonc
{
  "ok": true,
  "window_focus": "window:460498",   // 感知范围
  "content_changed": true,            // ← 关键信号
  "no_progress": false,               // ← 关键信号
  "consecutive_same": 0,
  "elements_count": 42,               // 元素总数（不展开）
  "ocr_count": 300,
  "errHits": [],                      // 报错关键词命中（最多 5 条）
  "texts": [ /* 关键文本，最多 15 条 */ ],
  "targets": [ /* 前 15 个元素带坐标 {text,x,y,w,h}，供点击定位 */ ]
}
```

规则：**只给摘要和"前 N 个"**，坐标元素是点击用的（`workflow.md:14` "点击用 targets 坐标，元素中心 x+w/2, y+h/2"）。

### 4.2 三个确定性信号（闭环状态机的核心，`trackProgress`，`engine.ts:354-372`）

引擎按感知目标（窗口/区域/全屏）维护"内容指纹"（文本拼接的哈希），推出两个程序强制信号，加上报错正则，共三个：

| 信号 | 判定规则 | 含义（大白话） | 强制层 |
|------|---------|--------------|--------|
| `content_changed` | 本次指纹 ≠ 上次指纹 | **动作生效了吗？** 滚动/点击后内容没变 = 动作无效 | 程序强制，即时暴露 |
| `no_progress` | 连续 ≥3 次指纹完全相同 | **卡住了吗？** 感知一直一样 = 放弃信号，禁止继续重试 | 程序强制（`workflow.md:53` "最高优先级"） |
| `errHits` | OCR 文本正则匹配 `Parse error / Expecting / error on line / Lexical / unexpected`（`engine.ts:97`） | **报错了吗？**（本插件场景 = mermaid 渲染报错） | 程序预筛 |

配套细节：
- region 感知坐标会漂移导致指纹 key 无限增长 → 坐标取整到 50px 网格归一化（`engine.ts:344-352`），状态 Map 上限 64 条、超出删最旧（`engine.ts:339-341`）。
- `no_progress` 保留"连续 3 次相同"阈值，是因为 OCR 噪声会让指纹频繁微变——见注释（`engine.ts:336-338`）。

### 4.3 人类节奏 + 超时（防驱动 bug 与死等）

- **鼠标事件节流 ≥120ms**：源码注释记录了一个真实坑（`engine.ts:47-50`）——nuphus 非人类高频注入会触发 Windows 鼠标驱动异常，系统设置无法修复，只能重连硬件。所以任何两次鼠标事件间隔强制 ≥120ms（`throttledMouse`，`engine.ts:54-60`）。
- **一步 ≤5s**：每个 `tools/call` 包 5 秒超时（`engine.ts:614`），超时返回结构化 `{ok:false, error:"timeout:..."}` 而不是抛栈，服务继续存活（`withTimeout`，`engine.ts:102-115`）。workflow 纪律同步要求"超时不死等，分析后决定"（`workflow.md:102`）。
- **激活窗口双保险**（`cmdAct`，`engine.ts:121-153`）：先 API `desktop_window_activate` + 轮询校验；失败则**模拟点击目标窗口标题栏**——Windows 前台锁拒绝 `SetForegroundWindow`，但注入的鼠标点击被当作真实用户输入，能突破锁（注释 `engine.ts:130-132`）。归还前台（`cmdBack`）同一套路。

### 4.4 其他引擎原语（确定性优先）

- `screen_window_title`：用 Win32 只读窗口标题确认"当前打开的是哪个文档"，**不依赖 OCR**（`engine.ts:433-446`，调 `built-in-cli/window-facts/` 的 Python 脚本）——OCR 是概率性的，窗口标题是确定性的。
- `screen_layout_windows`：用纯 Win32 原语 `win32-place.py`（ShowWindow 恢复最小化 + SetWindowPos 摆位）做左右半屏布局（`engine.ts:461-509`）。注释解释了**为什么不用** Win+←/→ 快捷键（全局按键作用于发键瞬间的前台窗口，两次按键可能打在同一个窗口上，坑 26）和 nuphus 的 move/resize（对最小化窗口无效，Electron 会记忆几何还原，坑 22/27）。
- `screen_clear_obstacles`：只移"接近全屏（≥90% 面积）且遮挡目标中心、标题不含关键字"的窗口，普通窗口绝不碰（`engine.ts:513-538`）——保守规则，避免误移用户窗口。

## 5. workflow 规范 + 校验器：让反射弧可闭环

反射弧（子 agent）是 LLM，写死步骤它就会机械执行、遇到意外就崩。插件的解法是**"状态→动作决策规则"的 workflow 规范 + 程序校验器**：

### 5.1 规范文档（skill，`skills/computer-use-workflow/SKILL.md`）

- 结构模板强制章节（`SKILL.md:23-66`）：`0. 总则`（执行者/引擎/目标/核心纪律"先感知→再判断→后动作→再确认"）→ `0b. 布局约束` → `1. 确定性阶段`（可写线性清单）→ `1b. 放弃阈值`（重试≤2 / no_progress 立即停 / content_changed:false 换动作 / 时间预算≤3 分钟）→ `2+. 状态→动作决策阶段` → `5. 归还前台+输出结论` → `6. 纪律` → `7. 已知边界`。
- 任务粒度标准（`SKILL.md:68-73`）：**一步 = 一个 `screen_*` 工具调用**，每步三要素（感知前置 → 动作 → 确认）。决策阶段必须写"状态→动作"规则而非固定顺序。
- 工具名白名单 11 个（`SKILL.md:75-79`）。
- 正反例：`examples/good-example.md`（阶段 C 的"先感知判断预览已开/源码再决定是否按 ctrl+shift+v"，防止 toggle 关掉预览）vs `examples/bad-example.md`（5 类常见错误：线性无感知/粒度太粗/工具名错/缺放弃阈值/滚动单向）。

### 5.2 程序校验器（check-workflow，`src/workflow-check.ts`）

"规范"不能只靠 LLM 自觉，于是有 CLI 子命令 `check-workflow`（`bin/computer-use.js:56-67`），程序化校验 4 点（`workflow-check.ts:44-84`）：

1. **头部**：`> 创建日期` + `> 场景` 缺失 = error
2. **结构完整**：0 总则/放弃阈值/归还前台/纪律/已知边界 缺 = warning
3. **工具名白名单**：workflow 里引用的 `screen_*` 不在 11 个白名单内 = error（"工具名写错 = 子 agent 调用必崩"）
4. **状态→动作形态**：决策阶段（`## 2` 到 `## 5` 之间）含 `content_changed/感知判断/回溯/双向` 等语义；含滚动任务必须双向 = warning 否则退化线性

配套 5 个契约测试（`workflow-check.test.ts`）：合规 0 error 0 warning、缺头报错、工具名错报错、线性退化 warning、白名单 11 个。

> 借鉴点：**"规范 = 文档模板 + 程序校验器"两条腿**——文档给 LLM 认知，校验器给确定性兜底，且校验点全部对应真实踩过的坑（坑 23/24/25/26/27/28，见 `workflow.md` 与 `bad-example.md` 内的标注）。

## 6. 双目标安装器 install.mjs

一个插件包，两种安装目标，`install.mjs:1-5` 注释一句话说清：

```mermaid
flowchart LR
    A["install.mjs<br/>--target <kimi|mypi>"]
    A -->|"--target kimi"| B["拷贝整个插件包到<br/>~/.kimi-code/plugins/managed/computer-use/"]
    B --> B1["npm install 依赖<br/>（tsx + nuphus-mcp）"]
    B1 --> B2["写 .env = 项目根路径<br/>（引擎 stdio 模式定位 config.toml）"]
    B2 --> B3["登记 ~/.kimi-code/plugins/installed.json<br/>（幂等，更新不重复）"]
    A -->|"--target mypi"| C["只写项目级，不碰用户目录"]
    C --> C1["config.toml 插 [mcp.servers.engine]<br/>（stdio 方式）"]
    C1 --> C2["复制 SKILL 到 .agents/skills/<br/>computer-use-workflow/"]
```

- **--target kimi**（`install.mjs:30-85`）：递归拷贝（排除 `.run/.git`）→ 装依赖 → 写 `.env`（项目根注入，解决"managed 副本 cwd 读不到项目 config.toml"的问题，`bin/computer-use.js:98-107`）→ 登记 `installed.json`（`id/root/source/enabled/installedAt/updatedAt/originalSource`，幂等更新）。
- **--target mypi**（`install.mjs:88-136`）：写项目 `config.toml` 的 `[mcp.servers.engine]`（stdio 命令方式）+ 复制 SKILL 到 `.agents/skills/`，**不触碰用户目录**。
- 两者都幂等 + 安装后自检 + JSON 输出（`status/code/data`）。

> 借鉴点：**"安装 = 幂等拷贝 + 依赖自包含 + 登记 + 自检"四步**，且区分"用户级（managed）"与"项目级（config.toml + .agents/）"两种隔离粒度。

## 7. 关键技术细节（自包含工程）

| 技术点 | 实现 | 为什么 |
|--------|------|--------|
| MCP 客户端 | 零依赖 `McpClient`（`src/mcp/mcp-client.ts`）：spawn 子进程 + readline 逐行 JSON-RPC 2.0，最小子集 initialize/tools/list/tools/call，`McpClientError` 带 ERR_ 错误码 | 不引 @modelcontextprotocol/sdk，包体可控；错误码可被上层映射 |
| MCP 配置解析 | 双兼容（`src/mcp/config.ts:1-10`）：项目级 `config.toml [mcp]`（TOML command 方式）+ 模块级 `.kimi-code/mcp.json`（JSON url 方式）；探测顺序 项目级 → 模块级 → 默认禁用（`:32-40`） | 同一引擎两种宿主（kimi 插件 / mypi 项目）一套代码 |
| TOML 解析 | 内置最小解析器（`src/mcp/toml.ts`）：只解析节头 + key=value（字符串/布尔/数组/数字），支持 `[a.b."c.d"]` 带引号键 | 自包含，不依赖项目 src |
| 窗口布局 | `src/win32-place.py`：纯 Win32 ctypes（ShowWindow SW_RESTORE + SetWindowPos），毫秒级，输出 JSON | 绕开 nuphus 对最小化/Electron 窗口的缺陷（坑 22/26/27） |
| 运行 TypeScript | `tsx`（`bin/computer-use.js:85-93` 解析 tsx 路径，managed 内 node_modules 优先，回退 CLI 源目录） | 插件被拷贝到 managed 后依赖自包含 |
| 子 agent 驱动 | `run/resume`（`engine.ts:649-712`）：`kimi --agent-file=... --prompt=... --output-format=stream-json` 起会话，解析 `session.resume_hint` 存 session_id 供 resume（`-r <sid>`）；`KIMI_CODE_EXPERIMENTAL_FLAG=1` 环境变量 | 任务 prompt 固化在引擎（`TASK_PROMPT`，`engine.ts:634-647`），主 agent 只观察 |

---

## 结论 / 与 mypi 的相关性

**结论**：kimi 的 computer-use 插件是一个完整示范——**"kimi 插件" = 自包含包（kimi.plugin.json 五扩展点）+ 四层手眼架构 + 引擎消化/确定性信号 + workflow 规范/校验器 + 双目标安装器**。它的核心方法论不是"屏幕操作"本身，而是**把"AI 操作真实世界"拆成"确定性工程（保下限）+"Agent 语义判断（管弹性）"**：引擎用程序给出 content_changed/no_progress/errHits 三个信号和 5s 超时/120ms 节流，反射弧只做"看信号 → 决定下一步"。

**与 mypi 的相关性（能借鉴什么、不照搬什么）**：

1. **机制对照**：kimi 插件清单（skills/agents/commands/mcpServers）与本项目"五种机制"（skill/CLI/MCP/hook/check/cron）是同一套思考的不同表达——知识注入（skill）、执行主体（agent）、确定性检查（check-workflow ↔ 本项目 check CLI）、工具面（MCP）。本项目机制表见根 AGENTS.md「机制设计哲学」节，二者互相印证。

2. **可借鉴：确定性信号模式**。`content_changed`（动作生效确认）与 `no_progress`（连续相同即放弃）是通用的"闭环状态机"原语——本项目 `computer_use_goal_runtime` 的 `content_changed/no_progress/errHits` 信号即同源（workflow.md 中引用一致）。做任何"Agent 操作外部环境"的环节，都该先问"程序能给出什么确定性信号，让 LLM 不必猜"。

3. **可借鉴：规范两条腿**。"workflow 模板文档 + check-workflow 程序校验器"与 mypi 的「文档规范 + check 强制」完全同构；校验点从真实踩坑（坑 23-28）反向提炼，而非拍脑袋——这与 AGENTS.md「踩坑闭环 = 预防分流」原则一致。

4. **可借鉴：双目标安装器**。"用户级（managed 拷贝 + installed.json 登记）vs 项目级（config.toml + .agents/skills/，不污染用户目录）"的隔离粒度，值得 mypi 其他可安装组件复用。

5. **不照搬**：① 插件包名仍是 `@mypi/computer-use` 且引用旧路径 `built-in-cli/computer-use/`（`install.mjs:13`）——这是**早期 MVP 的安装副本**，项目内的新架构（`computer_use_goal_runtime`、`infra/service-manager` 等）已演进，本篇只作插件形态样本，不代表项目当前实现；② 自研 MCP 客户端/Toml 解析器是为"零依赖自包含"取舍，mypi 项目内已有现成依赖时不必重复造；③ 插件的 `run/resume` 驱动 kimi -p 的方式（`KIMI_CODE_EXPERIMENTAL_FLAG`）依赖实验性环境变量，作了解即可，不建议复制为长期依赖。

# Design: computer-use 自包含 CLI（引擎 + workflow 规范三件套）

> 创建日期: 2026-08-03 22:30
> 场景: ① computer-use 引擎当前是临时产物（`.mypi/temp/engine.ts`），需要正式化为独立 CLI（`built-in-cli/computer-use/`，与 check 同级）② workflow 编写依赖主 agent 自觉，需要 skill + example + 程序化校验三件套，且**全放工具内部**（自包含）③ MCP 依赖收敛到 `third_party/mcp/`（nuphus 二进制 + windows/browser venv）
> 状态: 待评审

## 1. 目标

1. **引擎正式化**：`.mypi/temp/engine.ts` → `built-in-cli/computer-use/src/engine.ts`（nuphus MCP adapter，可独立运行）
2. **workflow 编写规范三件套**：SKILL.md（规范）+ examples/（正反例）+ `check-workflow` 子命令（程序化校验），全在 CLI 内部
3. **MCP 依赖收敛**：`third_party/mcp/`（nuphus 二进制引用 + windows/browser venv）

## 2. 目录结构（目标）

```
built-in-cli/computer-use/          ← 自包含 CLI（与 check 同级）
├── package.json                   ← 独立包（@mypi/computer-use）
├── bin/computer-use.js            ← CLI 入口（CLI Harness 标准：help --json）
├── install.mjs                    ← 双目标安装器（--target kimi|mypi）
├── src/
│   ├── engine.ts                  ← nuphus MCP adapter（迁自 .mypi/temp/engine.ts）
│   ├── workflow-check.ts          ← check-workflow 子命令实现
│   └── win32-place.py             ← 布局原语（ShowWindow + SetWindowPos，迁入）
├── SKILL.md                       ← workflow 编写规范 skill（放工具内部）
├── examples/
│   ├── good-example.md            ← 正例（已验证 workflow 摘录）
│   └── bad-example.md             ← 反例（错误形态 + 标注）
└── workflow.md                    ← 当前已验证 workflow（模板/正例源）

third_party/
└── mcp/
    ├── nuphus-mcp/
    │   └── README.md              ← 源码仓库链接 + 版本（0.1.3），二进制经 npm
    ├── windows-mcp/
    │   └── venv/                  ← windows_mcp Python venv（git 忽略）
    └── browser-use/
        └── venv/                  ← browser-use venv（git 忽略，如保留 browser server）
```

## 3. 关键设计决策

### 3.1 引擎迁移

- `.mypi/temp/engine.ts` + `.mypi/temp/win32-place.py` 迁入 `built-in-cli/computer-use/src/`
- 迁移时修正：
  - 路径引用（`../../src/tools/builtins/mcp/...` → 相对 CLI 包内）
  - `loadMcpConfig` 依赖 src 模块 → 改为 CLI 内独立配置解析（复制，避免跨层依赖）
- **配置解析双兼容**（用户决策：模块级兼容 + 项目级兼容同时存在）：
  - **项目级（mypi built-in）**：复制 `config.toml` 的 `[mcp]` 解析逻辑（TOML，command 方式，nuphus/windows/browser server 定义）——mypi 运行时用
  - **模块级（kimi code）**：同时兼容 `.kimi-code/mcp.json`（JSON，`mcpServers.engine.url` 方式，url 连接 engine server）——kimi code 用 url 连接 computer-use 引擎（当前 `.kimi-code/mcp.json` 已是此形态：`{"mcpServers":{"engine":{"url":"http://127.0.0.1:17891/mcp"}}}`）
  - 两个解析器并存：CLI 启动时探测环境（mypi 项目根有 config.toml [mcp] → 项目级；kimi code 环境有 mcp.json → 模块级），或参数指定
  - **字段差异**：config.toml 用 `command + args`（进程拉起）；mcp.json 用 `url`（HTTP 连接）——引擎以 http-mcp 模式常驻后，两种环境都连同一 `:17891` 端口，区别只在"谁在配置里声明这个 server"
- **模块边界**：computer-use 是 built-in-cli 层，src 模块边界红线只限 tui/trace/hooks（已查证），built-in-cli→src 不拦；但 design 仍选择 CLI 自包含配置解析（不跨层 import src），双解析器复制进 CLI 内

### 3.2 third_party/mcp 依赖策略

| server | 依赖形态 | third_party 内容 | 版本管理 |
|--------|---------|-----------------|---------|
| nuphus | npm 二进制（`@nuphus/nuphus-mcp@0.1.3`） | README.md（仓库链接 + 版本） | npm + 文档记录 |
| windows | Python venv（windows_mcp + mcp SDK） | `windows-mcp/venv/` | venv 冻结 + README |
| browser | Python venv（browser-use） | `browser-use/venv/` | venv 冻结 + README |

- **nuphus 引入二进制不拷源码**（用户决策）：third_party 只放 README 记录来源，实际二进制走 npm 依赖
- **venv git 忽略**，README 入库（记录来源/安装命令）
- config.toml `[mcp.servers.*]` command 路径同步改 `third_party/mcp/*/venv/...`

### 3.3 workflow 规范三件套（放 CLI 内部）

- **SKILL.md**：结构模板（0.总则/1b.放弃阈值/状态→动作决策/纪律/已知边界）、粒度标准（一步=一个引擎原语、三要素：感知前置→动作→确认）、工具名白名单（11 个 screen_*）
- **examples/**：good = 已验证 workflow 阶段 C 摘录；bad = 4 种错误形态（线性步骤无感知/粒度太粗/工具名错/缺放弃阈值）
- **check-workflow 子命令**：CLI Harness 标准（`--file` 参数 + JSON 输出），校验：结构完整/工具名白名单/状态→动作形态/头部字段

### 3.4 校验子命令语义

- 命令：`computer-use check-workflow [--file <path>]`（默认校验自身 workflow.md）
- 输出：JSON `{"status":"ok"|"error","data":{"warnings":[],"errors":[]}}`
- 严重度：warning（结构缺失/形态不符）vs error（工具名错——子 agent 必崩）

### 3.5 双目标安装器（install.mjs）

- **命令**：`node install.mjs --target <kimi|mypi>`
- **语义**：按目标环境把 computer-use 注册到对应位置，**mypi 绝不污染用户目录**（用户决策）：
  - `--target kimi` → 写 **kimi 用户级目录**：`~/.kimi-code/mcp.json`（engine server，url 连 :17891）+ 用户级 skill 发现路径（SKILL.md 软链/复制到 kimi skill 目录）
  - `--target mypi` → 写 **mypi 项目级目录**：项目 `config.toml` `[mcp]` 节（engine server）+ `.agents/skills/`（SKILL.md）——**只写项目内，不碰 `~/.kimi-code/`**
- **校验**：安装后自检（mcp.json 写入成功 / skill 路径可达），输出 JSON
- **幂等**：重复安装覆盖，不产生残留

## 4. 与既有机制的关系

| 既有机制 | 关系 |
|---------|------|
| `built-in-cli/check/` | computer-use 是**同级独立 CLI**，不挂 check（check 管项目规范，computer-use 管屏幕操作+workflow 规范） |
| `built-in-cli/check/experimental/computer-use/` | **删除**（旧实验区，内容由新 CLI 取代：ocr-probe/ocr-step/uia-probe/SKILL/test-sample） |
| `.mypi/temp/engine.ts` | **删除**（迁入新 CLI src/） |
| `.kimi-code/mcp.json` | engine server 指向新 CLI 常驻端口（url 不变 :17891，或命令改为启动新 CLI） |
| `project_develop_docs/dev-workflows/computer-use-workflow.md` | 保留为**项目文档**（场景说明），CLI 内 workflow.md 是**可执行模板**（引擎注入用） |
| `src/tools/builtins/mcp/` | computer-use 引擎若依赖它，需查 module-boundaries 红线；否则 CLI 内独立配置解析 |

## 5. 决策边界

- computer-use CLI **不做**：项目规范检查（那是 check）；不做场景决策（那是主 agent）
- check **不做**：屏幕操作、workflow 编写规范（那是 computer-use）
- 三件套**只服务 computer-use 内部**：SKILL/examples/check-workflow 不扩散到 check 或全局

## 6. 风险

| 风险 | 处理 |
|------|------|
| 引擎依赖 src 模块触 module-boundaries 红线 | design 阶段查红线，必要时 CLI 内独立配置解析 |
| venv 迁移后 config.toml 路径失效 | 迁移时同步改 3 处 command，端到端验证 MCP 连接 |
| SKILL.md 放 CLI 内部，agent 发现机制未定义 | 参考 check/experimental/computer-use/SKILL.md 的做法（check 输出 hint 指向它）；computer-use 的 hint 由 check-workflow 或 SKILL 自身描述触发 |
| 旧实验区删除丢失验证资产 | 删除前确认 ocr-probe 等无需保留（或迁入 examples 作参考） |

## 7. 成功标准

1. **kimi code 开箱即用（第一优先）**：`install.mjs --target kimi` 一键注册后，kimi code 直接可用 computer-use（mcp.json 写入 + skill 被发现 + 引擎启动 + 屏幕操作闭环）
2. `computer-use` CLI 可独立运行（help --json / check-workflow / engine http-mcp）
3. `computer-use check-workflow` 对合规 workflow 静默，对坏 workflow 报 warning/error
4. 引擎从新 CLI 启动，0154 端到端闭环复验通过
5. **mypi 适配（第二优先，roadmap）**：config.toml [mcp] 注册 + .agents/skills/ 发现，**不污染用户目录**
6. check/test 全绿

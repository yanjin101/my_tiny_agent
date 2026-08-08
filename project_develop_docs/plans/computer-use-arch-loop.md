# Plan: computer-use 架构闭环（踩坑 34–37）

> 创建日期: 2026-08-03 23:05
> 场景: 插件端到端测试暴露 4 个架构级问题——主 agent 直接操作屏幕（大小脑背离）、反射弧工具命名契约、残留进程纯靠 LLM 自觉管控、打开文档缺少确定性确认。用户要求先设计闭环 plan 再执行，不继续测试。

## 1. 目标

端到端测试必须走**插件原生链路**且**进程可控**：

1. **执行契约**：workflow 的执行者 = screen-operator 反射弧（kimi -p session）；主 agent 只 `engine run` 启动 + 观察结论，**零 screen_* 调用**（闭环坑 34）
2. **进程管控程序化**：反射弧 pid 注册、启动前自动清场、停止/超时/中断后清理进程树、手动 `engine cleanup`——**不靠 LLM 自觉，出问题前就有机制**（闭环坑 36 + 用户核心批评）
3. **反射弧 MCP 隔离**：反射弧只见 `mcp__engine__*`（对齐 screen-operator 白名单），nuphus 只被引擎内部拉起一份，避免多 nuphus 抢 automation_lock 触发鼠标变慢（闭环坑 35 + design §3 已知坑）
4. **确定性确认**：打开文档/预览的确认一律走 `screen_window_title`（Win32 确定性），写入 skill 常见错误（闭环坑 37）

## 2. 现状（已验证事实）

- 引擎：`mcp_service/mcp_tools/computer-use/src/engine.ts`（905 行），有 `mcp`（stdio MCP server）/`http-mcp`/`run`/`resume`/`serve` 命令；`runKimi()`（649–682 行）spawn `kimi --agent-file --prompt --output-format=stream-json`；`SESSION_FILE = CLI_ROOT/.run/engine.session`（28 行）；`TEMP_DIR = .run`（31–33 行，已 mkdirSync）
- CLI：`mcp_service/mcp_tools/computer-use/bin/computer-use.js`，`engine` 分支已修好 stdio 参数映射（`engineMode = mode === "stdio" ? "mcp" : mode`）
- 反射弧 agent：`mcp_service/mcp_tools/computer-use/agents/screen-operator.md`，`tools: [mcp__engine__*]`
- workflow：`mcp_service/mcp_tools/computer-use/workflow.md`（状态→动作决策规则，阶段 A–E，0154 验证）
- config：项目 `config.toml` 已有 `[mcp.servers.engine]`（stdio，反射弧命名通道）；`mcp/config.ts` 的 `loadProjectMcpConfig` 读 `COMPUTER_USE_PROJECT_ROOT ?? cwd` 的 config.toml
- 插件：managed 副本 `~/.kimi-code/plugins/managed/computer-use`（node_modules 自包含），kimi 会话会加载 `plugin-computer-use:engine`（stdio）
- 已知坑（devlog）：坑 21 鼠标非人类高频触发驱动 bug、坑 26/27 布局、坑 28 预览 toggle、坑 31 process.execPath、坑 33 stdio 参数映射、坑 34–37（本轮新记）

## 3. 设计

### 3.1 进程生命周期管理（引擎 L2 新增职责，程序化）

**pid 注册表**：`engine run`/`resume` spawn 反射弧时，把 `child.pid`（kimi.exe 反射弧进程）写入 `.run/engine.pid`（与 `.run/engine.session` 同目录）。反射弧 kimi -p 会拉起引擎 stdio（其子进程），杀反射弧必须连子孙一起——用 **`taskkill /PID <pid> /T /F`**（Windows 进程树）。

**自动清场（run 启动前）**：`engine run` 第一步调用 `cleanup()`——读 `.run/engine.pid`，进程存活则 `taskkill /T /F` 杀进程树并删除 pid 文件；顺带扫描命令行含 `--agent-file` + `screen-operator` 的 kimi 进程兜底清理（wmic 查，无则跳过）。**同一时刻只允许一个反射弧任务**（MVP 语义）。

**运行结束清理**：`runKimi` 的 close/error 回调里清 pid 文件（正常完成/超时/被杀都清）。超时杀反射弧时也用 `taskkill /T /F`。

**手动兜底命令**：`computer-use.js engine cleanup`——执行同一 `cleanup()`，供主 agent 在任何中断后程序化清场（替代"LLM 自觉排查"）。

**主 agent 侧纪律（配套）**：停后台 engine run 任务后，先 `engine cleanup` 再收尾（程序化兜底写进 SKILL）。

### 3.2 反射弧 MCP 通道（验证修正：无独立隔离，白名单对齐插件命名）

**验证结论（2026-08-03 实测）**：kimi 的 MCP 配置来源 = 全局插件 + 工作区根 `.kimi-code/mcp.json`；**不读 `config.toml [mcp]`**（那是 mypi 运行时配置）——`.run/agent/config.toml` 与 `.run/agent/.kimi-code/mcp.json` 均不被反射弧 kimi -p 加载（隔离方案无效，已废弃）。

**实际通道**：反射弧 kimi -p 加载全局插件 `plugin-computer-use:engine`，工具名 `mcp__plugin-computer-use_engine__screen_*`（实测 12 个可见）。

**方案（落地）**：
- `agents/screen-operator.md` tools 白名单 = `mcp__plugin-computer-use_engine__*`（对齐插件命名，实测反射弧感知全部 12 个 screen_* 工具）
- 引擎 run 不设专用 cwd；`config.toml [mcp.servers.engine]` 保留为 **mypi 运行时**接入通道（工具名 `mcp__engine__*`，mypi 的 mcp_call 用，与 kimi 插件通道并存，不冲突）
- **双 nuphus 边界（记录）**：主 agent 会话与反射弧会话各自拉起插件引擎进程（各连一个 nuphus）；主 agent 按执行契约零 screen_* 操作（引擎 idle），反射弧独占操作——不同时抢锁，风险可控

### 3.3 执行契约（文档层，坑 34）

- 更新 `designs/computer-use-layers.md`：L2 引擎新增"进程生命周期管理"职责；L4 主 agent 纪律补充"零 screen_* 调用 + 中断后先 engine cleanup"
- 更新 `SKILL.md`：端到端唯一入口 = `engine run`/`resume`；主 agent 违规直接调 screen_* 列为常见错误
- `workflow.md` 已含 `screen_window_title` 确定性确认，不重复改；在 SKILL 常见错误补"打开文档/预览确认必须 window_title，OCR 不可靠"（坑 37）

## 4. 实施步骤

### S1: 引擎进程生命周期管理（engine.ts）

- 新增 `PID_FILE = join(CLI_ROOT, ".run", "engine.pid")`
- 新增 `killProcessTree(pid)`：`taskkill /PID <pid> /T /F`（Windows；execSync）
- 新增 `cleanup()`：读 PID_FILE → 存活则 killProcessTree + 删文件；wmic 扫描 `--agent-file`+`screen-operator` kimi 进程兜底清理（失败静默）
- `runKimi()`：spawn 后写 PID_FILE；close/error 清理 PID_FILE；超时 kill 改 killProcessTree
- `cmdRun`：第一步 `cleanup()`（启动前自动清场）

### S2: CLI 加 `engine cleanup` 子命令（bin/computer-use.js）

- HELP 加 `cleanup` 命令描述
- `engine cleanup` 分支：调引擎 cleanup（复用 engine.ts 导出函数或独立实现，与 S1 同一函数）

### S3: 反射弧 MCP 通道（白名单对齐插件命名）

- `agents/screen-operator.md` tools 白名单：`mcp__engine__*` → `mcp__plugin-computer-use_engine__*`（验证：插件引擎是反射弧实际通道，12 工具可见）
- 引擎 run 保持默认 cwd（不设隔离目录——隔离方案已验证无效，见 3.2 修正）
- `config.toml [mcp.servers.engine]` 保留为 mypi 运行时通道（不参与 kimi/反射弧）

### S4: 文档同步

- `designs/computer-use-layers.md`：§1 表 L2 职责加"进程生命周期管理（pid 注册/清场/清理）"；§4 决策边界 L4 补"零 screen_* 调用、中断后先 engine cleanup"；§5 风险表更新（多 nuphus → 隔离 config 已处理/插件引擎为已知边界）
- `SKILL.md`：端到端入口说明 + 常见错误（主 agent 直接调工具、确认靠 OCR）
- `computer_use_goal_runtime/archive/pitfalls.md`：本 plan 落地后记录坑 38（反射弧专用 config 隔离）/坑 39（插件引擎双加载边界）——按实测结果记

### S5: 验证（逐项，不端到端连跑）

1. **cleanup 单测**：伪造 `.run/engine.pid` 指向一个测试进程（如 `node -e "setInterval"`），`engine cleanup` → 确认进程树被杀、pid 文件删除
2. **反射弧 config 隔离**：`kimi -p`（cwd=.run/agent）跑"列出你的 MCP 工具" → 确认只见 `mcp__engine__*`（记录实际加载的 server 清单，观察插件引擎是否也在）
3. **run 自动清场**：留一个假反射弧进程 → `engine run`（临时 prompt 只回 OK）→ 确认启动前清场日志 + 无残留
4. **check/test 回归**：`npm run check` 全绿、`computer-use verify` 通过

### S6: 端到端（用户批准后执行，不进自动流程）

`engine run`（workflow.md 注入）→ 反射弧完成 0154 mermaid 验证 → 主 agent 只观察 + 转达结论 → 结束后 `engine cleanup` 确认零残留。

## 5. 验收标准

1. `engine run` 启动前自动清场；任何中断后 `engine cleanup` 一键清残留（程序化，不依赖 LLM 自觉）——**已实测通过**
2. 反射弧通过插件引擎感知全部 screen_* 工具（白名单 `mcp__plugin-computer-use_engine__*`）——**已实测通过（12 工具）**
3. 端到端：0154 验证由反射弧完成，主 agent 零 screen_* 调用
4. `npm run check` 全绿、computer-use verify 通过、devlog 踩坑闭环

## 6. 风险

| 风险 | 处理 |
|------|------|
| taskkill /T /F 误杀其他 kimi 进程（pid 文件陈旧指向用户会话） | cleanup 只杀 pid 文件记录的进程；pid 文件只在 engine run spawn 时写入；扫描兜底限定 `--agent-file`+`screen-operator` 特征 |
| 主 agent 会话与反射弧会话各自拉起插件引擎（双 nuphus） | 记录为已知边界：主 agent 按执行契约零操作（引擎 idle），反射弧独占操作，不同时抢锁——风险可控 |
| screen-operator 白名单耦合插件命名（插件改名/重装则失效） | 记录边界；mypi 接入（config.toml `[mcp.servers.engine]`，工具名 `mcp__engine__*`）与 kimi 插件通道并存，mypi 侧用项目级命名 |
| 反射弧 kimi -p 的 cwd 是引擎进程 cwd（项目根） | 反射弧只操作屏幕（tools 白名单），workflow 由引擎注入，不读项目文件——无影响 |

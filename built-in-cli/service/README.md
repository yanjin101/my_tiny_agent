# service — App 级进程管理 CLI

> 创建日期: 2026-08-09
> 场景: 长驻工具服务（screen-tools http 8123 + openhands-mcp http 8130 + brain-dashboard 观测页托管 8124 + e2e-mcp 观测工具面 8126 + brain-link 大脑工具面 8125 + agent-server 外部引用 8000）需要统一生命周期——start 拉起 + pid 文件 + 就绪探测、stop 杀整树 + 孤儿兜底、status 活性查询。移植自参考源 `infra/service-manager.mts`（参考源 = MYPI_REF，344 行）的 App 级进程管理（参考源 design §3.2：所有长驻进程由 service 统一管理，唯一停止路径 = service stop）。

## 用法

```bash
node built-in-cli/service/bin.js start          # 拉起全部服务（等待就绪，写 pid 文件）
node built-in-cli/service/bin.js stop           # 按 pid 文件 taskkill /T 杀整树 + 孤儿兜底
node built-in-cli/service/bin.js status         # 活性查询（非 Windows 也可查 pid 文件）
node built-in-cli/service/bin.js help --json    # 命令表（CLI Harness 契约）
```

环境变量：

| 变量 | 作用 | 缺省 |
|------|------|------|
| `SERVICE_PROJECT_ROOT` | 项目根（启动命令/入口路径基准） | 自动探测（本文件上溯 2 级） |
| `SERVICE_AGENT_SERVER_PY` | agent-server python 解释器 | 未设 → 跳过 agent-server（start 提示，不报错） |
| `SERVICE_AGENT_SERVER_CWD` | agent-server 工作目录 | — |
| `SHELL_BASE_URL` | 观测页 WS 直连目标（注入 `window.SHELL_BASE_URL`，页面可配置覆盖） | `http://127.0.0.1:8000` |
| `SHELL_API_BASE` | 壳 REST 地址——brain-dashboard 薄转发（`/api/sessions`）+ idle-watchdog 轮询（`/server_info`） | `http://127.0.0.1:8000` |
| `SERVICE_IDLE_TIMEOUT_SECONDS` | agent-server 空闲回收阈值（秒，plan 29：watchdog 轮询 `/server_info` 的 idle_time 超阈值 → taskkill agent-server + **级联回收依赖壳的工具面服务（plan 39：e2e-mcp/brain-link/openhands-mcp）** + 移除 pid 文件条目，下次 start 增量补拉） | `600`（10min，用户拍板） |
| `IDLE_WATCHDOG_INTERVAL_MS` | idle-watchdog 轮询间隔（毫秒，`/server_info` 轮询频率；测试注入小值用） | `30000` |
| `APPROVAL_GATE_ENABLED` | agent-server approval-gate 门控注入开关（plan 35 约束 3：`false` = 不注入，原样 `python -m openhands.agent_server` 启动（壳原生 auto-approve）；`true`/未设 = wrapper 注入三态门控——Bash 沙箱门控（plan 38）+ 白名单 approve） | `true` |

## 输出（JSON）

```json
{"status":"ok","data":{"status":"ok","procs":["screen-tools","openhands-mcp","brain-dashboard","e2e-mcp"],"ports":{"screenTools":8123,"openhandsMcp":8130,"brainDashboard":8124,"e2eMcp":8126,"agentServer":8000}}}
{"status":"ok","data":{"status":"ok","killed":["screen-tools(12345)"],"orphans":[]}}
{"status":"ok","data":{"status":"running","pidFile":{"started_at":"...","procs":{...}},"procs":[{"key":"screen-tools","alive":true,"port":8123}]}}
{"status":"error","code":"ERR_SERVICE_RUNNING","message":"service 已在运行（...），先 service stop 再 start"}
```

## 服务注册表（单一事实源，见 `service-manager.ts` 的 `serviceDefs`）

| key | 命令 | 端口 | 就绪探测 |
|-----|------|------|---------|
| screen-tools | node + tsx 跑 `src/screen-tools/http-entry-screen.ts` | 8123 | POST `/mcp` ping → 200 |
| openhands-mcp | node + tsx 跑 `src/openhands-mcp/main.ts --http` | 8130 | POST `/api/command {name:"goal"}` → 200 |
| brain-dashboard | node + tsx 跑 `built-in-cli/service/brain-dashboard-server.ts` | 8124 | GET `/brain-dashboard.html` → 200 |
| e2e-mcp | node + tsx 跑 `src/openhands-tools/e2e-mcp.ts --http`（plan 33：主 agent 观测工具面，env 注入 `OH_BASE_URL` 连壳 + `OH_PROJECT_ROOT` 工作目录 + `OH_BRAIN_MCP_CONFIG`（plan 34 补：e2e_spawn 建大脑会话挂 brain-link cu_* 工具面）） | 8126 | POST `/mcp` ping → 200 |
| brain-link | node + tsx 跑 `src/openhands-tools/brain-link.ts --http`（plan 34：大脑 cu_* 工具面服务，env 注入 `OH_BASE_URL` 连壳 + `OH_PROJECT_ROOT` + `OH_CEREBELLUM_MCP_CONFIG` 指向 screen-tools——cu_run 建小脑会话挂 screen_* 白名单禁 bash） | 8125 | POST `/mcp` ping → 200 |
| agent-server | `SERVICE_AGENT_SERVER_PY` + **approval-gate 门控注入**（plan 35 约束 3 Bash 门控：wrapper `.mypi/service/agent-server-wrapper.py` 先 exec patch（monkey-patch `_OpenHandsACPBridge.request_permission` 三态门控（消费层 src/openhands-client/approval-gate.ts 定义）——布局保护/Bash 沙箱门控（plan 38）+ 白名单 approve）再 runpy 起 `openhands.agent_server`，等价 `python -m`；`APPROVAL_GATE_ENABLED=false` 关注入恢复原样 `python -m openhands.agent_server`） | 8000 | GET `/api/conversations/search?limit=1` → ok |
| idle-watchdog | node + tsx 跑 `built-in-cli/service/idle-watchdog.ts`（agent-server 配置时附带拉起） | —（无端口） | —（进程存活即可） |

> idle-watchdog（plan 29，2026-08-11）：agent-server 空闲回收编排器——每 30s 轮询 `/server_info` 的 `idle_time`（空闲秒数，轮询自身不刷新空闲钟），超 `SERVICE_IDLE_TIMEOUT_SECONDS`（默认 600）→ taskkill agent-server（按 pid 文件 PID）+ **级联回收依赖壳的工具面服务（plan 39，2026-08-13 用户拍板：e2e-mcp/brain-link/openhands-mcp——taskkill + 移除 pid 条目，壳与工具面同生共死，下次 start 一起补拉）** + 移除 pid 文件条目 → 自身退出。brain-dashboard 不在级联清单（静态页自包含托管，壳回来自动恢复转发）；级联回收失败且进程存活 → 保留条目（下次 stop/start 兜底，进程仍受 service 管理）。

> agent-server 是外部 OpenHands SDK（不搬代码，参考源 = MYPI_REF）：`SERVICE_AGENT_SERVER_PY` 未设时从 serviceDefs **排除**（B1 决策）——screen-tools/openhands-mcp 才是本仓真实服务，agent-server 缺配置不阻塞 start。

### ORPHAN_PATTERNS（孤儿兜底指纹，新增服务必做）

- **含义**：孤儿进程识别指纹——`service stop` 按 pid 文件 taskkill /T 杀正常服务后，再枚举**命令行匹配**的残留进程 taskkill /T 兜底（坑 51：TaskStop/异常退出只杀顶层 → 孤儿；pid 文件缺失/进程脱离管理时靠指纹兜底，防残留占端口）。
- **匹配机制**：PowerShell `Get-CimInstance Win32_Process` 枚举 + `-cmatch`（大小写敏感）匹配 `CommandLine`；每个 pattern 是命令行子串，**精确化防误伤**——如 `openhands\.agent_server`（匹配 `python -m openhands.agent_server`，防 env 变量名 `AGENT_SERVER` 误伤自身进程）、`agent-server-wrapper\.py`（**plan 35 新增**——approval-gate 注入后 agent-server 以 `python .mypi/service/agent-server-wrapper.py --port 8000` 启动，命令行含 wrapper 路径，原 `openhands\.agent_server` 指纹不再匹配）、`idle-watchdog\.ts` / `e2e-mcp\.ts`（匹配实际命令行含 `.ts` 后缀，防 `rg e2e-mcp` / `git diff idle-watchdog` 等含裸词的无关进程）。
- **新增服务必做**：服务注册表新增服务必须同步 ORPHAN_PATTERNS（service-manager.ts 注释 + 数组两处）——如 e2e-mcp（plan 33）、brain-link（plan 34），漏加则 `service stop` 不杀该服务残留，残留占端口导致下次 start 报 `ERR_SERVICE_PORT_BUSY`（坑 15/57 同源）。

## 为什么（技术根因）

- **Start-Process 完全脱离**：PowerShell `Start-Process` 启动独立进程（无 Job 继承，父退出子存活；`taskkill /T` 杀整树仍有效——参考源坑 51/55）。
- **⚠️ 不用 Redirect**：`Start-Process` 的 `-RedirectStandardError/-RedirectStandardOutput` 对会 spawn 子进程树的长驻服务挂起（子进程继承管道 → 等 EOF 永不返回，参考源 2026-08-06 踩坑）。日志由各服务进程自写（screen-tools http-entry 已 console.error 到 stdout）。
- **坑 57 v2 端口预检 + PID 校验**：start 前置端口占用检查（残留进程直接报错）；readyCheck 只探测端口可达，残留旧进程占端口会误判成功 → 用 netstat LISTEN PID + 进程树归属（`pidDescendsFrom`）验证响应者 = 本次启动 PID。
- **孤儿兜底（坑 51）**：TaskStop/异常退出只杀顶层 → 孤儿。stop 除按 pid 文件杀整树外，再枚举 commandline 匹配的进程（entry.ts / win-ocr / http-entry-screen / openhands-mcp / agent_server / screen-mcp / brain-dashboard-server / idle-watchdog.ts / e2e-mcp.ts，见上方 ORPHAN_PATTERNS 节）taskkill /T。

## 实现

- `types.ts`：ServiceProc / PidFile / ServiceManagerEnv / ServiceIo（模块类型单一事实源）
- `service-manager.ts`：核心逻辑（serviceDefs / pid 文件 / portListenPids / pidDescendsFrom / killOrphans / createServiceManager + runCli）
- `brain-dashboard-server.ts`：brain-dashboard 静态托管服务（node:http 零依赖；静态托管观测页 + 薄转发壳 REST `/api/sessions`、`/api/sessions/{id}/events`，plan 28；**POST `/api/events/{sessionId}` 原始事件落盘**（记录端 C，plan 30——观测页 app.js 转发 agent-server WS 原始事件 → 原样 append `.mypi/traces/events/{sessionId}.jsonl`，env `BRAIN_DASHBOARD_EVENTS_DIR` 可注入））
- `bin.js`：tsx wrapper（node 直接运行，spawn tsx 跑 service-manager.ts）
- `service.test.ts`：mock 单测（io 注入，不真实拉起进程）
- 测试注册进 `src/test/run-all.ts`（`npx tsx src/test/run-all.ts --only service`）
- 错误码：`ERR_SERVICE_RUNNING / PORT_BUSY / SPAWN / PID_MISMATCH / ACTION`（沿用参考源）
- 非 Windows：start/stop 报 `ERR_SERVICE_ACTION`（taskkill/Start-Process 是 Windows 机制），status 可查 pid 文件

# Spec: service-manager（App 级进程管理——长驻服务统一 start/stop/status）

> 创建日期: 2026-08-09 23:50
> 场景: 用户拍板"认可 开始吧"（2026-08-09，方案 B 修正版）——移植参考源 `infra/service-manager.mts`（344 行，App 级进程管理）。核心诉求：screen 工具服务常驻（实测冷启动 2s vs 复用 50ms，40 倍差）+ 进程生命周期程序化管控（不靠 agent 自觉拉起/关闭——坑 51：TaskStop 只杀顶层 → 孤儿进程堆积闪退；坑 55：MCP 上移 App 级 service）。

## 业务场景

子 agent / 被管会话需要**常驻可用的工具服务**（screen-tools OCR 感知等）。常驻价值实测：同进程复用 44-51ms vs 每次 spawn 冷启动 2s。但常驻必须有**程序化生命周期管理**：`start`（拉起 + pid 文件 + 端口预检）、`stop`（taskkill /T 杀整树 + 孤儿兜底）、`status`（活性查询）——**唯一停止路径 = service stop**（不靠 agent 记得关，坑 51/55 教训）。

## 功能范围

### 什么要做

- **`built-in-cli/service/`**（独立 CLI，CLI Harness 标准，`mytiny-service` 命令）：
  - `service start` — 拉起全部已注册长驻服务（并行 Start-Process 脱离父进程 + pid 文件 + readyCheck 等就绪 + 端口预检/PID 校验）
  - `service stop` — 按 pid 文件 taskkill /T 杀整树 + 孤儿兜底清理（PowerShell 枚举 commandline 匹配）
  - `service status` — 活性 JSON（pid 文件 + 各进程存活检测）
  - `help --json` — CLI 契约（对齐 CLI Harness 标准）
- **服务定义（单一事实源）**：
  - `screen-tools`（8123，http 常驻 MCP）——**真实消费方（子 agent 测试）**
  - `agent-server`（8000，外部 OpenHands SDK，`python -m openhands.agent_server`）——**引用外部路径，不搬代码**（用户拍板：agent-server 由 service 管，skill 只写"用 service start"，不手动拉起）
  - serve / brain-link / e2e —— **服务定义预留（有消费方再加，B1 决策：先管有真实用途的）**
- **移植适配**（参考源 → 本项目）：
  - 路径：参考源的盘符绝对路径硬编码 → env（`SERVICE_PROJECT_ROOT`）+ 平台自适应
  - Python 定位：参考源 OPENHANDS_SDK venv → env 注入 + 平台回退（不硬编码）
  - 目录：pid 文件/日志放 `{cwd}/.mypi/service/`（对齐 .mypi 惯例）
  - CLI 形态：参考源 computer-use.js service 子命令 → 本项目独立 `built-in-cli/service` CLI
- **测试**：service-manager 逻辑（pid 文件读写/端口预检/进程树判断/孤儿枚举）mock 化单测 + 真实 start/stop 冒烟（screen-tools 拉起 → 端口可达 → stop 杀整树）

### 什么不做（Out of Scope）

- **agent-server 代码**（OpenHands SDK 外部 Python 包，不搬）——service 定义引用外部路径
- **skill 教"手动拉起 agent server"**——坑 51 复现路径，明确不做；skill 只写"用 service start/stop"
- **third-party 目录放 agent server**——agent-server 是外部 SDK 非本仓库资产
- **serve/brain-link/e2e 服务定义**——无真实消费方（B1：先管 screen-tools + agent-server，其余按需加）
- **tool-service.ts**（spawn 工具服务到 run 会话）——openhands-mcp 保持不依赖 service（08 裁剪延续），service 独立存在
- **mcp-config**（壳工具面转发）——壳链路，无消费方

## 约束

- **依赖方向**：built-in-cli/service/ 零依赖（不 import src/ 业务模块——服务定义只含命令/端口/readyCheck）
- **进程管控程序化**：停止路径唯一 = service stop（taskkill /T 杀整树）；不靠 agent 自觉
- **坑 51/55/57 预防必须保留**：Start-Process 脱离父进程（无 Job 继承）/ readyCheck 后 PID 校验（防残留旧进程误判）/ 端口占用预检 / 孤儿兜底（PowerShell 枚举 commandline）
- **no-user-path**：无盘符硬编码（参考源的盘符路径 → env + 平台回退）；OPENHANDS_SDK 路径 env 注入
- **错误码**：`ERR_SERVICE_*`（ERR_SERVICE_RUNNING/PORT_BUSY/SPAWN/PID_MISMATCH/ACTION/READY/UNKNOWN_CMD）
- **平台**：Win32（taskkill /T + Start-Process + PowerShell）——非 Windows 报错或降级

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 放置 | `built-in-cli/service/`（独立 CLI） | CLI Harness 标准（检查/产出类需求一律做 CLI）；本项目无 computer-use.js，独立命令面最贴合 | §功能范围 |
| agent-server 管理 | service 定义引用外部 OpenHands SDK（不搬代码） | 用户拍板"agent server 由 service 管，skill 只写用 service start"——坑 51 教训：不靠 agent 自觉拉起。**阶段 3 演进（2026-08-10 登记）**："外部引用不搬代码"是阶段性决策（先把业务层机制搞好）；最终 openhands-sdk **import 为本项目依赖**（infra 类代码收编，不裸 REST/WS 消费 SDK 内部能力）——详见 specs/computer-use/brain-dashboard.md §5 | §功能范围 |
| skill 拉起 | **不做**（skill 只写"用 service start/stop"） | 坑 51 已验证：自觉拉起 = 忘关/杀不干净/进程树残留 | §Out of Scope |
| third-party 放 agent server | **不做** | agent-server 是外部 Python SDK，非本仓库资产 | §Out of Scope |
| 服务范围 | B1：先管 screen-tools + agent-server；serve/brain/e2e 预留 | 用户选 B1（先管有真实消费方的）——不做无消费方的服务定义 | §功能范围 |
| 进程管控 | 程序强制（service start/stop/status + taskkill 进程树），不靠 agent 自觉 | AGENTS.md 确定性工程×Agent 混合驱动：进程生命周期 = 确定性工程 | §约束 |
| 空闲回收（2026-08-11 用户拍板） | **watchdog 常驻进程**：`service start` 附带拉起独立 watchdog 子进程，轮询 agent-server `/server_info` 的 `idle_time` → 超时自动 stop agent-server | 用户拍板三选：① **watchdog 常驻**（对齐官方 runtime-api 轮询 idle_time 杀 pod 模式——取证 openhands-sdk `server_details_router.py:117` idle_time = now - last_event_time，轮询自身不刷新空闲钟）；② **仅回收 agent-server**（screen-tools/openhands-mcp/brain-dashboard 常驻，复用价值实测 40 倍差）；③ **默认阈值 10min**（可配 env，官方 runtime-api 惯例 20min 的一半） | §功能范围（新增 watchdog）+ designs/service-manager.md |
| 级联回收（2026-08-13 用户拍板，plan 39） | watchdog 回收 agent-server 时**级联回收所有依赖壳的服务**（e2e-mcp 8126 / brain-link 8125 / openhands-mcp 8130）——taskkill + 移除 pid 条目；brain-dashboard 8124 保留（静态页托管，壳回来自动恢复转发） | 用户质疑"service 关了 e2e-mcp 还常驻 = 生命周期不规范"（依赖壳的工具面壳回收后挂着不可用）→ 拍板随壳级联回收；范围拍板=所有依赖壳的服务（生命周期与依赖一致） | §功能范围 + designs/service-manager.md §空闲回收 |

## 测试接缝（Seam）

- **主接缝 1** = `built-in-cli/service/service.test.ts`（mock）：pid 文件读写 / 端口预检（portListenPids mock）/ 进程树判断（pidDescendsFrom mock）/ 孤儿枚举（killOrphans mock execFile）
- **主接缝 2** = 真实冒烟（Windows 实测）：`service start`（screen-tools 拉起 → 8123 可达 → pid 文件）→ `service status`（活性 true）→ `service stop`（进程树无残留）
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 放置 | src/openhands-mcp 加命令 / **built-in-cli/service 独立 CLI** | **独立 CLI** | openhands-mcp 是 OpenHands 控制面（连壳），service 是本地进程管理（工具服务），语义不同；独立命令面 `mytiny-service` |
| 2 | agent-server | 搬代码 / **外部引用** / skill 拉起 | **外部引用** | OpenHands SDK 是外部 Python 包（参考源 `python -m openhands.agent_server`）；skill 拉起 = 坑 51。**阶段性**：先搞业务层机制（消费层已建），最后 import infra 类代码（阶段 3，2026-08-10 用户澄清"不造轮子 ≠ 不 import SDK"） |
| 3 | 服务范围 | B1（screen+agent-server）/ B2（全部 4 个） | **B1** | 用户选 B1：serve/brain/e2e 无消费方，不做闲置服务定义 |
| 4 | 平台 | 仅 Win32 / 跨平台 | **仅 Win32** | taskkill /T + Start-Process + PowerShell 是 Windows 机制；本项目环境 = Windows |
| 5 | pid 文件位置 | 参考源 goal_runtime/.run / **.mypi/service** | **.mypi/service** | 对齐本项目 .mypi 惯例（agents/models/ocr-venv/temp） |

## 接口定义

```typescript
// built-in-cli/service/types.ts
export interface ServiceProc {
  key: string;                  // 服务唯一名（如 "screen-tools"）
  command: string;              // 可执行文件（node/python 解析后）
  args: string[];               // 参数
  cwd?: string;                 // 工作目录（默认项目根）
  env?: Record<string, string>; // 环境变量注入
  readyCheck?: () => Promise<boolean>;  // 就绪探测（轮询）
  port?: number;                // 端口（http 服务，预检用）
}
export interface PidFile {
  started_at: string;
  procs: Record<string, { pid: number; port?: number }>;
}

// built-in-cli/service/service-manager.ts（移植参考源，适配本项目）
export const PORTS: Record<string, number>;   // 端口单一事实源：screenTools 8123 / agentServer 8000
export function serviceDefs(env: { projectRoot: string; agentServerPy?: string }): ServiceProc[];
export function readPidFile(): PidFile | null;
export function writePidFile(data: PidFile): void;
export async function killOrphans(): Promise<string[]>;
export async function serviceStart(): Promise<{ status: string; procs: string[]; ports: typeof PORTS }>;
export async function serviceStop(): Promise<{ status: string; killed: string[]; orphans: string[] }>;
export async function serviceStatus(): Promise<{ status: string; pidFile: PidFile | null; procs: Array<{ key: string; alive: boolean; port?: number }> }>;
```

```bash
# CLI（built-in-cli/service/bin.js → mytiny-service）
mytiny-service start     # 拉起 screen-tools(8123) + agent-server(8000)，pid 文件
mytiny-service stop      # taskkill /T 杀整树 + 孤儿兜底
mytiny-service status    # 活性 JSON
mytiny-service help --json   # CLI Harness 契约
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] service.test.ts 全绿（mock：pid 读写/端口预检/进程树/孤儿枚举）
- [ ] 真实冒烟（Windows）：service start（screen-tools 拉起 8123 可达）→ status（alive true）→ stop（进程树无残留，含 spawn 的 screen-mcp 引擎子进程）
- [ ] agent-server 定义存在（外部 SDK 引用，readyCheck 探测 8000）——不搬代码
- [ ] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" built-in-cli/service/` 零命中
- [ ] 坑 51/55/57 预防保留（Start-Process 脱离/readyCheck 后 PID 校验/端口预检/孤儿兜底）
- [ ] module-structure：built-in-cli/service/types.ts 存在

## 待办/开放问题

- agent-server 外部 SDK 路径（OPENHANDS_SDK env 未设时 service start 报错提示——先有 screen-tools 真实可用）
- serve/brain-link/e2e 服务定义：有消费方后按 serviceDefs 模式追加
- 并发感知节流（多子 agent 并行感知排队）：service 是常驻载体，节流策略独立设计（后续）

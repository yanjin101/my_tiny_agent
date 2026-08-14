// =============================================================================
// built-in-cli/service/service-manager.ts — App 级进程管理（service）
// 移植自参考源 infra/service-manager.mts（参考源 = MYPI_REF），适配：
//   - ROOT 去盘符硬编码（no-user-path 硬规则）：SERVICE_PROJECT_ROOT ?? import.meta.url 上溯 3 级
//   - 目录：PID_FILE = <ROOT>/.mypi/service/service.pid.json（参考源 goal_runtime/.run 不适配本项目）
//   - 服务注册表 6+1 个（B1 决策）：screen-tools（本仓真实消费方）/ openhands-mcp（控制面
//     service，plan 27——内部托管 followup mcp，独立 steer-mcp 8127 已停用移除（steer→followup 改名 2026-08-13））/ brain-dashboard
//     （观测页静态托管，plan 28——node:http 自包含 + 薄转发壳 REST）/ e2e-mcp（主 agent
//     观测工具面，plan 33——e2e_spawn/observe/intervene/result + http 8126，主 agent 只挂
//     e2e MCP）/ brain-link（约束 1 落地，plan 34——大脑会话挂 brain-link cu_* 工具面驱动
//     小脑，http 8125，env 注入 OH_CEREBELLUM_MCP_CONFIG 小脑挂 screen-tools 白名单）/
//     agent-server（外部 OpenHands SDK，SERVICE_AGENT_SERVER_PY 未设时从 serviceDefs 排除，
//     start 提示不报错）/ idle-watchdog（agent-server 空闲回收，plan 29——随 agent-server
//     配置附带拉起，无端口无 readyCheck）
//   - approval-gate 注入（plan 35：约束 3 Bash 门控接线）：agent-server def 构建时同步生成
//     wrapper + patch 文件（.mypi/service/）——wrapper 先 exec approval-gate patch
//     （monkey-patch _OpenHandsACPBridge.request_permission 三态门控：布局保护/Bash 沙箱门控（plan 38）+
//     白名单 approve）再 runpy 起 openhands.agent_server（等价 `python -m`）；
//     APPROVAL_GATE_ENABLED=false → 不注入（原样 -m 启动）。
//   - 去掉 computer-use 特定逻辑：engine.facts.jsonl 清理（本项目无 engine.state/facts）。
//     brain-link 已托管（plan 34，:8125——brain-link.ts 已有 --http --port 入口 + env 读
//     OH_CEREBELLUM_MCP_CONFIG，本轮接成托管服务，约束 1 落地）
//   - ORPHAN_PATTERNS 按本项目实际进程名精简：entry.ts / win-ocr / http-entry-screen / agent_server / screen-mcp
//   - 错误码沿用 ERR_SERVICE_*（RUNNING/PORT_BUSY/SPAWN/PID_MISMATCH/ACTION）
// 形态（参考源 design §3.2，2026-08-06 定版）：所有长驻进程由 service 统一管理——start 拉起 +
//   pid 文件 + 就绪探测；stop 按 pid 文件 taskkill /T 杀整树 + 孤儿兜底；status 查活性。
//   唯一停止路径 = service stop（参考源坑 51：TaskStop 只杀顶层 → 孤儿）。
// =============================================================================

import { execFile, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { approvalGatePatchCode } from "../../src/openhands-client/approval-gate.ts";
import type { CLIHelpResponse, PidFile, ServiceIo, ServiceManagerEnv, ServiceProc } from "./types.ts";
import { DEFAULT_IDLE_TIMEOUT_SECONDS } from "./idle-watchdog.ts";

// ---- 路径（去盘符硬编码：SERVICE_PROJECT_ROOT ?? 从本文件上溯到项目根）----
function detectProjectRoot(fromUrl: string): string {
  // service-manager.ts 位于 <项目根>/built-in-cli/service/ → 文件所在目录上溯 2 级 = 项目根
  return join(dirname(fileURLToPath(fromUrl)), "..", "..");
}

export const ROOT = process.env.SERVICE_PROJECT_ROOT ?? detectProjectRoot(import.meta.url);

// ---- 端口分配（单一事实源，参考源 design §3.2 精简为 5 个）----
export const PORTS = {
  screenTools: 8123,
  openhandsMcp: 8130,
  brainDashboard: 8124,
  brainLink: 8125,
  e2eMcp: 8126,
  agentServer: 8000,
} as const;

// ---- agent-server approval-gate 注入（plan 35：约束 3 Bash 门控接线——agent-server 层）----
// agent-server 是外部 OpenHands SDK（不搬代码）——approval-gate monkey-patch
// （src/openhands-client/approval-gate.ts）定义完成但注入零落地（死代码审查确认的孤立底座），
// 本轮接线：serviceDefs 构建 agent-server def 时同步生成 wrapper + patch 文件
// （.mypi/service/，不入 git——幂等：内容相同重写无 diff）。wrapper 先 exec patch
// （monkey-patch _OpenHandsACPBridge.request_permission 三态门控：布局保护/Bash 沙箱门控（plan 38）+
// 白名单 approve）再 runpy 起 openhands.agent_server（等价 `python -m openhands.agent_server`，
// argv 透传）。开关：env APPROVAL_GATE_ENABLED=false → 不注入（原样 -m 启动，壳原生 auto-approve）。
// 注：built-in-cli 一般保持独立（不 import src/，如 types.ts 的 CLIHelpResponse 本地复制），
//   此处 import approval-gate 是**有意的例外**——Bash 门控注入是 my_tiny_agent 特有机制
//   （agent-server 编排器依赖本项目 patch 定义），approval-gate.ts 零业务依赖（纯函数 + 字符串），
//   无依赖面污染；不复制 patch 模板（单一事实源，防两处漂移）。
const AGENT_SERVER_WRAPPER_PY = `# agent-server 启动 wrapper（approval-gate 注入——由 my_tiny_agent built-in-cli/service/service-manager.ts 生成）
# 时序：预加载 openhands.sdk.agent.acp_agent（ACPAgent 类定义）→ exec approval-gate patch
#   （monkey-patch _OpenHandsACPBridge.request_permission 三态门控：布局保护/Bash 沙箱门控（plan 38）+ 白名单
#   approve）→ runpy 启动 openhands.agent_server（等价 \`python -m openhands.agent_server\`，
#   argv 透传）。patch 自身幂等/fail-open——失败记日志不阻断启动（壳原生 auto-approve 兜底）。
import os
import runpy
import sys

# 预加载壳 ACP 处理模块（ACPAgent 类在 patch 执行前已定义——runpy 以 __main__ 重跑
# agent_server 顶层时该模块已在 sys.modules，不会重复执行）
try:
    import openhands.sdk.agent.acp_agent  # noqa: F401
except Exception as exc:
    print(f"[approval-gate] 预加载 openhands.sdk.agent.acp_agent 失败（patch 将尝试懒加载）: {exc}", file=sys.stderr)

# exec approval-gate patch（门控规则硬编码在 patch 内，agent-server 进程内裁决）
_patch_file = os.environ.get("APPROVAL_GATE_PATCH_FILE", "")
if _patch_file:
    try:
        with open(_patch_file, "r", encoding="utf-8") as _f:
            exec(compile(_f.read(), _patch_file, "exec"))
    except Exception as exc:
        print(f"[approval-gate] patch 执行失败（fail-open，壳原生 auto-approve）: {exc}", file=sys.stderr)
else:
    print("[approval-gate] APPROVAL_GATE_PATCH_FILE 未设置（fail-open，壳原生 auto-approve）", file=sys.stderr)

# 启动 openhands.agent_server（等价 \`python -m openhands.agent_server\`）
runpy.run_module("openhands.agent_server", run_name="__main__")
`;

/** 生成 approval-gate 注入文件（patch + wrapper）——返回路径对；APPROVAL_GATE_ENABLED=false → null（不注入） */
function buildApprovalGateInjection(projectRoot: string): { wrapperPath: string; patchPath: string } | null {
  if ((process.env.APPROVAL_GATE_ENABLED ?? "true").trim().toLowerCase() === "false") return null;
  const dir = join(projectRoot, ".mypi", "service");
  const wrapperPath = join(dir, "agent-server-wrapper.py");
  const patchPath = join(dir, "approval-gate.patch.py");
  mkdirSync(dir, { recursive: true });
  writeFileSync(patchPath, approvalGatePatchCode({ workspaceRoot: projectRoot }), "utf-8");
  writeFileSync(wrapperPath, AGENT_SERVER_WRAPPER_PY, "utf-8");
  return { wrapperPath, patchPath };
}

// ---- 服务定义（单一事实源：端口/命令/参数；io 可注入——readyCheck 的 fetch 用 io.fetch，测试 mock 必需）----
export function serviceDefs(env: { projectRoot: string; agentServerPy?: string; agentServerCwd?: string }, io: ServiceIo = defaultIo): ServiceProc[] {
  const tsxCli = join(env.projectRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const defs: ServiceProc[] = [
    {
      key: "screen-tools",
      command: process.execPath, // node（tsx cli.mjs 由 node 直接执行）
      args: [tsxCli, join(env.projectRoot, "src", "screen-tools", "http-entry-screen.ts"), "--port", String(PORTS.screenTools)],
      port: PORTS.screenTools,
      readyCheck: async () => {
        try {
          const r = await io.fetch(`http://127.0.0.1:${PORTS.screenTools}/mcp`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
            signal: AbortSignal.timeout(2000),
          });
          return r.status === 200;
        } catch {
          return false;
        }
      },
    },
    {
      // openhands-mcp 控制面 service（plan 27：service 级 + HTTP JSON API + 内部托管 followup mcp；
      // 原独立 steer-mcp server 8127 停用移除——followup_start/followup_status 注册进 openhands-mcp 工具面（steer→followup 改名 2026-08-13））
      key: "openhands-mcp",
      command: process.execPath, // node（tsx cli.mjs 由 node 直接执行）
      args: [tsxCli, join(env.projectRoot, "src", "openhands-mcp", "main.ts"), "--http", "--port", String(PORTS.openhandsMcp)],
      // e2e 测试发现缺口（2026-08-11）：未注入 OPENHANDS_BASE_URL → openhands-mcp 用 InMemoryTransport
      // （goal/run 不连真实壳，壳侧无会话、观测页看不到）。agent-server 配置时注入真实壳地址；
      // 未配置 → 不注入（InMemory 兜底，B1 精神——agent-server 缺配置不阻塞 openhands-mcp 启动）
      env:
        env.agentServerPy !== undefined && env.agentServerPy.length > 0
          ? { OPENHANDS_BASE_URL: `http://127.0.0.1:${PORTS.agentServer}` }
          : undefined,
      port: PORTS.openhandsMcp,
      readyCheck: async () => {
        try {
          // 就绪探测 = HTTP 200 即可（业务错误也算 200——探测服务活性，非命令语义）
          const r = await io.fetch(`http://127.0.0.1:${PORTS.openhandsMcp}/api/command`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "goal" }),
            signal: AbortSignal.timeout(2000),
          });
          return r.status === 200;
        } catch {
          return false;
        }
      },
    },
    {
      // brain-dashboard 观测页静态托管（plan 28：观测页归 openhands-client 模块 +
      // service manager 静态托管——内容与进程分离，同 screen-tools/screen-mcp 分工）。
      // node:http 自包含：静态托管 src/openhands-client/brain-dashboard/ + 消费层端点
      // （/api/sessions、/api/sessions/{id}/events 薄转发壳 REST，壳不可达 → 结构化错误）。
      // 壳地址 env 注入（SHELL_BASE_URL 页面 WS 直连 + SHELL_API_BASE 薄转发目标），默认 8000。
      key: "brain-dashboard",
      command: process.execPath, // node（tsx cli.mjs 由 node 直接执行）
      args: [
        tsxCli,
        join(env.projectRoot, "built-in-cli", "service", "brain-dashboard-server.ts"),
        "--port",
        String(PORTS.brainDashboard),
      ],
      env: {
        SHELL_BASE_URL: process.env.SHELL_BASE_URL ?? "http://127.0.0.1:8000",
        SHELL_API_BASE: process.env.SHELL_API_BASE ?? "http://127.0.0.1:8000",
      },
      port: PORTS.brainDashboard,
      readyCheck: async () => {
        try {
          // 就绪探测 = 观测页静态文件 200（静态托管本身不依赖壳，壳缺省也能 start）
          const r = await io.fetch(`http://127.0.0.1:${PORTS.brainDashboard}/brain-dashboard.html`, {
            signal: AbortSignal.timeout(2000),
          });
          return r.status === 200;
        } catch {
          return false;
        }
      },
    },
    {
      // e2e-mcp 主 agent 观测工具面（plan 33：service 托管——e2e-mcp.ts 已有完整实现
      // + http 入口，接线成托管服务；spec「主 agent 只挂 e2e MCP」越权形态程序化消灭）。
      // env 注入（e2e-mcp.ts ENV.baseUrl / ENV.projectRoot / ENV.brainMcpConfig）：
      // OH_BASE_URL 连壳（e2e_spawn 建大脑会话必需——agent-server 外部引用，可 env 覆盖
      // OH_BASE_URL 指向自定义/远程壳，默认 8000，对齐 brain-dashboard SHELL_BASE_URL 模式）+
      // OH_PROJECT_ROOT 工作目录基准 +
      // OH_BRAIN_MCP_CONFIG（plan 34 注入——大脑会话挂 brain-link cu_* 工具面，约束 1
      // 落地；plan 33 时"不注入"的登记已过时，本轮补上；plan 40 追加 cu_save stdio 条目——
      // 大脑写自己 workspace 文件工具面，独立 stdio MCP 随会话 spawn，职责域与 brain-link
      // 分离）。
      key: "e2e-mcp",
      command: process.execPath, // node（tsx cli.mjs 由 node 直接执行）
      args: [tsxCli, join(env.projectRoot, "src", "openhands-tools", "e2e-mcp.ts"), "--http", "--port", String(PORTS.e2eMcp)],
      env: {
        OH_BASE_URL: process.env.OH_BASE_URL ?? `http://127.0.0.1:${PORTS.agentServer}`,
        OH_PROJECT_ROOT: env.projectRoot,
        OH_BRAIN_MCP_CONFIG: JSON.stringify({
          mcpServers: {
            brain_link: {
              transport: "http",
              url: `http://127.0.0.1:${PORTS.brainLink}/mcp`,
            },
            // cu_save 复盘写点工具面（plan 40）：独立 stdio MCP（command → openhands-sdk
            // `_mcp_config_to_acp_servers` 映射 McpServerStdio，kimi acp 会话自行 spawn，
            // 进程随会话生灭）——大脑经 cu_save_* 写复盘三写点（无 Bash + 无 path 参数，
            // 命令内写死路径）；cwd + env 双保险（OH_PROJECT_ROOT 显式注入——GOAL_MEMORY_ROOT
            // 默认派生自 OH_PROJECT_ROOT ?? cwd，防 cwd 被外部实现忽略导致落盘错位）。
            cu_save: {
              command: process.execPath, // node（tsx cli.mjs 由 node 直接执行）
              args: [tsxCli, join(env.projectRoot, "src", "openhands-tools", "brain-save-mcp.ts")],
              cwd: env.projectRoot,
              env: { OH_PROJECT_ROOT: env.projectRoot },
            },
          },
        }),
      },
      port: PORTS.e2eMcp,
      readyCheck: async () => {
        try {
          const r = await io.fetch(`http://127.0.0.1:${PORTS.e2eMcp}/mcp`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
            signal: AbortSignal.timeout(2000),
          });
          return r.status === 200;
        } catch {
          return false;
        }
      },
    },
    {
      // brain-link 服务托管（plan 34：约束 1 落地——大脑会话（e2e_spawn 建）挂 brain-link
      // cu_* 工具面驱动小脑；brain-link.ts 已有 --http --port 入口 + env 读
      // OH_CEREBELLUM_MCP_CONFIG（cu_run 建小脑会话挂 screen-tools，screen_* 白名单禁 bash）。
      // env 注入（brain-link.ts ENV.baseUrl / ENV.projectRoot / ENV.cerebellumMcpConfig）：
      // OH_BASE_URL 连壳（cu_run 建小脑会话必需——agent-server 外部引用，可 env 覆盖
      // OH_BASE_URL 指向自定义/远程壳，默认 8000，对齐 brain-dashboard SHELL_BASE_URL 模式）+
      // OH_PROJECT_ROOT 工作目录基准 +
      // OH_CEREBELLUM_MCP_CONFIG 指向 screen-tools（8123，screen_* 白名单，无 bash 工具）。
      key: "brain-link",
      command: process.execPath, // node（tsx cli.mjs 由 node 直接执行）
      args: [tsxCli, join(env.projectRoot, "src", "openhands-tools", "brain-link.ts"), "--http", "--port", String(PORTS.brainLink)],
      env: {
        OH_BASE_URL: process.env.OH_BASE_URL ?? `http://127.0.0.1:${PORTS.agentServer}`,
        OH_PROJECT_ROOT: env.projectRoot,
        OH_CEREBELLUM_MCP_CONFIG: JSON.stringify({
          mcpServers: {
            screen_tools: {
              transport: "http",
              url: `http://127.0.0.1:${PORTS.screenTools}/mcp`,
            },
          },
        }),
      },
      port: PORTS.brainLink,
      readyCheck: async () => {
        try {
          const r = await io.fetch(`http://127.0.0.1:${PORTS.brainLink}/mcp`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
            signal: AbortSignal.timeout(2000),
          });
          return r.status === 200;
        } catch {
          return false;
        }
      },
    },
  ];

  // agent-server：外部 OpenHands SDK（不搬代码，参考源 = MYPI_REF）。agentServerPy 未提供时
  // 从 serviceDefs 排除（B1 决策：screen-tools 才是真实消费方，agent-server 缺配置不阻塞 start）。
  if (env.agentServerPy !== undefined && env.agentServerPy.length > 0) {
    // approval-gate 注入（plan 35：约束 3 Bash 门控接线）：wrapper 先 exec patch 再 runpy 起
    // openhands.agent_server（等价 `python -m openhands.agent_server`，argv 透传）。
    // APPROVAL_GATE_ENABLED=false → 不注入（原样 -m 启动，壳原生 auto-approve）。
    const approvalGate = buildApprovalGateInjection(env.projectRoot);
    defs.push({
      key: "agent-server",
      command: env.agentServerPy,
      args: approvalGate
        ? [approvalGate.wrapperPath, "--port", String(PORTS.agentServer)]
        : ["-m", "openhands.agent_server", "--port", String(PORTS.agentServer)],
      cwd: env.agentServerCwd,
      env: approvalGate ? { APPROVAL_GATE_PATCH_FILE: approvalGate.patchPath } : undefined,
      port: PORTS.agentServer,
      readyCheck: async () => {
        try {
          const r = await io.fetch(`http://127.0.0.1:${PORTS.agentServer}/api/conversations/search?limit=1`, {
            signal: AbortSignal.timeout(2000),
          });
          return r.ok;
        } catch {
          return false;
        }
      },
    });
    // idle-watchdog：agent-server 空闲回收（plan 29，用户拍板——watchdog 常驻 +
    // 仅回收 agent-server + 默认阈值 10min）。随 agent-server 配置附带拉起（agent-server 未配 →
    // 无回收对象，不拉起）。无端口（端口预检跳过 `if (!def.port) continue`）无 readyCheck
    // （进程存活即可，跳过就绪等待——pending 过滤 d.readyCheck）。
    // env 透传（同现有 envStr 注入模式）：SHELL_API_BASE（壳地址）+ SERVICE_IDLE_TIMEOUT_SECONDS（空闲阈值）。
    defs.push({
      key: "idle-watchdog",
      command: process.execPath, // node（tsx cli.mjs 由 node 直接执行）
      args: [tsxCli, join(env.projectRoot, "built-in-cli", "service", "idle-watchdog.ts")],
      env: {
        SHELL_API_BASE: process.env.SHELL_API_BASE ?? `http://127.0.0.1:${PORTS.agentServer}`,
        SERVICE_IDLE_TIMEOUT_SECONDS: process.env.SERVICE_IDLE_TIMEOUT_SECONDS ?? String(DEFAULT_IDLE_TIMEOUT_SECONDS),
      },
    });
  }
  return defs;
}

// ---- 外部副作用默认实现（真实 shell/fetch；测试注入 mock 见 service.test.ts）----
export const defaultIo: ServiceIo = {
  execSync: (cmd, opts) => execSync(cmd, { stdio: "pipe", encoding: "utf-8", timeout: 10_000, ...opts }).toString(),
  execFileP: (cmd, args, opts) =>
    new Promise((resolve, reject) => {
      execFile(cmd, args, { timeout: 10_000, ...opts }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    }),
  fetch: (url, init) => fetch(url, init),
};

// ---- 孤儿清理（坑 51 兜底）：枚举 commandline 匹配的进程，taskkill /T ----
// 按本项目实际进程名精简：entry.ts（stdio MCP 入口）/ win-ocr（OCR Python 子进程）/
// http-entry-screen（screen-tools http 常驻）/ openhands-mcp（openhands-mcp 控制面 service）/
// brain-dashboard-server（观测页静态托管）/ openhands.agent_server（agent-server 模块，
// 未注入 approval-gate 时的 `python -m` 形态）/ agent-server-wrapper（approval-gate 注入后的 wrapper
// 形态——plan 35：agent-server 以 `python .mypi/service/agent-server-wrapper.py --port 8000`
// 启动，命令行含 wrapper 路径，原 openhands\.agent_server 指纹不再匹配）/
// screen-mcp（自研 MCP 引擎）/ idle-watchdog（agent-server 空闲回收 watchdog，plan 29）/
// e2e-mcp（主 agent 观测工具面，plan 33——新增服务必须同步 ORPHAN_PATTERNS，防占 8126 端口）/
// brain-link（约束 1 托管，plan 34——大脑驱动小脑工具面，防占 8125 端口）。
// pit 79 修复（2026-08-11）：① agent_server → openhands\.agent_server（精确匹配
//   `python -m openhands.agent_server`，防误伤命令行含 SERVICE_AGENT_SERVER_* env 的自身进程）；
//   ② 枚举用 -cmatch（大小写敏感）——env 变量名大写 AGENT_SERVER 不再匹配小写模式。
// 对抗式审查 F5：idle-watchdog → idle-watchdog\.ts（精确匹配实际命令行
//   `...built-in-cli/service/idle-watchdog.ts`——Start-Process 参数经正斜杠转换仍含 .ts 后缀；
//   防误伤 `rg idle-watchdog` / `git diff idle-watchdog` 等命令行含裸词的无关进程）；
//   e2e-mcp → e2e-mcp\.ts（同精确化——命令行 `...src/openhands-tools/e2e-mcp.ts --http`，
//   防误伤 `rg e2e-mcp` / `git diff e2e-mcp` 等含裸词的无关进程）。
const ORPHAN_PATTERNS = ["entry.ts", "win-ocr", "http-entry-screen", "openhands-mcp", "brain-dashboard-server", "openhands\\.agent_server", "agent-server-wrapper\\.py", "screen-mcp", "idle-watchdog\\.ts", "e2e-mcp\\.ts", "brain-link\\.ts"];

export async function killOrphans(io: ServiceIo = defaultIo): Promise<string[]> {
  const killed: string[] = [];
  // 用 PowerShell 枚举匹配进程（不含自身）；pit 79：-cmatch 大小写敏感（防 env 变量名误伤）
  let ps = "";
  try {
    ps = await io.execFileP(
      "powershell",
      ["-NoProfile", "-Command",
        `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -cmatch '(${ORPHAN_PATTERNS.join("|")})' -and $_.ProcessId -ne $PID } | Select-Object -ExpandProperty ProcessId`],
      { timeout: 10_000 },
    );
  } catch { /* PowerShell 不可用/超时 → 无枚举结果 */ }
  const pids = ps.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
  for (const pid of pids) {
    try {
      // execSync 内部用 cmd.exe 执行，单斜杠原样传递（不经 bash MSYS 转换）
      io.execSync(`taskkill /F /T /PID ${pid}`);
      killed.push(pid);
    } catch { /* 已退出 */ }
  }
  return killed;
}

/** 查端口 LISTEN 的 PID（PowerShell，确定性事实源）——空数组 = 端口空闲 */
export function portListenPids(port: number, io: ServiceIo = defaultIo): number[] {
  try {
    const out = io.execSync(
      `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess"`,
      { timeout: 10_000 },
    );
    return out.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
  } catch {
    return [];
  }
}

/** 查 PID 的进程命令行（PowerShell，确定性事实源）——查不到/进程不存在/命令失败 → null（按外部占用保守处理） */
function processCommandLine(pid: number, io: ServiceIo): string | null {
  try {
    const out = io.execSync(
      `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' -ErrorAction SilentlyContinue).CommandLine"`,
      { timeout: 10_000 },
    );
    const line = out.trim();
    return line.length > 0 ? line : null;
  } catch {
    return null;
  }
}

/** pid 是否等于 ancestor 或为其子孙（进程树归属判断——Start-Process 拿的是 tsx CLI 父 pid，
 *  实际监听端口的是它 spawn 的执行进程子 pid，父子关系导致直接相等判断会误报） */
export function pidDescendsFrom(pid: number, ancestor: number, io: ServiceIo = defaultIo): boolean {
  let cur = pid;
  for (let i = 0; i < 10; i++) {
    if (cur === ancestor) return true;
    try {
      const out = io.execSync(
        `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=${cur}' -ErrorAction SilentlyContinue).ParentProcessId"`,
        { timeout: 10_000 },
      );
      const parent = Number(out.trim());
      if (!parent || parent === cur) return false;
      cur = parent;
    } catch {
      return false;
    }
  }
  return false;
}

// ---- 错误码（沿用参考源 ERR_SERVICE_*）----
export const ERR = {
  RUNNING: "ERR_SERVICE_RUNNING",
  PORT_BUSY: "ERR_SERVICE_PORT_BUSY",
  SPAWN: "ERR_SERVICE_SPAWN",
  PID_MISMATCH: "ERR_SERVICE_PID_MISMATCH",
  ACTION: "ERR_SERVICE_ACTION",
  READY: "ERR_SERVICE_READY",
  UNKNOWN_CMD: "ERR_SERVICE_UNKNOWN_CMD",
} as const;

function serviceError(code: string, message: string): Error {
  return new Error(`${code}: ${message}`);
}

// ---- 管理器（env/io 注入：测试用临时目录 + mock io，运行期用默认值）----
export interface ServiceManager {
  serviceStart(): Promise<{ status: string; procs: string[]; ports: typeof PORTS; mode?: "full" | "incremental" }>;
  serviceStop(): Promise<{ status: string; killed: string[]; orphans: string[] }>;
  serviceStatus(): Promise<{ status: string; pidFile: PidFile | null; procs: Array<{ key: string; alive: boolean; port?: number }> }>;
  readPidFile(): PidFile | null;
  writePidFile(data: PidFile): void;
  killOrphans(): Promise<string[]>;
}

export function createServiceManager(env: ServiceManagerEnv, io: ServiceIo = defaultIo): ServiceManager {
  const pidFile = env.pidFile ?? join(env.projectRoot, ".mypi", "service", "service.pid.json");

  function readPidFile(): PidFile | null {
    if (!existsSync(pidFile)) return null;
    try {
      return JSON.parse(readFileSync(pidFile, "utf-8")) as PidFile;
    } catch {
      return null;
    }
  }

  function writePidFile(data: PidFile): void {
    mkdirSync(dirname(pidFile), { recursive: true });
    writeFileSync(pidFile, JSON.stringify(data, null, 2), "utf-8");
  }

  // ---- 防重/增量辅助：单个 PID 是否存活（Get-Process 确定性事实源）----
  async function isProcAlive(pid: number, ioImpl: ServiceIo): Promise<boolean> {
    try {
      const out = ioImpl.execSync(
        `powershell -NoProfile -Command "if (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { '1' } else { '0' }"`,
        { timeout: 10_000 },
      );
      return out.trim().endsWith("1");
    } catch { /* 检测失败视为不可用 */ }
    return false;
  }

  async function serviceStart(): Promise<{ status: string; procs: string[]; ports: typeof PORTS; mode?: "full" | "incremental" }> {
    // B1：agent-server 是外部引用（不搬代码），env 未配时跳过——screen-tools/openhands-mcp/brain-dashboard/e2e-mcp 才是本仓真实服务
    if (env.agentServerPy === undefined || env.agentServerPy.length === 0) {
      console.error("[service] agent-server 未启用（SERVICE_AGENT_SERVER_PY 未设）——只管理 screen-tools 8123 + openhands-mcp 8130 + brain-dashboard 8124 + e2e-mcp 8126 + brain-link 8125");
    }

    const defs = serviceDefs(env, io);

    // 防重/增量判定（对抗式审查 F1——plan 29 watchdog 回收 agent-server 后需能重新拉起）：
    // 已有 pid 文件 → 查每个条目存活，三态：
    //   全部存活（defs 条目都在 aliveKeys）→ ERR_SERVICE_RUNNING（并发 start 防重语义不破坏）
    //   部分存活（agent-server 被回收/进程退出）→ 增量补拉：存活服务跳过（不动进程），
    //     缺失条目按补拉项走端口预检/Start-Process/就绪/PID 校验
    //   全部死亡（stale）→ 清理后全量 start（保持现有语义）
    const existing = readPidFile();
    let mode: "full" | "incremental" = "full";
    const aliveEntries: PidFile["procs"] = {}; // 增量模式保留的存活条目（原 pid/port，不重拉）
    if (existing) {
      const aliveKeys = new Set<string>();
      for (const [key, p] of Object.entries(existing.procs)) {
        if (await isProcAlive(p.pid, io)) aliveKeys.add(key);
      }
      const missingKeys = defs.map((d) => d.key).filter((k) => !aliveKeys.has(k));
      if (aliveKeys.size > 0) {
        if (missingKeys.length === 0) {
          throw serviceError(ERR.RUNNING, `service 已在运行（${existing.started_at}），先 service stop 再 start`);
        }
        mode = "incremental";
        for (const [key, p] of Object.entries(existing.procs)) {
          if (aliveKeys.has(key)) aliveEntries[key] = p;
        }
        console.error(`[service] 增量补拉：存活 ${[...aliveKeys].join(",")} 不动，补拉 ${missingKeys.join(",")}（watchdog 回收/进程退出场景）`);
      } else {
        console.error(`[service] 检测到 stale pid 文件（进程已死）——清理后重新拉起`);
        rmSync(pidFile, { force: true });
      }
    }
    const targetDefs = mode === "incremental" ? defs.filter((d) => !aliveEntries[d.key]) : defs;

    // 坑 57 v2：start 前置端口占用检查——残留进程占端口直接报错，不静默拉起新进程
    //（增量模式只查补拉项——存活服务端口被占是常态，跳过不误报）
    // 坑 57 补丁（start 侧孤儿兜底）：占用 PID 命令行匹配 ORPHAN_PATTERNS
    //（本项目残留进程指纹，同 killOrphans 判定）→ 自动 taskkill /F /T 清理（同 killOrphans 写法），
    //   端口释放后继续走后续启动流程；命令行不匹配（外部程序真实占用）/查不到 → 保持 ERR_SERVICE_PORT_BUSY。
    //   背景：start 之前只"占用即报错"，上次崩溃残留进程占端口 → 只能手动 service stop/taskkill 再 start，
    //   防"残留占端口 → start 卡壳"重复踩坑（stop 已有孤儿兜底，start 侧本次补齐）。
    for (const def of targetDefs) {
      if (!def.port) continue;
      const pids = portListenPids(def.port, io);
      if (pids.length === 0) continue;
      const external: string[] = [];
      for (const pid of pids) {
        const cmdline = processCommandLine(pid, io);
        if (cmdline !== null && ORPHAN_PATTERNS.some((p) => new RegExp(p).test(cmdline))) {
          // 本项目残留孤儿进程（指纹匹配）→ 自动清理（execSync 同步，taskkill /F 结束后端口已释放）
          try {
            io.execSync(`taskkill /F /T /PID ${pid}`);
            console.error(`[service] ${def.key} 端口 ${def.port} 被残留进程 PID ${pid} 占用（命令行匹配 ORPHAN_PATTERNS）——自动 taskkill 清理后继续`);
          } catch {
            external.push(String(pid)); // taskkill 失败（权限等）→ 端口未释放，按外部占用报错
          }
        } else {
          external.push(String(pid));
        }
      }
      if (external.length > 0) {
        throw serviceError(
          ERR.PORT_BUSY,
          `${def.key} 端口 ${def.port} 已被 PID ${external.join(",")} 监听（非本项目残留进程）——先 service stop 清理或 taskkill 该 PID，再 start`,
        );
      }
    }

    const procs: PidFile["procs"] = {};
    const started: string[] = [];

    // 第一步：并行 Start-Process 全部目标服务（只拿 PID，不等待就绪——一个服务慢不阻塞其他）
    for (const def of targetDefs) {
      // Windows 完全脱离：PowerShell Start-Process 启动独立进程（无 Job 继承，
      // 父进程退出子进程存活；taskkill /T 杀整树仍有效——坑 51/坑 55）。
      // ⚠️ 踩坑：Start-Process 的 -RedirectStandardError/-RedirectStandardOutput
      //    对会 spawn 子进程树的长驻服务挂起（子进程继承管道 → 等 EOF 永不返回）。
      //    → 完全不用 Redirect；日志由各服务进程自身写（screen-tools http-entry 已 console.error 到 stdout）。
      const envStr = Object.entries(def.env ?? {})
        .map(([k, v]) => `$env:${k}='${v.replace(/'/g, "''")}';`)
        .join("");
      // 路径反斜杠处理（坑 77）：powershell -Command 参数经命令行层时 `\` 被吞（ParserError）——
      // 改用正斜杠（Windows 文件 API 接受正斜杠路径），无 `\` 可被吃；`'` → `''`（powershell 单引号转义）
      const escPs = (s: string) => s.replace(/\\/g, "/").replace(/'/g, "''");
      const psCmd = `${envStr}Start-Process -FilePath '${escPs(def.command)}' -ArgumentList '${def.args.map(escPs).join("','")}' -WorkingDirectory '${escPs(def.cwd ?? env.projectRoot)}' -WindowStyle Hidden -PassThru | Select-Object -ExpandProperty Id`;
      // 坑 77：powershell 密集启动偶发 0xC0000142（DLL 初始化失败，verify 场景 serviceStop+Start 连续调 powershell 触发）——
      // Start-Process 失败重试 1 次（间隔 1s，系统级偶发，非命令错误）
      let out: string;
      try {
        out = io.execSync(`powershell -NoProfile -Command "${psCmd.replace(/"/g, '\\"')}"`, {
          timeout: 60_000, // Start-Process 本身快，但 PowerShell 首次加载/日志句柄可能慢——放宽
        });
      } catch (e) {
        const err = e as { status?: number };
        if (err.status === 3221225794) {
          // 0xC0000142 DLL 初始化失败——偶发，重试一次
          await new Promise((r) => setTimeout(r, 1000));
          out = io.execSync(`powershell -NoProfile -Command "${psCmd.replace(/"/g, '\\"')}"`, {
            timeout: 60_000,
          });
        } else {
          throw e;
        }
      }
      const pidMatch = out.match(/\b(\d{3,})\b/);
      if (!pidMatch) throw serviceError(ERR.SPAWN, `${def.key} 启动失败（无 PID）: ${out.trim().slice(0, 100)}`);
      procs[def.key] = { pid: Number(pidMatch[1]), port: def.port };
      started.push(def.key);
    }

    // 第二步：统一 readyCheck（目标服务全部启动后各自等就绪，总预算 90s）
    const readyDeadline = Date.now() + 90_000;
    const pending = targetDefs.filter((d) => d.readyCheck);
    while (pending.length > 0 && Date.now() < readyDeadline) {
      for (const def of [...pending]) {
        if (await def.readyCheck!()) {
          pending.splice(pending.indexOf(def), 1);
        }
      }
      if (pending.length > 0) await new Promise((r) => setTimeout(r, 2000));
    }
    if (pending.length > 0) {
      const notReady = pending.map((d) => d.key).join(",");
      // 未就绪且端口空闲 = 服务启动失败（入口错误/进程秒退）——不静默返回 ok
      const deadProcs = pending.filter((d) => !d.port || portListenPids(d.port, io).length === 0);
      if (deadProcs.length > 0) {
        throw serviceError(ERR.READY, `服务未就绪且未监听端口（启动失败？）: ${deadProcs.map((d) => d.key).join(",")}——检查入口脚本/日志，先 service stop 清理再 start`);
      }
      console.error(`[service] 以下服务未就绪: ${notReady}（继续，service status 可查）`);
    }

    // 坑 57 v2：验证端口响应者 = 本次启动 PID——readyCheck 只探测端口可达，
    // 残留旧进程占端口会误判成功（实际服务的是旧进程）。确定性事实源：netstat LISTEN PID。
    //（增量模式只校验补拉项——存活服务端口由旧进程监听是常态）
    const pidMismatch: string[] = [];
    for (const def of targetDefs) {
      if (!def.port) continue;
      const expected = procs[def.key]?.pid;
      if (expected === undefined) continue;
      const pids = portListenPids(def.port, io);
      if (pids.length > 0 && !pids.some((p) => pidDescendsFrom(p, expected, io))) {
        pidMismatch.push(`${def.key} 端口 ${def.port} 被 PID ${pids.join(",")} 监听（非本次 ${expected} 或其进程树）`);
      }
    }
    if (pidMismatch.length > 0) {
      throw serviceError(ERR.PID_MISMATCH, `${pidMismatch.join("；")}——端口被残留进程占用，本次启动未监听成功，先清理再 start`);
    }

    // 写回 pid 文件：全量 = 全新（新 started_at）；增量 = 保留存活条目 + 新增补拉条目（保留原 started_at）
    const finalProcs = { ...aliveEntries, ...procs };
    writePidFile({ started_at: mode === "incremental" && existing ? existing.started_at : new Date().toISOString(), procs: finalProcs });
    const result: { status: string; procs: string[]; ports: typeof PORTS; mode?: "full" | "incremental" } = { status: "ok", procs: started, ports: PORTS };
    if (mode === "incremental") result.mode = mode;
    return result;
  }

  async function serviceStop(): Promise<{ status: string; killed: string[]; orphans: string[] }> {
    const killed: string[] = [];
    const pidFileData = readPidFile();
    if (pidFileData) {
      for (const [key, p] of Object.entries(pidFileData.procs)) {
        try {
          // execSync 内部用 cmd.exe，单斜杠原样传递
          io.execSync(`taskkill /F /T /PID ${p.pid}`);
          killed.push(`${key}(${p.pid})`);
        } catch { killed.push(`${key}(${p.pid}: 已退出)`); }
      }
      rmSync(pidFile, { force: true });
    }
    // 孤儿兜底清理（坑 51）：枚举残留 entry.ts/win-ocr/http-entry-screen/agent_server/screen-mcp
    const orphans = await killOrphans(io);
    return { status: "ok", killed, orphans };
  }

  async function serviceStatus(): Promise<{ status: string; pidFile: PidFile | null; procs: Array<{ key: string; alive: boolean; port?: number }> }> {
    const pidFileData = readPidFile();
    if (!pidFileData) return { status: "stopped", pidFile: null, procs: [] };
    const procs = [];
    for (const [key, p] of Object.entries(pidFileData.procs)) {
      // 用 PowerShell 检测（tasklist /FI 在 Git Bash 会被 MSYS 路径转换破坏）——复用 isProcAlive（防重/增量同源）
      procs.push({ key, alive: await isProcAlive(p.pid, io), port: p.port });
    }
    return { status: "running", pidFile: pidFileData, procs };
  }

  return { serviceStart, serviceStop, serviceStatus, readPidFile, writePidFile, killOrphans };
}

// ---- CLI（bin.js 经 tsx spawn 本文件；help --json 契约对齐 cli-harness scanner——顶层 CLIHelpResponse）----
export function buildHelp(baseDir: string): CLIHelpResponse {
  return {
    version: "1.0",
    cli: "service",
    description: "App 级进程管理——start 拉起长驻工具服务（screen-tools http 8123 + openhands-mcp http 8130 + brain-dashboard 观测页 8124 + e2e-mcp http 8126 + brain-link http 8125 + agent-server 8000（approval-gate 门控注入，Bash 沙箱门控（plan 38）+ 白名单 approve） + idle-watchdog 空闲回收）+ pid 文件，stop taskkill /T 杀整树 + 孤儿兜底，status 活性查询",
    base_dir: baseDir,
    commands: [
      { name: "help", description: "显示命令表（help --json 契约）", params: { type: "object", properties: {}, required: [] } },
      { name: "start", description: "拉起全部服务并等待就绪（agent-server 需 SERVICE_AGENT_SERVER_PY，未设则跳过）", params: { type: "object", properties: {}, required: [] } },
      { name: "stop", description: "按 pid 文件 taskkill /T 杀整树 + 孤儿兜底清理", params: { type: "object", properties: {}, required: [] } },
      { name: "status", description: "服务活性查询（pid 文件 + 进程存活，非 Windows 也可查）", params: { type: "object", properties: {}, required: [] } },
    ],
  };
}

export async function runCli(args: string[]): Promise<number> {
  const cmd = args[0] ?? "help";
  const write = (obj: unknown) => process.stdout.write(JSON.stringify(obj, null, 2) + "\n");

  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    write(buildHelp(ROOT));
    return 0;
  }

  const env: ServiceManagerEnv = {
    projectRoot: ROOT,
    agentServerPy: process.env.SERVICE_AGENT_SERVER_PY,
    agentServerCwd: process.env.SERVICE_AGENT_SERVER_CWD,
  };
  const mgr = createServiceManager(env);

  try {
    if (cmd === "start") {
      if (process.platform !== "win32") {
        throw serviceError(ERR.ACTION, "start/stop 依赖 Windows 机制（Start-Process/taskkill），非 Windows 平台仅支持 status（pid 文件查询）");
      }
      write({ status: "ok", data: await mgr.serviceStart() });
      return 0;
    }
    if (cmd === "stop") {
      if (process.platform !== "win32") {
        throw serviceError(ERR.ACTION, "start/stop 依赖 Windows 机制（Start-Process/taskkill），非 Windows 平台仅支持 status（pid 文件查询）");
      }
      write({ status: "ok", data: await mgr.serviceStop() });
      return 0;
    }
    if (cmd === "status") {
      write({ status: "ok", data: await mgr.serviceStatus() });
      return 0;
    }
    throw serviceError("ERR_SERVICE_UNKNOWN_CMD", `未知命令: ${cmd}（service help 查看命令表）`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const m = message.match(/^(ERR_\w+):\s*(.*)$/s);
    write({ status: "error", code: m?.[1] ?? "ERR_SERVICE", message: m?.[2] ?? message });
    return 1;
  }
}

// 主模块执行（被 bin.js 经 tsx spawn；测试 import 不触发——import.meta.main 保护）
if (import.meta.main) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}

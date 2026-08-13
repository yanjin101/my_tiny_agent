// =============================================================================
// built-in-cli/service/idle-watchdog.ts — agent-server 空闲回收 watchdog（plan 29）
// 形态：service manager 拉起的常驻轮询进程（node 零外部依赖，对齐 brain-dashboard-server.ts）——
//   - 每 30s GET agent-server /server_info → idle_time（空闲秒数，取证
//     server_details_router.py:117 = now - last_event_time；轮询不刷新空闲钟——server_details
//     系列端点不调 update_last_execution_time，安全）
//   - idle_time > SERVICE_IDLE_TIMEOUT_SECONDS（默认 600 = 10min，用户拍板）→ 回收 agent-server：
//     taskkill /F /T（按 pid 文件 PID 杀整树）+ 从 pid 文件移除 agent-server 条目
//     （下次 service start 增量补拉）→ **级联回收依赖壳的工具面服务（plan 39：e2e-mcp/brain-link/
//     openhands-mcp——taskkill + 移除条目，壳与工具面同生共死）** → watchdog 自身退出（回收完成即任务结束）
//   - taskkill 失败 ≠ 进程已死（对抗式审查 F2）：Get-Process 确认——死 → 移除条目 + 回收完成；
//     活 → 保留条目 + 记 stderr + 继续轮询（下轮重试，防进程脱离管理）
//   - 壳不可达（未起/已死，fetch 失败/非 2xx/idle_time 无效）→ 不报错、不误杀：
//     pid 文件无 agent-server 条目 → 退出（使命结束）；条目在 → 继续轮询
//     （fetch 带 5s 超时——壳挂起时轮询不卡死，对抗式审查 F3）
//   - env 数值校验（对抗式审查 F4）：SERVICE_IDLE_TIMEOUT_SECONDS / IDLE_WATCHDOG_INTERVAL_MS
//     空串/非法/非正数回退默认值（防空串 → 0 立即回收误杀、NaN → 永不回收、0 → 忙轮询打爆）
//   - 信号兜底（SIGINT/SIGTERM 清理退出，防孤儿，坑 51）
// 零外部依赖：node:child_process + node:fs + node:path + 全局 fetch。
// 用法：node tsx <本文件>（service manager Start-Process 拉起；无端口、无 readyCheck——进程存活即可）
// =============================================================================

import { execSync as nodeExecSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { PidFile } from "./types.ts";

// ---- 路径（去盘符硬编码，no-user-path 硬规则：SERVICE_PROJECT_ROOT ?? 本文件上溯 2 级）----
function detectProjectRoot(fromUrl: string): string {
  // 本文件位于 <项目根>/built-in-cli/service/ → 文件所在目录上溯 2 级 = 项目根
  return join(dirname(fileURLToPath(fromUrl)), "..", "..");
}

const PROJECT_ROOT = process.env.SERVICE_PROJECT_ROOT ?? detectProjectRoot(import.meta.url);
const PID_FILE_PATH = join(PROJECT_ROOT, ".mypi", "service", "service.pid.json");

/** 空闲阈值默认值（秒）：600 = 10min（用户拍板；官方 runtime-api 惯例 20min 的一半） */
export const DEFAULT_IDLE_TIMEOUT_SECONDS = 600;
/** 轮询间隔默认值（毫秒）：30s（服务定义 env 透传 SERVICE_IDLE_TIMEOUT_SECONDS，间隔经 IDLE_WATCHDOG_INTERVAL_MS 覆盖） */
export const DEFAULT_POLL_INTERVAL_MS = 30_000;
/** 壳探测 fetch 超时（毫秒）：5s——壳挂起时轮询不卡死（对抗式审查 F3，超时按壳不可达处理 → continue） */
export const DEFAULT_FETCH_TIMEOUT_MS = 5_000;

/**
 * 级联回收清单（用户拍板，plan 39）：依赖壳的工具面服务——壳（agent-server）被
 * idle-watchdog 回收后，这些服务挂着但全部不可用（e2e_spawn/cu_run/goal 建会话全走壳 API），
 * 生命周期与依赖不一致 → 随壳一起回收（taskkill + 移除 pid 条目，下次 service start 增量补拉时
 * 与 agent-server 一起拉起，同生共死闭环）。
 * brain-dashboard 故意不在清单：静态页自包含托管（node:http），壳不可达只影响薄转发（结构化错误），
 * 壳回来自动恢复转发。
 */
export const CASCADE_WITH_AGENT_SERVER = ["e2e-mcp", "brain-link", "openhands-mcp"] as const;

// ---- 外部副作用收敛点（fetch/execSync——测试注入 mock 的单一入口）----
export interface WatchdogIo {
  fetch(url: string): Promise<{ ok: boolean; json(): Promise<unknown> }>;
  execSync(cmd: string): string;
}

const defaultIo: WatchdogIo = {
  // 对抗式审查 F3：fetch 带超时（AbortSignal.timeout）——壳挂起时 tick 不永不返回
  fetch: (url) => fetch(url, { signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS) }),
  execSync: (cmd) => nodeExecSync(cmd, { stdio: "pipe", encoding: "utf-8", timeout: 10_000 }).toString(),
};

/** 正数解析（env 数值校验，对抗式审查 F4）：空串/NaN/非正数回退 fallback——
 *  空串 → Number("")=0（回退防立即回收误杀）；非法 → NaN（回退防永不回收）；0/负数 → 回退防忙轮询 */
export function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  const v = Number(raw);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export interface WatchdogOptions {
  /** 壳地址（SHELL_API_BASE；默认 http://127.0.0.1:8000） */
  shellApiBase: string;
  /** 空闲阈值秒数（SERVICE_IDLE_TIMEOUT_SECONDS；默认 600） */
  timeoutSeconds: number;
  /** pid 文件路径（默认 <projectRoot>/.mypi/service/service.pid.json） */
  pidFilePath: string;
  /** 轮询间隔毫秒（IDLE_WATCHDOG_INTERVAL_MS；默认 30000）——测试注入小值 */
  intervalMs?: number;
  /** 测试注入：fetch/execSync */
  io?: WatchdogIo;
  /** 回收/退出回调（测试注入——不真 process.exit；默认 exit 0） */
  onExit?: (result: WatchdogTickResult) => void;
}

export type WatchdogTickResult =
  | { action: "recycled"; pid?: number; cascade?: string[]; cascadeFailed?: string[] } // 回收完成（agent-server 已回收；cascade = 级联回收成功的服务，cascadeFailed = 级联失败仍存活的）
  | { action: "exit" } // agent-server 条目已不在 pid 文件 → 使命结束
  | { action: "continue" }; // 未超阈值 / 壳不可达 / taskkill 失败且进程仍存活 → 继续轮询

function readPidFile(path: string): PidFile | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as PidFile;
  } catch {
    return null;
  }
}

/** 从 pid 文件移除多个服务条目（写回，保留其他服务条目——下次 service start 重新拉起缺失的） */
function removeEntries(path: string, keys: string[]): void {
  const data = readPidFile(path);
  if (data === null) return;
  for (const key of keys) delete data.procs[key];
  writeFileSync(path, JSON.stringify(data, null, 2), "utf-8");
}

/**
 * 单轮轮询（可测核心）：
 * 1. pid 文件未写入（service start 就绪窗口）→ continue（不退出——防启动竞态误判）
 * 2. pid 文件无 agent-server 条目 → exit（使命结束：已被回收 / service stop / 未由 service 管理）
 * 3. 壳探测 idle_time：壳不可达 / 非 2xx / idle_time 无效 → continue（不误杀）
 * 4. idle_time > 阈值 → 回收 agent-server（taskkill 整树 + 移除条目）+
 *    级联回收依赖壳服务（CASCADE_WITH_AGENT_SERVER：taskkill + 移除条目，plan 39）+ recycled；
 *    taskkill 失败 → Get-Process 确认（F2）：进程死 → 仍移除条目；活 → agent-server 保条目
 *    continue（下轮重试）/ 级联服务保条目（记 stderr，watchdog 一次性使命已尽，残留由下次
 *    stop/start 兜底）
 * 5. 否则 → continue
 */
export async function watchdogTick(opts: WatchdogOptions): Promise<WatchdogTickResult> {
  const io = opts.io ?? defaultIo;
  const pidData = readPidFile(opts.pidFilePath);
  if (pidData === null) return { action: "continue" };
  const agentProc = pidData.procs["agent-server"];
  if (agentProc === undefined) return { action: "exit" };

  let idleTime: number | null = null;
  try {
    const res = await io.fetch(`${opts.shellApiBase}/server_info`);
    if (res.ok) {
      const data = (await res.json()) as { idle_time?: unknown };
      const n = Number(data?.idle_time);
      if (Number.isFinite(n)) idleTime = n;
    }
  } catch { /* 壳不可达（未起/已死）→ idleTime 保持 null */ }

  // 壳不可达 / idle_time 无效 → 不误杀，继续轮询（agent-server 条目仍在 pid 文件）
  if (idleTime === null) return { action: "continue" };
  if (idleTime > opts.timeoutSeconds) {
    // 对抗式审查 F2：taskkill 失败 ≠ 进程已死——Get-Process 确认：死 → 条目移除（回收完成）；
    // 活 → 保留条目 + 记 stderr + continue（下轮重试，防进程脱离管理）
    let processStillAlive = false;
    try {
      io.execSync(`taskkill /F /T /PID ${agentProc.pid}`);
    } catch (e) {
      processStillAlive = true; // 默认视为存活（保守：保条目重试，不脱离管理）
      try {
        const out = io.execSync(
          `powershell -NoProfile -Command "if (Get-Process -Id ${agentProc.pid} -ErrorAction SilentlyContinue) { '1' } else { '0' }"`,
        );
        if (!out.trim().endsWith("1")) processStillAlive = false; // 进程确实已死
      } catch { /* 确认也失败 → 保持存活判定，保条目重试 */ }
      if (processStillAlive) {
        process.stderr.write(
          `[idle-watchdog] taskkill agent-server(${agentProc.pid}) 失败——进程仍存活，保留条目下轮重试（${e instanceof Error ? e.message : String(e)}）\n`,
        );
        return { action: "continue" };
      }
    }
    // 级联回收（plan 39，用户拍板）：依赖壳的工具面服务随壳一起回收
    //   （taskkill 整树 + 移除 pid 条目——下次 service start 增量补拉时与 agent-server 一起拉起）。
    //   taskkill 失败且 Get-Process 确认存活 → 保留条目 + 记 stderr（进程仍受 service 管理——
    //   条目在 pid 文件，service status 可查 / stop 可杀；不留 watchdog 重试：watchdog 是一次性
    //   回收进程，agent-server 已回收使命结束，残留由下次 start/stop 兜底）
    const cascadeRemoved: string[] = [];
    const cascadeFailed: string[] = [];
    for (const key of CASCADE_WITH_AGENT_SERVER) {
      const proc = pidData.procs[key];
      if (proc === undefined) continue; // 未托管/已回收 → 跳过
      let alive = false;
      try {
        io.execSync(`taskkill /F /T /PID ${proc.pid}`);
      } catch (e) {
        alive = true; // 保守：默认存活
        try {
          const out = io.execSync(
            `powershell -NoProfile -Command "if (Get-Process -Id ${proc.pid} -ErrorAction SilentlyContinue) { '1' } else { '0' }"`,
          );
          if (!out.trim().endsWith("1")) alive = false;
        } catch { /* 确认也失败 → 保持存活判定，保留条目 */ }
        if (alive) {
          cascadeFailed.push(key);
          process.stderr.write(
            `[idle-watchdog] 级联回收 ${key}(${proc.pid}) 失败——进程仍存活，保留条目（下次 service stop/start 处理；${e instanceof Error ? e.message : String(e)}）\n`,
          );
        }
      }
      if (!alive) cascadeRemoved.push(key);
    }
    removeEntries(opts.pidFilePath, ["agent-server", ...cascadeRemoved]);
    return { action: "recycled", pid: agentProc.pid, cascade: cascadeRemoved, cascadeFailed };
  }
  return { action: "continue" };
}

export interface WatchdogRuntime {
  start(): void;
  stop(): void;
  readonly running: boolean;
}

/** 轮询循环（setTimeout 链，非 while 死循环；回收/退出 → onExit 回调或 exit 0） */
export function createWatchdog(opts: WatchdogOptions): WatchdogRuntime {
  const io = opts.io ?? defaultIo;
  const intervalMs = opts.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    let result: WatchdogTickResult;
    try {
      result = await watchdogTick({ ...opts, io });
    } catch (e) {
      // tick 异常不崩进程：记 stderr 继续轮询（对齐 brain-dashboard uncaughtException 兜底）
      process.stderr.write(`[idle-watchdog] tick 异常: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
      timer = setTimeout(tick, intervalMs);
      return;
    }
    if (stopped) return;
    if (result.action === "continue") {
      timer = setTimeout(tick, intervalMs);
      return;
    }
    // 回收完成 / 使命结束 → 停止轮询（onExit 注入用于测试；默认 exit 0）
    if (opts.onExit) opts.onExit(result);
    else process.exit(0);
  };

  return {
    start: () => {
      if (stopped) return;
      timer = setTimeout(tick, 0); // 首轮立即执行（不 unref——轮询期间进程须存活）
    },
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    get running() {
      return !stopped;
    },
  };
}

// ---- CLI 入口（被 service manager Start-Process 拉起：node tsx <本文件>）----
if (import.meta.main) {
  const shellApiBase = (process.env.SHELL_API_BASE ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  // 对抗式审查 F4：env 数值校验（空串/NaN/非正数回退默认值——防立即回收误杀/永不回收/忙轮询）
  const timeoutSeconds = parsePositiveNumber(process.env.SERVICE_IDLE_TIMEOUT_SECONDS, DEFAULT_IDLE_TIMEOUT_SECONDS);
  const intervalMs = parsePositiveNumber(process.env.IDLE_WATCHDOG_INTERVAL_MS, DEFAULT_POLL_INTERVAL_MS);
  const wd = createWatchdog({ shellApiBase, timeoutSeconds, pidFilePath: PID_FILE_PATH, intervalMs });
  process.stderr.write(
    `[idle-watchdog] 启动：轮询 ${shellApiBase}/server_info 间隔 ${intervalMs}ms，空闲阈值 ${timeoutSeconds}s（pid 文件 ${PID_FILE_PATH}）\n`,
  );
  // 信号兜底（防孤儿，坑 51）：service stop 的 taskkill /T 是主路径，此处兜底正常终止场景
  const shutdown = () => {
    wd.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("uncaughtException", (e) => {
    process.stderr.write(`[idle-watchdog] uncaught: ${e?.stack ?? String(e)}\n`);
  });
  wd.start();
}

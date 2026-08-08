// =============================================================================
// src/ocr/win-ocr.ts — Windows OCR 子进程通道（双通道之一）
// 移植自参考源 screen-mcp/src/vision/win-ocr.ts（参考源 = MYPI_REF），适配：
//   项目根探测（openhand_service/tools → src/ocr）；venv 探测（.mypi/mcp/venv → .mypi/ocr-venv）；
//   env 名（COMPUTER_USE_PROJECT_ROOT → OCR_PROJECT_ROOT / OCR_VENV_PY）。
// spec S6：Windows OCR（Windows.Media.Ocr WinRT）TS 无原生绑定，保留 Python 子进程
//   （win-ocr.py + venv winrt，实测 220ms/次）。
// =============================================================================

import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface, type Interface } from "node:readline";

import type { WinOcrResult } from "./types.ts";

/** 项目根（OCR_PROJECT_ROOT 覆盖；默认从 cwd 向上找本项目根） */
export function resolveProjectRoot(): string {
  if (process.env.OCR_PROJECT_ROOT) return process.env.OCR_PROJECT_ROOT;
  // 从 cwd 向上找：含 src/ocr/win-ocr.py 的目录 = 项目根
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src", "ocr", "win-ocr.py"))) return dir;
    const parent = join(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

/** Python venv 探测：env OCR_VENV_PY → .mypi/ocr-venv（当前） */
export function resolveVenvPy(projectRoot: string): string {
  const candidates = [
    process.env.OCR_VENV_PY,
    join(projectRoot, ".mypi", "ocr-venv", "Scripts", "python.exe"),
  ].filter((p): p is string => typeof p === "string" && p.length > 0);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[1] ?? "python";
}

/** win-ocr.py 脚本路径（src/ocr 内） */
function winOcrScript(projectRoot: string): string {
  return join(projectRoot, "src", "ocr", "win-ocr.py");
}

/** 确定性语言标签：zh-Hans-CN（简体中文，英文数字一并识别） */
export const WIN_OCR_DEFAULT_LANG = "zh-Hans-CN";

export interface WinOcrOptions {
  projectRoot?: string;
  /** 覆盖 python 路径（测试注入） */
  venvPy?: string;
  /** 测试注入：execFileSync 替换 */
  exec?: typeof execFileSync;
}

/**
 * 对图片跑 Windows OCR（阻塞 execSync，约 0.2-0.5s）。
 * 失败返回 {ok:false,error}（感知 best-effort，Paddle 兜底）。
 */
export function winOcrImage(imagePath: string, options: WinOcrOptions = {}): WinOcrResult {
  const projectRoot = options.projectRoot ?? resolveProjectRoot();
  const py = options.venvPy ?? resolveVenvPy(projectRoot);
  const script = winOcrScript(projectRoot);
  const exec = options.exec ?? execFileSync;
  try {
    const out = exec(py, [script, imagePath, "--lang", WIN_OCR_DEFAULT_LANG], {
      encoding: "utf-8",
      timeout: 10_000,
      windowsHide: true,
    });
    const j = JSON.parse(out.trim()) as WinOcrResult;
    return j.ok ? j : { ok: false, lines: [], error: j.error };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, lines: [], error: `ERR_SCREEN_MCP_WIN_OCR: ${msg}` };
  }
}

/** 工具可用性探测（win-ocr.py 存在 + venv 有 winrt） */
export function winOcrAvailable(projectRoot?: string): boolean {
  const root = projectRoot ?? resolveProjectRoot();
  const script = winOcrScript(root);
  const py = resolveVenvPy(root);
  return existsSync(script) && existsSync(py);
}

// ---------------------------------------------------------------------------
// 异步版（S9 全并行核心——execFile 不阻塞事件循环，与 Paddle 推理并行）
// ---------------------------------------------------------------------------

export interface WinOcrAsyncOptions {
  projectRoot?: string;
  /** 覆盖 python 路径（测试注入） */
  venvPy?: string;
}

/**
 * 异步 Windows OCR（execFile，不阻塞事件循环）——S9 全并行双通道核心。
 * 与 Paddle 推理经 Promise.all 并行：总耗时 = max(Paddle, win)，实测快 38%。
 * 返回 Promise<WinOcrResult>（失败不抛异常，best-effort）。
 */
export function winOcrImageAsync(imagePath: string, options: WinOcrAsyncOptions = {}): Promise<WinOcrResult> {
  const projectRoot = options.projectRoot ?? resolveProjectRoot();
  const py = options.venvPy ?? resolveVenvPy(projectRoot);
  const script = winOcrScript(projectRoot);
  return new Promise((resolve) => {
    execFile(py, [script, imagePath, "--lang", WIN_OCR_DEFAULT_LANG], {
      encoding: "utf-8",
      timeout: 10_000,
      windowsHide: true,
    }, (err, stdout) => {
      if (err) {
        const msg = err instanceof Error ? err.message : String(err);
        resolve({ ok: false, lines: [], error: `ERR_SCREEN_MCP_WIN_OCR: ${msg}` });
        return;
      }
      try {
        const j = JSON.parse(stdout.trim()) as WinOcrResult;
        resolve(j.ok ? j : { ok: false, lines: [], error: j.error });
      } catch (e) {
        resolve({ ok: false, lines: [], error: `ERR_SCREEN_MCP_WIN_OCR_PARSE: ${e instanceof Error ? e.message : e}` });
      }
    });
  });
}

// ---------------------------------------------------------------------------
// S12：常驻 win OCR 进程（win-ocr.py --serve，stdin/stdout 逐行协议）
//   省 ~700ms Python 启动（winrt import + 解释器），引擎缓存复用，实测 1038ms → ~300ms。
// ---------------------------------------------------------------------------

export interface WinOcrServerOptions {
  projectRoot?: string;
  /** 覆盖 python 路径（测试注入） */
  venvPy?: string;
  /** 测试注入：spawn 替换（返回 mock ChildProcess） */
  spawnImpl?: typeof spawn;
}

interface PendingOcr {
  /** 发给子进程的一行：`P:<base64>`（图字节直传）或 `F:<path>`（文件路径，兼容旧协议） */
  line: string;
  resolve: (r: WinOcrResult) => void;
}

/**
 * 常驻 Windows OCR 子进程。
 * - lazy 启动：首次 ocr() 拉起（首调用含 Python 启动，后续仅引擎推理）
 * - 队列串行：stdin/stdout 天然逐行，一个响应后再发下一个
 * - 崩溃自愈：exit 事件清引用 + 当前请求失败，后续请求自动重启进程
 * - close()：kill 子进程（MCP server 退出时调用，幂等）
 * - 管道协议（design 2.3）：Buffer 走 `P:<base64>` 直传图字节（不落盘），
 *   string 走 `F:<path>` 文件路径（兼容旧协议）。
 * 失败均返回 {ok:false}（best-effort，Paddle 兜底），不抛异常。
 */
export class WinOcrServer {
  private proc: ChildProcess | null = null;
  private rl: Interface | null = null;
  private current: PendingOcr | null = null;
  private pending: PendingOcr[] = [];
  private closed = false;
  private readonly py: string;
  private readonly script: string;
  private readonly spawnImpl: typeof spawn;

  constructor(options: WinOcrServerOptions = {}) {
    const root = options.projectRoot ?? resolveProjectRoot();
    this.py = options.venvPy ?? resolveVenvPy(root);
    this.script = winOcrScript(root);
    this.spawnImpl = options.spawnImpl ?? spawn;
  }

  /** 入队识别（串行）。失败返回 {ok:false,error}。Buffer = 图字节直传（P:），string = 文件路径（F:） */
  ocr(image: string | Buffer): Promise<WinOcrResult> {
    const line = Buffer.isBuffer(image)
      ? `P:${image.toString("base64")}`
      : `F:${image}`;
    return new Promise((resolve) => {
      this.pending.push({ line, resolve });
      this.pump();
    });
  }

  /** 关闭子进程并拒绝排队请求（幂等） */
  close(): void {
    this.closed = true;
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
    this.rl = null;
    this.failAll("ERR_SCREEN_MCP_WIN_OCR_SERVER: 已关闭");
  }

  private failAll(error: string): void {
    if (this.current) {
      const cur = this.current;
      this.current = null;
      cur.resolve({ ok: false, lines: [], error });
    }
    const q = this.pending.splice(0);
    for (const p of q) p.resolve({ ok: false, lines: [], error });
  }

  private pump(): void {
    if (this.current || this.pending.length === 0) return;
    if (this.closed) {
      this.failAll("ERR_SCREEN_MCP_WIN_OCR_SERVER: 已关闭");
      return;
    }
    if (!this.ensureProc()) return;
    const next = this.pending.shift()!;
    this.current = next;
    try {
      this.proc!.stdin?.write(`${next.line}\n`);
    } catch (e) {
      this.current = null;
      next.resolve({ ok: false, lines: [], error: `ERR_SCREEN_MCP_WIN_OCR_WRITE: ${e instanceof Error ? e.message : e}` });
      this.pump();
    }
  }

  private ensureProc(): boolean {
    if (this.proc) return true;
    let proc: ChildProcess;
    try {
      proc = this.spawnImpl(this.py, [this.script, "--serve"], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "inherit"],
      });
    } catch (e) {
      // spawn 同步失败（如 python 缺失）：环境不可用，放弃队列
      this.closed = true;
      this.failAll(`ERR_SCREEN_MCP_WIN_OCR_SPAWN: ${e instanceof Error ? e.message : e}`);
      return false;
    }
    this.proc = proc;
    this.rl = createInterface({ input: proc.stdout! });
    this.rl.on("line", (line) => this.handleLine(line));
    proc.on("exit", () => {
      this.proc = null;
      this.rl = null;
      // 处理中请求失败；队列剩余请求由 pump 自动重启进程
      if (this.current) {
        const cur = this.current;
        this.current = null;
        cur.resolve({ ok: false, lines: [], error: "ERR_SCREEN_MCP_WIN_OCR_SERVER: 进程退出" });
      }
      this.pump();
    });
    proc.on("error", (err) => {
      this.proc = null;
      this.rl = null;
      this.failAll(`ERR_SCREEN_MCP_WIN_OCR_SPAWN: ${err.message}`);
    });
    return true;
  }

  private handleLine(line: string): void {
    if (!this.current) return;
    const cur = this.current;
    this.current = null;
    try {
      const j = JSON.parse(line.trim()) as WinOcrResult;
      cur.resolve(j.ok ? j : { ok: false, lines: [], error: j.error });
    } catch (e) {
      cur.resolve({ ok: false, lines: [], error: `ERR_SCREEN_MCP_WIN_OCR_PARSE: ${e instanceof Error ? e.message : e}` });
    }
    this.pump();
  }
}

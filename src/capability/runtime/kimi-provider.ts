// =============================================================================
// src/capability/runtime/kimi-provider.ts — kimi 后端 provider（第一后端，原 agent-gateway 迁入）
// run()：CapabilityDeclaration → 临时 agent 文件（frontmatter 重建 + 正文，零转换）
//   → spawn `kimi --agent-file <file> -p "<task>"`（**--agent-file 必须在 -p 之前**，devlog 坑）
//   → 收集 stdout/stderr/exit code → DelegationResult；错误分类（不可执行/超时/非 0 退出）
// 注意：kimi CLI 无 --cwd 参数（unknown option，探针实测）——工作目录用 spawn 的 cwd 选项。
// 测试注入：kimiBin（假命令）+ spawnFn（mock spawn），不真实调 kimi。
// =============================================================================

import { spawn } from "node:child_process";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { serializeDeclaration, listCapabilities } from "./capability-loader.ts";
import { CAPABILITY_ERROR_CODES, type CapabilityDeclaration, type DelegationProvider, type RunOptions, type DelegationResult } from "../types.ts";

/** 默认委派超时（capability 与 RunOptions 均未指定时） */
const DEFAULT_TIMEOUT_MS = 600_000;
/** 超时 kill 后的 SIGKILL 兜底宽限（真 kill 不掉时强杀） */
const KILL_GRACE_MS = 3_000;

/** spawn 出的子进程最小接口（真实 ChildProcess 与测试假进程共用） */
export interface ChildLike {
  stdout: { on(event: "data", cb: (chunk: Buffer | string) => void): unknown };
  stderr: { on(event: "data", cb: (chunk: Buffer | string) => void): unknown };
  on(event: "error", cb: (err: Error) => void): unknown;
  on(event: "close", cb: (code: number | null, signal: string | null) => void): unknown;
  kill(signal?: string): boolean;
}

export type SpawnFn = (cmd: string, args: string[], options: { cwd: string }) => ChildLike;

export interface KimiProviderOptions {
  /** kimi 可执行文件（默认 "kimi"，可被环境变量 CAPABILITY_KIMI_BIN 覆盖） */
  kimiBin?: string;
  /** 委派落盘根（默认 {cwd}/.mypi/capability；测试注入临时目录避免污染工作区） */
  stateDir?: string;
  /** 测试注入：spawn 函数（默认 node:child_process spawn） */
  spawnFn?: SpawnFn;
}

/** 当前时间戳（会话目录/临时文件名用，秒级） */
function nowStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export class KimiProvider implements DelegationProvider {
  readonly kind = "kimi" as const;
  private readonly opts: Required<Pick<KimiProviderOptions, "kimiBin" | "stateDir">> &
    Pick<KimiProviderOptions, "spawnFn">;

  constructor(options: KimiProviderOptions = {}) {
    const cwd = process.cwd();
    this.opts = {
      kimiBin: options.kimiBin ?? process.env.CAPABILITY_KIMI_BIN ?? "kimi",
      stateDir: options.stateDir ?? join(cwd, ".mypi", "capability"),
      spawnFn: options.spawnFn,
    };
  }

  listCapabilities(): CapabilityDeclaration[] {
    return listCapabilities();
  }

  async run(decl: CapabilityDeclaration, task: string, opts: RunOptions = {}): Promise<DelegationResult> {
    const spawnFn = this.opts.spawnFn ?? (spawn as unknown as SpawnFn);
    const cwd = opts.cwd ?? process.cwd();
    const timeoutMs = opts.timeoutMs ?? decl.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const startedAt = Date.now();

    // 落盘目录：临时 agent 文件 → {stateDir}/tmp；委派产物 → {stateDir}/{capability}/{run-ts}
    const stateDir = this.opts.stateDir;
    const tmpDir = join(stateDir, "tmp");
    const sessionDir = join(stateDir, decl.name, nowStamp());
    mkdirSync(tmpDir, { recursive: true });
    mkdirSync(sessionDir, { recursive: true });

    const agentFile = join(tmpDir, `${decl.name}-${nowStamp()}.md`);
    writeFileSync(agentFile, serializeDeclaration(decl), "utf-8");

    // 命令形态：--agent-file 必须在 -p 之前（顺序颠倒报 unknown command——devlog 坑）
    const args = ["--agent-file", agentFile, "-p", task];

    return new Promise<DelegationResult>((resolve) => {
      let settled = false;
      let timedOut = false;
      let stdout = "";
      let stderr = "";
      let mainTimer: ReturnType<typeof setTimeout> | undefined;
      let killTimer: ReturnType<typeof setTimeout> | undefined;

      // 临时 agent 文件删除（best-effort：unlink 失败（进程占用/磁盘异常）不抛——tmp 残留无害，.mypi 已 gitignore）
      const cleanupTmp = () => {
        try {
          unlinkSync(agentFile);
        } catch {
          // 忽略——残留留待后续 run 或手动清理
        }
      };

      const finish = (result: DelegationResult) => {
        if (settled) return;
        settled = true;
        if (mainTimer !== undefined) clearTimeout(mainTimer);
        if (killTimer !== undefined) clearTimeout(killTimer);
        // 临时 agent 文件清理（best-effort：清理失败不掩盖委派结果——正常路径 close 时进程已结束
        // 必可删；超时 kill 期间文件可能仍被占用，删失败留待 close 补删/下次 run 自愈）
        cleanupTmp();
        // 产物落盘（best-effort：写失败不掩盖委派结果本身）
        try {
          writeFileSync(join(sessionDir, "result.json"), JSON.stringify(result, null, 2), "utf-8");
          writeFileSync(join(sessionDir, "stdout.txt"), stdout, "utf-8");
          writeFileSync(join(sessionDir, "stderr.txt"), stderr, "utf-8");
        } catch {
          // 忽略——sessionDir 已 mkdir，写失败属磁盘异常，结果仍返回
        }
        resolve(result);
      };

      let child: ChildLike;
      try {
        child = spawnFn(this.opts.kimiBin, args, { cwd });
      } catch (e) {
        // spawn 同步抛错（如 cmd 非字符串）→ 按不可执行处理
        const message = e instanceof Error ? e.message : String(e);
        finish({
          ok: false,
          output: "",
          sessionDir,
          exitCode: -1,
          elapsedMs: Date.now() - startedAt,
          error: { code: CAPABILITY_ERROR_CODES.KIMI_UNAVAILABLE, message: `kimi 不可执行: ${message}` },
        });
        return;
      }

      child.stdout.on("data", (chunk) => {
        stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk) => {
        stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      });

      child.on("error", (err) => {
        if (settled || timedOut) return;
        finish({
          ok: false,
          output: stdout.trim(),
          sessionDir,
          exitCode: -1,
          elapsedMs: Date.now() - startedAt,
          error: {
            code: CAPABILITY_ERROR_CODES.KIMI_UNAVAILABLE,
            message: `kimi 不可执行（${this.opts.kimiBin}）: ${err.message}`,
          },
        });
      });

      child.on("close", (code) => {
        if (settled) {
          // 超时路径：finish 已调用（kill 时文件可能仍被占用删失败）——进程此刻已结束，补删
          cleanupTmp();
          return;
        }
        if (timedOut) {
          finish({
            ok: false,
            output: stdout.trim(),
            sessionDir,
            exitCode: -1,
            elapsedMs: Date.now() - startedAt,
            error: { code: CAPABILITY_ERROR_CODES.TIMEOUT, message: `委派超时（>${timeoutMs}ms）: ${decl.name}` },
          });
          return;
        }
        if (code !== 0) {
          const stderrTail = stderr.trim().split("\n").slice(-3).join("\n");
          finish({
            ok: false,
            output: stdout.trim(),
            sessionDir,
            exitCode: code ?? -1,
            elapsedMs: Date.now() - startedAt,
            error: {
              code: CAPABILITY_ERROR_CODES.DELEGATION_FAILED,
              message: `kimi 退出码非 0（${String(code)}）${stderrTail ? `: ${stderrTail}` : ""}`,
            },
          });
          return;
        }
        finish({
          ok: true,
          output: stdout.trim(),
          sessionDir,
          exitCode: code ?? 0,
          elapsedMs: Date.now() - startedAt,
        });
      });

      // 超时：kill + SIGKILL 兜底。mainTimer 不 unref——子进程活着时本就靠子进程句柄挂住
      // 循环，finish() 会清掉它；killTimer unref（best-effort 强杀，不挡进程退出）。
      mainTimer = setTimeout(() => {
        if (settled) return;
        timedOut = true;
        child.kill();
        // 先 finish 再武装 SIGKILL 兜底（finish 会 clearTimeout(killTimer)，顺序颠倒兜底永不生效）
        finish({
          ok: false,
          output: stdout.trim(),
          sessionDir,
          exitCode: -1,
          elapsedMs: Date.now() - startedAt,
          error: { code: CAPABILITY_ERROR_CODES.TIMEOUT, message: `委派超时（>${timeoutMs}ms）: ${decl.name}` },
        });
        killTimer = setTimeout(() => {
          child.kill("SIGKILL");
        }, KILL_GRACE_MS);
        killTimer.unref();
      }, timeoutMs);
    });
  }
}

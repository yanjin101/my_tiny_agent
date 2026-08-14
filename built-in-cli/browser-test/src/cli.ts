// =============================================================================
// browser-test CLI Node 壳——参数解析（--flag + --json 双支持）+ help --json 契约
// + spawn venv python（browser_core.py）+ stdout JSON 透传 + 退出码
//
// 契约要点：
//   - help --json 顶层输出 CLIHelpResponse（无 status 包裹，scanner 直接消费）
//   - 其余命令透传 python 的 stdout 单行 JSON（{"status":"ok"|"error",...}）
//   - 退出码：python 退出码透传（业务未命中 ok:false / 错误 = 1；成功 = 0）
//   - venv python 定位（no-user-path）：BROWSER_TEST_PYTHON → SERVICE_AGENT_SERVER_PY
//     → python / python3（PATH），代码零硬编码路径
// =============================================================================

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ERR, type HelpJson } from "./types.ts";

/** Python 核心脚本（相对本文件解析，零硬编码路径） */
const PYTHON_SCRIPT = fileURLToPath(new URL("../python/browser_core.py", import.meta.url));

/** help --json 契约数据（4 命令：open/read/assert/self-test；help 由 runCli 特判） */
export const HELP_JSON: HelpJson = {
  version: "1.0",
  cli: "browser-test",
  description:
    "前端验收 CLI——headless Chrome DOM 确定性验收（打开页面/读 DOM 文本/断言元素），替代肉眼/OCR 猜",
  base_dir: "built-in-cli/browser-test",
  commands: [
    {
      name: "open",
      description: "打开 URL（headless Chrome，networkidle + 可选等待），返回页面标题 → JSON",
      params: {
        type: "object",
        properties: {
          url: { type: "string", description: "要打开的 URL（必填）" },
          wait: { type: "number", description: "goto 完成后额外等待毫秒（SPA 渲染等待，正整数）" },
        },
        required: ["url"],
      },
    },
    {
      name: "read",
      description: "读 DOM 文本快照（无 selector = 整页 body 文本；有 = 匹配元素文本列表 join）→ JSON",
      params: {
        type: "object",
        properties: {
          url: { type: "string", description: "目标 URL（缺省 about:blank）" },
          selector: { type: "string", description: "CSS 选择器（缺省 = 整页 body 文本）" },
        },
        required: [],
      },
    },
    {
      name: "assert",
      description: "DOM 断言：元素存在性（默认）/ 文本子串包含（--expect）→ JSON；未命中退出码 1（可阻断）",
      params: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS 选择器（必填）" },
          expect: { type: "string", description: "期望文本子串（缺省 = 仅存在性断言）" },
          url: { type: "string", description: "目标 URL（缺省 about:blank）" },
        },
        required: ["selector"],
      },
    },
    {
      name: "self-test",
      description: "探活：spawn python + playwright import + 打开 data: URL 断言 #probe → JSON",
      params: { type: "object", properties: {}, required: [] },
    },
  ],
};

/** python spawn 结果 */
export interface SpawnResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}
/** 接收候选 python 列表（依次尝试），返回首个成功启动进程的执行结果 */
export type SpawnPythonFn = (pys: string[], argv: string[]) => Promise<SpawnResult>;
export type ResolvePythonFn = (env: Record<string, string | undefined>) => string[];

/** 依赖注入（测试 mock spawn，不真跑浏览器；env 可注入替代 process.env） */
export interface CliDeps {
  spawnPython: SpawnPythonFn;
  resolvePython: ResolvePythonFn;
  env: Record<string, string | undefined>;
}

export interface RunResult {
  exitCode: number;
  stdout: string;
}

/** 解析后的参数（Node 壳权威校验，规范化后透传 python） */
interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string>;
}

/**
 * 参数解析：第一个 token = 命令；其余支持 `--key value` 与 `--key=value`；
 * `--json`（无值）只做标记忽略（CLI 默认即 JSON 输出）；其余 --flag 必须带值。
 */
function parseArgs(argv: string[]): ParsedArgs {
  const command = argv[0] ?? "";
  const positionals: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        // --json 为无值开关（CLI Harness 双支持）；其余 flag 期待下一 token 为值
        if (key === "json") {
          flags[key] = "";
          continue;
        }
        if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
          flags[key] = argv[i + 1];
          i++;
        } else {
          flags[key] = "";
        }
      }
    } else {
      positionals.push(a);
    }
  }
  return { command, positionals, flags };
}

/** 命令允许的 flag 集（严格校验：未知 flag 报参数错误，防拼错静默改变断言语义） */
const ALLOWED_FLAGS: Record<string, Set<string>> = {
  open: new Set(["wait"]),
  read: new Set(["url", "selector"]),
  assert: new Set(["selector", "expect", "url"]),
  "self-test": new Set([]),
};

/** 校验 + 规范化 python 参数。返回 { args, error? } */
function buildPythonArgs(parsed: ParsedArgs): { args: string[]; error?: { code: string; message: string } } {
  const { command, positionals, flags } = parsed;
  const invalid = (message: string) => ({ args: [], error: { code: ERR.INVALID_PARAMS, message } });
  const allowed = ALLOWED_FLAGS[command];
  if (!allowed) return { args: [], error: { code: ERR.UNKNOWN_COMMAND, message: `未知命令: ${command}（help --json 查看命令清单）` } };

  for (const key of Object.keys(flags)) {
    if (key === "json") continue; // 全局开关
    if (!allowed.has(key)) return invalid(`命令 ${command} 不支持的参数: --${key}`);
  }

  if (command === "open") {
    if (positionals.length !== 1 || !positionals[0]) return invalid("open 需要 1 个位置参数 <url>");
    const url = positionals[0];
    const waitRaw = flags.wait;
    const args = ["open", url];
    if (waitRaw !== undefined) {
      if (!/^\d+$/.test(waitRaw) || Number(waitRaw) <= 0) {
        return invalid(`--wait 需为正整数，收到: ${waitRaw}`);
      }
      args.push("--wait", waitRaw);
    }
    return { args };
  }

  if (command === "read") {
    if (positionals.length > 0) return invalid("read 不接受位置参数（用 --url / --selector）");
    const args = ["read"];
    if (flags.url) args.push("--url", flags.url);
    if (flags.selector) args.push("--selector", flags.selector);
    return { args };
  }

  if (command === "assert") {
    if (positionals.length !== 1 || !positionals[0]) return invalid("assert 需要 1 个位置参数 <selector>");
    if (flags.selector) return invalid("assert 的 selector 用位置参数，不要用 --selector");
    const args = ["assert", positionals[0]];
    if (flags.expect) args.push("--expect", flags.expect);
    if (flags.url) args.push("--url", flags.url);
    return { args };
  }

  // self-test
  if (positionals.length > 0 || Object.keys(flags).some((k) => k !== "json")) {
    return invalid("self-test 不接受参数");
  }
  return { args: ["self-test"] };
}

/** venv python 定位（no-user-path：env 优先 + PATH 回退，零硬编码路径） */
export function resolvePythonDefault(env: Record<string, string | undefined>): string[] {
  const candidates: string[] = [];
  for (const key of ["BROWSER_TEST_PYTHON", "SERVICE_AGENT_SERVER_PY"] as const) {
    const v = env[key];
    if (v && v.trim()) candidates.push(v.trim());
  }
  candidates.push("python", "python3");
  return candidates;
}

/** 单次 spawn（spawn 启动失败 → reject；进程正常退出 → resolve） */
function doSpawn(py: string, args: string[]): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(py, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.on("error", (err) => reject(err));
    child.on("close", (code) => resolve({ stdout, stderr, exitCode: code }));
  });
}

/** 依次尝试候选 python（ENOENT 继续下一候选；进程成功启动即停） */
async function spawnWithFallback(pys: string[], args: string[]): Promise<SpawnResult> {
  let lastErr: unknown = new Error("无可用 python");
  for (const py of pys) {
    try {
      return await doSpawn(py, args);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

const snippet = (s: string, n = 200) => (s.trim() ? s.trim().slice(0, n) : "(空)");

/** CLI 主入口（可测：spawn/resolve/env 可注入，输出收集在返回值） */
export async function runCli(argv: string[], deps: Partial<CliDeps> = {}): Promise<RunResult> {
  const env = deps.env ?? process.env;
  const spawnPython = deps.spawnPython ?? spawnWithFallback;
  const resolvePython = deps.resolvePython ?? resolvePythonDefault;

  const lines: string[] = [];
  const print = (s: string) => lines.push(s);
  const printError = (code: string, message: string) => print(JSON.stringify({ status: "error", code, message }));

  // help --json（特判：不 spawn python，顶层 CLIHelpResponse）
  const raw = argv[0] ?? "";
  if (!raw || raw === "help" || raw === "--help" || raw === "-h") {
    const wantJson = argv.includes("--json");
    if (wantJson) print(JSON.stringify(HELP_JSON));
    else print(JSON.stringify(HELP_JSON, null, 2));
    return { exitCode: 0, stdout: lines.join("\n") };
  }

  const parsed = parseArgs(argv);
  const built = buildPythonArgs(parsed);
  if (built.error) {
    printError(built.error.code, built.error.message);
    return { exitCode: 1, stdout: lines.join("\n") };
  }

  // spawn venv python 执行核心（候选依次尝试：spawn 启动失败换下一候选）
  let result: SpawnResult;
  try {
    result = await spawnPython(resolvePython(env), [PYTHON_SCRIPT, ...built.args]);
  } catch (err) {
    const msg = (err as Error).message;
    printError(
      ERR.SPAWN,
      `无法启动 python 执行 browser 核心（${msg}）——请设置 BROWSER_TEST_PYTHON 指向含 browser-use/playwright 的 python 解释器`,
    );
    return { exitCode: 1, stdout: lines.join("\n") };
  }

  const stdout = result.stdout.trim();
  if (!stdout) {
    printError(ERR.SPAWN, `python 无输出（stderr: ${snippet(result.stderr)}）——请检查 BROWSER_TEST_PYTHON 指向的 python 是否可用`);
    return { exitCode: 1, stdout: lines.join("\n") };
  }

  try {
    JSON.parse(stdout);
  } catch {
    printError(ERR.SPAWN, `python 输出非 JSON: ${snippet(stdout)}（stderr: ${snippet(result.stderr)}）`);
    return { exitCode: 1, stdout: lines.join("\n") };
  }

  // JSON 原样透传 + python 退出码透传（ok:false 业务失败 / error = 1；成功 = 0）
  print(stdout);
  return { exitCode: result.exitCode ?? 1, stdout: lines.join("\n") };
}

/** bin 入口 */
export async function main(argv: string[]): Promise<void> {
  const { exitCode, stdout } = await runCli(argv);
  if (stdout) process.stdout.write(stdout + "\n");
  process.exitCode = exitCode;
}

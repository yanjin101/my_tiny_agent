// =============================================================================
// Git Bash 环境检测
// 参考 kimi-code 的 packages/kaos/src/environment.ts
// 优先级: KIMI_SHELL_PATH → git.exe 路径推导 → git --exec-path → 默认路径
// =============================================================================

import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export interface ShellEnv {
  shellPath: string;
  isWindows: boolean;
}

// 进程级缓存
let _cachedEnv: ShellEnv | null = null;
let _cachedError: string | null = null;

/** 查找 git.exe 在 PATH 中的位置 */
function findGitOnPath(): string | null {
  const pathDirs = (process.env.PATH || "").split(";");
  for (const dir of pathDirs) {
    const candidate = join(dir.trim(), "git.exe");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** 从 git.exe 路径推导 Git 安装根目录，再找 bin/bash.exe */
function deriveBashFromGitExe(gitExe: string): string | null {
  // git.exe 可能在 cmd/git.exe 或 bin/git.exe
  const dir = gitExe.replace(/[/\\][^/\\]+$/, ""); // 去掉 git.exe
  const dirName = dir.replace(/.*[/\\]/, "");       // 最后一段目录名

  // 如果 git.exe 在 cmd/ 下，根目录是上一级
  let root: string;
  if (dirName === "cmd") {
    root = dir.replace(/[/\\]cmd$/, "");
  } else if (dirName === "bin") {
    root = dir.replace(/[/\\]bin$/, "");
  } else {
    root = dir;
  }

  const candidates = [
    join(root, "bin", "bash.exe"),
    join(root, "usr", "bin", "bash.exe"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

/** 执行 git --exec-path，从返回路径推导 bash */
function deriveBashFromExecPath(): string | null {
  try {
    const output = execSync("git --exec-path 2>nul", {
      encoding: "utf-8",
      timeout: 5000,
      windowsHide: true,
    }).trim();
    if (!output) return null;
    // exec-path 通常返回 mingw64/ 或 libexec/git-core/ 等路径
    // 去掉最后一级找到根目录
    const root = output.replace(/[/\\][^/\\]+[/\\][^/\\]+$/, "")
                       .replace(/[/\\][^/\\]+$/, "");
    const candidates = [
      join(root, "bin", "bash.exe"),
      join(root, "usr", "bin", "bash.exe"),
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
  } catch {
    // git 命令不可用或超时
  }
  return null;
}

/** 硬编码的默认安装路径 */
const DEFAULT_PATHS: string[] = [
  "C:\\Program Files\\Git\\bin\\bash.exe",
  "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
  "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
];

/**
 * 智能检测 Git Bash 路径
 * 返回值：bash.exe 的绝对路径，或 null（需在 Windows 上装 Git）
 */
export function findBashPath(): string | null {
  // 1. 环境变量覆盖
  const envOverride = process.env.KIMI_SHELL_PATH;
  if (envOverride && existsSync(envOverride)) return envOverride;

  // 2. 从 PATH 上的 git.exe 推导
  const gitExe = findGitOnPath();
  if (gitExe) {
    const derived = deriveBashFromGitExe(gitExe);
    if (derived) return derived;
  }

  // 3. 从 git --exec-path 推导
  const fromExecPath = deriveBashFromExecPath();
  if (fromExecPath) return fromExecPath;

  // 4. 默认安装路径
  for (const p of DEFAULT_PATHS) {
    if (existsSync(p)) return p;
  }

  return null;
}

/** 获取 shell 环境。失败时抛友好错误 */
export function getShellEnv(): ShellEnv {
  if (_cachedEnv) return _cachedEnv;
  if (_cachedError) throw new Error(_cachedError);

  const isWindows = process.platform === "win32";

  if (!isWindows) {
    // macOS/Linux: 直接用系统 bash
    _cachedEnv = { shellPath: "bash", isWindows: false };
    return _cachedEnv;
  }

  const bashPath = findBashPath();
  if (!bashPath) {
    _cachedError = "未找到 Git Bash。请安装 Git for Windows: https://git-scm.com/download/win";
    throw new Error(_cachedError);
  }

  _cachedEnv = { shellPath: bashPath, isWindows: true };
  return _cachedEnv;
}

/** 重置缓存（用于测试） */
export function resetShellEnvCache(): void {
  _cachedEnv = null;
  _cachedError = null;
}

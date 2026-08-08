// =============================================================================
// 可移植 check: no-user-path — 文档与代码不硬编码用户/机器路径
// 语义：报告/文档/代码里的路径引用用可移植表述（`~` / 项目相对路径 / 环境变量 /
//       平台自适应回退），**禁止写个人机器绝对路径**（`C:\Users\<用户名>\...`、
//       `D:\learn\...`、git bash 盘符形式 `/d/learn/...`、UNC `\\server\share\...`、
//       `/home/<用户名>/...`、`/Users/<用户名>/...`）——换机器/换用户即失效，
//       读者/运行环境无法核实。这是"避免硬编码路径"硬规则的文档侧 + 代码侧程序化
//       （skill 约束 → check 强制）。
// 边界：扫描目标见配置 dirs（.md 文档）+ codeDirs（代码文件，扩展名见 codeExtensions）；
//       URL scheme（https:// 等）不命中；代码测试文件（*.test.* / *.spec.*）跳过
//       （测试 fixture 路径是构造数据，非真实机器依赖，报它只有噪音）；
//       git bash 盘符形式 `/d/learn` 在 URL path 段（前面是 / : 或词字符）时不命中。
// 豁免（配置驱动）：excludeDirs（历史快照区如 archive/audits 不追改）/
//       ignoreFiles（规则自述文档）/ ignorePatterns（系统路径如 C:\Windows）。
// Baseline：存量真实违规（如历史脚本硬编码 D:/learn/mypi）登记
//       `config.baseline["no-user-path/HARDCODED_USER_PATH/<文件相对路径>"]` →
//       该文件命中降级 warning；未登记的新文件违规保持 error。
// =============================================================================

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** Windows 盘符绝对路径：`C:\...` / `D:/...`；负向前瞻排除 `://`（https:// 等 URL scheme）；
 *  负向后顾排除词尾 `X:`（代码正则/字符串转义如 `code:\s`、`direction:\"` 的误报——盘符前必须是词边界） */
const DRIVE_PATH_RE = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/](?![\\/])/;
/** git bash 盘符形式：`/d/learn/...`；负向后顾排除 URL path 段（前面是 / : 或词字符时不命中） */
const GIT_BASH_DRIVE_RE = /(?<![\/\w:])\/([a-zA-Z])\/[^\s"'`,>)\]}]+/;
/** 用户主目录：`\Users\xxx`（Windows 用户目录）/ `/home/xxx`（Linux）/ `/Users/xxx`（macOS） */
const HOME_DIR_RE = /(?:[\\/]Users[\\/]|[\\/]home[\\/])[^\\/\s"'`,>)\]]+/;
/** UNC 网络路径：`\\server\share\...`（至少两级）；排除设备命名空间 `\\.\`（named pipe 如
 *  `\\.\pipe\xxx` 不是网络路径）；代码转义字符串 `\\\\` 后跟 `\` 不命中 */
const UNC_PATH_RE = /[\\]{2}(?!\.)[^\\\s"'`,>)\]}]+[\\][^\\\s"'`,>)\]}]+/;

/** 全部命中正则（按每行取最早命中位置） */
const ALL_PATH_RES = [DRIVE_PATH_RE, GIT_BASH_DRIVE_RE, HOME_DIR_RE, UNC_PATH_RE];

/** 一次命中：全文行号（1 起）+ 命中片段（从命中处到行尾截断，便于人看全路径） */
export interface UserPathHit {
  line: number;
  match: string;
}

/** 检测内容中的硬编码用户路径（纯函数，可单测）；行号基于全文，每行取最早命中 */
export function findUserPathHits(content: string): UserPathHit[] {
  const hits: UserPathHit[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    let bestIdx = -1;
    for (const re of ALL_PATH_RES) {
      const m = re.exec(lines[i]);
      if (m && (bestIdx === -1 || m.index < bestIdx)) bestIdx = m.index;
    }
    if (bestIdx === -1) continue;
    hits.push({ line: i + 1, match: lines[i].slice(bestIdx).trim().slice(0, 80) });
  }
  return hits;
}

/** 递归扫描时永远跳过的目录（依赖/构建产物/VCS——不属源码，扫它们只有噪音） */
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", ".venv", "venv", "__pycache__", "coverage", ".run", ".mypi", ".kimi-code", ".agents", ".mcp", "third_party"]);

/** 收集目标文件（递归），跳过 excludeDirs 与 SKIP_DIRS；extensions 决定收什么文件 */
function collectTargetFiles(
  rootDir: string,
  dirs: string[],
  excludeDirs: string[],
  extensions: string[],
  skipTestFiles: boolean,
): string[] {
  const files: string[] = [];
  const excluded = excludeDirs.map((d) => join(rootDir, d));
  const isExcluded = (dir: string) => excluded.some((e) => dir === e || dir.startsWith(e + sep));
  const isTarget = (name: string) => extensions.some((ext) => name.endsWith(ext));
  const isTestFile = (name: string) => /\.(test|spec)\./.test(name);

  const walk = (dir: string) => {
    if (isExcluded(dir)) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory() && SKIP_DIRS.has(e.name)) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && isTarget(e.name)) {
        if (skipTestFiles && isTestFile(e.name)) continue;
        files.push(full);
      }
    }
  };

  for (const target of dirs) {
    const full = join(rootDir, target);
    if (!existsSync(full)) continue;
    if (statSync(full).isDirectory()) walk(full);
    else if (isTarget(full)) files.push(full); // 文件直收
  }
  return files;
}

/** ignorePatterns 命中的行号集合（行包含任一模式字符串则跳过） */
function ignoredLines(content: string, patterns: string[]): Set<number> {
  const set = new Set<number>();
  if (patterns.length === 0) return set;
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (patterns.some((p) => lines[i].includes(p))) set.add(i + 1);
  }
  return set;
}

/** 检查一个文件，产出诊断（文件级 baseline 降级在此处理） */
function checkFile(
  file: string,
  rootDir: string,
  cfg: CheckConfig["checks"]["noUserPath"],
  baseline: Record<string, string>,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  // 相对路径统一用正斜杠（跨平台：message 与 baseline key 不随分隔符漂移）
  const relPath = relative(rootDir, file).split(sep).join("/") || file;
  const severity: Severity = cfg.severity === "warning" ? "warning" : "error";

  const baselineReason = baseline[`no-user-path/HARDCODED_USER_PATH/${relPath}`];
  const effectiveSeverity: Severity = baselineReason ? "warning" : severity;

  let content: string;
  try {
    content = readFileSync(file, "utf-8");
  } catch {
    return diagnostics;
  }
  const skipLines = ignoredLines(content, cfg.ignorePatterns);

  for (const hit of findUserPathHits(content)) {
    if (skipLines.has(hit.line)) continue;
    diagnostics.push({
      code: "HARDCODED_USER_PATH",
      severity: effectiveSeverity,
      message: `${relPath}:${hit.line}: 硬编码用户/机器路径 "${hit.match}"——换机器/换用户即失效，读者无法核实`
        + (baselineReason ? ` [baseline 已知存量] ${baselineReason}` : ""),
      sourcePath: relPath,
      docRef: "AGENTS.md（避免硬编码路径）",
      hint: baselineReason
        ? "此文件已登记 baseline（存量债，只减不增）——修复后应删除 baseline 条目"
        : `改为可移植表述：用户级目录写 \`~\`（如 \`~/.kimi-code/...\`）、项目内写相对路径（如 \`project_develop_docs/research/\`）、代码里用环境变量 + 平台自适应回退，或改用"结构 + 相对位置"描述`,
    });
  }
  return diagnostics;
}

export const noUserPathChecker: Checker = {
  name: "no-user-path",
  description: "文档与代码不硬编码用户/机器路径（盘符绝对路径、git bash 盘符、UNC、用户主目录）——换机器不失效",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.noUserPath;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";

    if (!cfg.enabled) {
      return { name: "no-user-path", passed: true, diagnostics };
    }

    const ignoreFiles = cfg.ignoreFiles.map((f) => join(rootDir, f));
    const isIgnoredFile = (file: string) =>
      ignoreFiles.some((f) => file === f || file.startsWith(f + sep));

    // 文档目标（.md 递归 + 文件直收）
    const docFiles = collectTargetFiles(rootDir, cfg.dirs, cfg.excludeDirs, [".md"], false);
    // 代码目标（codeDirs，扩展名集合，跳过测试文件）
    const codeFiles = collectTargetFiles(rootDir, cfg.codeDirs, cfg.excludeDirs, cfg.codeExtensions, true);

    for (const file of [...docFiles, ...codeFiles]) {
      if (isIgnoredFile(file)) continue;
      diagnostics.push(...checkFile(file, rootDir, cfg, config.baseline));
    }

    return {
      name: "no-user-path",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

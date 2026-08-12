// =============================================================================
// 可移植 check: no-process-timestamp — 功能性文件禁开发过程性时间戳
// 语义：代码、skill 等功能性文件（产品资产）里出现日期/时间戳（YYYY-MM-DD 等）
//       是"开发过程性信息"（何时写的/何时拍板的）——对读者是噪音，且会过时误导
//       （读代码的人以为时间是事实，实际是开发历史）。日期/时间戳只应出现在
//       过程性文件（devlogs/audits/plans/research 等开发记录）或项目介绍文件
//       （README——其日期是版本/历史说明）。
// 边界：扫描目标见配置 files（.md + 代码文件，扩展名见 extensions）；
//       doc-completeness 互补（它管过程性文件必须有创建日期，本 check 管功能性文件禁日期）；
//       测试文件（*.test.* / *.spec.*）跳过（测试 fixture 时间戳是构造数据，非开发过程信息）。
// 豁免（配置驱动）：ignoreFiles（介绍文件如 README.md）/
//       excludeDirs（历史快照区不追改）/ ignorePatterns（参考源标注、文档头部创建日期声明等）。
// 依据：用户拍板（"代码和 skill 等项目功能性文件不准写开发过程性的开发者隐私信息"）。
// =============================================================================

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative, sep, basename } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 递归扫描时永远跳过的目录（依赖/构建产物/VCS——不属源码，扫它们只有噪音） */
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", ".venv", "venv", "__pycache__", "coverage", ".run", ".mypi", ".kimi-code", ".agents", ".mcp", "third_party"]);

/** 收集目标文件（递归），跳过 excludeDirs 与 SKIP_DIRS；extensions 决定收什么文件 */
function collectTargetFiles(
  rootDir: string,
  targets: string[],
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

  for (const target of targets) {
    const full = join(rootDir, target);
    if (!existsSync(full)) continue;
    if (statSync(full).isDirectory()) walk(full);
    else if (isTarget(full)) files.push(full); // 文件直收
  }
  return files;
}

/** 检查一个文件，产出诊断（每行取最早时间戳命中位置） */
function checkFile(
  file: string,
  rootDir: string,
  cfg: CheckConfig["checks"]["noProcessTimestamp"],
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const relPath = relative(rootDir, file).split(sep).join("/") || file;
  const severity: Severity = cfg.severity === "warning" ? "warning" : "error";
  const dateRe = new RegExp(cfg.datePattern);

  let content: string;
  try {
    content = readFileSync(file, "utf-8");
  } catch {
    return diagnostics;
  }

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const m = dateRe.exec(line);
    if (!m) continue;
    // 行级豁免：含参考源标注/头部创建日期声明等 → 跳过（合理引用）
    if (cfg.ignorePatterns.some((p) => line.includes(p))) continue;
    diagnostics.push({
      code: "DEV_PROCESS_TIMESTAMP",
      severity,
      message: `${relPath}:${i + 1}: 功能性文件出现开发过程性时间戳 "${m[0]}"（开发历史，非产品事实）`,
      sourcePath: relPath,
      docRef: "AGENTS.md（开发流程）——功能性文件不写开发过程性信息",
      hint: `删掉时间戳或移入过程性文件（devlogs/audits/plans/research）；若为参考源标注/文档头部创建日期声明，在 check.config.json 的 ignorePatterns 加豁免模式（该行含豁免模式则跳过）`,
    });
  }
  return diagnostics;
}

export const noProcessTimestampChecker: Checker = {
  name: "no-process-timestamp",
  description: "功能性文件（代码/skill 等）禁开发过程性时间戳（YYYY-MM-DD 等）——日期只应出现在过程性文件或介绍文件（README）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.noProcessTimestamp;

    if (!cfg.enabled) {
      return { name: "no-process-timestamp", passed: true, diagnostics };
    }

    const ignoreFiles = cfg.ignoreFiles.map((f) => join(rootDir, f));
    const isIgnoredFile = (file: string) =>
      ignoreFiles.some((f) => file === f || file.startsWith(f + sep));

    // 测试文件跳过（fixture 时间戳是构造数据），扩展名按配置
    const targetFiles = collectTargetFiles(rootDir, cfg.files, cfg.excludeDirs, cfg.extensions, true);

    for (const file of targetFiles) {
      if (isIgnoredFile(file)) continue;
      // 介绍文件硬豁免：README.md（其日期是版本/历史说明，属于"项目介绍"语义）
      if (basename(file).toLowerCase() === "readme.md") continue;
      // 过程记忆文件硬豁免：devlog.md（模块过程记忆——决策/坑/演进记录，日期是必要信息，
      // 四种 md 定位：agent.md/README.md/devlog.md/SKILL）
      if (basename(file).toLowerCase() === "devlog.md") continue;
      diagnostics.push(...checkFile(file, rootDir, cfg));
    }

    return {
      name: "no-process-timestamp",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

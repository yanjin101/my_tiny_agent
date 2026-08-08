// =============================================================================
// 可移植 check: git-versioned — 项目必须由 git 管理 + 检测工作区变更
// 语义：项目根必须是 git 仓库（变更可追踪、可回退）；有未提交变更时提示提交。
//       git 是文档/代码变更的单一事实源——"本轮改了什么"由 git status 回答，
//       不靠文件系统 mtime 扫描（mtime 会被 touch/cp/checkout 干扰）。
// 边界：只读 git 命令（rev-parse / status），绝不写仓库；git 未安装或非仓库 → error。
// =============================================================================

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 尝试执行 git 命令，失败返回 null（git 不存在 / 非仓库 / 命令错误） */
export function tryGit(args: string[], cwd: string): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** 项目根是否为 git 仓库（.git 存在 或 git rev-parse 成功） */
export function isGitRepo(rootDir: string): boolean {
  if (existsSync(join(rootDir, ".git"))) return true;
  return tryGit(["rev-parse", "--is-inside-work-tree"], rootDir) === "true";
}

/** 工作区未提交变更清单（git status --porcelain 输出行），非仓库返回 null */
export function getUncommittedChanges(rootDir: string): string[] | null {
  const out = tryGit(["status", "--porcelain"], rootDir);
  if (out === null) return null;
  return out.split("\n").filter((line) => line.trim().length > 0);
}

export const gitVersionedChecker: Checker = {
  name: "git-versioned",
  description: "项目必须由 git 管理（变更可追踪/可回退）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.gitVersioned;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";

    if (!cfg.enabled) {
      return { name: "git-versioned", passed: true, diagnostics };
    }

    // 1. 必须是 git 仓库
    if (!isGitRepo(rootDir)) {
      diagnostics.push({
        code: "NOT_GIT_REPO",
        severity,
        message: `项目根不是 git 仓库（无 .git）——代码/文档变更必须由 git 管理：可追踪、可回退、可审计`,
        sourcePath: rootDir,
        docRef: "check.config.json (gitVersioned)",
        hint: `在项目根执行 "git init" 并完成首次提交；确认 .gitignore 排除了运行时数据（如 .mypi/、node_modules/）`,
      });
      return { name: "git-versioned", passed: diagnostics.every((d) => d.severity !== "error"), diagnostics };
    }

    // 2. 工作区变更检测（info：有未提交变更 → 提示提交；git 状态是"本轮改了什么"的单一事实源。
    //    "是否提交"由 agent/人在具体业务过程中决定 → info 级，不累计 warning、不阻断）
    if (cfg.checkUncommitted) {
      const changes = getUncommittedChanges(rootDir);
      if (changes !== null && changes.length > 0) {
        const shown = changes.slice(0, cfg.maxShown).map((line) => `  ${line}`).join("\n");
        const more = changes.length > cfg.maxShown ? `\n  ... 共 ${changes.length} 项变更` : "";
        diagnostics.push({
          code: "UNCOMMITTED_CHANGES",
          severity: "info",
          message: `工作区有 ${changes.length} 项未提交变更：\n${shown}${more}\n——建议提交（git add + git commit），未提交的变更无法追溯、不可回退`,
          sourcePath: rootDir,
          docRef: "check.config.json (gitVersioned)",
          hint: `审查变更后执行 git add/git commit；如变更涉及功能，同步更新文档（spec/design/plan 标记完成、写 postmortem 到 audits/）`,
        });
      }
    }

    return {
      name: "git-versioned",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

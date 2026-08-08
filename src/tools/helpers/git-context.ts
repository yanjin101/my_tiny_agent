// =============================================================================
// Git 仓库上下文收集
// 通过 spawnSync 直接执行 git 命令，不经过 shell，避免跨平台 shell 语法问题
// =============================================================================

import { spawnSync } from "node:child_process";

export interface GitContext {
  inRepo: boolean;
  branch?: string;
  remote?: string;
  dirtyCount?: number;
  recentCommits?: string[];
}

const GIT_TIMEOUT = 5000;

/** 执行 git 命令（spawnSync，不经过 shell） */
function gitCmd(args: string[], cwd?: string): string {
  try {
    const result = spawnSync("git", cwd ? ["-C", cwd, ...args] : args, {
      encoding: "utf-8",
      timeout: GIT_TIMEOUT,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return result.stdout?.trim() ?? "";
  } catch {
    return "";
  }
}

/** 匿名化远程仓库 URL（敏感主机替换为 <redacted>） */
function anonymizeRemote(url: string): string {
  const safeHosts = [
    "github.com", "gitlab.com", "gitee.com",
    "bitbucket.org", "codeberg.org", "git.sr.ht",
  ];
  try {
    const match = url.match(/@([^:/]+)[:/]/);
    if (match) {
      const host = match[1]!;
      if (!safeHosts.includes(host)) {
        return url.replace(host, "redacted-host");
      }
    }
  } catch { /* ignore */ }
  return url;
}

/**
 * 收集工作目录的 Git 上下文
 *
 * 使用 spawnSync 直接调用 git，不经过 shell，避免 2>nul vs 2>/dev/null 等跨平台问题。
 * 通过 git `-C <cwd>` 参数指定工作目录，不修改 process.cwd()。
 */
export function collectGitContext(cwd?: string): GitContext {
  // 检查是否在 git 仓库中
  const inRepoRaw = gitCmd(["rev-parse", "--is-inside-work-tree"], cwd);
  if (!inRepoRaw || inRepoRaw !== "true") {
    return { inRepo: false };
  }

  const context: GitContext = { inRepo: true };

  // 分支名
  const branch = gitCmd(["symbolic-ref", "--short", "HEAD"], cwd);
  if (branch) context.branch = branch;

  // 远程仓库
  const remote = gitCmd(["remote", "get-url", "origin"], cwd);
  if (remote) context.remote = anonymizeRemote(remote);

  // 脏文件数
  const status = gitCmd(["status", "--porcelain"], cwd);
  if (status) {
    const lines = status.split("\n").filter(Boolean);
    context.dirtyCount = Math.min(lines.length, 20);
  }

  // 最近提交
  const log = gitCmd(["log", "-3", "--format=%h %s"], cwd);
  if (log) {
    context.recentCommits = log.split("\n").filter(Boolean);
  }

  return context;
}

/** 将 GitContext 格式化为 XML 块（注入 system prompt） */
export function formatGitContext(ctx: GitContext): string {
  if (!ctx.inRepo) return "";
  const parts: string[] = ["<git-context>"];
  if (ctx.branch) parts.push(`  分支: ${ctx.branch}`);
  if (ctx.remote) parts.push(`  远程: ${ctx.remote}`);
  if (ctx.dirtyCount !== undefined) parts.push(`  未提交变更: ${ctx.dirtyCount} 个文件`);
  if (ctx.recentCommits?.length) {
    parts.push("  最近提交:");
    for (const c of ctx.recentCommits) parts.push(`    ${c}`);
  }
  parts.push("</git-context>");
  return parts.join("\n");
}

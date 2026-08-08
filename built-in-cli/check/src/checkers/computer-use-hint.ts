// =============================================================================
// 可移植 check: computer-use-hint — computer_use 通用检测提示（概率性）
// 语义：文档含"渲染内容"（mermaid 代码块等，语法未做确定性校验）时，输出
//       info 级提示——建议 agent 可用 computer_use（UIA 文本通道）打开编辑器
//       预览验证渲染结果。概率性检测：检测出来最好，检测不出来无妨，agent
//       可忽略（info 级不阻断、不累计 warning）。
//       - 零依赖：检测用正则（```mermaid 围栏），不引入 mermaid parser
//         （用户决策：不引依赖 / 不只 mermaid / computer_use 更通用 / 复用 VS Code 渲染）
//       - 通用性：检测目标是"渲染内容"而非特定语法；当前认 mermaid 围栏
//         （mindmap/sequenceDiagram/flowchart 等都在 ```mermaid 下，天然覆盖）
//       - check 不直接调 MCP：只输出 hint（含 mcp_call 调用示例），agent 决定是否执行
//       - 时间窗口（只提示新鲜信息）：文件 mtime 在 freshWindowHours 内（刚改的）才
//         提示；超出窗口（过时的图）静默——流程图给人看，人很少回看过时信息，要确保的
//         是"刚刚生成"的图是好的。已知坑（见 git-versioned 注释）：mtime 会被
//         touch/cp/checkout 干扰 → 历史文件可能被误判为新鲜（误报）。对 info 级概率性
//         提示可接受（agent 自己判断，误报可忽略）。
// =============================================================================

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** mermaid 代码块：```mermaid\n...```（多行，`\s*` 容忍围栏后空白） */
const MERMAID_BLOCK_RE = /```mermaid[ \t]*\r?\n[\s\S]*?```/g;

/**
 * 文件是否"新鲜"（mtime 在窗口内，check 自身无状态——文件系统自带状态）。
 * 窗口外（过时信息）→ false（静默）；stat 失败 → true（保守提示，防止漏掉新鲜信息）。
 * 已知坑：mtime 会被 touch/cp/checkout 刷新 → 历史文件误判为新鲜（info 级可接受的误报）。
 */
export function isFreshFile(file: string, windowHours: number): boolean {
  try {
    const mtimeMs = statSync(file).mtimeMs;
    return Date.now() - mtimeMs <= windowHours * 3600_000;
  } catch {
    return true; // stat 失败：保守视为新鲜
  }
}

/** 统计文档中的渲染内容块数（零依赖正则，不解析语法） */
export function countRenderableContent(content: string): number {
  const re = new RegExp(MERMAID_BLOCK_RE.source, "g");
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) count++;
  return count;
}

/** 展开 glob（支持单层 *）：非 glob 原样返回；glob 目录不存在返回空 */
export function expandGlob(rootDir: string, pattern: string): string[] {
  const star = pattern.indexOf("*");
  if (star === -1) return [pattern];
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  const dir = join(rootDir, prefix);
  let entries: ReturnType<typeof readdirSync>;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => prefix + e.name + suffix);
}

/** 递归收集目录下所有 .md */
function collectMd(dir: string, out: string[]): void {
  let entries: ReturnType<typeof readdirSync>;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) collectMd(full, out);
    else if (e.isFile() && e.name.endsWith(".md")) out.push(full);
  }
}

/** 展开扫描目标：glob 单层展开 / 目录递归 .md / 文件直收 */
export function expandTargets(rootDir: string, patterns: string[]): string[] {
  const files: string[] = [];
  for (const p of patterns) {
    if (p.includes("*")) {
      for (const f of expandGlob(rootDir, p)) {
        const full = join(rootDir, f);
        try {
          if (readdirSync(full, { withFileTypes: true })) collectMd(full, files);
        } catch {
          files.push(full); // 非目录：视为文件
        }
      }
    } else {
      const full = join(rootDir, p);
      try {
        if (readdirSync(full, { withFileTypes: true })) collectMd(full, files);
      } catch {
        files.push(full);
      }
    }
  }
  return files;
}

export const computerUseHintChecker: Checker = {
  name: "computer-use-hint",
  description: "文档含渲染内容（mermaid 图等）时提示可用 computer_use 验证（info 概率性提示，默认关闭，仅近 freshWindowHours 内改动）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.computerUseHint;
    if (!cfg?.enabled) {
      return { name: "computer-use-hint", passed: true, diagnostics: [] };
    }

    const files = expandTargets(rootDir, cfg.files ?? []);
    for (const file of files) {
      let content: string;
      try {
        content = readFileSync(file, "utf-8");
      } catch {
        continue;
      }
      const count = countRenderableContent(content);
      if (count === 0) continue;
      // 时间窗口：仅新鲜（窗口内改动）的文件才提示；过时信息静默
      if (!isFreshFile(file, cfg.freshWindowHours ?? 24)) continue;

      const relPath = file.replace(rootDir + "/", "").replace(/\\/g, "/");
      const windowHours = cfg.freshWindowHours ?? 24;
      diagnostics.push({
        code: "COMPUTER_USE_HINT",
        severity: "info",
        message: `文档含 ${count} 处渲染内容（mermaid 图，近 ${windowHours}h 内改动），未做确定性校验`,
        sourcePath: file,
        docRef: "check.config.json (computerUseHint)",
        hint:
          "可用 computer_use 验证（概率性检测，可忽略）：mermaid-scan check --file <此文件> " +
          "（单一命令完成 打开+预览+像素级感知+搜报错；指南见 built-in-cli/check/experimental/computer-use/SKILL.md）。无需验证可直接忽略",
      });
    }

    return { name: "computer-use-hint", passed: true, diagnostics };
  },
};

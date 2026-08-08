// =============================================================================
// 可移植 check: term-consistency — 术语用词一致性（受控词表翻译）
// 语义：术语表（如 project_develop_docs/specs/project/terminology.md）是文档用词的单一事实源
//   （受控词表）。本检查器把术语表"翻译"为扫描规则：命中禁用词（altLabel）
//   → 提示改用规范用词（prefLabel）——领域知识在术语表，check 只是消费/翻译层。
//   - 术语表格式：markdown 表格，列名固定（概念/规范用词/禁用词/作用域/语义）
//   - 禁用词按独立单词匹配（\b 包裹），不会误伤 turn_start 等复合词
//   - 术语表自身豁免（ignoreFiles）——其禁用词列本身就是词，扫自己必然命中
// baseline：term-consistency/TERM_VIOLATION/<概念>/<文件相对路径>，命中降级 warning。
// =============================================================================

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 术语条目（从术语表表格解析） */
export interface TermEntry {
  /** 概念名（不扫描，作 baseline key 与 message 用） */
  concept: string;
  /** 规范用词（prefLabel） */
  preferred: string;
  /** 禁用词列表（altLabel） */
  banned: string[];
  /** 提示词列表（hint words）：命中出 warning 提示（不阻断），提醒检查短语级语义错位 */
  hint: string[];
  /** 豁免上下文正则（合法使用禁用词的语境；命中处窗口匹配则跳过） */
  exempt: string;
  /** 作用域（"*" = 全部；其余按简单 glob 匹配相对路径） */
  scope: string[];
  /** 语义（中英对照，不扫描，附进 message 帮助理解） */
  semantics: string;
}

/** markdown 表格分隔行（|---|---|） */
const TABLE_SEP_RE = /^\s*\|?[\s:|-]+\|?\s*$/;

/** 解析术语表 markdown 表格 → TermEntry[]（纯函数，可单测） */
export function parseTerminology(content: string): TermEntry[] {
  const lines = content.split("\n");
  const entries: TermEntry[] = [];
  let header: string[] | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith("|")) {
      if (header) header = null; // 表格结束
      continue;
    }
    if (TABLE_SEP_RE.test(line)) continue; // 分隔行

    // 拆单元格：去首尾 |，\| 还原为 |
    const cells = line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, "|"));

    // 表头行：识别列位置
    if (cells.includes("概念") && cells.includes("规范用词")) {
      header = cells;
      continue;
    }
    if (!header) continue;

    const idx = (name: string) => header.indexOf(name);
    const get = (name: string): string => {
      const i = idx(name);
      return i >= 0 && cells[i] !== undefined ? cells[i] : "";
    };

    const concept = get("概念");
    const bannedRaw = get("禁用词");
    if (!concept || !bannedRaw) continue;

    // 剥离 markdown 反引号（单元格里 `turn` → turn），语义列保留原样供阅读
    const clean = (s: string) => s.replace(/`/g, "").trim();

    entries.push({
      concept: clean(concept),
      preferred: clean(get("规范用词")),
      banned: bannedRaw.split("|").map((w) => clean(w)).filter(Boolean),
      hint: get("提示词").split("|").map((w) => clean(w)).filter(Boolean),
      exempt: clean(get("豁免上下文")),
      scope: get("作用域").split(",").map((s) => clean(s)).filter(Boolean),
      semantics: get("语义"),
    });
  }
  return entries;
}

/** 禁用词 → 正则：独立单词匹配（\b 包裹 + 转义正则特殊字符）
 * 中文禁用词（含 CJK 字符）不能用 \b——JS \b 是 ASCII 单词边界，中文不是 \w，
 * \b中文词\b 永不匹配。中文词直接字面匹配（出现即违规）：中文词本身就是
 * 最小语义单元，词间无空格分隔，"记忆召回"出现即应命中；防子串误伤是
 * 次要需求（如需禁"记忆"防"记忆召回"，禁用词写完整词即可）。
 */
export function bannedToRegex(word: string): RegExp {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hasCjk = /[\u4e00-\u9fa5]/.test(word);
  if (hasCjk) {
    return new RegExp(escaped, "g");
  }
  return new RegExp(`\\b${escaped}\\b`, "g");
}

/** 简单 glob → 正则：* 匹配单段、** 匹配跨段（相对路径匹配） */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  let i = 0;
  while (i < glob.length) {
    if (glob.startsWith("**", i)) {
      re += ".*";
      i += 2;
    } else if (glob[i] === "*") {
      re += "[^/]*";
      i += 1;
    } else {
      re += glob[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      i += 1;
    }
  }
  return new RegExp(`^${re}$`);
}

/** 作用域匹配：* 或空 = 全部；否则任一 glob 命中相对路径 */
export function scopeMatches(scope: string[], relPath: string): boolean {
  if (scope.length === 0 || scope.includes("*")) return true;
  return scope.some((s) => globToRegExp(s).test(relPath));
}

/** 展开扫描目标：目录递归收集 .md/.jsonl，文件直接收（返回绝对路径） */
export function expandTargets(rootDir: string, targets: string[]): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && (e.name.endsWith(".md") || e.name.endsWith(".jsonl"))) files.push(full);
    }
  };
  for (const t of targets) {
    const full = join(rootDir, t);
    try {
      if (readdirSync(full, { withFileTypes: true })) walk(full);
    } catch {
      // 非目录：视为文件
      files.push(full);
    }
  }
  return files;
}

/** 左侧语境豁免距离（豁免正则匹配与命中词的最大间距） */
const EXEMPT_LEFT = 30;

/**
 * 统计禁用词未豁免的命中数。
 * 豁免判定（逐豁免正则匹配检查）：
 *   - 重叠：豁免匹配与命中词有字符重叠（如 `turn.prompt` 命中 `turn`，形态豁免）
 *   - 左侧语境：豁免匹配完全在命中词左侧且间距 ≤ EXEMPT_LEFT（如 `kimi code 的 turn`）
 * 右侧的词不算豁免（如 `turn 与 turn_start`——turn_start 在命中词右侧，仍需改写/加注）。
 * 豁免正则为 null 或无效时不做豁免（全部命中计入）。
 */
export function countBannedMatches(content: string, bannedRe: RegExp, exemptRaw: string): number {
  let exemptRe: RegExp | null = null;
  if (exemptRaw) {
    try {
      exemptRe = new RegExp(exemptRaw, "g");
    } catch {
      exemptRe = null; // 豁免正则无效 → 不豁免
    }
  }
  bannedRe.lastIndex = 0;
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = bannedRe.exec(content)) !== null) {
    const mStart = m.index;
    const mEnd = mStart + m[0].length;
    const prev = mStart > 0 ? content[mStart - 1] : "";
    const next = mEnd < content.length ? content[mEnd] : "";

    // 内置豁免 1：引号/反引号包裹的元引用或代码引用（`turn` / "turn" / “turn”）
    const quoted =
      (prev === "`" && next === "`") ||
      (prev === '"' && next === '"') ||
      (prev === "\u201c" && next === "\u201d") || // “ ”
      (prev === "\u2018" && next === "\u2019"); // ‘ ’
    // 内置豁免 2：代码路径段 / 行号引用（agent/turn/index.ts、turn/index.ts:678）
    const pathRef = prev === "/" || next === "/" || prev === ":" || next === ":";
    if (quoted || pathRef) continue;

    if (exemptRe) {
      exemptRe.lastIndex = 0;
      let em: RegExpExecArray | null;
      let exempted = false;
      while ((em = exemptRe.exec(content)) !== null) {
        const emStart = em.index;
        const emEnd = emStart + em[0].length;
        const overlap = emStart < mEnd && emEnd > mStart;
        const leftContext = emEnd <= mStart && mStart - emEnd <= EXEMPT_LEFT;
        if (overlap || leftContext) {
          exempted = true;
          break;
        }
      }
      if (exempted) continue; // 合法语境，跳过
    }
    count++;
  }
  return count;
}

export const termConsistencyChecker: Checker = {
  name: "term-consistency",
  description: "术语用词一致性（受控词表翻译）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.termConsistency;

    // 1. 读术语表（受控词表单一事实源）
    let termContent: string;
    try {
      termContent = readFileSync(join(rootDir, cfg.terminologyFile), "utf-8");
    } catch {
      return {
        name: "term-consistency",
        passed: false,
        diagnostics: [{
          code: "TERM_FILE_MISSING",
          severity: "error",
          message: `术语表不存在: ${cfg.terminologyFile}`,
          docRef: cfg.terminologyFile,
        }],
      };
    }
    const entries = parseTerminology(termContent);

    // 2. 展开扫描目标 + 豁免（豁免路径统一正斜杠，与配置一致）
    const files = expandTargets(rootDir, cfg.scanTargets)
      .filter((f) => !cfg.ignoreFiles.includes(relative(rootDir, f).replace(/\\/g, "/")));

    // 3. 逐文件逐禁用词扫描
    for (const file of files) {
      // 统一正斜杠：Windows relative() 返回反斜杠，baseline key / 作用域匹配需跨平台稳定
      const relPath = relative(rootDir, file).replace(/\\/g, "/");
      let content: string;
      try {
        content = readFileSync(file, "utf-8");
      } catch {
        continue;
      }
      for (const entry of entries) {
        for (const banned of entry.banned) {
          const count = countBannedMatches(content, bannedToRegex(banned), entry.exempt);
          if (count === 0) continue;
          if (!scopeMatches(entry.scope, relPath)) continue;

          const baselineKey = `term-consistency/TERM_VIOLATION/${entry.concept}/${relPath}`;
          const baselineReason = config.baseline[baselineKey];
          diagnostics.push({
            code: "TERM_VIOLATION",
            severity: baselineReason ? "warning" : cfg.severity,
            message: `禁用词 "${banned}" 出现 ${count} 次，规范用词为 "${entry.preferred}"（概念：${entry.concept}）${entry.semantics ? `—— ${entry.semantics}` : ""}${baselineReason ? ` [baseline 已知存量] ${baselineReason}` : ""}`,
            sourcePath: file,
            docRef: cfg.terminologyFile,
          });
        }
        // 提示词（hint words）：命中出 warning（不阻断），提醒检查短语级语义错位——
        // 禁用词只能抓单词级，短语级错位（如"壳 = agent runtime"）靠此提示驱动人工/agent 复核
        for (const hint of entry.hint) {
          const count = countBannedMatches(content, bannedToRegex(hint), entry.exempt);
          if (count === 0) continue;
          if (!scopeMatches(entry.scope, relPath)) continue;
          diagnostics.push({
            code: "TERM_HINT",
            severity: "warning",
            message: `提示词 "${hint}" 出现 ${count} 次（概念：${entry.concept}）——请检查附近是否出现短语级语义错位（禁用词只抓单词级，短语级靠此提示人工复核；如 computer-use 文档中"壳 = agent runtime"应为"壳 = OpenHands"、"引擎状态机"应为"壳状态机"）`,
            sourcePath: file,
            docRef: cfg.terminologyFile,
          });
        }
      }
    }

    return {
      name: "term-consistency",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

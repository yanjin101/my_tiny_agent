// =============================================================================
// 可移植 check: doc-reference-freshness — 文档引用的路径/命令/诊断码必须真实存在
// 参考 eve guard-invariants Rule 31（文档引用新鲜度检测器）
// 语义：文档是给 agent 的导航，引用已删除的路径/命令/诊断码会让 agent 走错路
//   - 命令引用：`npm run X` → package.json scripts 必须存在
//   - 路径引用：以 rootPrefixes 开头 → 文件系统必须存在
//   - 诊断码引用：含下划线全大写标识符（TREE_PATH_MISSING）→ 必须存在于 checker 源码
//   - URL / 标识符 / ignorePatterns → 跳过（控误报）
// =============================================================================

import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 反引号引用提取（单行内，不含换行） */
const BACKTICK_RE = /`([^`\n]+)`/g;
/** 命令引用：npm run <script> */
const NPM_RUN_RE = /^npm\s+run\s+([\w.:-]+)$/;
/** 诊断码提取：源码中的 code: "XXX" 字符串 */
const CODE_DEF_RE = /code:\s*"([A-Z][A-Z0-9_]+)"/g;
/** 文档中的诊断码引用：含下划线的全大写标识符（天然排除 CI/JSON 等纯大写缩写） */
const CODE_REF_RE = /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g;

/**
 * 从文档内容中提取反引号引用的引用文本（纯函数，可单测）。
 * 返回去重后的列表（保持出现顺序）。
 */
export function extractReferences(content: string): string[] {
  const refs: string[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = BACKTICK_RE.exec(content)) !== null) {
    const ref = m[1].trim();
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    refs.push(ref);
  }
  return refs;
}

/** 递归收集目录下全部 .ts 文件（纯函数依赖 fs，可单测） */
export function collectTsFiles(dir: string): string[] {
  const files: string[] = [];
  let entries: ReturnType<typeof readdirSync>;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(full);
    }
  }
  return files;
}

/** 从源码目录提取全部合法诊断码（code: "XXX"），目录不存在则空集（纯函数，可单测） */
export function collectDiagnosticCodes(rootDir: string, sourceDirs: string[]): Set<string> {
  const codes = new Set<string>();
  for (const dir of sourceDirs) {
    for (const file of collectTsFiles(join(rootDir, dir))) {
      let content: string;
      try {
        content = readFileSync(file, "utf-8");
      } catch {
        continue;
      }
      let m: RegExpExecArray | null;
      while ((m = CODE_DEF_RE.exec(content)) !== null) {
        codes.add(m[1]);
      }
    }
  }
  return codes;
}

export const docReferenceFreshnessChecker: Checker = {
  name: "doc-reference-freshness",
  description: "文档引用的路径/命令/诊断码必须真实存在",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.docReferenceFreshness;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";
    const ignore = cfg.ignorePatterns ?? [];

    // package.json scripts（缓存，缺文件则空）
    let scripts: Record<string, string> = {};
    try {
      const pkg = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf-8")) as { scripts?: Record<string, string> };
      scripts = pkg.scripts ?? {};
    } catch {
      /* 无 package.json：命令引用全部无法验证，跳过命令检查 */
    }

    // 诊断码集合（codeRefs 启用时提取一次）
    const validCodes = cfg.codeRefs?.enabled
      ? collectDiagnosticCodes(rootDir, cfg.codeRefs.sources)
      : new Set<string>();

    for (const file of cfg.files) {
      const filePath = join(rootDir, file);
      let content: string;
      try {
        content = readFileSync(filePath, "utf-8");
      } catch {
        diagnostics.push({
          code: "DOC_REF_FILE_MISSING",
          severity,
          message: `文档不存在: ${file}`,
          sourcePath: filePath,
          docRef: "AGENTS.md 书写原则 5",
        });
        continue;
      }

      for (const ref of extractReferences(content)) {
        if (ignore.some((p) => ref.includes(p))) continue;

        // 命令引用：npm run X
        const cmd = NPM_RUN_RE.exec(ref);
        if (cmd) {
          if (!(cmd[1] in scripts)) {
            diagnostics.push({
              code: "DOC_REF_COMMAND_MISSING",
              severity,
              message: `文档引用的命令不存在: ${ref}（${file}，package.json scripts 无 "${cmd[1]}"）`,
              sourcePath: filePath,
              docRef: "AGENTS.md 书写原则 5",
            });
          }
          continue;
        }

        // 路径引用：无空格 + 以 rootPrefixes 前缀开头（去 ./ 前缀后比对）
        if (!/\s/.test(ref)) {
          const clean = ref.replace(/^\.\//, "");
          if (/[*?]/.test(clean)) continue; // 通配符引用（如 src/tools/*.ts）非真实路径
          if (cfg.rootPrefixes.some((p) => clean === p || clean.startsWith(p + "/"))) {
            if (!existsSync(join(rootDir, clean))) {
              diagnostics.push({
                code: "DOC_REF_PATH_MISSING",
                severity,
                message: `文档引用的路径不存在: ${ref}（${file}）`,
                sourcePath: filePath,
                docRef: "AGENTS.md 书写原则 5",
              });
            }
          }
        }
        // 其余（URL / 标识符 / 不含已知前缀）→ 跳过
      }

      // 诊断码引用：含下划线全大写标识符必须存在于 checker 源码
      if (cfg.codeRefs?.enabled && validCodes.size > 0) {
        let m: RegExpExecArray | null;
        CODE_REF_RE.lastIndex = 0;
        while ((m = CODE_REF_RE.exec(content)) !== null) {
          const code = m[0];
          if (ignore.some((p) => code.includes(p))) continue;
          if (!validCodes.has(code)) {
            diagnostics.push({
              code: "CODE_REF_MISSING",
              severity,
              message: `文档引用的诊断码不存在: ${code}（${file}，checker 源码无此 code）`,
              sourcePath: filePath,
              docRef: "AGENTS.md 书写原则 5",
            });
          }
        }
      }
    }

    return {
      name: "doc-reference-freshness",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

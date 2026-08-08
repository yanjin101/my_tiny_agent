// =============================================================================
// 可移植 check: link-anchor — markdown 链接锚点有效性
// 语义：文档质量检查清单项"所有锚点（#xxx）在目标文档中有对应标题"。
//   - [x](#anchor)          → 当前文档标题必须有 anchor
//   - [x](path#anchor)      → 目标文档存在且标题必须有 anchor
// 锚点 slug 化遵循 GitHub 规则：小写、去标点（保留中文）、空格转 -。
// severity 默认 warning（质量检查，不阻断）。
// =============================================================================

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** markdown 链接：[text](target) */
const LINK_RE = /\[[^\]]*\]\(([^)]+)\)/g;
/** 标题行：## My Section */
const HEADING_RE = /^#{1,6}\s+(.+)$/;

/** GitHub 风格 slug：小写、去标点（保留中文与连字符）、空格转 - */
export function slugify(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fa5\s-]/g, "") // 去标点（保留中文、字母数字、空格、-）
    .replace(/\s+/g, "-");
}

/** 提取文档全部标题 slug 集合（纯函数，可单测） */
export function collectHeadingSlugs(content: string): Set<string> {
  const slugs = new Set<string>();
  for (const line of content.split("\n")) {
    const m = HEADING_RE.exec(line.trim());
    if (m) slugs.add(slugify(m[1]));
  }
  return slugs;
}

export const linkAnchorChecker: Checker = {
  name: "link-anchor",
  description: "markdown 链接 #锚点 在目标文档有对应标题",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.linkAnchor;
    const severity: Severity = cfg.severity === "error" ? "error" : "warning";

    // 收集扫描目录下全部 .md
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
        else if (e.isFile() && e.name.endsWith(".md")) files.push(full);
      }
    };
    for (const d of cfg.dirs) walk(join(rootDir, d));

    for (const file of files) {
      let content: string;
      try {
        content = readFileSync(file, "utf-8");
      } catch {
        continue;
      }
      const selfSlugs = collectHeadingSlugs(content);

      LINK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = LINK_RE.exec(content)) !== null) {
        const target = m[1].trim();
        if (target.startsWith("http")) continue; // URL 链接不查
        const hashIdx = target.indexOf("#");
        if (hashIdx === -1) continue; // 无锚点（路径存在性由 doc-reference-freshness 扩展管）
        const pathPart = target.slice(0, hashIdx).trim();
        const anchorRaw = target.slice(hashIdx + 1).trim();
        let anchor: string;
        try {
          anchor = decodeURIComponent(anchorRaw);
        } catch {
          anchor = anchorRaw;
        }

        // 目标文档（空 = 当前文档）
        let targetSlugs = selfSlugs;
        if (pathPart) {
          const targetPath = join(dirname(file), pathPart);
          if (!existsSync(targetPath)) {
            diagnostics.push({
              code: "LINK_TARGET_MISSING",
              severity,
              message: `链接目标文档不存在: ${pathPart}（锚点 ${anchorRaw}）`,
              sourcePath: file,
              docRef: "维护流程/文档质量检查.md（链接有效性）",
            });
            continue;
          }
          try {
            targetSlugs = collectHeadingSlugs(readFileSync(targetPath, "utf-8"));
          } catch {
            continue;
          }
        }

        if (!targetSlugs.has(slugify(anchor))) {
          diagnostics.push({
            code: "LINK_ANCHOR_MISSING",
            severity,
            message: `锚点无对应标题: ${anchorRaw}${pathPart ? `（${pathPart}）` : ""}`,
            sourcePath: file,
            docRef: "维护流程/文档质量检查.md（链接有效性）",
          });
        }
      }
    }

    return {
      name: "link-anchor",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

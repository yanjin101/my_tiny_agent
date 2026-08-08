// =============================================================================
// 可移植 check: rules — 配置式规则引擎
// 借鉴 eve konsistent 模式："通用规则类型（引擎内置） + 规则实例（配置声明）"
// 业务逻辑全部进配置（checks.rules.items），引擎只提供通用规则实现
// 规则类型：
//   - dir-readme    : 指定目录必须有 README.md 入口（R1）
//   - file-naming   : 指定目录下文件命名匹配正则（R2）
//   - no-todo       : 文档无 TODO/FIXME 残留（R6，可排除目录）
//   - doc-header    : 文档头部（创建日期+场景），复用 doc-completeness 逻辑（R4）
//   - skill-name    : skill 目录 SKILL.md 的 frontmatter name 合规（小写字母/数字/连字符）且匹配文件夹名（对齐 kimi code 规范，2026-08-05）
//   - module-three-files : 模块目录三件套定位（README=外部认知 / agent.md=自我认知 / SKILL=方法论，2026-08-07）——SKILL 可为 SKILL.md 或 skills 目录
// =============================================================================

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";
import { checkDocHeader } from "./doc-completeness.ts";

/** 规则实例（配置声明） */
export interface RuleInstance {
  type: "dir-readme" | "file-naming" | "no-todo" | "doc-header" | "skill-name" | "module-three-files";
  /** dir-readme / file-naming / doc-header / skill-name / module-three-files：目标目录（相对 rootDir） */
  dirs?: string[];
  /** file-naming：文件名匹配正则 */
  pattern?: string;
  /** no-todo / file-naming：排除的子目录名 */
  excludeDirs?: string[];
  /** file-naming：排除的文件名（默认始终排除 README.md） */
  excludeFiles?: string[];
  /** no-todo：行级忽略（行匹配任一正则即跳过——用于规则定义文档描述自身检查词） */
  ignorePatterns?: string[];
  /** doc-header：是否要求场景（默认 true） */
  requireScene?: boolean;
  /** skill-name：name 必须匹配的正则（默认 kimi 规范 ^[a-z0-9-]+$） */
  namePattern?: string;
}

/** 递归收集目录下 .md 文件（跳过 excludeDirs） */
function collectMdFiles(dir: string, excludeDirs: Set<string>, out: { rel: string; full: string }[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (excludeDirs.has(entry.name)) continue;
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectMdFiles(full, excludeDirs, out);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      out.push({ rel: full, full });
    }
  }
}

// ---- 规则类型实现 ----

function checkDirReadme(rootDir: string, rule: RuleInstance, diagnostics: Diagnostic[]): void {
  for (const dir of rule.dirs ?? []) {
    const dirPath = join(rootDir, dir);
    if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) {
      diagnostics.push({
        code: "RULE_DIR_NOT_FOUND",
        severity: "warning",
        message: `dir-readme 规则配置的目录不存在: ${dir}`,
        sourcePath: dirPath,
        docRef: "check.config.json (rules)",
      });
      continue;
    }
    if (!existsSync(join(dirPath, "README.md"))) {
      diagnostics.push({
        code: "RULE_DIR_README_MISSING",
        severity: "error",
        message: `目录缺少 README.md 入口: ${dir}`,
        sourcePath: dirPath,
        docRef: "模块开发规范 7.2",
      });
    }
  }
}

function checkFileNaming(rootDir: string, rule: RuleInstance, diagnostics: Diagnostic[]): void {
  if (!rule.pattern) return;
  let re: RegExp;
  try {
    re = new RegExp(rule.pattern);
  } catch {
    diagnostics.push({
      code: "RULE_PATTERN_INVALID",
      severity: "error",
      message: `file-naming 规则的正则无效: ${rule.pattern}`,
      docRef: "check.config.json (rules)",
    });
    return;
  }
  const excludeFiles = new Set(["README.md", ...(rule.excludeFiles ?? [])]);
  const excludeDirs = new Set(rule.excludeDirs ?? []);
  for (const dir of rule.dirs ?? []) {
    const files: { rel: string; full: string }[] = [];
    collectMdFiles(join(rootDir, dir), excludeDirs, files);
    for (const f of files) {
      const name = f.full.split(/[\\/]/).pop() ?? "";
      if (excludeFiles.has(name)) continue;
      if (!re.test(name)) {
        diagnostics.push({
          code: "RULE_FILE_NAMING_VIOLATION",
          severity: "error",
          message: `文件命名不符合规则 ${rule.pattern}: ${name}（${dir}）`,
          sourcePath: f.full,
          docRef: "check.config.json (rules)",
        });
      }
      re.lastIndex = 0;
    }
  }
}

function checkNoTodo(rootDir: string, docsDir: string, rule: RuleInstance, diagnostics: Diagnostic[]): void {
  const TODO_RE = /\b(TODO|FIXME)\b/g;
  const excludeDirs = new Set(rule.excludeDirs ?? []);
  const excludeFiles = new Set(rule.excludeFiles ?? []);
  // 扫描范围：dirs 优先（缺省 = 配置的文档目录）
  const scanDirs = rule.dirs && rule.dirs.length > 0 ? rule.dirs : [docsDir];
  const files: { rel: string; full: string }[] = [];
  for (const dir of scanDirs) {
    collectMdFiles(join(rootDir, dir), excludeDirs, files);
  }
  for (const f of files) {
    const name = f.full.split(/[\\/]/).pop() ?? "";
    if (excludeFiles.has(name)) continue;
    if (f.full.includes("/node_modules/")) continue;
    let content: string;
    try {
      content = readFileSync(f.full, "utf-8");
    } catch {
      continue;
    }
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      TODO_RE.lastIndex = 0;
      if (TODO_RE.test(lines[i])) {
        // 行级忽略：描述规则自身的 TODO 字样（如"文档无 TODO/FIXME 残留"）
        const ignore = rule.ignorePatterns ?? [];
        if (ignore.some((p) => lines[i].includes(p))) continue;
        diagnostics.push({
          code: "RULE_TODO_RESIDUE",
          severity: "warning",
          message: `文档含 TODO/FIXME 残留: ${f.rel}（第 ${i + 1} 行）`,
          sourcePath: f.full,
          docRef: "维护流程/文档质量检查.md",
        });
      }
    }
  }
}

function checkDocHeaderRule(rootDir: string, rule: RuleInstance, diagnostics: Diagnostic[]): void {
  const requireScene = rule.requireScene ?? true;
  const excludeDirs = new Set(rule.excludeDirs ?? []);
  for (const dir of rule.dirs ?? []) {
    const files: { rel: string; full: string }[] = [];
    collectMdFiles(join(rootDir, dir), excludeDirs, files);
    for (const f of files) {
      const rel = f.full.replace(rootDir, "").replace(/^[\\/]+/, "").replace(/\\/g, "/");
      const name = f.full.split(/[\\/]/).pop() ?? "";
      checkDocHeader(name, rel, f.full, requireScene, diagnostics);
    }
  }
}

/** skill frontmatter name 提取：`---\nname: xxx\n` */
function extractSkillName(content: string): string | null {
  const m = content.match(/^---\r?\nname:\s*([^\s]+)/);
  return m ? m[1] : null;
}

function checkSkillName(rootDir: string, rule: RuleInstance, diagnostics: Diagnostic[]): void {
  const nameRe = new RegExp(rule.namePattern ?? "^[a-z0-9-]+$");
  const excludeDirs = new Set(rule.excludeDirs ?? []);
  for (const dir of rule.dirs ?? []) {
    const dirPath = join(rootDir, dir);
    if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) {
      diagnostics.push({
        code: "RULE_DIR_NOT_FOUND",
        severity: "warning",
        message: `skill-name 规则配置的目录不存在: ${dir}`,
        sourcePath: dirPath,
        docRef: "check.config.json (rules)",
      });
      continue;
    }
    // 收集所有 SKILL.md（不递归排除：子目录 skill 也要查）
    const files: { rel: string; full: string }[] = [];
    collectMdFiles(dirPath, excludeDirs, files);
    for (const f of files) {
      const name = f.full.split(/[\\/]/).pop() ?? "";
      if (name !== "SKILL.md") continue;
      // 文件夹名 = SKILL.md 的父目录名
      const folder = f.full.split(/[\\/]/).slice(-2, -1)[0] ?? "";
      let content: string;
      try {
        content = readFileSync(f.full, "utf-8");
      } catch {
        continue;
      }
      const skillName = extractSkillName(content);
      if (!skillName) {
        diagnostics.push({
          code: "RULE_SKILL_NAME_MISSING",
          severity: "error",
          message: `SKILL.md 缺少 frontmatter name 字段: ${f.rel}`,
          sourcePath: f.full,
          docRef: "kimi code skill 规范（name 必填）",
        });
        continue;
      }
      nameRe.lastIndex = 0;
      if (!nameRe.test(skillName)) {
        diagnostics.push({
          code: "RULE_SKILL_NAME_INVALID",
          severity: "error",
          message: `skill name 不合规（须小写字母/数字/连字符）: "${skillName}"（文件夹 ${folder}）`,
          sourcePath: f.full,
          docRef: "kimi code skill 规范（name 仅小写字母/数字/连字符）",
        });
      }
      if (skillName !== folder) {
        diagnostics.push({
          code: "RULE_SKILL_NAME_MISMATCH",
          severity: "error",
          message: `skill name "${skillName}" 与文件夹名 "${folder}" 不一致（kimi 要求 name 匹配文件夹）`,
          sourcePath: f.full,
          docRef: "kimi code skill 规范（name 必须匹配文件夹名）",
        });
      }
    }
  }
}

/** 模块三件套检查：README.md（外部认知）+ agent.md（自我认知）+ SKILL（方法论，SKILL.md 或 skills 目录） */
function checkModuleThreeFiles(rootDir: string, rule: RuleInstance, diagnostics: Diagnostic[]): void {
  for (const dir of rule.dirs ?? []) {
    const dirPath = join(rootDir, dir);
    if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) {
      diagnostics.push({
        code: "RULE_DIR_NOT_FOUND",
        severity: "warning",
        message: `module-three-files 规则配置的目录不存在: ${dir}`,
        sourcePath: dirPath,
        docRef: "check.config.json (rules)",
      });
      continue;
    }
    // README.md：外部主体对模块的认知（暴露面/认知面）
    if (!existsSync(join(dirPath, "README.md"))) {
      diagnostics.push({
        code: "RULE_MODULE_README_MISSING",
        severity: "error",
        message: `模块缺 README.md（外部认知/暴露面）: ${dir}`,
        sourcePath: dirPath,
        docRef: "AGENTS.md 三种 md 文件的定位",
      });
    }
    // agent.md：内部主体的自我认知（元认知体系 + 文档作用地图）
    if (!existsSync(join(dirPath, "agent.md"))) {
      diagnostics.push({
        code: "RULE_MODULE_AGENT_MISSING",
        severity: "error",
        message: `模块缺 agent.md（自我认知/元认知）: ${dir}`,
        sourcePath: dirPath,
        docRef: "AGENTS.md 三种 md 文件的定位",
      });
    }
    // SKILL：改变外部世界的方法论——SKILL.md 单文件 或 skills 目录
    const skillOk = existsSync(join(dirPath, "SKILL.md")) || existsSync(join(dirPath, "skills"));
    if (!skillOk) {
      diagnostics.push({
        code: "RULE_MODULE_SKILL_MISSING",
        severity: "error",
        message: `模块缺 SKILL（方法论，SKILL.md 或 skills 目录）: ${dir}`,
        sourcePath: dirPath,
        docRef: "AGENTS.md 三种 md 文件的定位",
      });
    }
  }
}

// ---- 引擎 ----

export const rulesChecker: Checker = {
  name: "rules",
  description: "配置式规则引擎（目录 README/命名/TODO/头部）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.rules;

    for (const rule of cfg.items) {
      switch (rule.type) {
        case "dir-readme":
          checkDirReadme(rootDir, rule, diagnostics);
          break;
        case "file-naming":
          checkFileNaming(rootDir, rule, diagnostics);
          break;
        case "no-todo":
          checkNoTodo(rootDir, config.dirs.docs, rule, diagnostics);
          break;
        case "doc-header":
          checkDocHeaderRule(rootDir, rule, diagnostics);
          break;
        case "skill-name":
          checkSkillName(rootDir, rule, diagnostics);
          break;
        case "module-three-files":
          checkModuleThreeFiles(rootDir, rule, diagnostics);
          break;
      }
    }

    return {
      name: "rules",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

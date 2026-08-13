// =============================================================================
// src/capability/runtime/capability-loader.ts — capability 声明加载器（原 agent-gateway 迁入）
// 读 capabilities/*.md frontmatter（kimi Agent 文件超集）→ CapabilityDeclaration
//   - frontmatter = `---` 包裹的 YAML 风格键值（轻量解析器，支持标量/引号/行内注释/
//     两种列表写法：`- item` 缩进列表 与 `a, b` 逗号分隔字符串）
//   - 已知字段归一化（tools/disallowedTools/subagents 统一为 string[]）
//   - 未知字段保留进 rawFrontmatter（防 kimi 新字段丢失，序列化时原样回写）
// serializeDeclaration：CapabilityDeclaration → kimi Agent 文件文本（provider 写临时文件用）
// =============================================================================

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { CapabilityDeclaration } from "../types.ts";

/** 默认 capability 声明目录（模块内 capabilities/） */
export const DEFAULT_CAPABILITIES_DIR = join(import.meta.dirname, "capabilities");

/** frontmatter 分隔行（`---`） */
const FM_DELIMITER = /^---\s*$/;

// -----------------------------------------------------------------------------
// 轻量 frontmatter 解析
// -----------------------------------------------------------------------------

/** 解析单行值：剥引号 + 行内注释（仅未引号包裹时剥 ` #` 之后部分） */
function parseScalar(raw: string): string {
  let value = raw.trim();
  // 行内注释：`value # comment`（# 前有空格且值未被引号包裹才剥）
  if (!/^["']/.test(value)) {
    const hashIdx = value.indexOf(" #");
    if (hashIdx !== -1) value = value.slice(0, hashIdx).trimEnd();
  }
  if (value.length >= 2 && (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  return value;
}

/** 逗号分隔字符串 → string[]（tools: "Read, Grep" 写法） */
function splitComma(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 解析 frontmatter 文本 → 扁平键值（值 = string | string[] | number | boolean） */
function parseFrontmatter(text: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    i++;
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue; // 无冒号行（不在本子集内），跳过
    const key = trimmed.slice(0, colonIdx).trim();
    let rawValue = trimmed.slice(colonIdx + 1).trim();

    // 多行列表：`key:` 后跟缩进的 `- item` 行
    if (rawValue.length === 0) {
      const items: string[] = [];
      while (i < lines.length) {
        const nextLine = lines[i]!;
        const nextTrimmed = nextLine.trim();
        if (nextTrimmed.startsWith("- ")) {
          items.push(parseScalar(nextTrimmed.slice(2)));
          i++;
        } else {
          break;
        }
      }
      result[key] = items.length > 0 ? items : "";
      continue;
    }

    // 流式列表：`key: [a, b]`
    if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
      result[key] = splitComma(rawValue.slice(1, -1));
      continue;
    }

    // 标量
    const scalar = parseScalar(rawValue);
    if (scalar === "true") result[key] = true;
    else if (scalar === "false") result[key] = false;
    else result[key] = scalar;
  }
  return result;
}

// -----------------------------------------------------------------------------
// 声明装配（已知字段归一化）
// -----------------------------------------------------------------------------

/** 字符串或字符串数组 → string[]（tools 支持 YAML 列表与逗号分隔字符串两种写法） */
function toStringArray(value: unknown, field: string, source: string): string[] | undefined {
  if (value === undefined || value === "") return undefined;
  if (Array.isArray(value)) {
    if (value.some((v) => typeof v !== "string")) {
      throw new Error(`${source}: ${field} 必须是字符串列表`);
    }
    return value.filter((v) => (v as string).trim().length > 0) as string[];
  }
  if (typeof value === "string") return splitComma(value);
  throw new Error(`${source}: ${field} 必须是字符串列表或逗号分隔字符串`);
}

function toStringOrUndefined(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "string" ? value : String(value);
}

function toNumberOrUndefined(value: unknown, field: string, source: string): number | undefined {
  if (value === undefined || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${source}: ${field} 必须是正数（收到 ${String(value)}）`);
  }
  return n;
}

/**
 * 解析 capability 声明文本 → CapabilityDeclaration。
 * 缺 frontmatter / name / description → 抛错（配置错误 fail-loud，不静默吞）。
 */
export function parseDeclaration(text: string, sourceName: string): CapabilityDeclaration {
  const cleaned = text.replace(/^\uFEFF/, ""); // 剥 BOM
  const lines = cleaned.split("\n");
  if (lines.length === 0 || !FM_DELIMITER.test(lines[0]!.trim())) {
    throw new Error(`${sourceName}: 缺少 frontmatter（声明文件必须以 --- 开头）`);
  }
  let fmEnd = -1;
  for (let i = 1; i < lines.length; i++) {
    if (FM_DELIMITER.test(lines[i]!.trim())) {
      fmEnd = i;
      break;
    }
  }
  if (fmEnd === -1) {
    throw new Error(`${sourceName}: frontmatter 未闭合（缺少结束 ---）`);
  }
  const frontmatter = parseFrontmatter(lines.slice(1, fmEnd).join("\n"));
  const body = lines.slice(fmEnd + 1).join("\n").trim();

  const name = frontmatter["name"];
  const description = frontmatter["description"];
  if (typeof name !== "string" || name.trim().length === 0) {
    throw new Error(`${sourceName}: 缺少 name 字段（必须为非空字符串）`);
  }
  if (typeof description !== "string" || description.trim().length === 0) {
    throw new Error(`${sourceName}: 缺少 description 字段（必须为非空字符串）`);
  }

  return {
    name: name.trim(),
    description: description.trim(),
    whenToUse: toStringOrUndefined(frontmatter["whenToUse"]),
    tools: toStringArray(frontmatter["tools"], "tools", sourceName),
    disallowedTools: toStringArray(frontmatter["disallowedTools"], "disallowedTools", sourceName),
    subagents: toStringArray(frontmatter["subagents"], "subagents", sourceName),
    timeoutMs: toNumberOrUndefined(frontmatter["timeoutMs"], "timeoutMs", sourceName),
    outputContract: toStringOrUndefined(frontmatter["outputContract"]),
    rawFrontmatter: frontmatter,
    body,
  };
}

// -----------------------------------------------------------------------------
// 序列化（CapabilityDeclaration → kimi Agent 文件文本）
// -----------------------------------------------------------------------------

function serializeScalar(value: string): string {
  // 含冒号/井号/行首特殊字符 → 双引号包裹（轻量 YAML 安全化）
  if (/[:#\n]/.test(value) || /^[\-\[\]{}\s]/.test(value)) {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return value;
}

function serializeFrontmatterValue(key: string, value: unknown): string[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${key}: []`];
    return [`${key}:`, ...value.map((v) => `  - ${serializeScalar(String(v))}`)];
  }
  if (typeof value === "boolean") return [`${key}: ${value ? "true" : "false"}`];
  if (typeof value === "number") return [`${key}: ${value}`];
  return [`${key}: ${serializeScalar(String(value))}`];
}

/** CapabilityDeclaration → kimi Agent 文件文本（frontmatter 重建 + 正文，零转换原则） */
export function serializeDeclaration(decl: CapabilityDeclaration): string {
  const lines: string[] = ["---"];
  for (const [key, value] of Object.entries(decl.rawFrontmatter)) {
    lines.push(...serializeFrontmatterValue(key, value));
  }
  lines.push("---");
  const body = decl.body.trim();
  if (body.length > 0) lines.push("", body);
  return lines.join("\n") + "\n";
}

// -----------------------------------------------------------------------------
// 加载 / 列举
// -----------------------------------------------------------------------------

function declarationPath(dir: string, name: string): string {
  // 名字只允许 [a-z0-9-]（capability 名 = 文件名，防路径穿越）
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error(`capability 名非法: ${name}（只允许小写字母/数字/连字符）`);
  }
  return join(dir, `${name}.md`);
}

/** 按名加载 capability（不存在 → undefined） */
export function loadCapability(name: string, dir: string = DEFAULT_CAPABILITIES_DIR): CapabilityDeclaration | undefined {
  const path = declarationPath(dir, name);
  if (!existsSync(path)) return undefined;
  return parseDeclaration(readFileSync(path, "utf-8"), name);
}

/** 列举 capabilities/ 下全部声明（按文件名排序；任一文件解析失败 → 抛错，fail-loud） */
export function listCapabilities(dir: string = DEFAULT_CAPABILITIES_DIR): CapabilityDeclaration[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .sort((a, b) => a.name.localeCompare(b.name));
  return entries.map((e) => parseDeclaration(readFileSync(join(dir, e.name), "utf-8"), e.name.replace(/\.md$/, "")));
}

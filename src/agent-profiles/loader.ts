/**
 * src/agent-profiles/loader.ts — Profile 加载器
 *
 * 解析 profiles/roles/*.yaml → 合并 base.yaml → 展开 capability → ResolvedProfile
 *
 * 包含内置简易 YAML 解析器（支持本项目的子集：键值对、嵌套缩进、| 和 > 多行）。
 */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";

import type { CapabilityMode, RawRole, ResolvedProfile, ProfileLoadResult } from "./types.ts";
import { getToolsForCapability } from "./capabilities.ts";

// =============================================================================
// 简易 YAML 解析器
// 只处理本项目 YAML 的子集：
// - key: value
// - 2 空格缩进嵌套
// - | 字面块标量（保留换行）
// - > 折叠块标量（换行转空格）
// =============================================================================

interface YamlNode {
  value: string;
  children: Map<string, YamlNode[]>;
}

function parseYamlToTree(lines: string[]): YamlNode {
  const root: YamlNode = { value: "", children: new Map() };
  const stack: { indent: number; node: YamlNode }[] = [{ indent: -1, node: root }];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;

    const indent = line.search(/\S/);
    const trimmed = line.trim();

    // 缩进回退 → 出栈
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }

    // 键值对
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;

    const key = trimmed.slice(0, colonIdx).trim();
    let val = trimmed.slice(colonIdx + 1).trim();

    // 多行块标量
    if (val === "|" || val === ">") {
      const blockLines: string[] = [];
      const blockIndent = indent + 2;
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        const nextIndent = nextLine.search(/\S/);
        if (nextLine.trim() === "" || nextIndent >= blockIndent) {
          blockLines.push(nextLine.slice(blockIndent));
          j++;
        } else break;
      }
      i = j - 1;
      val = val === "|"
        ? blockLines.join("\n").trimEnd()
        : blockLines.join(" ").trim().replace(/\n\s*/g, " ");
    }

    const currentParent = stack[stack.length - 1].node;
    const existing = currentParent.children.get(key) ?? [];
    existing.push({ value: val, children: new Map() });
    currentParent.children.set(key, existing);

    // 如果是对象（后面有缩进的子级），压栈
    if (val === "" || val === null) {
      stack.push({ indent, node: existing[existing.length - 1] });
    }
  }

  return root;
}

function treeToFlat(root: YamlNode): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, nodes] of root.children) {
    if (nodes.length === 1) {
      const node = nodes[0];
      if (node.children.size > 0) {
        result[key] = treeToFlat(node);
      } else {
        result[key] = node.value;
      }
    } else {
      result[key] = nodes.map((n) => n.children.size > 0 ? treeToFlat(n) : n.value);
    }
  }

  return result;
}

/** 解析 YAML 字符串为扁平对象 */
function parseYaml(text: string): Record<string, unknown> {
  const lines = text.split("\n");
  const tree = parseYamlToTree(lines);
  return treeToFlat(tree);
}

// =============================================================================
// Profile 加载
// =============================================================================

// profiles 目录在 src/profiles/（根目录白名单不允许 profiles/ 平级，2026-08-08 内移）
const PROFILES_DIR = join(import.meta.dirname, "../profiles");
const ROLES_DIR = join(PROFILES_DIR, "roles");

/** 从 YAML 对象解析为 RawRole */
function toRawRole(data: Record<string, unknown>, sourceName: string): RawRole {
  if (!data.name || typeof data.name !== "string") {
    throw new Error(`${sourceName}: 缺少 name 字段`);
  }
  if (!data.capability || typeof data.capability !== "string") {
    throw new Error(`${sourceName}: 缺少 capability 字段`);
  }
  const capability = data.capability as string;
  const validModes: CapabilityMode[] = ["read-only", "read-write", "execute", "full"];
  if (!validModes.includes(capability as CapabilityMode)) {
    throw new Error(`${sourceName}: 无效 capability "${capability}"`);
  }

  const role: RawRole = {
    name: data.name as string,
    description: (data.description as string) ?? "",
    capability: capability as CapabilityMode,
    whenToUse: data.whenToUse as string | undefined,
  };

  if (data.extends && typeof data.extends === "string") {
    role.extends = data.extends;
  }

  if (data.promptVars && typeof data.promptVars === "object") {
    const pv = data.promptVars as Record<string, unknown>;
    if (pv.roleAdditional && typeof pv.roleAdditional === "string") {
      role.promptVars = { roleAdditional: pv.roleAdditional as string };
    }
  }

  return role;
}

/** 加载 base.yaml，返回 roleAdditional */
function loadBase(): string {
  const basePath = join(PROFILES_DIR, "base.yaml");
  if (!existsSync(basePath)) {
    return "";
  }
  const raw = parseYaml(readFileSync(basePath, "utf-8"));
  const pv = raw.promptVars as Record<string, unknown> | undefined;
  return (pv?.roleAdditional as string) ?? "";
}

/** 读取并解析一个角色 YAML 文件 */
function loadRoleFile(filePath: string): RawRole {
  const text = readFileSync(filePath, "utf-8");
  const raw = parseYaml(text);
  return toRawRole(raw, basename(filePath));
}

/** 将 RawRole 解析为 ResolvedProfile（合并 base + 展开 capability） */
function resolveRole(role: RawRole, basePrompt: string): ResolvedProfile {
  const tools = getToolsForCapability(role.capability);
  const rolePrompt = role.promptVars?.roleAdditional ?? "";
  const systemPrompt = [basePrompt, rolePrompt].filter(Boolean).join("\n\n");

  return {
    name: role.name,
    description: role.description,
    capability: role.capability,
    tools,
    systemPrompt,
    whenToUse: role.whenToUse ?? "",
  };
}

/**
 * 加载所有角色并解析。
 *
 * 流程：
 * 1. 加载 base.yaml，提取基础 roleAdditional
 * 2. 扫描 roles/ 目录，逐个解析 *.yaml
 * 3. 合并 base + role → ResolvedProfile
 * 4. 展开 capability → 工具白名单
 */
export function loadAllProfiles(): ProfileLoadResult {
  const result: ProfileLoadResult = { profiles: [], errors: [] };

  if (!existsSync(ROLES_DIR)) {
    return result;
  }

  const basePrompt = loadBase();
  const entries = readdirSync(ROLES_DIR, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".yaml")) continue;

    const filePath = join(ROLES_DIR, entry.name);
    try {
      const role = loadRoleFile(filePath);
      const resolved = resolveRole(role, basePrompt);
      result.profiles.push(resolved);
    } catch (err) {
      result.errors.push({
        name: entry.name,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}

/**
 * 按名称查找角色。
 *
 * @param name 角色名
 * @returns ResolvedProfile | undefined
 */
export function findProfile(name: string): ResolvedProfile | undefined {
  const { profiles } = loadAllProfiles();
  return profiles.find((p) => p.name === name);
}

/**
 * 获取角色的 system prompt（合并 base 后的完整提示）。
 * 可以直接注入到 Agent 或 kimi-code 子 agent 的 prompt 中。
 */
export function getSystemPromptForRole(name: string): string | undefined {
  return findProfile(name)?.systemPrompt;
}

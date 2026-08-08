// =============================================================================
// src/memory/agent-store.ts — agent 目录管理（{projectRoot}/.mypi/agents/）
// 职责：扫描/匹配/创建 agent 目录，meta.json 读写。
//   agent 是主键（目录即 agent）；workspace 是绑定维度（meta.workspacePath）；
//   恢复目标 = 最近活跃优先（updatedAt），isPrimary 兜底（首个创建）。
//   存储位置 = 项目内 .mypi/agents（用户拍板，2026-08-08）。
// =============================================================================

import { join } from "node:path";
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { getProjectRoot } from "../helpers/project.ts";
import type { AgentEntry, AgentMeta, IAgentStore } from "./types.ts";

const META_FILE = "meta.json";

/** agentId 合法格式（createAgent 生成：agent_ + 8 位 hex）——用于外部输入校验，防路径穿越 */
const AGENT_ID_RE = /^agent_[a-f0-9]+$/;

/** 校验 agentId 格式是否合法（防用户输入拼入文件路径导致穿越） */
export function isValidAgentId(agentId: string): boolean {
  return AGENT_ID_RE.test(agentId);
}

/**
 * 默认 agents 目录：{projectRoot}/.mypi/agents/（项目内，用户拍板）
 * 项目根 = 向上找含 AGENTS.md 的目录（getProjectRoot），找不到退回 cwd。
 * 项目自包含：换项目即换 agent 记忆空间，不污染用户主目录。
 */
export function defaultAgentsDir(): string {
  return join(getProjectRoot() ?? process.cwd(), ".mypi", "agents");
}

export class AgentStore implements IAgentStore {
  readonly agentsDir: string;

  constructor(agentsDir: string = defaultAgentsDir()) {
    this.agentsDir = agentsDir;
  }

  /** 扫描全部 agent 目录（含 meta.json 的目录视为 agent），按 agentId 排序 */
  listAgents(): AgentEntry[] {
    let entries;
    try {
      entries = readdirSync(this.agentsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const agents: AgentEntry[] = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (e.name.startsWith(".")) continue;
      const meta = this.readMeta(e.name);
      if (!meta) continue; // 无 meta.json 不算 agent
      agents.push({ agentId: e.name, ...meta });
    }
    agents.sort((a, b) => a.agentId.localeCompare(b.agentId));
    return agents;
  }

  /** 按 workspace 匹配（workspacePath === cwd），按 updatedAt 降序 */
  findAgentsByWorkspace(cwd: string): AgentEntry[] {
    return this.listAgents()
      .filter((a) => a.workspacePath === cwd)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 恢复目标：最近活跃优先；无活跃记录时 isPrimary 兜底；无匹配返回 null */
  findResumeTarget(cwd: string): AgentEntry | null {
    const matched = this.findAgentsByWorkspace(cwd);
    if (matched.length === 0) return null;
    // 最近活跃（updatedAt 最新，且非零）优先；全部无活跃记录时选 isPrimary
    const active = matched.filter((a) => a.updatedAt > 0);
    if (active.length > 0) return active[0];
    return matched.find((a) => a.isPrimary) ?? matched[0];
  }

  /** 读取 meta（agent 不存在或无 meta.json 返回 null） */
  readMeta(agentId: string): AgentMeta | null {
    const metaPath = join(this.agentsDir, agentId, META_FILE);
    try {
      return JSON.parse(readFileSync(metaPath, "utf-8")) as AgentMeta;
    } catch {
      return null;
    }
  }

  /** 写 meta（内部） */
  private writeMeta(agentId: string, meta: AgentMeta): void {
    writeFileSync(join(this.agentsDir, agentId, META_FILE), JSON.stringify(meta, null, 2), "utf-8");
  }

  /** 更新活跃时间戳（恢复/使用 agent 时调用） */
  touch(agentId: string): void {
    const meta = this.readMeta(agentId);
    if (!meta) return;
    meta.updatedAt = Date.now();
    this.writeMeta(agentId, meta);
  }

  /**
   * 创建 agent 目录（新 agentId + 空 engram.md + meta.json）。
   * 首个创建的 agent 标 isPrimary；fork 时传 parentAgentId（engram 快照复制由调用方处理）。
   */
  createAgent(options: { workspacePath: string; parentAgentId?: string }): AgentEntry {
    const agentId = `agent_${randomUUID().slice(0, 8)}`;
    const dir = join(this.agentsDir, agentId);
    mkdirSync(dir, { recursive: true });

    const isPrimary = !existsSync(join(this.agentsDir, META_FILE)) && this.listAgents().length === 0;
    const parent = options.parentAgentId ? this.readMeta(options.parentAgentId) : null;
    const meta: AgentMeta = {
      workspacePath: options.workspacePath,
      updatedAt: Date.now(),
      isPrimary,
    };
    if (options.parentAgentId) {
      meta.parentAgentId = options.parentAgentId;
      meta.inheritedEngramSource = parent ? `${parent.workspacePath}` : undefined;
    }
    this.writeMeta(agentId, meta);
    // 空 engram（fork 快照复制由调用方完成）
    const engramPath = join(dir, "engram.md");
    if (!existsSync(engramPath)) writeFileSync(engramPath, "", "utf-8");
    return { agentId, ...meta };
  }
}

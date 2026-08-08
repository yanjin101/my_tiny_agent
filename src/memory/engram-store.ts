// =============================================================================
// src/memory/engram-store.ts — engram（记忆痕）读写
// 位置：~/.mypi/agents/{agentId}/engram.md（独立存储实体，非 session 派生视图）
// 语义：全量历史的概况——阶段性的重要记忆（凝合后的记忆痕），run 级注入 system prompt。
//   MVP：空 engram + 手动写入（"写入才是承诺"）；dream 凝合落地后替换为自动概况。
// =============================================================================

import { join } from "node:path";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import type { IEngramStore } from "./types.ts";

/**
 * 一次性迁移：旧记忆文件（~/.mypi/memory/{hash}/MEMORY.md）并入 agent 的 engram.md。
 * 仅当目标 engram 为空时执行；旧文件保留不动。迁移失败不抛异常（不阻塞启动）。
 */
export function migrateLegacyEngram(
  agentsDir: string,
  agentId: string,
  legacyPath: string,
  engram: IEngramStore,
): void {
  try {
    if (!existsSync(legacyPath)) return;
    const legacy = readFileSync(legacyPath, "utf-8");
    if (!legacy.trim()) return;
    if (engram.read(agentId).trim()) return; // 已有记忆不覆盖
    const date = new Date().toISOString().slice(0, 10);
    const dir = join(agentsDir, agentId);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "engram.md"),
      legacy + `\n- [${date}] （迁移自旧记忆 ~/.mypi/memory/）\n`,
      "utf-8",
    );
  } catch {
    // 迁移失败不阻塞启动
  }
}

export class EngramStore implements IEngramStore {
  constructor(private readonly agentsDir: string) {}

  /** 读全部记忆痕（无则空串） */
  read(agentId: string): string {
    try {
      return readFileSync(join(this.agentsDir, agentId, "engram.md"), "utf-8");
    } catch {
      return "";
    }
  }

  /** 追加一条记忆痕（自动带 `- [YYYY-MM-DD]` 日期前缀） */
  append(agentId: string, content: string): void {
    const dir = join(this.agentsDir, agentId);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const existing = this.read(agentId);
    const date = new Date().toISOString().slice(0, 10);
    writeFileSync(join(dir, "engram.md"), existing + `- [${date}] ${content}\n`, "utf-8");
  }

  /** 生成注入块（run 级拼入 system prompt），无记忆返回空串 */
  buildMemoryBlock(agentId: string): string {
    const content = this.read(agentId);
    if (!content.trim()) return "";
    return `以下是你过去记住的信息：\n${content}\n---`;
  }
}

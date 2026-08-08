// =============================================================================
// src/memory/MemoryStore.ts — 跨会话记忆存储（engram 记忆痕）
// 存储位置：~/.mypi/agents/{agentId}/engram.md（agent 主键，不再按项目 hash 隔离）
// 每次 agent.run() 启动时读取并注入 system prompt（run 级）。
// 实现委托 EngramStore（agents/{agentId}/engram.md），保留 IMemoryStore 接口。
// =============================================================================

import { EngramStore } from "./engram-store.ts";
import { defaultAgentsDir } from "./agent-store.ts";
import type { IMemoryStore } from "./types.ts";

export class MemoryStore implements IMemoryStore {
  private engram: EngramStore;

  constructor(
    /** agent 目录根（默认 ~/.mypi/agents/） */
    agentsDir: string = defaultAgentsDir(),
    /** agentId（agent 主键） */
    private readonly agentId: string,
  ) {
    this.engram = new EngramStore(agentsDir);
  }

  /** 读取全部记忆内容，无记忆时返回空字符串 */
  async read(): Promise<string> {
    return this.engram.read(this.agentId);
  }

  /** 追加一条记忆（自动带日期前缀） */
  async append(content: string): Promise<void> {
    this.engram.append(this.agentId, content);
  }

  /** 生成记忆注入块（拼入 system prompt 用），无记忆时返回空串 */
  async buildMemoryBlock(): Promise<string> {
    return this.engram.buildMemoryBlock(this.agentId);
  }
}

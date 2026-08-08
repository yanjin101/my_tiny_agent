// =============================================================================
// SessionManager — 会话持久化
// 工作目录: ./.mypi/session_<uuid>/
//   state       ← JSON 元数据（createdAt, title, messageCount 等）
//   wire.jsonl  ← JSON Lines 格式的对话事件日志
// =============================================================================

import { randomUUID } from "node:crypto";
import { mkdir, writeFile, appendFile, readFile, access } from "node:fs/promises";
import { join, basename } from "node:path";
import type { Message } from "./types.ts";
import type { AgentState } from "./memory/types.ts";

// ================================================================
// 类型
// ================================================================

export interface SessionState {
  createdAt: string;
  updatedAt: string;
  title: string;
  lastPrompt: string;
  messageCount: number;
}

export type WireRecord =
  | { type: "metadata"; createdAt: string; time: number }
  | { type: "user_message"; content: string; time: number }
  | { type: "assistant_thinking"; content: string; time: number }
  | { type: "tool_call"; name: string; arguments: unknown; time: number }
  | { type: "tool_result"; name: string; result: string; isError: boolean; time: number }
  | { type: "assistant_message"; content: string; time: number }
  | { type: "error"; message: string; time: number }
  | { type: "state_update"; state: AgentState; time: number };

// ================================================================
// SessionManager
// ================================================================

export class SessionManager {
  readonly sessionId: string;
  readonly sessionDir: string;
  private state: SessionState;

  /**
   * @param baseDir 项目根（默认模式：baseDir/.mypi/session_<uuid>/）
   * @param options.dir 显式指定会话目录（agent 主键模式：~/.mypi/agents/{agentId}/，wire 写在 agent 目录下）
   */
  constructor(baseDir: string, options: { dir?: string } = {}) {
    this.sessionId = options.dir ? basename(options.dir) : `session_${randomUUID()}`;
    this.sessionDir = options.dir ?? join(baseDir, ".mypi", this.sessionId);
    this.state = {
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      title: "新对话",
      lastPrompt: "",
      messageCount: 0,
    };
  }

  /** 初始化会话目录，写 metadata 记录 */
  async init(title?: string): Promise<void> {
    await mkdir(this.sessionDir, { recursive: true });
    if (title) this.state.title = title;
    await this.writeState();
    await this.appendWire({ type: "metadata", createdAt: this.state.createdAt, time: Date.now() });
  }

  /** 追加 wire 记录 */
  async log(record: WireRecord): Promise<void> {
    await this.appendWire(record);
    if (record.type === "user_message") {
      this.state.lastPrompt = record.content;
      this.state.messageCount++;
    }
    if (record.type === "assistant_message" || record.type === "error") {
      this.state.updatedAt = new Date().toISOString();
    }
    await this.writeState();
  }

  /** 读取所有 wire 记录 */
  async readWire(): Promise<WireRecord[]> {
    const filePath = join(this.sessionDir, "wire.jsonl");
    try {
      await access(filePath);
    } catch {
      return [];
    }
    const text = await readFile(filePath, "utf-8");
    const lines = text.trim().split("\n").filter(Boolean);
    return lines.map((line) => JSON.parse(line) as WireRecord);
  }

  /** 从 wire 重建对话消息列表（供 agent.loadMessages 使用） */
  async loadMessages(): Promise<Array<{ role: string; content: string; reasoning_content?: string }>> {
    const records = await this.readWire();
    const messages: Array<{ role: string; content: string; reasoning_content?: string }> = [];
    for (const r of records) {
      switch (r.type) {
        case "user_message":
          messages.push({ role: "user", content: r.content });
          break;
        case "assistant_message":
          messages.push({ role: "assistant", content: r.content });
          break;
        case "assistant_thinking":
          // 合并到前一条 assistant message 的 reasoning_content 中
          const last = messages[messages.length - 1];
          if (last?.role === "assistant" && last.reasoning_content === undefined) {
            last.reasoning_content = r.content;
          } else if (last?.role === "assistant") {
            last.reasoning_content += r.content;
          }
          break;
      }
    }
    return messages;
  }

  /** 从 wire 重放读取最近状态（最后一条 state_update 记录；无则 null） */
  async getState(): Promise<AgentState | null> {
    const records = await this.readWire();
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i];
      if (r.type === "state_update") return r.state;
    }
    return null;
  }

  /** 从 wire 重放读取最近 maxRounds 轮（user_message 起始）的完整消息序列（窗口） */
  async getWindow(maxRounds: number): Promise<Message[]> {
    const records = await this.readWire();
    const userIndexes: number[] = [];
    for (let i = 0; i < records.length; i++) {
      if (records[i].type === "user_message") userIndexes.push(i);
    }
    if (userIndexes.length === 0) return [];
    const start = userIndexes[Math.max(0, userIndexes.length - maxRounds)];
    return this.rebuildMessages(records.slice(start));
  }

  /** 更新标题 */
  async setTitle(title: string): Promise<void> {
    this.state.title = title;
    await this.writeState();
  }

  // ================================================================
  // 内部
  // ================================================================

  /**
   * 从 wire 记录重建消息序列（含工具调用链配对）。
   * 配对依据：agent 工具执行严格串行（tool_call → tool_result 一对一），按顺序配对。
   */
  private rebuildMessages(records: WireRecord[]): Message[] {
    const messages: Message[] = [];
    let callSeq = 0;
    for (const r of records) {
      switch (r.type) {
        case "user_message":
          messages.push({ role: "user", content: r.content });
          break;
        case "assistant_thinking": {
          const last = messages[messages.length - 1];
          if (last?.role === "assistant") {
            last.reasoning_content = (last.reasoning_content ?? "") + r.content;
          }
          break;
        }
        case "assistant_message":
          messages.push({ role: "assistant", content: r.content });
          break;
        case "tool_call": {
          callSeq++;
          messages.push({
            role: "assistant",
            content: null,
            tool_calls: [{
              id: `call_${callSeq}`,
              type: "function",
              function: {
                name: r.name,
                arguments: typeof r.arguments === "string" ? r.arguments : JSON.stringify(r.arguments ?? {}),
              },
            }],
          });
          break;
        }
        case "tool_result":
          messages.push({
            role: "tool",
            tool_call_id: `call_${callSeq}`,
            name: r.name,
            content: r.result,
          });
          break;
        case "metadata":
        case "error":
        case "state_update":
          break;
      }
    }
    return messages;
  }

  private async writeState(): Promise<void> {
    await writeFile(join(this.sessionDir, "state"), JSON.stringify(this.state, null, 2), "utf-8");
  }

  private async appendWire(record: WireRecord): Promise<void> {
    const line = JSON.stringify(record) + "\n";
    await appendFile(join(this.sessionDir, "wire.jsonl"), line, "utf-8");
  }
}

// =============================================================================
// openhand_service/fact-log.ts — Fact 日志（design §5.4.2 轨 2）
// 落盘：JSONL 追加，每行一个 StoredFact { seq, ...fact }；seq 进程内单调递增。
// 用途：审计 / 对账 / 可回放（含终态工具调用）。恢复不重放（快照 autosave 已最新）。
// 对齐：OpenHands EventLog（events/ 事件文件流）语义——TS 侧单文件 JSONL 简化实现。
// =============================================================================

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Fact, StoredFact } from "./types.ts";

export interface FactLogOptions {
  /** Fact 日志目录（如 `.run`），文件名固定为 engine.facts.jsonl——路径由调用方注入，不硬编码 */
  dir: string;
}

export class FactLog {
  private readonly file: string;
  private nextSeq: number;

  constructor(options: FactLogOptions) {
    this.file = join(options.dir, "engine.facts.jsonl");
    this.nextSeq = 1;
    // 启动时扫描已有日志，seq 从末尾续（进程重启后不重复）
    const existing = this.readAll();
    if (existing.length > 0) {
      this.nextSeq = existing[existing.length - 1]!.seq + 1;
    }
  }

  /** 追加一个 Fact，分配 seq（进程内单调递增） */
  append(fact: Fact): StoredFact {
    const stored: StoredFact = { ...fact, seq: this.nextSeq };
    this.nextSeq += 1;
    mkdirSync(join(this.file, ".."), { recursive: true });
    writeFileSync(this.file, JSON.stringify(stored) + "\n", { encoding: "utf-8", flag: "a" });
    return stored;
  }

  /** 读全部 Fact（按 seq 升序） */
  readAll(): StoredFact[] {
    if (!existsSync(this.file)) return [];
    const text = readFileSync(this.file, "utf-8");
    const out: StoredFact[] = [];
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      try {
        out.push(JSON.parse(trimmed) as StoredFact);
      } catch {
        // 单行损坏跳过（追加日志的容错：不因一行坏数据阻塞恢复）
      }
    }
    return out;
  }

  /** 从指定 seq（含）读取——订阅游标/增量对账用 */
  readFrom(seq: number): StoredFact[] {
    return this.readAll().filter((f) => f.seq >= seq);
  }

  get lastSeq(): number {
    return this.nextSeq - 1;
  }
}

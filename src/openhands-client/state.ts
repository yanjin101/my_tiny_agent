// =============================================================================
// openhand_service/state.ts — 状态快照（design §5.2 / §5.4.2 轨 1）
// 落盘：`.run/engine.state` JSON，autosave（任何状态/字段变更即写盘）。
// 对齐：OpenHands base_state.json + __setattr__ 钩子（恢复读快照，不重放 Fact）。
// 路径由调用方注入（不硬编码）。
// =============================================================================

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { initialSnapshot, Status, type StateSnapshot } from "./types.ts";

export interface StateStoreOptions {
  /** 状态文件目录（如 `.run`），文件名固定为 engine.state */
  dir: string;
}

export class StateStore {
  private readonly file: string;
  private state: StateSnapshot;

  constructor(options: StateStoreOptions) {
    this.file = join(options.dir, "engine.state");
    this.state = this.read();
  }

  get(): StateSnapshot {
    return this.state;
  }

  /** 批量更新（对齐 OpenHands `with state:` 一次提交）——变更即写盘（autosave） */
  update(patch: Partial<StateSnapshot>): StateSnapshot {
    this.state = { ...this.state, ...patch, updated_at: new Date().toISOString() };
    this.save();
    return this.state;
  }

  /** 单字段更新（autosave） */
  set<K extends keyof StateSnapshot>(key: K, value: StateSnapshot[K]): void {
    this.update({ [key]: value } as Partial<StateSnapshot>);
  }

  /**
   * 重置任务状态（复用设计）：execution_status→IDLE，workflow/stage/checkpoint/escalation→null，
   * **session_id 保留**（供下次 run 复用同一 kimi 会话——省 LLM prefix cache + 大脑带记忆）。
   * 推翻早期"小脑一次性执行器"（每次 run 新建会话）：实测重 spawn 每新会话首轮付 34k token 前缀重建
   * （usage.inputOther），复用会话后续轮次 inputCacheRead 37k 命中——省 token + 省 kimi 冷启动。
   * 区别于 cleanup：resetTaskState 只清状态字段，不调 transport.close（连接复用，见 Multi-Scope 拆分）。
   * WAITING/STUCK 时**清空 session_id**（壳会话阻塞在确认点/升级点——保留会死锁：下轮 run 复用后
   * sessionPrompt 排在挂起确认之后永远不执行）；其余状态（IDLE/FINISHED/error）保留（复用前提）。
   */
  resetTaskState(): StateSnapshot {
    const keepSession = this.state.execution_status !== Status.WAITING && this.state.execution_status !== Status.STUCK;
    return this.update({
      execution_status: Status.IDLE,
      // WAITING/STUCK → 清空 session_id（防复用死锁）；否则不传 = update 合并保留（复用前提）
      ...(keepSession ? {} : { session_id: null }),
      workflow_ref: null,
      stage: null,
      checkpoint: null,
      escalation: null,
    });
  }

  private read(): StateSnapshot {
    if (!existsSync(this.file)) return initialSnapshot();
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf-8")) as StateSnapshot;
      if (parsed && typeof parsed.execution_status === "string") return parsed;
      return initialSnapshot();
    } catch {
      return initialSnapshot();
    }
  }

  private save(): void {
    mkdirSync(join(this.file, ".."), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.state, null, 2) + "\n", "utf-8");
  }
}

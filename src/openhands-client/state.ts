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
   * 重置任务状态（call 级，2026-08-08 定位修正）：execution_status→IDLE，session_id/workflow/stage/checkpoint/escalation→null。
   * 小脑 = 一次性执行器——每次 run 总是 sessionNew（不复用会话），故 session_id 一并清空
   * （保留旧 session_id 无意义：run 不读它）。区别于 cleanup：resetTaskState 只清状态字段，
   * 不调 transport.close（连接复用，见 Multi-Scope 拆分）。
   */
  resetTaskState(): StateSnapshot {
    return this.update({
      execution_status: Status.IDLE,
      session_id: null,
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

// =============================================================================
// openhand_service/phase.ts — 相位机（design §5.4.3）
// resuming ──(读快照 + 挂 Fact 日志完成)──▶ live
// 纪律：恢复期禁 commit(Fact)/Effect/Signal，违规抛错（响声不是静默，对齐 kimi 相位机）。
// 目的：防止 resume 时误触发超时/崩溃/no_progress 检测把刚恢复的状态打乱。
// =============================================================================

const PHASE_ERROR_CODE = "ERR_OPENHANDS_CLIENT_PHASE";

export type Phase = "resuming" | "live";

export class PhaseError extends Error {
  override readonly name = "PhaseError";
  readonly code = PHASE_ERROR_CODE;
  constructor(channel: string, phase: Phase) {
    super(
      `[${PHASE_ERROR_CODE}] ${channel} 不允许在 ${phase} 相位执行——恢复期只读快照 + 挂 Fact 日志`,
    );
  }
}

export class PhaseGuard {
  private phase: Phase = "resuming";

  /** 进入 live（恢复完成——读快照 + 挂 Fact 日志后调用一次） */
  enterLive(): void {
    this.phase = "live";
  }

  get current(): Phase {
    return this.phase;
  }

  /** Fact commit 入口检查：resuming 抛错 */
  assertCanCommit(): void {
    if (this.phase === "resuming") throw new PhaseError("commit(Fact)", this.phase);
  }

  /** Signal 发射入口检查：resuming 抛错 */
  assertCanEmitSignal(): void {
    if (this.phase === "resuming") throw new PhaseError("emit(Signal)", this.phase);
  }

  /** Effect 运行入口检查：resuming 抛错 */
  assertCanRunEffect(): void {
    if (this.phase === "resuming") throw new PhaseError("run(Effect)", this.phase);
  }
}

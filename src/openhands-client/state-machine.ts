// =============================================================================
// openhand_service/state-machine.ts — 8 态状态机（spec §3.2 源码取证）
// 转换规则（OpenHands impl/local_conversation.py run 主循环）：
//   IDLE/PAUSED/ERROR/STUCK → RUNNING        （run() 入口恢复）
//   RUNNING → FINISHED/WAITING/STUCK/ERROR/PAUSED （循环内）
//   WAITING → RUNNING                         （确认后继续）
//   WAITING → FINISHED                        （大脑中止收尾，卡点 2.2 拍板——WAITING 场景 finish 拒绝挂起确认）
//   FINISHED → RUNNING                        （Stop hook 拒绝停止）
//   FINISHED/STUCK → IDLE                     （新消息重置，可接新任务）
//   任意 → DELETING                            （cleanup 删除窗口）
//   扩展边：STUCK → FINISHED                  （大脑决策中止收尾，spec §3.5 拍板）
//   扩展边：WAITING → FINISHED                （大脑升级点中止收尾，卡点 2.2 拍板）
// 状态转换程序化：LLM 不参与，转换由代码强制（spec §3.2 关键设计）。
// =============================================================================

import { Status, type ExecutionStatus } from "./types.ts";

/** 合法转换集合：from → Set<to> */
const TRANSITIONS: Readonly<Record<ExecutionStatus, ReadonlySet<ExecutionStatus>>> = {
  idle: new Set([Status.RUNNING, Status.DELETING]),
  running: new Set([
    Status.FINISHED,
    Status.WAITING,
    Status.STUCK,
    Status.ERROR,
    Status.PAUSED,
    Status.DELETING,
  ]),
  paused: new Set([Status.RUNNING, Status.DELETING]),
  waiting_for_confirmation: new Set([Status.RUNNING, Status.IDLE, Status.FINISHED, Status.DELETING]),
  finished: new Set([Status.RUNNING, Status.IDLE, Status.DELETING]),
  error: new Set([Status.RUNNING, Status.DELETING]),
  stuck: new Set([Status.RUNNING, Status.IDLE, Status.FINISHED, Status.DELETING]),
  deleting: new Set<ExecutionStatus>(),
};

export function canTransition(from: ExecutionStatus, to: ExecutionStatus): boolean {
  return TRANSITIONS[from]?.has(to) ?? false;
}

export class StateMachineError extends Error {
  override readonly name = "StateMachineError";
  readonly code = "ERR_OPENHANDS_CLIENT_STATE";
  constructor(from: ExecutionStatus, to: ExecutionStatus) {
    super(
      `[ERR_OPENHANDS_CLIENT_STATE] 非法状态转换 ${from} → ${to}（状态机由代码强制，LLM 不参与）`,
    );
  }
}

/** 校验并返回新状态（非法抛 StateMachineError） */
export function validateTransition(from: ExecutionStatus, to: ExecutionStatus): ExecutionStatus {
  if (!canTransition(from, to)) throw new StateMachineError(from, to);
  return to;
}

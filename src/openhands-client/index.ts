// =============================================================================
// src/openhands-client/index.ts — openhands-client 门面
// mypi 侧消费 OpenHands 接口的对接层（壳 = OpenHands，小脑 = kimi acp）。
// 移植自参考源 openhand_service/index.ts（参考源 = MYPI_REF），门面瘦身：
// 只保留核心 11 导出 + createOpenHandsClient，删 cli/serve/tool-service re-export
// （ESM 环消除——门面不反向依赖上层，scope 原语依赖方向）。
// 真实 OpenHands Transport = OpenHandsTransport（REST + WS），默认 InMemoryTransport 骨架/测试。
// =============================================================================

import { OpenHandsClient } from "./commands.ts";
import { InMemoryTransport } from "./transport.ts";

export { OpenHandsClient, CommandError } from "./commands.ts";
export { InMemoryTransport } from "./transport.ts";
export { OpenHandsTransport, type OpenHandsTransportOptions } from "./transport-openhands.ts";
export { TraceRecorder } from "./trace-recorder.ts";
export type { TraceRecorderOptions, TraceSpan } from "./trace-recorder.ts";
export { StateStore } from "./state.ts";
export { FactLog } from "./fact-log.ts";
export { PhaseGuard, PhaseError, type Phase } from "./phase.ts";
export {
  validateTransition,
  canTransition,
  StateMachineError,
} from "./state-machine.ts";
export { EventBus } from "./events.ts";
export { ToolStateTracker, ToolStateStore, type ToolState, type ToolStateTrackerOptions, type ToolStateTrackerHooks } from "./tool-state-tracker.ts";
export { runSubagent, SubagentBridgeError, SUBAGENT_BRIDGE_ERROR_CODES } from "./run-subagent.ts";
export type { SubagentBridgeErrorCode, RunSubagentOptions, RunSubagentResult } from "./run-subagent.ts";
export {
  Status,
  EXECUTION_STATUSES,
  isExecutionStatus,
  initialSnapshot,
} from "./types.ts";

export type {
  StateSnapshot,
  Fact,
  StoredFact,
  EngineEvent,
  SignalEvent,
  ApprovalDecision,
  TransportEvent,
  ITransport,
  SessionInfo,
  ConversationSummary,
  SessionOps,
  RunOptions,
  ResumeOptions,
  ExecutionStatus,
} from "./types.ts";

export interface CreateOpenHandsClientOptions {
  /** 状态/Fact 落盘目录（如 `.run`）——call 级注入：每次工具调用新建 client，状态机从 engine.state 文件恢复 */
  dir: string;
  /** 默认 workflow 引用 */
  workflowRef?: string;
  /** 自定义 Transport（默认 InMemoryTransport，测试/骨架用）——App 级复用：消费方工厂持有单例注入，client 每次构造只付状态读取代价 */
  transport?: import("./types.ts").ITransport;
}

/** 组装 openhands-client（Transport + OpenHandsClient；审批策略由消费方 ToolStateTracker 注入，适配层不持审批） */
export function createOpenHandsClient(
  options: CreateOpenHandsClientOptions,
): OpenHandsClient {
  const transport =
    options.transport ?? new InMemoryTransport();
  return new OpenHandsClient({
    dir: options.dir,
    transport,
    workflowRef: options.workflowRef,
  });
}

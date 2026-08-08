// =============================================================================
// openhand_service/events.ts — 事件发射（design §7）
// engine.* 事件 = Fact commit 后投影发大脑（实时感知通道）；
// Signal = 易失事件（只发不落盘，design §5.4.1）。
// =============================================================================

import type { EngineEvent, SignalEvent } from "./types.ts";

export class EventBus {
  private engineHandlers: Array<(event: EngineEvent) => void> = [];
  private signalHandlers: Array<(event: SignalEvent) => void> = [];

  /** 订阅 engine.* 事件（大脑/主 agent 感知通道） */
  onEngine(handler: (event: EngineEvent) => void): () => void {
    this.engineHandlers.push(handler);
    return () => {
      this.engineHandlers = this.engineHandlers.filter((h) => h !== handler);
    };
  }

  /** 订阅 Signal（易失进度） */
  onSignal(handler: (event: SignalEvent) => void): () => void {
    this.signalHandlers.push(handler);
    return () => {
      this.signalHandlers = this.signalHandlers.filter((h) => h !== handler);
    };
  }

  /** 发 engine.* 事件（Fact 投影）——订阅者异常隔离（观察侧不能阻断主流程，对齐 telemetry "永不阻断"） */
  emitEngine(event: EngineEvent): void {
    for (const h of [...this.engineHandlers]) {
      try {
        h(event);
      } catch (e) {
        console.error("[openhands-client] engine handler error:", e);
      }
    }
  }

  /** 发 Signal（不落盘）——订阅者异常隔离同上 */
  emitSignal(event: SignalEvent): void {
    for (const h of [...this.signalHandlers]) {
      try {
        h(event);
      } catch (e) {
        console.error("[openhands-client] signal handler error:", e);
      }
    }
  }
}

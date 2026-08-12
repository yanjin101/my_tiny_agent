// =============================================================================
// src/openhands-mcp/goal-session.ts — goal 会话级 client + TraceRecorder 生命周期（plan 32）
// 设计契约（designs/trace.md §记录端接线）：goal 是后台自治 loop（agent-server 侧跑），
//   goal start 命令完成即 client.close() 会杀死 TraceRecorder 事件源（call 级 client 的
//   finally close——04 三审 🔴-2 防 WS keep-alive 挂住进程）。goal 会话 client 从 call 级
//   → goal 会话级（仅 HTTP 长驻模式；CLI 单命令进程退出无法记录后台 loop，保持 call 级）：
//   - goal start/resume：创建 client + TraceRecorder 并保持不 close（loop 期间壳事件持续
//     流入 recorder 落盘 conversations/conversation-<sessionId>.jsonl）
//   - goal stop / cleanup / finish / 自然完成（engine.state → FINISHED/IDLE）：
//     recorder.dispose() + client.close()
// 时序关键：recorder 必须在 goalStart 命令执行【前】创建——goalStart 内部 emit
//   engine.state RUNNING（state.update 先于 emitEngine，session_id 已就绪）→ recorder
//   收到即 openRun 根（traceId = conversation-<sessionId>，非 anonymous fallback）。
// 失败隔离：recorder/client 释放异常只 warn 不冒泡（TraceRecorder 内置 warn 兜底）。
// =============================================================================

import { join } from "node:path";

import { Status, TraceRecorder, type OpenHandsClient } from "../openhands-client/index.ts";
import { makeClient } from "./cli.ts";
import type { CliOptions } from "./types.ts";

export interface GoalSession {
  client: OpenHandsClient;
  recorder: TraceRecorder;
  /** 自然完成监听取消函数（release 时调用） */
  unsub: () => void;
}

export interface GoalSessionManagerOptions {
  /** TraceRecorder 落盘目录（测试注入；默认 <projectRoot>/.mypi/traces/conversations/） */
  tracesDir?: string;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

export interface GoalSessionManager {
  /** 当前 goal 会话（无 → null） */
  get(): GoalSession | null;
  /** 获取 goal 会话：无 → 创建（makeClient + TraceRecorder 挂载，保活）；有 → 复用 */
  acquire(cliOptions: CliOptions): Promise<GoalSession>;
  /** 释放 goal 会话：recorder.dispose + client.close（幂等；无会话 no-op） */
  release(): Promise<void>;
}

export function createGoalSessionManager(options: GoalSessionManagerOptions = {}): GoalSessionManager {
  const log = options.log ?? ((msg: string) => process.stderr.write(msg + "\n"));
  let session: GoalSession | null = null;

  const release = async (): Promise<void> => {
    const gs = session;
    if (gs === null) return;
    session = null;
    gs.unsub();
    try {
      gs.recorder.dispose(); // flush 进行中 span（RUNNING 中 dispose 不丢已开 span）
    } catch (e) {
      log(`[openhands-mcp] goal recorder 释放失败: ${String(e)}`);
    }
    try {
      await gs.client.close();
    } catch (e) {
      log(`[openhands-mcp] goal client 释放失败: ${String(e)}`);
    }
  };

  const acquire = async (cliOptions: CliOptions): Promise<GoalSession> => {
    // 🔴-A1 修正：有会话则复用（不先 release——无条件释放会毁掉 RUNNING 活会话：recorder flush
    // 中断 run、client close 断 WS，且无法恢复）。重复 start / resume 作用于非预期状态等"会因
    // 状态断言失败"的命令由 http-server dispatch 前置判断走 call 级兜底（不碰活会话），
    // 本方法只负责"无会话时创建 + 保活"。
    if (session !== null) return session;
    const client = makeClient(cliOptions);
    let recorder: TraceRecorder;
    try {
      const dir =
        options.tracesDir ?? join(cliOptions.projectRoot ?? process.cwd(), ".mypi", "traces", "conversations");
      recorder = new TraceRecorder({ client, dir });
    } catch (e) {
      try {
        await client.close();
      } catch {
        // 关闭失败不掩盖原始错误
      }
      throw e;
    }
    // 自然完成兜底（双释放信号，💭 审查建议）：agent-server 侧 loop 跑完 → 自动释放
    // （防 client 保活泄漏；cleanup/finish 命令路径亦触发，release 幂等无冲突）。
    // 信号 1：client 镜像 engine.state FINISHED/IDLE（state_update finished 且状态 RUNNING 时转换）
    // 信号 2：壳透传 engine.state_update status=finished（非 RUNNING 状态下的原始状态同步，镜像不覆盖）
    const unsubs: Array<() => void> = [
      client.onEngine((ev) => {
        if (ev.type === "engine.state" && (ev.to === Status.FINISHED || ev.to === Status.IDLE)) {
          void release();
        }
      }),
      client.onEngine((ev) => {
        if (ev.type === "engine.state_update" && String(ev.status) === "finished") {
          void release();
        }
      }),
    ];
    const unsub = () => {
      for (const u of unsubs) u();
    };
    session = { client, recorder, unsub };
    return session;
  };

  return {
    get: () => session,
    acquire,
    release,
  };
}

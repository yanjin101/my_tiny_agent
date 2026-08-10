// =============================================================================
// src/openhands-serve/types.ts — openhands-serve 模块类型单一事实源
// 大脑介入通道（HTTP 常驻端点）：主 agent 经 /api/status 读快照、
// /api/events 长轮询读事件增量、/api/command 发决策矩阵命令、
// /api/steer/check 监督端点（subagent-bridge——监督者会话 + 提醒，plan 22；plan 25 从 judge 命名解耦——steer = 监督纠偏）。
// 移植自参考源 openhand_service/serve.ts（参考源 = MYPI_REF），裁剪：
// trace-recorder / mcp-config / allowPrefixes（spec 拍板——消费端未移植、
// screen 外设未注册、审批在消费方判定层）。
// =============================================================================

import type { OpenHandsClient } from "../openhands-client/index.ts";

export interface ServeOptions {
  /** 状态/Fact 落盘目录（与 CLI 壳共享：engine.state / engine.facts.jsonl） */
  stateDir: string;
  /** 项目根（OpenHandsTransport workspace.path） */
  projectRoot?: string;
  /** trace 落盘目录（显式传入才挂 TraceRecorder——记录端 B 壳内小脑链路；不传则不挂） */
  tracesDir?: string;
  /** 观测页静态目录（默认 src/openhands-serve/static——D2 收编：观测页归本项目 serve 托管） */
  staticDir?: string;
  /** 壳 baseUrl（观测页 WS 直连目标；env SHELL_BASE_URL 兜底 127.0.0.1:8000——观测页 window.SHELL_BASE_URL 注入） */
  shellBaseUrl?: string;
  /** 监听端口（默认 17892——区别于旧引擎 HTTP MCP 17891） */
  port?: number;
  /** 监听主机（默认 127.0.0.1） */
  host?: string;
  /** 默认 workflow 引用 */
  workflowRef?: string;
  /** 测试注入：client 工厂（默认 createOpenHandsClient；签名对齐 CLI，无 allowPrefixes——审批在消费方） */
  clientFactory?: (opts: { dir: string; workflowRef: string | null }) => OpenHandsClient;
  /** 长轮询超时（默认 10s） */
  eventTimeoutMs?: number;
  /** 看门狗静默兜底（默认 30s——静默到阈值强制唤醒一次，防事件通道静默故障失联） */
  watchdogMs?: number;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

export interface ServeServer {
  baseUrl: string;
  /** 持有 client（测试/调试） */
  getClient(): OpenHandsClient;
  close(): Promise<void>;
}

/** 命令分发（注册表，开闭原则：新增命令 = 加一项，分发零改动） */
export type CommandHandler = (c: OpenHandsClient, args: Record<string, unknown>) => Promise<unknown>;

/** 缓冲事件（环形，seq 单调递增——长轮询增量游标） */
export interface BufferedEvent {
  seq: number;
  type: string;
  at: string;
  data: unknown;
}

/** 监督端点请求体（POST /api/steer/check——subagent-bridge 监督桥，plan 22；plan 25 从 judge 命名解耦——steer = 监督纠偏） */
export interface SteerCheckRequest {
  /** 监督任务书（默认内置：检查主 agent 行为越界，有则输出提醒文本，无则输出空） */
  task?: string;
  /** 监督者会话 id（给 → resume 复用，kimi 历史累积；无 → 新 spawn） */
  session?: string;
}

/** 异步 subagent 端点请求体（POST /api/subagent/start——brain-subagent，plan 23） */
export interface SubagentStartRequest {
  /** 任务书（subagent 要执行的 prompt——必填；spawn/复用会话后注入） */
  task: string;
  /** 复用会话 id（给 → 直通 sendMessage，kimi 历史累积；无 → 新 spawn） */
  session?: string;
}

/** 异步 subagent 查询响应 data（GET /api/subagent/{task_id}——brain-subagent，plan 23；
 *  plan 24 去挂起：单次查询立即返，无 timeout 参数） */
export interface SubagentStatusData {
  /** 壳会话状态投影：finished（已产出最终输出）/ running（未完成）/ error（终态非 finished） */
  status: "running" | "finished" | "error";
  /** finished 时 subagent 最终输出（finalResponse.response——消费方解析语义） */
  output?: string;
  /** 会话 id（= task_id） */
  session_id: string;
}

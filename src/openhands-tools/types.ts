// =============================================================================
// src/openhands-tools/types.ts — openhands-tools 模块类型单一事实源
// cu_*/e2e_* 工具面（MCP server 形态）：cu_*（大脑控制小脑，brain-link）
//   + e2e_*（主 agent 观测，e2e-mcp）。移植自参考源 openhand_service/tools/
//   （参考源 = MYPI_REF），screen 工具服务链路裁剪（computer-use 未注册拍板）。
// =============================================================================

import type { Readable, Writable } from "node:stream";

import type { OpenHandsClient } from "../openhands-client/index.ts";

/** MCP 工具定义（tools/list 返回项） */
export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** brain-link：手写 stdio MCP server 入口（虚拟流注入测试） */
export interface BrainLinkServerOptions {
  /** stdio 输入（测试注入 PairIO） */
  input: Readable;
  /** stdio 输出（测试注入 PairIO；stdout 只走协议，日志走 stderr） */
  output: Writable;
  /** 单工具调用超时（默认 30s，长轮询除外） */
  toolTimeoutMs?: number;
  /** cu_review 白名单根（resolve 防 ../ 逃逸；测试注入临时目录） */
  goalMemoryRoot?: string;
}

/** e2e-mcp：客户端工厂（测试注入 mock；null = 用默认 createOpenHandsClient） */
export type ClientFactory = (workDir: string) => OpenHandsClient;

/** 环境变量（全注入，不硬编码——no-user-path） */
export const ENV = {
  /** 壳 base URL（默认 http://127.0.0.1:8000） */
  baseUrl: process.env.OH_BASE_URL ?? "http://127.0.0.1:8000",
  /** 项目根（默认 cwd） */
  projectRoot: process.env.OH_PROJECT_ROOT ?? process.cwd(),
  /** 状态/Fact 落盘目录（默认 <projectRoot>/.mypi/openhands——本项目约定，弃参考源 mcp_service 布局） */
  stateDir: process.env.OH_STATE_DIR ?? joinDefault(process.env.OH_PROJECT_ROOT ?? process.cwd(), ".mypi", "openhands"),
  /** cu_review 复盘根（默认 <projectRoot>/.mypi/goal_memory——env 覆盖） */
  goalMemoryRoot: process.env.GOAL_MEMORY_ROOT ?? joinDefault(process.env.OH_PROJECT_ROOT ?? process.cwd(), ".mypi", "goal_memory"),
  /** e2e_result 复盘确认 audits 目录（默认 <goalMemoryRoot>/audits——env 覆盖） */
  auditsDir: process.env.AUDITS_DIR ?? joinDefault(process.env.OH_PROJECT_ROOT ?? process.cwd(), ".mypi", "goal_memory", "audits"),
  /** 小脑会话 mcp_config JSON（screen-tools 挂载——service 托管注入（plan 34），screen-tools 8123，screen_* 白名单禁 bash；cu_run 建小脑会话用） */
  cerebellumMcpConfig: process.env.OH_CEREBELLUM_MCP_CONFIG,
  /** 大脑会话 mcp_config JSON（brain-link 挂载，e2e_spawn 用；service 托管注入（plan 34）） */
  brainMcpConfig: process.env.OH_BRAIN_MCP_CONFIG,
} as const;

function joinDefault(root: string, ...parts: string[]): string {
  return parts.reduce((acc, p) => `${acc.replace(/[\\/]+$/, "")}/${p}`, root.replace(/\\/g, "/"));
}

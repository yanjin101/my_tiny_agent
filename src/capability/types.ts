// =============================================================================
// src/capability/types.ts — 模块类型单一事实源
// 领域类型（CapabilityDeclaration/DelegationResult/DelegationProvider/RunOptions/错误码）
// 取自 design §类型定义（原文落盘，改动须先改 design 再同步本文件）
// 迁移自原 src/agent-gateway/types.ts（错误码 GATEWAY_* → CAPABILITY_*，CLI 层类型移除——
//   capability 无独立 CLI，workflow 进程内消费）
// =============================================================================

import type { Service } from "@deepseek-ai/cordis";

/** capability 声明 = kimi Agent 文件 frontmatter 的超集（kimi 认的字段 + capability 扩展字段） */
export interface CapabilityDeclaration {
  /** kimi Agent 文件字段（kimi --agent-file 直接消费） */
  name: string;                 // kebab-case 唯一标识
  description: string;          // 用途（主 agent 挑选时可见）
  whenToUse?: string;
  tools?: string[];             // 工具面白名单（kimi 双重强制检查 = 确定性门控）
  disallowedTools?: string[];   // 禁用列表
  subagents?: string[];         // 允许委派的子 agent
  /** capability 扩展字段（kimi 忽略未知字段——官方文档明示） */
  timeoutMs?: number;           // 委派等待超时（默认配置值）
  outputContract?: string;      // 结论 JSON 格式要求（注入提示词）
  /** 原始 frontmatter（kimi 未知字段原样保留，防 kimi 新字段丢失） */
  rawFrontmatter: Record<string, unknown>;
  /** 正文（系统提示词模板，kimi 渲染 ${var} 占位符） */
  body: string;
}

/** 委派结果（结构化结论 JSON——对齐 headless TurnEndReason 思路） */
export interface DelegationResult {
  ok: boolean;
  output: string;               // 子 agent 最终输出（结论文本/JSON）
  sessionDir: string;           // 落盘目录
  exitCode: number;             // kimi 进程退出码（0 = completed）
  elapsedMs: number;
  error?: { code: string; message: string };
}

/** provider 接口（seam：Definition/Provider/Consumer，为 agent-core 预留） */
export interface DelegationProvider {
  readonly kind: "kimi" | "agent-core";   // 本期只实现 kimi
  run(decl: CapabilityDeclaration, task: string, opts: RunOptions): Promise<DelegationResult>;
  listCapabilities(): CapabilityDeclaration[];  // 从声明目录扫描
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const CAPABILITY_ERROR_CODES = {
  UNKNOWN_CAPABILITY: "ERR_CAPABILITY_UNKNOWN_CAPABILITY",   // capability 声明不存在
  KIMI_UNAVAILABLE: "ERR_CAPABILITY_KIMI_UNAVAILABLE",       // kimi CLI 不可执行
  TIMEOUT: "ERR_CAPABILITY_TIMEOUT",                          // 委派超时
  DELEGATION_FAILED: "ERR_CAPABILITY_DELEGATION_FAILED",      // kimi 非 0 退出
  INVALID_PARAMS: "ERR_CAPABILITY_INVALID_PARAMS",            // 参数校验失败
} as const;
export type CapabilityErrorCode = (typeof CAPABILITY_ERROR_CODES)[keyof typeof CAPABILITY_ERROR_CODES];

/** capability 服务形状（cordis Service，ctx.capabilities——实现见 services/capabilities.ts） */
export interface CapabilitiesService extends Service {
  list(): { name: string; description: string }[];
  load(name: string): CapabilityDeclaration | undefined;
  delegate(task: string, opts: { capability: string; cwd?: string; timeoutMs?: number }): Promise<DelegationResult>;
}

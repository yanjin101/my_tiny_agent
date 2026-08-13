// =============================================================================
// src/develop-service/types.ts — 模块类型单一事实源
// 领域类型（DevelopRunOptions/DevelopStageOptions/DelegateFn/LoadCapabilityFn/
// DevelopService 形状/错误码）取自 design §类型定义（原文落盘，改动须先改 design 再同步本文件）。
// 类型来源：DelegationResult/CapabilityDeclaration/WorkflowDeclaration/WorkflowResult 从
//   ../workflow/types.ts 与 ../capability/types.ts import type；evaluate 类型 = judge-engine
//   evaluateJudge 函数类型（design 原文 typeof evaluateJudge）——均不 import workflow/capability
//   的 runtime/（模块边界 check 强制；type-only import 编译后擦除，无运行时依赖）。
// =============================================================================

import type { Service } from "@deepseek-ai/cordis";

import type { CapabilityDeclaration } from "../capability/types.ts";
import type { evaluateJudge } from "../workflow/judge-engine.ts";
import type { DelegationResult, WorkflowDeclaration, WorkflowResult } from "../workflow/types.ts";

/** develop 服务运行选项（对齐 WorkflowExecutorOptions 子集 + workflow 选择） */
export interface DevelopRunOptions {
  /** workflow 名（默认 "develop"）——复用 workflow-loader.loadWorkflow */
  workflow?: string;
  /** workflow 声明目录（默认 workflow-loader DEFAULT_WORKFLOWS_DIR——CLI 消费时透传 CliOptions.workflowDir） */
  workflowDir?: string;
  /** 任务实例文件路径（--instance 透传——注入每步 task 上下文块） */
  instance?: string;
  /** 整体超时毫秒（透传 executor） */
  timeoutMs?: number;
  /** 工作目录（透传 executor；默认 process.cwd()） */
  cwd?: string;
  /** 测试注入：委派函数（默认同进程 capability 服务 delegate——executor 惰性 ctx 装配） */
  delegate?: DelegateFn;
  /** 测试注入：判据求值器（默认 judge-engine evaluateJudge） */
  evaluate?: typeof evaluateJudge;
  /** 测试注入：capability 声明加载器（默认同进程 capability 服务 load——executor 惰性 ctx 装配） */
  loadCapability?: LoadCapabilityFn;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

/** 单步推进选项 = run 选项 + 起始步骤 id */
export interface DevelopStageOptions extends DevelopRunOptions {
  /** 起始步骤 id（透传 executor startStep——之前步骤标 skipped） */
  step: string;
}

/** 委派函数类型（复用 workflow types——不 import workflow runtime/） */
export type DelegateFn = (capability: string, task: string, opts: { cwd: string }) => Promise<DelegationResult>;
/** capability 声明加载函数（复用 workflow types——delegate 前能力断言用） */
export type LoadCapabilityFn = (name: string) => CapabilityDeclaration | undefined;

/** develop 服务形状（cordis Service——ctx.develop，实现见 services/develop.ts） */
export interface DevelopService extends Service {
  run(opts?: DevelopRunOptions): Promise<WorkflowResult>;
  stage(opts: DevelopStageOptions): Promise<WorkflowResult>;
  listWorkflows(): WorkflowDeclaration[];
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const DEVELOP_ERROR_CODES = {
  UNKNOWN_WORKFLOW: "ERR_DEVELOP_UNKNOWN_WORKFLOW",       // workflow 声明不存在
  INVALID_OPTIONS: "ERR_DEVELOP_INVALID_OPTIONS",         // 参数校验失败（如 stage 缺 step）
  DELEGATION_FAILED: "ERR_DEVELOP_DELEGATION_FAILED",     // 委派失败（透传 delegate 结果——非基础设施异常）
} as const;
export type DevelopErrorCode = (typeof DEVELOP_ERROR_CODES)[keyof typeof DEVELOP_ERROR_CODES];

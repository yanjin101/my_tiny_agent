// =============================================================================
// src/develop-service/services/develop.ts — DevelopService（cordis Service，ctx.develop）
// 三件套：
//   - Service 子类 + super(ctx, "develop") 注册服务（cordis-tutorial 三形态之一：类插件）
//   - declare module "@deepseek-ai/cordis" 类型合并——ctx.develop 在各处通过类型检查
//   - ctx.plugin(DevelopService) 挂载（见 index.ts apply）
// 复用边界（薄服务壳，零重复实现——plan 44 死代码教训）：
//   - run/stage：workflow-loader.loadWorkflow（缺省 develop）→ workflow-executor.executeWorkflow
//     （透传 cwd/timeoutMs/instance/startStep/delegate/loadCapability/evaluate/log）
//   - listWorkflows：复用 workflow-loader.listWorkflows
//   - 委派/能力加载默认路径：executor 既有惰性 ctx 机制（getCapabilitiesCtx → ctx.capabilities
//     delegate/load）——不传 delegate/loadCapability 时 executor 自己装配 capability 插件，
//     本服务不透传 executor 私有函数（不 import 其内部实现细节）
// 测试注入：delegate/evaluate/loadCapability 经 DevelopRunOptions 透传 executor（mock 替身，
//   不真实调 kimi——与 capability/workflow 测试同模式）。
// Scope：DevelopService = App（cordis ctx 管理生命周期，进程内无状态持有；不持有会话状态）。
// =============================================================================

import { Service, type Context } from "@deepseek-ai/cordis";

import { executeWorkflow } from "../../workflow/workflow-executor.ts";
import { DEFAULT_WORKFLOWS_DIR, listWorkflows, loadWorkflow } from "../../workflow/workflow-loader.ts";
import { WORKFLOW_ERROR_CODES } from "../../workflow/types.ts";
import { DEVELOP_ERROR_CODES, type DevelopRunOptions, type DevelopStageOptions } from "../types.ts";
import type { WorkflowDeclaration, WorkflowResult } from "../../workflow/types.ts";

declare module "@deepseek-ai/cordis" {
  interface Context {
    develop: DevelopService;
  }
}

/** 抛带错误码的异常（CLI 层 catch 转 error 响应） */
function withCode(code: string, message: string): Error {
  const e = new Error(message);
  (e as { code?: string }).code = code;
  return e;
}

/** 加载 workflow 声明（缺省 develop + 缺省目录）——不存在 → ERR_DEVELOP_UNKNOWN_WORKFLOW；
 *  存在但解析/校验失败（loader 抛裸 Error）→ 包 WORKFLOW INVALID_DECLARATION（fail-loud 声明即契约） */
function resolveDeclaration(opts: DevelopRunOptions): WorkflowDeclaration {
  let decl: WorkflowDeclaration | undefined;
  try {
    decl = loadWorkflow(opts.workflow ?? "develop", opts.workflowDir ?? DEFAULT_WORKFLOWS_DIR);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw withCode(WORKFLOW_ERROR_CODES.INVALID_DECLARATION, message);
  }
  if (decl === undefined) {
    throw withCode(DEVELOP_ERROR_CODES.UNKNOWN_WORKFLOW, `workflow 不存在: ${opts.workflow ?? "develop"}（list 查看可用 workflow）`);
  }
  return decl;
}

/** develop 服务（ctx.develop：run/stage/listWorkflows）——cordis Service 子类即类插件；与 types.ts
 *  interface DevelopService 同名声明合并（实例类型 = interface 签名 + class 实现，capability 同模式） */
export class DevelopService extends Service {
  constructor(ctx: Context) {
    super(ctx, "develop");
  }

  /** 执行开发流程（默认 workflow=develop）：加载声明 → executeWorkflow（复用 executor 编排/注入/判据/路由） */
  async run(opts: DevelopRunOptions = {}): Promise<WorkflowResult> {
    const decl = resolveDeclaration(opts);
    return executeWorkflow(decl, {
      cwd: opts.cwd,
      timeoutMs: opts.timeoutMs,
      instance: opts.instance,
      delegate: opts.delegate,
      loadCapability: opts.loadCapability,
      evaluate: opts.evaluate,
      log: opts.log,
    });
  }

  /** 单步推进：run + step（起始步骤透传 executor startStep——之前步骤标 skipped，复用 plan 43 已实现语义） */
  async stage(opts: DevelopStageOptions): Promise<WorkflowResult> {
    // 显式校验（TS 类型强制必填，但运行时 JS 调用方漏传 undefined → 防 startStep 静默降级为 run 从头全跑）
    if (opts.step === undefined || opts.step.length === 0) {
      throw withCode(DEVELOP_ERROR_CODES.INVALID_OPTIONS, "stage 需要 step 参数");
    }
    const decl = resolveDeclaration(opts);
    return executeWorkflow(decl, {
      cwd: opts.cwd,
      timeoutMs: opts.timeoutMs,
      instance: opts.instance,
      startStep: opts.step,
      delegate: opts.delegate,
      loadCapability: opts.loadCapability,
      evaluate: opts.evaluate,
      log: opts.log,
    });
  }

  /** 列出 workflows/ 目录全部声明（复用 workflow-loader） */
  listWorkflows(): WorkflowDeclaration[] {
    return listWorkflows(DEFAULT_WORKFLOWS_DIR);
  }
}

// =============================================================================
// src/workflow/commands/run.ts — 执行 workflow 命令
// --file（workflow 名或声明路径）→ 装配 develop 服务 + capability 服务两插件（plan 46 消费链拍板）
//   → 名字形式走 ctx.develop.run（复用 executor 编排：委派 capability 服务 + 判据 + 分支路由）；
//   路径形式保留直接 executeWorkflow 旁路（develop 服务按 design 只服务 workflow 名）
//   → 结构化结论（ok/meta/steps/stopReason）+ 落盘 {stateDir}/{run-ts}/（result.json + 声明副本）
// --step <阶段>（plan 49）= 单步门禁：只验证该步（self 跑 judge / delegate 委派+判据），跑完即停不连锁——
//   名字/路径形式统一走 executeWorkflow 直连 { startStep: <阶段>, singleStep: true }（develop 服务 stage
//   不透传 singleStep——plan 49 边界不改 develop-service，故 --step 时绕开 develop.stage；无 --step 的
//   名字形式仍走 develop.run，连锁跑到 done）
// 错误路径错误码（命令面不变——对外保持 ERR_WORKFLOW_*）：声明不存在（UNKNOWN_WORKFLOW）/
//   声明解析失败（INVALID_DECLARATION）/ 起始步骤不存在（UNKNOWN_STEP）/
//   判据引擎异常（JUDGE_FAILED，fatal 透传）；develop 服务层错误码（ERR_DEVELOP_*）经
//   normalizeDevelopCode 归一化到 CLI 契约
// =============================================================================

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";

import { Context } from "@deepseek-ai/cordis";

import { CapabilitiesService } from "../../capability/index.ts";
import { DevelopService, DEVELOP_ERROR_CODES, type DevelopRunOptions } from "../../develop-service/index.ts";
import { err, ok } from "../output.ts";
import { loadWorkflow, parseWorkflow } from "../workflow-loader.ts";
import { executeWorkflow } from "../workflow-executor.ts";
import { WORKFLOW_ERROR, WORKFLOW_ERROR_CODES, type CliCommand, type WorkflowDeclaration, type WorkflowResult } from "../types.ts";

/** 当前时间戳（run 落盘目录名用，秒级） */
function nowStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

  const resolveDeclaration = (file: string, workflowDir: string): WorkflowDeclaration => {
    const isPath = isPathLike(file);
    if (!isPath) {
      const decl = loadWorkflow(file, workflowDir);
      if (decl === undefined) {
        const e = new Error(`workflow 不存在: ${file}（list 查看可用 workflow）`);
        (e as { code?: string }).code = WORKFLOW_ERROR_CODES.UNKNOWN_WORKFLOW;
        throw e;
      }
      return decl;
    }
    const abs = isAbsolute(file) ? file : join(process.cwd(), file);
    if (!existsSync(abs)) {
      const e = new Error(`声明文件不存在: ${file}`);
      (e as { code?: string }).code = WORKFLOW_ERROR_CODES.UNKNOWN_WORKFLOW;
      throw e;
    }
    return parseWorkflow(readFileSync(abs, "utf-8"), basename(abs, ".md"));
  };

/** --file 值是否按路径解析（与 resolveDeclaration 的 isPath 判定一致） */
function isPathLike(file: string): boolean {
  return file.includes("/") || file.includes("\\") || file.endsWith(".md");
}

/** develop 服务错误码 → CLI 契约错误码（命令面不变——run 对外错误码保持 ERR_WORKFLOW_*） */
function normalizeDevelopCode(code: string): string {
  switch (code) {
    case DEVELOP_ERROR_CODES.UNKNOWN_WORKFLOW:
      return WORKFLOW_ERROR_CODES.UNKNOWN_WORKFLOW;
    case DEVELOP_ERROR_CODES.INVALID_OPTIONS:
      return WORKFLOW_ERROR_CODES.INVALID_PARAMS;
    default:
      // 兜底：未映射的 ERR_DEVELOP_* 一律归 WORKFLOW_ERROR（不透漏服务层错误码到 CLI 命令面）
      return code.startsWith("ERR_DEVELOP_") ? WORKFLOW_ERROR : code;
  }
}

/** run 命令（执行 workflow——返回结构化进度/结论 JSON + 落盘目录） */
export function runCommand(): CliCommand {
  return {
    name: "run",
    description: "执行 workflow——加载声明 → 逐步骤推进（委派 capability 服务 + 判据 + 分支路由）→ 结构化进度/结论 JSON + 落盘 .mypi/workflow/{run-ts}/",
    params: {
      type: "object",
      properties: {
        file: { type: "string", description: "workflow 名（如 develop）或声明文件路径" },
        instance: { type: "string", description: "任务实例文件路径（可选）——执行器读取内容/路径，注入每步委派 task 上下文块（plan 45）" },
        step: { type: "string", description: "单步门禁——只验证该步判据/委派（该步之前标 skipped），跑完即停不连锁跑后续" },
        "timeout-ms": { type: "string", description: "整体超时毫秒（默认无）" },
      },
      required: ["file"],
    },
    handler: async (ctx) => {
      const file = ctx.flags["file"] ?? ctx.positionals[0];
      if (file === undefined || file.length === 0) {
        return err(WORKFLOW_ERROR_CODES.INVALID_PARAMS, "run 需要 --file <workflow 名或声明路径>");
      }
      const timeoutRaw = ctx.flags["timeout-ms"];
      let timeoutMs: number | undefined;
      if (timeoutRaw !== undefined) {
        timeoutMs = Number(timeoutRaw);
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
          return err(WORKFLOW_ERROR_CODES.INVALID_PARAMS, `--timeout-ms 必须是正数（收到 ${timeoutRaw}）`);
        }
      }
      const startStep = ctx.flags["step"];
      const instance = ctx.flags["instance"];

      // 进程内装配 develop 服务 + capability 服务两插件（同 ctx 共存——plan 46 消费链拍板：
      // CLI 薄壳装配，run/stage 命令调服务方法，命令面不变）
      const cordisCtx = new Context();
      await cordisCtx.plugin(CapabilitiesService);
      await cordisCtx.plugin(DevelopService);

      // 执行：--step 存在 = 单步门禁（plan 49）——名字/路径形式统一直接 executeWorkflow 直连
      //   （{ startStep, singleStep: true } 跑完即停不连锁；develop 服务 stage 不透传 singleStep——
      //   plan 49 边界不改 develop-service，故 --step 时绕开 develop.stage）；
      // 无 --step：路径形式 → executeWorkflow 旁路；名字形式 → ctx.develop.run（连锁跑到 done）
      let result: WorkflowResult;
      if (isPathLike(file) || startStep !== undefined) {
        // 加载声明（解析/校验失败 → 带码错误，fail-loud）
        let decl: WorkflowDeclaration;
        try {
          decl = resolveDeclaration(file, ctx.workflowDir);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : WORKFLOW_ERROR_CODES.INVALID_DECLARATION;
          return err(code, message);
        }

        // 执行（委派/判据/断言/注入异常 → fatal 穿透到 CLI 层）
        result = await executeWorkflow(decl, {
          cwd: process.cwd(),
          ...(startStep !== undefined ? { startStep, singleStep: true } : {}),
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
          ...(instance !== undefined && instance.length > 0 ? { instance } : {}),
          delegate: ctx.delegate,
          loadCapability: ctx.loadCapability,
          log: ctx.log,
        });
      } else {
        const runOpts: DevelopRunOptions = {
          workflow: file,
          workflowDir: ctx.workflowDir,
          cwd: process.cwd(),
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
          ...(instance !== undefined && instance.length > 0 ? { instance } : {}),
          delegate: ctx.delegate,
          loadCapability: ctx.loadCapability,
          log: ctx.log,
        };
        try {
          result = await cordisCtx.develop.run(runOpts);
        } catch (e) {
          // 兜底码对齐 dispatchCommand（裸 Error 无码 → ERR_WORKFLOW——委派通道异常 fatal 透传）
          const message = e instanceof Error ? e.message : String(e);
          const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : WORKFLOW_ERROR;
          // 服务层错误码归一化到 CLI 契约（命令面不变——对外保持 ERR_WORKFLOW_*）
          return err(normalizeDevelopCode(code), message);
        }
      }

      // 落盘 {stateDir}/{run-ts}/：result.json + 声明副本（可追溯）
      const runDir = join(ctx.stateDir, nowStamp());
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, "result.json"), JSON.stringify(result, null, 2), "utf-8");
      try {
        // 声明副本（best-effort）：--file 名 → {workflowDir}/{name}.md；路径 → 原路径
        const declPath = isPathLike(file) ? (isAbsolute(file) ? file : join(process.cwd(), file)) : join(ctx.workflowDir, `${file}.md`);
        if (existsSync(declPath)) writeFileSync(join(runDir, "declaration.md"), readFileSync(declPath, "utf-8"), "utf-8");
      } catch {
        // 声明副本写失败 best-effort——不掩盖执行结果
      }

      return ok({ ...result, runDir });
    },
  };
}

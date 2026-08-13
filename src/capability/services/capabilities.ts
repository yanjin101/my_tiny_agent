// =============================================================================
// src/capability/services/capabilities.ts — CapabilitiesService（cordis Service，ctx.capabilities）
// 三件套：
//   - Service 子类 + super(ctx, "capabilities") 注册服务（cordis-tutorial 三形态之一：类插件）
//   - declare module "@deepseek-ai/cordis" 类型合并——ctx.capabilities 在各处通过类型检查
//   - ctx.plugin(CapabilitiesService) 挂载（见 index.ts apply）
// 方法职责（单一职责，逻辑下沉 runtime/）：
//   - list()/load() 复用 runtime/capability-loader（读 runtime/capabilities/*.md）
//   - delegate() 复用 runtime/KimiProvider（spawn kimi --agent-file <decl> -p "<task>"）
// 测试注入：provider（DelegationProvider，默认 KimiProvider）——服务测试 mock 委派，不真实调 kimi。
// Scope：CapabilitiesService = App（cordis ctx 管理生命周期，进程内无状态持有；provider 无状态纯函数）。
// =============================================================================

import { Service, type Context } from "@deepseek-ai/cordis";

import { listCapabilities, loadCapability } from "../runtime/capability-loader.ts";
import { KimiProvider } from "../runtime/kimi-provider.ts";
import { CAPABILITY_ERROR_CODES, type CapabilityDeclaration, type DelegationProvider, type DelegationResult } from "../types.ts";

declare module "@deepseek-ai/cordis" {
  interface Context {
    capabilities: CapabilitiesService;
  }
}

export interface CapabilitiesServiceOptions {
  /** 测试注入：委派 provider（默认 KimiProvider） */
  provider?: DelegationProvider;
}

/** capability 服务（ctx.capabilities：list/load/delegate）——cordis Service 子类即类插件 */
export class CapabilitiesService extends Service {
  private readonly provider: DelegationProvider;

  constructor(ctx: Context, options: CapabilitiesServiceOptions = {}) {
    super(ctx, "capabilities");
    this.provider = options.provider ?? new KimiProvider();
  }

  /** 列出 runtime/capabilities/ 声明的 profile（name/description） */
  list(): { name: string; description: string }[] {
    return listCapabilities().map((c) => ({ name: c.name, description: c.description }));
  }

  /** 加载 capability 声明（不存在 → undefined） */
  load(name: string): CapabilityDeclaration | undefined {
    return loadCapability(name);
  }

  /** 委派执行：复用 runtime/KimiProvider spawn kimi → DelegationResult（未知能力名 → error） */
  async delegate(task: string, opts: { capability: string; cwd?: string; timeoutMs?: number }): Promise<DelegationResult> {
    const decl = loadCapability(opts.capability);
    if (decl === undefined) {
      return {
        ok: false,
        output: "",
        sessionDir: "",
        exitCode: -1,
        elapsedMs: 0,
        error: {
          code: CAPABILITY_ERROR_CODES.UNKNOWN_CAPABILITY,
          message: `capability 不存在: ${opts.capability}（list 查看可用 capability）`,
        },
      };
    }
    return this.provider.run(decl, task, { cwd: opts.cwd, timeoutMs: opts.timeoutMs });
  }
}

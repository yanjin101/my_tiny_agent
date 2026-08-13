# judge-service — judge 验证 cordis 服务插件

> 创建日期: 2026-08-14 07:30
> 场景: cordis 插件生态第三个成员——把"验证裁决"（judge：委派验证 capability 做 LLM 裁决 + 二次解析裁决 JSON {ok, reason}）从 judge-engine 内联逻辑包成 JudgeService 服务插件，judge-engine 的 judge 分支改调服务（单一实现消内联）。外部主体对模块的认知（内部自我认知见 `agent.md`，过程记忆见 `devlog.md`）。

## 定位（一句话）

验证裁决的 cordis 服务插件：`apply(ctx)` 注册 `ctx.judge` 服务——`judge(task, opts)` 委派验证 capability（LLM 裁决）+ 二次解析裁决 JSON（复用 judge-engine 的 parseJudgeVerdict），返回结构化裁决结论 `{ok, reason}`。judge-engine 的 judge 判据分支改调本服务（单一实现），消费方 `ctx.plugin(JudgeService)` 即用。

## 领域设计（placement tree）

- `domain: judge-service（App 级服务，无状态持有）`
- `serves`：workflow 判据引擎（judge 分支改调 ctx.judge）；未来主 agent / develop-service 进程内装配
- `exposes`：
  - `apply(ctx)` — 注册 ctx.judge（cordis Service）
  - `ctx.judge.judge(task, opts)` — 委派验证 capability + 裁决解析（LLM 裁决 → parseJudgeVerdict）→ JudgeVerdict {ok, reason}
- `depends`：@deepseek-ai/cordis、workflow 模块（import services + types——parseJudgeVerdict 导出复用）、capability 服务（ctx.capabilities.delegate 经惰性 ctx 默认路径）；**不 import** workflow/capability 的 runtime/（模块边界 check 强制）

## 暴露端点白名单（服务方法）

| 方法 | 形态 | 参数 | 说明 |
|------|------|------|------|
| `ctx.judge.judge(task, opts)` | cordis 服务方法 | `task: string` + `{capability, cwd?, timeoutMs?, delegate?}` | 委派验证 capability（LLM 裁决）→ 二次解析裁决 JSON `{ok, reason}` → JudgeVerdict；委派通道层失败（error/ok=false）→ `{ok:false}` fail 裁决（非 throw）；裁决契约破坏（空/非 JSON）→ throw（fatal） |

> capability 缺失/空白 → throw ERR_JUDGE_INVALID_OPTIONS。**裸能力 wrap**：验证 capability 名经 opts.capability 注入，委派实现由 capability 模块内部定位。

## 复用边界（零重复实现——plan 44 死代码教训）

- **裁决解析** = judge-engine 的 `parseJudgeVerdict`（导出复用，不重写）
- **委派** = capability 服务（ctx.capabilities.delegate）——经惰性 ctx 默认路径（不传 delegate 时自装配）
- **judge-engine 改调**：judge-engine 的 judge 分支调 `ctx.judge.judge()`（经 JudgeEngineOptions.judgeService 注入 seam；默认 resolveJudgeService 惰性 ctx 装配）——单一实现消内联
- 测试注入 seam：delegate/judgeService 经 options 透传（不真实调 kimi）

## 模块间接线（谁连谁）

```text
workflow 判据引擎 judge-engine（judge 分支）
  └─ ctx.judge.judge(task, {capability, cwd})   # 经 JudgeEngineOptions.judgeService 注入 seam（默认惰性 ctx 装配）
      └─ JudgeService.judge
          ├─ 委派 → ctx.capabilities.delegate（KimiProvider → 子 agent 验证执行）
          └─ 解析 → judge-engine.parseJudgeVerdict（裁决 JSON {ok, reason} → JudgeVerdict）
      └─ judge-engine 映射 passed/fail（verdict.ok）——语义与改调前完全一致
```

## 语义零变化（改调保障）

- **委派通道层失败**（delegate 返回 error/ok=false）→ JudgeService 返回 `{ok:false}` fail 裁决（非 throw）→ judge-engine 映射 fail（非异常）
- **裁决契约破坏**（空/非 JSON）→ parseJudgeVerdict throw → JudgeService 包 ERR_JUDGE_VERDICT_INVALID 透传 throw → judge-engine 包 JUDGE_FAILED（fatal）
- 存量 judge 判据测试（pass/fenced/fail/err 四路径 + 契约破坏 + 委派异常）53 回归全绿验证

## 边界（不属于本模块）

- 裁决解析逻辑实现（judge-engine 的 parseJudgeVerdict——本模块导出复用不重写）
- 判据引擎确定性分支（file/grep/cmd——judge-engine 职责，本模块只接 judge 分支）
- 委派实现（capability 模块职责——KimiProvider）
- goal 集成 / 后台长跑 / 审批
- verifier capability 声明创建（judge 委派目标由 workflow 声明引用，当前 capabilities/ 无 verifier.md——声明属能力面，不在本服务范围；测试用 mock delegate）

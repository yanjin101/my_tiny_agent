# agent.md: hooks（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是 Hook 系统（observe-only 程序化事件订阅）——hook 绑定 AgentEvent，事件触发时执行 handler.mjs 做副作用观察，为 agent 运行时提供程序化观测。给开发本模块的 AI：先读本文件，再读 spec §约束（三条硬语义不可违背）。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/hooks.md`（约束/决策表/Scope 原语——本文件引用不复制）
> 关联 README: `src/hooks/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| HookRegistry（registry.ts） | App（装配层单例） | `Map<name::event>` 已注册 hook 集；index.ts 创建，进程生命周期 |
| HookBridge（bridge.ts） | Agent（每次接线一个） | agent.subscribe 订阅 AgentEvent；evt_N 递增 id + 超时/失败隔离；unsubscribe 结束 |
| CompatDispatcher（compat.ts） | Agent（随会话） | 兼容事件映射层（UserPromptSubmit/Stop 显式驱动）；sessionId 注入 |
| loader/events 纯函数 | App（无状态） | 扫描/解析/事件派生，无持有状态（实现细节） |

> 明细见 spec §生命周期 + design §2；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**内部 hook** → `.agents/skills/mypi-hooks/{name}/`（hook.md + handler.mjs），loader 自动扫描注册——不碰本模块代码
- 新增**双端兼容 hook** → 同目录，On 节声明 `COMPAT_EVENT_NAMES`（UserPromptSubmit/Stop），compat.ts 驱动
- 新增**事件** → 事件源是 `src/types.ts` 的 AgentEvent（agent.ts 发射），events.ts 从 type 派生不硬编码；非 AgentEvent 事件名必须进 COMPAT_EVENT_NAMES 白名单
- 接线点唯一：`src/index.ts`（loadHooks → register → createHookBridge + createCompatDispatcher），agent.ts 主循环零改动
- 含 install.mjs 的外部 hook → loader 自动 skipped（kimi-code 运行时驱动），本模块不加载

> 接口签名以 `src/hooks/types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. observe-only 硬约束：handler 只读事件做副作用，不拦截/不阻断/不注入上下文（可阻断化仅 spec 待办登记、未实施，勿提前加阻断 API）
2. 不修改 agent.ts 主循环——接线只经 `Agent.subscribe()`（agent.ts:39），事件发射现状不变
3. 新增 hook 必须含 handler.mjs——纯文档目录报 `ERR_HOOK_HANDLER_MISSING`（没有 handler 是 skill 不是 hook）
4. hook.md 头部必须含 创建日期 + 场景（doc-completeness）；禁止 `## Check`/`## Action`/`## Gate`（v1 阻断语义残留）
5. 事件名与 AgentEvent type 严格一致——新增事件先改 src/types.ts 的 AgentEvent；未知事件名报 `ERR_HOOK_UNKNOWN_EVENT`
6. On 节每行一个事件，多事件展开为 `name::event` 共存（registry key）；matcher 格式 `<pattern>` 或 `<pattern>@<field>`，field 仅限 loader.ts MATCHABLE_FIELDS（toolName/content/tokenType/result/message）
7. handler 命名导出 `handle(hookEvent, ctx)`，动态 import 加载；抛错/超时（默认 5s）只记录不冒泡（bridge executeHook）
8. 接线义务：src/index.ts 必须接线（loadHooks + createHookBridge + createCompatDispatcher）——未接线 = 未完成交付（v2 死代码教训，spec 约束 4）
9. 双端兼容 hook：handler 双模式单文件（mypi 端 import 导出 handle / kimi-code 端 CLI 拉起读 stdin）；mypi 端 Stop 只记录不阻断（observe-only）
10. 错误码 `ERR_HOOK_*` 前缀（types.ts HookErrorCode）
11. 单一事实源：同一事件最多一份记录落盘——hook 副作用先查已有落盘（记忆层 wire/sqlite、可观测层 traces）再写，禁止重复格式（spec 约束 5）

## 文档地图

- spec: `project_develop_docs/specs/modules/hooks.md`（约束/事件清单/决策表/待办）
- design: `project_develop_docs/designs/hooks.md`（接线架构 + trace 解耦 + 双端兼容）
- README: `src/hooks/README.md`（外部认知 + 判别规则 + 接线示例）
- 测试: `src/hooks/hooks.test.ts`（loader/registry/bridge/compat）
- hook 目录: `.agents/skills/mypi-hooks/`（overseer / trace / compliance-self-check）

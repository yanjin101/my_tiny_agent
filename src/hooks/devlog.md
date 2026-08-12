# devlog: hooks（模块过程记忆——决策/坑/演进/未决）

> 本文件是 hooks 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **可阻断化待办（未实施，仅登记）**：spec §待办登记（2026-08-04），未来演进方向非当前规格——observe-only 硬约束下**勿提前加阻断 API**；实施前需走 spec → design → plan 并重新评估 v3 约束 1/3。

## 决策记录

- **observe-only 三条硬语义**（不可违背）：①只观察事件做副作用，不拦截/不阻断/不注入模型上下文；②程序化订阅——hook 必须有 handler.mjs（没有 handler 的 `.hook.md` 是 skill 不是 hook）；③零侵入——经 `Agent.subscribe()` 接线（bridge.ts），agent.ts 主循环零改动。
- **v3 双端兼容**（2026-08-02）：mypi 内部 hook 与 kimi-code 外部 hook 不再互斥——双模式单文件 handler（mypi 端 import 导出 handle / kimi-code 端 CLI 拉起读 stdin）；COMPAT_EVENT_NAMES 白名单（UserPromptSubmit/Stop）。
- **On 节 v3 多事件**：每行一个事件（可带 `pattern@field` matcher），多事件展开为 `name::event` 共存（registry key）。
- **接线义务在 src/index.ts**（spec 约束 4）：loadHooks + createHookBridge + createCompatDispatcher 必须接线——未接线 = 未完成交付（v2 死代码教训程序化登记）。
- **单一事实源**（spec 约束 5）：同一事件最多一份记录落盘——hook 副作用先查已有落盘（wire/sqlite、traces）再写，禁止重复格式。

## 坑记录

- **坑：hook 系统 v2 死代码教训**：实现完成但未接线 = 未完成交付——spec 约束 4 登记程序化强制（接线义务）。
- **坑：v1 阻断语义残留**：hook.md 禁止 `## Check`/`## Action`/`## Gate`（v1 阻断语义残留）——observe-only 定位下会误导实现（关联旧 mypi 2026-07-30 stop-hook-block postmortem）。

## 演进里程碑

- **2026-08-10**：agent.md 创建（agent-md rollout，plan 17/18 批次）
- **2026-08-08（plan 01）**：随 agent 核心从 mypi 移植（bridge/compat/loader/registry/events + `.agents/skills/mypi-hooks`，装配层 src/index.ts 接线）
- **2026-07-23 ~ 08-02（旧 mypi）**：hook 系统 v1/v2 → v3 重构（接线 + 可观测性解耦 + 双端兼容，postmortem-hooks-v3 2026-08-02；P1 实施，P2–P5 待续）

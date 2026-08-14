# Review: brain-tool-schema-description（plan 55 cu_act 工具语义注入）

> 创建日期: 2026-08-15 15:10
> 场景: plan 55（cu_act 工具描述注入引擎完整 schema——大脑决策不猜参数）实施后的对抗式审查。审查人 = openhandstools-reviewer（独立于实现认知）+ 主 agent 修复跟进。

## 审查对象

- spec: `project_develop_docs/specs/computer-use/brain-tool-schema-description.md`（决策表 5 条）
- 实现：`src/openhands-tools/brain-link.ts` + `types.ts` + `brain-link.test.ts` / `src/screen-tools/types.ts` + `screen-bridge.ts` + `screen-tools.test.ts`（plan 55 增量）

## 审查发现（分级 + 处置）

### 🔴 阻塞违规（2 项，已修）

| # | 发现 | spec 对照 | 处置 |
|---|------|----------|------|
| 🔴-1 | **决策 5「校验 + 描述同源」在 brain-link 进程未落地**——`cacheScreenToolSchemas` 只在 `ScreenMcpBridge.listTools` 填充，brain-link 进程（独立进程）从不实例化 ScreenMcpBridge → `getScreenToolSchema` 恒回退静态镜像，校验与描述两套投影（违反"不维护两份 schema 投影"）；代码注释「描述与校验同源」为假陈述 | spec:42 决策 5 | ✅ 已修：`ensureScreenToolSchemas` 拉取成功后调 `cacheScreenToolSchemas(schemas)`（同进程共享投影缓存——校验走完整 schema）+ 修注释 |
| 🔴-2 | **http 生产模式启动预热与 spec「惰性加载无启动时序依赖」+「失败后下次重试不永久降级」冲突**——启动 `await bs.buildToolsList()` 阻塞依赖 8123（≤30s 超时）+ 启动失败进程内永久降级（http tools/list 静态快照，重试分支只执行一次即失效） | spec:15 功能范围 2 + design:98 缓存生命周期 | ✅ 已修：http tools/list 改**惰性 provider**（`tools: () => bs.buildToolsList()`）——http-mcp.ts 支持 tools 为函数（每请求新建 McpServer 时动态求值），无启动预热，失败下次请求重试不永久降级 |

### 🟡 建议违规（2 项，已修）

| # | 发现 | 处置 |
|---|------|------|
| 🟡-1 | 单测「tools/list 暴露 cu_* 四件套」未注入 screenTools → 直连真实 8123（违反"brain-link 测试零外部依赖"；8123 挂起可阻塞 ≤60s） | ✅ 已修：注入 `screenTools: { call, listTools: async () => null }`（降级路径，消除环境耦合） |
| 🟡-2 | screen-tools/README.md 未同步 plan 55（plan Step 4 要求） | ✅ 已修：核心 API 节补 `getScreenToolSchema` 完整投影语义 + `cacheScreenToolSchemas`/`resetScreenToolSchemaCache` |

### 💭 小问题（已评估，不阻塞）

- 💭-1 缓存层级文档不一致（plan/design 写"模块级"，实现为实例级——生产单实例等价、测试隔离更干净，合理精化）：plan/design 措辞已由主 agent 在文档同步时对齐
- 💭-2 注释误导（types.ts「未提供 → 不真连 8123」对默认 caller 不成立）：语义无害，保留
- 💭-3 8123 http 层丢参数级 description（http-mcp jsonSchemaToZodShape `z.any()` 序列化丢参数描述——工具级描述够 cu_act 注入用，spec 目标达成）：注记，非阻塞
- 💭-4/💭-5 cosmetic（null 类型冗余 / 未校验 13 工具齐全）：不修（防御性过度）

## Spec 对照结论

- 决策 1（问题定性=工具描述不清晰）✓ / 决策 2（注入方式=string+description 内联）✓ / 决策 3（数据源=tools/list 运行时拉取 + 惰性缓存）✓（🔴-2 修复后 http 模式也满足）/ 决策 4（降级语义=纯枚举名不阻断）✓ / 决策 5（校验+描述同源）✓（🔴-1 修复后）
- scope creep：无（Out of Scope 各项未触碰）
- 契约消费方核验：8123 入口 `bridge.listTools()` 白名单过滤后带 description 完整 schema 暴露 ✓；`dispatchSingleAction` 校验消费形态经 🔴-1 修复后与描述同源 ✓

## 合规确认

- module-boundaries ✓（无 src/screen-mcp import；openhands-tools → screen-tools import 有先例）
- 零新依赖 ✓ / 门面单向 ✓ / 无 resetTaskState ✓
- 测试：brain-link 26 + screen-tools 35 + e2e-mcp 32 + brain-inject 6 全绿；npm test / typecheck / check --strict 全绿

## 结论

**通过（2 🔴 已修 + 2 🟡 已修）**——修复后 `npm test`（EXIT=0）+ `npm run check -- --strict`（EXIT=0）验证。审查发现的两个 🔴 均为"spec 决策与实现精化冲突"类（非逻辑错误），修复后决策落地完整。

# kimi-code agent-core-v2 规范体系研究报告
> 场景: 研究 kimi-code 官方核心 agent 包的 AGENTS.md 规范体系，作为 mypi 规范管理的对照

> 来源: 源码分析（~/agent/kimi-code，packages/agent-core-v2/）
> 调研日期: 2026-07-31
> 核心发现: kimi-code 规范是三层金字塔（根 AGENTS.md hot-path 总纲 → 包级架构红线速查 → 根级 skill 细则），代码规则靠编译器拒绝/新鲜度测试/lint 强制，但文档自身引用完整性无验证机制（有失效引用）
> 与 mypi 的相关性: 借鉴"规则代码化+测试化"（mypi check CLI 已实现同理念且更集中）；mypi 的 workflow-completeness 恰好覆盖 kimi-code 缺失的文档配套验证

> 分析日期：2026-07-31
> 源码根目录：`~/agent/kimi-code`（packages/agent-core-v2/）
> 研究方式：explore 子 agent 深挖

## 1. 结论速览

kimi-code 的 agent-core-v2 规范是**三层金字塔**：根 AGENTS.md（hot-path 总纲）→ 包级 AGENTS.md（架构红线速查，75 行）→ 根级 skill（完整开发流程细则）+ docs/（门读式参考文档）。最大特点是**代码规则代码化**——编译器拒绝（telemetry 注册）、新鲜度测试（生成清单）、lint 脚本（域分层 import）共同兜底**代码层面**的规则执行。

**关键边界**：这些代码化验证**只覆盖代码规则，不覆盖文档自身的引用完整性**——AGENTS.md 里写的路径/包引用（`plan/PLAN.md`、`kimi-code-mini-bench`）没有机制检查是否真实存在，因此失效了。这恰好是 mypi check CLI 覆盖的层（文档配套/格式验证）。

## 2. 包级 AGENTS.md 内容（75 行，7 个主题）

```
# agent-core-v2 Agent Guide
> 引言：DI Scope 架构移植中，指向 plan/PLAN.md（已失效）
## Scopes               四层 LifecycleScope 架构 + 依赖红线
## Examples             示例迁往 kimi-code-mini-bench（已失效）
## Comment conventions  文件头注释规范（含示例）
## Telemetry            遥测事件注册（编译期强制）
## Persistence          持久化分层（业务域不自实现）
## Conversation undo    撤销协议 + checkpointed model
## Docs                 门读式文档索引
```

核心红线（原文摘录）：
- **依赖红线**（L7）：`Session/Agent never import the Workspace domain`
- **编译期强制**（L39）：`the compiler rejects unregistered event names and any property mismatch at the call site`
- **持久化分层**（L51）：`Business domains do not implement persistence themselves`；Store 按**访问模式**命名（`IAppendLogStore`/`IAtomicDocumentStore`）
- **生成清单**（L73）：`Do not edit by hand; regenerate with pnpm gen:config-manifest` + 新鲜度测试兜底
- **门读式文档**（L68）：`Read before adding any business capability`

## 3. 三层金字塔规范体系

| 层 | 位置 | 职责 |
|----|------|------|
| 根 AGENTS.md | `kimi-code/AGENTS.md`（89 行） | **hot-path 总纲**：项目地图、硬约束、工作流要求；显式指向子包指南（L30 `See packages/klient/AGENTS.md`） |
| 包级 AGENTS.md | `packages/agent-core-v2/AGENTS.md`（75 行） | **架构红线速查**：Scopes/Telemetry/Persistence/undo 协议；不引用根，只引用根级 skill |
| 细则层 | `.agents/skills/agent-core-dev/`（18 文件 skill）+ `docs/`（10 个参考文档） | **完整开发流程**（orient/design/implement/test/verify 五阶段）+ 概念参考 |

**分层更新规则**（根 AGENTS.md:69-73 "Where to Update Instructions"）：
- 全局规则 → 根
- 目录级规则 → 最近的子目录 AGENTS.md

规范实际分散在四处：包级 AGENTS.md + 包 docs/ + 根级 skill + scripts/（规则代码化：`check-domain-layers.mjs` 域分层 lint、`gen-{config,wire,state}-manifest.mts` 生成清单）。

## 4. 落地程度

**高度一致**，但有两处失效引用：
- ✅ src/ 目录与 Scopes 描述吻合（workspace/ 下 11 个域服务全存在）
- ✅ 注释规范示例 `sessionMetadataService.ts` 与规范逐字吻合
- ✅ telemetry 注册 + events.test.ts、生成清单 + gen 脚本全落地
- ⚠️ **失效引用 1**：L3 的 `plan/PLAN.md`、`GAP_ANALYSIS.md` 不存在
- ⚠️ **失效引用 2**：L9 的 `../kimi-code-mini-bench` 包不存在

**教训（精确表述）**：kimi-code 的**代码规则**代码化执行得很好（telemetry 注册被编译器拒绝、生成清单被测试兜底、域分层被 lint 检查），但**文档自身的引用完整性没有任何验证机制**——AGENTS.md 里引用的 `plan/PLAN.md`、`kimi-code-mini-bench` 失效了。这说明：代码化验证覆盖代码层，文档层需要**独立的验证机制**（mypi 的 check CLI 的 workflow-completeness / doc-completeness 正是这类）。

## 5. 与 mypi 对照

| 维度 | kimi-code | mypi | 差距 |
|------|-----------|------|------|
| 规范层级 | 根/包/skill 三层 + 更新规则 | 根 AGENTS.md + skill 按需加载 | 规模不同，mypi 根一份够用 |
| 规则验证 | 编译器拒绝 + 新鲜度测试 + lint 脚本 | **check CLI（6 项检查）** | mypi 更系统（kimi-code 的 lint 分散在 scripts/） |
| 门读式文档 | "Read before..." 标记 | 无 | 可借鉴 |
| 依赖红线 | 显式加粗写进开头 | 无显式模块边界约束 | 可借鉴 |
| 持久化分层 | 业务域不自实现 + 访问模式命名 | memory/trace 各自实现 | 规模小不需要抽象 |
| 规范腐化 | 有失效引用（无验证） | check 的 workflow-completeness 防文档失配 | mypi 占优 |

## 6. 对 mypi 的启示（待定项）

1. **依赖红线显式化** — AGENTS.md 加模块边界约束，如"`subagent-runtime` 不得 import `tui`"、"hook 目录不得被 `src/` 反向依赖"
2. **门读式标记** — 关键文档（如 `specs/modules/hooks.md`、`develop-workflow/hook-spec.md`）加"动手前必读"标记
3. **规则代码化延续** — mypi 已有 check CLI，方向正确；未来规则进 check（如模块依赖检查器）而非纯文档

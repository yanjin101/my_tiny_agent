# 开发实例：develop-workflow skill 降级重写（知识源 + workflow 强制收尾）

> 创建日期: 2026-08-14 16:00
> 场景: 开发流程重构主体完成（plan 43-51 全部闭环：workflow 编排 + capability/develop-service/judge-service 插件 + step 类型化 + 单步门禁 + verifier + 绝对路径，端到端真实可跑）。收尾 10%：skill 阶段文件仍是主 agent 开发主路径（没按"降级为知识源"重写），plan 48 拍板的"skill 降级 + workflow 强制"未完全落地。

## 当前阶段

Orient（实例化）→ **Spec（引用 plan 48 已拍板决策）** → **Implement（主 agent 改文档）** → Verify

## 任务定位（一句话）

把 develop-workflow skill 从"流程主路径"降级为"知识源"：阶段文件（orient/design/implement/test/verify）保留"怎么写"的细则（知识），但阶段推进统一指向 workflow CLI（`workflow run --file develop --step <阶段> --instance <实例文件>`）——主 agent 开发时跑 workflow 门禁推进，skill 只回答"这阶段怎么写"。

## 关键决策/上下文（已拍板，勿重开）

- **skill 降级（plan 48 拍板）**：skill 降级知识源（怎么写 spec/design 细则）+ workflow 负责阶段推进强制（每阶段跑 step 判据门禁）——两存并行职责分工明确
- **强制 workflow（plan 48/49/50 拍板）**：主 agent 每阶段干完跑 `workflow run --file develop --step <阶段> --instance <实例文件>`——self 门禁判据 + implement 委派 + judge 真实裁决
- **重构主体（plan 43-51 闭环）**：workflow 编排 + step 类型化（self/delegate）+ 单步门禁 + {instance_file} + verifier + 绝对路径——机制全部真实可跑（plan 51 全程走门禁验证）

## 本任务判据/验收要点

1. develop-workflow skill 各阶段文件（orient/design/implement/test/verify）头部/推进部分改为指向 workflow CLI（阶段推进不再靠 skill 自觉）
2. skill 保留"怎么写"细则（知识源：spec/design 写作纪律、coder 边界、检查时机五连等）
3. SKILL.md 入口更新：阶段推进 = workflow run 命令，skill = 知识细则
4. AGENTS.md 树 + 术语表同步（skill 降级描述）
5. verify 全绿 + check --strict 全绿

## 待确认项

- [x] skill 阶段文件的"流程推进"部分怎么改——已按倾向落地：保留细则删流程步骤描述，各文件头部加"推进走 workflow"指引
- [x] orient/implement 等阶段的 skill 文件是否保留全部细则——已按倾向落地：保留（task 引用 skill 知识源）

## 参考

- skill 现状：`.agents/skills/develop-workflow/`（SKILL.md + 阶段文件 + 主题文件）
- workflow 声明：`src/workflow/workflows/develop.md`（五步 self/delegate + 判据）
- plan 48 决策：specs/modules/workflow.md §核心决策 11（skill 降级）

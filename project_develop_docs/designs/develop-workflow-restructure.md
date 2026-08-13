# Design: develop-workflow 粒度重构（阶段化 + 红线 + 防腐化）

> 创建日期: 2026-08-13 22:55
> 场景: 用户拍板工作流粒度重构（spec 已确认）——develop-workflow 拆「入口 + 阶段 + 主题」，integration-test-workflow 同拆，消费模式改「入口注入 + 阶段文件按需 Read」，red lines 三层分层。目标终态设计，实施见 plan。
> 关联 spec: `project_develop_docs/specs/develop-workflow-restructure.md`
> 参考: kimi-code `agent-core-dev` skill 体系（调研见 `project_develop_docs/research/2026-08-13-2240-workflow-granularity-refactor.md`）

## 目标结构总览

两个 skill 拆分后形态（消费模式：入口注入 + 阶段文件按需 Read；每阶段文件末尾 `## Red lines (this stage)`）：

```mermaid
flowchart LR
    subgraph develop-workflow
        D_SKILL["SKILL.md 入口 ≤70 行<br/>生命周期图 + 全局红线 + 路由表"]
        D_O["orient.md 任务开始<br/>实例化 + agent.md + 委托"]
        D_D["design.md Spec+Design<br/>写作纪律 + README 三节"]
        D_I["implement.md 实现<br/>coder 边界 + git diff"]
        D_T["test.md 测试<br/>Resolve SUT + 熔断分流"]
        D_V["verify.md 验证<br/>闭环验证 + 检查五连"]
        D_W["doc-writing.md 主题<br/>文档写作全集"]
        D_R["review-check.md 主题<br/>代码/对抗式审查"]
    end
    subgraph integration-test-workflow
        I_SKILL["SKILL.md 入口 ≤45 行<br/>流程骨架 + 熔断红线 + 实例清单"]
        I_C["contract.md 契约阶段<br/>Step0 实例化 + Step1 判据"]
        I_E["execute.md 执行阶段<br/>Step2-4 脚本+实现+自测"]
        I_R["review.md 收尾阶段<br/>Step4.5 复盘 + Step5 回归"]
    end
    D_SKILL --> D_O --> D_D --> D_I --> D_T --> D_V
    D_V -.提交前重扫全局红线.-> D_SKILL
    D_I -.审查时.-> D_R
    I_SKILL --> I_C --> I_E --> I_R
```

## develop-workflow：8 文件内容映射（来源 = 现 SKILL.md 281 行各节，物理搬移 + 少量重写）

| 文件 | 行数预算 | 内容（现 SKILL.md 来源节） |
|------|---------|--------------------------|
| `SKILL.md`（入口） | ≤70 | frontmatter（name/description 更新为"入口 + 按需 Read"语义）+ 生命周期图（Orient→Design→Implement→Test→Verify——每步标注读哪个文件）+ 全局 red lines 10 条（见下）+ workflow 索引（integration-test/bug-fix/e2e-* 路由）+ How to use（"跳到当前阶段读那个文件；提交前重扫全局红线一次"）+ 保留引用：cli-harness-spec.md / hook-spec.md / AI 输出行为约束（3 条，全局通用） |
| `orient.md`（Stage 1 任务开始） | ≤80 | Step 0 任务实例化（instance_workflow/develop/ + 依据实例执行 + 与 plan ticket 粒度互补）+ 进模块先读 agent.md（四种 md 定位）+ 子模块开发委托：① 委托决策表（5 行）+ ② 新模块开发顺序（强制序列 3 步）+ ③ 取证委托判定表（3 行）+ coder 边界条款摘要（细归 implement）+ 与对抗式审查的区别 |
| `design.md`（Stage 2 Spec+Design） | ≤100 | 文档顶部创建日期（doc-completeness 强制）+ Spec 写作纪律（结论非讨论/核心决策登记/测试接缝/决策过程/单一主题/引用而非复制/什么不做）+ Design 写作纪律（终态无噪音/mermaid 硬性/类型先行）+ 模块 README 三节（placement tree/端点白名单/模块间接线 + Scope 归属表 + 触发时机） |
| `implement.md`（Stage 3 实现） | ≤90 | ④ coder 委托边界条款（4 条：只改代码/文档需求回报/主 agent 唯一文档修改方/例外）+ ⑤ 委托验收 git diff 检查（4 步 + 背景）+ 工具选型三方案 + 代码规范（依赖红线 → check/错误码 ERR_XXX/避免硬编码路径，细则引用 AGENTS.md 硬规则） |
| `test.md`（Stage 4 测试） | ≤60 | 测试 Resolve SUT（生产入口解析/依赖注入点/纯函数例外/测试面/单测抓真实形态失效）+ 测试中发现 bug → 退出走 bug-fix-workflow（引用 integration-test-workflow 熔断语义） |
| `verify.md`（Stage 5 验证） | ≤50 | 闭环验证（自测试检查所有原始目标 + check 必须 --strict 判绿）+ 检查时机五连（写完文档立即 check/grep 参考源特征词/checklist 实际核对/三件套对照代码写/改动后全量同步）+ 提交前 checklist（walk 各阶段红线 → 重扫全局红线一次） |
| `doc-writing.md`（主题） | ≤70 | 文档命名与放置表 + 文档引用禁用词豁免用法 + 文档移动/重构纪律（3 条）——现 SKILL.md「文档写作纪律」中不属于 Spec/Design/Plan/README 的散节归拢 |
| `review-check.md`（主题） | ≤90 | 代码审查（触发时机/5 支柱/分级处置）+ 对抗式审查（触发/开法 new 不 resume/维度/结果处置/依据）+ Agent 职责路由（模块级 reviewer 文件/实例开法 3 步/workflow 只承载规则） |

**分配完整性**：现 281 行 12 节全部覆盖——核心流程（→orient/implement）、文档写作纪律（→design/doc-writing）、工具选型（→implement）、代码审查+对抗式审查（→review-check）、闭环验证+检查（→verify）、对话纪律（交付终端展示/坑即时落盘 → 全局红线 10 + verify 提交前 checklist）、CLI Harness（→SKILL 引用 cli-harness-spec）、Hook（→SKILL 引用 hook-spec）、AI 输出行为约束（→SKILL 入口）、完整文档（→SKILL 入口链接）。

## integration-test-workflow：4 文件映射（用户拍板"测试模板也拆"）

| 文件 | 行数预算 | 内容（现 SKILL.md 94 行来源节） |
|------|---------|------------------------------|
| `SKILL.md`（入口） | ≤45 | frontmatter（模板定位）+ 流程骨架图（Step 0-5）+ 熔断红线（≥10 次或 ≥5min 退出审计）+ 实例化方法 + 实例清单路由（e2e-supervision/agent-server service）+ How to use |
| `contract.md`（契约阶段） | ≤40 | Step 0 实例化（instance_workflow/integration-test/ + 依据文件执行 + 与 plan ticket 粒度互补）+ Step 1 预期行为定义（判据表 + 判据写不清=需求没想清）——末尾 Red lines |
| `execute.md`（执行阶段） | ≤60 | Step 2 测试脚本（TDD 验收脚本先于实现 + 环境前置）+ Step 3 实现（引用 develop-workflow）+ Step 4 自测试验证（全判据绿/发现 bug 退出走 bug-fix-workflow/输出重定向/后台 task 纪律）+ 熔断机制全文——末尾 Red lines |
| `review.md`（收尾阶段） | ≤30 | Step 4.5 复盘判定（证据驱动：trace review 指标 + 无证据不得修改 + 不需优化直接回归）+ Step 5 回归（全量 verify --strict + 坑落盘）——末尾 Red lines |

## red lines 分层设计

### 全局 red lines（SKILL.md 入口，跨阶段不变量，10 条）

从 AGENTS.md 硬规则 + develop-workflow 高频坑提炼；每条标注展开处，提交前重扫一次：

```text
1. 开工前先认领 plan（待实施→进行中，一次一个），干完改已完成。(orient.md)
2. 进模块先读 agent.md；无 agent.md 先补再开发。(orient.md)
3. 新模块/独立子模块必须委托（决策表命中即定）；主 agent 下场须在 plan 记录理由。(orient.md)
4. coder 只改代码文件，不碰 .md；文档唯一修改方 = 主 agent。(implement.md)
5. 验收第一步 git diff --stat 核对改动范围 vs plan 变更范围。(implement.md)
6. spec 必须含用户拍板引用；design 必须含 mermaid 图；写完文档立即 check --strict。(design.md)
7. 测试不 new 生产服务绕过接线——经生产入口解析 SUT，注入点给替身。(test.md)
8. 测试中发现被测代码 bug → 退出测试流程走 bug-fix-workflow，禁止顺手修。(test.md / integration-test-workflow)
9. 自测试检查所有原始目标；验证不过不提交；check 必须 --strict 判绿。(verify.md)
10. 坑讨论即时落盘 devlogs，预防分流 🔒/📖/案例；交付必须终端展示。(verify.md)
```

分层原则：**稳定不变量进全局红线（少改），易变细节进主题文档（可频繁改）**——架构性不变量（3/4/5/7/9）与坑教训（6/8/10）分开，坑教训升级为稳定规则时才上提全局。

### 阶段级 Red lines（各阶段文件末尾）

每文件末尾 `## Red lines (this stage)` 节，3-8 条当步不变量（含全局红线在当步的展开 + 该阶段特有规则）——从现 SKILL.md 各节提炼，实施时逐文件写。

### 主题级（doc-writing / review-check 末尾）

条件加载时生效的专属红线（如 review-check 的"审查一律 new 实例不 resume"）。

## 消费模式（入口 → 路由表 → 按需 Read）

- `SKILL.md` 生命周期图每步标注"读 X.md"（agent-core-dev 同款路由表）——主 agent 做某阶段时主动 Read 对应文件
- **提交前兜底**：verify.md 提交前 checklist 强制"重扫全局红线一次"（跨阶段防漏清单，12→10 条一次可扫完）
- 上下文占用：入口 ≤70 行注入（O(入口)）+ 当前阶段文件（O(当前阶段)），替代现 O(全部规则)
- 官方 3 级嵌套限制内：入口 → 阶段文件 → 主题文件 = 2 级

## 保留与引用（不动的部分）

- `cli-harness-spec.md` / `hook-spec.md`：已独立文件，SKILL.md 入口保留引用（CLI Harness 标准 / Hook 系统规范整节 → "见同目录 X.md"）
- 模板→实例机制（`instance_workflow/`）不动——orient.md/contract.md 的 Step 0 实例化沿用现位置
- AGENTS.md「按需加载的规范知识」节的 develop-workflow 描述：目录级路径不变，无需改；AGENTS.md 结构树中 develop-workflow 展开描述同步（tree-consistency 兜底）
- skill-freshness check：**后续 plan 补**（spec 登记的风险项）

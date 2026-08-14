# Stage 3 — Implement（实现：委托边界 + 验收 + 代码规范）

> 本阶段回答：怎么实现？——委托 coder 干（边界条款约束），主 agent 验收（git diff 第一步），代码规范兜底。
> **推进（workflow 强制）**：本阶段跑 `workflow run --file develop --step implement --instance <实例文件路径>`——**delegate 步骤（委派 coder）** + cmd: typecheck 判据，不绿 retry/abort。本文件是知识细则（coder 边界/验收/规范），推进走 workflow。

## ④ coder 委托边界条款（coder 只做 coding，不碰文档）

> **背景**：kimi 原生 coder 天生被授权修改文档（工具集含 Write/Edit 无文件类型过滤，见 `research/2026-08-10-2200-kimi-coder-doc-modification.md`）——软约束是当前唯一手段（根治方向 = 自研 agent runtime，见 `research/2026-08-10-2210-openhands-sdk-agent-runtime.md` roadmap）。

1. **coder 只改代码文件**：白名单 extensions（`.ts/.js/.mjs/.json/.py/.sh` 等非 `.md` 文件）——创建/修改 `.md` 文档（README/agent.md/spec/design/plan/AGENTS.md/devlogs 等）**一律不做**，即使任务书提到"文档同步"
2. **文档改动需求回报主 agent**：coder 发现需要同步的文档 → 列入交付报告"待主 agent 处理"清单，不自行改
3. **主 agent 是文档唯一修改方**：委托验收时核对改动文件类型，非代码文件改动处置（接管/退回）；文档由主 agent 或 doc-reviewer 处理
4. **例外**：任务书明确"本任务含文档工作"（如纯文档任务）时不受此限——但默认不写文档，宁缺勿动

> **coder 改不好 = md 描述不规范**：coder 产出与预期不符/反复改错 → 停止修补，先审查模块 md（README/agent.md 是否过时/失真/缺失）——正确动作 = 修 md（知识固化回流）→ 重试 coder；主 agent 不下场直接改代码掩盖 md 缺口。

## ⑤ 委托验收 git diff 检查（主 agent 软约束——高频习惯动作）

> **背景**：plan 变更范围漏文件 / spec 命令数过时（坑 4）根因 = 主 agent 没核对"实际改了哪些文件"。git diff 是确定性信息——把它固化成主 agent 验收第一步（组长审批组员代码改动的本能）。

**验收第一步必做 `git diff --stat`（或 git status）**，然后对照：
1. **改动范围 vs 任务书/plan 变更范围**：coder 改了任务书外的文件 → 问为什么；plan 变更范围缺实际改动文件 → 补进 plan
2. **代码改动 vs 文档一致性**：改了命令/接口/工具/枚举 → 检查对应文档同步（spec 命令面、help --json、README、agent.md 纪律、模块结构树）——缺则主 agent 补齐
3. **文档改动 vs 边界条款**：coder 改了 .md → 按④处置；主 agent 自己改文档后同样 git diff 自查
4. **检查结果进交付汇报**：git diff 结论写进对话回复（交付纪律）

## 工具选型三方案

先列出三个方案，评估"太重、太轻、刚好"，再决定：
- 太重 → MCP server（细粒度，远程场景）
- 太轻 → 手写适配器（耦合，每次改代码）
- 刚好 → CLI Harness 标准（JSON-in/JSON-out，任何合规 CLI 可用）

优先 GitHub 10k+★ 的成熟工具，不造轮子。

## 代码规范（细则引用 AGENTS.md 硬规则，不复制）

- 模块依赖红线 → `module-boundaries` check（`project_develop_docs/specs/project/check.config.json` 单一事实源）
- 错误处理必须有明确错误码（ERR_XXX）
- 避免硬编码路径（文档 + 代码：盘符/git bash 盘符/UNC/用户主目录）→ `no-user-path` check
- 每个模块必须有 types.ts（开发时先写 types.ts 再写实现）
- 测试用例 + 闭环验证（`npm test` 执行）

## Red lines (this stage)

1. coder 只改代码文件，不碰 .md；文档唯一修改方 = 主 agent（任务书明确"含文档工作"除外）
2. 验收第一步 git diff --stat 核对改动范围 vs plan 变更范围，结果进交付汇报
3. 主 agent 下场改代码仅限决策表例外（深耦合重构，plan 记录理由）；coder 改不好 = 修 md 回流再重试，不下场掩盖
4. 错误码 ERR_XXX；避免硬编码路径；模块先写 types.ts
5. 工具选型三方案评估后选"刚好"，优先 10k+★ 成熟工具

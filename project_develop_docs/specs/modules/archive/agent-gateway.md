# agent-gateway（本地委派网关）规格

> 已归档：2026-08-14（agent-gateway 迁入 `src/capability/runtime/`，由 plan 44 承接——见 `project_develop_docs/specs/modules/capability.md`）
> 创建日期: 2026-08-13 15:40
> 场景: workflow 依赖 kimi code 原生 agent 工具委派 coder，存在三个问题——fork 效果（任务书投喂继承主 agent 上下文）、coder 能力不可观察、能力扩展靠 prompt 随机性。用户拍板先做一层"本地化 agent-server"（agent-gateway），capability 声明式封装子 agent 委派，做好底座后再基于 capability 体系重构 workflow。

## 业务场景

**把"委派一个子 agent"从"裸调 agent 工具 + 随机性 prompt"变成"capability 声明式组装"**——主 agent（或 workflow）通过 `agent-gateway` 按 capability profile 委派子 agent：能力边界（工具面白名单/禁用列表）、约束（超时/输出契约）、提示词模板全部声明化，确定性组装，不靠 LLM 自觉记得、不靠 prompt 文本赌随机性。

## 功能范围

### 什么要做

1. **capability 声明体系**：声明式定义子 agent 能力——工具面白名单、禁用工具、委派范围（subagents）、系统提示词片段、输出契约（结论格式要求）。profile = 若干 capability 的组合，从配置装配（不写死在代码里）
2. **kimi 后端适配（第一后端）**：capability 声明 → kimi Agent 文件（frontmatter `tools`/`disallowedTools`/`subagents` + 正文提示词）映射——利用 kimi 官方"tools/disallowedTools 双重生效（模型可见 + 执行前强制检查）"作为确定性门控
3. **CLI 委派入口（本地一次性）**：`agent-gateway` CLI——capability profile + 任务书 → 独立 kimi 进程（`kimi --agent-file <decl> -p "<task>"`，**--agent-file 在 -p 之前**，探针实测 2026-08-13）跑一次性委派 → 结构化结论输出；跑完退出，生命周期归调用方（主 agent 后台 bash + task notification）
4. **可观察**：委派会话落盘（独立 wire.jsonl），结论结构化（对齐 headless TurnEndReason 思路：completed/error/aborted + 结论文本）

### 什么不做（Out of Scope，必填）

- **不做**：替代 kimi code 原生 agent 工具（explore/research/judge/steer 仍走现有机制——run-subagent / followup mcp / kimi 原生工具），本次只新增 agent-gateway 通道
- **不做**：agent-core（src/）后端适配——已拍板"先 kimi 后 agent-core"，agent-core 是后续可插拔后端，本次只定义 provider 接口（seam 三角色：Definition/Provider/Consumer），不实现 agent-core provider
- **不做**：Cordis 式完整插件生命周期（onStart/onStep/onEnd + ctx 注入 + 运行时替换）——声明式组合够用，不引重框架
- **不做**：workflow 重构本身——本 spec 只做底座层，重构是下一阶段基于 capability 体系的工作
- **不做**：serve 事件缓存 / steer step 级注入 / 监督机制——那些是 run-subagent/judge/followup 的职责
- **不做**：大脑/小脑（被管会话）——那是 agent-server（OpenHands 壳 + kimi agent runtime）的职责，agent-gateway 是独立进程，不碰被管会话

## 约束

- 依赖 kimi CLI 可用（`kimi --agent-file <file> -p "<task>"` 是本地委派执行形态——**--agent-file 必须在 -p 之前**，探针实测 2026-08-13）；kimi 侧按 `--agent-file` 显式加载（仅本次启动生效，不污染项目 agent 发现）
- 独立进程（用户拍板）——轻量级本地化：本地直连 kimi CLI（spawn `--agent-file` print 模式），不经过 agent-server 服务端；不碰被管会话
- capability 声明与代码解耦：新增 capability 不改代码，只加声明文件（dsh"从配置组合、无特权核心"思想）
- 目录/文件名**不用 `agent_runtime`**（术语表禁用，会和"小脑 = kimi agent runtime"混淆）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 路线：先封装层后重构 | 先做 agent-gateway 底座（capability 体系 + kimi 后端适配），再基于它重构 workflow | 用户原话："我觉得改动可能太大了 要不先做agent_runtime封装 类似本地化的agent-server 可以通过capabilities对kimi code的agent工具进行封装 先做好这一层 然后基于capability体系重构工作流" | 本 spec 全部 |
| capability 形态 | 声明式组合（工具面+沙箱约束+输出契约+提示词片段，profile 从配置装配） | AskUserQuestion 拍板"声明式组合（推荐）"；理由：简单、可机检、够用；排除 Cordis 完整插件生命周期（重框架）与 step 钩子（当前不需要） | §capability 声明体系 |
| 委派入口 | CLI 本地一次性（后台 bash + task notification 事件驱动通知，跑完退出） | AskUserQuestion 拍板"CLI 本地一次性（推荐）"；主 agent 命令式调用够用，无需 MCP 服务级（那是监督者 runsubagent mcp 的形态） | §CLI 委派入口 |
| 与 agent-server 关系 | 独立进程，不塞进 agent-server | AskUserQuestion 拍板"独立进程（推荐）"；**核心定位 = 轻量级本地化**（轻量：无 8 态/事件流/审批/长驻，spawn 跑完退出；本地化：本地直连 kimi CLI，不经过服务端）；agent-server 继续管大脑/小脑被管会话 | §约束 |
| 命名 | `agent-gateway`（本地委派网关） | 用户指示"参考 dsh 术语表"（deepseek-harness 仓库 `docs/i18n/terminology.md`，研究源码区）：gateway = "适配进程、网络、RPC 或 API 边界"的命名角色——正好命中"适配委派子 agent 边界"这层；不撞 agent-server（被管会话）/ openhands-client（消费层）/ subagent-bridge（run-subagent 骨架） | §业务场景 + 术语表登记 |
| capability 载体 | 声明式定义（核心）+ kimi Agent 文件 frontmatter 作为 kimi 后端适配映射 | 用户指示"参考 dsh 术语表"：capability = 能力（≠feature）；seam = Definition/Provider/Consumer 三角色。kimi Agent 文件 tools/disallowedTools 双重生效（官方文档：模型可见 + 执行前强制检查）= 确定性门控，现成载体 | §capability 声明体系 + §kimi 后端适配 |
| 后端顺序 | 先 kimi 后 agent-core | AskUserQuestion 拍板"先 kimi 后 agent-core（推荐）"；第一版封装 kimi agent 工具零改动跑通，agent-core 后续可插拔 | §kimi 后端适配 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在 **agent-gateway CLI** 上测试（单接缝覆盖全部原始目标）：
- capability 声明解析/装配（profile 组合正确性）
- kimi Agent 文件 frontmatter 映射（tools/disallowedTools 生成正确）
- CLI 契约（`help --json` 满足 CLIHelpResponse）
- 委派跑通（独立 kimi 进程执行任务返回结构化结论；错误路径：capability 不存在 / kimi CLI 不可用 / 超时）

> 接缝原则：优先已有接缝、用最高接缝、越少越好（理想一个）。plan 的验证方式直接引用本节。

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 委派机制选型 | A. agent-core 插件化替代 kimi 工具（src/ 直连 LLM 跑 coder）/ B. 本地封装网关（capability 封装 kimi agent 工具）/ C. 维持现状 | **B** | 用户："我觉得改动可能太大了 要不先做agent_runtime封装 类似本地化的agent-server"——A 一步到位改动大（要补无头委派入口 + steer 原语 + 沙箱门控）；B 借 kimi 现成 agent 文件机制（双重强制检查）零改动跑通；C 无法解决"prompt 随机性/不可观察"痛点 |
| 2 | capability 形态 | 声明式组合 / 完整插件生命周期（Cordis）/ 声明式 + step 钩子 | **声明式组合** | 报告结论"不需要 Cordis 全插件架构"；声明式可机检、profile 从配置装配、新增能力不改代码；step 钩子为未来 steer 预留但当前无宿主支持（kimi 无 step 级注入） |
| 3 | 委派入口 | CLI 本地一次性 / MCP 服务级 / agent-server provider | **CLI** | 主 agent 委派 = 命令式调用，后台 bash + task notification 事件驱动通知够用；MCP 服务级是监督者（judge/followup）形态，职责不同 |
| 4 | 与 agent-server | 独立进程 / 塞进 agent-server | **独立进程** | agent-server = 被管会话（大脑/小脑，完整状态机），agent-gateway = 主 agent 侧一次性委派——**核心差异 = 轻量级本地化**（无状态机/事件流/审批/长驻，本地直连 kimi CLI 跑完退出）；不是"避免耦合 kimi"（agent-gateway 本就适配 kimi，耦合是本职），而是"不需要 agent-server 的重量能力" |
| 5 | 命名 | agent-launcher / agent-facade / delegation-layer / agent-gateway | **agent-gateway** | 用户指示参考 dsh 术语表——gateway 官方语义 = "适配进程/网络/RPC/API 边界"，正是这层定位；launcher/facade/delegation 都不在 dsh 命名角色词表内 |
| 6 | capability 载体 | kimi Agent 文件直接作为声明 / 自建 TOML/JSON 声明层 / 自建 + 生成器 | **声明式定义 + frontmatter 映射** | kimi Agent 文件 frontmatter 已原生支持 tools/disallowedTools/subagents 且双重强制检查 = 确定性门控，零改造复用官方机制；不额外自建声明层（多一层无收益） |
| 7 | 后端顺序 | 先 kimi / 直接 agent-core | **先 kimi** | 第一版零改动跑通验证 capability 体系；agent-core 作为后续 provider 替换（seam 思想：换 Provider 换产品行为） |

## 接口定义

### CLI（CLI Harness 标准，`help --json` 满足 CLIHelpResponse 契约）

```
agent-gateway run --capability <name> --task "<任务书>" [--cwd <dir>] [--timeout-ms <ms>]
```

- `--capability`：capability profile 名（如 `coder`），从声明装配工具面/约束/提示词
- `--task`：委派任务书（子 agent 要执行的目标 + 边界）
- `--cwd`：可选，委派工作目录（默认当前目录）
- `--timeout-ms`：可选，等待超时（默认配置值）
- 输出：结构化结论 JSON——`{ ok: boolean, output: string, sessionDir: string, error?: { code, message } }`（对齐 headless TurnEndReason 思路：completed/error/aborted 语义）

### capability 声明（配置装配，新增 profile 不改代码）

声明文件定义：
- 工具面白名单（tools，如 `Read/Grep/Glob`；MCP 用 glob `mcp__xxx__*`）
- 禁用工具（disallowedTools）
- 委派范围（subagents，允许委派哪些子 agent）
- 系统提示词片段（agent 正文模板，可含 `${base_prompt}` 等 kimi 占位符）
- 输出契约（结论格式要求，注入提示词约束）

### provider 接口（seam 三角色，为 agent-core 预留）

- Definition = capability 声明；Provider = 后端适配（本期 = kimi Agent 文件映射；后续 = agent-core）；Consumer = 主 agent / workflow 调用方

## 成功标准

1. `agent-gateway run --capability coder --task "..."` 能跑通：独立 kimi 进程执行任务，返回结构化结论 JSON
2. capability 声明 → kimi Agent 文件 frontmatter 映射正确（tools/disallowedTools 生成 + kimi 双重强制检查生效）
3. `help --json` 满足 CLIHelpResponse 契约（scanner 可消费）
4. 错误路径有明确错误码：capability 不存在 / kimi CLI 不可用 / 超时 / 委派失败
5. 术语表登记 `agent-gateway` 词条（语义 + 禁用词约束）
6. 测试全绿（capability 解析/装配 + frontmatter 映射 + CLI 契约 + 委派跑通）+ `npm run check --strict` 全绿

## 待办/开放问题

- 2026-08-13：模块落点（`src/agent-gateway/` vs `built-in-cli/`）design 阶段定——倾向 src/ 模块（agent 核心功能），CLI 入口在模块内
- 2026-08-13：第一个 capability profile（coder）工具面白名单细节——design 阶段定（参考当前 module-dev coder 的工具面）
- 2026-08-13：委派会话落盘位置（`.mypi/` 下目录）——design 阶段定

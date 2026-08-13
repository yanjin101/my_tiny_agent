# agent.md: agent-gateway（本地委派网关——模块 AI 开发指南，进模块先读）

> 创建日期: 2026-08-13 16:00
> 场景: 本地委派网关——capability 声明式封装子 agent 委派（第一后端 kimi CLI --agent-file，agent-core 后续可插拔），为 workflow 重构铺路。**本文件可被 coder subagent 加载用于开发委托**（自包含指南，零上下文可独立开发）。
> 关联 spec: project_develop_docs/specs/modules/agent-gateway.md（决策表/测试接缝——本文件引用不复制）
> 关联 README: src/agent-gateway/README.md（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| capability 声明目录 `capabilities/*.md` | Workspace | 声明文件（kimi Agent 文件格式超集），新增 profile 不改代码 |
| 委派结果落盘 `.mypi/agent-gateway/` | Workspace | 每次 run 的结论 JSON + 原始输出 |
| DelegationProvider（KimiProvider） | App | 无状态纯函数（spawn kimi 进程），进程内不持有会话状态 |
| CLI 主逻辑（cli.ts/registry.ts） | App | 命令分发无状态，call 级执行 |

> 明细见 spec §Scope；本表是高稳定摘要（改 Scope 必须同步本表 + spec）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 capability profile → `src/agent-gateway/capabilities/{name}.md`（声明文件，不改代码）
- 新增 CLI 命令 → `src/agent-gateway/commands/{name}.ts` + `registry.ts` 注册（注册表分发，无 if 链）
- 新增后端 provider（如 agent-core）→ 实现 `DelegationProvider` 接口（types.ts），换 Provider = 换执行世界（seam 思想）
- 新增扩展字段 → capability frontmatter 加字段 + capability-loader 解析（kimi 忽略未知字段，官方明示）

> 接口签名以 types.ts 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条）

1. capability 声明 = kimi Agent 文件超集：kimi 认的字段（name/description/tools/disallowedTools/subagents）原样透传，扩展字段（timeoutMs/outputContract）网关自消费——**零转换，不造自己的声明层/生成器**（spec 决策 #6）
2. 委派 = 独立 kimi 进程 `kimi --agent-file <decl> -p "<task>"`（--agent-file 在 -p 之前），跑完退出，网关不常驻（spec 决策 #3）
3. CLI 输出走 CLI Harness 标准：help --json 契约 + `{"status":"ok"|"error","code":"ERR_..."}`，错误码 ERR_GATEWAY_*（spec 错误码表）
4. 工具面白名单靠 kimi 官方双重强制检查（模型可见 + 执行前强制）——**不靠提示词软约束**（spec 决策 #1）
5. 不 import openhands-client / openhands-mcp / agent-server（轻量级本地化——本地直连 kimi CLI，不经过 agent-server 服务端；模块边界 check 强制）
6. 不实现 agent-core provider、不重构 workflow、不接监督机制（spec Out of Scope——做了即越界）
7. types.ts 先行：先写类型再写实现（模块硬规则）
8. 新模块委托纪律：agent.md 是任务书，实现由 coder subagent 承担（主 agent 不亲自下场）

## 文档地图

- spec: `project_develop_docs/specs/modules/agent-gateway.md`（决策表/测试接缝）
- design: `project_develop_docs/designs/agent-gateway.md`（终态 + 架构图 + 时序图）
- plan: `project_develop_docs/plans/42-agent-gateway.md`（分步执行）
- README: `src/agent-gateway/README.md`（外部认知）
- 术语表: `project_develop_docs/specs/project/terminology.md`（agent-gateway 词条）
- 参考源: deepseek-harness `docs/i18n/terminology.md`（研究源码区——gateway/capability/seam 语义）

# agent.md: openhands-cli（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: openhands-client 的首个消费方——主 agent（大脑）经命令行操控被管会话的控制面 CLI（CLI Harness 标准）。给开发本模块的 AI：先读本文件，再读 spec 决策表；纯适配层消费，不做业务判定。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/openhands-cli.md`（决策表/Scope 原语——本文件引用不复制）
> 关联 README: `src/openhands-cli/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例（cli.ts makeClient） | call 级 | 每次命令新建/恢复（从 engine.state 文件），finally close() 用完即弃 |
| Transport（OpenHands/InMemory） | App（进程级） | CLI 短命进程 = 一次命令一个进程；OPENHANDS_BASE_URL 时真实壳连接随进程生命周期 |
| 命令注册表（registry.ts） | App | 静态构建（闭包 options），无可变状态；单会话（stateDir 定位，无 --session） |

> 明细见 spec §约束 + §Scope 原语；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**命令** → `commands/*.ts` 加 handler + `registry.ts` 聚合挂入（开闭：runCli 分发零改动；help/--help/-h 别名特判豁免）
- 新增**参数形态/解析规则** → `cli.ts` parseArgs（--flag + --json 键合并 + 位置参数）
- 新增**transport 形态** → `cli.ts` makeClient（OPENHANDS_BASE_URL → OpenHandsTransport，否则 InMemory）
- 新增**业务判定/审批** → 上移消费方，**不落本模块**（confirm = 人工命令面，无自动审批）

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 新增命令只加注册表项，分发函数零命令名 if 分支（可 grep `if (cmd ===` 验证仅 help 别名特判）
2. help --json 必须**顶层输出**（不 ok() 包裹）——scanner 顶层 JSON.parse as CLIHelpResponse 直接消费（04 三审 🔴-1）
3. 命令结束必须 close client（close() 只关连接不改状态；WS keep-alive 否则进程挂起——04 三审 🔴-2）
4. 无值 flag = undefined（勿误判 "true"）；--json 非法 JSON → ERR_OPENHANDS_CLI_INVALID_PARAMS
5. 位置参数与 --json 键双支持（goal action / navigate event_id），缺值 → ERR_MISSING_*
6. 错误码 `ERR_OPENHANDS_CLI_*` 前缀（UNKNOWN_CMD / INVALID_PARAMS / 兜底）；judge 命令专属命名空间 `ERR_JUDGE_*`（VERDICT_MALFORMED / TIMEOUT / TRACE_UNAVAILABLE）+ `ERR_MISSING_JUDGE_*`（缺参）——plan 20/21 登记（judge 证据 = trace 分析唯一，A 方案：失败报 TRACE_UNAVAILABLE 不降级注入路径）
7. 无 tool-service/mcp-config import（spawn 裁剪，run 不做屏幕工具服务 spawn）
8. 跨模块只 import openhands-client 门面（`../openhands-client/index.ts`），门面不反向（ESM 环）
9. 路径经 env 注入（OPENHANDS_STATE_DIR 默认 {cwd}/.mypi/openhands / OPENHANDS_BASE_URL），不硬编码盘符/主目录（no-user-path）
10. 输出契约 `{status:"ok",data}` / `{status:"error",code,message}`（stdout JSON，供 Agent/程序消费）

## 文档地图

- spec: `project_develop_docs/specs/modules/openhands-cli.md`（决策表 10 条/Scope 原语/测试接缝）
- design: `project_develop_docs/designs/openhands-cli.md`（终态：注册表分发 + help 契约）
- README: `src/openhands-cli/README.md`（外部认知）
- 审查专家: `.agents/agents/openhandscli-reviewer.md`（spec 决策表对照 + 已知坑）+ `openhandscli-doc-reviewer.md`（文档/流程）
- 测试: `src/openhands-cli/openhands-cli.test.ts`（mock clientFactory：路由/透传/契约/错误码）

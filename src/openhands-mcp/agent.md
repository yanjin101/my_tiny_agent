# agent.md: openhands-mcp（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: openhands-client 的首个消费方——主 agent（大脑）经命令行/HTTP 操控被管会话的控制面（CLI Harness 标准 + service 形态，plan 27 用户拍板：service 级长驻 + 内部托管 followup mcp + goal_control 工具 = goal 命令封装）。给开发本模块的 AI：先读本文件，再读 spec 决策表；纯适配层消费，不做业务判定。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/openhands-mcp.md`（决策表/Scope 原语——本文件引用不复制）
> 关联 README: `src/openhands-mcp/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例（cli.ts makeClient） | call 级 | 每次命令/HTTP 请求新建/恢复（从 engine.state 文件），finally close() 用完即弃 |
| Transport（OpenHands/InMemory） | App（进程级） | CLI 短命进程 = 一次命令一个进程；service 长驻 = 进程级复用；OPENHANDS_BASE_URL 时真实壳连接随进程生命周期 |
| 命令注册表（registry.ts） | App | 静态构建（闭包 options），无可变状态；单会话（stateDir 定位，无 --session） |
| HTTP server（http-server.ts） | App（进程） | --http --port 长驻（service manager 托管 8130）；请求无状态（每请求新建 client，无跨请求可变状态） |

> 明细见 spec §约束 + §Scope 原语；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**命令** → `commands/*.ts` 加 handler + `registry.ts` 聚合挂入（开闭：runCli/runCommand 分发零改动；help/--help/-h 别名特判豁免）
- 新增**参数形态/解析规则** → `cli.ts` parseArgs（--flag + --json 键合并 + 位置参数）
- 新增**transport 形态** → `cli.ts` makeClient（OPENHANDS_BASE_URL → OpenHandsTransport，否则 InMemory）
- 新增**service 端点/路由** → `http-server.ts`（当前仅 POST /api/command——不搞 REST 资源化，保持简单）
- 新增**业务判定/审批** → 上移消费方，**不落本模块**（confirm = 人工命令面，无自动审批）

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 新增命令只加注册表项，分发函数零命令名 if 分支（可 grep `if (cmd ===` 验证仅 help 别名特判）
2. help --json 必须**顶层输出**（不 ok() 包裹）——scanner 顶层 JSON.parse as CLIHelpResponse 直接消费（04 三审 🔴-1）
3. 命令结束必须 close client（close() 只关连接不改状态；WS keep-alive 否则进程挂起——04 三审 🔴-2）；HTTP 请求同样每请求 call 级 client
4. 无值 flag = undefined（勿误判 "true"）；--json 非法 JSON → ERR_OPENHANDS_MCP_INVALID_PARAMS
5. 位置参数与 --json 键双支持（goal action / navigate event_id），缺值 → ERR_MISSING_*
6. 错误码 `ERR_OPENHANDS_MCP_*` 前缀（UNKNOWN_CMD / INVALID_PARAMS / 兜底）；judge 命令专属命名空间 `ERR_JUDGE_*`（VERDICT_MALFORMED / TIMEOUT / TRACE_UNAVAILABLE）+ `ERR_MISSING_JUDGE_*`（缺参）——plan 20/21 登记；followup 命令复用 openhands-client 的 `ERR_SUBAGENT_BRIDGE_*`（SPAWN/SEND/TRANSPORT，与 judge 同源）+ `ERR_MISSING_STEER_*`（缺参）——plan 27
7. 无 tool-service/mcp-config import（spawn 裁剪，run 不做屏幕工具服务 spawn）
8. 跨模块只 import openhands-client 门面（`../openhands-client/index.ts`），门面不反向（ESM 环）
9. 路径经 env 注入（OPENHANDS_STATE_DIR 默认 {cwd}/.mypi/openhands / OPENHANDS_BASE_URL / OPENHANDS_MCP_URL），不硬编码盘符/主目录（no-user-path）
10. 输出契约 `{status:"ok",data}` / `{status:"error",code,message}`（CLI stdout JSON / HTTP JSON 响应，供 Agent/程序消费）
11. runCommand 是 CLI/HTTP 共享纯函数——新增命令逻辑只写一处（handler），两个入口零逻辑分叉（plan 27 验收 3）
12. service 端口 8130 = service-manager PORTS.openhandsMcp 单一事实源（main.ts --port 默认值兜底，不另造常量）
13. 测试/服务收尾**不强制 process.exit**——server.close()（含 closeAllConnections）后事件循环自然退出（Node 宏观 loop 机制；强制 exit 在异步连接拆除中触发 Windows libuv 断言崩溃——审查 🔴-1）；测试起真实 http server + fetch 时 fetch 带 `connection: close`（防 keep-alive 堆积）；--only 命中后 return 停止执行（exitCode 而非 exit）；命令数以 registry 为准（当前 18：15 基础 + judge + followup_start/followup_status）

## 文档地图

- spec: `project_develop_docs/specs/modules/openhands-mcp.md`（决策表 14 条/Scope 原语/测试接缝；v2 service 形态）
- design: `project_develop_docs/designs/openhands-mcp.md`（终态：注册表分发 + help 契约 + v2 service 架构）
- README: `src/openhands-mcp/README.md`（外部认知）
- 审查专家: `.agents/agents/openhandscli-reviewer.md`（spec 决策表对照 + 已知坑）+ `openhandscli-doc-reviewer.md`（文档/流程）
- 测试: `src/openhands-mcp/openhands-mcp.test.ts`（mock clientFactory：路由/透传/契约/错误码）+ `commands/judge.test.ts` + `commands/followup.test.ts`（内部托管 followup）+ `http-server.test.ts`（HTTP JSON API 契约）

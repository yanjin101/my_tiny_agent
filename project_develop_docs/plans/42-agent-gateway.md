# Plan: agent-gateway（本地委派网关）

> 创建日期: 2026-08-13 15:50
> 场景: workflow 委派 coder 依赖 kimi 原生 agent 工具 + 随机性 prompt，能力不可观察、不可扩展。做一层本地委派网关（capability 声明式封装子 agent 委派），为 workflow 重构铺路。
> 状态：已完成（剩余项转移由 plan 44 承接——2026-08-14 用户拍板 agent-gateway 迁入 capability/runtime/，CLI 入口移除，原 spec/design 归档）
> 关联 spec: `project_develop_docs/specs/modules/archive/agent-gateway.md`（2026-08-14 归档——agent-gateway 迁入 capability/runtime/，由 plan 44 承接）
> 关联 design: `project_develop_docs/designs/archive/agent-gateway.md`（2026-08-14 归档）
> Blocked by: 无——可立即开工

## 变更范围

- 新增 `src/agent-gateway/` 模块：types.ts（capability 声明 + RunResult + DelegationProvider + 错误码）、capability-loader.ts（读声明 md frontmatter）、kimi-provider.ts（spawn `kimi --agent-file <decl> -p "<task>"` + 超时 + 输出收集）、main.ts + cli.ts + registry.ts + output.ts、commands/{run,list,help}.ts、bin.js（全局命令包装）、capabilities/coder.md（第一个 capability profile 声明）
- 修改 `package.json`：bin 注册 `"agent-gateway": "./src/agent-gateway/bin.js"`
- 新增测试 `src/agent-gateway/agent-gateway.test.ts`（注册进 `src/test/run-all.ts`）
- 新增模块文档三件套：`src/agent-gateway/{agent.md,README.md,devlog.md}`
- 新增 `project_develop_docs/specs/modules/archive/agent-gateway.md` + `project_develop_docs/designs/archive/agent-gateway.md`（已写，随本 plan 提交；**2026-08-14 归档**——agent-gateway 迁入 capability/runtime/，plan 44 承接）
- 术语表登记 `agent-gateway` 词条（`project_develop_docs/specs/project/terminology.md`）
- 不改动：agent-server / openhands-client / openhands-mcp / src/ 其他模块现有行为；不做 agent-core provider（后续）；不重构 workflow（后续阶段）

## 验收标准（必填，可验证）

- [x] `agent-gateway help --json` 输出 CLIHelpResponse 契约（version/cli/description/commands + params schema）——审查实测 + cli-contract check 通过
- [x] `agent-gateway list` 列出 capabilities/ 目录下声明的 profile（含 coder）——审查实测
- [x] `agent-gateway run --capability coder --task "<简单任务>"` 跑通：独立 kimi 进程执行，返回结构化结论 JSON（ok/output/sessionDir/exitCode）——真实冒烟 `链路OK`（exit 0，4417ms）
- [x] 错误路径有明确错误码：capability 不存在（ERR_GATEWAY_UNKNOWN_CAPABILITY）/ kimi 不可用（ERR_GATEWAY_KIMI_UNAVAILABLE）/ 超时（ERR_GATEWAY_TIMEOUT）——23 测试覆盖 + 真实超时冒烟（错误响应带 sessionDir）
- [x] capability 声明 → kimi Agent 文件映射正确：tools/disallowedTools 进 frontmatter，扩展字段（timeoutMs/outputContract）由网关消费——测试 + 真实 kimi 0.34.0 接受验证
- [x] 测试全绿（`npm test`）+ `npm run check -- --strict` 全绿——24 测试 + 25/25 check
- [x] 术语表登记 agent-gateway 词条 + 模块三件套落盘——terminology.md 词条 + agent.md/README/devlog

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（spec/design 已写，实现若偏离决策同步更新——kimi 参数顺序/无 --cwd 已回流五处文档）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-14-agent-gateway-review.md，结论回填 plan——无 🔴，3 🟡 全处置）
- [x] postmortem 已落盘 audits/2026-08-14-agent-gateway-postmortem.md（复盘与审查报告成对）
- [x] 文档三件套一致（agent.md/README/devlog 与代码同步）/ 模块 README 同步 / AGENTS.md 结构树同步（agent-gateway 条目已加）

## 前置条件

- [x] spec 已确认（用户拍板三项 + 参考 dsh 术语表定名）
- [x] design 已确认（目标终态 + mermaid 校验通过 + check 全绿）

## 分步执行

### Step 1: 术语表 + 模块骨架（types.ts + 目录 + agent.md/README/devlog）
- 文件：`project_develop_docs/specs/project/terminology.md`、`src/agent-gateway/{types.ts,agent.md,README.md,devlog.md}`
- 改动：术语表新增 agent-gateway 词条（语义 + capability 词条对照 + 禁用 agent_runtime 目录名约束）；模块三件套落盘（agent.md = subagent 任务书）
- 验证：`npm run check -- --strict` 术语/文档项绿
- 回滚：git revert 该 commit

### Step 2: capability 加载器 + 声明文件
- 文件：`src/agent-gateway/capability-loader.ts`、`src/agent-gateway/capabilities/coder.md`
- 改动：capability-loader 读 md frontmatter（解析 name/description/tools/disallowedTools/subagents + 扩展字段 timeoutMs/outputContract + 正文），`loadCapability(name)` / `listCapabilities()`；coder.md = 第一个 profile（工具面白名单参考 module-dev 实际工具面）
- 验证：单测覆盖 frontmatter 解析（含未知字段保留、缺字段报错）+ coder.md 加载
- 回滚：git revert 该 commit

### Step 3: kimi provider（spawn + 超时 + 输出收集）
- 文件：`src/agent-gateway/kimi-provider.ts`
- 改动：`KimiProvider.run()` —— spawn `kimi --agent-file <临时声明文件> -p "<task>"`（**--agent-file 必须在 -p 之前**，探针实测；**cwd 走 spawn 选项，kimi 无 --cwd 参数**——实测 "unknown option"）；写临时 agent 文件（frontmatter 序列化 + 正文）；超时 kill（child.kill + 兜底 timeoutMs）；收集 stdout/stderr/exit code；错误分类（kimi 不可执行 → KIMI_UNAVAILABLE；超时 → TIMEOUT；非 0 退出 → DELEGATION_FAILED）
- 验证：单测用 mock spawn（注入假 kimi 命令）覆盖正常/超时/不可执行三路径
- 回滚：git revert 该 commit

### Step 4: CLI 主逻辑（registry + commands + main/bin）
- 文件：`src/agent-gateway/{main.ts,cli.ts,registry.ts,output.ts,bin.js}`、`src/agent-gateway/commands/{run,list,help}.ts`、`package.json`
- 改动：注册表分发（无 if 链）+ `help --json`（CLIHelpResponse 契约）+ `list`（capability 列表）+ `run`（加载声明 → KimiProvider.run → 结构化输出）；bin.js 仿 openhands-mcp/bin.js（tsx 包装）；package.json bin 注册
- 验证：`node src/agent-gateway/bin.js help --json` 契约 JSON；`run --capability coder` 真实委派冒烟（简单任务）
- 回滚：git revert 该 commit

### Step 5: 测试 + 全量验证 + 审查
- 文件：`src/agent-gateway/agent-gateway.test.ts`、`src/test/run-all.ts`
- 改动：测试注册进 run-all；覆盖 capability 解析/装配 + provider 三路径（mock）+ CLI 契约（help --json schema）+ list
- 验证：`npm run verify` 全绿（typecheck + test + check --strict + 解耦断言）；对抗式审查（explore 只读，audits/ 落盘）；postmortem 落盘
- 回滚：git revert 该 commit

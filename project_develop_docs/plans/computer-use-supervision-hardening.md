# Plan: computer-use 监督架构防复发落地（brain-spawn / service / 参数单一事实源）

> 创建日期: 2026-08-06 07:00
> 场景: 按 spec `specs/computer-use/architecture.md`（D6 混合触发：事件驱动主通道 + cron 30s 看门狗兜底；D8 大脑走 ACP）+ design `designs/computer-use/openhands-shell.md`（§3.3 watchdog 判停滞保留 + §4 主 agent 经消费层建大脑会话）——落地坑 54 的架构级防复发：**把"会犯错的形态"从架构里消灭**。前置 plan `computer-use-brain-acp.md`（D8 已实现并提交，2026-08-06 归档至 plans/archive/）。
>
> **状态更新（2026-08-07）**：本 plan 的 `brain_spawn` 工具已退役——主 agent 监督入口统一 e2e-mcp（`e2e_spawn`，官方 goal 循环），brain-control 只保留大脑专属工具面（cu_* + cu_review）。brain_spawn 是本 plan 当时的设计结论，代码已删；本 plan 保留为历史记录不追改（防"已删除符号复活"，removed-symbols check）。
>
> **坑 54 依据**（archive/pitfalls-51-54-2026-08-06.md）：我此前把监督做成"临时脚本（.run/spawn-brain.mts）建会话 + 脚本内 while+setTimeout 轮询 + bash 后台任务管常驻服务"——三个犯错形态（临时脚本/脚本轮询/无主进程）在架构上就不该存在。本 plan 消灭它们：

| 犯错形态 | 消灭方式 | 对应坑 |
|---------|---------|--------|
| 临时脚本建大脑会话（.run/spawn-brain.mts） | 改为主 agent 经 brain-control MCP `brain_spawn` 工具（`.kimi-code/mcp.json` 注册，非 CLI） | 坑 53 |
| 脚本内 while+setTimeout 轮询监督 | 监督 = watchdog（独立进程）+ 主 agent CronCreate（文档已有，仅删除脚本形态） | 坑 53 |
| bash 后台任务管常驻服务（TaskStop 只杀顶层 → 孤儿） | 改为 `service start/stop/status` 统一进程管理（pid 文件 + taskkill /T），**MCP http 长驻**（kimi 不再 spawn 子进程） | 坑 51 |
| 心跳/停滞参数散落脚本随手改 | 参数单一事实源 = watchdog CLI 默认值 + 常量；主 agent 只消费信号 | 坑 52 |

> **设计依据**（design §3.4 + agent-core-v2 `service-design.md` §2）：MCP server 生命周期从 kimi 会话 scope 上移到 service（App 级）——"当此 scope 销毁时，状态应随之消失吗？须存活 → scope 太短，上移一层"。openhands 交互层边界 = 只管理会话 + ACP 主进程（`acp_agent.py:562` + `delete_conversation:1564` "Children are orphaned, not cascaded"）。

## 阶段 0：前置确认（主 agent）

- [ ] 确认主 agent 经 MCP 使用 brain-control：config.toml `[mcp.servers.brain-control]` 注册（MCP stdio，`node tsx openhand_service/tools/brain-control.ts`）→ 主 agent 获得 `mcp__brain-control__brain_*` 工具（brain_spawn/brain_observe/brain_intervene/brain_get_events——**design §3 表格已定义，brain-control.ts:114-148 已实现**）；验证 kimi 会话能感知这些工具
- [ ] 确认 brain_spawn 覆盖建大脑会话：工具参数 `{instruction, workDir}`，内部 = OpenHandsTransport + client.run（创建大脑会话 + mcp_config 挂 brain-control，design §3.1 已验证同构）——**不需要 CLI 子命令**（design 主 agent→大脑 = 经消费层进程内 client.* 或 brain-control MCP，无 CLI 形态）
- [ ] 确认 service 管理范围：agent-server（openhands-sdk `.venv/Scripts/python.exe -m openhands.agent_server --port 8000`）+ watchdog（`node tsx brain-watchdog.mts`）——**不含** entry.ts/win-ocr（这些由壳会话拉起，不属于主 agent 管理面）；service 是进程运维（CLI 合适，非业务工具面）
- [ ] 确认 watchdog 参数现状：`--interval 20000` / `--stale-tool-ms 60000` / `--stale-tool-hits 3` / `--brain-stale-ms 600000`（brain-watchdog.mts:36-39 已定义默认值）——参数单一事实源已满足（默认值在 watchdog），service 只需固化为 pid 文件记录 + help 输出

## 阶段 1：主 agent 经 MCP 建大脑会话（替代临时脚本，坑 53）

**文件**（`config.toml` + `openhand_service/tools/brain-control.ts` 验证）：
- [ ] config.toml 注册 `[mcp.servers.brain-control]`（MCP stdio，command node + args tsx brain-control.ts，env OH_BASE_URL/OH_PROJECT_ROOT）——**复用旧 plan computer-use-brain-acp.md 阶段 3 已设计的同一条注册**
- [ ] 验证：主 agent 会话感知 `mcp__brain-control__brain_spawn` 等 4 个 brain_* 工具
- [ ] 大脑指令模板内置到 brain_spawn 工具描述（SKILL.md「建大脑会话的指令模板」浓缩——现 .run/spawn-brain.mts 的 brainInstruction 逻辑，并入 brain_spawn 工具定义，workflow 注入逻辑保留：读 workflow.md → 注入 hwnd → 落 .run/workflow-e2e-d8.md）
- [ ] 清理 .run/spawn-brain.mts（临时脚本形态消灭，逻辑并入 brain_spawn MCP 工具）
- [ ] 测试：真实调用 brain_spawn（壳 8000 在跑），验证输出 session_id 且会话 running、事件流有事件

**验证**：主 agent 经 `brain_spawn` 建大脑会话 → 壳 GET /api/conversations/search 确认会话 running（不 DELETE）。

## 阶段 2：`service` CLI 子命令 + MCP http 长驻化（统一进程管理，坑 51）

**文件**（`mcp_service/mcp_tools/computer-use/bin/computer-use.js` + 新增 `infra/service-manager.mts` + screen-tools MCP http 入口）：
- [ ] help 注册 `service`：subcommands `start|stop|status`，params `{ action }`
- [ ] `service-manager.mts`（可移植逻辑，从 CLI 调用）：
  - [ ] `start`：启动 agent-server（spawn python，`disable_timeout` 语义 = 独立常驻）+ watchdog（spawn node tsx，参数用默认值）+ **http 长驻 MCP（screen-tools / win-ocr）** → 写 pid 文件 `.run/service.pid.json`（{agent_server_pid, watchdog_pid, mcp_pids, started_at, params}）→ 轮询壳 8000 就绪后输出 ok
  - [ ] `stop`：读 pid 文件 → `taskkill /F /T /PID <pid>` 杀整树（agent-server + watchdog + http MCP）→ 清 pid 文件 → 校验无残留（Get-CimInstance 查 commandline 匹配）
  - [ ] `status`：读 pid 文件 + 查进程存活 + 壳 8000 可达 → 输出 JSON
  - [ ] 孤儿清理兜底：`stop` 时同时枚举 commandline 匹配 `entry.ts|win-ocr|watchdog|agent_server` 的进程，孤儿一并 `taskkill /T`（坑 51 预防）
- [ ] screen-tools MCP http 化：`startScreenToolService` 加 http 入口（或独立 http server 包装 MCP 协议），kimi 会话 mcpServers 配 `url` 而非 `command`（kimi acp 支持 http，`mcpCapabilities: {http:true}`）；win-ocr 同理（`--serve` 改 http 端口或由 entry.ts 代理）
- [ ] brain-control MCP http 化同理（主 agent 经 `.kimi-code/mcp.json` 的 url 连接，或 stdio 保留——主 agent 侧单实例无孤儿问题，按成本定）
- [ ] 测试：service start → status（running）→ stop → status（stopped）→ 确认无残留进程

**验证**：`node bin/computer-use.js service stop` 后 PowerShell 查无 `entry.ts|win-ocr|watchdog|agent_server` 残留进程。

## 阶段 3：参数单一事实源（坑 52）

**文件**（`infra/brain-watchdog.mts` 注释 + `service-manager.mts`）：
- [ ] watchdog 默认参数（interval/stale-tool-ms/stale-tool-hits/brain-stale-ms）已定义于 watchdog 一处（现状满足），`service-manager.ts` start 时不传自定义值（用 watchdog 默认值）——**主 agent 不再接触这些参数**
- [ ] brain-watchdog.mts 头注释补"参数单一事实源"声明：这些值是 MVP 验证过的（60s 无工具 ×3 / 10min 大脑活性），改动必须走坑记录 + 用户确认，禁止主 agent 随手传参
- [ ] 清理 .run/ 里 e2e 残留（engine.state / engine.facts.jsonl / workflow-e2e-d8.md 由 CLI 管理，brain-session.json 由 brain-spawn 落盘）
- [ ] 删除 .run/spawn-brain.mts 已归档逻辑的残留引用（坑 51：grep 全库确认无引用再删）

**验证**：grep 全库无 spawn-brain 引用；watchdog 启动日志显示参数 = 默认值。

## 阶段 4：SKILL.md / 文档对齐

**文件**（`computer_use_goal_runtime/SKILL.md` + `agent.md`）：
- [ ] SKILL.md「主 agent 职责」更新：建大脑会话 = 主 agent 经 config.toml `[mcp.servers.brain-control]` 注册的 `brain_spawn` MCP 工具（替代"经消费层建大脑会话"的模糊表述 + 替代临时脚本形态）；常驻服务 = `computer-use.js service start/stop`；监督 = watchdog + 主 agent CronCreate（现有表述保留）
- [ ] 坑 54 元规则写入 SKILL.md 纪律：**"应该由程序保证的事情"要从"LLM 可自由发挥的形态"里拿走**——判断防复发方案的标准 = 犯错形态是否还存在（本 plan 消灭：临时脚本 → brain_spawn MCP 工具；脚本轮询 → watchdog+cron；无主进程 → service 管理）

**验证**：SKILL.md 文档完整性 + `npm run check` 全绿（term-consistency/doc-reference-freshness）。

## 阶段 5：闭环验证（端到端）

- [ ] 全量测试：`npx tsx --import ./bin/register-raw-text-loader.mjs test/run-all.ts`（现有 72 + 新增 brain_spawn 单测）
- [ ] `npm run check` 全绿
- [ ] 端到端：`service start` → 主 agent 经 `brain_spawn` MCP 工具建大脑会话 → 主 agent CronCreate 监督 → 大脑 cu_run 驱动小脑 → 检测 mermaid 语法错误（errHits 非空）→ 复盘沉淀 → `service stop`（无残留）
- [ ] code-review + 今日 audit + 提交（含坑 51-54 归档 + 旧 plan 归档）

## 验收标准

1. 主 agent 经 `brain_spawn` MCP 工具建大脑会话（输出 session_id，会话存活不 DELETE）——**无临时脚本、无 CLI brain-spawn 子命令**
2. `service stop` 后无任何孤儿进程（entry.ts/win-ocr/watchdog/agent_server）
3. 监督参数只在 watchdog 一处定义，主 agent 不接触
4. 全量测试 + check 全绿
5. 端到端 errHits 非空（复用 D8 验收标准）

## 已知边界（2026-08-06 压测确认，暂不深修）

- **http-mcp 每请求内存累积**：官方 SDK `StreamableHTTPServerTransport` 每连接实例，40 次工具调用 server RSS +26MB（~0.66MB/次）。单轮 e2e（~16 次调用）≈10MB 可接受；**长驻多轮会累积**。待办：service 增加"MCP server 按会话数/内存阈值重启"（如每 500 次调用或 RSS > 500MB 重启），列入后续 plan。

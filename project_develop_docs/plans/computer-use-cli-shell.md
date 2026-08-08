# Plan: computer-use CLI 壳（openhands-client 控制面命令）

> 创建日期: 2026-08-04 12:20
> 场景: openhands-client 核心 + Transport + screen 工具服务落地后的对外形态——主 agent（大脑）经 CLI 操控被管会话（design §4 控制面 API 形态之一：CLI 壳）。arch-loop 教训落地：进程管控程序化（spawn 工具服务 + pid 注册 + taskkill /T /F 清理，不靠 LLM 自觉）。
> 状态：已完成（2026-08-04；cli 11 单测全过 + 全量测试 + tsc + check 全绿。CLI 冒烟验证：run→status→cleanup→run 完整链路通；cleanup 语义修正 = 本地清残留回 IDLE，DELETING 归壳（spec §3.1））
> 关联 spec: `project_develop_docs/specs/modules/openhands-client.md` + `project_develop_docs/specs/computer-use/architecture.md`
> 关联 design: `project_develop_docs/designs/computer-use/openhands-shell.md`（§4 控制面命令 + §3.5.1 进程拓扑）

## 目标

1. **控制面命令 CLI 形态**：`computer-use run/resume/pause/status/abort/confirm/cleanup/help`——主 agent 经 CLI 调 openhands-client 控制面 API，JSON 输出 + ERR_XXX 错误码（CLI Harness 标准）
2. **进程管控程序化**（arch-loop 坑 36）：run 时 spawn screen 工具服务（MCP stdio 子进程）→ pid 注册到状态目录；cleanup 时 kill 进程树（`taskkill /PID <pid> /T /F`，Windows）——不靠 LLM 自觉
3. **Transport 可插拔**：默认 InMemory（骨架验证状态机/Fact 落盘），`OPENHANDS_BASE_URL` 环境变量切换 OpenHandsTransport（真实壳接入后零改 CLI）
4. **兼容插件契约**：engine/check-workflow/verify 命令保留（kimi.plugin.json mcpServers.engine + commands/start.md 依赖），只新增控制面命令组

## 变更范围

**新增**：

| 文件 | 内容 |
|------|------|
| `openhand_service/cli.ts` | 控制面命令处理（可测试纯逻辑）：参数解析 → 组装 OpenHandsClient → JSON 输出（`{status:"ok"|"error", code, data}`） |
| `openhand_service/tool-service.ts` | screen 工具服务进程管控：spawn（MCP stdio 子进程）+ pid 注册（状态目录）+ stop/cleanup（kill 进程树，Windows taskkill /T /F） |
| `openhand_service/cli.test.ts` | 单测（参数解析/JSON 输出/错误码/命令流——mock OpenHandsClient 或真实 + InMemoryTransport） |

**修改**：
- 项目根 bin/computer-use.js（旧控制面入口）：**已归档**（`designs/archive/computer-use-cli/bin-computer-use.js`，serve HTTP 通道取代 CLI 直连，坑 53）
- `openhand_service/index.ts`：导出 cli.ts / tool-service.ts 门面
- `test/run-all.ts`：注册 cli 测试
- 文档：spec/AGENTS.md/plan 状态

**不做**：不 spawn 真实壳（agent-server，litellm 阻塞，design §3.5.5 L4）；不改 engine.ts；不接 kimi 插件命令面（生产阶段）

## 前置条件

- [x] openhands-client 核心（状态机/命令/Fact/审批）已完成（23 测试）
- [x] Transport 契约已锁定（OpenHandsTransport，mock 单测 12 个）
- [x] screen 工具服务已完成（27 测试）
- [x] 插件契约已确认（kimi.plugin.json：mcpServers.engine + commands/start.md 用旧 engine 命令，需保留）

## 分步执行

### Step 1: tool-service.ts（进程管控，先做——run 依赖它）
- `spawnScreenToolService(options: {stateDir, projectRoot, nuphusBin?})`：spawn `node openhand_service/tools/entry.ts`（工具服务 MCP stdio 入口，需新增）→ pid 写 `{stateDir}/tool-service.pid`
- `stopScreenToolService(stateDir)`：读 pid → Windows `taskkill /PID <pid> /T /F`（进程树，反射弧会拉起子进程）+ 删 pid 文件
- 工具服务 entry：`openhand_service/tools/entry.ts`（`startScreenToolService` + process.stdin/stdout）
- 验证：单测（pid 注册/清理命令构造，mock spawn/kill——不真跑）

### Step 2: cli.ts（命令处理）
- 命令集：`help / run [--workflow <f>] [--instruction <s>] / resume [--instruction <s>] / pause / status / abort / confirm [--instruction <s>] / cleanup`
- 组装：`createOpenHandsClient({dir: stateDir, allowPrefixes, workflowRef, transport})`——transport 按 `OPENHANDS_BASE_URL` 有无选 OpenHandsTransport（baseUrl + workspacePath + acpCommand=["kimi","acp"]）否则 InMemory
- 输出：`{status:"ok", data}` / `{status:"error", code, message}`（错误码 ERR_OPENHANDS_CLI_*）
- run：spawn 工具服务 → client.run → 输出快照；cleanup：stop 工具服务 → client.cleanup
- 验证：单测（mock OpenHandsClient 注入，断言参数/输出形状）

### Step 3: 项目根 bin/computer-use.js 改造（已归档——serve HTTP 通道取代 CLI 直连）
- ~~控制面命令分发到 `cli.ts`；保留 engine/check-workflow/verify~~ → 死入口归档 `designs/archive/computer-use-cli/bin-computer-use.js`，serve 通道（openhand_service/serve.ts）成为主 agent 控制面
- 验证：`npx tsx openhand_service/serve.ts` 起 serve，主 agent 经 HTTP 调命令

### Step 4: 测试 + 验证
- cli.test.ts（命令解析/输出/错误码/工具服务 pid 逻辑）
- 全量：`npx tsx test/run-all.ts` + `npx tsc --noEmit` + `npm run check`

### Step 5: 文档
- spec 补 CLI 壳 + 进程管控；AGENTS.md 树（如需要）；plan 状态 → 已完成

## 验证（闭环，检查所有原始目标）

1. 控制面命令 CLI 形态：`run → status` 能读回同一会话（InMemory + 状态落盘）
2. 进程管控：run 后 pid 文件存在，cleanup 后进程树被 kill（命令构造断言 + 手动冒烟）
3. Transport 可插拔：无 OPENHANDS_BASE_URL → InMemory；有 → OpenHandsTransport（构造断言）
4. 插件兼容：engine/check-workflow/verify 命令仍在（help 输出断言）
5. 全量回归：测试全过 + tsc + check 18 项 0 错误

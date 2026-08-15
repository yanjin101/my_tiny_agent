# Plan: 02-openhands-client-core — OpenHands 消费层核心骨架移植（scope 原语解耦）

> 状态：已完成（2026-08-08 全部验收标准达成）
> 创建日期: 2026-08-08 02:55
> 场景: 01-agent-core-port 完成后，用户拍板移植 OpenHands 消费层核心（参考源约定原为"不移植外设"，本次改）。范围 = 仅核心可测骨架。
> 关联 spec: `project_develop_docs/specs/modules/openhands-client.md`
> 关联 design: `project_develop_docs/designs/openhands-client.md`
> Blocked by: 无——01 已完（core 模块稳定）

## 变更范围

**新增（复制自参考源 `$MYPI_REF/openhand_service/` 核心 11 文件，参考源 = MYPI_REF）**：

- `src/openhands-client/`：
  - `types.ts` / `state.ts` / `fact-log.ts` / `phase.ts` / `state-machine.ts` / `events.ts` / `approval.ts`
  - `transport.ts`（ITransport + InMemoryTransport）/ `transport-openhands.ts`（OpenHandsTransport 真实壳）
  - `commands.ts`（OpenHandsClient）/ `index.ts`（门面，瘦身）
- `src/openhands-client/README.md`（moduleStructure requireReadme）
- 测试：`src/openhands-client/openhands-client.test.ts` + `transport-openhands.test.ts`

**修改**：

- `package.json` —— deps += `@modelcontextprotocol/sdk ^1.30.0` + `zod`（用户拍板；本次不 import，为后续 e2e 预留）
- `src/test/run-all.ts` —— 接入两个 openhands-client 测试

**不改动**：

- `src/` 已有 agent 核心（01 交付物）
- 已有 project_develop_docs 文档（除 spec/design/plan 三件套本次更新）

**不做（Out of Scope，用户拍板）**：serve / CLI / brain-control（cu_*）/ e2e-mcp + http-mcp（e2e_*）/ tools/ 全部（screen 工具服务）/ trace-recorder / review / mcp-config / tool-service

## 验收标准（可验证）

- [ ] 文档三件套落盘（spec/design/plan，design 含 mermaid + scope 归属表）
- [ ] `npm run typecheck` 通过（tsc --noEmit 零错误）
- [ ] `npm run test` 通过（含新增 openhands-client + transport-openhands 测试全绿）
- [ ] `npm run check` 通过（no-user-path 零违规；moduleBoundaries 红线不误伤 openhands-client）
- [ ] ESM 环消除：`grep -n "cli.ts\|serve.ts\|tool-service" src/openhands-client/index.ts` 零命中
- [ ] 门面最小化：`createOpenHandsClient` 组装不变，dir 注入不硬编码路径
- [ ] `npm run verify` 通过（闭环：typecheck + test + check + 解耦断言）

## 前置条件

- [x] 范围确认（用户拍板：仅核心可测骨架；引入 SDK+zod）
- [x] spec/design 已落盘（本次更新）

## 分步执行

### 步骤 1：文档三件套 ✅（spec/design 已写，本 plan 含）

- 已写：`specs/modules/openhands-client.md` / `designs/openhands-client.md` / `plans/02-openhands-client-core.md`
- 验证：`npm run check`（doc-order / workflow-completeness）

### 步骤 2：复制核心源码

- `cp $MYPI_REF/openhand_service/{types,state,fact-log,phase,state-machine,events,approval,transport,transport-openhands,commands,index}.ts src/openhands-client/`
- 门面瘦身：index.ts 删 cli/serve/tool-service re-export（保留核心 11 导出 + createOpenHandsClient）
- `cp $MYPI_REF/openhand_service/{openhands-client,transport-openhands}.test.ts src/openhands-client/`
- 写 `src/openhands-client/README.md`
- 验证：`npx tsc --noEmit -p src/tsconfig.json` 报错清单 = 待修点
- 回滚：`git checkout -- src/openhands-client`

### 步骤 3：依赖引入 + 测试接入

- `package.json` deps += `@modelcontextprotocol/sdk` + `zod`（npm install 走代理 <PROXY_PORT>）
- `src/test/run-all.ts` += 两个测试（相对路径 `../openhands-client/*.test.ts`）
- 验证：`npm run test` 全绿
- 回滚：`git checkout -- package.json src/test/run-all.ts`

### 步骤 4：闭环自测 + Review + Verify

- `npm run verify` 全绿（typecheck + test + check + 解耦断言）
- 加载 `code-review` skill 审查（5 支柱 + spec 对照），🔴 修复后继续
- 冒烟：`node -e "import('./src/openhands-client/index.ts').then(m => m.createOpenHandsClient({dir:'.mypi/smoke'}).status())"` 确认门面可用
- 验收标准逐条打勾

## 风险与缓解

| 风险 | 缓解 |
|------|------|
| transport-openhands 测试依赖 WebSocket/fetch 全局 | 原测试已用 fetch mock + WS 注入，node v24 原生全局 fetch，直接可用 |
| 门面瘦身破坏 re-export 消费者 | 本次无消费者，createOpenHandsClient 是唯一对外入口，测试覆盖 |
| SDK+zod 引入但未 import（死依赖） | 用户拍板引入为后续 e2e 预留；plan 标注，避免误删 |

## 参考源标注

参考源路径 = `$MYPI_REF/openhand_service/`（用户环境 MYPI_REF 定位；文档按"参考源 = MYPI_REF"标注，不硬编码路径）。

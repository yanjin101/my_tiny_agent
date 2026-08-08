# Plan: nuphus 残留清理（S11 后彻底弃用）

> 创建日期: 2026-08-06 03:48
> 场景: S11（2026-08-05）已完成 NuphusBridge → ScreenMcpBridge 运行时替换（`nuphus.ts` 内已 spawn 自研 screen-mcp，类名/错误码保留兼容）——但**残留未清**：package.json 依赖 `@nuphus/nuphus-mcp`（29M 平台二进制）、config.toml `[mcp.servers.nuphus]`、多处注释提法、`smoke:nuphus` script。用户拍板"彻底弃用 nuphus MCP"。本 plan 清理残留（**无逻辑改动**——运行时已验证不依赖 nuphus，e2e 全链路跑通）。

## 阶段 1：依赖与配置清理

- [ ] `package.json`：移除 `"@nuphus/nuphus-mcp": "0.1.3"` 依赖 + `smoke:nuphus` script
- [ ] `config.toml`：移除 `[mcp.servers.nuphus]` 段（55-59 行，主 agent 全局 MCP 不再注册）
- [ ] `npm uninstall @nuphus/nuphus-mcp @nuphus/nuphus-mcp-win32-x64`（清 node_modules，省 29M）

## 阶段 2：注释/描述清理（提法对齐 screen-mcp）

- [ ] `openhand_service/tools/index.ts`：注释 "NuphusBridge（spawn nuphus-mcp.exe）" → "ScreenMcpBridge（spawn 自研 screen-mcp）"
- [ ] `openhand_service/tools/mcp-client.ts`：注释 "nuphus-mcp.exe" → "screen-mcp"
- [ ] `openhand_service/tool-service.ts`：注释 "nuphus 子进程" → "screen-mcp 子进程"
- [ ] `mcp_service/mcp_tools/computer-use/bin/computer-use.js`：description "nuphus MCP adapter" → "screen-mcp（自研）"
- [ ] `scripts/smoke-nuphus.mts`：删除（随 smoke:nuphus script 移除）；无其他引用

## 阶段 3：测试与验证

- [ ] `screen-tools.test.ts`：`NUPHUS_BIN` 兼容用例**保留**（`resolveNuphusBin` 保留 NUPHUS_BIN 环境变量兼容——向后兼容，不清）
- [ ] 全量测试：`npx tsx --import ./bin/register-raw-text-loader.mjs test/run-all.ts`（72 通过）
- [ ] check：`node --import ./bin/register-raw-text-loader.mjs built-in-cli/check/bin/check.js --strict`（18 项）
- [ ] 冒烟：screen-mcp 可 spawn（`SCREEN_MCP_BIN` 或默认路径解析 OK）

## 阶段 4：文档同步

- [ ] `designs/computer-use/openhands-shell.md`：§9/§11 去 nuphus 描述（清理面：§9 表格 nuphus.ts 行、dispatch 行、win-ocr 行；§11 依赖行）——**用户已指示 design 去 nuphus**
- [ ] `specs/computer-use/screen-mcp.md` 或 architecture.md：D7 状态从"决策登记"更新为"已完成 + 残留清理"

## 产出物

| 产物 | 位置 |
|------|------|
| 依赖/配置清理 | package.json / config.toml / node_modules |
| 注释提法 | tools/*.ts / tool-service.ts / bin/computer-use.js |
| 文档 | openhands-shell.md / specs（D7 状态） |

**验证标准**：全量测试 + check 全绿；运行时无 nuphus-mcp.exe 引用；config.toml 无 nuphus。

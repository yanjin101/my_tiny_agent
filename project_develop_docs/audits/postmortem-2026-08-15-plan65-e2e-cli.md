# Postmortem：plan 65 e2e CLI（mytiny-e2e）

> 创建日期: 2026-08-15 12:15
> 场景: plan 65 完成复盘——主 agent e2e 操作统一 CLI + MCP 双通道（用户拍板：不依赖 workflow 文档模板，skill 保留知识文档；观察用 cron pit82）。MCP 已有（e2e-mcp 6 工具），本 plan 补 CLI 通道。

## 结果

1. **e2e CLI（mytiny-e2e）落地**：`src/openhands-tools/e2e-cli.ts`（6 命令 spawn/observe/events/intervene/result/steer + help --json）+ `bin/e2e-cli.js` + package.json bin 注册
2. **零逻辑分叉**：CLI 复用 e2e-mcp `handleCall`——与 MCP 工具同源，不重复实现
3. 验证：help --json 契约 ✓ / observe ✓ / result（会话 registry 语义与 MCP 一致）✓ / npm test 全绿 / check 25 项全绿

## 决策记录

- **双通道**：MCP（会话内调用）+ CLI（脚本/审计/非会话）——主 agent e2e 操作不再依赖 workflow 文档模板
- **复用 handleCall**：CLI 是 e2e-mcp 的薄壳（参数解析 + 输出包装），业务逻辑单点
- **workflow skill 保留知识文档**：integration-test-workflow / e2e-verify-workflow 不删，但非强制流程

## 坑

- 无新坑（复用 handleCall 规避了逻辑重复风险）

## 改进点

- e2e CLI 无独立单测（复用 handleCall 的测试覆盖）——可后续补 CLI 参数解析单测
- 会话 registry 进程内状态（CLI 重启后旧会话不可达）——已知限制，与 MCP 一致

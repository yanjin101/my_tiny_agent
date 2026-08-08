# Postmortem: OpenHands 消费层核心骨架移植（scope 原语解耦）

> 时间：2026-08-08
> 场景: 记录 OpenHands 消费层核心骨架移植（复制实现 + scope 原语解耦）实施后的自检结果与改进措施
> 工作流：develop-workflow（spec → design → plan → implement → review → verify）
> 角色链：main（规划/实施/review）

## 做了什么

- 从参考源 `openhand_service/`（参考源 = MYPI_REF）复制核心 11 文件到 `src/openhands-client/`（types/state/fact-log/phase/state-machine/events/approval/transport/transport-openhands/commands/index）
- 门面瘦身：index.ts 删 cli/serve/tool-service re-export（ESM 环消除——基础层不反向依赖上层）
- 依赖引入：`@modelcontextprotocol/sdk` + `zod`（用户拍板预留）
- 测试接入：openhands-client.test.ts（27 用例）+ transport-openhands.test.ts（15 用例）进 run-all
- 文档三件套更新（spec/design/plan）+ 审查报告

## 自检结果

| 检查项 | 结果 |
|--------|------|
| 文档三件套（spec/design/plan） | ✅ 落盘且 check 合规 |
| typecheck | ✅ 零错误（复制完整） |
| test（含 openhands-client 42 用例） | ✅ 全绿 |
| check（20 项） | ✅ 0 错误，2 条 baseline 已知存量 warning |
| ESM 环消除 | ✅ index.ts 无 cli/serve/tool-service import |
| 门面冒烟（createOpenHandsClient.status） | ✅ idle 状态，dir 注入生效 |
| code-review（5 支柱 + spec 对照） | ✅ 0 🔴，审查报告落盘 audits/ |

## 发现的问题

1. **`weather.json` 根目录残留**——之前某次测试（疑似 search 工具冒烟）产生的意外文件，check 的 root-directory-whitelist 拦截。已删除。
2. **design 文档硬编码路径**——`D:/learn/mypi` 出现在 design 文档（no-user-path 拦截），已改为"旧项目路径"可移植表述。

## 改进措施

1. **测试后清理临时产物**——运行工具测试/冒烟后检查根目录是否有意外文件（weather.json 类），避免污染白名单。
2. **文档写参考源路径一律用可移植表述**——design/spec 提及参考源路径不写盘符，用"参考源 = MYPI_REF"或"旧项目路径"。
3. **门面瘦身先于复制**——本次先复制完整 index.ts 再手工瘦身；后续阶段（serve/CLI 移植）应直接从 commands.ts 组装入口，避免重蹈 ESM 环。

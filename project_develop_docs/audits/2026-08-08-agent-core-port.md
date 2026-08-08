# Agent 核心接口移植 审查报告

> 时间：2026-08-08
> 场景: 审查本次 agent 核心接口移植（复制实现 + scope 原语解耦改造）的全部新增/修改代码，输出 5 支柱 + spec 对照结论
> 审查范围：`src/` 全部新增（agent 核心移植自 mypi-agent-core，参考源 = MYPI_REF）+ 解耦改造点（state-update/memory-append 工厂注入、agent-store 存储位置、index.ts 装配、config.ts/search.ts 路径清理、module-boundaries checker）

## 总体评价

移植忠实且解耦改造到位：scope 原语应用正确（Session/Agent 状态经装配层注入），存储位置按用户拍板改项目内，resume 机制保留并适配项目根匹配键，verify 闭环全绿。审查发现 1 个 🔴 容器切换句柄过期问题（已修复+回归测试），2 个 💭 陈旧注释（已修复）。

## Spec 对照（第 6 维度，独立报告）

对照 `specs/agent-core-port.md`：

| 检查 | 结果 |
|------|------|
| spec 要求但缺失/部分实现 | 无——所有成功标准已达成（typecheck/test/check/verify 全绿、解耦断言零命中、存储位置项目内、resume 自动恢复） |
| scope creep | 无——未越界做 Out of Scope（外设接口未移植；computer-use.ts 保持未注册；无 sqlite） |
| 实现与决策冲突 | 无——但**决策登记滞后**：核心决策"解耦方式 = 工厂注入"在 code-review 中演进为"工厂注入（getter 活引用）"（解决容器切换问题），已同步更新 spec/design/plan 三件套 |

## 🔴 阻塞项（必须修复）

1. **`src/index.ts` createTools 值快照注入 → 容器切换后句柄过期**（已修复）
   - 事实：`createTools({ session, engramStore, agentId })` 注入值快照，`/resume`/`/fork`/`/new` 切换容器时 `session` 变量重新赋值，但工具闭包仍持有启动时的旧对象——`state_update`/`memory_append` 会写旧容器。
   - 原因：解耦改造从"每次自探测"（原实现，能跟随切换）改为"注入"（快照），引入回归。
   - 修复：工厂签名改 getter 活引用 `createStateUpdateTool(() => session)` / `createMemoryAppendTool(engramStore, () => currentAgentId)`；`currentAgentId` 声明上移；新增回归测试"容器切换后 getter 活引用跟随新会话"（state-update.test.ts，4 passed）。
   - 状态：已修复，`npm run typecheck` + 测试通过。

## 🟡 建议项（应该修复）

无（本次审查未发现必须修复的建议项）。

## 💭 小改进（锦上添花）

1. **`src/config.ts:9` 顶部注释路径过时**（已修复）——`$MYPI_CONFIG → ./config.toml → ~/.mypi/config.toml` 实际是 `~/.agent/config.toml`；已更新为 `$MYPI_CONFIG → ~/.agent/config.toml → ./config.toml`。
2. **`check.config.json` 根目录白名单**（已修复）——运行时数据目录 `.mypi/` 报 warning，已加入 allowedDirs（同 .git/node_modules 处理）。
3. **`src/tools/builtins/data/` 注释含历史自探测描述**（未改，有意保留）——注释提及原 `new AgentStore()` 自探测是**历史说明**（解释为什么改造），非代码残留；verify:decouple 断言已排除注释行。可选：改纯历史引用为"（历史参考）"标注，避免未来 grep 误报。

## 统计

| 级别 | 数量 |
|------|------|
| 🔴 阻塞项 | 1（已修复） |
| 🟡 建议项 | 0 |
| 💭 小改进 | 3（2 已修复，1 有意保留） |

# Postmortem: agent 核心接口移植（scope 原语解耦重构）

> 时间：2026-08-08
> 场景: 记录 agent 核心接口移植（复制实现 + scope 原语解耦改造）实施后的自检结果与发现的问题，沉淀改进措施
> 工作流：develop-workflow（spec → design → plan → implement → review → verify）
> 角色链：main（规划/实施/review）

## 做了什么

- 从旧 mypi agent 核心（参考源 = MYPI_REF）复制全部源码到本项目 `src/`（agent/llm/parser/config/session/tools/hooks/memory/tui/subagent-runtime/agent-profiles/compaction/cli-harness + tools/docs + 9 个内嵌测试）
- 按 Scope 原语解耦改造：`state-update`/`memory-append` 工具自探测（App 级隐式持有反模式）→ 工厂注入（getter 活引用）；修复 `process.cwd()` bug
- 存储位置按用户拍板改项目内 `{projectRoot}/.mypi/agents`（原 `~/.mypi/agents` 用户主目录）；resume 匹配键改项目根
- 硬编码路径清理（config.toml 路径、bash.exe 路径、错误提示文本）——no-user-path 合规
- 构建配置与测试并入 src/（根目录白名单合规）；check 引擎迁移红线（`*`→hooks、`tui`→`*`）+ moduleStructure 开启
- 闭环自测命令 `npm run verify`（typecheck + test + check + 解耦/存储断言）

## 自检结果

| 检查项 | 结果 |
|--------|------|
| 文档三件套（spec/design/plan） | ✅ 落盘且 check 合规 |
| typecheck | ✅ 零错误 |
| test（核心 + check 引擎） | ✅ 全绿 |
| check（20 项） | ✅ 0 错误，2 条 baseline 已知存量 warning |
| 解耦断言（工具零自探测） | ✅ verify:decouple 通过 |
| 存储位置（项目内 .mypi/agents） | ✅ verify:store 通过 + 冒烟验证 |
| resume（二次启动自动恢复） | ✅ 冒烟验证"已自动恢复 agent_xxx" |
| code-review（5 支柱 + spec 对照） | ✅ 1 🔴 已修复，审计落盘 audits/ |

## 发现的问题

1. **容器切换句柄过期（🔴，code-review 发现）**：createTools 值快照注入 → `/resume`/`/fork`/`/new` 切换后工具写旧容器。根因：解耦改造从"每次自探测"改为"值注入"时未考虑容器热切换的活引用需求。修复：getter 活引用 + 回归测试。
2. **根目录白名单与运行时数据目录冲突**：`.mypi/` 数据目录报 warning，加入 allowedDirs。
3. **陈旧注释**：config.ts 顶部路径注释与实现不符（`~/.mypi` vs `~/.agent`）。

## 改进措施

1. **注入语义用 getter 而非值快照**——凡是"装配层维护可变指针（当前 session/agent）"的场景，注入 getter 保证跟随切换；审查清单新增此项。
2. **复制源码后先跑 check 再改**——本次先复制跑 typecheck 拿到改造点清单，但 check（白名单/no-user-path）应在复制后立刻跑一次，早暴露路径类问题。
3. **修改存储路径语义时要同步检查注释**——路径相关改动伴随注释更新，避免"代码改了注释没改"。

# Review: 18-agent-md-rollout 对抗式审查报告（阶段 C：13 模块 agent.md + 委托链路实测）

> 时间：2026-08-10
> 场景: plan 18 阶段 C 铺开（AgentSwarm 13 子 agent 并行写 agent.md）+ 子模块开发委托链路首次实测。审查：程序化 check（size/freshness）+ 主 agent 抽查语义 + 委托链路有效性评估。

## 审查方式

阶段 C 是**批量文档生成**（13 份 agent.md，模板/check 已定稿于 plan 17）——审查分层：
1. **程序化**（agent-md-rules check）：size（≤60 行 + 纪律 ≤15）+ freshness（引用真实存在）——13 份全过
2. **抽查语义**（主 agent 手动）：3 份对照代码核验（非全量——模板已定稿，质量门在 check + 抽查）
3. **委托链路评估**（本报告重点）

## 委托链路实测结论（核心）

**链路有效**：13 模块并行 coder subagent（AgentSwarm）完成，主 agent 仅收 SubagentResult 摘要 + 统一验证——**上下文未被实现细节填满**（每份摘要 ~500 token vs 逐模块开发 ~5000+ token，省 ~10x）。

**发现的问题**：

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🔴 | agent-md-rules freshness 只认 `isFile()`——agent.md 引用目录（文档地图指向 `src/profiles/`、`.agents/skills/mypi-hooks/`、`src/ocr/` 等）被误报 AGENT_MD_STALE_REF（8 处） | ✅ checker 改 `isFile() || isDirectory()`——目录引用合法；补测试用例 |
| 2 | 🟡 | no-process-timestamp 误报：compaction agent.md 引 research 文件名（含日期）+ openhands-tools 引 MCP 协议版本号（2024-11-05）——非过程性信息 | ✅ ignorePatterns 加 research 路径模式 + 协议版本号 |
| 3 | 🟡 | 委托 subagent 对"无 spec/reviewer"模块的处理不一致（有的写"无独立 spec"，有的引用最接近 spec 如 tool-system-v2） | ✅ 主 agent 抽查确认均可接受（模板允许"最接近 spec 或省略"）；记录为委托 prompt 后续可细化 |
| 4 | 💭 | 部分 subagent 引用 reviewer 时发现文件名与模块名不一致（openhandstools-reviewer 无连字符）——按真实文件名引用，正确 | 留档 |

**做得对的（委托质量）**：
- 13 份全部自检行数/纪律/引用（35-52 行，纪律 6-14 条——全部达标）
- 全部对照代码取证（subagent 报告含 grep/Read 证据）：openhands-tools 的 per-session keyed Map、hooks 的 observe-only、tui 的红线、memory 的 isValidAgentId 防穿越、screen-mcp 的 14 工具三处登记——**无假纪律**
- 无 reviewer 的模块如实不引用（防 freshness 拦）——subagent 都读了 agent-md-rules 的 PATH_REF_RE 规避误报

## 程序化 check 结果

- agent-md-rules：7 测试全绿（含新增目录引用用例）
- module-structure：4 测试全绿（requireAgentMd=true 后 MODULE_AGENT_MD_MISSING 零报——16 模块全覆盖）
- `npm run check` 25 项全绿 / verify 全绿

## 统计

| 级别 | 数量 | 处置 |
|------|------|------|
| 🔴 Error | 1（checker 目录引用误报） | 修复 |
| 🟡 Warning | 2 | 修复 |
| 💭 Info | 1 | 留档 |

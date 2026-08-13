# 开发实例：agent-gateway（本地委派网关 + capability 体系）

> 创建日期: 2026-08-13 15:40
> 场景: 用户拍板"先做 agent_runtime 封装（类似本地化 agent-server），通过 capabilities 封装 kimi code 的 agent 工具，做好这层再基于 capability 体系重构 workflow"——本项目开发任务执行依据（实例文件，入库持久）

## 当前阶段

Orient（实例化完成）→ **Spec** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

做一层**本地委派网关（agent-gateway）**：capability 声明式封装子 agent 委派（先 kimi code 原生 agent 工具，后续 agent-core 可插拔），替代"裸调 agent 工具 + 随机性 prompt"的工作流现状。

## 关键决策/上下文（用户拍板 + 讨论结论）

- **方向修正（2026-08-13）**：不做一步到位的"src/ 插件化 coder 替代 kimi 原生 agent 工具"（改动太大）；先做 agent_runtime 封装层 = **本地化 agent-server**，capability 化封装 kimi agent 工具，做好后基于 capability 体系重构 workflow
- **capability 形态**：声明式组合（AskUserQuestion 拍板）——capability = 工具面 + 沙箱约束 + 输出契约 + 系统提示词片段；profile = 组合，从配置装配；**不做 Cordis 式完整插件生命周期**
- **委派入口**：CLI 本地一次性（拍板）——主 agent 后台 bash 拉起（task notification 事件驱动通知），跑完退出
- **与 agent-server 关系**：独立进程（拍板）——src/ 直连 LLM 自包含，不依赖 kimi runtime；agent-server 继续管大脑/小脑
- **替代范围（修正）**：先只做 agent_runtime 封装层（capability 体系），**不直接替代 kimi 工具**；explore/research/judge/steer 仍走现有机制
- **命名**：`agent-gateway`（参考 dsh 术语表 gateway = "适配进程/网络/RPC/API 边界"；不撞 agent-server/openhands-client/subagent-bridge）——**待 spec 审查时用户拍板**
- **capability 载体**：声明式定义（核心）+ kimi Agent 文件 frontmatter（tools/disallowedTools/subagents）作为 kimi 后端适配映射（官方双重强制检查 = 确定性门控）；agent-core ToolRegistry 作为后续后端
- **后端顺序**：先 kimi 后 agent-core（AskUserQuestion 拍板）
- **dsh 术语表参考**（deepseek-harness 仓库 `docs/i18n/terminology.md`，研究源码区）：capability=能力（≠feature）；seam=可替换能力整体（Definition/Provider/Consumer 三角色）；gateway=适配边界；provider=提供方
- **kimi 官方文档关键发现**：Agent 文件 tools/disallowedTools **双重生效**（模型可见 + 执行前强制检查）→ 确定性门控；子 agent 上下文完全隔离（new 语义）；子 agent 状态持久化 `会话目录/agents/{id}/wire.jsonl` + tasks/ 生命周期

## 本任务判据/验收要点

1. `npm run check --strict` 全绿（新增模块须有 spec/design/plan + agent.md/README/devlog + types.ts）
2. 术语表新增 `agent-gateway` 词条（capability 语义、禁用 agent_runtime 目录名约束）
3. capability 声明模型：类型定义（types.ts 先行）+ 配置装配（profile 组合）
4. kimi 后端适配：capability → kimi Agent 文件 frontmatter 映射（tools/disallowedTools 生成）
5. CLI 委派入口：本地一次性（后台 bash + task notification），帮助 --json 满足 CLIHelpResponse 契约
6. 测试：capability 解析/装配 + frontmatter 映射 + CLI 契约（自测试命令验证所有原始目标）

## 待确认项

- [x] 模块名 agent-gateway 已确认（2026-08-13 用户指示参考 dsh 术语表定名，spec 决策表 #5 登记）
- [x] 模块落点：src/agent-gateway/（design 定，package.json bin 注册全局命令）
- [x] capability 声明文件格式：kimi Agent 文件超集（md + frontmatter，扩展字段网关自消费）——零转换，design §capability 声明映射
- [x] 第一个 capability profile（coder）工具面白名单：Read/Grep/Glob/Edit/Write/Bash/ReadMediaFile/WebSearch/FetchURL/TodoList/TaskList/TaskOutput（coder.md 落盘）

## 参考

- workflow 入口 `.agents/skills/develop-workflow/SKILL.md`（阶段文件按需 Read）
- 术语表 `project_develop_docs/specs/project/terminology.md`
- 研究报告 `research/2026-08-13-2301-deepseek-harness.md` + `research/2026-08-13-2253-pydantic-ai-2.md`

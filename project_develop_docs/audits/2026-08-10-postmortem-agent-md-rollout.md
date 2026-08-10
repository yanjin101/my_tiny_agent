# Postmortem: 2026-08-10 阶段 C 铺开（plan 18——13 模块 agent.md + 委托链路首测）

> 时间：2026-08-10
> 场景: 模块 agent.md 机制阶段 C：AgentSwarm 并行委托 13 个 coder subagent 写 agent.md + 子模块开发委托链路首次实测。复盘委托链路有效性 + 暴露的问题。
> 工作流：Spec → Design → Plan → **委托 Implement（首测）** → Review（程序化 + 抽查） → Verify → Commit
> 角色链：主 agent（架构统筹 + 验收）+ 13 coder subagent（实现委托）

## 做了什么

1. AgentSwarm 并行委托 13 个 coder subagent 写 agent.md（每组 1 个模块，prompt 含"先读 agent.md 模板 + 对照代码取证 + ≤60 行"）
2. 主 agent 收尾：check 验证 + 抽查 3 份语义 + requireAgentMd 翻 true
3. 修复：agent-md-rules 目录引用误报（isFile → isFile||isDirectory）+ no-process-timestamp 误报豁免

## 自检结果

| 检查项 | 结果 |
|--------|------|
| 委托链路（Implement 阶段） | ✅ 有效——13 模块并行，主 agent 上下文省 ~10x |
| 程序化 check（size/freshness） | ✅ 13 份全过（修 checker 后） |
| 抽查语义 | ✅ openhands-tools/hooks/tui 对照代码属实 |
| 对抗式审查 + postmortem | ✅ 成对落盘 |
| verify | ✅ 全绿 |

## 发现的问题

### 根因 1：freshness checker 设计缺陷——目录引用误报（8 处）

agent-md-rules 的 PATH_REF_RE 提取反引号内路径后只查 `isFile()`——但 agent.md 文档地图**合理引用目录**（`src/profiles/`、`.agents/skills/mypi-hooks/`、`src/ocr/`），8 处误报。**checker 设计时只想到"引用文件"，没考虑"引用目录"是文档地图的合法形态**。

**预防**：checker 语义 = "引用路径真实存在"（文件或目录），非"必须是文件"——写 check 时从语义出发（存在性），不从形态出发（isFile）。

### 根因 2：no-process-timestamp 误报 2 处（research 文件名 + 协议版本号）

agent.md 引 research 文件名（`2026-08-06-1605-kimi-code-compact.md` 含日期）+ MCP 协议版本号（2024-11-05）——是**引用/协议常量**，非过程性信息。no-process-timestamp 的正则无法区分"日期出现在引用里" vs "日期作为过程标注"。

**预防**：豁免模式补 research 路径 + 协议版本号（已有 protocolVersion 豁免先例，本次补 research 形态）。

### 根因 3（委托链路特有）：subagent 对"无 spec/reviewer"处理不一致

13 个 subagent 对无 spec/reviewer 的模块处理方式不统一（有的写"无独立 spec——见 README"，有的引用最接近 spec）——**委托 prompt 的边界说明不够精确**，subagent 各自发挥。虽均可接受（模板允许），但暴露委托的"语义一致性问题"。

**预防**：委托 prompt 对"无 X 时怎么办"给明确 fallback（本次已给"最接近 spec 或省略"，但 subagent 理解有偏差）；后续委托任务可加"遇到模板未覆盖的情况，按最保守选项（省略）"。

## 改进措施（预防分流）

| 坑 | 分流去向 |
|----|---------|
| check 从形态出发不从语义出发（isFile 误伤目录） | 📖 写 check 先问"语义是什么"（存在性）再写实现；agent-md-rules 已修 |
| no-process-timestamp 误报引用类日期 | 🔒 豁免模式已补（research 路径 + 协议版本号）——check 配置层 |
| 委托 prompt 边界不精确致 subagent 行为不一致 | 📖 委托 prompt 模板加"未覆盖情况按最保守选项"——develop-workflow「子模块开发委托」节可补 |

## 下次如何避免

1. 写新 checker：先定语义（存在性/内容/格式）再实现——"引用路径真实存在"≠"必须是文件"
2. 委托 prompt：对边界情况（无 spec/无 reviewer/模板未覆盖）给明确 fallback，不留给 subagent 发挥
3. 委托链路已验证有效——大模块/批量文档可放心委托，但**验收不能省**（check + 抽查 + 审查三层）

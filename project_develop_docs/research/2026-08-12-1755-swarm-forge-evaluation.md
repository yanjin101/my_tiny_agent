# 研究报告：swarm-forge 评估（自包含 agent runtime 候选）

> 创建日期: 2026-08-12 17:55
> 场景: plan 35 挂起后，用户要求研究"不依赖 openhands-sdk 甚至 kimi code agent runtime 的自包含方案"——swarm-forge（https://github.com/unclebob/swarm-forge，unclebob = Bob Martin）为第二候选（第一候选 semantica 已排除：非 runtime 无门控）。
> 方法: explore agent-126 只读研究（GitHub 主页/README/handoff-protocol.md/swarmforge.bb/handoffd.bb/six-pack 分支 role prompt/four-pack 分支 conf）
> 结论: **不适用**（编排层非 runtime，无工具级门控，设计哲学相反）——但通信面集中化 + 出站强校验可借鉴

## 一句话定位

swarm-forge 不是 agent runtime，而是"**tmux 为底座的多 agent 协作编排层**"——git worktree 隔离 + 文件式 handoff 协议 + 终端窗口，把外部 agent CLI（codex/claude/copilot/grok）编排成 TDD + Gherkin + 质量门的软件开发流水线（Bob Martin Clean Code 方法论工程化）。

## 与我们的匹配度

| 我们的需求 | swarm-forge | 结论 |
|-----------|------------|------|
| agent runtime（事件循环/工具执行/会话） | ❌ 无（完全借外部 agent CLI） | 替代不了壳角色 |
| **bash 门控/工具白名单/审批**（核心痛点） | ❌ **完全没有**——权限责任外包给被托管 CLI（官方示例透传 `--dangerously-skip-permissions`） | 零贡献，哲学相反 |
| ACP 协议 | ❌ 不支持；agent 白名单硬编码（claude/codex/copilot/grok）——**kimi 无法接入** | 不能托管 |
| 多 agent 协作（编排） | ✅ 自带（handoff 协议 + daemon 单点投递 + git worktree 隔离） | 局部可借鉴 |

## 对我们的启示（按价值排序）

1. **通信通道集中化 + 出站强校验**（最值得借鉴）：daemon 独占通信通道（agent 无直接访问权）+ 出站消息只有受限类型（git_handoff/note）+ 身份由通道推断不可伪造 + 校验失败附修复指导——"确定性工程保下限"的通信面落地。对应 openhands-mcp 的 steer/handoff 可借鉴。
2. **git worktree 角色隔离 + commit 引用协作**：比"共享工作区 + 路径限制"更根本的结构性隔离（大脑/小脑多会话可考虑按工作树/分支隔离）。
3. **配置驱动拓扑**：`swarmforge.conf` 一行声明一个角色（role/agent/worktree/接收模式）——与 service manager def 思路一致。
4. **分层 constitution**：共享默认文章 + local-*.prompt 增补覆盖——提示词知识分层管理，可借鉴角色 prompt 组织。
5. **可观测 + watchdog 恢复** + 睡眠抑制（长任务防主机休眠）——长闭环可加。

## 待确认

- [?] star 数（2196）/LICENSE 缺失（GitHub API 限流 + 未遍历全分支——正式决策前 gh api 复查）
- [?] handoffd.bb 失败恢复细节未完整核对（不影响门控结论）

## 结论汇总（两个候选）

semantica（数据/治理底座）+ swarm-forge（编排层）都**不是自包含 agent runtime**，都无法替代 openhands-sdk 的壳角色，且都无门控能力——**反证"门控必须长在执行工具的那一层"**。真正符合"自包含 runtime"的候选待继续：pi agent（用户已装）、OpenAI Agents SDK / Agno / LangGraph 等。

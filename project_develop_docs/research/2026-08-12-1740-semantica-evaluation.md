# 研究报告：semantica 评估（自包含 agent runtime 候选）

> 创建日期: 2026-08-12 17:40
> 场景: plan 35（Bash 门控）集成验证发现 acp-hook patch 打错类后，用户要求研究"不依赖 openhands-sdk 甚至 kimi code agent runtime 的自包含方案"——semantica（https://github.com/semantica-agi/semantica）为第一候选。
> 方法: explore agent-125 只读研究（GitHub 主页/README 1619 行/ARCHITECTURE/docs/pyproject/gh API 元数据）
> 结论: **不适用**（非 agent runtime，无门控能力）——但反证"门控必须长在执行工具的那一层（壳层）"

## 一句话定位

semantica 不是 agent runtime，而是"LLM/agent 之下的**确定性数据与治理底座**"——自托管知识图谱 + 可解释推理 + 决策溯源（W3C PROV-O）的 Python 基础设施层（"The Open Source Palantir for AI Agents"）。**不含 agent 循环/工具执行/会话管理**。

## 与我们的匹配度

| 我们的需求 | semantica | 结论 |
|-----------|----------|------|
| agent runtime（事件循环/工具执行/会话） | ❌ 无（靠外部框架跑 agent） | 替代不了壳角色 |
| **bash 门控/工具白名单/审批**（核心痛点） | ❌ **完全没有**（它不执行工具；只有服务认证 + 注入防护 + 事后决策规则审计） | 无门控能力 |
| ACP 协议 | ❌ 不支持（MCP 只是被调用的工具端） | 不能托管 agent |
| 记忆/审计/决策台账 | ✅ 核心强项（图谱 + PROV-O 溯源 + decision 一等对象） | 局部可借鉴 |

## 对我们的启示（按价值排序）

1. **门控必须长在执行工具的那一层（壳层）——semantica 是反例印证**：它把门控全留给上层框架（因为自己不执行工具）。我们的 plan 35 Bash 门控方向（agent-server 层）是对的，问题在实现细节（patch 类名错误），不在方向。
2. **决策溯源模型可借鉴**：`record_decision()` → 因果链（CAUSED/INFLUENCED/PRECEDENT_FOR）→ 决策台账——与我们的 trace 落盘 + review 复盘同构，但结构化更高。span 树可参考"决策节点 + 因果边"建模（不必引入整套库）。
3. **确定性工程强印证**：它明确"graph/reasoning/provenance 全部确定性、无 LLM 参与"——与 AGENTS.md「确定性工程 × Agent 混合驱动」哲学一致。

## 待确认

- [?] GitHub 代码搜索需登录无法全仓搜 ACP（三重文档证据充分，可信度高）
- semantica v0.6.x 迭代极快 API 频繁变动——若引入作依赖有稳定性风险（只借鉴设计则规避）

## 下一步方向（讨论中）

用户目标 = 自包含 agent runtime（不依赖 openhands-sdk/kimi）——候选：pi agent（用户此前提到，已装）、其他 agent runtime（OpenAI Agents SDK / LangGraph / Agno / CrewAI 等）。semantica 排除。

# 调研：Agent 自审计/自纠错 — 子 Agent 审查自身输出
> 场景: 调研 Agent 自审计/自纠错机制

> 来源：AgentSwarm 并行搜索（8 路），覆盖 GitHub + arXiv
> 时间：2026-07-28
> 方法：参见 `project_develop_docs/research/README.md` — 调研方法

## 一、核心发现

"AI agent 自我审查/子 agent 审查自身输出"在 2025-2026 年成为一个独立的子领域。
市场上有大量项目在做，但**没有一个项目同时做到"shell hook 强制注入 + MCP 大脑 + drift detection"**。

这正是 Overseer 的差异化空间。

---

## 二、GitHub 项目（按相关性排序）

### 1. Correctless — `joshft/correctless`（65★，2026-07 活跃）

> "写代码的 agent 永不审查自己的输出"

**架构：** 6 个独立 agent 管线：Spec Agent → Reviewer Agent → Test Agent (RED) → Implementer → QA Agent → Verifier。

**审查机制：**
- Review 从 spec 阶段就开始"攻击"实现
- Test 在实现之前就写测试，Implementer 不知道测试内容
- Bash hook 强制执行阶段门控（`workflow-gate.sh`），阻断代码编辑越界
- 事后分析/QA 发现反馈到未来 spec 和 review，形成自闭环

**与 Overseer 的映射：** agent 职责分离 + 门控 hook 设计，与 mypi hooks 系统高度吻合。

### 2. Flow-Next — `gmickel/flow-next`（667★，2026-07-28 今日活跃）

**架构：** Agent 编排工作流层，6 个命名交接对象，**对抗门控（Adversarial gates）**——plan 和 implementation 由不同模型（RepoPrompt / Codex / Copilot / Cursor）交叉审查。

**审查机制：**
- 每个 worker subagent 重新读取 spec + task + git state，避免 token 污染
- 28 个 agent 原生技能覆盖完整生命周期
- Memory/glossary/decision records 作为工作流副产物自动累积

**与 Overseer 的映射：** subagent spawn + 对抗审查 + 自改进记忆循环，与 mypi 的 hooks + subagent-runtime 几乎同构。

### 3. Dao Code — `tigicion/dao-code`（1285★，2026-07-28 当日活跃）

**架构：** 基于 DeepSeek V4 的终端编码 agent，内置跨会话自验证记忆和反思层。

**审查机制：**
- **Challenger：** 失败连击时启动独立质疑子 agent 审查前提
- **Refocuser：** 长任务每 N 轮重申原始目标防止 scope creep
- **Reply-challenger：** 同一问题重复出现时触发
- 三者都运行在**缓存复用 fork** 上，几乎不增加 token 开销
- 跨 session 记忆：启动时**确定性验证**每条记忆是否仍然适用

**与 Overseer 的映射：** 三个独立审查子 agent 各自专注一个维度，与 mypi 的多 hook 事件设计一致。

### 4. SoloDawn — `huanchong-99/SoloDawn`（304★，Rust）

**架构：** 专门"抓取和修复 AI 幻觉"的自治系统，4 级质量门禁 + 自修复循环。

**审查机制：**
- Terminal Gate（文件级）→ Branch Gate（分支级）→ Acceptance Review（评分 ≥ 90 通过）→ Repo Gate（全仓库级）
- 门禁失败 → 结构化修复指令发回终端 → 终端自行修复 → 自动重检（最多 10 次自救）
- 主 Agent 动态生成子 Agent，操控 Claude Code / Codex 等 8 种 AI CLI

### 5. Fable Harness — `Miguok/fable-harness`（197★，2026-07 活跃）

**架构：** OODA 循环 + 多方对抗审查 + TDD 验证门控。

**审查机制：**
- **多方对抗审查：** 每次大结论并行派出 3 个 subagent——Skeptic（逻辑漏洞）、Red-team（安全风险）、Simplifier（过度工程）
- 结论只有多数 survive 才被信任
- 审查 subagent 运行在**隔离上下文**，中间 token 被丢弃，并行执行

**与 Overseer 的映射：** 多方对抗 subagent 审查 + 隔离上下文 + 门控 hook，与 mypi 的 subagent-runtime + hooks 设计高度一致。

### 6. ADAM (Claude Adam) — `lukaszraczylo/claude-adam`（3★，2026-07-28 当日活跃）

**架构：** Claude Code 的自改进层，轻量 hook 观察会话摩擦信号。

**审查机制（三个层级，0 LLM 成本 → 按需 LLM → 自动门控）：**
- **Observation（0 LLM 成本）：** 确定性正则 + 计数器 + 环形缓冲区检测 11 种信号（correction / retry_loop / tool_error_loop / dead_end / edit_churn / build_loop 等）
- **Analysis（按需 LLM）：** 分析师对信号聚类、评分，生成 proposal
- **Auto-apply rubric：** 复合评分系统（跨 session 证据 + 正确性 + 爆炸半径 + 冷却期 + 矛盾检测），仅低风险改进自动应用
- **A/B measurement：** 自动应用有 7 天前后信号计数对比

**与 Overseer 的映射：** 事件驱动的观察层 → 分析师（子 agent）→ 提案 → 门控审核，与 mypi 的 hook 系统结构惊人相似。

### 7. Loopcraft — `hiphapis/loopcraft`（3★，2026-07 活跃）

**架构：** Claude Code 的循环工程插件。持久化记忆库 + 自纠 hook + 5 阶段"失败→知识"蒸馏协议。

**审查机制：**
- **loop-task：** Maker 产出 → 独立 Verifier 子 agent 评分（不见推理过程，防作弊）→ 失败重试 → 真实 Gate（测试/类型检查）→ 提交（带 `Loop-Verified: n/m` 印记）
- **Distill 协议（5 阶段）：** Fail → Investigate → Verify → Distill → Consult，失败转化为已验证的可复用规则
- **三 hooks：** SessionStart 注入记忆 / Stop 阻断未更新状态就退出的会话 / PreCompact 在上下文压缩前督促持久化进度

**与 Overseer 的映射：** Maker/Verifier 分离 = 自审查子 agent 模式；Distill 协议 = overseer 纠正记忆；hooks 事件点与 mypi hooks 系统完美对齐。

### 8. Devil's Advocate — `brandonsimpson/devils-advocate`（18★，2026-07 活跃）

**架构：** Claude Code 插件，为每个任务添加 adversarial self-critique。

**审查机制：**
- **Independence gate：** 审查 agent 用独立的 subagent 执行，不看到作者的 reasoning trace，只看到 artifacts 和代码库
- 20 条代码评审标准（7 维度）+ 22 条计划评审标准（10 维度）
- 二进制 PASS/FAIL，每个 FAIL 要求 `file:line` 证据和 fix 建议

### 9. Claude Nexus Hyper Agent Team — `asiflow/claude-nexus-hyper-agent-team`（18★，2026-05）

**架构：** 32 个专家 agent + 对抗审查 + 贝叶斯信任校准 + 自改进元认知循环。

**审查机制：**
- 32 个领域专家 agent，通过 NEXUS syscall 协议协调（SPAWN / SCALE / RELOAD 等）
- **贝叶斯信任账本：** 每个 agent 的正确率通过验证者裁决的贝叶斯融合校准
- **动态专家招聘管线：** talent-scout 检测覆盖缺口 → recruiter 执行 8 阶段招聘
- 6 状态 agent 生命周期：candidate → probationary → active → trusted → deprecated → retired

### 10. DM-Code-Agent — `hwfengcs/DM-Code-Agent`（148★，2026-07-28 活跃）

~1500 行可审计 Python Code Agent，v2 加入 Reflexion / Critic / Self-Consistency / Adaptive Replan。

---

## 三、arXiv 论文（按相关性排序）

### 1. Self-Authored Verification Is Unreliable（2607.24300，2026-07，全新）

> **核心洞察：** agent 自写的验证器不可靠（verifier-deployment gap）。
> 提出 **SEAL（Sealed Exogenous Acceptance Loop）**：保留自写测试，但通过固定 harness-side audit 验证。
> Agent 无法编写或查看 audit，仅接收 accept/reject 信号。

**对 Overseer 的意义：** ⚠️ hook 检查必须包含外部/不可篡改的验证维度，不能仅靠 agent 自检。

### 2. Behavioral Rules Framework（2607.13091，2026-07）

> **核心洞察：** 每次被接受的 review 评论被编码为持久化行为规则，在版本化指令文件中积累。
> 规则从 5 条增长到 18 条行为规则 + 15+ 语言标准，**0% 重复率**。

**对 Overseer 的意义：** 这正是 overseer 的纠正记忆机制的理论验证。

### 3. EDV: Execute-Distill-Verify（2606.24428，2026-06）

> **核心洞察：** 单 agent 自学习容易陷入自确认陷阱。EDV 框架：多异构 agent 并行探索 → 第三方 agent 对比分析 → 共识机制验证。

**对 Overseer 的意义：** 自确认陷阱正是 mypi overseer 要解决的问题，第三方 agent Verify 思路直接可借鉴。

### 4. The Self-Correction Illusion（2606.05976，2026-06）

> **核心洞察：** LLM 的"自我纠错"是 role-label 伪像——agent 愿意纠"别人的"错误但纠不了自己的，即使错误内容完全一致。

**对 Overseer 的意义：** ⚠️ 质疑了纯 prompt-based self-reflection 的有效性。Overseer 必须依赖**外部 hook 机制**（确定性触发），不能靠 agent 自觉反省。

### 5. Red Queen Gödel Machine（2606.26294，2026-06）

> Agent 和 evaluator 必须共同进化。在 coding benchmark 上，agent-as-a-judge 审查信号提升 pass rate，1.35x-1.72x 更少 token。

### 6. Proof-or-Stop（2607.14178，2026-07）

> 生命周期状态转换需要"证据门控"——审查通过、已测试、DONE 等状态必须绑定可机械验证的实时证据，否则禁止转换。

### 7. FCPAgent（2607.24167，2026-07-27，全新）

> 每个规划步骤表示为**可证伪的承诺单元（FCU）** + plan-test-repair 循环。

### 8. VIGIL（2512.07094，2025-12）

> 反省式运行时：监督"兄弟 agent"，摄入行为日志评估为结构化的情绪表示，维护持久的 EmoBank。

### 9. Reflection-Driven Control（2512.21354，2025-12，AAAI 2026 Workshop）

> 将 self-reflection 从事后补丁提升为**显式控制步骤**——运行时的内部反省循环，监控和评估自身决策路径。

### 10. SEVA（2606.29713，2026-06，ICML 2026）

> 结构化验证 agent，输出：evidence alignments + reasoning chain + calibrated confidence + 六类错误诊断 + 可操作修复。

### 11. Learning on the Job（2607.22157，2026-07-24）

> 冻结权重的 agent 从部署反馈中持续学习。从纠正学习达 2.6× 基线。记忆可跨模型迁移。

### 12. ClawArena-Team（2606.31174，2026-06）

> 第一个专门评测 LLM 作为"管理者"时编排、委托、协调子 agent 能力的基准（41 个多轮场景）。

### 13. AgentFixer（2603.29848，2026-02，IBM Research）

> 15 个故障检测工具 + 2 个根因分析模块。结构化故障检测+根因分析+修复推荐。

### 14. Self-Improvements Survey（2026-07，Zhe Ren 等，含 Jürgen Schmidhuber）

> 最全面的 Self-Improvement Agent 综述。系统分类：reflection-based / feedback-based / tool-interactive / multi-agent critique。

### 奠基性论文

- **Reflexion**（2303.11366，NeurIPS 2023）— self-reflection 的开山之作
- **Self-Refine**（2303.17651，NeurIPS 2023）— self-feedback 迭代精炼
- **SELF-RAG**（2310.11511，ICLR 2024 Oral）— 反思标记内化自我批判

---

## 四、综合：Overseer 的差异化定位

| 项目 | Shell Hook 强制注入 | MCP 大脑 | Drift Detection | 子 Agent 审查 |
|------|-------------------|----------|----------------|--------------|
| Correctless | ✅ Bash hook 门控 | ❌ | ❌ | ✅ 6 agent 管线 |
| Flow-Next | ❌ | ❌ | ❌ | ✅ 对抗门控 |
| Dao Code | ❌ | ❌ | ✅ Refocuser | ✅ Challenger |
| SoloDawn | ❌ | ❌ | ✅ Acceptance Review | ✅ 动态子 agent |
| Fable Harness | ❌ | ❌ | ❌ | ✅ 3 方对抗 |
| ADAM | ✅ hook 观察层 | ❌ | ✅ 11 信号检测 | ❌ 分析师单层 |
| Loopcraft | ✅ 3 hooks | ❌ | ✅ Distill 协议 | ✅ Maker/Verifier |
| Devil's Advocate | ❌ | ❌ | ❌ | ✅ Independence gate |
| **Overseer（目标）** | **✅ Shell Hook 注入** | **✅ MCP Server** | **✅ LLM + heuristic** | **✅ 待实现** |

**结论：** 市面没有项目同时做到四点。Overseer 的架构方向正确，下一步是集成子 agent 审查机制。

---

## 五、对我项目的直接影响

1. **ADAM 的 0 LLM 成本信号检测** — 可以用确定性正则+计数器检测 11 种摩擦信号，不需要每次调 LLM
2. **Loopcraft 的 Maker/Verifier 分离** — 子 agent 审查不应看到主 agent 的推理过程
3. **Self-Correction Illusion 论文** — 不能依赖 agent 自觉反思，必须用外部 hook 强制触发
4. **Behavioral Rules 论文** — 纠正规则要版本化、持久化、启动时验证
5. **Fable Harness 的三方对抗** — 每次审查用多个角度的 subagent，取多数决

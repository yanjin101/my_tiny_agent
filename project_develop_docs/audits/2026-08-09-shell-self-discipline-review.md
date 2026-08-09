# Review: 12-shell-self-discipline 对抗式审查报告（壳侧约束——🔴 处置 + 端到端实测）

> 时间：2026-08-09
> 场景: 12 shell-self-discipline **补做对抗式审查**（代码已提交 6065e4a 后补审——流程违规纠正，用户指出"验证前你不应该至少审查一遍代码吗"）。new 实例双 agent：agent-32 代码/spec + agent-33 文档/流程，发现 2🔴+7🟡+9💭，处置含端到端实测裁决。

## 审查阵容

- **agent-32**（代码/spec，new 实例，读 openhandsclient-reviewer + 壳源码）：直接读 openhands-sdk 源码（models.py/conversation_router.py/acp_agent.py/pattern.py）逐字段核对
- **agent-33**（文档/流程，new 实例）：三件套一致性 + plan ticket + 审查时序

**流程违规确认**：代码 6065e4a 先于对抗审查提交（audits 无 12 报告）——本报告为补审 + 修复提交。

## 核心发现与处置

### 🔴 代码审查（agent-32，2 项，全部处置）

| # | 发现 | 端到端实测裁决 | 处置 |
|---|------|--------------|------|
| 🔴-1 | **壳 confirmation_policy/security_analyzer 对 ACP 会话无效**——大脑会话 agent_kind:"acp"（kimi 子进程），ACP step override 原生路径从不调用 _requires_user_confirmation；acp_agent.py grep 零命中 + request_permission auto-approve | **实测确认**：配置可真实下发写入壳状态（confirmation_policy ConfirmRisky + security_analyzer PatternSecurityAnalyzer 均写入成功），但 run 后 blocked_actions 恒空、execution_status 直接 finished——**ACP 形态零效果**（built-in 工具不受约束） | **文档诚实标注**：spec/design/README/代码头注释改"配置器定位 + ACP 不消费确认链"；spec 待办补"约束 built-in 端到端生效需改壳或走 kimi ACP 侧——需用户拍板" |
| 🔴-2 | **high_patterns 替换语义覆盖壳默认 11 条高危命令模式**（rm -rf/sudo rm/mkfs 等）——Pydantic 无 merge | **实测确认**：传 1 条 → 壳只剩 1 条（默认 11 条消失） | **代码修复**：SHELL_DEFAULT_HIGH_PATTERNS（壳默认 10 条复制）+ LAYOUT_GUARD_PATTERNS（布局 4 条）= DEFAULT_LAYOUT_GUARD_PATTERNS（14 条）；测试断言保留壳默认（rm/sudo/mkfs/os.system）+ 布局（screen_window_move 等） |

### 🟡 文档审查（agent-33，7 项，全部处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | 提交先于审查（audits 无 12 报告） | 本报告落盘 + plan 状态行补审查记录 |
| 2 | README 壳侧节未同步 PatternSecurityAnalyzer（示例无法编译） | README 壳侧节重写（Pattern + high_patterns 14 条 + 🔴-1 边界） |
| 3 | design 类型定义段 safety_experiences 与自身机制节矛盾 | design 类型段改 high_patterns |
| 4 | spec 旧表述残留 2 处（safetyExperiences） | spec 删 safetyExperiences（ShellGuardrailOptions 只留 threshold/confirmUnknown） |
| 5 | designs README 索引未登记 12 | 补 shell-self-discipline 行 |
| 6 | 坑记录分流未落实 | reviewer 已知坑补 4 条（REST 格式/替换语义/ConfirmRisky 阈值/ACP 不消费） |
| 7 | spec 成功标准"审批者 = guardrail LLM"与实现不符（Pattern 确定性无 LLM） | spec/design 措辞改"审批者 = 壳 confirmation 链（Pattern 判定 → ConfirmRisky），非主 agent" |

### 💭 建议（9 项，部分已顺手处理）

- 💭-5 ERR 缺 code 字段 / 💭-6 env 只认 "false" / 💭-7 约束下发时序（goalStart 后）——登记 reviewer，后续消费方接入时处理
- 💭-8 InMemoryTransport.approvePermission 缺 sessionId——历史遗留，非本模块引入
- 💭-1/9 文件头注释新旧并存——已统一（🔴 处置时重写头注释）

## 合规确认（做得对的，实测证据）

- ✅ **壳格式对齐**（agent-32 逐字段核对源码）：REST 端点/body、kind 判别（DiscriminatedUnion computed_field）、ConfirmRisky 字段（threshold 拒绝 UNKNOWN）、PatternSecurityAnalyzer 注册
- ✅ **端到端实测**：配置真实下发写入（confirmation_policy + security_analyzer 查会话确认）；🔴-1/🔴-2 均实测坐实（非静态推断）
- ✅ ITransport.post 桥 / e2e_spawn 集成（失败不阻断）/ no-user-path / 测试 10+14 绿 / verify 24 项
- ✅ 修复后：shell-guardrail 测试全绿（14 条模式断言）+ typecheck 零错

## 结论

- **补审价值**：2 🔴 都是"配置下发成功 ≠ 约束生效"的认知盲区——🔴-1（ACP 不消费）+ 🔴-2（替换语义删防护）靠审查 + 端到端实测坐实，避免了"宣称已约束实际零效果"的交付
- **处置**：🔴-2 代码修复（保留壳默认防护）；🔴-1 文档诚实标注（配置器定位 + ACP 边界 + 待办拍板方向）；🟡 7 项全同步
- **流程教训**：提交前必须对抗式审查（本次违规靠用户提醒纠正）——developer-workflow「验证时机三连」已含"审查必做"，执行要落实
- **提交清单**：shell-guardrail.ts（🔴-2 修复 + 头注释）+ 测试（14 条断言）+ spec/design/README（🔴-1 标注 + 🟡 同步）+ designs 索引 + reviewer + plan 状态行 + 本报告

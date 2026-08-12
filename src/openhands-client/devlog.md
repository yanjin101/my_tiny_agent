# devlog: openhands-client（模块过程记忆——决策/坑/演进/未决）

> 本文件是 openhands-client 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **acp-hook 注入落地**（待接线）：`acpHookPatchCode` 定义完成+测试全绿，但 agent-server 启动处无 exec（注入零落地）。接线目标 = 约束 3（Bash 门控）——方向待定（agent 文件 disallowedTools vs acp-hook 注入）。**当前壳实际 auto-approve 全放行**（坑：比没有更危险）。
- **ToolStateTracker 接线**（候选）：no_progress→STUCK / escalate 判定层实现完整，无生产实例化——goal 会话监督原语候选，约束 3 评估。
- **IMemoryStore 类型残留**：memory/types.ts 接口声明保留（无实现，仅类型）——如需彻底清理由主 agent 定。

## 决策记录

- **改名 acp-hook → approval-gate**（2026-08-12）：模块更名 `src/openhands-client/approval-gate.ts`（曾用名 acp-hook，术语表登记禁用旧名）——语义 = 壳侧审批门控（程序化审批门控，非 kimi code 事件 hook）；归属 = openhands-client 消费层的"审批决策"业务（ACP 协议 wire 细节由 agent-server 壳内处理，不暴露消费层——消费层只定义门控判定 + 生成 patch 指令，由 service-manager 编排注入）。接线结论（源码取证）：kimi acp-server 跑完整 agent-core-v2 引擎 → policy 链（default mode = manual，Bash 不在 default-tool-approve → fallback-ask 无条件 ask）→ interaction-bridge 发 ACP session/request_permission → 壳 `_OpenHandsACPBridge.request_permission` 回调（ACP client SDK 自动路由，当前 auto-approve）→ approval-gate monkey-patch 替换为三态门控。**防重开**：旧名 `acp-hook` 只在历史文档（plan 13/audits/坑记录）出现，新文档一律 approval-gate。
- **底座接线状态治理**（2026-08-12，plan 36）：approval/guardrail 完整死链（零生产消费方）→ 归档 `archive/2026-08-12-dead-code/`；acp-hook/tool-state-tracker 保留待约束 3 接线。**防重开**：不再把 approval/guardrail 当"可用底座"（README 已标 ⚠️ 已归档）。
- **md 即知识源**（2026-08-12）：子 agent 开发本模块的知识源 = agent.md + README + devlog（不投喂主 agent 认知）。子 agent 产出与底座冲突 = md 信息不足 → 修 md 再重试。
- **审批/判定上移消费方**（2026-08-09）：本模块零业务判定（纯适配层）——审批/STUCK/escalate 判定归消费方（当时指 ToolStateTracker，现未接线）。
- **门面瘦身**（移植时）：index.ts 只保留核心导出 + createOpenHandsClient（删 cli/serve/tool-service re-export）。

## 坑记录

- **坑：曲解 kimi 审批源码（yolo 模式实验误导 + patch 字段 bug 掩盖真相）**（2026-08-12，plan 35 集成验证）：**现象**：深入 kimi 源码 6 个方向（config/session-new/agent 文件/disabledTools/壳拦截/回调门控）全部误判"kimi 不产 ask / 审批内部闭环"，差点定版软约束。**根因**：① 测试时 `~/.kimi-code/config.toml` 是 **yolo 模式**——`yolo-mode-approve` 直接 approve，kimi 不发 request_permission（壳回调零调用），误以为"kimi 内部 auto-approve 闭环"；② 初版 patch `_tool_name` 只提取 `name/tool`，但壳回调收到 **ACP `ToolCallUpdate`**（字段 title/raw_input，无 name/tool）→ 提取空 → 判定 pass → 调原方法 auto-approve 放行（Bash 照常执行，掩盖真相）；③ 探针独立 spawn kimi 常 end_turn 不触发工具循环。**真相（源码取证 + 小实验）**：**manual 模式 kimi 产 ask + 发 request_permission + 壳回调被调**（CALLED 日志实证）→ approval-gate 可拦截 Bash（端到端铁证 `Tool "Bash" was not run because the approval request was cancelled.`）。**预防**：① 改 approval-gate 前查 config `default_permission_mode`，manual 才测试审批流；② patch 提取 ACP 字段用 title/raw_input（勿用 name/tool）；③ 端到端验证加 CALLED 日志区分"被调但放行" vs "从未被调"；④ 真实链路用 openhands 壳建会话（探针不可靠）。**分流**：📖 README「ACP 工具门控机制」节 + agent.md 纪律 11 条 + reviewer 文件。
- **坑：acp-hook patch 打错类（_OpenHandsACPBridge vs ACPAgent）**（2026-08-12，plan 35 Step 3 集成验证发现）：`request_permission` 实际在 `_OpenHandsACPBridge`（acp_agent.py:1041），**不在 `ACPAgent`（:1500）**——patch 执行 `ACPAgent.request_permission = _hooked` 抛 AttributeError → fail-open → 门控未生效（Bash 照常执行）。**根因**：acp-hook 原始设计迁移时的认知错误（注释"acp_agent.py:1410"行号对但类名错）；TS 侧测试只断言生成的 patch 字符串内容，**未在真实 SDK 环境验证注入**（coder 的"Python 侧实跑 8/8"用的是 mock 类）。**预防**：SDK 类归属必须源码取证（grep class 定义定位，不信注释）；注入类测试必须在真实 SDK 环境跑。关联：plan 35 挂起，方向评估中（用户要求研究不依赖 openhands-sdk/kimi 的替代方案）。
- **坑：死代码循环**（2026-08-12 死代码审查）：approval/guardrail/acp-hook/ToolStateTracker 全套底座实现+测试全绿但零接线——根因 = 底座未文档化（README 以"可用 API"姿态）+ 主 agent 投喂掩盖（coder 知识来自 prompt 非 md）。预防：README/agent.md 底座状态 ⚠️ 标注 + md 即知识源机制。关联：pit 无编号（治理级坑，plan 36 postmortem）。
- **坑：acp-hook 注入零落地**（2026-08-12 审查）：monkey-patch 指令定义完成但无端到端注入——"承诺了安全能力但实际壳 auto-approve 全放行"。预防：README 标注 ⚠️ 未接线（2026-08-12 已标）。
- **坑：审批入口误导**（2026-08-12 审查）：README "审批入口 = ToolStateTrackerOptions.allowPrefixes"——ToolStateTracker 无消费方，等于没有审批入口。预防：README 审批现状更正（壳 auto-approve + openhands-mcp confirm 命令面）。

## 演进里程碑

- **2026-08-12（终局）**：manual config + approval-gate 壳回调——Bash 门控集成验证生效（reject cancelled 铁证）；_tool_name/_layout_reject 修复（ACP ToolCallUpdate title/raw_input）；README「ACP 工具门控机制」节沉淀
- **2026-08-12（改名）**：acp-hook → approval-gate（术语表登记）；接线结论源码取证（kimi policy 链 → request_permission → 壳回调）
- **2026-08-12（plan 36）**：approval/guardrail 归档；README/agent.md 底座状态标注；md 即知识源治理
- **2026-08-12（plan 34）**：e2e-mcp env 注入 OH_BRAIN_MCP_CONFIG（大脑挂 brain-link）——本模块 transport 支持 mcp_config 传壳
- **2026-08-10**：run-subagent 骨架（plan 22 subagent-bridge）——judge/steer 复用
- **2026-08-08~09（移植）**：从 mypi 复制实现 + scope 原语解耦（02/03 移植）；approval/guardrail/acp-hook 定义

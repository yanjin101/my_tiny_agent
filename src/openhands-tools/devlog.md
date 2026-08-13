# devlog: openhands-tools（模块过程记忆——决策/坑/演进/未决）

> 本文件是 openhands-tools 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **e2e-mcp 状态残留治理**（pit 80 坑 B）：abort 后 per-session keyed client 残留策略待明确（插入顺序 = 最近；spawn 写、abort/finish 清、observe/intervene/result 复用最近）——复用时确认清理语义。

## 决策记录

- **不注册（computer-use 未注册拍板延续）**（2026-08-09 spec 拍板）：移植骨架 + 测试可跑、接入按需——**e2e-mcp 例外**（plan 33，2026-08-12）：项目级 `.kimi-code/mcp.json` 挂载给主 agent（service 托管 8126）——「主 agent 只挂 e2e MCP」约束落地；cu_*/screen_* 仍不注册。
- **brainClient 反模式消除**：模块级 `let brainClient`（参考源自标"反模式边缘"）→ **per-session keyed Map**（e2e-mcp，keyed by session_id）——App 级隐式持有 = scope 原语反模式；setClientFactory 注入时清 Map（测试隔离）。
- **cu_run 契约拍板 = 路径读取注入全文**（plan 06 审查）：cu_run 必须读 workflow 文件内容注入 instruction——**不靠小脑自觉读文件**（坑 59）。
- **SKILL.md 模板内联**：闭环指令模板 GOAL_INSTRUCTION_TEMPLATE 常量内联（参考源读 computer-use 外部资产，本项目无）——不读外部资产，测试断言"闭环流程"。
- **screen 链路裁剪 13 文件**：dispatch/digest/layout/screen-bridge/throttle 零 import（computer-use 链路核心，依赖未移植外设）。
- **硬编码路径全 env 注入**：OH_BASE_URL/OH_PROJECT_ROOT/OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR——no-user-path。
- **cu_review 移除（plan 40 收尾）**：brain-link 通用 path 写入口（resolve 白名单防 `../` 逃逸）已删除——复盘能力提升为方法论 skill（`.agents/skills/review/SKILL.md`），大脑文件写唯一通道 = cu_save_* 三命令（命令内写死路径，零逃逸面）。

## 坑记录

- **坑 59：cu_run 不注入 workflow 全文 → 小脑读文件失败**：传路径让被管会话自觉读文件会失败——契约拍板"路径读取注入全文"（读 workflow 文件注入 instruction）。
- **坑 80：errHits 空 ≠ 任务未完成**（机制自证误当验收判据）：errHits 语义 = 工具调用错误计数，不是任务完成度——e2e_result 的 completed 判定不能以"errHits 非空"为准；验收判据 = 官方 final_response + 独立证据。坑 B：e2e-mcp 状态残留（abort 后会话不干净）。
- **坑 66：用户叫停未停彻底**（stop_goal 只停 goal 层）：goal 层 paused 后大脑 agent loop 可能继续、小脑独立会话无人停——e2e_intervene 叫停要覆盖壳多层会话（abort 不针对 goal 循环终止语义）。

## 演进里程碑

- **2026-08-13（plan 40 收尾）**：cu_review 从 brain-link 移除（工具面 11→10）——复盘方法论封装为 review skill（`.agents/skills/review/`），大脑文件写唯一通道 = cu_save_* 独立 stdio MCP（brain-save-mcp）
- **2026-08-13（plan 40）**：新增 brain-save-mcp（cu_save_workflow/pitfall/audit 三命令，独立 stdio MCP——命令内写死路径，wrap-before-exposing；不进 brain-link，职责域分离）

- **2026-08-12（plan 34）**：brain-link service 托管（8125）+ env 注入 OH_BRAIN_MCP_CONFIG（大脑挂 cu_*）/ OH_CEREBELLUM_MCP_CONFIG（小脑挂 screen_* 白名单）——双会话 MCP 接线闭合（审查 agent-118/119 处置）
- **2026-08-12（plan 33）**：e2e-mcp service 托管（8126）+ 项目级 mcp.json 挂载主 agent（约束 2 落地；审查 agent-115/116 处置）
- **2026-08-10（plan 27）**：steer 工具面移入 openhands-mcp 内部托管（独立 8127 停用移除）
- **2026-08-09（plan 06）**：移植（cu_* 11 + e2e_* 4，参考源 `openhand_service/tools/`）；对抗式审查 agent-12/13（1🔴+4🟡、1🔴+5🟡 已处置）；cu_run 契约拍板

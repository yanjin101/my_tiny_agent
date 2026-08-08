# Review: 06-openhands-tools 对抗式审查报告

> 时间：2026-08-09
> 场景: 06-openhands-tools 实施完成后后台对抗式审查（new 实例双 agent：代码/spec + 文档/流程）的发现与处置落盘——SKILL「对抗式审查」要求审查结论写入审查报告（audits/）

## 审查阵容

- **agent-12**（代码/spec 对照，**new 实例**，读 `openhandstools-reviewer.md`）：spec 决策表 8 条 / MCP 协议边界 / per-session 状态 / env 注入 / cu_review 白名单
- **agent-13**（文档/流程，**new 实例**，读 `openhandstools-doc-reviewer.md`）：plan ticket / 三件套一致性 / AGENTS 同步 / no-user-path / 提交边界

**实例选择**：两 agent 均 new（不 resume）——沿用"审查一律新实例"拍板（resume 对抗衰减实证）。

## 核心发现与处置

### 🔴 唯一阻塞：cu_run workflow 契约与实现矛盾（两 agent 同点命中）

- **证据**：`brain-control.ts` description/schema 写"workflow 全文内容（不是文件路径）"，实现 `readFileSync(args.workflow)` 按路径读——LLM 按契约传全文必 ENOENT，**工具 100% 不可用**；传路径能跑但契约明说"传路径会空转"。
- **根因**：参考源同 bug（坑 59 修复为路径读取后 description 未同步），移植照抄。
- **拍板**（两 agent 修复方向相反，取 agent-13 建议 + 参考源坑 59 意图）：**保留路径读取实现**（防小脑拿到路径字符串空转），统一 description/schema/spec/design/plan 措辞为"workflow 文件路径，server 读文件内容注入 instruction"；加 `required:["workflow"]` + 空校验（原"必填"描述三处矛盾一并理顺）。

### 🟡 处置（验收前修）

| # | 发现 | 处置 |
|---|------|------|
| 1 | AGENTS.md:168 移植节奏未同步（cu_*/e2e_* 已移植仍列"待移植"） | 168 行更新（06 已移植，screen 工具服务仍待移植） |
| 2 | types.ts "单一事实源"落空（ToolDef/BrainControlServerOptions/ClientFactory 零引用，实现侧重复定义） | brain-control/http-mcp/e2e-mcp 改 import types.ts 类型，删内联重复定义 |
| 3 | e2e-mcp per-session Map 无清理（design 承诺"session 结束清理"） | e2e_intervene abort/finish 后 delete Map 条目（goalId 指定或最近） |
| 4 | BRAIN_STATE_DIR 全会话共享但注释"per-session 隔离"名不副实 | 注释修正为"当前单活跃会话语义，目录共享" |
| 5 | research 文件（kimi-hook-mechanism）混入 06 工作区 | 单独提交（不混入 06） |
| 6 | review_confirmed 路径缝隙（auditsDir 根级 vs 模板子目录级 → 恒 false） | 内联模板改根级 `goal_memory/audits/`（与 ENV.auditsDir 默认一致） |
| 7 | http 模式工具调用无超时（stdio 有 30s） | brain-control/e2e-mcp 的 http callTool 包 withTimeout（30s） |
| 8 | resolveBrainClient 无效 goalId 静默 fallback（破坏性操作可能错目标） | 无效 goalId 报错（提示传本进程 spawn 返回的 goalId） |

### 💭 处置（部分修，部分落盘追踪）

| # | 发现 | 处置 |
|---|------|------|
| 1 | e2e_spawn session_id 空时返回值与 Map key 错位（"ok" vs e2e-<ts>） | 修：返回 id 与 Map key 一致（fallback 时间戳 key 也返回） |
| 2 | 文件数口径三处不一致（"6 文件"漏 types.ts，实际 7） | spec/plan 统一"7 文件（5 源 + 2 测试）" |
| 3 | cu_get_events 描述"阻塞 ≤30s" vs 实现 10s | 描述改 10s（看门狗 30s 兜底） |
| 4 | OH_WORKDIR 未登记环境变量清单 | README 环境变量表补 OH_WORKDIR |
| 5 | cu_review path==root 边界绕过白名单 | 落盘追踪（写入目录会失败，极端边界） |
| 6 | brain-control close() 不释放 client/transport | 落盘追踪（stdio 进程退出自然清理，影响低） |
| 7 | import.meta.main 非项目惯例（serve/cli 用 bin 包装） | 接受（tsx 支持，运行时是 tsx） |
| 8 | StdioServerTransport `as never` 类型断言 | 落盘追踪（SDK 类型不匹配硬转） |
| 9 | respond 死检查（server 永非 null） | 落盘追踪（无害） |

## 合规确认（做得对的，实测证据）

- 工具面完整性（cu_* 11 无 brain_*、e2e_* 4 无 cu_/screen_ 外露）✅
- cu_review resolve 白名单防 `../` 逃逸（越界 isError + 文件不落盘）✅
- per-session Map 消除 `let brainClient` 反模式 + setClientFactory 清 Map（测试隔离）✅
- env 注入（grep mcp_service/computer_use_goal_runtime/盘符零命中，注释除外）✅
- resetTaskState 零调用（03 语义——run 总是 sessionNew）✅
- SKILL.md 模板内联（常量 + 占位符替换，测试断言"闭环流程"）✅
- 测试串行模式 + mock 注入 + 断言无硬编码项目名/盘符 ✅
- 零新依赖（SDK/zod 已装）+ 门面无反向 import + run-all 注册 ✅
- plan ticket：状态/Blocked by/一次一个/前置条件 ✓

## 结论

- **两 agent 均 new 实例**：同一 🔴（cu_run 契约）双命中——参考源缺陷照搬，属"复制实现"环节应抓未抓的适配点；修复 = 拍板语义（路径读取）+ 统一措辞，成本低
- **修复后状态**：typecheck 0 错误 / brain-control 6 + e2e-mcp 12 全绿 / check 22 项 / verify 待终跑
- **坑分流**：cu_run 契约坑（参考源描述/实现不同步）进 openhandstools-reviewer 已知坑；💭 项落盘追踪
- **提交清单**：06 三件套 + src/openhands-tools/（7 文件 + README）+ run-all/AGENTS.md/designs-README + 2 reviewer + 本审查报告 + research 文件（单独 commit）

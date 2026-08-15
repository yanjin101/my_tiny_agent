# 任务实例：大脑工具面极简重构（兼容 dsh 极简模式）

> 创建日期: 2026-08-15 15:20
> 场景: 大脑（被管 agent）执行 e2e 任务过慢（每步 LLM 推理 30-100s）+ 工具面嵌套 JSON 增加模型解析负担。洞察：deepseek-v4-flash 对 dsh harness 工具过拟合——复用 dsh 极简模式重构大脑工具面（spec: `project_develop_docs/specs/modules/brain-tool-minimal.md`，7 决策已确认）。

## 当前阶段

- Spec（已落盘 7 决策）→ Design（已确认，check 全绿 + workflow design 门禁通过）→ **Implement（当前，plan 66 已认领：`project_develop_docs/plans/66-brain-tool-minimal.md`）** → Test → Verify

## 本任务判据/验收要点

1. 工具数 7 → 4：cu_act（动作）/ cu_observe（观察）/ cu_memory（记忆 recall+save）/ cu_status（状态 status+trace）——旧 11 工具删
2. 输入 = 扁平 JSON `{command, ...扁平参数}`（对齐 SWE-bench）；输出 = 纯文本 body + 行尾状态（`[error: ...]` 是数据非 isError）
3. cu_act/cu_observe 的 command = **简短动作名**（click/type/hotkey/...非 screen_* 全名）→ brain-link 内部映射层分发到 screen-tools（引擎零改动）
4. cu_status 返回 `phase: 环境准备|执行|复盘` + 环境就绪标志 + last_action + stalled（**无 step**）；phase 由确定性工程惰性验证维护（三分屏 win API 检查）
5. 工具描述 = bash 原语风格（环境事实+用法指引，不含"失败会怎样"元描述），定稿后逐字固定
6. 迁移策略 C：一次性替换（旧工具删、无双轨）；同步更新注入模板/测试/文档/观测页
7. check --strict / npm test / npm run verify 全绿

## 关键决策/上下文（防压缩丢失）

- 用户大计划（原话方向）："dsv4 f 模型对他们家 harness 工具做了大量训练（过拟合）…复用 dsh 极简模式做好大脑工具面接口"
- research：`project_develop_docs/research/2026-08-15-1320-dsh-minimal-dual-tool.md`（bash + str_replace_editor 双工具编码调研；"扁平 JSON 更熟"标注为推断待实测）
- dsh 参考：bash `{command: string}` 单参数；str_replace_editor `{command, path, old_str, new_str}` 扁平 JSON
- 已拍板：返回纯文本化（决策 1）、4 工具合并（决策 2）、cu_status 任务状态（决策 3）、去 step（决策 4）、映射层 command 分发（决策 5）、phase 惰性验证推进（决策 6）、一次性替换（决策 7）
- 去 step 理由（用户原话）："小脑本来就是无状态的为什么需要step呢"
- phase 由确定性工程维护（非大脑自报——"大脑老是认为可观测面搭好了"坑）
- 三分屏坐标标准（plan 63）：终端左 x0/w640、观测中 640/w640、操作面右 1280/w1280（2560 屏宽，归一化 0.25/0.25/0.5）
- 现有实现落点：brain-link.ts（STATIC_TOOLS/CU_ACT_BASE/CU_OBSERVE_BASE/CU_INPUT_METHOD_TOOL/CU_SCHEMA_TOOL + call/callCerebellum 分发 + dispatchSingleAction/dispatchObserve/dispatchInputMethod）+ brain-save-mcp.ts（cu_save_workflow/pitfall/audit + cu_recall）+ computer-use-user-interact.ts（注入模板）+ e2e-mcp.ts（spawn/steer）+ brain-session.json（sessionId/at——phase 扩展点）
- 注入模板旧工具引用点：computer-use-user-interact.ts 全文（cu_act 结构化 {tool,args}/cu_trace/cu_get_events/cu_save_*/cu_status）——重构后全部换新名/新形状

## 待确认项

- 4 工具命名（cu_act/cu_observe/cu_memory/cu_status）——spec 待决点，design 中确认
- cu_schema 移除（渐进详情并入描述）——spec 待决点
- cu_act 简短 command 具体清单（design 定：click/type/hotkey/act/layout/perceive/region/title/list/size/input_method/icons...）

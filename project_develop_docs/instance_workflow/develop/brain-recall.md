# 任务实例：记忆机制 P0——cu_recall（决策前按需召回读工具）

> 创建日期: 2026-08-15 07:30
> 场景: 大脑记忆机制缺失闭环——cu_save_*（workflow/pitfall/audit）写 goal_memory，但**无读工具**：GOAL_INSTRUCTION_TEMPLATE 说"读坑记录/审计"却无工具可调（只能裸 Read/Grep 或靠提示词注入）。P0 = 补"决策前按需召回"读工具 cu_recall。

## 当前阶段

- Spec（待写）→ Design → Plan → Implement → Test → Verify

## 本任务判据/验收要点

1. **cu_recall {goalKey?, keywords?}**：读 {goalKey}/pitfalls.md + workflow-{v}.md
2. **keywords 子串筛选**（简单匹配，不引 RAG——用户明确"简单子串匹配即可"）
3. **拼接返回给大脑** {ok, hits: [{source, content}], count}——把"写的经验"变"能按需用的知识"
4. **放 brain-save-mcp**（与 cu_save_* 同面——读写同域，plan 40 职责域）
5. check --strict / npm test / npm run verify 全绿

## 关键决策/上下文（防压缩丢失）

- 用户 P0 定义（原话）："加一个'决策前按需召回'的读工具（最核心，补缺失闭环）…建议新增 cu_recall {goalKey?, keywords?}：读 {goalKey}/pitfalls.md + workflow-{v}.md；按 keywords/goalKey 筛选相关条目（简单子串匹配即可，不引 RAG），拼接返回给大脑。意义：把'写的经验'变成'能按需用的知识'"
- 现状：cu_save_workflow（写 {goalKey}/workflow-{v}.md 覆盖递增）/ cu_save_pitfall（追加 pitfalls.md）/ cu_save_audit（写 audits/）——只写不读
- 本复测痛点：大脑反复踩"输入法/路径"坑（坑 98/99）——cu_recall 能在决策前召回"输入前查输入法、切后确认"，不重复踩
- 落点：brain-save-mcp.ts（3 个 cu_save_* + cu_recall 读 = 4 工具，读写闭环）
- goalMemoryRoot env 注入（默认 {projectRoot}/.mypi/goal_memory）

## 待确认项

- cu_recall 放 brain-save-mcp（读写同域）vs brain-link（控制面）——倾向 brain-save（与写同域，语义"读自己的记忆"）

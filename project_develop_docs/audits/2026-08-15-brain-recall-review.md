# Review: brain-recall（plan 60）

> 创建日期: 2026-08-15 08:00
> 场景: plan 60（cu_recall 决策前按需召回——补大脑记忆读写闭环）实施后审查。单模块小改动（brain-save-mcp + cu_recall 工具 + 测试），主 agent 自查。

## 审查对象

- spec: `project_develop_docs/specs/computer-use/brain-recall.md`
- 实现：brain-save-mcp.ts（TOOLS + cu_recall + handleRecall）+ brain-save-mcp.test.ts（5 用例）

## Spec 对照

| 决策 | 落地 | 说明 |
|------|------|------|
| cu_recall {goalKey?, keywords?} | ✅ | 读 pitfalls + workflow-*.md，keywords 子串筛选，拼接返回 |
| 落点 brain-save-mcp | ✅ | 与 cu_save_* 同面（读写同域），TOOLS 3→4 |
| 子串匹配（不引 RAG） | ✅ | content.includes(keyword)（任一命中保留） |
| 跨 goal 读 | ✅ | 不指定 goalKey 遍历 {root}/*/pitfalls.md（跳过 audits） |

## 发现

- 🔴 无
- 🟡 无
- 💭 跨 goal 读只读 pitfalls（不读其他 goal 的 workflow）——设计如此（workflow 强 goal 绑定，坑通用跨 goal）——合理

## 合规确认

- ✅ joinSafe 防穿越（assertGoalKey 拦截 .. / 路径分隔符——测试断言匹配实际错误消息）
- ✅ 无新依赖（node:fs 已有）；零 LLM（纯文件读 + includes）
- ✅ 测试 5 用例（指定 goalKey+keywords / 无 keywords 全部 / 跨 goal / 路径穿越拒绝 / 空记忆）
- ✅ brain-save-mcp 测试全绿；npm test / check / verify 全绿（WS flaky 偶发，重跑过）

## 结论

**通过**——cu_recall 补全大脑记忆读写闭环（写 cu_save_* + 读 cu_recall），子串筛选零依赖，路径安全。P0 核心达成。

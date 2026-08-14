# Postmortem: brain-recall（plan 60）

> 创建日期: 2026-08-15 08:05
> 场景: plan 60（cu_recall 决策前按需召回）实施 + 审查后的复盘。记忆机制 P0——补读写闭环。

## 过程合规

- 用户 P0 定义明确（"把'写的经验'变成'能按需用的知识'"）→ spec/design/plan → 自干（单模块小改动）
- 落点决策：brain-save-mcp（与 cu_save_* 同面——读写同域，语义一致"大脑操作自己记忆"）

## 关键点

1. **闭环补全**：大脑记忆从"只写不读"（cu_save_* 3 工具）→"读写闭环"（+cu_recall）。本次复测痛点（输入法/路径坑踩多次）——cu_recall 决策前召回坑 98/99，不重复踩
2. **确定性**：读 + 子串 includes（零 LLM，用户明确不引 RAG）——可复现、零依赖
3. **跨 goal 经验复用**：不指定 goalKey 遍历全部 pitfalls——通用坑（输入法）跨 goal 有效

## 坑记录 + 预防分流

- （无新坑——测试断言小调整：goalKey 非法在 assertGoalKey 拦截，错误消息"含路径分隔符/.."非"逃逸"，修正断言匹配实际）

## 验证

- brain-save-mcp 测试 12 全绿（原 7 + cu_recall 5）；npm test / check / verify 全绿（WS flaky 偶发重跑过）

## 结论

plan 60 达成：cu_recall 补全大脑记忆读写闭环（决策前按需召回）。**后续**：P1（engram 全量→按需，主 agent 核心）独立 plan；P2（教训代码化）持续纪律。

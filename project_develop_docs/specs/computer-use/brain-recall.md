# brain-recall — 记忆机制 P0：cu_recall 决策前按需召回（补读写闭环）

> 创建日期: 2026-08-15 07:35
> 场景: 大脑记忆机制缺失闭环——cu_save_*（workflow/pitfall/audit）写 goal_memory，但**无读工具**：GOAL_INSTRUCTION_TEMPLATE 说"读坑记录/审计"却无工具可调。P0 = 补"决策前按需召回"读工具 cu_recall——把"写的经验"变成"能按需用的知识"。

## 业务场景

大脑（被管会话）每次闭环会写复盘三写点（cu_save_workflow/cu_save_pitfall/cu_save_audit 到 goal_memory），但**决策前无法按需读回自己的经验**——反复踩同样的坑（复测实证：输入法/路径坑踩多次，坑 98/99）。缺一个"决策前召回已写经验"的读工具。cu_recall 补上：大脑决策前查坑记录/工作流，筛选相关条目，避免重复踩坑。

## 功能范围

### 什么要做

1. **cu_recall 读工具**（brain-save-mcp 加第 4 工具，与 cu_save_* 同面）：读 `{goalMemoryRoot}/{goalKey}/pitfalls.md` + `workflow-{v}.md`（全部版本）
2. **keywords 子串筛选**：按 keywords 数组子串匹配（简单 includes，不引 RAG——用户明确）；无 keywords 返回全部
3. **goalKey 路由**：指定 goalKey 读该 goal 的记忆；不指定读全部 goal 的 pitfalls（跨 goal 经验）
4. **拼接返回**：`{ok, hits: [{source, goalKey, content}], count}`——大脑直接可读

### 什么不做（Out of Scope）

- **不做 RAG/向量检索**（用户明确"简单子串匹配即可，不引 RAG"）
- **不做语义排序/相关性打分**（子串命中即返回，排序按文件顺序）
- **不改 cu_save_* 写工具**（读写同域但互不影响）
- **不做 engram 改造**（P1 独立——主 agent 核心，非本 plan）

## 约束

- **确定性**：文件读 + 子串匹配（可复现，无 LLM 参与）
- **零逃逸**：只读 goalMemoryRoot 下的 {goalKey}/ 目录（复用 cu_save_* 的路径约束——joinSafe 防路径穿越）
- **零新依赖**：node:fs 已有

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 工具形态 | **cu_recall {goalKey?, keywords?}**——读 pitfalls + workflow，子串筛选，拼接返回 | 用户原话"建议新增 cu_recall {goalKey?, keywords?}：读 {goalKey}/pitfalls.md + workflow-{v}.md；按 keywords/goalKey 筛选相关条目（简单子串匹配即可，不引 RAG），拼接返回给大脑" | §接口定义 |
| 落点 | **brain-save-mcp**（与 cu_save_* 同面——读写同域） | cu_save_* 是"大脑写自己记忆"，cu_recall 是"大脑读自己记忆"——同一工具面语义一致（plan 40 职责域：brain-save = 大脑本地记忆操作） | §功能范围 1 |
| 筛选 | **子串匹配**（keywords includes，不引 RAG） | 用户明确"简单子串匹配即可"——确定性、零依赖、可复现 | §功能范围 2 |
| 读取范围 | **指定 goalKey 读该 goal；不指定读全部 goal 的 pitfalls**（跨 goal 经验复用） | 大脑新 goal 决策前应能参考历史其他 goal 的坑（通用坑如输入法，跨 goal 有效） | §功能范围 3 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **主接缝 = brain-save-mcp 单测**：mock goalMemoryRoot 目录（写 pitfalls.md + workflow-1.md）→ cu_recall 断言：① 指定 goalKey + keywords 命中筛选 ② 无 keywords 返回全部 ③ 不指定 goalKey 跨 goal 读 ④ 路径穿越拒绝（joinSafe）
- **实机验证**：大脑闭环后 cu_recall 召回本 goal 坑记录

## 接口定义

### cu_recall（brain-save-mcp 第 4 工具）

```typescript
cu_recall {goalKey?, keywords?}
  // goalKey?（可选）：指定读该 goal 的记忆；不指定 = 读全部 goal 的 pitfalls（跨 goal 经验）
  // keywords?（可选）：字符串数组，子串匹配筛选（不引 RAG）；无 = 返回全部
  → { ok, hits: [{source: "pitfalls" | "workflow", goalKey, content}], count }
  // 读 {goalMemoryRoot}/{goalKey}/pitfalls.md + workflow-*.md（全部版本）
  // 子串匹配：content.includes(keyword)（任一 keyword 命中即保留）
  // 路径安全：goalKey joinSafe（防穿越），只读 goalMemoryRoot 下
  // 无命中/目录不存在 → { ok: true, hits: [], count: 0 }（不报错——记忆缺失正常）
```

## 成功标准

- [ ] cu_recall 读 pitfalls + workflow（指定 goalKey），keywords 子串筛选
- [ ] 无 keywords 返回全部；不指定 goalKey 跨 goal 读 pitfalls
- [ ] 路径穿越拒绝（joinSafe——非法 goalKey 不逃逸）
- [ ] 无命中/目录不存在 → {ok:true, hits:[], count:0}（不报错）
- [ ] brain-save-mcp 单测全绿；npm run check --strict / npm test / npm run verify 全绿
- [ ] 无新依赖、无 screen-mcp import 违规

## 待办/开放问题

- （2026-08-15）P1（engram 按需）独立 plan；P2（教训代码化）持续纪律

# 审查报告：plan 61 感知工具选型决策

> 创建日期: 2026-08-15 08:30
> 场景: plan 61（tool-selection-decision）对抗式审查——openhandstools-reviewer 审查工作区未提交改动（模板选型节 + 7 工具描述选型提示 + 大脑 profile 同步）
> 审查方式: git diff + 完整文件读取 + 4 处文本一致性核对（spec/design/模板/env.md/AGENTS.md）+ typecheck/test/check 验证

## 结论

- 🔴 阻塞违规：**无**
- 🟡 建议违规：1 项（brain-link.ts 三处"17"工具数错误——已修复）
- 💭 小问题：2 项（`<acceptance>` 占位符不匹配预存 bug——已修复；screen_icons 措辞可选——未改）

## 发现明细

### 🟡-1 brain-link.ts 三处"白名单 17 工具"事实错误（已修复）
- 位置：`brain-link.ts:191/247/373`
- 事实：EXPOSED_TOOL_NAMES 白名单 = **15 个**（screen-tools/types.ts:31-47 逐条数）；引擎 SCREEN_TOOLS = 16 个；无 17
- 根因：旧注释"14"在 plan 59（+screen_icons）后过期，plan 61 顺手改成"17"未核对
- 处置：三处改为"15"，与 screen-tools/types.ts + plan 61 spec 对齐

### 💭-2 `<acceptance>` 占位符从未被替换（预存 bug，已修复）
- 位置：`computer-use-user-interact.ts:69`（模板写 `<acceptance>`）vs `:133`（replace 目标 `<验收标准>`）——中英不匹配，注入残留字面占位符
- 预存（plan 61 前已存在），plan 61 新测试未覆盖
- 处置：模板改为 `<验收标准>`（与 replace 匹配）+ 测试补 2 条断言（含"errHits 非空"替换生效 + 无 `<acceptance>` 残留）

### 💭-3 screen_icons 括注"OCR 概率性同源"措辞（未改）
- `screen-mcp/src/types.ts` screen_icons 提示："不用于判布局（OCR 概率性同源）"——YOLO 概率与 OCR 概率同源但非同一物
- 语义准确（与 pit104 一致），纯润色，不阻塞，未改

## 合规确认（做对的）

1. 模板选型节 4 处文本逐字一致（模板/spec/design/env.md/AGENTS.md）零漂移
2. 不破坏模板结构（无反引号/`${}`/新增占位符，`<goal>/<搭屏步骤>` 替换路径不受影响）
3. description"只追加不改写"，7 工具既有文本零改动
4. 与 plan 55 渐进式零冲突（提示在首句后，cu_act 索引层 firstSentence 截断不受影响）
5. 模块纪律全守：零新依赖 / module-boundaries 通过 / EXPOSED_TOOL_NAMES（15）与 cu_*（7）未变
6. 测试有效：types.test.ts 5 用例 + brain-link.test.ts plan 61 用例（含审查修复后 8 断言）全绿
7. env.md（gitignored）与 AGENTS.md（tracked）双写一致，hook 重渲染不冲掉

## 验证（修复后）

- `npm run verify` EXIT=0（typecheck + 全量测试 61.7s + check 25 项 + 解耦/存储断言）

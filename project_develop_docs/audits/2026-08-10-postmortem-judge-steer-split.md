# Postmortem: plan 25（judge/steer 拆两版本）

> 创建日期: 2026-08-10 18:55
> 场景: plan 25 实施复盘——委托 coder 实现 + 主 agent 残留清理 + 双路对抗式审查（2🟡 + 5💭 全处置）+ 全量 verify 绿。

## 过程合规

- **流程**：spec 决策表更新（拆两版本）→ design v2 重写 → plan 25 落盘 → 用户批准 → 委托 coder（agent.md 作任务书）→ 主 agent 验收（抽查 + 残留清理）→ 双路对抗式审查 → 处置 → 闭环
- **红线守住**：runSubagent 骨架 / judge 命令 / subagent-mcp 工具契约零改动（审查 git diff 实证）

## 审查报错点复盘（怎么修 + 可避免性）

| 报错 | 根因 | 修法 | 可避免？ |
|------|------|------|---------|
| 🟡-1 旧路径 404 无测试 | plan 验收标准 1 写了"旧路径 404"但 Step 1 验证没落测试 | 补 serve.test 404 断言（36 passed） | ✅ 可避免——验收标准落成测试断言（verify:test 的软约束，靠自觉；Checklist 无此项） |
| 🟡-2 spec 内部 6 处 judge 残留 | design 重写了但 spec 未同步（coder 改文档时只改了 plan 指定处，spec 的"功能范围/决策表"残留旧词） | 整份 spec 重写对齐 | ⚠️ 部分可避免——委托任务书只列了"spec 已同步"未逐条列 spec 内部残留；**教训：委托任务书应写明"grep 残留清零"验收，而非"文档已同步"** |
| 🟡-3 plan 变更范围与实际不符 | 主 agent 清理 subagent-mcp 描述/README 但未同步更新 plan 清单 | plan 变更范围补记 | ✅ 可避免——收尾勾 checklist 前核对 plan 清单 vs 实际变更 |
| 💭-1 mock 命名过时 | coder 保留测试 fixture 命名（保守） | 3 次 replace_all 改名 | ⚠️ 可选——非阻塞，命名一致性提升 |

## 踩坑与避免措施（登记）

- **坑 70（新）**：委托 coder 任务书写"文档已同步"是断言而非验证——coder 只改 plan 指定文件，spec/design 内部残留需"grep 残留清零"式验收（本轮 🟡-2 根因）。**预防分流**：📖 委托任务书验收标准用可 grep 断言（如"`grep -rn 旧词 src/ project_develop_docs/` 零命中"），不写笼统"已同步"；plan checklist 加"变更范围 vs 实际 git diff 核对"项。
- **名词映射（后人读坑）**：`DEFAULT_SUPERVISOR_TASK` → `DEFAULT_STEER_TASK`（plan 25 改名，pit69 引用旧名——历史豁免）。

## 决策同步

- 拆两版本 = 命名/端点解耦，非骨架拆分（runSubagent 通用，judge/steer 共用）——用户拍板"拆开两个版本"，实施按最小侵入解耦
- 用户原话引用（"一个judge judge多个agent执行者"）在决策表保留 verbatim（引号豁免），正文全部 steer 化

## 遗留

- 💭-2/4/5 登记保留（brain-subagent spec 行文精度、pit69 旧名引用、subagent CLI 术语）——不阻塞，后续可演进
- 方向 3 后续：若 judge 混用验证+监督场景再出现，可演进 steer 独立角色（当前已拆，闭环）

## 闭环状态

- [x] 审查报告落盘（2026-08-10-judge-steer-split-review.md，成对）
- [x] 全量 verify 绿（typecheck + serve 36 + judge 25 + check 25/25 + decouple/store 断言）
- [x] plan 25 checklist 勾选 + 标"已完成"（待提交）

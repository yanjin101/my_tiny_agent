# 坑 70：委托任务书验收断言笼统（"文档已同步"是断言不是验证）

> 创建日期: 2026-08-10 18:55
> 场景: plan 25（judge/steer 拆两版本）委托 coder 实现——任务书写"spec/design 已同步（本 plan 前置完成）"，coder 只改 plan 指定文件，spec 内部 6 处 judge 残留（功能范围/决策表/成功标准）未清

## 模块

委托机制（coder subagent 任务书验收标准）+ 文档术语解耦（plan 25）

## 输入

- 委托任务书声明"spec 已同步（本 plan 前置完成）"
- coder 按 plan 清单改文件，未 grep spec 内部残留

## 输出问题

- 审查 🟡-2：specs/modules/subagent-bridge.md 内部 6 处 judge 残留（"调用 judge/监督者会话"/"judge 只提醒"/"judge 骨架"）与 design v2 不一致
- coder 认为"文档已同步"是事实（plan 清单里 spec 在"新增/修改文件"之外），主 agent 未在任务书里要求 grep 清零

## 根因

- 委托任务书验收标准用**笼统断言**（"文档已同步"）而非**可 grep 验证**（"旧词零命中"）——coder 按字面执行（只改清单文件），残留靠审查才发现

## 修复

- 整份 spec 重写对齐 design v2（主 agent 处置，审查后）
- plan 变更范围补记实际改动的 subagent-mcp/README/brain-subagent 文档

## 预防

- 📖 **委托任务书验收标准用可 grep 断言**：不写"文档已同步"类笼统表述——写"`grep -rn 旧词 src/ project_develop_docs/` 零命中（排除历史 plan/audits 与引号豁免）"——coder 可自验，主 agent 可复核
- 📖 **plan checklist 加"变更范围 vs 实际 git diff 核对"**：收尾勾选前 diff 确认清单内外无遗漏（本轮 🟡-3 同源）

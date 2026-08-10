# 坑 75：audits 落盘头部格式不符 doc-completeness

> 创建日期: 2026-08-10 22:30
> 场景: plan 27 收尾——审查报告/postmortem 落盘 audits/ 时头部写"审查日期/复盘日期"，缺 `> 创建日期:` + `> 场景:`，verify 时 2 个 doc-completeness error

## 模块

audits 文档规范（审查报告/postmortem 落盘格式）

## 输入

- 写 audits 时无模板参照（specs/designs/plans 都有 template.md，audits 目录没有）
- 按"审查日期"直觉写头部，与 doc-completeness 要求（创建日期 + 场景）不一致

## 输出问题

- 审查报告/postmortem 头部缺场景 + 创建日期格式错（`YYYY-MM-DD` 缺 HH:MM）
- verify 报 2 error（doc-completeness）

## 根因

- audits 无模板/格式说明（不知道格式，不是不知道要检查）
- 落盘后未立即跑 check（拖到 verify 才发现，违反检查时机三连）

## 修复

- 审查报告/postmortem 头部补 `> 创建日期:`（HH:MM）+ `> 场景:`
- 新增 `project_develop_docs/audits/template.md`（审查报告 + postmortem 双模板）
- audits/README.md 补「文档规范」节（头部格式 + 模板参照 + 命名规范 + 落盘后立即跑 check）

## 预防

- 🔒 **doc-completeness**（已程序化）：缺场景/格式错 → error 必报
- 📖 **audits/README 文档规范 + template.md**（已登记）：写 audits 先复制模板；落盘后立即跑 check（检查时机三连）
- 案例：audits/2026-08-10-postmortem-openhands-mcp-service.md（坑 5）

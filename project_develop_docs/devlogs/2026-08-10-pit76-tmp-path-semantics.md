# 坑 76：Write/Read 工具与 git bash 的 /tmp 路径语义不一致

> 创建日期: 2026-08-10 23:10
> 场景: integration-test-workflow 模板 Step 0 规定实例 workflow 文件存 `/tmp/coding_agent_workflow_log/`——用 Write 生成后用 bash ls 检查发现目录空，实际文件落到了另一个 /tmp

## 模块

工具路径语义（Write/Read 工具 vs git bash）+ workflow 模板实例文件位置

## 输入

- 模板写 `/tmp/coding_agent_workflow_log/{slug}-workflow.md`
- Write 工具生成实例文件 → bash `ls /tmp/coding_agent_workflow_log/` 检查 → 目录空

## 输出问题

- 实例文件"丢失"：Write 写到 `{当前盘}:\tmp\...`（如 `D:\tmp`），bash 看的是 `%TEMP%`（如 `C:\Users\...\AppData\Local\Temp`）——两处不是同一个 /tmp
- 用户问"tmp 目录在哪"才发现

## 根因

- Write/Read 工具用 Node 路径语义：`/tmp` = 当前盘根 `\tmp`；git bash 用 POSIX 映射：`/tmp` = `%TEMP%`——同一写法两种解释

## 修复

- 实例文件位置改入库：`project_develop_docs/instance_workflow/{type}/{slug}.md`（用户改拍板——/tmp 会清空 + 工具语义分歧，入库持久且项目内路径无分歧）
- 模板 Step 0 同步：develop-workflow → `instance_workflow/develop/`；integration-test-workflow → `instance_workflow/integration-test/`

## 预防

- 📖 **integration-test-workflow/develop-workflow Step 0**（已登记）：实例文件存 `project_develop_docs/instance_workflow/{type}/`（项目内路径，无工具/bash 语义分歧）
- 📖 **写 /tmp 路径前先确认工具语义**：Write/Read 的 `/tmp` = 当前盘 `\tmp`，bash 的 `/tmp` = `%TEMP%`——不一致是常态；落盘后用同语义工具校验（Write 后用 Read 而非 bash ls）
- 案例：本坑留档

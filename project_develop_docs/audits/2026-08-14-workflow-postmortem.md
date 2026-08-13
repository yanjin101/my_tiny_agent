# Postmortem：workflow 编排层（plan 43）开发复盘

> 创建日期: 2026-08-14 01:25
> 场景: plan 43 workflow 编排层（开发流程可执行化）开发完成后的阶段性复盘——过程合规、审查根因、决策同步、坑预防分流（retrospective skill：阶段完成后的复盘 → postmortem + 预防分流）。

## 过程概览

| 阶段 | 产出 | 备注 |
|------|------|------|
| 方案对齐 | 7 项拍板（AskUserQuestion x3） | 目标场景/模块落点/body 形态/判据/执行器/蓝本/goal 边界 |
| Orient | 实例文件 | 讨论结论落盘防丢失 |
| Spec | spec 决策表 7 条 | 全部用户拍板引用 |
| Design | types 完整定义 + 2 mermaid | baseline 登记 doc-order 误匹配 |
| Plan | plan 43，6 步 | 前置 = plan 42 已完成 |
| Implement | 委托 coder（agent-155） | 12 文件 + 34 测试全绿 |
| Review | 对抗式审查（agent-156） | **1 🔴（judge 裁决断链）+ 2 🟡 + 6 💭** |
| Fix | 委托 coder（agent-157） | 🔴+🟡 修复，34 → 38 测试全绿 |
| Verify | 全量 verify | 25/25 check + 38 workflow 测试 |

## 审查根因（为什么审查发现了 🔴）

**judge 判据裁决语义断链（🔴）**——最值得复盘：
- 根因：**双层 JSON 契约的语义错位**——agent-gateway CLI 外层契约 `data.ok`（= kimi 进程退出码 0），与 workflow 期望的"子 agent 裁决 JSON `{ok, reason}`"是两个层。实现者只解析了外层，假设 `data.ok` 就是裁决结果，但外层 ok 只表示"委派通道正常跑完"，不代表"验证通过"
- 更深层：**spec 写"结构化结论 ok/error"但没写清这个 ok 是子 agent 裁决还是通道状态**——契约二义性导致实现踩了最自然但错误的解读
- 教训：**跨模块的 JSON 契约必须写明"哪个层的 ok"**；测试要覆盖"语义最危险的路径"（裁决不达标但通道正常——不是进程失败路径）

## 决策同步确认

- spec 决策表 7 条全部落地（审查逐条验证无偏离）
- 审查处置中产生的语义澄清（judge = 外层通道 ok + 二次解析裁决 JSON）已回流 spec/README/devlog 三处

## 坑预防分流

| 坑 | 预防 | 分流去向 |
|----|------|---------|
| judge 裁决断链（双层 JSON 契约错位） | judge 分支二次 JSON.parse + 契约破坏 throw | 🔒 测试（3 用例）+ spec 语义写明 |
| file 判据目录恒真 | statSync().isFile() | 🔒 测试 |
| JUDGE_FAILED 空置 | executor 包 withCode | 🔒 测试 |
| doc-order 误匹配（plan 41 撞名） | baseline 登记两条 | 🔒 baseline |
| Windows .cmd EINVAL / GBK | spawnCompat cmd /c 兜底 + ENOENT 判定 | 📖 devlog |

## 里程碑

- 2026-08-14：方案对齐（7 项拍板）+ spec/design/plan 43 + 术语表 + 三件套 + baseline
- 2026-08-14：实现完成（coder agent-155，34 测试全绿）
- 2026-08-14：对抗式审查（agent-156，1 🔴 + 2 🟡）→ 修复（coder agent-157，38 测试全绿）→ verify 全绿

## 遗留/未决

- 💭 5 项追踪（spec 超时措辞澄清 / run 错误响应带 sessionDir / judge 跨 deadline / --file 错误码粒度）
- workflow 声明不支持 `{slug}` 变量（develop orient 判据硬编码路径，slug 化留待后续）
- agent-gateway 后续加 orient-coder/design-coder 等 profile 时，develop 声明可细化 capability
- develop-workflow skill 去留（实例验证后另立 plan 决定）

## 复盘结论

**过程合规性高**：7 项拍板全登记、三委托（实现/审查/修复）按流程、verify 门控严格、🔴 立即处置。**一个过程弱点**：跨模块 JSON 契约的"层语义"未在 spec 写清，导致实现踩了最自然但错误的解读——本 postmortem 登记"契约写层"教训，后续跨模块契约写明"哪个层的什么字段"。

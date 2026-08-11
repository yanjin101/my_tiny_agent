# Postmortem: 2026-08-11 plan 28（brain-dashboard 重定位）

> 创建日期: 2026-08-11 10:36
> 场景: plan 28 完成后的阶段性复盘（retrospective）——过程合规、审查报错根因、决策同步、坑预防分流。审查报告见成对文件 `audits/2026-08-11-brain-dashboard-review.md`。

## 过程合规

- 流程：spec（D2 拍板）→ design（部署/依赖/待办）→ plan 28 → **实例化 workflow（Step 0）** → 委托 coder（agent-97，任务书 = openhands-client agent.md）→ 主 agent 验收（verify 绿 + git diff）→ 对抗式审查（agent-98）→ 处置 → 本 postmortem
- 流程偏差（用户 catch 到"你有按开发流程来吗"）：初期 plan 28 未批准就准备开工 + **漏 Step 0 实例化 workflow** —— 用户纠正后补生成 `instance_workflow/develop/28-brain-dashboard-relocation.md`，后续按序走完

## 审查报错根因（为什么会被 agent-98 抓到）

| 问题 | 根因 | 处置 |
|------|------|------|
| 🔴 service README 未同步 | coder 不改 .md（委托边界正确），主 agent 验收时 git diff 只看了代码文件没立即补文档 | 主 agent 补齐六处 |
| 🔴 AGENTS.md 结构树未补 | 同上（结构树登记无静态检查） | 主 agent 补齐两处 |
| 🔴 spec/design 措辞与实现矛盾（"复用 openhands-client 调壳" vs 薄转发） | plan 28 写"薄转发"但 spec/design 沿用了 serve 时代措辞，回查不一致 | 措辞统一为"薄转发壳 REST（module-boundaries 不 import）" |
| 🟡-4/5 30s 无条件重连 + 手动选择被覆盖 | coder 实现功能正确但交互细节有缺陷，对抗式审查从"实时观测目标"反推发现 | connect() 复用 OPEN 连接 + userOverride 标记 |
| 🟡-7 shellFetch 无超时 | 转发挂起泄漏（manager 其他 readyCheck 都有超时，唯独转发没有） | AbortSignal.timeout(10s) |

## 决策同步（已持久化）

- 用户拍板（2026-08-11）：观测页归 openhands-client 模块 + service manager 静态托管（8124）——spec D2 更新 + design §2/§3/§6/§8 更新 + plan 26 去处标注 + terminology「服务托管分工」组（本批次，另一 commit 域）

## 坑预防分流（新增观察）

- **坑 N（check 盲区）**：README 服务注册表 / AGENTS.md 结构树 / spec-实现措辞一致性**无静态检查项**——"新增 service 定义/模块资产"后主 agent 必须主动同步文档三处（注册表 + 结构树 + spec/design 措辞回查）。分流去向：📖 **develop-workflow ⑤ git diff 验收检查**（主 agent 验收时 `git diff --stat` 核对文档是否随代码同步，缺则补齐——本坑是坑 4 的变体：坑 4 管"plan 变更范围漏文件"，本坑管"代码新增资产 → 三处文档登记"）；能代码化部分（如 README 注册表内容检查）待后续沉淀 check 项。

## 遗留/待办

- 🟡-8 阶段 badge 提取（壳无 stage 字段）——已登记 spec §5 待办，本 plan 不阻塞
- 💭 service.test 缺 XSS/穿越回归用例——防护实现完备，后续补
- agent-server 空闲回收（service manager 编排器角色）——架构结论已认可，实现另行 plan

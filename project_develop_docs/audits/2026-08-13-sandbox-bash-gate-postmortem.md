# Postmortem：plan 38 沙箱门控（大脑 workspace bash 底座）

> 创建日期: 2026-08-13 04:15
> 场景: plan 38 完成复盘——大脑自治闭环需要读写自身 workspace 文件，Bash 从"无条件 reject"扩展为沙箱门控（只放行 workspace 内文件读写，fail-closed）
> 关联: `audits/2026-08-13-sandbox-bash-gate-review.md`（审查报告成对）

## 过程回顾

1. **需求**：大脑复盘迭代（写 workflow/坑记录/审计）需要文件操作能力——bash 全禁（plan 35）过于极端
2. **用户拍板**：只放行 workspace 内文件读写的 bash，其他全 reject（沙箱门控——底座）；先做沙箱，再研究先验知识 API
3. **设计**：decideBashSandbox（文件操作白名单 + 路径 workspace 检查 + fail-closed）；方案 A（TS 单一事实源 + 生成 Python 副本）
4. **实现**：委托 coder（agent-138）——approval-gate 双端改造 + workspaceRoot 注入
5. **对抗审查**（agent-139）——实测击穿 2 个沙箱核心承诺（&>/~ 绕过）+ 4 🟡 + 7 💭
6. **处置**：🔴 双侧修复 + 单测 + 双端行为等价测试 → verify 全绿

## 根因分析

| 缺陷 | 根因 | 预防分流 |
|------|------|---------|
| `&>`/`~` 绕过（沙箱承诺击穿） | 沙箱判定只建模了常见 shell 语法（`>`/`$`/反引号）——**未建模语法静默放行**（`&>` 落入位置参数、`~` 当相对路径） | 🔒 fail-closed 原则（未建模语法一律拒绝——审查用实测击穿，非纸面推演）；判定测试覆盖 shell 语法家族 |
| 方案 A 名不副实（Python 手写镜像） | approvalGatePatchCode 模板内手写 Python 判定（仅数据生成共享）——行为漂移风险 | 🔒 双端行为等价测试（生成 patch → python 执行 → 与 TS 对比）——行为锁代替生成器完全化（遗留） |
| 文档 stale（现态描述过时） | 门控语义变更（reject→沙箱）未同步 6 处文档现态描述 | 📖 文档同步 coder + 一致性 grep（"Bash reject"残留清零） |

## 关键决策（用户拍板）

1. 沙箱规则：只放行 workspace 内文件读写，其他全 reject；fail-closed（安全优先——漏判代价 > 误拦）
2. 方案 A：TS 单一事实源 + 生成 Python 副本（避免手写双份）
3. 先做沙箱底座，再研究先验知识 API（后续）

## 教训

1. **沙箱判定要实测击穿**（对抗审查用真实 TS 函数跑用例——`&>/tmp/x`/`~/x` 实测 APPROVE）——shell 语法家族（重定向/波浪线/进程替换/命令替换）必须系统性建模，fail-closed 兜底未建模语法
2. **双端一致要行为锁**（测试断言 patch 子串查不出行为漂移——需生成代码 + python 执行 + 对比 TS）
3. **kimi bash cwd = workspace**（源码取证）是沙箱判定的前提（相对路径默认在沙箱内）

## 预防措施落地

- fail-closed 原则 + shell 语法家族单测（&> 家族/~/( 进程替换）→ 🔒 approval-gate.test.ts
- 双端行为等价测试（Python 副本 vs TS 判定源）→ 🔒
- workspaceRoot env 注入（无盘符硬编码）→ 🔒 no-user-path check
- 文档同步（6 文件现态描述）→ 📖 文档同步 coder

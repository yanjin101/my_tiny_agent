# Postmortem: project-name-consistency 检查项复盘（预防分流）

> 时间：2026-08-09
> 场景: 新增 check 第 23 项 project-name-consistency（mypi 自称提示）+ 存量 13 文件 42 处处置。无对抗式审查（中小改动自主 code review）——复盘发现测试断言漏洞 + 流程文档缺口

## 报错点与修复回顾

| # | 问题 | 修复 | 根因 |
|---|------|------|------|
| 🟡-1 | 测试「archive 目录跳过」用例未真正执行 archive 跳过逻辑——`makeProject` 的 `files` 全传文件路径，`collectMdFiles` 只走文件直收分支；`assert.ok(len >= 2)` 范围断言掩盖"名义覆盖、实际没验证" | 测试改传目录（`["root"]`）+ 精确断言（`assert.equal(len, 2)` + 断言不含 archive 路径） | 测试断言用范围而非精确值；测试未构造真目录场景 |

## 共性根因（1 个测试问题 + 1 个流程缺口）

1. **测试"名义覆盖"**：用例名写"验证 archive 跳过"，但参数构造没把 archive 放进目录递归路径，断言又用 `>= 2` 范围——测试通过 ≠ 逻辑被验证。**checker 的 archive 跳过分支（`collectMdFiles` walk 时 `e.name === "archive"` continue）实际从未被测试执行过**
2. **check skill 缺"新增检查项流程"**：新增 check 项 = 5 步（checker → 注册 → config 声明 → 测试 → README 清单），无显式流程文档，靠 agent 记忆——本项目 check 项已有 23 个且持续增长，漏步风险随数量累积

## 预防分流（踩坑闭环 = 预防分流，不是记录堆积）

### 🔒 可代码化 → check（已进/待进）

无新 check 规则；测试断言漏洞属测试质量，不代码化。

### 📖 流程约束（高频，进开发流程 skill）

| 预防 | 落点 | 状态 |
|------|------|------|
| **新增 check 项 5 步流程**（checker → runner/config 注册 → check.config.json 声明 → 测试 → README 清单） | `.agents/skills/check/SKILL.md` 新增「新增检查项流程」节 | ✅ 已补（2026-08-09） |
| **测试断言用精确值，不用范围**——`assert.equal(n, x)` 不用 `>=`/`>`；"验证 X 逻辑"的用例必须构造真触发 X 的场景（如目录递归必须传目录） | 同上（check skill 流程第 4 步明写） | ✅ 已补 |

### 📝 案例留档（低频，本 postmortem）

- `collectMdFiles` 的 archive 跳过只在**目录递归**分支生效（文件直收路径不过 archive 判断）——测试目录参数应指向含 archive 子目录的父目录
- 断言 `>= 2` 曾掩盖未验证路径：范围断言适合"不关心精确数"的冒烟，不适合声明具体语义的用例

## 结论

- 本阶段为中小改动（新 checker + 存量处置），未做对抗式审查（自主 code review + verify 全绿），符合分级
- 复盘发现 1 个真实测试漏洞（archive 跳过从未被验证）——**已修复为真目录 + 精确断言**
- 预防落点：check skill 补「新增检查项流程」5 步指引（含测试断言纪律），防后续 check 项扩展漏步/形式化
- 下一步：verify 全绿后提交；继续等用户拍板 screen 工具服务是否开发

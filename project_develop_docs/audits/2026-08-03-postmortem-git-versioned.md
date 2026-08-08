# Postmortem: git-versioned 检查项（项目必须由 git 管理）

> 场景: 复盘"项目由 git 管理"检查项的开发——背景是此前"本轮有代码变更但缺 audits 文档"的合规判定只能靠 find/mtime 扫描，用户提出用 git 作为变更的单一事实源，并把它变成 check 硬规则

> 日期: 2026-08-03
> 模块: built-in-cli/check（新检查项 git-versioned）
> 工作流: 需求确认 → 实现 → 测试 → 文档

## 做了什么

新增 check 第 18 项 `git-versioned`：项目根必须是 git 仓库（error `NOT_GIT_REPO`）+ 检测工作区未提交变更（warning `UNCOMMITTED_CHANGES`）。同时把 mypi 自身纳入 git 管理（此前不是 git 仓库）。

| 文件 | 变更 |
|------|------|
| `built-in-cli/check/src/checkers/git-versioned.ts` | 新 checker：isGitRepo / getUncommittedChanges / tryGit 纯函数 |
| `built-in-cli/check/src/checkers/git-versioned.test.ts` | 12 测试（真实临时 git 仓库） |
| `runner.ts` / `config.ts` / `default-config.json` | 注册 + 类型 + 配置（checkUncommitted / maxShown） |
| `test/run-all.ts` | 接入测试套件 |
| `built-in-cli/check/README.md` | 检查项表 + mermaid 流程图 |
| `AGENTS.md` | 硬规则表登记 git-versioned + 补漏登记 4 个 checker |
| `.gitignore` + `git init` | mypi 纳入 git 管理（排除 .mypi/ node_modules/ 等运行时数据） |

## 关键决策

1. **git 是变更的单一事实源**：此前判定"本轮改了什么"靠 find 按 mtime 扫描（会被 touch/cp/checkout 干扰），改用 `git status --porcelain`——可靠、精确到内容级
2. **只读 git 命令**：checker 只用 `rev-parse` / `status`（execFileSync，失败返回 null），绝不写仓库——检查工具不产生副作用
3. **双诊断**：非 git 仓库 = error（硬规则，git init 指引）；未提交变更 = warning（提示提交，不阻断）——区分"结构违规"与"状态提示"

## 自检结果（程序化，npm run check）

| 检查项 | 结果 |
|--------|------|
| 18 项检查 | ✅ 18 通过 0 错误（1 warning = UNCOMMITTED_CHANGES，首次 init 后未提交，预期） |
| git-versioned 测试 | ✅ 12 passed 0 failed |
| 全量测试 | ✅ 全绿（无回归） |
| typecheck | ✅ 干净 |

## 发现的问题

1. **mypi 此前不是 git 仓库**：没有版本回退能力，改错只能靠文档恢复——本轮 git init 补齐，但**首次 commit 待用户确认**（git 变更操作需显式授权）
2. **UNCOMMITTED_CHANGES warning 常驻**：首次 init 后 17 项文件未提交，warning 会一直出现直到首次 commit——属预期行为，但会让 `npm run check` 从"0 warning"变"1 warning"，需注意不是回归
3. **AGENTS.md 硬规则表漏登记 4 个 checker**（doc-reference-freshness / enum-doc-coverage / doc-flow-diagram / removed-symbols）：此前 explore 子 agent 已发现，本轮登记 git-versioned 时顺带补齐

## 改进措施

1. **新检查项必须同步 AGENTS.md 硬规则表**：check 是"可机检优先"的载体，新规则登记后 AGENTS.md 表是人的入口——加 checker 时同轮更新，不等 check 来抓
2. **git init 后尽快首次提交**：避免 UNCOMMITTED_CHANGES warning 长期常驻（用户确认后执行）

## 经验

- **check 把"自觉层"变成"程序强制"**：git 管理从 📖 建议变成 🔒 硬规则，`npm run check` 秒级拦截非 git 项目——这正是 check 相对 skill/hook 的价值（命令驱动 + 退出码闸门）
- **变更盘点不再靠 find**：git status 是"本轮改了什么"的可靠答案，也为将来"变更→文档同步"类检查打了地基（audits 缺失判定可基于 git diff 而非 mtime）

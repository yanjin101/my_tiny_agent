---
name: check
description: 项目规范检查工具。检查项目结构是否违反项目自身的规范约定（根目录白名单、模块结构、文档完整性、开发工作流顺序）。
type: prompt
whenToUse: 当用户提到"检查项目规范/结构/文档完整性/是否符合开发流程"、或需要验证代码改动是否满足项目约定时使用。
disable-model-invocation: false
has-sub-skill: true
argument-hint: "[--json] [--strict] [--root <path>] [--checks <n1,n2>]"
---

用户要求检查项目是否遵循其自身的规范约定。

---

## 子技能

- **`check.structure`** — 结构类检查：根目录白名单、模块结构、hooks 结构、工具命名
- **`check.docs`** — 文档完整性检查：文档有创建日期(时间)+场景
- **`check.workflow`** — 工作流检查：模块有 spec/design/plan 且时序正确

通常用 `check`（全部）或按需用具体子技能。

## 如何定位 CLI

按顺序找：

```bash
# 1. 目标项目内自带（如果目标项目就是本项目 或其子项目）
npx tsx built-in-cli/check/bin/check.js

# 2. 其他项目：引用 mypi 的实现（若 mypi 在别的路径，用实际路径替换）
npx tsx <mypi路径>/built-in-cli/check/bin/check.js
```

## 用法

```bash
# 检查当前目录（自动发现 check.config.json / .checkrc.json）
npx tsx built-in-cli/check/bin/check.js

# 检查指定项目
npx tsx built-in-cli/check/bin/check.js --root <项目路径>

# JSON 输出（供 Agent 程序化解析）
npx tsx built-in-cli/check/bin/check.js --root <项目路径> --json

# 只运行指定检查项（逗号分隔）
npx tsx built-in-cli/check/bin/check.js --checks root-directory-whitelist,doc-completeness

# 严格模式：有 error 时退出码 1（用于 CI / 提交前）
npx tsx built-in-cli/check/bin/check.js --strict

# 显式指定配置文件
npx tsx built-in-cli/check/bin/check.js --config <配置文件路径>
```

> 注：check CLI 可移植——在任意项目根运行即检查该项目；本项目内的 `npm run check` 等价于 `npx tsx built-in-cli/check/bin/check.js`。

## 输出解析

### 文本输出（默认）

```
[OK]    root-directory-whitelist — 通过
[WARN]  git-versioned — 工作区有 3 项未提交变更...（warning 不阻断）
[ERROR] doc-completeness — 缺少业务场景 (> 场景:)   (路径)  [doc: check.config.json (docCompleteness)]

检查结果: 18 项检查，18 通过，0 错误，1 警告
```

### JSON 输出（--json）

```json
{
  "status": "ok" | "error",
  "checks": [
    { "name": "root-directory-whitelist", "passed": true, "diagnostics": [] },
    { "name": "module-structure", "passed": false, "diagnostics": [...] }
  ],
  "summary": { "total": 18, "passed": 18, "warnings": 1, "errors": 0 }
}
```

`status === "error"` 表示存在 error 级别问题。诊断结构：`code`（稳定机器码，如 `DOC_MISSING_SCENE`）、`severity`（ok/warning/error）、`message`、`hint`（修复建议）。

## 检查项（常用项；完整清单以 `check list --json` 为准）

| 名称 | 检查什么 |
|------|---------|
| root-directory-whitelist | 根目录只允许白名单中的文件/目录 |
| module-structure | src/{module}/ 有 types.ts + README.md |
| hooks-structure | hooks/{name}/ 有 hook.md + 程序文件 |
| tool-naming | 工具名符合命名正则 |
| doc-completeness | 文档有创建日期(时间)+场景 |
| workflow-completeness | 模块有 spec/design/plan 且时序正确 |
| module-boundaries | 模块依赖红线（谁不得 import 谁） |
| tree-consistency | 结构树路径真实存在 + 必画清单 |
| doc-reference-freshness | 文档引用路径/命令/诊断码真实存在 |
| rules | 配置式规则引擎（目录 README/命名/TODO 残留） |
| plan-status-consistency | 已完成 plan 引用路径真实存在 |
| doc-order | 平铺 spec/design/plan 时序 |
| link-anchor | markdown 链接锚点有对应标题 |
| term-consistency | 术语用词一致性（受控词表） |
| enum-doc-coverage | 代码枚举值必须被文档说明覆盖 |
| doc-flow-diagram | 有流程描述必有 mermaid 图（warning+hint） |
| removed-symbols | 已删除符号必须保持删除 |
| git-versioned | 项目必须由 git 管理 + 检测未提交变更（warning） |
| no-user-path | 文档与代码不硬编码用户/机器路径（盘符/git bash 盘符/UNC/用户主目录，error 级；存量违规登记 baseline 降级 warning） |
| pitfall-prevention-split | 坑记录必须有"预防"且标注分流去向（🔒 check / 📖 agent.md / 案例） |
| analysis-pending | 待外部主体分析登记文件含 🔲 待分析 → info hint |
| computer-use-hint | 文档含渲染内容（mermaid 图等）时提示可用 computer_use 验证（info 概率性提示，默认关闭） |

## 新增检查项流程（给开发者的指引）

新增一个 check 项 = 5 步，缺一不可（`7a816e2` 复盘教训：无流程文档时易漏步）：

1. **写 checker**：`built-in-cli/check/src/checkers/{name}.ts`，导出 `{name}Checker: Checker`（name/description/check 三件套）；诊断 code 用稳定机器码（如 `LEGACY_NAME_SELF_REFERENCE`）
2. **注册**：`built-in-cli/check/src/runner.ts` 加入 checker 列表 + `built-in-cli/check/src/config.ts` 加 `CheckConfig` 类型 + `default-config.json` 默认配置（可移植兜底，全 disabled）
3. **项目声明**：`project_develop_docs/specs/project/check.config.json` 的 `checks.{camelName}` 启用（本项目规范单一事实源）
4. **测试**：`built-in-cli/check/src/checkers/{name}.test.ts` 覆盖（**断言用精确值，不用范围断言**——`assert.equal(n, 3)` 不用 `n >= 2`，防止"名义覆盖、实际没验证"）+ 注册进 `src/test/run-all.ts`
5. **登记清单**：`built-in-cli/check/README.md` 检查项表格 + 明细节

完成标准：`npm run verify` 全绿（typecheck + 测试 + check 23 项 0 错 0 警）。

> 涉及命名/自称类规则时，决策先同步 `project_develop_docs/specs/project/terminology.md`（受控词表）再写 checker——决策改了没更新 spec = 文档腐化。

## 配置文件

目标项目通过 `check.config.json`（或 `.checkrc.json`）覆盖默认规则：

```jsonc
{
  "dirs": { "source": "src", "docs": "docs" },
  "checks": {
    "rootDirectory": { "allowedDirs": ["src", "docs", "tests"] },
    "workflowCompleteness": { "checkOrder": false }
  }
}
```

没有配置文件时使用 `built-in-cli/check/default-config.json` 的引擎默认（全部 disabled 兜底，可移植）。**本项目规范是项目主体声明**（`project_develop_docs/specs/project/check.config.json`），`npm run check` 已带 `--config` 指向；在本项目内直接跑 `npm run check` 即可，不要裸跑 `built-in-cli/check/bin/check.js`（会落到全 disabled 默认、空跑）。

## 执行纪律

1. **先检查再下结论** — 用户要求检查项目规范时，实际运行 check，不要凭空推断
2. **用 --json 解析结果** — 需要精确判断时加 `--json`，按 `summary.errors` / `summary.warnings` 处理
3. **error 优先修复** — 有 error 级别的诊断时，先报告再视情况修复（修复前确认是否在任务范围内）
4. **strict 模式用于验收** — 用户要求"确保符合规范"时用 `--strict`，退出码 1 表示有 error
5. **warning 也要重视** — warning 累积过多难以溯源修复且消耗 token，尽量清零

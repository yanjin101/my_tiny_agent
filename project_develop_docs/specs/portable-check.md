# 可移植项目规范检查 CLI（portable-check）规格

> 创建日期: 2026-07-31 22:10
> 场景: src/check/ 与 project_develop_docs 耦合过深，规则硬编码在代码里，无法复用到其他项目；将其独立为可移植 CLI

## 业务场景

当前的 `src/check/` 模块把 mypi 的项目规范（根目录白名单、project_develop_docs 结构、模块开发规范）硬编码在 checker 代码里。换一个项目无法使用。

目标：把 check 独立为 `built-in-cli/check/` 子系统（参考 `built-in-cli/teach/` 先例），**规则配置化**，可在任何项目通过 `npx check` 运行。

## 约束

- 零第三方运行时依赖（只用 Node.js 内置 API）
- 规则通过配置文件驱动，不硬编码在代码里
- CLI 遵循 CLI Harness 标准（`help --json`、`--json` 输入、stdout JSON 输出）
- 保持 `npm run check` 在 mypi 中可用
- 兼容既有检查项：root-directory / module-structure / hooks-structure / tool-naming / doc-completeness / workflow-completeness

## 接口定义

```bash
# 在任意项目运行（项目根有 check.config.json 或 .checkrc.json）
npx check                    # 文本输出
npx check --json             # JSON 输出
npx check --strict           # 有 error 时退出码 1

# 显式指定项目根和配置
npx check --root ./myproject --config ./check.config.json

# CLI Harness 标准
npx check help --json
```

## 配置文件格式

`check.config.json`（项目根目录）：

```jsonc
{
  "$schema": "./check-config.schema.json",

  "projectRoot": ".",                 // 项目根（相对配置文件）
  "dirs": {                           // 目录布局（可覆盖）
    "source": "src",
    "docs": "project_develop_docs",
    "hooks": "hooks",
    "tools": "src/tools"
  },

  "checks": {                          // 每个检查项开关 + 配置
    "root-directory": {
      "enabled": true,
      "allowedFiles": ["tsconfig.json", "package.json"],
      "allowedDirs": ["src", "docs"],
      "severity": "warning"            // 未知目录的严重度
    },
    "module-structure": {
      "enabled": true,
      "requireTypes": true,            // 要求每个模块有 types.ts
      "requireReadme": true
    },
    "hooks-structure": {
      "enabled": true,
      "requireHookMd": true
    },
    "tool-naming": {
      "enabled": true,
      "pattern": "^[a-z][a-z0-9_-]{0,63}$"
    },
    "doc-completeness": {
      "enabled": true,
      "requireScene": true,
      "dateFormat": "YYYY-MM-DD HH:MM"
    },
    "workflow-completeness": {
      "enabled": true,
      "skipModules": [],
      "requireSpec": true,
      "requireDesign": true,
      "requirePlan": true,
      "checkOrder": true                // spec ≤ design ≤ plan ≤ code 时序
    }
  }
}
```

未配置的检查项使用 mypi 现有的默认值。

## 默认配置

**规范声明与执行引擎分离**（2026-08-06 演进）：引擎内置一套**可移植默认**（`built-in-cli/check/default-config.json`，全部检查项 disabled，仅兜底——任何项目无配置也能跑）；项目规范是项目主体的声明，通过 `--config <path>` 或项目根 `check.config.json` / `.checkrc.json` 提供，与引擎默认深合并。mypi 的规范声明位于 `project_develop_docs/specs/project/`（`check.config.json` + `terminology.md`），`npm run check` 已带 `--config` 指向——**规则归属项目主体，引擎保持可移植**。

## 成功标准

- [x] `built-in-cli/check/` 独立存在，有自己的 package.json 和 bin/check.js
- [x] 运行时零第三方依赖
- [x] 规则全部从配置文件读取，代码中无硬编码的项目路径
- [x] `npx check` 在 mypi 和其他项目均可运行
- [x] `npm run check` 在 mypi 中行为不变（指向新 CLI）
- [x] CLI 遵循 Harness 标准（`help --json`、`--json`）

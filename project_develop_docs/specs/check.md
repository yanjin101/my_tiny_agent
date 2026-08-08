# 项目规范检查（check）规格

> 创建日期: 2026-07-30 00:00
> 场景: 从 src/check/ 迁移为 built-in-cli/check/ 可移植 CLI，规则配置化（详见 specs/portable-check.md）
> 说明: 本模块设计先行（design 于 2026-07-31 00:00 建立），spec 为补齐规范于 2026-07-31 22:40 迁移时补录；创建日期记为规格确立时间（早于 design），符合 spec→design→plan 时序

## 业务场景

mypi 项目通过 AGENTS.md 和 模块开发规范.md 定义了大量结构规范（根目录白名单、目录即信息、工具命名规则、Hook 目录结构等），但这些规范最初只写在文档里，没有代码验证。check 用代码自动检查项目结构是否违反规范，做到"规范写进文档 + 规范被代码执行"。

本模块已演进为可移植 CLI（`built-in-cli/check/`），规则通过 `check.config.json` 配置驱动，可在任意项目使用。

## 约束

- 零运行时依赖（只使用 Node.js 内置 API）
- 不修改任何文件，只做只读检查
- 输出结构化诊断信息，定位到具体文件
- 不影响 mypi 的正常启动（检查失败只报错不阻断，或提供 `--strict` 模式）
- 跨平台（Windows 可用）

## 接口定义

```bash
# 运行全部检查
npm run check
npx tsx built-in-cli/check/bin/check.js

# 运行检查，失败时退出码非零（用于 CI）
npm run check -- --strict

# 指定项目根 / 配置文件
check --root ./myproject --config ./check.config.json

# CLI Harness 自描述
check help --json
```

### stdout 输出格式

```
[OK]    根目录白名单验证通过
[WARN]  根目录下存在意外的文件: CHANGELOG.md
[ERROR] src/tools/unknown-tool.ts 缺少对应的 types.ts
[ERROR] hooks/my-hook/hook.md 不存在

检查结果: 2 error(s), 1 warning(s)
```

### JSON 输出格式

```json
{
  "status": "ok" | "error",
  "checks": [
    { "name": "root-directory-whitelist", "passed": true },
    { "name": "tool-naming", "passed": false, "errors": ["工具名 'MyTool' 不合法: ..."] }
  ],
  "summary": { "total": 8, "passed": 6, "warnings": 1, "errors": 2 }
}
```

支持 `--json` 参数输出 JSON，供 AI Agent 自动解析。

## 检查项清单

| # | 检查项 | 依据规范来源 | 严重度 |
|---|--------|------------|--------|
| 1 | 根目录只允许白名单中的文件/目录 | AGENTS.md "根目录白名单" | error |
| 2 | 每个 `src/{module}/` 有 `types.ts` | 模块开发规范 5.1 | error |
| 3 | 每个 `src/{module}/` 有 `README.md` | 模块开发规范 5.1 | warning |
| 4 | 每个 `hooks/{name}/` 有 `hook.md` | Hook 系统规范 | error |
| 5 | 工具名符合命名规则（小写字母+下划线） | CLI Harness 标准 | error |
| 6 | 目录名反映内容类型 | 复利工程方法论 2 | warning |
| 7 | `project_develop_docs/` 下的文档与代码模块匹配 | 模块开发规范 7 | warning |
| 8 | `config.toml` 格式正确 | 无（运行时需要） | error |
| 9 | 模块依赖红线：违反 `from→to` 黑名单的 import | AGENTS.md "模块边界"（架构红线代码化） | error |
| 10 | 文档时序倒挂（design<spec 等）：baseline 已登记 → warning；新违规 → error | 模块开发规范（baseline 机制） | error/warning |

## 成功标准

- [x] `npm run check` 可运行，不依赖任何第三方包
- [x] `npm run check -- --strict` 在有 error 时退出码非零
- [x] 输出格式人可读、机器可解析（支持 `--json`）
- [x] 覆盖 AGENTS.md 和 模块开发规范.md 中的核心约束
- [x] 诊断信息包含具体文件路径和规范引用

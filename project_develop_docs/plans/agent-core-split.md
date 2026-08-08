# Plan: mypi-agent-core 独立仓库拆分

> 创建日期: 2026-08-07 05:55
> 场景: 按 spec `specs/agent-core.md` + design `designs/agent-core-split.md` 执行——mypi 根保留外设+工具+文档，核心（src/ bin/ built-in-cli/memory/ profiles/ + 核心测试）迁入 `mypi-agent-core/` 嵌套独立 git 仓库

## 目标

- mypi-agent-core = 嵌套独立 git 仓库（复制新历史），可独立运行/验证
- mypi 根 = 外设 + 工具 + 文档（零核心代码）
- 双向解耦：核心零 import 外设、外设零 import 核心（已取证）
- 双仓库各自 check 全绿 + 测试通过

## 步骤（每步可验证）

### 1. 清残留（mypi 根）

- 删除 `mcp_service/mcp_tools/computer-use/computer_use_goal_runtime/.run/*.mts`（e2e-brain-loop / e2e-verify / spawn-brain——引用不存在的 `src/openhands-client/` 旧路径）
- 验证：`grep -rn "src/openhands-client" .run/` 无命中

### 2. 建核心仓库骨架

- `mkdir mypi-agent-core && cd 该目录 && git init`
- 复制（`cp -r`）：`src/`、`bin/`、`built-in-cli/memory/`、`profiles/`
- 复制核心测试：`test/` 下 agent/compaction/config/memory-integration/parser/run-all/state-update/tools（`.test.ts` 同名文件），`src/` 内自带 9 个 `.test.ts` 随 src 复制
- 验证：`git status` 显示复制的文件；核心目录结构 = design §2 布局

### 3. 核心配置（mypi-agent-core/）

- `package.json`：dependencies = `@earendil-works/pi-tui` / `@modelcontextprotocol/sdk` / `tsx`；devDependencies = `@types/node` / `typescript`；scripts = build/start/dev/typecheck/test（核心测试入口）/check
- 复制 check 引擎到核心：`built-in-cli/check/`（可移植定位）→ 核心 `check.config.json` 声明核心规范（dirs.source=src、allowedDirs=[src,bin,built-in-cli,test,profiles,project_develop_docs]、moduleBoundaries 核心内部红线）
- `AGENTS.md`（核心导航：结构树 + 规范）+ `README.md`（快速开始：npm install / mypi 启动）
- `.gitignore`（node_modules、.mypi 等）
- 核心 `test/run-all.ts` 重构：只 import 核心测试（agent/compaction/config/parser/memory-integration/state-update/tools + src 内测试），删外设测试引用
- 验证：`npm install && npm test` 全绿；`npm run check` 全绿（核心配置）

### 4. mypi 根清理

- `git rm -r src/ bin/ built-in-cli/memory/ profiles/`
- mermaid-scan 归档：`built-in-cli/mermaid-scan/` → `built-in-cli/archive/mermaid-scan/`（已禁用）
- `test/run-all.ts` 重构：删核心测试 import（agent/compaction/config/parser/memory-integration/state-update/tools），保留外设测试（openhand_service / screen-mcp / computer-use / check / window-facts 等）
- 验证：`git status` 无 src/bin/memory/profiles；`grep -rn "src/" test/run-all.ts` 无核心测试

### 5. mypi 根配置调整

- `.gitignore` 加 `mypi-agent-core/`（嵌套仓库不被外层追踪）
- `check.config.json`（specs/project/）：rootDirectory.allowedDirs 去 `src`/`bin`；moduleBoundaries 的 src 子模块规则删除/调整；treeConsistency 树更新
- `AGENTS.md`：项目结构树删 src/bin/memory 子树，加 `mypi-agent-core/`（嵌套独立仓库）；check 脚本描述更新（mypi 的 check 不再查 src）
- `package.json`：删核心 scripts（build/start/dev/typecheck/test 核心部分），保留 check（mypi 规范）/computer-use/memory?（memory CLI 随核心走了，删）/smoke:*
- `README.md`：重写为"外设 + 工具 + 文档"叙事（mypi 根定位）
- 验证：`npm run check` 全绿（mypi 配置）

### 6. mypi 根验证

- `npm test`（外设测试）全绿
- `npm run check` 全绿
- 确认外设零 src/ 依赖：`grep -rn "from.*src/" openhand_service/ mcp_service/ infra/ built-in-cli/`（除 archive/experimental）无命中

### 7. 双仓库联调

- 核心仓库：`cd mypi-agent-core && npm test && npm run check` 全绿
- mypi 根：`npm test && npm run check` 全绿
- 核心独立运行冒烟：`cd mypi-agent-core && npm start`（或 npx tsx src/index.ts）能启动
- 验证：两仓库各自独立通过，mypi 外设不依赖核心

## 验收标准

1. `mypi-agent-core/` 独立 git 仓库（.git 存在），mypi 根 `.gitignore` 忽略它
2. 核心仓库 `npm test` + `npm run check` 全绿，`npm start` 可启动
3. mypi 根 `npm test`（外设）+ `npm run check` 全绿
4. mypi 根零 src/ 代码（git rm 干净）
5. 外设零 src/ import（grep 取证）
6. design §5 风险项无触发（嵌套仓库追踪、agent-profiles 路径、run-all 重构）

## 回滚预案

- 步骤 2-3 是复制（不删源），核心仓库任何问题可重新复制
- 步骤 4（git rm）前核心已验证通过——mypi 删 src 后可 `git checkout -- src/` 恢复（未提交前）
- 每步验证失败即停，修复后继续，不跨步

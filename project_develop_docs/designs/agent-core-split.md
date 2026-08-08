# Design: mypi-agent-core 独立仓库拆分

> 创建日期: 2026-08-07 05:40
> 场景: 按 spec `specs/agent-core.md`（用户 2026-08-07 拍板：核心独立仓库、外设 mypi 内平级、命名 mypi-agent-core）设计物理拆分——mypi 总目录从"agent 运行时 + 外设"演化为"**外设 + 工具 + 文档**（mypi 根）+ **最小 agent 核心（mypi-agent-core/ 嵌套独立 git 仓库）**"

## 0. 一句话（trivial）

**`mypi-agent-core/` = mypi 总目录下的嵌套独立 git 仓库**（最小 agent 运行时：`src/` + `bin/` + `built-in-cli/memory` + 核心测试 + `profiles/`）；mypi 根保留消费层配套（openhand_service / mcp_service / infra）+ 工具与规范（built-in-cli / project_develop_docs / skills 等）。核心零 import 外设，外设零 import 核心——**双向解耦**（依赖取证见 §2）。"整个项目叫 mypi"（总容器），"核心独立仓库"（嵌套 .git，可单独发布/复用）。

## 1. 依赖取证（拆分依据）

### 核心独立性（src/ 零外部 import）

| 检查项 | 结果 |
|--------|------|
| src/ → openhand_service / mcp_service / infra / built-in-cli | ✅ 零 import（唯一命中是注释"经 infra/service-manager 统一管理"，非代码依赖） |
| src/ → profiles / .agents / project_develop_docs | ⚠️ **唯一软依赖**：`src/agent-profiles/loader.ts` 运行时读 `profiles/roles/*.yaml`（文件读取，非 import）——见 §3.1 |

### 外设独立性（外设零 src/ import）

| 依赖方 | 目标 | 处理 |
|--------|------|------|
| openhand_service / mcp_service / infra | src/ | ✅ 零依赖，留 mypi |
| built-in-cli/check / teach / window-facts / trace | src/ | ✅ 零依赖（check 引擎可移植），留 mypi |
| **built-in-cli/memory**（agent-cli.ts） | **src/memory/**（AgentStore/EngramStore） | 🔴 **随核心走**——核心的记忆管理 CLI |
| built-in-cli/mermaid-scan | src/tools/builtins/mcp | 🟡 已禁用（CLI 有问题待修）——拆分时归档 mypi |
| computer-use/.run/*.mts | `src/openhands-client/`（**旧路径，不存在**） | ⚪ 陈旧临时脚本，拆分时清理 |

## 2. 仓库布局

```
mypi/                                    ← mypi 总目录（外层 git 仓库：外设 + 工具 + 文档）
├── .git/
├── openhand_service/     ← 外设：交互层
├── mcp_service/          ← 外设：computer-use + screen-mcp
├── infra/                ← 外设：进程管理
├── built-in-cli/         ← 工具：check/teach/trace/window-facts（memory 迁核心，mermaid-scan 归档）
├── project_develop_docs/ ← 文档体系（含 specs/agent-core.md 依据）
├── .agents/skills/       ← 规范知识
├── coderead/ / user_data/ / scripts/
├── test/                 ← 外设测试（openhand_service/screen-mcp 等）
├── .gitignore            ← 忽略 mypi-agent-core/（嵌套仓库不被外层追踪）
└── mypi-agent-core/      ← 嵌套独立 git 仓库（核心）
    ├── .git/             ← 独立仓库（git init）
    ├── src/              ← 核心（agent/llm/parser/tools/tui/memory/...）
    ├── bin/              ← CLI 启动壳（cli.js + raw-text-loader）
    ├── built-in-cli/memory/  ← 记忆管理 CLI（依赖 src/memory，随核心）
    ├── profiles/         ← 角色定义（agent-profiles 运行时读取）
    ├── test/             ← 核心测试（agent/compaction/config/memory/parser/state-update/tools + src 内 9 个）
    ├── package.json      ← 核心依赖（pi-tui / MCP SDK / tsx）+ scripts
    ├── AGENTS.md / README.md ← 核心仓库自己的导航与规范
    └── check.config.json ← 核心规范声明（复用可移植 check 引擎）
```

**嵌套仓库注意**（vs 之前 `~/agent/` 并列方案）：mypi 根 `.gitignore` 必须加 `mypi-agent-core/`，否则外层 git 会把子仓库目录当未跟踪内容（或用 gitlink 记录）。mypi 根 git 历史保留；mypi-agent-core 历史从复制开始（§3.5）。

## 3. 关键设计决策

### 3.1 profiles/ 归属（agent-profiles 软依赖）

- 事实：`src/agent-profiles/loader.ts` 读 `profiles/roles/*.yaml`（路径相对 cwd 还是模块目录待实现确认）
- 决策：**profiles/ 随核心走**（agent-profiles 是核心能力，角色定义是其资产）——mypi 仓库的 profiles/ 迁移到核心仓库
- 遗留：mypi 仓库的开发角色若还需用（子 agent 角色），由核心提供或 mypi 自建（design 建议：mypi 的子 agent 场景已迁到 computer-use 大脑/小脑，核心的 agent-profiles 服务核心自己）

### 3.2 check 引擎复用（可移植性的首个受益者）

- check 引擎（built-in-cli/check）可移植 + 默认全 disabled——**核心仓库直接复用引擎**（npx 或复制），配自己的规范声明（check.config.json 核心版）
- mypi 仓库 check.config.json 调整：allowedDirs 去掉 `src`/`bin`（核心测试去 test 核心部分），module-boundaries 的 src 子模块规则删除，AGENTS.md 树更新
- 核心仓库 check.config.json：dirs.source=src、allowedDirs=[src,bin,built-in-cli,test,profiles,project_develop_docs] 等

### 3.3 package.json / scripts 拆分

| script | 归属 | 说明 |
|--------|------|------|
| build / start / dev / typecheck / test | 核心 | 核心运行时验证 |
| check | 双仓库 | 各自指向各自规范声明（引擎复用） |
| computer-use / mcp:setup / smoke:* | mypi | 外设验证 |
| memory | 核心 | built-in-cli/memory 随核心 |

核心依赖：`@earendil-works/pi-tui`、`@modelcontextprotocol/sdk`、`tsx`（+ devDependencies typescript/@types/node）

### 3.4 测试迁移

- 核心：`test/` 的 agent/compaction/config/memory-integration/parser/run-all/state-update/tools + `src/` 内 9 个 .test.ts（含 cli-harness/hooks/subagent-runtime/agent-profiles/tools 子模块）
- mypi：test/ 剩 openhand_service / screen-mcp / computer-use 相关（run-all.ts 重构，分开跑两仓库）

### 3.5 git 历史

- **决策（2026-08-07 用户拍板）：方案 A——复制新历史**：核心仓库从复制开始（`git init` 新历史），src/ 的旧提交留在 mypi 仓库可追溯（`git log` 仍可见）；mypi 根 `git rm -r src/ bin/ built-in-cli/memory/ profiles/`
- ~~方案 B：filter-repo 提取历史~~（复杂、重写提交风险高，未采纳）

### 3.6 文档调整

- mypi：README 重写（外设 + 工具 + 文档叙事）、AGENTS.md 树删 src/bin/memory、check.config.json 调整
- 核心：新仓库自己的 README（快速开始）+ AGENTS.md（核心规范）+ check 配置

## 4. 迁移步骤（plan 输入）

1. 清残留：删 computer-use/.run/*.mts 陈旧临时脚本（引用不存在路径）
2. 建核心仓库：`mypi-agent-core/`（git init 嵌套仓库）+ 复制 src/ bin/ built-in-cli/memory/ profiles/ + 核心 test/
3. 写核心 package.json（核心依赖 + scripts）+ 核心 AGENTS.md/README + 核心 check 配置（复用可移植引擎）
4. 核心验证：npm test（核心测试）+ check 全绿
5. mypi 清理：git rm src/ bin/ built-in-cli/memory/ profiles/（mermaid-scan 归档）；test/run-all.ts 重构（只跑外设测试）
6. mypi 配置调整：.gitignore 加 `mypi-agent-core/`、check.config.json（allowedDirs/module-boundaries）、AGENTS.md 树、README 重写
7. mypi 验证：外设测试 + check 全绿
8. 双仓库联调：mypi 外设（openhand_service）不依赖核心——确认无回归

## 5. 风险

| 风险 | 缓解 |
|------|------|
| **嵌套仓库被外层 git 误追踪** | mypi 根 `.gitignore` 加 `mypi-agent-core/`（或 gitlink）——§2 已标注，plan 第 6 步强制 |
| agent-profiles 读 profiles/ 的路径语义（cwd 相对）未确认 | §3.1 前实现确认 loader 路径解析，必要时改绝对路径（import.meta.dirname） |
| 核心测试依赖 mypi 其他文件（如 test/run-all.ts 引用外设测试） | 拆分时重构 run-all.ts，核心/外设各自 run-all |
| check 引擎在核心仓库的安装方式（npx 依赖发布 or 复制） | 复用"可移植"定位：npx 拉取或复制引擎目录，plan 定 |
| mypi 外设未来需要核心能力（如 computer-use 想用核心的某模块） | 双宿主复用协议：走 MCP/CLI 标准接口，不 import（spec 已定） |

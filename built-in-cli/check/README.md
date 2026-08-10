# 可移植项目规范检查 CLI（check）

> 创建日期: 2026-07-31 22:40
> 场景: 从 src/check/ 迁移为独立子系统，规则配置化，可在任何项目复用

配置驱动的项目规范检查工具。把"项目结构规范"从代码里解放出来，用 `check.config.json` 描述，任何项目都能用。

## 用法

```bash
# 在项目根运行（自动发现 check.config.json / .checkrc.json）
npx tsx built-in-cli/check/bin/check.js
npm run check            # mypi 内已配置

# 参数
--json                   # JSON 输出（供 Agent 解析）
--strict                 # 有 error 时退出码 1（CI 用）
--root <path>            # 指定项目根目录
--config <path>          # 指定配置文件
help --json              # CLI Harness 自描述
```

## 检查项

> 检查项清单（名称/自述/启用状态）可用 `check list --json` 程序化查询——agent 无需读本表即可通过 CLI 本身了解每个 check 是做什么的（自述的单一事实源在 `src/checkers/*.ts` 的 `description` 字段，本表为人工同步）。

| 名称 | 检查什么 | 配置键 |
|------|---------|--------|
| root-directory-whitelist | 根目录只允许白名单中的文件/目录 | `checks.rootDirectory` |
| module-structure | src/{module}/ 有 types.ts + README.md | `checks.moduleStructure` |
| hooks-structure | hooks/{name}/ 有 hook.md + 程序文件 | `checks.hooksStructure` |
| tool-naming | 工具名符合命名正则 | `checks.toolNaming` |
| doc-completeness | 文档有创建日期(时间)+场景 | `checks.docCompleteness` |
| workflow-completeness | 模块有 spec/design/plan 且时序正确 | `checks.workflowCompleteness` |
| module-boundaries | 模块依赖红线（谁不得 import 谁） | `checks.moduleBoundaries` |
| tree-consistency | 结构树路径必须真实存在 + 必画清单 | `checks.treeConsistency` |
| doc-reference-freshness | 文档引用的路径/命令/诊断码必须真实存在 | `checks.docReferenceFreshness` |
| rules | 配置式规则引擎（目录 README/命名/TODO/头部） | `checks.rules` |
| plan-status-consistency | 已完成 plan 引用的路径必须真实存在 | `checks.planStatusConsistency` |
| plan-ticket-closure | plan ticket 闭环：状态"已完成"的 plan 验收标准必须全部打勾 | `checks.planTicketClosure` |
| cli-contract | 注册 CLI 的 help --json 必须满足 CLIHelpResponse 契约（scanner 直接消费） | `checks.cliContract` |
| doc-order | 平铺 spec/design/plan 时序（spec ≤ design ≤ plan） | `checks.docOrder` |
| link-anchor | markdown 链接 #锚点 在目标文档有对应标题 | `checks.linkAnchor` |
| term-consistency | 术语用词一致性（受控词表翻译，见下节） | `checks.termConsistency` |
| enum-doc-coverage | 代码枚举值必须被文档说明覆盖（新增枚举值忘更新语义表 = 文档腐化） | `checks.enumDocCoverage` |
| doc-flow-diagram | README 有流程描述但无 mermaid 图（有流程必有图，warning+hint 建议） | `checks.docFlowDiagram` |
| removed-symbols | 已删除的代码符号必须保持删除（对齐 eve Rule 31，防复活残留） | `checks.removedSymbols` |
| git-versioned | 项目必须由 git 管理（变更可追踪/可回退）；检测工作区未提交变更（info 提示） | `checks.gitVersioned` |
| no-user-path | 文档与代码不硬编码用户/机器路径（盘符/git bash 盘符/UNC/用户主目录），error 级；存量违规登记 baseline 降级 warning | `checks.noUserPath` |
| computer-use-hint | 文档含渲染内容（mermaid 图等）时提示可用 computer_use 验证（**info 概率性提示，默认关闭，可忽略；仅近 freshWindowHours 内改动**） | `checks.computerUseHint` |
| project-name-consistency | 当前文档自称用 mypi（原项目名）提示——本项目是 my_tiny_agent，mypi 仅参考源标注；豁免参考源/迁移/双端对照 | `checks.projectNameConsistency` |
| no-process-timestamp | 功能性文件（代码/skill 等）禁开发过程性时间戳（YYYY-MM-DD 等）——日期只应出现在过程性文件（devlogs/audits/plans）或介绍文件（README）；测试文件/README/参考源标注豁免 | `checks.noProcessTimestamp` |

### 诊断等级（severity）

| 等级 | 含义 | 对结果的影响 |
|------|------|-------------|
| `error` | 违反硬规则，必须修复 | 阻断（`passed=false`，`--strict` 退出码 1） |
| `warning` | 质量问题 / 存量债，建议修复 | 不阻断，但累计达阈值触发提示 |
| `info` | 状态提示——**是否执行相关操作由 agent/人在具体业务过程中决定** | 不阻断、不累计 warning、不计入"警告"数 |
| `ok` | 检查项通过 | — |

`info` 是比 warning 更低的提示层级：描述**事实状态**而非**问题**。典型如 `UNCOMMITTED_CHANGES`（工作区有未提交变更）——提交与否是业务决策，check 只负责告知事实，把决定权交给 agent/人。

### Baseline（存量违规登记）

语义：历史遗留的违规登记在 `config.baseline`，**已登记的降级为 warning，未登记的同类违规升级为 error**；登记失效（违规已修复）会提醒删除。契约：**baseline 只减不增**——存量债可存但封顶，绝不允许借新债。

key 格式：`<checker>/<code>/<类型>/<module>`，value = 原因说明。

mypi 当前登记：

| key | 原因 |
|-----|------|
| `workflow-completeness/MODULE_WRONG_ORDER/design-before-spec/agent-profiles` | 补录 spec（2026-07-31） |
| `workflow-completeness/MODULE_WRONG_ORDER/design-before-spec/cli-harness` | 补录 spec（2026-07-31） |

新增历史债：往项目规范声明（mypi：`project_develop_docs/specs/project/check.config.json`）的 `baseline` 加条目（任何项目可用自己的 `check.config.json` 覆盖）。修复后应删除条目。

### module-boundaries 依赖红线（mypi 默认规则）

语义：`{ from, to, reason }`——`from` 源模块不得 import `to` 目标模块（`"*"` = 任意 src 子模块）。违反报 error `MODULE_BOUNDARY_VIOLATION`。

mypi 默认配置的 4 条红线：

| from | to | reason |
|------|----|--------|
| `*` | `tui` | 渲染层隔离：业务模块不得依赖 TUI |
| `*` | `trace` | 可观测性不依赖业务层（trace 只被 agent/llm 消费） |
| `*` | `hooks` | hook 系统只观察事件，不得被业务反向依赖 |
| `tui` | `*` | TUI 是纯展示层，不得 import 业务模块 |

**新增红线流程**：只改项目规范声明的 `moduleBoundaries.rules`（单一事实源，mypi：`project_develop_docs/specs/project/check.config.json`）——`npm run check` 立即生效；本 README 明细同步更新；AGENTS.md 无需改动。

### tree-consistency 必画清单（mypi 默认规则）

语义：AGENTS.md/README 的结构树是给 agent 的导航地图，但人工维护会腐化（写了不存在的路径 / 漏画新目录）。本检查项双向校验：**存在性**（树中出现的路径必须真实存在 → `TREE_PATH_MISSING`）+ **必画清单**（`requiredPaths` 必须出现在树里 → `TREE_ENTRY_MISSING`）。树是示意性的，不要求覆盖全部真实目录。

mypi 默认必画清单（历史漏画过的路径，防复发）：

| 必画路径 | 原因 |
|---------|------|
| `coderead` | 曾存在但树漏画 |
| `.mypi` | 曾存在但树漏画 |

**新增必画路径流程**：只改项目规范声明的 `treeConsistency.requiredPaths`（单一事实源，mypi：`project_develop_docs/specs/project/check.config.json`）；本 README 明细同步更新。

## 配置

**规范声明与执行引擎分离**：`built-in-cli/check/default-config.json` 是引擎内置的**可移植默认**（全部检查项 disabled，仅兜底——任何项目无配置也能跑）；项目规范是项目主体的声明，通过 `--config <path>` 或项目根的 `check.config.json` / `.checkrc.json` 提供（mypi 规范在 `project_develop_docs/specs/project/check.config.json`，`npm run check` 已带 `--config` 指向）。项目配置与引擎默认深合并（项目值覆盖默认）：

```jsonc
{
  "dirs": { "source": "src", "docs": "docs" },
  "checks": {
    "rootDirectory": {
      "allowedDirs": ["src", "docs", "tests"],
      "allowedFiles": ["package.json", "README.md"]
    },
    "workflowCompleteness": { "checkOrder": false }
  }
}
```

mypi 规范（`project_develop_docs/specs/project/`）含两项：
- `check.config.json` — mypi 全部检查项开关与配置（含 dirs/moduleBoundaries/baseline 等）
- `terminology.md` — mypi 受控词表（`term-consistency` 的 `terminologyFile` 指向它）

## 设计原理：退出码 = 检查闸门

**为什么用退出码做闸门，而不是 hook 拦截**——这是 check 相对 hook 的机制性优势。

### 退出码机制（底层原理）

进程结束时，内核把退出码写进进程表（process table）；父进程通过 `wait()` 系统调用取回这个数；调用方根据 0 / 非 0 决定下一步。**`0` = 成功、非 `0` = 失败是 POSIX 约定，不是内核强制**——内核只保证"存了一个 0–255 的数"。

```
进程退出 → 内核记账（进程表项） → 父进程 wait() 取码 → 调用方决策
                                                        ├─ shell: $? / && / || / if
                                                        ├─ CI: 非 0 即失败
                                                        └─ agent: 看到非 0 停下修
```

### 为什么 hook 做不到

hook 是**进程内的事件回调**，不是独立进程——没有"退出"这一事件，就没有退出码；返回值不经过内核、不被 `wait()` 等待，只是 bridge 拿到的一个 JS 值。且 observe-only 语义**禁止基于信号做拦截动作**，只能记录。

| | CLI（独立进程） | hook（进程内回调） |
|---|---|---|
| 有退出码吗 | 有，结束时返回 | 没有（无"退出"事件） |
| 谁读结果 | 外部调用方（CI/shell/agent）拿得到非 0 | 只有 bridge 拿到返回值，且被忽略 |
| 触发方式 | 命令驱动，随时可主动调 | 事件驱动，事件不发生就沉默 |
| 能拦截吗 | 能——非 0 让调用方停下 | 不能——事件已发生，且禁止阻断 |

### 三层拦截场景

| 场景 | 拦截强度 | 机制 |
|------|---------|------|
| CI（`npm run check`） | 硬拦截 | 非 0 退出码 → job 失败 → 阻止 merge |
| agent（`Bash` 工具调 CLI） | 软拦截 | agent 读到 `exit code: 1`，自觉停下修 |
| mypi agent loop（需代码支持） | 硬闸门 | 循环里读取退出码，非 0 强制中止 |

### 信号 vs 决策权分离

退出码只是**信号**，拦截动作永远由**信号接收方**执行。CLI 是命令驱动的：agent 不调它就永远沉默，不可能自己跳出来拦 agent。hook 的局限不在"没有信号"（事件来了 handler 也能看到违规），而在 **observe-only 语义禁止基于信号做拦截**。退出码则把"该拦了"的信号递到进程外，交给有决策权的调用方。

## 架构与流程

### 模块整体运行流程

```mermaid
flowchart TD
    A["启动: bin/check.js"] --> B["loadConfig()<br/>默认配置 + check.config.json 深合并"]
    B --> C{"遍历 CHECKERS 注册表"}
    C --> D{"isCheckEnabled?<br/>--checks 过滤?"}
    D -- "禁用 / 未选中" --> C
    D -- "启用" --> E["checker.check(rootDir, config)"]
    E --> F["收集 CheckResult"]
    F --> C
    C -- "全部完成" --> G{"--json?"}
    G -- "是" --> H["formatJson 输出"]
    G -- "否" --> I["formatText 输出"]
    H --> J{"有 error 且 --strict?"}
    I --> J
    J -- "是" --> K["exit 1（检查闸门拦截）"]
    J -- "否" --> L["exit 0"]
```

### doc-reference-freshness 检查项流程

```mermaid
flowchart TD
    A["读 files 文档"] --> B["提取反引号引用（去重）"]
    B --> C{"引用分类"}
    C -- "npm run X（命令引用）" --> D{"package.json scripts 有 X?"}
    D -- "无" --> E["DOC_REF_COMMAND_MISSING"]
    D -- "有" --> P["通过"]
    C -- "rootPrefixes 前缀路径" --> G{"existsSync?"}
    G -- "否" --> H["DOC_REF_PATH_MISSING"]
    G -- "是" --> P
    C -- "含下划线大写标识符" --> K{"codeRefs 启用的诊断码集合?"}
    K -- "不在源码 code 定义" --> L["CODE_REF_MISSING"]
    K -- "存在" --> P
    C -- "URL / 标识符 / ignorePatterns" --> P
    E --> R["汇总诊断 → 退出码闸门"]
    H --> R
    L --> R
```

### doc-reference-freshness 诊断码新鲜度（codeRefs）

语义：文档/mermaid 图中引用的**含下划线全大写标识符**（如 `TREE_PATH_MISSING`）是机器可读契约——重构 checker 改了诊断码但忘同步文档时，agent 会对着不存在的码找文档。本子检查从 `codeRefs.sources` 目录递归提取 checker 源码的全部 `code: "XXX"` 定义，文档中出现的码不在集合 → `CODE_REF_MISSING`。含下划线的模式天然排除 `CI`/`JSON`/`TOML` 等纯大写缩写；示例性模式引用（如 `ERR_XXX`）加入 `ignorePatterns`。

## 文档腐化防线

### 图/文档的正确性分层

**图的"结构"不能程序化验证，图的"事实引用"能验证**——这是 codeRefs 的设计边界：

| 图内内容 | 有无事实源 | 可机检 |
|---------|-----------|--------|
| 诊断码（`DOC_REF_PATH_MISSING`） | checkers/*.ts 的 `code: "XXX"` | ✅ 源码比对（codeRefs） |
| 检查项名（`doc-reference-freshness`） | runner.ts CHECKERS 注册表 | ✅（未实现，可按需加） |
| 配置键（`files`/`rootPrefixes`） | config.ts 类型 | ✅（未实现，可按需加） |
| 流程分支顺序、泛化节点（"通过"） | 无事实对应（示意性） | ❌ 结构匹配会过度约束合法简化 |

原则：**能对应到机器事实的内容才可机检**；示意性描述靠自觉（📖）。程序强制只查"存在不查内容"会造成"有图但图是错的"假象——比没图更糟。

### 四类文档腐化防线总表

| 防线 | 检查项 | 防什么 | 诊断码 |
|------|--------|--------|--------|
| 结构树路径 | `tree-consistency` | 树声明路径不存在 / 关键路径漏画 | `TREE_PATH_MISSING` / `TREE_ENTRY_MISSING` |
| 正文路径引用 | `doc-reference-freshness` | 文档引用的文件/目录不存在 | `DOC_REF_PATH_MISSING` |
| 命令引用 | `doc-reference-freshness` | 文档引用的 `npm run X` 不存在 | `DOC_REF_COMMAND_MISSING` |
| 诊断码引用 | `doc-reference-freshness`（codeRefs） | 文档/图引用的诊断码在源码中不存在 | `CODE_REF_MISSING` |

前两项防"路径腐化"，后两项防"契约腐化"——共同保证文档是可信导航。

### rules 配置式规则引擎

借鉴 eve konsistent 模式：**通用规则类型（引擎内置） + 规则实例（配置声明）**——业务逻辑全部进 `checks.rules.items`，新增规则 = 加一个配置对象，不改引擎代码。

| 规则类型 | 检查什么 | 诊断码 |
|---------|---------|--------|
| `dir-readme` | 指定目录必须有 README.md 入口 | `RULE_DIR_README_MISSING` / `RULE_DIR_NOT_FOUND` |
| `file-naming` | 指定目录文件命名匹配正则（README.md 默认排除） | `RULE_FILE_NAMING_VIOLATION` / `RULE_PATTERN_INVALID` |
| `no-todo` | 文档无 TODO/FIXME 残留（缺省扫 docs 目录） | `RULE_TODO_RESIDUE` |
| `doc-header` | 文档头部（创建日期+场景），复用 doc-completeness 逻辑 | `DOC_MISSING_DATE` 等（同源） |
| `skill-name` | skill 目录 SKILL.md 的 frontmatter name：合规（小写字母/数字/连字符）+ 匹配文件夹名（对齐 kimi code 规范，2026-08-05） | `RULE_SKILL_NAME_MISSING` / `RULE_SKILL_NAME_INVALID` / `RULE_SKILL_NAME_MISMATCH` |

```mermaid
flowchart TD
    A["读 checks.rules.items"] --> B{"逐条按 type 分发"}
    B -- "dir-readme" --> C{"目录 README.md 存在?"}
    C -- "缺" --> C1["RULE_DIR_README_MISSING"]
    C -- "目录不存在" --> C2["RULE_DIR_NOT_FOUND (warning)"]
    B -- "file-naming" --> D{"文件名匹配 pattern?"}
    D -- "否" --> D1["RULE_FILE_NAMING_VIOLATION"]
    D -- "正则无效" --> D2["RULE_PATTERN_INVALID"]
    B -- "no-todo" --> E{"含 TODO/FIXME?"}
    E -- "是" --> E1["RULE_TODO_RESIDUE (warning)"]
    B -- "doc-header" --> F["复用 checkDocHeader（doc-completeness 同源）"]
    F -- "缺" --> F1["DOC_MISSING_DATE / DOC_MISSING_SCENE"]
    B -- "skill-name" --> G{"frontmatter name 合规?"}
    G -- "缺 name" --> G1["RULE_SKILL_NAME_MISSING"]
    G -- "含下划线/大写" --> G2["RULE_SKILL_NAME_INVALID"]
    G -- "name ≠ 文件夹名" --> G3["RULE_SKILL_NAME_MISMATCH"]
    C1 --> R["汇总诊断 → 退出码闸门"]
    C2 --> R
    D1 --> R
    D2 --> R
    E1 --> R
    F1 --> R
    G1 --> R
    G2 --> R
    G3 --> R
```

mypi 默认启用 `dir-readme`（project_develop_docs 子目录）、`file-naming`（research 命名 `YYYY-MM-DD-HHMM-slug`）、`no-todo`、`skill-name`（`.agents/skills/` + `built-in-cli/computer-use/skills/`）；`doc-header` 已实现但默认不启用（doc-completeness 已覆盖 project_develop_docs 头部，避免重复）。

> **skill-name 由来**：kimi code 的 skill 目录规范——`name` 字段仅小写字母/数字/连字符，且必须匹配所在文件夹名（VSCode 自动校验）。mypi 把这条外部规范程序化为 check 规则（2026-08-05），防止再犯 `computer_use_screen_operator` 下划线名/名文件夹不一致的错。

### cli-contract 检查项流程

语义：`scanner.ts` 顶层 `JSON.parse(stdout) as CLIHelpResponse` 直接消费——合规 CLI 的 `help --json` 必须**顶层输出**（无 `ok()` 包裹）+ `version/cli/description/base_dir` 必填 + `commands` 数组 + `params.properties` 键无 `--` 前缀。契约错 = scanner 拿到空字段，工具无法发现。

起源：04-openhands-cli 三审 🔴-1——help 被 `ok()` 包裹，单测按包裹断言固化了错误实现；2026-08-09 并入 check 统一入口（取代独立 verify-cli 工具）。

配置 `checks.cliContract.clis = [{ exe, args? }]`：对每个 CLI spawn `exe args help --json`（cwd = rootDir，30s 超时）→ 断言契约；未配置 clis → 跳过（可移植：其他项目用 check 引擎可做纯静态检查）。违规 → error（`CLI_CONTRACT_VIOLATION`）。未来 serve/cu_\*/e2e_\* CLI 注册进 `clis` 即自动被校验。

### plan-ticket-closure 检查项流程

语义：状态"已完成"的 plan 是"已兑现的承诺"——**验收标准必须全部打勾**（plans/README §完成：验收标准全部满足 → 状态行改"已完成" → 跑 check → 提交）。03/04 开发反复踩"验收未勾 + 状态已改已完成"（🔴 阻塞级），2026-08-09 程序化（本检查项）。

规则：
- **已完成 + 验收标准节存在 `- [ ]` 未勾 → error**（`PLAN_TICKET_UNCLOSED`）——完成即闭环
- **已完成 + `## 完成 checklist` 节缺失或未全勾 → error**（`PLAN_CHECKLIST_UNCLOSED`）——收尾必做项（决策改→spec 同步/文档三件套一致/README/AGENTS 树/坑分流）2026-08-09 程序化
- **进行中 + 验收标准全勾 → warning**（`PLAN_TICKET_READY_DONE`）——干完没改状态
- **>1 张 plan 同时"进行中" → error**（`PLAN_MULTIPLE_IN_PROGRESS`，2026-08-10 程序化）——一次只认领一个 plan；方向重定向时先收尾原 plan（坑 3：plan 26/27 双进行中实证）
- 待实施 → 不查（未开工）；`archive/` 不扫描（只读 plansDir 根目录文件）；`template.md` 跳过（状态行是三词占位示例）

边界：只统计 `## 验收标准` 与 `## 完成 checklist` 节内 checkbox（各到下一个 `##` 标题截止）；前置条件/分步执行的 checkbox 不算。配置 `checks.planTicketClosure`（enabled/plansDir/ignorePatterns/severity）。

### plan-status-consistency 检查项流程

语义：标"状态：已完成"的 plan 是"已兑现的承诺"——其引用的路径必须真实存在（复用 doc-reference-freshness 的引用提取）。引用已迁移/删除的路径 = plan 状态过时。历史 plan 因后续重构失效的引用登记 `config.baseline`（key `plan-status-consistency/PLAN_STATUS_STALE/<文件名>`）→ 降级为单条汇总 warning；新违规逐条 error。

**删除区块豁免**（删除目标是 plan 承诺删除的，实现后不存在属预期，不算引用）——支持三种形态：
- **删除清单代码块**：`删除：` / `**删除：**` 后的 ```` ``` ```` 代码块
- **删除清单列表项**：`删除：` 标记后的 `- \`path\`` 列表
- **删除操作说明**：`文件：\`x\`（删除/清理）` 行、以"删/删除/移除"开头的行、"grep …无…残留"验证行

```mermaid
flowchart TD
    A["扫描 plansDir 下所有 .md"] --> B{"状态：已完成?"}
    B -- "否（待实施/无状态）" --> P["跳过"]
    B -- "是" --> C["提取引用（反引号 + markdown 链接）"]
    C --> D{"引用分类过滤"}
    D -- "URL / 锚点 / 含空格 / 通配符 / 非 rootPrefixes" --> P
    D -- "rootPrefixes 路径" --> E{"existsSync?"}
    E -- "存在" --> P
    E -- "缺失" --> F{"baseline 已登记?"}
    F -- "是" --> G["单条汇总 warning<br/>[baseline 已知存量]"]
    F -- "否" --> H["逐条 error<br/>PLAN_STATUS_STALE"]
    G --> R["汇总诊断 → 退出码闸门"]
    H --> R
```

### doc-order 检查项流程

语义：project_develop_docs 平铺文档（非 src/ 模块配套）也须满足 spec ≤ design ≤ plan（创建时间）。workflow-completeness 只查 src/ 模块配套；本检查项覆盖平铺文档（specs/ 平铺 + specs/modules/ 子目录）。倒挂登记 `config.baseline`（key `doc-order/DOC_ORDER_VIOLATION/<type>/<module>`）→ 降级 warning。

```mermaid
flowchart TD
    A["收集 spec 模块名<br/>specs/ 平铺 + specs/modules/"] --> B["配对：designs/{x}.md + plans/*x*.md"]
    B --> C{"解析创建时间"}
    C --> D{"spec > design?"}
    D -- "是" --> E{"baseline 命中?"}
    D -- "否" --> F{"design > plan?"}
    F -- "是" --> G{"baseline 命中?"}
    F -- "否" --> P["通过"]
    E -- "否" --> H["error<br/>design-before-spec"]
    E -- "是" --> I["warning [baseline 已知存量]"]
    G -- "否" --> J["error<br/>plan-before-design"]
    G -- "是" --> K["warning [baseline 已知存量]"]
    H --> R["汇总诊断 → 退出码闸门"]
    I --> R
    J --> R
    K --> R
```

### link-anchor 检查项流程

语义：文档质量检查清单项"所有锚点（#xxx）在目标文档中有对应标题"。GitHub 风格 slug（小写、去标点、保留中文、空格转 -）。severity 默认 warning（质量检查不阻断）。

```mermaid
flowchart TD
    A["扫描 dirs 下 .md"] --> B["提取 [text](target) 链接"]
    B --> C{"target 含 #?"}
    C -- "否（纯路径/URL）" --> P["跳过（路径存在性由 doc-reference-freshness 管）"]
    C -- "是" --> D{"pathPart 空?"}
    D -- "是（同文档锚点）" --> E{"当前文档标题含锚点 slug?"}
    D -- "否" --> F{"目标文档存在?"}
    F -- "否" --> G["LINK_TARGET_MISSING"]
    F -- "是" --> H{"目标文档标题含锚点 slug?"}
    E -- "否" --> I["LINK_ANCHOR_MISSING"]
    H -- "否" --> I
    E -- "是" --> P
    H -- "是" --> P
    G --> R["汇总诊断 → 退出码闸门"]
    I --> R
```

### term-consistency 检查项流程（领域知识翻译层）

语义：**术语表（mypi：`project_develop_docs/specs/project/terminology.md`；任何项目可配置自己的 `terminologyFile`）是文档用词的单一事实源（受控词表）**——领域知识在术语表，本检查器把它"翻译"为扫描规则：命中禁用词（altLabel）→ 提示改用规范用词（prefLabel）。术语表属于项目规范声明（不随引擎打包，引擎只提供解析/翻译机制）；check 是消费/翻译层，术语知识的宿主是术语表文件本身。

- 术语表格式：markdown 表格，列名固定（概念/规范用词/禁用词/豁免上下文/作用域/语义），反引号自动剥离；多个禁用词用 `\|` 分隔
- 禁用词按独立单词匹配（`\b` 包裹），不误伤 `turn_start` 等复合词
- **内置豁免**（checker 级，通用规则）：
  - 引号/反引号包裹的元引用或代码引用（`turn` / `"turn"` / “turn”）——写作惯例：引用禁用词本身时用引号
  - 代码路径段/行号引用（`agent/turn/index.ts`、`turn/index.ts:678`）
- **豁免上下文列**（术语表级，领域知识：什么时候允许用禁用词）：
  - 重叠：豁免正则匹配与命中词有字符重叠（如 `turn.prompt` 命中 `turn`）
  - 左侧语境：豁免匹配完全在命中词左侧且间距 ≤ 30 字符（如 `kimi code 的 turn`）
  - 右侧语境不豁免（如 `turn 与 turn_start`）——需改写或加注
- 作用域列：`*` = 全部扫描目标；逗号分隔 glob 限定子范围（如排除 `research/**` 外部框架研究）
- 术语表自身豁免（`ignoreFiles`）——其禁用词列本身就是词，扫自己必然命中
- baseline：`term-consistency/TERM_VIOLATION/<概念>/<文件相对路径>`，命中降级 warning（存量文档待改可登记）

```mermaid
flowchart TD
    A["读术语表 terminologyFile"] --> B["parseTerminology 解析表格<br/>（概念/规范用词/禁用词/豁免上下文/作用域/语义）"]
    B --> C["展开 scanTargets<br/>（目录递归 .md + 文件直收）"]
    C --> D["过滤 ignoreFiles（术语表自身）"]
    D --> E["逐文件逐禁用词扫描<br/>bannedToRegex 独立单词匹配"]
    E --> F{"内置豁免？<br/>引号包裹 / 路径段"}
    F -- "是" --> P["通过"]
    F -- "否" --> G{"豁免上下文命中？<br/>重叠 / 左侧语境 ≤30 字符"}
    G -- "是" --> P
    G -- "否" --> H{"作用域匹配?"}
    H -- "否" --> P
    H -- "是" --> I{"baseline 已登记?"}
    I -- "是" --> J["warning [baseline 已知存量]"]
    I -- "否" --> K["error TERM_VIOLATION"]
    J --> R["汇总诊断 → 退出码闸门"]
    K --> R
```

### enum-doc-coverage 检查项流程（代码枚举 → 文档覆盖）

语义：**TS 联合类型是枚举值的单一事实源（如 `SpanKind`），文档（如 README 语义表）是它的说明**——新增枚举值忘更新文档 = 文档腐化（agent 读文档不知道新值存在）。与 doc-reference-freshness 方向互补：后者"文档引用 → 代码必须存在"，本检查"代码定义 → 文档必须说明"。

- 配置声明：`checks.enumDocCoverage.items` = `{ source, typeName, docs[] }`
- 解析：`extractEnumValues` 提取 `export type X = "a" | "b" | ...` 全部值（支持多行、无分号）
- 匹配：每个值须以引号/反引号包裹形式出现在文档（防 `run` 误匹配 `runtime`）
- 错误码：`ENUM_SRC_MISSING`（源文件不存在）/ `ENUM_PARSE_FAIL`（解析失败）/ `ENUM_DOC_MISSING`（文档不存在）/ `ENUM_DOC_COVERAGE`（值未被说明）

```mermaid
flowchart TD
    A["遍历 items<br/>source + typeName + docs"] --> B{"源文件存在?"}
    B -- "否" --> E1["error ENUM_SRC_MISSING"]
    B -- "是" --> C["extractEnumValues 提取全部值"]
    C --> D{"解析出值?"}
    D -- "否" --> E2["error ENUM_PARSE_FAIL"]
    D -- "是" --> F["逐 docs 文档读取"]
    F --> G{"文档存在?"}
    G -- "否" --> E3["error ENUM_DOC_MISSING"]
    G -- "是" --> H["逐值检查引号/反引号包裹出现"]
    H --> I{"有值未被文档说明?"}
    I -- "是" --> J["error ENUM_DOC_COVERAGE<br/>点名缺失值"]
    I -- "否" --> K["通过"]
    J --> R["汇总诊断 → 退出码闸门"]
    K --> R
```

### doc-flow-diagram 检查项流程（有流程必有图）

语义：模块 README 有流程描述（`## 关键流程` / `## 数据流` / `## 架构` 等标题节）却没有 mermaid 流程图——文档腐化（有流程必有图，给人/agent 读的架构说明）。但"该不该补图"是 agent 判断（流程极简可不补），因此产出 **warning + hint 建议**，非 error。

**hint 字段（对齐 eve diagnostic-sink）**：等级（error/warning/info）描述"问题是什么/状态是什么"，`hint` 描述"建议怎么做"——等级与建议解耦。所有诊断都可用 hint 携带结构化修复建议，由 agent/人判断是否采纳。

- glob 展开：`files` 支持 `src/{dir}/README.md` 模式（零依赖单层展开）；glob 目录无 README 正常跳过，显式路径缺失才报 `FLOW_DOC_MISSING`
- 流程判定：标题节命中流程语义词（流程/管线/生命周期/数据流/事件流/接线/交互/架构）→ 有流程描述
- 错误码：`FLOW_DOC_MISSING`（显式路径文档不存在）/ `FLOW_WITHOUT_DIAGRAM`（有流程无图，warning+hint）

```mermaid
flowchart TD
    A["遍历 files<br/>（glob 展开）"] --> B{"文档存在?"}
    B -- "否" --> C{"glob 展开?"}
    C -- "是" --> P["跳过（模块无 README 正常）"]
    C -- "否" --> E1["warning FLOW_DOC_MISSING"]
    B -- "是" --> D{"有流程描述?<br/>标题节命中流程语义词"}
    D -- "否" --> P
    D -- "是" --> F{"含 mermaid 图?"}
    F -- "是" --> P
    F -- "否" --> G["warning FLOW_WITHOUT_DIAGRAM<br/>+ hint 建议补图"]
    G --> R["汇总诊断 → 退出码闸门"]
```

### removed-symbols 检查项流程（已删除符号保持删除，对齐 eve Rule 31）

语义：**删除功能时把符号名登记进 `checks.removedSymbols.items`（声明式承诺），check 扫源码验证——已删除的符号再次出现 = 复活残留**。对齐 eve guard-invariants Rule 31 "removed CLI entry points stay removed"（`create-eve`/`eve setup` 被废弃后，活跃文件出现即违规）。

- 配置：`items` = `{ pattern（正则字符串）, replacement（替代说明，可选）}`；`roots` = 扫描根（相对项目根，递归）
- **豁免**：`project_develop_docs/`（designs/plans/audits 是历史记录，合法提及——对齐 eve"历史提及只允许在 changelog"）；`*.test.ts`（测试必须引用被删符号构造残留场景，合法）；`node_modules`/`.git`/隐藏目录
- 错误码：`REMOVED_SYMBOL_REVIVED`（源码出现已删符号，error + 替代说明）
- **何时登记**：删除功能时，把符号名 + 替代说明写进配置（一次性、只增不减——登记了就永久约束）

```mermaid
flowchart TD
    A["读取 items（pattern + replacement）<br/>+ roots"] --> B["递归收集可扫文件<br/>跳过 project_develop_docs / *.test.ts / node_modules"]
    B --> C["逐文件逐行匹配 pattern"]
    C --> D{"命中已删符号?"}
    D -- "否" --> P["通过"]
    D -- "是" --> E["error REMOVED_SYMBOL_REVIVED<br/>+ 替代说明（replacement）"]
    E --> R["汇总诊断 → 退出码闸门"]
```

### git-versioned 检查项流程（项目必须由 git 管理 + 变更检测）

语义：**项目根必须是 git 仓库**——代码/文档变更可追踪、可回退、可审计。同时用 git 检测工作区未提交变更（info 提示提交）——git 是"本轮改了什么"的单一事实源，不靠文件系统 mtime 扫描（mtime 会被 touch/cp/checkout 干扰）。

- **只读 git 命令**（`rev-parse` / `status --porcelain`），绝不写仓库；`execFileSync` 失败（git 未安装 / 非仓库 / 命令错误）→ 返回 null
- `isGitRepo`：`.git` 目录存在 或 `git rev-parse` 成功
- `checkUncommitted`（配置开关，默认开）：`git status --porcelain` 非空 → `UNCOMMITTED_CHANGES`（info，不阻断不累计 warning；hint 建议提交 + 同步文档/写 postmortem）
- 错误码：`NOT_GIT_REPO`（非 git 仓库，error + hint 指引 `git init`）/ `UNCOMMITTED_CHANGES`（未提交变更，info + hint）

```mermaid
flowchart TD
    A["isGitRepo(rootDir)?<br/>.git 存在 或 rev-parse 成功"] --> B{"是 git 仓库?"}
    B -- "否" --> C["error NOT_GIT_REPO<br/>+ hint: git init + 补 .gitignore"]
    B -- "是" --> D{"checkUncommitted 开启?"}
    D -- "否" --> P["通过"]
    D -- "是" --> E["git status --porcelain"]
    E --> F{"有未提交变更?"}
    F -- "否" --> P
    F -- "是" --> G["info UNCOMMITTED_CHANGES<br/>+ 变更清单（截断 maxShown）+ hint"]
    G --> R["汇总诊断 → 退出码闸门（error 才阻断）"]
```

### no-user-path 检查项流程（文档/代码不硬编码用户路径）

语义：**"避免硬编码路径"硬规则的文档侧 + 代码侧程序化**——报告/文档/代码里的路径引用用可移植表述（`~` / 项目相对路径 / 环境变量 / 平台自适应回退），禁止写个人机器绝对路径（`C:\Users\<用户名>\...`、`D:\learn\...`、git bash 盘符 `/d/learn/...`、UNC `\\server\share\...`、`/home/<用户名>/...`、`/Users/<用户名>/...`）——换机器/换用户即失效，读者/运行环境无法核实。

- **四类正则**：盘符绝对路径（`C:\`、`D:/`，负向前瞻排除 URL scheme `://`，负向后顾排除代码转义 `code:\s` 误报）、git bash 盘符（`/d/learn`，负向后顾排除 URL path 段）、用户主目录（`\Users\`、`/home/`、`/Users/`）、UNC 网络路径（`\\server\share`，负向前瞻排除 named pipe `\\.\pipe`）
- **覆盖范围**：`dirs` 扫 .md 文档 + `codeDirs` 扫代码文件（扩展名 `codeExtensions`，`*.test.*` 自动跳过——测试 fixture 假路径是构造数据，报它只有噪音）；递归自动跳过 node_modules/.git/dist 等
- **豁免（配置驱动）**：`excludeDirs`（历史快照区如 archive/audits 不追改）/ `ignoreFiles`（规则自述文档——示例本身就是违规形态）/ `ignorePatterns`（系统路径如 `C:\Windows` 说明行）
- **baseline**：存量真实违规（如历史脚本硬编码 `D:/learn/mypi`）登记 `config.baseline["no-user-path/HARDCODED_USER_PATH/<文件相对路径>"]` → 该文件命中降级 warning（[baseline 已知存量]，契约只减不增）；未登记的新违规保持 error
- 错误码：`HARDCODED_USER_PATH`（默认 error；配置 `severity: "warning"` 可降级）

```mermaid
flowchart TD
    A["noUserPath.enabled?"] -- "false" --> P["静默"]
    A -- "true" --> B["收集目标：dirs（.md）+ codeDirs（代码扩展名，跳过 *.test.*）<br/>跳过 excludeDirs / node_modules / .git"]
    B --> C["逐文件过滤 ignoreFiles"]
    C --> D["逐行匹配四类正则<br/>盘符 / git bash 盘符 / 用户主目录 / UNC"]
    D --> E{"命中 + 非 ignorePatterns 行?"}
    E -- "否" --> P
    E -- "是" --> F{"baseline 已登记该文件?"}
    F -- "是" --> G["warning HARDCODED_USER_PATH<br/>[baseline 已知存量]"]
    F -- "否" --> H["error HARDCODED_USER_PATH<br/>+ hint（改为 ~ / 相对路径 / 环境变量）"]
    G --> R["汇总诊断 → 退出码闸门（error 才阻断）"]
    H --> R
```

### computer-use-hint 检查项流程（渲染内容 → computer_use 概率性提示）

语义：文档含**渲染内容**（mermaid 图等，语法未做确定性校验）时，输出 **info 级提示**——建议 agent 可用 computer_use（UIA 文本通道）打开编辑器预览验证渲染结果。**概率性检测**：检测出来最好，检测不出来无妨，agent 可忽略（info 不阻断、不累计 warning）。

- **零依赖**：检测用正则（mermaid 围栏计数），**不引入 mermaid parser**（用户决策：不引依赖 / 不只 mermaid 语法 / computer_use 更通用 / VS Code 自带渲染可复用）
- **通用性**：检测目标是"渲染内容"而非特定语法——当前认 mermaid 围栏（mindmap/sequenceDiagram/flowchart 都在 mermaid 围栏下，天然覆盖），Phase 2 可扩图片/表格
- **check 不直接调 MCP**：只输出 hint（含 `mcp_call` 调用示例），agent 决定是否执行（决策 B）
- **时间窗口（只提示新鲜信息，无状态）**：文件 mtime 在 `freshWindowHours` 内（刚改的）才提示；超出窗口（过时图）静默——流程图给人看，人很少回看过时信息，要确保的是"刚刚生成"的图是好的。check 自身不记录任何状态（文件系统 mtime 即状态）。已知坑（对齐 git-versioned 注释）：mtime 会被 touch/cp/checkout 刷新 → 历史文件可能误判为新鲜（误报），对 info 级概率性提示可接受
- **不并入 doc-reference-freshness（决策）**：doc-reference-freshness 的"新鲜"是引用有效性（路径/命令/诊断码是否真实存在，**确定性** error/warning 强制）；本检查器是"渲染内容需验证"（**概率性** info 可忽略）——目标/判定性质/严重度/启用状态都不同，合并会让单检查器语义混杂且无法独立开关。时间窗口目前唯一消费者，内聚于此；出现第二个消费者时再抽公共函数 `isFreshFile`（YAGNI，不提前抽象）
- **默认关闭**（experimental）：`checks.computerUseHint.enabled=false`，需用时开启
- 错误码：`COMPUTER_USE_HINT`（info + hint 含 mcp_call 示例 + "概率性可忽略"标注）

```mermaid
flowchart TD
    A["computerUseHint.enabled?"] -- "false（默认）" --> P["静默"]
    A -- "true" --> B["expandTargets 展开 files<br/>（目录递归 .md / glob / 文件）"]
    B --> C["逐文件 countRenderableContent<br/>正则统计 mermaid 块"]
    C --> D{"有渲染内容?"}
    D -- "否" --> P
    D -- "是" --> G["isFreshFile<br/>mtime 在 freshWindowHours 内?"]
    G -- "否（过时信息）" --> P
    G -- "是（新鲜改动）" --> E["info COMPUTER_USE_HINT<br/>+ 渲染块数 + hint（mcp_call 示例）"]
    E --> R["汇总诊断 → 退出码闸门（info 不阻断）"]
```

## 开发

- 纯 Node.js + 项目内 tsx 运行，零第三方运行时依赖
- 新增检查项：在 `src/checkers/` 加文件 + 在 `src/runner.ts` 注册
- 输出格式与检查逻辑分离（`src/formats/`）
- **每个 checker 必须在 README「架构与流程」节画 mermaid 流程图** 📖（图的正确性不静态检查——mermaid 是给人/agent 读的架构说明，内容腐化无法可靠机检，靠自觉维护与代码一致）

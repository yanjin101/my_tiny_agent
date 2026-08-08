# OpenCodeReview（alibaba/open-code-review）研究报告：确定性工程 × LLM Agent 混合架构 vs mypi check 体系

> 创建日期: 2026-08-04 02:18
> 场景: 用户指出本项目 check 体系与 alibaba/open-code-review 思想不谋而合，深入研究其确定性层与 LLM 层如何协同，对比 mypi check 体系，提炼可借鉴点

## 来源

- 仓库: https://github.com/alibaba/open-code-review（本地 clone：`D:/learn/agent/open-code-review`）
- 文档站: https://open-codereview.ai/docs
- 架构文档: `pages/src/content/docs/en/architecture.md`
- 规则文档: `pages/src/content/docs/en/review-rules.md`
- 调研日期: 2026-08-04

## 核心发现

> **OpenCodeReview 与 mypi check 共享同一哲学——「纯语言/自觉驱动缺乏硬约束，确定性工程必须兜底」——但实现形态相反：OCR 用确定性约束「过程」（哪些文件、用什么规则、评论定位、错误评论过滤），把「内容判断」留给 LLM（混合架构）；mypi check 则把确定性做到极致（检查器代码强制，无 LLM）。OCR 的 fingerprint 指纹、覆盖率五集合、规则配置哈希（rule_config_sha256）是 mypi check 可直接借鉴的审计机制。**

---

## 1. 项目概览

### 1.1 它是什么

OpenCodeReview（CLI 名 `ocr`）是阿里集团内部的官方 AI 代码审查助手开源版——两年内服务数万开发者、发现数百万代码缺陷。核心场景：**读 git diff，把变更文件发给可调用工具的 LLM agent，产出带精确行号的审查评论**。另有两种变体：

- `ocr scan` — 无 git 历史时整文件扫描（审查陌生代码库）
- `ocr delegate` — **委托模式**：OCR 只做确定性规格生成（文件选择 + 规则解析），不调 LLM，由用户的编码 agent（Claude Code / Codex / Cursor）用自己的 LLM 执行审查

### 1.2 它解决的痛点（通用 agent 做 code review 的三大问题）

| 痛点 | 现象 |
|------|------|
| 覆盖不完整 | 大变更集上 agent 会"切角"（selectively reviewing some files） |
| 位置漂移 | 评论的行号/文件引用对不上实际代码 |
| 质量不稳定 | 自然语言驱动的 Skill 难调试，轻微 prompt 改动质量波动大 |

> 根因（README 原话）：**a purely language-driven architecture lacks hard constraints on the review process**——纯语言驱动架构对审查过程缺乏硬约束。

### 1.3 Benchmark（为什么它值钱）

50 个开源仓库、200 个真实 PR、10 种语言、1505 条人工标注 ground-truth：

- 与通用 agent（Claude Code）同模型相比：**Precision / F1 显著更高，token 消耗约 1/9，速度更快**
- Recall 较低——**刻意权衡**（precision over noise，宁可漏报不误报）

---

## 2. 核心设计哲学：确定性工程 × Agent 混合

这是全篇最重要的概念。OCR 把审查拆成两类工作，分别交给擅长的执行者：

```
┌─────────────────────────── 确定性工程（硬约束） ───────────────────────────┐
│  不能出错的步骤，用工程逻辑而非 LLM 保证正确：                              │
│  • 精确文件选择（五门过滤器，绝不漏审）                                      │
│  • 智能文件捆绑（相关文件打成一个 review unit，隔离上下文，分治 + 并发）       │
│  • 细粒度规则匹配（模板引擎按文件特性选规则，注入 LLM 提示词）                │
│  • 外部定位模块（re-location，修正评论行号漂移）                              │
│  • 外部反思模块（review-filter，证伪式删除错误评论）                          │
└──────────────────────────────────────────────────────────────────────────────┘
                    ▲                                    │
                    │ 把精选的 diff + 规则注入             │ 返回结构化评论（code_comment 工具调用）
                    │                                    ▼
┌─────────────────────────── Agent（动态决策） ───────────────────────────┐
│  动态判断与动态检索交给 LLM：                                              │
│  • 场景调优的 prompt（6 套任务模板，review 专用）                          │
│  • 场景调优的 toolset（从生产工具调用轨迹提炼，6 个内建工具）               │
└──────────────────────────────────────────────────────────────────────────────┘
```

**一句话理解**：OCR 不信任 LLM 的"过程"，只信任它的"内容判断"。凡是能写成确定逻辑的（选文件、配规则、定位行号、删错评），全部用代码硬约束；LLM 只负责它擅长的（判断代码是否有问题）。

这与 mypi AGENTS.md 的机制哲学完全同构：

| mypi | OpenCodeReview |
|------|---------------|
| skill = 按需加载的规范知识（靠自觉） | 自然语言规则（注入 LLM，遵守靠 LLM） |
| CLI/check = 确定性检查（程序强制，退出码拦截） | 确定性工程（文件选择/规则匹配/定位/过滤，代码保证） |
| "凡是检查/产出类需求一律做成 CLI" | "For review steps that must not go wrong, engineering logic guarantees correctness" |

---

## 3. 确定性层解剖（与 mypi check 对应物对照）

### 3.1 整体流水线

```mermaid
flowchart TD
    A["ocr review"] --> B["bootstrap<br/>解析 LLM endpoint / 加载模板 + 工具集 + 系统规则"]
    B --> C["diff provider<br/>git diff / show → []Diff（Workspace / Commit / Range 三模式）"]
    C --> D["五门过滤器<br/>binary → user_exclude → user_include → unsupported_ext → default_path"]
    D --> E["规则解析<br/>4 层优先级链，glob 首匹配 → 每文件一个规则文本"]
    E --> F["subtask 分发<br/>每文件一个 goroutine（并发=8）<br/>plan 阶段（大 diff 才做）→ main 循环 → review-filter"]
    F --> G["输出<br/>re-location 修正行号 → 同步行解析 → text/JSON"]
    G --> H["持久化<br/>manifest 冻结 + session JSONL 事件流（resume 检查点）"]
```

### 3.2 五门过滤器（确定性的文件选择）

`internal/agent/preview.go`，顺序固定：

| 门 | 判断 | 结果 |
|----|------|------|
| 1. binary | 二进制文件？ | 排除 |
| 2. user_exclude | 匹配用户 exclude 模式？ | 排除（用户意志最高） |
| 3. user_include | 用户定义了 include 且文件匹配？ | **立即保留**（绕过 4/5 门，是 bypass 不是白名单） |
| 4. unsupported_ext | 扩展名在允许清单？ | 排除 |
| 5. default_path | 匹配内置测试文件排除模式（`**/*_test.go` 等）？ | 排除 |

> 噪音目录（vendor/node_modules/target）在更早的 diff 层就被剥离。`ocr review --preview` 可零 token 查看过滤结果。

**mypi 对照**：check 的 `--checks` 过滤 + `checks.*.enabled` 开关是"检查项级"过滤；OCR 是"文件级"过滤。两者互补——mypi check 扫描的是文档/结构，按目录 glob 过滤（`checks.rules.items` 的 dir/file-naming），语义相近。

### 3.3 四层规则链（规则 = 单一事实源，确定性注入）

**规则是什么**：每个文件类型一个 Markdown 审查清单（`internal/config/rules/rule_docs/*.md`，30+ 种：java.md、ts_js_tsx_jsx.md、python.md、go.md…）。内容是人类可读的审查重点（如 NPE、线程安全、XSS、SQL 注入）。它不是代码，是**注入 LLM 提示词的指令文本**。

**规则怎么选**：`system_rules.json` 声明 `path_rule_map`（glob → 规则文档），首匹配生效，default.md 兜底：

```jsonc
{ "default_rule": "default.md",
  "path_rule_map": {
    "**/*.java": "java.md",
    "**/*.{ts,js,tsx,jsx}": "ts_js_tsx_jsx.md",
    "**/*{mapper,dao}*.xml": "mapper_dao_xml.md",
    ...
  } }
```

**规则怎么覆盖**（`system_rules.go` 的 `composedResolver`，四层优先级，first match wins）：

| 优先级 | 来源 | 位置 |
|--------|------|------|
| 1 | custom（`--rule` 标志） | CLI 覆盖，最高 |
| 2 | project（项目级） | `<repo>/.opencodereview/rule.json`，可提交 |
| 3 | global（用户级） | `~/.opencodereview/rule.json` |
| 4 | system（内置） | 嵌入二进制，永存在 |

细节：
- 用户规则默认**整体替换**系统规则；`merge_system_rule: true` 则拼接（System-Specific Rules + User-Specific Rules 双节，Mandatory）
- 规则引用文件时做安全校验：扩展名白名单（.md/.txt）、512KB 上限、symlink 解析、路径穿越禁止
- **规则配置哈希**：`CanonicalConfig()` 把各层规则按"层+顺序"序列化为字段列表，哈希成 `rule_config_sha256` 写进运行 manifest——**规则配置可审计，跑完能复现"当时用了哪套规则"**

**mypi 对照**：

| 维度 | mypi check | OCR |
|------|-----------|-----|
| 规则载体 | 检查器代码（可执行，强制） | Markdown 指令文本（注入 LLM，遵守靠模型） |
| 默认规则 | `default-config.json`（单一事实源） | `system_rules.json` + `rule_docs/*.md`（嵌入二进制） |
| 覆盖机制 | `check.config.json` 深合并 | 四层优先级链 + `merge_system_rule` |
| 匹配方式 | 配置 items 声明检查范围 | glob（doublestar）首匹配 |
| 审计 | 诊断码新鲜度（CODE_REF_MISSING） | `rule_config_sha256`（CanonicalConfig 哈希） |

> **本质差异**：mypi check 的"规则"是程序（违反必拦截），OCR 的"规则"是提示词（注入必执行，遵守不保证）——所以 OCR 才需要额外的确定性修正模块（§3.5）来兜 LLM 不守规则的下限。这是混合架构的必然成本。

### 3.4 模板引擎（确定性注入点）

`internal/config/template/`：
- `task_template.json` 声明 6 个 LLM 任务：`MAIN_TASK` / `PLAN_TASK` / `MEMORY_COMPRESSION_TASK` / `RE_LOCATION_TASK` / `REVIEW_FILTER_TASK`（+ scan 变体）
- 每个任务 = 一条/多条提示词文件（`prompts/*.md`），`go:embed` 打包进二进制
- 渲染 = 字符串 `ReplaceAll` 占位符，**先 strip 空块再替换**（防止字面量泄漏进 prompt）

`main_task_user.md` 的占位符就是规则的注入点：

```
### Review Checklist
{{system_rule}}          ← 3.3 解析出的规则文本

### Review Plan (Optional)
{{plan_guidance}}        ← plan 阶段的输出（若小 diff 跳过则整块剥离）
```

**mypi 对照**：mypi check 的术语表（terminology.md）也是"随 check 自包含、配置可覆盖"的知识注入——OCR 的 rule_docs 与其同构，但 OCR 注入给 LLM、mypi 注入给扫描器。

### 3.5 确定性修正模块（LLM 输出的事后修正）

这是 OCR 最精妙的设计——**承认 LLM 会出错，用两个独立的、更便宜/更聚焦的 LLM 调用来修正主循环的输出**：

#### ① re-location（位置漂移修正，`re_location_task_user.md`）

- **触发**：`code_comment` 工具调用时，`ResolveComment`（diff 滑动窗口匹配：hunk 新侧 → 旧侧 → 全文件扫描）**匹配失败**才触发
- **做法**：把 diff + 匹配失败的代码片段 + 评论发给模型，要求"逐字复制相关行、去 diff 标记、只输出 fenced code block"，重试一次匹配
- **特点**：跑在异步 worker 池（`CommentWorkerPool`），不阻塞主循环

#### ② review-filter（错误评论过滤，`review_filter_task_user.md`）

- **触发**：主循环结束后、subtask 结束前，把全部评论 + diff 发给模型
- **原则（原话）**：**"You need to falsify, not verify"**（证伪，不是证实）
  - ✅ 该删：diff 里有**直接反证**证明评论的核心主张是错的
  - ❌ 不删：评论引用了 diff 外上下文（可能是 agent 用工具查到的）
  - ❌ 不删：只是"无法验证"但也不能证伪
- **做法**：模型返回要删除的评论 ID 数组，`CommentCollector.RemoveByPathAndIndices`
- **容错**：过滤出错只打日志，不影响主流程

> **为什么是"证伪"而不是"证实"**：过滤器的目标是**降低误报**（precision），不是保证不漏（recall）。只删"确定错的"，宁可留着"可能对的"。这与 OCR 的 Benchmark 权衡（precision over noise）一脉相承。

**mypi 对照**：mypi check 的 `doc-reference-freshness`（引用必须真实存在）和 `enum-doc-coverage`（枚举值必须被文档覆盖）也是"事后校验/修正"思路——但 mypi 是确定性校验（存在性检查），OCR 是 LLM 校验（语义证伪）。mypi check README「图/文档的正确性分层」明确画了边界：**能对应机器事实才可机检，示意性描述靠自觉**——这正是"只证伪可证伪的"的确定性格。OCR 把这个原则推广到 LLM 评论。

---

## 4. Agent 层解剖（动态决策）

### 4.1 一文件一 subtask（分治 + 并发）

```mermaid
flowchart TD
    A["dispatchSubtasks<br/>（semaphore 并发=8）"] --> B["subtask: 文件 A"]
    A --> C["subtask: 文件 B"]
    A --> D["subtask: 文件 C"]
    B --> B1["plan（变更行 ≥50 才做，单次 LLM 无工具）"]
    B1 --> B2["main 循环（工具循环 ≤30 轮）"]
    B2 --> B3["review-filter（证伪过滤）"]
    B3 --> B4["markCompleted + 检查点落盘"]
```

- 每个 subtask 独立 LLM message buffer（隔离上下文）
- **预算前瞻**：每次派发前检查"已用 token + 下一文件预估"，超预算即停止派发剩余文件（有界超额 = 在飞 worker 数 ≤ 8）
- **失败隔离**：panic/error 逐文件计数，全部失败才整体报错；部分失败算 partial（覆盖率语义）
- **plan 阶段**：大 diff（≥50 行）先单次 LLM 调用产清单（无工具调用权，工具只以文本列出 "reference only — do not call"），输出变成 main 的 `{{plan_guidance}}`

### 4.2 main 循环与内存压缩

- 工具循环：LLM 调用 → 执行工具 → 追加消息，直到 `task_done` / 30 轮 / 3 连空轮 / 压缩不可恢复
- **三区压缩**（`MAX_TOKENS=58888`）：frozen（前 2 条不动）→ compress（老的轮次合成一条 `<previous_review_summary>`）→ active（最近 K 轮）
  - 60% 阈值：**异步**后台压缩，主循环不中断
  - 80% 阈值：**同步**压缩，先压缩再发下一请求
  - 压缩失败宁可超限也不截断

### 4.3 工具集设计（场景调优）

`internal/config/toolsconfig/tools.json`，6 个内建工具，**每个工具带 `plan_task` / `main_task` 双布尔标记**：

| 工具 | plan | main | 作用 |
|------|------|------|------|
| `task_done` | ✗ | ✓ | 终止任务（DONE/FAILED） |
| `code_comment` | ✗ | ✓ | 报告问题（existing_code 精确定位 + category/severity 枚举） |
| `file_read` | ✗ | ✓ | 读当前文件行范围（≤500 行） |
| `code_search` | ✓ | ✓ | 文本/正则搜索（git pathspec 过滤，前 100 条） |
| `file_read_diff` | ✓ | ✓ | 看其他变更文件的 diff |
| `file_find` | ✓ | ✓ | 按文件名关键字找文件 |

- plan 阶段只传 `plan_task:true` 的工具**描述**（文本，不可调用）；main 阶段才传真实 function calling
- 工具描述即"审查方法论"：code_comment 的描述内嵌滑动窗口匹配机制说明，file_read 的描述内嵌 hunk 头解读策略
- **MCP 扩展**：MCP 工具经 adapter 注册进 registry，保留名单冲突跳过，动态工具可加进两阶段

**mypi 对照**：mypi 的工具集是代码注册（src/tools/），OCR 把"工具清单 + 阶段标记 + 完整 schema"做成一个**可覆盖的 JSON 配置文件**——更易场景化。`plan_task`/`main_task` 双标记是值得抄的设计（mypi 若做 plan 注入可参照）。

---

## 5. session / manifest / resume（可审计性）

### 5.1 持久化格式

- **JSONL 事件流**：`~/.opencodereview/sessions/<repo编码>/<sessionId>.jsonl`，追加式
- 记录类型：`session_start` / `llm_request` / `llm_response` / `tool_call` / `review_item_done|reused|failed` / `llm_error` / `session_end`
- 每条带 `uuid` + `parentUuid` 串成链（非严格树，但父子关系可追踪）

### 5.2 RunManifest（不可变快照，内嵌在 session_end）

```go
type RunManifest struct {
    SchemaVersion string   // "ocr.run-manifest/v1"
    Operation     string   // "review"
    TerminalState TerminalState // complete / partial / failed / skipped
    Input         ManifestInput  // mode / SHA / source_artifact_sha256
    Execution     ManifestExecution // ocr_version / provider / model / concurrency
                               // rule_config_sha256 / runtime_config_sha256
    Coverage      Coverage   // selected / completed / reused / failed / waived（五不相交集合）
    RunFailure    *RunFailure
    ElapsedMS     int64
}
```

- **覆盖率五集合**：selected（计划审）→ completed / reused / failed / waived（跳过），终态由 coverage + run_failure 推导
- **失败分类**：provider / timeout / cancelled / configuration / input / budget / panic / unknown（run 级另有 input/configuration/timeout/cancelled/budget/internal/unknown）
- **指纹双轨**：`item_id`（内容无关，sha256(operation+mode+paths)，标识身份）vs `fingerprint`（**内容敏感**，sha256(mode+paths+**diff**)，标识内容）——resume 用 fingerprint，manifest 用 item_id

### 5.3 resume（重放 + 指纹跳过）

`LoadResumeState` 逐行重放旧 JSONL，只关心 `review_item_done/reused`（**只保留评论，丢弃全部对话历史**）→ 建 fingerprint → 完成项索引；`applyResume` 对新 diffs 逐个算指纹，命中则复用旧评论不派发。`review_item_failed` 会删除该指纹条目（失败不缓存）。

**mypi 对照**：

| 维度 | mypi | OCR |
|------|------|-----|
| 格式 | session JSONL（wire）+ memory engram | session JSONL 事件流 |
| 恢复 | wire → 状态重建 | JSONL 重放 → 指纹索引 |
| 审计 | 无 manifest | RunManifest（覆盖率/失败分类/配置哈希） |
| 幂等 | 无指纹概念 | fingerprint 内容敏感哈希（diff 变了就不复用） |

> **mypi 最值得抄的三样**：① fingerprint（内容敏感哈希）——做 resume/去重/审计的基石；② 覆盖率五集合 + FailureClass——check 运行后能回答"这次检查覆盖了哪些、跳过哪些、失败哪些"；③ rule_config_sha256——每次检查输出规则配置哈希，防止 agent 用旧配置跑新规则。

---

## 6. telemetry（对比 mypi trace 模块）

| 维度 | mypi trace | OCR telemetry |
|------|-----------|---------------|
| 实现 | 自研（内部 observe-only，span 落盘） | **标准 OTel SDK**（trace + metric） |
| span 结构 | 自研 span | 父子 span（trace id/span id），`TRACEPARENT` 环境变量可**接入外部 trace** |
| event | — | **event = 零时长 span**（实现技巧） |
| metric | — | 8 个 `ocr.*` 指标（counter + histogram） |
| exporter | 落盘 | console（默认）/ OTLP（gRPC 或 HTTP，`WithEndpointURL` 支持 Langfuse `/api/public/otel`） |
| 采样 | — | 无采样策略（全量导出） |
| 开关 | — | 默认关闭（`OCR_ENABLE_TELEMETRY`），纯 observe-only（错误仅 warning） |

**mypi 对照**：两边都是 observe-only。mypi trace 是自研轻量（符合当前形态），但若未来要接外部可观测性（Langfuse 等），**直接用 OTel 标准是现成路径**——OCR 的 `exporter.go` 已演示 OTLP HTTP + Langfuse 端点接入。event = 零时长 span 是个省事技巧（事件不用单独建模）。

---

## 7. 与 mypi check 体系的对比总结

### 7.1 同哲学、两种实现

两者都回答同一个问题：**如何让 vibe coding / agent 行为稳定？** 答案都是——确定性工程兜底。但约束的客体和手段不同：

```mermaid
flowchart LR
    subgraph 共同哲学["共同的哲学：纯语言/自觉驱动缺硬约束"]
        P1["确定性工程保证不能出错的步骤"]
    end

    subgraph mypi_check["mypi check（纯确定性）"]
        A1["客体：文档/结构/规范（项目自身）"]
        A2["规则 = 检查器代码（可执行）"]
        A3["闸门 = 退出码 + --strict"]
        A4["审计 = 诊断码新鲜度 / baseline"]
    end

    subgraph ocr["OpenCodeReview（确定性 × LLM 混合）"]
        B1["客体：代码 diff（审查变更）"]
        B2["规则 = Markdown 指令（注入 LLM）"]
        B3["闸门 = 退出码 + manifest 终态"]
        B4["审计 = rule_config_sha256 + 覆盖率"]
    end

    P1 --> mypi_check
    P1 --> ocr
```

### 7.2 维度对比表

| 维度 | mypi check | OpenCodeReview | 评价 |
|------|-----------|----------------|------|
| 约束客体 | 文档/结构/规范一致性（自检） | 代码 diff 审查（审他人/CI） | 互补，不同问题 |
| 规则载体 | 检查器代码（强制执行） | Markdown 指令文本（LLM 遵守） | mypi 更强；OCR 需修正模块兜底 |
| 规则分层 | default-config + 项目覆盖 + baseline | 四层优先级链 + merge_system_rule | OCR 的 merge 模式更灵活 |
| 匹配 | 配置 items 声明 | glob 首匹配（doublestar） | 等价 |
| 输出契约 | --json + 退出码 | --json/文本 + session comments | 等价（都是程序化可消费） |
| 审计 | 诊断码 CODE_REF_MISSING（防文档腐化） | rule_config_sha256（防配置漂移） | **可互相借鉴** |
| 覆盖率 | 无（只报违规） | 五集合（selected/completed/reused/failed/waived） | **OCR 领先，mypi 可抄** |
| 失败分类 | error/warning/info 三级 | FailureClass 8 类 + run 级 7 类 | mypi 三级对检查够用 |
| LLM 层 | 无（纯确定性） | 主循环 + plan + 两个修正模块 | 定位不同 |
| 记忆/恢复 | session wire + engram | JSONL 重放 + fingerprint | 各有千秋 |
| 可观测性 | trace（自研落盘） | 标准 OTel（可接 Langfuse） | 需接外部时学 OCR |

### 7.3 我的整体评价

- **mypi check 在"约束强度"上胜过 OCR 的规则层**：mypi 的规则是代码，违反必 error；OCR 的规则是提示词，遵守靠模型。这是 mypi "skill 靠自觉 / CLI 程序强制" 分层设计的胜利。
- **OCR 在"审查能力"上远超 mypi check**：mypi check 只能查结构/引用/术语（可机器化的），OCR 能审语义缺陷（NPE、SQL 注入、并发问题）——因为引入了 LLM 判断层。
- **两者不冲突，反而是同构的两层**：mypi 的"check 程序强制 + skill 自觉"与 OCR 的"确定性工程 + LLM 动态决策"是同一哲学在不同约束客体上的投影。mypi 若想审代码语义，不是放弃 check，而是**在 check 之上加一个 OCR 式的 LLM 审查层**（check 做确定性预筛：文件选择/规则匹配/位置修正，LLM 做语义判断）。

---

## 8. mypi 可借鉴点（分优先级）

### P0（低投入高价值，可直接做）

1. **fingerprint 内容敏感哈希** → 给 check 检查项输出"内容指纹"：同一检查项在同样输入下输出同样指纹，diff 变了指纹就变。用途：CI 去重、resume、审计"这次 check 到底查了什么"。
2. **rule_config_sha256（配置哈希审计）** → check 每次运行输出"配置版本哈希"（`checks` 配置 + terminology 的哈希）。防止 agent 用旧配置跑新规则；`--json` 输出加 `config_sha256` 字段。
3. **覆盖率五集合语义** → check `--json` 增加 `coverage`：`enabled / disabled / baseline-hit / passed / failed`，让 CI/agent 知道这次检查覆盖了哪些项、哪些因 baseline 降级。当前 check 只报违规不报"查了什么"，缺全局视图。

### P1（中等投入，选做）

4. **review-filter 的"证伪"原则写进 check 设计哲学** → mypi check README「图/文档的正确性分层」已有同精神（可机检才查），可显式引用 OCR 的 falsify-not-verify 原则作为理论依据——**检查器只报能证明错的，不报"无法验证"的**。
5. **delegate 委托模式** → check 已经是被 agent 消费的（agent 读退出码停下修）。OCR 的 delegate 更进一步：**确定性层只出"规格"（哪些文件/哪些规则），执行层交给主 agent 的 LLM**。mypi 的 check 可以输出"违规清单 + 修复指引"（hint 已有雏形），让主 agent 决定怎么修——这与 OCR delegate 同构。
6. **工具双阶段标记（plan_task/main_task）** → 若 mypi 做 plan 注入（subagent 编排），把工具集声明为 JSON 配置 + 阶段标记，可场景化裁剪。

### P2（远期参考）

7. **OTel 标准接入** → mypi trace 若要接外部可观测性（Langfuse），参考 OCR `exporter.go` 的 OTLP HTTP + Langfuse 端点。
8. **五门过滤器的顺序设计** → check 若扩展"文件级过滤"，参照 binary → user_exclude → user_include → unsupported_ext → default_path 的顺序（用户意志最高 + bypass 语义）。

## 9. 不能照搬的（边界）

| OCR 设计 | 为什么不搬 |
|---------|-----------|
| 一文件一 subtask 并发架构 | mypi 是单 agent React Loop，无 per-file 并行需求 |
| 内存三区压缩 | mypi 已有 compaction 模块（且语义不同：OCR 压缩单文件对话，mypi 压缩整会话） |
| LLM 审查主循环 | mypi check 的定位是确定性检查；加 LLM 语义层是独立产品决策，不应混进 check |
| OTel 全套 | mypi trace 自研已满足内部 observe-only；只有接外部时才需要标准协议 |
| 覆盖率五集合 + FailureClass 的完整实现 | 对检查场景过重；只需 P0 的三项语义（enabled/disabled/baseline/passed/failed） |

---

## 10. 结论

1. **哲学验证**：OCR 在阿里大规模生产验证了「确定性工程兜底」的信念——两年、数万开发者、百万级缺陷。mypi check 的「程序强制 vs 自觉」分层不是过度设计，是同类成熟系统（且是巨量生产验证）的共识。
2. **形态差异**：mypi check 把确定性用于"规范检查"（约束客体 = 项目自身文档/结构），OCR 把确定性用于"审查过程"（约束客体 = diff 审查流程）。前者是"守门员"，后者是"审查流水线"。
3. **借鉴重点**：fingerprint、rule_config_sha256、覆盖率语义三项审计机制是 check 的短板，可低成本补齐；falsify-not-verify 原则可作为 check 的设计哲学显式化。
4. **下一步（可选）**：把 P0 三项做进 check 的 `--json` 输出，并用 `npm run check` 闭环验证。

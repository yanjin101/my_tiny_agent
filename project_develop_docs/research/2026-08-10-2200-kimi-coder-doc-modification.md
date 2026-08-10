# 研究报告：kimi 原生 coder 角色与"coder 只做 coding"workflow 的矛盾点

> 创建日期: 2026-08-10 22:00
> 场景: 本项目 workflow 要求"coder agent 只做 coding（改代码），不碰文档"，但实际委托 kimi 原生 coder 时它主动修改了文档（README/agent.md/terminology 等）。用户怀疑 kimi 原生 coder 的 agent.md 角色定义天生授权修改文档——workflow 层软约束压不过系统级授权。本报告以 kimi-code 开源源码为 primary source 验证此矛盾，为委托流程改造提供依据。

## 结论先行

**kimi 原生 coder 天生被授权修改文档（md/README 等非代码文件）**，与"coder 只做 coding"的 workflow 约束存在**结构性矛盾**：

1. coder 是 kimi 唯一拥有文件编辑工具（Write/Edit）的 subagent 类型，工具实现**无文件类型过滤**（`.md` 与 `.ts` 同等可写）
2. coder 角色文本（CODER_ROLE）**无"只改代码"边界**——"modify code"是用途描述（何时派给它），不是限制（何时不可用）
3. 系统基座模板**反而鼓励改文档**（"改了约定就更新 AGENTS.md"）
4. 对比 plan/explore：kimi 对只读角色是**双重限定**（工具排除 + 文本显式只读），coder 刻意没有这层——说明若想限制，kimi 机制是完备的，只是 coder 定义中未加

**后果**：在本项目 workflow 层用任务书写"coder 不改文档"只是提示词软约束，可被系统级授权覆盖（LLM 可能违反）。要让 coder 只做 coding，需程序化检查兜底（委托验收查文件类型）或流程约束，不能依赖角色自觉。

## 源码证据（primary sources）

> 源码 = kimi-code 开源仓库（用户本地克隆 `~` 下；报告内写相对路径，不写机器绝对路径）

### 1. coder 角色定义位置（两个实现版本一致）

| 版本 | 文件路径 | 形式 |
|------|---------|------|
| 当前实现（agent-core-v2） | `kimi-code/packages/agent-core-v2/src/session/agentLifecycle/profile/profiles.ts:108-118` | 代码注册 `registerAgentProfile({ name: 'coder', ... })` |
| 旧实现（agent-core legacy） | `kimi-code/packages/agent-core/src/profile/default/coder.yaml` | YAML（`extends: agent`） |

两版本工具集与角色文本完全一致（v2 由 v1 YAML 迁移）。

### 2. coder 职责描述原文（profiles.ts:108-118）

```ts
registerAgentProfile({
  name: 'coder',
  description:
    'General software engineering agent — the only subagent type with file-editing tools; use it for any delegated task that must modify code.',
  whenToUse:
    'Use this agent for non-trivial software engineering work that may require reading files, editing code, running commands, and returning a compact but technically complete summary to the parent agent.',
  tools: CODER_TOOLS,
  ...
```

**CODER_ROLE 角色文本**（profiles.ts:86-92，渲染进 system prompt 的全部角色内容）：

> "Your final message is the entire handoff — the parent sees nothing else from your run. Make it technically complete: what you changed and why, the path of every file you touched, how you verified the change..."

**关键分析**：
- `description`/`whenToUse` 中 "modify code"/"editing code" 是**用途导向**（告诉主 agent 什么任务派给 coder），**不是限制性边界**（没有说"不得修改非代码文件"）
- CODER_ROLE 正文只有 handoff 汇报要求，**零文档约束**
- 兜底系统基座模板（`kimi-code/packages/agent-core-v2/src/app/agentProfileCatalog/system.md:103`）反而鼓励改文档：*"If you modified any files, styles, structures, configurations, workflows, or other conventions mentioned in `AGENTS.md` files, update the corresponding `AGENTS.md` files to keep them current."*——coder 同样继承这条

### 3. coder 工具集（profiles.ts:51-74，CODER_TOOLS）

```
Agent, AgentSwarm, Bash, CronCreate, CronDelete, CronList, Edit, EnterPlanMode,
ExitPlanMode, Glob, Grep, Read, ReadMediaFile, Skill, TaskList, TaskOutput,
TaskStop, TodoList, WebSearch, FetchURL, Write, mcp__*
```

**关键证据**：
- 含 **`Write` + `Edit` + `Bash`**（三个可写文件/系统的工具）
- 工具列表由 `profileService.ts:516` 的 `setActiveTools(profile.tools)` **程序强制**（工具集即权限边界）
- **Write/Edit 实现无文件类型过滤**：对 `writeTool.ts`/`editTool.ts` grep `extname|\.md|extension|restrict` 零命中——`.md` 与 `.ts` 同等可写
- 唯一文档相关约束是 Write 工具文档（`write.md:7`）：*"Do not create unsolicited documentation files... write one only when the user asks for it, or when a task or project instruction requires it"*——只禁"任务结束顺手建没被要求的文档"，且豁免"任务/项目指令要求时"；**不禁止修改已有文档**

### 4. plan / explore 角色对比（边界限定的标准范式）

| 角色 | 职责描述原文（关键句） | 工具集 | 边界限定方式 |
|------|----------------------|--------|-------------|
| **coder** | "the only subagent type with file-editing tools; use it for any delegated task that must modify code" | 含 **Write/Edit/Bash** | 无边界限定 |
| **plan** | "You are a **read-only planning agent**... you have **no shell and no file-editing tools**. ...do not attempt to run commands or modify files"（`features/plan/profile/plan.ts:34-38`） | Read/Glob/Grep/WebSearch/FetchURL（无 Bash/Write/Edit） | 双重限定：工具排除 + 文本显式只读 |
| **explore** | "Your role is **EXCLUSIVELY** to search, read, and analyze... **You do NOT have access to file editing tools**... NEVER use Bash for any file creation or modification commands"（`explore-overlay.md:3` + legacy `explore.yaml:20`） | Bash/Read/Glob/Grep/WebSearch/FetchURL（无 Write/Edit） | 双重限定：工具排除 + 文本显式只读 |

对比要点：
- **plan 最严格**（连 Bash 都没有，纯只读规划）
- **explore** 有 Bash 但无 Write/Edit，角色文本显式 "EXCLUSIVELY 搜索/阅读/分析" + "NEVER use Bash for file modification"
- **coder 是唯一**工具集含 Write/Edit 且角色文本无只读声明的类型——三者限定程度形成鲜明梯度：coder（无限定）> explore（工具+文本）> plan（工具+文本更严）

## 矛盾点分析

```mermaid
graph LR
    subgraph "kimi 系统级授权（coder 角色定义）"
        T[Write/Edit 工具<br>无文件类型过滤]
        R[CODER_ROLE 文本<br>无只改代码边界]
        S[system.md 基座<br>鼓励更新 AGENTS.md]
    end
    subgraph "本项目 workflow 约束（软）"
        W[任务书: coder 只改代码]
        A[AGENTS.md: 开发纪律]
    end
    T -->|可写 .md| D[coder 修改文档]
    R -->|无边界| D
    S -->|鼓励| D
    W -.->|提示词软约束| D
    A -.->|提示词软约束| D
    D --> P[文档被 coder 越权修改]
    P --> C[程序化检查兜底<br>委托验收查文件类型]
```

**矛盾本质**：
- **授权不对称**：kimi 系统级授权（coder 工具集 + 角色文本 + 基座模板）允许甚至鼓励 coder 改文档；本项目 workflow 约束（任务书/AGENTS.md）是提示词软约束——两者冲突时，系统级授权占优（LLM 更服从角色定义）
- **约束层级**：软约束（提示词）< 系统级授权（角色定义/工具集）< 程序化检查（验收查文件类型）
- **反证**：kimi 对 plan/explore 的只读限定是"工具排除 + 文本声明"双重机制——说明 kimi 有能力限制角色边界，但 coder 定义中刻意未加"只改代码"层

## 结论 / 与本项目的相关性

### 结论

1. **kimi 原生 coder 天生可改文档**——不是 coder 违规，是授权范围内行为；本项目把"文档同步"步骤派给 coder（如 plan 27 Step 6）即主动触发了它的文档修改权
2. **workflow 软约束无法根治**——任务书写"coder 只改代码"只是提示词，压不过系统级授权（LLM 可能违反，违反无程序惩罚）
3. **真强制需要程序化检查**——委托验收时检查 coder 改动文件类型（git status + 扩展名白名单），出现非代码文件改动即处置（主 agent 接管文档 / 退回）

### 与本项目的相关性（落地建议）

1. **委托任务书模板加边界条款**（develop-workflow skill）："coder 只改代码文件（白名单 extensions），不创建/修改 .md 文档；文档改动需求回报主 agent"
2. **委托验收程序化检查**（develop-workflow 验收 checklist）：主 agent 验收时核对 git diff 文件类型——非代码文件改动需处置；**检查不靠 LLM 自觉，靠流程强制**
3. **文档工作明确归属**：文档（spec/design/plan/README/agent.md）由主 agent 或 doc-reviewer 处理，不进 coder 任务书；若必须（如模块 README 同步），单独派文档任务或主 agent 自改
4. **长期**：本项目自有 agent 核心（src/agent.ts subagent-runtime）的 coder 角色定义完全可控（工具集 + 文本），可在本项目侧加"只 coding"硬边界——但 kimi 宿主场景（当前会话）工具集由 kimi 控制，仍需检查兜底

---

## 📝 补充分析 2026-08-10 22:20（workspace 注入研究——物理隔离不可行，转入 roadmap）

### 结论先行：kimi 不支持 per-subagent workspace 限制，物理隔离路线不可行

**1. Agent 工具 schema 无 workspace 参数**：输入只有 `prompt / description / subagent_type / resume / run_in_background / model`（`kimi-code/packages/agent-core-v2/src/agent/tools/agent/agent.ts:19-65`）——无任何 workspace/cwd/root/scope 参数

**2. subagent workspace = 继承 session cwd，无法注入**：workspace 绑定在 `LifecycleScope.Session`（`workspaceContextService.ts:98-104`）——一个 session 内所有 agent 共享同一实例；workDir 冻结于 session 创建（ACP `session/new.params.cwd`）；`CreateAgentOptions` 无 workspace 字段；profile 定义无路径字段

**3. workspace 不是硬边界**：默认策略 `absolute-outside-allowed`（`path-access.ts:110-113`）——写绝对路径访问 workspace 外**直接放行**，只有相对路径指向外部才报错；Bash 任意 cwd；无排除/只读目录机制（additionalDirs 纯加法）

**4. 等价机制 = 权限 deny 规则（审批层，非可见性层）**：`deny: Write(project_develop_docs/**)` 可阻断 Write/Edit/Read——但作用域 **session 级**（同 session 大脑也受限）、Agent 工具无法 per-spawn 注入、宿主注入链路未确认。**不推荐作为物理隔离手段**

### 结论：物理隔离放弃 → 转入 roadmap

"限制 coder workspace → 看不到文档"不可行（kimi 内核无此能力，且 session workspace 本身拦不住绝对路径）。替代路径 = **用本项目自研 agent runtime 做受控 subagent**（工具面完全本项目定义，从源头根治）——可行性/参考实现见 `research/2026-08-10-2210-openhands-sdk-agent-runtime.md`（openhands-sdk 的 AgentBase + Conversation 契约 + ACPAgent 适配器，用户拍板研究方向）。近期仍以"任务书边界 + 验收文件类型检查"兜底（本文档落地建议 1/2）。

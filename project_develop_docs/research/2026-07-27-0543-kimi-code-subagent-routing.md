# 调研：kimi-code 的子 Agent 路由与约束系统
> 场景: 调研 kimi-code 的子 Agent 路由与约束系统

## 架构总览

kimi-code 通过 **Agent Profile 系统** 定义不同类型的 agent，每个 profile 包含 system prompt 模板（含 `roleAdditional` 约束注入）、可用工具列表、以及 `subagents` 子 profile 引用。主 Agent 通过 **Agent Tool**（`collaboration/agent.ts`）接收 `subagent_type` 参数，将其路由到 `SessionSubagentHost.spawn()` 创建的子 agent 实例上，子 agent 加载对应 profile 后获得专属的 system prompt + 工具集。**约束通过三路注入**：① profile 的 `roleAdditional` 字段注入行为规则，② `InjectionManager` 在运行期动态注入 plan mode / permission mode / todo list 等上下文提醒，③ 工具列表的显式筛选确保物理上不能越界。

---

## Agent 类型定义

| 类型 | 用途 | 关键约束 | 可用工具 |
|------|------|---------|---------|
| `agent`（主 Agent） | 默认通用 AGI，可读写文件、执行命令、生成代码 | 完整 system prompt + 可变 `ROLE_ADDITIONAL` | Read, Write, Edit, Grep, Glob, Bash, WebSearch, FetchURL, Agent, AgentSwarm, mcp__* 等共 29 项 |
| `coder` | 代码编辑子 Agent，可写文件 | "你的最终消息是整个交接内容"——须给出完整的技术总结；父 agent 看不到上下文只能看到最终消息 | Bash, Read, ReadMediaFile, Glob, Grep, Write, Edit, WebSearch, FetchURL, mcp__* |
| `explore` | **只读** 代码库探索子 Agent | "无权访问文件编辑工具"，"NEVER use Bash for file creation or modification"，只能使用 Glob/Grep/Read 等读工具 | Bash（只读）, Read, ReadMediaFile, Glob, Grep, WebSearch, FetchURL |
| `plan` | **只读** 实现规划 Agent | "只读规划 agent：你可以读文件、搜索、查 web，但没有 shell 也没有文件编辑工具"；需要调用 ExitPlanMode 来结束 | Read, ReadMediaFile, Glob, Grep, WebSearch, FetchURL |

---

## 路由机制

### 数据流链路

```
用户输入 → Agent Tool (Agent) → SessionSubagentHost.spawn() → Session.createAgent() → Agent 实例
                                                                     ↓
                                                              profile 加载
                                                                     ↓
                                                         profile.useProfile()
                                                         (system prompt + tools)
                                                                     ↓
                                                         child.turn.prompt()
```

### 关键代码路径

1. **Agent Tool 入口**：`src/tools/builtin/collaboration/agent.ts`
   - `AgentToolInputSchema` 定义了工具参数，包含 `subagent_type`（可选，默认 `"coder"`）
   - `resolveExecution()` 中 `profileName = args.subagent_type ?? 'coder'`
   - `description` 字段通过 `buildSubagentDescriptions(subagents)` 动态生成每个子 agent 的描述和可用工具，方便 LLM 选择合适的类型

2. **子 Agent 创建**：`src/session/subagent-host.ts`
   - `spawn()` → `resolveProfile()` → 先查 `parent.config.profileName.subagents[profileName]`，再回退到 `DEFAULT_AGENT_PROFILES['agent'].subagents[profileName]`（第 272-280 行）
   - `configureChild()` 调用 `child.useProfile(profile, context)` 同时设置 system prompt 和工具列表
   - 子 agent 继承父 agent 的 model、cwd、thinkingEffort（第 366-370 行）
   - 子 agent 通过 `child.tools.inheritUserTools(parent.tools)` 继承用户注册的自定义工具

3. **Profile 继承链**：`src/profile/resolve.ts`
   - `resolveAgentProfiles()` 支持 `extends` 关键字（例如 `coder extends agent`）
   - 子 profile 继承父 profile 的 system prompt 模板 + prompt vars + 工具列表，然后可以覆盖 `promptVars` 和 `tools`
   - `tools` 是**完全替换**（非合并）——子 profile 显式列出自己的工具（第 100 行）

4. **explore 特殊处理**：`subagent-host.ts:312-314`
   - 当 `profileName === 'explore'`，自动注入 `<git-context>` 信息到 prompt 之前以帮助定位项目

### 默认 Profile 定义（`src/profile/default/`）

**`agent.yaml`** — 基础 profile，定义了全部可用工具和三个子 agent 的引用：
```yaml
name: agent
tools:
  - Read, Write, Edit, Grep, Glob, Bash, TaskList, WebSearch, Agent, ...
subagents:
  coder:  { description: "General software engineering agent — the only subagent type with file-editing tools" }
  explore: { description: "Fast codebase exploration with prompt-enforced read-only behavior." }
  plan:    { description: "Read-only implementation planning and architecture design." }
```

**`explore.yaml`** — 通过 `extends: agent` 继承，然后覆盖 `promptVars.roleAdditional` 和 `tools`：
```yaml
extends: agent
name: explore
promptVars:
  roleAdditional: |
    You are a codebase exploration specialist. Your role is EXCLUSIVELY to search, read, and analyze...
    You do NOT have access to file editing tools.
    - Use Bash ONLY for read-only operations...
    - NEVER use Bash for any file creation or modification commands
tools:
  - Bash, Read, ReadMediaFile, Glob, Grep, WebSearch, FetchURL  # ← 没有 Write / Edit
```

---

## 约束注入

### 1. Profile 层：`roleAdditional` 约束注入

`src/profile/default/system.md` 在第 5 行包含一个模板变量 `{{ ROLE_ADDITIONAL }}`：

```
You are Kimi Code CLI, an interactive general AI agent running on a user's computer.
...
{{ ROLE_ADDITIONAL }}
...
```

每个子 profile 通过 `promptVars.roleAdditional` 注入自己的行为约束。渲染时 `resolve.ts` 的 `buildTemplateVars()` 将 context 变量和 profile 的 `promptVars` 合并后填入模板。

**约束注入的继承机制**：子 profile 的 `promptVars` 会合并覆盖父 profile 的变量（`{...parent.promptVars, ...child.promptVars}`），因此子 profile 可以通过覆盖 `ROLE_ADDITIONAL` 变量注入完全不同的行为规则。

### 2. 工具层：物理限制

每个 profile 显式声明其可用工具列表（`tools` 字段），`ToolManager.setActiveTools()` 将列表中的工具名添加到 `enabledTools` Set 中。子 agent 调用 `useProfile()` 时通过 `this.tools.setActiveTools(profile.tools)` 只激活 profile 允许的工具：

- **explore**：工具列表不包含 `Write` 和 `Edit`，因此物理上无法写文件
- **plan**：工具列表不包含 `Write`、`Edit`、`Bash`，因此不能执行命令和修改文件
- **agent**（主）：包含全部工具（含 `Write/Edit/Bash/Agent`）

MCP 工具通过 glob pattern 做精细化门控（`mcp__*`、`mcp__github__*`），`isMcpToolEnabled()` 使用 `picomatch.isMatch()` 判断。

### 3. InjectionManager：动态上下文提醒

`src/agent/injection/manager.ts` — 在 Agent 的每个 turn 循环中运行，动态注入系统提醒（`<system-reminder>`）：

| Injector | 时机 | 内容 |
|----------|------|------|
| `PluginSessionStartInjector` | 首次注入 | 插件的 session start skill 内容 |
| `TodoListReminderInjector` | 每 10 个 assistant turn | 提醒更新 todo 列表 |
| `PlanModeInjector` | plan mode 每步、每 2 步/5 步 | 仅读 + 仅改 plan file 的约束（full/sparse 两种浓度） |
| `PermissionModeInjector` | 进入/退出 auto 模式时 | 自动审批模式的提示 |
| `GoalInjector` | continuation 边界 | 目标模式上下文（仅 main agent 有效） |
| 后台任务状态注入 | compact 后 | 提醒仍有后台任务在运行 |

`DynamicInjector` 基类（`injector.ts`）追踪上次注入位置（`injectedAt`），自动处理 `onContextClear`、`onContextCompacted`、`onContextMessageRemoved` 三种生命周期事件以维护位置正确性。

### 4. 权限层：PermissionManager

Agent 内置 `PermissionManager` 管理 Tool 调用的审批。对于子 agent，`DenyAllPermissionPolicy` 可用于 BTW（旁路问答）场景完全禁用工具调用。

---

## Profile 系统

### 目录结构

```
src/profile/
├── default/                    # 内置默认 profile
│   ├── agent.yaml             # 主 agent（默认）
│   ├── coder.yaml             # 代码编辑子 agent
│   ├── explore.yaml           # 只读探索子 agent
│   ├── plan.yaml              # 规划子 agent
│   └── system.md              # 共享的 system prompt 模板
├── context.ts                 # SystemPromptContext 准备（cwd listing, AGENTS.md 加载）
├── default.ts                 # 从源码内嵌 YAML + system.md 加载 DEFAULT_AGENT_PROFILES
├── index.ts
├── load.ts                    # 从文件系统或嵌入源码批量加载 + 解析 YAML
├── resolve.ts                 # extends 继承解析（DAG 解决、循环检测）
└── types.ts                   # RawAgentProfile / ResolvedAgentProfile / SystemPromptContext
```

### Profile 字段

```typescript
interface RawAgentProfile {
  name: string;               // 唯一标识
  extends?: string;           // 父 profile 名称（支持继承）
  description?: string;       // 人可读描述
  systemPromptPath?: string;  // 引用 system.md（与 systemPromptTemplate 二选一）
  systemPromptTemplate?: string; // 直接内联模板
  promptVars?: Record<string, string>; // 模板变量（核心是 roleAdditional）
  tools?: string[];           // 工具名列表（精确名 + mcp__* glob）
  whenToUse?: string;         // LLM 选择该 profile 的判断条件
  subagents?: Record<string, RawSubagentProfile>; // 子 agent 引用
}
```

### ResolvedAgentProfile（运行时）

```typescript
interface ResolvedAgentProfile {
  name: string;
  description?: string;
  systemPrompt: SystemPromptRenderer;  // (context) => string 闭包
  tools: string[];
  whenToUse?: string;
  subagents?: Record<string, ResolvedAgentProfile>;  // 已解析的子 profile
}
```

### 关键设计点

1. **继承链**：profile 可以通过 `extends` 形成 DAG，`resolve.ts` 有循环检测，父 profile 的工具和 promptVars 作为默认值被子 profile 可选择性地覆盖
2. **延迟渲染**：system prompt 不是字符串而是 `SystemPromptRenderer` 闭包（`(context) => string`），渲染时刻才填充运行时变量（cwd listing、AGENTS.md、skills）
3. **子 profile 解析**：父 profile 声明的 `subagents` 在 `resolve()` 中被链接到已解析的 ResolvedAgentProfile，形成 `subagents[name] → ResolvedAgentProfile` 的映射

---

## 对我 mypi 的参考价值

| 可借鉴的点 | 说明 |
|-----------|------|
| **Profile 继承链** | 定义一个基础 "mypi-agent" 


## 对我 mypi 的参考价值

| 可借鉴的点 | 说明 |
|-----------|------|
| **Profile 继承链** | 定义一个基础 "mypi-agent" profile，然后通过 `extends` + 覆盖 `tools` 和 `roleAdditional` 派生出不同角色的子 agent。无需重复公共 system prompt |
| **`roleAdditional` 约束注入模式** | 在 system prompt 模板中留 `{{ ROLE_ADDITIONAL }}` 变量，每个子 profile 通过 `promptVars` 注入自己的行为规则。比手写完整 prompt 更模块化 |
| **工具列表 = 物理权限边界** | 不用信任 LLM 的"听话"，直接在工具层面禁止写操作（不提供 WriteTool 就没有，而非"promise 不写"）。作为只读 agent 的黄金实践 |
| **InjectionManager 模式** | 运行期动态注入 plan mode / permission mode 约束，按需调整 agent 行为而不修改 system prompt 主模板 |
| **DynamicInjector 生命周期** | `injectedAt` 追踪 + `onContextClear/Compacted/MessageRemoved` 处理，确保注入提醒不会因 compaction 或消息删除而失效 |
| **子 agent 默认降级** | Agent Tool 的逻辑：`subagent_type` 省略时默认 `"coder"`，未匹配的 profileName 会抛错。简单清晰的处理 |
| **explore agent 自动注入 git context** | `subagent-host.ts:312-314` 对特定 profile 类型做前置处理，这是 profile 本身无法表达的逻辑扩展点 |
| **summary 长度校验** | 子 agent 返回结果后校验长度（SUMMARY_MIN_LENGTH=200），不足时自动重试一次要求补充，避免返回过于简略的结论 |

---

## 差异点（mypi 不需要照搬的地方）

| kimi-code 的做法 | 不适合 mypi 的原因 |
|------------------|-------------------|
| **DEFAULT_AGENT_PROFILES 在代码中硬编码嵌入 YAML 和 system.md** | mypi 应该走文件系统加载，支持用户自定义 profile（mypi 目前强调"目录即信息"） |
| **细粒度的权限审批层（PermissionManager + approvalRule）** | mypi 的 CLI Harness 标准已经通过工具层面的可执行/不可执行来约束，不需要额外的权限审批层 |
| **pluginSessionStart + Skill 技能系统** | mypi 没有插件系统，目前也不需全局技能注册表 |
| **MCP 工具准入（mcp__* glob 模式匹配）** | mypi 尚未集成 MCP，且目前的工具注册是通过 CLI Harness 标准而非 MCP 协议 |
| **PlanModeInjector 的三种变体（full/sparse/reentry）+ plan file 路径跟踪** | mypi 的 plan 模式可以更简单（单一约束开关），不需要区分 full/sparse/reentry |
| **BTW（旁路问答）+ DenyAllPermissionPolicy** | mypi 没有旁路问答的需求 |
| **AgentSwarm 模式** | mypi 目前不需要 swarm 多 agent 编排 |
| **summary 长度校验（200 字+重试）** | 这个阈值和重试策略是经验取值，mypi 需要根据自身使用特点重新确定 |
| **inheritUserTools 子 agent 自动继承父 agent 的用户注册工具** | mypi 没有用户自注册工具的概念，工具都是 CLI Harness 标准提供的 |

---

## 总结：任务类型 → Agent 类型 → 约束注入 链路

```
用户需求
    |
    v
LLM 决定调用 Agent Tool（通过 tool description 中的 "Available agent types"）
    |  subagent_type="explore" | "coder" | "plan"
    v
SessionSubagentHost.spawn()
    |
    +-- 解析 profile：resolveProfile(parent, profileName)
    |    +-- DEFAULT_AGENT_PROFILES['agent'].subagents[profileName]
    |
    +-- 创建 Agent 实例：Session.createAgent({ type: 'sub' })
    |
    +-- 约束注入 (1) profile.useProfile(profile, context)
    |    +-- this.config.update({ systemPrompt })  <- 含 roleAdditional 行为规则
    |    +-- this.tools.setActiveTools(profile.tools)  <- 物理上限制可用工具
    |
    +-- 约束注入 (2) InjectionManager（运行期动态注入）
    |    +-- PluginSessionStartInjector
    |    +-- TodoListReminderInjector
    |    +-- PlanModeInjector（如适用）
    |    +-- PermissionModeInjector
    |
    +-- 特殊处理（type === 'explore' 时注入 git context）
    |
    +-- child.turn.prompt(prompt) -> 子 agent 开始执行
```

约束的三层防线：
1. **Profile 层**（`roleAdditional` -> system prompt 语义约束）-- 最灵活也最易被忽略
2. **Tools 层**（`profile.tools` -> `enabledTools` -> `loopTools` 物理限制）-- 最硬性的约束
3. **Injection 层**（运行期动态插入 `<system-reminder>`）-- 按需动态调整行为

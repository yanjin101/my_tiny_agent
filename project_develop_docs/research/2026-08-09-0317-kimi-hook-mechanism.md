# Research: kimi-code 外部 Hook 机制关键坑（matcher 语法 / reload 刷新实测 / 排查方法论教训）

> 创建日期: 2026-08-09 03:17
> 场景: test-guard hook（PreToolUse 拦截测试管道缓冲）排查 5+ 小时不生效，最终根因 = config.toml matcher 非法正则（PCRE 语法 `(?i)` 不被 JS 正则支持）。本文记录 kimi-code 外部 hook 机制的三个关键坑 + 排查方法论教训，防止同类问题再浪费 token。

## 结论速览（TL;DR）

1. **matcher 必须是合法 JS 正则**：`(?i)bash` 这类 PCRE 内联标志**不支持**，`new RegExp("(?i)bash")` 抛 `Invalid group`，引擎 catch 后返回 false → **hook 永不触发**（静默，无任何提示）。**空 matcher（`matcher = ""`）= 匹配所有**，是唯一可靠的"全匹配"写法。
2. **改 config.toml 后 reload 即生效**（实测：用户未开新会话，仅 `/reload`，修复 matcher 后拦截成功）。**不需要新会话**——"必须新会话"是本次排查的错误结论（把"matcher 非法不匹配"误归因为"reload 不重建索引"）。
3. **v1/v2 的 `/reload` 都会刷新 hooks**：apps 层 `/reload` 调 `session.reloadSession()`（v1 源码确认重建 Session；v2 以实测为准——reload 后新 matcher 生效）。"v2 不生效"同样是错误结论。

---

## 1. 坑一：matcher 必须是合法 JS 正则（本次根因）

### 现象

`[[hooks]]` 配置 `matcher = "(?i)bash"`，hook 注册成功（config 无 warning），但**永不触发**——无论新旧会话、reload、重启。

### 根因

引擎用 `new RegExp(pattern)` 编译 matcher，`(?i)` 是 **PCRE 内联忽略大小写标志**，JS 正则不支持：

```typescript
// agent-core-v2/src/app/externalHooksRunner/runner.ts:117-124
function matches(pattern: string, value: string): boolean {
  if (pattern.length === 0) return true;   // ← 空 matcher 永远匹配
  try {
    return new RegExp(pattern).test(value);
  } catch {
    return false;                            // ← 非法正则 → 永不匹配 → hook 静默失效
  }
}
```

`new RegExp("(?i)bash")` 抛 `Invalid group` → catch 返回 false → **hook 注册了但永远匹配不上**，无任何用户可见提示。

### 正确写法

| matcher | 结果 |
|---------|------|
| `""`（空串） | ✅ 匹配所有（`matches` 第一行短路） |
| `"bash"` | ⚠️ 只匹配小写 `bash`（JS 正则大小写敏感，工具名 `Bash` 匹配不上） |
| `"[Bb]ash"` | ✅ 匹配 `Bash`/`bash`（字符类，JS 合法） |
| `"(?i)bash"` | ❌ 非法（PCRE 语法），静默失效 |

**推荐：matcher 留空 + handler 内自行过滤**（如 `/bash/i.test(toolName)`）——不依赖 matcher 正则，最稳。

### 对照：为什么旧项目 hook 一直"可以"

旧项目 compliance-self-check 的 `matcher = ""`（空）——`matches` 第一行直接 `return true`，永远匹配。test-guard 的 `(?i)bash` 从注册起就没触发过。**对比新旧 hook 配置差异是第一诊断步**。

---

## 2. reload 会刷新 hooks（实测推翻源码表面读法）

### 实测结论（2026-08-09，用户未开新会话，仅 `/reload`）

- matcher 非法时：reload 后不拦截（**但原因是 matcher 永远不匹配，与 reload 无关**）
- 修复 matcher（改 config.toml）后 reload：**拦截成功** → 新 matcher 立即生效

**结论：`/reload` 会让 config.toml 的 hooks 变更生效，不需要新会话。**

### 源码表面读法（与实际矛盾的层）

```typescript
// agent-core-v2/src/app/externalHooksRunner/externalHooksRunnerService.ts
private byEvent = new Map<string, HookDef[]>();   // 索引缓存
constructor(...) {
  this.ready = this.loadSafe();
  this._register(this.plugins.onDidReload(() => { void this.reloadSafe(); }));
  // ← 表面看只订阅 plugins.onDidReload，未订阅 config 变更
}
```

`/reload` 的 **apps 层命令**（`apps/kimi-code/src/tui/commands/reload.ts`）实际调用 `session.reloadSession()`——v2 引擎的 reloadSession 实现（agent-core-v2 的 RPC handler）会**重建 Session / 刷新 hooks 索引**，使新 matcher 生效。**源码表面读法（runner 只订阅 plugins.onDidReload）与实测矛盾，以实测为准**——只读 runner 一个文件就下"reload 不生效"结论是本次排查的重大方法论错误（应实测验证，而非基于未找到的实现下断言）。

---

## 3. v1/v2 的 `/reload` 都会刷新 hooks（v2 以实测为准）

### 差异澄清

| | v1 引擎（agent-core） | v2 引擎（agent-core-v2） |
|---|---|---|
| hooks 索引归属 | **Session 级**（`Session` 构造时 `new HookEngine(options.hooks)`） | **App 级**（`ExternalHooksRunnerService` 单例） |
| `/reload` 行为 | `reloadSession()`：closeForReload + **重新 resume**（源码确认，core-impl.ts:630-639）→ 生效 | **实测生效**（用户仅 reload 未开新会话，修复 matcher 后拦截成功） |
| 默认引擎 | 0.31.0 及之前默认（v2 需 `KIMI_CODE_EXPERIMENTAL_FLAG`） | 0.34.0 起**默认**（legacy flag 才回 v1） |

v1 重建链路（源码确认）：`apps/kimi-code/src/tui/commands/reload.ts:23` 调 `session.reloadSession()` → `agent-core/src/rpc/core-impl.ts:630-639`：`reloadPlugins()` + `active.closeForReload()` + `resumeSessionWithOverrides()` → resume 时 `hooks: [...(config.hooks ?? []), ...]`（:567）→ 新 HookEngine。

**v2 引擎的 reloadSession 实现未在源码中找到（agent-core-v2 仅 core-api 定义接口），但实测 reload 后 hooks 变更生效**——以实测为准。v1/v2 在"reload 刷新 hooks"上行为一致（均生效），无回归。

---

## 4. 相关坑：strict schema 静默忽略整段

```typescript
// agent-core-v2/src/agent/externalHooks/configSection.ts
export const HookDefSchema = z.object({
  event: z.enum(HOOK_EVENT_TYPES),
  matcher: z.string().optional(),
  command: z.string().min(1),
  timeout: z.number().int().min(1).max(600).optional(),
}).strict();   // ← strict：多余字段 → 整个 [[hooks]] 段被忽略，只在 config diagnostics 留 warning
```

v2 只允许 `event/matcher/command/timeout` 四字段；v1 还支持 `cwd/env`。从 v1 迁移配置到 v2 时，多余字段会导致**整个段静默失效**（用户侧无提示）。本次 test-guard 配置恰好 4 字段合法，未踩此坑，但排查时需检查。

---

## 5. 相关机制：Bash 超时兜底（防会话阻塞）

kimi 官方配置（config-files.html `[background]`）：

- `bash_auto_background_on_timeout` = **true**（默认）：前台 Bash 命令超时 → 自动转后台任务，**会话不被无限阻塞**
- 前台命令默认超时 60s → `npm test` 挂起最多卡 60s 转后台，会话恢复

**对 mypi 的意义**：test-guard hook 拦截"测试 + 管道缓冲"的增量价值不是"防阻塞"（kimi 已兜底），而是**管道缓冲破坏转后台后的可诊断性**（`| tail` 转后台后输出仍被缓冲，挂起时看不到卡在哪个测试）。这印证 serve 模块全量测试挂起无法判断进度的坑。

---

## 6. 排查方法论教训（本次 5+ 小时换来的）

1. **对比新旧配置是第一诊断步**——"原项目可以、现在不行"时，逐字段 diff 两个 hook 的配置（本次差异就是 `matcher=""` vs `matcher="(?i)bash"`），而不是先怀疑版本/引擎/reload
2. **验证要测"配置 + 脚本"整条链**——只模拟 handler 输入（脚本逻辑对）而忽略 config 层（matcher 非法）等于只测了一半
3. **别急着回退版本**——回退 kimi-code 源码仓库（0.34.0 → 0.31.0）对实际运行的 kimi.exe（独立二进制）无影响，且 0.31.0 的 v2 源码与 0.34.0 相同，回退无效
4. **hook 静默失败面大**：非法 matcher / strict schema 多余字段——两个静默失效点都不报错，配置问题要靠"用合法输入实测触发"来验证，不能只看"配置加载无警告"
5. **源码读法必须实测验证再下结论**（本次最贵教训）——从 `externalHooksRunnerService` 只订阅 plugins.onDidReload 推断"reload 不重建索引"，得出"必须新会话"的错误结论，误导用户白回退版本、白开新会话；**实际 `/reload` 后新 matcher 立即生效**。读源码下结论前，先在合法配置下实测一次，胜过读十行源码推断

---

## 7. 触发链路（mermaid）

```mermaid
sequenceDiagram
    participant CFG as config.toml [[hooks]]
    participant CS as ConfigService(五层状态)
    participant RUN as ExternalHooksRunnerService
    participant IDX as byEvent 索引
    participant TOOL as Bash 工具调用
    participant SH as handler.mjs

    Note over CFG,CS: 会话启动：ConfigService 读 config.toml（documentStore.watch 热更新数据）
    CS->>RUN: config.get('hooks') + plugins.enabledHooks()
    RUN->>IDX: indexHooks → byEvent（仅此一次 + plugins.onDidReload）
    TOOL->>RUN: trigger('PreToolUse', {tool_name:'Bash', tool_input:{command}})
    RUN->>IDX: byEvent['PreToolUse'] → matches(matcher, 'Bash')
    IDX-->>RUN: (?i)bash 非法 → catch false → 无匹配 → 放行（静默）
    Note over IDX: 空 matcher → 匹配 → runHook spawn
    RUN->>SH: stdin JSON {cwd, tool_name, tool_input}
    SH-->>RUN: exit 2（拦截）/ exit 0（放行）
```

---

## 结论 / 与 mypi 的相关性

- **直接结论**：kimi 外部 hook 有 2 个静默失效点——①matcher 非 JS 正则（本次根因）②strict schema 多余字段。配置 hook 用"空 matcher + handler 内过滤"最稳；**改 config.toml 后 `/reload` 即生效，无需新会话**。
- **方法论教训（本次最贵）**：源码读法（runner 只订阅 plugins.onDidReload）≠ 实际行为（reload 刷新生效）——**必须实测验证再下结论**，不能基于"没找到实现"断言"不生效"。排查"原项目可以/现在不行"时，先逐字段 diff 新旧配置（matcher 差异就是根因），再怀疑机制。
- **对 mypi 的复用**：
  1. test-guard 的 matcher 已修为 `""`（合法），handler 内 `/bash/i` 过滤保留——新会话即生效
  2. 本项目 hook 规范（`.agents/skills/mypi-hooks/`）应注明：**kimi matcher 只支持 JS 正则语法，空串 = 匹配所有**（防未来再写 `(?i)`）
  3. "测试阻塞会话"的真防护是 kimi 超时兜底（`bash_auto_background_on_timeout`），hook 管的是"转后台后输出可诊断性"——两者分工，不是 hook 单独承担

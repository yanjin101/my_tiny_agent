# Hooks

Hook 定义存放目录（`.agents/skills/mypi-hooks/`）。每个子目录是一个独立 Hook，包含自身所需的全部文件。

## 目录与判别规则

| 目录 | 类型 | 文件 | 加载方式 |
|------|------|------|---------|
| `trace/` | mypi 内部 | `hook.md` + `handler.mjs` | `src/hooks` bridge 订阅 `AgentEvent`（span 落盘） |
| `overseer/` | mypi 内部 | `hook.md` + `handler.mjs` | `src/hooks` bridge 订阅 `AgentEvent`（计数/漂移） |
| `compliance-self-check/` | 双端兼容 | `hook.md` + `handler.mjs` | mypi：`compat.ts` 映射层驱动；kimi-code：`node handler.mjs` 拉起 |

**判别规则**：目录含 `handler.mjs` → 按 On 节事件判别——AgentEvent → 内部 hook（`src/hooks` bridge 驱动）；兼容事件（UserPromptSubmit/Stop）→ 双端兼容 hook（`compat.ts` 驱动）。目录含 `install.mjs` → kimi-code 外部 hook（由 kimi-code 运行时驱动，mypi 加载器跳过）；两者皆无 → 纯文档目录，不是 hook。

## 语义（observe-only）

mypi 内部 hook 只观察、只做副作用（写日志、写状态文件），不拦截、不阻断、不注入模型上下文。约束 AI 自身行为的规范（如推理自检）不是 hook，见 `develop-workflow` skill 的 "AI 输出行为约束" 节。

## 项目自包含原则

mypi 的 hook 是**项目自包含**的：内部 hook（handler.mjs）由 `src/hooks` 扫描 `.agents/skills/mypi-hooks/` 自动加载，**不做任何项目之外的安装**（无 install.mjs）。双端兼容 hook 的 kimi-code 注册由人手动维护（`~/.kimi-code/config.toml` 的 `[[hooks]]`），不在项目内自动安装。

## 完整规范

hook.md 格式与事件清单见 `.agents/skills/develop-workflow/hook-spec.md`；系统规格见 `project_develop_docs/specs/modules/hooks.md`。

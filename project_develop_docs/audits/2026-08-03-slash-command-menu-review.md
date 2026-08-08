# Slash 命令菜单（phase3）+ BorderedEditor 审查报告

> 时间：2026-08-03
> 场景: slash 命令菜单（phase3）与 BorderedEditor 输入框改造完成后的按模块代码审查——用户要求参照代码审查规范审计新增代码，评估是否符合正确性/安全性/可维护性/性能/测试标准
> 审查范围：`src/tui/bordered-editor.ts`（新）、`src/tui/index.ts`（输入层改造）、`src/slash-commands.ts`（buildSlashCommandList）、`src/slash-commands.test.ts`（新测试）、`src/index.ts`（provider 接线 + /resume 带参直切）
> 审查框架：5 支柱（正确性/安全性/可维护性/性能/测试）+ 典型错误案例表对照

## 总体评价

实现思路清晰、分层干净。`BorderedEditor` 用"置空内置边框 + 自绘矩形"补全四边是巧妙的绕行方案；ctx 截断根因（Text 组件 pad 到默认 80 列宽）定位精准。无 🔴 阻塞项；3 个 🟡 建议项中 2 个集中在一处（/resume 带参校验），改动面小。

## 🔴 阻塞项（必须修复）

无。未发现安全漏洞、数据损坏风险、竞态或资源泄漏。

## 🟡 建议项（应该修复）

### 1. 路径穿越风险：`/resume <arg>` 缺 agentId 格式校验 ✅ 已修复

`src/index.ts:352` — `agentStore.readMeta(cmd.arg)` 将用户输入直接拼入文件路径。

**原因：** 正常 agentId 为 `agent_` + 8 位 hex（`createAgent` 生成），但输入 `..` 之类会尝试读 `agentsDir/../meta.json`——当前靠"该路径恰好无 meta.json"侥幸拦截。一旦 `~/.mypi/meta.json` 存在，`/resume ..` 会把 session 切到 `~/.mypi/`。

**修复（2026-08-03）：**
- `src/memory/agent-store.ts` 新增 `isValidAgentId(id)`（正则 `^agent_[a-f0-9]+$`），从 memory/index.ts 导出
- `src/index.ts` `/resume <arg>` 分支先校验格式，不合法提示"窗口 ID 格式不合法"
- 测试：`agent-store.test.ts` 新增 3 用例（合法通过 / 路径穿越拒绝 / 前缀与字符拒绝），agent-store 7/7

### 2. `/resume <arg>` 未校验 workspacePath（降级保留，特性声明）

`src/index.ts:352-359` — 参数补全只列当前 workspace 容器，但手输其它 workspace 的 agentId 会直接切换，与无参 `/resume`（按 workspacePath 过滤）行为不一致。

**用户判定（2026-08-03）：** 保留不修，降级为已知权衡。理由：
- 输入框由**人类完全掌控**，mypi **完全本地化**——不必为安全性牺牲灵活性；手输完整 agentId 跨 workspace 切换是明确意图（agent 是全局主键，workspace 只是绑定维度）
- **未来关注点**：若后续多人协助 / 共享环境，跨 workspace 可见性可能涉及隐私问题——届时再补隔离或确认机制

**处理：** 如需消除"无参限当前/带参不限"的不一致，可在 spec 声明"`/resume <agentId>` 可切换任意 workspace 窗口"；当前不做。

## 💭 小改进（锦上添花）

1. `src/tui/index.ts:5` import 行超长（约 160 字符），建议换行
2. `ctxReserve = 30` 魔法数字与 `formatContextStatus` 最长输出弱关联，建议提取命名常量并注释"需 ≥ ctx 文本最大宽度"
3. `BorderedEditor` 转发不完整（`setAutocompleteMaxVisible`/`onChange`/`disableSubmit`/`getCursor` 等未转发），文件头声明"按需转发"
4. slash 命令菜单渲染在矩形内部（非悬浮），与 pi agent 视觉不同，设计意图建议补进 design 文档

## 典型错误案例表对照

| 错误案例 | 本次结果 |
|---------|---------|
| 硬编码路径 | ✅ 无 |
| 跳过 Plan 阶段 | ✅ 走了 spec→design→plan |
| TOML 路径转义 | ✅ 不涉及 |
| 自检清单走过场 | ✅ check/test/typecheck 全过 + 真实终端验证 |
| Postmortem 跳过 | ⚠️ phase3 与 BorderedEditor 修复未写 postmortem（待补，可并入本审计或单独写） |
| 目录即信息违反 | ✅ 无（bordered-editor.ts 属 src/tui/） |
| 类型先于实现违反 | ✅ 无新类型缺口 |
| 硬编码错误码 | ✅ 无 throw |
| 测试遗漏 | ⚠️ buildSlashCommandList 有测试；handleSlash 带参校验逻辑（TUI 依赖）无单测，见建议 1/2 |
| 环境变量硬编码 | ✅ 无 |

## 统计

| 级别 | 数量 |
|------|------|
| 🔴 阻塞项 | 0 |
| 🟡 建议项 | 1 已修复 + 1 降级保留 |
| 💭 小改进 | 4 |

## 处理状态

- 🟡 1（路径穿越）：**已修复**（isValidAgentId 格式校验 + 3 测试）
- 🟡 2（workspacePath）：**降级保留**——本地化 + 人类掌控，不牺牲灵活性；未来多人协作隐私问题为关注点
- 滚动指示项（原 🟡 3）：定性为"正常滚动逻辑 + 便利提示缺失"，移除，不做处理
- 参数补全扫目录项（原 🟡 4）：判定不是问题，移除

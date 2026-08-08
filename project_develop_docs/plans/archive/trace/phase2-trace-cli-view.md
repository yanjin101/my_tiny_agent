# Plan: trace 消费端视图增强（嵌套 JSON + HTML）

> 状态：已完成（2026-08-02）
> 关联 spec: project_develop_docs/specs/trace.md
> 关联 design: project_develop_docs/designs/trace.md
> 创建日期: 2026-08-02 20:20
> 场景: trace 消费端视图增强——show --json 输出嵌套 span 树（Agent 读），新增 html 命令生成自包含 HTML 决策链路视图（人读），对齐 langsmith RunTree 设计

## 变更范围

新增：
- `built-in-cli/trace/src/html.ts` — HTML 渲染模块（自包含单文件生成）

修改：
- `built-in-cli/trace/src/index.ts` — `show --json` 输出嵌套 span 树（替代文本行数组）；新增 `html` 命令分发
- `built-in-cli/trace/README.md` — 命令表 + 输出格式说明
- `.agents/skills/mypi-hooks/trace/handler.mjs` — 文件头注释修正（落盘路径旧表述：`<traceId>/<spanId>.json` → `<traceId>.jsonl`）
- `project_develop_docs/plans/phase1-trace.md` — 标记历史 plan 状态（若 doc-order/plan-status 有提示）

不改动：
- 存储格式（单 JSONL）
- 记录端 hook 订阅事件集与 span 结构
- `ls` 命令与 `help` 命令
- src/ 下任何运行时代码

## 前置条件

- [x] spec 已确认（specs/trace.md 已更新为当前架构 + 本次需求）
- [x] design 已确认（designs/trace.md 已更新：嵌套树 JSON + 自包含 HTML）

## 分步执行

### Step 1: index.ts — show --json 输出嵌套树

- 文件：`built-in-cli/trace/src/index.ts`
- 改动：`showCommand` 中 `--json` 分支把 `tree: renderTree(tree)` 改为 `tree: tree`（直接输出 `SpanTreeNode[]` 嵌套结构；`data` 其余字段不变）
- 验证：`npx tsx ... bin/trace.js show <traceId> --json` 输出 `{"status":"ok","data":{"traceId":...,"tree":[{"span":{...},"children":[...]}]}}`——JSON 中 tree 为嵌套对象而非字符串数组
- 回滚方式：git revert 该文件改动

### Step 2: 新增 html.ts — 自包含 HTML 渲染

- 文件：`built-in-cli/trace/src/html.ts`
- 改动：
  - `renderHtml(traceId: string, summary: TraceSummary, tree: SpanTreeNode[]): string`
  - 内联 CSS/JS，无外部依赖
  - 树递归渲染：层级缩进 + 折叠/展开（`<details>`）
  - 每节点：spanId / name / kind / 耗时 / 状态；error 红标 + errorMessage
  - 载荷：tool span 显示 toolName/resultPreview/isError；run span 显示 toolCount/tokens
  - span 树 JSON 内联 `<script>`，前端渲染
- 验证：输出以 `<!DOCTYPE html>` 开头，包含 `<html>`、内联 `<style>`、树节点数据
- 回滚方式：删除该文件

### Step 3: index.ts — 新增 html 命令分发

- 文件：`built-in-cli/trace/src/index.ts`
- 改动：
  - `main` switch 增加 `case "html"`
  - `htmlCommand(appRoot, rest)`：解析 traceId（复用 resolveTrace）→ `readTrace` → `buildTree` → `renderHtml` → 写文件 `traces-<traceId>.html`（或按 design 输出到 stdout）
  - HELP 命令表增加 html 条目
- 验证：`mypi-trace html <traceId>` 生成 `traces-<traceId>.html`，浏览器打开可见树
- 回滚方式：git revert 该文件改动

### Step 4: 同步 README 与 hook 注释

- 文件：`built-in-cli/trace/README.md`、`.agents/skills/mypi-hooks/trace/handler.mjs`
- 改动：
  - README 命令表加 html；show --json 说明改为"嵌套 span 树 JSON"
  - handler.mjs 头部注释落盘路径改 `<traceId>.jsonl`（当前旧表述 `<traceId>/<spanId>.json`）
- 验证：README 命令表与 HELP --json 一致
- 回滚方式：git revert

### Step 5: 闭环验证

- 命令：`npm run typecheck` + 手动跑 `ls`/`show`/`show --json`/`html`（造一条带 tool span 的 trace） + `npm run check`
- 验证所有原始目标：
  1. `show --json` 输出嵌套 span 树（agent 零解析成本）——JSON 解析后 tree[0].children[0].span 可直达
  2. `html` 生成自包含单文件（含 <!DOCTYPE html> + 内联 style + span 树）
  3. `show` 文本树行为不变（决策链路视图保留）
  4. `ls` / `help` 不受影响
- 回滚方式：验证失败则修至通过再提交；不可修复则整体 git revert

## 完成定义

- [ ] `show --json` 输出嵌套 span 树 JSON（非文本行数组）
- [ ] `html <traceId>` 生成自包含单文件 HTML（人可读决策链路）
- [ ] 文本 `show` 行为不变
- [ ] README / handler.mjs 注释同步
- [ ] `npm run check` 0 error

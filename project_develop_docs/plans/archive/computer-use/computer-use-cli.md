# Plan: computer-use 自包含 CLI（引擎正式化 + workflow 三件套 + 插件打包）

> 创建日期: 2026-08-03 22:50
> 场景: computer_use MVP 已在 .mypi/temp 验证闭环（0154 端到端找到 Parse error）。现在把它正式化为 kimi code 开箱即用的 CLI 插件：引擎正式化 + workflow 规范三件套（SKILL/examples/check-workflow）+ 插件打包。mypi 适配为第二层（roadmap，本 plan 不做）。
> 状态: 待执行

## 1. 目标

1. **引擎正式化**：`.mypi/temp/engine.ts` + `win32-place.py` → `built-in-cli/computer-use/src/`，修 Part1 审查的 3 项 🟡
2. **workflow 规范三件套**：SKILL.md（编写规范）+ examples/（正反例）+ check-workflow 子命令（程序化校验）
3. **插件打包**：kimi.plugin.json 统一声明 skills/agents/mcpServers/commands，`/plugins install` 开箱即用
4. **双目标安装器**：install.mjs 支持 `--target kimi|mypi`（mypi 不污染用户目录）——kimi 用插件机制，mypi 用项目级

## 2. 实施步骤

### S0: 准备 built-in-cli/computer-use/ 骨架

- 创建 `built-in-cli/computer-use/`（package.json：`@mypi/computer-use`，bin: `bin/computer-use.js`）
- 结构：`src/`（engine.ts / workflow-check.ts / win32-place.py）+ `SKILL.md` + `examples/` + `workflow.md` + `install.mjs` + `kimi.plugin.json`（S5 建）

### S1: 引擎正式化（迁移 + 小修）

- `.mypi/temp/engine.ts` → `built-in-cli/computer-use/src/engine.ts`，修正：
  - 路径引用（`../../src/tools/builtins/mcp/...` → CLI 内独立配置解析，复制 config.toml [mcp] 解析逻辑）
  - **双兼容配置**：项目级（config.toml [mcp]，TOML/command）+ 模块级（kimi mcp.json，JSON/url）两解析器并存，探测环境选择
  - `win32-place.py` 迁入 `src/`
- 修 Part1 🟡：
  - `trackProgress` 的 `changed` 死字段 → 删除或暴露
  - `progressState` Map 随 region 坐标无限增长 → key 归一化（region 坐标取整/去重）
  - workflow 硬编码 hwnd → 保留（plan 风险已记录，非本 plan 范围）——标注 TODO

### S2: CLI 入口（CLI Harness 标准）

- `bin/computer-use.js`：子命令
  - `help --json` → 命令列表 + Schema
  - `engine http-mcp` → 启动常驻引擎（转发到 src/engine.ts）
  - `check-workflow [--file <path>]` → workflow 校验
  - `verify`（可选）→ 自测试命令（端到端闭环验证）
- JSON-in/JSON-out + 错误码（ERR_XXX）

### S3: workflow 规范三件套

- `SKILL.md`（frontmatter: name/description/whenToUse）：结构模板（0.总则/1b.放弃阈值/状态→动作决策/纪律/已知边界）、粒度标准（一步=一个引擎原语、三要素：感知前置→动作→确认）、工具名白名单（11 个 screen_*）
- `examples/good-example.md`：已验证 workflow 阶段 C 摘录（状态→动作决策规则正例）
- `examples/bad-example.md`：4 种错误形态（线性步骤无感知/粒度太粗/工具名错/缺放弃阈值），标注 ❌ + 原因
- `workflow.md`：当前已验证 workflow（从 project_develop_docs/dev-workflows/computer-use-workflow.md 同步）

### S4: check-workflow 子命令（程序化校验）

- `src/workflow-check.ts`：
  - 结构完整：`## 0. 总则`/`## 1b. 放弃阈值`/`## 5. 归还前台`/`## 6. 纪律`/`## 7. 已知边界`
  - 工具名白名单：正则提取 `screen_[a-z_]+` 比对（11 个硬编码）
  - 状态→动作形态：含 `direction:"up"`/`回溯`/`双向` + `content_changed`/确认语义
  - 头部：`> 创建日期` + `> 场景`
  - 输出 JSON（warning/error 分级）
- 测试：`src/workflow-check.test.ts`（合规静默 / 坏文件报错）

### S5: 插件打包（kimi 开箱即用）

- `kimi.plugin.json`：
  ```json
  {
    "name": "computer-use",
    "version": "0.1.0",
    "description": "Computer use for Kimi Code — screen operation via engine adapter",
    "skills": "./skills/",
    "agents": "./agents/",
    "mcpServers": { "engine": { "url": "http://127.0.0.1:17891/mcp" } },
    "commands": "./commands/"
  }
  ```
- `skills/computer-use-workflow/SKILL.md`（从 SKILL.md 软链或复制）
- `agents/screen-operator.md`（从 .kimi-code/agents/screen-operator.md 同步）
- `commands/start.md`（slash 命令：启动引擎）——说明：MCP server 用 url，需先启动引擎；start 命令给 agent 指引
- **安装验证**：`/plugins install <本地路径>` → `/reload` → 工具/agent/skill 可见

### S6: 双目标安装器 install.mjs

- `node install.mjs --target kimi` → 引导用户 `/plugins install`（或直接拷贝到 `~/.kimi-code/plugins/managed/`）
- `node install.mjs --target mypi` → 写项目 `config.toml` [mcp]（engine server）+ `.agents/skills/`——**不碰用户目录**
- 幂等 + 安装后自检（mcp 可达 / skill 路径存在）+ JSON 输出

### S7: 端到端闭环复验

- 引擎从新 CLI 启动（`node bin/computer-use.js engine http-mcp`）
- 子 agent（screen-operator）跑 0154：布局→开文档→预览判断→双向滚动→找 Parse error→归还
- 结论：存在报错，证据完整

### S8: 收尾

- `npm run check` / `npm test` 全绿
- 更新 design/plan 状态、AGENTS.md（built-in-cli 树加 computer-use）、SKILL 路由登记
- 清理：`.mypi/temp/engine.ts` 等临时产物删除
- 坑记录：插件机制坑（managed 副本/重装语义）

## 3. 验收标准

1. `computer-use help --json` / `check-workflow` 独立运行 OK
2. `computer-use check-workflow` 对合规 workflow 静默，对坏 workflow 报 warning/error
3. 引擎从新 CLI 启动，0154 端到端闭环复验通过（存在报错）
4. `/plugins install` 后 kimi code 可见 engine MCP 工具 + screen-operator agent + workflow skill
5. `install.mjs --target mypi` 只写项目内，用户目录零改动
6. check/test 全绿

## 4. 风险

| 风险 | 处理 |
|------|------|
| 插件 mcpServers 用 url 需先启引擎（KIMI 不自动拉起） | commands/start.md 指引 + install 后自检提示；或改 stdio command（接受进程累积坑）——S5 验证时决策 |
| 引擎配置双解析器实现复杂 | S1 先复制 config.toml 解析（已测路径），mcp.json 解析是简单 JSON 读取，风险低 |
| check-workflow 校验规则过严误报 | S4 用当前 workflow 校准（不应有 warning），再放宽 |
| managed 副本开发迭代需重装 | 开发期改源目录 + 重装；插件为最终交付形态 |

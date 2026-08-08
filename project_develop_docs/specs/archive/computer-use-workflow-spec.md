# Spec: computer-use workflow 编写规范（skill + example + 程序化校验）

> 创建日期: 2026-08-03 22:10
> 场景: computer_use 端到端验证暴露——workflow（computer-use-workflow.md）的编写完全依赖主 agent（大脑）的自觉：没有结构模板、没有任务粒度规范、没有程序化校验。主 agent 编排粒度不当（步骤太粗小脑 不知道怎么做、太细又机械执行、缺感知前置/动作确认）→ 小脑 执行就有大问题。需要把"如何编写合规 workflow"固化为可加载的 skill + 正反 example + 可机检的 check 检查项，让 workflow 编写从"靠自觉"变成"有规范 + 可校验"。

> 2026-08-04 修订：架构语义（层模型/状态机/升级机制）拆出至同目录 `architecture.md`，本规范只保留 workflow 编写相关内容并引用架构规格（引用而非复制）。

## 0. 架构语义（引用，不复制）

模块架构规格见 **`specs/computer-use/architecture.md`**：

| 架构主题 | 位置 |
|---------|------|
| 层模型（L1 手眼 / L2 引擎=反射弧 / L3 小脑 / L4 大脑=前台控制面） | architecture.md §1 |
| 判断拆两级（确定性信号判断=引擎 / 语义状态判断=小脑） | architecture.md §1.2 |
| 升级机制（程序化兜底 > 声明式 > 求助） | architecture.md §2 |
| 引擎状态机（8 状态全保留，对齐 OpenHands 壳全集） | architecture.md §3 |
| 卡住检测（StuckDetector 模式 + 阈值） | architecture.md §4 |

**本规范关键语义**：执行 workflow 的角色是**小脑**（screen-operator，kimi -p）——语义判断 + 执行上下文记忆；「低功耗小脑」的成立前提 = workflow 约束强度（本规范 §2 的全部目标）。

## 1. 问题定义

### 1.1 现状痛点（实测证据）

| 痛点 | 实测现象 | 根因 |
|------|---------|------|
| 编写无结构模板 | workflow 各版本结构不一（早期线性步骤 → 现在状态→动作规则），全靠主 agent 当时想 | 无强制模板 |
| 任务粒度无规范 | 步骤太粗（"打开预览"小脑 不知道具体怎么开）→ 机械乱试；太细（每步一个按键）→ 上下文爆炸 | 无粒度标准 |
| 无感知前置/确认纪律 | 小脑 没感知就按 ctrl+shift+v 把已开预览 toggle 关掉（坑 28）；滚动无效不知道（坑 23/25） | workflow 无"先感知后动作/动作后确认"硬规则 |
| 无程序化校验 | 主 agent 写错 workflow（工具名错、缺放弃阈值）check 不报，小脑 执行才崩 | check 无 workflow 检查项 |

### 1.2 目标

把"computer-use workflow 编写规范"做成三件套：

1. **skill**（`built-in-cli/computer-use/SKILL.md`）：按需加载的编写规范——结构模板、粒度标准、纪律、正反 example 索引。**放工具内部**（computer-use 自包含 CLI），agent 通过提示发现
2. **example**（`built-in-cli/computer-use/examples/`）：正例（已验证的 workflow 摘录）+ 反例（常见错误形态，标注错误点）
3. **程序化校验**（`computer-use check-workflow` 子命令）：CLI 自包含校验 workflow 结构合规——不挂 check（computer-use 是 check 同级独立 CLI），工具名白名单硬编码在 CLI 内

### 1.3 非目标

- 不做 workflow 运行时执行器（引擎 run 已负责注入执行）
- 不校验 workflow 的业务正确性（如"该点哪个 tab"——那是主 agent 场景判断）
- 不限制 workflow 适用场景（通用 computer_use 任务，不限于 0154）

## 2. 规范设计

### 2.1 skill 内容设计（SKILL.md）

**frontmatter**：
```yaml
name: computer-use-workflow
description: computer_use workflow 编写规范——结构模板、任务粒度、纪律、正反例。当编写/修改 computer-use-workflow.md 或编排屏幕操作任务时使用。
type: prompt
whenToUse: 编写或修改 computer_use workflow（屏幕操作任务编排）时。
```

**body 结构**（按此写 SKILL.md）：
1. **定位**：workflow 是给 screen-operator（kimi -p 小脑）的执行指引，由主 agent（大脑）编写，引擎注入执行（架构见 `specs/computer-use/architecture.md`）
2. **结构模板**（强制章节）：
   - `> 创建日期/场景` 头部
   - `## 0. 总则`：执行者、引擎、目标、关键窗口、感知返回结构、核心纪律
   - `## 0b. 顶层布局约束`（如适用）
   - `## 1. 确定性阶段`（布局/清遮挡/激活——无临场判断）
   - `## 1b. 放弃阈值`（硬规则：重试≤2、no_progress、content_changed:false、时间预算）
   - `## 2+. 状态→动作决策阶段`（感知前置判断 → 分支动作 → 动作后确认）
   - `## 5. 归还前台 + 输出结论`（JSON 格式）
   - `## 6. 纪律`（先感知后动作、动作后必确认、OCR 概率性）
   - `## 7. 已知边界`（表格）
3. **任务粒度标准**：
   - 一步 = 一个引擎 screen_* 工具调用（粒度 = 引擎原语）
   - 每步三要素：感知前置（判断当前状态）→ 动作（一个原语）→ 确认（感知 content_changed/errHits）
   - 确定性阶段（布局/激活）可给固定步骤；决策阶段必须给"状态→动作"规则，不写死固定顺序
4. **工具名白名单**：workflow 里只能引用引擎实际暴露的工具（screen_perceive/screen_perceive_region/screen_window_title/screen_act/screen_layout_windows/screen_clear_obstacles/screen_click/screen_scroll_page/screen_hotkey/screen_type/screen_back）——工具名错误 = 小脑 调用失败
5. **正反 example 索引**：指向 `examples/` 目录

### 2.2 example 设计（SKILL.md 同目录 examples/）

- `good-example.md`：从已验证的 `computer-use-workflow.md` 摘录"阶段 C（预览判断）"作为正例——展示"状态→动作"决策规则、感知前置、动作确认
- `bad-example.md`：常见错误形态（线性步骤无感知、粒度太粗、工具名错、缺放弃阈值），每处标注 ❌ 和原因

### 2.3 校验子命令设计（`computer-use check-workflow`，程序化校验）

**独立 CLI 子命令**（不挂 check——computer-use 是 check 同级独立 CLI，自包含）：
- 命令：`computer-use check-workflow [--file <path>]`（默认校验自身 `workflow.md`）
- 输出：JSON（CLI Harness 标准）+ 可读提示
- 校验目标：`built-in-cli/computer-use/workflow.md`（模板）或任意传入的 workflow 文件
- 检查点：
  1. **结构完整**：必须含 `## 0. 总则`、`## 1b. 放弃阈值`、`## 5. 归还前台`（或等价节名）、`## 6. 纪律`、`## 7. 已知边界`
  2. **工具名白名单**：workflow 内引用的 `screen_*` 工具名必须在引擎工具集内（正则提取 `screen_[a-z_]+` 比对，白名单硬编码在 CLI 内）
  3. **状态→动作形态**：决策阶段含 `direction:"up"` 或 `回溯`/`双向`（滚动任务）、含 `content_changed` 或"确认生效"语义
  4. **头部**：`> 创建日期` + `> 场景`
- 输出：warning（不合规提示）或 error（工具名错/结构严重缺失）

## 3. 验收标准

1. `computer-use check-workflow` 对合规 workflow 无警告
2. 故意写坏 workflow（缺放弃阈值/工具名错）→ `computer-use check-workflow` 报 warning/error
3. SKILL.md 加载后可指导主 agent 写出合规 workflow（拿一个新场景走一遍，产出结构完整）
4. example 正反例齐全，反例标注错误点

## 4. 影响范围（实际落地 2026-08-03）

- 新增：`built-in-cli/computer-use/`（自包含 CLI + kimi 插件）：
  - `SKILL.md` + `skills/computer-use-workflow/SKILL.md`（workflow 编写规范）
  - `examples/good-example.md` + `examples/bad-example.md`（正反例）
  - `src/engine.ts`（nuphus MCP adapter）、`src/workflow-check.ts`（+测试）、`src/win32-place.py`、`src/mcp/`（双兼容配置解析）
  - `bin/computer-use.js`（CLI 入口）、`install.mjs`（双目标安装器）、`kimi.plugin.json`（插件清单）、`workflow.md`（可执行模板）
  - `agents/screen-operator.md`（小脑 agent）、`commands/start.md`（插件命令）
- 安装形态（终态）：`--target kimi` → 插件 managed 副本（stdio，无需常驻）；`--target mypi` → 项目 `config.toml [mcp.servers.engine]` + `.agents/skills/`（不污染用户目录）
- 保留：`built-in-cli/check/experimental/computer-use/`（check 的 computer_use 验证提示实验功能，与独立 CLI 并存）
- 未落地（历史设计曾有规划）：`third_party/mcp/` 依赖迁移（venv 仍在 `.mypi/mcp/venv`）——见 `designs/archive/computer-use-cli.md`
- 删除：`.mypi/temp/engine.ts` 旧版（迁入新 CLI）；`.kimi-code/mcp.json`（http 残留已删，插件 stdio 取代）

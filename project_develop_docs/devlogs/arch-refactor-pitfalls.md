# 架构重构闭环踩坑记录（2026-08-07）

> 创建日期: 2026-08-07 07:00
> 场景: mypi 架构重构闭环（check 分离 → 核心拆分 → 残留清理 → 命名归位 → 控制点补强）过程中踩的坑与发现——每条含修复 + 预防分流（🔒 check / 📖 自觉 / 案例）

## 1. NuphusBridge 命名残留误导（误判依赖）

### 问题现象
`openhand_service/tools/nuphus.ts` 保留类名 `NuphusBridge` / 错误码 `ERR_NUPHUS_*` / `resolveNuphusBin`（S11 后内容已是 ScreenMcpBridge 兼容桥），新读者（含我）**只看文件名/类名断言"仍依赖 nuphus"**——spec 初判"残留可删"（错误），取证后是**活跃兼容桥**（index.ts 活跃 import，desktop_* → screen_* 映射）。

- **模块**：openhand_service/tools
- **输入**：重构残留清理评估（win-ocr/nuphus 是否可删）
- **输出问题**：误判活跃代码为残留；spec 记录错误判断
- **根因**：命名保留"零改动"承诺 vs 架构已替换——**文件名/类名与内容脱节**，且未读文件头注释（audits/postmortem-2026-08-06 已记此坑——只看文件名断言实现状态）

### 修复
命名归位（2026-08-07）：`nuphus.ts` → `screen-bridge.ts`，`ScreenMcpBridge` / `ERR_SCREEN_MCP_*` / `resolveScreenMcpBin`，消费层/测试/文档同步；`NUPHUS_BIN` 环境变量保留兼容。

### 预防（分流）
- ✅ 已修复：命名归位（代码）
- 📖 文档：改名记录注释保留（screen-bridge.ts 头部）；audits 历史快照不追改
- 📖 判读纪律：评估"残留"前必须读文件头注释/取证 import，不看文件名断言（audit 已记）

## 2. skill 过时未同步架构演进

### 问题现象
`computer-use-screen-operator/SKILL.md`（主 agent 使用指南）第 1 步教**手动起壳**（curl 检查 + python 后台启动）、第 3 步教**手写 curl 判停滞**——A1 定案（service 统一管理 + check-stall CLI，2026-08-06）后未同步。照着做的 agent 会**漏起 http MCP**（brain-control/screen-tools，闭环必败）+ 留下清理不掉的进程（坑 51）。

- **模块**：mcp_service/mcp_tools/computer-use/skills/computer-use-screen-operator
- **输入**：主 agent 按 skill 发起屏幕任务
- **输出问题**：skill 教的旧方式与新架构不符（漏起 MCP / 手写脆弱命令）
- **根因**：skill 写于 08-05/06（service/check-stall 前），架构演进后**无同步机制**

### 修复
重写 skill：第 1 步 `service start/stop/status`（统一拉起 3 进程）、第 3 步 `check-stall`（确定性快照），附"为什么"说明。

### 预防（分流）
- 📖 模块自我约束：skill 与架构对齐是维护责任——架构定案（service/check-stall 类）落地后必须同步相关 skill
- 📖 评审检查：改架构时 grep 相关 skill 是否引用旧方式

## 3. check 配置指向不存在路径 → 静默失效

### 问题现象
`check.config.json` 的 `removedSymbols.roots` 指向 `src`/`profiles`（核心拆分后移走）、`pitfallPreventionSplit.dirs` 指向 `built-in-cli/computer-use/`（目录重构后旧路径）、`analysisPending.files` 同旧路径——**glob/目录不存在 → 扫描静默为空，检查形同虚设**，且 check 全绿（不报错）掩盖失效。

- **模块**：project_develop_docs/specs/project/check.config.json
- **输入**：重构后跑 check 验证
- **输出问题**：配置引用的路径不存在但 check 绿（静默失效——检查项实际没检查任何东西）
- **根因**：目录迁移/删除后 check 配置未同步；引擎对不存在的扫描根**静默跳过**（无 warning）

### 修复
清除 4 处旧路径（removedSymbols 去 src/profiles、docFlowDiagram 指核心、pitfall/analysisPending 指 mcp_service）。

### 预防（分流）
- 🔒 check 候选：配置中引用的扫描路径（dirs/roots/files）应做存在性校验——不存在的扫描根报 warning（而非静默）——**待实现**
- 📖 重构纪律：迁移/删除目录后同步 check 配置（rootDirectory 白名单 + 各检查项路径）

## 4. 既有坏测试（mock 与断言矛盾）

### 问题现象
`screen-tools.test.ts` 的 `makeServer` 写死 `tools: []`，但 tools/list 测试断言 11 个（8d066a5 目录重构引入的矛盾）——测试要么失败要么误判（工具面 schema 已改"引擎单一事实源"，消费层不再维护副本）。

- **模块**：openhand_service/tools/screen-tools.test.ts
- **输入**：重构后跑全套测试
- **输出问题**：mock 空列表 vs 断言 11 个矛盾
- **根因**：测试在 mock 参数化时没同步断言（工具面架构变更后测试滞后）

### 修复
改为透传语义（传 2 个 screen_* 断言返回 2 个 + 无 desktop_* 外露）。

### 预防（分流）
- 📖 测试纪律：mock 参数化时断言必须与 mock 一致；改架构（工具面/数据源）时同步相关测试

## 5. cu_review 无 path 校验（设计通道写权限缺口）

### 问题现象
`cu_review`（大脑写 goal_memory 的通道）description 说"目标文件（goal_memory 下）"但 `callReview` **代码不校验 path**——`writeFileSync(path, content)` 写任意路径，大脑经设计通道可越界写。

- **模块**：openhand_service/tools/brain-control.ts
- **输入**：大脑复盘沉淀（cu_review path+content）
- **输出问题**：path 可指向 goal_memory 外（程序缺口）
- **根因**：工具 description 约束了语义但**实现未强制**（文字约束 ≠ 程序强制）

### 修复
白名单校验：path 必须落在 `goal_memory/<goal>/` 下（resolve 防 `../` 逃逸），越界拒绝（isError）；测试注入白名单根 + 越界用例。

### 预防（分流）
- ✅ 已修复：cu_review path 校验（🔒 程序强制）
- 📖 设计纪律：工具 description 声称的约束必须在实现里强制（文字约束要配程序校验）

## 6. ACP 栈无文件读白名单（可见性控制点未启用）

### 问题现象
大脑文件**读**无程序强制：kimi acp 工具面（bash/read）直接访问文件系统；openhands-sdk 壳 `read_text_file` **NotImplemented**（"ACP server handles file operations"）+ `request_permission` **auto-approve**——ACP 协议的 fsCapabilities/permission 控制点都未启用。归档到 archive/ 的先验对大脑是**文字层隔离**。

- **模块**：架构（kimi acp / openhands-sdk 壳 / ACP 协议）
- **输入**：设计大脑文件可见性（读白名单）
- **输出问题**：读隔离无法程序强制（大脑技术上能读 archive/ 等任意文件）
- **根因**：ACP 协议有控制点（fsCapabilities/permission）但壳未实现/未启用；kimi 工具面壳无法限制（supports_openhands_tools=False）

### 修复
写已强制（cu_review 校验）；读如实记录 + 根源方向：**大脑换 mypi-agent-core**（工具面 mypi 可控、可白名单）——spec 待办。

### 预防（分流）
- 📖 spec 待办：大脑 mypi 化（读白名单根源解决）
- 📖 架构事实记录：test/README 风险清单 + agent.md 认知边界表

## 7. goal_memory 历史沉淀 = 先验知识（认知修正）

### 问题现象
audits/pitfalls/workflow 是**领域经验先验**（任务开始前可加载的知识）——保留 goal_memory 时大脑**有先验**（不是"无领域先验"）。"无状态大脑"不等于"无先验"——状态外化保留经验。

- **模块**：无状态大脑机制（goal_runtime）
- **输入**：e2e 无先验验证准备
- **输出问题**：误述"大脑无领域先验"（忽略了 goal_memory 历史沉淀是先验）
- **根因**：把"复盘记忆"排除在"先验知识"外（概念错误——先验 = 任务前可加载的知识）

### 修复
认知修正：保留 goal_memory = 有先验；纯无先验验证需**清空/归档 goal_memory**。已归档到 `archive/goal-memory-检测mermaid语法-2026-08-07/`。

### 预防（分流）
- 📖 验证流程：无先验 e2e 前清空/归档 goal_memory（用户拍板"从 0 开始"）

## 8. mermaid 节点文本 @ 开头语法错误

### 问题现象
mermaid 节点 `MCP_SDK[@modelcontextprotocol/sdk]`（@ 开头未引号）解析失败——文档两次踩（coderead birdview 骨架图 + 依赖图）。

- **模块**：文档 mermaid
- **输入**：写架构图
- **输出问题**：mermaid 渲染失败（Parse error）
- **根因**：@ 开头节点文本需引号包裹（mermaid 解析）

### 修复
`MCP_SDK["@modelcontextprotocol/sdk"]`（引号包裹）。

### 预防（分流）
- 🔒 校验脚本：`coderead-common/scripts/check-mermaid.mjs`（文档写完必跑）——已用，本次靠它抓到

## 9. AGENTS.md 花括号 glob 引用被当字面路径

### 问题现象
AGENTS.md 引用 `mcp_service/mcp_tools/computer-use/{SKILL,agent,README}.md`——doc-reference-freshness 把花括号当**字面路径**检查（不存在 → error）。

- **模块**：AGENTS.md
- **输入**：文档引用多个同目录文件
- **输出问题**：check error（花括号 glob 不被 doc-reference-freshness 展开）
- **根因**：引用时用花括号简写，检查器不认

### 修复
列真实路径（`SKILL.md`、`agent.md`、`README.md` 分开写）。

### 预防（分流）
- 📖 文档纪律：引用真实路径，不用花括号 glob 简写（doc-reference-freshness 字面检查）

## 10. 删死代码误删跨包活依赖（win-ocr.py）

### 问题现象
清死代码时删除 `openhand_service/tools/win-ocr.py`（判断为 S11 后废弃）——但 **screen-mcp 包内 `src/vision/win-ocr.ts` 依赖这份 py**（win OCR 通道：spawn python + 从 cwd 向上找含 `openhand_service/tools/win-ocr.py` 的目录 = 项目根探测）。删除后 win OCR 通道失效（self-test `win-ocr-available: false`，Paddle 单通道兜底）。

- **模块**：openhand_service/tools/win-ocr.py（清死代码误删）
- **输入**：残留清理（win-ocr.* 是否可删）
- **输出问题**：screen-mcp 内部 win-ocr 通道失效（跨包依赖被删）
- **根因**：删前只查了 openhand_service 内部引用（`grep win-ocr openhand_service/`），**漏查 screen-mcp 包内引用**（跨目录/跨包）——与坑 1（NuphusBridge 误判）同源的"引用扫描不完整"变体

### 修复
`git show dc40220^:.../win-ocr.py` 恢复，self-test 确认 `win-ocr-available: true`（win-ocr.py + venv 就绪）。

### 预防（分流）
- 📖 删除纪律：删文件前**全仓扫描引用**（不只本目录；`grep -rn` 跨全部源码包）
- 🔒 验证价值：screen-mcp `self-test` 纳入阶段 0 前置检查（本次靠它抓到通道失效）——已固化在 test/README 阶段 0 ④

## 11. service start 前台执行阻塞/超时

### 问题现象
主 agent 前台执行 `service start`（未用后台 task）——它拉起壳 + http MCP 长驻进程并轮询端口就绪，前台跑一直挂着，被用户打断。

- **模块**：computer-use skill（第 1 步）/ 主 agent 执行方式
- **输入**：阶段 B 启动服务
- **输出问题**：前台启动长驻服务阻塞/超时
- **根因**：service start 是"拉起长驻进程 + 等就绪"的同步命令，必须在后台 task 跑（run_in_background: true）

### 修复
skill 第 1 步补"⚠️ 必须后台 task 启动"说明。

### 预防（分流）
- 📖 skill 已固化（启动方式警告）
- 📖 执行纪律：启动长驻服务的命令（service start 类）一律后台 task

> **关联（重复踩坑确认 2026-08-07）**：与归档坑 51/56 **同源**（长驻服务启动 + 后台任务管理）——坑 51（bash 后台任务管进程/生命周期无主）、坑 56（service start 用 Start-Process 拉起长驻服务挂起 ETIMEDOUT）。本次 = 调用方**前台执行** service start 的变体（坑 51 教训"长驻服务统一 service 管理 + 停止路径唯一"已落地，但**启动方式**（后台 task）未在 skill 固化——坑 11 补上了）。另发现：**stale pid 文件**（service 已在运行但进程已死——08-06 残留，端口空闲、pid 文件在，service start 被 ERR_SERVICE_RUNNING 拦）——需 service stop 清 stale 再 start。

## 12. 命名归位漏跨目录脚本 + 路径解析层级 bug（screen-tools 链路断）

### 问题现象
screen-tools 服务起不来（8123 未监听）：集成测试暴露两个叠加问题——
1. `smoke-screen-tools.mts`（screen-mcp/tests/）仍 import `nuphus.ts`（命名归位 647f5c2 漏改——grep 时 `\./nuphus\.ts` 模式没匹配 `openhand_service/tools/nuphus.ts` 的跨目录相对路径）
2. `screen-bridge.ts` `resolveScreenMcpBin` 路径解析"上溯 3 级"（openhand_service/tools/ → 上溯到盘符根，mypi 根应上溯 2 级）→ screen-mcp.js 找不到 → `ERR_SCREEN_MCP_NOT_FOUND` → screen-tools 启动即崩

- **模块**：openhand_service/tools/screen-bridge.ts + screen-mcp/tests/smoke-screen-tools.mts
- **输入**：service start 拉 screen-tools → 集成测试
- **输出问题**：screen-tools 起不来（路径 bug）；集成测试失败（命名遗漏 + 断言过时）
- **根因**：①改名/删除漏跨目录引用（坑 10 同源——grep 模式不全）②路径解析层级算错（3 级 vs 2 级，历史遗留，之前 e2e 未暴露可能因 env 覆盖）

### 修复
路径 3→2 级；smoke 脚本 import/断言 12→11/枚举改 active 窗口（枚举第一个可见窗口可能无标题 → title null 误报）；集成测试全过。

### 预防（分流）
- 🔒 集成测试价值：smoke:screen-tools 是链路验证闸门——**拉服务前先跑集成测试**（本次教训：跳过集成测试直接拉服务，卡住才发现）
- 📖 改名纪律：改名/删除后全仓扫描（含 tests/ 目录，grep 模式要匹配跨目录相对路径）
- 📖 路径层级：推导项目根用 import.meta.url 上溯层级要在真实路径验证（node -e 实测）

## 13. 合成键对 VS Code（Electron）不可靠 + 预览图标不可定位（阶段 A 卡点）

### 问题现象
阶段 A（感知最小闭环）打开 VS Code markdown 预览受阻：`screen_hotkey`（keybd_event 合成 ctrl+shift+v / ctrl+shift+p）与 `screen_type` 均返回 `ok:true`，但 VS Code **实际不响应**（命令面板/预览未触发——perceive 确认界面无变化）；编辑器右上角预览图标无文字，OCR 无法定位点击坐标。

- **模块**：screen-mcp（keybd_event 输入）/ VS Code（Electron）
- **输入**：阶段 A 打开 markdown 预览（感知前置）
- **输出问题**：合成键对 Electron 应用不可靠（keybd_event 注入被忽略/时序问题）；预览图标无文字不可 OCR 定位
- **根因**：keybd_event 合成键按下+抬起同帧（无间隔），Electron（VS Code）对瞬时合成输入可能忽略；UI 图标无文字 = OCR 盲区（确定性工程限制）

### 修复
（待定）当前需人工介入打开预览；工具侧优化方向：keybd_event 加按键间隔（down → delay → up）；或支持右键/菜单命令（非合成键路径）

### 预防（分流）
- 📖 e2e 流程：合成键对 Electron 的不可靠性 → 预览打开可人工介入（人机协作，感知验证不受阻）
- 🔒 候选：screen-mcp 输入加间隔/替代路径（右键/菜单）——待评估

## 14. 大脑工具面直接用业务层 cu_*（无记忆 agent 被迫理解操作编排）

### 问题现象
e2e MCP 设计讨论时发现：大脑会话挂载 brain-control MCP，工具面 = `cu_run/cu_get_events/cu_review/cu_abort`（**操作语义**）——无记忆大脑被迫自己编排闭环（知道"先 run 再观察、STUCK 时 abort+run、复盘写 goal_memory"）。闭环骨架靠大脑自觉（软约束——漏复盘/忘迭代即失败，坑 53 类），且大脑被操作细节淹没（认知负担高）。

- **模块**：e2e 架构（大脑工具面设计）
- **输入**：设计"无记忆 agent 端到端完成任务"的工具面
- **输出问题**：大脑直面业务层操作工具，闭环编排是软约束（不程序化）
- **根因**：把"业务控制工具"（cu_*）直接当"大脑工具面"，没区分"操作语义"（怎么控制小脑）与"目标语义"（goal 驱动闭环）——大脑应接 **goal 接口**（e2e MCP），闭环骨架程序化（MCP 内部状态机），大脑只做动态决策

### 修复
（待设计）e2e MCP（goal 接口）：e2e_run{goal}/e2e_status/e2e_result——闭环编排封装进 MCP（确定性工程），大脑接 goal 出结论

### 预防（分流）
- 📖 工具面设计原则：agent 的工具面按"目标语义"设计（goal 接口），不暴露"操作语义"（业务控制）——无记忆 agent 最小认知负担
- 🔒 待评估：e2e MCP 闭环骨架程序化（状态机）

## 15. 冒烟进程残留占端口 → service start 失败（taskkill 路径转换）

### 问题现象
e2e-mcp 冒烟（后台 `npx tsx e2e-mcp.ts --http`）后未杀干净——残留进程占 8126，`service start` 报 `ERR_SERVICE_PORT_BUSY: e2e-mcp 端口 8126 已被 PID 8888 监听` → 新 start 失败（8000/8123/8125 都没起，只有残留 8126 活）。

- **模块**：service-manager（端口占用拦截）/ 冒烟清理
- **输入**：冒烟测试后 service start
- **输出问题**：残留进程占端口 → service start 失败（端口占用是正确拦截，但残留清理失败暴露）
- **根因**：①冒烟进程未清理（`taskkill /F /PID` 在 git bash 被 MSYS 路径转换破坏——`/F` 变 `F:/`，需 `//F`）②service start 遇端口占用直接失败（坑 57 同源：残留进程 vs 新启动）

### 修复
`taskkill //F //PID <pid>`（双斜杠防 MSYS 转换）杀残留 → 重新 start。

### 预防（分流）
- 📖 冒烟纪律：冒烟起的进程必须清理（taskkill 用 `//F //PID`）
- 🔒 候选：service start 的端口占用处理——残留进程检测（监听端口 PID vs pid 文件）自动清理（stale 自愈，见 e2e 前置闸门讨论）

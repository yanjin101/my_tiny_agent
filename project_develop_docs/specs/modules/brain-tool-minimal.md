# Spec: 大脑工具面极简重构（兼容 dsh 极简模式）

> 创建日期: 2026-08-15 13:10
> 场景: 大脑（被管 agent）执行 e2e 任务过慢（每步 LLM 推理 30-100s）+ 工具面嵌套 JSON 增加模型解析负担。洞察：deepseek-v4-flash 对 dsh（deepseek-harness 仓库，本地克隆）harness 工具大量训练（过拟合）——模型最熟悉"bash + str_replace_editor 双工具极简面"。复用 dsh 极简模式理念重构大脑工具面，使工具输入输出向模型训练面收敛（用户拍板大计划方向，2026-08-15）。
> 状态: 已确认（7 决策 + 3 待决点全部拍板，plan 66 实施完成）
> 参考: dsh minimal preset + bash 输入输出优化 + str_replace_editor 精确编辑防盲改——调研见 `research/2026-08-15-1320-dsh-minimal-dual-tool.md`（dsh 源码相对路径以该报告来源节为准）

## 目标

大脑工具面（cu_* + cu_save）按 dsh 极简模式理念重构：**工具输入输出向模型训练面收敛**（少工具、命令直传、纯文本输出、行为化描述、防盲改自约束、前缀稳定），降低 flash 模型每步推理负担，提升 e2e 执行效率。

## 设计原则（dsh 极简模式映射，含 research 启示）

| dsh 原则 | 大脑工具面落地 |
|---------|---------------|
| 工具面 = 训练面（少而精） | 工具收敛（决策 2） |
| **工具即分工强制**（读归 bash / 写归编辑） | 大脑工具分工：观察（cu_observe）/ 动作（cu_act）/ 记忆（cu_recall·cu_save）/ 状态（cu_status）——互补性由契约保证 |
| **防盲改靠工具自约束，不靠模型自觉**（str_replace 精确字面量唯一匹配） | 动作工具要求"先观察再操作"：cu_act 操作目标必须来自 cu_observe 结果（契约强制，非策略门） |
| bash 输入免转义原样直传 | cu_act 输入向命令直传收敛（见"输入形状"待决点） |
| 输出纯文本 body + 行尾状态 | cu_* 返回 text：JSON → 纯文本（决策 1） |
| 非零退出是数据不是错误 | 工具失败返回文本描述，不 isError（决策 1） |
| 多命令单工具（str_replace_editor 模式） | cu_save 合并 workflow/pitfall/audit（决策 2） |
| **prompt 一致性**（部署描述 = 训练描述） | 工具描述行为化后**逐字固定**，换模型/换环境不重写 |
| "most trained on" 不发明新格式 | 返回格式/状态标记对齐模型熟悉形状（Claude Bash+Edit 系） |
| 前缀稳定 KV cache | 工具 schema/描述安装一次不重读 |

## 决策 1（已确认）：cu_* 返回纯文本化

- **直接改 cu_* 工具返回格式**（brain-link.ts + brain-save-mcp.ts 的返回组装），**screen_* 引擎不动**（程序面 CLI/e2e/观测页保留 JSON）
- 返回格式：纯文本 body + 行尾状态标记
  - 成功零开销（不附加标记）
  - 非零/失败 → 行尾 `[error: 描述]`（数据非错误）
  - 超时/截断 → 归一化标记 + 部分输出
- 示例：`{ok:true, tool:"screen_click", result:{...}, step:5}` → `screen_click ok  x=100 y=200`（**无 step——小脑无状态，动作计数多余，已去**）

## 决策 2（已拍板：方向 A——合并到 4 工具，SWE-bench 精神）

**工具数 7 → 4**（对齐 SWE-bench"工具数极少 + 每工具内多命令/自由命令 + 参数扁平"）：

| 工具 | 分工 | command（多命令/自由） | 输入形状 |
|------|------|----------------------|---------|
| **cu_act** | 动作（大脑的手） | **简短动作名**（click/type/hotkey/act/layout/perceive/...——对齐 str_replace_editor 简短动词，非 screen_* 全名）；**brain-link 内部映射层**（command 分发器：简短名 + 扁平参数 → screen-tools 引擎 tool + args 重组，引擎不动） | `{"command":"click","x":100,"y":200}`（command + 扁平参数） |
| **cu_observe** | 观察（大脑的眼睛） | 感知白名单（perceive/region/title/list/size/input_method/...） | `{"command":"region","x":100,"y":100,"width":500,"height":300}` |
| **cu_memory** | 记忆（读写） | recall / save_workflow / save_pitfall / save_audit | `{"command":"save_pitfall","content":"..."}` |
| **cu_status** | 状态/回溯 | status / trace（含 get_events 合并） | `{"command":"trace","after":123}` |
| **cu_status.status** | **任务状态**（增强，决策 3） | 返回 `phase: 环境准备\|执行\|复盘` + 环境就绪标志 + last_action + stalled（**无 step**——小脑无状态，动作计数多余，已去） | `{"command":"status"}` |

**关键设计点**：
- **command 标识操作**（对齐 SWE-bench StrReplaceEditor `{command, path, ...}`）——每个工具第一个参数 `command`，其余参数扁平无嵌套（`{command, x, y}` 而非 `{command, args:{x,y}}`）
- **映射层（command 分发器，决策 5）**：cu_act/cu_observe 的 command = **简短动作名**（click/type/hotkey/perceive/...，对齐 str_replace_editor 简短动词，非 screen_* 全名）——brain-link 内部映射层把"简短 command + 扁平参数"分发到 screen-tools 引擎对应工具（command → tool 名 + args 重组），**引擎零改动**
- **防盲改**：cu_act 操作目标须来自 cu_observe 结果（契约强制先观察再操作）
- **工具描述原语 = bash 风格**（已拍板）：只写**环境事实 + 用法指引**（陈述句），**不含"失败会怎样"元描述**（SWE-bench bash description 原语：无需转义/无网/包镜像/状态持久/用 sed 看行/避免大输出/后台任务——模型训练见过，不需要描述教它）
  - cu_act 描述示例：`执行屏幕动作。命令 = screen 操作名，参数无需转义。\n* 操作前先观察确认目标窗口（cu_observe）\n* 坐标用绝对像素（如 screen_click x=100 y=200）\n* 输入文本前确认输入法为英文\n* 状态跨调用持久\n* 避免产生大量输出`
  - **不逐命令写参数**（16 个 screen 操作全量写 = 描述过大）：模型对常用命令参数训练见过，不常用命令参数靠失败反馈修正（SWE-bench 防盲改精神）
  - **prompt 一致性**：描述定稿后逐字固定，不重写

**合并明细**（7 → 4）：
- cu_get_events + cu_trace → cu_status 的 trace command
- cu_input_method → cu_observe 的 command（input_method 是感知类）
- cu_save_workflow/pitfall/audit + cu_recall → cu_memory 的 4 command
- cu_schema → 移除/并入描述（渐进详情不再需要独立工具，命令 schema 在描述里）

## 决策 4（已拍板）：去掉 step（小脑无状态）

小脑 = 纯执行器（Step 15 确定性执行，无 LLM run、无状态机）——**动作计数 step 对无状态的小脑无意义**；大脑了解任务进度靠 phase（决策 3）就够；SWE-bench 亦无步数概念。cu_status 不再返回 step（原 ctx.hook.step 移除；stalled 检测基于注入摘要 noProgress，不依赖 step 值）。

## 决策 3（已拍板）：cu_status 增强为任务状态（大脑对自身状态的理解）

**问题**：大脑 computer-use 任务有硬前置（三分屏环境准备）——大脑不知道"环境准备状态"会跳过搭屏直接干活（实际坑："大脑怎么没有进行三分屏"）。SWE-bench 极简模式无此需求（无环境准备），"模型靠工具反馈累积"在这里不够。

**方案**：cu_status 承担**大脑任务状态**（非小脑状态）：
- 返回 `phase: 环境准备 | 执行 | 复盘` + 环境就绪标志 + last_action（上次动作结果）+ stalled（卡住）
- **phase 由确定性工程维护**（brain-link/e2e 侧状态文件，非大脑自报——自报会漂移："大脑老是认为可观测面搭好了"坑）
- 大脑每轮查 cu_status 知道"该搭屏还是该干活"

**待 design 细化**：
- phase 推进机制（决策 6 已拍板）：**惰性确定性验证**——brain-link 在 cu_status 调用时，若 phase=环境准备，用 screen_windows_list（win API 毫秒级）检查三分屏布局（终端左 x0/w640、观测中 640/w640、操作面右 1280/w1280，plan 63 坐标标准）→ 就位则自动写 phase=执行；大脑无需自报（自报会漂移）；仅 phase=环境准备时验证（进入执行后零开销）
- 执行 → 复盘：大脑输出结论 JSON（errHits）→ e2e_result 检测（现有机制）
- 环境就绪标志：三窗口三列精确坐标 + 标题匹配（终端/观测面板/VS Code），确定性 win API 非 OCR

## 输入形状（对齐 SWE-bench 扁平 JSON）

**SWE-bench/Claude Code 风格**（模型 RL 训练见过的调用形状）：
- Bash: `{"command": "npm test"}`（单参数扁平）
- StrReplaceEditor: `{"command": "str_replace", "path": "...", "old_str": "...", "new_str": "..."}`（`command` 标识操作 + 其余参数**扁平无嵌套**）

**大脑工具面**：每个工具 `{command, ...扁平参数}`——command 标识操作，参数平铺（brain-link 把扁平参数重组为 screen-tools 引擎的 args 传参，引擎不动）

**待决点（已全部拍板，2026-08-15 plan 66）**：
- [x] 4 工具命名（cu_act/cu_observe/cu_memory/cu_status）——**认可**（cu_act 动作 / cu_observe 观察 / cu_memory 记忆 / cu_status 状态）
- [x] cu_schema 移除（渐进详情并入描述）——**认可**（工具描述自包含，15 command 参数全在描述，无需独立查询工具）
- [x] "扁平 JSON 比嵌套更熟模型"为**假设**（报告已标注推断）——实施后 A/B 实测验证（同任务扁平 vs 嵌套比推理耗时/成功率）

## 迁移策略（决策 7 已拍板：一次性替换，旧会话自然失效）

- **一次性替换（硬切换）**：旧 cu_* 11 工具直接删，新 4 工具上——无新旧双轨
- **旧大脑会话自然失效**：e2e 场景 mode:new（每次新会话），旧会话不跨重构存活；brain-link 服务重启加载新工具面，旧会话继续用旧工具名会失败（可接受——本就是临时会话）
- **同步更新**：注入模板（GOAL 指令旧工具引用 → 新工具名）、brain-link.test / e2e-mcp.test（新返回结构断言）、spec/README/devlog、观测页/CLI 展示

## 后续

- 决策 7 齐 → design（4 工具描述全文/command→工具映射表/返回格式细节/brain-link 实现落点/迁移清单）→ plan → 实施

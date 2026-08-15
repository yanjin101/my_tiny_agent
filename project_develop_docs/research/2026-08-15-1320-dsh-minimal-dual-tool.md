# dsh 极简模式双工具编码调研（bash + str_replace_editor）

> 创建日期: 2026-08-15 13:20
> 场景: 大脑工具面极简重构（specs/modules/brain-tool-minimal.md）前置调研——理解 dsh（deepseek-harness）极简模式"bash + str_replace_editor 双工具编码"是什么、模型怎么用、为什么 dsv4-f 熟这个，为复用极简原语设计大脑工具面提供依据。

## 结论先行

**极简模式的双工具编码 = "bash 读/搜/执行 + str_replace_editor 精确字面量编辑"的闭环**，是 dsh 对 **Claude SWE-compatible RL agent**（SWE-bench 风格 RL 训练 agent）的部署复刻。模型只看到两个工具 + 固定 persona，工具描述与训练时逐字一致（prompt 一致性 = 模型所见即训练所见）。

## 极简模式是什么

minimal preset（`apps/cli/config/agent-presets/minimal/`）：模型只见**持久 bash + str_replace_editor** 两工具，固定 persona（"You are a helpful software engineer assistant."），无压缩、无动态上下文注入、裸本地文件系统。仓库笔记明确称其 **"Claude SWE-compatible RL agent"**——对齐 Claude Code 工具面（Bash + Edit）的 SWE-bench 风格 RL 编码 agent。

| 极简层面 | 机制 |
|---------|------|
| System prompt | persona `complete: true` 成唯一段落，任何动态上下文无法加入 |
| 工具面 | 只有 `bash(command)` + `str_replace_editor(command,path,…)` |
| 记忆 | 不挂 compaction（历史永不摘要，靠 KV cache 前缀复用） |
| 描述 | bash description = **RL 环境描述**（无网 + apt/pip 镜像 + 状态持久 + sed 看行）逐字保留 |

## str_replace_editor（精确编辑）

四命令单工具（Claude Code 早期 StrReplaceEditorTool 复刻）：

| command | 参数 | 关键行为 |
|---------|------|---------|
| `view` | path + view_range? | 文件 → 6 位宽行号纯文本；目录 → 2 层树 |
| `create` | path + file_text | 新建，已存在拒绝 |
| `str_replace` | path + old_str + new_str? | **字面量唯一替换** |
| `insert` | path + insert_line + new_str | 行后插入 |

**防盲改 = 工具自约束（非策略门）**：
- `old_str` **精确字面量匹配**（indexOf，无正则无模糊）——一个空白字符对不上就 `FS_EDIT_NOT_FOUND`
- **唯一性硬约束**：多处匹配 → 拒绝并列出行号（`FS_AMBIGUOUS_EDIT`），**无 replace_all**
- **绝对路径强制**：非绝对路径直接报错
- 结果：模型不先 `view` 就不知道确切内容 → 唯一成功路径 = 从 view 输出逐字复制 → **"先读后写"被工具契约强制**

## 持久 bash（执行/读取）

- 每 agent 一个**持久交互 shell**（cwd/env/后台任务跨调用保留）；超时/取消后 reset shell（模型未见状态不残留）
- 输出：私有标记分隔 + 行尾 `[exit code: N]`（exit 0 零开销）；截断 `<response clipped>` + 引导
- 命令免 XML 转义（`eval -- $'...'` 包装）；`stty -echo` + 私有 PS1（模型看不到命令回声/提示符）

## 双工具编码循环

```mermaid
sequenceDiagram
    participant M as 模型（dsv4-f）
    participant B as bash（执行/读取）
    participant S as str_replace_editor（编辑）
    M->>B: grep -n 定位符号 / sed 看行
    B-->>M: 匹配行 + [exit code: 0]
    M->>S: view 文件（带行号原文）
    S-->>M: 行号 + 原文
    M->>S: str_replace（old_str=从 view 逐字复制）
    S-->>M: edited successfully / FS_EDIT_NOT_FOUND（没读准）
    M->>B: 跑测试/构建
    B-->>M: [exit code: N]（0=过，非0=失败）
    M->>S: 失败 → 再 view → 再改
    Note over M: 循环直到 [exit code: 0]
```

**核心机制**：view 输出（行号+原文）与 str_replace 输入（精确字面量+唯一）的**闭环约束**——改不动 = 没读准 = 必须回去读。模型被工具契约强制走"先读后写"，不靠模型自觉。

## 为什么 dsv4-f 熟这个（训练痕迹）

- 极简组合 = **RL 训练 harness 的部署复刻**（"intended training runtime"）——部署所见 = 训练所见
- 默认模型就是 `deepseek-v4-flash`（minimal.py 默认）
- 对齐 **Claude Code 路线**（Bash + Edit），不是 codex（shell + apply_patch）
- "most trained on" 无字面表述，但设计动机层证据充分：每个选择都在对齐训练运行时（固定 persona、双工具、裸 fs-local、无压缩、RL 环境描述原样保留）

## 对本项目（大脑工具面）的相关性

1. **工具即分工强制**：读/搜/执行归 bash，写归精确编辑器——互补性由契约保证，不由模型自觉
2. **防盲改靠工具自约束**：精确匹配+唯一性拒绝让模型被迫先读——**不挂 read-before-edit 策略门**
3. **prompt 一致性**：部署时工具描述必须与训练时逐字一致——给大脑换工具面时，描述文本是训练痕迹的一部分
4. **持久 shell 是核心**：会话复用 = bash 进程复用，编码循环能跑的前提
5. **工具调用 = 扁平结构化 JSON（SWE-bench/Claude Code 风格，非命令字符串）**：Bash `{"command":"npm test"}`、StrReplaceEditor `{"command":"str_replace","path":...,"old_str":...}`——`command` 是 input 对象第一个 key 标识操作，其余参数**扁平无嵌套**。这是模型 RL 训练见过的调用形状。
6. **大脑工具面复用方向**：屏幕操作（cu_*）无法用 bash 做，但**工具描述/输入输出形状对齐 SWE-bench 扁平 JSON**（tool 标识动作 + 扁平参数，无嵌套 args；纯文本 body + 行尾状态输出；防盲改靠工具自约束）——详见 `specs/modules/brain-tool-minimal.md`

## 推断标注（非事实，待实测）

- **"模型对扁平 JSON 比嵌套 JSON 更熟"**——推断（基于"bash/StrReplaceEditor 是训练工具面，调用为扁平 JSON"的类比），**无直接证据**（dsh 无模型调用格式偏好对比数据）。待 A/B 实测验证（同任务，扁平 vs 嵌套，比模型推理耗时/成功率）。
- "most trained on" 无字面表述（explore 报告同标注）——设计动机层间接结论。

## 来源

- dsh 源码（primary）：`apps/cli/config/agent-presets/minimal/`、`packages/shell/tool-bash-persistent/src/index.ts`、`packages/fs/tool-str-replace-editor/src/index.ts`、`.agents/notes/implemented/`（2026-07-29 / 2026-08-10 / 2026-08-11 三篇）
- Claude Code 官方：`code.claude.com/docs/en/tools-reference.md`（Edit 工具 exact string replacement / 三检查）

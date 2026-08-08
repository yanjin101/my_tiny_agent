# Agent 工具使用踩坑

> 创建日期: 2026-08-04 04:20
> 场景: 开发中 agent（Kimi Code）的工具选择习惯踩坑记录——搜索/读取类操作应优先专用工具，避免 Bash 裸命令全量扫描

## Bash grep 全量扫描 node_modules 导致后台任务长时间运行

### 问题现象
用 Bash `grep -rn "..." .` 从项目根全量搜索引用，命令超时后被挂为后台任务持续运行（扫描 node_modules 体积大，长时间不结束），用户观察到"后台一直执行"误以为 check 流程有问题。

- **模块**：agent 工作流（非项目代码模块）——工具选择习惯
- **输入**：拆文档任务需要查找旧 spec 路径（`computer-use-workflow-spec`）的所有引用，确保删除文件后无悬空引用
- **输出问题**：`grep -rn ... .` 从项目根全量扫描，**node_modules 也被扫描**——`grep -v node_modules` 只过滤输出行，**不跳过目录扫描**，导致扫描量巨大、命令超时挂后台
- **根因**：有专用 Grep 工具（底层 ripgrep，自动跳过 node_modules/.git/忽略目录、输出有上限、过滤敏感文件）却选用了 Bash 裸 `grep -rn`
- **修复**：`TaskStop` 停掉后台任务；改用 Grep 工具（同一查询秒回，结果 8 处引用全部定位）
- **预防**：搜索/读取类操作的工具优先级铁律：
  - 搜索文件内容 → **Grep 工具**（自动跳过 node_modules/.git，有输出上限）
  - 读已知路径文件 → **Read 工具**
  - 按文件名找文件 → **Glob 工具**
  - Bash 只用于：管道/多步逻辑/进程管理/构建测试等真正需要 shell 语义的操作
  - 若确需 Bash 搜索，必须显式 `--exclude-dir=node_modules`（或限定目录如 `grep ... src/`），禁止裸 `grep -rn ... .`

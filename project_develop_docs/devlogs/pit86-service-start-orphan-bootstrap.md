# pit86: service start 端口预检无孤儿兜底——残留进程占端口直接报错卡壳

> 创建日期: 2026-08-14 10:37
> 场景: 端到端测试前置拉起服务时，`service start` 报 `ERR_SERVICE_PORT_BUSY`（screen-tools 8123 被 PID 3212 残留进程占用），主 agent 被迫手动 `service stop` 清理后再 start——"先清理再启动"的决策抛给了 agent。

## 现象

- `node built-in-cli/service/bin.js start` 端口预检发现占用 → 一律 `ERR_SERVICE_PORT_BUSY` 拒绝启动
- 占用者是**本项目上次崩溃残留的孤儿进程**时，本应自动清理再启动（`service stop` 的 ORPHAN_PATTERNS 孤儿兜底存在，但 `start` 侧没有）
- 主 agent 手动处理（stop → start）——把确定性环节做成了 agent 手工动作

## 根因

- `serviceStart()` 端口预检（service-manager.ts）占用即 `throw ERR_SERVICE_PORT_BUSY`，**不区分占用者身份**：
  - 占用 PID 命令行匹配 `ORPHAN_PATTERNS`（本项目残留进程指纹）→ 应自动 taskkill 再启动
  - 不匹配（外部程序真实占用）→ 才应报错
- `service stop` 已有孤儿兜底（`killOrphans` 按 ORPHAN_PATTERNS 枚举命令行匹配杀残留），但 `start` 端口预检未复用该判定——**stop 有兜底、start 没有**，不对称

## 修复（2026-08-14，agent-185，bug-fix-workflow）

- 新增 `processCommandLine(pid, io)`：PowerShell `Get-CimInstance Win32_Process` 按 PID 查 CommandLine（对齐 `killOrphans`/`pidDescendsFrom` 写法）；查不到 → null（按外部占用保守处理）
- `serviceStart()` 端口预检逐 PID 判定：
  - 命令行匹配 `ORPHAN_PATTERNS`（`new RegExp(p).test(cmdline)`，语义对齐 `-cmatch`）→ 自动 `taskkill /F /T /PID` 清理 + console.error 提示，端口释放后继续启动流程
  - 不匹配 / 查不到 → 收集进 external，全部判定完仍有外部占用 → `ERR_SERVICE_PORT_BUSY`（错误信息只列外部 PID）
  - 多个占用 PID 逐个判定：残留清理、外部报错
- 测试补 2 例：外部占用仍报 PORT_BUSY 且不触发 taskkill（原语义保留）；残留进程占用 → 自动 taskkill 并成功启动

## 预防分流

| 层 | 措施 |
|----|------|
| 🔒 check | 已有测试覆盖两分支（外部占用报错 / 残留自动清理，2 用例） |
| 📖 本 pit | 案例留档 |

## 复用价值

- 确定性工程原则：**能程序判定的环节（占用者身份 = 命令行指纹匹配）必须程序化，不把"先清理再启动"的决策抛给 agent 手工**——agent 下场 edit 状态文件/手动 taskkill 都是绕确定性机制的违规信号，说明对应 CLI 缺兜底
- 同类不对称检查：`stop` 有兜底而 `start` 没有、`cleanup` 有确定性命令而 agent 手改 state 文件——模块 CLI 的对称性（启/停、读/写）应自查

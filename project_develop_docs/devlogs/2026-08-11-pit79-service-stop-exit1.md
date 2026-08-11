# pit 79: service stop 退出码 1 无输出——killOrphans 模式误伤自身进程树（taskkill 自杀）

> 日期: 2026-08-11
> 场景: e2e-goal-closure 端到端测试（判据 G：stop 清理）——`node built-in-cli/service/bin.js stop` 连续多次 exit 1 且 0 字节输出，但服务实际被杀干净。

## 现象

- `service stop`（pid 文件在，4 服务 PID 已写入）→ exit 1 + 零输出（重定向文件 0 字节）
- 服务实际被杀干净（端口全释放 + tasklist 查无进程）——stop 功能执行了，但进程在输出前被硬杀
- `start` 同款命令 exit 0 正常

## 根因（已定位，实验对照）

- `killOrphans`（service-manager.ts）用 PowerShell `Get-CimInstance Win32_Process` 枚举 CommandLine 匹配 `ORPHAN_PATTERNS` 的进程 → `taskkill /F /T` 杀整树
- 原 `ORPHAN_PATTERNS` 含宽泛的 `agent_server`，枚举用 `-match`（**大小写不敏感**）
- **stop 命令行含 `SERVICE_AGENT_SERVER_PY` env 变量名**（含大写 `AGENT_SERVER`）→ bash 工具的 `bash -c "<整条命令>"` 进程 CommandLine 含该字符串 → `-match 'agent_server'` 匹配 → `taskkill /T /PID <bash>` 杀掉当前 bash 进程树（含 node → cmd → tsx → service-manager）→ **stop 进程被硬杀，stdout 缓冲未 flush → 0 字节输出 + 非 0 退出码**
- 实验证据链：最小复现（假服务 + 直接调 serviceStop）exit 0 → 真实服务 tsx 直跑输出 `orphans:["4416"]`（误杀 PID）→ 手动枚举确认 `-match 'agent_server'` 匹配到 bash 进程

## 修复（最小）

`service-manager.ts` killOrphans 两处：
1. `ORPHAN_PATTERNS`: `agent_server` → `openhands\.agent_server`（精确匹配服务进程 `python -m openhands.agent_server`；env 变量名 `SERVICE_AGENT_SERVER_PY` 不再匹配）
2. 枚举 `-match` → `-cmatch`（**大小写敏感**）——env 大写变量名与小写模式彻底隔离（双保险）

## 验证

- 真实场景回归：`service start`（带 SERVICE_AGENT_SERVER_PY）→ `service stop` → **exit 0 + 完整 JSON**（killed 4 服务 + `orphans:[]`）+ 端口全释放 + pid 文件删除
- service 测试 13/13 绿；全量 verify 待跑

## 预防分流

- 🔒 修复本身（模式精确化 + -cmatch）——服务进程命名不变则不会复发
- 📖 坑记录：killOrphans 枚举模式必须**精确到服务进程的实际 CommandLine**，禁止宽泛词（防 env 变量名/命令参数误伤自身进程树）；改 ORPHAN_PATTERNS 前先手动枚举验证（`Get-CimInstance ... -cmatch`）
- 📖 案例留档：本文件

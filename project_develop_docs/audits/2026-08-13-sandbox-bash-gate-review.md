# 对抗式审查报告：plan 38 沙箱门控

> 创建日期: 2026-08-13 04:10
> 场景: plan 38（沙箱门控——大脑 workspace 内文件读写 bash 放行，其他 reject）实现完成后的对抗式审查——沙箱判定逻辑 + 双端一致 + 边界处理
> 审查方式: 后台 explore 子 agent（agent-139，新实例非 resume）→ 主 agent 逐项处置 → verify 全绿
> 结论: 需修（2 🔴 + 4 🟡 + 7 💭）→ 已全部处置验证全绿

## 背景（本次实现）

大脑自治闭环需要读写自身 workspace 文件（复盘迭代），当前 Bash 无条件 reject（plan 35）——扩展沙箱门控（decideBashSandbox：文件操作白名单 + 路径 workspace 检查 + fail-closed）。方案 A（TS 单一事实源 + 生成 Python 副本）用户拍板。

## 审查发现与处置

### 🔴 阻塞（2 项，已修复）

| # | 问题 | 实测证据 | 处置 |
|---|------|---------|------|
| 🔴-1 | **`&>` 重定向家族未建模**——REDIRECT_RE 只认 `数字?+[<>]`，`&>/tmp/x` 落入位置参数分支误判 workspace 内 → 写 workspace 外放行 | `echo hi &>/tmp/x` → APPROVE（对照组 `>/tmp/x` REJECT 正确） | ✅ REDIRECT_RE 扩展 `/^(?:\d+)?[&<>]+/`（TS + Python 镜像）+ 单测（&>/&>>/>& 全 reject） |
| 🔴-2 | **`~` 波浪线未建模**——resolve 只查 `$`/反引号，`~/out` 当 workspace 内路径 → 写 HOME 放行 | `echo x > ~/out.txt` → APPROVE、`cat ~/.ssh/authorized_keys` → APPROVE | ✅ resolveSandboxPath 加 `startsWith("~")` → fail-closed（TS + Python 镜像）+ 单测 |

> 共同性质：**未建模 shell 语法 → 静默放行**（threat model = 大脑越界/手滑，但沙箱立论 = 物理隔离防越权，fail-closed 原则要求未建模语法一律拒绝）——同 class 漏判。

### 🟡 建议（4 项，已处置）

| # | 问题 | 处置 |
|---|------|------|
| 🟡-1 | 方案 A 名不副实——Python 判定逻辑是模板手写镜像（仅数据注入共享），行为漂移实证（Python 无条件 .lower vs TS win32 条件） | ✅ 补**双端行为等价测试**（生成 patch → python 执行 _bash_sandbox_decide → 8 用例与 TS 结果一致，锁双端） |
| 🟡-2 | 进程替换 `<(...)` 未建模——任意子命令执行放行 | ✅ resolveSandboxPath 加 `startsWith("(")` → fail-closed（TS + Python）+ 单测 |
| 🟡-3 | 当前状态文档 stale（AGENTS/README/openhands-client README/service README/terminology 现态描述"Bash reject"） | ✅ 委托文档同步 coder（agent-140）+ service-manager 注释主 agent 修 |
| 🟡-4 | instance_workflow 38 未闭环（待确认项/阶段表/执行记录空） | ✅ 收尾时补执行记录 + 阶段推进 |

### 💭 小改进（7 项）

1. trailing-sep workspaceRoot 全拒（fail-closed 方向，生产不触发）——记坑不修
2. 引号内 `&&`/`;` 误分割（echo "a && b" → reject）——fail-closed 代价，design 边界登记
3. MSYS 路径模型不匹配（/d/learn 在 Windows resolve 异常 → 过度拦截，方向安全）——记录
4. symlink 逃逸（Windows 默认无符号链接权限，低风险）——记坑不修
5. heredoc `<<EOF` 当候选路径（无害——heredoc 是数据）——语义注释
6. TS extractBashCommand 不覆盖 title/raw_input（运行时靠 Python，按设计可接受）——docstring 明示
7. spec 落地登记拆分表缺 `||`——补一词（approval-gate.md 同步）

## 处置验证

- approval-gate 测试 47 passed（原 43 + &>×3 + ~×2 + 进程替换×2 + 双端等价×1）——含双端行为等价（Python 副本与 TS 判定源 8 用例一致）
- typecheck 两 tsconfig 通过 + `npm run verify --strict` 全绿（check 25 项 0 错误）
- no-user-path 修复（coder 注释 `D:/ws` 示例 → 通用表述）

## 遗留（非本轮阻塞）

1. 方案 A 的"逻辑单源"完全化（TS 逻辑 → AST/模板生成 Python）——当前是"数据单源 + 判定镜像 + 行为等价测试锁"（测试保证一致，生成器完全化后续）
2. 集成验证（验收 7：大脑会话 bash 写 workspace 内 approve / 外 reject）——需 agent-server 重启 + 大脑会话实测（环境依赖）

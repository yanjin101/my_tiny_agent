# Plan: TMA1 集成
> 场景: 制定 TMA1 集成实施计划

> 状态：待实施

## 变更范围

### 新增文件
| 文件 | 内容 |
|------|------|
| `~/.tma1/` | TMA1 安装目录（含二进制、配置、数据） |

### 修改文件
| 文件 | 改动 |
|------|------|
| `~/.kimi-code/config.toml` | 追加 5 个 [[hooks]] 条目 |

### 不改动
- mypi 的 `src/` — 不修改任何代码
- mypi 的 `profiles/` — 不修改角色定义
- mypi 的 `AGENTS.md` — TMA1 是外部工具，与项目管理无关

## 分步执行

### Step 1: 安装 TMA1

```powershell
# 下载安装脚本执行
irm https://tma1.ai/install.ps1 | iex
```

预期结果：
- `~/.tma1/bin/tma1-server.exe` 存在
- `~/.tma1/hooks/tma1-hook.ps1` 存在
- `tma1-server` 可执行

验证：`ls ~/.tma1/bin/`

### Step 2: 启动 TMA1 服务

```powershell
tma1-server
```

预期结果：
- 服务监听 `http://127.0.0.1:14318`
- 浏览器打开显示仪表盘

验证：`curl http://127.0.0.1:14318`

后台启动：
```powershell
Start-Process -WindowStyle Hidden tma1-server
```

### Step 3: 配置 Kimi Code hook

编辑 `~/.kimi-code/config.toml`，在末尾追加：

```toml
[[hooks]]
event = "SessionStart"
command = "~/.tma1/hooks/tma1-hook.ps1"

[[hooks]]
event = "UserPromptSubmit"
command = "~/.tma1/hooks/tma1-hook.ps1"

[[hooks]]
event = "PostToolUse"
command = "~/.tma1/hooks/tma1-hook.ps1"

[[hooks]]
event = "Stop"
command = "~/.tma1/hooks/tma1-hook.ps1"
```

### Step 4: 验证集成

1. 重启 Kimi Code 新会话
2. TMA1 仪表盘显示：
   - SessionStart 事件到达
   - PostToolUse 记录工具调用
   - UserPromptSubmit 注入 context
3. 故意重复搜索同一个错误拼写 3 次 → TMA1 应检测到异常

## 验证清单

- [ ] `tma1-server` 启动，localhost:14318 可达
- [ ] Kimi Code config.toml hook 配置正确
- [ ] 新会话中 PostToolUse 事件出现在 TMA1 仪表盘
- [ ] Stop 门控测试：触发异常后 Agent 被 block
- [ ] fail-open 测试：停止 TMA1 后 Agent 正常运行

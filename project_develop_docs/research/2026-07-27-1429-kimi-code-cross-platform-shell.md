# 调研：kimi-code 的跨平台 Shell 执行模式
> 场景: 调研 kimi-code 的跨平台 Shell 执行模式

> 时间：2026-07-27
> 来源：`~/agent/kimi-code/packages/`

## 问题

mypi 的 `git-context.ts` 在构造 shell 命令字符串时使用了 Windows 风格的 `2>nul` 重定向：

```ts
execSync(`"${shellPath}" -c "git ${args}"`, ...)
// args 中包含 "rev-parse --is-inside-work-tree 2>nul"
```

这在 Git Bash 中执行时有问题：
- Git Bash 是 POSIX shell，不认识 `NUL` 设备
- `2>nul` 会被解释为重定向到名为 `nul` 的文件
- 结果：在项目根目录创建了一个名为 `nul` 的空文件

## kimi-code 的做法

kimi-code 的跨平台执行方案拆成三层来看。

### 1. Kaos 抽象层（执行环境抽象）

**位置**：`packages/kaos/src/`

Kaos（Kimi Agent Operating System）是核心抽象层，定义统一的执行环境接口。关键实现 `LocalKaos`：

- 跨平台 spawn 选项通过 `buildLocalSpawnOptions()` 集中处理
- **不通过 shell 执行命令** — `exec()` 接收 argv 数组，直接用 `spawn(command, restArgs, options)` 执行
- 这样做的好处：**不需要 shell 重定向**，也就不存在 `nul` vs `/dev/null` 的问题

### 2. 环境检测（shell 路径发现）

**位置**：`packages/kaos/src/environment.ts`

`detectEnvironment()` 在启动时确定操作系统和 shell：
- `resolveOsKind(platform)`：`'win32'` → `'Windows'`
- **Windows 专有逻辑** `locateWindowsGitBash()`：
  1. 检查 `KIMI_SHELL_PATH` 环境变量覆盖
  2. 在 PATH 中找 `git.exe`，反向推断 Git 安装目录，定位 `<git-root>/bin/bash.exe`
  3. 回退到硬编码路径 `C:\Program Files\Git\bin\bash.exe`
- **非 Windows**：依次查找 `/bin/bash` → `/usr/bin/bash` → `/usr/local/bin/bash`

### 3. Git 上下文收集（正确做法）

**位置**：`packages/agent-core/src/session/git-context.ts`

kimi-code 的 `collectGitContext()` **完全不构造 shell 命令字符串**，而是通过 Kaos 的 `exec()` 传递 argv：

```ts
// 通过 spawn(argv)，无 shell
async function runGit(kaos: Kaos, cwd: string, args: readonly string[]) {
  let proc = await kaos.exec('git', '-C', cwd, ...args);
  // 读取 stdout/stderr，等待退出...
}

// 调用示例：
const revParse = await runGit(kaos, cwd, ['rev-parse', '--is-inside-work-tree']);
// 而不是：exec(`git rev-parse --is-inside-work-tree 2>nul`)
```

**优点**：
- `kaos.exec(...)` 底层走 `spawn('git', ['-C', cwd, ...args])`，不经过 shell
- 没有 shell 重定向，没有跨平台 shell 语法差异
- 失败检测直接看 `exitCode` 和 `stderr` 文本

### 4. Bash 工具中的 NUL 重写（fallback 方案）

**位置**：`packages/agent-core/src/tools/builtin/shell/bash.ts`

当必须通过 shell 字符串执行命令时，kimi-code 提供了 `rewriteWindowsNullRedirect()`：

```ts
const WINDOWS_NUL_REDIRECT = /(\d?&?>+\s*)[Nn][Uu][Ll](?=\s|$|[|&;)\n])/g;

function rewriteWindowsNullRedirect(command: string): string {
  return command.replace(WINDOWS_NUL_REDIRECT, '$1/dev/null');
}
```

- 正则匹配 `>` / `2>` / `&>` 后跟 `nul`（不区分大小写）
- 只匹配作为**关键字**的 `nul`（后面跟空白/行尾/管道等），不会误伤 `nul.txt`、`nullable`
- 在 `execution()` 中调用：`const command = isWindowsBash ? rewriteWindowsNullRedirect(args.command) : args.command;`

### 5. 其他模式

| 模式 | kimi-code 做法 |
|------|---------------|
| 进程终止 | `isWindows ? taskkill /T /F : process.kill(-pid)` |
| 登录 shell PATH | Windows 上跳过，POSIX 上通过 `$SHELL -l -c env` 补充 |
| `/dev/null` 参数 | Git for Windows 的 `git.exe` 认识 `/dev/null` 参数（内部映射到 NUL） |

## 对 mypi 的修复建议

### 核心问题

mypi 当前做法是构造 shell 命令字符串（如 `` execSync(`"${shellPath}" -c "git ${args}"`) ``），引入了 shell 语法跨平台问题。

### 方案 A（推荐）：走 argv 路线，不经过 shell

参考 kimi-code 的 `runGit()` 模式：

```ts
// 改造前：经过 shell，需要处理重定向语法
function gitCmd(args: string) {
  return execSync(`"${shellPath}" -c "git ${args}"`, ...);
}

// 改造后：用 spawn(argv)，无 shell
function runGit(cwd: string, args: string[]): GitResult {
  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (c) => stdout += c);
    child.on('close', (code) => resolve({ exitCode: code, stdout }));
  });
}
```

完全不经过 shell，没有任何重定向语法，全平台一致。

### 方案 B（修修补补）：应用 NUL 重写

如果暂时不能改整个架构，至少做 `nul` → `/dev/null` 替换：

```ts
const WINDOWS_NUL_REDIRECT = /(\d?&?>+\s*)[Nn][Uu][Ll](?=\s|$|[|&;)\n])/g;
function rewriteNullRedirect(command: string): string {
  return command.replace(WINDOWS_NUL_REDIRECT, '$1/dev/null');
}
```

但这只是治标。

### 方案 C：if-else 分支（不推荐）

```ts
const nullDevice = process.platform === 'win32' ? 'nul' : '/dev/null';
```

注意：如果底层 exec 走的是 Git Bash（`bash -c "..."`），`nul` 仍然是错的。
只有确切知道底层 shell 是什么才安全，不推荐。

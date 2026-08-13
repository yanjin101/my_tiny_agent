# pit85: Windows .cmd shim 直连报 ENOENT 而非 EINVAL（spawnCompat 误判命令不存在）

> 创建日期: 2026-08-14 09:50
> 场景: plan 48（workflow step 类型化）验证时，`workflow run --file develop --step orient` 在 Git Bash 下报 `ERR_WORKFLOW_JUDGE_FAILED: cmd 不可执行: npm ...: spawnSync npm ENOENT`——develop.md 的 design/test/verify 三个 `cmd:` 判据在生产入口全部触发。

## 现象

- workflow `cmd:` 判据（`npm run check -- --strict` 等）在 Windows/Git Bash 下报 ENOENT fatal 穿透，判据永远不绿
- 单测未暴露（cmd 判据测试用 `node -e` 直连，无 shim 问题）

## 根因

- Windows 下 npm 的 shim 只有 `npm.cmd`（无 `npm.exe`——`/c/Program Files/nodejs/` 下验证）
- Node `spawnSync('npm')` 直连报 **ENOENT**（不是 EINVAL——EINVAL 是"无 shell spawn 的典型错误"，ENOENT 是"可执行文件不存在"）
- judge-engine `spawnCompat` 只对 `EINVAL` 兜底 `cmd /c` → ENOENT 被误判"命令不存在" → fatal 穿透

## 修复（2026-08-14，agent-172）

- `spawnCompat` 兜底条件扩展：`EINVAL || (ENOENT && hasCmdShimOnPath(cmd))`
- `hasCmdShimOnPath`：按 `path.delimiter` 拆 PATH，`existsSync` 查 `{cmd}.cmd` / `{cmd}.bat`
- ENOENT + shim 存在（npm 场景）→ `cmd /c` 兜底；ENOENT + 无 shim（真命令不存在）→ 保持异常穿透
- 修复注释：**shim 存在 ≠ 命令不存在——直连 ENOENT 不能直接判定命令不存在**

## 预防分流

| 层 | 措施 |
|----|------|
| 🔒 check | 已有测试（mock spawn ENOENT + PATH shim → 兜底；无 shim → 穿透——2 用例） |
| 📖 代码注释 | spawnCompat 函数注释（坑号语义：Windows .cmd shim ENOENT 需查 PATH 区分 shim 存在） |
| 📖 本 pit | 案例留档 |

## 复用价值

- 凡"spawn 外部命令"的模块（judge-engine cmd 判据、capability KimiProvider spawn kimi 等）都可能撞 Windows shim 坑——kimi 是 exe 不受影响，但 npm/npx/gh 等 .cmd shim 命令在 Windows 下 spawn 都要考虑 `hasCmdShimOnPath` 式兜底

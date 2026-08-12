# 坑 79: trace-recorder mkdir EEXIST（recursive mkdir 并发/Windows 竞态）

> 创建日期: 2026-08-12 09:30
> 场景: plan 32 e2e 重测回归（verify --strict）时测试日志暴露——trace-recorder writeSpan 的 `mkdirSync(dir, {recursive:true})` 在 Windows 抛 `EEXIST: file already exists, mkdir`。

## 现象

```
[trace-recorder] span 写入失败: Error: EEXIST: file already exists, mkdir '...\traces\conversations'
```

- **模块**: `src/openhands-client/trace-recorder.ts` writeSpan
- **输入**: 连续两次落盘 span（同一目录）
- **输出问题**: recursive mkdir 第二次调用抛 EEXIST——目录已存在应幂等，Windows 上 Node 的 `mkdirSync recursive` 在目录已存在时仍可能抛 EEXIST（并发/多次调用竞态）
- **影响**: warn 不冒泡（TraceRecorder 失败隔离设计兜住），测试仍绿，但每次落盘刷 warn + 有丢失该 span 的风险

## 根因

`mkdirSync(dir, { recursive: true })` 在目录已存在时的幂等性在 Windows 上不可靠（Node 已知行为：并发创建同一目录时抛 EEXIST）。代码假设 recursive 一定幂等，没做 EEXIST 容错。

## 修复

`writeSpan` 内 mkdirSync 包 try/catch：EEXIST 视为目录已就绪继续；其他错误重新抛出走外层 warn。

## 预防（分流）

- ✅ 已修复：EEXIST 容错（代码内注释 + 坑号）
- 📖 编码纪律候选：recursive mkdir 之后不做存在性假设；Windows 上目录创建要容忍 EEXIST（与 `appendFileSync` 的 'a' 模式同思路——存在即继续）

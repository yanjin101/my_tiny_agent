// =============================================================================
// src/screen-mcp/types.ts — 模块级类型单一事实源（module-structure 兼容入口）
// 实际类型定义在 src/screen-mcp/src/types.ts（参考源独立包结构：bin/ + src/，
//   移植保留），本文件 re-export 以满足项目 check「src/{module}/ 必须有 types.ts」。
// =============================================================================

export * from "./src/types.ts";

/**
 * src/helpers/types.ts — helpers 工具模块核心类型
 *
 * 类型先于实现：helpers 提供的工具函数契约。
 */

/** 项目根解析函数 — 从 cwd 向上查找含 AGENTS.md 的目录 */
export type ProjectRootResolver = (cwd?: string) => string | null;

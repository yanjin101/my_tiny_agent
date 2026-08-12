import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ProjectRootResolver } from "./types.ts";

/** 从当前工作目录向上查找项目根（含 AGENTS.md 的目录） */
export const getProjectRoot: ProjectRootResolver = (cwd?: string) => {
  const start = cwd ?? process.cwd();
  let current = start;
  while (true) {
    if (existsSync(join(current, "AGENTS.md"))) return current;
    const parent = join(current, "..");
    if (parent === current) return null;
    current = parent;
  }
};

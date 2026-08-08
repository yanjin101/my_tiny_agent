/**
 * src/hooks/loader.ts — hook 声明解析器与目录扫描器（v2）
 *
 * 扫描 `.agents/skills/mypi-hooks/{name}/hook.md`，判别 hook 类型：
 * - 含 install.mjs → kimi-code 外部 hook，跳过（由 kimi-code 运行时驱动）
 * - 含 handler.mjs → mypi 内部 hook，加载（由 src/hooks bridge 驱动）
 * - 两者皆无 → 纯文档目录，报 ERR_HOOK_HANDLER_MISSING（不是 hook，是 skill）
 *
 * hook.md 格式（v2）：
 * ```markdown
 * # Hook: <名称>
 * ## On
 * <event_name> [pattern[@field]]
 * ## Observe
 * <观察行为描述>
 * ## SideEffect
 * <handler 副作用说明>
 * ```
 */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";

import type { Hook, HookLoadResult, HookError, Matcher } from "./types.ts";
import { isValidEvent, COMPAT_EVENT_NAMES } from "./events.ts";

// =============================================================================
// 正则模式
// =============================================================================

const NAME_RE = /^#\s*Hook:\s*(.+)\s*$/im;

/**
 * 提取 `## <heading>` 节的内容（到下一个 `## ` 标题或文件尾）。
 * 按行扫描，避免 multiline 正则 `$` 匹配行尾导致的提前截断（v3 修复：
 * 旧 ON_RE/OBSERVE_RE 的 `|$` 在 m 标志下匹配任意行尾，多行内容只捕获第一行）。
 */
function extractSection(content: string, heading: string): string {
  const lines = content.split("\n");
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^##\s+([\w]+)/);
    if (m && m[1].toLowerCase() === heading.toLowerCase()) {
      start = i + 1;
      break;
    }
  }
  if (start < 0) return "";
  const body: string[] = [];
  for (let i = start; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join("\n").trim();
}

/** AgentEvent 中可被 matcher 匹配的字符串字段名 */
const MATCHABLE_FIELDS = new Set([
  "toolName",
  "content",
  "tokenType",
  "result",
  "message",
]);

// =============================================================================
// On 节解析
// =============================================================================

/**
 * 解析 `## On` 节的所有行（每行一个事件声明）。
 * 每行格式：`<event>` 或 `<event> <pattern>` 或 `<event> <pattern>@<field>`
 *
 * 例：
 * - `tool_execution_start`
 * - `tool_execution_start .*Bash.*`
 * - `tool_execution_start .*Bash.*@toolName`
 * - 多行：`turn_start` + `turn_end`（trace hook 订阅多个事件）
 *
 * field 识别规则：从右往左找最后一个 `@`，若其右侧恰好是已知的可匹配
 * 字段名（toolName/content/tokenType/result/message），则视为 field；
 * 否则整个字符串当作 pattern。
 *
 * MVP 范围：仅支持 typed 事件名（`*` wildcard 会因 isValidEvent 校验而报
 * ERR_HOOK_UNKNOWN_EVENT，属预期行为——wildcard 不采用）。
 */
export function parseOnLine(line: string): { event: string; matcher?: Matcher } {
  const parts = line.trim().split(/\s+/);
  const event = parts[0];
  if (parts.length < 2) {
    return { event };
  }

  const raw = parts.slice(1).join(" ");
  const atIndex = raw.lastIndexOf("@");
  const candidateField = atIndex >= 0 ? raw.slice(atIndex + 1) : "";

  if (atIndex >= 0 && candidateField && MATCHABLE_FIELDS.has(candidateField)) {
    return {
      event,
      matcher: { pattern: raw.slice(0, atIndex), field: candidateField },
    };
  }
  return { event, matcher: { pattern: raw } };
}

/**
 * 解析 hook.md 的 `## On` 节为事件声明列表（v3：支持多事件，每行一个）。
 *
 * @param content  hook.md 全文
 * @returns        事件声明列表（按行序；空节返回 []）
 */
export function parseOnSection(content: string): { event: string; matcher?: Matcher }[] {
  const section = extractSection(content, "On");
  if (!section) return [];
  return section
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => parseOnLine(l));
}

// =============================================================================
// 解析函数
// =============================================================================

/**
 * 解析 .hook.md 文件内容为 Hook 对象。
 *
 * @param filePath  hook.md 文件的完整路径
 * @returns         结构化 Hook 对象（handlerPath 取同目录 handler.mjs）
 * @throws HookError 解析失败时抛出
 */
export function parseHookFile(filePath: string): Hook {
  if (!existsSync(filePath)) {
    const err: HookError = {
      code: "ERR_HOOK_FILE_NOT_FOUND",
      message: `Hook 文件不存在: ${filePath}`,
      path: filePath,
    };
    throw err;
  }

  const content = readFileSync(filePath, "utf-8").trim();

  if (!content) {
    const err: HookError = {
      code: "ERR_HOOK_INVALID_FORMAT",
      message: `Hook 文件内容为空: ${filePath}`,
      path: filePath,
    };
    throw err;
  }

  // 提取 name
  const nameMatch = content.match(NAME_RE);
  if (!nameMatch) {
    const err: HookError = {
      code: "ERR_HOOK_INVALID_FORMAT",
      message: `缺少 "# Hook: <名称>" 头部: ${filePath}`,
      path: filePath,
    };
    throw err;
  }
  const name = nameMatch[1].trim();

  // 提取 event + matcher（v3：On 节多行取第一行作为 Hook.event；多事件展开在 loadHooks）
  const onList = parseOnSection(content);
  if (onList.length === 0) {
    const err: HookError = {
      code: "ERR_HOOK_INVALID_FORMAT",
      message: `缺少 "## On" 节: ${filePath}`,
      path: filePath,
    };
    throw err;
  }
  const { event: eventName, matcher } = onList[0];

  if (!isValidEvent(eventName) && !COMPAT_EVENT_NAMES.has(eventName)) {
    const err: HookError = {
      code: "ERR_HOOK_UNKNOWN_EVENT",
      message: `未知事件名 "${eventName}"（文件: ${filePath}）`,
      event: eventName,
    };
    throw err;
  }

  // 提取 Observe / SideEffect（v3：按行提取，支持多行内容）
  const observe = extractSection(content, "Observe");
  const sideEffect = extractSection(content, "SideEffect");

  return {
    name,
    event: eventName as Hook["event"],
    matcher,
    observe,
    sideEffect,
    sourcePath: filePath,
    handlerPath: join(dirname(filePath), "handler.mjs"),
  };
}

/**
 * 从目录加载所有 mypi 内部 hook。
 *
 * 目录结构约定：`{dir}/{hookName}/hook.md`（每个 hook 一个子目录）。
 * - 子目录含 install.mjs → kimi-code 外部 hook，计入 skipped
 * - 子目录含 handler.mjs → 内部 hook，解析加载
 * - 两者皆无 → 纯文档目录，计入 errors（ERR_HOOK_HANDLER_MISSING）
 *
 * @param dir  hook 目录路径（.agents/skills/mypi-hooks）
 * @returns    HookLoadResult（hooks / errors / skipped）
 */
export function loadHooks(dir: string): HookLoadResult {
  const result: HookLoadResult = { hooks: [], errors: [], skipped: [], compatible: [] };

  if (!existsSync(dir)) {
    return result;
  }

  const entries = readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const hookDir = join(dir, entry.name);
    const hookMdPath = join(hookDir, "hook.md");

    // kimi-code 外部 hook（有 install.mjs）→ 跳过
    if (existsSync(join(hookDir, "install.mjs"))) {
      result.skipped.push({
        path: hookDir,
        reason: "kimi-code 外部 hook（含 install.mjs），由 kimi-code 运行时驱动",
      });
      continue;
    }

    // 无 hook.md → 报错
    if (!existsSync(hookMdPath)) {
      result.errors.push({
        path: hookDir,
        message: `缺少 hook.md（目录: ${hookDir}）`,
      });
      continue;
    }

    // 无 handler.mjs → 纯文档目录，不是 hook
    if (!existsSync(join(hookDir, "handler.mjs"))) {
      const err: HookError = {
        code: "ERR_HOOK_HANDLER_MISSING",
        message: `纯文档目录不是 hook: ${hookDir}（需要 handler.mjs，或移出为 skill）`,
        path: hookDir,
      };
      result.errors.push({ path: hookDir, message: err.message });
      continue;
    }

    try {
      const base = parseHookFile(hookMdPath);
      // v3：On 节多事件 → 展开为多个 Hook 记录（同名同 handler，不同 event）
      const events = parseOnSection(readFileSync(hookMdPath, "utf-8"));
      const emit = (h: Hook): void => {
        // 双端兼容 hook（On 声明 kimi-code 事件）→ compatible，由 compat 映射层驱动
        if (COMPAT_EVENT_NAMES.has(h.event)) result.compatible.push(h);
        else result.hooks.push(h);
      };
      if (events.length <= 1) {
        emit(base);
      } else {
        for (const e of events) {
          if (!isValidEvent(e.event) && !COMPAT_EVENT_NAMES.has(e.event)) {
            const err: HookError = {
              code: "ERR_HOOK_UNKNOWN_EVENT",
              message: `未知事件名 "${e.event}"（文件: ${hookMdPath}）`,
              event: e.event,
            };
            result.errors.push({ path: hookMdPath, message: err.message });
            continue;
          }
          emit({ ...base, event: e.event as Hook["event"], matcher: e.matcher });
        }
      }
    } catch (err) {
      if (err && typeof err === "object" && "code" in err) {
        result.errors.push({
          path: hookMdPath,
          message: (err as HookError).message,
        });
      } else {
        result.errors.push({
          path: hookMdPath,
          message: `未知错误: ${String(err)}`,
        });
      }
    }
  }

  return result;
}

/**
 * 验证 Hook 对象是否合法。
 *
 * @param hook  Hook 对象
 * @returns     { valid, errors } 验证结果
 */
export function validateHook(hook: Hook): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!hook.name.trim()) {
    errors.push("name 不能为空");
  }
  if (!isValidEvent(hook.event)) {
    errors.push(`未知事件: ${hook.event}`);
  }
  if (!hook.observe.trim()) {
    errors.push("observe（## Observe）不能为空");
  }
  if (!hook.handlerPath.trim()) {
    errors.push("handlerPath 不能为空");
  }

  return { valid: errors.length === 0, errors };
}

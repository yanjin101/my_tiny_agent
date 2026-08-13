// =============================================================================
// src/workflow/workflow-loader.ts — workflow 声明加载器
// 读 workflows/*.md：frontmatter meta（name/description）+ body 步骤块（## step: {id}）
//   → WorkflowDeclaration（meta 只 shape 校验永不求值；body = 声明式控制流，非自由 JS）
// frontmatter 解析 = 轻量 YAML 标量子集（仿 capability runtime/capability-loader 风格，独立实现
//   ——workflow 不 import capability runtime/，只 import services + types，plan 44 模块边界）
// shape 校验：type 合法（self/delegate，缺省 = delegate）/ capability（delegate 必填，self 不能出现）/
//   task 必填 / pass 必填（fail 与 pass 不能都缺）/ self 必须有 judge（纯门禁依赖判据）/ next 引用存在 /
//   retry 为正整数 / judge 前缀合法 / 步骤 id 唯一
// =============================================================================

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { StepJudge, StepType, WorkflowDeclaration, WorkflowStep } from "./types.ts";

/** 默认 workflow 声明目录（模块内 workflows/） */
export const DEFAULT_WORKFLOWS_DIR = join(import.meta.dirname, "workflows");

/** frontmatter 分隔行（`---`） */
const FM_DELIMITER = /^---\s*$/;

/** 步骤块标题（`## step: {id}`） */
const STEP_HEADING_RE = /^##\s+step:\s*([^\s#]+)/;

// -----------------------------------------------------------------------------
// 轻量 frontmatter 解析（标量子集：key: value + 引号 + 行内注释——meta 只需 name/description）
// -----------------------------------------------------------------------------

/** 解析单行值：剥引号 + 行内注释（仅未引号包裹时剥 ` #` 之后部分） */
function parseScalar(raw: string): string {
  let value = raw.trim();
  if (!/^["']/.test(value)) {
    const hashIdx = value.indexOf(" #");
    if (hashIdx !== -1) value = value.slice(0, hashIdx).trimEnd();
  }
  if (value.length >= 2 && (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  return value;
}

/** 解析 frontmatter 文本 → 扁平标量键值 */
function parseFrontmatter(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    if (key.length === 0) continue;
    result[key] = parseScalar(trimmed.slice(colonIdx + 1));
  }
  return result;
}

// -----------------------------------------------------------------------------
// 步骤块解析
// -----------------------------------------------------------------------------

/** 解析 inputs 列表（`- inputs: [路径1, 路径2]` 逗号分隔；shape 校验：元素非空字符串，`[]` 空列表合法；尾随 ` #` 行内注释剥除；元素剥首尾引号——`'`/`"` 包裹时剥，路径含空格可显式写引号） */
function parseInputsList(raw: string, source: string): string[] {
  let value = raw.trim();
  if (!value.startsWith('"')) {
    const hashIdx = value.indexOf(" #");
    if (hashIdx !== -1) value = value.slice(0, hashIdx).trimEnd();
  }
  if (!value.startsWith("[") || !value.endsWith("]")) {
    throw new Error(`${source}: inputs 格式非法（${value}）——应为 [路径1, 路径2] 逗号分隔列表`);
  }
  const inner = value.slice(1, -1).trim();
  if (inner.length === 0) return []; // `[]` 空列表 = 未声明（等价不写）
  // 元素剥首尾引号（与 parseScalar 剥引号逻辑一致：`'`/`"` 首尾成对包裹时剥）——空元素过滤在剥后保持（`""` 剥后为空 → 报非法）
  const items = inner.split(",").map((s) => {
    let el = s.trim();
    if (el.length >= 2 && ((el.startsWith('"') && el.endsWith('"')) || (el.startsWith("'") && el.endsWith("'")))) {
      el = el.slice(1, -1);
    }
    return el;
  });
  if (items.some((s) => s.length === 0)) {
    throw new Error(`${source}: inputs 列表元素必须是非空字符串（收到 ${value}）`);
  }
  return items;
}

/** 解析 judge 表达式（file:/grep:/cmd:/judge: 前缀格式） */function parseJudge(raw: string, source: string): StepJudge {
  const expr = raw.trim();
  if (expr.startsWith("file:")) {
    const path = expr.slice("file:".length).trim();
    if (path.length === 0) throw new Error(`${source}: judge file 判据缺少路径（file: <相对路径>）`);
    return { kind: "file", path };
  }
  if (expr.startsWith("grep:")) {
    const rest = expr.slice("grep:".length).trim();
    // pattern 与 path 以最后一个空格切分（path 一般无空格；pattern 可为 regex 子串，引号包裹剥引号）
    const lastSpace = rest.lastIndexOf(" ");
    if (lastSpace === -1) throw new Error(`${source}: judge grep 判据需两个参数（grep: <pattern> <path>）`);
    const pattern = parseScalar(rest.slice(0, lastSpace));
    const path = rest.slice(lastSpace + 1).trim();
    if (pattern.length === 0 || path.length === 0) {
      throw new Error(`${source}: judge grep 判据需两个参数（grep: <pattern> <path>）`);
    }
    return { kind: "grep", pattern, path };
  }
  if (expr.startsWith("cmd:")) {
    const command = expr.slice("cmd:".length).trim();
    if (command.length === 0) throw new Error(`${source}: judge cmd 判据缺少命令（cmd: <命令>）`);
    return { kind: "cmd", command };
  }
  if (expr.startsWith("judge:")) {
    const capability = expr.slice("judge:".length).trim();
    if (capability.length === 0) throw new Error(`${source}: judge 判据缺少 capability（judge: <capability>）`);
    return { kind: "judge", capability };
  }
  throw new Error(`${source}: judge 表达式前缀非法（${expr}）——只支持 file:/grep:/cmd:/judge:`);
}

/** 解析单段 pass/fail（`pass → next(id)` / `pass → done` / `fail → retry(N)` / `fail → abort`） */
function parseBranch(segment: string, source: string): { pass?: WorkflowStep["pass"]; next?: string; fail?: WorkflowStep["fail"] } {
  const text = segment.trim();
  const result: { pass?: WorkflowStep["pass"]; next?: string; fail?: WorkflowStep["fail"] } = {};
  if (text.startsWith("pass →")) {
    const rest = text.slice("pass →".length).trim();
    const nextMatch = rest.match(/^next\(([^)]+)\)/);
    if (nextMatch !== null) {
      result.pass = "next";
      result.next = nextMatch[1]!.trim();
    } else if (rest === "done") {
      result.pass = "done";
    } else {
      throw new Error(`${source}: pass 分支格式非法（${segment}）——应为 pass → next(<id>) 或 pass → done`);
    }
    return result;
  }
  if (text.startsWith("fail →")) {
    const rest = text.slice("fail →".length).trim();
    const retryMatch = rest.match(/^retry(?:\((\d+)\))?/);
    if (retryMatch !== null) {
      result.fail = {
        action: "retry",
        ...(retryMatch[1] !== undefined ? { retries: Number(retryMatch[1]) } : {}),
      };
      // 容忍 `retry(N) → abort` 后缀（耗尽后 abort 是默认语义，显式写出无妨）
      return result;
    }
    if (rest === "abort") {
      result.fail = { action: "abort" };
      return result;
    }
    throw new Error(`${source}: fail 分支格式非法（${segment}）——应为 fail → retry(N) 或 fail → abort`);
  }
  throw new Error(`${source}: 分支段格式非法（${segment}）——应以 pass → 或 fail → 开头`);
}

/** 解析一个步骤块（块内全部 `- key: value` 行 + 分支行） */
function parseStepBlock(id: string, lines: string[], source: string): WorkflowStep {
  let type: StepType | undefined;
  let capability: string | undefined;
  let task: string | undefined;
  let inputs: string[] | undefined;
  let judge: StepJudge | undefined;
  let judgeTimeoutMs: number | undefined;
  let pass: WorkflowStep["pass"] | undefined;
  let next: string | undefined;
  let fail: WorkflowStep["fail"] | undefined;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    if (!trimmed.startsWith("- ")) continue; // 非列表项（说明文本）跳过
    const content = trimmed.slice(2).trim();
    if (content.length === 0) continue;

    if (content.startsWith("type:")) {
      // plan 48：步骤类型 self/delegate（缺省 = delegate——向后兼容存量声明）
      const raw = parseScalar(content.slice("type:".length));
      if (raw !== "self" && raw !== "delegate") {
        throw new Error(`${source}: 步骤 ${id} 的 type 非法（${raw}）——只支持 self/delegate（缺省 = delegate）`);
      }
      type = raw;
      continue;
    }
    if (content.startsWith("capability:")) {
      capability = parseScalar(content.slice("capability:".length));
      continue;
    }
    if (content.startsWith("task:")) {
      task = parseScalar(content.slice("task:".length));
      continue;
    }
    if (content.startsWith("inputs:")) {
      inputs = parseInputsList(content.slice("inputs:".length), source);
      continue;
    }
    if (content.startsWith("judge:")) {
      judge = parseJudge(content.slice("judge:".length), source);
      continue;
    }
    if (content.startsWith("judge-timeout-ms:")) {
      // 步骤级 cmd 判据统一超时（毫秒，可选——所有 cmd 判据生效；缺省 judge-engine 60s）
      const raw = parseScalar(content.slice("judge-timeout-ms:".length));
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`${source}: 步骤 ${id} 的 judge-timeout-ms 非法（${raw}）——必须为正整数毫秒（如 300000）`);
      }
      judgeTimeoutMs = parsed;
      continue;
    }
    if (content.includes("pass →") || content.includes("fail →")) {
      // 分支行：单行合写（`pass → next(design) / fail → retry(3)`）或分离行
      for (const segment of content.split(" / ")) {
        const branch = parseBranch(segment, source);
        if (branch.pass !== undefined) pass = branch.pass;
        if (branch.next !== undefined) next = branch.next;
        if (branch.fail !== undefined) fail = branch.fail;
      }
      continue;
    }
    // 其它键（description 等）——容忍，不参与执行
  }

  // shape 校验（fail 与 pass 不能都缺——pass 必填）
  // plan 48：type 分流校验——self 纯门禁（capability 不能出现 + judge 必填——纯门禁依赖判据）；
  // delegate（或缺省）委派步骤（capability 必填——向后兼容存量声明）
  const stepType = type ?? "delegate";
  if (stepType === "self") {
    if (capability !== undefined && capability.length > 0) {
      throw new Error(`${source}: 步骤 ${id} 是 self（纯门禁）不应声明 capability（${capability}）——self 步骤只跑判据不委派`);
    }
    if (judge === undefined) {
      throw new Error(`${source}: 步骤 ${id} 是 self（纯门禁）必须有 judge（- judge: <判据>）——纯门禁依赖判据验证`);
    }
  } else if (capability === undefined || capability.length === 0) {
    throw new Error(`${source}: 步骤 ${id} 缺少 capability（- capability: <capability 服务的能力名>）`);
  }
  if (task === undefined || task.length === 0) {
    throw new Error(`${source}: 步骤 ${id} 缺少 task（- task: <任务书>）`);
  }
  if (pass === undefined) {
    throw new Error(`${source}: 步骤 ${id} 缺少 pass 分支（- pass → next(<id>) 或 - pass → done）`);
  }
  if (pass === "next" && (next === undefined || next.length === 0)) {
    throw new Error(`${source}: 步骤 ${id} pass=next 但未指定目标（- pass → next(<id>)）`);
  }
  if (pass === "done" && next !== undefined) {
    throw new Error(`${source}: 步骤 ${id} pass=done 不应再指定 next（${next}）`);
  }
  if (fail !== undefined) {
    if (fail.action !== "retry" && fail.action !== "abort") {
      throw new Error(`${source}: 步骤 ${id} fail.action 非法（${String(fail.action)}）——只支持 retry/abort`);
    }
    if (fail.action === "retry" && fail.retries !== undefined) {
      if (!Number.isInteger(fail.retries) || fail.retries <= 0) {
        throw new Error(`${source}: 步骤 ${id} fail retries 必须是正整数（收到 ${fail.retries}）`);
      }
    }
  }

  return { id, ...(type !== undefined ? { type } : {}), ...(capability !== undefined ? { capability } : {}), task, ...(inputs !== undefined ? { inputs } : {}), ...(judge !== undefined ? { judge } : {}), ...(judgeTimeoutMs !== undefined ? { judgeTimeoutMs } : {}), pass, ...(next !== undefined ? { next } : {}), ...(fail !== undefined ? { fail } : {}) };
}

// -----------------------------------------------------------------------------
// 声明装配
// -----------------------------------------------------------------------------

/**
 * 解析 workflow 声明文本 → WorkflowDeclaration。
 * 缺 frontmatter / name / description / 步骤块 → 抛错（配置错误 fail-loud，不静默吞）。
 */
export function parseWorkflow(text: string, sourceName: string): WorkflowDeclaration {
  const cleaned = text.replace(/^\uFEFF/, ""); // 剥 BOM
  const lines = cleaned.split("\n");
  if (lines.length === 0 || !FM_DELIMITER.test(lines[0]!.trim())) {
    throw new Error(`${sourceName}: 缺少 frontmatter（声明文件必须以 --- 开头）`);
  }
  let fmEnd = -1;
  for (let i = 1; i < lines.length; i++) {
    if (FM_DELIMITER.test(lines[i]!.trim())) {
      fmEnd = i;
      break;
    }
  }
  if (fmEnd === -1) {
    throw new Error(`${sourceName}: frontmatter 未闭合（缺少结束 ---）`);
  }
  const frontmatter = parseFrontmatter(lines.slice(1, fmEnd).join("\n"));

  const name = frontmatter["name"];
  const description = frontmatter["description"];
  if (name === undefined || name.trim().length === 0) {
    throw new Error(`${sourceName}: 缺少 name 字段（必须为非空字符串）`);
  }
  if (description === undefined || description.trim().length === 0) {
    throw new Error(`${sourceName}: 缺少 description 字段（必须为非空字符串）`);
  }

  // body：按 `## step: {id}` 切块
  const steps: WorkflowStep[] = [];
  let currentId: string | undefined;
  let currentLines: string[] = [];
  const flushBlock = () => {
    if (currentId === undefined) return;
    if (steps.some((s) => s.id === currentId)) {
      throw new Error(`${sourceName}: 步骤 id 重复（${currentId}）`);
    }
    steps.push(parseStepBlock(currentId, currentLines, sourceName));
  };
  for (const line of lines.slice(fmEnd + 1)) {
    const heading = STEP_HEADING_RE.exec(line);
    if (heading !== null) {
      flushBlock();
      currentId = heading[1]!.trim();
      currentLines = [];
    } else if (currentId !== undefined) {
      currentLines.push(line);
    }
  }
  flushBlock();

  if (steps.length === 0) {
    throw new Error(`${sourceName}: 声明无任何步骤（body 缺少 ## step: {id} 块）`);
  }

  // next 引用存在性校验（pass=next 的引用必须在步骤 id 集合内）
  const ids = new Set(steps.map((s) => s.id));
  for (const step of steps) {
    if (step.pass === "next" && step.next !== undefined && !ids.has(step.next)) {
      throw new Error(`${sourceName}: 步骤 ${step.id} 的 next 引用不存在（${step.next}）`);
    }
  }

  return { meta: { name: name.trim(), description: description.trim() }, steps };
}

// -----------------------------------------------------------------------------
// 加载 / 列举
// -----------------------------------------------------------------------------

function workflowPath(dir: string, name: string): string {
  // 名字只允许 [a-z0-9-]（workflow 名 = 文件名，防路径穿越）
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error(`workflow 名非法: ${name}（只允许小写字母/数字/连字符）`);
  }
  return join(dir, `${name}.md`);
}

/** 按名加载 workflow 声明（不存在 → undefined；解析失败 → 抛错） */
export function loadWorkflow(name: string, dir: string = DEFAULT_WORKFLOWS_DIR): WorkflowDeclaration | undefined {
  const path = workflowPath(dir, name);
  if (!existsSync(path)) return undefined;
  return parseWorkflow(readFileSync(path, "utf-8"), name);
}

/** 列举 workflows/ 下全部声明（按文件名排序；任一文件解析失败 → 抛错，fail-loud） */
export function listWorkflows(dir: string = DEFAULT_WORKFLOWS_DIR): WorkflowDeclaration[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .sort((a, b) => a.name.localeCompare(b.name));
  return entries.map((e) => parseWorkflow(readFileSync(join(dir, e.name), "utf-8"), e.name.replace(/\.md$/, "")));
}

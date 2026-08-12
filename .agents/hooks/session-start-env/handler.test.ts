// =============================================================================
// 测试：session-start-env（SessionStart hook——env.md → AGENTS.md「大脑环境指示」节）
// 覆盖（plan 35 验收标准：hook 脚本单测——插入/更新/幂等）：
//   1 renderSection：节渲染格式（标题 + env body + 尾部换行）
//   2 stripSection：无节原样 / 有节剥离（含 ### 子标题不提前断节）/ 节后内容保留
//   3 updateAgentsMd：首次插入（true + 节写入）/ 内容相同幂等跳过（false + 字节级不变）/
//     内容变化更新（true + 新内容）/ 读失败 no-op（false）
//   4 handleEvent：workDir 无 env.md → no-op（防污染其他项目）/ 正常 → 更新 AGENTS.md
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式）
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SECTION_TITLE, handleEvent, renderSection, stripSection, updateAgentsMd } from "./handler.mjs";

/** 样本 env.md 内容（与 .mypi/goal_memory/env.md 同构——### 子节层级，不引用路径/诊断码） */
const ENV_SAMPLE = `# 大脑环境指示

### 三分屏义务（必须就位）

- 屏 1：kimi 终端（主 agent 用户控制面）
- 屏 2：brain-dashboard 观测页（:8124）
- 屏 3：VS Code 操作面（小脑实际操作面——屏 3 不动，防干扰 OCR 感知）

### 用户优先级占位

- （用户后续指示在此追加）
`;

/** 样本 AGENTS.md（含尾部 Hooks 节——节追加在末尾） */
const AGENTS_SAMPLE = `# 项目工作指南

## 硬规则

- 规则 A
- 规则 B

## Hooks 必载约束

mypi-hooks 是 observe-only 程序化事件订阅。
`;

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 session-start-env（SessionStart hook——env.md → AGENTS.md 专属节）");

  // ---- renderSection ----
  test("renderSection：节渲染格式（标题 + env body + 尾部换行）", () => {
    const section = renderSection(ENV_SAMPLE);
    assert.ok(section.startsWith(`${SECTION_TITLE}\n\n`), "以节标题开头 + 空行");
    assert.ok(section.includes("三分屏义务（必须就位）"), "body 含 env.md 内容");
    assert.ok(section.endsWith("\n"), "尾部换行");
    assert.equal(section.split("\n")[0], SECTION_TITLE, "首行为节标题");
  });

  // ---- stripSection ----
  test("stripSection：无节 → 原样返回", () => {
    assert.equal(stripSection(AGENTS_SAMPLE), AGENTS_SAMPLE, "无节时内容不变");
  });

  test("stripSection：有节 → 剥离节标题 + 节体，保留节后内容", () => {
    const md = `${AGENTS_SAMPLE}\n${SECTION_TITLE}\n\n### 三分屏义务\n\n- 屏 1\n\n## 后续节\n\n内容保留`;
    const stripped = stripSection(md);
    assert.ok(!stripped.includes(SECTION_TITLE), "节标题被剥离");
    assert.ok(!stripped.includes("三分屏义务"), "节体被剥离");
    assert.ok(stripped.includes("## 后续节"), "节后内容保留");
    assert.ok(stripped.includes("内容保留"), "节后内容原样");
  });

  test("stripSection：节内 ### 子标题不提前断节（## 才是节边界）", () => {
    const md = `${AGENTS_SAMPLE}\n${SECTION_TITLE}\n\n### 子节 A\n\n内容 A\n\n### 子节 B\n\n内容 B\n`;
    const stripped = stripSection(md);
    assert.ok(!stripped.includes("子节 A"), "### 子节随节体剥离");
    assert.ok(!stripped.includes("子节 B"), "### 子节随节体剥离");
    assert.ok(!stripped.includes("内容 B"), "### 子节内容剥离");
  });

  // ---- updateAgentsMd ----
  test("updateAgentsMd：首次插入（true + 节写入文件末尾）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ssenv-"));
    try {
      const agentsMd = join(tmp, "AGENTS.md");
      writeFileSync(agentsMd, AGENTS_SAMPLE, "utf-8");
      const updated = updateAgentsMd(agentsMd, ENV_SAMPLE);
      assert.equal(updated, true, "首次插入 → true");
      const content = readFileSync(agentsMd, "utf-8");
      assert.ok(content.startsWith(AGENTS_SAMPLE.split("\n")[0]!), "原内容保留");
      assert.ok(content.includes(SECTION_TITLE), "节标题写入");
      assert.ok(content.includes("三分屏义务"), "节体写入");
      assert.ok(content.indexOf(SECTION_TITLE) > content.indexOf("Hooks 必载约束"), "节追加在文件末尾");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("updateAgentsMd：内容相同 → 幂等跳过（false + 文件字节级不变）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ssenv-"));
    try {
      const agentsMd = join(tmp, "AGENTS.md");
      writeFileSync(agentsMd, AGENTS_SAMPLE, "utf-8");
      assert.equal(updateAgentsMd(agentsMd, ENV_SAMPLE), true, "首次写入");
      const afterFirst = readFileSync(agentsMd, "utf-8");
      assert.equal(updateAgentsMd(agentsMd, ENV_SAMPLE), false, "内容相同 → 跳过（幂等）");
      assert.equal(readFileSync(agentsMd, "utf-8"), afterFirst, "文件字节级不变（防 git 工作区脏）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("updateAgentsMd：env 内容变化 → 更新（true + 新内容替换旧节）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ssenv-"));
    try {
      const agentsMd = join(tmp, "AGENTS.md");
      writeFileSync(agentsMd, AGENTS_SAMPLE, "utf-8");
      assert.equal(updateAgentsMd(agentsMd, ENV_SAMPLE), true, "首次写入");
      const changed = `${ENV_SAMPLE}\n### 新指示\n\n- 用户新增优先级\n`;
      assert.equal(updateAgentsMd(agentsMd, changed), true, "内容变化 → 更新");
      const content = readFileSync(agentsMd, "utf-8");
      assert.ok(content.includes("新指示"), "新内容写入");
      assert.equal((content.match(/三分屏义务/g) ?? []).length, 1, "旧节被替换（无残留重复）");
      assert.equal((content.match(/大脑环境指示（hook 维护）/g) ?? []).length, 1, "节标题唯一");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("updateAgentsMd：AGENTS.md 不存在 → no-op（false，fail-open）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ssenv-"));
    try {
      assert.equal(updateAgentsMd(join(tmp, "no-such-AGENTS.md"), ENV_SAMPLE), false, "读失败 → false");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- handleEvent ----
  test("handleEvent：workDir 无 env.md → no-op（防污染其他项目——kimi hook 用户级注册全局生效）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ssenv-"));
    try {
      const r = handleEvent({ cwd: tmp });
      assert.deepEqual(r, { updated: false, reason: "no-env-file" }, "非本项目（env.md 不存在）→ no-op");
      assert.ok(!existsSync(join(tmp, "AGENTS.md")), "不创建 AGENTS.md");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("handleEvent：env.md 存在 → 更新项目根 AGENTS.md（true）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ssenv-"));
    try {
      const goalMemory = join(tmp, ".mypi", "goal_memory");
      mkdirSync(goalMemory, { recursive: true });
      writeFileSync(join(goalMemory, "env.md"), ENV_SAMPLE, "utf-8");
      writeFileSync(join(tmp, "AGENTS.md"), AGENTS_SAMPLE, "utf-8");
      const r = handleEvent({ cwd: tmp });
      assert.equal(r.updated, true, "env.md 存在 → 更新 AGENTS.md");
      assert.ok(readFileSync(join(tmp, "AGENTS.md"), "utf-8").includes(SECTION_TITLE), "节写入项目根 AGENTS.md");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // 顺序执行（真正串行——沿用本项目模式）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`session-start-env 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}

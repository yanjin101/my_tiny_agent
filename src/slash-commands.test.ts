// =============================================================================
// 测试：slash-commands（解析纯函数）
// =============================================================================

import { strict as assert } from "node:assert";
import { isSlashCommand, parseSlashCommand, helpText, SLASH_COMMANDS, containersToSelectItems, buildSlashCommandList } from "./slash-commands.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];

  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 slash-commands");

  test("isSlashCommand：/ 开头为命令", () => {
    assert.equal(isSlashCommand("/fork"), true);
    assert.equal(isSlashCommand("  /help  "), true);
    assert.equal(isSlashCommand("/resume 2"), true);
  });

  test("isSlashCommand：非 / 开头不是命令", () => {
    assert.equal(isSlashCommand("你好"), false);
    assert.equal(isSlashCommand("帮我查天气"), false);
    assert.equal(isSlashCommand("a/b"), false);
  });

  test("isSlashCommand：exit/quit 不是 slash 命令（退出走原逻辑）", () => {
    assert.equal(isSlashCommand("/exit"), false);
    assert.equal(isSlashCommand("/quit"), false);
    assert.equal(isSlashCommand("/EXIT"), false); // 大小写不敏感
    assert.equal(isSlashCommand("/fork"), true);
  });

  test("parseSlashCommand：提取 name + arg", () => {
    const f = parseSlashCommand("/fork");
    assert.equal(f!.name, "fork");
    assert.equal(f!.arg, undefined);
    const r = parseSlashCommand("/resume 2");
    assert.equal(r!.name, "resume");
    assert.equal(r!.arg, "2");
    const n = parseSlashCommand("  /NEW  ");
    assert.equal(n!.name, "new");
    assert.equal(parseSlashCommand("普通对话"), null);
  });

  test("helpText 包含全部命令", () => {
    const text = helpText();
    for (const name of Object.keys(SLASH_COMMANDS)) {
      assert.ok(text.includes(`/${name}`), `help 应包含 /${name}`);
    }
  });

  test("containersToSelectItems：映射 value/label/description", () => {
    const items = containersToSelectItems([
      { agentId: "agent_a", updatedAt: 0, isCurrent: true },
      { agentId: "agent_b", updatedAt: Date.UTC(2026, 7, 2, 12, 0) },
    ]);
    assert.equal(items.length, 2);
    assert.equal(items[0]!.value, "agent_a");
    assert.equal(items[0]!.label, "agent_a");
    assert.ok(items[0]!.description.includes("← 当前"), "当前容器应带标记");
    assert.equal(items[1]!.value, "agent_b");
    assert.ok(!items[1]!.description.includes("← 当前"), "非当前容器无标记");
  });

  test("containersToSelectItems：空列表 → 空数组", () => {
    assert.deepEqual(containersToSelectItems([]), []);
  });

  test("buildSlashCommandList：含 fork/resume/new/help 四项，带说明", () => {
    const cmds = buildSlashCommandList(() => []);
    const names = cmds.map((c) => c.name);
    assert.deepEqual(names, ["fork", "resume", "new", "help"]);
    for (const c of cmds) {
      assert.ok(c.description, `/${c.name} 应有 description`);
    }
  });

  test("buildSlashCommandList：/resume 参数补全返回容器映射，prefix 过滤生效", async () => {
    const cmds = buildSlashCommandList(() => [
      { agentId: "agent_a", updatedAt: Date.UTC(2026, 7, 2, 12, 0), isCurrent: true },
      { agentId: "agent_b", updatedAt: Date.UTC(2026, 7, 2, 13, 0) },
    ]);
    const resume = cmds.find((c) => c.name === "resume");
    assert.ok(resume, "应有 /resume");
    const all = await resume!.getArgumentCompletions!("");
    assert.equal(all!.length, 2);
    assert.equal(all![0]!.value, "agent_a");
    assert.ok(all![0]!.description?.includes("← 当前"), "参数补全应带当前标记");
    const filtered = await resume!.getArgumentCompletions!("agent_b");
    assert.equal(filtered!.length, 1);
    assert.equal(filtered![0]!.value, "agent_b");
  });

  test("buildSlashCommandList：/resume 参数补全空容器 → 空数组", async () => {
    const cmds = buildSlashCommandList(() => []);
    const resume = cmds.find((c) => c.name === "resume");
    assert.deepEqual(await resume!.getArgumentCompletions!(""), []);
  });

  test("buildSlashCommandList：fork/new/help 无参数补全（菜单不触发参数位）", () => {
    const cmds = buildSlashCommandList(() => []);
    for (const c of cmds) {
      if (c.name === "resume") continue;
      assert.equal(c.getArgumentCompletions, undefined, `/${c.name} 不应有参数补全`);
    }
  });

  await Promise.all(
    tests.map((t) =>
      Promise.resolve().then(t.fn).then(
        () => passed++,
        (e) => {
          console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
          failed++;
        },
      ),
    ),
  );

  console.log(`  slash-commands: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`slash-commands: ${failed} failed`);
}

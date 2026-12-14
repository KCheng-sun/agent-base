import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimRuns, createDb, migrate } from "@agent-base/db";
import { createCipher, SKILL_ATTACHMENT_TOOL_NAME, skillAttachmentToolDefinition } from "@agent-base/core";
import { TEST_DATABASE_URL } from "./setup";
import { buildRunToolExecutor } from "../src/executors";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);
const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");

async function seedSkillWithAttachments(files: Array<{ name: string; type: string; data: Buffer }>, name = "copy-humanizer") {
  const skillId = randomUUID();
  await db.execute(sql`insert into skills (id, name, body) values (${skillId}::uuid, ${name}, '# 正文')`);
  for (const f of files) {
    await db.execute(
      sql`insert into skill_attachments (skill_id, filename, content_type, data) values (${skillId}::uuid, ${f.name}, ${f.type}, ${f.data})`,
    );
  }
  return skillId;
}

const config = (skillId: string, attachments?: unknown) =>
  ({
    systemPrompt: "",
    model: { providerId: "p", model: "m" },
    fallbackModel: null,
    policy: { maxSteps: 5, timeoutMs: 1000, perToolTimeoutMs: 1000, maxRetries: 1, tokenBudget: null },
    tools: [],
    skills: [{ skillId, name: "copy-humanizer", body: "# 正文", ...(attachments ? { attachments } : {}) }],
  }) as never;

const opts = { timeoutMs: 2000 };

beforeAll(async () => {
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
});

beforeEach(async () => {
  await db.execute(sql`truncate table skill_attachments restart identity cascade`);
  await db.execute(sql`truncate table skills restart identity cascade`);
});

describe("read_skill_attachment 内置工具", () => {
  it("成功读取已挂载 Skill 的文本附件", async () => {
    const skillId = await seedSkillWithAttachments([{ name: "references/banned-words.md", type: "text/markdown", data: Buffer.from("# 禁用词\n\n非常") }]);
    const executor = await buildRunToolExecutor(db, config(skillId, [{ filename: "references/banned-words.md", contentType: "text/markdown", size: 20 }]), cipher);
    const res = await executor.execute(skillAttachmentToolDefinition, { skillName: "copy-humanizer", filename: "references/banned-words.md" }, opts);
    expect(res).toEqual({ ok: true, content: "# 禁用词\n\n非常" });
  });

  it("越权：未挂载的 Skill 或不存在的文件名返回错误，不泄露内容", async () => {
    const skillId = await seedSkillWithAttachments([{ name: "references/a.md", type: "text/markdown", data: Buffer.from("secret-A") }]);
    const otherId = await seedSkillWithAttachments([{ name: "references/b.md", type: "text/markdown", data: Buffer.from("secret-B") }], "other");
    const executor = await buildRunToolExecutor(
      db,
      config(skillId, [{ filename: "references/a.md", contentType: "text/markdown", size: 8 }]),
      cipher,
    );
    const wrongSkill = await executor.execute(skillAttachmentToolDefinition, { skillName: "other-skill", filename: "references/b.md" }, opts);
    expect(wrongSkill.ok).toBe(false);
    if (!wrongSkill.ok) expect(wrongSkill.error).not.toContain("secret-B");

    const wrongFile = await executor.execute(skillAttachmentToolDefinition, { skillName: "copy-humanizer", filename: "references/b.md" }, opts);
    expect(wrongFile.ok).toBe(false);
    if (!wrongFile.ok) expect(wrongFile.error).not.toContain("secret-B");

    expect(otherId).toBeTruthy();
  });

  it("二进制附件返回可读错误而非乱码", async () => {
    const skillId = await seedSkillWithAttachments([{ name: "logo.png", type: "image/png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]) }]);
    const executor = await buildRunToolExecutor(
      db,
      config(skillId, [{ filename: "logo.png", contentType: "image/png", size: 7 }]),
      cipher,
    );
    const res = await executor.execute(skillAttachmentToolDefinition, { skillName: "copy-humanizer", filename: "logo.png" }, opts);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("二进制");
  });

  it("无附件的 Skill：调用内置工具返回未知工具", async () => {
    const skillId = await seedSkillWithAttachments([]);
    const executor = await buildRunToolExecutor(db, config(skillId), cipher);
    const res = await executor.execute(skillAttachmentToolDefinition, { skillName: "copy-humanizer", filename: "x.md" }, opts);
    expect(res).toEqual({ ok: false, error: expect.stringContaining(SKILL_ATTACHMENT_TOOL_NAME) });
  });
});

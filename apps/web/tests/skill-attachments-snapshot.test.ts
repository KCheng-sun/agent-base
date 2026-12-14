import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agent_skills, agents, model_providers, skill_attachments, skills } from "@agent-base/db/schema";
import { buildAgentConfig } from "../src/lib/server/agents";
import { db } from "../src/lib/server/db";
import { resetDb } from "./setup";

describe("发布快照中的 Skill 附件元数据", () => {
  beforeAll(resetDb);
  beforeEach(resetDb);

  it("挂载 Skill 的附件清单（不含二进制）写入快照；无附件的 Skill 不含 attachments", async () => {
    const [provider] = await db
      .insert(model_providers)
      .values({ name: "p", type: "openai-compatible", base_url: "http://x", api_key_enc: "enc", models: [] })
      .returning();
    const [withFiles] = await db.insert(skills).values({ name: "rich", body: "# rich" }).returning();
    const [plain] = await db.insert(skills).values({ name: "plain", body: "# plain" }).returning();
    await db.insert(skill_attachments).values([
      { skill_id: withFiles!.id, filename: "references/a.md", content_type: "text/markdown", data: Buffer.from("AAA") },
      { skill_id: withFiles!.id, filename: "references/b.md", content_type: "text/markdown", data: Buffer.from("BBBB") },
    ]);
    const [agent] = await db
      .insert(agents)
      .values({ name: "a", provider_id: provider!.id, model: "m", policy: {} })
      .returning();
    await db.insert(agent_skills).values([
      { agent_id: agent!.id, skill_id: withFiles!.id },
      { agent_id: agent!.id, skill_id: plain!.id },
    ]);

    const config = await buildAgentConfig(agent!.id);
    expect(config?.skills.map((s) => s.name).sort()).toEqual(["plain", "rich"]);
    const rich = config!.skills.find((s) => s.name === "rich")!;
    expect(rich.attachments).toEqual([
      { filename: "references/a.md", contentType: "text/markdown", size: 3 },
      { filename: "references/b.md", contentType: "text/markdown", size: 4 },
    ]);
    expect(JSON.stringify(config)).not.toContain("AAA");
    expect("attachments" in config!.skills.find((s) => s.name === "plain")!).toBe(false);
    expect(randomUUID()).toBeTruthy();
  });
});

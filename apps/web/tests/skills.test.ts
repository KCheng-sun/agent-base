import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agent_skills, agents, model_providers, skill_attachments, skills } from "@agent-base/db/schema";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { POST as createUser } from "../src/app/api/users/route";
import { GET as listSkills, POST as createSkill } from "../src/app/api/skills/route";
import { DELETE as deleteSkill, GET as getSkill, PATCH } from "../src/app/api/skills/[id]/route";
import { POST as uploadAttachment } from "../src/app/api/skills/[id]/attachments/route";
import { DELETE as deleteAttachment, GET as downloadAttachment } from "../src/app/api/skills/[id]/attachments/[attId]/route";
import { POST as importZip } from "../src/app/api/skills/import/route";
import { db } from "../src/lib/server/db";
import { get, mustCookie, post, resetDb } from "./setup";

const SKILL = { name: "refund_policy", body: "# 退款政策\n\n7 天内可退。" };

type Id = { params: Promise<{ id: string }> };
const withId = (id: string): Id => ({ params: Promise.resolve({ id }) });
const req = (method: string, pathname: string, cookie: string | null, body?: unknown): Request =>
  new Request(`http://localhost${pathname}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined && !(body instanceof FormData) ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
  });

async function bootstrap() {
  const admin = mustCookie(await setup(post({ email: "admin@example.com", password: "admin-password" })));
  expect((await createUser(post({ email: "m@example.com", password: "member-password" }, admin))).status).toBe(200);
  const member = mustCookie(await login(post({ email: "m@example.com", password: "member-password" })));
  return { admin, member };
}

async function createSkillAs(cookie: string, body: unknown = SKILL) {
  const res = await createSkill(post(body, cookie));
  return { res, body: (await res.json()) as { skill?: { id: string } } };
}

describe("skills", () => {
  beforeAll(resetDb);
  beforeEach(resetDb);

  it("未登录 401，member 可以创建（共享库）", async () => {
    const { member } = await bootstrap();
    expect((await createSkill(post(SKILL, null))).status).toBe(401);
    const { res } = await createSkillAs(member);
    expect(res.status).toBe(200);
  });

  it("创建 skill、上传附件、下载内容一致", async () => {
    const { member } = await bootstrap();
    const { res, body } = await createSkillAs(member);
    expect(res.status).toBe(200);
    const id = body.skill!.id;

    const fd = new FormData();
    fd.set("file", new File([new Uint8Array([1, 2, 3])], "policy.pdf", { type: "application/pdf" }));
    const up = await uploadAttachment(req("POST", `/api/skills/${id}/attachments`, member, fd), withId(id));
    expect(up.status).toBe(200);
    const upBody = (await up.json()) as { attachment: { id: string; filename: string; contentType: string; size: number } };
    expect(upBody.attachment).toMatchObject({ filename: "policy.pdf", contentType: "application/pdf", size: 3 });

    const down = await downloadAttachment(req("GET", `/api/skills/${id}/attachments/${upBody.attachment.id}`, member, undefined), {
      params: Promise.resolve({ id, attId: upBody.attachment.id }),
    });
    expect(down.status).toBe(200);
    expect(down.headers.get("content-type")).toBe("application/pdf");
    expect(Array.from(new Uint8Array(await down.arrayBuffer()))).toEqual([1, 2, 3]);

    const list = (await (await listSkills(get("/api/skills", member))).json()) as {
      skills: Array<{ name: string; attachments: Array<{ filename: string; contentType: string }> }>;
    };
    expect(list.skills[0]!.attachments.map((a) => a.filename)).toEqual(["policy.pdf"]);
  });

  it("编辑正文后读回新内容；重名拒绝", async () => {
    const { member } = await bootstrap();
    const { body } = await createSkillAs(member);
    const id = body.skill!.id;

    const patched = await PATCH(
      req("PATCH", `/api/skills/${id}`, member, { body: "# 新正文" }),
      withId(id),
    );
    expect(patched.status).toBe(200);
    const detail = (await (await getSkill(get(`/api/skills/${id}`, member), withId(id))).json()) as {
      skill: { body: string };
    };
    expect(detail.skill.body).toBe("# 新正文");

    const dup = await createSkillAs(member, { ...SKILL, body: "x" });
    expect(dup.res.status).toBe(400);
    expect((dup.body as { error: string }).error).toMatch(/已存在/);
  });

  it("删除被草稿引用的 skill 被拒绝并列出引用方", async () => {
    const { member } = await bootstrap();
    const { body } = await createSkillAs(member);
    const id = body.skill!.id;

    const [provider] = await db
      .insert(model_providers)
      .values({ name: "p", type: "openai-compatible", base_url: "http://x", api_key_enc: "enc", models: [] })
      .returning();
    const [agent] = await db
      .insert(agents)
      .values({ name: "退款客服", provider_id: provider!.id, model: "m", policy: {} })
      .returning();
    await db.insert(agent_skills).values({ agent_id: agent!.id, skill_id: id });

    const refused = await deleteSkill(req("DELETE", `/api/skills/${id}`, member), withId(id));
    expect(refused.status).toBe(409);
    const err = (await refused.json()) as { error: string; agents: Array<{ name: string }> };
    expect(err.agents.map((a) => a.name)).toEqual(["退款客服"]);
  });

  it("无草稿引用时删除成功（含附件级联）", async () => {
    const { member } = await bootstrap();
    const { body } = await createSkillAs(member);
    const id = body.skill!.id;
    const fd = new FormData();
    fd.set("file", new File([new Uint8Array([9])], "a.txt", { type: "text/plain" }));
    const up = (await (await uploadAttachment(req("POST", `/api/skills/${id}/attachments`, member, fd), withId(id))).json()) as {
      attachment: { id: string };
    };

    const res = await deleteSkill(req("DELETE", `/api/skills/${id}`, member), withId(id));
    expect(res.status).toBe(200);
    expect(await db.select().from(skills).where(eq(skills.id, id))).toHaveLength(0);
    expect(await db.select().from(skill_attachments).where(eq(skill_attachments.skill_id, id))).toHaveLength(0);
  });

  it("附件：inline 预览、DELETE 删除、跨 Skill id 访问 404", async () => {
    const { member } = await bootstrap();
    const { body } = await createSkillAs(member);
    const id = body.skill!.id;
    const fd = new FormData();
    fd.set("file", new File(["# 参考"], "references/notes.md", { type: "text/markdown" }));
    const up = (await (await uploadAttachment(req("POST", `/api/skills/${id}/attachments`, member, fd), withId(id))).json()) as {
      attachment: { id: string };
    };
    const attId = up.attachment.id;

    const inline = await downloadAttachment(req("GET", `/api/skills/${id}/attachments/${attId}?inline=1`, member), {
      params: Promise.resolve({ id, attId }),
    });
    expect(inline.status).toBe(200);
    expect(inline.headers.get("content-disposition")).toContain("inline");
    expect(await inline.text()).toBe("# 参考");

    const other = await createSkillAs(member, { name: "other", body: "x" });
    const cross = await downloadAttachment(req("GET", `/api/skills/${other.body.skill!.id}/attachments/${attId}`, member), {
      params: Promise.resolve({ id: other.body.skill!.id, attId }),
    });
    expect(cross.status).toBe(404);

    const del = await deleteAttachment(req("DELETE", `/api/skills/${id}/attachments/${attId}`, member), { params: Promise.resolve({ id, attId }) });
    expect(del.status).toBe(200);
    expect((await downloadAttachment(req("GET", `/api/skills/${id}/attachments/${attId}`, member), { params: Promise.resolve({ id, attId }) })).status).toBe(404);
  });

  it("导入 zip：标准包创建 Skill 与附件；重名 409；非法包 400", async () => {
    const { member } = await bootstrap();
    const zip = readFileSync(new URL("../../../examples/skills/bilingual-copy-humanizer-1.0.0.zip", import.meta.url));
    const fd = new FormData();
    fd.set("file", new File([zip], "bilingual-copy-humanizer-1.0.0.zip", { type: "application/zip" }));
    const res = await importZip(req("POST", "/api/skills/import", member, fd));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { skill: { id: string; name: string; body: string; attachments: Array<{ filename: string; contentType: string }> } };
    expect(body.skill.name).toBe("bilingual-copy-humanizer");
    expect(body.skill.body).toContain("bilingual");
    expect(body.skill.attachments.map((a) => a.filename).sort()).toEqual([
      "INSTALL.md",
      "_meta.json",
      "agents/openai.yaml",
      "references/auth-prompt.md",
      "references/banned-words.md",
      "references/examples.md",
      "references/structures.md",
      "references/workflow-details.md",
    ]);
    expect(body.skill.attachments.find((a) => a.filename === "references/banned-words.md")!.contentType).toBe("text/markdown");

    const again = await importZip(req("POST", "/api/skills/import", member, (() => { const f = new FormData(); f.set("file", new File([zip], "a.zip", { type: "application/zip" })); return f; })()));
    expect(again.status).toBe(409);

    const renamed = await importZip(req("POST", "/api/skills/import", member, (() => { const f = new FormData(); f.set("file", new File([zip], "a.zip", { type: "application/zip" })); f.set("name", "renamed-skill"); return f; })()));
    expect(renamed.status).toBe(200);

    const bad = await importZip(req("POST", "/api/skills/import", member, (() => { const f = new FormData(); f.set("file", new File([Buffer.from("not a zip")], "bad.zip", { type: "application/zip" })); return f; })()));
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBeTruthy();
    expect(await db.select().from(skills).where(eq(skills.name, "bad"))).toHaveLength(0);
  });
});

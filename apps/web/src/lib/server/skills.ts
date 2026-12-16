import { and, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import type { skillCreateSchema, skillUpdateSchema } from "@agent-base/core";
import { agent_skills, agents, skill_attachments, skills } from "@agent-base/db/schema";
import { paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import { db } from "./db";
import { parseSkillZip } from "./skill-zip";

export type SkillCreate = z.infer<typeof skillCreateSchema>;
export type SkillUpdate = z.infer<typeof skillUpdateSchema>;
type SkillRow = typeof skills.$inferSelect;

export interface AttachmentView {
  id: string;
  filename: string;
  contentType: string;
  size: number;
}

export interface SkillView {
  id: string;
  name: string;
  body: string;
  attachments: AttachmentView[];
  createdAt: Date;
  updatedAt: Date;
}

// drizzle 0.45 会把 pg 错误包一层（cause 链），code 要穿透取
const isUniqueViolation = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
};

async function attachmentsOf(skillId: string): Promise<AttachmentView[]> {
  const rows = await db
    .select({ id: skill_attachments.id, filename: skill_attachments.filename, contentType: skill_attachments.content_type, data: skill_attachments.data })
    .from(skill_attachments)
    .where(eq(skill_attachments.skill_id, skillId));
  return rows.map((r) => ({ id: r.id, filename: r.filename, contentType: r.contentType, size: r.data.length }));
}

const toView = async (row: SkillRow): Promise<SkillView> => ({
  id: row.id,
  name: row.name,
  body: row.body,
  attachments: await attachmentsOf(row.id),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export async function listSkills(paging: PagingInput = {}): Promise<Page<SkillView>> {
  const page = await paginate(
    paging,
    (limit, offset) => db.select({ row: skills, _total: totalField() }).from(skills).orderBy(skills.name).limit(limit).offset(offset),
    (r) => r.row,
  );
  return { ...page, items: await Promise.all(page.items.map(toView)) };
}

export async function getSkill(id: string): Promise<SkillView | undefined> {
  const [row] = await db.select().from(skills).where(eq(skills.id, id));
  return row ? toView(row) : undefined;
}

export async function createSkill(input: SkillCreate): Promise<SkillView | { error: string }> {
  try {
    const [row] = await db
      .insert(skills)
      .values({ name: input.name, body: input.body, updated_at: new Date() })
      .returning();
    return toView(row!);
  } catch (e) {
    if (isUniqueViolation(e)) return { error: "名称已存在" };
    throw e;
  }
}

export async function updateSkill(id: string, input: SkillUpdate): Promise<SkillView | undefined | { error: string }> {
  const patch: Partial<typeof skills.$inferInsert> = { updated_at: new Date() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.body !== undefined) patch.body = input.body;
  try {
    const [row] = await db.update(skills).set(patch).where(eq(skills.id, id)).returning();
    return row ? toView(row) : undefined;
  } catch (e) {
    if (isUniqueViolation(e)) return { error: "名称已存在" };
    throw e;
  }
}

export async function deleteSkill(id: string): Promise<{ ok: true } | { ok: false; agents: Array<{ id: string; name: string }> }> {
  const refs = await db
    .select({ id: agents.id, name: agents.name })
    .from(agent_skills)
    .innerJoin(agents, eq(agent_skills.agent_id, agents.id))
    .where(and(eq(agent_skills.skill_id, id), isNull(agents.deleted_at)));
  if (refs.length) return { ok: false, agents: refs };
  await db.delete(skills).where(eq(skills.id, id)); // 附件随 FK 级联删除
  return { ok: true };
}

export async function addAttachment(
  skillId: string,
  file: { name: string; type: string; data: Buffer },
): Promise<AttachmentView | { error: string } | undefined> {
  const [skill] = await db.select({ id: skills.id }).from(skills).where(eq(skills.id, skillId));
  if (!skill) return undefined;
  const [row] = await db
    .insert(skill_attachments)
    .values({ skill_id: skillId, filename: file.name, content_type: file.type, data: file.data })
    .returning();
  return { id: row!.id, filename: row!.filename, contentType: row!.content_type, size: row!.data.length };
}

export async function getAttachment(
  attId: string,
  skillId?: string,
): Promise<{ filename: string; contentType: string; data: Buffer } | undefined> {
  const [row] = await db
    .select()
    .from(skill_attachments)
    .where(skillId ? and(eq(skill_attachments.id, attId), eq(skill_attachments.skill_id, skillId)) : eq(skill_attachments.id, attId));
  return row ? { filename: row.filename, contentType: row.content_type, data: row.data } : undefined;
}

export async function deleteAttachment(attId: string, skillId: string): Promise<boolean> {
  const deleted = await db
    .delete(skill_attachments)
    .where(and(eq(skill_attachments.id, attId), eq(skill_attachments.skill_id, skillId)))
    .returning({ id: skill_attachments.id });
  return deleted.length > 0;
}

/** 导入技能压缩包：单事务写入 skill 与全部附件；重名返回 409 语义的 error。 */
export async function importSkillZip(
  bytes: Uint8Array,
  zipFilename: string,
  explicitName?: string,
): Promise<{ ok: true; skill: SkillView } | { ok: false; error: string }> {
  let parsed: ReturnType<typeof parseSkillZip>;
  try {
    parsed = parseSkillZip(bytes);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const fallback = zipFilename.replace(/\.zip$/i, "").trim();
  const name = explicitName ?? parsed.name ?? fallback;
  if (!name) return { ok: false, error: "无法确定 Skill 名称，请手动填写" };
  try {
    const skill = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(skills)
        .values({ name, body: parsed.body, updated_at: new Date() })
        .returning();
      if (parsed.attachments.length > 0) {
        await tx.insert(skill_attachments).values(
          parsed.attachments.map((a) => ({ skill_id: row!.id, filename: a.filename, content_type: a.contentType, data: a.data })),
        );
      }
      return row!;
    });
    return { ok: true, skill: await toView(skill) };
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: `名称「${name}」已存在` };
    throw e;
  }
}

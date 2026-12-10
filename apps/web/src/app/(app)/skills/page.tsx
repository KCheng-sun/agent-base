import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { listSkills } from "@/lib/server/skills";
import { SkillCreateForm } from "./skill-create-form";
import { SkillEditor } from "./skill-editor";
import { AttachmentUploader } from "./attachment-uploader";

export const metadata: Metadata = { title: "Skill 库 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function SkillsPage() {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Skill 库" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const skills = await listSkills();
  return (
    <div className="grid gap-8">
      <PageHeader title="Skill 库" description="管理可供智能体使用的 Skill" />
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">新建 Skill</h2>
        <SkillCreateForm />
      </section>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">已有 Skill</h2>
        {skills.length === 0 ? <p className="text-sm text-muted-foreground">还没有 skill。</p> : null}
        <ul className="grid gap-3">
          {skills.map((s) => (
            <li key={s.id} className="grid gap-3 rounded-lg border p-4">
              <h3 className="text-lg font-semibold">{s.name}</h3>
              <SkillEditor skillId={s.id} body={s.body} />
              <div className="grid gap-2">
                <span className="text-sm text-muted-foreground">附件</span>
                {s.attachments.map((a) => (
                  <a key={a.id} href={`/api/skills/${s.id}/attachments/${a.id}`} className="text-sm underline">
                    {a.filename}（{a.size} 字节）
                  </a>
                ))}
                <AttachmentUploader skillId={s.id} />
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

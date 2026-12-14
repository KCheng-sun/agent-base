import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { getSkill } from "@/lib/server/skills";
import { SkillAttachments } from "./skill-attachments";
import { SkillEditForm } from "./skill-edit-form";

export const metadata: Metadata = { title: "编辑 Skill · Agent Base" };

export const dynamic = "force-dynamic";

export default async function SkillEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="编辑 Skill" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const skill = await getSkill(id);
  if (!skill) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Skill 不存在" />
        <Link href="/skills" className="text-sm underline underline-offset-3">
          返回列表
        </Link>
      </div>
    );
  }
  return (
    <div className="grid gap-8">
      <PageHeader
        title={skill.name}
        description="修改名称与 Markdown 正文，管理附件；改动即时生效于之后发起的运行"
        actions={
          <Link href="/skills" className="text-sm underline underline-offset-3">
            返回列表
          </Link>
        }
      />
      <Card className="gap-6 px-6">
        <SkillEditForm skillId={skill.id} name={skill.name} body={skill.body} />
      </Card>
      <Card className="gap-6 px-6">
        <SkillAttachments skillId={skill.id} attachments={skill.attachments} />
      </Card>
    </div>
  );
}

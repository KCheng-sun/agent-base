import type { Metadata } from "next";
import { cookies } from "next/headers";
import { BookOpen } from "lucide-react";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listSkills } from "@/lib/server/skills";
import { SkillCreateDialog } from "./skill-create-dialog";
import { SkillEditDialog } from "./skill-edit-dialog";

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
    <div className="grid gap-6">
      {/* 空列表时入口只在空状态里，避免同屏两个「新建 Skill」 */}
      <PageHeader title="Skill 库" description="管理可供智能体使用的 Skill" actions={skills.length > 0 ? <SkillCreateDialog /> : undefined} />
      {skills.length === 0 ? (
        <Empty className="min-h-64">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpen />
            </EmptyMedia>
            <EmptyTitle>还没有 Skill</EmptyTitle>
            <EmptyDescription>把常用流程写成 Skill，挂到智能体上即可复用。</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <SkillCreateDialog />
          </EmptyContent>
        </Empty>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>附件</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {skills.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {s.attachments.length > 0 ? s.attachments.map((a) => a.filename).join("、") : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <SkillEditDialog skill={s} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

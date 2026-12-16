import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { BookOpen } from "lucide-react";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { listSkills } from "@/lib/server/skills";
import { pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { SkillCreateDialog } from "./skill-create-dialog";
import { SkillImportDialog } from "./skill-import-dialog";

export const metadata: Metadata = { title: "Skill 库 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function SkillsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Skill 库" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const query = await searchParams;
  const skills = await listSkills(pagePaging(query));
  const actions = (
    <>
      <SkillImportDialog />
      <SkillCreateDialog />
    </>
  );
  return (
    <div className="grid min-w-0 gap-6">
      {/* 空列表时入口只在空状态里，避免同屏两个「新建 Skill」 */}
      <PageHeader title="Skill 库" description="管理可供智能体使用的 Skill；被智能体草稿引用的 Skill 不能删除" actions={skills.items.length > 0 ? actions : undefined} />
      {skills.items.length === 0 ? (
        <Empty className="min-h-64">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpen />
            </EmptyMedia>
            <EmptyTitle>还没有 Skill</EmptyTitle>
            <EmptyDescription>把常用流程写成 Skill，或导入一个 .zip 技能包，挂到智能体上即可复用。</EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row justify-center">{actions}</EmptyContent>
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
              {skills.items.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="text-muted-foreground">{s.attachments.length > 0 ? `${s.attachments.length} 个附件` : "—"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <Link href={`/skills/${s.id}`}>编辑</Link>
                      </Button>
                      <DeleteConfirmDialog
                        name={s.name}
                        title={`删除 Skill「${s.name}」？`}
                        description="正文与全部附件会一并删除；仍被智能体草稿引用时会被拒绝。"
                        endpoint={`/api/skills/${s.id}`}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager of={skills} href="/skills" query={query} className="border-t" />
        </Card>
      )}
    </div>
  );
}

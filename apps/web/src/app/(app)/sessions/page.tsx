import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { cookies } from "next/headers";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { runModeLabel } from "@/lib/ui/labels";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { listAgents } from "@/lib/server/agents";
import { getSession, listSessions } from "@/lib/server/sessions";
import { ALL as ALL_ROWS, pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { SessionReplay } from "./session-replay";

export const metadata: Metadata = { title: "会话记录 · Agent Base" };

export const dynamic = "force-dynamic";

// 下拉里的「全部」：表单是原生 GET 提交，用固定值代替空串（Select 不接受空串选项）
const ALL = "all";

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

export default async function SessionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="会话记录" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }
  const sp = await searchParams;
  const one = (k: string): string | undefined => {
    const v = sp[k];
    return typeof v === "string" && v !== "" && v !== ALL ? v : undefined;
  };
  const filter = { agentId: one("agentId"), q: one("q") };
  // 会话列表走 ?page=，右侧回放的运行走 ?runPage=
  const [sessions, agents] = await Promise.all([listSessions(filter, pagePaging(sp)), listAgents(ALL_ROWS)]);
  // 选中：地址栏指定的会话（不一定在当前页）；否则第一条（最近活跃）
  const selected = one("session") ? { id: one("session")! } : sessions.items[0];
  const detail = selected ? await getSession(selected.id, pagePaging({ page: sp.runPage })) : null;
  // 列表链接带上筛选条件，点哪条地址栏就指向哪条（可分享、可后退）
  const listHref = (sessionId: string) => {
    const p = new URLSearchParams();
    if (sp.page && typeof sp.page === "string") p.set("page", sp.page);
    if (filter.agentId) p.set("agentId", filter.agentId);
    if (filter.q) p.set("q", filter.q);
    p.set("session", sessionId);
    return `/sessions?${p}`;
  };

  return (
    <div className="grid gap-6 md:h-[calc(100dvh-4rem)] md:grid-rows-[auto_minmax(0,1fr)]">
      <PageHeader title="会话记录" description="全部智能体的历史对话：筛选、搜索、回看，可从任一段继续对话" />
      <Card className="gap-0 overflow-hidden py-0">
        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
          <aside className="border-b md:overflow-y-auto md:border-r">
            <form method="get" className="grid gap-3 border-b p-4 md:sticky md:top-0 md:bg-card">
              <Field label="智能体" htmlFor="filter-agent">
                <Select name="agentId" defaultValue={filter.agentId ?? ALL}>
                  <SelectTrigger id="filter-agent" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>全部</SelectItem>
                    {agents.items.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="关键词" htmlFor="filter-q">
                <Input id="filter-q" name="q" type="search" defaultValue={filter.q ?? ""} placeholder="标题或消息内容" />
              </Field>
              <Button type="submit" variant="secondary">
                筛选
              </Button>
            </form>
            {sessions.items.length ? (
              <ul aria-label="会话列表" className="max-h-[32rem] overflow-y-auto md:max-h-none md:overflow-visible">
                {sessions.items.map((s) => {
                  const active = s.id === selected?.id;
                  return (
                    <li key={s.id} className="border-b last:border-b-0">
                      <Link href={listHref(s.id)} aria-current={active ? "true" : undefined} className="grid gap-1 px-4 py-3 hover:bg-muted/50 aria-current:bg-muted">
                        <span className="flex items-center gap-2">
                          <span data-session-title className="truncate text-sm font-medium">
                            {s.title}
                          </span>
                          <Badge variant="secondary">{runModeLabel(s.mode)}</Badge>
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {s.agentName} · {s.runCount} 轮 · {new Date(s.updatedAt).toLocaleString("zh-CN")}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="p-6 text-sm text-muted-foreground">没有匹配的会话</p>
            )}
            <Pager of={sessions} href="/sessions" query={sp} />
          </aside>
          <section aria-label="会话回放" className="min-w-0 md:overflow-y-auto">
            {detail ? (
              <>
              <SessionReplay key={`${detail.session.id}:${detail.runs.page}`} detail={detail} updatedAtText={new Date(detail.session.updatedAt).toLocaleString("zh-CN")} />
              <Pager of={detail.runs} href="/sessions" query={{ ...sp, session: detail.session.id }} param="runPage" className="border-t" />
              </>
            ) : (
              <Empty className="p-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MessageSquare aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>还没有可回放的会话</EmptyTitle>
                  <EmptyDescription>在智能体的「使用 / 调试」里发起对话后，会话会出现在这里。</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </section>
        </div>
      </Card>
    </div>
  );
}

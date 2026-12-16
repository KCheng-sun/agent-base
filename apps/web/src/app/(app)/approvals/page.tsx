import type { Metadata } from "next";
import Link from "next/link";
import { Hand } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { TruncatedText } from "@/components/truncated-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { runModeLabel } from "@/lib/ui/labels";
import { listApprovalDecisions, listPendingApprovals, type ApprovalDecisionItem } from "@/lib/server/approvals";
import { first, pagePaging } from "@/lib/server/paging";
import { RunApprovalActions } from "../runs/[id]/run-approval-actions";

export const metadata: Metadata = { title: "审批 · Agent Base" };

/** 等待时长：不足 1 分钟 / N 分钟 / N 小时 M 分钟（数值与单位半角空格） */
function waitText(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return "不到 1 分钟";
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ""}` : `${minutes} 分钟`;
}

const DECISION_BADGE: Record<ApprovalDecisionItem["decision"], { label: string; variant: "success" | "destructive" | "secondary" }> = {
  approved: { label: "已批准", variant: "success" },
  rejected: { label: "已拒绝", variant: "destructive" },
  timeout: { label: "超时自动拒绝", variant: "secondary" },
};

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const view = first(sp.view) === "done" ? "done" : "pending";
  const now = Date.now();

  return (
    <div className="grid gap-6">
      <PageHeader title="审批" description="敏感工具调用前的批准；超过策略设定的时限会自动拒绝" />
      <div role="group" aria-label="审批视图" className="flex w-fit gap-1 rounded-md bg-muted p-1">
        <Button asChild size="sm" variant={view === "pending" ? "secondary" : "ghost"} aria-current={view === "pending" ? "page" : undefined}>
          <Link href="/approvals">待审批</Link>
        </Button>
        <Button asChild size="sm" variant={view === "done" ? "secondary" : "ghost"} aria-current={view === "done" ? "page" : undefined}>
          <Link href="/approvals?view=done">已处理</Link>
        </Button>
      </div>

      {view === "pending" ? <PendingList sp={sp} now={now} /> : <DecidedList sp={sp} />}
    </div>
  );
}

async function PendingList({ sp, now }: { sp: Record<string, string | string[] | undefined>; now: number }) {
  const items = await listPendingApprovals(pagePaging(sp));
  if (items.items.length === 0) {
    return (
      <Empty className="min-h-64">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Hand />
          </EmptyMedia>
          <EmptyTitle>暂无待审批的运行</EmptyTitle>
          <EmptyDescription>有运行停在敏感工具前等待批准时，会列在这里。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>智能体</TableHead>
            <TableHead>工具</TableHead>
            <TableHead>参数摘要</TableHead>
            <TableHead>等待时长</TableHead>
            <TableHead>来源</TableHead>
            <TableHead>操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.items.map((item) => (
            <TableRow key={item.id}>
              <TableCell className="font-medium">{item.agentName}</TableCell>
              <TableCell>{item.toolNames}</TableCell>
              <TableCell className="max-w-md">
                <TruncatedText text={item.argsSummary} />
              </TableCell>
              <TableCell className="tabular-nums">{item.requestedAt ? waitText(now - item.requestedAt.getTime()) : "—"}</TableCell>
              <TableCell>
                {runModeLabel(item.mode)}
                {item.parentRunId ? (
                  <>
                    {" "}
                    <Badge variant="secondary">子运行</Badge>
                  </>
                ) : null}
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <RunApprovalActions runId={item.id} />
                  <Link href={`/runs/${item.id}`} className="text-sm underline-offset-4 hover:underline">
                    查看
                  </Link>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Pager of={items} href="/approvals" query={sp} className="border-t" />
    </Card>
  );
}

/** 审批历史：只读，没有任何修改操作。 */
async function DecidedList({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const items = await listApprovalDecisions(pagePaging(sp));
  if (items.items.length === 0) {
    return (
      <Empty className="min-h-64">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Hand />
          </EmptyMedia>
          <EmptyTitle>暂无审批记录</EmptyTitle>
          <EmptyDescription>批准、拒绝或超时自动拒绝的记录会列在这里。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>决定时间</TableHead>
            <TableHead>智能体</TableHead>
            <TableHead>工具</TableHead>
            <TableHead>决定</TableHead>
            <TableHead>操作人</TableHead>
            <TableHead>等待时长</TableHead>
            <TableHead>运行</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.items.map((item) => (
            <TableRow key={item.id}>
              <TableCell className="tabular-nums">{item.decidedAt.toLocaleString("zh-CN")}</TableCell>
              <TableCell className="font-medium">{item.agentName}</TableCell>
              <TableCell>{item.toolNames}</TableCell>
              <TableCell>
                <Badge variant={DECISION_BADGE[item.decision].variant}>{DECISION_BADGE[item.decision].label}</Badge>
              </TableCell>
              <TableCell>{item.operatorName ?? "—"}</TableCell>
              <TableCell className="tabular-nums">{waitText(item.waitingMs)}</TableCell>
              <TableCell>
                <Link href={`/runs/${item.runId}`} className="text-sm underline-offset-4 hover:underline">
                  查看
                </Link>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Pager of={items} href="/approvals" query={{ ...sp, view: "done" }} className="border-t" />
    </Card>
  );
}

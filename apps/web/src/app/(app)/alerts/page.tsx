import type { Metadata } from "next";
import { cookies } from "next/headers";
import { BellRing } from "lucide-react";
import { listAlertEvents, listAlertRules } from "@/lib/server/alerts";
import { ALL, pagePaging } from "@/lib/server/paging";
import { Pager } from "@/components/pager";
import { listAgents } from "@/lib/server/agents";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { SectionTitle } from "@/components/section-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { alertMetricLabel, webhookKindLabel } from "@/lib/ui/labels";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { AlertEnabledToggle } from "./alert-enabled-toggle";
import { AlertRuleDialog } from "./alert-rule-dialog";
import { AlertTestNotifyButton } from "./alert-test-notify-button";

export const metadata: Metadata = { title: "告警 · Agent Base" };
export const dynamic = "force-dynamic";

function formatValue(metric: string, v: number): string {
  if (metric === "p95_latency") return `${Math.round(v)} ms`;
  return Number(v.toFixed(4)).toString();
}

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user) {
    return (
      <div className="grid gap-6">
        <PageHeader title="告警" />
        <p className="text-muted-foreground">请先登录。</p>
      </div>
    );
  }

  const query = await searchParams;
  // 规则走 ?page=，事件走 ?events=
  const [rules, events, agents] = await Promise.all([listAlertRules(pagePaging(query)), listAlertEvents(pagePaging({ page: query.events })), listAgents(ALL)]);
  const agentOptions = agents.items.map((a) => ({ id: a.id, name: a.name }));
  const createTrigger = <AlertRuleDialog agents={agentOptions} />;

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader title="告警" description="按时间窗监控错误率、延迟与评审均分，越过阈值时通过 webhook 通知" />

      <section className="grid min-w-0 gap-4">
        <div className="flex items-center justify-between gap-4">
          <SectionTitle>告警规则</SectionTitle>
          {rules.items.length > 0 ? createTrigger : null}
        </div>
        {rules.items.length === 0 ? (
          <Empty className="min-h-52">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BellRing />
              </EmptyMedia>
              <EmptyTitle>还没有告警规则</EmptyTitle>
              <EmptyDescription>新建规则监控智能体或全平台的错误率、p95 延迟与评审均分变化。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{createTrigger}</EmptyContent>
          </Empty>
        ) : (
          <Card className="gap-0 overflow-hidden py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>范围</TableHead>
                  <TableHead>指标 / 阈值</TableHead>
                  <TableHead>窗口</TableHead>
                  <TableHead>通知渠道</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell>{r.agentName ?? "全平台"}</TableCell>
                    <TableCell>
                      {alertMetricLabel(r.metric)} &gt; {formatValue(r.metric, r.threshold)}
                    </TableCell>
                    <TableCell>{r.windowMinutes} 分钟</TableCell>
                    <TableCell>{webhookKindLabel(r.webhookKind)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <AlertEnabledToggle id={r.id} name={r.name} enabled={r.enabled} />
                        {r.breachSince ? <Badge variant="destructive">违规中</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <AlertTestNotifyButton id={r.id} name={r.name} />
                        <AlertRuleDialog
                          agents={agentOptions}
                          ruleId={r.id}
                          initial={{
                            name: r.name,
                            agentId: r.agentId,
                            windowMinutes: r.windowMinutes,
                            metric: r.metric as "error_rate" | "p95_latency" | "judge_score_drop",
                            threshold: r.threshold,
                            webhookKind: r.webhookKind as "slack" | "wecom" | "dingtalk",
                            webhookUrl: r.webhookUrl,
                            enabled: r.enabled,
                          }}
                        />
                        <DeleteConfirmDialog
                          name={r.name}
                          title={`删除告警规则「${r.name}」？`}
                          description="删除后不再监控，历史触发记录一并删除。"
                          endpoint={`/api/alerts/${r.id}`}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          <Pager of={rules} href="/alerts" query={query} className="border-t" />
          </Card>
        )}
      </section>

      <section className="grid min-w-0 gap-3">
        <SectionTitle>最近触发</SectionTitle>
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>时间</TableHead>
                <TableHead>规则</TableHead>
                <TableHead>指标</TableHead>
                <TableHead>触发值 / 阈值</TableHead>
                <TableHead>通知</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                    暂无触发记录
                  </TableCell>
                </TableRow>
              ) : (
                events.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{e.firedAt.toLocaleString()}</TableCell>
                    <TableCell className="font-medium">{e.ruleName}</TableCell>
                    <TableCell>{alertMetricLabel(e.metric)}</TableCell>
                    <TableCell>
                      {formatValue(e.metric, e.metricValue)} / {formatValue(e.metric, e.threshold)}
                    </TableCell>
                    <TableCell>
                      {e.notified ? (
                        <Badge variant="success">已通知</Badge>
                      ) : (
                        <Badge variant="destructive" title={e.error ?? undefined}>
                          通知失败
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <Pager of={events} href="/alerts" query={query} param="events" className="border-t" />
        </Card>
      </section>
    </div>
  );
}

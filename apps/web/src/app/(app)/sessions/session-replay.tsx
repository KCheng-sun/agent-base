"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChatMessageView } from "@/components/chat/chat-message";
import { SessionSummaryBanner } from "@/components/session-summary-banner";
import { applyRunDetail, newAssistant, type ChatMessage, type ChatRunDetail } from "@/lib/chat-model";
import { runModeLabel } from "@/lib/ui/labels";
import { toast } from "sonner";
import { mutate } from "@/lib/ui/mutate";
import type { SessionDetail } from "@/lib/server/sessions";

type Run = ChatRunDetail["run"];

/** 历史运行 → 「用户 / 助手」消息对：步骤、待审批、失败原因都已带齐，渲染与对话页同一套组件。 */
function toMessages(runs: SessionDetail["runs"]["items"]): ChatMessage[] {
  return runs.flatMap((r) => {
    const run: Run = { id: r.id, status: r.status, input: r.input, finalOutput: r.finalOutput, failureReason: r.failureReason, createdAt: r.createdAt, pendingApproval: r.pendingApproval };
    return [{ role: "user", text: r.input }, applyRunDetail(newAssistant(r.id), { run, steps: r.steps })] as ChatMessage[];
  });
}

/** 右侧回放区：会话头（标题 / 智能体 / 模式 / 轮数）+「继续对话」「删除」+ 全部消息。 */
export function SessionReplay({ detail, updatedAtText }: { detail: SessionDetail; updatedAtText: string }) {
  const { session, runs } = detail;
  const router = useRouter();
  const messages = toMessages(runs.items);

  async function onDelete() {
    if (!(await mutate(`/api/sessions/${session.id}`, { method: "DELETE" }, "删除会话失败"))) return;
    toast.success("已删除会话");
    // 去掉地址栏里的选中项再刷新：右侧自动切到剩下的第一条，而不是留着已删内容
    const url = new URL(window.location.href);
    url.searchParams.delete("session");
    router.replace(`${url.pathname}${url.search}`);
    router.refresh();
  }

  async function onDecide(runId: string, action: "approved" | "rejected") {
    if (await mutate(`/api/runs/${runId}/${action === "approved" ? "approve" : "reject"}`, { method: "POST" })) router.refresh();
  }

  return (
    <div className="grid min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
        <div className="grid gap-1">
          <h2 className="text-base font-semibold">{session.title}</h2>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{session.agentName}</span>
            <Badge variant="secondary">{runModeLabel(session.mode)}</Badge>
            <span>
              {runs.total} 轮 · 最近活跃 {updatedAtText}
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/agents?agent=${session.agentId}&session=${session.id}`}>继续对话</Link>
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="sm">
                删除
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>删除会话？</AlertDialogTitle>
                <AlertDialogDescription>「{session.title}」会从历史会话中移除，不能恢复；其中的运行记录仍可在「运行记录」里查看。</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction onClick={onDelete}>删除</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </header>
      <div className="grid gap-6 p-4 md:p-6">
        <SessionSummaryBanner summary={session.summary} summarizedRounds={session.summarizedRounds} />
        {messages.map((m, i) => (
          <ChatMessageView key={i} message={m} onDecide={onDecide} />
        ))}
      </div>
    </div>
  );
}

import { Button } from "@/components/ui/button";
import type { AssistantState } from "@/lib/chat-model";

/** 敏感工具的审批：待批准时给按钮；操作后变成一行说明。 */
export function ApprovalCard({ message, onDecide }: { message: AssistantState; onDecide: (runId: string, action: "approved" | "rejected") => void }) {
  const { pendingApproval, decision } = message;
  const rejected = decision === "rejected" || message.failureReason === "approval_rejected";
  if (rejected) {
    const names = pendingApproval?.toolCalls.map((t) => t.call.name).join("、");
    return <p className="text-sm text-muted-foreground">已拒绝执行 {names ?? "敏感工具"}，运行已结束。</p>;
  }
  if (decision === "approved") {
    const settled = message.phase === "done" || message.phase === "failed";
    return <p className="text-sm text-muted-foreground">{settled ? "已批准" : "已批准，继续执行…"}</p>;
  }
  if (message.phase !== "waiting_approval" || !pendingApproval) return null;
  return (
    <div role="region" aria-label="待批准操作" className="grid gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
      <p className="font-medium">这个操作需要你的批准：</p>
      <ul className="grid gap-1">
        {pendingApproval.toolCalls.map(({ call }) => (
          <li key={call.id} className="break-all">
            <code className="font-medium">{call.name}</code>(<code>{JSON.stringify(call.args)}</code>)
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={() => onDecide(message.runId, "approved")}>
          批准
        </Button>
        <Button size="sm" variant="outline" onClick={() => onDecide(message.runId, "rejected")}>
          拒绝
        </Button>
      </div>
    </div>
  );
}

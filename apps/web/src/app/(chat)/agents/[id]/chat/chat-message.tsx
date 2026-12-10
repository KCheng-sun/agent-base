import { Streamdown } from "streamdown";
import { ApprovalCard } from "./approval-card";
import { ProcessPanel } from "./process-panel";
import { processItems, runningLabel, type AssistantState, type ChatMessage } from "@/lib/chat-model";

type Props = { message: ChatMessage; onDecide: (runId: string, action: "approved" | "rejected") => void };

/** 一条消息：用户是右对齐气泡；助手是左侧的过程面板 + 审批卡片 + Markdown 回答。 */
export function ChatMessageView({ message, onDecide }: Props) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl bg-primary px-4 py-2 text-primary-foreground">{message.text}</div>
      </div>
    );
  }
  const m = message;
  const items = processItems(m.steps, { status: m.phase === "done" ? "succeeded" : m.phase, failureReason: m.failureReason });
  const showStatus = m.phase === "running";
  return (
    <article className="grid max-w-[92%] gap-2" aria-busy={m.phase === "running" || m.phase === "waiting_approval"}>
      {showStatus ? (
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {runningLabel(items)}
        </p>
      ) : null}
      <ProcessPanel items={items} phase={m.phase} />
      <ApprovalCard message={m} onDecide={onDecide} />
      {m.text ? (
        <div className="chat-markdown grid gap-2">
          <Streamdown mode="static">{m.text}</Streamdown>
        </div>
      ) : null}
      {m.phase === "failed" && m.failureReason !== "approval_rejected" ? (
        <p className="text-sm text-destructive">运行失败：{m.failureReason ?? "未知原因"}</p>
      ) : null}
      {m.error ? <p className="text-sm text-destructive">出错：{m.error}</p> : null}
    </article>
  );
}

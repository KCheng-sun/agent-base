import { Streamdown } from "streamdown";
import { ApprovalCard } from "./approval-card";
import { ProcessPanel } from "./process-panel";
import { ReasoningBox } from "./reasoning-box";
import { isThinking, processItems, runningLabel, type ChatMessage } from "@/lib/chat-model";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

type Props = { message: ChatMessage; onDecide: (runId: string, action: "approved" | "rejected") => void };

/** 一条消息：用户是右对齐气泡；助手是左侧的思考过程 + 过程面板 + 审批卡片 + Markdown 回答。 */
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
  // 思考区展开时它自己带「思考中…」，状态行只负责其余阶段
  const showStatus = m.phase === "running" && !isThinking(m);
  return (
    <article className="grid max-w-[92%] gap-2" aria-busy={m.phase === "running" || m.phase === "waiting_approval"}>
      {showStatus ? (
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {runningLabel(items, m.liveText !== "")}
        </p>
      ) : null}
      <ReasoningBox message={m} />
      <ProcessPanel steps={m.steps} phase={m.phase} runId={m.runId} />
      <ApprovalCard message={m} onDecide={onDecide} />
      {m.text ? (
        <div className="chat-markdown grid gap-2">
          <Streamdown mode="static">{m.text}</Streamdown>
        </div>
      ) : null}
      {m.phase === "failed" && m.failureReason !== "approval_rejected" ? (
        <Alert variant="destructive">
          <AlertTitle>运行失败</AlertTitle>
          <AlertDescription>{m.failureReason ?? "未知原因"}</AlertDescription>
        </Alert>
      ) : null}
      {m.error ? (
        <Alert variant="destructive">
          <AlertTitle>出错</AlertTitle>
          <AlertDescription>{m.error}</AlertDescription>
        </Alert>
      ) : null}
    </article>
  );
}

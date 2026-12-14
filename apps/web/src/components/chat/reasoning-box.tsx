import { Brain } from "lucide-react";
import { isThinking, reasoningOf, type AssistantState } from "@/lib/chat-model";

/** 思考过程：思考时自动展开，出正文 / 开始调工具 / 运行结束后折叠；内容取 reasoningOf（实时优先，历史从步骤还原）。 */
export function ReasoningBox({ message }: { message: AssistantState }) {
  const reasoning = reasoningOf(message);
  const thinking = isThinking(message);
  if (!reasoning) return null;
  return (
    // open 只在值变化时写入 DOM：思考结束后收起，之后读者仍可手动展开
    <details open={thinking} data-reasoning={thinking ? "thinking" : "done"} className="group/reason rounded-lg border text-sm">
      <summary className="flex list-none cursor-pointer items-center gap-2 px-3 py-2 text-muted-foreground">
        <Brain className="size-4" aria-hidden="true" />
        <span>{thinking ? "思考中…" : "思考过程"}</span>
      </summary>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all border-t px-3 py-2 text-xs text-muted-foreground">{reasoning}</pre>
    </details>
  );
}

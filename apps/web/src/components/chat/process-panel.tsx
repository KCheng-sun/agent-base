import { CircleCheck, CircleAlert } from "lucide-react";
import { buildProcessTree, type StepRecord } from "@agent-base/core";
import { ProcessGraph } from "@/components/process-graph";
import { processItems, processSummary, type AssistantState, type ChatStep } from "@/lib/chat-model";

/** 每条助手回答上方的「过程」折叠面板：只有列表视图、只展示步骤；图形流程图与「从此处重跑」统一在运行记录的详情页。 */
export function ProcessPanel({ steps, phase, runId }: { steps: ChatStep[]; phase: AssistantState["phase"]; runId: string }) {
  if (steps.length === 0) return null;
  const run = { status: phase === "done" ? "succeeded" : phase, failureReason: null };
  const { count, totalMs } = processSummary(processItems(steps, run));
  const running = phase === "running" || phase === "waiting_approval";
  return (
    <details className="group rounded-lg border text-sm">
      <summary className="flex list-none cursor-pointer items-center gap-2 px-3 py-2">
        <span>
          过程 · {count} 步{running ? "" : ` · ${(totalMs / 1000).toFixed(1)}s`}
        </span>
        {phase === "failed" ? <CircleAlert className="size-4 text-destructive" aria-label="失败" /> : null}
        {phase === "done" ? <CircleCheck className="size-4 text-success" aria-label="成功" /> : null}
      </summary>
      <div className="border-t p-3">
        <ProcessGraph nodes={buildProcessTree(steps as unknown as StepRecord[], { runStatus: run.status })} runId={runId} runStatus={run.status} views={["list"]} forkable={false} />
      </div>
    </details>
  );
}

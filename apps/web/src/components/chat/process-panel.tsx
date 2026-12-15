import { CircleCheck, CircleAlert } from "lucide-react";
import { buildProcessTree, type StepRecord } from "@agent-base/core";
import { ProcessTree } from "@/components/process-tree";
import { processItems, processSummary, type AssistantState, type ChatStep } from "@/lib/chat-model";

/** 每条助手回答上方的「过程」折叠面板：树状渲染交给共享 ProcessTree，节点可「从此处重跑」（跳到派生运行详情）。 */
export function ProcessPanel({ steps, phase, runId }: { steps: ChatStep[]; phase: AssistantState["phase"]; runId: string }) {
  if (steps.length === 0) return null;
  const run = { status: phase === "done" ? "succeeded" : phase, failureReason: null };
  const { count, totalMs } = processSummary(processItems(steps, run));
  const running = phase === "running" || phase === "waiting_approval";
  return (
    <ProcessTree
      nodes={buildProcessTree(steps as unknown as StepRecord[], { runStatus: run.status })}
      runId={runId}
      summary={
        <>
          <span>
            过程 · {count} 步{running ? "" : ` · ${(totalMs / 1000).toFixed(1)}s`}
          </span>
          {phase === "failed" ? <CircleAlert className="size-4 text-destructive" aria-label="失败" /> : null}
          {phase === "done" ? <CircleCheck className="size-4 text-success" aria-label="成功" /> : null}
        </>
      }
    />
  );
}

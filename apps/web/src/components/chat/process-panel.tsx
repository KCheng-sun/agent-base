import { ChevronRight, CircleCheck, CircleAlert, Cpu, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { processSummary, type AssistantState, type ProcessItem } from "@/lib/chat-model";

/** 面板里一行的展开内容：限高滚动。 */
function Body({ children }: { children: React.ReactNode }) {
  return <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs">{children}</pre>;
}

function Row({ item }: { item: ProcessItem }) {
  const Icon = item.kind === "model" ? Cpu : Wrench;
  const approvalTone = item.kind === "tool" ? item.approval : "none";
  return (
    <li>
      <details className="group/row rounded border px-2 py-1">
        <summary className="flex cursor-pointer list-none items-center gap-2">
          <ChevronRight className="size-3.5 shrink-0 transition-transform group-open/row:rotate-90" aria-hidden="true" />
          <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="font-medium">{item.title}</span>
          {item.kind === "model" ? (
            <span className="text-xs text-muted-foreground">
              {item.model} · {item.durationMs} ms{item.tokens === null ? "" : ` · ${item.tokens} tokens`}
            </span>
          ) : item.durationMs === null ? null : (
            <span className="text-xs text-muted-foreground">{item.durationMs} ms</span>
          )}
          {item.note ? (
            <Badge variant={approvalTone === "rejected" ? "destructive" : approvalTone === "waiting" ? "outline" : "secondary"}>{item.note}</Badge>
          ) : null}
          {item.error ? <CircleAlert className="size-3.5 shrink-0 text-destructive" aria-label="出错" /> : null}
        </summary>
        <div className="grid gap-1 pt-1 pl-6 text-xs">
          {item.kind === "model" ? (
            <>
              {item.reasoning ? <p className="text-muted-foreground">思考过程</p> : null}
              {item.reasoning ? <Body>{item.reasoning}</Body> : null}
              {item.content ? <Body>{item.content}</Body> : null}
              {item.toolCalls.map((c, i) => (
                <Body key={i}>
                  {c.name}({JSON.stringify(c.args, null, 2)})
                </Body>
              ))}
            </>
          ) : (
            <>
              <Body>{JSON.stringify(item.args, null, 2)}</Body>
              {item.output === undefined ? null : <Body>{typeof item.output === "string" ? item.output : JSON.stringify(item.output, null, 2)}</Body>}
            </>
          )}
          {item.error ? <p className="text-destructive">{item.error}</p> : null}
        </div>
      </details>
    </li>
  );
}

/** 每条助手回答上方的「过程」折叠面板。 */
export function ProcessPanel({ items, phase }: { items: ProcessItem[]; phase: AssistantState["phase"] }) {
  if (items.length === 0) return null;
  const { count, totalMs } = processSummary(items);
  const running = phase === "running" || phase === "waiting_approval";
  return (
    <details className="group rounded-lg border text-sm">
      <summary className="flex list-none cursor-pointer items-center gap-2 px-3 py-2">
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span>
          过程 · {count} 步{running ? "" : ` · ${(totalMs / 1000).toFixed(1)}s`}
        </span>
        {phase === "failed" ? <CircleAlert className="size-4 text-destructive" aria-label="失败" /> : null}
        {phase === "done" ? <CircleCheck className="size-4 text-success" aria-label="成功" /> : null}
      </summary>
      <ul className="grid gap-2 border-t p-3">
        {items.map((it) => (
          <Row key={it.seq} item={it} />
        ))}
      </ul>
    </details>
  );
}

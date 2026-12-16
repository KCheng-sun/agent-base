"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  ChevronRight,
  CircleAlert,
  Cpu,
  MessageSquare,
  RotateCcw,
  Wrench,
} from "lucide-react";
import {
  MAX_TREE_DEPTH,
  type ProcessNode,
  type StepRecord,
} from "@agent-base/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/** 与 GET /api/runs/{id} 的 steps JSON 一致（不从 lib/server 导入）。 */
export type TreeStepInput = Pick<
  StepRecord,
  | "seq"
  | "type"
  | "durationMs"
  | "tokens"
  | "model"
  | "input"
  | "output"
  | "error"
>;

export interface ProcessTreeProps {
  nodes: ProcessNode[];
  /** 本条运行的 id：提供时每个模型 / 工具节点显示「从此处重跑」。 */
  runId?: string;
  /** 子树深度（根为 0）；≥ MAX_TREE_DEPTH 时子智能体节点只给跳转链接。 */
  depth?: number;
  /** 顶部折叠面板的标题；不传则直接渲染列表（对话工作区已外包 details）。 */
  summary?: ReactNode;
}

function Body({ children }: { children: ReactNode }) {
  return (
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs">
      {children}
    </pre>
  );
}

const isText = (v: unknown): v is string => typeof v === "string";

/** 懒加载子运行步骤：首次展开时拉 GET /api/runs/{childRunId}，再递归渲染。 */
function ChildRunTree({ runId, depth }: { runId: string; depth: number }) {
  const [state, setState] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "ready"; nodes: ProcessNode[] }
    | { status: "error"; message: string }
  >({ status: "idle" });
  async function load() {
    if (state.status !== "idle") return;
    setState({ status: "loading" });
    try {
      const res = await fetch(`/api/runs/${runId}`);
      const body = (await res.json().catch(() => ({}))) as {
        steps?: TreeStepInput[];
        error?: string;
      };
      if (!res.ok) throw new Error(body.error ?? "加载失败");
      const { buildProcessTree } = await import("@agent-base/core");
      setState({ status: "ready", nodes: buildProcessTree(body.steps ?? []) });
    } catch (e) {
      setState({
        status: "error",
        message: e instanceof Error ? e.message : "加载失败",
      });
    }
  }
  if (depth >= MAX_TREE_DEPTH) {
    return (
      <Link
        href={`/runs/${runId}`}
        className="text-xs underline underline-offset-3"
      >
        子运行层级过深，打开运行 {runId.slice(0, 8)} 查看
      </Link>
    );
  }
  return (
    <div className="grid gap-1 border-l pl-3">
      <Link
        href={`/runs/${runId}`}
        className="text-xs underline underline-offset-3"
      >
        打开子运行 {runId.slice(0, 8)}
      </Link>
      {state.status === "loading" ? (
        <p className="text-xs text-muted-foreground">加载子运行步骤…</p>
      ) : null}
      {state.status === "error" ? (
        <p className="text-xs text-destructive">{state.message}</p>
      ) : null}
      {state.status === "ready" ? (
        <ProcessTree nodes={state.nodes} runId={runId} depth={depth + 1} />
      ) : null}
    </div>
  );
}

/** 「从此处重跑」：POST /api/runs/{runId}/fork，成功后跳到派生运行详情；列表与流程图抽屉共用。 */
export function ForkButton({
  runId,
  seq,
  onError,
}: {
  runId: string;
  seq: number;
  onError: (message: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function onFork() {
    setBusy(true);
    try {
      const res = await fetch(`/api/runs/${runId}/fork`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        run?: { id: string };
        error?: string;
      };
      if (res.ok && body.run) {
        router.push(`/runs/${body.run.id}`);
        return;
      }
      onError(body.error ?? "重跑失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={onFork}
      aria-label={`从此处重跑 第 ${seq} 步`}
    >
      <RotateCcw className="size-3" aria-hidden="true" />
      从此处重跑
    </Button>
  );
}

function NodeRow({
  node,
  runId,
  depth,
}: {
  node: ProcessNode;
  runId?: string;
  depth: number;
}) {
  const [error, setError] = useState<string | null>(null);
  const isModel = node.kind === "model";
  const isTool = node.kind === "tool";
  const Icon = isModel ? Cpu : node.kind === "final" ? MessageSquare : Wrench;
  const approvalTone = isTool ? node.approval : "none";
  const note = !isTool
    ? null
    : node.approval === "approved"
      ? "敏感 · 已批准"
      : node.approval === "waiting"
        ? "等待批准"
        : node.approval === "rejected"
          ? "已拒绝"
          : null;

  return (
    <li>
      <details
        className="group/row rounded border px-2 py-1"
        data-node-kind={node.kind}
        data-seq={node.seq}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2">
          <ChevronRight
            className="size-3.5 shrink-0 transition-transform group-open/row:rotate-90"
            aria-hidden="true"
          />
          <Icon
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span className="font-medium">
            {isModel
              ? "思考"
              : node.kind === "final"
                ? "最终回答"
                : `调用工具 ${node.name}`}
          </span>
          {isModel ? (
            <span className="text-xs text-muted-foreground">
              {node.model} · {node.durationMs} ms
              {node.tokens === null ? "" : ` · ${node.tokens} tokens`}
            </span>
          ) : node.durationMs === null ? null : (
            <span className="text-xs text-muted-foreground">
              {node.durationMs} ms
            </span>
          )}
          {isModel && node.attempts > 1 ? (
            <Badge variant="warning">重试 {node.attempts - 1} 次</Badge>
          ) : null}
          {isModel && node.switchedFallback ? (
            <Badge variant="info">已切备选 {node.fallbackModel}</Badge>
          ) : null}
          {isTool && node.attempt > 1 ? (
            <Badge variant="warning">第 {node.attempt} 次尝试</Badge>
          ) : null}
          {isTool && node.childRunId ? (
            <Badge variant="secondary">子智能体</Badge>
          ) : null}
          {note ? (
            <Badge
              variant={
                approvalTone === "rejected"
                  ? "destructive"
                  : approvalTone === "waiting"
                    ? "outline"
                    : "secondary"
              }
            >
              {note}
            </Badge>
          ) : null}
          {node.error ? (
            <CircleAlert
              className="size-3.5 shrink-0 text-destructive"
              aria-label="出错"
            />
          ) : null}
        </summary>
        <div className="grid gap-1 pt-1 pl-6 text-xs">
          {runId && node.kind !== "final" ? (
            <ForkButton runId={runId} seq={node.seq} onError={setError} />
          ) : null}
          {node.kind === "final" ? (
            <Body>{node.content}</Body>
          ) : isModel ? (
            <>
              {node.errors.length > 0 ? (
                <p className="text-destructive">
                  失败尝试：{node.errors.join("；")}
                </p>
              ) : null}
              {node.reasoning ? (
                <p className="text-muted-foreground">思考过程</p>
              ) : null}
              {node.reasoning ? <Body>{node.reasoning}</Body> : null}
              {node.content ? <Body>{node.content}</Body> : null}
              {node.toolCalls.map((c, i) => (
                <Body key={i}>
                  {c.name}({JSON.stringify(c.args, null, 2)})
                </Body>
              ))}
            </>
          ) : (
            <>
              <Body>{JSON.stringify(node.args, null, 2)}</Body>
              {node.output === undefined ? null : (
                <Body>
                  {isText(node.output)
                    ? node.output
                    : JSON.stringify(node.output, null, 2)}
                </Body>
              )}
              {node.childRunId ? (
                <ChildRunTree runId={node.childRunId} depth={depth + 1} />
              ) : null}
            </>
          )}
          {node.error ? <p className="text-destructive">{node.error}</p> : null}
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      </details>
    </li>
  );
}

/** 树状过程视图：对话工作区与运行详情页共用（design D5）。 */
export function ProcessTree({
  nodes,
  runId,
  depth = 0,
  summary,
}: ProcessTreeProps) {
  const list = (
    <ul className="grid gap-2">
      {nodes.map((n) => (
        <NodeRow
          key={`${n.kind}-${n.seq}`}
          node={n}
          runId={runId}
          depth={depth}
        />
      ))}
    </ul>
  );
  if (summary === undefined) return list;
  return (
    <details className="group rounded-lg border text-sm">
      <summary className="flex list-none cursor-pointer items-center gap-2 px-3 py-2">
        <ChevronRight
          className="size-4 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
        {summary}
      </summary>
      <div className="border-t p-3">{list}</div>
    </details>
  );
}

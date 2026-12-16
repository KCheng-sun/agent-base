"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CircleAlert,
  CircleCheck,
  MessageSquare,
  Minus,
  Plus,
  Clock3,
  Cpu,
  Loader2,
  Wrench,
} from "lucide-react";
import {
  buildProcessTree,
  MAX_TREE_DEPTH,
  type ProcessNode,
} from "@agent-base/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  ForkButton,
  ProcessTree,
  type TreeStepInput,
} from "@/components/process-tree";
import { isTerminalStatus } from "@/lib/chat-model";
import { followRun, type FlowState } from "@/lib/run-flow";
import { cn } from "@/lib/utils";

export interface ProcessGraphProps {
  nodes: ProcessNode[];
  /** 本条运行的 id：提供时节点抽屉里有「从此处重跑」，未结束时订阅事件流实时刷新。 */
  runId?: string;
  runStatus?: string;
  failureReason?: string | null;
  defaultView?: "graph" | "list";
  /** 可用视图；只有一项时不渲染切换栏（对话过程面板只给列表）。 */
  views?: Array<"graph" | "list">;
}

type NodeStatus = "running" | "waiting" | "failed" | "done";

const NODE_STATUS_LABEL: Record<NodeStatus, string> = {
  running: "进行中",
  waiting: "等待批准",
  failed: "失败",
  done: "完成",
};
const NODE_STATUS_VARIANT: Record<
  NodeStatus,
  "info" | "warning" | "destructive" | "secondary"
> = {
  running: "info",
  waiting: "warning",
  failed: "destructive",
  done: "secondary",
};

/** 节点自身带错误即失败；工具没有结果时看运行：停在审批闸门是等待批准，还在跑是进行中，运行已结束却没结果算失败。 */
export function nodeStatus(node: ProcessNode, runStatus: string): NodeStatus {
  if (node.error) return "failed";
  if (node.kind === "final") return "done";
  if (node.kind === "tool" && node.output === undefined) {
    if (node.approval === "waiting" && runStatus === "waiting_approval")
      return "waiting";
    return isTerminalStatus(runStatus) ? "failed" : "running";
  }
  return "done";
}

const isText = (v: unknown): v is string => typeof v === "string";
const previewOf = (v: unknown) =>
  v === undefined || v === null ? "" : isText(v) ? v : JSON.stringify(v);
const nodeTitle = (node: ProcessNode) =>
  node.kind === "model"
    ? "思考"
    : node.kind === "final"
      ? "最终回答"
      : `调用工具 ${node.name}`;
/** 节点 / 容器框在整页里唯一的 key：子智能体节点属于子运行，抽屉关闭后按它找回焦点。 */
const nodeKeyOf = (node: ProcessNode, runId?: string) =>
  `${runId ? runId + ":" : ""}${node.kind}:${node.seq}`;
const frameKeyOf = (childRunId: string) => `${childRunId}-frame`;

// ---------- 连线（纯函数，便于单测） ----------

export interface LogicalEdge {
  from: string;
  to: string;
  /** 去程：连到容器框（子智能体）而不是下一个节点。 */
  toFrame?: boolean;
  /** 回程：从容器框出发（子运行的结果作为工具输出回到主干）。 */
  fromFrame?: boolean;
  label: string;
}

/** 主干相邻节点依次相连：进入工具标「调用 xxx」，回到模型标「返回结果」；子智能体节点另连到它的容器框。 */
export function edgesOf(nodes: ProcessNode[], runId?: string): LogicalEdge[] {
  const out: LogicalEdge[] = [];
  for (const [i, node] of nodes.entries()) {
    const next = nodes[i + 1];
    const frameKey =
      node.kind === "tool" && node.childRunId
        ? frameKeyOf(node.childRunId)
        : null;
    if (frameKey)
      out.push({
        from: nodeKeyOf(node, runId),
        to: frameKey,
        toFrame: true,
        label: "子运行",
      });
    if (next) {
      const label =
        next.kind === "tool"
          ? `调用 ${next.name}`
          : next.kind === "final"
            ? "给出回答"
            : node.kind === "tool"
              ? "返回结果"
              : "继续";
      // 回程从容器框出发：子运行的结果作为工具输出回到主干
      out.push(
        frameKey
          ? {
              from: frameKey,
              to: nodeKeyOf(next, runId),
              fromFrame: true,
              label,
            }
          : { from: nodeKeyOf(node, runId), to: nodeKeyOf(next, runId), label },
      );
    }
  }
  return out;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EdgeGeom {
  key: string;
  d: string;
  label: { x: number; y: number };
}

/** 容器框标题行的锚点高度（标题在框顶约 22px 处）。 */
const FRAME_ANCHOR_Y = 22;

const px = (v: number) => Math.round(v) + 0.5;

/**
 * 按节点实际位置画线：主干从上一节点底边中点连到下一节点顶边中点；
 * 容器框在右侧时从节点右侧出发折线连到框标题，在下方（窄屏单列）时从底边竖直连到框顶；
 * 回程从容器框左下（与标题对称）横着回到主干中线，再下行到下一节点顶边。
 */
export function layoutEdges(
  edges: LogicalEdge[],
  rectOf: (key: string) => Rect | undefined,
): EdgeGeom[] {
  return edges.flatMap((e) => {
    const from = rectOf(e.from);
    const to = rectOf(e.to);
    if (!from || !to) return [];
    const key = `${e.from}->${e.to}`;
    if (e.fromFrame) {
      const sx = px(from.x);
      const sy = px(from.y + from.h - FRAME_ANCHOR_Y);
      const tx = px(to.x + to.w / 2);
      return [
        {
          key,
          d: `M ${sx} ${sy} L ${tx} ${sy} L ${tx} ${px(to.y)}`,
          label: { x: (sx + tx) / 2, y: sy },
        },
      ];
    }
    if (e.toFrame) {
      if (to.x >= from.x + from.w) {
        const sx = px(from.x + from.w);
        const sy = px(from.y + from.h / 2);
        const ty = px(to.y + FRAME_ANCHOR_Y);
        const mx = px((sx + to.x) / 2);
        const d =
          Math.abs(ty - sy) < 2
            ? `M ${sx} ${sy} L ${px(to.x)} ${ty}`
            : `M ${sx} ${sy} L ${mx} ${sy} L ${mx} ${ty} L ${px(to.x)} ${ty}`;
        return [{ key, d, label: { x: mx, y: sy } }];
      }
      const sx = px(from.x + from.w / 2);
      return [
        {
          key,
          d: `M ${sx} ${px(from.y + from.h)} L ${sx} ${px(to.y)}`,
          label: { x: sx, y: (from.y + from.h + to.y) / 2 },
        },
      ];
    }
    const sx = px(from.x + from.w / 2);
    const sy = px(from.y + from.h);
    const tx = px(to.x + to.w / 2);
    const ty = px(to.y);
    const my = px((sy + ty) / 2);
    const d =
      Math.abs(tx - sx) < 2
        ? `M ${sx} ${sy} L ${tx} ${ty}`
        : `M ${sx} ${sy} L ${sx} ${my} L ${tx} ${my} L ${tx} ${ty}`;
    return [{ key, d, label: { x: sx, y: my } }];
  });
}

// ---------- 实时 ----------

/** 流程数据：initial 为空时先拉详情；运行未结束就跟随事件流（见 followRun），到终态停止。 */
function useRunFlow(
  runId: string | null,
  initial: FlowState | null,
  active = true,
) {
  const [flow, setFlow] = useState<FlowState | null>(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!runId || !active) return;
    return followRun({
      runId,
      onFlow: setFlow,
      onError: setError,
      initialStatus: initial?.status ?? null,
    });
    // initial 只在挂载时取一次：同一 runId 的实例不会换初始数据
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, active]);
  return { flow, error };
}

// ---------- 图形视图 ----------

function StatusBadge({ status }: { status: NodeStatus }) {
  const Icon =
    status === "running"
      ? Loader2
      : status === "waiting"
        ? Clock3
        : status === "failed"
          ? CircleAlert
          : CircleCheck;
  return (
    <Badge variant={NODE_STATUS_VARIANT[status]} className="gap-1">
      <Icon
        className={status === "running" ? "size-3 animate-spin" : "size-3"}
        aria-hidden="true"
      />
      {NODE_STATUS_LABEL[status]}
    </Badge>
  );
}

function Body({ children }: { children: ReactNode }) {
  return (
    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-xs">
      {children}
    </pre>
  );
}

function NodeCard({
  node,
  status,
  runId,
  onSelect,
}: {
  node: ProcessNode;
  status: string;
  runId?: string;
  onSelect: (sel: NodeSelection) => void;
}) {
  const isModel = node.kind === "model";
  const isFinal = node.kind === "final";
  const Icon = isModel ? Cpu : isFinal ? MessageSquare : Wrench;
  const state = nodeStatus(node, status);
  const subagent = node.kind === "tool" && node.childRunId !== null;
  const meta = isModel
    ? `${node.model ?? "未知模型"} · ${node.durationMs} ms${node.tokens === null ? "" : ` · ${node.tokens} tokens`}`
    : node.kind === "tool"
      ? node.durationMs === null
        ? "等待结果"
        : `${node.durationMs} ms`
      : "";
  const preview = isModel
    ? node.content || node.reasoning
    : isFinal
      ? node.content
      : previewOf(node.output);
  return (
    <div
      data-node-key={nodeKeyOf(node, runId)}
      data-node-kind={node.kind}
      data-seq={node.seq}
      data-node-status={state}
      className={cn(
        "relative w-full rounded-lg border px-3 py-2 text-sm shadow-sm transition-colors hover:brightness-[0.98] has-[[data-node-button]:focus-visible]:ring-2 has-[[data-node-button]:focus-visible]:ring-ring",
        subagent
          ? "border-warning/40 bg-warning/5"
          : isFinal
            ? "border-success/40 bg-success/5"
            : isModel
              ? "border-primary/30 bg-primary/5"
              : "border-border bg-card",
      )}
    >
      <Button
        type="button"
        variant="ghost"
        data-node-button
        className="h-auto w-full flex-col items-stretch justify-start gap-1 rounded-none border-0 p-0 text-left font-normal whitespace-normal hover:bg-transparent focus-visible:ring-0 active:translate-y-0 dark:hover:bg-transparent"
        onClick={() => onSelect({ node, runId })}
        aria-label={`第 ${node.seq} 步 ${nodeTitle(node)}，${NODE_STATUS_LABEL[state]}`}
      >
        <span className="flex w-full min-w-0 items-center gap-2 pr-20">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-background shadow-xs">
            <Icon
              className="size-3.5 text-muted-foreground"
              aria-hidden="true"
            />
          </span>
          <span className="truncate font-medium">{nodeTitle(node)}</span>
        </span>
        {meta ? (
          <span className="w-full truncate text-xs text-muted-foreground">
            {meta}
          </span>
        ) : null}
        {preview ? (
          <span className="w-full truncate font-mono text-xs text-muted-foreground">
            {preview}
          </span>
        ) : null}
      </Button>
      <span className="absolute right-2 top-2">
        <StatusBadge status={state} />
      </span>
      {(isModel && (node.attempts > 1 || node.switchedFallback)) ||
      (node.kind === "tool" &&
        (node.attempt > 1 || node.approval !== "none")) ? (
        <span className="mt-1 flex flex-wrap gap-1">
          {isModel && node.attempts > 1 ? (
            <Badge variant="warning">重试 {node.attempts - 1} 次</Badge>
          ) : null}
          {isModel && node.switchedFallback ? (
            <Badge variant="info">已切备选 {node.fallbackModel}</Badge>
          ) : null}
          {node.kind === "tool" && node.attempt > 1 ? (
            <Badge variant="warning">第 {node.attempt} 次尝试</Badge>
          ) : null}
          {node.kind === "tool" && node.approval === "approved" ? (
            <Badge variant="secondary">敏感 · 已批准</Badge>
          ) : null}
          {node.kind === "tool" && node.approval === "waiting" ? (
            <Badge variant="outline">等待批准</Badge>
          ) : null}
          {node.kind === "tool" && node.approval === "rejected" ? (
            <Badge variant="destructive">已拒绝</Badge>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** 带标题的虚线容器框（design D2）：默认展开并加载子运行流程画在框内，收起后只剩标题与「展开子流程」。 */
function SubagentFrame({
  childRunId,
  name,
  depth,
  expanded,
  onToggle,
  onSelect,
}: {
  childRunId: string;
  name: string;
  depth: number;
  expanded: boolean;
  onToggle: () => void;
  onSelect: (sel: NodeSelection) => void;
}) {
  const { flow, error } = useRunFlow(childRunId, null, expanded);
  return (
    <div
      id={frameKeyOf(childRunId)}
      data-frame-key={frameKeyOf(childRunId)}
      data-subagent-frame={childRunId}
      className="w-fit min-w-[20rem] max-w-full rounded-xl border border-dashed border-border bg-muted/30 p-3"
    >
      <div className="mb-2 grid gap-1 text-xs">
        <span
          className="block max-w-[26rem] truncate text-sm font-medium"
          title={name}
        >
          子智能体 · {name}
        </span>
        <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <span>运行 {childRunId.slice(0, 8)}</span>
          {flow ? (
            <StatusBadge
              status={
                flow.status === "waiting_approval"
                  ? "waiting"
                  : isTerminalStatus(flow.status)
                    ? flow.status === "failed"
                      ? "failed"
                      : "done"
                    : "running"
              }
            />
          ) : null}
          <Link
            href={`/runs/${childRunId}`}
            className="ml-auto underline underline-offset-3"
          >
            打开子运行
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={onToggle}
          >
            {expanded ? "收起子流程" : "展开子流程"}
          </Button>
        </span>
      </div>
      {expanded ? (
        error ? (
          <p className="text-xs text-destructive">{error}</p>
        ) : !flow ? (
          <p className="text-xs text-muted-foreground">加载子运行步骤…</p>
        ) : depth >= MAX_TREE_DEPTH ? (
          <p className="text-xs text-muted-foreground">
            子运行层级过深，请打开子运行查看
          </p>
        ) : (
          <Diagram
            nodes={flow.nodes}
            status={flow.status}
            runId={childRunId}
            depth={depth}
            onSelect={onSelect}
          />
        )
      ) : (
        <p className="text-xs text-muted-foreground">
          展开后在这里画出子运行的流程
        </p>
      )}
    </div>
  );
}

interface NodeSelection {
  node: ProcessNode;
  /** 节点所属的运行 id（子智能体节点属于子运行）：抽屉里的「从此处重跑」针对它。 */
  runId?: string;
}

/** 左列主干、右列子智能体容器框；连线按实际位置算出来画在覆盖整块的 SVG 上（折线 + 箭头 + 边标签）。 */
function Diagram({
  nodes,
  status,
  runId,
  depth,
  onSelect,
}: {
  nodes: ProcessNode[];
  status: string;
  runId?: string;
  depth: number;
  onSelect: (sel: NodeSelection) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  // 子智能体容器框默认全部展开，只记下用户收起的
  const [collapsedIds, setCollapsedIds] = useState<string[]>([]);
  const [geom, setGeom] = useState<EdgeGeom[]>([]);
  const markerId = `arrow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const edges = useMemo(() => edgesOf(nodes, runId), [nodes, runId]);
  // 没有子智能体时去掉右列，主干居中
  const hasFrame = nodes.some(
    (n) => n.kind === "tool" && n.childRunId !== null,
  );

  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const base = root.getBoundingClientRect();
    const rectOf = (key: string): Rect | undefined => {
      const el = root.querySelector(
        `[data-node-key="${key}"], [data-frame-key="${key}"]`,
      );
      if (!el) return undefined;
      const r = el.getBoundingClientRect();
      return {
        x: r.left - base.left,
        y: r.top - base.top,
        w: r.width,
        h: r.height,
      };
    };
    const next = layoutEdges(edges, rectOf);
    // 几何没变就不触发重渲染，避免 ResizeObserver → setState 的循环
    setGeom((prev) =>
      prev.length === next.length &&
      prev.every(
        (g, i) =>
          g.d === next[i]!.d &&
          g.label.x === next[i]!.label.x &&
          g.label.y === next[i]!.label.y,
      )
        ? prev
        : next,
    );
  }, [edges]);

  useLayoutEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (rootRef.current) observer.observe(rootRef.current);
    void document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [measure, collapsedIds]);

  return (
    <div
      ref={rootRef}
      className={cn(
        "relative",
        hasFrame ? "min-w-[40rem]" : "mx-auto w-fit min-w-[16rem]",
      )}
      data-diagram={depth}
    >
      <svg
        data-edge-layer
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      >
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path
              d="M 0 0 L 10 5 L 0 10 z"
              className="fill-muted-foreground/70"
            />
          </marker>
        </defs>
        {geom.map((g) => (
          <path
            key={g.key}
            data-edge
            d={g.d}
            className="stroke-muted-foreground/70"
            strokeWidth={1.5}
            fill="none"
            markerEnd={`url(#${markerId})`}
          />
        ))}
      </svg>
      {geom.map((g) => (
        <span
          key={`${g.key}-label`}
          aria-hidden="true"
          className="pointer-events-none absolute flex max-w-[15rem] -translate-x-1/2 -translate-y-1/2 items-center bg-background px-1 text-xs whitespace-nowrap text-muted-foreground"
          style={{ left: g.label.x, top: g.label.y }}
        >
          <span className="truncate">
            {edges.find((e) => `${e.from}->${e.to}` === g.key)?.label}
          </span>
        </span>
      ))}
      <ol
        className={cn(
          "relative grid gap-y-14",
          hasFrame ? "grid-cols-[16rem_1fr] gap-x-16" : "grid-cols-[16rem]",
        )}
        aria-label={depth === 0 ? "运行流程" : "子运行流程"}
      >
        {nodes.map((node) => {
          const childRunId = node.kind === "tool" ? node.childRunId : null;
          return (
            <li
              key={`${node.kind}-${node.seq}`}
              className={
                hasFrame ? "col-span-2 grid grid-cols-subgrid" : undefined
              }
            >
              <div className="self-start">
                <NodeCard
                  node={node}
                  status={status}
                  runId={runId}
                  onSelect={onSelect}
                />
              </div>
              {hasFrame ? (
                <div className="self-start">
                  {childRunId ? (
                    <SubagentFrame
                      childRunId={childRunId}
                      name={node.kind === "tool" ? node.name : ""}
                      depth={depth + 1}
                      expanded={!collapsedIds.includes(childRunId)}
                      onToggle={() =>
                        setCollapsedIds((v) =>
                          v.includes(childRunId)
                            ? v.filter((id) => id !== childRunId)
                            : [...v, childRunId],
                        )
                      }
                      onSelect={onSelect}
                    />
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
const ZOOM_STEP = 0.25;

/** 独立渲染区（ui-patterns「占位高的图形」）：上限高度、内部滚动，自带缩放工具栏；zoom 只作用于图，不改变页面其它部分。 */
function ZoomViewport({ children }: { children: ReactNode }) {
  const [zoom, setZoom] = useState(1);
  const move = (delta: number) =>
    setZoom((z) =>
      Math.min(
        ZOOM_MAX,
        Math.max(ZOOM_MIN, Math.round((z + delta) / ZOOM_STEP) * ZOOM_STEP),
      ),
    );
  return (
    <div className="grid gap-2">
      <div
        role="toolbar"
        aria-label="流程图缩放"
        className="flex w-fit items-center gap-1"
      >
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label="缩小"
          disabled={zoom <= ZOOM_MIN}
          onClick={() => move(-ZOOM_STEP)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <span
          className="min-w-10 text-center text-xs text-muted-foreground tabular-nums"
          aria-live="polite"
        >
          {Math.round(zoom * 100)}%
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label="放大"
          disabled={zoom >= ZOOM_MAX}
          onClick={() => move(ZOOM_STEP)}
        >
          <Plus aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="重置"
          disabled={zoom === 1}
          onClick={() => setZoom(1)}
        >
          重置
        </Button>
      </div>
      <div className="max-h-[40rem] overflow-auto rounded-md border bg-muted/20 p-4">
        {/* 用 CSS zoom 而非 transform：布局按缩放后的尺寸重算，滚动区与连线坐标都跟着对 */}
        <div data-zoom={zoom} style={{ zoom, width: `${100 / zoom}%` }}>
          {children}
        </div>
      </div>
    </div>
  );
}

// ---------- 抽屉 ----------

export function NodeSheetBody({ node }: { node: ProcessNode }) {
  const isModel = node.kind === "model";
  const isTool = node.kind === "tool";
  return (
    <div className="grid gap-4 px-4 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted-foreground">耗时</dt>
        <dd>
          {node.kind === "model"
            ? `${node.durationMs} ms`
            : node.durationMs === null
              ? "—"
              : `${node.durationMs} ms`}
        </dd>
        {isModel ? (
          <>
            <dt className="text-muted-foreground">token</dt>
            <dd>{node.tokens === null ? "—" : `${node.tokens} tokens`}</dd>
            <dt className="text-muted-foreground">模型</dt>
            <dd>{node.model ?? "—"}</dd>
          </>
        ) : null}
        {isTool && node.childRunId ? (
          <>
            <dt className="text-muted-foreground">子运行</dt>
            <dd>
              <Link
                href={`/runs/${node.childRunId}`}
                className="underline underline-offset-3"
              >
                {node.childRunId.slice(0, 8)}
              </Link>
            </dd>
          </>
        ) : null}
      </dl>
      {node.kind === "final" ? (
        <section className="grid gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">回答</h3>
          <Body>{node.content}</Body>
        </section>
      ) : isModel ? (
        <>
          {node.reasoning ? (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">
                思考过程
              </h3>
              <Body>{node.reasoning}</Body>
            </section>
          ) : null}
          {node.content ? (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">
                回复
              </h3>
              <Body>{node.content}</Body>
            </section>
          ) : null}
          {node.toolCalls.length > 0 ? (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">
                工具调用
              </h3>
              {node.toolCalls.map((c, i) => (
                <Body key={i}>
                  {c.name}({JSON.stringify(c.args, null, 2)})
                </Body>
              ))}
            </section>
          ) : null}
        </>
      ) : (
        <>
          <section className="grid gap-1">
            <h3 className="text-xs font-medium text-muted-foreground">输入</h3>
            <Body>{JSON.stringify(node.args, null, 2)}</Body>
          </section>
          <section className="grid gap-1">
            <h3 className="text-xs font-medium text-muted-foreground">输出</h3>
            {node.output === undefined ? (
              <p className="text-xs text-muted-foreground">尚无结果</p>
            ) : (
              <Body>
                {isText(node.output)
                  ? node.output
                  : JSON.stringify(node.output, null, 2)}
              </Body>
            )}
          </section>
        </>
      )}
      {isModel && node.errors.length > 0 ? (
        <section className="grid gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">
            失败尝试
          </h3>
          <ol className="grid gap-1">
            {node.errors.map((e, i) => (
              <li key={i} className="text-xs text-destructive">
                第 {i + 1} 次：{e}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {node.error ? (
        <p className="text-xs text-destructive">错误：{node.error}</p>
      ) : null}
    </div>
  );
}

/** 抽屉底部的操作：「从此处重跑」（最终回答节点没有）、子智能体节点的「打开子运行」。 */
export function NodeSheetActions({
  node,
  runId,
  onError,
}: {
  node: ProcessNode;
  runId?: string;
  onError: (message: string) => void;
}) {
  return (
    <>
      {runId && node.kind !== "final" ? (
        <ForkButton runId={runId} seq={node.seq} onError={onError} />
      ) : null}
      {node.kind === "tool" && node.childRunId ? (
        <Button asChild variant="outline" size="sm">
          <Link href={`/runs/${node.childRunId}`}>打开子运行</Link>
        </Button>
      ) : null}
    </>
  );
}

export function NodeSheet({
  node,
  runId,
  onClose,
}: {
  node: ProcessNode;
  runId?: string;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <SheetHeader>
        <SheetTitle>{nodeTitle(node)}</SheetTitle>
        <SheetDescription>
          第 {node.seq} 步{runId ? ` · 运行 ${runId.slice(0, 8)}` : ""}
        </SheetDescription>
      </SheetHeader>
      <NodeSheetBody node={node} />
      <SheetFooter className="flex-row flex-wrap gap-2">
        {error ? (
          <p className="w-full text-xs text-destructive">{error}</p>
        ) : null}
        <NodeSheetActions node={node} runId={runId} onError={setError} />
        <Button type="button" variant="outline" onClick={onClose}>
          关闭
        </Button>
      </SheetFooter>
    </>
  );
}

/** 运行流程图（design D2）：图形视图为默认，列表视图为同一数据的无障碍等价视图；点节点开右侧抽屉。 */
export function ProcessGraph({
  nodes,
  runId,
  runStatus = "succeeded",
  failureReason = null,
  defaultView = "graph",
  views = ["graph", "list"],
}: ProcessGraphProps) {
  const [view, setView] = useState(views.includes(defaultView) ? defaultView : views[0]!);
  const [selected, setSelected] = useState<NodeSelection | null>(null);
  // 抽屉关闭时焦点回到刚才的节点（Radix 默认只回到触发器，这里没有触发器）
  const selectedKeyRef = useRef<string | null>(null);
  const select = useCallback((sel: NodeSelection) => {
    selectedKeyRef.current = nodeKeyOf(sel.node, sel.runId);
    setSelected(sel);
  }, []);
  const { flow } = useRunFlow(runId ?? null, { nodes, status: runStatus });
  const current = flow ?? { nodes, status: runStatus };
  const close = useCallback(() => setSelected(null), []);
  return (
    <div className="grid gap-3" data-process-view={view}>
      {views.length > 1 ? (
      <div
        role="group"
        aria-label="视图"
        className="flex w-fit gap-1 rounded-md bg-muted p-1"
      >
        <Button
          type="button"
          size="sm"
          variant={view === "graph" ? "secondary" : "ghost"}
          aria-pressed={view === "graph"}
          onClick={() => setView("graph")}
        >
          流程图
        </Button>
        <Button
          type="button"
          size="sm"
          variant={view === "list" ? "secondary" : "ghost"}
          aria-pressed={view === "list"}
          onClick={() => setView("list")}
        >
          列表
        </Button>
      </div>
      ) : null}
      {current.nodes.length === 0 ? (
        <p className="text-sm text-muted-foreground">尚无步骤</p>
      ) : view === "list" ? (
        <ProcessTree nodes={current.nodes} runId={runId} />
      ) : (
        <ZoomViewport>
          <Diagram
            nodes={current.nodes}
            status={current.status}
            runId={runId}
            depth={0}
            onSelect={select}
          />
        </ZoomViewport>
      )}
      <Sheet open={selected !== null} onOpenChange={(open) => !open && close()}>
        <SheetContent
          side="right"
          className="overflow-y-auto"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            (
              document.querySelector(
                `[data-node-key="${selectedKeyRef.current}"] button[data-node-button]`,
              ) as HTMLElement | null
            )?.focus();
          }}
        >
          {selected ? (
            <NodeSheet
              node={selected.node}
              runId={selected.runId}
              onClose={close}
            />
          ) : (
            <SheetHeader>
              <SheetTitle>节点详情</SheetTitle>
            </SheetHeader>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

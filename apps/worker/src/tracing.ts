import { randomBytes } from "node:crypto";
import * as otelApi from "@opentelemetry/api";
import type { Span, SpanContext } from "@opentelemetry/api";
import type { IdGenerator, ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace-base";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BasicTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { ProtobufTraceSerializer } from "@opentelemetry/otlp-transformer";
import type { RunStatus, RunStore, StepRecord, ToolExecutor, ToolDefinition, ToolResult } from "@agent-base/core";
import type { Telemetry } from "ai";

/**
 * 运行追踪（design D8）：标准 OTLP/HTTP（protobuf）发往任意兼容后端（自托管默认 Arize Phoenix）。
 * 规格：每次运行一条 trace —— trace id 由 run id 派生，审批后再次领取也归入同一条；导出失败只记日志，
 * `run_steps` 才是事实来源。未配置端点时全部为直通透传，零开销。
 */

interface CurrentTracing {
  provider: BasicTracerProvider;
  tracer: ReturnType<BasicTracerProvider["getTracer"]>;
}

let current: CurrentTracing | null = null;

/** OTLP/HTTP protobuf exporter：不重试；任何失败只记日志（run_steps 才是事实来源）。 */
class OtlpHttpExporter implements SpanExporter {
  constructor(
    private readonly url: string,
    private readonly headers: Record<string, string>,
  ) {}
  async export(spans: ReadableSpan[], resultCallback: (result: { code: number; error?: Error }) => void): Promise<void> {
    try {
      const body = ProtobufTraceSerializer.serializeRequest(spans) ?? Buffer.alloc(0);
      const res = await fetch(this.url, {
        method: "POST",
        headers: { ...this.headers, "content-type": "application/x-protobuf" },
        body: Buffer.from(body),
      });
      if (!res.ok) {
        console.error(`[worker] OTLP trace 导出失败（运行不受影响）：HTTP ${res.status}`);
        resultCallback({ code: 1 });
        return;
      }
      resultCallback({ code: 0 });
    } catch (e) {
      console.error("[worker] OTLP trace 导出失败（运行不受影响）:", (e as Error).message);
      resultCallback({ code: 1, error: e as Error });
    }
  }
  async shutdown(): Promise<void> {}
  async forceFlush(): Promise<void> {}
}

export interface InstallTracingOptions {
  /** OTLP/HTTP traces 端点，如 http://phoenix:6006/v1/traces；缺省或空串 = 不启用。 */
  endpoint?: string;
  /** Authorization 的 Basic 值（base64(user:pass)）；后端无认证则省略。 */
  basicAuth?: string;
  /** 测试用：缩短 BatchSpanProcessor 的导出间隔。 */
  scheduledDelayMillis?: number;
}

/** 从环境变量读导出配置：`OTLP_TRACES_ENDPOINT`（完整 traces URL）+ 可选 `OTLP_BASIC_AUTH`（user:pass）。 */
export function tracingFromEnv(env: NodeJS.ProcessEnv): InstallTracingOptions {
  return {
    endpoint: env.OTLP_TRACES_ENDPOINT || undefined,
    basicAuth: env.OTLP_BASIC_AUTH ? Buffer.from(env.OTLP_BASIC_AUTH).toString("base64") : undefined,
  };
}

export function installTracing(opts: InstallTracingOptions): void {
  void shutdownTracing();
  if (!opts.endpoint) return;
  const exporter = new OtlpHttpExporter(
    opts.endpoint,
    opts.basicAuth ? { authorization: `Basic ${opts.basicAuth}` } : {},
  );
  const provider = new BasicTracerProvider({
    idGenerator,
    // service.name 标识来源；Phoenix 按 openinference.project.name 归入项目（缺省落 default）
    resource: resourceFromAttributes({ "service.name": "agent-base-worker", "openinference.project.name": "agent-base" }),
    spanProcessors: [new BatchSpanProcessor(exporter, { scheduledDelayMillis: opts.scheduledDelayMillis ?? 5000 })],
  });
  current = { provider, tracer: provider.getTracer("agent-base.worker") };
}

export function tracingEnabled(): boolean {
  return current !== null;
}

export async function flushTracing(): Promise<void> {
  // 导出失败不得影响运行（D8）；失败已由 exporter 记日志
  await current?.provider.forceFlush().catch(() => {});
}

export async function shutdownTracing(): Promise<void> {
  if (!current) return;
  const c = current;
  current = null;
  await c.provider.shutdown().catch(() => {});
}

/** OpenInference 约定键：Phoenix 据此分类 span（AGENT/LLM/TOOL/CHAIN）并做 token 统计。 */
const KIND = "openinference.span.kind";

const runAttrs = (runId: string, extra: Record<string, string | number> = {}): Record<string, string | number> => ({
  "trace.id": runId,
  "run.id": runId,
  ...extra,
});

/** OTel trace id 是 32 位 hex；run id（UUID）去掉连字符即是，于是 trace.id = run id。 */
const traceIdOf = (runId: string) => runId.replace(/-/g, "");

/**
 * SDK 没法直接给根 span 指定 trace id（经 context 塞 SpanContext 会被当成父节点），
 * 借 IdGenerator 钩子：创建根 span 前登记本次 trace id，generateTraceId 被同步调用一次。
 */
let nextTraceId: string | null = null;
const idGenerator: IdGenerator = {
  generateSpanId: () => randomBytes(8).toString("hex"),
  generateTraceId: () => {
    const id = nextTraceId ?? randomBytes(16).toString("hex");
    nextTraceId = null;
    return id;
  },
};

/** sdk 2.x 从 context 取 parent（忽略 options.parent），这里显式挂 parent SpanContext。 */
function startSpan(name: string, runId: string, parent: SpanContext | null, attrs: Record<string, string | number>): Span {
  if (!parent) nextTraceId = traceIdOf(runId);
  const ctx = parent ? otelApi.trace.setSpan(otelApi.ROOT_CONTEXT, otelApi.trace.wrapSpanContext(parent)) : undefined;
  return current!.tracer.startSpan(name, { attributes: runAttrs(runId, attrs) }, ctx);
}

export type SpanContextLike = SpanContext | null;

/** 运行整体 span：带 run.id 属性，作为其余 span 的父。父 span context 供步骤/工具 span 挂靠。 */
export async function withRunSpan<T>(
  attrs: { runId: string; mode: string; agentName?: string; parentRunId?: string | null },
  fn: (parent: SpanContextLike) => Promise<T>,
): Promise<T> {
  if (!current) return fn(null);
  const span = startSpan("agent_run", attrs.runId, null, {
    [KIND]: "AGENT",
    "run.mode": attrs.mode,
    ...(attrs.agentName ? { "agent.name": attrs.agentName } : {}),
    ...(attrs.parentRunId ? { "parent.run_id": attrs.parentRunId } : {}),
  });
  try {
    return await fn(span.spanContext());
  } catch (e) {
    span.recordException(e as Error);
    span.setStatus({ code: 2 /* ERROR */, message: (e as Error).message });
    throw e;
  } finally {
    span.end();
  }
}

/** 每个 run_steps 持久化步骤一条 span（平台侧事实来源的镜像）。 */
export function wrapRunStoreForTracing(store: RunStore, runId: string, parent: SpanContext | null): RunStore {
  if (!current) return store;
  const tracer = current.tracer;
  return {
    saveStep: async (step: StepRecord) => {
      const span = startSpan("run_step", runId, parent, {
        [KIND]: "CHAIN",
        "step.seq": step.seq,
        "step.type": step.type,
        ...(step.model ? { "step.model": step.model } : {}),
        ...(step.tokens?.totalTokens !== undefined ? { "step.tokens": step.tokens.totalTokens } : {}),
        ...(step.error ? { "step.error": step.error } : {}),
      });
      span.end(step.startedAt.getTime() + step.durationMs);
      await store.saveStep(step);
    },
    saveMessages: (messages) => store.saveMessages(messages),
    setStatus: async (status: RunStatus, opts?: Parameters<RunStore["setStatus"]>[1]) => {
      if (status === "succeeded" || status === "failed") {
        startSpan("run_terminal", runId, parent, {
          [KIND]: "CHAIN",
          "run.status": status,
          ...(opts?.failureReason ? { "run.failure_reason": opts.failureReason } : {}),
        }).end();
      }
      await store.setStatus(status, opts);
    },
    load: () => store.load(),
  };
}

/** 每次工具执行一条 span（含失败）。 */
export function wrapToolExecutorForTracing(executor: ToolExecutor, runId: string, parent: SpanContext | null): ToolExecutor {
  if (!current) return executor;
  const tracer = current.tracer;
  return {
    async execute(tool: ToolDefinition, args: Record<string, unknown>, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<ToolResult> {
      const span = startSpan("tool_execution", runId, parent, { [KIND]: "TOOL", "tool.name": tool.name });
      try {
        const result = await executor.execute(tool, args, opts);
        if (!result.ok) span.setStatus({ code: 2, message: result.error });
        return result;
      } catch (e) {
        span.recordException(e as Error);
        span.setStatus({ code: 2, message: (e as Error).message });
        throw e;
      } finally {
        span.end();
      }
    },
  };
}

type CallStart = Parameters<NonNullable<Telemetry["onLanguageModelCallStart"]>>[0];
type CallEnd = Parameters<NonNullable<Telemetry["onLanguageModelCallEnd"]>>[0];

/** AI SDK v7 telemetry integration：模型调用生命周期 → run span 下的 LLM span（模型名 + OpenInference token 统计）。 */
export function modelCallTelemetry(runId: string, parent: SpanContextLike = null): Telemetry {
  const spans = new Map<string, Span>();
  const start = (callId: string, ev: Pick<CallStart, "modelId" | "provider">): Span | null => {
    if (!current) return null;
    const span = startSpan("ai.model_call", runId, parent, {
      [KIND]: "LLM",
      ...(ev.modelId ? { "llm.model_name": ev.modelId } : {}),
      ...(ev.provider ? { "llm.provider": ev.provider } : {}),
    });
    spans.set(callId, span);
    return span;
  };
  return {
    onLanguageModelCallStart(event) {
      start(event.callId, event);
    },
    onLanguageModelCallEnd(event) {
      const span = spans.get(event.callId) ?? start(event.callId, event);
      if (!span) return;
      const { inputTokens, outputTokens, totalTokens } = event.usage;
      if (inputTokens !== undefined) span.setAttribute("llm.token_count.prompt", inputTokens);
      if (outputTokens !== undefined) span.setAttribute("llm.token_count.completion", outputTokens);
      if (totalTokens !== undefined) span.setAttribute("llm.token_count.total", totalTokens);
      span.setAttribute("llm.finish_reason", event.finishReason);
      span.end();
    },
  };
}

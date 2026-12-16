import { describe, expect, it, vi } from "vitest";
import { followRun, type FlowState } from "@/lib/run-flow";

const step = (seq: number, type: string) => ({
  seq,
  type,
  durationMs: 1,
  tokens: null,
  model: "chat",
  input: {},
  output: { content: "好的" },
  error: null,
});

/** 一直开着的 SSE 响应，测试里手动往里塞事件。 */
function sseStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => (controller = c),
  });
  const push = (event: string) =>
    controller.enqueue(
      new TextEncoder().encode(`event: ${event}\ndata: {}\n\n`),
    );
  return { response: new Response(body), push };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("followRun", () => {
  it("事件连发只排队一次详情请求；到终态后取消订阅、不再请求", async () => {
    const events = sseStream();
    const pending: Array<(r: Response) => void> = [];
    let detailCalls = 0;
    let eventsSignal: AbortSignal | undefined;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/v1/runs/")) {
        eventsSignal = init!.signal!;
        return events.response;
      }
      detailCalls += 1;
      return new Promise<Response>((resolve) => pending.push(resolve));
    });
    const flows: FlowState[] = [];
    const onError = vi.fn();
    const stop = followRun({
      runId: "r1",
      onFlow: (f) => flows.push(f),
      onError,
      fetch: fetchImpl,
    });

    // 先拉一次详情：还在跑 → 订阅事件流
    expect(detailCalls).toBe(1);
    pending[0]!(
      Response.json({
        run: { status: "running", failureReason: null },
        steps: [step(1, "model_call")],
      }),
    );
    await tick();
    await tick();
    expect(flows.at(-1)).toMatchObject({
      status: "running",
      nodes: [{ kind: "model", seq: 1 }],
    });
    expect(eventsSignal?.aborted).toBe(false);

    // 三条事件连发：第一条详情还没回来，只排队一次
    events.push("step");
    events.push("step");
    events.push("status");
    await tick();
    await tick();
    expect(detailCalls).toBe(2);
    pending[1]!(
      Response.json({
        run: { status: "running", failureReason: null },
        steps: [step(1, "model_call")],
      }),
    );
    await tick();
    await tick();
    expect(detailCalls).toBe(3);

    // 排队的那次拿到终态：取消订阅，不再有请求
    pending[2]!(
      Response.json({
        run: { status: "succeeded", failureReason: null },
        steps: [step(1, "model_call"), step(2, "final")],
      }),
    );
    await tick();
    await tick();
    expect(flows.at(-1)).toMatchObject({
      status: "succeeded",
      nodes: [
        { kind: "model", seq: 1 },
        { kind: "final", seq: 2 },
      ],
    });
    expect(eventsSignal?.aborted).toBe(true);
    expect(detailCalls).toBe(3);
    expect(onError).not.toHaveBeenCalled();
    stop();
  });

  it("详情响应缺 run（例如读 body 时被取消）：报错而不是把零步骤写进状态", async () => {
    const fetchImpl = vi.fn(
      async () => ({ ok: true, json: async () => ({}) }) as unknown as Response,
    );
    const onFlow = vi.fn();
    const onError = vi.fn();
    const stop = followRun({ runId: "r1", onFlow, onError, fetch: fetchImpl });
    await tick();
    await tick();
    expect(onFlow).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith("加载失败");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    stop();
  });

  it("非终态下事件流连续断开：重连 3 次后停止，状态保持；注入 0 退避延迟", async () => {
    // 事件流一开就关（没发任何事件）：每次订阅都立刻断流
    const closedStream = () =>
      ({ ok: true, body: new ReadableStream<Uint8Array>({ start: (c) => c.close() }) }) as unknown as Response;
    const fetchImpl = vi.fn(async (input: string) => {
      if (String(input).startsWith("/v1/")) return closedStream();
      return Response.json({ run: { status: "running", failureReason: null }, steps: [] });
    });
    const flows: FlowState[] = [];
    const stop = followRun({
      runId: "r1",
      onFlow: (f) => flows.push(f),
      fetch: fetchImpl,
      reconnectDelayMs: 0,
    });
    for (let i = 0; i < 40; i += 1) await tick();
    // 首次详情 + 4 轮「先拉详情→订阅→断流→重取详情」= 12 次（订阅 4 次），之后不再请求
    expect(fetchImpl).toHaveBeenCalledTimes(12);
    expect(fetchImpl.mock.calls.filter(([u]) => String(u).startsWith("/v1/"))).toHaveLength(4);
    expect(flows.at(-1)?.status).toBe("running");
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchImpl).toHaveBeenCalledTimes(12);
    stop();
  });
});

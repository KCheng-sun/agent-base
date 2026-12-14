import { createServer } from "node:http";
import { startStubModel, text, toolCalls, error, type StubModel } from "@agent-base/stub-model";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AiSdkModelClient, createLanguageModel } from "../src/ai-sdk-model-client";
import { ModelError, type Message, type ProviderConfig } from "../src/model-client";

let stub!: StubModel;

beforeAll(async () => {
  stub = await startStubModel({ port: 0 });
  provider = { name: "stub", type: "openai-compatible", baseUrl: `${stub.url()}/v1`, apiKey: "test-key" };
  model = { provider, model: "stub" };
});
afterAll(() => stub.close());
beforeEach(() => stub.reset());

let provider!: ProviderConfig;
let model!: { provider: ProviderConfig; model: string };

const TOOLS = [{ name: "get_order", description: "查订单", inputSchema: { type: "object", properties: { order_id: { type: "integer" } }, required: ["order_id"] } }];

describe("AiSdkModelClient", () => {
  it("不支持的供应商类型报错", () => {
    expect(() => createLanguageModel({ ...provider, type: "nope" as never }, "stub")).toThrow(/nope/);
  });

  it("文本回复：返回内容与 token 用量", async () => {
    await stub.setScript([text("hello there")]);
    const turn = await new AiSdkModelClient().complete({ model, messages: [{ role: "user", content: "hi" }], tools: [] });
    expect(turn).toEqual({ content: "hello there", toolCalls: [], usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }, finishReason: "stop" });
  });

  it("工具调用：解析名称与参数", async () => {
    await stub.setScript([toolCalls([{ name: "get_order", args: { order_id: 7 } }])]);
    const turn = await new AiSdkModelClient().complete({ model, messages: [{ role: "user", content: "查订单 7" }], tools: TOOLS });
    expect(turn.finishReason).toBe("tool_calls");
    expect(turn.content).toBe("");
    expect(turn.toolCalls).toEqual([expect.objectContaining({ name: "get_order", args: { order_id: 7 }, rawArgs: JSON.stringify({ order_id: 7 }) })]);
    expect(turn.toolCalls[0]!.id).toBeTruthy();
  });

  it("消息转换：assistant 工具调用与 tool 结果按 AI SDK 形状发出", async () => {
    const messages: Message[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "查订单 7" },
      { role: "assistant", content: "", toolCalls: [{ id: "call_1", name: "get_order", args: { order_id: 7 }, rawArgs: '{"order_id":7}' }] },
      { role: "tool", toolCallId: "call_1", name: "get_order", content: '{"status":"ok"}' },
    ];
    await new AiSdkModelClient().complete({ model, messages, tools: TOOLS });
    const sent = stub.requests()[0]!.body;
    expect(sent.tools).toEqual([expect.objectContaining({ function: expect.objectContaining({ name: "get_order" }) })]);
    const sentMsgs = sent.messages as Array<Record<string, unknown>>;
    expect(sentMsgs[0]).toEqual({ role: "system", content: "sys" });
    expect(sentMsgs[1]).toEqual({ role: "user", content: "查订单 7" });
    expect(sentMsgs[2]).toMatchObject({ role: "assistant", tool_calls: [{ id: "call_1", function: { name: "get_order", arguments: '{"order_id":7}' } }] });
    expect(sentMsgs[3]).toMatchObject({ role: "tool", tool_call_id: "call_1", content: '{"status":"ok"}' });
  });

  it("429 / 5xx / 网络错误 标记为可重试，4xx 不可重试", async () => {
    const client = new AiSdkModelClient();
    await stub.setScript([error(429, "slow down")]);
    await expect(client.complete({ model, messages: [{ role: "user", content: "x" }], tools: [] })).rejects.toMatchObject({ name: "ModelError", retryable: true, status: 429 });

    await stub.setScript([error(503, "down")]);
    await expect(client.complete({ model, messages: [{ role: "user", content: "x" }], tools: [] })).rejects.toMatchObject({ retryable: true, status: 503 });

    await expect(client.complete({ model: { ...model, provider: { ...provider, baseUrl: "http://127.0.0.1:9/v1" } }, messages: [{ role: "user", content: "x" }], tools: [] })).rejects.toMatchObject({ retryable: true });

    await stub.setScript([error(400, "bad request")]);
    await expect(client.complete({ model, messages: [{ role: "user", content: "x" }], tools: [] })).rejects.toMatchObject({ retryable: false, status: 400 });
  });

  it("HTTP 200 但响应体不符合协议（如智谱网关把错误包在 200 里）：错误带响应体片段", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"code":500,"msg":"404 NOT_FOUND","success":false}');
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as { port: number };
      const p = new AiSdkModelClient().complete({
        model: { ...model, provider: { ...provider, baseUrl: `http://127.0.0.1:${port}/v1` } },
        messages: [{ role: "user", content: "x" }],
        tools: [],
      });
      await expect(p).rejects.toMatchObject({ name: "ModelError", status: 200 });
      await expect(p).rejects.toThrow(/404 NOT_FOUND/);
    } finally {
      server.close();
    }
  });

  it("ModelError 带原始信息便于排错", async () => {
    await stub.setScript([error(500, "kaboom-detail")]);
    const p = new AiSdkModelClient().complete({ model, messages: [{ role: "user", content: "x" }], tools: [] });
    await expect(p).rejects.toBeInstanceOf(ModelError);
    await expect(p).rejects.toThrow(/kaboom-detail/);
  });
});

describe("流式（streamText）", () => {
  it("请求带 stream:true，思考与正文逐块回调且发生在 complete 返回之前，最终值拼接完整", async () => {
    await stub.setScript([text("你好，世界", { reasoning: "先想想", chunkSize: 3 })]);
    const seen: string[] = [];
    let returned = false;
    const turn = await new AiSdkModelClient().complete({
      model,
      messages: [{ role: "user", content: "hi" }],
      tools: [],
      onTextDelta: (chunk) => seen.push(`text:${chunk}@${returned}`),
      onReasoningDelta: (chunk) => seen.push(`reasoning:${chunk}@${returned}`),
    });
    expect(stub.requests()[0]!.body.stream).toBe(true);
    expect(seen).toEqual(["reasoning:先想想@false", "text:你好，@false", "text:世界@false"]);
    expect(turn).toEqual({
      content: "你好，世界",
      reasoning: "先想想",
      toolCalls: [],
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      finishReason: "stop",
    });
  });

  it("流式下工具调用照常解析", async () => {
    await stub.setScript([toolCalls([{ name: "get_order", args: { order_id: 7 } }])]);
    const turn = await new AiSdkModelClient().complete({ model, messages: [{ role: "user", content: "查订单 7" }], tools: TOOLS });
    expect(turn.finishReason).toBe("tool_calls");
    expect(turn.toolCalls).toEqual([expect.objectContaining({ name: "get_order", args: { order_id: 7 }, rawArgs: JSON.stringify({ order_id: 7 }) })]);
    expect(turn.reasoning).toBeUndefined();
  });

  it("流中途断开 → ModelError（可重试）", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"id":"x","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"半"},"finish_reason":null}]}\n\n');
      setTimeout(() => res.destroy(), 20);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as { port: number };
      await expect(
        new AiSdkModelClient().complete({
          model: { ...model, provider: { ...provider, baseUrl: `http://127.0.0.1:${port}/v1` } },
          messages: [{ role: "user", content: "x" }],
          tools: [],
        }),
      ).rejects.toMatchObject({ name: "ModelError", retryable: true });
    } finally {
      server.close();
    }
  });
});

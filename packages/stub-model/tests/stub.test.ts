import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { error, startStubModel, text, toolCalls, type StubModel } from "../src/server";

let stub: StubModel;

beforeAll(async () => {
  stub = await startStubModel({ port: 0 });
});
afterAll(() => stub.close());

const chat = (body: Record<string, unknown>) =>
  fetch(`${stub.url()}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "stub", messages: [{ role: "user", content: "hi" }], ...body }),
  });

describe("stub model", () => {
  it("默认回显最后一条用户消息，并记录请求体", async () => {
    await stub.reset();
    const res = await chat({ messages: [{ role: "user", content: "ping-1" }] });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { choices: Array<{ message: { content: string } }> };
    expect(json.choices[0]!.message.content).toContain("ping-1");

    expect(stub.requests()).toHaveLength(1);
    expect(stub.requests()[0]!.body.messages).toEqual([{ role: "user", content: "ping-1" }]);
    expect(stub.requests()[0]!.body.model).toBe("stub");
  });

  it("按脚本顺序返回文本、工具调用、错误，队列空后回到默认", async () => {
    await stub.reset();
    await stub.setScript([
      text("first"),
      toolCalls([{ name: "get_order", args: { order_id: 7 } }]),
      error(429, "rate limited"),
      error(500, "boom"),
    ]);

    const r1 = (await (await chat({})).json()) as { choices: Array<{ message: { content: string } }> };
    expect(r1.choices[0]!.message.content).toBe("first");

    const r2 = (await (await chat({})).json()) as {
      choices: Array<{ finish_reason: string; message: { tool_calls: Array<{ function: { name: string; arguments: string } }> } }>;
    };
    expect(r2.choices[0]!.finish_reason).toBe("tool_calls");
    expect(JSON.parse(r2.choices[0]!.message.tool_calls[0]!.function.arguments)).toEqual({ order_id: 7 });

    expect((await chat({})).status).toBe(429);
    expect((await chat({})).status).toBe(500);

    const fallback = (await (await chat({ messages: [{ role: "user", content: "back" }] })).json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    expect(fallback.choices[0]!.message.content).toContain("back");
  });

  it("脚本可带延迟", async () => {
    await stub.reset();
    await stub.setScript([{ ...text("slow"), delayMs: 150 }]);
    const t0 = Date.now();
    const res = await chat({});
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140);
    expect(res.status).toBe(200);
  });

  it("usage 字段存在", async () => {
    await stub.reset();
    const json = (await (await chat({})).json()) as { usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } };
    expect(json.usage.total_tokens).toBe(json.usage.prompt_tokens + json.usage.completion_tokens);
  });
});

type Chunk = { choices: Array<{ delta: Record<string, unknown>; finish_reason: string | null }>; usage?: { total_tokens: number } };

/** 解析 SSE 响应：返回解析后的 JSON 块与是否以 [DONE] 结尾。 */
async function parseSse(res: Response): Promise<{ chunks: Chunk[]; done: boolean }> {
  const raw = await res.text();
  const datas = raw.split("\n\n").map((b) => /^data: (.*)$/m.exec(b.trim())?.[1]).filter((d): d is string => d !== undefined);
  return { chunks: datas.filter((d) => d !== "[DONE]").map((d) => JSON.parse(d) as Chunk), done: datas.includes("[DONE]") };
}

describe("stream: true（OpenAI 分块协议）", () => {
  it("思考增量在前、正文增量随后，末尾是 finish、usage 与 [DONE]", async () => {
    await stub.reset();
    await stub.setScript([text("你好，世界", { reasoning: "先想想", chunkSize: 3 })]);
    const res = await chat({ stream: true });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const { chunks, done } = await parseSse(res);
    expect(done).toBe(true);
    const deltas = chunks.flatMap((c) => c.choices.map((s) => s.delta));
    expect(deltas.filter((d) => "reasoning_content" in d).map((d) => d.reasoning_content)).toEqual(["先想想"]);
    expect(deltas.filter((d) => typeof d.content === "string" && d.content).map((d) => d.content)).toEqual(["你好，", "世界"]);
    expect(chunks.map((c) => c.choices[0]?.finish_reason).filter(Boolean)).toEqual(["stop"]);
    expect(chunks.at(-1)!.usage?.total_tokens).toBe(15);
  });

  it("工具调用以 tool_calls 增量下发，finish_reason 为 tool_calls", async () => {
    await stub.reset();
    await stub.setScript([toolCalls([{ name: "get_order", args: { order_id: 7 } }])]);
    const { chunks, done } = await parseSse(await chat({ stream: true }));
    expect(done).toBe(true);
    const calls = chunks.flatMap((c) => c.choices.flatMap((s) => (s.delta.tool_calls as Array<{ function: { name: string; arguments: string } }> | undefined) ?? []));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.function.name).toBe("get_order");
    expect(JSON.parse(calls[0]!.function.arguments)).toEqual({ order_id: 7 });
    expect(chunks.map((c) => c.choices[0]?.finish_reason).filter(Boolean)).toEqual(["tool_calls"]);
  });

  it("分块之间按 chunkDelayMs 间隔，正文到达早于流结束", async () => {
    await stub.reset();
    await stub.setScript([text("一二三四五六", { chunkSize: 2, chunkDelayMs: 60 })]);
    const t0 = Date.now();
    const res = await chat({ stream: true });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let firstTextAt = 0;
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      if (!firstTextAt && buf.includes("一二")) firstTextAt = Date.now() - t0;
    }
    const endAt = Date.now() - t0;
    expect(firstTextAt).toBeGreaterThan(0);
    expect(endAt).toBeGreaterThanOrEqual(firstTextAt + 100); // 其后还有 2 块 × 60ms
    expect(buf).toContain("[DONE]");
  });

  it("错误脚本在流式请求下仍返回 JSON 错误与原状态码", async () => {
    await stub.reset();
    await stub.setScript([error(400, "bad")]);
    const res = await chat({ stream: true });
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});

describe("迭代 2 确定性分支（脚本耗尽时）", () => {
  it("judge 提示词 → 返回 {score:4, reason}", async () => {
    await stub.reset();
    const res = await chat({ messages: [{ role: "system", content: "[AGENT_BASE_EVAL_JUDGE] 你是裁判" }, { role: "user", content: "评一下" }] });
    const json = (await res.json()) as { choices: Array<{ message: { content: string } }> };
    expect(JSON.parse(json.choices[0]!.message.content)).toEqual({ score: 4, reason: "stub：回答基本准确完整" });
  });

  it("摘要提示词 → 返回固定摘要", async () => {
    await stub.reset();
    const res = await chat({ messages: [{ role: "system", content: "[AGENT_BASE_SUMMARY] 你是摘要助手" }, { role: "user", content: "第 1–3 轮" }] });
    const json = (await res.json()) as { choices: Array<{ message: { content: string } }> };
    expect(json.choices[0]!.message.content).toContain("stub 摘要");
  });

  it("请求带 run_subagent_* 工具 → 发起一次子智能体调用", async () => {
    await stub.reset();
    const res = await chat({
      tools: [{ type: "function", function: { name: "run_subagent_research", description: "d", parameters: { type: "object", properties: { input: { type: "string" } } } } }],
      messages: [{ role: "user", content: "帮我调研" }],
    });
    const json = (await res.json()) as { choices: Array<{ message: { tool_calls?: Array<{ function: { name: string; arguments: string } }> } }> };
    const tc = json.choices[0]!.message.tool_calls![0]!;
    expect(tc.function.name).toBe("run_subagent_research");
    expect(JSON.parse(tc.function.arguments)).toEqual({ input: "帮我调研" });
  });
});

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

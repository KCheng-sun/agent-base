import { describe, expect, it } from "vitest";
import { EMPTY_USAGE } from "../src/model-client.ts";
import { FakeModelClient, FakeToolExecutor, toolCall, turn } from "./fixtures.ts";
import type { ToolDefinition } from "../src/model-client.ts";

const model = { provider: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "k" }, model: "m1" } as const;
const tool: ToolDefinition = { name: "get_order", description: "查订单", inputSchema: { type: "object" } };

describe("FakeModelClient", () => {
  it("按脚本依次返回并记录调用", async () => {
    const fake = new FakeModelClient([
      turn({ toolCalls: [toolCall("get_order", { id: "1" })], finishReason: "tool_calls" }),
      turn({ content: "订单已退款", usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } }),
    ]);
    const t1 = await fake.complete({ model, messages: [{ role: "user", content: "hi" }], tools: [tool] });
    expect(t1.toolCalls[0]!.name).toBe("get_order");
    const t2 = await fake.complete({ model, messages: [], tools: [] });
    expect(t2.content).toBe("订单已退款");
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]!.model).toBe("m1");
    expect(fake.calls[0]!.messages).toEqual([{ role: "user", content: "hi" }]);
  });

  it("脚本为 Error 时抛出（模拟 429 等可重试错误）", async () => {
    const fake = new FakeModelClient([new Error("boom")]);
    await expect(fake.complete({ model, messages: [], tools: [] })).rejects.toThrow("boom");
    expect(fake.calls).toHaveLength(1);
  });

  it("脚本耗尽时抛错（测试写错的信号）", async () => {
    const fake = new FakeModelClient([]);
    await expect(fake.complete({ model, messages: [], tools: [] })).rejects.toThrow(/耗尽/);
  });

  it("记录工具 schema 供断言", async () => {
    const fake = new FakeModelClient([turn({ content: "x" })]);
    await fake.complete({ model, messages: [], tools: [tool] });
    expect(fake.calls[0]!.tools).toEqual([tool]);
    void EMPTY_USAGE;
  });
});

describe("FakeToolExecutor", () => {
  it("按脚本队列返回并记录调用与参数", async () => {
    const fake = new FakeToolExecutor([{ result: { ok: true, content: "订单 1" } }, { result: { ok: false, error: "服务不可用" } }]);
    expect(await fake.execute(tool, { id: "1" }, { timeoutMs: 1000 })).toEqual({ ok: true, content: "订单 1" });
    expect(await fake.execute(tool, { id: "2" }, { timeoutMs: 1000 })).toEqual({ ok: false, error: "服务不可用" });
    expect(fake.calls).toEqual([
      { tool: "get_order", args: { id: "1" } },
      { tool: "get_order", args: { id: "2" } },
    ]);
  });

  it("函数脚本可按工具名与参数决定结果", async () => {
    const fake = new FakeToolExecutor((name, args) =>
      name === "refund" && args.id === "bad" ? { result: { ok: false, error: "服务不可用" } } : { result: { ok: true, content: "ok" } },
    );
    expect(await fake.execute({ ...tool, name: "refund" }, { id: "bad" }, { timeoutMs: 1000 })).toEqual({ ok: false, error: "服务不可用" });
    expect(await fake.execute({ ...tool, name: "other" }, {}, { timeoutMs: 1000 })).toEqual({ ok: true, content: "ok" });
    expect(fake.calls).toHaveLength(2);
  });

  it("delayMs 延迟后返回，hang 永不返回", async () => {
    const fake = new FakeToolExecutor([{ result: { ok: true, content: "slow" }, delayMs: 30 }]);
    const start = Date.now();
    expect(await fake.execute(tool, {}, { timeoutMs: 1000 })).toEqual({ ok: true, content: "slow" });
    expect(Date.now() - start).toBeGreaterThanOrEqual(25);

    const hanging = new FakeToolExecutor(["hang"]);
    const result = hanging.execute(tool, {}, { timeoutMs: 1000 });
    const raced = await Promise.race([result.then(() => "resolved"), new Promise((r) => setTimeout(() => r("timeout-wins"), 100))]);
    expect(raced).toBe("timeout-wins");
  });
});

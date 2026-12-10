import { describe, expect, it } from "vitest";
import { readRunEvents } from "../src/lib/run-events";

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream" } });
}

describe("readRunEvents", () => {
  it("按顺序回调每个事件；事件跨 chunk 被切开也能拼回", async () => {
    const got: Array<[string, unknown]> = [];
    await readRunEvents(
      sseResponse([
        'event: step\ndata: {"seq":1,"ty',
        'pe":"model_call"}\n\nevent: status\ndata: {"status":"running"}\n',
        '\nevent: delta\ndata: {"text":"你好"}\n\nevent: delta\ndata: {"text":"！"}\n\n',
      ]),
      (event, data) => got.push([event, data]),
    );
    expect(got).toEqual([
      ["step", { seq: 1, type: "model_call" }],
      ["status", { status: "running" }],
      ["delta", { text: "你好" }],
      ["delta", { text: "！" }],
    ]);
  });

  it("流在结尾空行之前就结束时，残留的最后一个事件也会送达（含跨 chunk 的尾部）", async () => {
    const got: string[] = [];
    await readRunEvents(sseResponse(['event: delta\ndata: {"text":"末尾"}\n\n', "event: delta\ndata: {\"text\":\"半", "包\"}\n\n"]), (event, data) => {
      expect(event).toBe("delta");
      got.push((data as { text: string }).text);
    });
    expect(got).toEqual(["末尾", "半包"]);
  });
});

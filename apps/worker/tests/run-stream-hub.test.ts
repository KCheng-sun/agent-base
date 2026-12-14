import { describe, expect, it } from "vitest";
import type { RunStore, StepRecord } from "@agent-base/core";
import { InMemoryRunStore } from "../../../packages/core/tests/fixtures.ts";
import { RunStreamHub, type RunHubEvent } from "../src/run-stream-hub";

describe("RunStreamHub", () => {
  it("订阅者按序收到带轮次的思考 / 正文增量；取消订阅后不再收到", () => {
    const hub = new RunStreamHub();
    hub.startTurn("r1");
    const got: RunHubEvent[] = [];
    const unsubscribe = hub.subscribe("r1", (e) => got.push(e));
    hub.pushReasoning("r1", "先想");
    hub.pushText("r1", "答");
    expect(got).toEqual([
      { type: "reasoning_delta", text: "先想", turn: 1 },
      { type: "delta", text: "答", turn: 1 },
    ]);
    unsubscribe();
    hub.pushText("r1", "更多");
    expect(got).toHaveLength(2);
  });

  it("后订阅者先收到缓冲补发（累计思考 + 当前轮正文），再接实时增量；上一轮正文不补发", () => {
    const hub = new RunStreamHub();
    hub.startTurn("r1");
    hub.pushReasoning("r1", "想一");
    hub.pushText("r1", "第一轮旁白");
    hub.startTurn("r1");
    hub.pushReasoning("r1", "想二");

    const got: RunHubEvent[] = [];
    hub.subscribe("r1", (e) => got.push(e));
    hub.pushText("r1", "二");
    expect(got).toEqual([
      { type: "reasoning_delta", text: "想一", turn: 1 },
      { type: "reasoning_delta", text: "想二", turn: 2 },
      { type: "delta", text: "二", turn: 2 },
    ]);
  });

  it("段落编号自增：同轮重试、审批后恢复都算新一段——在线订阅者据新编号从头累积，后订阅者只拿到当前段", () => {
    const hub = new RunStreamHub();
    hub.startTurn("r1");
    const got: RunHubEvent[] = [];
    hub.subscribe("r1", (e) => got.push(e));
    hub.pushText("r1", "半截");
    hub.startTurn("r1"); // 同一轮重试
    hub.pushText("r1", "完整");
    hub.finish("r1"); // 等待审批暂停
    hub.startTurn("r1"); // 批准后恢复：模型循环从第 1 轮重新开始，但段落是新的
    hub.pushText("r1", "续");
    expect(got).toEqual([
      { type: "delta", text: "半截", turn: 1 },
      { type: "delta", text: "完整", turn: 2 },
      { type: "finished" },
      { type: "delta", text: "续", turn: 3 },
    ]);
    const late: RunHubEvent[] = [];
    hub.subscribe("r1", (e) => late.push(e));
    expect(late).toEqual([{ type: "delta", text: "续", turn: 3 }]);
  });

  it("落库唤醒与结束通知；结束后释放缓冲，新订阅者直接得知已结束", () => {
    const hub = new RunStreamHub();
    hub.startTurn("r1");
    const got: RunHubEvent[] = [];
    hub.subscribe("r1", (e) => got.push(e));
    hub.notifyDbChange("r1");
    hub.finish("r1");
    expect(got).toEqual([{ type: "db_change" }, { type: "finished" }]);

    const late: RunHubEvent[] = [];
    hub.subscribe("r1", (e) => late.push(e));
    expect(late).toEqual([{ type: "finished" }]);
    // 结束后迟到的增量不会抛错，也没有订阅者收到
    expect(() => hub.pushText("r1", "迟到")).not.toThrow();
  });

  it("wrapStore：步骤与状态落库后唤醒订阅者", async () => {
    const hub = new RunStreamHub();
    hub.startTurn("r1");
    const got: RunHubEvent[] = [];
    hub.subscribe("r1", (e) => got.push(e));
    const store: RunStore = hub.wrapStore(new InMemoryRunStore(), "r1");
    await store.setStatus("running");
    await store.saveStep({ type: "model_call", startedAt: new Date(), durationMs: 1, input: {}, output: null, error: null, tokens: null, model: "m" } as StepRecord);
    await store.saveMessages([]);
    await store.setStatus("succeeded", { finalOutput: "好" });
    expect(got).toEqual([{ type: "db_change" }, { type: "db_change" }, { type: "db_change" }]);
  });
});

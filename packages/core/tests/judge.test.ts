import { describe, expect, it } from "vitest";
import { DEFAULT_JUDGE_RUBRIC, judgeScore } from "../src/judge";
import type { ModelRef } from "../src/model-client";
import { FakeModelClient, turn } from "./fixtures";

const judgeModel: ModelRef = {
  provider: { name: "test", type: "openai-compatible", baseUrl: "http://stub", apiKey: "k" },
  model: "stub-judge",
};

describe("judgeScore", () => {
  it("正常解析 1–5 整数分数与理由（含 markdown 代码块包裹）", async () => {
    const client = new FakeModelClient([
      turn({ content: '```json\n{"score": 4, "reason": "回答准确，略有冗长"}\n```' }),
    ]);

    const res = await judgeScore({
      modelClient: client,
      judge: judgeModel,
      input: "退款政策是什么",
      expected: "7 天无理由",
      output: "支持 7 天无理由退款。",
    });

    expect(res).toEqual({ score: 4, reason: "回答准确，略有冗长" });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.tools).toEqual([]);
    const userMsg = client.calls[0]!.messages[1] as { content: string };
    expect(userMsg.content).toContain("退款政策是什么");
    expect(userMsg.content).toContain("7 天无理由");
    expect(userMsg.content).toContain("支持 7 天无理由退款。");
  });

  it("首次输出无法解析时重试一次，第二次合法则成功", async () => {
    const client = new FakeModelClient([
      turn({ content: "我觉得不错，给 5 分！" }),
      turn({ content: '{"score": 5, "reason": "完全符合"}' }),
    ]);

    const res = await judgeScore({
      modelClient: client,
      judge: judgeModel,
      rubric: "严格按事实准确性打分",
      input: "q",
      output: "a",
    });

    expect(res).toEqual({ score: 5, reason: "完全符合" });
    expect(client.calls).toHaveLength(2);
  });

  it("两次输出都非法（非 JSON 或分数越界）时降级返回 score=null", async () => {
    const client = new FakeModelClient([
      turn({ content: "不是 json" }),
      turn({ content: '{"score": 6, "reason": "越界"}' }),
    ]);

    const res = await judgeScore({
      modelClient: client,
      judge: judgeModel,
      input: "q",
      output: "a",
    });

    expect(res).toEqual({ score: null, reason: "评审输出无法解析" });
    expect(client.calls).toHaveLength(2);
    expect(DEFAULT_JUDGE_RUBRIC.length).toBeGreaterThan(10);
  });
});

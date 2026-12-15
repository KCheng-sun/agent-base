import { describe, expect, it } from "vitest";
import {
  MAX_SUBAGENT_DEPTH,
  buildSubagentToolDef,
  detectSubagentCycle,
  slugify,
  subagentToolName,
  validateSubagentSlugs,
} from "../src/subagent";

describe("subagentToolName / slugify", () => {
  it("ascii 名称生成 slug；含非 ascii（如中文）时回退到 agent-<id>，避免引入拼音依赖", () => {
    expect(slugify("Order Lookup")).toBe("order-lookup");
    expect(slugify("order_lookup")).toBe("order-lookup");
    expect(slugify("订单查询")).toBe("");
    expect(slugify("!!!")).toBe("");
    expect(subagentToolName("订单查询", "a1")).toBe("run_subagent_agent-a1");
    expect(subagentToolName("Order Lookup", "a1")).toBe("run_subagent_order-lookup");
  });
});

describe("buildSubagentToolDef", () => {
  it("入参只有 input，不标记 sensitive", () => {
    const def = buildSubagentToolDef({ agentId: "a1", name: "Order Lookup", description: "处理退款" });
    expect(def.name).toBe("run_subagent_order-lookup");
    expect(def.sensitive).toBe(false);
    expect(def.inputSchema).toEqual({
      type: "object",
      properties: { input: { type: "string", description: "要交给子智能体的任务描述" } },
      required: ["input"],
    });
    expect(def.description).toContain("Order Lookup");
    expect(def.description).toContain("处理退款");
  });
});

describe("detectSubagentCycle", () => {
  const graph = {
    A: ["B"],
    B: ["C"],
    C: [],
  };

  it("无环 DAG 返回 null", () => {
    expect(detectSubagentCycle(graph)).toBeNull();
  });

  it("直接自引用返回 [A]", () => {
    expect(detectSubagentCycle({ A: ["A"] })).toEqual(["A"]);
  });

  it("多跳环返回环上节点序列", () => {
    expect(detectSubagentCycle({ ...graph, C: ["A"] })).toEqual(["A", "B", "C"]);
  });

  it("多条边只返回第一个发现的环（DFS 顺序）", () => {
    expect(detectSubagentCycle({ A: ["B", "D"], B: ["A"], D: [] })).toEqual(["A", "B"]);
  });

  it("MAX_SUBAGENT_DEPTH 为 5", () => {
    expect(MAX_SUBAGENT_DEPTH).toBe(5);
  });
});

describe("validateSubagentSlugs", () => {
  it("slug 冲突返回冲突的名称列表（非 ascii 名称按 agentId 区分，不会互相冲突）", () => {
    const names = ["Order-Lookup", "Order Lookup", "退款专员"];
    const err = validateSubagentSlugs(names);
    expect(err).not.toBeNull();
    expect(err).toContain("Order-Lookup");
    expect(err).toContain("Order Lookup");
  });

  it("非 ascii 名称因回退 agentId 而不冲突（传入 agentIds）", () => {
    expect(validateSubagentSlugs(["订单-查询", "订单查询"], ["id1", "id2"])).toBeNull();
    // 同一 agent 重复挂载也在服务端被拦（这里只验证 slug 维度）
    expect(validateSubagentSlugs(["A", "B"])).toBeNull();
  });
});

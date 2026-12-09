import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "../src/system-prompt.ts";

describe("buildSystemPrompt", () => {
  it("挂载的 skill 正文完整注入系统提示", () => {
    const prompt = buildSystemPrompt("你是退款专员。", [{ name: "refund_policy", body: "# 退款政策\n\n7 天内可退。" }]);
    expect(prompt).toContain("你是退款专员。");
    expect(prompt).toContain("# 退款政策");
    expect(prompt).toContain("7 天内可退。");
    expect(prompt).toContain("refund_policy");
  });

  it("未挂载（传入空数组）时系统提示就是基础提示", () => {
    expect(buildSystemPrompt("你是退款专员。", [])).toBe("你是退款专员。");
  });

  it("多个 skill 依次注入", () => {
    const prompt = buildSystemPrompt("base", [
      { name: "a", body: "A 正文" },
      { name: "b", body: "B 正文" },
    ]);
    expect(prompt.indexOf("A 正文")).toBeGreaterThan(-1);
    expect(prompt.indexOf("B 正文")).toBeGreaterThan(prompt.indexOf("A 正文"));
  });
});

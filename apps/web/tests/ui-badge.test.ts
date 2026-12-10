import { describe, expect, it } from "vitest";
import { badgeVariants } from "@/components/ui/badge";

const SEMANTIC = ["success", "warning", "info"] as const;
const STATUS = [...SEMANTIC, "destructive"] as const;

describe("Badge 语义色变体（ui-design-system：状态使用语义色）", () => {
  it("success / warning / info 各用自己的语义令牌：浅底 + 同色文字", () => {
    for (const variant of SEMANTIC) {
      const cls = badgeVariants({ variant });
      expect(cls, variant).toContain(`bg-${variant}/10`);
      expect(cls, variant).toContain(`text-${variant}`);
    }
  });

  it("四个状态变体的文字颜色类互不相同", () => {
    const text = STATUS.map((variant) => badgeVariants({ variant }).match(/text-(success|warning|info|destructive)\b/)?.[1]);
    expect(text).toEqual([...STATUS]);
  });
});

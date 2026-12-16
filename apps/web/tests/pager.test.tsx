import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Pager } from "../src/components/pager";

describe("Pager", () => {
  it("只有一页时不渲染", () => {
    expect(renderToStaticMarkup(<Pager of={{ items: [], page: 1, pageSize: 20, total: 7 }} href="/runs" />)).toBe("");
  });

  it("多页时显示页码与总数，链接保留筛选参数，第 1 页不带 page", () => {
    const html = renderToStaticMarkup(<Pager of={{ items: [], page: 2, pageSize: 20, total: 45 }} href="/runs" query={{ status: "failed", page: "2", agentId: undefined }} />);
    expect(html).toContain("第 2 / 3 页 · 共 45 条");
    expect(html).toContain('href="/runs?status=failed"');
    expect(html).toContain('href="/runs?status=failed&amp;page=3"');
    expect(html).toContain("上一页");
    expect(html).toContain("下一页");
  });

  it("首页没有上一页链接，末页没有下一页链接", () => {
    const first = renderToStaticMarkup(<Pager of={{ items: [], page: 1, pageSize: 20, total: 21 }} href="/agents" />);
    expect(first).not.toContain('href="/agents?page=0"');
    expect(first).toContain("disabled");
    expect(first).toContain('href="/agents?page=2"');
  });
});

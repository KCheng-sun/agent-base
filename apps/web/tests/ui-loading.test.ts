import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Loading from "@/app/(app)/loading";

describe("路由级加载占位", () => {
  it("(app)/loading.tsx 渲染的是骨架占位，不是空白", () => {
    const html = renderToStaticMarkup(createElement(Loading));
    expect((html.match(/data-slot="skeleton"/g) ?? []).length).toBeGreaterThanOrEqual(6);
  });
});

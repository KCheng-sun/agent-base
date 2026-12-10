import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Streamdown } from "streamdown";
import { describe, expect, it } from "vitest";

const render = (markdown: string) => renderToStaticMarkup(createElement(Streamdown, { mode: "static" }, markdown));

describe("聊天回答的 Markdown 渲染（streamdown）", () => {
  it("加粗 / 列表 / 行内代码 / 代码块", () => {
    const html = render("现在是 **12:00**。\n\n- 一\n- 二\n\n用 `get_time` 查询。\n\n```js\nconst a = 1;\n```");
    expect(html).toContain('data-streamdown="strong">12:00</span>');
    expect(html).toMatch(/>一<\/li>/);
    expect(html).toMatch(/>get_time<\/code>/);
    expect(html).toContain("const a = 1;");
  });

  it("回答里的原始 HTML 与 javascript: 链接被清理（XSS 安全）", () => {
    const html = render('<img src=x onerror="alert(1)">\n\n[点我](javascript:alert(1))\n\n<script>alert(2)</script>');
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<script");
  });
});

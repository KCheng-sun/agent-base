import { describe, expect, it } from "vitest";
import { cleanBrowserNoiseHeaders, extractParsedHttpTool, httpToolUpdateSchema } from "../src/index";

describe("http-tool-parser", () => {
  it("剥离 Markdown 代码块、清洗浏览器噪音头并去除 query 模式 URL 上的示例查询串", () => {
    const raw = [
      "下面是解析结果：",
      "```json",
      JSON.stringify({
        name: "get_weather",
        description: "查询指定城市的天气",
        method: "get",
        url: "https://uapis.cn/api/v1/misc/weather?city=%E5%8C%97%E4%BA%AC&lang=zh",
        paramLocation: "query",
        headers: {
          "sec-ch-ua": '"Chromium";v="158"',
          "sec-fetch-mode": "cors",
          "Accept-Language": "zh-CN,zh;q=0.9",
          priority: "u=1, i",
          "X-API-Key": "secret-1",
          Referer: "https://uapis.cn/docs",
        },
        inputSchema: {
          type: "object",
          properties: {
            city: { type: "string", description: "城市名" },
            lang: { type: "string", description: "语言" },
          },
          required: ["city"],
        },
      }),
      "```",
    ].join("\n");

    const res = extractParsedHttpTool(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.tool.name).toBe("get_weather");
    expect(res.tool.method).toBe("GET");
    expect(res.tool.url).toBe("https://uapis.cn/api/v1/misc/weather");
    expect(res.tool.paramLocation).toBe("query");
    expect(res.tool.headers).toEqual({
      "X-API-Key": "secret-1",
      Referer: "https://uapis.cn/docs",
    });
    expect(res.tool.inputSchema).toMatchObject({ type: "object", required: ["city"] });
  });

  it("cleanBrowserNoiseHeaders 大小写不敏感移除浏览器指纹与传输噪音头，保留业务头", () => {
    expect(
      cleanBrowserNoiseHeaders({
        "Sec-CH-UA-Platform": '"Windows"',
        "Sec-Fetch-Site": "same-origin",
        "Accept-Encoding": "gzip",
        Host: "example.com",
        "Content-Length": "42",
        Authorization: "Bearer abc",
        Cookie: "sid=1",
      }),
    ).toEqual({
      Authorization: "Bearer abc",
      Cookie: "sid=1",
    });
  });

  it("模型输出非 JSON 或不满足结构 / 非法 JSON Schema 时返回可读错误", () => {
    expect(extractParsedHttpTool("抱歉我看不懂").ok).toBe(false);
    expect(
      extractParsedHttpTool(
        JSON.stringify({
          name: "bad",
          url: "not-a-url",
          method: "GET",
          paramLocation: "query",
          inputSchema: { type: "object" },
        }),
      ).ok,
    ).toBe(false);
    expect(
      extractParsedHttpTool(
        JSON.stringify({
          name: "bad_schema",
          url: "https://example.com/a",
          method: "GET",
          paramLocation: "query",
          inputSchema: { type: "not-a-json-schema-type" },
        }),
      ).ok,
    ).toBe(false);
  });

  it("httpToolUpdateSchema 接受局部 headersPatch", () => {
    const parsed = httpToolUpdateSchema.safeParse({
      description: "改描述",
      headersPatch: { set: { "X-Tenant": "t1" }, remove: ["X-Old"] },
    });
    expect(parsed.success).toBe(true);
  });
});

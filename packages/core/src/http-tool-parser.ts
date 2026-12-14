import { generateText } from "ai";
import { z } from "zod";
import { createLanguageModel } from "./ai-sdk-model-client";
import type { ProviderConfig } from "./model-client";
import { validateInputSchema } from "./schemas";

/** AI 从 curl / HTTP 文档提取后返回给前端回填的结构（绝不自动落库）。 */
export const parsedHttpToolSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).default(""),
  method: z.string().trim().min(1).max(10),
  url: z.string().url(),
  paramLocation: z.enum(["body", "query"]),
  headers: z.record(z.string().min(1), z.string()).default({}),
  inputSchema: z.record(z.string(), z.unknown()),
});

export type ParsedHttpTool = z.infer<typeof parsedHttpToolSchema>;

const NOISE_HEADER_EXACT = new Set([
  "priority",
  "accept-language",
  "accept-encoding",
  "upgrade-insecure-requests",
  "dnt",
  "connection",
  "host",
  "content-length",
  "pragma",
  "cache-control",
  "te",
]);

/** 大小写不敏感地剔除浏览器抓包产生的指纹与传输层噪音头，保留鉴权及业务头。 */
export function cleanBrowserNoiseHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const key = k.trim();
    if (!key) continue;
    const lower = key.toLowerCase();
    if (lower.startsWith("sec-ch-") || lower.startsWith("sec-fetch-") || NOISE_HEADER_EXACT.has(lower)) continue;
    out[key] = v;
  }
  return out;
}

/** 从模型输出文本中提取 JSON 对象，经 schema、JSON Schema 校验与噪音清洗后返回。 */
export function extractParsedHttpTool(raw: string): { ok: true; tool: ParsedHttpTool } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    return { ok: false, error: "模型未返回有效的 JSON 对象" };
  }
  let obj: unknown;
  try {
    obj = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return { ok: false, error: "模型返回的 JSON 无法解析" };
  }
  const parsed = parsedHttpToolSchema.safeParse(obj);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("；");
    return { ok: false, error: `解析结果字段不完整或不合法：${detail}` };
  }
  const schemaCheck = validateInputSchema(parsed.data.inputSchema);
  if (!schemaCheck.ok) {
    return { ok: false, error: `生成的输入 Schema 不合法：${schemaCheck.error}` };
  }

  let url = parsed.data.url;
  if (parsed.data.paramLocation === "query") {
    try {
      const u = new URL(url);
      if (u.search) {
        u.search = "";
        url = u.toString();
      }
    } catch {
      // zod 已校验过 URL，此处防御性忽略
    }
  }

  return {
    ok: true,
    tool: {
      ...parsed.data,
      method: parsed.data.method.toUpperCase(),
      url,
      headers: cleanBrowserNoiseHeaders(parsed.data.headers),
    },
  };
}

const PARSE_SYSTEM_PROMPT = `你是一个 HTTP 工具定义提取器。用户会给你一条 curl 命令或一段 HTTP 接口文档，请只返回一个 JSON 对象（不要任何解释性文字），字段如下：
{
  "name": "英文下划线命名的简短工具名，例如 get_weather",
  "description": "简洁中文功能说明，不超过 120 字",
  "method": "大写 HTTP 方法，如 GET / POST / PUT / DELETE",
  "url": "接口基础 URL；query 参数不要留在 URL 查询串里；若有路径参数请用 {param} 占位符",
  "paramLocation": "query 或 body（GET/DELETE 通常为 query，POST/PUT/PATCH 通常为 body）",
  "headers": { "仅保留鉴权或业务必需的请求头（如 Authorization、X-API-Key、Cookie 等）；忽略 sec-ch-*、sec-fetch-*、priority、accept-language 等浏览器噪音头" },
  "inputSchema": { "type": "object", "properties": { ... }, "required": [ ... ] }
}
注意：inputSchema 必须是合法的 JSON Schema（draft-07），为每个参数补充简短中文 description。只输出 JSON 对象。`;

export async function parseHttpToolWithModel(opts: {
  provider: ProviderConfig;
  model: string;
  source: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<{ ok: true; tool: ParsedHttpTool } | { ok: false; error: string }> {
  const languageModel = createLanguageModel(opts.provider, opts.model, opts.fetch);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 60_000);
  try {
    const res = await generateText({
      model: languageModel,
      system: PARSE_SYSTEM_PROMPT,
      prompt: opts.source,
      abortSignal: controller.signal,
    });
    return extractParsedHttpTool(res.text);
  } catch (e) {
    if (controller.signal.aborted) return { ok: false, error: "模型解析超时，请重试" };
    return { ok: false, error: e instanceof Error ? e.message : "调用模型解析失败" };
  } finally {
    clearTimeout(timer);
  }
}

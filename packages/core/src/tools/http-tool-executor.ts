import Ajv, { type ValidateFunction } from "ajv";
import type { ToolDefinition, ToolExecutor, ToolResult } from "../model-client";

export interface HttpToolConfig {
  method: string;
  url: string;
  headers: Record<string, string>;
  paramLocation: "body" | "query";
}

/**
 * HTTP 工具执行器：凭证解密在 web 层完成，这里只接收明文 headers。
 * 字段语义与 `packages/db/src/schema.ts` 的 tools 表一致
 * （http_method / http_url / http_headers_enc / http_param_location）。
 */
export class HttpToolExecutor implements ToolExecutor {
  private readonly ajv = new Ajv();
  /** compile 结果按工具名缓存（同一次运行里 schema 不变） */
  private readonly validators = new Map<string, ValidateFunction>();

  constructor(private readonly configs: Record<string, HttpToolConfig>) {}

  async execute(
    tool: ToolDefinition,
    args: Record<string, unknown>,
    opts: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<ToolResult> {
    const config = this.configs[tool.name];
    if (!config) return { ok: false, error: `未知工具: ${tool.name}` };

    let validate = this.validators.get(tool.name);
    if (!validate) {
      validate = this.ajv.compile(tool.inputSchema);
      this.validators.set(tool.name, validate);
    }
    if (!validate(args)) return { ok: false, error: this.ajv.errorsText(validate.errors) };

    // 替换 URL 中的 {param} 路径占位符；剩余未消耗参数再按 query / body 发送
    const consumed = new Set<string>();
    let missingPathParam: string | null = null;
    const resolvedUrl = config.url.replace(/\{([A-Za-z0-9_.-]+)\}/g, (_m, key: string) => {
      if (args[key] === undefined || args[key] === null) {
        missingPathParam ??= key;
        return "";
      }
      consumed.add(key);
      return encodeURIComponent(String(args[key]));
    });
    if (missingPathParam) return { ok: false, error: `缺少路径参数: ${missingPathParam}` };

    const restArgs = Object.fromEntries(Object.entries(args).filter(([k]) => !consumed.has(k)));
    const headers: Record<string, string> = { ...config.headers };
    let body: string | undefined;
    if (config.paramLocation === "body") {
      body = JSON.stringify(restArgs);
      headers["content-type"] ??= "application/json";
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    const onAbort = () => controller.abort();
    opts.signal?.addEventListener("abort", onAbort);
    if (opts.signal?.aborted) controller.abort();
    try {
      let url = resolvedUrl;
      if (config.paramLocation === "query") {
        const u = new URL(resolvedUrl);
        for (const [key, value] of Object.entries(restArgs)) {
          u.searchParams.set(key, typeof value === "string" ? value : JSON.stringify(value));
        }
        url = u.toString();
      }
      const res = await fetch(url, { method: config.method, headers, body, signal: controller.signal });
      const text = await res.text();
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 500)}` };
      return { ok: true, content: text };
    } catch (err) {
      if (opts.signal?.aborted) return { ok: false, error: "工具已中止" };
      if (controller.signal.aborted) return { ok: false, error: "工具超时" };
      return { ok: false, error: `网络错误: ${err instanceof Error ? err.message : String(err)}` };
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }
}

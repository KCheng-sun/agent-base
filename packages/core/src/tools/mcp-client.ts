import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import type { ToolDefinition, ToolExecutor, ToolResult } from "../model-client";

export interface McpSourceConfig {
  transport: "http" | "sse";
  url: string;
  headers?: Record<string, string>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** 连接失败/超时的统一文案：5.3 的注册接口把它转成注册失败。 */
const connectFailure = (url: string, err: unknown): Error =>
  new Error(`无法连接 MCP server ${url}: ${err instanceof Error ? err.message : String(err)}`);

export async function discoverMcpTools(
  source: McpSourceConfig,
  opts: { timeoutMs?: number } = {},
): Promise<ToolDefinition[]> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const client = await withTimeout(connect(source, controller.signal), timeoutMs);
    try {
      const tools: ToolDefinition[] = [];
      let cursor: string | undefined;
      do {
        const res = await withTimeout(
          client.listTools(cursor ? { cursor } : undefined, { signal: controller.signal }),
          timeoutMs,
        );
        tools.push(
          ...res.tools.map((t) => ({
            name: t.name,
            description: t.description ?? "",
            inputSchema: t.inputSchema as Record<string, unknown>,
          })),
        );
        cursor = res.nextCursor;
      } while (cursor);
      return tools;
    } finally {
      void client.close().catch(() => {});
    }
  } catch (err) {
    throw connectFailure(source.url, err);
  } finally {
    clearTimeout(timer);
  }
}

async function connect(source: McpSourceConfig, signal?: AbortSignal): Promise<Client> {
  const url = new URL(source.url);
  const requestInit = source.headers ? { headers: source.headers } : undefined;
  const transport =
    source.transport === "sse"
      ? new SSEClientTransport(url, { requestInit })
      : new StreamableHTTPClientTransport(url, { requestInit });
  const client = new Client({ name: "agent-base", version: "0.0.0" });
  await client.connect(transport, { signal });
  return client;
}

/** 平台侧统一的超时：先于 SDK 自身的 60s 默认触发，并顺带取消底层请求。 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("工具超时")), timeoutMs);
      promise.then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
  }
}

function textOf(content: unknown[] | undefined): string {
  const parts = (content ?? []).flatMap((c) =>
    typeof c === "object" && c !== null && (c as { type?: string }).type === "text"
      ? [(c as { text: string }).text]
      : [],
  );
  return parts.join("\n");
}

export class McpToolExecutor implements ToolExecutor {
  /** sourceId → 连接（懒建立、失败即弃）。 */
  private readonly clients = new Map<string, Promise<Client>>();

  constructor(
    private readonly sources: Record<string, McpSourceConfig>,
    private readonly toolSource: Record<string, string>,
  ) {}

  async execute(
    tool: ToolDefinition,
    args: Record<string, unknown>,
    opts: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<ToolResult> {
    const sourceId = this.toolSource[tool.name];
    if (sourceId === undefined) return { ok: false, error: `未知工具: ${tool.name}` };
    const source = this.sources[sourceId];
    if (!source) return { ok: false, error: `未知工具: ${tool.name}` };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    const onAbort = () => controller.abort();
    opts.signal?.addEventListener("abort", onAbort);
    if (opts.signal?.aborted) controller.abort();

    const failure = (err: unknown): ToolResult => {
      if (err instanceof Error && err.message === "工具超时") return { ok: false, error: "工具超时" };
      if (opts.signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
        return { ok: false, error: "工具已中止" };
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    };

    const attempt = async (retried: boolean): Promise<ToolResult> => {
      let client: Client;
      try {
        client = await this.getClient(sourceId, source, controller.signal, opts.timeoutMs);
      } catch (err) {
        return failure(err);
      }
      let result: Awaited<ReturnType<Client["callTool"]>>;
      try {
        result = await withTimeout(
          client.callTool({ name: tool.name, arguments: args }, undefined, { signal: controller.signal }),
          opts.timeoutMs,
        );
      } catch (err) {
        const timedOut = err instanceof Error && err.message === "工具超时";
        const aborted = opts.signal?.aborted === true || (err instanceof Error && err.name === "AbortError");
        // 连接断了（非协议错误、非超时/中止）→ 重连一次再试。
        if (!retried && !timedOut && !aborted && !(err instanceof McpError)) {
          this.drop(sourceId);
          return attempt(true);
        }
        return failure(err);
      }
      const text = textOf((result as { content?: unknown[] }).content);
      if (result.isError) return { ok: false, error: text || "工具执行失败" };
      return { ok: true, content: text };
    };

    try {
      return await attempt(false);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }

  private getClient(sourceId: string, source: McpSourceConfig, signal: AbortSignal, timeoutMs: number): Promise<Client> {
    let client = this.clients.get(sourceId);
    if (!client) {
      client = withTimeout(connect(source, signal), timeoutMs);
      this.clients.set(sourceId, client);
      client.catch(() => this.clients.delete(sourceId));
    }
    return client;
  }

  private drop(sourceId: string): void {
    const cached = this.clients.get(sourceId);
    this.clients.delete(sourceId);
    void cached
      ?.then((c) => c.close().catch(() => {}))
      .catch(() => {});
  }
}

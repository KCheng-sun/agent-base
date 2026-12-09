import type { Server, IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { sql } from "drizzle-orm";
import type { Db } from "@agent-base/db";

export interface RunEventServerOptions {
  db: Db;
  /** 内部令牌；不设置则服务拒绝所有请求（禁用流）。 */
  internalToken?: string;
  pollIntervalMs?: number;
}

interface RunRow {
  status: string;
  final_output: string | null;
}

interface StepRow {
  seq: number;
  type: string;
}

const sseChunk = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** SSE 流：轮询 runs / run_steps，按序推送 状态→步骤→增量→终态，终态即关闭。 */
async function handleEvents(req: IncomingMessage, res: ServerResponse, db: Db, pollIntervalMs: number): Promise<void> {
  const runId = /\/internal\/runs\/([0-9a-f-]{36})\/events$/.exec(req.url ?? "")?.[1];
  if (!runId) {
    res.writeHead(404).end();
    return;
  }
  const rows = (await db.execute(sql`select status, final_output from runs where id = ${runId}::uuid`)) as unknown as {
    rows: RunRow[];
  };
  if (rows.rows.length === 0) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
  res.write("");

  let lastStatus = "";
  let lastSeq = 0;
  let deltaSent = false;
  const write = (event: string, data: unknown) => res.write(sseChunk(event, data));

  for (;;) {
    const runRes = (await db.execute(sql`select status, final_output from runs where id = ${runId}::uuid`)) as unknown as { rows: RunRow[] };
    const run = runRes.rows[0];
    const stepRes = (await db.execute(
      sql`select seq, type from run_steps where run_id = ${runId}::uuid and seq > ${lastSeq} order by seq asc`,
    )) as unknown as { rows: StepRow[] };
    for (const step of stepRes.rows) {
      lastSeq = step.seq;
      write("step", { seq: step.seq, type: step.type });
    }
    const terminal = run !== undefined && (run.status === "succeeded" || run.status === "failed");
    if (run && run.final_output !== null && !deltaSent) {
      deltaSent = true;
      write("delta", { text: run.final_output });
    }
    if (run && run.status !== lastStatus) {
      lastStatus = run.status;
      write("status", { status: run.status });
    }
    if (terminal || run === undefined) {
      res.end();
      return;
    }
    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }
}

/** worker 内部事件服务器：GET /internal/runs/:id/events，x-internal-token 鉴权。 */
export function createRunEventServer(options: RunEventServerOptions): Server {
  const { db, internalToken, pollIntervalMs = 250 } = options;
  return createServer((req, res) => {
    if (req.method !== "GET" || !req.url?.includes("/internal/")) {
      res.writeHead(404).end();
      return;
    }
    if (req.url === "/internal/health") {
      res.writeHead(200).end("ok");
      return;
    }
    if (!req.url.includes("/internal/runs/") || !internalToken || req.headers["x-internal-token"] !== internalToken) {
      res.writeHead(401).end();
      return;
    }
    void handleEvents(req, res, db, pollIntervalMs).catch(() => res.destroy());
  });
}

/** 供 index.ts 使用：端口未配置（0）则不启动。 */
export function startRunEventServer(options: RunEventServerOptions & { port: number }): Server | null {
  if (options.port <= 0) return null;
  const server = createRunEventServer(options);
  server.listen(options.port);
  return server;
}

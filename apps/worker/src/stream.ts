import type { Server, IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { sql } from "drizzle-orm";
import type { Db } from "@agent-base/db";
import { RunStreamHub, runStreamHub } from "./run-stream-hub";

export interface RunEventServerOptions {
  db: Db;
  /** 内部令牌；不设置则服务拒绝所有请求（禁用流）。 */
  internalToken?: string;
  pollIntervalMs?: number;
  /** 实时事件总线；缺省用进程内单例（与 runner 共享）。 */
  hub?: RunStreamHub;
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

/** SSE 流：先订阅实时总线再读库；推 状态→步骤→增量→终态，终态即关闭。 */
async function handleEvents(
  req: IncomingMessage,
  res: ServerResponse,
  db: Db,
  pollIntervalMs: number,
  hub: RunStreamHub,
): Promise<void> {
  const runId = /\/internal\/runs\/([0-9a-f-]{36})\/events$/.exec(req.url ?? "")?.[1];
  if (!runId) {
    res.writeHead(404).end();
    return;
  }
  const rows = (await db.execute(sql`select status from runs where id = ${runId}::uuid`)) as unknown as {
    rows: RunRow[];
  };
  if (rows.rows.length === 0) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "connection": "keep-alive" });
  res.write("");

  let lastStatus = "";
  let lastSeq = 0;
  let finalSent = false;
  let liveDeltaSent = false; // 收过实时正文增量：终稿不再兼容补发，避免重复
  let closed = false;
  let flushing = true; // 读库期间到达的实时事件先排队：步骤（落库）永远先于其后的增量发出
  let changes = 0; // 收到的落库通知数，用来判断「这次读库期间是否又有落库」
  const queued: Array<() => void> = [];
  let wake: (() => void) | null = null;
  const write = (event: string, data: unknown) => res.write(sseChunk(event, data));

  const unsubscribe = hub.subscribe(runId, (event) => {
    if (event.type === "db_change" || event.type === "finished") {
      changes += 1;
      wake?.();
      return;
    }
    const emit = () => {
      liveDeltaSent ||= event.type === "delta";
      write(event.type, { text: event.text, turn: event.turn });
    };
    if (flushing) queued.push(emit);
    else emit();
  });
  req.on("close", () => {
    closed = true;
    unsubscribe();
  });

  for (;;) {
    if (closed) return;
    flushing = true;
    const seen = changes;
    const runRes = (await db.execute(sql`select status, final_output from runs where id = ${runId}::uuid`)) as unknown as { rows: RunRow[] };
    const run = runRes.rows[0];
    const stepRes = (await db.execute(
      sql`select seq, type from run_steps where run_id = ${runId}::uuid and seq > ${lastSeq} order by seq asc`,
    )) as unknown as { rows: StepRow[] };
    for (const step of stepRes.rows) {
      lastSeq = step.seq;
      write("step", { seq: step.seq, type: step.type });
    }
    if (closed) return;
    // 读库期间又有落库通知：这次读未必包含它，立刻重读；排队的实时事件等对得上号的步骤发出后再放行
    if (changes !== seen) continue;
    if (flushing) {
      // 首轮：库里已有的状态先发，再补发缓冲的实时增量；已结束的运行没有缓冲，仍是 步骤→终稿→终态
      if (queued.length > 0 && run && run.status !== lastStatus) {
        lastStatus = run.status;
        write("status", { status: run.status });
      }
      flushing = false;
      for (const emit of queued) emit();
      queued.length = 0;
    }
    const terminal = run !== undefined && (run.status === "succeeded" || run.status === "failed");
    if (run && run.final_output !== null && !finalSent && !liveDeltaSent) {
      finalSent = true;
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
    // 等实时事件 / 落库唤醒；兜底定时轮询，捕捉审批等由 web 写入的状态变更
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        wake = null;
        resolve();
      }, pollIntervalMs);
      wake = () => {
        clearTimeout(timer);
        wake = null;
        resolve();
      };
    });
  }
}

/** worker 内部事件服务器：GET /internal/runs/:id/events，x-internal-token 鉴权。 */
export function createRunEventServer(options: RunEventServerOptions): Server {
  const { db, internalToken, pollIntervalMs = 250, hub = runStreamHub } = options;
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
    void handleEvents(req, res, db, pollIntervalMs, hub).catch(() => res.destroy());
  });
}

/** 供 index.ts 使用：端口未配置（0）则不启动。 */
export function startRunEventServer(options: RunEventServerOptions & { port: number }): Server | null {
  if (options.port <= 0) return null;
  const server = createRunEventServer(options);
  server.listen(options.port);
  return server;
}

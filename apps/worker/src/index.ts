import { claimRuns, createDb, heartbeatRun, reclaimStaleRuns } from "@agent-base/db";
import { AiSdkModelClient, cipherFromEnv } from "@agent-base/core";
import { scanAlerts } from "./alert-scanner";
import { expireApprovalTimeouts } from "./approval-timeout-scanner";
import { scanEvaluations } from "./eval-scanner";
import { buildRunToolExecutor } from "./executors";
import { processClaimedRun, type ClaimedRunHandle } from "./runner";
import { installTracing, modelCallTelemetry, shutdownTracing, tracingEnabled, tracingFromEnv } from "./tracing";
import { startRunEventServer } from "./stream";

/**
 * worker 进程入口：轮询领取 → 解析装配（真实模型客户端与工具执行器）→ 执行循环 → 持久化。
 * 心跳 5s、陈旧回收阈值 60s（环境变量可覆盖）；SIGTERM/SIGINT 完成当前运行后退出。
 */
const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 2);
const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS ?? 1_000);
const HEARTBEAT_INTERVAL_MS = Number(process.env.WORKER_HEARTBEAT_INTERVAL_MS ?? 5_000);
const RECLAIM_THRESHOLD_MS = Number(process.env.WORKER_RECLAIM_THRESHOLD_MS ?? 60_000);
const EVAL_POLL_INTERVAL_MS = Number(process.env.EVAL_POLL_INTERVAL_MS ?? 15_000);
const ALERT_POLL_INTERVAL_MS = Number(process.env.ALERT_POLL_INTERVAL_MS ?? 60_000);
const APPROVAL_TIMEOUT_POLL_INTERVAL_MS = Number(process.env.APPROVAL_TIMEOUT_POLL_INTERVAL_MS ?? 60_000);
const EVENTS_PORT = Number(process.env.WORKER_EVENTS_PORT ?? 0);
const WORKER_ID = process.env.WORKER_ID ?? `worker-${process.pid}`;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL 未设置：worker 无法连接队列，拒绝启动");
}

const db = createDb(process.env.DATABASE_URL);

// 内部 SSE 事件服务器（/internal/runs/:id/events，内部 token 鉴权）；端口未配置则不启用
const eventsServer = startRunEventServer({
  db,
  internalToken: process.env.WORKER_INTERNAL_TOKEN,
  port: EVENTS_PORT,
});

// OTLP 导出（D8）：端点未配置则全链路直通
installTracing(tracingFromEnv(process.env));
const modelClient = new AiSdkModelClient();

let active: ClaimedRunHandle[] = [];
const activeChildren = new Map<string, string>(); // 正在父循环内执行的子运行 id → claimToken
let stopping = false;
let evalScanning = false;
let alertScanning = false;
let approvalExpiring = false;
const timers: Array<ReturnType<typeof setInterval>> = [];

const cipher = cipherFromEnv(); // MASTER_KEY 缺失或长度不对时拒绝启动（core crypto 契约）

async function executeOne(run: ClaimedRunHandle) {
  try {
    const result = await processClaimedRun({
      db,
      run,
      activeChildren,
      deps: {
        // 模型 span 只在 tracing 启用时经 AI SDK telemetry integration 桥接到 OTLP
        createModelClient: (_config, info) =>
          tracingEnabled()
            ? new AiSdkModelClient({ telemetry: { functionId: "agent-model", integrations: [modelCallTelemetry(info.runId, info.parent)] } })
            : modelClient,
        createToolExecutor: (config) => buildRunToolExecutor(db, config, cipher),
      },
    });
    if (result === "taken_over") {
      console.warn(`[worker ${WORKER_ID}] 运行 ${run.id} 已被接管，放弃`);
    }
  } catch (e) {
    console.error(`[worker ${WORKER_ID}] 运行 ${run.id} 执行异常:`, e);
  } finally {
    active = active.filter((r) => r.id !== run.id);
  }
}

async function tick() {
  if (stopping) return;
  const capacity = CONCURRENCY - active.length;
  if (capacity <= 0) return;
  const claimed = await claimRuns({ db, workerId: WORKER_ID, limit: capacity });
  for (const run of claimed) {
    active.push(run);
    void executeOne(run);
  }
}

function start() {
  timers.push(setInterval(() => void tick(), POLL_INTERVAL_MS));
  timers.push(
    setInterval(() => {
      for (const run of active) void heartbeatRun({ db, runId: run.id, claimToken: run.claimToken });
      for (const [id, claimToken] of activeChildren) void heartbeatRun({ db, runId: id, claimToken });
    }, HEARTBEAT_INTERVAL_MS),
  );
  timers.push(
    setInterval(() => {
      void reclaimStaleRuns({ db, thresholdMs: RECLAIM_THRESHOLD_MS }).then((ids) => {
        for (const id of ids) console.warn(`[worker ${WORKER_ID}] 回收陈旧运行 ${id}`);
      });
    }, RECLAIM_THRESHOLD_MS),
  );
  timers.push(
    setInterval(() => {
      if (stopping || evalScanning) return;
      evalScanning = true;
      void scanEvaluations({ db, cipher, modelClient })
        .catch((e) => console.error(`[worker ${WORKER_ID}] 评审扫描异常:`, e))
        .finally(() => {
          evalScanning = false;
        });
    }, EVAL_POLL_INTERVAL_MS),
  );
  timers.push(
    setInterval(() => {
      if (stopping || alertScanning) return;
      alertScanning = true;
      void scanAlerts({ db })
        .catch((e) => console.error(`[worker ${WORKER_ID}] 告警扫描异常:`, e))
        .finally(() => {
          alertScanning = false;
        });
    }, ALERT_POLL_INTERVAL_MS),
  );
  timers.push(
    setInterval(() => {
      if (stopping || approvalExpiring) return;
      approvalExpiring = true;
      void expireApprovalTimeouts({ db })
        .then((ids) => {
          for (const id of ids) console.warn(`[worker ${WORKER_ID}] 审批超时，已自动拒绝运行 ${id}`);
        })
        .catch((e) => console.error(`[worker ${WORKER_ID}] 审批超时扫描异常:`, e))
        .finally(() => {
          approvalExpiring = false;
        });
    }, APPROVAL_TIMEOUT_POLL_INTERVAL_MS),
  );
  void tick();
}

function stop() {
  if (stopping) return;
  stopping = true;
  console.log(`[worker ${WORKER_ID}] 收到退出信号，等待 ${active.length} 个运行完成后退出`);
}

process.on("SIGTERM", stop);
process.on("SIGINT", stop);

// 优雅退出：轮询停止后，等活跃运行清零再退出
timers.push(
  setInterval(() => {
    if (stopping && active.length === 0) {
      for (const t of timers) clearInterval(t);
      eventsServer?.close();
      void shutdownTracing();
      process.exit(0);
    }
  }, 200),
);
start();

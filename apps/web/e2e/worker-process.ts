import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import path from "node:path";

/** 与 playwright.config.ts 里 webServer 代理目标一致 */
export const E2E_WORKER_PORT = Number(process.env.E2E_WORKER_PORT ?? 9101);
export const E2E_WORKER_TOKEN = "e2e-internal-token";
export const E2E_WORKER_HEALTH = `http://127.0.0.1:${E2E_WORKER_PORT}/internal/health`;

let worker: ChildProcess | undefined;

/** Windows 下 spawn 带 shell，kill() 只结束外层 shell：node 进程会漏下并继续轮询测试库（下次 resetDb 时崩溃），按进程树结束。 */
export function stopWorker(): void {
  if (!worker) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(worker.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    worker.kill();
  }
  worker = undefined;
}

/** 轮询健康端点直到就绪；超时抛错，免得带着没起来的 worker 继续跑（SSE 代理会 ECONNREFUSED → 页面显示「事件流失败（500）」）。 */
export async function waitForWorker(healthUrl: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if ((await fetch(healthUrl)).ok) return;
    } catch {
      // 尚未就绪
    }
    if (Date.now() > deadline) throw new Error(`等待 worker 就绪超时（${healthUrl}，${timeoutMs}ms）`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** 启动真实 worker（消费测试库的运行队列 + 内部事件流），等事件流就绪后返回。 */
export async function startWorker(): Promise<void> {
  stopWorker();
  worker = spawn("pnpm", ["exec", "tsx", "src/index.ts"], {
    cwd: path.resolve(import.meta.dirname, "../../worker"),
    env: {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL!,
      MASTER_KEY: process.env.MASTER_KEY!,
      WORKER_POLL_INTERVAL_MS: "200",
      WORKER_HEARTBEAT_INTERVAL_MS: "1000",
      WORKER_RECLAIM_THRESHOLD_MS: "30000",
      WORKER_CONCURRENCY: "1",
      WORKER_EVENTS_PORT: String(E2E_WORKER_PORT),
      WORKER_INTERNAL_TOKEN: E2E_WORKER_TOKEN,
    },
    stdio: ["ignore", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
  await waitForWorker(E2E_WORKER_HEALTH, 60_000);
}

import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { waitForWorker } from "../e2e/worker-process";

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address() as { port: number };
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

describe("waitForWorker", () => {
  it("健康端点开始监听之后才算就绪", async () => {
    const port = await freePort();
    const srv = createServer((_req, res) => res.end("ok"));
    setTimeout(() => srv.listen(port, "127.0.0.1"), 300);
    await waitForWorker(`http://127.0.0.1:${port}/internal/health`, 5_000);
    expect(srv.listening).toBe(true);
    srv.close();
  });

  it("超时仍未就绪：报错而不是带着没起来的 worker 继续跑", async () => {
    await expect(waitForWorker("http://127.0.0.1:1/internal/health", 300)).rejects.toThrow(/超时/);
  });
});

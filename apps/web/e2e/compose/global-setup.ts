import { spawn } from "node:child_process";
import path from "node:path";

/** 在仓库根执行 docker compose，等命令结束并透传输出。 */
function compose(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["compose", ...args], {
      cwd: path.resolve(import.meta.dirname, "../../.."),
      shell: process.platform === "win32",
    });
    child.stdout?.on("data", (c) => process.stdout.write(`[compose] ${c}`));
    child.stderr?.on("data", (c) => process.stderr.write(`[compose] ${c}`));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`docker compose ${args.join(" ")} 退出码 ${code}`))));
  });
}

async function waitHealthy(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // 尚未就绪
    }
    if (Date.now() > deadline) throw new Error(`等待 ${url} 健康超时（${timeoutMs}ms）`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export default async function globalSetup() {
  // 全链路栈（含 e2e profile 的桩模型容器）；已起的组件会复用，幂等
  await compose(["--profile", "e2e", "up", "-d", "--build"]);
  // web 健康即代表 migrate/seed 已成功完成
  await waitHealthy(`${process.env.COMPOSE_WEB_URL ?? "http://localhost:3000"}/login`, 15 * 60_000);
}

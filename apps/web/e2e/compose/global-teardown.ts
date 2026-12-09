import { spawn } from "node:child_process";
import path from "node:path";

/** 停掉 e2e 栈的应用容器；postgres 与数据卷保留（本地开发共用）。 */
export default async function globalTeardown() {
  await new Promise<void>((resolve) => {
    const child = spawn(
      "docker",
      ["compose", "stop", "web", "worker", "phoenix", "example-mcp", "stub-model"],
      { cwd: path.resolve(import.meta.dirname, "../../.."), shell: process.platform === "win32" },
    );
    child.on("close", () => resolve());
  });
}

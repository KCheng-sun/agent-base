import { spawn } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** 子进程启动 worker 入口，收集输出与退出码。 */
function bootWorker(env: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn("pnpm", ["exec", "tsx", "src/index.ts"], {
      cwd: path.resolve(import.meta.dirname, "../src/.."),
      env: { ...process.env, ...env },
      shell: process.platform === "win32",
    });
    let output = "";
    child.stdout?.on("data", (c) => (output += c));
    child.stderr?.on("data", (c) => (output += c));
    child.on("close", (code) => resolve({ code, output }));
  });
}

describe("worker 启动自检", () => {
  it("缺失 MASTER_KEY：退出非 0 并打印明确提示", { timeout: 60_000 }, async () => {
    const { code, output } = await bootWorker({ MASTER_KEY: "" });
    expect(code).not.toBe(0);
    expect(output).toMatch(/MASTER_KEY/);
  });

  it("缺失 DATABASE_URL：退出非 0 并打印明确提示", { timeout: 60_000 }, async () => {
    const { code, output } = await bootWorker({ DATABASE_URL: "", MASTER_KEY: process.env.MASTER_KEY });
    expect(code).not.toBe(0);
    expect(output).toMatch(/DATABASE_URL/);
  });
});

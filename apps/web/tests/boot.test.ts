import { describe, expect, it } from "vitest";

// instrumentation 在 Next 服务器启动时执行（含 dev 与生产容器）
const { register } = await import("../src/instrumentation");
process.env.NEXT_RUNTIME = "nodejs";

describe("web 启动自检（instrumentation.register）", () => {
  it("缺失 MASTER_KEY：抛出明确提示，拒绝启动", async () => {
    const prev = process.env.MASTER_KEY;
    delete process.env.MASTER_KEY;
    try {
      await expect(register()).rejects.toThrow(/MASTER_KEY/);
    } finally {
      if (prev !== undefined) process.env.MASTER_KEY = prev;
    }
  });

  it("缺失 DATABASE_URL：抛出明确提示，拒绝启动", async () => {
    const prevDb = process.env.DATABASE_URL;
    const prevKey = process.env.MASTER_KEY;
    delete process.env.DATABASE_URL;
    try {
      await expect(register()).rejects.toThrow(/DATABASE_URL/);
    } finally {
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
      if (prevKey !== undefined) process.env.MASTER_KEY = prevKey;
    }
  });

  it("变量齐全：register 正常返回", async () => {
    await expect(register()).resolves.toBeUndefined();
  });
});

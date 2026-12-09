import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 30_000,
    // 集成测试共用一个 Postgres，文件间不能并行（会互相 DROP SCHEMA）
    fileParallelism: false,
  },
});

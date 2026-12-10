import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  // tsconfig 的 jsx 是 preserve（Next 默认）；单测里 import 含 JSX 的组件需要显式转译
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 30_000,
    fileParallelism: false,
    exclude: ["e2e/**", "node_modules/**", ".git/**", "src/**"],
  },
});

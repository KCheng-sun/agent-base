import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * 截图基线：`pnpm test:e2e:visual`。复用主配置的 dev server 与预热；基线依赖本机字体渲染，
 * 所以与功能 e2e 分开跑、不进默认的 test:e2e。首次或样式有意改动后用 --update-snapshots 更新。
 */
process.env.E2E_VISUAL = "1"; // next.config 据此关掉 dev 徽标

export default defineConfig({
  ...base,
  testDir: "./e2e/visual",
  testIgnore: [],
  use: { ...base.use, viewport: { width: 1440, height: 900 } },
  expect: { toHaveScreenshot: { animations: "disabled" } },
});

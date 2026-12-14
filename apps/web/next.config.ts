import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // demo-temp: 让第二个 dev server 用别的构建目录（与正在运行的实例互不干扰）
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // 工作区包直接导出 TS 源码，由 Next 负责转译。
  transpilePackages: ["@agent-base/core", "@agent-base/db"],
  // 开发工具悬浮按钮默认在左下角，会压住侧边栏页脚；只影响 dev
  // 截图基线（E2E_VISUAL=1）不拍进 dev 徽标
  devIndicators: process.env.E2E_VISUAL ? false : { position: "bottom-right" },
};

export default nextConfig;

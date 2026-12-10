import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 工作区包直接导出 TS 源码，由 Next 负责转译。
  transpilePackages: ["@agent-base/core", "@agent-base/db"],
  // 开发工具悬浮按钮默认在左下角，会压住侧边栏页脚；只影响 dev
  devIndicators: { position: "bottom-right" },
};

export default nextConfig;

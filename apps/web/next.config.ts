import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 工作区包直接导出 TS 源码，由 Next 负责转译。
  transpilePackages: ["@agent-base/core", "@agent-base/db"],
};

export default nextConfig;

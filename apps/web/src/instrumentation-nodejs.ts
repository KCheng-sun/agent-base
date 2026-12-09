import { cipherFromEnv } from "@agent-base/core";

/**
 * Node 运行时启动自检（只被 instrumentation.register 动态加载）：
 * 缺失关键环境变量直接抛错，让进程拒绝启动并给出明确提示。
 */
export async function registerNodejs(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL 未设置：web 无法连接数据库，拒绝启动");
  }
  cipherFromEnv();
}

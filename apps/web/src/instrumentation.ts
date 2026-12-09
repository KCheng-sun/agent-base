import { cipherFromEnv } from "@agent-base/core";

/**
 * Next 服务器启动时执行（dev 与生产容器同路径）：
 * 缺失关键环境变量直接抛错，让进程拒绝启动并给出明确提示。
 */
export async function register(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL 未设置：web 无法连接数据库，拒绝启动");
  }
  cipherFromEnv();
}

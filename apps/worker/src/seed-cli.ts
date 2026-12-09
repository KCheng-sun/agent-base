import { seedExampleData } from "./seed";
import { createDb } from "@agent-base/db";

/** 首启种子服务入口：幂等种入示例工具与示例智能体后退出。 */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL 未设置：种子无法执行，拒绝启动");
  process.exit(1);
}
const exampleMcpUrl = process.env.EXAMPLE_MCP_URL ?? "http://example-mcp:8080/mcp";
const report = await seedExampleData(createDb(url), { exampleMcpUrl });
console.log(report.seeded ? "首启种子完成：示例供应商 / 示例 MCP 源与工具 / 示例智能体草稿" : "已有数据，跳过种子");
process.exit(0);

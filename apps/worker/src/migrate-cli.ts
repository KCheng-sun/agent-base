import { migrate } from "@agent-base/db";

/** 一次性迁移服务入口：应用全部迁移后退出；失败即非 0 退出（阻止 web/worker 启动）。 */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL 未设置：迁移无法执行，拒绝启动");
  process.exit(1);
}
const migrationsDir = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const { applied } = await migrate({ connectionString: url, migrationsDir });
console.log(applied.length > 0 ? `已应用 ${applied.length} 个迁移: ${applied.join(", ")}` : "数据库已是最新 schema");
process.exit(0);

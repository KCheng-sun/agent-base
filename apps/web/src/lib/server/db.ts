import { createDb } from "@agent-base/db";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL 未设置");

// 单例连接池，供 Route Handler 复用
export const db = createDb(url);

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";

// 从仓库根 .env 读取未设置的变量
const envPath = path.resolve(import.meta.dirname, "../../../.env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    const key = m[1];
    const value = m[2];
    if (key && value !== undefined && process.env[key] === undefined) process.env[key] = value;
  }
}

if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL 未设置：先 `docker compose up -d postgres` 并复制 .env.example 为 .env");
}

// 应用代码读 DATABASE_URL；测试指向独立的测试库
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// 测试用主密钥（仅测试库）
process.env.MASTER_KEY ??= "dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  "$1",
);

export async function resetDb(): Promise<void> {
  const { migrate } = await import("../../../packages/db/src/migrate");
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await pool.end();
  await migrate({ connectionString: process.env.TEST_DATABASE_URL!, migrationsDir: MIGRATIONS_DIR });
}

export function post(body: unknown, cookie: string | null = null): Request {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

export function patch(body: unknown, cookie: string | null = null): Request {
  return new Request("http://localhost/api", {
    method: "PATCH",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

export function cookieOf(res: Response, name = "agent_session"): string | null {
  const set = res.headers.get("set-cookie");
  if (!set) return null;
  const m = new RegExp(`${name}=([^;]+)`).exec(set);
  return m?.[1] ? `${name}=${m[1]}` : null;
}

export function mustCookie(res: Response): string {
  const c = cookieOf(res);
  if (!c) throw new Error(`响应中没有会话 cookie（status ${res.status}）`);
  return c;
}

export function get(pathname: string, cookie: string | null = null): Request {
  return new Request(`http://localhost${pathname}`, { headers: cookie ? { cookie } : {} });
}

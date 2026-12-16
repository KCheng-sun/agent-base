import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import dns from "node:dns/promises";

// 出站地址校验（SSRF）：vitest 下不碰真实 DNS，所有域名解析到公网 IP；本地假地址（stub 模型、示例 MCP）走放行名单。
// 本文件也被 playwright 的 global-setup 引入，所以只在 vitest 里替换
if (process.env.VITEST) {
  dns.lookup = (async () => [{ address: "93.184.216.34", family: 4 }]) as unknown as typeof dns.lookup;
  process.env.OUTBOUND_ALLOW_PRIVATE_HOSTS ??= "localhost,127.0.0.1";
}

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

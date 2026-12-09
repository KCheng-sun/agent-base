import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// 从仓库根 .env 读取未设置的变量，让集成测试在本地 compose 上运行。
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
  throw new Error(
    "TEST_DATABASE_URL 未设置：先 `docker compose up -d postgres` 并复制 .env.example 为 .env",
  );
}

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.MASTER_KEY ??= "dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=";

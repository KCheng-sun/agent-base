import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** 从仓库根 .env 读取未设置的环境变量。 */
export function loadDotEnv(): void {
  const envPath = path.resolve(import.meta.dirname, "../../../.env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    const key = m[1];
    const value = m[2];
    if (key && value !== undefined && process.env[key] === undefined) process.env[key] = value;
  }
}

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

export interface Migration {
  id: string;
  sql: string;
}

export interface MigrateOptions {
  connectionString: string;
  migrationsDir: string;
}

/** 读取目录下按文件名排序的 *.sql 迁移。 */
export async function loadMigrations(migrationsDir: string): Promise<Migration[]> {
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
  return Promise.all(
    files.map(async (f) => ({ id: f, sql: await readFile(path.join(migrationsDir, f), "utf8") })),
  );
}

// 咨询锁 key 在整个项目内唯一即可
const LOCK_KEY = 727_072_001;

/**
 * 按序应用未执行的迁移。pg_advisory_lock 让 web 与 worker 同时启动时只有一个执行者；
 * 单个迁移与其记录在同一事务里，失败即回滚并抛错，阻止启动。
 */
export async function migrate(opts: MigrateOptions): Promise<{ applied: string[] }> {
  const migrations = await loadMigrations(opts.migrationsDir);
  const client = new Client({ connectionString: opts.connectionString });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (id text primary key, applied_at timestamptz not null default now())",
    );
    const { rows } = await client.query<{ id: string }>("SELECT id FROM schema_migrations");
    const done = new Set(rows.map((r) => r.id));

    const applied: string[] = [];
    for (const m of migrations) {
      if (done.has(m.id)) continue;
      await client.query("BEGIN");
      try {
        await client.query(m.sql);
        await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [m.id]);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw new Error(`migration ${m.id} failed: ${(e as Error).message}`, { cause: e });
      }
      applied.push(m.id);
    }
    return { applied };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

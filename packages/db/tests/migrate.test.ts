import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { TEST_DATABASE_URL } from "./setup";

async function freshDb() {
  const c = new Client({ connectionString: TEST_DATABASE_URL });
  await c.connect();
  await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await c.end();
}

async function migrationIds(): Promise<string[]> {
  const c = new Client({ connectionString: TEST_DATABASE_URL });
  await c.connect();
  const { rows } = await c.query<{ id: string }>("SELECT id FROM schema_migrations ORDER BY id");
  await c.end();
  return rows.map((r) => r.id);
}

async function tableCount(table: string): Promise<string> {
  const c = new Client({ connectionString: TEST_DATABASE_URL });
  await c.connect();
  const { rows } = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`);
  await c.end();
  return rows[0]!.n;
}

async function migrationsDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
  for (const [name, sql] of Object.entries(files)) {
    await writeFile(path.join(dir, name), sql);
  }
  return dir;
}

describe("migrate", () => {
  let dirs: string[] = [];
  beforeAll(freshDb);
  beforeEach(freshDb);
  afterAll(async () => {
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  it("两个进程同时迁移，每个文件只应用一次", async () => {
    const dir = await migrationsDir({
      "0001_a.sql": "CREATE TABLE a (id int primary key);",
      "0002_b.sql": "INSERT INTO a VALUES (1);",
    });
    dirs.push(dir);

    const [r1, r2] = await Promise.all([
      migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: dir }),
      migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: dir }),
    ]);

    expect(r1.applied.length + r2.applied.length).toBe(2);
    expect(await migrationIds()).toEqual(["0001_a.sql", "0002_b.sql"]);
    expect(await tableCount("a")).toBe("1");
  });

  it("再次运行不重复应用", async () => {
    const dir = await migrationsDir({ "0001_a.sql": "CREATE TABLE a (id int primary key);" });
    dirs.push(dir);
    await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: dir });
    const again = await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: dir });
    expect(again.applied).toEqual([]);
  });

  it("坏迁移让命令失败，且不记录坏文件、不继续后续文件", async () => {
    const dir = await migrationsDir({
      "0001_good.sql": "CREATE TABLE a (id int primary key);",
      "0002_bad.sql": "CREATE TABLE a (id int primary key); -- 重复表名",
      "0003_never.sql": "CREATE TABLE never (id int);",
    });
    dirs.push(dir);

    await expect(migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: dir })).rejects.toThrow(
      /0002_bad\.sql/,
    );
    expect(await migrationIds()).toEqual(["0001_good.sql"]);
    const c = new Client({ connectionString: TEST_DATABASE_URL });
    await c.connect();
    const { rows } = await c.query(
      "SELECT to_regclass('public.never') AS never",
    );
    await c.end();
    expect(rows[0]!.never).toBeNull();
  });
});

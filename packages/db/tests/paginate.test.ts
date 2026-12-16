import { Client, Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/client";
import { migrate } from "../src/migrate";
import { normalizePaging, paginate, totalField } from "../src/paginate";
import { skills } from "../src/schema";
import { TEST_DATABASE_URL } from "./setup";

const MIGRATIONS_DIR = new URL("../migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

let pool: Pool;
let db: Db;

beforeAll(async () => {
  const c = new Client({ connectionString: TEST_DATABASE_URL });
  await c.connect();
  await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await c.end();
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
  pool = new Pool({ connectionString: TEST_DATABASE_URL });
  db = createDb(TEST_DATABASE_URL, pool);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.delete(skills);
  for (const name of ["a", "b", "c"]) {
    await db.insert(skills).values({ name, body: name });
  }
});

// 列表函数的典型写法：select 里带 totalField()，按 limit/offset 取一页
const pageAgents = (paging: { page?: number; pageSize?: number } = {}) =>
  paginate(
    paging,
    (limit, offset) =>
      db
        .select({ name: skills.name, _total: totalField() })
        .from(skills)
        .orderBy(skills.name)
        .limit(limit)
        .offset(offset),
    (r) => r.name,
  );

describe("paginate", () => {
  it("按页返回并带回总数", async () => {
    expect(await pageAgents({ page: 1, pageSize: 2 })).toEqual({ items: ["a", "b"], total: 3, page: 1, pageSize: 2 });
    expect(await pageAgents({ page: 2, pageSize: 2 })).toEqual({ items: ["c"], total: 3, page: 2, pageSize: 2 });
  });

  it("越过末页时 items 为空但总数仍正确", async () => {
    expect(await pageAgents({ page: 5, pageSize: 2 })).toEqual({ items: [], total: 3, page: 5, pageSize: 2 });
  });

  it("空表 total 为 0", async () => {
    await db.delete(skills);
    expect((await pageAgents()).total).toBe(0);
  });

  it("normalizePaging：非法回退默认，pageSize 夹在 1–100", () => {
    expect(normalizePaging()).toEqual({ page: 1, pageSize: 20 });
    expect(normalizePaging({ page: 0, pageSize: 500 })).toEqual({ page: 1, pageSize: 100 });
    expect(normalizePaging({ page: 2.5, pageSize: 0 })).toEqual({ page: 1, pageSize: 1 });
  });
});

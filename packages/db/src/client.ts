import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(connectionString: string, pool?: Pool): Db {
  return drizzle(pool ?? new Pool({ connectionString }), { schema });
}

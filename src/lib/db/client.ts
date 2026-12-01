import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

type Db = PostgresJsDatabase<typeof schema>;

/** Either the shared db or a transaction handle inside `db.transaction(...)`. */
export type DbClient = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

// Lazy so importing this module (e.g. during `next build`) never needs a DB.
const globalForDb = globalThis as unknown as { __db?: Db };

export function getDb(): Db {
  if (!globalForDb.__db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForDb.__db = drizzle(postgres(url, { max: 10 }), { schema });
  }
  return globalForDb.__db;
}

export { schema };

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import { ROOT } from "./config.js";

export type Db = pg.Pool;

export function createPool(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 5_000 });
  // An idle client can drop (database restart); log it instead of crashing the server.
  pool.on("error", (error) => console.error("Postgres pool error:", error.message));
  return pool;
}

export async function transaction<T>(db: Db, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Applies sql/*.sql files once each, in name order. Safe to run concurrently. */
export async function migrate(db: Db): Promise<string[]> {
  const directory = join(ROOT, "sql");
  const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  return transaction(db, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('property-brain:migrate'))");
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)");
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((row) => row.name));
    const applied: string[] = [];
    for (const name of files.filter((file) => !done.has(file))) {
      await client.query(await readFile(join(directory, name), "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      applied.push(name);
    }
    return applied;
  });
}

import { join, resolve } from "node:path";
import { loadConfig, ROOT } from "../config.js";
import { createPool, migrate } from "../db.js";
import { createEmbedder } from "../embeddings.js";
import { ingestDirectory } from "../ingest.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
try {
  await migrate(db);
  const directory = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, "data");
  console.log(await ingestDirectory(db, createEmbedder(config), directory));
} finally {
  await db.end();
}

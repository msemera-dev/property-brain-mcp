import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadConfig, ROOT } from "../config.js";
import { createPool } from "../db.js";
import { createEmbedder } from "../embeddings.js";
import { search } from "../search.js";

// Retrieval check: is the expected file among the top 3 results for each question?
const cases: { question: string; expected: string }[] = JSON.parse(
  await readFile(join(ROOT, "eval", "questions.json"), "utf8"),
);
const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const embedder = createEmbedder(config);
try {
  let hits = 0;
  let reciprocal = 0;
  for (const { question, expected } of cases) {
    const rank = (await search(db, embedder, question, 3)).findIndex((result) => result.path === expected) + 1;
    if (rank) {
      hits++;
      reciprocal += 1 / rank;
    }
    console.log(`${rank ? `rank ${rank}` : "MISS  "}  ${question}`);
  }
  const hitRate = hits / cases.length;
  console.log(`\n${embedder.id}: hit@3 ${hits}/${cases.length}, MRR@3 ${(reciprocal / cases.length).toFixed(2)}`);
  if (hitRate < 0.8) process.exitCode = 1;
} finally {
  await db.end();
}

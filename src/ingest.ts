import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { chunkMarkdown } from "./chunk.js";
import { transaction, type Db } from "./db.js";
import { toVector, type Embedder } from "./embeddings.js";

export interface IngestReport {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
}

/**
 * Makes the database match a folder of Markdown files. Unchanged files are not re-embedded,
 * which keeps repeat runs cheap. Point it at one folder: files missing from it are removed.
 */
export async function ingestDirectory(db: Db, embedder: Embedder, directory: string): Promise<IngestReport> {
  const files = (await readdir(directory, { recursive: true }))
    .filter((name) => name.endsWith(".md"))
    .map((name) => join(directory, name))
    .sort();
  // An empty or mistyped folder must not silently wipe the index.
  if (files.length === 0) throw new Error(`No Markdown files found in ${directory}`);

  const report: IngestReport = { added: 0, updated: 0, unchanged: 0, removed: 0 };
  const paths: string[] = [];

  for (const file of files) {
    const path = relative(directory, file).split(sep).join("/");
    paths.push(path);
    const markdown = await readFile(file, "utf8");
    const hash = createHash("sha256").update(markdown).digest("hex");
    const existing = (
      await db.query("SELECT content_hash, embedding_model FROM documents WHERE path = $1", [path])
    ).rows[0];
    if (existing?.content_hash === hash && existing.embedding_model === embedder.id) {
      report.unchanged++;
      continue;
    }

    const { title, chunks } = chunkMarkdown(markdown);
    // Embed before opening the transaction so a slow API call never holds database locks.
    const vectors = await embedder.embed(
      chunks.map((chunk) => `${title}\n${chunk.heading}\n${chunk.content}`),
      "document",
    );

    await transaction(db, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO documents (path, title, content_hash, embedding_model) VALUES ($1, $2, $3, $4)
         ON CONFLICT (path) DO UPDATE SET title = excluded.title, content_hash = excluded.content_hash,
           embedding_model = excluded.embedding_model, updated_at = now()
         RETURNING id`,
        [path, title || path, hash, embedder.id],
      );
      await client.query("DELETE FROM chunks WHERE document_id = $1", [rows[0].id]);
      for (const [position, chunk] of chunks.entries()) {
        await client.query(
          "INSERT INTO chunks (document_id, position, heading, content, embedding) VALUES ($1, $2, $3, $4, $5)",
          [rows[0].id, position, chunk.heading, chunk.content, toVector(vectors[position]!)],
        );
      }
    });
    if (existing) report.updated++;
    else report.added++;
  }

  const removed = await db.query("DELETE FROM documents WHERE NOT (path = ANY($1::text[]))", [paths]);
  report.removed = removed.rowCount ?? 0;
  return report;
}

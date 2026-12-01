import type { Db } from "./db.js";
import { toVector, type Embedder } from "./embeddings.js";

export interface SearchResult {
  path: string;
  title: string;
  heading: string;
  content: string;
  score: number;
}

/**
 * Hybrid search with reciprocal rank fusion: a chunk scores 1/(60 + rank) in each list it
 * appears in. Ranks are combined because cosine distance and text rank are on different scales.
 */
const HYBRID_SQL = `
WITH semantic AS (
  SELECT id, row_number() OVER (ORDER BY distance, id) AS rank
  FROM (
    SELECT c.id, c.embedding <=> $1::vector AS distance
    FROM chunks c JOIN documents d ON d.id = c.document_id
    WHERE d.embedding_model = $3
    ORDER BY c.embedding <=> $1::vector
    LIMIT 20
  ) nearest
),
keyword AS (
  SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.tsv, q.query) DESC, c.id) AS rank
  FROM chunks c
  JOIN documents d ON d.id = c.document_id,
  -- Match any word: requiring every word of a full question would match almost nothing.
  (SELECT replace(plainto_tsquery('english', $2)::text, '&', '|')::tsquery AS query) q
  WHERE d.embedding_model = $3 AND c.tsv @@ q.query
  ORDER BY rank
  LIMIT 20
),
fused AS (
  SELECT id, sum(1.0 / (60 + rank)) AS score
  FROM (SELECT * FROM semantic UNION ALL SELECT * FROM keyword) ranked
  GROUP BY id
)
SELECT d.path, d.title, c.heading, c.content, f.score::float8 AS score
FROM fused f
JOIN chunks c ON c.id = f.id
JOIN documents d ON d.id = c.document_id
ORDER BY f.score DESC, c.id
LIMIT $4`;

export async function search(db: Db, embedder: Embedder, query: string, limit = 5): Promise<SearchResult[]> {
  const [vector] = await embedder.embed([query], "query");
  const { rows } = await db.query<SearchResult>(HYBRID_SQL, [toVector(vector!), query, embedder.id, limit]);
  return rows;
}

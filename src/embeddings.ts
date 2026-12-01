import { createHash } from "node:crypto";
import type { Config } from "./config.js";

/** Must match vector(768) in sql/001_init.sql. */
export const DIMENSIONS = 768;

export interface Embedder {
  /** Stored with each document so vectors from different models are never compared. */
  id: string;
  embed(texts: string[], purpose: "document" | "query"): Promise<number[][]>;
}

const STOPWORDS = new Set(
  "a an and are as at be by can do does for from how i in is it of on or our the their there this to we what when where which who with you".split(" "),
);

/**
 * Offline stand-in: hashes words into a fixed-size vector. It matches shared words, not meaning.
 * It exists so tests and the demo run without keys or downloads. Use a real model for real data.
 */
export const hashEmbedder: Embedder = {
  id: "hash-v1",
  async embed(texts) {
    return texts.map((text) => {
      const vector = new Array<number>(DIMENSIONS).fill(0);
      const words = (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
        .filter((word) => !STOPWORDS.has(word))
        .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));
      for (const word of words) {
        const digest = createHash("sha256").update(word).digest();
        const index = digest.readUInt32BE(0) % DIMENSIONS;
        vector[index]! += digest[4]! & 1 ? 1 : -1;
      }
      const length = Math.hypot(...vector);
      // Cosine distance is undefined for a zero vector, so give empty input a fixed direction.
      if (length === 0) vector[0] = 1;
      return length === 0 ? vector : vector.map((value) => value / length);
    });
  },
};

/** Works with any /v1/embeddings endpoint, including a local Ollama server. */
export function openAiCompatibleEmbedder(
  options: { baseUrl: string; model: string; apiKey?: string },
  fetchFn: typeof fetch = fetch,
): Embedder {
  // nomic-embed-text is trained to expect a task prefix on every input.
  const prefix = (purpose: "document" | "query") =>
    options.model.startsWith("nomic-embed-text") ? `search_${purpose}: ` : "";
  return {
    id: `openai-compatible:${options.model}`,
    async embed(texts, purpose) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += 64) {
        const input = texts.slice(start, start + 64).map((text) => prefix(purpose) + text);
        const response = await fetchFn(`${options.baseUrl.replace(/\/$/, "")}/embeddings`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: options.model,
            input,
            // OpenAI's text-embedding-3 models can be shortened to fit the column.
            ...(options.model.startsWith("text-embedding-3") ? { dimensions: DIMENSIONS } : {}),
          }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!response.ok) throw new Error(`Embedding request failed with HTTP ${response.status}`);
        const body = (await response.json()) as { data: { index: number; embedding: number[] }[] };
        const batch = [...body.data].sort((a, b) => a.index - b.index).map((item) => item.embedding);
        if (batch.length !== input.length || batch.some((vector) => vector.length !== DIMENSIONS)) {
          throw new Error(`Expected ${input.length} embeddings of ${DIMENSIONS} dimensions from ${options.model}`);
        }
        vectors.push(...batch);
      }
      return vectors;
    },
  };
}

export function createEmbedder(config: Config): Embedder {
  return config.EMBEDDING_PROVIDER === "hash"
    ? hashEmbedder
    : openAiCompatibleEmbedder({
        baseUrl: config.EMBEDDING_BASE_URL,
        model: config.EMBEDDING_MODEL,
        apiKey: config.EMBEDDING_API_KEY,
      });
}

/** pgvector's text input format. */
export const toVector = (values: number[]) => `[${values.join(",")}]`;

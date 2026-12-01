import { fileURLToPath } from "node:url";
import { z } from "zod";

/** Project root, valid from both src/ (tsx) and dist/ (built). */
export const ROOT = fileURLToPath(new URL("..", import.meta.url));

// MCP clients start the server from any directory, so .env is resolved from the project root.
try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const schema = z.object({
  DATABASE_URL: z.string().default("postgres://postgres:postgres@localhost:5433/property_brain"),
  EMBEDDING_PROVIDER: z.enum(["hash", "openai-compatible"]).default("hash"),
  EMBEDDING_BASE_URL: z.url().default("http://localhost:11434/v1"),
  EMBEDDING_MODEL: z.string().default("nomic-embed-text"),
  EMBEDDING_API_KEY: z.string().optional(),
  OLLAMA_BASE_URL: z.url().optional(),
  OLLAMA_MODEL: z.string().default("llama3.2"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_FAST_MODEL: z.string().default("claude-haiku-5-5"),
  ANTHROPIC_STRONG_MODEL: z.string().default("claude-sonnet-5-5"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Treat `KEY=` in .env the same as an unset key.
  return schema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
}

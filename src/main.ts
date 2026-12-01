import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { createEmbedder } from "./embeddings.js";
import { createRoutes } from "./llm.js";
import { createServer } from "./server.js";

// stdout carries the MCP protocol, so all logging goes to stderr.
const config = loadConfig();
const dependencies = {
  db: createPool(config.DATABASE_URL),
  embedder: createEmbedder(config),
  routes: createRoutes(config),
};

serveStdio(() => createServer(dependencies), { onerror: (error) => console.error(error.message) });
console.error("property-brain MCP server ready");

import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { listPending, proposeAction } from "./actions.js";
import { ask } from "./answer.js";
import type { Db } from "./db.js";
import type { Embedder } from "./embeddings.js";
import type { Routes } from "./llm.js";
import { search } from "./search.js";

export interface Dependencies {
  db: Db;
  embedder: Embedder;
  routes: Routes;
}

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

export function createServer({ db, embedder, routes }: Dependencies): McpServer {
  const server = new McpServer({ name: "property-brain", version: "0.1.0" });

  server.registerTool(
    "search_knowledge",
    {
      description: "Search the company's property documents. Returns matching passages with their file paths.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(500),
        limit: z.number().int().min(1).max(10).default(5),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) => json(await search(db, embedder, query, limit)),
  );

  server.registerTool(
    "ask_knowledge",
    {
      description:
        "Answer a question from the property documents with citations. May call a paid language model.",
      inputSchema: z.object({ question: z.string().trim().min(1).max(2000) }),
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => json(await ask(db, embedder, routes, question)),
  );

  server.registerTool(
    "propose_action",
    {
      description:
        "Draft an email or SMS for human review. This does NOT send it; a person must approve it first.",
      inputSchema: z.object({
        kind: z.enum(["email", "sms"]),
        recipient: z.string().trim().min(3).max(200),
        subject: z.string().max(200).default(""),
        body: z.string().trim().min(1).max(4000),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (input) => {
      const action = await proposeAction(db, input);
      return json({ id: action.id, status: action.status, next: "Waiting for a person to run the review command." });
    },
  );

  server.registerTool(
    "list_pending_actions",
    {
      description: "List drafts that are still waiting for human review.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => json(await listPending(db)),
  );

  return server;
}

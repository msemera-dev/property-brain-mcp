import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decide, listPending, proposeAction } from "../src/actions.js";
import { ask } from "../src/answer.js";
import { loadConfig, ROOT } from "../src/config.js";
import { createPool, migrate, type Db } from "../src/db.js";
import { hashEmbedder } from "../src/embeddings.js";
import { ingestDirectory } from "../src/ingest.js";
import { search } from "../src/search.js";

// Uses a separate database that is wiped on every run.
const url = new URL(process.env.TEST_DATABASE_URL ?? loadConfig().DATABASE_URL);
if (!process.env.TEST_DATABASE_URL) url.pathname = "/property_brain_test";
const databaseName = url.pathname.slice(1);

let db: Db;
let data: string;

beforeAll(async () => {
  if (!databaseName.endsWith("_test")) throw new Error("Refusing to wipe a database whose name does not end in _test");
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: adminUrl.href });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  await admin.end();
  db = createPool(url.href);
  await Promise.all([migrate(db), migrate(db)]); // concurrent runs must not collide
  data = await mkdtemp(join(tmpdir(), "property-brain-"));
  await cp(join(ROOT, "data"), data, { recursive: true });
});

afterAll(async () => {
  await db?.end();
  if (data) await rm(data, { recursive: true, force: true });
});

describe("ingestion and search", () => {
  it("indexes once and skips unchanged files", async () => {
    expect(await ingestDirectory(db, hashEmbedder, data)).toEqual({ added: 5, updated: 0, unchanged: 0, removed: 0 });
    expect(await ingestDirectory(db, hashEmbedder, data)).toEqual({ added: 0, updated: 0, unchanged: 5, removed: 0 });
  });

  it("finds the right passage", async () => {
    const [top] = await search(db, hashEmbedder, "When is rent late at Maple Court?");
    expect(top).toMatchObject({ path: "maple-court.md", heading: "Rent and late fees" });
  });

  it("copes with queries that have no searchable words", async () => {
    await expect(search(db, hashEmbedder, "the of and")).resolves.toBeInstanceOf(Array);
    await expect(search(db, hashEmbedder, "'); DROP TABLE chunks; -- & | !")).resolves.toBeInstanceOf(Array);
    expect((await db.query("SELECT count(*)::int AS n FROM chunks")).rows[0].n).toBeGreaterThan(0);
  });

  it("applies updates and removals", async () => {
    await writeFile(join(data, "vendors.md"), "# Vendors\n\n## Roofing\n\nSummit Roofing repairs shingles.");
    await rm(join(data, "cedar-row.md"));
    expect(await ingestDirectory(db, hashEmbedder, data)).toEqual({ added: 0, updated: 1, unchanged: 3, removed: 1 });
    expect((await search(db, hashEmbedder, "shingles roofing"))[0]?.path).toBe("vendors.md");
  });

  it("re-embeds when the model changes and never mixes models", async () => {
    const other = { ...hashEmbedder, id: "other-model" };
    expect(await search(db, other, "rent")).toEqual([]);
    expect(await ingestDirectory(db, other, data)).toMatchObject({ updated: 4 });
    expect(await ingestDirectory(db, hashEmbedder, data)).toMatchObject({ updated: 4 });
  });

  it("refuses to wipe the index when the folder has no documents", async () => {
    const empty = await mkdtemp(join(tmpdir(), "empty-"));
    await expect(ingestDirectory(db, hashEmbedder, empty)).rejects.toThrow("No Markdown files");
    await rm(empty, { recursive: true });
  });

  it("returns sources when no language model is configured", async () => {
    const result = await ask(db, hashEmbedder, { fast: [], strong: [] }, "When is rent late?");
    expect(result.answer).toBeNull();
    expect(result.sources.length).toBeGreaterThan(0);
  });
});

describe("human approval", () => {
  const draft = { kind: "email" as const, recipient: "a@example.com", subject: "Hi", body: "Hello" };
  const sent = async () => (await db.query("SELECT count(*)::int AS n FROM outbox")).rows[0].n;

  it("sends nothing until approved, and only once", async () => {
    const action = await proposeAction(db, draft);
    expect(await sent()).toBe(0);
    const results = await Promise.allSettled([
      decide(db, action.id, "approve", "one"),
      decide(db, action.id, "approve", "two"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await sent()).toBe(1);
  });

  it("never sends a rejected draft", async () => {
    const action = await proposeAction(db, draft);
    await decide(db, action.id, "reject", "one");
    await expect(decide(db, action.id, "approve", "two")).rejects.toThrow("already decided");
    expect(await sent()).toBe(1);
    expect(await listPending(db)).toEqual([]);
  });
});

describe("MCP server over stdio", () => {
  const client = new Client({ name: "test", version: "1.0.0" });
  const text = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const block = result.content[0];
    return { isError: result.isError ?? false, text: block?.type === "text" ? block.text : "" };
  };

  beforeAll(async () => {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", join(ROOT, "src", "main.ts")],
        cwd: ROOT,
        // Explicit values override .env, so tests never call a real model or the dev database.
        env: {
          PATH: process.env.PATH ?? "",
          DATABASE_URL: url.href,
          EMBEDDING_PROVIDER: "hash",
          OLLAMA_BASE_URL: "",
          ANTHROPIC_API_KEY: "",
        },
      }),
    );
  });
  afterAll(() => client.close());

  it("exposes four tools and no way to approve", async () => {
    const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["ask_knowledge", "list_pending_actions", "propose_action", "search_knowledge"]);
  });

  it("searches", async () => {
    const result = await text("search_knowledge", { query: "late fee", limit: 1 });
    expect(JSON.parse(result.text)).toHaveLength(1);
  });

  it("creates a draft without sending it", async () => {
    const result = await text("propose_action", { kind: "sms", recipient: "555-0100", body: "Hello" });
    expect(JSON.parse(result.text).status).toBe("pending");
    expect(JSON.parse((await text("list_pending_actions", {})).text)).toHaveLength(1);
  });

  it("rejects invalid input", async () => {
    const result = await text("search_knowledge", { query: "", limit: 99 }).catch(() => ({ isError: true }));
    expect(result.isError).toBe(true);
  });
});

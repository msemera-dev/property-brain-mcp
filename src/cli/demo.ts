import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { ROOT } from "../config.js";

// Starts the real server as a child process and talks to it the way an AI client would.
const client = new Client({ name: "property-brain-demo", version: "0.1.0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", join(ROOT, "src", "main.ts")],
    cwd: ROOT,
    env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => !!entry[1])),
  }),
);

async function call(name: string, args: Record<string, unknown>) {
  console.log(`\n=== ${name} ${JSON.stringify(args)}`);
  const result = await client.callTool({ name, arguments: args });
  for (const block of result.content) if (block.type === "text") console.log(block.text);
  if (result.isError) process.exitCode = 1;
}

try {
  console.log("Tools:", (await client.listTools()).tools.map((tool) => tool.name).join(", "));
  await call("search_knowledge", { query: "water leak emergency response time", limit: 2 });
  await call("ask_knowledge", { question: "When is rent late at Maple Court?" });
  await call("propose_action", {
    kind: "email",
    recipient: "tenant@example.com",
    subject: "Maintenance visit",
    body: "A plumber is scheduled to visit on Thursday between 9 and 11 am.",
  });
  await call("list_pending_actions", {});
  console.log("\nNothing was sent. Run `npm run review` to approve or reject the draft.");
} finally {
  await client.close();
}

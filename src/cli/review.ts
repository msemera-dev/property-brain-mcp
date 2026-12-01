import { userInfo } from "node:os";
import { createInterface } from "node:readline/promises";
import { decide, listPending, printable } from "../actions.js";
import { loadConfig } from "../config.js";
import { createPool } from "../db.js";

if (!process.stdin.isTTY) {
  console.error("Review must be run by a person in an interactive terminal.");
  process.exit(1);
}

const db = createPool(loadConfig().DATABASE_URL);
const terminal = createInterface({ input: process.stdin, output: process.stdout });
try {
  const pending = await listPending(db);
  if (pending.length === 0) console.log("Nothing is waiting for review.");
  for (const action of pending) {
    console.log(`\n#${action.id} ${action.kind.toUpperCase()} to ${printable(action.recipient)}`);
    if (action.subject) console.log(`Subject: ${printable(action.subject)}`);
    console.log(printable(action.body));
    const reply = (await terminal.question("\nType approve, reject, or press Enter to skip: ")).trim().toLowerCase();
    if (reply !== "approve" && reply !== "reject") continue;
    const result = await decide(db, action.id, reply, userInfo().username);
    console.log(result.status === "sent" ? "Approved (delivery is simulated)." : "Rejected.");
  }
} finally {
  terminal.close();
  await db.end();
}

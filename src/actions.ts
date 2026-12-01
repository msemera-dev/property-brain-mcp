import { transaction, type Db } from "./db.js";

export interface ProposedAction {
  kind: "email" | "sms";
  recipient: string;
  subject: string;
  body: string;
}

export interface Action extends ProposedAction {
  id: string;
  status: "pending" | "sent" | "rejected";
  requested_at: Date;
}

/** The only write the AI can make: it records a request and sends nothing. */
export async function proposeAction(db: Db, action: ProposedAction): Promise<Action> {
  const { rows } = await db.query<Action>(
    "INSERT INTO pending_actions (kind, recipient, subject, body) VALUES ($1, $2, $3, $4) RETURNING *",
    [action.kind, action.recipient, action.subject, action.body],
  );
  return rows[0]!;
}

export async function listPending(db: Db): Promise<Action[]> {
  const { rows } = await db.query<Action>("SELECT * FROM pending_actions WHERE status = 'pending' ORDER BY id");
  return rows;
}

/**
 * Called by the human review command, never exposed as an MCP tool.
 * The status check inside the UPDATE stops two reviewers from deciding the same action twice.
 */
export async function decide(db: Db, id: string, decision: "approve" | "reject", reviewer: string): Promise<Action> {
  return transaction(db, async (client) => {
    const { rows } = await client.query<Action>(
      `UPDATE pending_actions SET status = $2, decided_at = now(), decided_by = $3
       WHERE id = $1 AND status = 'pending' RETURNING *`,
      [id, decision === "approve" ? "sent" : "rejected", reviewer],
    );
    const action = rows[0];
    if (!action) throw new Error(`Action ${id} does not exist or was already decided`);
    // Simulated delivery. See README "Limitations" for what a real provider needs.
    if (decision === "approve") await client.query("INSERT INTO outbox (action_id) VALUES ($1)", [id]);
    return action;
  });
}

/** Removes terminal control and text-direction characters so a message cannot disguise itself. */
export function printable(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "\ufffd");
}

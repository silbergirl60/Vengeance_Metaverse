import type { Grudge, GrudgeState } from "../../shared/types";

export type Role = "author" | "recipient" | "stranger";
export type GrudgeAction = "open" | "accept" | "decline" | "resolve" | "burn" | "delete";

export function roleOf(
  g: Pick<Grudge, "author_id" | "recipient_id">,
  userId: string | null,
): Role | "anon" {
  if (userId === null) return "anon";
  if (userId === g.author_id) return "author";
  if (g.recipient_id === null || g.recipient_id === userId) return "recipient";
  return "stranger";
}

interface Rule {
  role: Role;
  // from-state -> to-state; "same" means state stays as is.
  from: Partial<Record<GrudgeState, GrudgeState | "same">>;
  bindRecipient: boolean;
}

const ALL: GrudgeState[] = ["written", "delivered", "promised", "declined", "resolved", "burned"];
const except = (x: GrudgeState): Partial<Record<GrudgeState, "same">> =>
  Object.fromEntries(ALL.filter((s) => s !== x).map((s) => [s, "same" as const]));

const RULES: Record<GrudgeAction, Rule> = {
  // written -> delivered; any other state: no-op success.
  open: { role: "recipient", from: { written: "delivered", delivered: "same", promised: "same", declined: "same", resolved: "same", burned: "same" }, bindRecipient: false },
  accept: { role: "recipient", from: { written: "promised", delivered: "promised" }, bindRecipient: true },
  decline: { role: "recipient", from: { written: "declined", delivered: "declined" }, bindRecipient: true },
  resolve: { role: "author", from: { promised: "resolved" }, bindRecipient: false },
  burn: { role: "author", from: { resolved: "burned" }, bindRecipient: false },
  // delete: `next` equals current state; the caller deletes the row.
  delete: { role: "author", from: except("burned"), bindRecipient: false },
};

export type TransitionResult =
  | { ok: true; next: GrudgeState; bindRecipient: boolean }
  | { ok: false; status: 403 | 409 };

export function transition(g: Grudge, action: GrudgeAction, role: Role): TransitionResult {
  const rule = RULES[action];
  if (role !== rule.role) return { ok: false, status: 403 };
  const to = rule.from[g.state];
  if (to === undefined) return { ok: false, status: 409 };
  return { ok: true, next: to === "same" ? g.state : to, bindRecipient: rule.bindRecipient };
}

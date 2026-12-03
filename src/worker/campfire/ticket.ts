import type { HanbokColor, Species } from "../../shared/types";

/** `exp` is in epoch SECONDS. Tickets live 60s. */
export interface TicketPayload {
  uid: string;
  nick: string;
  species: Species;
  color: HanbokColor;
  room: string;
  exp: number;
}

export const TICKET_TTL_S = 60;

const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string): Uint8Array => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
};

const hmacKey = (secret: string, usage: "sign" | "verify") =>
  crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);

export async function signTicket(secret: string, payload: TicketPayload): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), enc.encode(body));
  return `${body}.${b64u(sig)}`;
}

/** `now` is epoch milliseconds (injectable for tests). */
export async function verifyTicket(secret: string, token: string, now = Date.now()): Promise<TicketPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    // subtle.verify compares in constant time
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), unb64u(sig), enc.encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(unb64u(body))) as TicketPayload;
    if (typeof p.exp !== "number" || p.exp * 1000 <= now) return null;
    return p;
  } catch {
    return null;
  }
}

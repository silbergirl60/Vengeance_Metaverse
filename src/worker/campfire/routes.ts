import { Hono } from "hono";
import { getGrudge, HttpError } from "../grudges/repo";
import { requireUser, type AppEnv } from "../identity/middleware";
import { isBlocked } from "../moderation/limits";
import type { Lobby } from "./lobby";
import { signTicket, TICKET_TTL_S } from "./ticket";

export const campfire = new Hono<AppEnv>();

campfire.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.reason, reason: err.reason }, err.status);
  throw err;
});

const MAX_PUBLIC_ROOM = 10000;

campfire.post("/api/campfire/join", requireUser, async (c) => {
  const user = c.get("user");
  const body = (await c.req.json().catch(() => null)) as { room?: unknown } | null;
  const asked = body?.room;
  let room: string;
  if (asked === undefined || asked === null) {
    const lobby = c.env.LOBBY.get(c.env.LOBBY.idFromName("lobby")) as unknown as DurableObjectStub<Lobby>;
    room = await lobby.assign();
  } else if (typeof asked !== "string") {
    throw new HttpError(400, "invalid_room");
  } else if (/^p-(0|[1-9]\d{0,4})$/.test(asked) && Number(asked.slice(2)) <= MAX_PUBLIC_ROOM) {
    room = asked;
  } else if (asked.startsWith("g-") && asked.length > 2) {
    const g = await getGrudge(c.env.DB, asked.slice(2));
    if (!g || g.hidden === 1 || (await isBlocked(c.env.DB, user.id, g.author_id))) throw new HttpError(404, "not_found");
    const party = g.author_id === user.id || g.recipient_id === user.id;
    if (!party || (g.state !== "resolved" && g.state !== "burned")) throw new HttpError(403, "forbidden");
    room = asked;
  } else {
    throw new HttpError(400, "invalid_room");
  }
  const ticket = await signTicket(c.env.TICKET_SECRET, {
    uid: user.id,
    nick: user.nickname,
    species: user.species,
    color: user.color,
    room,
    exp: Math.floor(Date.now() / 1000) + TICKET_TTL_S,
  });
  return c.json({ room, ticket, wsUrl: `/ws/campfire/${room}?t=${encodeURIComponent(ticket)}` });
});

import { Hono } from "hono";
import { getGrudge, HttpError } from "../grudges/repo";
import { requireUser, type AppEnv } from "../identity/middleware";
import { isBlocked } from "../moderation/limits";
import type { Lobby } from "./lobby";
import { signTicket, TICKET_TTL_S, verifyTicket } from "./ticket";
import { isPublicRoom, isRoomName } from "../../shared/protocol";

export const campfire = new Hono<AppEnv>();

campfire.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.reason, reason: err.reason }, err.status);
  throw err;
});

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
  } else if (isPublicRoom(asked)) {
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

/**
 * WebSocket entry: format-check the room name and verify the ticket (so unauthenticated requests never
 * instantiate a DO), then hand the upgrade to that room's DO (which re-verifies before any storage write).
 */
campfire.get("/ws/campfire/:room", async (c) => {
  const room = c.req.param("room");
  if (!isRoomName(room)) return new Response("not found", { status: 404 });
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") return new Response("upgrade required", { status: 426 });
  const t = await verifyTicket(c.env.TICKET_SECRET, c.req.query("t") ?? "");
  if (!t || t.room !== room) return new Response("unauthorized", { status: 401 });
  return await c.env.ROOM.get(c.env.ROOM.idFromName(room)).fetch(c.req.raw);
});

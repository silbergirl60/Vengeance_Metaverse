import type { Emote, HanbokColor, Species } from "./types";

/** Campfire map size in world pixels; coordinates are clamped to [0, MAP_W] × [0, MAP_H]. */
export const MAP_W = 640;
export const MAP_H = 360;

export const EMOTES: readonly Emote[] = ["fire", "angry", "pray", "laugh", "cry"];
export const MAX_FIRE = 10;
/** Fire level decays by 1 every FIRE_DECAY_MS. */
export const FIRE_DECAY_MS = 60_000;

export const MAX_PUBLIC_ROOM = 10000;
const PUBLIC_ROOM_RE = /^p-(0|[1-9]\d{0,4})$/;
export const isPublicRoom = (room: string): boolean => PUBLIC_ROOM_RE.test(room) && Number(room.slice(2)) <= MAX_PUBLIC_ROOM;
/** Format check only (public room or `g-{grudgeId}`); access to g-rooms is decided at ticket issue. */
export const isRoomName = (room: string): boolean => isPublicRoom(room) || /^g-[0-9A-Za-z]{1,64}$/.test(room);

export interface Peer {
  id: string;
  nick: string;
  species: Species;
  color: HanbokColor;
  x: number;
  y: number;
}

export interface BurnNotice {
  text: string;
  cond: string;
  nick: string;
}

export type ClientMsg = { t: "mv"; x: number; y: number } | { t: "emo"; e: Emote };

export type ServerMsg =
  /** `peers` includes the receiving player's own Peer (id === you). */
  | { t: "init"; you: string; peers: Peer[]; fire: number }
  | { t: "join"; p: Peer }
  | { t: "leave"; id: string }
  | { t: "st"; ps: [string, number, number][] }
  | { t: "emo"; id: string; e: Emote }
  | { t: "burned"; fire: number; text: string | null; cond: string | null; nick: string | null }
  | { t: "full" };

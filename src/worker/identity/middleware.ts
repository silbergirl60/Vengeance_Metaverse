import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { PublicUser } from "../../shared/types";
import type { Env } from "../env";
import { hashKey } from "./keys";

export type AppEnv = { Bindings: Env; Variables: { user: PublicUser } };

export async function userFromKey(db: D1Database, key: string): Promise<PublicUser | null> {
  if (!key) return null;
  return db
    .prepare(
      "SELECT u.id, u.nickname, u.species, u.color FROM device_keys d JOIN users u ON u.id = d.user_id WHERE d.key_hash = ?",
    )
    .bind(await hashKey(key))
    .first<PublicUser>();
}

async function fromHeader(c: Context<AppEnv>): Promise<PublicUser | null> {
  const m = /^Device (\S+)$/.exec(c.req.header("Authorization") ?? "");
  return m ? userFromKey(c.env.DB, m[1]) : null;
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await fromHeader(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  c.set("user", user);
  await next();
};

export const optionalUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await fromHeader(c);
  if (user) c.set("user", user);
  await next();
};

/** For SSR GET pages ONLY. JSON APIs must never trust the cookie (CSRF). */
export async function userFromCookie(c: Context<{ Bindings: Env }>): Promise<PublicUser | null> {
  return userFromKey(c.env.DB, getCookie(c, "sk") ?? "");
}

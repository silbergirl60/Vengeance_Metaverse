import { SELF } from "cloudflare:test";

let ipn = 0;
export const call = (method: string, path: string, key?: string, body?: unknown) =>
  SELF.fetch("https://example.com" + path, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(key ? { Authorization: `Device ${key}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

export async function user(nickname: string, color = "dahong") {
  const res = await SELF.fetch("https://example.com/api/users", {
    method: "POST",
    headers: { "content-type": "application/json", "CF-Connecting-IP": `9.9.${Math.floor(ipn / 200)}.${ipn++ % 200}` },
    body: JSON.stringify({ nickname, species: "bird", color }),
  });
  const b = (await res.json()) as any;
  return { id: b.user.id as string, key: b.deviceKey as string };
}

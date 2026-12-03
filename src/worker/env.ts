export interface Env {
  DB: D1Database;
  ROOM: DurableObjectNamespace;
  LOBBY: DurableObjectNamespace;
  COUNTER: DurableObjectNamespace;
  ASSETS: Fetcher;
  TICKET_SECRET: string;
  ADMIN_TOKEN: string;
}

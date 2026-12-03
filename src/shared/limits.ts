export const MAX_GRUDGE_LEN = 60;
export const MAX_COND_LEN = 30;
export const MAX_THANKS_LEN = 60;
export const MAX_NICK_LEN = 12;
export const DAILY_WRITE_LIMIT = 20;
export const OPEN_PER_RECIPIENT = 5;
/** New users per day per IPv4 address (carrier NAT shares one IPv4 among many phones). */
export const DAILY_NEW_USERS_PER_IPV4 = 30;
/** New users per day per IPv6 /64 prefix (one subscriber usually owns a whole /64). */
export const DAILY_NEW_USERS_PER_IPV6_64 = 10;
export const REPORT_HIDE_THRESHOLD = 3;
/** Reports one user may file per KST day. */
export const DAILY_REPORT_LIMIT = 20;
export const ROOM_CAPACITY = 40;
export const TICK_MS = 100;
export const PURGE_DAYS = 30;
export const COUNTER_SHARDS = 8;
export const COUNTER_CACHE_S = 5;

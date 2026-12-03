/** Device-key store. Same localStorage key as the SSR link pages' inline client. */
export const KEY_NAME = "sasohan.key";

export interface IdentityStore {
  get(): string | null;
  set(k: string): void;
  /** false when the key lives only in memory (storage blocked/unavailable). */
  readonly persisted: boolean;
}

/** Some in-app browsers throw merely on touching `window.localStorage`. */
export function defaultStorage(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createIdentityStore(storage: Storage | null): IdentityStore {
  let mem: string | null = null;
  let persisted = storage !== null;
  return {
    get() {
      if (storage) {
        try {
          const v = storage.getItem(KEY_NAME);
          if (v) return v;
        } catch {
          persisted = false;
        }
      }
      return mem;
    },
    set(k) {
      mem = k;
      if (!storage) return;
      try {
        storage.setItem(KEY_NAME, k);
      } catch {
        persisted = false;
      }
    },
    get persisted() {
      return persisted;
    },
  };
}

export const identity = createIdentityStore(defaultStorage());

/**
 * Boot step: with no stored key, adopt the one behind the `sk` cookie (a link page may have created
 * or recovered the account). Failures (404 = no cookie, network) just leave the store empty.
 */
export async function restoreFromCookie(store: IdentityStore, fetchKey: () => Promise<{ deviceKey: string }>): Promise<void> {
  if (store.get() !== null) return;
  try {
    const { deviceKey } = await fetchKey();
    if (deviceKey && store.get() === null) store.set(deviceKey);
  } catch {
    /* no cookie / offline: onboarding handles it */
  }
}

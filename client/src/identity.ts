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

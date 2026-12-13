import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Node 25+ ships its own localStorage/sessionStorage globals, which are unusable without
// --localstorage-file and shadow jsdom's. CI images that move to a new Node (Codemagic)
// then fail every test that touches storage. Install an in-memory Storage when needed.
class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length() { return this.store.size; }
  clear() { this.store.clear(); }
  getItem(key: string) { return this.store.has(key) ? this.store.get(key)! : null; }
  key(index: number) { return Array.from(this.store.keys())[index] ?? null; }
  removeItem(key: string) { this.store.delete(key); }
  setItem(key: string, value: string) { this.store.set(key, String(value)); }
}

function isUsableStorage(storage: unknown): storage is Storage {
  try {
    return typeof (storage as Storage | undefined)?.clear === 'function'
      && typeof (storage as Storage).getItem === 'function';
  } catch {
    return false;
  }
}

for (const name of ['localStorage', 'sessionStorage'] as const) {
  const current = typeof window === 'undefined' ? undefined : (() => { try { return window[name]; } catch { return undefined; } })();
  if (typeof window !== 'undefined' && !isUsableStorage(current)) {
    const storage = new MemoryStorage();
    Object.defineProperty(window, name, { configurable: true, value: storage });
    Object.defineProperty(globalThis, name, { configurable: true, value: storage });
  }
}

afterEach(() => {
  cleanup();
});

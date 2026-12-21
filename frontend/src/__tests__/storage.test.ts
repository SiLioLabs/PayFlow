import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  STORAGE_KEYS,
  STORAGE_PREFIX,
  STORAGE_VERSION,
  getItem,
  setItem,
  removeItem,
  clearNamespace,
  isStorageAvailable,
} from '../services/storage';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'clear' | 'key' | 'length'>;

function createMemoryStorage(): StorageLike & { _data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    _data: data,
    get length() {
      return data.size;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    getItem(key: string) {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
    clear() {
      data.clear();
    },
  };
}

function createThrowingStorage(): StorageLike {
  const fail = () => {
    throw new DOMException('Storage is disabled', 'SecurityError');
  };
  return {
    get length() {
      return fail();
    },
    key: fail,
    getItem: fail,
    setItem: fail,
    removeItem: fail,
    clear: fail,
  };
}

function createQuotaStorage(): StorageLike {
  const base = createMemoryStorage();
  return {
    ...base,
    get length() {
      return base.length;
    },
    key: base.key,
    getItem: base.getItem,
    removeItem: base.removeItem,
    clear: base.clear,
    setItem(key: string, value: string) {
      if (value.length > 10) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      base.setItem(key, value);
    },
  };
}

const originalLocalStorage = globalThis.localStorage;

function installStorage(storage: StorageLike | undefined) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: storage,
  });
}

describe('storage helper', () => {
  beforeEach(() => {
    installStorage(createMemoryStorage());
  });

  afterEach(() => {
    installStorage(originalLocalStorage);
    vi.restoreAllMocks();
  });

  describe('registry key namespacing', () => {
    it('prefixes every registry key with the storage namespace', () => {
      const keys = Object.values(STORAGE_KEYS);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        expect(key.startsWith(`${STORAGE_PREFIX}:`)).toBe(true);
      }
    });

    it('has unique registry keys', () => {
      const keys = Object.values(STORAGE_KEYS);
      expect(new Set(keys).size).toBe(keys.length);
    });

    it('writes values under the namespaced key', () => {
      const key = STORAGE_KEYS.TX_QUEUE;
      setItem(key, { pending: 1 });

      const raw = globalThis.localStorage.getItem(key);
      expect(raw).not.toBeNull();
      expect(raw).toContain(`"v":${STORAGE_VERSION}`);
      expect(raw).toContain('"pending":1');
    });

    it('does not touch keys outside the namespace when clearing', () => {
      globalThis.localStorage.setItem('unrelated-key', 'keep-me');
      setItem(STORAGE_KEYS.TX_QUEUE, { pending: 1 });

      clearNamespace();

      expect(globalThis.localStorage.getItem('unrelated-key')).toBe('keep-me');
      expect(globalThis.localStorage.getItem(STORAGE_KEYS.TX_QUEUE)).toBeNull();
    });
  });

  describe('corrupt JSON fallback', () => {
    it('returns the fallback when stored JSON is corrupt', () => {
      globalThis.localStorage.setItem(STORAGE_KEYS.TX_QUEUE, '{not valid json');
      const fallback = { pending: [] as string[] };

      expect(getItem(STORAGE_KEYS.TX_QUEUE, fallback)).toEqual(fallback);
    });

    it('returns the fallback when stored value is not a valid envelope', () => {
      globalThis.localStorage.setItem(STORAGE_KEYS.TX_QUEUE, JSON.stringify('just-a-string'));

      expect(getItem(STORAGE_KEYS.TX_QUEUE, null)).toBeNull();
    });

    it('returns the fallback when the key is missing', () => {
      expect(getItem(STORAGE_KEYS.TX_QUEUE, 'default')).toBe('default');
    });

    it('removes corrupt entries so subsequent reads stay clean', () => {
      globalThis.localStorage.setItem(STORAGE_KEYS.TX_QUEUE, '<<<corrupt>>>');

      getItem(STORAGE_KEYS.TX_QUEUE, null);

      expect(globalThis.localStorage.getItem(STORAGE_KEYS.TX_QUEUE)).toBeNull();
    });
  });

  describe('quota-exceeded setItem handling', () => {
    it('does not throw when setItem raises QuotaExceededError', () => {
      installStorage(createQuotaStorage());

      expect(() => setItem(STORAGE_KEYS.TX_QUEUE, { payload: 'x'.repeat(100) })).not.toThrow();
    });

    it('returns false when the write fails due to quota', () => {
      installStorage(createQuotaStorage());

      const result = setItem(STORAGE_KEYS.TX_QUEUE, { payload: 'x'.repeat(100) });

      expect(result).toBe(false);
    });

    it('returns true and persists when the write succeeds', () => {
      installStorage(createQuotaStorage());

      const result = setItem(STORAGE_KEYS.TX_QUEUE, { ok: 1 });

      expect(result).toBe(true);
      expect(getItem(STORAGE_KEYS.TX_QUEUE, null)).toEqual({ ok: 1 });
    });

    it('keeps the previous value when a quota-exceeded write fails', () => {
      installStorage(createQuotaStorage());
      setItem(STORAGE_KEYS.TX_QUEUE, { ok: 1 });

      setItem(STORAGE_KEYS.TX_QUEUE, { payload: 'x'.repeat(100) });

      expect(getItem(STORAGE_KEYS.TX_QUEUE, null)).toEqual({ ok: 1 });
    });
  });

  describe('unavailable / throwing localStorage (private mode)', () => {
    it('reports storage as unavailable when access throws', () => {
      installStorage(createThrowingStorage());

      expect(isStorageAvailable()).toBe(false);
    });

    it('reports storage as unavailable when localStorage is undefined', () => {
      installStorage(undefined);

      expect(isStorageAvailable()).toBe(false);
    });

    it('getItem returns the fallback when storage throws', () => {
      installStorage(createThrowingStorage());

      expect(getItem(STORAGE_KEYS.TX_QUEUE, 'fallback')).toBe('fallback');
    });

    it('setItem returns false instead of throwing when storage throws', () => {
      installStorage(createThrowingStorage());

      expect(setItem(STORAGE_KEYS.TX_QUEUE, { a: 1 })).toBe(false);
    });

    it('removeItem and clearNamespace do not throw when storage throws', () => {
      installStorage(createThrowingStorage());

      expect(() => removeItem(STORAGE_KEYS.TX_QUEUE)).not.toThrow();
      expect(() => clearNamespace()).not.toThrow();
    });

    it('handles localStorage being undefined without throwing', () => {
      installStorage(undefined);

      expect(getItem(STORAGE_KEYS.TX_QUEUE, 'fallback')).toBe('fallback');
      expect(setItem(STORAGE_KEYS.TX_QUEUE, { a: 1 })).toBe(false);
      expect(() => removeItem(STORAGE_KEYS.TX_QUEUE)).not.toThrow();
      expect(() => clearNamespace()).not.toThrow();
    });
  });

  describe('versioned envelope migration', () => {
    it('wraps written values in a versioned envelope', () => {
      setItem(STORAGE_KEYS.TX_QUEUE, { pending: 2 });

      const raw = globalThis.localStorage.getItem(STORAGE_KEYS.TX_QUEUE);
      const parsed = JSON.parse(raw as string);

      expect(parsed).toEqual({ v: STORAGE_VERSION, data: { pending: 2 } });
    });

    it('reads values stored in the current envelope version', () => {
      globalThis.localStorage.setItem(
        STORAGE_KEYS.TX_QUEUE,
        JSON.stringify({ v: STORAGE_VERSION, data: { pending: 3 } }),
      );

      expect(getItem(STORAGE_KEYS.TX_QUEUE, null)).toEqual({ pending: 3 });
    });

    it('migrates legacy unversioned values to the current envelope', () => {
      globalThis.localStorage.setItem(
        STORAGE_KEYS.TX_QUEUE,
        JSON.stringify({ pending: 4 }),
      );

      const value = getItem(STORAGE_KEYS.TX_QUEUE, null);

      expect(value).toEqual({ pending: 4 });
      const raw = globalThis.localStorage.getItem(STORAGE_KEYS.TX_QUEUE);
      expect(JSON.parse(raw as string)).toEqual({
        v: STORAGE_VERSION,
        data: { pending: 4 },
      });
    });

    it('migrates values from an older envelope version', () => {
      globalThis.localStorage.setItem(
        STORAGE_KEYS.TX_QUEUE,
        JSON.stringify({ v: STORAGE_VERSION - 1, data: { pending: 5 } }),
      );

      const value = getItem(STORAGE_KEYS.TX_QUEUE, null);

      expect(value).toEqual({ pending: 5 });
      const raw = globalThis.localStorage.getItem(STORAGE_KEYS.TX_QUEUE);
      expect(JSON.parse(raw as string)).toEqual({
        v: STORAGE_VERSION,
        data: { pending: 5 },
      });
    });

    it('falls back when the envelope version is newer than supported', () => {
      globalThis.localStorage.setItem(
        STORAGE_KEYS.TX_QUEUE,
        JSON.stringify({ v: STORAGE_VERSION + 1, data: { pending: 6 } }),
      );

      expect(getItem(STORAGE_KEYS.TX_QUEUE, 'fallback')).toBe('fallback');
    });
  });
});
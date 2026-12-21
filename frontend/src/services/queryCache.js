// Lightweight in-memory query cache with TTL (90s default) and in-flight request deduplication.
// Used strictly across Admin & Department portals (Student end remains untouched).

export const DEFAULT_CACHE_TTL_MS = 90 * 1000;

const cacheStore = new Map();
const inFlightStore = new Map();
let cacheEpoch = 0;

/**
 * Retrieve cached data if it exists and has not exceeded ttlMs.
 * @param {string} key
 * @param {number} ttlMs
 */
export function getCachedData(key, ttlMs = DEFAULT_CACHE_TTL_MS) {
  const entry = cacheStore.get(key);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt >= ttlMs) {
    cacheStore.delete(key);
    return null;
  }
  return entry.data;
}

/**
 * Store a value in cache immediately.
 * @param {string} key
 * @param {*} data
 */
export function setCachedData(key, data) {
  cacheStore.set(key, {
    data,
    updatedAt: Date.now()
  });
}

/**
 * Fetch data through cache with automatic in-flight promise deduplication.
 * @param {string} key
 * @param {() => Promise<*>} fetcher
 * @param {{ ttlMs?: number, force?: boolean }} options
 */
export async function fetchWithCache(key, fetcher, { ttlMs = DEFAULT_CACHE_TTL_MS, force = false } = {}) {
  if (!force) {
    const cached = getCachedData(key, ttlMs);
    if (cached !== null) {
      return cached;
    }
  }

  if (!force && inFlightStore.has(key)) {
    return inFlightStore.get(key);
  }

  const requestEpoch = cacheEpoch;
  const promise = Promise.resolve()
    .then(() => fetcher())
    .then((result) => {
      // Avoid writing stale result back if cache was wiped or this key was invalidated mid-flight
      if (cacheEpoch === requestEpoch) {
        setCachedData(key, result);
      }
      return result;
    })
    .finally(() => {
      if (inFlightStore.get(key) === promise) {
        inFlightStore.delete(key);
      }
    });

  inFlightStore.set(key, promise);
  return promise;
}

/**
 * Invalidate a single key or all keys sharing a prefix.
 * @param {string} prefixOrKey
 */
export function invalidateCache(prefixOrKey) {
  if (!prefixOrKey) return;
  cacheEpoch += 1;

  for (const k of cacheStore.keys()) {
    if (k === prefixOrKey || k.startsWith(prefixOrKey)) {
      cacheStore.delete(k);
    }
  }
  for (const k of inFlightStore.keys()) {
    if (k === prefixOrKey || k.startsWith(prefixOrKey)) {
      inFlightStore.delete(k);
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('queryCache:invalidated', { detail: { prefix: prefixOrKey } }));
  }
}

/**
 * Clear all cached entries (used on logout / account switch).
 */
export function clearAllCache() {
  cacheEpoch += 1;
  cacheStore.clear();
  inFlightStore.clear();
}

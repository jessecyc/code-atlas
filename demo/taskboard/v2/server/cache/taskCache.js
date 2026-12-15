/**
 * A small in-memory cache with a time-to-live (TTL) per entry.
 *
 * It lives inside this Node.js process only: entries are lost on restart and
 * are NOT shared between several server processes. There is no Redis or other
 * external cache; that would be needed before running more than one instance.
 */
import { config } from '../config.js';

export class TtlCache {
  /**
   * @param {object} options
   * @param {number} options.ttlMs  lifetime of each entry in milliseconds
   * @param {() => number} [options.now]  clock, injectable so tests can control time
   */
  constructor({ ttlMs, now = Date.now }) {
    if (!(ttlMs > 0)) {
      throw new RangeError('ttlMs must be a positive number');
    }
    this.ttlMs = ttlMs;
    this.now = now;
    this.entries = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  /** Returns the cached value, or undefined when it is missing or expired. */
  get(key) {
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    return entry.value;
  }

  set(key, value) {
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  /** Removes one entry; called after writes so readers never see stale data from this process. */
  invalidate(key) {
    this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
  }

  stats() {
    return { size: this.entries.size, hits: this.hits, misses: this.misses, ttlMs: this.ttlMs };
  }
}

/** The process-wide cache used by the task service. */
export const taskCache = new TtlCache({ ttlMs: config.cacheTtlMs });

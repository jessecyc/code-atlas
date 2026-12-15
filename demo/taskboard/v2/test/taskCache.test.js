/**
 * Unit tests for the TTL cache, using a fake clock instead of real time.
 * Run with: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TtlCache } from '../server/cache/taskCache.js';

function fakeClock(start = 1_000) {
  let now = start;
  return { now: () => now, advance: (ms) => { now += ms; } };
}

test('returns a stored value until its TTL has passed', () => {
  const clock = fakeClock();
  const cache = new TtlCache({ ttlMs: 100, now: clock.now });

  cache.set('k', 'value');
  clock.advance(99);
  assert.equal(cache.get('k'), 'value');
  clock.advance(1);
  assert.equal(cache.get('k'), undefined);
});

test('invalidate removes an entry immediately', () => {
  const cache = new TtlCache({ ttlMs: 1_000 });
  cache.set('k', 1);
  cache.invalidate('k');
  assert.equal(cache.get('k'), undefined);
});

test('counts hits and misses', () => {
  const cache = new TtlCache({ ttlMs: 1_000 });
  cache.get('k');
  cache.set('k', 1);
  cache.get('k');
  cache.get('k');
  assert.deepEqual(cache.stats(), { size: 1, hits: 2, misses: 1, ttlMs: 1_000 });
});

test('rejects a non-positive TTL', () => {
  assert.throws(() => new TtlCache({ ttlMs: 0 }), RangeError);
});

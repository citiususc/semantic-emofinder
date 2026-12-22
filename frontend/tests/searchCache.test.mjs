import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchCache } from '../src/searchCache.mjs';

function data(page, count = 200, hasMore = true) {
  const bindings = Array.from({ length: count }, (_, i) =>
    ['a', 'b'].map(base => ({ word: { value: String((page - 1) * 200 + i) }, base: { value: base } }))).flat();
  return { columns: [], results: { bindings }, meta: { wordCount: count, hasMore } };
}

test('page slices keep observations together and reuse preloads for navigation and export', async () => {
  const calls = [];
  const cache = createSearchCache(async index => {
    calls.push(index);
    return index === 1 ? data(1) : data(2, 27, false);
  });
  const first = await cache.page(1, 50);
  assert.deepEqual(calls, [1, 2]);
  assert.equal(first.meta.rowCount, 100);
  assert.equal(first.results.bindings.at(-1).word.value, '49');
  assert.equal((await cache.page(4, 50)).meta.hasMore, true);
  assert.equal((await cache.page(5, 50)).meta.wordCount, 27);
  assert.equal((await cache.page(5, 50)).meta.hasMore, false);
  assert.equal((await cache.page(10, 25)).meta.wordCount, 2);
  assert.equal((await cache.page(1, 200)).meta.wordCount, 200);
  assert.equal((await cache.batch(2)).results.bindings.length, 54);
  assert.deepEqual(calls, [1, 2]);
});

test('failed preload can be retried without losing previous pages', async () => {
  let attempts = 0;
  const cache = createSearchCache(async index => {
    if (index === 1) return data(1);
    if (++attempts < 3) throw new Error('offline');
    return data(2, 1, false);
  });
  await cache.page(1, 200);
  await new Promise(resolve => setImmediate(resolve));
  await cache.page(2, 50);
  assert.equal(attempts, 1);
  await assert.rejects(cache.page(2, 200), /offline/);
  assert.equal((await cache.page(1, 200)).meta.wordCount, 200);
  assert.equal((await cache.page(2, 200)).meta.wordCount, 1);
});

test('concurrent consumers share one request and disposal cancels stale results', async () => {
  let finish;
  const cache = createSearchCache(() => new Promise(resolve => { finish = resolve; }));
  const request = cache.batch(1);
  assert.equal(request, cache.batch(1));
  cache.dispose();
  finish(data(1));
  await assert.rejects(request, {name: 'AbortError'});
});

test('empty result and exact page boundaries do not trigger another request', async () => {
  for (const n of [0, 25, 50, 100, 200]) {
    const cache = createSearchCache(async index => data(index, n, false));
    assert.equal((await cache.page(1, n || 25)).meta.hasMore, false);
  }
});

test('cancelled navigation never preloads another batch or invalidates shared data', async () => {
  const calls = [];
  const cache = createSearchCache(async index => { calls.push(index); return data(index); });
  const controller = new AbortController();
  const navigation = cache.page(1, 50, controller.signal);
  controller.abort();
  await assert.rejects(navigation, { name: 'AbortError' });
  assert.equal((await cache.batch(1)).meta.wordCount, 200);
  assert.deepEqual(calls, [1]);
});

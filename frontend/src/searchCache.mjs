// The API paginates words. One word can span several adjacent dataset rows.
export const batchSize = 200;

export function createSearchCache(load) {
  const batches = new Map();
  const preloaded = new Set();
  const controller = new AbortController();
  const { signal } = controller;

  function batch(index) {
    signal.throwIfAborted();
    if (!batches.has(index)) {
      const request = load(index, batchSize, signal).then(data => {
        signal.throwIfAborted();
        const words = new Set(data.results.bindings.map(row => row.word.value));
        if (words.size !== data.meta.wordCount || (data.meta.hasMore && words.size !== batchSize)) {
          throw new Error('server.graphResponse');
        }
        return data;
      }).catch(error => {
        batches.delete(index);
        throw error;
      });
      batches.set(index, request);
    }
    return batches.get(index);
  }

  async function page(number, size, navigation) {
    if (batchSize % size) throw new RangeError('Page size must divide the batch size');
    const start = (number - 1) * size;
    const index = Math.floor(start / batchSize) + 1;
    const offset = start % batchSize;
    const data = await batch(index);
    navigation?.throwIfAborted();
    signal.throwIfAborted();
    const words = [...new Set(data.results.bindings.map(row => row.word.value))];
    const visible = new Set(words.slice(offset, offset + size));
    const bindings = data.results.bindings.filter(row => visible.has(row.word.value));
    const hasMore = offset + size < words.length || data.meta.hasMore;
    // Keep at most one speculative batch ahead. A failed preload is retried on demand.
    if (data.meta.hasMore && !preloaded.has(index + 1)) {
      preloaded.add(index + 1);
      void batch(index + 1).catch(() => {});
    }
    return { ...data, results: { bindings }, meta: {
      page: number, pageSize: size, wordCount: visible.size, rowCount: bindings.length, hasMore,
    } };
  }

  return { page, batch, dispose: () => { controller.abort(); batches.clear(); } };
}

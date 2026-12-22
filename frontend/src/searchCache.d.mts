import type { SearchResult } from './api';

export const batchSize: number;
export function createSearchCache(
  load: (page: number, size: number, signal: AbortSignal) => Promise<SearchResult>
): {
  page: (page: number, size: number, navigation?: AbortSignal) => Promise<SearchResult>;
  batch: (index: number) => Promise<SearchResult>;
  dispose: () => void;
};

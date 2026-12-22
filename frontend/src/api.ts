export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const apiUrl = (path: string) => `${API_URL}/api/${path}`;

export async function responseError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data.code === 'string') return data.code;
    if (typeof data.detail === 'string') return data.detail;
    if (Array.isArray(data.detail)) return data.detail.map((e: { code?: string; msg: string; type?: string }) => e.code || (e.type === 'value_error' ? e.msg.replace(/^Value error, /, '') : e.type === 'missing' ? 'errors.required' : 'errors.invalidFields')).join('\n');
  } catch { /* A proxy can return HTML instead of a JSON error. */ }
  return 'errors.request';
}

export interface Metric { metric: string; metric_label: string; min?: number; max?: number }
export interface Variable { variable_class: string; variable_label: string; metrics: Metric[] }
export interface Base { id: string; label: string; ref: string; url: string; words: number; variables: Variable[] }
export interface Cell { type: string; value: string; datatype?: string; values?: string[] }
export interface Column {
  key: string; label: string; numeric?: boolean;
  baseLabel?: string; characteristicLabel?: string; metricLabel?: string; resourceLabel?: string;
}
export interface SearchResult {
  head: { vars: string[] };
  columns: Column[];
  results: { bindings: Record<string, Cell>[] };
  meta: { page: number; pageSize: number; hasMore: boolean; wordCount: number; rowCount: number };
}

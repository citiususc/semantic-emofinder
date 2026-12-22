export function findPreparedExample<T extends { prompt: { es: string; en: string } }>(examples: T[], prompt: string): T | undefined;
export const continuationPrompts: { es: string; en: string };
export function findPreparedContinuation(examples: { id: string }[], prompt: string, previous: { exampleId: string | null } | undefined): { exampleId: string; rowLimit: 2 } | undefined;

function normalizePrompt(value) {
  return value.trim().replace(/\s+/gu, ' ').replace(/[.!?]+$/u, '').toLocaleLowerCase('es');
}

// Match only complete prepared prompts. Keywords must never masquerade as LLM interpretation.
export function findPreparedExample(examples, prompt) {
  const normalized = normalizePrompt(prompt);
  if (!normalized) return undefined;
  return examples.find(example => Object.values(example.prompt).some(value => normalizePrompt(value) === normalized));
}

export const continuationPrompts = {
  es: 'Muéstrame solo dos palabras',
  en: 'Show me just two words',
};

export function findPreparedContinuation(examples, prompt, previous) {
  if (!previous || !examples.some(example => example.id === previous.exampleId)) return undefined;
  const normalized = normalizePrompt(prompt);
  if (!Object.values(continuationPrompts).some(value => normalizePrompt(value) === normalized)) return undefined;
  return { exampleId: previous.exampleId, rowLimit: 2 };
}

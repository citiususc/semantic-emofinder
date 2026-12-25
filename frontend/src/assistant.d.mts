import type { Cell, Column } from './api';

export interface Plan {
  status: 'query' | 'clarification' | 'unsupported';
  explanation: string;
  assumptions: string[];
  question: string | null;
  sparql: string | null;
}
export interface Answer {
  plan: Plan;
  boolean?: boolean;
  columns?: string[];
  rows?: Record<string, Cell>[];
}
export interface Turn { id: number; text: string; answer?: Answer; error?: string }
export function historyFor(turns: Turn[]): { text: string; plan: Plan }[];
export function resultColumns(keys: string[], rows: Record<string, Cell>[]): Column[];

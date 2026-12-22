import type { Cell, Column } from './api';
export function displayValue(cell: Cell | undefined, numeric: boolean, language?: string): string;
export function compareCells(a: Cell | undefined, b: Cell | undefined, numeric: boolean, language?: string): number;
export function buildCsv(columns: Column[], rows: Record<string, Cell>[]): string;

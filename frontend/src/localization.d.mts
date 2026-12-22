import type { Column } from './api';
export function translate(messages: Record<string, Record<string, string>>, language: string, key: string, values?: Record<string, string | number>): string;
export function translateMessage(messages: Record<string, Record<string, string>>, language: string, message: string): string;
export function localizeColumn(column: Column, t: (key: string) => string): Column;
export function translateWidgetText(text: string, t: (key: string, values?: Record<string, string | number>) => string): string;

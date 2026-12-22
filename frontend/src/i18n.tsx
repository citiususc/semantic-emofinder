import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import en from './locales/en.json';
import es from './locales/es.json';
import { localizeColumn, translate, translateMessage } from './localization.mjs';
import type { Column } from './api';

export type Language = 'en' | 'es';
export const messages = { en, es };
const STORAGE_KEY = 'emofinder-language';
interface LanguageContext {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string, values?: Record<string, string | number>) => string;
  term: (label: string) => string;
  errorText: (message: string) => string;
  column: (column: Column) => Column;
}
const Context = createContext<LanguageContext | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => {
    try { return localStorage.getItem(STORAGE_KEY) === 'es' ? 'es' : 'en'; }
    catch { return 'en'; }
  });
  useEffect(() => {
    document.documentElement.lang = language;
    try { localStorage.setItem(STORAGE_KEY, language); } catch { /* The interface still works with storage disabled. */ }
  }, [language]);
  const value = useMemo(() => {
    const t = (key: string, values?: Record<string, string | number>) => translate(messages, language, key, values);
    return { language, setLanguage, t,
      term: (label: string) => t(`term.${label}`) === `term.${label}` ? label : t(`term.${label}`),
      errorText: (message: string) => translateMessage(messages, language, message),
      column: (column: Column) => localizeColumn(column, t),
    };
  }, [language]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useLanguage() {
  const value = useContext(Context);
  if (!value) throw new Error('useLanguage requires LanguageProvider');
  return value;
}

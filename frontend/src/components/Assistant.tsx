import { FormEvent, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage, Language } from '../i18n';
import type { Cell, Column } from '../api';
import { buildCsv, compareCells, displayValue } from '../results.mjs';
import exampleData from '../assistant-examples.json';
import { continuationPrompts, findPreparedContinuation, findPreparedExample } from '../assistant-demo.mjs';
import Icon from './Icon';
import './Assistant.css';

type SampleValue = string | number | null;
interface ExampleColumn {
  key: string;
  labelKey: string;
  baseLabel?: string;
  metricKey?: string;
  numeric?: boolean;
}
interface PreparedExample {
  id: string;
  prompt: Record<Language, string>;
  answer: Record<Language, string>;
  sparql: string;
  columns: ExampleColumn[];
  rows: Record<string, SampleValue>[];
  sort: { key: string; direction: number };
}
interface Turn { id: number; text: string | null; exampleId: string | null; rowLimit?: 2 }
const examples = exampleData as PreparedExample[];
const toCell = (value: SampleValue | undefined): Cell | undefined =>
  value === null || value === undefined ? undefined : { type: 'literal', value: String(value) };

function PreparedResponse({ turn, example, onContinue }: {
  turn: Turn;
  example: PreparedExample;
  onContinue?: () => void;
}) {
  const { language, t } = useLanguage();
  const [sort, setSort] = useState<{ key: string; direction: number } | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const query = turn.rowLimit ? example.sparql.replace(/\bLIMIT\s+\d+\s*$/iu, 'LIMIT ' + turn.rowLimit) : example.sparql;
  const rows = useMemo(() => {
    const source = turn.rowLimit ? example.rows.slice(0, turn.rowLimit) : example.rows;
    const key = sort?.key ?? example.sort.key;
    const direction = sort?.direction ?? example.sort.direction;
    const column = example.columns.find(item => item.key === key);
    return [...source].sort((a, b) => direction * compareCells(toCell(a[key]), toCell(b[key]), Boolean(column?.numeric), language));
  }, [example, turn.rowLimit, sort, language]);

  async function copyQuery() {
    try { await navigator.clipboard.writeText(query); setCopyState('copied'); }
    catch { setCopyState('error'); }
  }
  function exportSampleCsv() {
    const columns: Column[] = example.columns.map(column => ({
      key: column.key,
      numeric: column.numeric,
      label: t(column.labelKey) + (column.baseLabel ? ' (' + column.baseLabel + (column.metricKey ? ', ' + t(column.metricKey) : '') + ')' : ''),
    }));
    const bindings = rows.map(row => Object.fromEntries(Object.entries(row)
      .filter(([, value]) => value !== null).map(([key, value]) => [key, toCell(value)!])));
    const blob = new Blob(['\uFEFF', buildCsv(columns, bindings)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'emofinder-assistant-example-' + example.id + (turn.rowLimit ? '-two-words' : '') + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <>
    <div className="turn-header"><span>{t('nav.assistant')}</span><span className="demo-badge">{t('assistant.illustrative')}</span></div>
    <div className="turn-card-assistant">
      <p className="assistant-text">{turn.rowLimit ? t('assistant.continuationAnswer') : example.answer[language]}</p>
      <div className="table-wrap">
        <table className="data-table assistant-table"><thead><tr>{example.columns.map(column => {
          const activeSort = sort || example.sort;
          return <th key={column.key} className={column.numeric ? 'numeric-column' : undefined}
            aria-sort={activeSort.key === column.key ? (activeSort.direction === 1 ? 'ascending' : 'descending') : 'none'}>
            <button type="button" className="column-sort" aria-label={t('results.sort', { name: [t(column.labelKey), column.baseLabel, column.metricKey ? t(column.metricKey) : ''].filter(Boolean).join(' ') })}
              onClick={() => setSort({ key: column.key, direction: activeSort.key === column.key ? -activeSort.direction : column.numeric ? -1 : 1 })}>
              <span className="column-heading"><span>{t(column.labelKey)}{activeSort.key === column.key && <span className="sort-arrow" aria-hidden="true">{activeSort.direction === 1 ? '↑' : '↓'}</span>}</span>
                {column.baseLabel && <span className="th-unit">{column.baseLabel}{column.metricKey ? ' (' + t(column.metricKey) + ')' : ''}</span>}
              </span>
            </button>
          </th>;
        })}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{example.columns.map(column =>
          <td key={column.key} className={column.numeric ? 'col-score' : 'col-word'} title={row[column.key] === null ? undefined : String(row[column.key])}>
            {displayValue(toCell(row[column.key]), Boolean(column.numeric), language)}
          </td>)}</tr>)}</tbody></table>
      </div>
      <div className="response-actions">
        <button type="button" className="discreet-btn" onClick={exportSampleCsv}><Icon name="download" />{t('assistant.export')}</button>
      </div>
      <details className="sparql-disclosure">
        <summary><span>{t('assistant.queryDetails')}</span><span>{t('assistant.optional')}</span></summary>
        <div className="sparql-body">
          <pre className="sparql-code" aria-label={t('assistant.querySource')}>{query}</pre>
          <button type="button" className="discreet-btn" onClick={() => void copyQuery()}><span aria-live="polite">{t(copyState === 'copied' ? 'assistant.copied' : 'assistant.copy')}</span></button>
          {copyState === 'error' && <p className="copy-feedback" role="status">{t('assistant.copyError')}</p>}
        </div>
      </details>
      {onContinue && <div className="followup-row"><button type="button" className="followup-chip" onClick={onContinue}>{continuationPrompts[language]}</button></div>}
    </div>
  </>;
}

export default function Assistant() {
  const { language, t } = useLanguage();
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const pageRoot = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLElement>(null);
  const sequence = useRef(0);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const turnText = (turn: Turn) => turn.text ?? (turn.rowLimit ? continuationPrompts[language] : examples.find(example => example.id === turn.exampleId)?.prompt[language]) ?? '';

  useEffect(() => {
    const input = promptInput.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  }, [draft]);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('.app-header');
    if (!header) return;
    const measure = () => pageRoot.current?.style.setProperty('--assistant-header-height', header.getBoundingClientRect().height + 'px');
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = turns.length ? thread.current.scrollHeight : 0;
  }, [turns.length]);
  useEffect(() => {
    const focusPrompt = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && promptInput.current?.getClientRects().length) {
        event.preventDefault();
        promptInput.current.focus();
      }
    };
    document.addEventListener('keydown', focusPrompt);
    return () => document.removeEventListener('keydown', focusPrompt);
  }, []);

  function appendTurn(text: string | null, exampleId: string | null, rowLimit?: 2) {
    const id = ++sequence.current;
    setTurns(previous => [...previous, { id, text, exampleId, rowLimit }]);
    setDraft('');
  }
  function submitPrompt(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    // Frontend fixtures only. A free-form message never invokes an LLM or the graph.
    const example = findPreparedExample(examples, text);
    const continuation = findPreparedContinuation(examples, text, turns[turns.length - 1]);
    appendTurn(text, example?.id ?? continuation?.exampleId ?? null, continuation?.rowLimit);
  }
  function newConversation() {
    setTurns([]);
    setDraft('');
    promptInput.current?.focus();
  }
  function showExamples() {
    thread.current?.scrollTo({ top: 0 });
  }

  return <div className="assistant-page" ref={pageRoot}>
    <section className="assistant-shell" aria-label={t('assistant.title')}>
      <div className="conversation-bar">
        <div className="conversation-meta"><h2 className="conversation-title">{t('assistant.conversation')}</h2><span className="demo-badge">{t('assistant.demoBadge')}</span></div>
        <button type="button" className="discreet-btn" disabled={!turns.length && !draft} onClick={newConversation}>{t('assistant.newConversation')}</button>
      </div>
      <section className="thread" ref={thread} role="log" aria-live="polite" aria-relevant="additions" aria-label={t('assistant.history')}>
        <article className="turn turn-assistant welcome-turn">
          <div className="turn-header"><span>{t('nav.assistant')}</span><span className="demo-badge">{t('assistant.prepared')}</span></div>
          <div className="turn-card-assistant">
            <p className="assistant-text">{t('assistant.welcome')}</p>
            <div className="examples-inline"><span className="examples-label">{t('assistant.examplesHelp')}</span>
              <div className="example-chips">{examples.map(example => <button key={example.id} type="button" className="example-chip"
                onClick={() => appendTurn(null, example.id)}>{example.prompt[language]}</button>)}</div>
            </div>
          </div>
        </article>
        {turns.map((turn, index) => {
          const example = examples.find(item => item.id === turn.exampleId);
          const isLatest = index === turns.length - 1;
          return <Fragment key={turn.id}>
            <article className="turn turn-user"><div className="turn-header"><span>{t('assistant.you')}</span></div><div className="turn-bubble-user">{turnText(turn)}</div></article>
            <article className="turn turn-assistant response-turn">
              {example ? <PreparedResponse turn={turn} example={example}
                onContinue={isLatest && !turn.rowLimit ? () => appendTurn(null, example.id, 2) : undefined} /> : <>
                <div className="turn-header"><span>{t('nav.assistant')}</span><span className="demo-badge">{t('assistant.demoBadge')}</span></div>
                <div className="turn-card-assistant"><p className="notice-box">{t('assistant.pendingBody')}</p>
                  <button type="button" className="example-chip" onClick={showExamples}>{t('assistant.tryExamples')}</button>
                </div>
              </>}
            </article>
          </Fragment>;
        })}
      </section>
      <form className="composer" onSubmit={submitPrompt}>
        <div className="composer-box">
          <textarea id="assistant-prompt" ref={promptInput} className="composer-input" rows={1}
            value={draft} maxLength={2000} aria-label={t('assistant.prompt')} aria-describedby="assistant-mode"
            placeholder={t(turns.length ? 'assistant.followupPlaceholder' : 'assistant.placeholder')}
            onChange={event => setDraft(event.target.value)} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault(); submitPrompt();
              }
            }} />
          <div className="composer-controls"><span className="kbd-hint" aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</span>
            <button type="submit" className="send-btn" disabled={!draft.trim()} title={t('assistant.sendShortcut')}>{t('assistant.send')}</button>
          </div>
        </div>
        <p className="composer-note" id="assistant-mode">{t('assistant.demoNote')}</p>
      </form>
    </section>
  </div>;
}

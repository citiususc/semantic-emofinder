import { FormEvent, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../i18n';
import { apiUrl, responseError } from '../api';
import { buildCsv, compareCells, displayValue } from '../results.mjs';
import examples from '../assistant-examples.json';
import { historyFor, resultColumns, type Answer, type Turn } from '../assistant.mjs';
import Icon from './Icon';
import './Assistant.css';

function AssistantResponse({ answer }: { answer: Answer }) {
  const { language, t } = useLanguage();
  const [sort, setSort] = useState<{ key: string; direction: number } | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const { plan, boolean } = answer;
  const query = plan.sparql ?? '';
  const columns = useMemo(() => resultColumns(answer.columns ?? [], answer.rows ?? []), [answer]);
  const rows = useMemo(() => {
    const source = answer.rows ?? [];
    if (!sort) return source;
    const { key, direction } = sort;
    const column = columns.find(item => item.key === key);
    return [...source].sort((a, b) => direction * compareCells(a[key], b[key], Boolean(column?.numeric), language));
  }, [answer, columns, sort, language]);

  async function copyQuery() {
    try { await navigator.clipboard.writeText(query); setCopyState('copied'); }
    catch { setCopyState('error'); }
  }
  function exportCsv() {
    const blob = new Blob(['\uFEFF', buildCsv(columns, rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'emofinder-assistant.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <>
    <div className="turn-header"><span>{t('nav.assistant')}</span></div>
    <div className="turn-card-assistant">
      <p className="assistant-text">{plan.explanation}</p>
      {plan.assumptions.length > 0 && <ul>{plan.assumptions.map((item, index) => <li key={index}>{item}</li>)}</ul>}
      {plan.question && <strong>{plan.question}</strong>}
      {boolean !== undefined && <strong>{t(boolean ? 'assistant.yes' : 'assistant.no')}</strong>}
      {answer.rows && <p>{t('assistant.rowCount', { count: rows.length })}</p>}
      {rows.length > 0 && <>
      <div className="table-wrap">
        <table className="data-table assistant-table"><thead><tr>{columns.map(column => {
          return <th key={column.key} className={column.numeric ? 'numeric-column' : undefined}
            aria-sort={sort?.key === column.key ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}>
            <button type="button" className="column-sort" aria-label={t('results.sort', { name: column.label })}
              onClick={() => setSort({ key: column.key, direction: sort?.key === column.key ? -sort.direction : column.numeric ? -1 : 1 })}>
              <span className="column-heading"><span>{column.label}{sort?.key === column.key && <span className="sort-arrow" aria-hidden="true">{sort.direction === 1 ? '↑' : '↓'}</span>}</span>
              </span>
            </button>
          </th>;
        })}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{columns.map(column =>
          <td key={column.key} className={column.numeric ? 'col-score' : 'col-word'} title={row[column.key]?.value}>
            {displayValue(row[column.key], Boolean(column.numeric), language)}
          </td>)}</tr>)}</tbody></table>
      </div>
      <div className="response-actions">
        <button type="button" className="discreet-btn" onClick={exportCsv}><Icon name="download" />{t('assistant.export')}</button>
      </div>
      </>}
      {query && <details className="sparql-disclosure">
        <summary><span>{t('assistant.queryDetails')}</span><span>{t('assistant.optional')}</span></summary>
        <div className="sparql-body">
          <pre className="sparql-code" aria-label={t('assistant.querySource')}>{query}</pre>
          <button type="button" className="discreet-btn" onClick={() => void copyQuery()}><span aria-live="polite">{t(copyState === 'copied' ? 'assistant.copied' : 'assistant.copy')}</span></button>
          {copyState === 'error' && <p className="copy-feedback" role="status">{t('assistant.copyError')}</p>}
        </div>
      </details>}
    </div>
  </>;
}

export default function Assistant() {
  const { language, t, errorText } = useLanguage();
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const pageRoot = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLElement>(null);
  const sequence = useRef(0);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const active = useRef<AbortController | null>(null);
  const pending = turns.some(turn => !turn.answer && !turn.error);
  useEffect(() => () => active.current?.abort(), []);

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
    const log = thread.current;
    if (log) log.scrollTop = turns.length ? log.scrollHeight : 0;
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

  async function ask(text: string) {
    if (!text || active.current) return;
    const id = ++sequence.current;
    const request = new AbortController();
    active.current = request;
    setTurns(previous => [...previous, { id, text }]);
    setDraft('');
    let result: Turn;
    try {
      const response = await fetch(apiUrl('assistant'), {
        method: 'POST', signal: request.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, language, history: historyFor(turns) }),
      });
      result = response.ok ? { id, text, answer: await response.json() }
        : { id, text, error: await responseError(response) };
    } catch {
      result = { id, text, error: 'errors.request' };
    }
    if (active.current !== request) return;
    active.current = null;
    setTurns(previous => previous.map(turn => turn.id === id ? result : turn));
  }
  function submitPrompt(event?: FormEvent) {
    event?.preventDefault();
    void ask(draft.trim());
  }
  function newConversation() {
    active.current?.abort();
    active.current = null;
    setTurns([]);
    setDraft('');
    promptInput.current?.focus();
  }
  return <div className="assistant-page" ref={pageRoot}>
    <section className="assistant-shell" aria-label={t('assistant.title')}>
      <div className="conversation-bar">
        <div className="conversation-meta"><h2 className="conversation-title">{t('assistant.conversation')}</h2><span className="model-badge">Qwen 3.5 · 122B</span></div>
        <button type="button" className="discreet-btn" disabled={!turns.length && !draft} onClick={newConversation}>{t('assistant.newConversation')}</button>
      </div>
      <section className="thread" ref={thread} role="log" aria-live="polite" aria-relevant="additions" aria-label={t('assistant.history')}>
        <article className="turn turn-assistant welcome-turn">
          <div className="turn-header"><span>{t('nav.assistant')}</span></div>
          <div className="turn-card-assistant">
            <p className="assistant-text">{t('assistant.welcome')}</p>
            <div className="examples-inline"><span className="examples-label">{t('assistant.examplesHelp')}</span>
              <div className="example-chips">{examples.map(example => <button key={example.en} disabled={pending} type="button" className="example-chip"
                onClick={() => void ask(example[language])}>{example[language]}</button>)}</div>
            </div>
          </div>
        </article>
        {turns.map(turn => <Fragment key={turn.id}>
          <article className="turn turn-user"><div className="turn-header"><span>{t('assistant.you')}</span></div>
            <div className="turn-bubble-user">{turn.text}</div></article>
          <article className="turn turn-assistant response-turn">
            {turn.answer ? <AssistantResponse answer={turn.answer} /> : turn.error ?
              <div className="notice-box" role="alert">{errorText(turn.error)}
                <button type="button" className="discreet-btn" disabled={pending} onClick={() => void ask(turn.text)}>{t('common.retry')}</button>
              </div> : <p className="assistant-text" role="status">{t('assistant.loading')}</p>}
          </article>
        </Fragment>)}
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
            <button type="submit" className="send-btn" disabled={pending || !draft.trim()} title={t('assistant.sendShortcut')}>{t('assistant.send')}</button>
          </div>
        </div>
        <p className="composer-note" id="assistant-mode">{t('assistant.privacy')}</p>
      </form>
    </section>
  </div>;
}

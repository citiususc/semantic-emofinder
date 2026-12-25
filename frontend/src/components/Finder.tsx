import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl, Base, responseError, SearchResult, Variable } from '../api';
import './Finder.css';
import { buildCsv, compareCells, displayValue } from '../results.mjs';
import { createSearchCache } from '../searchCache.mjs';
import Icon from './Icon';
import BaseInfoDialog from './BaseInfoDialog';
import FormField from './FormField';
import { useLanguage } from '../i18n';

interface Constraint { id: number; measure: string; operator: string; value: string }
interface Filter { id: number; characteristic: string; constraints: Constraint[] }
interface Search {
  matchType: string; searchText: string; selectedBases: { id: string }[]; dynamicFilters: Filter[];
  options: { criteriaScope: string; filtersMatch: string; groupByBase: boolean; includeUris: boolean };
  pageSize: number;
}

function saveCsv(result: SearchResult, filename: string, localize: (column: SearchResult['columns'][number]) => SearchResult['columns'][number]) {
  const blob = new Blob(['\uFEFF', buildCsv(result.columns.map(localize), result.results.bindings)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Finder() {
  const { language, t, term, errorText, column: translateColumn } = useLanguage();
  const datasetList = useRef<HTMLUListElement>(null);
  const tableWrap = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [showBaseDetails, setShowBaseDetails] = useState(true);
  const [bases, setBases] = useState<Base[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [selectedBases, setSelectedBases] = useState<string[]>([]);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const visibleBases = selectedOnly ? bases.filter(base => selectedBases.includes(base.id)) : bases;
  function changeSelection(ids: string[]) {
    setSelectedBases(ids);
    if (!ids.length) setSelectedOnly(false);
  }
  const [matchType, setMatchType] = useState('startsWith');
  const [searchText, setSearchText] = useState('');
  const [filters, setFilters] = useState<Filter[]>([]);
  const [criteriaScope, setCriteriaScope] = useState('any');
  const [filtersMatch, setFiltersMatch] = useState('all');
  const [groupByBase, setGroupByBase] = useState(true);
  const [includeUris, setIncludeUris] = useState(false);
  const [pageSize, setPageSize] = useState(50);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [submitted, setSubmitted] = useState<Search | null>(null);
  const [infoModal, setInfoModal] = useState<string | null>(null);
  const [sortColumn, setSortColumn] = useState('word');
  const [sortDirection, setSortDirection] = useState(1);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const exportController = useRef<AbortController | null>(null);
  const cache = useRef<ReturnType<typeof createSearchCache> | null>(null);
  const requestController = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setCatalogLoading(true); setCatalogError('');
    fetch(apiUrl('catalog'), { signal: controller.signal })
      .then(async r => { if (!r.ok) throw new Error(await responseError(r)); return r.json(); })
      .then(setBases)
      .catch(e => { if (e.name !== 'AbortError') setCatalogError('errors.catalog'); })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [catalogAttempt]);
  useEffect(() => () => { requestController.current?.abort(); exportController.current?.abort(); cache.current?.dispose(); }, []);
  useEffect(() => {
    if (!infoModal) return;
    const listener = (e: KeyboardEvent) => { if (e.key === 'Escape') setInfoModal(null); };
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, [infoModal]);

  const availableVariables = useMemo(() => {
    const variables = new Map<string, Variable>();
    bases.filter(b => selectedBases.includes(b.id)).forEach(base => base.variables.forEach(v => {
      const existing = variables.get(v.variable_class);
      if (!existing) variables.set(v.variable_class, { ...v, metrics: [...v.metrics] });
      else v.metrics.forEach(m => { if (!existing.metrics.some(x => x.metric === m.metric)) existing.metrics.push(m); });
    }));
    return [...variables.values()];
  }, [bases, selectedBases]);
  const payload: Search = { matchType, searchText, selectedBases: selectedBases.map(id => ({ id })),
    dynamicFilters: filters.filter(f => f.characteristic || f.constraints.some(c => c.operator || c.value)),
    options: { criteriaScope, filtersMatch, groupByBase, includeUris }, pageSize };
  const dirty = submitted !== null && JSON.stringify(payload) !== JSON.stringify(submitted);
  const displayColumns = useMemo(() => result?.columns.map(translateColumn) || [], [result, translateColumn]);
  const summary = useMemo(() => {
    if (!submitted) return '';
    const parts = [bases.filter(b => submitted.selectedBases.some(s => s.id === b.id)).map(b => b.label).join(', ')];
    if (submitted.searchText) parts.push(t('summary.text', { text: submitted.searchText }));
    if (submitted.dynamicFilters.some(f => f.characteristic)) {
      for (const filter of submitted.dynamicFilters) {
        const variable = bases.flatMap(b => b.variables).find(v => v.variable_class === filter.characteristic);
        if (!variable) continue;
        const conditions = filter.constraints.filter(c => c.operator).map(c => {
          const metric = variable.metrics.find(m => m.metric === c.measure);
          return [metric ? term(metric.metric_label) : c.measure, c.operator, c.value].join(' ');
        });
        parts.push([term(variable.variable_label), ...conditions].join(' · '));
      }
      parts.push(t(submitted.options.filtersMatch === 'all' ? 'summary.all' : 'summary.any'));
      parts.push(t(submitted.options.criteriaScope === 'all' ? 'summary.scopeAll' : 'summary.scopeAny'));
    }
    return parts.join('\n');
  }, [submitted, bases, t, term]);
  const sortedRows = useMemo(() => {
    if (!result) return [];
    const column = result.columns.find(c => c.key === sortColumn);
    return [...result.results.bindings].sort((a, b) => sortDirection * compareCells(a[sortColumn], b[sortColumn], Boolean(column?.numeric), language));
  }, [result, sortColumn, sortDirection, language]);

  const updateFilter = (id: number, patch: Partial<Filter>) => setFilters(prev => prev.map(f => f.id === id ? { ...f, ...patch } : f));
  const updateConstraint = (id: number, cid: number, patch: Partial<Constraint>) => setFilters(prev => prev.map(f => f.id === id ? {
    ...f, constraints: f.constraints.map(c => c.id === cid ? { ...c, ...patch } : c),
  } : f));
  const addConstraint = (filter: Filter) => updateFilter(filter.id, { constraints: [...filter.constraints, {
    id: Math.max(0, ...filter.constraints.map(c => c.id)) + 1,
    measure: availableVariables.find(v => v.variable_class === filter.characteristic)?.metrics[0]?.metric || '', operator: '', value: '',
  }] });

  function validate(search: Search) {
    if (!search.selectedBases.length) return 'errors.chooseBase';
    if (search.matchType === 'words' && !search.searchText.split(',').some(w => w.trim())) return 'errors.words';
    for (const f of search.dynamicFilters) {
      const variable = availableVariables.find(v => v.variable_class === f.characteristic);
      if (!variable) return 'errors.characteristicUnavailable';
      for (const c of f.constraints) {
        if (!variable.metrics.some(m => m.metric === c.measure)) return 'errors.measure';
        if (Boolean(c.operator) !== (c.value.trim() !== '')) return 'errors.condition';
        if (c.value !== '' && !Number.isFinite(Number(c.value))) return 'errors.finite';
      }
    }
    return '';
  }
  async function fetchPage(search: Search, page: number, signal?: AbortSignal): Promise<SearchResult> {
    const response = await fetch(apiUrl('sparql-query'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...search, page }), signal,
    });
    if (!response.ok) throw new Error(await responseError(response));
    return response.json();
  }
  async function runSearch(search: Search, page = 1, fresh = false) {
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const next = fresh ? createSearchCache((index, size, signal) =>
      fetchPage({ ...search, pageSize: size }, index, signal)) : cache.current;
    if (!next) return;
    if (fresh) controller.signal.addEventListener('abort', next.dispose, { once: true });
    setIsLoading(true); setError('');
    try {
      const data = await next.page(page, search.pageSize, controller.signal);
      if (controller.signal.aborted) return;
      if (fresh) {
        cache.current?.dispose();
        cache.current = next;
        setSortColumn('word'); setSortDirection(1);
      }
      tableWrap.current?.scrollTo({ top: 0, ...(fresh ? { left: 0 } : {}) });
      setSubmitted(search); setResult(data);
    } catch (e) {
      if (fresh) next.dispose();
      if (!controller.signal.aborted) setError(e instanceof Error && !(e instanceof TypeError) ? e.message : 'errors.connection');
    } finally {
      if (requestController.current === controller) {
        requestController.current = null;
        setIsLoading(false);
      }
    }
  }
  function handleSubmit(e: FormEvent) {
    e.preventDefault(); const validation = validate(payload);
    if (validation) { setError(validation); return; }
    exportController.current?.abort();
    void runSearch(payload, 1, true);
  }
  async function exportAll() {
    const active = cache.current;
    if (!active || exportProgress !== null) return;
    const controller = new AbortController(); exportController.current = controller;
    const cancel = () => {
      if (exportController.current === controller) {
        exportController.current = null;
        setExportProgress(null);
      }
    };
    controller.signal.addEventListener('abort', cancel, { once: true });
    setExportProgress(0); setError('');
    const columns = new Map<string, SearchResult['columns'][number]>();
    const rows: SearchResult['results']['bindings'] = [];
    try {
      for (let page = 1; ; page++) {
        const data = await active.batch(page);
        if (controller.signal.aborted) return;
        data.columns.forEach(c => columns.set(c.key, c)); rows.push(...data.results.bindings);
        setExportProgress(rows.length);
        if (!data.meta.hasMore) break;
      }
      saveCsv({ columns: [...columns.values()], results: { bindings: rows } } as SearchResult, 'emofinder-results.csv', translateColumn);
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'errors.export'); }
    finally { cancel(); }
  }
  function changePageSize(size: number) {
    setPageSize(size);
    if (!submitted || !result) return;
    const start = (result.meta.page - 1) * submitted.pageSize;
    const updated = { ...submitted, pageSize: size };
    void runSearch(updated, Math.floor(start / size) + 1);
  }
  function resetSearch() {
    requestController.current?.abort(); exportController.current?.abort();
    cache.current?.dispose(); cache.current = null;
    setSearchText(''); changeSelection([]); setFilters([]); setMatchType('startsWith');
    setCriteriaScope('any'); setFiltersMatch('all'); setGroupByBase(true); setIncludeUris(false);
    setSubmitted(null); setResult(null); setError(''); setIsLoading(false);
    setPageSize(50);
    datasetList.current?.scrollTo(0, 0);
    searchInput.current?.focus();
  }
  function runExample(match: string, text: string, ids: string[], characteristic: string, threshold = '') {
    const example: Search = {
      matchType: match, searchText: text, selectedBases: ids.map(id => ({ id })),
      dynamicFilters: [{ id: 1, characteristic, constraints: [
        { id: 1, measure: 'rb:mean', operator: threshold ? '>' : '', value: threshold },
      ] }],
      options: { criteriaScope: 'any', filtersMatch: 'all', groupByBase: true, includeUris: false },
      pageSize,
    };
    setSelectedOnly(false); changeSelection(ids); setMatchType(match); setSearchText(text); setFilters(example.dynamicFilters);
    setCriteriaScope('any'); setFiltersMatch('all'); setGroupByBase(true); setIncludeUris(false);
    requestAnimationFrame(() => {
      const first = datasetList.current?.querySelector<HTMLElement>('.is-selected');
      if (first && datasetList.current) {
        datasetList.current.scrollTop += first.getBoundingClientRect().top - datasetList.current.getBoundingClientRect().top;
      }
    });
    void runSearch(example, 1, true);
  }
  const examples = [
    { title: t('example.prefix'), source: 'Redondo 2007',
      run: () => runExample('startsWith', 'am', ['redondo_2007'], 'emolex:Valence') },
    { title: t('example.compare'), source: 'Redondo 2007 · Stadthagen-Gonzalez 2017',
      run: () => runExample('words', 'amor, miedo, paz', ['redondo_2007', 'stadthagen_gonzalez_2017'], 'emolex:Arousal') },
    { title: t('example.filter'), source: 'Alonso 2015',
      run: () => runExample('startsWith', '', ['alonso_2015'], 'emolex:AcquisitionAge', '8') },
  ];
  const infoBase = bases.find(b => b.id === infoModal);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && searchInput.current?.getClientRects().length) {
        event.preventDefault();
        searchInput.current.focus();
      }
    };
    document.addEventListener('keydown', focusSearch);
    return () => document.removeEventListener('keydown', focusSearch);
  }, []);

  function renderConstraint(filter: Filter, constraint: Constraint, variable?: Variable) {
    return <div key={constraint.id} className="constraint-row">
      <FormField label={t('common.measure')}>
        <select className="select-input" value={constraint.measure} onChange={e => updateConstraint(filter.id, constraint.id, { measure: e.target.value })}>
          <option value="">{t('common.select')}</option>
          {variable?.metrics.map(metric => <option key={metric.metric} value={metric.metric}>{term(metric.metric_label)}</option>)}
        </select>
      </FormField>
      <FormField label={t('finder.operator')}>
        <select className="select-input is-operator" value={constraint.operator} onChange={e => updateConstraint(filter.id, constraint.id, { operator: e.target.value })}>
          <option value="">{t('finder.noCondition')}</option>
          {['>', '>=', '<', '<=', '=', '!='].map(operator => <option key={operator}>{operator}</option>)}
        </select>
      </FormField>
      <FormField label={t('finder.value')}>
        <input className="num-input" type="number" step="any" value={constraint.value} onChange={e => updateConstraint(filter.id, constraint.id, { value: e.target.value })} />
      </FormField>
      <button type="button" className="remove-constraint-button" aria-label={t('finder.removeCondition')}
        onClick={() => updateFilter(filter.id, { constraints: filter.constraints.filter(item => item.id !== constraint.id) })}><Icon name="close" /></button>
    </div>;
  }


  return <>
    <div className="workspace">
      <form className="control-rail" onSubmit={handleSubmit} aria-label={t('finder.title')}>
        <h2 className="sr-only">{t('finder.title')}</h2>
        <section className="query-block">
          <div className="query-label">
            <label className="field-label" htmlFor="word-query">{t('finder.text')}</label>
            <button type="button" className="reset-link" onClick={resetSearch}>{t('finder.reset')}</button>
          </div>
          <div className="query-input-wrap">
            <input id="word-query" ref={searchInput} className="query-input" value={searchText} maxLength={2000}
              aria-keyshortcuts="Meta+K Control+K"
              onChange={e => setSearchText(e.target.value)}
              placeholder={t(matchType === 'words' ? 'finder.wordsPlaceholder' : 'finder.textPlaceholder')} />
            <span className="kbd-hint" aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</span>
          </div>
          <div className="match-row" role="group" aria-label={t('finder.matchType')}>
            {(['contains', 'startsWith', 'endsWith', 'exact', 'words'] as const).map(mode =>
              <button key={mode} type="button" className={'match-btn' + (matchType === mode ? ' is-active' : '')}
                aria-pressed={matchType === mode} onClick={() => setMatchType(mode)}>{t({ contains: 'finder.contains', startsWith: 'finder.startsWith', endsWith: 'finder.endsWith', exact: 'finder.exact', words: 'finder.words' }[mode])}</button>)}
          </div>
          <button className="search-btn" disabled={isLoading || catalogLoading || !bases.length} type="submit">
            <Icon name="search" />{t(isLoading ? 'finder.searching' : 'finder.search')}
          </button>
          {isLoading && <button type="button" className="reset-link cancel-action" onClick={() => {
            requestController.current?.abort(); setIsLoading(false);
          }}>{t('finder.cancelSearch')}</button>}
          {error && <p role="alert" className="error-message">{errorText(error)}</p>}
        </section>

        <details className="disclosure" open>
          <summary className="disclosure-trigger">
            <span className="disclosure-title-wrap"><span className="disclosure-title">{t('bases.title')}</span>
              <span className="count-badge">{t('bases.selected', { count: selectedBases.length, total: bases.length })}</span>
            </span><span className="disclosure-triangle" aria-hidden="true" />
          </summary>
          <div className="disclosure-panel">
            <p className="panel-hint">{t('finder.chooseBases')}</p>
            <div className="base-tools">
              <button type="button" className="reset-link" disabled={!bases.length} onClick={() => changeSelection(selectedBases.length === bases.length ? [] : bases.map(base => base.id))}>
                {t(selectedBases.length === bases.length && bases.length ? 'bases.deselectAll' : 'bases.selectAll')}
              </button>
              <button type="button" className="reset-link" disabled={!bases.length} aria-expanded={showBaseDetails} aria-controls="dataset-list"
                onClick={() => setShowBaseDetails(!showBaseDetails)}>{t(showBaseDetails ? 'bases.hideCharacteristics' : 'bases.showCharacteristics')}</button>
            </div>
            <label className="selected-only">
              <input type="checkbox" checked={selectedOnly} disabled={!selectedBases.length}
                aria-controls="dataset-list" onChange={event => {
                  setSelectedOnly(event.target.checked);
                  datasetList.current?.scrollTo(0, 0);
                }} />
              {t('bases.selectedOnly')}
            </label>
            {catalogLoading && <p role="status" className="panel-hint">{t('bases.loading')}</p>}
            {catalogError && <p role="alert" className="error-message">{errorText(catalogError)} <button type="button" className="reset-link" onClick={() => setCatalogAttempt(attempt => attempt + 1)}>{t('common.retry')}</button></p>}
            <ul ref={datasetList} id="dataset-list" className="dataset-list" aria-label={t('bases.title')}>
              {visibleBases.map(base => <li key={base.id} className={'dataset-row' + (selectedBases.includes(base.id) ? ' is-selected' : '')}>
                <button type="button" className={'dataset-selection' + (!showBaseDetails ? ' without-characteristics' : '')}
                  aria-pressed={selectedBases.includes(base.id)} aria-label={base.label}
                  aria-describedby={showBaseDetails ? 'dataset-characteristics-' + base.id : undefined}
                  onClick={() => changeSelection(selectedBases.includes(base.id) ? selectedBases.filter(id => id !== base.id) : [...selectedBases, base.id])}>
                  <span className="dataset-name">{base.label}</span>
                  <span id={'dataset-characteristics-' + base.id} className="dataset-characteristics" hidden={!showBaseDetails}>
                    {base.variables.map((variable, index) => <span key={variable.variable_class}
                      title={variable.metrics.map(metric => term(metric.metric_label) +
                        (metric.min !== undefined && metric.max !== undefined ? ' (' + metric.min + '–' + metric.max + ')' : '')).join(', ')}>
                      {term(variable.variable_label)}{index < base.variables.length - 1 ? ', ' : ''}
                    </span>)}
                  </span>
                </button>
                <button type="button" className="info-button dataset-info" aria-label={t('bases.info', { name: base.label })}
                  onClick={() => setInfoModal(base.id)}>i</button>
              </li>)}
            </ul>
          </div>
        </details>

        <details className="disclosure" open>
          <summary className="disclosure-trigger"><span className="disclosure-title">{t('common.characteristics')}</span><span className="disclosure-triangle" aria-hidden="true" /></summary>
          <div className="disclosure-panel">
            <button type="button" className="add-filter-button export-btn" disabled={!selectedBases.length || filters.length >= 20}
              onClick={() => setFilters(prev => [...prev, { id: Math.max(0, ...prev.map(filter => filter.id)) + 1, characteristic: '', constraints: [] }])}>
              <Icon name="plus" />{t('finder.addCharacteristic')}
            </button>
            {!filters.length && <p className="panel-hint">{t('finder.emptyFilters')}</p>}
            {filters.map(filter => {
              const variable = availableVariables.find(item => item.variable_class === filter.characteristic);
              return <details className="feature-filter" key={filter.id} open>
                <summary aria-label={variable ? term(variable.variable_label) : t('finder.newCharacteristic')}>
                  <select className="select-input feature-selector" aria-label={t('common.characteristic')}
                    value={filter.characteristic} onClick={event => event.stopPropagation()} onChange={event => {
                      const next = availableVariables.find(item => item.variable_class === event.target.value);
                      updateFilter(filter.id, { characteristic: event.target.value, constraints: next ? [{ id: 1, measure: next.metrics[0]?.metric || '', operator: '', value: '' }] : [] });
                    }}>
                    <option value="">{t('common.select')}</option>
                    {filter.characteristic && !variable && <option value={filter.characteristic}>{t('finder.unavailable', { name: filter.characteristic })}</option>}
                    {availableVariables.map(item => <option key={item.variable_class} value={item.variable_class}>{term(item.variable_label)}</option>)}
                  </select>
                  <button type="button" className="filter-remove" aria-label={t('finder.removeNamedFilter', { name: variable ? term(variable.variable_label) : filter.id })}
                    onClick={event => { event.preventDefault(); event.stopPropagation(); setFilters(prev => prev.filter(item => item.id !== filter.id)); }}><Icon name="close" /></button>
                </summary>
                {filter.characteristic && <div className="filter-conditions">
                  {filter.constraints.map(constraint => renderConstraint(filter, constraint, variable))}
                  <div className="filter-actions"><button className="reset-link" type="button" disabled={filter.constraints.length >= 20} onClick={() => addConstraint(filter)}><Icon name="plus" />{t('finder.addCondition')}</button></div>
                </div>}
              </details>;
            })}
            {filters.some(filter => filter.characteristic) && <p className="help-text filters-help">{t('finder.conditionHelp')}</p>}
          </div>
        </details>

        <details className="disclosure search-options">
          <summary className="disclosure-trigger"><span className="disclosure-title">{t('finder.options')}</span><span className="disclosure-triangle" aria-hidden="true" /></summary>
          <div className="disclosure-panel options-grid">
            <FormField label={t('finder.combine')}><select className="select-input" value={filtersMatch} onChange={e => setFiltersMatch(e.target.value)}>
              <option value="all">{t('finder.matchAll')}</option><option value="any">{t('finder.matchAny')}</option></select></FormField>
            <FormField label={t('finder.criteria')}><select className="select-input" value={criteriaScope} onChange={e => setCriteriaScope(e.target.value)}>
              <option value="any">{t('finder.scopeAny')}</option><option value="all">{t('finder.scopeAll')}</option></select></FormField>
            <p className="help-text">{t('finder.optionsHelp')}</p>
            <label className="option-check"><input type="checkbox" checked={groupByBase} onChange={e => setGroupByBase(e.target.checked)} />{t('finder.group')}</label>
            <label className="option-check"><input type="checkbox" checked={includeUris} onChange={e => setIncludeUris(e.target.checked)} />{t('finder.uris')}</label>
            <FormField label={t('finder.pageSize')}><select className="select-input" value={pageSize} disabled={isLoading} onChange={e => changePageSize(Number(e.target.value))}>
              {[25, 50, 100, 200].map(size => <option key={size}>{size}</option>)}</select></FormField>
          </div>
        </details>
      </form>

      <section className="results-column" aria-label={t('results.region')} aria-busy={isLoading}>
        <h2 className="sr-only">{t('results.title')}</h2>
        {result ? <>
          {isLoading && <div className="status-line" role="status">{t('finder.searching')}
            <button type="button" className="reset-link" onClick={() => { requestController.current?.abort(); setIsLoading(false); }}>{t('finder.cancelSearch')}</button></div>}
          <div className="results-toolbar">
            <div className="toolbar-left">
              <span className="results-summary" role="status">{t('common.page', { page: result.meta.page })}</span>
              <span className="results-summary">{t(result.meta.wordCount === 1 ? 'common.wordCount_one' : 'common.wordCount', { count: result.meta.wordCount })}</span>
              <span className="count-badge">{t(result.meta.rowCount === 1 ? 'common.rowCount_one' : 'common.rowCount', { count: result.meta.rowCount })}</span>
            </div>
            {Boolean(result.meta.wordCount) && <div className="results-actions">
              <button className="export-btn" type="button" onClick={() => saveCsv({ ...result, results: { bindings: sortedRows } }, 'emofinder-page.csv', translateColumn)}><Icon name="download" />{t('results.pageCsv')}</button>
              <button className="export-btn" type="button" disabled={exportProgress !== null || dirty || isLoading} onClick={() => void exportAll()}><Icon name="download" />{t('results.allCsv')}</button>
            </div>}
          </div>
          {exportProgress !== null && <div className="status-line" role="status">{t('results.exporting', { count: exportProgress })}
            <button type="button" className="reset-link" onClick={() => exportController.current?.abort()}>{t('results.cancelExport')}</button></div>}
          <details className="query-summary"><summary>{t('finder.query')}</summary><p>{summary}</p></details>
          {dirty && <p role="status" className="notice">{t('results.dirty')}</p>}
          <div ref={tableWrap} className="table-wrap">
            {!result.meta.wordCount ? <p className="empty-state">{t('results.empty')}</p> :
              <table className="data-table"><thead><tr>{displayColumns.map(column =>
                <th key={column.key} className={column.numeric ? 'numeric-column' : undefined}
                  aria-sort={sortColumn === column.key ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className="column-sort" aria-label={t('results.sort', { name: column.label })}
                    onClick={() => { setSortColumn(column.key); setSortDirection(sortColumn === column.key ? -sortDirection : 1); }}>
                    <span className="column-heading">
                      <span>{column.characteristicLabel || column.resourceLabel || column.label}{column.characteristicLabel && column.resourceLabel && ' · ' + column.resourceLabel}
                        {sortColumn === column.key && <span className="sort-arrow" aria-hidden="true">{sortDirection === 1 ? '↑' : '↓'}</span>}
                      </span>
                      {(column.baseLabel || column.metricLabel) && <span className="th-unit">{column.baseLabel}{column.metricLabel ? ' (' + column.metricLabel + ')' : ''}</span>}
                    </span>
                  </button>
                </th>)}</tr></thead><tbody>{sortedRows.map((row, index) =>
                  <tr key={index}>{displayColumns.map(column => {
                    const cell = row[column.key];
                    const annotationCell = row[column.key + '__annotation'];
                    const annotation = annotationCell?.type === 'uri' ? annotationCell.value : undefined;
                    const link = cell?.type === 'uri' ? cell.value : annotation;
                    const value = displayValue(cell, Boolean(column.numeric), language);
                    return <td key={column.key} className={column.numeric ? 'col-score' : column.key === 'word' ? 'col-word' : undefined} title={cell?.value}>
                      {link && /^https?:\/\//i.test(link) ? <a href={link} target="_blank" rel="noopener noreferrer">{value}</a> : value}
                    </td>;
                  })}</tr>)}</tbody></table>}
          </div>
          <div className="pagination-bar">
            <FormField className="rows-per-page" label={t('finder.pageSize')}>
              <select className="rows-select" value={pageSize} disabled={isLoading} onChange={e => changePageSize(Number(e.target.value))}>{[25, 50, 100, 200].map(size => <option key={size}>{size}</option>)}</select>
            </FormField>
            <span className="results-summary">{t(result.meta.hasMore ? 'results.more' : 'results.end')}</span>
            <div className="page-controls">
              <button type="button" className="page-btn" disabled={result.meta.page === 1 || isLoading || dirty} onClick={() => submitted && void runSearch(submitted, result.meta.page - 1)}>{t('results.previous')}</button>
              <span>{t('common.page', { page: result.meta.page })}</span>
              <button type="button" className="page-btn" disabled={!result.meta.hasMore || isLoading || dirty} onClick={() => submitted && void runSearch(submitted, result.meta.page + 1)}>{t('results.next')}</button>
            </div>
          </div>
        </> : <div className="results-placeholder" role="status">
          <h2 className="placeholder-title">{t(isLoading ? 'finder.searching' : 'results.readyTitle')}</h2>
          <p>{t(isLoading ? 'results.loadingHelp' : 'results.readyHelp')}</p>
          {!isLoading && <>
            <h3>{t('example.title')}</h3>
            <div className="finder-examples">{examples.map(example =>
              <button type="button" key={example.source} disabled={!bases.length} onClick={example.run}>
                <span>{example.title}<small>{example.source}</small></span><span aria-hidden="true">→</span>
              </button>)}</div>
            <a className="guide-link" href="#about">{t('about.guide')}</a>
          </>}
        </div>}
      </section>
    </div>
    {infoBase && <BaseInfoDialog base={infoBase} onClose={() => setInfoModal(null)} />}
  </>;
}

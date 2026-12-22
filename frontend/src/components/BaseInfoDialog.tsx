import { useEffect, useRef } from 'react';
import type { Base } from '../api';
import { useLanguage } from '../i18n';
import Icon from './Icon';

export default function BaseInfoDialog({ base, onClose }: { base: Base; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { language, t, term } = useLanguage();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="base-dialog" aria-labelledby="base-dialog-title" onCancel={onClose}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog-content" onClick={event => event.stopPropagation()}>
      <header className="dialog-heading"><h2 id="base-dialog-title">{base.label}</h2>
        <button type="button" className="filter-remove" onClick={onClose} aria-label={t('common.close')} autoFocus><Icon name="close" /></button>
      </header>
      <p><strong>{t('common.reference')}:</strong> {base.ref}</p>
      <p><strong>{t('common.words')}:</strong> {base.words.toLocaleString(language)}</p>
      <dl className="dataset-metrics">{base.variables.map(variable => <div key={variable.variable_class}>
        <dt>{term(variable.variable_label)}</dt>
        <dd>{variable.metrics.map(metric => term(metric.metric_label) +
          (metric.min !== undefined && metric.max !== undefined ? ' (' + metric.min + '–' + metric.max + ')' : '')).join(', ')}</dd>
      </div>)}</dl>
      <a className="export-btn" href={base.url} target="_blank" rel="noopener noreferrer">{t('common.publication')}</a>
    </div>
  </dialog>;
}

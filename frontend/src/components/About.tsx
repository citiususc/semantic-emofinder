import { useState } from 'react';
import examples from '../sparql-examples';
import { useLanguage } from '../i18n';
import Icon from './Icon';
import './About.css';

const graphUrl = 'https://raw.githubusercontent.com/citiususc/semantic-emofinder/main/kg/emo-kg.zip';

function QueryExample({ title, query }: { title: string; query: string }) {
  const { t } = useLanguage();
  const [copy, setCopy] = useState<'idle' | 'done' | 'error'>('idle');

  async function copyQuery() {
    try {
      await navigator.clipboard.writeText(query);
      setCopy('done');
    } catch {
      setCopy('error');
    }
  }

  return <details className="query-example" onToggle={() => setCopy('idle')}>
    <summary>{title}</summary>
    <pre><code>{query}</code></pre>
    <div className="example-actions">
      <button type="button" className="button-secondary" onClick={copyQuery}>
        {t('about.copy')}
      </button>
      <span role="status">{copy === 'done' ? t('about.copied') : copy === 'error' ? t('about.copyError') : ''}</span>
    </div>
  </details>;
}

export default function About() {
  const { t } = useLanguage();
  const steps = [
    [t('about.choose'), t('about.bases')],
    [t('about.match'), t('about.text')],
    [t('about.measure'), t('about.conditions')],
    [t('about.combine'), t('about.scope')],
    [t('about.interpret'), t('about.results')],
    [t('about.save'), t('about.export')],
  ];
  return <article className="about">
    <header>
      <h2>{t('about.title')}</h2>
      <p>{t('about.intro')}</p>
    </header>
    <div className="about-layout">
      <section>
        <h3>{t('about.guide')}</h3>
        <ol>{steps.map(([heading, body]) =>
          <li key={heading}><h4>{heading}</h4><p>{body}</p></li>)}</ol>
        <a className="button-primary" href="#finder"><Icon name="search" />{t('about.open')}</a>
      </section>
      <aside>
        <section>
          <h3>{t('about.graph')}</h3>
          <p>{t('about.dump')}</p>
          <a className="button-primary" href={graphUrl}><Icon name="download" />{t('about.download')}</a>
        </section>
        <section>
          <h3>{t('about.ontology')}</h3>
          <p>{t('about.ontologyInfo')}</p>
          <a className="guide-link" href="https://citiususc.github.io/emolex/OnToology/ontology/emolex.ttl/documentation/index-en.html"
            target="_blank" rel="noopener noreferrer">{t('about.ontologyLink')}</a>
        </section>
      </aside>
    </div>
    <section className="about-queries">
      <h3>{t('about.console')}</h3>
      <p>{t('about.queries')}</p>
      <QueryExample title={t('about.queryWord')} query={examples.word} />
      <QueryExample title={t('about.queryFilter')} query={examples.filter} />
      <a className="guide-link" href="#sparql">{t('about.openConsole')}</a>
    </section>
  </article>;
}

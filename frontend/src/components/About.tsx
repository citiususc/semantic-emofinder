import { useLanguage } from '../i18n';
import Icon from './Icon';
import './About.css';

const graphUrl = 'https://raw.githubusercontent.com/citiususc/semantic-emofinder/main/kg/emo-kg.zip';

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
          <h3>{t('about.glossary')}</h3>
          <dl>
            <dt>{t('term.Valence')}</dt><dd>{t('about.valence')}</dd>
            <dt>{t('term.Arousal')}</dt><dd>{t('about.arousal')}</dd>
            <dt>{t('term.Mean')}</dt><dd>{t('about.mean')}</dd>
            <dt>{t('term.Standard Deviation')}</dt><dd>{t('about.deviation')}</dd>
          </dl>
        </section>
        <section>
          <h3>{t('about.console')}</h3>
          <p>{t('about.queries')}</p>
          <a className="guide-link" href="#sparql">{t('about.openConsole')}</a>
        </section>
      </aside>
    </div>
  </article>;
}

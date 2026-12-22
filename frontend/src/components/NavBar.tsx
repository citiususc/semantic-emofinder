import './NavBar.css';
import { useLanguage } from '../i18n';

export const views = ['finder', 'assistant', 'databases', 'about', 'sparql'] as const;
export type View = typeof views[number];

export default function NavBar({ view }: { view: View }) {
  const { language, setLanguage, t } = useLanguage();
  const labels = {
    finder: t('nav.finder'), assistant: t('nav.assistant'), databases: t('nav.datasets'),
    about: t('nav.about'), sparql: 'SPARQL',
  };
  return <header className="app-header">
    <div className="header-left">
      <a className="brand" href="#finder">
        <img src={import.meta.env.BASE_URL + 'logo.png'} alt="" className="brand-logo" />
        <h1 className="brand-name">Semantic emoFinder</h1>
      </a>
      <nav className="main-nav" aria-label={t('nav.main')}>
        {views.map(item =>
          <a key={item} href={'#' + item} className={'nav-link' + (view === item ? ' is-active' : '')}
            aria-current={view === item ? 'page' : undefined}>{labels[item]}</a>)}
      </nav>
    </div>
    <div className="lang-switch" role="group" aria-label={t('language.label')}>
      {(['es', 'en'] as const).map(item => <button key={item} type="button"
        className={'lang-btn' + (language === item ? ' is-active' : '')}
        lang={item} aria-label={item === 'es' ? 'Español' : 'English'}
        aria-pressed={language === item} onClick={() => setLanguage(item)}>{item.toUpperCase()}</button>)}
    </div>
  </header>;
}

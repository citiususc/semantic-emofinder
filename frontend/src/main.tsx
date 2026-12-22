import './design.css';
import './index.css';
import React, { lazy, Suspense, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import Assistant from './components/Assistant';
import Finder from './components/Finder';
import Footer from './components/Footer';
import About from './components/About';
import NavBar, { views, type View } from './components/NavBar';
import Databases from "./components/Databases";
import { LanguageProvider, useLanguage } from './i18n';
const Sparql = lazy(() => import('./components/Sparql'));


function currentView(): View {
    return views.find(view => window.location.hash === `#${view}`) ?? 'finder';
}

function App() {
    const { t } = useLanguage();
    const [view, setView] = useState(currentView);
    useEffect(() => {
        const navigate = () => setView(currentView());
        window.addEventListener('hashchange', navigate);
        return () => window.removeEventListener('hashchange', navigate);
    }, []);
    useEffect(() => {
        window.scrollTo(0, 0);
    }, [view]);
    return (
        <div className="app-shell">
            <NavBar view={view} />
            <main className="app-main">
            <section hidden={view !== 'finder'}><Finder /></section>
            <section hidden={view !== 'databases'}><Databases active={view === 'databases'} /></section>
            {view === "sparql" && <Suspense fallback={<p role="status">{t('sparql.loading')}</p>}><Sparql /></Suspense>}
            <section hidden={view !== 'assistant'}><Assistant /></section>
            {view === 'about' && <About />}
            </main>
            <Footer />
        </div>

    );
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <LanguageProvider><App /></LanguageProvider>
  </React.StrictMode>
);

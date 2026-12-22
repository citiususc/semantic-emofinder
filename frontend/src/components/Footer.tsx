import { useLanguage } from '../i18n';
const asset = (name: string) => `${import.meta.env.BASE_URL}${name}`;

export default function Footer() {
  const { t } = useLanguage();
  return <footer className="site-footer">
    <div className="footer-logos">
      <img src={asset('usc.svg')} alt="Universidade de Santiago de Compostela" />
      <img src={asset('urv.png')} alt="Universitat Rovira i Virgili" />
    </div>
    <div className="footer-copy">
      <p>© {new Date().getFullYear()} Universidade de Santiago de Compostela — CiTIUS</p>
      <p className="footer-links"><a href="https://github.com/citiususc/semantic-emofinder" target="_blank" rel="noopener noreferrer">{t('footer.source')}</a><a href="https://github.com/citiususc/semantic-emofinder/issues" target="_blank" rel="noopener noreferrer">{t('footer.feedback')}</a></p>
    </div>
    <div className="footer-logos">
      <img src={asset('citius.png')} alt="CiTIUS" />
      <img src={asset('ipsius.png')} alt="IPsiUS" />
    </div>
  </footer>;
}

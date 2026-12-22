export default function Icon({ name }: { name: 'search' | 'plus' | 'download' | 'close' }) {
  return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'search' && <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>}
    {name === 'plus' && <path d="M12 5v14M5 12h14" />}
    {name === 'download' && <><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></>}
    {name === 'close' && <path d="m6 6 12 12M6 18 18 6" />}
  </svg>;
}

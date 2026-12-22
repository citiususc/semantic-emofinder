// Dataset proposal form
import React, { useEffect, useRef, useState, ChangeEvent, FormEvent } from 'react';
import './Finder.css';
import './Databases.css';
import { apiUrl, responseError } from '../api';
import { useLanguage } from '../i18n';

interface Characteristic {
  id: number;
  name: string;
  min: string;
  max: string;
}

function Databases({ active }: { active: boolean }) {
  const { t, errorText } = useLanguage();
  const [fileName, setFileName] = useState('');
  const [paper, setPaper] = useState('');
  const [url, setUrl] = useState('');
  const [words, setWords] = useState('');
  const [characteristics, setCharacteristics] = useState<Characteristic[]>([
    { id: 1, name: '', min: '', max: '' },
  ]);
  const [error, setError] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  // State for dataset file upload
  const [datasetFile, setDatasetFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successUrl, setSuccessUrl] = useState('');
  const submitting = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const [availability, setAvailability] = useState<'loading' | 'ready' | 'disabled' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setAvailability('loading');
    fetch(apiUrl('health'), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const health = await response.json();
        if (!controller.signal.aborted) setAvailability(health.uploadsConfigured ? 'ready' : 'disabled');
      })
      .catch(() => { if (!controller.signal.aborted) setAvailability('error'); });
    return () => controller.abort();
  }, [active, attempt]);

  const handleAddCharacteristic = () => {
    setCharacteristics(prev => [
      ...prev,
      { id: Math.max(0, ...prev.map(c => c.id)) + 1, name: '', min: '', max: '' },
    ]);
  };

  const handleRemoveCharacteristic = (id: number) => {
    setCharacteristics(prev => prev.filter(c => c.id !== id));
  };

  const handleCharacteristicChange = (
    id: number,
    field: keyof Omit<Characteristic, 'id'>,
    value: string
  ) => {
    setCharacteristics(prev =>
      prev.map(c => (c.id === id ? { ...c, [field]: value } : c))
    );
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    setDatasetFile(file || null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting.current || availability !== 'ready') return;
    setError(''); setSuccessUrl('');
    if (!contactName || !contactEmail || !fileName || !paper || !url || !words || !datasetFile) {
      setError('errors.required');
      return;
    }
    if (datasetFile.size > 1_000_000) { setError('errors.fileSize'); return; }
    if (!/\.(csv|json)$/i.test(datasetFile.name)) { setError('errors.fileType'); return; }
    if (characteristics.some(c => !c.name.trim() && (c.min || c.max))) {
      setError('server.characteristicName'); return;
    }
    if (characteristics.some(c => c.min !== '' && c.max !== '' && Number(c.min) > Number(c.max))) {
      setError('errors.range'); return;
    }
    // Build FormData for multipart upload
    const form = new FormData();
    form.append('contactName', contactName);
    form.append('contactEmail', contactEmail);
    form.append('fileName', fileName);
    form.append('paper', paper);
    form.append('url', url);
    form.append('words', words);
    form.append('datasetFile', datasetFile);
    characteristics
      .filter(c => c.name.trim())
      .forEach((c, i) => {
        form.append(`characteristics[${i}].name`, c.name);
        form.append(`characteristics[${i}].min`, c.min);
        form.append(`characteristics[${i}].max`, c.max);
      });
    submitting.current = true; setIsSubmitting(true);
    try {
      const response = await fetch(apiUrl('create-issue'), {
        method: 'POST',
        body: form,
      });
      if (!response.ok) {
        setError(await responseError(response));
        return;
      }
      const data = await response.json();
      setSuccessUrl(data.url);
      // Reset form
      setContactName(''); setContactEmail('');
      setFileName(''); setPaper(''); setUrl(''); setWords('');
      setDatasetFile(null);
      if (fileInput.current) fileInput.current.value = '';
      setCharacteristics([{ id: 1, name: '', min: '', max: '' }]);
      setError('');
    } catch (err) {
      setError('errors.connection');
    } finally {
      submitting.current = false; setIsSubmitting(false);
    }
  };

  return (
    <div className="upload-container">
      <h2 className="upload-title">{t('upload.title')}</h2>
      <p>{t('upload.intro')}</p>
      <p>{t('upload.privacy')}</p>
      {successUrl && <p role="status">{t('upload.success')} <a href={successUrl} target="_blank" rel="noopener noreferrer">{t('upload.view')}</a></p>}
      {availability === 'loading' && <p role="status">{t('upload.checking')}</p>}
      {(availability === 'disabled' || availability === 'error') && <p role="status">
        {t(availability === 'disabled' ? 'server.uploadsNotConfigured' : 'errors.connection')}{' '}
        <button type="button" className="reset-link" onClick={() => setAttempt(n => n + 1)}>{t('common.retry')}</button>
      </p>}
      <form hidden={availability !== 'ready'} onSubmit={handleSubmit} className="upload-form">
        <fieldset disabled={isSubmitting} className="upload-fields">
        <div className="form-group">
          <label htmlFor="contact-name">{t('upload.contactName')}</label>
          <input
            id="contact-name" maxLength={200}
            type="text"
            value={contactName}
            onChange={e => setContactName(e.target.value)}
            className="input"
            placeholder={t('upload.namePlaceholder')}
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="contact-email">{t('upload.contactEmail')}</label>
          <input
            id="contact-email" maxLength={254}
            type="email"
            value={contactEmail}
            onChange={e => setContactEmail(e.target.value)}
            className="input"
            placeholder={t('upload.emailPlaceholder')}
            required
          />
        </div>
        {error && <div className="error-text" role="alert">{errorText(error)}</div>}
        <div className="form-group">
          <label htmlFor="dataset-name">{t('upload.datasetName')}</label>
          <input
            id="dataset-name" maxLength={200}
            type="text"
            value={fileName}
            onChange={e => setFileName(e.target.value)}
            className="input"
            placeholder={t('upload.datasetPlaceholder')}
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="dataset-paper">{t('upload.paper')}</label>
          <input
            id="dataset-paper" maxLength={2000}
            type="text"
            value={paper}
            onChange={e => setPaper(e.target.value)}
            className="input"
            placeholder={t('upload.paperPlaceholder')}
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="dataset-url">{t('upload.url')}</label>
          <input
            id="dataset-url" maxLength={2000}
            type="url"
            value={url}
            onChange={e => setUrl(e.target.value)}
            className="input"
            placeholder="https://doi.org/..."
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="dataset-words">{t('upload.wordCount')}</label>
          <input
            id="dataset-words"
            type="number"
            value={words}
            onChange={e => setWords(e.target.value)}
            className="input"
            placeholder={t('upload.wordsPlaceholder')}
            required
            min="1"
          />
        </div>
        <div className="form-group">
          <label id="dataset-file-label" htmlFor="dataset-file">{t('upload.file')}</label>
          <div className="file-picker">
            <button type="button" className="file-picker-button" aria-labelledby="dataset-file-label dataset-file-button" aria-describedby="dataset-file-status" onClick={() => fileInput.current?.click()}><span id="dataset-file-button">{t('upload.chooseFile')}</span></button>
            <span id="dataset-file-status" role="status">{datasetFile?.name || t('upload.noFile')}</span>
          </div>
          <input
            id="dataset-file"
            type="file"
            ref={fileInput}
            accept=".csv,.json,text/csv,application/json"
            onChange={handleFileChange}
            hidden
          />
        </div>
        <h3>{t('upload.ranges')}</h3>
        {characteristics.map(c => (
          <div key={c.id} className="char-row">
            <input
              type="text"
              value={c.name}
              onChange={e => handleCharacteristicChange(c.id, 'name', e.target.value)}
              className="input char-name"
              placeholder={t('upload.characteristicName')}
              aria-label={t('upload.characteristicName')}
              maxLength={200}
              required={Boolean(c.min || c.max)}
            />
            <input
              type="number"
              step="any"
              value={c.min}
              onChange={e => handleCharacteristicChange(c.id, 'min', e.target.value)}
              className="input char-range"
              placeholder={t('upload.min')}
              aria-label={t('upload.minimum')}
            />
            <input
              type="number"
              step="any"
              value={c.max}
              onChange={e => handleCharacteristicChange(c.id, 'max', e.target.value)}
              className="input char-range"
              placeholder={t('upload.max')}
              aria-label={t('upload.maximum')}
            />
            <button type="button" onClick={() => handleRemoveCharacteristic(c.id)} className="remove-button" aria-label={t('upload.remove')}>
              ✕
            </button>
          </div>
        ))}
        <button type="button" disabled={characteristics.length >= 50} onClick={handleAddCharacteristic} className="add-button" aria-label={t('upload.add')}>
          {t('upload.add')}
        </button>
        {characteristics.length >= 50 && <p role="status">{t('server.characteristicLimit')}</p>}
        <button type="submit" className="button-primary" disabled={isSubmitting}>
          {t(isSubmitting ? 'upload.sending' : 'upload.send')}
        </button>
        </fieldset>
      </form>
    </div>
  );
}

export default Databases;

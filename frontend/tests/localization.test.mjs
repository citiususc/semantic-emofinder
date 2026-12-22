import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { translate, translateMessage, localizeColumn, translateWidgetText } from '../src/localization.mjs';
import { buildCsv, displayValue } from '../src/results.mjs';
const read = path => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), 'utf8'));
const messages = { en: read('../src/locales/en.json'), es: read('../src/locales/es.json') };
const t = language => (key, values) => translate(messages, language, key, values);

test('both languages cover identical keys, placeholders and every catalogue characteristic', () => {
  assert.deepEqual(Object.keys(messages.en).sort(), Object.keys(messages.es).sort());
  for (const key of Object.keys(messages.en)) {
    assert.ok(messages.en[key].trim() && messages.es[key].trim(), key);
    assert.deepEqual((messages.en[key].match(/\{\w+\}/g) || []).sort(), (messages.es[key].match(/\{\w+\}/g) || []).sort(), key);
  }
  const catalogue = read('../../backend/catalog.json');
  for (const base of catalogue) for (const variable of base.variables) {
    assert.ok(messages.en['term.' + variable.variable_label]);
    for (const metric of variable.metrics) assert.ok(messages.en['term.' + metric.metric_label]);
  }
});
test('all literal translation keys used by components exist', () => {
  const files = ['../src/components/Assistant.tsx', '../src/components/BaseInfoDialog.tsx', '../src/components/About.tsx', '../src/main.tsx', '../src/components/NavBar.tsx', '../src/components/Finder.tsx', '../src/components/Databases.tsx', '../src/components/Footer.tsx', '../src/components/Sparql.tsx'];
  for (const file of files) {
    const source = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const [, key] of source.matchAll(/\bt\('([^']+)'/g)) assert.ok(key in messages.en, `${file}: ${key}`);
  }
});
test('interpolation leaves user input and scientific identifiers unchanged', () => {
  assert.equal(t('en')('bases.selected', { count: 2, total: 18 }), '2 of 18');
  assert.equal(t('es')('finder.unavailable', { name: 'emolex:Arousal' }), 'No disponible: emolex:Arousal');
  assert.equal(t('en')('summary.text', { text: 'niño "alegre"' }), 'Text: niño "alegre"');
});
test('existing server errors can switch language without another request', () => {
  assert.equal(translateMessage(messages, 'en', 'El archivo supera el límite de 1 MB.'), 'The file exceeds the 1 MB limit.');
  assert.equal(translateMessage(messages, 'es', 'The file exceeds the 1 MB limit.'), 'El archivo supera el límite de 1 MB.');
  assert.equal(translateMessage(messages, 'en', 'Value error, Introduce al menos una palabra en la lista.'), 'Enter at least one word in the list.');
  const server = read('../../backend/error_messages.json');
  for (const [english, code] of Object.entries(server)) {
    assert.equal(messages.en[code], english, code);
    assert.ok(messages.es[code], code);
    assert.equal(translateMessage(messages, 'es', english), messages.es[code], code);
  }
});
test('column localization translates CSV headers without changing raw values or keys', () => {
  const original = { key: 'ferre_2012__arousal_mean', label: 'Ferré 2012 · Arousal · Mean', baseLabel: 'Ferré 2012', characteristicLabel: 'Arousal', metricLabel: 'Mean', numeric: true };
  const spanish = localizeColumn(original, t('es'));
  assert.equal(spanish.label, 'Ferré 2012 · Activación · Media');
  assert.equal(spanish.key, original.key);
  assert.equal(original.characteristicLabel, 'Arousal');
  const row = { word: { type: 'literal', value: 'alegría' }, [original.key]: { type: 'literal', value: '6.79123456789' } };
  const csv = buildCsv([localizeColumn({ key: 'word', label: 'Palabra' }, t('en')), spanish], [row]);
  assert.ok(csv.startsWith('"Word","Ferré 2012 · Activación · Media"'));
  assert.ok(csv.includes('"alegría","6.79123456789"'));
  assert.equal(localizeColumn({ ...original, characteristicLabel: 'New scientific term' }, t('es')).characteristicLabel, 'New scientific term');
});
test('numeric presentation follows the language without modifying original data', () => {
  const cell = { type: 'literal', value: '6.79123456789' };
  assert.equal(displayValue(cell, true, 'en'), '6.79');
  assert.equal(displayValue(cell, true, 'es'), '6,79');
  assert.equal(cell.value, '6.79123456789');
});
test('console control labels and dynamic summaries switch in both directions', () => {
  assert.equal(translateWidgetText('Run query', t('es')), 'Ejecutar consulta');
  assert.equal(translateWidgetText('Ejecutar consulta', t('en')), 'Run query');
  assert.equal(translateWidgetText('100 results in 0.4 seconds', t('es')), '100 resultados en 0.4 segundos');
  assert.equal(translateWidgetText('100 resultados en 0.4 segundos', t('en')), '100 results in 0.4 seconds');
  assert.equal(translateWidgetText('Showing 1 to 50 of 100 entries', t('es')), 'Mostrando 1 a 50 de 100 registros');
});

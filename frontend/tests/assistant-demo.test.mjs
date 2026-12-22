import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { continuationPrompts, findPreparedContinuation, findPreparedExample } from '../src/assistant-demo.mjs';

const read = path => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), 'utf8'));
const examples = read('../src/assistant-examples.json');
const catalog = read('../../backend/catalog.json');
const languages = { es: read('../src/locales/es.json'), en: read('../src/locales/en.json') };

test('only complete prepared requests resolve to a demo in either language', () => {
  for (const example of examples) for (const language of ['es', 'en']) {
    assert.equal(findPreparedExample(examples, example.prompt[language]), example);
    assert.equal(findPreparedExample(examples, '  ' + example.prompt[language].toUpperCase().replaceAll(' ', String.fromCharCode(10)) + '.  '), example);
  }
  for (const request of ['', '  ', 'Compara la valencia de fuego y bosque', 'Busca palabras con valencia mayor que 8 y activación menor que 3', 'Quiero una consulta distinta sobre valencia']) {
    assert.equal(findPreparedExample(examples, request), undefined);
  }
});

test('each example uses real catalogue sources, characteristics and supported measures', () => {
  assert.equal(new Set(examples.map(example => example.id)).size, 3);
  for (const example of examples) {
    for (const language of ['es', 'en']) {
      assert.ok(example.prompt[language] && example.meta[language] && example.mapping[language] && example.answer[language]);
      assert.ok(example.criteria[language].length);
    }
    for (const column of example.columns) {
      for (const language of ['es', 'en']) {
        assert.ok(languages[language][column.labelKey], column.labelKey);
        if (column.metricKey) assert.ok(languages[language][column.metricKey]);
      }
      if (!column.baseLabel) continue;
      const base = catalog.find(base => base.label === column.baseLabel);
      assert.ok(base, column.baseLabel);
      const characteristic = column.labelKey.replace('term.', '');
      const variable = base.variables.find(variable => variable.variable_label === characteristic);
      assert.ok(variable, base.label + ': ' + characteristic);
      if (column.metricKey) assert.ok(variable.metrics.some(metric => metric.metric_label === column.metricKey.replace('term.', '')));
    }
  }
});

test('illustrative rows match their example thresholds and preserve missing observations', () => {
  const emotional = examples.find(example => example.id === 'emotion');
  for (const row of emotional.rows) assert.ok(row.valMedia > 7 && row.actMedia < 3);
  const acquisition = examples.find(example => example.id === 'acquisition');
  for (const row of acquisition.rows) assert.ok(row.concMedia >= 6 && row.edadMedia < 6);
  const comparison = examples.find(example => example.id === 'comparison');
  assert.deepEqual(comparison.rows.map(row => row.word).sort(), ['alegría', 'amor', 'calma']);
  assert.equal(comparison.rows.find(row => row.word === 'amor').hinoMean, null);
  for (const example of examples) for (const row of example.rows) for (const column of example.columns) {
    assert.ok(Object.hasOwn(row, column.key));
    if (column.numeric && row[column.key] !== null) assert.ok(Number.isFinite(row[column.key]));
  }
});

test('prepared continuations require an immediately preceding known example', () => {
  for (const example of examples) for (const language of ['es', 'en']) {
    assert.deepEqual(findPreparedContinuation(examples, continuationPrompts[language], { exampleId: example.id }), { exampleId: example.id, rowLimit: 2 });
    assert.equal(findPreparedContinuation(examples, continuationPrompts[language], undefined), undefined);
    assert.equal(findPreparedContinuation(examples, continuationPrompts[language], { exampleId: null }), undefined);
    assert.equal(findPreparedContinuation(examples, continuationPrompts[language], { exampleId: 'unknown' }), undefined);
  }
  assert.equal(findPreparedContinuation(examples, 'Muéstrame solo tres palabras', { exampleId: 'emotion' }), undefined);
  assert.equal(findPreparedContinuation(examples, 'Show me words about fear', { exampleId: 'emotion' }), undefined);
});

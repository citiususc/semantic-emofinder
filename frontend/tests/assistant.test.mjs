import test from 'node:test';
import assert from 'node:assert/strict';
import { historyFor, resultColumns } from '../src/assistant.mjs';

test('only the last eight answered questions and plans leave the browser', () => {
  const turns = Array.from({ length: 10 }, (_, i) => ({
    text: String(i), answer: { plan: { explanation: 'ok' }, rows: [{ word: 'private' }] },
  }));
  const history = historyFor([...turns, { error: 'failed' }, { text: 'pending' }]);
  assert.equal(history.length, 8);
  assert.deepEqual(history[0], { text: '2', plan: { explanation: 'ok' } });
  assert.equal(history.at(-1).text, '9');
});

test('numeric sorting depends on RDF datatypes, including optional values', () => {
  const columns = resultColumns(['word', 'rating', 'empty'], [{}, {
    word: { value: '003' }, rating: { value: '7.123', datatype: 'http://www.w3.org/2001/XMLSchema#decimal' },
  }]);
  assert.deepEqual(columns.map(c => c.numeric), [false, true, false]);
});

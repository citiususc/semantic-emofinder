import test from 'node:test';
import assert from 'node:assert/strict';
import { displayValue, compareCells, buildCsv } from '../src/results.mjs';
const cell = value => ({ type: 'literal', value });
test('display rounding preserves source precision and numeric-looking words', () => {
  const number = cell('1.23456789');
  assert.equal(displayValue(number, true), '1,23'); assert.equal(number.value, '1.23456789');
  assert.equal(displayValue(cell('001'), false), '001'); assert.equal(displayValue(cell('0'), true), '0');
});
test('CSV preserves precision, escapes quotes and handles sparse rows', () => {
  const csv = buildCsv([{ key: 'word', label: 'Palabra' }, { key: 'mean', label: 'Media', numeric: true }], [
    { word: cell('una "palabra"'), mean: cell('1.23456789') }, { word: cell('otra') },
  ]);
  assert.equal(csv, '"Palabra","Media"\r\n"una ""palabra""","1.23456789"\r\n"otra",""');
});
test('CSV protects text formulas without changing negative numeric measurements', () => {
  assert.equal(buildCsv([{ key: 'text', label: 'Texto' }, { key: 'number', label: 'Número', numeric: true }], [{ text: cell('=1+1'), number: cell('-1.25') }]), '"Texto","Número"\r\n"\'=1+1","-1.25"');
});
test('sort compares whole numbers and places missing data last in ascending order', () => {
  assert.ok(compareCells(cell('10'), cell('2'), true) > 0);
  assert.ok(compareCells(undefined, cell('0'), true) > 0);
  assert.equal(displayValue({ ...cell('1 | 2'), values: ['1', '2'] }, true), '1 | 2');
});

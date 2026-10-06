import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, toCsv } from '../src/csv.js';

test('parses a header row into objects keyed by lowercased trimmed header', () => {
  const rows = parseCsv('First_Name, Last_Name ,domain\nAda,Quill,acme.example\n');
  assert.deepEqual(rows, [{ first_name: 'Ada', last_name: 'Quill', domain: 'acme.example' }]);
});

test('handles quoted fields with commas, escaped quotes and CRLF', () => {
  const rows = parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n');
  assert.deepEqual(rows, [{ a: 'x, y', b: 'he said "hi"' }]);
});

test('skips blank lines', () => {
  assert.equal(parseCsv('a\n1\n\n2\n').length, 2);
});

test('toCsv round-trips, quoting only when needed', () => {
  const rows = [{ a: 'x, y', b: 'plain' }, { a: 'q"q', b: '' }];
  const text = toCsv(rows, ['a', 'b']);
  assert.equal(text, 'a,b\n"x, y",plain\n"q""q",\n');
  assert.deepEqual(parseCsv(text), rows);
});

test('toCsv writes the header even with zero rows', () => {
  assert.equal(toCsv([], ['a', 'b']), 'a,b\n');
});

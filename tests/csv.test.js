import test from 'node:test';
import assert from 'node:assert/strict';
import { asNumber, columnProfile, csvExport, detectDelimiter, isBlank, jsonExport, LIMITS, parseCSV, safeCell, summarize, viewRows } from '../src/csv.js';
import { DEMO } from '../src/demo.js';

test('UTF-8 BOM, escaped quotes, CRLF and embedded CSV newlines', () => {
  const csv = '\uFEFFid,desc,city\r\n1,"a,b","Монреаль"\r\n2,"line one\r\nline two","A ""quote"""\r\n';
  const d = parseCSV(csv);
  assert.deepEqual(d.columns.map(c => c.label), ['id', 'desc', 'city']);
  assert.deepEqual(d.rows.map(row => row.values), [['1', 'a,b', 'Монреаль'], ['2', 'line one\r\nline two', 'A "quote"']]);
  assert.deepEqual(d.rows.map(row => row.line), [2, 3]);
});
test('embedded newlines maintain source line numbers', () => {
  assert.deepEqual(parseCSV('x\r\n"a\nb"\r\n\r\n"c"\n').rows.map(row => row.line), [2, 5]);
});
test('supports CR, LF and CRLF record boundaries consecutively', () => {
  assert.deepEqual(parseCSV('n\r1\n2\r\n3').rows.map(row => row.values[0]), ['1', '2', '3']);
});
test('auto-detect considers quoted separators and ragged rows', () => {
  assert.equal(detectDelimiter('a;b;"x,y"\n2;y;"a,b"\n3;g'), ';');
  assert.equal(detectDelimiter('a\tb\tc\n1\t2\t3'), '\t');
  assert.equal(detectDelimiter('a|b\n1|2'), '|');
  assert.equal(detectDelimiter('"a;b"\n"1;2"'), ',');
});
test('explicit delimiter and headerless mode', () => {
  const d = parseCSV('first\tsecond\n3\t4', { delimiter: 'tab', hasHeader: false });
  assert.equal(d.rows.length, 2);
  assert.deepEqual(d.columns.map(c => c.label), ['Column 1', 'Column 2']);
  assert.deepEqual(d.rows[0].values, ['first', 'second']);
});
test('blank physical records skip; explicit all-empty records preserve rows', () => {
  const d = parseCSV('a,b\n\n,\n"",\n" ",\n');
  assert.equal(d.rows.length, 3);
  assert.equal(d.rows[1].duplicate, true);
  assert.equal(d.rows[2].duplicate, false);
  assert.deepEqual(summarize(d.rows), { rows: 3, emptyRows: 3, emptyCells: 6, duplicates: 1, uneven: 0 });
});
test('pads ragged records and retains extra columns', () => {
  const d = parseCSV('id,name\n1\n2,x,extra');
  assert.equal(d.columns[2].label, 'Column 3');
  assert.equal(d.expectedWidth, 2);
  assert.equal(d.rows[0].actualWidth, 1);
  assert.deepEqual(d.rows[0].values, ['1', '', '']);
  assert.equal(d.rows[1].actualWidth, 3);
  assert.equal(d.rows[1].uneven, true);
});
test('disambiguates repeated or generated headers deterministically', () => {
  const d = parseCSV('x,,x,x (2),Column 2,__proto__\na,b,c,d,e,f');
  assert.deepEqual(d.columns.map(c => c.label), ['x', 'Column 2', 'x (2)', 'x (2) (2)', 'Column 2 (2)', '__proto__']);
  const e = JSON.parse(jsonExport(d.columns, d.rows));
  assert.deepEqual(e.rows, [['a', 'b', 'c', 'd', 'e', 'f']]);
});
test('header-only files are valid and empty files are rejected', () => {
  assert.equal(parseCSV('a,b\n').rows.length, 0);
  assert.throws(() => parseCSV('\r\n\n'), { code: 'CSV_EMPTY' });
});
test('rejects unclosed quotes, unexpected trailing text, and nonstandard delimiter', () => {
  assert.throws(() => parseCSV('a\n"open'), /Line 2: The quoted/);
  assert.throws(() => parseCSV('a\n"closed"junk'), /after a closing quote/);
  assert.throws(() => parseCSV('a\nfoo"bar'), /quote inside an unquoted field/);
  assert.throws(() => parseCSV('a\u001fb', { delimiter: '\u001f' }), /supported delimiter/);
});
test('limits data rows, columns, individual fields and UTF-8 bytes', () => {
  assert.throws(() => parseCSV('name\n' + 'x\n'.repeat(LIMITS.rows + 1)), { code: 'LIMIT_ROWS' });
  assert.throws(() => parseCSV(','.repeat(LIMITS.columns)), { code: 'LIMIT_COLUMNS' });
  assert.throws(() => parseCSV('x'.repeat(LIMITS.field + 1)), { code: 'LIMIT_FIELD' });
  assert.throws(() => parseCSV('ø'.repeat(LIMITS.bytes / 2 + 1)), { code: 'LIMIT_BYTES' });
});
test('limits expanded grid size even with few actual cells', () => {
  const dense = 'h' + ','.repeat(127);
  assert.throws(() => parseCSV(dense + '\n' + 'x\n'.repeat(4000)), { code: 'LIMIT_CELLS' });
});
test('combined search, missing data and duplicate filters use global input flags', () => {
  const d = parseCSV('code,city,tally\na,Омск,10\nb,Пермь,\na,Омск,10\nc,Омск');
  assert.deepEqual(viewRows(d, { needle: ' оМс ', column: 1, quality: 'uneven' }).map(r => r.id), [3]);
  assert.deepEqual(viewRows(d, { needle: 'омск', quality: 'duplicate' }).map(r => r.id), [2]);
  assert.deepEqual(viewRows(d, { quality: 'empty' }).map(r => r.id), [1, 3]);
  assert.deepEqual(viewRows(d, { quality: 'clean' }).map(r => r.id), [0]);
  assert.equal(viewRows(d, { quality: 'toString' }).length, 4);
});
test('numeric sorting is stable and blanks sort last both ways', () => {
  const d = parseCSV('name,num\na,16\nb,2\nc,\nd,-3\ne,2');
  assert.deepEqual(viewRows(d, { sortIndex: 1 }).map(r => r.id), [3, 1, 4, 0, 2]);
  assert.deepEqual(viewRows(d, { sortIndex: 1, direction: -1 }).map(r => r.id), [0, 1, 4, 3, 2]);
  assert.deepEqual(d.rows.map(r => r.id), [0, 1, 2, 3, 4]);
});
test('text sorting treats ticket numbers naturally', () => {
  const d = parseCSV('id\nTicket-11\nticket-2\nTicket-1');
  assert.deepEqual(viewRows(d, { sortIndex: 0 }).map(r => r.id), [2, 1, 0]);
});
test('numeric coercion is strict, finite, and whitespace-aware', () => {
  assert.equal(asNumber(' +1.25e2 '), 125);
  assert.equal(asNumber('-.5'), -.5);
  for (const bad of ['', ' ', '0x11', '1e500', '1,2', '$2', 'NaN', 'Infinity']) assert.equal(asNumber(bad), null);
  assert.equal(isBlank('\r\n\u00A0'), true);
});
test('numeric profile is filtered, bins sum to non-blank observations', () => {
  const d = parseCSV('label,x\nkeep,2\nkeep,4\nkeep,6\nkeep,\ndrop,100');
  const p = columnProfile(viewRows(d, { needle: 'keep', column: 0 }), 1);
  assert.equal(p.kind, 'number');
  assert.equal(p.min, 2);
  assert.equal(p.max, 6);
  assert.equal(p.mean, 4);
  assert.equal(p.empty, 1);
  assert.equal(p.unique, 3);
  assert.equal(p.bars.reduce((sum, b) => sum + b.count, 0), 3);
});
test('constant, empty and huge numeric profiles stay finite', () => {
  assert.equal(columnProfile(parseCSV('x\n4\n4\n4').rows, 0).bars.length, 1);
  assert.equal(columnProfile(parseCSV('x\n""\n" "').rows, 0).kind, 'empty');
  const d = parseCSV('x\n-1.6e308\n1.6e308\n1.6e308');
  const p = columnProfile(d.rows, 0);
  assert.ok(Number.isFinite(p.mean));
  assert.ok(p.bars.every(bin => Number.isFinite(bin.from) && Number.isFinite(bin.to)));
  assert.equal(p.bars.reduce((sum, b) => sum + b.count, 0), 3);
});
test('mixed profile includes real top counts, not display placeholders', () => {
  const d = parseCSV('x\na\na\n5\nb\n""');
  const p = columnProfile(d.rows, 0);
  assert.equal(p.kind, 'mixed');
  assert.equal(p.empty, 1);
  assert.equal(p.numeric, 1);
  assert.deepEqual(p.bars[0], { label: 'a', count: 2 });
  const many = parseCSV('x\na\nb\nc\nd\ne\nf\ng\nh\ni');
  assert.deepEqual(columnProfile(many.rows, 0).bars.at(-1), { label: 'Other values', count: 2, other: true });
});
test('formula protections handle ASCII, fullwidth, leading controls and whitespace', () => {
  for (const risky of ['=1+2', '+2', '-5', '@SUM(1)', '\ttext', '\rtext', '\ntext', ' \t=2', '\u0000 @x', '\u200b+12', '\u00a0＝1']) {
    assert.equal(safeCell(risky), "'" + risky);
  }
  for (const plain of ['hello', 'a=b', 'safe\n=4', '', "'=1"]) assert.equal(safeCell(plain), plain);
});
test('CSV export quotes embedded commas/newlines and transforms risky headers/cells', () => {
  const d = parseCSV('=id,notes\n"\t=9","a,""b""\nc"\n8,plain');
  const out = csvExport(d.columns, d.rows.slice(0, 1));
  assert.equal(out[0], '\uFEFF');
  const back = parseCSV(out);
  assert.deepEqual(back.columns.map(c => c.label), ["'=id", 'notes']);
  assert.deepEqual(back.rows.map(row => row.values), [["'\t=9", 'a,"b"\nc']]);
  assert.deepEqual(JSON.parse(jsonExport(d.columns, d.rows.slice(0, 1))), { columns: ['=id', 'notes'], rows: [['\t=9', 'a,"b"\nc']] });
});
test('synthetic sample checks all supported quality dimensions', () => {
  const d = parseCSV(DEMO);
  assert.deepEqual(summarize(d.rows), { rows: 73, emptyCells: 5, emptyRows: 5, duplicates: 2, uneven: 1 });
  assert.equal(d.columns.length, 7);
  assert.equal(columnProfile(d.rows, 4).kind, 'number');
});

test('compensated profile mean keeps small residuals and constant extreme values stable', () => {
  const d = parseCSV('x\n1e100\n1\n-1e100');
  assert.ok(Math.abs(columnProfile(d.rows, 0).mean - 1 / 3) < 1e-15);
  const ceiling = String(Number.MAX_VALUE);
  assert.equal(columnProfile(parseCSV(['x', ceiling, ceiling, ceiling].join('\n')).rows, 0).mean, Number.MAX_VALUE);
});
test('neutralizes separator directives and always quotes fields in generated comma CSV', () => {
  const d = parseCSV('SeP=;\nplain;=danger', { delimiter: 'comma' });
  assert.equal(csvExport(d.columns, d.rows), '\uFEFF"\'SeP=;"\r\n"plain;=danger"\r\n');
  assert.equal(safeCell('   SEP=|'), "'   SEP=|");
  assert.equal(safeCell('separator=value'), 'separator=value');
});

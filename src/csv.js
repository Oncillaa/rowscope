export const LIMITS = Object.freeze({
  bytes: 5 * 1024 * 1024,
  rows: 20_000,
  columns: 128,
  cells: 500_000,
  field: 20_000,
});
export const DELIMITERS = Object.freeze({ comma: ',', semicolon: ';', tab: '\t', pipe: '|' });

export class CsvError extends Error {
  constructor(message, code = 'CSV_INVALID') {
    super(message);
    this.name = 'CsvError';
    this.code = code;
  }
}

function newlineLength(text, index) {
  return text[index] === '\r' && text[index + 1] === '\n' ? 2 : 1;
}

// Delimiter sniffing uses only a short sample and ignores separators inside quotes.
export function detectDelimiter(text) {
  const candidates = Object.values(DELIMITERS);
  const widths = candidates.map(() => []);
  const counts = candidates.map(() => 0);
  let inQuotes = false, started = false, rows = 0;
  function finish() {
    if (started) {
      counts.forEach((value, i) => { widths[i].push(value + 1); });
      counts.fill(0);
      started = false;
      rows++;
    }
  }
  for (let i = text[0] === '\uFEFF' ? 1 : 0; i < text.length && i < 128 * 1024 && rows < 24; i++) {
    const ch = text[i];
    if (ch === '"') {
      started = true;
      if (inQuotes && text[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && (ch === '\r' || ch === '\n')) {
      finish();
      i += newlineLength(text, i) - 1;
    } else {
      started = true;
      if (!inQuotes) {
        const c = candidates.indexOf(ch);
        if (c >= 0) counts[c]++;
      }
    }
    if (i === text.length - 1) finish();
  }
  let best = ',', bestScore = 0;
  widths.forEach((all, i) => {
    const frequencies = new Map();
    all.forEach(width => { if (width > 1) frequencies.set(width, (frequencies.get(width) ?? 0) + 1); });
    for (const [width, count] of frequencies) {
      // Prefer consistent record widths; width is only a tie-breaker.
      const score = (count / all.length) * 1000 + count * 5 + Math.min(width, 10) / 10;
      if (score > bestScore) { bestScore = score; best = candidates[i]; }
    }
  });
  return best;
}

export function parseCSV(raw, { delimiter = 'auto', hasHeader = true } = {}) {
  if (typeof raw !== 'string') throw new TypeError('Expected CSV text.');
  const text = raw.replace(/^\uFEFF/, '');
  if (text.length > LIMITS.bytes || new TextEncoder().encode(text).length > LIMITS.bytes) {
    throw new CsvError('CSV exceeds the 5 MiB limit.', 'LIMIT_BYTES');
  }
  const sep = delimiter === 'auto' ? detectDelimiter(text) : (DELIMITERS[delimiter] ?? delimiter);
  if (!Object.values(DELIMITERS).includes(sep)) throw new CsvError('Choose a supported delimiter.');
  const records = [];
  let record = [], field = '', mode = 'start', line = 1, recordLine = 1, touched = false, cellCount = 0;
  const fail = (message, code) => { throw new CsvError(`Line ${line}: ${message}`, code); };
  function append(chars) {
    field += chars;
    if (field.length > LIMITS.field) fail('A field exceeds 20,000 characters.', 'LIMIT_FIELD');
  }
  function finishField() {
    if (record.length === LIMITS.columns) fail('CSV exceeds 128 columns.', 'LIMIT_COLUMNS');
    if (++cellCount > LIMITS.cells + (hasHeader ? LIMITS.columns : 0)) fail('CSV exceeds 500,000 cells.', 'LIMIT_CELLS');
    record.push(field);
    field = '';
    mode = 'start';
  }
  function finishRecord() {
    if (!touched) return;
    if (records.length === LIMITS.rows + Number(hasHeader)) fail('CSV exceeds 20,000 data rows.', 'LIMIT_ROWS');
    finishField();
    records.push({ cells: record, line: recordLine });
    record = [];
    touched = false;
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], lineBreak = ch === '\r' || ch === '\n';
    if (mode === 'quoted') {
      if (ch === '"') {
        if (text[i + 1] === '"') { append('"'); i++; }
        else { mode = 'closed'; }
      } else if (lineBreak) {
        const n = newlineLength(text, i);
        append(text.slice(i, i + n));
        i += n - 1;
        line++;
      } else {
        append(ch);
      }
    } else if (lineBreak) {
      finishRecord();
      i += newlineLength(text, i) - 1;
      recordLine = ++line;
    } else if (ch === sep) {
      touched = true;
      finishField();
    } else if (ch === '"' && mode === 'start') {
      touched = true;
      mode = 'quoted';
    } else if (mode === 'closed') {
      fail('Unexpected character after a closing quote.');
    } else if (ch === '"') {
      fail('A quote inside an unquoted field must be escaped in a quoted field.');
    } else {
      touched = true;
      mode = 'text';
      append(ch);
    }
  }
  if (mode === 'quoted') fail('The quoted field was not closed.');
  finishRecord();
  if (!records.length) throw new CsvError('No CSV records found.', 'CSV_EMPTY');
  const header = hasHeader ? records.shift().cells : [];
  const expectedWidth = header.length || records[0].cells.length;
  const width = records.reduce((max, row) => Math.max(max, row.cells.length), expectedWidth);
  if (width * records.length > LIMITS.cells) {
    throw new CsvError('The expanded grid exceeds 500,000 cells.', 'LIMIT_CELLS');
  }
  const rawHeaders = Array.from({ length: width }, (_, index) => header[index] ?? '');
  const labels = new Set();
  const columns = rawHeaders.map((raw, index) => {
    const generated = !raw.trim();
    const base = generated ? `Column ${index + 1}` : raw.trim();
    let label = base, occurrence = 1;
    while (labels.has(label)) label = `${base} (${++occurrence})`;
    labels.add(label);
    return { index, label, generated, repeated: label !== base };
  });
  const seen = new Set();
  const rows = records.map((row, id) => {
    const { cells } = row, key = JSON.stringify(cells);
    const duplicate = seen.has(key);
    seen.add(key);
    const values = Array.from({ length: width }, (_, col) => cells[col] ?? '');
    return {
      id, values, line: row.line, duplicate, actualWidth: cells.length,
      uneven: cells.length !== expectedWidth,
      empty: values.filter(isBlank).length,
    };
  });
  return { columns, rows, sep, expectedWidth, hasHeader };
}

export const isBlank = value => value.trim() === '';
const NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
export function asNumber(value) {
  const s = value.trim(), n = NUMBER.test(s) ? Number(s) : NaN;
  return Number.isFinite(n) ? n : null;
}

export function summarize(rows) {
  return rows.reduce((acc, row) => {
    acc.rows++;
    acc.emptyCells += row.empty;
    acc.emptyRows += Number(row.empty > 0);
    acc.duplicates += Number(row.duplicate);
    acc.uneven += Number(row.uneven);
    return acc;
  }, { rows: 0, emptyCells: 0, emptyRows: 0, duplicates: 0, uneven: 0 });
}

export function columnProfile(rows, index) {
  let count = 0, empty = 0, numeric = 0, min = Infinity, max = -Infinity;
  const values = new Map();
  const numbers = [];
  for (const row of rows) {
    const original = row.values[index] ?? '';
    if (isBlank(original)) { empty++; continue; }
    count++;
    values.set(original, (values.get(original) ?? 0) + 1);
    const n = asNumber(original);
    if (n !== null) {
      numeric++;
      min = Math.min(min, n);
      max = Math.max(max, n);
      numbers.push(n);
    }
  }
  const kind = !count ? 'empty' : numeric === count ? 'number' : numeric ? 'mixed' : 'text';
  const base = { kind, count, empty, numeric, unique: values.size, bars: [] };
  if (kind !== 'number') {
    const limit = 7;
    const top = [...values].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
    const bars = top.map(([label, count]) => ({ label, count }));
    const remaining = count - bars.reduce((total, bar) => total + bar.count, 0);
    if (remaining > 0) bars.push({ label: 'Other values', count: remaining, other: true });
    return { ...base, bars };
  }
  const barCount = min === max ? 1 : Math.min(8, Math.max(2, Math.ceil(Math.sqrt(numbers.length))));
  const scale = Math.max(Math.abs(min), Math.abs(max)) || 1;
  const lo = min / scale, hi = max / scale;
  const range = hi - lo;
  const bars = Array.from({ length: barCount }, (_, index) => ({
    from: index === 0 ? min : (lo + range * (index / barCount)) * scale,
    to: index === barCount - 1 ? max : (lo + range * ((index + 1) / barCount)) * scale,
    count: 0,
  }));
  let sum = 0, correction = 0;
  for (const n of numbers) {
    // Scale before summing to prevent overflow, and compensate for lost low bits.
    const normalized = n / scale;
    const next = sum + normalized;
    correction += Math.abs(sum) >= Math.abs(normalized)
      ? (sum - next) + normalized
      : (normalized - next) + sum;
    sum = next;
    let index = 0;
    if (barCount > 1 && range) index = Math.max(0, Math.min(barCount - 1, Math.floor(((normalized - lo) / range) * barCount)));
    bars[index].count++;
  }
  const normalizedMean = Math.max(lo, Math.min(hi, (sum + correction) / numeric));
  const mean = min === max ? min : Math.max(min, Math.min(max, normalizedMean * scale));
  return { ...base, min, max, mean, bars };
}

export const QUALITY = Object.freeze(['all', 'empty', 'duplicate', 'uneven', 'clean']);
const QUALITY_MATCH = {
  all: () => true,
  empty: row => row.empty > 0,
  duplicate: row => row.duplicate,
  uneven: row => row.uneven,
  clean: row => !row.empty && !row.duplicate && !row.uneven,
};
const TEXT_COMPARE = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

export function viewRows(dataset, { needle = '', column = -1, quality = 'all', sortIndex = -1, direction = 1, sortKind = '' } = {}) {
  const q = needle.trim().toLowerCase();
  const matchQuality = Object.hasOwn(QUALITY_MATCH, quality) ? QUALITY_MATCH[quality] : QUALITY_MATCH.all;
  const result = dataset.rows.filter(row => matchQuality(row) && (!q || (
    column >= 0 ? (row.values[column] ?? '').toLowerCase().includes(q) : row.values.some(value => value.toLowerCase().includes(q))
  )));
  if (sortIndex < 0 || !dataset.columns[sortIndex]) return result;
  const inferredNumeric = sortKind
    ? sortKind === 'number'
    : dataset.rows.every(r => isBlank(r.values[sortIndex]) || asNumber(r.values[sortIndex]) !== null);
  const sorted = result.map(row => {
    const raw = row.values[sortIndex];
    const value = isBlank(raw) ? null : inferredNumeric ? asNumber(raw) : raw;
    return { row, value };
  });
  sorted.sort((a, b) => {
    if (a.value === null || b.value === null) {
      if (a.value === b.value) return a.row.id - b.row.id;
      return a.value === null ? 1 : -1;
    }
    const compare = inferredNumeric
      ? (a.value < b.value ? -1 : a.value > b.value ? 1 : 0)
      : TEXT_COMPARE(a.value, b.value);
    return direction * compare || a.row.id - b.row.id;
  });
  return sorted.map(item => item.row);
}

// Prevent starting a spreadsheet expression even after leading whitespace or control characters.
export function safeCell(value) {
  const s = String(value);
  const control = /^[\t\r\n]/.test(s);
  // A leading Excel "sep=" directive can override the delimiter for later rows.
  const formulaOrDirective = /^[\s\u0000-\u0020\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]*(?:[=+\-@＝＋－＠]|sep\s*=)/iu.test(s);
  return control || formulaOrDirective ? "'" + s : s;
}
function quote(value) {
  return `"${value.replaceAll('"', '""')}"`;
}
export function csvExport(columns, rows) {
  return '\uFEFF' + [columns.map(col => quote(safeCell(col.label))).join(','), ...rows.map(row =>
    row.values.map(value => quote(safeCell(value))).join(',')
  )].join('\r\n') + '\r\n';
}
export function jsonExport(columns, rows) {
  return JSON.stringify({ columns: columns.map(col => col.label), rows: rows.map(row => row.values) }, null, 2) + '\n';
}

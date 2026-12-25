import { asNumber, columnProfile, csvExport, CsvError, DELIMITERS, isBlank, jsonExport, LIMITS, parseCSV, summarize, viewRows } from './csv.js';
import { DEMO, DEMO_NAME } from './demo.js';
import { localizedError, staticText, word } from './i18n.js';

const $ = id => document.getElementById(id);
const set = (id, value) => { $(id).textContent = value; };
const el = (tag, cls, value) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value !== undefined) node.textContent = value;
  return node;
};

const state = {
  dataset: null, totals: null, view: [], sourceName: '', sourceKind: '',
  needle: '', searchColumn: -1, quality: 'all', sortIndex: -1, direction: 1,
  page: 0, pageSize: 9, profile: 0, selected: new Set(), lang: 'en',
};
const delimiterKey = Object.fromEntries(Object.entries(DELIMITERS).map(([key, sep]) => [sep, key]));
const t = key => word(key, state.lang);
const s = value => staticText(value, state.lang);
const count = n => new Intl.NumberFormat(state.lang === 'ru' ? 'ru' : 'en', { maximumFractionDigits: 0 }).format(n);
const statNumber = n => {
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1e9 || (n && Math.abs(n) < .001)) return n.toExponential(3);
  return new Intl.NumberFormat(state.lang === 'ru' ? 'ru' : 'en', { maximumFractionDigits: 3 }).format(n);
};
const shorten = (value, limit = 160) => (value.length > limit ? `${value.slice(0, limit - 1)}…` : value);

const dynamicIds = new Set([
  'source-kind', 'source-name', 'grid-meta', 'stat-rows', 'stat-columns', 'stat-empty', 'stat-empty-desc', 'stat-duplicate',
  'stat-uneven', 'page-range', 'profile-meta', 'column-kind', 'column-count', 'column-distinct', 'column-empty',
  'chart-name', 'chart-unit', 'chart-note', 'number-min', 'number-mean', 'number-max', 'status', 'toast',
  'search-column', 'profile-column', 'file-choice', 'run-import', 'export-selected-title', 'export-filtered-title', 'export-note',
  'clear-selection', 'language', 'record-title', 'record-detail',
]);
const staticTargets = [];
const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
  acceptNode(node) {
    return node.data.trim() && !node.parentElement.closest('svg') && !dynamicIds.has(node.parentElement.id)
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
  },
});
for (let node; (node = walk.nextNode());) staticTargets.push([node, node.data.trim()]);
const labelTargets = [...document.querySelectorAll('[title], [aria-label], [placeholder]')]
  .filter(node => node.id !== 'language')
  .flatMap(node => ['title', 'aria-label', 'placeholder']
    .filter(name => node.hasAttribute(name)).map(name => [node, name, node.getAttribute(name)]));

let selectedFile = null, loading = false, importAttempt = 0, toastTimer, debounceTimer;
function notify(message) {
  set('status', message);
  set('toast', message);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3200);
}
function pickerOptions() {
  const pick = $('profile-column'), search = $('search-column');
  const options = state.dataset.columns.map(col => new Option(
    shorten(col.generated && state.lang === 'ru' ? col.label.replace(/^Column /, 'Столбец ') : col.label), col.index,
  ));
  pick.replaceChildren(...options.map(option => option.cloneNode(true)));
  search.replaceChildren(new Option(s('All columns'), '-1'), ...options);
  pick.value = state.profile;
  search.value = state.searchColumn;
}
function applyLanguage(lang) {
  state.lang = lang;
  document.documentElement.lang = lang;
  document.title = lang === 'ru' ? 'RowScope · Локальный анализ CSV' : 'RowScope · Local CSV explorer';
  $('language').textContent = lang === 'en' ? 'RU' : 'EN';
  $('language').setAttribute('aria-label', lang === 'en' ? 'Switch to Russian' : 'Switch to English');
  $('language').title = lang === 'en' ? 'Русский' : 'English';
  for (const [node, source] of staticTargets) node.data = s(source);
  for (const [node, attr, source] of labelTargets) node.setAttribute(attr, s(source));
  set('run-import', loading ? t('loading') : s('Open dataset'));
  if (!selectedFile) set('file-choice', s('Choose a file or drop it here'));
  if (state.dataset) {
    pickerOptions();
    repaintSummary();
    renderView();
  }
}
function setDataset(dataset, name, kind) {
  clearTimeout(debounceTimer);
  debounceTimer = undefined;
  const preferred = kind === 'synthetic' ? 4 : -1;
  dataset.columns.forEach(col => {
    col.number = dataset.rows.length > 0 && dataset.rows.some(row => asNumber(row.values[col.index]) !== null)
      && dataset.rows.every(row => isBlank(row.values[col.index]) || asNumber(row.values[col.index]) !== null);
  });
  const firstNumeric = dataset.columns.find(col => col.number)?.index;
  Object.assign(state, {
    dataset, totals: summarize(dataset.rows), sourceName: name, sourceKind: kind,
    needle: '', searchColumn: -1, quality: 'all', sortIndex: -1, direction: 1,
    page: 0, profile: preferred >= 0 ? preferred : firstNumeric ?? 0, selected: new Set(),
  });
  $('search').value = '';
  $('quality').value = 'all';
  pickerOptions();
  repaintSummary();
  renderView();
}
function repaintSummary() {
  const { dataset, totals, sourceName, sourceKind } = state;
  set('source-kind', t(sourceKind));
  set('source-name', shorten(sourceName));
  $('source-name').title = sourceName;
  set('stat-rows', count(totals.rows));
  set('stat-columns', count(dataset.columns.length));
  set('stat-empty', count(totals.emptyCells));
  set('stat-empty-desc', totals.emptyRows ? `↳ ${count(totals.emptyRows)} ${t('inRows')}` : s('in the dataset'));
  set('stat-duplicate', count(totals.duplicates));
  set('stat-uneven', count(totals.uneven));
  $('metric-empty').classList.toggle('is-warn', totals.emptyCells > 0);
  $('metric-duplicate').classList.toggle('is-warn', totals.duplicates > 0);
  $('metric-uneven').classList.toggle('is-warn', totals.uneven > 0);
}
function renderView() {
  const opts = {
    needle: state.needle, column: state.searchColumn, quality: state.quality, sortIndex: state.sortIndex,
    direction: state.direction, sortKind: state.dataset.columns[state.sortIndex]?.number ? 'number' : 'text',
  };
  state.view = viewRows(state.dataset, opts);
  set('grid-meta', `${count(state.view.length)} / ${count(state.totals.rows)} ${t('compactRows')} · ${t(delimiterKey[state.dataset.sep])}`);
  const filters = state.needle.length > 0 || state.quality !== 'all' || state.searchColumn >= 0 || state.sortIndex >= 0;
  $('reset-filters').hidden = !filters;
  for (const btn of document.querySelectorAll('[data-quality]')) {
    btn.setAttribute('aria-pressed', btn.dataset.quality === state.quality ? 'true' : 'false');
  }
  renderGrid();
  renderProfile();
}
function pageSlice() {
  const pages = Math.ceil(state.view.length / state.pageSize);
  state.page = Math.min(state.page, Math.max(0, pages - 1));
  const offset = state.page * state.pageSize;
  return { pages, offset, rows: state.view.slice(offset, offset + state.pageSize) };
}
function renderGrid() {
  const { dataset, sortIndex, direction } = state;
  const slice = pageSlice();
  const head = el('tr');
  const checkHead = el('th');
  checkHead.scope = 'col';
  const pagePick = el('input');
  pagePick.type = 'checkbox';
  pagePick.id = 'page-pick';
  pagePick.setAttribute('aria-label', t('pageSelect'));
  pagePick.disabled = !slice.rows.length;
  pagePick.addEventListener('change', () => {
    for (const row of pageSlice().rows) {
      if (pagePick.checked) state.selected.add(row.id);
      else state.selected.delete(row.id);
    }
    updateChecks();
  });
  const togglePage = el('label', 'checkbox-hit');
  togglePage.append(pagePick);
  checkHead.append(togglePage);
  const rowNo = el('th', '', '#');
  rowNo.scope = 'col';
  head.append(checkHead, rowNo);
  for (const col of dataset.columns) {
    const th = el('th');
    th.scope = 'col';
    if (sortIndex === col.index) th.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
    const btn = el('button', 'sort-head');
    btn.type = 'button';
    btn.dataset.sort = col.index;
    const label = col.generated && state.lang === 'ru' ? col.label.replace(/^Column /, 'Столбец ') : col.label;
    btn.title = shorten(label, 600);
    const glyph = el('span', 'sort-glyph', sortIndex === col.index ? direction === 1 ? '↑' : '↓' : '↕');
    glyph.setAttribute('aria-hidden', 'true');
    btn.append(el('span', 'head-name', shorten(label)), glyph);
    btn.addEventListener('click', () => {
      if (state.sortIndex === col.index) state.direction *= -1;
      else { state.sortIndex = col.index; state.direction = 1; }
      state.page = 0;
      renderView();
      document.querySelector(`[data-sort="${col.index}"]`)?.focus({ preventScroll: true });
    });
    th.append(btn);
    head.append(th);
  }
  $('thead').replaceChildren(head);
  const body = document.createDocumentFragment();
  for (const row of slice.rows) {
    const tr = el('tr');
    tr.dataset.row = row.id;
    if (state.selected.has(row.id)) tr.classList.add('selected');
    const selection = el('td'), cb = el('input');
    cb.type = 'checkbox';
    cb.checked = state.selected.has(row.id);
    cb.dataset.pick = row.id;
    cb.setAttribute('aria-label', state.lang === 'ru' ? `Выбрать строку ${count(row.id + 1)}` : `Select row ${count(row.id + 1)}`);
    cb.addEventListener('change', () => {
      if (cb.checked) state.selected.add(row.id);
      else state.selected.delete(row.id);
      updateChecks();
    });
    const pickRow = el('label', 'checkbox-hit');
    pickRow.append(cb);
    selection.append(pickRow);
    const rowIndex = el('td');
    const issues = rowIssues(row);
    const inspect = el('button', 'row-inspect', count(row.id + 1));
    inspect.type = 'button';
    inspect.setAttribute('aria-label', `${t('inspect')} ${count(row.id + 1)}${issues.length ? ` · ${issues.join(' · ')}` : ''}`);
    inspect.title = `${t('showIn')} ${count(row.line)}${issues.length ? ` · ${issues.join(' · ')}` : ''}`;
    if (issues.length) {
      const marker = el('span', 'row-mark', '!');
      marker.setAttribute('aria-hidden', 'true');
      inspect.append(marker);
    }
    inspect.addEventListener('click', () => inspectRow(row));
    rowIndex.append(inspect);
    tr.append(selection, rowIndex);
    for (let i = 0; i < row.values.length; i++) {
      const td = el('td');
      if (i === state.profile) td.classList.add('focus-column');
      if (dataset.columns[i].number) td.classList.add('numeric');
      const value = row.values[i];
      if (isBlank(value)) {
        const blank = el('span', 'blank', '∅');
        blank.setAttribute('aria-label', t('blank'));
        blank.title = t('blank');
        td.append(blank);
      } else {
        const statusCell = state.sourceKind === 'synthetic' && i === 5;
        const span = el('span', statusCell ? 'cell-value value-tag' : 'cell-value', shorten(value.replace(/\r\n|\r|\n/g, '↵').replaceAll('\t', '⇥')));
        if (value.length > 18 || /[\r\n]/.test(value)) span.title = shorten(value, 600);
        td.append(span);
      }
      tr.append(td);
    }
    body.append(tr);
  }
  $('tbody').replaceChildren(body);
  $('empty-view').hidden = slice.rows.length > 0;
  const start = slice.offset + 1, end = slice.offset + slice.rows.length;
  set('page-range', slice.rows.length
    ? `${count(start)}–${count(end)} / ${count(state.view.length)}`
    : t('missing'));
  $('prev').disabled = state.page <= 0;
  $('next').disabled = state.page + 1 >= slice.pages;
  updateChecks();
  updateScrollHint();
}
const tableScroll = document.querySelector('.table-scroll');
function updateScrollHint() {
  $('scroll-hint').hidden = tableScroll.scrollWidth <= tableScroll.clientWidth + 1;
}
const resizeHint = new ResizeObserver(updateScrollHint);
resizeHint.observe(tableScroll);
function rowIssues(row) {
  return [row.duplicate && t('repeated'), row.uneven && t('uneven')].filter(Boolean);
}
function inspectRow(row) {
  set('record-title', `${s('Row')} ${count(row.id + 1)}`);
  const issues = rowIssues(row);
  set('record-detail', [
    `${t('showIn')} ${count(row.line)}`,
    `${count(row.actualWidth)} ${t('actual')}${row.uneven ? ` (${t('expected')} ${count(state.dataset.expectedWidth)})` : ''}`,
    ...issues,
  ].join(' · '));
  const values = state.dataset.columns.map((col, i) => {
    const group = el('div', 'record-value');
    const label = col.generated && state.lang === 'ru' ? col.label.replace(/^Column /, 'Столбец ') : col.label;
    const value = row.values[i];
    const payload = value === '' ? el('span', 'blank', '∅') : el('pre', '', value);
    if (value === '') payload.setAttribute('aria-label', t('blank'));
    const dd = el('dd');
    dd.append(payload);
    group.append(el('dt', '', label), dd);
    return group;
  });
  $('record-values').replaceChildren(...values);
  $('record-dialog').showModal();
}
$('record-dialog').addEventListener('close', () => { $('record-values').replaceChildren(); });
function updateChecks() {
  const slice = pageSlice();
  const visibleSelected = slice.rows.reduce((n, row) => n + Number(state.selected.has(row.id)), 0);
  const pagePick = $('page-pick');
  pagePick.checked = slice.rows.length > 0 && visibleSelected === slice.rows.length;
  pagePick.indeterminate = visibleSelected > 0 && !pagePick.checked;
  for (const node of $('tbody').querySelectorAll('[data-pick]')) {
    node.checked = state.selected.has(Number(node.dataset.pick));
    node.closest('tr').classList.toggle('selected', node.checked);
  }
  const picked = state.selected.size;
  $('clear-selection').hidden = !picked;
  set('clear-selection', `${count(picked)} ${t('selected')} · ${t('clearSelected')}`);
  $('export-button').disabled = !(state.view.length || picked);
}
function renderProfile() {
  const { profile, view } = state;
  const p = columnProfile(view, profile);
  set('profile-meta', `${s('Current filtered rows')} · ${count(view.length)}`);
  set('column-kind', t(p.kind));
  set('column-count', `${count(p.count)} ${t('nonEmpty')}`);
  set('column-distinct', count(p.unique));
  set('column-empty', count(p.empty));
  set('chart-unit', s('COUNT'));
  const box = $('chart');
  $('numbers').hidden = p.kind !== 'number';
  if (!p.count) {
    set('chart-name', s('Distribution'));
    box.replaceChildren(el('div', 'no-chart', t('noValues')));
    set('chart-note', '');
  } else if (p.kind === 'number') {
    set('chart-name', s('Distribution'));
    set('number-min', statNumber(p.min));
    set('number-mean', statNumber(p.mean));
    set('number-max', statNumber(p.max));
    const bars = el('div', 'histogram');
    const axis = el('div', 'hist-axis');
    axis.append(el('span', '', statNumber(p.min)), el('span', '', statNumber(p.max)));
    const detail = el('div', 'chart-detail', '\u00a0');
    detail.setAttribute('aria-live', 'polite');
    const max = Math.max(...p.bars.map(bar => bar.count));
    p.bars.forEach((value, i) => {
      const bar = el('button', value.count ? 'hist-bar' : 'hist-bar zero', value.count ? count(value.count) : '');
      bar.type = 'button';
      bar.style.height = value.count ? `max(14px, ${(value.count / max) * 100}%)` : '4px';
      const singleton = p.bars.length === 1;
      const label = singleton
        ? `${t('exact')} ${statNumber(value.from)}: ${count(value.count)} ${t('record')}`
        : `${t('range')} [${statNumber(value.from)}, ${statNumber(value.to)}${i + 1 === p.bars.length ? ']' : ')'}: ${count(value.count)} ${t('record')}`;
      bar.title = label;
      bar.setAttribute('aria-label', label);
      function show() {
        bars.querySelector('.active')?.classList.remove('active');
        bar.classList.add('active');
        detail.textContent = label;
      }
      bar.addEventListener('pointerenter', show);
      bar.addEventListener('focus', show);
      bar.addEventListener('click', show);
      bars.append(bar);
    });
    box.replaceChildren(bars, axis, detail);
    set('chart-note', t(p.bars.length === 1 ? 'oneBucket' : 'equalWidth'));
  } else {
    set('chart-name', t('categories'));
    const bars = el('div', 'category-chart');
    const max = Math.max(...p.bars.map(bar => bar.count));
    p.bars.forEach(value => {
      const row = el('div', 'category-row');
      const label = value.other ? t('other') : value.label;
      const name = el('span', 'category-label', shorten(label));
      name.title = shorten(label, 600);
      const track = el('div', 'category-track'), bar = el('div', 'category-bar');
      bar.style.width = `${value.count / max * 100}%`;
      track.setAttribute('aria-hidden', 'true');
      track.append(bar);
      row.append(name, track, el('strong', 'category-count', count(value.count)));
      bars.append(row);
    });
    box.replaceChildren(bars);
    set('chart-note', t('categoryNote'));
  }
}
function resetFilters() {
  clearTimeout(debounceTimer);
  debounceTimer = undefined;
  Object.assign(state, { needle: '', searchColumn: -1, quality: 'all', sortIndex: -1, direction: 1, page: 0 });
  for (const [id, value] of [['search', ''], ['search-column', '-1'], ['quality', 'all']]) $(id).value = value;
  renderView();
  $('search').focus();
}
function handleSearch() {
  clearTimeout(debounceTimer);
  debounceTimer = undefined;
  state.needle = $('search').value;
  state.page = 0;
  renderView();
}
function selectedSource(file) {
  selectedFile = file;
  if (file) $('paste').value = '';
  set('file-choice', file ? shorten(file.name) : s('Choose a file or drop it here'));
}
function importError(message) {
  const error = $('import-error');
  error.textContent = message;
  error.hidden = !message;
}
function openImport() {
  if (loading) return;
  selectedSource(null);
  importError('');
  $('paste').value = '';
  $('csv-file').value = '';
  $('delimiter').value = 'auto';
  $('has-header').checked = true;
  $('import-dialog').showModal();
}
async function runImport() {
  if (loading) return;
  importError('');
  const pasted = $('paste').value, file = selectedFile;
  if (file && pasted) return importError(t('oneInput'));
  if (!file && !pasted) return importError(t('choose'));
  if (file && file.size > LIMITS.bytes) return importError(t('file'));
  loading = true;
  const token = ++importAttempt;
  $('run-import').disabled = true;
  set('run-import', t('loading'));
  try {
    let source = pasted;
    if (file) {
      try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()); }
      catch { throw new Error(t('utf8')); }
    }
    if (token !== importAttempt || !$('import-dialog').open) return;
    const dataset = parseCSV(source, { delimiter: $('delimiter').value, hasHeader: $('has-header').checked });
    setDataset(dataset, file ? file.name : 'pasted.csv', file ? 'localfile' : 'pasted');
    $('import-dialog').close();
    notify(t('fileReady'));
  } catch (error) {
    if (token !== importAttempt) return;
    importError(error instanceof CsvError ? localizedError(error.message, state.lang) : error.message);
  } finally {
    if (token === importAttempt) {
      loading = false;
      $('run-import').disabled = false;
      set('run-import', s('Open dataset'));
    }
  }
}
function openExport() {
  if (debounceTimer) handleSearch();
  if (!state.selected.size && !state.view.length) return;
  $('export-selected').disabled = !state.selected.size;
  $('export-filtered').disabled = !state.view.length;
  $('export-selected').checked = state.selected.size > 0;
  $('export-filtered').checked = !state.selected.size;
  set('export-selected-title', `${s('Selected rows')} (${count(state.selected.size)})`);
  set('export-filtered-title', `${s('Filtered rows')} (${count(state.view.length)})`);
  $('export-dialog').showModal();
}
function exportRows() {
  const format = $('export-format').value;
  const rows = $('export-selected').checked
    ? state.dataset.rows.filter(row => state.selected.has(row.id))
    : state.view;
  if (!rows.length) return notify(t('noneExport'));
  const data = format === 'csv' ? csvExport(state.dataset.columns, rows) : jsonExport(state.dataset.columns, rows);
  const blob = new Blob([data], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = el('a');
  const base = state.sourceName.replace(/\.[^.]{1,6}$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 60).trim() || 'rowscope';
  link.download = `${base}-${$('export-selected').checked ? 'selected' : 'filtered'}.${format}`;
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  $('export-dialog').close();
  notify(state.lang === 'ru' ? `Экспорт: ${count(rows.length)} ${t('record')}` : `Exported ${count(rows.length)} ${t('record')}.`);
}
$('language').addEventListener('click', () => {
  const next = state.lang === 'en' ? 'ru' : 'en';
  try { localStorage.setItem('rowscope-lang', next); } catch { /* Optional display preference. */ }
  applyLanguage(next);
});
$('demo-button').addEventListener('click', () => {
  setDataset(parseCSV(DEMO), DEMO_NAME, 'synthetic');
  notify(t('demoReady'));
});
$('import-button').addEventListener('click', openImport);
$('export-button').addEventListener('click', openExport);
$('run-import').addEventListener('click', runImport);
$('run-export').addEventListener('click', exportRows);
$('csv-file').addEventListener('change', event => { selectedSource(event.target.files[0] ?? null); importError(''); });
$('paste').maxLength = LIMITS.bytes;
$('paste').addEventListener('input', () => {
  if ($('paste').value && selectedFile) {
    selectedSource(null);
    $('csv-file').value = '';
  }
  importError('');
});
const drop = $('drop-zone');
for (const name of ['dragenter', 'dragover']) drop.addEventListener(name, event => {
  event.preventDefault();
  drop.classList.add('is-over');
});
for (const name of ['dragleave', 'drop']) drop.addEventListener(name, event => {
  event.preventDefault();
  drop.classList.remove('is-over');
});
drop.addEventListener('drop', event => {
  const files = event.dataTransfer?.files;
  if (!files?.length) return;
  if (files.length > 1) return importError(state.lang === 'ru' ? 'Перетащите один файл за раз.' : 'Drop one file at a time.');
  selectedSource(files[0]);
  $('csv-file').value = '';
  importError('');
});
$('import-dialog').addEventListener('close', () => {
  importAttempt++;
  loading = false;
  $('run-import').disabled = false;
  set('run-import', s('Open dataset'));
  selectedSource(null);
  $('paste').value = '';
  $('csv-file').value = '';
});
document.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => $(btn.dataset.close).close()));
$('search').addEventListener('input', () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { debounceTimer = undefined; handleSearch(); }, 105);
});
$('search-column').addEventListener('change', () => {
  state.searchColumn = Number($('search-column').value);
  handleSearch();
});
$('quality').addEventListener('change', () => {
  state.quality = $('quality').value;
  handleSearch();
});
document.querySelectorAll('[data-quality]').forEach(btn => btn.addEventListener('click', () => {
  state.quality = state.quality === btn.dataset.quality ? 'all' : btn.dataset.quality;
  $('quality').value = state.quality;
  handleSearch();
}));
$('reset-filters').addEventListener('click', resetFilters);
$('empty-reset').addEventListener('click', resetFilters);
$('clear-selection').addEventListener('click', () => { state.selected.clear(); updateChecks(); });
$('page-size').addEventListener('change', () => {
  state.pageSize = Number($('page-size').value);
  state.page = 0;
  renderGrid();
});
for (const [id, by] of [['prev', -1], ['next', 1]]) $(id).addEventListener('click', () => {
  state.page += by;
  renderGrid();
  document.querySelector('.table-scroll').scrollTop = 0;
});
$('profile-column').addEventListener('change', () => {
  state.profile = Number($('profile-column').value);
  renderProfile();
  renderGrid();
});
$('export-format').addEventListener('change', () => {
  set('export-note', $('export-format').value === 'json'
    ? t('skipped')
    : s('Potential formula values are prefixed with an apostrophe to reduce spreadsheet injection risk.'));
});
let preferredLanguage = 'en';
try { if (localStorage.getItem('rowscope-lang') === 'ru') preferredLanguage = 'ru'; } catch { /* Optional display preference. */ }
applyLanguage(preferredLanguage);
setDataset(parseCSV(DEMO), DEMO_NAME, 'synthetic');

// Optional install/offline support; failure does not block the CSV workbench.
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
}

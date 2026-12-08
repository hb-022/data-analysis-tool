// AmethIntel Data Analysis Tool (v1.0)
// Runs entirely in the browser (no backend server required).

const REQUIRED_BASELINE_COLUMNS = [
  'Contact Name',
  'Email',
  'Phone',
  'Detailed Description'
];

const GraphStrategies = {
  trialsByYear: {
    title: 'Trials by Year',
    render: renderTrialsByYear
  },
  trialsByPhase: {
    title: 'Trials by Phase',
    render: renderTrialsByPhase
  }
};

function $(id){ return document.getElementById(id); }

const els = {
  fileInputText: $('fileInput'),
  filePicker: $('filePicker'),
  browseBtn: $('browseBtn'),
  analyzeBtn: $('analyzeBtn'),
  exportBtn: $('exportBtn'),
  graphType: $('graphType'),
  trialType: $('trialType'),
  errorToast: $('errorToast'),
  qcBanner: $('qcBanner'),
  status: $('status'),
  previewTable: $('previewTable'),
  previewMeta: $('previewMeta'),
  chartCanvas: $('chartCanvas'),
  emptyState: $('emptyState')
};

let state = {
  rows: null,
  headers: null,
  cleanedCSV: null,
  exportAvailable: false,
  exportFileMeta: null // { datePart, keyword }
};

els.browseBtn.addEventListener('click', () => els.filePicker.click());
els.filePicker.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  els.fileInputText.value = file ? file.name : '';
  // Reset previous results when a new file is chosen
  setExportAvailable(false);
  state.cleanedCSV = null;
  state.rows = null;
  state.headers = null;
  clearPreviewAndChart();
  clearFeedback();
});

els.analyzeBtn.addEventListener('click', async () => {
  clearFeedback();
  setExportAvailable(false);

  const file = els.filePicker.files && els.filePicker.files[0];
  if (!file) {
    showError('Error: Please select a CSV file.');
    return;
  }

  if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv' && file.type !== 'application/vnd.ms-excel') {
    showError('Error: Please select a valid CSV file.');
    return;
  }

  try {
    setStatus('Reading and parsing CSV...');
    const text = await file.text();
    const parsed = parseCSV(text);

    if (!parsed || !parsed.headers || parsed.headers.length === 0) {
      throw new Error('Invalid CSV: could not parse headers.');
    }

    els.previewMeta.textContent = '';

    // Phase 1: Validation & schema check
    const missing = REQUIRED_BASELINE_COLUMNS.filter(c => !parsed.headers.includes(c));
    if (missing.length > 0) {
      throw new Error(
        'Missing required baseline columns: ' + missing.join(', ') +
        '. Required: Contact Name, Email, Phone, Detailed Description.'
      );
    }

    // Phase 2: File type identification
    const isAnalyzed = parsed.headers.includes('YEAR OF START') && parsed.headers.includes('MOLECULE');

    let headers = parsed.headers.slice();
    let rows = parsed.rows.map(r => r.slice());

    if (!isAnalyzed) {
      // Phase 3: Data transformation & QC
      const startDateIndex = headers.indexOf('Study Start Date');
      if (startDateIndex === -1) {
        throw new Error(
          'Error: Could not find "Study Start Date" column. ' +
          'For new (unprocessed) CSVs this column is required so the tool can extract START YEAR.'
        );
      }

      const qcBadRowIndexes = new Set();

      // Insert START YEAR to the right of Study Start Date
      headers = insertAt(headers, startDateIndex + 1, 'START YEAR');
      rows = rows.map((r, idx) => {
        const newRow = insertCell(r, startDateIndex + 1, '');
        const startDateRaw = String(r[startDateIndex] ?? '').trim();
        const year = extractYear(startDateRaw);
        if (year == null) {
          qcBadRowIndexes.add(idx);
          newRow[startDateIndex + 1] = '';
        } else {
          newRow[startDateIndex + 1] = String(year);
        }
        return newRow;
      });

      const qcCount = qcBadRowIndexes.size;
      if (qcCount > 0) {
        els.qcBanner.hidden = false;
        els.qcBanner.textContent = `QC Alert: ${qcCount} row(s) had no extractable year in "Study Start Date".`;
      }
    }

    // Store state
    state.headers = headers;
    state.rows = rows;

    // Build cleaned CSV (full transformed dataset, before graph filters)
    state.cleanedCSV = toCSV(headers, rows);
    state.exportFileMeta = guessExportMeta(file);

    // Enable export as soon as cleaned data is ready
    setExportAvailable(true);

    // Phase 4: Visualization
    clearPreviewAndChart();

    const filtered = applyFilters(rows, headers);
    const graphKey = els.graphType.value;

    if (filtered.count === 0) {
      const trialType = els.trialType.value;
      const graphType = els.graphType.value;

      let xIndication = '';
      if (graphType === 'trialsByYear') xIndication = 'START YEAR / YEAR OF START';
      if (graphType === 'trialsByPhase') xIndication = 'Phase';

      let typeIndication = trialType === 'all' ? 'All trial types' : `Trial type filter: ${trialType}`;

      els.emptyState.textContent =
        `No data found for the selected criteria. (${typeIndication}; Graph: ${graphType}` +
        `${xIndication ? ` • X = ${xIndication}` : ''})`;
      els.emptyState.hidden = false;
      els.chartCanvas.style.display = 'block';

      // Still show a short preview of the unfiltered data so the user sees something
      renderPreview(headers, rows.slice(0, 50));
      els.previewMeta.textContent = `Showing first ${Math.min(50, rows.length)} of ${rows.length} row(s) (no rows matched the current filter). Export is available.`;
      return;
    }

    els.emptyState.textContent = '';
    els.emptyState.hidden = true;

    const chartCtx = els.chartCanvas.getContext('2d');
    chartCtx.clearRect(0, 0, els.chartCanvas.width, els.chartCanvas.height);

    // preview (first 50 of filtered)
    renderPreview(headers, filtered.rowsForPreview);

    els.previewMeta.textContent =
      `Showing ${Math.min(50, filtered.count)} of ${filtered.count} filtered row(s)` +
      ` (total rows in file: ${rows.length}). Processing is local in your browser.`;

    renderGraph(graphKey, filtered.rowsForChart, headers);

  } catch (err) {
    const msg = String(err?.message || err);
    showError(msg.startsWith('Error:') ? msg : `Error: ${msg}`);
    clearPreviewAndChart();
    setExportAvailable(false);
  } finally {
    els.status.hidden = true;
  }
});

els.exportBtn.addEventListener('click', () => {
  if (!state.exportAvailable || !state.cleanedCSV) return;

  const blob = new Blob([state.cleanedCSV], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;

  const meta = state.exportFileMeta || {};
  const keyword = meta.keyword ? String(meta.keyword) : 'cleaned';
  const datePart = meta.datePart
    ? String(meta.datePart)
    : new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const safeKeyword = keyword.replace(/[^a-zA-Z0-9_-]+/g, '_');

  a.download = `cleaned_trials_${datePart}_${safeKeyword}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

function clearFeedback(){
  els.errorToast.hidden = true;
  els.errorToast.textContent = '';
  els.qcBanner.hidden = true;
  els.qcBanner.textContent = '';
  els.status.hidden = true;
  els.status.textContent = '';
}

function showError(text){
  els.errorToast.textContent = text;
  els.errorToast.hidden = false;
}

function setExportAvailable(ok){
  state.exportAvailable = !!ok;
  els.exportBtn.disabled = !ok;
}

function setStatus(text){
  els.status.hidden = false;
  els.status.textContent = text;
}

function clearPreviewAndChart(){
  els.previewTable.querySelector('thead').innerHTML = '';
  els.previewTable.querySelector('tbody').innerHTML = '';
  els.previewMeta.textContent = '';

  const ctx = els.chartCanvas.getContext('2d');
  ctx.clearRect(0, 0, els.chartCanvas.width, els.chartCanvas.height);

  els.emptyState.hidden = true;
  els.emptyState.textContent = '';
}

function renderPreview(headers, rows){
  const thead = els.previewTable.querySelector('thead');
  const tbody = els.previewTable.querySelector('tbody');

  thead.innerHTML = '<tr>' + headers.map(h => `<th>${escapeHtml(h)}</th>`).join('') + '</tr>';

  const maxRows = Math.min(rows.length, 50);
  tbody.innerHTML = '';
  for (let i = 0; i < maxRows; i++){
    const r = rows[i];
    const tr = document.createElement('tr');
    for (let idx = 0; idx < headers.length; idx++){
      const td = document.createElement('td');
      td.textContent = r[idx] ?? '';
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

function applyFilters(rows, headers){
  const trialType = els.trialType.value;
  const interventionCol = findColumnByKeywords(headers, ['Intervention', 'intervention']);
  const moleculeCol = headers.includes('MOLECULE') ? 'MOLECULE' : null;

  let filtered = rows;

  if (trialType !== 'all'){
    filtered = rows.filter(r => {
      const interventionText = interventionCol
        ? String(r[headers.indexOf(interventionCol)] ?? '').toLowerCase()
        : '';
      const moleculeText = moleculeCol
        ? String(r[headers.indexOf(moleculeCol)] ?? '').toLowerCase()
        : '';
      const combined = `${interventionText} ${moleculeText}`;

      if (trialType === 'drug') {
        return combined.includes('drug') ||
          (!combined.includes('diagnostic') && combined.includes('therapeutic'));
      }
      if (trialType === 'diagnostics') {
        return combined.includes('diagnostic') || combined.includes('diagnostics');
      }
      return true;
    });
  }

  return {
    count: filtered.length,
    rowsForChart: filtered,
    rowsForPreview: filtered
  };
}

function renderGraph(graphKey, filteredRows, headers){
  const ctx = els.chartCanvas.getContext('2d');
  const strategy = GraphStrategies[graphKey];
  if (!strategy) return;

  const { labels, values } = strategy.render(filteredRows, headers);

  if (!labels.length || !values.length) {
    els.emptyState.textContent = 'No plottable values for the selected graph type.';
    els.emptyState.hidden = false;
    ctx.clearRect(0, 0, els.chartCanvas.width, els.chartCanvas.height);
    return;
  }

  drawBarChart(ctx, labels, values);
}

function renderTrialsByYear(rows, headers){
  const yearCol = headers.indexOf('START YEAR') !== -1
    ? 'START YEAR'
    : (headers.indexOf('YEAR OF START') !== -1 ? 'YEAR OF START' : null);

  if (yearCol == null) {
    return { labels: [], values: [] };
  }

  const idx = headers.indexOf(yearCol);
  const map = new Map();
  for (const r of rows){
    const y = String(r[idx] ?? '').trim();
    if (!y) continue;
    map.set(y, (map.get(y) ?? 0) + 1);
  }
  const entries = Array.from(map.entries()).sort((a, b) => Number(a[0]) - Number(b[0]));
  return { labels: entries.map(e => e[0]), values: entries.map(e => e[1]) };
}

function renderTrialsByPhase(rows, headers){
  const phaseCol = findColumnByKeywords(headers, ['Phase', 'PHASE']);
  const idx = phaseCol ? headers.indexOf(phaseCol) : -1;

  const map = new Map();
  for (const r of rows){
    const p = idx >= 0 ? String(r[idx] ?? '').trim() : '';
    if (!p) continue;
    map.set(p, (map.get(p) ?? 0) + 1);
  }
  const entries = Array.from(map.entries());
  entries.sort((a, b) => {
    const an = parseInt(String(a[0]).replace(/\D+/g, ''), 10);
    const bn = parseInt(String(b[0]).replace(/\D+/g, ''), 10);
    if (!Number.isNaN(an) && !Number.isNaN(bn) && an !== bn) return an - bn;
    return String(a[0]).localeCompare(String(b[0]));
  });
  return { labels: entries.map(e => e[0]), values: entries.map(e => e[1]) };
}

function drawBarChart(ctx, labels, values){
  const canvas = ctx.canvas;
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);

  const paddingLeft = 60;
  const paddingRight = 20;
  const paddingTop = 50;
  const paddingBottom = 70;
  const plotW = w - paddingLeft - paddingRight;
  const plotH = h - paddingTop - paddingBottom;

  const maxVal = Math.max(1, ...values);
  const barCount = Math.max(1, labels.length);
  const gap = 10;
  const barW = Math.max(8, (plotW - gap * (barCount - 1)) / barCount);

  // axes
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(paddingLeft, paddingTop);
  ctx.lineTo(paddingLeft, paddingTop + plotH);
  ctx.lineTo(paddingLeft + plotW, paddingTop + plotH);
  ctx.stroke();

  // axis labels
  ctx.fillStyle = 'rgba(229,231,235,0.85)';
  ctx.font = '13px sans-serif';

  const yLabel = 'Number of trials (count)';
  ctx.save();
  ctx.translate(18, paddingTop + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();

  const xLabel = 'Category (Year or Phase)';
  ctx.textAlign = 'center';
  ctx.fillText(xLabel, paddingLeft + plotW / 2, h - 22);

  // grid + y ticks
  ctx.fillStyle = 'rgba(229,231,235,0.75)';
  ctx.font = '12px sans-serif';
  for (let t = 0; t <= 3; t++){
    const frac = t / 3;
    const y = paddingTop + plotH * (1 - frac);
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.moveTo(paddingLeft, y);
    ctx.lineTo(paddingLeft + plotW, y);
    ctx.stroke();
    const val = Math.round(maxVal * frac);
    ctx.fillText(String(val), 10, y + 4);
  }

  // bars
  for (let i = 0; i < labels.length; i++){
    const v = values[i];
    const barH = (v / maxVal) * plotH;
    const x = paddingLeft + i * (barW + gap);
    const y = paddingTop + (plotH - barH);

    const grad = ctx.createLinearGradient(0, y, 0, y + barH);
    grad.addColorStop(0, 'rgba(59,130,246,0.95)');
    grad.addColorStop(1, 'rgba(37,99,235,0.55)');
    ctx.fillStyle = grad;
    ctx.strokeStyle = 'rgba(59,130,246,0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    roundRect(ctx, x, y, barW, barH, 6);
    ctx.fill();
    ctx.stroke();

    // value on top of bar
    ctx.fillStyle = 'rgba(229,231,235,0.9)';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(v), x + barW / 2, y - 6);

    // x label (rotated)
    const label = String(labels[i]);
    ctx.save();
    ctx.translate(x + barW / 2, paddingTop + plotH + 25);
    ctx.rotate(-Math.PI / 4);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(229,231,235,0.8)';
    ctx.fillText(label.length > 18 ? label.slice(0, 16) + '…' : label, 0, 0);
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r){
  const radius = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function escapeHtml(s){
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function insertAt(arr, index, item){
  const out = arr.slice();
  out.splice(index, 0, item);
  return out;
}

function insertCell(row, index, value){
  const out = row.slice();
  out.splice(index, 0, value);
  return out;
}

function findColumnByKeywords(headers, keywords){
  const lowered = headers.map(h => String(h));
  for (const k of keywords){
    const needle = String(k).toLowerCase();
    const hit = lowered.find(h => h.toLowerCase().includes(needle));
    if (hit) return hit;
  }
  return null;
}

function extractYear(raw){
  if (!raw) return null;
  const s = String(raw).trim();

  // Already a bare year
  let m = s.match(/^(19\d{2}|20\d{2})$/);
  if (m) return parseInt(m[1], 10);

  // YYYY-MM-DD or YYYY/MM/DD
  m = s.match(/\b(19\d{2}|20\d{2})[-\/\.](\d{1,2})[-\/\.](\d{1,2})\b/);
  if (m) return parseInt(m[1], 10);

  // MM/DD/YYYY or DD/MM/YYYY
  m = s.match(/\b(\d{1,2})[-\/\.](\d{1,2})[-\/\.](19\d{2}|20\d{2})\b/);
  if (m) return parseInt(m[3], 10);

  // DD-MMM-YY / DD-MMM-YYYY
  m = s.match(/\b\d{1,2}[-\s]*[A-Za-z]{3}[-\s]*(\d{2}|\d{4})\b/);
  if (m){
    const yy = m[1];
    if (yy.length === 4) return parseInt(yy, 10);
    const year2 = parseInt(yy, 10);
    return year2 <= 49 ? 2000 + year2 : 1900 + year2;
  }

  // Any 4-digit year in the text
  m = s.match(/\b(19\d{2}|20\d{2})\b/);
  if (m) return parseInt(m[1], 10);

  return null;
}

function guessExportMeta(file){
  try {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const name = file?.name || '';
    const base = String(name).replace(/\.csv$/i, '');
    // Prefer a short keyword from the original filename
    const keyword = base
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'cleaned';
    return { datePart, keyword };
  } catch (e) {
    return {
      datePart: new Date().toISOString().slice(0, 10).replace(/-/g, ''),
      keyword: 'cleaned'
    };
  }
}

function toCSV(headers, rows){
  function csvEscape(v){
    const s = v == null ? '' : String(v);
    if (/[",\n\r]/.test(s)){
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  const lines = [];
  lines.push(headers.map(csvEscape).join(','));
  for (const r of rows){
    const rowArr = r.length === headers.length
      ? r
      : headers.map((_, i) => r[i] ?? '');
    lines.push(rowArr.map(csvEscape).join(','));
  }
  return lines.join('\n');
}

function parseCSV(text){
  const input = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  let i = 0;
  const len = input.length;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  function pushField(){
    row.push(field);
    field = '';
  }
  function pushRow(){
    const isAllEmpty = row.every(x => String(x).trim() === '');
    if (!isAllEmpty) rows.push(row);
    row = [];
  }

  while (i < len){
    const c = input[i];

    if (inQuotes){
      if (c === '"'){
        const next = input[i + 1];
        if (next === '"'){
          field += '"';
          i += 2;
          continue;
        } else {
          inQuotes = false;
          i++;
          continue;
        }
      } else {
        field += c;
        i++;
        continue;
      }
    }

    if (c === '"'){
      inQuotes = true;
      i++;
      continue;
    }

    if (c === ','){
      pushField();
      i++;
      continue;
    }

    if (c === '\n'){
      pushField();
      pushRow();
      i++;
      continue;
    }

    field += c;
    i++;
  }

  if (field.length > 0 || row.length > 0){
    pushField();
    pushRow();
  }

  if (rows.length === 0) return null;
  const headers = rows[0].map(h => String(h).trim());
  const dataRows = rows.slice(1).map(r => {
    if (r.length < headers.length){
      return r.concat(Array(headers.length - r.length).fill(''));
    }
    return r.slice(0, headers.length);
  });

  return { headers, rows: dataRows };
}

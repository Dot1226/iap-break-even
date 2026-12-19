// RevenueCat Scheduled Data Exports, transaction feed. Read only the fields needed
// for a single blended monthly renewal scenario. No user identifiers are required.
export function summarizeCSV(text) {
  if (text.length > 5 * 1024 * 1024) throw Error('size');
  const names = [
    'store',
    'store_transaction_id',
    'renewal_number',
    'updated_at',
    'product_duration',
    'is_auto_renewable',
    'is_trial_period',
    'is_sandbox',
    'purchase_price_in_usd',
    'price_in_usd',
    'tax_percentage',
    'commission_percentage',
  ];
  let columns,
    indices,
    skipped = 0,
    duplicates = 0;
  const latest = new Map();
  const flag = (s) => {
    if (!/^(true|false|0|1)$/i.test(s)) throw Error('data');
    return /^(true|1)$/i.test(s);
  };
  function ingest(row) {
    if (row.length === 1 && !row[0].trim()) return;
    if (!columns) {
      columns = row.map((s) => s.trim().toLowerCase());
      indices = names.map((k) => columns.indexOf(k));
      if (indices.includes(-1) || columns.length !== new Set(columns).size) throw Error('columns');
      return;
    }
    if (columns.length !== row.length) throw Error('format');
    const fields = indices.map((i) => row[i].trim());
    const [store, id, renewal, updated, , , , sandbox] = fields;
    if (flag(sandbox)) {
      skipped++;
      return;
    }
    if (!id || !store || !/^\d+$/.test(renewal)) throw Error('data');
    const iso = updated.replace(' ', 'T');
    const time = Date.parse(iso + (/(Z|[+-]\d\d:?\d\d)$/i.test(iso) ? '' : 'Z'));
    const date = iso.slice(0, 10);
    const day = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) throw Error('data');
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(iso) || !Number.isFinite(time)) throw Error('data');
    const key = JSON.stringify([store, id, renewal]);
    const prev = latest.get(key);
    if (prev) {
      duplicates++;
      if (prev.time === time && JSON.stringify(prev.values) !== JSON.stringify(fields.slice(4)))
        throw Error('conflict');
      if (prev.time >= time) return;
    }
    latest.set(key, { time, values: fields.slice(4) });
  }
  // CSV with quoted commas, escaped quotes and newlines (including CRLF).
  text = text.replace(/^\uFEFF/, '');
  let quoted = false,
    closed = false,
    cell = '',
    row = [];
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === ',' || c === '\n' || c === '\r') {
      row.push(cell);
      cell = '';
      closed = false;
      if (c !== ',') {
        ingest(row);
        row = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
      }
    } else if (closed) throw Error('format');
    else if (c === '"') {
      if (cell) throw Error('format');
      quoted = true;
    } else cell += c;
  }
  if (quoted) throw Error('format');
  if (!columns) throw Error('columns');
  let count = 0,
    gross = 0,
    net = 0;
  for (const {
    values: [duration, auto, trial, , ...money],
  } of latest.values()) {
    if (duration !== 'P1M' || !flag(auto) || flag(trial)) {
      skipped++;
      continue;
    }
    if (!money.every((x) => /^\d+(\.\d+)?$/.test(x) && Number.isFinite(+x))) throw Error('data');
    const [billed, adjusted, tax, fee] = money.map(Number);
    if (adjusted > billed || tax + fee > 1 || billed > 10000) throw Error('data');
    if (!billed) {
      skipped++;
      continue;
    }
    gross += billed;
    net += adjusted * (1 - tax - fee);
    count++;
  }
  if (!count) throw Error('empty');
  // Round down to whole cents to avoid overestimating available budget.
  return { count, skipped, duplicates, gross, net, cents: Math.floor((net / count) * 100 + 1e-8) };
}

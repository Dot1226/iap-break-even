let preview = null,
  error = '',
  revision = 0,
  example = false,
  applied = false;
const messages = {
  size: ['文件超过 5 MB。', 'File exceeds 5 MB.'],
  columns: [
    '缺少必要列或表头重复，请对照示例文件。',
    'Missing or duplicate columns. Compare the sample header.',
  ],
  format: ['CSV 结构无效，请使用 UTF-8 逗号分隔文件。', 'Invalid CSV. Use comma-separated UTF-8.'],
  empty: ['没有符合条件的付费月订阅交易。', 'No eligible monthly payments.'],
  data: ['交易金额、时间或标记缺失或无效。', 'Missing or invalid amounts, timestamps or flags.'],
  conflict: ['同笔交易在相同更新时间存在矛盾记录。', 'Conflicting versions share a timestamp.'],
  loading: ['正在本地读取…', 'Reading locally…'],
};
function reportImport() {
  const price = $('x2').previousElementSibling;
  price.textContent = applied ? pick('每笔净额 ($)', 'Net / payment ($)') : pick(...items[2]);
  $('apply').hidden = !preview || applied;
  const status = $('status');
  status.textContent = '';
  if (error) status.textContent = pick(...messages[error]);
  if (!preview) return;
  const { count, skipped, duplicates, net, cents } = preview;
  status.textContent =
    (example ? pick('模拟示例 · ', 'Synthetic sample · ') : '') +
    pick(
      '计入 ' + count + ' 笔，排除 ' + skipped + ' 笔，去重 ' + duplicates + ' 笔。预计净额合计 ',
      'Included ' +
        count +
        ', excluded ' +
        skipped +
        ', deduplicated ' +
        duplicates +
        '. Estimated proceeds ',
    ) +
    usd(Math.round(net * 100)) +
    pick('，每笔取 ', '. Per payment ') +
    usd(cents) +
    (applied ? pick(' · 已应用', ' · Applied') : '');
}
async function loadCSV(file) {
  const run = ++revision;
  preview = null;
  applied = false;
  example = !file;
  error = 'loading';
  reportImport();
  try {
    if (file && file.size > 5 * 1024 * 1024) throw Error('size');
    const text = file
      ? new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      : sampleCSV;
    if (run !== revision) return;
    preview = summarizeCSV(text);
    error = '';
  } catch (e) {
    if (run !== revision) return;
    error = Object.hasOwn(messages, e.message) ? e.message : 'format';
  }
  reportImport();
}
$('sample').href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(sampleCSV);
$('csv').onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) loadCSV(file);
};
$('demo').onclick = () => loadCSV(null);
$('apply').onclick = () => {
  if (!preview) return;
  $('x2').value = (preview.cents / 100).toFixed(2);
  $('x6').value = '0';
  applied = true;
  $('more').open = true;
  reportImport();
  draw();
};
$('f').addEventListener('input', (e) => {
  if (e.target.id === 'x2' || e.target.id === 'x6') {
    applied = false;
    reportImport();
  }
});
$('f').addEventListener('reset', () => {
  revision++;
  preview = null;
  error = '';
  applied = false;
  reportImport();
});

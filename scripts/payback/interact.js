const by = id => document.getElementById(id);
const inputs = [...document.querySelectorAll('input')];
const money = n => (n < -0.005 ? '−' : '') + '$' + Math.round(Math.abs(n)).toLocaleString('en-US');
const month = n => n ? (zh ? '第 ' + n + ' 个月' : 'Month ' + n) : (zh ? '期内未达到' : 'Not in 24 mo');
let csv;
function draw() {
  const ok = inputs.every(i => i.validity.valid);
  by('csv').hidden = !ok;
  by('language').hash = ok ? 'v1=' + inputs.map(i=>i.valueAsNumber).join(',') : '';
  by('data').replaceChildren();
  by('chart').replaceChildren();
  if (csv) URL.revokeObjectURL(csv);
  if (!ok) {
    for (let i=0; i<4; i++) by('m'+i).textContent = '—';
    by('note').textContent = zh ? '请检查标记的输入项。' : 'Check the highlighted inputs.';
    return;
  }
  const args = inputs.map(i => i.valueAsNumber);
  const {rows, milestones, funding} = project(args);
  [...milestones.map(month),money(funding)].forEach((s,i) => { by('m'+i).textContent=s; });
  const end = rows.at(-1);
  by('note').textContent = (zh ? '第 24 个月　累计利润 ' : 'Month 24   ·   Profit ') + money(end.profit)
    + (zh ? '　现金余额 ' : '   ·   Cash ') + money(end.cash);
  const points = [{profit:-args[8],cash:-args[8]}, ...rows];
  const hi = Math.max(0,...points.map(p => p.profit));
  const lo = Math.min(-1,...points.map(p => p.cash));
  const x = i => 94 + 22.6*i;
  const y = v => 18 + 202*(hi-v)/(hi-lo);
  const font = innerWidth < 620 ? 21 : 15;
  const tick = n => Math.abs(n) >= 100000 ? n.toExponential(1) : money(n);
  const labels = [hi,0,lo].filter((v,i) => i===1 || Math.abs(y(v)-y(0))>font+6);
  const grid = labels.map(v => '<path d="M94 '+y(v)+'h543" stroke="'+(v===0?'#7090b8':'#d4dfea')+'" stroke-dasharray="5 4"/><text text-anchor="end" x="86" y="'+(y(v)+5)+'">'+tick(v)+'</text>').join('');
  const dates = [0,6,12,18,24].map(i => '<text x="'+x(i)+'" y="257" text-anchor="middle">M'+i+'</text>').join('');
  const line = (key,color) => '<polyline points="'+points.map((r,i) => x(i)+','+y(r[key])).join(' ')+'" fill="none" stroke="'+color+'" stroke-width="4.5" stroke-linejoin="round"/><circle r="6" cx="'+x(24)+'" cy="'+y(end[key])+'" fill="'+color+'"/>';
  by('chart').innerHTML = '<g font-size="'+font+'" fill="#50617a">'+grid+dates+'</g>'+line('profit','#075dd6')+line('cash','#b55531');
  const cells = rows.map(r => Object.values(r).map((n,i) => i===0?n:n.toFixed(2)));
  by('data').innerHTML = cells.map(row => '<tr><td>'+row.join('</td><td>')+'</td></tr>').join('');
  csv = URL.createObjectURL(new Blob(['\ufeff'+[cols,...cells].map(row => row.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  by('csv').href = csv;
}
by('inputs').oninput = draw;
by('inputs').onsubmit = e => e.preventDefault();
by('inputs').onreset = () => requestAnimationFrame(draw);
addEventListener('resize',draw);
draw();

function loadShared() {
  if (!location.hash.startsWith('#v1=')) return;
  const raw=location.hash.slice(4).split(',');
  if(raw.length!==inputs.length || raw.some((s,i)=>{
    const probe=inputs[i].cloneNode();
    probe.value=s;
    return !s || !probe.validity.valid || !Number.isFinite(probe.valueAsNumber);
  })){by('note').textContent=zh?'分享参数无效。':'Invalid shared assumptions.';return;}
  inputs.forEach((el,i)=>{el.value=raw[i]});
  draw();
}
addEventListener('hashchange',loadShared);
loadShared();
by('copy').onclick=async()=>{
  if(!by('inputs').reportValidity())return;
  const link=location.href.split('#')[0]+'#v1='+inputs.map(i=>i.valueAsNumber).join(',');
  if(!confirm((zh?'链接中将包含以下全部 10 项参数，任何收到链接的人都能查看。确认复制？':'Anyone with this link can read all ten assumptions. Copy?')+'\n\n'+inputs.map(i=>i.parentElement.textContent+' '+i.value).join('\n')))return;
  try{await navigator.clipboard.writeText(link);by('copy').textContent=zh?'已复制':'Copied';}catch{prompt('URL',link);}
};
by('inputs').addEventListener('input',()=>{by('copy').textContent=zh?'复制方案链接':'Copy scenario link';if(location.hash)history.replaceState(null,'',location.pathname+location.search);});
by('inputs').addEventListener('reset',()=>{if(location.hash)history.replaceState(null,'',location.pathname+location.search);by('copy').textContent=zh?'复制方案链接':'Copy scenario link';});

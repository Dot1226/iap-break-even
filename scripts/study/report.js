const profile=by('profile'), churn=by('churn');
profiles.forEach(([en,cn],i)=>profile.add(new Option(zh?cn:en,i)));
let selected;
const pct=n=>Number(n.toFixed(4))+'%';
const amount=n=>money(n).replace(/\.00$/,'');
const copyLink=zh?'复制情景链接':'Copy case link';
function render(move=false){
  const [, ,base]=profiles[+profile.value];
  const c=+churn.value;
  const first=+profile.value*100+c*25;
  const args=(i,j)=>vary(base,churnFactors[c],priceFactors[i],paidFactors[j]);
  by('head').innerHTML='<tr><th scope="col">USD</th>'+paidFactors.map((_,j)=>'<th scope="col">'+pct(args(0,j)[2])+'</th>').join('')+'</tr>';
  by('body').replaceChildren();
  for(let i=0;i<5;i++){
    const row=by('body').insertRow();
    row.innerHTML='<th scope="row">'+amount(args(i,0)[3])+'</th>';
    for(let j=0;j<5;j++){
      const index=first+5*i+j;
      const a=args(i,j);
      const r=project(a),m=r.milestones[2];
      const button=document.createElement('button');
      button.textContent=m?'M'+m:'—';
      button.className=!m?'loss':m<=12?'early':'win';
      button.setAttribute('aria-label',[money(a[3]),pct(a[2]),period(m)].join(' · '));
      button.setAttribute('aria-pressed',index===selected);
      button.onclick=()=>{ selected=index;render(true) };
      row.insertCell().append(button);
      if(index!==selected)continue;
      const id='G'+String(index+1).padStart(4,'0');
      const {profit,cash}=r.rows.at(-1);
      by('result').textContent=id+' · '+money(a[3])+' × '+pct(a[2])+' · '+(zh?'现金回本 ':'Cash recovery ')+period(m)+
        (zh?'　24 个月累计利润 ':' · 24-month profit ')+money(profit)+(zh?'　期末现金 ':' · Ending cash ')+money(cash)+(zh?'　资金峰值 ':' · Peak need ')+money(r.funding);
      const labels=zh?'月安装,CPI,付费率 %,月价,流失率 %,费率 %,每人月服务费,月固定费用,开发费,回款延迟月数':'Monthly installs,CPI,Paid %,Price,Churn %,Fee %,Service per payer,Overhead,Build cost,Payout lag (mo)';
      by('assumptions').textContent=a.map((v,k)=>labels.split(',')[k]+' '+v).join(' · ');
      by('edit').href=home+'payback/'+(zh?'zh/':'')+'#v1='+a.join(',');
      by('lang').hash=id;
      by('copy').textContent=copyLink;
      if(move)history.replaceState(null,'','#'+id);
    }
  }
  if(move)document.querySelector('button[aria-pressed=true]').focus({preventScroll:true});
}
function load(){
  const n=/^#G\d{4}$/.test(location.hash)?Number(location.hash.slice(2)):0;
  if(!n&&selected!==undefined)return;
  selected=n>0&&n<=1000?n-1:41;
  profile.value=Math.floor(selected/100);
  churn.replaceChildren(...churnFactors.map((k,i)=>new Option(pct(k*profiles[+profile.value][2][4]),i)));
  churn.value=Math.floor(selected%100/25);
  render();
}
profile.onchange=churn.onchange=()=>{
  selected=+profile.value*100+Number(churn.value)*25+selected%25;
  const hash='#G'+String(selected+1).padStart(4,'0');
  history.replaceState(null,'',hash);
  load();
};
addEventListener('hashchange',()=>{load();if(/^#G\d{4}$/.test(location.hash))churn.scrollIntoView({block:'center'})});
async function copy(text,button){
  try{await navigator.clipboard.writeText(text);button.textContent=zh?'已复制':'Copied'}
  catch{prompt(zh?'请复制':'Copy',text)}
}
by('copy').onclick=()=>copy(home+'study/'+(zh?'zh/':'')+by('lang').hash,by('copy'));
by('embed').onclick=()=>copy(by('snippet').value,by('embed'));
load();

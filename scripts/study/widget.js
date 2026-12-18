const labels=zh?'每月安装量,每次安装成本,付费率 (%),月价,月流失率 (%),平台费率 (%),每人月服务成本,月固定支出,开发投入,回款延迟（月）':'Monthly installs,Cost per install,Paid (%),Monthly price,Churn (%/mo),Store fee (%),Cost per payer / mo,Fixed costs / mo,Upfront cost,Payout lag (mo)';
const defaults=[500,2,6,9.99,10,15,1,200,2000,1];
const fields=labels.split(',').map((name,i)=>{
  const el=document.createElement('input');
  el.type='number';el.min=0;el.required=true;
  el.max=[2,4,5].includes(i)?100:i===9?24:1000000;
  el.step=[0,9].includes(i)?1:'any';
  el.defaultValue=defaults[i];
  const wrapper=document.createElement('label');
  wrapper.append(name,el); by('fields').append(wrapper);
  return el;
});
function update(){
  const valid=fields.every(el=>el.validity.valid);
  by('badge').disabled=!valid;
  if(!valid){
    ['recover','cash','profit','need'].forEach(k=>by(k).textContent='—');
    by('recover').textContent=zh?'请检查输入':'Check inputs';
    return;
  }
  const r=project(fields.map(el=>el.valueAsNumber));
  by('recover').textContent=period(r.milestones[2]);
  by('need').textContent=money(r.funding);
  by('cash').textContent=money(r.rows.at(-1).cash);
  by('profit').textContent=money(r.rows.at(-1).profit);
}
by('form').oninput=update;
by('form').onreset=()=>setTimeout(update);
by('form').onsubmit=e=>e.preventDefault();
by('badge').onclick=()=>{
  if(!by('form').reportValidity())return;
  const m=project(fields.map(el=>el.valueAsNumber)).milestones[2];
  const status=m?'M'+m:(zh?'24 个月内未回本':'Unrecovered at M24');
  const w=m?56:153;
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+(145+w)+'" height="28" role="img" aria-label="'+label+' '+status+'"><rect width="100%" height="28" rx="5" fill="#193e39"/><rect x="145" width="'+w+'" height="28" rx="5" fill="'+(m?'#076955':'#944321')+'"/><g fill="white" text-anchor="middle" font-family="system-ui,sans-serif" font-size="12"><text x="72" y="18">'+label+'</text><text x="'+(145+w/2)+'" y="18">'+status+'</text></g></svg>';
  const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  const a=document.createElement('a');a.download='iap-payback.svg';a.href=url;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
};
update();

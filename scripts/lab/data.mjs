import {project} from '../payback/model.mjs';
// Synthetic monthly subscriptions. Each base row is [installs,CPI,CVR%,price,churn%,fee%,service,fixed,build,lag].
export const profiles = [
 ['AI photo','AI 图片',[500,2,6,9.99,10,15,1,200,2000,1]],
 ['AI video','AI 视频',[850,3.5,7,24.99,12,15,7,650,6000,1]],
 ['AI chat','AI 聊天',[1200,2.2,5,15.99,9,15,5,450,4200,1]],
 ['Coding','编程助手',[420,5,10,29,6,5,9,800,9000,0]],
 ['Fitness','运动健身',[1500,1.4,4,8.99,11,15,.5,600,5500,1]],
 ['Languages','语言学习',[900,1.8,5,11.99,8,15,1.2,500,4200,1]],
 ['Productivity','效率工具',[700,1.5,7,6.99,7,15,.25,250,2500,1]],
 ['Photography','摄影工具',[1100,1.25,5,7.99,12,15,.35,300,3200,1]],
 ['Micro SaaS','小型 SaaS',[250,6,9,24,5,4,3,400,5000,0]],
 ['Web checkout','Web2App',[800,2.4,6,12.99,9,5,1,400,4500,0]]
];
export const variants = [
 ['Baseline','基准',a=>a],
 ['Price +30% · CVR × 5/6','涨价 30% · 转化保留 5/6',a=>price(a,5/6)],
 ['Price +30% · CVR × 3/4','涨价 30% · 转化保留 3/4',a=>price(a,.75)],
 ['Price +30% · CVR × 2/3','涨价 30% · 转化保留 2/3',a=>price(a,2/3)],
 ['CPI +25%','获客单价 +25%',a=>{a[1]*=1.25;}],
 ['Churn −20%','流失率降低 20%',a=>{a[4]*=.8;}],
 ['Service cost × 2','服务成本翻倍',a=>{a[6]*=2;}],
 ['Payout +1 month','回款延后一个月',a=>{a[9]++;}],
 ['Store fee +10 pp','费率增加 10 个百分点',a=>{a[5]+=10;}],
 ['Installs × 2 · CPI +15%','安装翻倍 · 获客单价 +15%',a=>{a[0]*=2;a[1]*=1.15;}]
];
function price(a,multiple){a[3]=Number((a[3]*1.3).toFixed(2));a[2]*=multiple;}
// With fixed acquisition and linear subscriber costs, final cash is affine in conversion.
// Return the first whole basis point that makes cash nonnegative, or null if impossible.
export function minimumConversion(args) {
  const end = pct => {
    const input = [...args];
    input[2] = pct;
    return project(input).rows.at(-1).cash;
  };
  const zero = end(0), full = end(100);
  if (zero >= -1e-8) return 0;
  if (full < -1e-8) return null;
  const bp = Math.ceil(-zero * 10000 / (full - zero));
  return end((bp - 1) / 100) >= -1e-8 ? (bp - 1) / 100 : bp / 100;
}
export const experiments=profiles.flatMap(([profile,cn,base],p)=>variants.map(([variant,zh,apply],v)=>{
  const a=[...base];apply(a);
  const args=a.map(n=>Number(n.toFixed(6)));
  const {rows,milestones,funding}=project(args);
  return {id:'S'+String(10*p+v+1).padStart(3,'0'),profile,cn,variant,zh,args,milestones,
    floor:minimumConversion(args),funding,cash:rows.at(-1).cash,profit:rows.at(-1).profit};
}));

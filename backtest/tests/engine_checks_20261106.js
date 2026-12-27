// 엔진 검증 (Node, 네트워크 불필요): node backtest/tests/engine_checks_20261106.js
const E=require('../engine_20261030.js');
let seed=12345;const rnd=()=>(seed=(seed*1664525+1013904223)%4294967296)/4294967296;const g=()=>{let u=0;for(let i=0;i<12;i++)u+=rnd();return u-6};
const mkDates=(N,st='2012-01-02')=>{const a=[];let d=new Date(st);while(a.length<N){if(d.getDay()%6)a.push(d.toISOString().slice(0,10));d=new Date(+d+864e5)}return a};
let bad=0,checks=0;const fail=(m,x)=>{bad++;if(bad<15)console.log('  실패:',m,JSON.stringify(x))};const ok=(c,m,x)=>{checks++;if(!c)fail(m,x)};
const close=(a,b,t=1e-6)=>Math.abs(a-b)<=t*Math.max(1,Math.abs(a),Math.abs(b));
console.log('1) 세금 규칙 (simulateTargets)');
{const dates=mkDates(700,'2013-01-02'),fl=a=>dates.map((_,i)=>a.includes(i)),ev=(a,t)=>({f:fl(a),t,d:1,fill:'c',label:'e'}),o={delay:1,init:1,cashRate:0,tax:.22,fee:0};
 let px=dates.map((_,i)=>100*Math.pow(1.001,i)),r=E.simulateTargets(dates,px,null,[],o);
 ok(r.paid===0&&close(r.eqP[699],r.eq[699]-.22*(r.eq[699]-100)),'매도 없으면 세금 없음, 마지막 즉시 22%',[r.paid]);
 px=dates.map(()=>100);for(let i=20;i<700;i++)px[i]=150;for(let i=60;i<700;i++)px[i]=120;
 r=E.simulateTargets(dates,px,null,[ev([19,59],0),ev([24],1)],o);
 const T=r.list.filter(x=>x.side==='T');ok(T.length===1&&T[0].i===dates.findIndex(d=>d>='2014-05-01')&&close(T[0].amt,4.4),'이익 50·손실 30 통산 순이익 20의 22%를 다음해 5/1 납부',T.map(x=>x.amt));
 px=dates.map(()=>100);for(let i=20;i<700;i++)px[i]=80;r=E.simulateTargets(dates,px,null,[ev([19],0)],o);ok(r.paid===0,'손실만 있으면 세금 0',r.paid);
 px=dates.map(()=>100);r=E.simulateTargets(dates,px,null,[ev([10],0)],{...o,cashRate:.1});ok(r.paid===0&&close(r.eqL[699],r.eq[699]),'현금 이자는 과세 제외',[r.paid]);}
console.log('2) 퍼즈: 손익 항등식·연도별 세금·5/1 납부일 (세금·수수료·방어 ETF·상장 전·시가 체결)');
{let n=0;for(let t=0;t<2000;t++){const N=400+Math.floor(rnd()*700),ds=mkDates(N,'2015-01-02');let p=100,q=50;const px=[],py=[],ox=[],oy=[],cut=rnd()<.5?Math.floor(N*rnd()*.5):0;
  for(let i=0;i<N;i++){p*=1+(rnd()-.49)*.06;q*=1+(rnd()-.5)*.01;px.push(p);py.push(i<cut?NaN:q);ox.push(rnd()<.05?NaN:p*(1+(rnd()-.5)*.02));oy.push(i<cut||rnd()<.08?NaN:q*(1+(rnd()-.5)*.02))}
  const evs=[];for(let k=0;k<3;k++)evs.push({f:ds.map(()=>rnd()<.03),t:Math.round(rnd()*4)/4,d:1+Math.floor(rnd()*3),fill:rnd()<.5?'o':'c',label:'e'+k});
  const tax=rnd()<.3?0:.22,r=E.simulateTargets(ds,px,rnd()<.5?py:null,evs,{delay:1,init:rnd()<.5?0:1,cashRate:rnd()*.05,tax,fee:rnd()<.5?0:.003,ox,oy});n++;
  const m=N-1,pn=r.pnl;ok(Number.isFinite(r.eqP[m])&&close(r.eqP[m]-100,pn.x+pn.y.reduce((a,b)=>a+b,0)+pn.int-pn.tax-pn.unreal,1e-9),'손익 항등식(최종−100 = 매매손익+방어손익+이자−납부세금−마지막 청산세금)',{t});
  ok(r.eq.every(v=>v>=0)&&close(r.unpaid,pn.unpaidTax,1e-12),'eq는 0 이상이고 unpaid === pnl.unpaidTax',{t,u:r.unpaid,pu:pn.unpaidTax});
  ok(r.list.filter(x=>x.side==='T'&&!(x.amt>0)).length===0,'0원 세금(T) 거래 행이 쌓이지 않음',{t});
  const g={};for(const x of r.list)if(x.side==='S'){const y=ds[x.i].slice(0,4);g[y]=(g[y]||0)+x.gain}
  const ys=[...new Set(ds.map(d=>d.slice(0,4)))];ys.slice(0,-1).forEach(y=>ok(close(r.taxY[y]||0,tax*Math.max(0,g[y]||0),1e-9),'연도별 세금 = 세율 × 그 해 매도 손익 합(음수면 0)',{t,y}));
  for(const x of r.list)if(x.side==='T')ok(ds[x.i].slice(5)>='05-01'&&!(x.i>0&&ds[x.i-1].slice(0,4)===ds[x.i].slice(0,4)&&ds[x.i-1].slice(5)>='05-01'),'세금은 5/1 이후 첫 거래일에 납부',{t,d:ds[x.i]})}
 console.log('   검사',n,'건')}
console.log('3) 방어 ETF 상장 전 = 현금 (수수료 0이면 상장일까지 자산이 현금 전략과 같음)');
{for(let t=0;t<300;t++){const N=300,ds=mkDates(N),cut=10+Math.floor(rnd()*200);let p=100,q=50;const px=[],py=[];for(let i=0;i<N;i++){p*=1+(rnd()-.49)*.05;q*=1+(rnd()-.5)*.01;px.push(p);py.push(i<cut?NaN:q)}
  const evs=[{f:ds.map(()=>rnd()<.04),t:0,d:1,fill:'c',label:'dn'},{f:ds.map(()=>rnd()<.04),t:1,d:1,fill:'c',label:'up'}],o={delay:1,init:1,cashRate:.03,tax:.22,fee:0};
  const a=E.simulateTargets(ds,px,py,evs,o),c=E.simulateTargets(ds,px,null,evs,o);let same=true;for(let i=0;i<=cut;i++)if(!close(a.eq[i],c.eq[i],1e-12))same=false;ok(same,'상장 전 구간은 현금 전략과 같음',{t,cut})}}
console.log('4) ROC·HV 규칙과 HV 비중조절 — 독립 구현과 일치');
{let hits=0,ords=0;for(let t=0;t<200;t++){const N=80+Math.floor(rnd()*400);let a=100;const px=[];for(let i=0;i<N;i++){a*=1+(rnd()-.49)*(i%90<40?.02:.09);px.push(a)}
  const n=2+Math.floor(rnd()*40),th=.1+rnd()*.5,sd=i=>{const r=[];for(let j=i-n+1;j<=i;j++)r.push(Math.log(px[j])-Math.log(px[j-1]));const m=r.reduce((x,y)=>x+y,0)/n;return Math.sqrt(r.reduce((x,y)=>x+(y-m)**2,0)/(n-1))*Math.sqrt(252)};
  const R=E.ruleFlags(px,{ty:'roc',n}),H=E.ruleFlags(px,{ty:'hv',n,th}),M=E.ruleFlags(px,{ty:'ma',n}),C=E.crossFlags(px,n);let same=true;
  for(let i=0;i<N;i++){const ok1=i>n,ru=ok1&&px[i-1]<=px[i-1-n]&&px[i]>px[i-n],rd=ok1&&px[i-1]>=px[i-1-n]&&px[i]<px[i-n],hu=ok1&&sd(i-1)<=th&&sd(i)>th,hd=ok1&&sd(i-1)>=th&&sd(i)<th;if(R.up[i]!==ru||R.dn[i]!==rd||H.up[i]!==hu||H.dn[i]!==hd||M.up[i]!==C.up[i]||M.dn[i]!==C.dn[i])same=false;hits+=ru+rd+hu+hd}
  ok(same,'ruleFlags 가 독립 구현과 다름',{t,n,th});
  // 비중조절: 날마다 원래 목표 × 배수를 10%p 로 반올림, 마지막 주문과 step 이상 벌어지거나 0·100% 일 때만 주문
  const h={n,vol:.2+rnd()*.6,lev:1+Math.floor(rnd()*3)},step=[.1,.2,.3][t%3],init=[0,.5,1][t%3],evs=[{f:R.up,t:1,d:2,fill:'o',label:'규칙1 ROC↑ → 100% (시가)',rk:1,dir:'up'},{f:R.dn,t:0,d:1,fill:'c',label:'규칙1 ROC↓ → 0% (종가)',rk:1,dir:'dn'}];
  const o=E.hvEvents(evs,E.hvScale(px,h),init,step);let base=init,cur=init,good=o.length===1&&o[0].fill==='o';
  for(let i=0;i<N;i++){if(R.up[i])base=1;if(R.dn[i])base=0;const w=Math.round(base*(i>=n?Math.min(1,h.vol/h.lev/sd(i)):1)*10)/10,go=w!==cur&&(w===0||w===1||Math.abs(w-cur)>step-1e-9);if(go)cur=w;const q=o[0].q[i];if(o[0].f[i]!==go||(go&&(q.t!==w||q.dir!==(R.up[i]?'up':R.dn[i]?'dn':'hv')||!q.label.includes('→ '+Math.round(w*100)+'%'))))good=false;ords+=go}
  ok(good&&o.now===cur,'hvEvents 가 독립 구현과 다름',{t,n,step});
  // q 배열 이벤트 = 같은 날짜·목표를 목표별 이벤트로 나눈 것
  const ds=mkDates(N),oo={delay:1,init,cashRate:.02,tax:.22,fee:.001,ox:px.map(v=>v*.99)},E2=o[0].q.map((q,i)=>q&&{...q,d:q.d==null?undefined:q.d,f:px.map((_,j)=>j===i)}).filter(Boolean),A=E.simulateTargets(ds,px,null,o,oo),B=E.simulateTargets(ds,px,null,E2,oo);ok(A.eq.every((v,i)=>v===B.eq[i])&&A.trades===B.trades,'날마다 목표가 다른 이벤트의 체결',{t})}
 ok(hits>100&&ords>100,'신호가 켜져야 검사가 의미 있음',[hits,ords]);console.log('   신호',hits,'건, 비중조절 주문',ords,'건');
 ok(E.ruleNeed({ty:'ma',n:20})===20&&E.ruleNeed({ty:'roc',n:20})===21&&E.ruleNeed({ty:'hv',n:20})===21,'필요 일수');ok(E.hvScale([100,100,100,100],{n:2,vol:.5,lev:3}).every(v=>v===1),'HV 0·값 없음이면 배수 1')}
console.log('4-2) 비상 정지 — 독립 구현과 일치, 정지가 없으면 원래와 똑같음');
{let stops=0;for(let t=0;t<200;t++){const N=150+Math.floor(rnd()*300);let a=100;const px=[];for(let i=0;i<N;i++){a*=1+(rnd()-.49)*(i%130<90?.02:.09);px.push(a)}
  const n=5+Math.floor(rnd()*25),th=.15+rnd()*.35,init=[0,.5,1][t%3],ds=mkDates(N),oo={delay:1+t%2,init,cashRate:.02,tax:.22,fee:.001,ox:px.map(v=>v*.99)},R=E.ruleFlags(px,{ty:'ma',n:10}),evs=[{f:R.up,t:[1,.6][t%2],d:2,fill:'o',label:'u'},{f:R.dn,t:0,d:1,fill:'o',label:'d'}];
  const src=t%4===3?E.hvEvents(evs,E.hvScale(px,{n:10,vol:.5,lev:3}),init,.1):evs,off=E.brakeFlags(px,{n,th}),out=E.brakeEvents(src,off,init),H=E.hvSeries(px,n);
  // 독립 구현: 날마다 주문 하나(목표)를 정한다
  let base=init,was=false,good=true;const want=[];for(let i=0;i<N;i++){const o=H[i]>th;let e=null;for(const v of src)if(v.f[i])e=v.q?v.q[i].t:v.t;if(e!=null)base=e;want.push(o?(was?null:0):was?(base>0?base:null):e);if(o&&!was)stops++;was=o}
  const got=px.map((_,i)=>{let e=null;for(const v of out)if(v.f[i])e=v.q?v.q[i].t:v.t;return e});ok(got.every((v,i)=>v===want[i]),'brakeEvents 가 독립 구현과 다름',{t,n,th});
  const A=E.simulateTargets(ds,px,null,src,oo),B=E.simulateTargets(ds,px,null,E.brakeEvents(src,E.brakeFlags(px,{n,th:9}),init),oo);ok(A.eq.every((v,i)=>v===B.eq[i])&&A.trades===B.trades,'정지가 없으면 결과가 원래와 똑같음',{t});
  const S=E.simulateTargets(ds,px,null,out,oo);let held=true;for(let i=oo.delay;i<N;i++){let all=true;for(let j=i-oo.delay;j<=i;j++)if(!off[j])all=false;if(all&&S.w[i]>1e-12)held=false}ok(held,'정지 중(체결 뒤)에는 주식 0%',{t})}
 ok(stops>100,'정지가 일어나야 검사가 의미 있음',stops);console.log('   정지',stops,'회')}
console.log('4-3) ATR 비상 정지 지표');
{for(let t=0;t<100;t++){const N=60+Math.floor(rnd()*200),n=2+Math.floor(rnd()*40);let a=100;const px=[],tr=[];for(let i=0;i<N;i++){a*=1+(rnd()-.5)*.05;px.push(a);tr.push(rnd()<.1?undefined:rnd()*.06)}
  const th=.01+rnd()*.04,v=E.atrSeries(px,tr,n),fl=E.brakeFlags(px,{ty:'atr',n,th},tr);let good=true;for(let i=0;i<N;i++){let w=NaN;if(i>=n){w=0;for(let j=0;j<n;j++){const k=i-j;w+=(tr[k]===undefined?Math.abs(px[k]-px[k-1])/px[k-1]:tr[k])/n}}if(i<n?!Number.isNaN(v[i])||fl[i]:!close(v[i],w,1e-9)||fl[i]!==(v[i]>th))good=false}ok(good,'atrSeries 가 독립 구현과 다름',{t,n})}
 const px=Array.from({length:80},(_,i)=>100+Math.sin(i)*5);ok(E.brakeFlags(px,{n:10,th:.3}).every((x,i)=>x===E.brakeFlags(px,{ty:'hv',n:10,th:.3})[i]),'지표를 안 적으면 HV')}
console.log('4-4) 비상 정지 탈출 지연');
{let cut=0;for(let t=0;t<150;t++){const N=150+Math.floor(rnd()*200),n=3+Math.floor(rnd()*10),d=1+Math.floor(rnd()*8);let a=100;const px=[];for(let i=0;i<N;i++){a*=1+(rnd()-.49)*(i%60<40?.02:.07);px.push(a)}
  const th=.25+rnd()*.3,raw=E.hvSeries(px,n).map(v=>v>th),f=E.brakeFlags(px,{n,th,d});ok(f.every((x,i)=>{let w=true;for(let j=0;j<d;j++)if(!raw[i-j])w=false;return x===w}),'N일 연속일 때만 정지',{t,d});raw.forEach((x,i)=>{if(x&&!f[i]&&!raw[i+1])cut++});
  const ds=mkDates(N),R=E.ruleFlags(px,{ty:'ma',n:10}),evs=[{f:R.up,t:1,d:1,fill:'c'},{f:R.dn,t:0,d:1,fill:'c'}],S=E.simulateTargets(ds,px,null,E.brakeEvents(evs,f,1,1),{delay:3,init:1,cashRate:0,tax:0,fee:0});let good=true;for(let i=1;i<N;i++)if(f[i-1]&&f[i]&&S.w[i]>1e-12)good=false;ok(good,'처음 넘은 날부터 N거래일째에 0% (기본 지연과 무관, 바로 다음 날 풀리면 취소)',{t,d});
  ok(E.brakeFlags(px,{n,th}).every((x,i)=>x===raw[i])&&E.brakeNeed({n,th})===n+1&&E.brakeNeed({n,th,d})===n+d,'지연을 비우면 바로 정지, 필요 일수')}
 ok(cut>50,'취소되는 경우가 있어야 검사가 의미 있음',cut)}
console.log('4-9) 레버리지 상장 전 추정 시세');
{for(let t=0;t<50;t++){const N=300,ds=mkDates(N),cut=50+Math.floor(rnd()*200),lev=2+t%2;let a=100;const base=ds.map(d=>[d,a*=1+(rnd()-.49)*.03]),rate=ds.filter((_,i)=>i%3===0).map((d,i)=>[d,i%7]);
  // 독립 구현: 앞에서부터 곱해 만든 지수를 상장일 종가에 맞춤
  let v=1,ir=rate[0][1];const ix=[1];for(let i=1;i<N;i++){const q=rate.filter(r=>r[0]<=ds[i]).at(-1);if(q)ir=q[1];v*=1+lev*(base[i][1]/base[i-1][1]-1)-((lev-1)*(ir/100+.005)+.0095)*((new Date(ds[i])-new Date(ds[i-1]))/864e5)/365;ix.push(v)}
  const real=ds.slice(cut).map((d,i)=>[d,50+i,49+i]),o=E.synthRows(real,base,rate,lev);ok(o.length===N&&o.every((r,i)=>r[0]===ds[i])&&o.slice(cut).every((r,i)=>r===real[i])&&o.slice(0,cut).every((r,i)=>close(r[1],50*ix[i]/ix[cut],1e-9)&&r[2]===null),'추정 시세가 독립 구현과 같고 실제 구간은 그대로',{t})}
 ok(E.synthRows([['2020-01-02',1,1]],[['2019-01-02',1]],[],3).length===1,'상장일에 기초 시세가 없으면 채우지 않음')}
console.log('5) 목표 주식비율(simulateTargets): 0%→50% 는 50% 매수, 100%→50% 는 50% 매도, 마지막 신호만 따름, 같은 날 겹치면 뒤 이벤트 우선');
{const n=14,px=Array.from({length:n},(_,i)=>100),ds=px.map((_,i)=>'2020-03-'+String(i+2).padStart(2,'0')),fl=(...d)=>px.map((_,i)=>d.includes(i));
 const run=(init,evs,py)=>E.simulateTargets(ds,px,py||null,evs,{delay:1,init,cashRate:0,tax:0,fee:0});
 { const r=run(0,[{f:fl(3),t:.5,d:1,label:'a',rk:1,dir:'up'}]);ok(r.list.length===1&&Math.abs(r.w[4]-.5)<1e-12&&r.list[0].side==='B'&&Math.abs(r.list[0].amt-50)<1e-9,'0% 였을 때 목표 50% → 총자산의 50% 매수',r.list.map(x=>x.side+x.amt)) }
 { const r=run(1,[{f:fl(3),t:.5,d:1,label:'a',rk:1,dir:'dn'}]);ok(r.list.filter(x=>x.si===3).length===1&&r.list.find(x=>x.si===3).side==='S'&&Math.abs(r.w[4]-.5)<1e-12,'100% 였을 때 목표 50% → 50% 매도',r.list.map(x=>x.side+x.amt)) }
 { const r=run(1,[{f:fl(3),t:0,d:1,label:'a',rk:1,dir:'dn'}]);ok(Math.abs(r.w[4])<1e-12,'목표 0% → 전액 매도') }
 { const r=run(.5,[{f:fl(3),t:.5,d:1,label:'a',rk:1,dir:'up'}]);ok(r.list.length===1,'이미 목표 비중이면 거래 없음(시작 매수만)',r.list.length) }
 { const ox=px.map(()=>90),r=E.simulateTargets(ds,px.map(()=>100),null,[{f:fl(3),t:1,d:1,label:'시가',rk:1,dir:'up',fill:'o'}],{delay:1,init:0,cashRate:0,tax:0,fee:0,ox});ok(r.list.length===1&&r.list[0].price===90&&Math.abs(r.list[0].qty-100/90)<1e-12,'시가 체결이면 시가로 체결(체결가 90, 수량 100/90)',r.list.map(x=>x.price+':'+x.qty)) }
 { const ox=px.map(()=>90),r=E.simulateTargets(ds,px.map(()=>100),null,[{f:fl(3),t:1,d:1,label:'종가',rk:1,dir:'up',fill:'c'}],{delay:1,init:0,cashRate:0,tax:0,fee:0,ox});ok(r.list[0].price===100,'종가 체결(기본)이면 종가로 체결') }
 { const r=run(0,[{f:fl(3),t:1,d:3,label:'긴지연',rk:1,dir:'up'},{f:fl(4),t:0,d:1,label:'짧은',rk:2,dir:'dn'}]);ok(r.list.length===0&&r.w.every(v=>v===0),'지연 중 새 신호가 나오면 이전 대기 주문은 취소(마지막 신호만): 100% 대기 중 0% 신호 → 거래 없음',r.list.map(x=>x.label)) }
 { const r=run(0,[{f:fl(3),t:.3,d:1,label:'bt',rk:9,dir:'bt'},{f:fl(3),t:1,d:1,label:'ma',rk:1,dir:'up'}]);ok(Math.abs(r.w[4]-1)<1e-12,'같은 날 겹치면 배열 뒤 이벤트가 이김(뒤=우선)',r.w[4]) }
 { const r=run(1,[{f:fl(3),t:0,d:1,label:'x',rk:1,dir:'dn'},{f:fl(5),t:1,d:1,label:'y',rk:1,dir:'up'}]);ok(Math.abs(r.w[4])<1e-12&&Math.abs(r.w[6]-1)<1e-12,'매도 후 다시 목표 100% → 전액 재매수') }
}
{ // 독립 구현(값 기준)과 일치: 현금 / 방어자산 1개, 세금·수수료 0 (방어 ETF 시가 체결·결측 종가 대체 포함)
 const ref=(px,py,evs,init,dflt,ig,ox,oy)=>{const n=px.length,pos=v=>Number.isFinite(v)&&v>0;
  let cash=0,S=init*100/px[0],D=py?(1-init)*100/py[0]:0;if(!py)cash=(1-init)*100;let pend=null;const eq=[],w=[];
  for(let i=0;i<n;i++){if(i>0)cash*=ig[i];
   if(pend&&pend.day===i){const hasOx=!!(ox&&pos(ox[i])),hasOy=!!(oy&&pos(oy[i]));
    let atOpen=pend.fill==='o'&&hasOx&&(!py||!(D>0)||hasOy);
    let pe=atOpen?ox[i]:px[i],pye=py?(atOpen?(hasOy?oy[i]:NaN):py[i]):0;
    let sv=S*pe,dv=D>0?D*pye:0,tot=cash+sv+dv,want=pend.t*tot;
    if(atOpen&&py&&sv>want+1e-9*Math.max(tot,1)&&!hasOy){
     atOpen=false;pe=px[i];pye=py[i];sv=S*pe;dv=D*pye;tot=cash+sv+dv;want=pend.t*tot}
    pend=null;const eps=1e-9*Math.max(tot,1);
    if(sv>want+eps){const amt=sv-want;S=want/pe;if(py)D+=amt/pye;else cash+=amt}
    else if(want>sv+eps){let need=want-sv;const c=Math.min(cash,need);cash-=c;need-=c;if(need>0&&py)D-=need/pye;S=want/pe}}
   for(const e of evs)if(e.f[i]){const d=e.d!=null?e.d:dflt;pend=i+d<n?{day:i+d,t:e.t,fill:e.fill}:null}
   const v=cash+S*px[i]+(py?D*py[i]:0);eq.push(v);w.push(S*px[i]/v)}return{eq,w}};
 let tot=0,worst=0;for(let tt=0;tt<1500;tt++){const N=[30,120,400][tt%3];let a=100,b=100;const px=[],py=[],ox=[],oy=[];for(let i=0;i<N;i++){const pa=a,pb=b;a*=1+(rnd()-.5)*.06;b*=1+(rnd()-.45)*.01;px.push(a);py.push(b);ox.push(rnd()<.1?NaN:pa*(1+(rnd()-.5)*.03));oy.push(rnd()<.15?NaN:pb*(1+(rnd()-.5)*.02))}
  const ds=px.map((_,i)=>{const d=new Date('2015-01-02');d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10)});
  const K=1+Math.floor(rnd()*4),evs=[];for(let k=0;k<K;k++){const f=px.map(()=>rnd()<.06);evs.push({f,t:[0,.25,.5,.8,1][Math.floor(rnd()*5)],d:rnd()<.5?undefined:1+Math.floor(rnd()*4),fill:rnd()<.5?'o':'c',label:'e'+k,rk:k+1,dir:'up'})}
  const init=[0,.5,1][tt%3],useY=tt%2===0,dflt=1+Math.floor(rnd()*3),cr=[0,.04][tt%2],passOy=tt%10!==0?oy:undefined;
  const o={init,delay:dflt,cashRate:cr,tax:0,fee:0,ox,oy:passOy},sim=E.simulateTargets(ds,px,useY?py:null,evs,o),R=ref(px,useY?py:null,evs,init,dflt,E.interestFactors(ds,cr),ox,passOy);tot++;
  let md=0;for(let i=0;i<N;i++)md=Math.max(md,Math.abs(sim.eq[i]-R.eq[i])/Math.max(1,R.eq[i]),Math.abs(sim.w[i]-R.w[i]));worst=Math.max(worst,md);ok(md<1e-9,'simulateTargets 가 독립 구현과 다름',{tt,useY,md})}
 console.log('   검사',tot,'건, 최대 오차',worst.toExponential(2))}
console.log('5-2) 체결일 당일 신호는 그날 주문을 취소하지 못함');
{const ds=mkDates(12),px=ds.map((_,i)=>100+i),ox=px.map(v=>v-.5),fl=(...a)=>ds.map((_,i)=>a.includes(i)),go=(evs,init)=>E.simulateTargets(ds,px,null,evs,{delay:1,init,cashRate:0,tax:0,fee:0,ox,sigs:true});
 for(const fill of ['o','c']){let r=go([{f:fl(3),t:1,d:1,fill,label:'매수'},{f:fl(4),t:0,d:1,fill,label:'매도'}],0);ok(r.list.length===2&&r.list[0].i===4&&r.list[0].side==='B'&&r.list[0].price===(fill==='o'?103.5:104)&&r.list[1].i===5&&r.list[1].side==='S'&&r.sigs.every(x=>x.st==='x'),fill+': 3일 신호는 4일에 체결되고, 4일 종가 신호는 5일에 체결',r.list.map(x=>x.side+x.i));
  r=go([{f:fl(3),t:1,d:2,fill,label:'매수'},{f:fl(4),t:0,d:1,fill,label:'매도'}],0);ok(r.list.length===0&&r.sigs[0].st==='c'&&r.sigs[1].st==='x',fill+': 체결 전날까지 나온 반대 신호는 전처럼 취소',r.list.map(x=>x.side+x.i))}
 // 앞날을 보지 않는지: i 일까지의 체결은 i 일 종가 신호를 바꿔도 같아야 함
 let same=true;for(let t=0;t<300;t++){const N=60,D=mkDates(N);let a=100;const p=[],o=[];for(let i=0;i<N;i++){const q=a;a*=1+(rnd()-.5)*.06;p.push(a);o.push(q*(1+(rnd()-.5)*.02))}const f1=D.map(()=>rnd()<.2),f2=D.map(()=>rnd()<.2),k=20+Math.floor(rnd()*30),mk=(x,y)=>[{f:x,t:1,d:1+t%3,fill:t%2?'o':'c'},{f:y,t:0,d:1,fill:t%2?'o':'c'}],O={delay:1,init:t%2,cashRate:0,tax:0,fee:0,ox:o},A=E.simulateTargets(D,p,null,mk(f1,f2),O),g1=f1.slice(),g2=f2.slice();g1[k]=!g1[k];g2[k]=rnd()<.5;const B=E.simulateTargets(D,p,null,mk(g1,g2),O);for(let i=0;i<=k;i++)if(A.eq[i]!==B.eq[i])same=false}ok(same,'k일 종가 신호가 k일까지의 체결을 바꾸지 않음(앞날을 보지 않음)')}
console.log('6) 신호 기록(sigs): 체결/대기/취소 상태, 결과는 기록 여부와 무관');
{const ds=mkDates(20),px=ds.map(()=>100),fl=a=>ds.map((_,i)=>a.includes(i)),ox=px.map(()=>95);
 const ev=(f,t,d,fill)=>({f:fl(f),t,d,label:'이평1 5일↑ → '+t*100+'%',rk:1,dir:'up',fill});
 const oo={delay:1,init:0,cashRate:0,tax:0,fee:0,ox};
 let r=E.simulateTargets(ds,px,null,[ev([5],1,1,'o')],{...oo,sigs:true});
 ok(r.sigs.length===1&&r.sigs[0].st==='x'&&r.sigs[0].si===5&&r.sigs[0].day===6&&r.sigs[0].px===95&&r.sigs[0].did==='B'&&r.sigs[0].w0===0,'체결된 신호: 신호일·체결일·시가·매수',r.sigs);
 r=E.simulateTargets(ds,px,null,[ev([19],1,2,'c')],{...oo,sigs:true});
 ok(r.sigs.length===1&&r.sigs[0].st==='p'&&r.sigs[0].day===21&&r.trades===0,'마지막 날 신호는 대기(체결일이 데이터 밖)',r.sigs);
 r=E.simulateTargets(ds,px,null,[ev([5],1,3,'c'),{...ev([6],0,1,'c'),dir:'dn'}],{...oo,sigs:true,init:1});
 ok(r.sigs[0].st==='c'&&r.sigs[1].st==='x'&&r.sigs[1].did==='S','새 신호가 나오면 이전 대기 주문은 취소',r.sigs);
 r=E.simulateTargets(ds,px,null,[ev([5],1,1,'c')],{...oo,sigs:true,init:1});ok(r.sigs[0].st==='x'&&r.sigs[0].did==='','이미 같은 비중이면 체결돼도 매매 없음',r.sigs);
 const a1=E.simulateTargets(ds,px.map((v,i)=>v+i),null,[ev([3,9],.5,2,'o')],{...oo,sigs:true}),a2=E.simulateTargets(ds,px.map((v,i)=>v+i),null,[ev([3,9],.5,2,'o')],oo);
 ok(JSON.stringify(a1.eq)===JSON.stringify(a2.eq)&&a2.sigs===null,'신호 기록을 켜도 결과 동일',0)}
console.log('7) 방어 ETF 시가 체결·결측 종가 대체 (항목 3)');
{const ds=mkDates(10,'2020-03-02'),fl=a=>ds.map((_,i)=>a.includes(i));
 // (a) fill='o', Y->X: ox=90, px=100, oy=105, py=120
 {const px=ds.map(()=>100),py=ds.map(()=>100),ox=ds.map(()=>100),oy=ds.map(()=>100);
  ox[4]=90;oy[4]=105;py[4]=120;
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:1,d:1,fill:'o',label:'up'}],{delay:1,init:0,cashRate:0,tax:0,fee:0,ox,oy});
  const sY=r.list.find(x=>x.si===3&&x.side==='S'&&x.asset==='Y'),bX=r.list.find(x=>x.si===3&&x.side==='B'&&x.asset==='X');
  ok(sY&&bX&&sY.price===105&&bX.price===90&&sY.fill==='o'&&bX.fill==='o'&&close(bX.qty,105/90,1e-12),'Y->X 시가 체결: Y 105 매도 -> X 90 매수, fill=o',r.list)}
 // (b) fill='o', X->Y: ox=110, px=100, oy=95, py=80
 {const px=ds.map(()=>100),py=ds.map(()=>100),ox=ds.map(()=>100),oy=ds.map(()=>100);
  ox[4]=110;oy[4]=95;py[4]=80;
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:0,d:1,fill:'o',label:'dn'}],{delay:1,init:1,cashRate:0,tax:0,fee:0,ox,oy});
  const sX=r.list.find(x=>x.si===3&&x.side==='S'&&x.asset==='X'),bY=r.list.find(x=>x.si===3&&x.side==='B'&&x.asset==='Y');
  ok(sX&&bY&&sX.price===110&&bY.price===95&&sX.fill==='o'&&bY.fill==='o'&&close(bY.qty,110/95,1e-12),'X->Y 시가 체결: X 110 매도 -> Y 95 매수, fill=o',r.list)}
 // (c) fill='o', Y->X, oy 결측 -> 전체 종가 대체
 {const px=ds.map(()=>100),py=ds.map(()=>100),ox=ds.map(()=>100),oy=ds.map(()=>100);
  ox[4]=90;oy[4]=NaN;py[4]=120;
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:1,d:1,fill:'o',label:'up'}],{delay:1,init:0,cashRate:0,tax:0,fee:0,ox,oy});
  const sY=r.list.find(x=>x.si===3&&x.side==='S'&&x.asset==='Y'),bX=r.list.find(x=>x.si===3&&x.side==='B'&&x.asset==='X');
  ok(sY&&bX&&sY.price===120&&bX.price===100&&sY.fill==='c'&&bX.fill==='c','Y->X oy 결측 시 X·Y 모두 종가 대체, fill=c',r.list)}
 // (c-2) fill='o', X->Y, oy 결측 -> 전체 종가 대체
 {const px=ds.map(()=>100),py=ds.map(()=>100),ox=ds.map(()=>100),oy=ds.map(()=>100);
  ox[4]=110;oy[4]=NaN;py[4]=80;
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:0,d:1,fill:'o',label:'dn'}],{delay:1,init:1,cashRate:0,tax:0,fee:0,ox,oy});
  const sX=r.list.find(x=>x.si===3&&x.side==='S'&&x.asset==='X'),bY=r.list.find(x=>x.si===3&&x.side==='B'&&x.asset==='Y');
  ok(sX&&bY&&sX.price===100&&bY.price===80&&sX.fill==='c'&&bY.fill==='c','X->Y oy 결측 시 X·Y 모두 종가 대체, fill=c',r.list)}
 // (c-3) fill='o', Y->X, ox 결측 -> 전체 종가 대체
 {const px=ds.map(()=>100),py=ds.map(()=>100),ox=ds.map(()=>100),oy=ds.map(()=>100);
  ox[4]=NaN;oy[4]=105;py[4]=120;
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:1,d:1,fill:'o',label:'up'}],{delay:1,init:0,cashRate:0,tax:0,fee:0,ox,oy});
  const sY=r.list.find(x=>x.si===3&&x.side==='S'&&x.asset==='Y'),bX=r.list.find(x=>x.si===3&&x.side==='B'&&x.asset==='X');
  ok(sY&&bX&&sY.price===120&&bX.price===100&&sY.fill==='c'&&bX.fill==='c','Y->X ox 결측 시 X·Y 모두 종가 대체, fill=c',r.list)}
 // (d) 복수 방어 ETF 중 하나라도 시가 결측 -> 주문 전체 종가 대체 (양방향)
 {const px=ds.map(()=>100),py=[ds.map(()=>80),ds.map(()=>50)],ox=ds.map(()=>110),oy=[ds.map(()=>95),ds.map(()=>52)];
  oy[1][4]=NaN;
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:0,d:1,fill:'o',label:'dn'}],{delay:1,init:1,cashRate:0,tax:0,fee:0,ox,oy});
  const tr=r.list.filter(x=>x.si===3);
  ok(tr.length===3&&tr.every(x=>x.fill==='c')&&tr.find(x=>x.asset==='X').price===100&&tr.find(x=>x.yi===0).price===80&&tr.find(x=>x.yi===1).price===50,'복수 Y 중 하나라도 oy 결측 시 X·Y0·Y1 모두 종가 대체(X->Y)',tr)}
 {const px=ds.map(()=>100),py=[ds.map(()=>120),ds.map(()=>60)],ox=ds.map(()=>90),oy=[ds.map(()=>105),ds.map(()=>55)];
  oy[1][4]=NaN;
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:1,d:1,fill:'o',label:'up'}],{delay:1,init:0,cashRate:0,tax:0,fee:0,ox,oy});
  const tr=r.list.filter(x=>x.si===3);
  ok(tr.length===3&&tr.every(x=>x.fill==='c')&&tr.find(x=>x.asset==='X').price===100&&tr.find(x=>x.yi===0).price===120&&tr.find(x=>x.yi===1).price===60,'복수 Y 중 하나라도 oy 결측 시 X·Y0·Y1 모두 종가 대체(Y->X)',tr)}
 // (e) o.oy 자체 미전달 시에도 혼용 없이 종가 대체
 {const px=ds.map(()=>100),py=ds.map(()=>120),ox=ds.map(()=>90);
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:1,d:1,fill:'o',label:'up'}],{delay:1,init:0,cashRate:0,tax:0,fee:0,ox});
  const tr=r.list.filter(x=>x.si===3);
  ok(tr.length===2&&tr.every(x=>x.fill==='c')&&tr.find(x=>x.asset==='X').price===100&&tr.find(x=>x.asset==='Y').price===120,'o.oy 미전달 시 X·Y 모두 종가 대체',tr)}
 // (f) 방어 ETF 상장 전(미보유·미활성)에는 X만 참여하므로 X 시가 체결 유지
 {const px=ds.map(()=>100),py=ds.map((_,i)=>i<6?NaN:120),ox=ds.map(()=>90),oy=ds.map((_,i)=>i<6?NaN:110);
  const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:1,d:1,fill:'o',label:'up'}],{delay:1,init:0,cashRate:0,tax:0,fee:0,ox,oy});
  const bX=r.list.find(x=>x.si===3&&x.side==='B'&&x.asset==='X');
  ok(bX&&bX.price===90&&bX.fill==='o','상장 전 현금으로 X 매수 시 X 시가 체결 유지',bX)}
 // (g) 보유하지 않은 방어 ETF 의 시가가 없거나 o.oy 가 없어도 오류·NaN 없이 X 시가 체결
 {const px=ds.map(()=>100),py=ds.map(()=>120),ox=ds.map(()=>90);
  for(const oy of [undefined,ds.map(()=>NaN)]){const r=E.simulateTargets(ds,px,py,[{f:fl([3]),t:1,d:1,fill:'o',label:'up'}],{delay:1,init:1,cashRate:0,tax:0,fee:0,ox,oy,sigs:true});
   ok(r.eq.every(Number.isFinite)&&r.sigs[0].st==='x'&&r.sigs[0].px===90&&r.sigs[0].w0===1,'미보유 Y 시가 결측은 계산에 영향 없음',{eq:r.eq,s:r.sigs})}}}
console.log('8) 미납 세금 이월·0원 T 행 방지·0/음수 통계 가드 (항목 4)');
{const fin=s=>Object.values(s).every(v=>typeof v==='object'?Object.values(v).every(Number.isFinite):Number.isFinite(v));
 // (a) & (c) 2024 이익 900(세금 198), 2025-05-01 자산 10, 이후 15거래일(+연도 전환) 자산 0 유지
 {const ds=['2024-01-02','2024-06-03','2024-06-04','2024-06-05','2024-06-06','2025-04-30','2025-05-01',...mkDates(15,'2025-05-02'),'2026-01-02','2026-05-01'];
  const px=ds.map(d=>d<='2024-06-03'?100:(d<='2024-06-06'?1000:10));
  const fl=a=>ds.map(d=>a.includes(d));
  const evs=[{f:fl(['2024-06-03']),t:0,d:1,fill:'c',label:'sell'},{f:fl(['2024-06-05']),t:1,d:1,fill:'c',label:'buy'}];
  const r=E.simulateTargets(ds,px,null,evs,{delay:1,init:1,cashRate:0,tax:.22,fee:0});
  const m=ds.length-1,tRows=r.list.filter(x=>x.side==='T'),yp=E.yearlyPnl(ds,r),sumNet=yp.reduce((a,b)=>a+b.net,0);
  const pn=r.pnl,idSum=pn.x+pn.y.reduce((a,b)=>a+b,0)+pn.int-pn.tax-pn.unreal;
  ok(close(r.taxY['2024'],198,1e-9)&&close(r.paid,10,1e-9)&&close(r.unpaid,188,1e-9)&&close(pn.unpaidTax,188,1e-9),'세금 198 중 10 납부 시 unpaid=188 이월',{taxY:r.taxY,paid:r.paid,unpaid:r.unpaid,unpaidTax:pn.unpaidTax});
  ok(r.eq[m]===0&&r.eq.every(v=>v>=0)&&close(r.eqL[m],-188,1e-9)&&close(r.eqP[m],-188,1e-9),'eq>=0 유지, eqL/eqP=-188',{eq:r.eq[m],eqL:r.eqL[m],eqP:r.eqP[m]});
  ok(close(sumNet,-288,1e-9)&&close(r.eqP[m]-100,sumNet,1e-9)&&close(r.eqP[m]-100,idSum,1e-9),'eqP[end]-100 === pnl 항등식 === sum(yearlyPnl.net) === -288',{sumNet,idSum,diff:r.eqP[m]-100});
  ok(tRows.length===1&&close(tRows[0].amt,10,1e-9),'자산 0 구간에 0원 T 거래 행이 쌓이지 않음',tRows);
  const s1=E.stats(r.eqP,ds),s2=E.statsLite(r.eqP,E.yearsOf(ds));
  ok(fin(s1)&&fin(s2)&&s1.cagr===-1&&s2.cagr===-1&&close(s1.mdd,s2.mdd,1e-12)&&close(s1.sh,s2.sh,1e-12)&&close(s1.ca,s2.ca,1e-12),'음수 eqP에서 stats/statsLite 유한값 및 cagr=-1 일치',{s1,s2})}
 // (c-2) 납부일(2025-05-01)부터 자산이 0이면 T 행 0건, unpaid=198 유지
 {const ds=['2024-01-02','2024-06-03','2024-06-04','2024-06-05','2024-06-06','2025-04-30','2025-05-01','2025-05-02','2025-05-05'];
  const px=ds.map(d=>d<='2024-06-03'?100:(d<='2024-06-06'?1000:0));
  const evs=[{f:ds.map(d=>d==='2024-06-03'),t:0,d:1,fill:'c',label:'s'},{f:ds.map(d=>d==='2024-06-05'),t:1,d:1,fill:'c',label:'b'}];
  const r=E.simulateTargets(ds,px,null,evs,{delay:1,init:1,cashRate:0,tax:.22,fee:0});
  ok(r.paid===0&&close(r.unpaid,198,1e-9)&&r.list.filter(x=>x.side==='T').length===0&&r.eqL[ds.length-1]===-198,'납부일 자산 0이면 T 행 0건, unpaid=198',{paid:r.paid,unpaid:r.unpaid,t:r.list.filter(x=>x.side==='T').length})}
 // (b) makeTaxer 수준 이월·자동 상환 (simulateTargets 는 자산 전량 소진 후 자금 유입 수단이 없음)
 {const ds=['2024-01-02','2024-12-31','2025-05-01','2025-05-02','2025-05-05','2026-05-01','2026-05-04'];
  const tx=E.makeTaxer(ds,.22);
  ok(tx.step(0)===0,'makeTaxer 첫날 due=0');tx.rec(900);
  ok(tx.step(1)===0,'makeTaxer 같은 해 due=0');
  const due1=tx.step(2);ok(close(due1,198,1e-9),'2025-05-01 due=198',due1);
  const pay1=Math.min(10,due1);tx.defer(ds[2],due1-pay1);ok(close(tx.pending(),188,1e-9),'부분 납부 10 후 pending=188',tx.pending());
  const due2=tx.step(3);ok(close(due2,188,1e-9),'다음 거래일 2025-05-02에 이월 188 재청구',due2);
  const pay2=Math.min(500,due2);if(due2-pay2>1e-12)tx.defer(ds[3],due2-pay2);
  ok(close(pay1+pay2,198,1e-9)&&tx.pending()===0&&tx.step(4)===0,'자산 500 확보 시 이월 188 전액 상환, 총 납부 198, pending=0',{pay1,pay2,p:tx.pending()});
  // 연도 경계 이월 + 신규 세금 합산
  tx.rec(100);const due3=tx.step(4);tx.defer(ds[4],0);
  tx.step(5);tx.defer(ds[5],22); // 2025년분 22 중 미납 가정
  const due4=tx.step(6);ok(close(due3,0)&&close(due4,22,1e-9),'이월 22 다음 거래일 유지',due4);
  const tx2=E.makeTaxer(['2024-01-02','2025-05-01','2026-05-01','2026-05-04'],.22);
  tx2.step(0);tx2.rec(900);const dA=tx2.step(1);tx2.defer('2025-05-01',dA-10);tx2.rec(200);
  const dB=tx2.step(2);ok(close(dB,188+44,1e-9),'연도 넘긴 이월 188 + 신규 44 합산 청구 232',dB);
  tx2.defer('2026-05-01',dB-100);ok(close(tx2.pending(),132,1e-9)&&close(tx2.step(3),132,1e-9),'부분 상환 100 후 잔액 132 이월',tx2.pending())}
 // (d) stats / statsLite: 0·음수·짧은 길이·0년 경계에서 NaN/Infinity 없음
 {const cases=[
   {ds:['2024-01-02','2024-06-03','2025-01-02'],e:[100,0,0],wantCg:-1},
   {ds:['2024-01-02','2024-06-03','2025-01-02'],e:[100,0,-188],wantCg:-1},
   {ds:['2024-01-02','2024-06-03','2025-01-02','2025-06-03'],e:[100,0,50,120],wantCg:null},
   {ds:['2024-01-02','2024-01-03'],e:[100,0],wantCg:0},
   {ds:['2024-01-02'],e:[100],wantCg:0},
   {ds:['2024-01-02','2024-01-02','2024-01-02'],e:[100,90,-10],wantCg:0}];
  for(const c of cases){const y=E.yearsOf(c.ds),s1=E.stats(c.e,c.ds),s2=E.statsLite(c.e,y);
   ok(fin(s1)&&fin(s2),'stats/statsLite 유한값',c);
   if(c.wantCg!==null)ok(s1.cagr===c.wantCg&&s2.cagr===c.wantCg,'cagr 기대값 일치',{c,s1:s1.cagr,s2:s2.cagr});
   ok(close(s1.tot,s2.tot,1e-12)&&close(s1.mdd,s2.mdd,1e-12)&&close(s1.cagr,s2.cagr,1e-12)&&close(s1.sh,s2.sh,1e-12)&&close(s1.ca,s2.ca,1e-12),'stats와 statsLite 일치',c)}}}
console.log('9) 고점 대비 하락 차단(peakDrop·peakBlock·peakEvents) — 독립 구현과 일치');
{const tl=(evs,i)=>{let r=null;for(const e of evs)if(e.f[i])r=e.q?e.q[i]:e;return r}; // 그날의 마지막(이기는) 주문
 const S0=a=>JSON.stringify(a);
 // (1) 무작위: 규칙 지연·시가, HV 켬/끔, 초기 비율 0·50·100%, 빠진 종가, 매매일이 신호일보다 적은 경우를 날짜별 단순 구현과 비교
 {let sw=0,ords=0,hvN=0,skip=0,gaps=0;for(let t=0;t<480;t++){const N=150+Math.floor(rnd()*350);let a=100,b=50;const px=[],xs=[];
   for(let i=0;i<N;i++){a*=1+(rnd()-.485)*(i%120<70?.03:.08);b*=1+(rnd()-.49)*.06;px.push(t%5===0&&rnd()<.03?(rnd()<.5?NaN:0):a);xs.push(b)}
   const n=2+Math.floor(rnd()*60),sell=.05+rnd()*.2,back=t%7===0?0:sell*rnd()*.95,p={n,sell,back},init=[0,.5,1][t%3],hv=t%2===1?{n:10,vol:.4,lev:2}:null;
   const R=[];for(let k=0;k<t%4;k++){const ty=['ma','roc','hv'][Math.floor(rnd()*3)],m=3+Math.floor(rnd()*30);R.push([E.ruleFlags(px,{ty,n:m,th:.4}),k+1])}
   const from=Math.floor(rnd()*70),pos=[];for(let i=from;i<N;i++)if(i===from||t%4!==0||rnd()>.05)pos.push(i);gaps+=N-from-pos.length;
   let evs=[];for(const [c,rk] of R)for(const dir of ['up','dn']){const T=[0,.25,.5,1][Math.floor(rnd()*4)];evs.push({f:pos.map(i=>c[dir][i]),t:T,d:rnd()<.4?null:1+Math.floor(rnd()*4),fill:rnd()<.5?'o':'c',label:'규칙'+rk+dir+' → '+T*100+'%',rk,dir})}
   if(hv){const sc=E.hvScale(px,hv);evs=E.hvEvents(evs,pos.map(i=>sc[i]),init,.2);hvN++}
   // 단순 구현: 하락률과 상태
   const st=Array(N).fill(false),dr=Array(N).fill(NaN);let on=false;for(let i=0;i<N;i++){if(i+1>=n&&px[i]>0){const win=px.slice(i+1-n,i+1).filter(v=>v>0);dr[i]=px[i]/Math.max(...win)-1}
    if(i<from)continue;if(!on&&dr[i]<=-sell)on=true;else if(on&&dr[i]>=-back-1e-12)on=false;st[i]=on}
   const D=E.peakDrop(px,n),B=E.peakBlock(px,p,from);
   ok(D.length===N&&D.every((v,i)=>Number.isNaN(dr[i])?Number.isNaN(v):close(v,dr[i],1e-12)&&v<=0),'peakDrop 이 독립 구현과 다름',{t,n});
   ok(S0(B)===S0(st),'peakBlock 이 독립 구현과 다름',{t,n,sell,back});
   const blk=pos.map(i=>B[i]),before=S0(evs),O=E.peakEvents(evs,blk,init,p);ok(S0(evs)===before,'peakEvents 가 입력 이벤트를 바꾸지 않음',{t});
   // 단순 구현: 날마다 낼 주문 하나
   let want=init,last=init,prev=false,good=true;const day=[];for(let i=0;i<pos.length;i++){const e=tl(evs,i),now=st[pos[i]];if(e)want=e.t;let od=null;
     if(!now&&!prev){if(e){od={t:e.t,d:e.d,fill:e.fill,label:e.label,rk:e.rk,dir:e.dir};last=e.t}}
     else{if(e)skip++;const g=now?0:want;if(g!==last){last=g;od={t:g,d:null,fill:'c',dir:'pk',rk:0};ords++}}
     if(now!==prev)sw++;prev=now;day.push(od);const x=tl(O,i);
     if(!od!==!x||(od&&(x.t!==od.t||(x.d??null)!==(od.d??null)||x.fill!==od.fill||x.dir!==od.dir||x.rk!==od.rk||(od.dir==='pk'?!x.label.startsWith(now?'고점 대비 '+ +(sell*100).toFixed(2)+'% 하락 → 0%':'고점 대비 '+ +(back*100).toFixed(2)+'% 이내 회복 → '+ +(od.t*100).toFixed(2)+'%'):x.label!==od.label))))good=false}
   ok(good,'peakEvents 의 날짜별 주문이 독립 구현과 다름',{t,n,init});ok(O.now===last&&O.blocked===prev,'now·blocked 가 마지막 날 상태와 다름',{t,now:O.now,last});
   const ds=mkDates(N),dd=pos.map(i=>ds[i]),x=pos.map(i=>xs[i]),y=t%3?null:x.map((v,i)=>50+i*.01),oo={delay:1+t%2,init,cashRate:.02,tax:.22,fee:.001,ox:x.map(v=>v*.99),oy:y||undefined};
   const E2=day.map((od,i)=>od&&{...od,f:pos.map((_,j)=>j===i)}).filter(Boolean),A=E.simulateTargets(dd,x,y,O,oo),C=E.simulateTargets(dd,x,y,E2,oo);
   ok(S0(A.eq)===S0(C.eq)&&S0(A.w)===S0(C.w)&&A.trades===C.trades,'차단 이벤트의 체결 결과가 독립 구현과 다름',{t})}
  ok(sw>=100&&ords>=100&&hvN>=100&&skip>=100&&gaps>=100,'전환·주문이 충분해야 검사가 의미 있음',{sw,ords,hvN,skip,gaps});console.log('   전환',sw,'회, 차단·복귀 주문',ords,'건, 차단 때문에 내지 않은 규칙 신호',skip,'건')}
 // (2) 한 번도 차단되지 않으면 원래 이벤트와 결과가 같음  (3) 뒤쪽 시세를 잘라도 앞의 상태가 같음
 for(let t=0;t<120;t++){const N=200+Math.floor(rnd()*200),ds=mkDates(N);let a=100;const px=ds.map(()=>a*=1+(rnd()-.49)*.06),init=[0,.5,1][t%3],p={n:20+t%40,sell:.1,back:.05};
  const c=E.ruleFlags(px,{ty:'ma',n:5+t%20});let evs=[{f:c.up,t:1,d:1+t%3,fill:'o',label:'규칙1↑ → 100% (시가)',rk:1,dir:'up'},{f:c.dn,t:0,d:null,fill:'c',label:'규칙1↓ → 0% (종가)',rk:1,dir:'dn'}];if(t%2)evs=E.hvEvents(evs,E.hvScale(px,{n:10,vol:.3,lev:2}),init,.2);
  const o={delay:1,init,cashRate:.02,tax:.22,fee:.001,ox:px.map(v=>v*1.01),sigs:true},O=E.peakEvents(evs,px.map(()=>false),init,p);
  ok(S0(E.simulateTargets(ds,px,null,O,o))===S0(E.simulateTargets(ds,px,null,evs,o))&&O.blocked===false,'차단이 없으면 결과와 신호 기록이 원래와 같음',{t});
  const k=Math.floor(N*.7),f=t%50;ok(S0(E.peakBlock(px.slice(0,k),p,f))===S0(E.peakBlock(px,p,f).slice(0,k)),'시세를 70%에서 잘라도 앞의 차단 상태가 같음(미래 자료 없음)',{t})}
 const P={n:3,sell:.15,back:.075},bl=(px,from=0,p=P)=>E.peakBlock(px,p,from).map(Number).join('');
 // (4) 경계값
 ok(bl([100,100,100,85])==='0001','고점 100, 종가 85 는 차단');ok(bl([100,100,100,85.01])==='0000','85.01 은 차단 안 됨');
 const P5={...P,n:5};ok(bl([100,100,100,100,100,85,92.5],0,P5)==='0000010','92.5 는 해제');ok(bl([100,100,100,100,100,85,92.49],0,P5)==='0000011','92.49 는 해제 안 됨');
 {let same=true;for(let k=0;k<1000;k++){const H=1+rnd()*500,s=Math.round(2+rnd()*60)/200,b=s/2;if(bl([H,H,H,H,H,H*(1-s),H*(1-b)],0,{n:5,sell:s,back:b})!=='0000010')same=false}ok(same,'소수 오차가 있어도 경계값을 포함')}
 ok(bl([100,100,100,85,99.9,100],0,{n:5,sell:.15,back:0})==='000000'&&bl([100,100,100,100,100,85,99.9,100],0,{n:5,sell:.15,back:0})==='00000110','복귀 기준 0%는 새 고점에서만 해제');
 // (5) 준비 기간·빠진 종가·첫날
 ok(bl([100,50,50,50])==='0010'&&bl([100,50,50,50],0,{...P,n:4})==='0001'&&bl([100,50,50,50],0,{...P,n:5})==='0000','n번째 종가부터 판정하고, 고점이 창 밖으로 나가면 해제');
 ok(E.peakDrop([100,50],3).every(Number.isNaN)&&bl([100,50])==='00','종가가 n개 모이기 전에는 NaN 이고 차단하지 않음');
 ok(bl([100,100,100,100,100,80,NaN,0,82,95],0,P5)==='0000011110'&&bl([100,100,100,100,100,NaN,0,90],0,P5)==='00000000','종가가 없거나 0 이면 전날 상태 유지');
 ok(bl([100,100,100,80,81],3,P5)==='00001'&&bl([100,100,100,100,100,80,88,88],6,P5)==='00000000','시작일 전의 차단은 이어받지 않음(첫날 정상)');
 {const px=[100,100,100,100,100,80,80,80],p5=P5,blk=E.peakBlock(px,p5,5).slice(5),O=E.peakEvents([],blk,1,p5),ds=mkDates(3),r=E.simulateTargets(ds,[10,10,10],null,O,{delay:1,init:1,cashRate:0,tax:0,fee:0,sigs:true});
  ok(blk[0]&&O.length===1&&O[0].f[0]&&r.sigs[0].si===0&&r.sigs[0].day===1&&r.sigs[0].did==='S'&&r.w[1]===0,'첫날 이미 -20%면 첫날 매도 신호, 지연 뒤 체결',r.sigs)}
 {const O=E.peakEvents([],[false,true,true,false],0,P);ok(O[0].f.every(v=>!v)&&O.now===0,'초기 비율 0%이고 규칙이 없으면 주문 없음')}
 // (6) 대기 주문 (7) 방어 ETF
 const ds=mkDates(10,'2020-03-02'),fl=(...a)=>ds.map((_,i)=>a.includes(i)),c100=ds.map(()=>100),blk=(a,b)=>ds.map((_,i)=>i>=a&&i<b),oo={delay:1,init:1,cashRate:0,tax:0,fee:0,sigs:true};
 {const ev=[{f:fl(2),t:1,d:3,fill:'c',label:'규칙1↑',rk:1,dir:'up'}],O=E.peakEvents(ev,blk(4,9),.5,P),r=E.simulateTargets(ds,c100,null,O,{...oo,init:.5});
  ok(r.sigs[0].st==='c'&&r.sigs[1].dir==='pk'&&r.sigs[1].did==='S'&&r.w[5]===0&&!r.list.some(x=>x.rule==='규칙1↑'),'대기 중인 규칙 매수를 차단 주문이 대체',r.sigs)}
 {const O=E.peakEvents([],blk(3,4),1,P),r=E.simulateTargets(ds,c100,null,O,{...oo,delay:2});
  ok(r.sigs.length===2&&r.sigs[0].st==='c'&&r.sigs[1].t===1&&r.list.length===1&&r.w.every(v=>v===1),'차단 매도 체결 전에 회복하면 거래 없음',r.sigs)}
 {const ev=[{f:fl(4),t:.5,d:3,fill:'o',label:'규칙1↓',rk:1,dir:'dn'}],O=E.peakEvents(ev,blk(3,6),1,P),r=E.simulateTargets(ds,c100,null,O,{...oo,ox:ds.map(()=>90)}),b=r.sigs[1];
  ok(r.sigs.length===2&&b.si===6&&b.day===7&&b.t===.5&&b.fill==='c'&&b.px===100&&b.label==='고점 대비 7.5% 이내 회복 → 50% (종가)'&&r.sigs[0].label==='고점 대비 15% 하락 → 0% (종가)','차단 중 규칙 신호는 목표만 바꾸고 복귀는 기본 지연·종가',r.sigs)}
 {const O=E.peakEvents([],blk(3,6),1,P),r=E.simulateTargets(ds,c100,ds.map(()=>50),O,oo),q=r.list.filter(x=>x.si>0).map(x=>x.i+x.side+x.asset).join();
  ok(q==='4SX,4BY,7SY,7BX'&&r.w[5]===0&&close(r.w[7],1,1e-12),'방어 ETF: 차단 매도 → ETF 매수, 복귀 → ETF 매도·주식 매수',q)}}
console.log('10) 비상 정지 + 고점 대비 하락 차단을 함께 켠 경우 — 날짜별 단순 구현과 일치');
{const S0=a=>JSON.stringify(a),tl=(evs,i)=>{let r=null;for(const e of evs)if(e.f[i])r=e.q?e.q[i]:e;return r};let both=0,only=[0,0],rel=0,hvN=0;
 for(let t=0;t<400;t++){const N=200+Math.floor(rnd()*300),from=60+Math.floor(rnd()*20),ds=mkDates(N).slice(from);let a=100,b=50;const px=[],xs=[];for(let i=0;i<N;i++){a*=1+(rnd()-.485)*(i%120<70?.02:.08);b*=1+(rnd()-.49)*.06;px.push(a);xs.push(b)}
  const init=[0,.5,1][t%3],p={n:5+Math.floor(rnd()*50),sell:.08+rnd()*.12,back:.04},bk={n:5+Math.floor(rnd()*30),th:.25+rnd()*.35},hv=t%2?{n:10,vol:.4,lev:2}:null,cut=x=>x.slice(from);let evs=[];
  for(let k=0;k<t%4;k++){const c=E.ruleFlags(px,{ty:['ma','roc','hv'][k%3],n:3+Math.floor(rnd()*30),th:.4});for(const dir of['up','dn'])evs.push({f:cut(c[dir]),t:[0,.25,.5,1][Math.floor(rnd()*4)],d:rnd()<.4?null:1+Math.floor(rnd()*4),fill:rnd()<.5?'o':'c',label:'규칙'+k+dir,rk:k+1,dir})}
  if(hv){evs=E.hvEvents(evs,cut(E.hvScale(px,hv)),init,.2);hvN++}
  // 단순 구현의 상태: 변동성은 로그수익률로 직접, 하락률은 창의 최고값으로 직접 계산
  const off=[],st=[];let on=false;for(let i=from;i<N;i++){const l=[];for(let j=i-bk.n+1;j<=i;j++)l.push(Math.log(px[j]/px[j-1]));const m=l.reduce((x,y)=>x+y)/l.length;off.push(Math.sqrt(l.reduce((x,y)=>x+(y-m)**2,0)/(l.length-1)*252)>bk.th);
   const d=px[i]/Math.max(...px.slice(i-p.n+1,i+1))-1;if(d<=-p.sell)on=true;else if(d>=-p.back)on=false;st.push(on)}
  const F=cut(E.brakeFlags(px,bk)),B=cut(E.peakBlock(px,p,from));ok(S0(F)===S0(off)&&S0(B)===S0(st),'정지·차단 상태가 단순 구현과 다름',{t});
  const Q=E.brakeEvents(evs,F,init),O=E.peakEvents(Q,B,init,p);let want=init,last=init,po=false,ps=false,good=true,eff=true;const day=[];
  for(let i=0;i<off.length;i++){const e=tl(evs,i);if(e)want=e.t;const tgt=off[i]||st[i]?0:want;let od=null;
   if(st[i]||ps){if(tgt!==last)od={t:tgt,d:null,fill:'c',dir:'pk'}}else if(off[i]){if(!po)od={t:0,d:null,fill:'c',dir:'bk'}}else if(po){if(want>0)od={t:want,d:null,fill:'c',dir:'bk'}}else if(e)od={t:e.t,d:e.d,fill:e.fill,dir:e.dir};
   if(od)last=od.t;if(last!==tgt)eff=false;const x=tl(O,i);if(!od!==!x||(od&&(x.t!==od.t||(x.d??null)!==(od.d??null)||x.fill!==od.fill||x.dir!==od.dir)))good=false;
   if(off[i]&&st[i])both++;else if(off[i])only[0]++;else if(st[i])only[1]++;if((po||ps)&&!off[i]&&!st[i]&&want>0)rel++;po=off[i];ps=st[i];day.push(od)}
  ok(good,'날짜별 주문이 단순 구현과 다름',{t});ok(eff&&O.now===last,'하나라도 막고 있으면 0%, 둘 다 풀리면 기억한 규칙 비중',{t,now:O.now,last});
  const x=cut(xs),o={delay:1+t%2,init,cashRate:.02,tax:.22,fee:.001,ox:x.map(v=>v*.99)},E2=day.map((od,i)=>od&&{...od,f:day.map((_,j)=>j===i)}).filter(Boolean),A=E.simulateTargets(ds,x,null,O,o),C=E.simulateTargets(ds,x,null,E2,o);ok(S0(A.eq)===S0(C.eq)&&S0(A.w)===S0(C.w)&&A.trades===C.trades,'체결 결과가 단순 구현과 다름',{t});
  const no=F.map(()=>false),sim=v=>S0(E.simulateTargets(ds,x,null,v,{...o,sigs:true}));ok(sim(E.peakEvents(Q,no,init,p))===sim(Q)&&sim(E.peakEvents(E.brakeEvents(evs,no,init),B,init,p))===sim(E.peakEvents(evs,B,init,p)),'한쪽이 한 번도 막지 않으면 다른 쪽만 켠 결과와 같음',{t})}
 ok(both>500&&only.every(v=>v>500)&&rel>100&&hvN>100,'겹침·단독·복귀가 충분해야 검사가 의미 있음',{both,only,rel,hvN});console.log('   둘 다 막음',both,'일, 정지만',only[0],'일, 차단만',only[1],'일, 복귀',rel,'건')}
console.log('11) 이평선 투표 — 날짜별 단순 구현과 일치');
{let up=0,dn=0;for(let t=0;t<6;t++){const n=1500,px=[100];for(let i=1;i<n;i++)px.push(px[i-1]*Math.exp((Math.random()-.495)*.04));
  const v=E.voteSeries(px),f=E.ruleFlags(px,{ty:'vote',n:530}),A=(i,k)=>px.slice(i-k+1,i+1).reduce((a,b)=>a+b)/k,L=[120,130,140,150,160,170,180,190,200],G=[380,410,440,470,500,530],memo={},av=(i,k)=>memo[i+'|'+k]??(memo[i+'|'+k]=A(i,k));
  const cr=(i,k)=>i<k?0:px[i-1]<=av(i-1,k)&&px[i]>av(i,k)?1:px[i-1]>=av(i-1,k)&&px[i]<av(i,k)?-1:0;
  const last=(d,a,b)=>{for(let i=d;i>=a-1;i--){if(cr(i,b)===1)return 1;const c=cr(i,a);if(c)return c>0?1:0;if(i===a-1)return px[i]>av(i,a)?1:0}};let good=true;
  for(let d=528;d<n;d+=41){let c=0;for(const a of L)for(const b of G)c+=last(d,a,b);if(d<529?!Number.isNaN(v[d]):v[d]!==c/54)good=false}ok(good,'찬성률이 단순 구현과 다름',{t});
  let g2=true;for(let i=1;i<n;i++){const u=v[i-1]<.5&&v[i]>=.5,w=v[i-1]>=.5&&v[i]<.5;if(f.up[i]!==u||f.dn[i]!==w)g2=false;up+=u;dn+=w}ok(g2,'50% 기준 신호',{t});
  const w=E.voteNow(px,px.map(()=>.02));ok(w.v===v[n-1]&&w.hold===(w.v>=.5)&&w.p>0&&w.p<1&&Number.isNaN(E.voteNow(px,null).p),'지금 상태와 확률',w)}
 ok(up>10&&dn>10,'신호가 있어야 검사가 의미 있음',{up,dn});ok(E.ruleNeed({ty:'vote',n:530})===531&&E.FLIP.hold.length===E.FLIP.e.length+1&&E.FLIP.cash.length===E.FLIP.e.length+1,'필요 일수와 확률표 길이')}
console.log('12) 규칙대로 했을 때 내린 폭별 과거 승률');
{let R=1;const rn=()=>(R=R*16807%2147483647)/2147483647,px=[100],tp=[50];for(let i=1;i<4000;i++){const r=(rn()-.492)*.04;px.push(i%97===0?px[i-1]:px[i-1]*Math.exp(r));tp.push(tp[i-1]*Math.max(.01,1+2.5*r+(rn()-.5)*.01))}const S=E.dropSeries(px);
 ok(S.slice(0,755).every(Number.isNaN)&&S.slice(755).every((v,j)=>close(v,1-px[j+755]/Math.max(...px.slice(j,j+756)))),'하락폭: 3년 고점 단순 계산과 일치, 756일째부터 나옴',S.findIndex(v=>v>=0));
 ok([300,900,1700,3999].every(c=>E.dropSeries(px.slice(0,c)).every((v,i)=>Object.is(v,S[i]))),'과거 날짜의 하락폭은 그 뒤 자료와 무관');
 ok([0,.03,.0301,.1,.11,.2,.21,.3,.31,.99].map(E.winCell).join('')==='0011223344','구간 경계');
 // 규칙(이평 40일, 시가·종가 섞임, 세금 0)으로 만든 자산과 비중. 돈을 늦게 넣은 사람을 따로 시뮬레이션한 값과 견준다
 const D0=Date.UTC(2005,0,3),ds=px.map((_,i)=>new Date(D0+i*864e5).toISOString().slice(0,10)),cr=E.crossFlags(px,40),op=tp.map((v,i)=>i?(v+tp[i-1])/2:v),FE=.002,ev=(a,b)=>[{f:cr.up.slice(a,b),t:1,d:1,fill:'o'},{f:cr.dn.slice(a,b),t:0,d:2,fill:'c'}];
 const so=E.simulateTargets(ds,tp,null,ev(0),{delay:1,init:1,cashRate:.03,tax:0,fee:FE,ox:op}),W=so.w,Q=so.eq,ret=(i,h)=>Q[i+h+1]/Q[i+1]*(1-FE*W[i+1])*(1-FE*W[i+h+1])-1,held=(i,h)=>{for(let t=i+1;t<i+h+1;t++)if(W[t]>1e-9)return true;return false};
 let cmpN=0,same=true;for(let i=800;i+254<4000;i+=37){const a=i+1,b=a+252;if([0,1,2].some(k=>cr.up[a-k]||cr.dn[a-k]))continue;const x=E.simulateTargets(ds.slice(a,b+1),tp.slice(a,b+1),null,ev(a,b+1),{delay:1,init:W[a]>.5?1:0,cashRate:.03,tax:0,fee:FE,ox:op.slice(a,b+1)});cmpN++;if(!close(x.eq.at(-1)/100*(1-FE*x.w.at(-1))-1,ret(i,252)))same=false}ok(same&&cmpN>40,'그날 돈을 넣고 규칙대로 한 사람을 따로 계산한 수익률과 같음',cmpN);
 ok(E.WIN_H.join()==='63,126,252,504,756','보유 기간 3달·6달·1년·2년·3년');
 const Z=E.winTable(Q,W,S,FE),days=[];for(let a=1;a+756<4000;a++)if(S[a-1]>=0&&W[a]>0)days.push(a);
 const same2=(g,ix)=>g.every((c,j)=>{const h=E.WIN_H[j],r=ix.map(a=>ret(a-1,h));let k=0;for(let a=ix[0];a!==undefined;a=ix.find(x=>x>=a+h))k++;return c.n===ix.length&&c.w===r.filter(x=>x>0).length&&c.k===k&&(ix.length?close(c.worst,Math.min(...r)):Number.isNaN(c.worst))});
 ok(same2(Z.all,days)&&days.length>500&&Z.first===days[0]&&Z.last===days.at(-1),'전체: 날 수·이긴 날·사례 수·최악이 단순 계산과 일치',Z.all);
 ok(Z.rows.every((g,c)=>same2(g,days.filter(a=>E.winCell(S[a-1])===c)))&&Z.rows.filter(g=>g[0].n).length>=3,'내린 폭별 표가 단순 계산과 일치',Z.rows);
  const one=(o,ix)=>{const b=[];for(const a of ix){if(!b.length||a-b.at(-1)[0]>=252)b.push([]);b.at(-1).push(a)}return o.n===b.length&&o.p.every((v,j)=>b.length?close(v,b.reduce((q,x)=>q+x.filter(a=>ret(a-1,E.WIN_H[j])>0).length/x.length,0)/b.length):Number.isNaN(v))};
 ok(one(Z.once.all,days)&&Z.once.rows.every((o,c)=>one(o,days.filter(a=>E.winCell(S[a-1])===c)))&&Z.once.all.n>5,'같은 시기를 하나로 센 표가 단순 계산과 일치',Z.once);
 ok(Z.rows.reduce((q,g)=>q+g[0].n,0)===days.length&&[Z.all,...Z.rows].every(g=>g.every(c=>c.n===g[0].n)),'한 줄의 날 수는 기간과 상관없이 같고 합이 전체와 같음');
 {const L=1600,u=Array.from({length:L},(_,i)=>i<=300?100+i:1000-i*.1),z=E.winTable(u,u.map(()=>1),u.map((_,i)=>i<400||i>=700?0:.5),0);ok(z.once.rows[0].n===3&&z.once.rows[4].n===2&&z.once.all.n===4,'떨어진 시기는 따로, 이어진 날은 1년마다 한 시기',z.once)}
 const kk=(L,on=1)=>{const u=Array.from({length:L},(_,i)=>100+i),z=E.winTable(u,u.map(()=>on),u.map(()=>0),0).all;return z[4].n+':'+z[4].k+':'+z[2].k+':'+z[4].w};ok(kk(1514)==='757:2:4:757'&&kk(1513)==='756:1:3:756'&&kk(758)==='1:1:1:1'&&kk(757)==='0:0:0:0'&&kk(1514,0)==='0:0:0:0','경계: 정확히 보유 기간만큼 떨어지면 다른 사례, 3년 결과가 없거나 규칙이 쉬는 날은 세지 않음',[kk(1514),kk(1513),kk(758),kk(757),kk(1514,0)])}
console.log(bad?`\n실패 ${bad} / 검사 ${checks}`:`\n모든 엔진 검사 통과 (${checks}개 조건 + 퍼즈)`);process.exit(bad?1:0);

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
{let n=0;for(let t=0;t<2000;t++){const N=400+Math.floor(rnd()*700),ds=mkDates(N,'2015-01-02');let p=100,q=50;const px=[],py=[],ox=[],cut=rnd()<.5?Math.floor(N*rnd()*.5):0;
  for(let i=0;i<N;i++){p*=1+(rnd()-.49)*.06;q*=1+(rnd()-.5)*.01;px.push(p);py.push(i<cut?NaN:q);ox.push(p*(1+(rnd()-.5)*.02))}
  const evs=[];for(let k=0;k<3;k++)evs.push({f:ds.map(()=>rnd()<.03),t:Math.round(rnd()*4)/4,d:1+Math.floor(rnd()*3),fill:rnd()<.5?'o':'c',label:'e'+k});
  const tax=rnd()<.3?0:.22,r=E.simulateTargets(ds,px,rnd()<.5?py:null,evs,{delay:1,init:rnd()<.5?0:1,cashRate:rnd()*.05,tax,fee:rnd()<.5?0:.003,ox});n++;
  const m=N-1,pn=r.pnl;ok(Number.isFinite(r.eqP[m])&&close(r.eqP[m]-100,pn.x+pn.y.reduce((a,b)=>a+b,0)+pn.int-pn.tax-pn.unreal,1e-9),'손익 항등식(최종−100 = 매매손익+방어손익+이자−납부세금−마지막 청산세금)',{t});
  const g={};for(const x of r.list)if(x.side==='S'){const y=ds[x.i].slice(0,4);g[y]=(g[y]||0)+x.gain}
  const ys=[...new Set(ds.map(d=>d.slice(0,4)))];ys.slice(0,-1).forEach(y=>ok(close(r.taxY[y]||0,tax*Math.max(0,g[y]||0),1e-9),'연도별 세금 = 세율 × 그 해 매도 손익 합(음수면 0)',{t,y}));
  for(const x of r.list)if(x.side==='T')ok(ds[x.i].slice(5)>='05-01'&&!(x.i>0&&ds[x.i-1].slice(0,4)===ds[x.i].slice(0,4)&&ds[x.i-1].slice(5)>='05-01'),'세금은 5/1 이후 첫 거래일에 납부',{t,d:ds[x.i]})}
 console.log('   검사',n,'건')}
console.log('3) 방어 ETF 상장 전 = 현금 (수수료 0이면 상장일까지 자산이 현금 전략과 같음)');
{for(let t=0;t<300;t++){const N=300,ds=mkDates(N),cut=10+Math.floor(rnd()*200);let p=100,q=50;const px=[],py=[];for(let i=0;i<N;i++){p*=1+(rnd()-.49)*.05;q*=1+(rnd()-.5)*.01;px.push(p);py.push(i<cut?NaN:q)}
  const evs=[{f:ds.map(()=>rnd()<.04),t:0,d:1,fill:'c',label:'dn'},{f:ds.map(()=>rnd()<.04),t:1,d:1,fill:'c',label:'up'}],o={delay:1,init:1,cashRate:.03,tax:.22,fee:0};
  const a=E.simulateTargets(ds,px,py,evs,o),c=E.simulateTargets(ds,px,null,evs,o);let same=true;for(let i=0;i<=cut;i++)if(!close(a.eq[i],c.eq[i],1e-12))same=false;ok(same,'상장 전 구간은 현금 전략과 같음',{t,cut})}}
console.log('4) 바닥 신호(bottomFlags) — 독립 구현과 일치, 값 없는 날은 false, 임계값 경계');
{const naive=(px,vix,m,g)=>{const n=px.length,out=[];let e12=px[0],e26=px[0];const E12=[px[0]],E26=[px[0]];for(let i=1;i<n;i++){e12=px[i]*2/13+e12*(1-2/13);e26=px[i]*2/27+e26*(1-2/27);E12.push(e12);E26.push(e26)}
  let v=NaN;for(let i=0;i<n;i++){if(Number.isFinite(vix[i]))v=vix[i];let hit=false;if(i>=20){const r=[];for(let j=i-20;j<=i;j++)r.push(j?Math.log(px[j]/px[j-1]):0);const mu=r.reduce((a,b)=>a+b,0)/21,sd=Math.sqrt(r.reduce((a,b)=>a+(b-mu)**2,0)/21)*Math.sqrt(252);hit=(E12[i]-E26[i])/px[i]<m&&v/100-sd>g}out.push(hit)}return out};
 let cnt=0,hits=0;for(let t=0;t<200;t++){const N=60+Math.floor(rnd()*300);let a=100;const px=[],vix=[];for(let i=0;i<N;i++){a*=1+(rnd()-.52)*.04;px.push(a);vix.push(rnd()<.1?NaN:10+rnd()*50)}
  const m=-(rnd()*.05),g=(rnd()-.3)*.15,f=E.bottomFlags(px,vix,m,g),q=naive(px,vix,m,g);let same=true;for(let i=0;i<N;i++)if(f[i]!==q[i]){same=false;break}ok(same,'bottomFlags 가 독립 구현과 다름',{t,N,m,g});cnt++;hits+=f.filter(Boolean).length}
 ok(hits>0,'신호가 한 번도 안 켜지면 검사가 무의미함',hits);console.log('   검사',cnt,'건, 신호 총',hits,'일');
 const px=Array.from({length:60},(_,i)=>100-i*.5),vix=px.map(()=>NaN);ok(E.bottomFlags(px,vix,0,-9).every(x=>x===false),'VIX 값이 없으면 항상 false');
 ok(E.bottomFlags(px.slice(0,10),px.slice(0,10).map(()=>30),0,-9).every(x=>x===false),'21일 미만은 false')}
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
{ // 독립 구현(값 기준)과 일치: 현금 / 방어자산 1개, 세금·수수료 0
 const ref=(px,py,evs,init,dflt,ig,ox)=>{const n=px.length;let cash=0,S=init*100/px[0],D=py?(1-init)*100/py[0]:0;if(!py)cash=(1-init)*100;let pend=null;const eq=[],w=[];
  for(let i=0;i<n;i++){if(i>0)cash*=ig[i];for(const e of evs)if(e.f[i]){const d=e.d!=null?e.d:dflt;pend=i+d<n?{day:i+d,t:e.t,fill:e.fill}:null}
   if(pend&&pend.day===i){const pe=pend.fill==='o'&&ox?ox[i]:px[i],sv=S*pe,dv=py?D*py[i]:0,tot=cash+sv+dv,want=pend.t*tot;pend=null;
    if(sv>want+1e-9){const amt=sv-want;S=want/pe;if(py)D+=amt/py[i];else cash+=amt}
    else if(want>sv+1e-9){let need=want-sv;const c=Math.min(cash,need);cash-=c;need-=c;if(need>0&&py){D-=need/py[i]}S=want/pe}}
   const v=cash+S*px[i]+(py?D*py[i]:0);eq.push(v);w.push(S*px[i]/v)}return{eq,w}};
 let tot=0,worst=0;for(let tt=0;tt<1500;tt++){const N=[30,120,400][tt%3];let a=100,b=100;const px=[],py=[];const ox=[];for(let i=0;i<N;i++){const pa=a;a*=1+(rnd()-.5)*.06;b*=1+(rnd()-.45)*.01;px.push(a);py.push(b);ox.push(pa*(1+(rnd()-.5)*.03))}
  const ds=px.map((_,i)=>{const d=new Date('2015-01-02');d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10)});
  const K=1+Math.floor(rnd()*4),evs=[];for(let k=0;k<K;k++){const f=px.map(()=>rnd()<.06);evs.push({f,t:[0,.25,.5,.8,1][Math.floor(rnd()*5)],d:rnd()<.5?undefined:1+Math.floor(rnd()*4),fill:rnd()<.5?'o':'c',label:'e'+k,rk:k+1,dir:'up'})}
  const init=[0,.5,1][tt%3],useY=tt%2===0,dflt=1+Math.floor(rnd()*3),cr=[0,.04][tt%2];
  const o={init,delay:dflt,cashRate:cr,tax:0,fee:0,ox},sim=E.simulateTargets(ds,px,useY?py:null,evs,o),R=ref(px,useY?py:null,evs,init,dflt,E.interestFactors(ds,cr),ox);tot++;
  let md=0;for(let i=0;i<N;i++)md=Math.max(md,Math.abs(sim.eq[i]-R.eq[i])/Math.max(1,R.eq[i]),Math.abs(sim.w[i]-R.w[i]));worst=Math.max(worst,md);ok(md<1e-9,'simulateTargets 가 독립 구현과 다름',{tt,useY,md})}
 console.log('   검사',tot,'건, 최대 오차',worst.toExponential(2))}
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
console.log(bad?`\n실패 ${bad} / 검사 ${checks}`:`\n모든 엔진 검사 통과 (${checks}개 조건 + 퍼즈)`);process.exit(bad?1:0);

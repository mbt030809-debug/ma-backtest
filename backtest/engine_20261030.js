// 백테스트 엔진 (순수 함수, 브라우저/Node 공용)
function ma(a, n) { // 단순 이동평균
  const o = Array(a.length).fill(NaN);
  for (let i = n - 1; i < a.length; i++) { let t = 0; for (let j = i - n + 1; j <= i; j++) t += a[j]; o[i] = t / n; } // 직접 합산: 누적합 부동소수 오차 방지
  return o;
}

// ---- 세금 정산기 ----
// 과세 대상: 주식/ETF 매도 손익(현금 이자는 제외). 달력연도(1/1~12/31)별로 (이익+손실)을 합산해
// 순이익이 양수면 rate를 곱해 다음 해 5/1(이후 첫 거래일)에 납부. 매도가 없던 해는 세금 없음. 손실은 이월·환급 없음.
// 마지막 날은 보유분을 전부 즉시 매도한 것으로 보고, 올해 순손익 + 미실현 손익에 즉시 과세.
function makeTaxer(dates, rate) {
  let yr = null, net = 0, lu = 0; const liab = [], by = {};
  return {
    // 귀속연도별 세금: 지난해들은 확정액, 마지막 해는 전량 즉시 청산 가정 세금
    yearTax() { const o = { ...by }; if (yr !== null) o[yr] = rate * Math.max(0, net + lu); return o; },
    step(i) { const y = dates[i].slice(0, 4);
      if (yr === null) yr = y; else if (y !== yr) { const am = Math.max(0, net) * rate; by[yr] = am; liab.push({ due: (+yr + 1) + '-05-01', amt: am }); net = 0; yr = y; }
      let due = 0; while (liab.length && liab[0].due <= dates[i]) due += liab.shift().amt; return due; },
    rec(g) { net += g; },
    defer(dueDate, amt) { if (amt > 0) liab.unshift({ due: dueDate, amt }); },
    pending() { let t = 0; for (const l of liab) t += l.amt; return t; },
    liq(unreal) { lu = unreal; return rate * Math.max(0, net + unreal); }
  };
}

// ---- 목표 주식비율 방식 ----
// evs: 이벤트 배열(우선순위 오름차순 — 같은 날 여러 신호가 켜지면 배열에서 뒤에 있는 것이 이김).
//   각 이벤트 { f: boolean[] (신호가 켜진 날), t: 목표 주식 비중 0~1, d: 지연(거래일, 1 이상), label, rk(규칙 번호), dir('up'|'dn'|'hv'|'bk') }
//   날마다 목표가 다른 이벤트는 q 배열을 둔다: 켜진 날 i 의 주문 내용은 q[i]={t,d,label,rk,dir,fill} (hvEvents 가 만듦)
// 이벤트가 켜지는 날 그 이벤트의 목표 비중으로 '대기 주문' 1개를 만들고 아직 체결되지 않은 이전 대기 주문은 버린다(마지막 신호만 따름). 체결일 당일의 신호는 그날 주문을 취소하지 못한다.
// 체결일에 총자산(주식+현금+방어자산) 대비 주식 비중을 t 로 맞춘다: 부족하면 매수, 넘치면 매도(예: 0%→50% 는 50% 매수, 100%→50% 는 50% 매도).
// 비중은 체결일에만 맞추고, 그 뒤 가격이 변해 비중이 달라져도 다음 신호까지 그대로 둔다.
// py: 방어자산 가격(없으면 null=현금). 팔면 방어자산(들)을 동일 비중으로 사고, 살 때는 현금 → 방어자산 순으로 자금을 만든다.
// 세금은 makeTaxer(연도별 매도 손익 통산), 수수료는 매매 대금 × fee, 현금은 연 이자 복리, 방어 ETF 상장 전에는 현금으로 두다가 첫 시세일에 전환한다.
function simulateTargets(dates, px, py, evs, o) {
  const ys0 = py ? (Array.isArray(py[0]) ? py : [py]) : [], K = ys0.length;
  const av = ys0.map(a => a.map(v => Number.isFinite(v) && v > 0)), ys = ys0.map(a => a.map(v => Number.isFinite(v) && v > 0 ? v : 0));
  const oy0 = K && o.oy ? (Array.isArray(o.oy[0]) ? o.oy : [o.oy]) : [];
  const oys = oy0.length === K ? oy0.map(a => a.map(v => Number.isFinite(v) && v > 0 ? v : NaN)) : [];
  const avail = i => { const r = []; for (let k = 0; k < K; k++) if (av[k][i]) r.push(k); return r; };
  const n = px.length, ig = o.ig || interestFactors(dates, o.cashRate), fee = o.fee || 0, tax = o.tax || 0, dflt = Math.max(1, o.delay | 0);
  const tx = makeTaxer(dates, tax);
  let cash = 0, sh = 0, basis = 0, paid = 0, trades = 0, bX = 0, sX = 0, intr = 0, fees = 0, pend = null;
  const sgs = o.sigs ? [] : null; // 신호 기록(화면 표시용): st = 'p' 대기 / 'x' 체결 / 'c' 새 신호로 취소
  const shy = Array(K).fill(0), basy = Array(K).fill(0), bY = Array(K).fill(0), sY = Array(K).fill(0), eq = [], eqL = [], pd = [], w = [], list = [];
  const a0 = 100 * o.init, y0 = 100 - a0;
  if (a0 > 0) { sh = a0 * (1 - fee) / px[0]; basis = a0; bX += a0; fees += a0 * fee; trades++; list.push({ i: 0, si: 0, side: 'B', asset: 'X', rule: '시작', price: px[0], qty: sh, amt: a0, tax: 0, cash, sh }); }
  const A0 = avail(0);
  if (y0 > 0 && !A0.length) cash += y0;
  if (y0 > 0) for (const k of A0) { const a = y0 / A0.length; shy[k] = a * (1 - fee) / ys[k][0]; basy[k] = a; bY[k] += a; fees += a * fee; trades++; list.push({ i: 0, si: 0, side: 'B', asset: 'Y', yi: k, rule: '시작(방어자산)', price: ys[k][0], qty: shy[k], amt: a, tax: 0, cash, sh: shy[k] }); }
  for (let i = 0; i < n; i++) {
    if (i > 0) { const c0 = cash; cash *= ig[i]; intr += cash - c0; }
    if (i > 0 && cash > 1e-12 && K) { const A = avail(i), newly = A.filter(k => !av[k][i - 1]); // 방어 ETF 시세가 처음 생긴 날: 들고 있던 현금을 ETF로 전환
      if (newly.length) { const amtAll = cash; cash = 0; for (const k of A) { const a = amtAll / A.length, qy = a * (1 - fee) / ys[k][i]; shy[k] += qy; basy[k] += a; bY[k] += a; fees += a * fee; trades++;
        list.push({ i, si: i, side: 'B', asset: 'Y', yi: k, rule: '방어 ETF 시세 시작 → 현금 전환', price: ys[k][i], qty: qy, amt: a, tax: 0, cash, sh: shy[k] }); } } }
    const due = tx.step(i);
    if (due > 0) { let rem = due, c = Math.min(cash, rem); cash -= c; rem -= c; let tk = c;
      if (rem > 0) { let V = sh * px[i]; for (let k = 0; k < K; k++) V += shy[k] * ys[k][i];
        if (V > 0) { const f = Math.min(1, rem / (V * (1 - fee)));
          if (sh > 0) { const q = sh * f, amt = q * px[i] * (1 - fee), cost = basis * f; tx.rec(amt - cost); basis -= cost; sh -= q; sX += amt; tk += amt; fees += fee < 1 ? amt / (1 - fee) * fee : 0; trades++;
            list.push({ i, si: i, side: 'S', asset: 'X', rule: '세금 납부용 매도', price: px[i], qty: q, amt, gain: amt - cost, tax: 0, cash, sh }) }
          for (let k = 0; k < K; k++) if (shy[k] > 0) { const q = shy[k] * f, amt = q * ys[k][i] * (1 - fee), cost = basy[k] * f; tx.rec(amt - cost); basy[k] -= cost; shy[k] -= q; sY[k] += amt; tk += amt; fees += fee < 1 ? amt / (1 - fee) * fee : 0; trades++;
            list.push({ i, si: i, side: 'S', asset: 'Y', yi: k, rule: '세금 납부용 매도', price: ys[k][i], qty: q, amt, gain: amt - cost, tax: 0, cash, sh: shy[k] }) } } }
      paid += tk;
      const unpaid = due - tk;
      if (unpaid > 1e-12) tx.defer(dates[i], unpaid);
      if (tk > 0) list.push({ i, si: i, side: 'T', rule: '세금 정산(전년도 순이익, 납부)', price: px[i], qty: 0, amt: tk, tax: tk, cash, sh }); }
    // 오늘 체결할 주문을 먼저 체결한다. 신호는 종가로 확인하므로, 오늘 종가 신호로 오늘 시가·종가 주문을 취소할 수 없다.
    if (pend && pend.day === i) {
      const od = pend; pend = null;
      // 체결 가격: 이벤트마다 종가(기본) 또는 시가(o.ox, o.oy). 체결 참여 종목 중 하나라도 시가가 없으면 주문 전체를 종가로 체결. 하루 평가는 항상 종가.
      let useOpen = od.fill === 'o' && !!(o.ox && Number.isFinite(o.ox[i]) && o.ox[i] > 0);
      const hasOy = k => av[k][i] && !!(oys[k] && Number.isFinite(oys[k][i]) && oys[k][i] > 0);
      if (useOpen && K) { for (let k = 0; k < K; k++) if (shy[k] > 0 && !hasOy(k)) { useOpen = false; break; } }
      let pe = useOpen ? o.ox[i] : px[i], pye = k => useOpen ? oys[k][i] : ys[k][i];
      let vx0 = sh * pe, vy0 = 0; for (let k = 0; k < K; k++) if (shy[k] > 0) vy0 += shy[k] * pye(k);
      let total = cash + vx0 + vy0, want = od.t * total, eps = 1e-9 * Math.max(total, 1);
      const AI = avail(i);
      if (useOpen && K && vx0 > want + eps && AI.some(k => !hasOy(k))) {
        useOpen = false; pe = px[i]; pye = k => ys[k][i];
        vx0 = sh * pe; vy0 = 0; for (let k = 0; k < K; k++) if (shy[k] > 0) vy0 += shy[k] * pye(k);
        total = cash + vx0 + vy0; want = od.t * total; eps = 1e-9 * Math.max(total, 1);
      }
      const fl = useOpen ? 'o' : 'c';
      if (od.s) { od.s.st = 'x'; od.s.px = pe; od.s.w0 = total > 0 ? vx0 / total : 0; od.s.did = ''; }
      if (vx0 > want + eps) { // 주식 비중 줄이기: 매도 → 방어자산 또는 현금
        const f = (vx0 - want) / vx0, q = sh * f, amt = q * pe * (1 - fee), cost = basis * f;
        tx.rec(amt - cost); basis -= cost; sh -= q; sX += amt; fees += fee < 1 ? amt / (1 - fee) * fee : 0; trades++;
        list.push({ i, si: od.si, side: 'S', asset: 'X', rule: od.label, rk: od.rk, dir: od.dir, tgt: od.t, fill: fl, price: pe, qty: q, amt, gain: amt - cost, tax: 0, cash, sh }); if (od.s) od.s.did = 'S';
        if (!AI.length) cash += amt; // 방어 ETF 시세가 아직 없으면 현금으로 보유
        for (const k of AI) { const a = amt / AI.length, pY = pye(k), qy = a * (1 - fee) / pY; shy[k] += qy; basy[k] += a; bY[k] += a; fees += a * fee; trades++;
          list.push({ i, si: od.si, side: 'B', asset: 'Y', yi: k, rule: od.label + ' 대금', fill: fl, price: pY, qty: qy, amt: a, tax: 0, cash, sh: shy[k] }); }
      } else if (want > vx0 + eps) { // 주식 비중 늘리기: 현금 → 방어자산 순으로 자금을 만들어 매수
        const need = (want - vx0) / (1 - fee); let net = Math.min(cash, need); cash -= net; const rem = need - net;
        if (rem > 1e-12 && K) { let Vy = 0; for (let k = 0; k < K; k++) if (shy[k] > 0) Vy += shy[k] * pye(k) * (1 - fee);
          if (Vy > 0) { const f = Math.min(1, rem / Vy);
            for (let k = 0; k < K; k++) { if (!(shy[k] > 0)) continue; const qy = shy[k] * f, pY = pye(k), amtY = qy * pY * (1 - fee), costY = basy[k] * f;
              tx.rec(amtY - costY); basy[k] -= costY; shy[k] -= qy; sY[k] += amtY; fees += fee < 1 ? amtY / (1 - fee) * fee : 0; trades++; net += amtY;
              list.push({ i, si: od.si, side: 'S', asset: 'Y', yi: k, rule: od.label + ' 자금', fill: fl, price: pY, qty: qy, amt: amtY, gain: amtY - costY, tax: 0, cash, sh: shy[k] }); } } }
        if (net > 0) { const q = net * (1 - fee) / pe; sh += q; basis += net; bX += net; fees += net * fee; trades++;
          list.push({ i, si: od.si, side: 'B', asset: 'X', rule: od.label, rk: od.rk, dir: od.dir, tgt: od.t, fill: fl, price: pe, qty: q, amt: net, tax: 0, cash, sh }); if (od.s) od.s.did = 'B'; }
      }
    }
    // 신호: 켜진 이벤트 중 마지막(우선순위 가장 높은) 것이 대기 주문이 됨. 새 신호는 아직 체결 전인 대기 주문을 대체한다(오늘 체결한 주문은 이미 끝났으므로 취소할 수 없음).
    for (const e0 of evs) if (e0.f[i]) { const ev = e0.q ? e0.q[i] : e0, d = ev.d != null ? Math.max(1, ev.d | 0) : dflt; if (pend && pend.s) pend.s.st = 'c'; const sg = sgs ? { si: i, day: i + d, d, t: ev.t, label: ev.label, rk: ev.rk, dir: ev.dir, fill: ev.fill, st: 'p' } : null; if (sg) sgs.push(sg); pend = { day: i + d, t: ev.t, label: ev.label, si: i, rk: ev.rk, dir: ev.dir, fill: ev.fill, s: sg }; } // day >= n 이면 끝까지 체결되지 않는 대기 주문
    const vx = sh * px[i]; let vy = 0, ut = 0; for (let k = 0; k < K; k++) { const v = shy[k] * ys[k][i]; vy += v; ut += v - basy[k]; }
    const v = cash + vx + vy; pd.push(paid); eq.push(v); eqL.push(v - tx.pending() - tx.liq(vx - basis + ut)); w.push(v ? vx / v : 0);
  }
  const unpaid = tx.pending();
  return { eq, eqL, eqP: eqPay(eq, eqL), pd, taxY: tx.yearTax(), paid, unpaid, trades, w, list, sigs: sgs, pnl: { x: sX - bX + sh * px[n - 1], y: shy.map((q, k) => sY[k] - bY[k] + q * ys[k][n - 1]), int: intr, tax: paid, fee: fees, unreal: eq[n - 1] - eqL[n - 1], unpaidTax: unpaid } };
}

// 연도별 손익(시작 자산=100 기준 금액): 세전 수익 = (자산 + 누적 납부세금)의 연간 증가, 세금 = 그 연도 귀속 세금(다음 해 5/1 납부분 + 마지막 해는 즉시 청산 세금),
// 순수익 = 세전 수익 − 세금. 순수익 합 = 최종 세후 청산가치 − 100.
// 실제 현금흐름 기준 자산: 세금 납부일(5/1)에 계단으로 줄고, 마지막 날만 전량 즉시 청산 세금을 반영(차트·통계용)
function eqPay(eq, eqL) { const a = eq.slice(); a[a.length - 1] = eqL[a.length - 1]; return a; }
function yearlyPnl(dates, sim) {
  const rows = [], n = dates.length; let i0 = 0, startPre = 100, startNet = 100;
  const years = []; for (let i = 0; i < n; i++) { const y = dates[i].slice(0, 4); if (!years.length || years[years.length - 1] !== y) years.push(y); }
  for (const y of years) {
    let last = i0; while (last + 1 < n && dates[last + 1].slice(0, 4) === y) last++;
    const pre = sim.eq[last] + sim.pd[last], gross = pre - startPre, tax = sim.taxY[y] || 0, net = gross - tax;
    let real = 0; for (const t of sim.list) if (t.side === 'S' && t.gain != null && dates[t.i].slice(0, 4) === y) real += t.gain;
    rows.push({ y, gross, real, tax, net, ret: startNet > 0 ? net / startNet : 0, endL: startNet + net });
    startPre = pre; startNet += net; i0 = last + 1; if (i0 >= n) break;
  }
  return rows;
}

const buyHold = px => px.map(v => v / px[0] * 100);

function stats(e, dates) {
  const n = e.length;
  if (!n) return { tot: 0, cagr: 0, mdd: 0, sh: 0, ca: 0, yr: {} };
  const yrs = (new Date(dates[n - 1]) - new Date(dates[0])) / 31557600000;
  let pk = 100, mdd = 0; e.forEach(v => { pk = Math.max(pk, v); mdd = Math.min(mdd, v / pk - 1); });
  const by = {}; dates.forEach((d, i) => by[d.slice(0, 4)] = i);
  const yr = {}; let pv = 100; Object.keys(by).forEach(y => { yr[y] = pv > 0 ? e[by[y]] / pv - 1 : 0; pv = e[by[y]]; });
  if (n < 3 || !(yrs > 0)) return { tot: e[n - 1] / 100 - 1, cagr: 0, mdd, sh: 0, ca: 0, yr };
  const r = e.map((v, i) => i ? (e[i - 1] > 0 ? v / e[i - 1] - 1 : 0) : 0).slice(1);
  const m = r.reduce((a, b) => a + b, 0) / r.length, sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
  const cg = e[n - 1] > 0 ? (e[n - 1] / 100) ** (1 / yrs) - 1 : -1, ca = cg / Math.max(Math.abs(mdd), 1e-6); // 칼마: CAGR / |MDD|
  return { tot: e[n - 1] / 100 - 1, cagr: cg, mdd, sh: sd ? m / sd * Math.sqrt(252) : 0, ca, yr };
}

// ---- 돌파/이탈 이벤트 방식 (이평선 백테스터 아티팩트와 동일 규칙) ----
// 가격이 이평선을 위로 돌파한 날(up)/아래로 이탈한 날(dn) 신호. 전일 <= 이평 && 당일 > 이평 (이탈은 반대).
function crossFlags(px, n) {
  const m = ma(px, n), up = [], dn = [];
  for (let i = 0; i < px.length; i++) {
    const ok = i > 0 && !isNaN(m[i - 1]);
    up.push(ok && px[i - 1] <= m[i - 1] && px[i] > m[i]);
    dn.push(ok && px[i - 1] >= m[i - 1] && px[i] < m[i]);
  }
  return { up, dn };
}
// ---- 규칙 지표: 이평선(ma) / ROC(roc) / HV(hv) ----
// ROC(n) = 오늘 종가 ÷ n거래일 전 종가 − 1. 0 을 위로 넘으면 up, 아래로 내려가면 dn.
// HV(n) = 최근 n일 일간 로그수익률의 표본표준편차(n−1) × √252. 기준값 th(0.25 = 25%)를 위로 넘으면 up, 아래로 내려가면 dn.
function rocSeries(px, n) { return px.map((v, i) => i >= n ? v / px[i - n] - 1 : NaN); }
function hvSeries(px, n) {
  const r = px.map((v, i) => i ? Math.log(v / px[i - 1]) : NaN), o = Array(px.length).fill(NaN);
  for (let i = n; i < px.length; i++) { let m = 0, q = 0; for (let j = i - n + 1; j <= i; j++) m += r[j]; m /= n; for (let j = i - n + 1; j <= i; j++) q += (r[j] - m) ** 2; o[i] = Math.sqrt(q / (n - 1) * 252); }
  return o;
}
function levelFlags(v, th) {
  const up = [], dn = [];
  for (let i = 0; i < v.length; i++) { const ok = i > 0 && Number.isFinite(v[i - 1]) && Number.isFinite(v[i]); up.push(ok && v[i - 1] <= th && v[i] > th); dn.push(ok && v[i - 1] >= th && v[i] < th); }
  return { up, dn };
}
// ---- 이평선 투표 ----
// 짧은 이평 120~200일(10일 간격) 9개 × 긴 이평 380~530일(30일 간격) 6개 = 54개 조합이 각각 보유(1)/현금(0)에 투표한다.
// 조합마다: 짧은 선이나 긴 선을 상향 돌파하면 보유, 짧은 선을 하향 돌파하면 현금(같은 날이면 긴 선 우선). 첫 돌파 전에는 짧은 선 위면 보유, 아래면 현금.
// 값 = 보유에 투표한 비율(0~1). 종가가 VOTE_N 개 모이기 전에는 NaN. 비율이 50% 이상이 되는 날 up, 미만이 되는 날 dn.
const VOTE_A = [120, 130, 140, 150, 160, 170, 180, 190, 200], VOTE_B = [380, 410, 440, 470, 500, 530], VOTE_N = 530;
function voteSeries(px) {
  const n = px.length, cnt = Array(n).fill(0), B = VOTE_B.map(b => crossFlags(px, b).up);
  for (const a of VOTE_A) {
    const m = ma(px, a), c = crossFlags(px, a), st = VOTE_B.map(() => -1);
    for (let i = a - 1; i < n; i++) for (let k = 0; k < st.length; k++) {
      if (B[k][i] || c.up[i]) st[k] = 1; else if (c.dn[i]) st[k] = 0; else if (st[k] < 0) st[k] = px[i] > m[i] ? 1 : 0;
      cnt[i] += st[k];
    }
  }
  return cnt.map((v, i) => i >= VOTE_N - 1 ? v / (VOTE_A.length * VOTE_B.length) : NaN);
}
// 20거래일 안에 투표 신호가 반대로 바뀔 확률: ^NDX 1987~2026 에서 같은 상태였던 날의 비율.
// 상태 = (종가 ÷ 160일 이평 − 1) ÷ ATR20. e 는 구간 경계(마지막 구간은 그 이상), hold = 보유 중 매도로, cash = 현금 중 매수로.
const FLIP = { e: [-4, -2, -1, 0, 1, 2, 4, 6], hold: [0.07, 0.21, 0.47, 0.63, 0.64, 0.47, 0.28, 0.12, 0.04], cash: [0.42, 0.59, 0.80, 0.89, 0.89, 0.89, 0.89, 0.89, 0.89] };
// 마지막 날의 투표 상태 { v 찬성 비율, hold, dist 160일선 이격, z, p 확률 }. tr 이 없으면(고가·저가 없음) z·p 는 NaN
function voteNow(px, tr) {
  const l = px.length - 1, v = voteSeries(px)[l], hold = v >= 0.5, dist = l >= 159 ? px[l] / ma(px, 160)[l] - 1 : NaN, z = tr && v >= 0 ? dist / atrSeries(px, tr, 20)[l] : NaN;
  return { v, hold, dist, z, p: Number.isFinite(z) ? (hold ? FLIP.hold : FLIP.cash)[FLIP.e.filter(x => z >= x).length] : NaN };
}
// ---- 추가 매수 확률 ----
// 그날 종가를 보고 다음 거래일 시가(ox 가 없으면 종가)에 사서 '다음 매도'(보유 구간이 끝나는 실제 체결)까지 들고 갔을 때 이익일 확률. 수수료는 양쪽에 낸다.
// 보유 중에 사면 그 구간의 매도까지, 쉬는 때(현금) 사면 다음 보유 구간의 매도까지다. 보유 중과 쉬는 때, 이평선 위와 아래의 사례는 섞지 않는다.
// dist = 이평선과의 거리(종가 ÷ 이평 − 1). 거리가 비슷했던(±2%p) 첫날에 산 결과를 구간마다 1표로 세고 ±2%p 로 고르게 한다. 사례가 적을 때 치우치지 않게 (이익 + 1) ÷ (사례 + 2) 로 계산한다.
// 미래를 보지 않는다: 어떤 날의 확률에는 그날까지 매도가 끝난 사례만 쓴다. 쉬는 때의 사례는 다음 보유 구간이 끝난 뒤에야 들어간다.
// 그 거리의 표가 MID_MIN 개보다 적으면 같은 쪽에서 가장 가까운 거리, 그것도 없으면 같은 상태(보유/쉼) 전체, 그것도 없으면 모든 사례의 비율을 쓴다. 모든 사례가 MID_MIN 개보다 적은 맨 처음만 NaN.
// 비상 정지로 쉬는 날(stop)은 평소의 쉬는 때보다 훨씬 위험하므로 따로 모으고, 다른 상태의 비율을 빌리지 않는다(사례가 없으면 50%에서 시작).
// 결과: { stop 마지막 날 비상 정지 중인지, held 마지막 날 보유 중인지, now 이평선 위 1/아래 0, s 보유 중 [아래, 위], c 쉬는 때 [아래, 위], p }. s·c 의 칸 = { n, win, avg 평균 수익, worst 가장 나쁜 결과, dip 도중 최저 }
const MID_MIN = 3;
function midBuy(px, ox, w, dist, list, fee, stop) {
  const n = px.length, G = 0.005, H = 4, lo = -60, NC = 180, held = i => w[i] > 0.01, above = dist.map(d => d > 0 ? 1 : 0), out = {}, p = Array(n).fill(NaN);
  const cellOf = i => { const c = Math.round(dist[i] / G) - lo; return above[i] ? Math.min(NC, Math.max(-lo, c)) : Math.max(0, Math.min(-lo - 1, c)); }, same = (j, k) => (j >= -lo) === (k >= -lo); // 칸: -30%~+60%, 0.5%p 간격
  const pool = () => ({ cells: Array.from({ length: NC + 1 }, () => [0, 0]), n: 0, win: 0, s: [0, 1].map(() => ({ n: 0, win: 0, avg: 0, worst: 0, dip: 0 })) }), T = [pool(), pool(), pool()], stOf = i => held(i) ? 1 : stop && stop[i] ? 2 : 0; // T[0] 쉬는 때, T[1] 보유 중, T[2] 비상 정지로 쉬는 때
  for (const t of list) if (t.side === 'S' && t.asset === 'X' && t.rule !== '세금 납부용 매도') out[t.i] = t.price;
  const buyAt = j => ox && ox[j + 1] > 0 ? ox[j + 1] : px[j + 1];
  const mark = (y, a, b) => { // a~b-1 날의 확률을 지금까지 모은 사례로 정한다
    const q = T[y], o = T[y ? 0 : 1], all = q.n + o.n, rate = y === 2 ? (q.win + 1) / (q.n + 2) : q.n >= MID_MIN ? (q.win + 1) / (q.n + 2) : all >= MID_MIN ? (q.win + o.win + 1) / (all + 2) : NaN;
    const curve = q.cells.map((v, k) => { if (v[0] < MID_MIN) return NaN; let u = 0, z = 0; for (let j = Math.max(0, k - H); j <= Math.min(NC, k + H); j++) if (same(j, k) && q.cells[j][0] >= MID_MIN) { const g = H + 1 - Math.abs(j - k); u += g * (q.cells[j][1] + 1) / (q.cells[j][0] + 2); z += g; } return u / z; });
    for (let i = a; i < b; i++) {
      if (!Number.isFinite(dist[i]) || stOf(i) !== y) continue;
      const c = cellOf(i); let v = curve[c];
      for (let t = 1; !(v >= 0) && t <= NC; t++) for (const k of [c - t, c + t]) if (!(v >= 0) && k >= 0 && k <= NC && same(k, c)) v = curve[k];
      p[i] = v >= 0 ? v : rate;
    }
  };
  const add = (y, a, b, x) => { // a~b-1 날에 사서 x 날 매도한 사례
    const q = T[y], seen = {}, st = [0, 0]; let any = false;
    for (let j = a; j < Math.min(b, x - 1); j++) {
      if (!Number.isFinite(dist[j]) || stOf(j) !== y) continue;
      const c = cellOf(j), k = above[j], buy = buyAt(j), r = (out[x] || px[x]) / buy * (1 - fee) ** 2 - 1, win = r > 0 ? 1 : 0;
      if (!any) { any = true; q.n++; q.win += win; }
      if (!st[k]) { st[k] = 1; const z = q.s[k]; z.n++; z.win += win; z.avg += r; z.worst = Math.min(z.worst, r); for (let i = j + 1; i < x; i++) z.dip = Math.min(z.dip, px[i] / buy - 1); }
      for (let m = Math.max(0, c - H); m <= Math.min(NC, c + H); m++) if (same(m, c) && !seen[m]) { seen[m] = 1; q.cells[m][0]++; q.cells[m][1] += win; }
    }
  };
  for (let g = 0; g < n;) { // 쉬는 구간 g~a-1, 이어지는 보유 구간 a~x-1
    let a = g; while (a < n && !held(a)) a++;
    let x = a; while (x < n && held(x)) x++;
    mark(0, g, a); mark(2, g, a); mark(1, a, x);
    if (x < n) { add(0, g, a, x); add(2, g, a, x); add(1, a, x, x); }
    g = x;
  }
  for (const q of T) for (const z of q.s) z.avg = z.n ? z.avg / z.n : NaN;
  return { stop: stOf(n - 1) === 2, held: held(n - 1), now: above[n - 1], s: T[1].s, c: T[0].s, p };
}
// r = { ty:'ma'|'roc'|'hv'|'vote', n, th } (vote 는 n = VOTE_N 고정, th 안 씀)
const ruleFlags = (px, r) => r.ty === 'vote' ? levelFlags(voteSeries(px), 0.5 - 1e-9) : r.ty === 'roc' ? levelFlags(rocSeries(px, r.n), 0) : r.ty === 'hv' ? levelFlags(hvSeries(px, r.n), r.th) : crossFlags(px, r.n);
// 지표 첫 값에 필요한 시세 일수
const ruleNeed = r => r.ty === 'vote' ? VOTE_N + 1 : r.ty === 'roc' || r.ty === 'hv' ? r.n + 1 : r.n;
// 투표는 지난 돌파를 기억하므로 시세를 이만큼(달력일) 더 받아 과거 상태를 맞춘다
const VOTE_EXTRA = 600;

// ---- HV 비중조절 ----
// 비중 배수 = min(1, 목표 변동성 ÷ (신호 종목 HV × 매매 종목 배율)). 값이 없거나 HV 가 0 이면 1.
const hvScale = (px, h) => hvSeries(px, h.n).map(v => v > 0 ? Math.min(1, h.vol / (h.lev * v)) : 1);
// 규칙 이벤트(evs)의 목표 비중에 배수를 곱해 10%p 단위로 반올림한 목표를 날마다 구하고, 마지막 주문 목표와 step 이상 벌어지거나 0%·100% 가 되는 날만 주문을 낸다.
// 규칙 신호가 난 날은 그 규칙의 지연·체결 가격을, HV 때문에만 바뀐 날은 기본 지연·종가를 쓴다. 결과 배열의 now = 마지막 날의 목표 비중.
function hvEvents(evs, scale, init, step) {
  const n = scale.length, f = Array(n).fill(false), q = Array(n); let base = init, cur = init;
  for (let i = 0; i < n; i++) {
    let e = null; for (const ev of evs) if (ev.f[i]) e = ev;
    if (e) base = e.t;
    const w = Math.round(base * scale[i] * 10) / 10;
    if (w === cur || !(w === 0 || w === 1 || Math.abs(w - cur) >= step - 1e-9)) continue;
    cur = w; f[i] = true; const pt = Math.round(w * 100) + '%';
    q[i] = e ? { t: w, d: e.d, fill: e.fill, rk: e.rk, dir: e.dir, label: e.label && e.label.replace(/→ [\d.]+%/, '→ ' + pt) } : { t: w, d: null, fill: 'c', rk: 0, dir: 'hv', label: 'HV 비중조절 → ' + pt + ' (종가)' };
  }
  const out = [{ f, q, fill: evs.some(e => e.fill === 'o') ? 'o' : 'c' }]; out.now = cur; return out;
}
// ---- 비상 정지 ----
// 신호 종목의 HV(n) 또는 ATR(n) 이 기준 th 를 넘은 동안 주식 비중을 0% 로 묶는다. 값이 없으면 정지하지 않음.
// ATR(n) = 하루 가격 범위(고가−저가, |고가−전일 종가|, |저가−전일 종가| 중 최대) ÷ 전일 종가의 n일 단순평균. tr 은 px 와 같은 날짜의 범위 비율이고, 없는 날은 |종가 변화율|로 대신한다.
function atrSeries(px, tr, n) {
  const t = px.map((v, i) => i ? (tr && Number.isFinite(tr[i]) ? tr[i] : Math.abs(v / px[i - 1] - 1)) : NaN), o = Array(px.length).fill(NaN);
  for (let i = n; i < px.length; i++) { let m = 0; for (let j = i - n + 1; j <= i; j++) m += t[j]; o[i] = m / n; }
  return o;
}
// b = { ty:'hv'|'atr'(없으면 hv), n, th }
const brakeSeries = (px, b, tr) => b.ty === 'atr' ? atrSeries(px, tr, b.n) : hvSeries(px, b.n);
// 탈출 지연 b.d = N: 기준을 넘은 날이 N일 이어진 날부터 정지로 본다(처음 넘은 날부터 N거래일째에 체결). 그 전에 기준 아래로 내려오면 취소되고, 기다리는 동안은 규칙대로 매매한다. 없으면 넘은 날 바로 정지.
const brakeFlags = (px, b, tr) => { let c = 0; return brakeSeries(px, b, tr).map(v => (c = v > b.th ? c + 1 : 0) >= (b.d || 1)); };
const brakeNeed = b => b.n + (b.d || 1);
// off[i] = 정지 중인 날. 정지가 시작되는 날 0% 주문을 내고, 정지 중의 신호는 체결하지 않고 목표만 기억하며, 풀리는 날 기억한 목표로 되돌린다.
// 정지와 무관한 날의 이벤트는 그대로라서, 한 번도 정지하지 않으면 결과가 원래와 똑같다. 정지·해제 주문은 기본 지연·종가. d 를 주면 정지 주문만 그 지연을 쓴다(탈출 지연을 정했을 때 1).
function brakeEvents(evs, off, init, d) {
  const n = off.length, out = evs.map(e => ({ ...e, f: Array(n).fill(false) })), f = Array(n).fill(false), q = Array(n); let base = init, was = false;
  for (let i = 0; i < n; i++) {
    let e = null; for (const ev of evs) if (ev.f[i]) e = ev.q ? ev.q[i] : ev;
    if (e) base = e.t;
    if (off[i] && !was) { f[i] = true; q[i] = { t: 0, d: d || null, fill: 'c', rk: 0, dir: 'bk', label: '비상 정지 → 0% (종가)' }; }
    else if (!off[i] && was) { if (base > 0) { f[i] = true; q[i] = { t: base, d: null, fill: 'c', rk: 0, dir: 'bk', label: '비상 정지 해제 → ' + +(base * 100).toFixed(2) + '% (종가)' }; } }
    else if (!off[i]) evs.forEach((ev, k) => { out[k].f[i] = ev.f[i]; });
    was = off[i];
  }
  out.push({ f, q, fill: 'c' }); out.now = was ? 0 : evs.now; return out;
}
// ---- 고점 대비 하락 차단 ----
// 하락률 = 오늘 종가 ÷ 최근 n거래일(오늘 포함) 종가의 최고값 − 1. 종가가 n개 모이기 전이거나 값이 없으면 NaN.
function peakDrop(px, n) {
  return px.map((v, i) => { if (i < n - 1 || !(v > 0)) return NaN; let m = 0; for (let j = i - n + 1; j <= i; j++) if (px[j] > m) m = px[j]; return v / m - 1; });
}
// 날마다 차단 중인지. from(백테스트 첫날)부터 '정상'으로 시작한다. 하락률 ≤ −sell 이면 차단, ≥ −back 이면 해제, 그 사이나 NaN 이면 전날 상태 유지.
// p = { n, sell, back } (0.15 = 15%)
function peakBlock(px, p, from) {
  const d = peakDrop(px, p.n), o = Array(px.length).fill(false); let b = false;
  for (let i = Math.max(0, from | 0); i < px.length; i++) { if (d[i] <= -p.sell + 1e-12) b = true; else if (d[i] >= -p.back - 1e-12) b = false; o[i] = b; }
  return o;
}
// 규칙 이벤트(evs, HV 비중조절을 켰으면 hvEvents 결과)에 차단을 씌운다. 차단 중과 바뀐 날에는 규칙 주문을 내지 않고 목표만 기억한다.
// 차단된 날 0% 주문, 풀린 날 기억한 목표 주문(기본 지연·종가). 이미 그 목표면 주문하지 않는다. 결과 배열의 now = 마지막 목표, blocked = 마지막 날 차단 여부.
function peakEvents(evs, blk, init, p) {
  const n = blk.length, f = Array(n).fill(false), q = Array(n), pass = blk.map((b, i) => !b && !(i > 0 && blk[i - 1])), tx = v => +(v * 100).toFixed(2) + '%';
  let base = init, cur = init;
  for (let i = 0; i < n; i++) {
    let hit = false; for (const e of evs) if (e.f[i]) { base = e.q ? e.q[i].t : e.t; hit = true; }
    if (pass[i]) { if (hit) cur = base; continue; }
    const w = blk[i] ? 0 : base; if (w === cur) continue;
    cur = w; f[i] = true;
    q[i] = { t: w, d: null, fill: 'c', rk: 0, dir: 'pk', label: blk[i] ? `고점 대비 ${tx(p.sell)} 하락 → 0% (종가)` : `고점 대비 ${tx(p.back)} 이내 회복 → ${tx(w)} (종가)` };
  }
  const out = evs.map(e => ({ ...e, f: e.f.map((v, i) => v && pass[i]) })); out.push({ f, q, fill: 'c' });
  out.now = cur; out.blocked = n > 0 && blk[n - 1]; return out;
}
// 달력일 365일 복리 이자 계수 (스윕에서 한 번만 계산해 재사용)
function interestFactors(dates, rate) {
  const dr = Math.pow(1 + (rate || 0), 1 / 365) - 1, g = [1];
  for (let i = 1; i < dates.length; i++) g.push(Math.pow(1 + dr, (new Date(dates[i]) - new Date(dates[i - 1])) / 864e5));
  return g;
}
// ---- 레버리지 ETF 상장 전 추정 시세 ----
// real: 실제 시세 [[날짜,종가,시가]], base: 기초 종목 [[날짜,종가]], rate: 단기금리 [[날짜,연 %]], lev: 배율.
// 하루 수익률 = 배율 × 기초 수익률 − ((배율−1) × (단기금리 + 0.5%p) + 운용보수 0.95%) × 경과일/365. 첫 실제 종가에서 거꾸로 이어 붙인다. 시가는 null(종가 체결).
function synthRows(real, base, rate, lev) {
  if (!real.length) return real;
  const t0 = real[0][0], b = base.filter(r => r[0] <= t0 && r[1] > 0), out = []; if (b.length < 2 || b[b.length - 1][0] !== t0) return real;
  const ir = []; let k = 0, v = rate.length ? rate[0][1] : 3;
  for (const r of b) { while (k < rate.length && rate[k][0] <= r[0]) v = rate[k++][1]; ir.push(Math.min(20, Math.max(0, v)) / 100); }
  let p = real[0][1];
  for (let i = b.length - 1; i > 0; i--) { const dy = (new Date(b[i][0]) - new Date(b[i - 1][0])) / 864e5, r = lev * (b[i][1] / b[i - 1][1] - 1) - ((lev - 1) * (ir[i] + .005) + .0095) * dy / 365; p /= Math.max(.01, 1 + r); out.push([b[i - 1][0], p, null]); }
  return out.reverse().concat(real);
}
const yearsOf = dates => (new Date(dates[dates.length - 1]) - new Date(dates[0])) / 31557600000;
// 연도별 수익률 없이 핵심 지표만 빠르게 계산 (stats와 같은 값)
function statsLite(e, yrs) {
  const n = e.length;
  if (!n) return { tot: 0, cagr: 0, mdd: 0, sh: 0, ca: 0 };
  let pk = Math.max(100, e[0]), mdd = Math.min(0, e[0] / 100 - 1); // 첫날 값(수수료로 100 미만일 수 있음)도 낙폭에 포함 (stats와 동일)
  for (let i = 1; i < n; i++) { if (e[i] > pk) pk = e[i]; const dd = e[i] / pk - 1; if (dd < mdd) mdd = dd; }
  if (n < 3 || !(yrs > 0)) return { tot: e[n - 1] / 100 - 1, cagr: 0, mdd, sh: 0, ca: 0 };
  let sum = 0;
  for (let i = 1; i < n; i++) { sum += e[i - 1] > 0 ? e[i] / e[i - 1] - 1 : 0; }
  const m = sum / (n - 1); let ss = 0;
  for (let i = 1; i < n; i++) { const r0 = e[i - 1] > 0 ? e[i] / e[i - 1] - 1 : 0; const d = r0 - m; ss += d * d; }
  const sd = Math.sqrt(ss / (n - 2)); // 표본표준편차: 수익률 개수(n-1)에서 1을 뺌 (stats와 동일)
  const cg = e[n - 1] > 0 ? (e[n - 1] / 100) ** (1 / yrs) - 1 : -1;
  return { tot: e[n - 1] / 100 - 1, cagr: cg, mdd, sh: sd ? m / sd * Math.sqrt(252) : 0, ca: cg / Math.max(Math.abs(mdd), 1e-6) };
}

if (typeof module !== 'undefined') module.exports = { midBuy, voteSeries, voteNow, FLIP, VOTE_N, VOTE_EXTRA, synthRows, simulateTargets, rocSeries, hvSeries, ruleFlags, ruleNeed, hvScale, hvEvents, atrSeries, brakeSeries, brakeNeed, brakeFlags, brakeEvents, peakDrop, peakBlock, peakEvents, makeTaxer, yearlyPnl, interestFactors, yearsOf, statsLite, crossFlags, ma, buyHold, stats, eqPay };

// 연구용 돌파/이탈 이벤트 시뮬레이터(simulateEvents). 앱 화면은 simulateTargets 만 쓰므로 엔진에서 이곳으로 옮김 (2026-12-11).
const { interestFactors, makeTaxer, eqPay } = require('../backtest/engine_20261030.js');
// buys: [{r:현금 비율, f:bool[](dates 정렬)}], sells: [{r:보유 비율, f}]. o: {delay>=1, init, cashRate, tax, fee}
// 시작일 종가에 init 비율 매수. 신호일 i의 주문은 i+delay 거래일 종가 체결, 같은 날은 매도 먼저(규칙 순서).
// 현금이자는 달력일 기준 365일 복리, 세금은 makeTaxer(연도별 매도 손익 통산, 다음 해 5/1 납부).
function simulateEvents(dates, px, buys, sells, o) {
  const n = px.length, ig = o.ig || interestFactors(dates, o.cashRate), fee = o.fee || 0, tax = o.tax || 0, delay = Math.max(1, o.delay | 0), dB = Math.max(1, (o.delayBuy != null ? o.delayBuy : o.delay) | 0), dS = Math.max(1, (o.delaySell != null ? o.delaySell : o.delay) | 0); const sf = o.stateFirst !== false; const maxD = Math.max(dB, dS, ...buys.map(x => x.d | 0), ...sells.map(x => x.d | 0)); // 이평선(규칙)마다 d(지연)를 따로 줄 수 있음 // 매수·매도 지연을 따로 줄 수 있음(없으면 delay)
  const tx = makeTaxer(dates, tax);
  // 규칙에 f2/r2 가 있으면 같은 이평선의 두 번째 매수 신호(예: 이평2 하향 돌파 x% · 상향 돌파 100−x%): f 는 첫 번째 신호·r, f2 는 두 번째 신호·r2
  const bs2 = buys.map(r => r.f2 ? { ...r, r: r.r2 || 0, a: '↓', f: r.f2, f2: null } : null);
  let cash = 100, sh = 0, basis = 0, paid = 0, trades = 0, bsum = 0, ssum = 0, intr = 0, fees = 0; const orders = {}, eq = [], eqL = [], pd = [], w = [];
  const list = [], amt0 = cash * o.init;
  if (amt0 > 0) { cash -= amt0; sh = amt0 * (1 - fee) / px[0]; basis = amt0; bsum += amt0; fees += amt0 * fee; trades++; list.push({ i: 0, si: 0, side: 'B', rule: '시작', price: px[0], qty: sh, amt: amt0, tax: 0, cash, sh }); }
  for (let i = 0; i < n; i++) {
    if (i > 0) { const c0 = cash; cash *= ig[i]; intr += cash - c0; }
    const due = tx.step(i);
    if (due > 0) { let rem = due, c = Math.min(cash, rem); cash -= c; rem -= c; let tk = c; const V = sh * px[i]; if (rem > 0 && V > 0) { const f = Math.min(1, rem / (V * (1 - fee))), q = sh * f, amt = q * px[i] * (1 - fee), cost = basis * f; tx.rec(amt - cost); basis -= cost; sh -= q; ssum += amt; fees += fee < 1 ? amt / (1 - fee) * fee : 0; trades++; tk += amt; list.push({ i, si: i, side: 'S', rule: '세금 납부용 매도', price: px[i], qty: q, amt, gain: amt - cost, tax: 0, cash, sh }) } paid += tk;
      list.push({ i, si: i, side: 'T', rule: '세금 정산(전년도 순이익, 납부)', price: px[i], qty: 0, amt: tk, tax: tk, cash, sh }); }
    const add = (s, r, k, hit) => { const d = r.d != null ? Math.max(1, r.d | 0) : (s ? dS : dB);
      // 매수·매도 지연이 다르면 주문이 뒤늦게 체결돼 최신 신호와 반대 상태가 될 수 있어 정리한다(위 함수와 같은 규칙: 같은 이평선 반대 신호는 취소, 다른 이평선은 장기선 우세).
      let sup = false;
      // r.free(바닥 신호): 다른 규칙과 서로 취소·보류하지 않고 독립적으로 체결됨
      if (hit && sf && !r.free) for (let q = i; q <= i + maxD; q++) (orders[q] || []).forEach(od => {
        if (od.dead || od.free || od.s === s) return;
        if (od.k === k) od.dead = true;
        else if (r.r > 0 && od.n < r.n) od.dead = true;
        else if (r.r > 0 && od.n > r.n) sup = true;
      });
      if (r.r > 0 && hit && i + d < n && !sup) (orders[i + d] = orders[i + d] || []).push({ s, r: r.r, k, n: r.n, free: !!r.free, si: i, label: (s ? '매도' : '매수') + (k + 1) + ' ' + (r.lbl || ((r.n || '') + '일' + (r.a || (s ? '↓' : '↑')))) }); };
    const signals = () => {
      sells.forEach((r, k) => add(true, r, k, r.f[i]));
      buys.forEach((r, k) => { add(false, r, k, r.f[i]); if (bs2[k]) add(false, bs2[k], k, bs2[k].f[i]); });
    };
    if (sf) signals(); // 상태 우선: 오늘 신호로 대기 주문을 먼저 정리한 뒤 체결
    let soldToday = false; // 같은 날 이평 매도가 체결되면 같은 날 바닥 신호 매수는 건너뜀(그날은 매도 우선, 바닥 신호가 이어지면 다음 날 매수)
    (orders[i] || []).sort((a, b) => (a.s ? 0 : 1) - (b.s ? 0 : 1) || a.k - b.k).forEach(od => {
      if (od.dead) return; // 반대 신호로 취소된 주문
      if (!od.s && od.free && soldToday) return;
      if (od.s && !od.free) soldToday = true;
      if (od.s) {
        if (!(sh > 0)) return;
        const q = sh * od.r, amt = q * px[i] * (1 - fee), cost = basis * (q / sh), t = 0;
        tx.rec(amt - cost); basis -= cost; sh -= q; cash += amt; ssum += amt; fees += fee < 1 ? amt / (1 - fee) * fee : 0; trades++; if (o.log) o.log.push({ j: i, sold: amt, cost, t, p: px[i], q });
        list.push({ i, si: od.si, side: 'S', rule: od.label, price: px[i], qty: q, amt, gain: amt - cost, tax: t, cash, sh });
      } else {
        if (!(cash > 0)) return;
        const amt = cash * od.r; const q = amt * (1 - fee) / px[i]; cash -= amt; sh += q; basis += amt; bsum += amt; fees += amt * fee; trades++;
        list.push({ i, si: od.si, side: 'B', rule: od.label, price: px[i], qty: q, amt, tax: 0, cash, sh });
      }
    });
    if (!sf) signals();
    const v = cash + sh * px[i]; pd.push(paid); eq.push(v); eqL.push(v - tx.pending() - tx.liq(sh * px[i] - basis)); w.push(v ? sh * px[i] / v : 0);
  }
  return { eq, eqL, eqP: eqPay(eq, eqL), pd, taxY: tx.yearTax(), paid, trades, w, list, pnl: { x: ssum - bsum + sh * px[n - 1], y: [], int: intr, tax: paid, fee: fees, unreal: eq[n - 1] - eqL[n - 1] } };
}
module.exports = { simulateEvents };

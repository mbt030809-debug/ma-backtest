// 웹 화면 코드의 시세 캐시·시가 체결·세금 표시·알림 설정 검사 (브라우저 없이 node 만 사용)
// 실행: node backtest/tests/cache_checks_20261224.js   (엔진·HTML 원본을 그대로 읽어 가짜 DOM·시계·네트워크 위에서 실행)
const fs = require('fs'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process');
const DIR = path.join(__dirname, '..'), HTML = fs.readFileSync(path.join(DIR, 'index_20261030.html'), 'utf8'), ENG = fs.readFileSync(path.join(DIR, 'engine_20261030.js'), 'utf8');
const INLINE = /<script>\n([\s\S]*)<\/script>/.exec(HTML)[1];
let n = 0, bad = 0;
const ok = (c, m, x) => { n++; console.log((c ? '  ✓ ' : '  ✗ ') + m + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); if (!c) bad++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 2000; i++) { if (f()) return; await sleep(5); } throw Error('시간 초과: ' + what); };
const near = (a, b, e = 1e-12) => Math.abs(a - b) <= e * Math.max(1, Math.abs(b));

// ---- 가짜 시세 제공자: 평일(휴장일 제외)마다 종가·시가. avail 까지의 봉만 준다 ----
function market() {
  const M = { avail: '2026-12-22', holidays: new Set(), calls: [], fail: false, empty: false, noOpen: new Set(), gapOpen: {}, first: {}, scale: {} };
  M.rows = (sym, s, e) => {
    const out = [], seed = [...sym].reduce((a, c) => a + c.charCodeAt(0), 0), d = new Date('2009-01-01T00:00:00Z'), last = e < M.avail ? e : M.avail;
    for (let i = 0; ; d.setUTCDate(d.getUTCDate() + 1)) {
      const t = d.toISOString().slice(0, 10); if (t > last) break;
      if (d.getUTCDay() % 6 === 0 || M.holidays.has(t)) continue; i++;
      if (t < s || t < (M.first[sym] || '')) continue;
      if (sym.startsWith('TR:')) { out.push([t, .022 + .012 * Math.sin(i / 60), null]); continue; }
      const v = sym === '^VIX' ? 20 + 6 * Math.sin(i / 17) : 100 * Math.exp(.0002 * i + .25 * Math.sin(i / (23 + seed % 19)) + .04 * Math.sin(i * 1.7 + seed)) * (M.scale[sym] || 1);
      const o = v * (1 + .012 * Math.sin(i * 2.3 + seed));
      out.push(M.noOpen.has(sym) ? [t, v] : [t, v, (M.gapOpen[sym] || (() => false))(t) ? null : o]);
    }
    return out;
  };
  return M;
}
// ---- 가짜 브라우저 한 개(= 앱 한 번 실행). ls/idb 를 넘기면 저장소가 이어진다 ----
function open({ M, now, ls = new Map(), idb = new Map(), settings, android = false }) {
  const clock = { t: Date.parse(now) }, els = {}, sent = [];
  if (settings) ls.set('mabt_settings_v1', JSON.stringify({ sig: 'QQQ', trd: 'TECL', cmp: '', s: '2014-01-02', init: '100', cash: '4', delay: '1', tax: '22', fee: '0.1', b3v: 1, ...settings, rules: JSON.stringify(settings.rules || []) }));
  const g2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : (...a) => { if (k === 'fillText') texts.push(String(a[0])); if (k === 'lineTo' || k === 'moveTo') pts.push(a); if (k === 'createLinearGradient') return { addColorStop() {} }; }, set: (t, k, v) => (t[k] = v, true) }), texts = [], pts = [];
  const mk = id => {
    const m = new RegExp(`<(input|select)([^>]*\\bid="${id}"[^>]*)>(?:\\s*<option value="([^"]*)")?`).exec(HTML), at = m ? m[2] : '';
    return { id, value: m ? (m[1] === 'select' ? m[3] : (/\bvalue="([^"]*)"/.exec(at) || [, ''])[1]) : '', checked: /\bchecked\b/.test(at), style: {}, dataset: {}, innerHTML: '', textContent: '', rows: [], children: [], clientWidth: 400, clientHeight: 300, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getContext: () => g2d, scrollIntoView() {}, closest: () => null, appendChild() {}, remove() {}, setAttribute(k, v) { this['@' + k] = v; }, getBoundingClientRect: () => ({ left: 0, top: 0 }), click() { this.onclick && this.onclick(); } };
  };
  class FDate extends Date { constructor(...a) { a.length ? super(...a) : super(clock.t); } static now() { return clock.t; } }
  const lsApi = { getItem: k => ls.has(k) ? ls.get(k) : null, setItem: (k, v) => { ls.set(k, String(v)); }, removeItem: k => { ls.delete(k); }, key: i => [...ls.keys()][i] ?? null, get length() { return ls.size; } };
  const req = v => { const r = { result: v }; setImmediate(() => r.onsuccess && r.onsuccess()); return r; };
  const store = { get: k => req(idb.get(k)), put: (v, k) => { idb.set(k, v); return req(); }, delete: k => { idb.delete(k); return req(); }, clear: () => { idb.clear(); return req(); } };
  const blobs = [];
  class FWorker { // 스윕·정리 워커를 같은 엔진 글자로 새 문맥에서 실행
    constructor(url) { const self = { postMessage: d => setImmediate(() => !this.dead && this.onmessage && this.onmessage({ data: d })) }; this.self = self; this.cx = vm.createContext({ self, performance, console }); vm.runInContext(blobs[+url.slice(5)], this.cx); }
    postMessage(d) { setImmediate(() => { try { this.self.onmessage({ data: d }); } catch (e) { this.onerror && this.onerror(e); } }); }
    terminate() { this.dead = true; }
  }
  const G = {
    document: { getElementById: id => els[id] || (els[id] = mk(id)), querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, createElement: () => mk('_'), body: mk('_body') },
    localStorage: lsApi, indexedDB: { open: () => req({ transaction: () => ({ objectStore: () => store }), createObjectStore() {} }) },
    fetch: async u => {
      u = String(u); const m = /symbol=([^&]+)&start=([^&]+)&end=([^&]+)/.exec(u);
      if (!m) return { text: async () => ENG, json: async () => ({ tickers: [] }), headers: { get: () => null } };
      const sym = decodeURIComponent(m[1]); M.calls.push({ sym, s: m[2], e: m[3] }); if (M.slow && M.slow[sym]) await sleep(M.slow[sym]); if (M.fail) throw Error(M.failMsg || '네트워크 끊김');
      return { json: async () => JSON.parse(JSON.stringify(M.empty ? [] : M.rows(sym, m[2], m[3]))), headers: { get: () => 'adj' } };
    },
    Date: FDate, performance, console, setTimeout: (f, ms) => setTimeout(f, Math.min(ms || 0, 5)), clearTimeout, setInterval: () => 0, clearInterval() {}, navigator: { hardwareConcurrency: 3 }, devicePixelRatio: 1, getComputedStyle: () => ({ color: '#000', getPropertyValue: () => '#ccc' }),
    addEventListener() {}, history: { list: [], pushState(s) { this.list.push(s); }, replaceState(s) { this.list = [s]; } }, matchMedia: () => ({ matches: false, addEventListener() {} }), confirm: () => true, Blob: class { constructor(p) { this.t = p.join(''); } }, URL: { createObjectURL: b => 'blob:' + (blobs.push(b.t) - 1), revokeObjectURL() {} }, Worker: FWorker, requestAnimationFrame: f => setTimeout(f, 0),
  };
  if (android) G.AndroidApp = { setAlert: j => { sent.push(j); return '저장'; }, testAlert() {}, appVersion: () => '1', ...(typeof android === 'object' ? android : {}) };
  G.window = G.self = G.globalThis = G; vm.createContext(G);
  vm.runInContext(ENG, G); vm.runInContext(INLINE, G); vm.runInContext('drawHeat=(rows,meta)=>{window._swrows=rows;window._swmeta=meta}', G); // 히트맵은 그림만 그리므로 생략
  const P = { M, clock, els, ls, idb, sent, texts, pts, ev: s => vm.runInContext(s, G), el: id => G.document.getElementById(id), set: t => { clock.t = Date.parse(t); }, add: ms => { clock.t += ms; },
    calls: sym => M.calls.filter(c => c.sym === sym).length, px: s => JSON.parse(ls.get('mabt_px_v4|' + s) || 'null') };
  P.ready = async () => { await until(() => G._last || P.el('err').textContent, '첫 자동 실행'); await sleep(60); };
  return P;
}
const MIN = 6e4, HR = 36e5, R1 = [{ on: true, n: 40, up: '100', dn: '0' }, { on: true, n: 120, up: '100', dn: '' }];
const fresh = (o = {}) => open({ M: market(), now: '2026-12-23T22:00:00Z', settings: { rules: R1 }, ...o }); // 수 17:00 ET

const PART = process.env.PART || ''; // PART=1: 1~8 절만, PART=2: 9 절부터만 (나눠서 동시에 돌릴 때). 비우면 전부
(async () => {
  if (PART !== '2') {
  console.log('1) 마감 거래일 계산');
  {
    const p = fresh(); await p.ready();
    const at = t => { p.set(t); return p.ev('lastClosed()'); };
    ok(at('2026-12-23T22:00:00Z') === '2026-12-23', '수 17:00 ET → 당일');
    ok(at('2026-12-23T21:14:00Z') === '2026-12-22' && at('2026-12-23T21:15:00Z') === '2026-12-23', '16:15 ET 경계');
    ok(at('2026-12-19T22:00:00Z') === '2026-12-18' && at('2026-12-20T15:00:00Z') === '2026-12-18' && at('2026-12-21T15:00:00Z') === '2026-12-18', '토·일·월요일 장중 → 금요일');
    ok(at('2026-07-15T20:15:00Z') === '2026-07-15', '서머타임 16:15 ET');
  }

  console.log('2) localStorage 캐시: 실제 마지막 봉 저장·재요청 간격');
  {
    const ls = new Map([['mabt_px_v3|QQQ', JSON.stringify({ t: Date.parse('2026-12-23T21:30:00Z'), rf: '2000-01-01', rt: '2026-12-23', rows: [['2020-01-02', 1, 1]] })]]);
    const p = fresh({ ls }); await p.ready();
    ok(!ls.has('mabt_px_v3|QQQ') && p.calls('QQQ') === 1, 'v3 캐시를 지우고 다시 받음', p.calls('QQQ'));
    let c = p.px('QQQ'); ok(c.rt === '2026-12-22' && c.cu === '2026-12-23' && c.ct === p.clock.t, 'rt=실제 마지막 봉, cu=요청 상한', { rt: c.rt, cu: c.cu });
    ok(!ls.has('mabt_auto_day'), '당일 봉이 없으면 자동 실행 완료로 기록하지 않음');
    p.add(19 * MIN); await p.ev("load('QQQ','2014-01-02','2026-12-23')"); ok(p.calls('QQQ') === 1, '당일: 20분 안에는 다시 요청하지 않음');
    p.add(2 * MIN); p.M.avail = '2026-12-23'; const r = await p.ev("load('QQQ','2014-01-02','2026-12-23')");
    ok(p.calls('QQQ') === 2 && r.at(-1)[0] === '2026-12-23' && p.px('QQQ').rt === '2026-12-23', '20분 뒤 다시 받아 당일 종가가 들어옴');
    p.add(5 * HR); await p.ev("load('QQQ','2014-01-02','2026-12-23')"); ok(p.calls('QQQ') === 2, '당일 봉이 있으면 다시 받지 않음');
    const q = open({ M: p.M, ls, now: '2026-12-23T23:00:00Z' }); await q.ready(); ok(ls.get('mabt_auto_day') === '2026-12-23', '당일 봉이 있으면 자동 실행 완료 기록', ls.get('mabt_auto_day'));
  }
  {
    const p = fresh({ now: '2026-12-28T15:00:00Z' }); p.M.holidays.add('2026-12-25'); p.M.avail = '2026-12-24'; await p.ready(); // 월요일 장중, 금요일 휴장
    ok(p.calls('QQQ') === 1 && p.px('QQQ').rt === '2026-12-24' && p.px('QQQ').cu === '2026-12-25', '휴장일: rt=전 거래일');
    p.add(5.9 * HR); p.set(new Date(Math.min(p.clock.t, Date.parse('2026-12-28T20:50:00Z'))).toISOString()); await p.ev("load('QQQ','2014-01-02','2026-12-28')"); ok(p.calls('QQQ') === 1, '휴장일: 6시간 안에는 다시 요청하지 않음');
    p.set('2026-12-28T21:05:00Z'); await p.ev("load('QQQ','2014-01-02','2026-12-28')"); ok(p.calls('QQQ') === 2, '휴장일: 6시간이 지나면 한 번 더 확인', p.calls('QQQ'));
  }
  {
    const p = fresh(); await p.ready(); const before = p.ls.get('mabt_px_v4|QQQ'); p.add(30 * MIN);
    p.M.fail = true; let r = await p.ev("load('QQQ','2014-01-02','2026-12-23')"); ok(r.at(-1)[0] === '2026-12-22' && p.ls.get('mabt_px_v4|QQQ') === before, '네트워크 오류: 저장된 시세를 쓰고 덮어쓰지 않음');
    ok(/저장된 시세 사용/.test(p.ev("kindTxt('QQQ')")), '저장된 시세를 썼다는 안내가 있음');
    p.M.fail = false; p.M.empty = true; r = await p.ev("load('QQQ','2014-01-02','2026-12-23')"); ok(r.length > 0 && p.ls.get('mabt_px_v4|QQQ') === before, '빈 응답: 저장된 시세를 덮어쓰지 않음');
    r = await p.ev("load('NEW','2014-01-02','2026-12-23')"); ok(r.length === 0 && !p.px('NEW'), '빈 응답은 저장하지 않음');
  }

  console.log('3) IndexedDB 캐시: v3 재사용·v4 시가·마감 전후');
  {
    const p = fresh({ now: '2026-12-23T18:00:00Z' }); await p.ready(); const F = (s, o) => p.ev(`fetchCompact('${s}','2014-01-02','2026-12-23',${!!o})`); // 13:00 ET
    let c = await F('TLT'); await sleep(20); let i = p.idb.get('TLT');
    ok(i.v === 4 && i.rt === '2026-12-22' && i.cu === '2026-12-22' && i.o.length === i.d.length && c.o.length === c.d.length, '새 항목은 v4, 시가 포함, rt=실제 마지막 봉');
    p.set('2026-12-23T22:00:00Z'); p.M.avail = '2026-12-23'; c = await F('TLT'); ok(p.calls('TLT') === 2 && c.d.at(-1) === 20261223, '마감 3시간 전에 받았어도 마감 뒤 새 종가를 받음');
    ok(p.M.calls.at(-1).s > '2026-12-01', '새 구간만 요청함', p.M.calls.at(-1));
    const raw = p.M.rows('TLT', '2014-01-02', '2026-12-23'); ok(c.d.length === raw.length && raw.every((r, k) => near(c.p[k], r[1]) && near(c.o[k], r[2])), '이어 붙인 종가·시가가 원본과 같음');
    await F('TLT'); ok(p.calls('TLT') === 2, '봉이 다 있으면 다시 받지 않음');
    p.M.avail = '2026-12-22'; await F('GLD'); await sleep(20); await F('GLD'); ok(p.calls('GLD') === 1 && p.idb.get('GLD').rt === '2026-12-22' && p.idb.get('GLD').cu === '2026-12-23', '당일 봉 지연: rt=전일, 20분 안에는 재요청 없음');
    p.add(21 * MIN); p.M.avail = '2026-12-23'; c = await F('GLD'); ok(p.calls('GLD') === 2 && c.d.at(-1) === 20261223, '20분 뒤 당일 종가를 받음');
    // v3 항목: rt 가 요청일로 잘못 저장됨
    const mkV3 = sym => { const x = p.M.rows(sym, '2010-01-01', '2026-12-21'); return { v: 3, t: p.clock.t - HR, rf: '2000-01-01', rt: '2026-12-23', pt: 'adj', d: Uint32Array.from(x, r => +r[0].replace(/-/g, '')), p: Float64Array.from(x, r => r[1]) }; };
    p.idb.set('IEF', mkV3('IEF')); c = await F('IEF'); await sleep(20); i = p.idb.get('IEF');
    ok(c.d.at(-1) === 20261223 && i.v === 4 && i.rt === '2026-12-23' && p.M.calls.at(-1).s > '2026-12-01', 'v3 의 틀린 rt 를 바로잡고 새 구간만 받음', { rt: i.rt, call: p.M.calls.at(-1) });
    ok(i.o === null, 'v3 에서 온 항목은 시가 없음으로 남음');
    c = await F('IEF', true); await sleep(20); ok(p.M.calls.at(-1).s === '2000-01-01' && c.o.some(v => v > 0) && p.idb.get('IEF').o, '시가가 필요하면 전체를 다시 받음');
  }
  {
    const p = fresh(); await p.ready();
    const r = p.ev(`(()=>{const a=compactRows([['2020-01-02',10,9],['2020-01-03',11,null]]),b=compactRows([['2020-01-03',22,21],['2020-01-06',24,23]]);const m=mergeCompact(a,b),rows=rowsFromCompact(m,'2020-01-01','2020-02-01');return{o:[...m.o],p:[...m.p],rows,n1:mergeCompact({d:a.d,p:a.p,o:null},b),two:rowsFromCompact({d:a.d,p:a.p},'2020-01-01','2020-02-01'),sl:[...sliceCompact(m,'2020-01-03','2020-01-06').o]}})()`);
    ok(r.o.join() === '18,21,23' && r.p.join() === '20,22,24' && r.sl.join() === '21,23', '병합: 시가도 종가와 같은 비율로 보정', r);
    ok(r.n1 === null && r.two[0].length === 2 && r.rows[0].length === 3, '한쪽에만 시가가 있으면 병합하지 않음, 시가 없는 자료는 2열');
  }

  console.log('4) 방어 ETF 시가 체결: run = sweep = prepScan');
  const OPEN = [{ on: true, n: 40, up: '100', dn: '0', fu: 'o', fd: 'o' }, { on: true, n: 120, up: '70', dn: '20', fu: 'c', fd: 'o' }];
  const three = async (p, alt) => {
    p.el('alt').value = alt; await p.ev('run()'); if (p.el('err').textContent) throw Error(p.el('err').textContent);
    const a = p.ev('_last[0][0].st'); await p.ev('sweep()'); await until(() => /^완료/.test(p.el('swinfo').textContent) || /오류|없/.test(p.el('swerr').textContent), '스윕 ' + p.el('swerr').textContent); const b = p.ev('_swrows[0]');
    p.el('altlist').value = alt; p.el('alt').value = ''; await p.ev('altScan()'); p.el('alt').value = alt; const c = p.ev(`(_altData.rows.find(r=>r.sym===${JSON.stringify(alt)})||{}).st`);
    return { a, b, c, same: ['tot', 'mdd', 'sh', 'ca'].every(k => near(a[k], b[k]) && c && near(a[k], c[k])) };
  };
  {
    const p = fresh({ settings: { rules: OPEN } }); p.M.avail = '2026-12-23'; p.M.first.LATE = '2017-03-01'; const gap = p.M.gapOpen.GAPY = t => t.slice(8) < '16'; await p.ready();
    let r = await three(p, 'GLD'); ok(r.same, '방어 ETF 시가 체결', r);
    p.el('alt').value = 'GLD'; await p.ev('run()');
    const px = s => new Map(p.M.rows(s, '2009-01-01', '2026-12-23').map(x => [x[0], x])), G = px('GLD'), T = px('TECL');
    const tr = () => p.ev("_last[2].trades.filter(t=>t.fill).map(t=>({d:_last[1][t.i],a:t.asset,f:t.fill,p:t.price}))");
    let t = tr(), y = t.filter(x => x.a === 'Y' && x.f === 'o');
    ok(y.length > 5 && t.every(x => near(x.p, (x.a === 'Y' ? G : T).get(x.d)[x.f === 'o' ? 2 : 1])), '시가 체결은 두 종목 모두 그날 시가, 종가 체결은 종가', y.length);
    ok(new RegExp(`${/오[전후] (10|11):30/.source}</td><td class="(pos|neg)">[^<]+</td><td>GLD`).test(p.el('trd2').innerHTML), '거래표: 방어 ETF 시가 체결은 미국 시가 시각(한국 22:30/23:30)');
    r = await three(p, 'GAPY'); ok(r.same, '방어 ETF 시가가 군데군데 빈 경우', r);
    p.el('alt').value = 'GAPY'; await p.ev('run()'); t = tr(); const Y = px('GAPY'), days = {}; t.forEach(x => (days[x.d] = days[x.d] || new Set()).add(x.f));
    ok(t.some(x => gap(x.d) && x.f === 'c') && Object.values(days).every(s => s.size === 1) && t.every(x => near(x.p, (x.a === 'Y' ? Y : T).get(x.d)[x.f === 'o' ? 2 : 1])), '시가가 빈 날은 그 주문의 두 종목이 모두 종가로 체결');
    r = await three(p, 'LATE'); ok(r.same, '상장이 늦은 방어 ETF', r);
    p.M.noOpen.add('NOPEN'); p.el('alt').value = 'NOPEN'; await p.ev('run()'); ok(/NOPEN 시가 데이터가 없습니다/.test(p.el('err').textContent), '시가 열이 아예 없으면 안내', p.el('err').textContent);
    p.M.gapOpen.ALLN = () => true; r = await three(p, 'ALLN'); ok(r.same, '시가가 모두 null 인 방어 ETF: 세 경로가 같음', r);
    p.el('alt').value = 'ALLN'; await p.ev('run()'); t = tr(); ok(!p.el('err').textContent && t.some(x => x.a === 'Y') && t.filter(x => x.a === 'Y').every(y => t.filter(x => x.d === y.d).every(x => x.f === 'c')), '시가가 모두 null: 오류 없이 방어 ETF 가 낀 주문은 전부 종가 체결');
    ok(/<b>ALLN[^<]*<\/b>[^<]*시가 없음: 종가로 체결/.test(p.el('chk').innerHTML) && /ALLN: 시가 없음: 종가로 체결/.test(p.el('chkbadge').innerHTML) && p.el('chkbadge').style.display === '', '시가가 모두 null 이면 데이터 점검과 결과 화면에 안내', p.el('chkbadge').innerHTML);
    p.el('alt').value = 'GLD,TLT'; await p.ev('run()'); const a = p.ev('_last[0][0].st.tot'); await p.ev('sweep()'); await until(() => /^완료/.test(p.el('swinfo').textContent), '바구니 스윕'); ok(!p.el('err').textContent && near(a, p.ev('_swrows[0].tot')), '방어 ETF 2개 바구니: run = sweep');
  }
  {
    const p = fresh(); await p.ready(); p.ev("var _c=compactRows([['2026-12-21',1,1],['2026-12-22',2,2]]);liteCover.set('LC',{rf:'2014-01-02',rt:'2026-12-22',cu:'2026-12-23',ct:Date.now(),d:_c.d,p:_c.p,o:null})");
    await p.ev("load('LC','2014-01-02','2026-12-23')"); ok(p.calls('LC') === 0, '메모리 캐시도 20분 간격 적용');
    await p.ev("load('LC','2014-01-02','2026-12-23',true)"); ok(p.calls('LC') === 1, '시가가 필요하면 시가 없는 메모리 캐시를 쓰지 않음');
    p.el('altlist').value = 'SHY'; await p.ev('altScan()'); const l = p.ev("liteCover.get('SHY')"); ok(l.rt === '2026-12-22' && l.cu === '2026-12-23' && l.o, '스캔의 메모리 캐시: rt=실제 마지막 봉', { rt: l.rt, cu: l.cu });
  }

  console.log('4-2) 지표 교체(이평선·ROC·HV): run = sweep = prepScan');
  {
    const cases = { '이평선 투표': [{ s: '2009-01-02', bkon: true, bky: 'atr', bkn: '30', bkt: '3', rules: [{ on: true, ty: 'vote', n: 7, up: '100', dn: '0', du: '2', dd: '1', fu: 'o', fd: 'o' }] }], 'ROC': [{ rules: [{ on: true, ty: 'roc', n: 100, up: '100', dn: '0' }] }], 'HV 기준 돌파': [{ rules: [{ on: true, ty: 'hv', th: '69', n: 20, up: '0', dn: '100' }] }],
      '이평선 + ROC(시가·지연)': [{ rules: [{ on: true, n: 40, up: '100', dn: '0', fu: 'o', dd: '2' }, { on: true, ty: 'roc', n: 120, up: '70', dn: '' }] }] };
    for (const [nm, c] of Object.entries(cases)) {
      const p = fresh({ settings: c[0] }); await p.ready(); const r = await three(p, 'GLD'); ok(r.same, nm + ': 세 경로가 같음', r); p.el('alt').value = ''; await p.ev('run()');
      const T = p.ev('_last[2].trades.map(t=>t.rule)'); ok(T.length > 3 && !p.el('err').textContent, nm + ': 체결 있음', T.length); }
    { // 과거 승률표: 시작일을 바꿔도 값이 같고 시세를 다시 받지 않는다
      const p = fresh({ settings: { s: '2014-01-02', rules: [{ on: true, n: 20, up: '100', dn: '0' }, { on: true, n: 90, up: '100', dn: '100' }] } }); await p.ready(); await p.ev('run()'); const get = () => p.ev('JSON.stringify(_last[2].mid)'), A = get(), n = p.M.calls.length;
      p.ev('SADJ=null'); p.el('s').value = '2018-01-02'; await p.ev('run()'); const m = JSON.parse(A); ok(get() === A && m.tab.all[0].n > 1000 && m.drop >= 0 && p.M.calls.length === n, '시작일을 바꿔도 승률표가 같고 시세를 다시 받지 않음', { m, c: p.M.calls.length - n });
      const h = p.el('wrT').innerHTML, t = p.el('state').innerHTML; ok(p.el('wrCard').style.display === '' && (h.match(/<tr/g) || []).length === 7 && (h.match(/지금/g) || []).length === 1 && p.el('weCard').style.display === '' && (E2 => (E2.match(/<tr/g) || []).length === 7 && (E2.match(/지금/g) || []).length === 1 && !/최악|NaN|undefined/.test(E2) && E2.includes(`전체<small>${m.tab.once.all.n}번<`))(p.el('weT').innerHTML) && [m.tab.all, ...m.tab.rows].every(r => r.every(c => c.n === r[0].n)) && (h.match(/class="now"/g) || []).length === 1 && h.includes('전체') && ['3달', '6달', '1년', '2년', '3년'].every(x => h.includes(`<th>${x}</th>`)) && (h.match(/class="rb r[0-6]c"/g) || []).length > 5 && (p.el('wrLg').innerHTML.match(/class="rb r[0-6]c"/g) || []).length === 7 && p.el('wrNote').textContent.includes('같은 날들') && !/NaN|undefined|Infinity/.test(h + t + p.el('wrNote').textContent) && p.el('wrNote').textContent.includes('앞으로의 확률이 아닙니다') && t.includes('비슷하게 내렸을 때') && !/하락 점수/.test(t), '승률표 두 개(모든 날, 같은 시기 한 번): 5구간 + 전체, 지금 구간 하나만 강조, 한 줄의 날 수가 같음', { h, t });
      const mk = (o = {}) => ({ drop: .12, sig: 'QQQ', trd: 'TQQQ', from: '1988-10-01', to: '2023-12-20', syn: null, tab: { once: { rows: [0, 1, 2, 3, 4].map(c => ({ n: 14 - c, p: [.35, .45, .55, .65, c === 4 ? 1 : .75] })).map((o, c) => c === 4 ? { ...o, n: 9 } : o), all: { n: 30, p: [.6, .6, .6, .6, .6] } }, rows: [0, 1, 2, 3, 4].map(c => [0, 1, 2, 3, 4].map(j => ({ n: 200, w: 100 + c * 10 + (j - 2) * 8, k: c === 4 ? 9 : 10 + Math.abs(j - 2), worst: -.5 + (j - 2) * .1 }))), all: [0, 1, 2, 3, 4].map(j => ({ n: 1000, w: 730 + (j - 2) * 30, k: 30 - j, worst: -.8 + (j - 2) * .05 })) }, ...o }), T = (m, off = '') => p.ev(`midTxt(${JSON.stringify(m)},${JSON.stringify(off)})`);
      const tx = ['', 'rest', 'out', 'stop'].map(o => T(mk({ syn: { from: '1988', to: '2010' } }), o)); ok(/규칙대로 1년 뒤 승률 <b class="rb r3c">60%<\/b> \(규칙 보유 중이던 날 전체 73%\)<small>QQQ 3년 고점보다 12\.0% 낮음 · 서로 떨어진 사례 10번 · 2010년까지는 추정 시세 · 예측이 아닌 과거 기록</.test(tx[0]) && !/추정/.test(T(mk())), '승률 문구: 1년 승률, 보유 중이던 날 전체의 1년 승률, 떨어진 사례 수, 섞였을 때만 추정 시세', tx[0]);
      ok(tx.slice(1).every((x, i) => /<b>해당 없음<\/b>/.test(x) && !/\d%<\/b>|전체|사례|승률 <b class/.test(x) && x.includes(['규칙이 쉬는 때라', '규칙이 곧 팔 예정이라', '비상 정지 중이라'][i]) && /12\.0% 낮음/.test(x)), '쉬는 때·매도 예정·비상 정지 중에는 비율을 숨기고 이유를 적음', tx);
      const few = T(mk({ drop: .4 })), no = T(mk({ drop: undefined })), top = T(mk({ drop: 0 })), sh = T(mk({ short: true })); ok(/사례 부족/.test(few) && !/승률 <b[^>]*>\d/.test(few) && /서로 떨어진 사례 9번뿐/.test(few) && /자료 부족/.test(no) && /3년 고점과 같음/.test(top) && /이 기간만 센 값/.test(sh) && !/이 기간만/.test(top), '사례가 10번보다 적거나 자료가 없으면 비율을 적지 않음', [few, no, top, sh]);
      p.ev(`drawWin(${JSON.stringify(mk({ drop: .4, syn: { from: '1988', to: '2010' }, short: true }))})`); const f = p.el('wrT').innerHTML, nt = p.el('wrNote').textContent; ok((f.match(/\d%\*/g) || []).length === 5 && /지금 · 200일<\/small><\/td><td><span class="rb r3c">62%\*.*?70%\*.*?78%\*<\/span><\/td><td>-50%</.test(f) && f.includes('1년 뒤<br>최악') && /도중에는 더 내렸을 수 있습니다/.test(nt) && /가격대별 차이는 우연일 수 있습니다/.test(nt) && /1988~2023년에 산 날, 2010년까지는 추정 시세/.test(nt) && (q => /11번</.test(q) && /지금 · 9번</.test(q) && (q.match(/\*/g) || []).length === 5 && /r6c">100%\*/.test(q) && /r4c">75%</.test(q))(p.el('weT').innerHTML) && /이 기간만 센 값/.test(nt), '사례가 적은 값에 * 표시, 추정 시세와 대체 계산 안내', { f, nt }); { const z = mk({ drop: .15 }), e = () => p.el('weT').innerHTML; z.tab.rows[2][3].k = 9; z.tab.all[4].k = 9; p.ev(`drawWin(${JSON.stringify(z)},'')`); const g = e(), wn = p.el('weNote').textContent, rw = g.split('<tr').slice(2).map(x => (x.match(/\d%\*?/g) || []).slice(-5).map(v => +v.endsWith('*')).join('')); ok(rw.join() === '00000,00000,00010,00000,11111,00001' && /시기 수나 ①의 떨어진 사례가 10번보다/.test(wn), '표 ②의 * = 시기 수나 표 ①의 같은 칸 사례가 10번보다 적음', rw);
        ok(/이웃한 시기끼리는 결과 기간이 겹칠 수 있고, 기간이 길수록 더 겹칩니다/.test(wn) && !/2년·3년은/.test(wn), '표 ② 겹침 안내', wn); const h1 = p.el('wrT').innerHTML;
        for (const [o, t] of [['rest', '쉬는 때'], ['out', '곧 팔 예정'], ['stop', '비상 정지 중']]) { p.ev(`drawWin(${JSON.stringify(z)},'${o}')`); const plain = x => x.replace('class="now"', 'class=""').replace('지금 · ', ''); ok(!/지금|class="now"/.test(p.el('wrT').innerHTML + e()) && p.el('wrT').innerHTML === plain(h1) && e() === plain(g) && p.el('wrNote').textContent.includes(t) && p.el('wrCard').style.display === '', `${t}: 표의 숫자는 그대로 두고 지금 구간만 강조하지 않음`); } }
      p.ev(`drawWin(${JSON.stringify(mk({ drop: undefined }))})`); ok(p.el('wrCard').style.display === 'none' && p.el('weCard').style.display === 'none', '하락폭이 없으면 표를 숨김');
      p.ev("midOff=()=>'rest'"); await p.ev('run()'); ok(!/지금/.test(p.el('wrT').innerHTML + p.el('weT').innerHTML) && p.el('state').innerHTML.includes('해당 없음') && p.el('wrCard').style.display === '', '실행 결과의 문구와 표가 같은 판정을 씀');
      ok([0, .394, .395, .494, .5, .6, .7, .8, .894, .895, 1].map(y => p.ev(`rbOf(${y})`).slice(3)).join() === 'r0c,r0c,r1c,r1c,r2c,r3c,r4c,r5c,r5c,r6c,r6c', '승률 색: 적힌 숫자 기준 40% 미만 빨강 ~ 90% 이상 보라'); }
    { // 날짜 맞춤·매매 종목 대조·추정 연도·대체 계산. 매매 종목은 매달 15일 봉이 없고 2012-03 에 상장해, 두 종목의 거래일이 다르다
      const E = require('../engine_20261030.js'), mk = (o = {}) => { const M = market(), R = M.rows; M.first.TECL = '2012-03-01'; M.rows = (s, a, b) => { if (o.fail && s === 'XLK') throw Error('네트워크 끊김'); return R(s, a, b).filter(x => !(s === 'TECL' && x[0].endsWith('-15'))); }; return M; };
      const S = { rules: [{ on: true, n: 20, up: '100', dn: '0' }, { on: true, n: 90, up: '100', dn: '100' }] }, go = async (o, s) => { const p = fresh({ M: mk(o), settings: { ...S, s } }); await p.ready(); await p.ev('run()'); return { p, m: JSON.parse(p.ev('JSON.stringify(_last[2].mid)')), px: s => p.ev(`load('${s}','1985-01-02','2026-12-23')`), t: p.el('state').innerHTML, nt: p.el('wrNote').textContent }; };
      const a = await go({}, '2014-01-02'), q = await a.px('QQQ'), dr = E.dropSeries(q.map(x => x[1])), by = new Map(q.map((x, i) => [x[0], dr[i]])), tl = JSON.parse(await a.p.ev("loadL('TECL','1985-01-02','2026-12-23',false,{}).then(r=>JSON.stringify(r))")), tm = new Map(tl.map(x => [x[0], x[1]])), qm = new Map(q.map(x => [x[0], x[1]])), all = q.map(x => x[0]).filter((d, i) => i >= 89 && tm.has(d)), sp = q.map(x => x[1]), ix = all.map(d => q.findIndex(x => x[0] === d)), c1 = E.crossFlags(sp, 20), c2 = E.crossFlags(sp, 90), pk = f => ix.map(i => f[i]);
      const re = (mp, tax = 0) => { const s = E.simulateTargets(all, all.map(d => mp.get(d)), null, [{ f: pk(c1.up), t: 1, fill: 'c' }, { f: pk(c1.dn), t: 0, fill: 'c' }, { f: pk(c2.up), t: 1, fill: 'c' }, { f: pk(c2.dn), t: 1, fill: 'c' }], { delay: +a.p.el('delay').value, init: +a.p.el('init').value / 100, cashRate: +a.p.el('cash').value / 100, tax, fee: +a.p.el('fee').value / 100 }); return JSON.stringify(E.winTable(s.eq, s.w, all.map(d => by.get(d)), +a.p.el('fee').value / 100)); };
      ok(!all.some(d => d > '2012-04' && d.endsWith('-15')) && all.some(d => d < '2012') && near(a.m.drop, by.get(all.at(-1))) && JSON.stringify(a.m.tab) === re(tm) && re(tm) !== re(qm), '승률표 = 신호 종목의 하락폭 + 규칙대로 매매 종목을 사고판 결과로 따로 계산한 값', a.m.tab.all);
      { // 시가 체결과 비상 정지를 켠 승률표도 따로 계산한 값과 같다. 둘 중 하나라도 빼면 값이 달라진다
        const M = mk(), z = fresh({ M, settings: { s: '2014-01-02', bkon: true, bky: 'atr', bkn: '30', bkt: '3', rules: [{ on: true, n: 20, up: '100', dn: '0', fu: 'o', fd: 'o' }, { on: true, n: 90, up: '100', dn: '100', fu: 'o', fd: 'o' }] } }); await z.ready(); await z.ev('run()'); const got = JSON.stringify(JSON.parse(z.ev('JSON.stringify(_last[2].mid)')).tab);
        const om = new Map(tl.filter(x => x[2] > 0).map(x => [x[0], x[2]])), tr = new Map((await z.ev("load('TR:QQQ','1985-01-02','2026-12-23')")).map(x => [x[0], x[1]])), rg = q.map(x => tr.get(x[0])), hot = rg.map((_, i) => i >= 30 && rg.slice(i - 29, i + 1).reduce((x, y) => x + y) / 30 > .03), cfg = { delay: +z.el('delay').value, init: +z.el('init').value / 100, cashRate: +z.el('cash').value / 100, tax: 0, fee: +z.el('fee').value / 100 };
        const mine = (open, brake) => { const ev = [[c1.up, 1], [c1.dn, 0], [c2.up, 1], [c2.dn, 1]].map(([f, t]) => ({ f: pk(f), t, fill: 'o' })), w = E.simulateTargets(all, all.map(d => tm.get(d)), null, brake ? E.brakeEvents(ev, pk(hot), cfg.init) : ev, { ...cfg, ox: open ? all.map(d => om.has(d) ? om.get(d) : NaN) : null }); return JSON.stringify(E.winTable(w.eq, w.w, all.map(d => by.get(d)), cfg.fee)); };
        ok(got === mine(true, true) && got !== mine(false, true) && got !== mine(true, false), '승률표에 시가 체결과 비상 정지가 들어감', [got === mine(true, true), got === mine(false, true), got === mine(true, false)]); }
      const y0 = all[a.m.tab.first]; ok(y0 >= all[all.findIndex(d => by.get(d) >= 0) + 1] && a.m.to === all[a.m.tab.last], '첫 매수일은 하락폭이 나온 뒤'); ok(a.m.syn && a.m.from === y0 && a.m.syn.from === y0.slice(0, 4) && a.m.syn.to === '2012' && !a.m.short && a.p.el('synNote').textContent === '' && a.nt.includes(`${y0.slice(0, 4)}~${a.m.to.slice(0, 4)}년에 산 날, 2012년까지는 추정 시세`), '시작일이 상장 뒤여도 섞인 추정 시세의 연도를 적음', { s: a.m.syn, y0, nt: a.nt });
      a.p.el('synon').checked = false; await a.p.ev('run()'); const n = JSON.parse(a.p.ev('JSON.stringify(_last[2].mid)')); ok(!n.syn && !n.short && !a.p.el('wrNote').textContent.includes('추정 시세'), '추정이 섞이지 않으면 적지 않음', n.syn);
      const f = await go({ fail: true }, '2014-01-02'); ok(f.m.short === true && !f.m.syn && f.t.includes('이 기간만 센 값') && !a.t.includes('이 기간만 센 값') && !f.p.el('err').textContent, '옛 시세 계산이 실패하면 이 기간만 센 값이라고 알림', { m: f.m, t: f.t });
      const g = await go({}, '2010-01-04'); g.p.ev("var _run0=run;run=o=>{if(!(o&&o.mid))return _run0(o);delete SYNR.TECL;return Promise.resolve({error:'x'})}"); await g.p.ev('run()'); const gm = JSON.parse(g.p.ev('JSON.stringify(_last[2].mid)')); ok(!g.m.short && gm.short === true, '대체 계산은 short 로 표시', gm); }
    { const p = fresh({ settings: { rules: [{ on: true, n: 40, up: '100', dn: '0', du: '3' }, { on: true, n: 90, up: '100', dn: '' }] } }); await p.ready(); const was = p.ev('JSON.stringify(RULES.map(r=>[r.on,r.ty,r.n,r.du]))'); await p.ev("$('voteSet').onclick()");
      const a = JSON.parse(p.ev('JSON.stringify(activeRules())')), t = p.el('state').innerHTML, v = p.ev('_last[2].now.vote'); ok(a.length === 1 && a[0].ty === 'vote' && a[0].n === 530 && a[0].du === 2 && a[0].fu === 'o' && p.el('bkon').checked, '투표로 설정: 투표 규칙만 켜고 비상 정지를 켬', a);
      ok(t.includes('투표 찬성률 <b>' + Math.round(v.v * 100) + '%') && t.includes('오를 확률이 아닙니다'), '찬성률 표시', t); ok(p.ev('voteTxt({v:.6,hold:true,dist:.01,z:.5,p:.64},false)').includes('매도 신호 확률 <b>약 64%') && !p.ev('voteTxt({v:.6,hold:true,dist:.01,z:.5,p:.64},true)').includes('신호 확률') && !p.ev('voteTxt({v:.6,hold:true,dist:.01,z:NaN,p:NaN},false)').includes('신호 확률'), '확률: 비상 정지 중이거나 고저가가 없으면 숨김');
      const al = p.ev('JSON.stringify(alCfg().rules)'); ok(/"ty":"vote","n":530/.test(al), '알림 설정에 투표 전달', al); await p.ev('doUndo()'); ok(p.ev('JSON.stringify(RULES.map(r=>[r.on,r.ty,r.n,r.du]))') === was, '되돌리면 원래 규칙'); }
    const p = fresh({ settings: { en3: true, bt3: '20', rules: [{ on: true, n: 144, up: '100', dn: '0' }] } }); await p.ready();
    ok(!/바닥/.test(p.el('ctx').innerHTML + p.el('trd2').innerHTML) && p.ev('RULES[0].ty') === 'ma', '바닥 신호가 켜진 옛 설정: 바닥 신호 없이 이평선으로 열림');
    p.ev("setType(RULES[0],'roc');renderRules()"); let r = p.ev('({...RULES[0]})'); ok(r.ty === 'roc' && r.n === 252 && r.up === '100' && r.dn === '0' && /ROC/.test(p.el('rulesBox').innerHTML), 'ROC 로 교체하면 252일·위 100%·아래 0%', r);
    p.ev("setType(RULES[0],'hv');renderRules()"); r = p.ev('({...RULES[0]})'); ok(r.n === 20 && r.up === '0' && r.dn === '100' && /data-f="th"/.test(p.el('rulesBox').innerHTML), 'HV 로 교체하면 20일·위 0%·아래 100%·기준값 칸', r);
    p.ev("setType(RULES[0],'ma')"); ok(p.ev('RULES[0].n') === 144, '이평선으로 되돌리면 쓰던 기간이 돌아옴');
    p.ev("setType(RULES[0],'roc');save()"); const q = open({ M: p.M, now: '2026-12-23T22:00:00Z', ls: p.ls, idb: p.idb }); await sleep(60); ok(q.ev('RULES[0].ty') === 'roc' && q.ev('RULES[0].mem.ma.n') === 144, '지표 선택은 다시 열어도 유지');
    p.ev("Object.assign(RULES[0],{na:'63',nb:'105',nc:'21'})"); await p.ev('sweep()'); await until(() => /^완료/.test(p.el('swinfo').textContent), 'ROC 스윕'); const top = p.ev('_swrows'); ok(top.length === 3 && top.every(x => x.rules[0].ty === 'roc') && /ROC/.test(p.el('swt').innerHTML), 'ROC 기간 최적값 찾기 3개');
    p.ev('applyRow(_swrows[0])'); await sleep(80); await p.ev('run()'); ok(near(p.ev('_last[0][0].st.tot'), top[0].tot), '행 적용 = 일반 실행');
    p.ev("RULES[0].ty='hv';RULES[0].th=''"); await p.ev('run()'); ok(/기준값/.test(p.el('err').textContent), 'HV 기준값이 비면 안내', p.el('err').textContent);
  }

  console.log('4-5) 지금 상태 줄');
  {
    const p = fresh(); await p.ready();
    { // 맨 위 "지금 상태" 줄: 보유와 다음 할 일
      const D = "['2026-12-18','2026-12-21','2026-12-22']", S = (sigs, w, alt, now, d) => p.ev('stateTxt({sigs:' + JSON.stringify(sigs) + ',now:' + JSON.stringify(now || null) + '},' + (d || D) + ',[1,1,' + w + "],'TQQQ','" + (alt || '') + "')").replace(/<[^>]+>/g, '|'), P = (t, fill, day = 3) => [{ si: 2, day, d: 1, t, fill, st: 'p', label: '이평1' }];
      let r = S([{ si: 0, day: 1, t: 1, st: 'x', fill: 'c' }], 1); ok(/12\/22 종가 기준/.test(r) && /\|TQQQ 100% 보유\|/.test(r) && /할 일 없음/.test(r), '지금 상태: 보유만 있고 예약이 없으면 할 일 없음', r);
      r = S(P(0, 'o'), 1); ok(/12\/23\(수\) 오후 11:30 시가 매도 → TQQQ 0%/.test(r), '지금 상태: 다음 거래일 시가 매도 예약', r);
      r = S(P(1, 'c', 4), 0, 'IEF'); ok(/\|IEF 100% 보유\|/.test(r) && /12\/25\(금\) 오전 6:00 종가 매수 → TQQQ 100%/.test(r), '지금 상태: 방어 ETF 보유 중 이틀 뒤 종가 매수 예약', r);
      r = S([...P(0, 'c'), { si: 2, day: 3, t: .5, fill: 'c', st: 'c' }], .5); ok(/TQQQ 50% · 현금 50%/.test(r) && /매도 → TQQQ 0%/.test(r), '지금 상태: 일부 보유, 취소된 주문은 무시', r);
      r = S(P(1, 'c'), 1); ok(/할 일 없음/.test(r), '지금 상태: 비중이 그대로인 예약은 할 일이 아님', r);
      r = S([], 0, '', { bk: { off: true } }); ok(/현금 100% 보유/.test(r) && /비상 정지 중/.test(r), '지금 상태: 비상 정지 중 표시', r);
      { // 맨 위 승률 문구: 다음 거래일 체결 뒤에 주식을 들고 있을 때만 비율을 적는다(표가 세는 '산 날'의 조건과 같음)
        const O = (sigs, w, now) => p.ev(`midOff({sigs:${JSON.stringify(sigs)},now:${JSON.stringify(now || null)}},[1,1,${w}])`), off = { bk: { off: true } }, X = [[[], 1], [[], .004], [P(1, 'c'), 0], [P(0, 'c'), 1], [P(.005, 'c'), 1], [P(0, 'o', 5), .3], [P(.5, 'c'), 1], [[], 0], [P(1, 'c', 4), 0], [P(0, 'c'), 0], [[], 0, off], [P(0, 'c'), 1, off], [[], 1, { bk: { off: false } }], [[{ si: 0, day: 1, t: 0, st: 'c' }], 1]].map(x => O(...x));
        ok(X.join() === ',,,out,,out,,rest,rest,rest,stop,stop,,', '보유 중 / 다음 날 매수 / 매도 뒤 일부 남음은 표시, 0%로 매도 예정·쉬는 때·이틀 뒤 매수·비상 정지는 숨김', X);
        const E = require('../engine_20261030.js'), n = 700, pr = Array.from({ length: n }, (_, i) => 100 + 12 * Math.sin(i / 9) + 9 * Math.sin(i / 31)), ds = pr.map((_, i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)), a = E.crossFlags(pr, 10), b = E.crossFlags(pr, 45), ev = m => [{ f: a.up.slice(0, m), t: 1, d: 2, fill: 'c' }, { f: a.dn.slice(0, m), t: 0, d: 1, fill: 'c' }, { f: b.up.slice(0, m), t: .7, d: 1, fill: 'c' }, { f: b.dn.slice(0, m), t: .2, d: 3, fill: 'c' }], sim = m => E.simulateTargets(ds.slice(0, m), pr.slice(0, m), null, ev(m), { delay: 1, init: 1, cashRate: 0, tax: 0, fee: .001, sigs: true }), W = sim(n).w, seen = {}; let same = true;
        for (let m = 50; m < n; m++) { const s = sim(m), pd = s.sigs.filter(x => x.st === 'p'), o = O(pd.map(x => ({ ...x, day: x.day - m + 3 })), s.w.at(-1)); seen[o] = (seen[o] || 0) + 1; const held = W[m] > 1e-9; if (o === '' ? !held : o === 'rest' ? held : pd.at(-1).t !== 0 || (pd.at(-1).day === m && held)) same = false; }
        ok(same && ['', 'rest', 'out'].every(k => seen[k] > 10), '날마다 잘라 본 판정이 다음 거래일의 실제 보유와 같음', seen);
        const Q = (sigs, w, now) => p.ev(`stateTxt({mid:_last[2].mid,sigs:${JSON.stringify(sigs)},now:${JSON.stringify(now || null)}},${D},[1,1,${w}],'TQQQ','')`), y = [Q([], 0), Q(P(0, 'c'), 1), Q([], 0, off), Q([], 1)]; ok(['규칙이 쉬는 때라', '규칙이 곧 팔 예정이라', '비상 정지 중이라'].every((t, i) => y[i].includes(t)) && !y[3].includes('해당 없음'), '지금 상태 줄에서 이유까지 이어짐', y); }
      r = S([], 1, '', null, "['2015-12-29','2015-12-30','2015-12-31']"); ok(/2015\/12\/31 종가 기준/.test(r), '지금 상태: 지난 해 결과면 연도까지 표시', r);
    }
  }

  console.log('4-3) HV 칸 설명: 지금 HV 값');
  {
    const p = fresh({ settings: { rules: [{ on: true, ty: 'hv', th: '25', n: 20, up: '0', dn: '100' }] } }); await p.ready(); p.ev('syncHv();renderRules()');
    const v = p.ev('(()=>{const r=pxRead("QQQ").rows.filter(x=>x[0]<=lastClosed()).map(x=>x[1]);return hvSeries(r,20).at(-1)})()'), t = +(v * 100).toFixed(1), c = p.el('rulesBox').innerHTML;
    ok(near(p.ev('hvNow(20)'), v), '지금 HV = 전체 시세로 구한 마지막 HV', v);
    ok(c.includes('HV 기준 매매') && c.includes('지금 HV20 <b>' + t + '%</b>') && c.includes(v > .25 ? '주식 0% 쪽' : '주식 100% 쪽'), '규칙: 지금 HV 와 해당 비중', c.match(/지금 HV[^<]*<b>.{0,80}/));
  }

  console.log('4-4) 비상 정지: 정지가 없으면 끈 것과 같음, 옛 설정, 알림');
  {
    const RB = [{ on: true, n: 40, up: '100', dn: '0', fu: 'o', fd: 'o' }, { on: true, n: 120, up: '100', dn: '100' }], base = fresh({ settings: { rules: RB } }); await base.ready();
    const q = fresh({ settings: { rules: RB, bkon: true, bky: 'atr', bkn: '160', bkt: '50' } }); await q.ready(); await base.ev('run()'); await q.ev('run()'); ok(['tot', 'mdd', 'sh'].every(k => q.ev('_last[0][0].st.' + k) === base.ev('_last[0][0].st.' + k)), '한 번도 정지하지 않으면 끈 결과와 똑같음'); q.ev('syncHv()'); ok(/정상/.test(q.el('bkHint').innerHTML), '정상 상태 안내', q.el('bkHint').innerHTML);
    ok(base.el('bkon').checked === false && base.ev('needDays()') === 120, '꺼져 있으면 준비 일수에 넣지 않음'); base.el('bkon').checked = true; ok(base.ev('needDays()') === 161, '켜면 ATR 160일 + 1', base.ev('needDays()'));
    q.el('bkt').value = ''; await q.ev('run()'); ok(/비상 정지 값/.test(q.el('err').textContent), '기준이 비면 안내', q.el('err').textContent);
    // 없앤 기능이 켜진 옛 설정: 무시하고, HV 비상 정지는 ATR 값으로 바꾼다
    const old = { rules: RB, hvon: true, hvt: '30', hvn: '20', hvl: '3', hvs: '20', pkon: true, pkn: '252', pks: '10', pkb: '5' }, o1 = fresh({ settings: old }), b1 = fresh({ settings: { rules: RB } }); await o1.ready(); await b1.ready(); await o1.ev('run()'); await b1.ev('run()');
    ok(o1.ev('_last[0][0].st.tot') === b1.ev('_last[0][0].st.tot') && !/비중조절|고점 대비/.test(o1.el('ctx').innerHTML + o1.el('sigBox').innerHTML), '옛 설정의 비중조절·하락 차단은 계산과 화면에 없음');
    const v = x => ['bkn', 'bkt'].map(i => x.el(i).value).join(), h1 = fresh({ settings: { rules: RB, bkon: true, bky: 'hv', bkn: '252', bkt: '40' } }), h2 = fresh({ settings: { rules: RB, bkon: true, bky: 'hv', bkn: '252', bkt: '40', bkm: { hv: ['252', '40'], atr: ['100', '3'] } } }); ok(v(h1) === '160,3.3' && h1.el('bkon').checked && v(h2) === '100,3', '옛 HV 비상 정지는 켠 채로 ATR 기본값(쓰던 ATR 값이 있으면 그 값)', [v(h1), v(h2)]);
    h2.el('bkt').value = '3.1'; h2.ev('save()'); const h3 = open({ M: h2.M, now: '2026-12-23T22:00:00Z', ls: h2.ls, idb: h2.idb }); ok(v(h3) === '100,3.1', '바꾼 뒤 저장한 값은 그대로 유지', v(h3));
    // 규칙 없이 비상 정지만 켠 경우 알림
    const a = fresh({ android: true, settings: { rules: [], bkon: true, bky: 'atr', bkn: '30', bkt: '2.8' } }); await a.ready(); a.el('alOn').checked = true; const put = () => { a.sent.length = 0; a.ev('alPush(true)'); return JSON.parse(a.sent[0] || 'null'); };
    ok(!a.el('err').textContent && a.ev('_last[2].trades.some(t=>/^비상 정지 → 0%/.test(t.rule))'), '규칙 없이 비상 정지만 켜도 매매가 있음', a.el('err').textContent); let c = put(); ok(c.on === true && !('paused' in c) && c.bk.init === 1 && !('pk' in c) && !('hv' in c), '비상 정지만 켜면 계속 알림', c);
    a.el('init').value = '0'; c = put(); ok(c.on === false && c.paused === true && /초기 주식 비율이 0%/.test(a.el('alSt').textContent), '초기 비율이 0%면 멈추고 이유 표시', c);
  }

  console.log('4-7) 최적값 찾기: ATR 기간·기준');
  {
    const RB = [{ on: true, n: 40, up: '100', dn: '0', fu: 'o', fd: 'o', na: '40', nb: '60', nc: '20' }, { on: true, n: 120, up: '100', dn: '100' }], B = { bkon: true, bky: 'atr', bkn: '30', bkt: '2.8', bna: '20', bnb: '40', bnc: '10', bts: '2.6-2.8/0.1,3' };
    const done = async p => { await p.ev('sweep()'); await until(() => /^완료/.test(p.el('swinfo').textContent) || /확인|많/.test(p.el('swerr').textContent), 'ATR 스윕 ' + p.el('swerr').textContent); };
    for (const [nm, x] of [['규칙 2개', {}], ['규칙 1개', { rules: [RB[0]] }], ['탈출 지연 5일', { bkd: '5' }]]) {
      const p = fresh({ settings: { rules: RB, ...B, ...x } }); await p.ready(); p.ev('estSweep()'); ok(/조합 24개/.test(p.el('swest').textContent), nm + ': 예상 조합 2×3×4', p.el('swest').textContent); await done(p);
      const R = p.ev('_swrows'), key = r => [r.rules[0].n, r.bk.n, r.bk.th].join(); ok(R.length === 24 && new Set(R.map(key)).size === 24 && new Set(R.map(r => r.tot)).size > 6, nm + ': 24개 조합이 모두 다름', [R.length, new Set(R.map(r => r.tot)).size]);
      ok(/<th>비상 정지<\/th>/.test(p.el('swt').innerHTML) && /ATR(20|30|40)<br>/.test(p.el('swt').innerHTML) && /비상 정지 ATR/.test(p.el('swsum').innerHTML), nm + ': 표와 정리에 ATR 표시'); let bad = [];
      p.el('s').value = '2015-01-02'; await done(p); const Q = p.ev('_swrows');
      for (const r of Q) { p.ev('RULES[0].n=' + r.rules[0].n + ";$('bkn').value=" + r.bk.n + ";$('bkt').value=" + +(r.bk.th * 100).toFixed(4)); const y = await p.ev('run({silent:true})'); if (!near(y.st.tot, r.tot) || !near(y.st.mdd, r.mdd)) bad.push([key(r), y.st.tot, r.tot]); } ok(!bad.length, nm + ': 모든 조합 = 일반 실행', bad.slice(0, 3));
    }
    const p = fresh({ settings: { rules: RB, ...B } }); await p.ready(); await done(p); const r = p.ev('_swrows').find(r => r.bk.n === 40 && near(r.bk.th, .026)), v = () => ['bkn', 'bkt'].map(i => p.el(i).value).join(); p.ev('applyRow(_swrows.find(r=>r.bk.n===40&&Math.abs(r.bk.th-.026)<1e-9))'); await p.ev('runP');
    ok(v() === '40,2.6' && near(p.ev('_last[0][0].st.tot'), r.tot), '행 적용: ATR 값이 바뀌고 결과가 같음', v()); p.ev('syncCtx()'); ok(p.el('swstale').style.display === 'none', '적용해도 찾은 결과를 "달라짐"으로 보지 않음'); p.ev('doUndo()'); ok(v() === '30,2.8', '되돌리면 ATR 값도 돌아옴', v()); await p.ev('runP');
    ok(p.ev('bkLists().th').map(x => +(x * 100).toFixed(6)).join() === '2.6,2.7,2.8,3' && p.ev('bkLists().th')[2] === 2.8 / 100, '기준: 범위와 목록을 함께 씀', p.ev('bkLists().th')); for (const t of ['0', 'abc', '3-2/0.1', '3-4/0']) { p.el('bts').value = t; p.ev('estSweep()'); ok(/비상 정지 기준 범위/.test(p.el('swest').textContent), '잘못된 기준 안내: ' + t, p.el('swest').textContent); }
    for (const i of ['bna', 'bnb', 'bnc', 'bts']) p.el(i).value = ''; await done(p); ok(p.ev('_swrows.length') === 2 && p.ev('_swrows.every(r=>r.bk.n===30&&Math.abs(r.bk.th-.028)<1e-12)'), '칸을 비우면 현재 값으로 고정'); p.el('bkt').value = '3'; p.ev('syncCtx()'); ok(p.el('swstale').style.display === '', '고정했던 기준을 바꾸면 결과가 오래됐다고 안내');
    p.el('bkon').checked = false; p.ev('syncCtx()'); ok(p.el('swBkIn').style.display === 'none' && p.el('swBkOff').style.display === '', '끄면 입력 칸 대신 안내'); await done(p); ok(p.ev('_swrows.length') === 2 && !p.ev('_swrows.some(r=>r.bk)') && !/비상 정지/.test(p.el('swt').innerHTML), '끄면 ATR 없이 찾음');
  }

  console.log('4-6) ATR 비상 정지: run = sweep = prepScan');
  {
    const RB = [{ on: true, n: 40, up: '100', dn: '0', fu: 'o', fd: 'o' }, { on: true, n: 120, up: '100', dn: '100' }], A = { bkon: true, bky: 'atr', bkn: '30', bkt: '2.8' };
    const p = fresh({ settings: { rules: RB, ...A } }); await p.ready(); const r = await three(p, 'GLD'); ok(r.same, 'ATR 정지: 세 경로가 같음', r); p.el('alt').value = ''; await p.ev('run()');
    const T = p.ev('_last[2].trades.map(t=>t.rule)'), at = p.ev('_last[0][0].st.tot'); ok(T.some(t => /^비상 정지 → 0%/.test(t)) && T.some(t => /^비상 정지 해제 → /.test(t)) && /ATR30/.test(p.el('sigBox').innerHTML) && /비상 정지 ATR30>2.8%/.test(p.el('ctx').innerHTML), '정지·해제 체결, ATR 표시', p.el('ctx').innerHTML);
    const want = p.ev('(()=>{const x=pxRead("TR:QQQ").rows.filter(r=>r[0]<=lastClosed()).slice(-30).map(r=>r[1]);return x.reduce((a,b)=>a+b,0)/30})()'); p.ev('syncHv()'); ok(near(p.ev('_last[2].now.bk.v'), want) && near(p.ev('atrNow(30)'), want, 1e-9) && /지금 ATR30/.test(p.el('bkHint').innerHTML), '지금 ATR = 최근 30일 하루 범위 평균', [want, p.el('bkHint').innerHTML]);
    const c = p.calls('TR:QQQ'); await p.ev('run()'); p.el('bkHint').innerHTML = ''; await p.ev('run()'); ok(/지금 ATR30/.test(p.el('bkHint').innerHTML), '실행하면 카드의 지금 ATR 값도 갱신'); ok(c === 1 && p.calls('TR:QQQ') === 1, '하루 범위는 한 번만 받음', c);
    p.ev('save()'); const q = open({ M: p.M, now: '2026-12-23T22:00:00Z', ls: p.ls, idb: p.idb }); await sleep(60); ok(q.el('bkn').value === '30' && q.el('bkt').value === '2.8' && q.el('bkon').checked, '다시 열어도 유지'); const z = fresh({ settings: { rules: RB } }); await z.ready(); ok(z.calls('TR:QQQ') === 0, '끄면 하루 범위를 받지 않음');
    const a = fresh({ android: true, settings: { rules: RB, ...A } }); await a.ready(); a.el('alOn').checked = true; a.sent.length = 0; a.ev('alPush(true)'); const b = JSON.parse(a.sent.at(-1)).bk; ok(b.ty === 'atr' && b.n === 30 && near(b.th, .028), '알림 설정에 ATR', b);
  }

  console.log('4-6) 비상 정지 탈출 지연');
  {
    const RB = [{ on: true, n: 40, up: '100', dn: '0', fu: 'o', fd: 'o' }, { on: true, n: 120, up: '100', dn: '100' }], A = { bkon: true, bky: 'atr', bkn: '30', bkt: '2.8' }, tot = p => p.ev('_last[0][0].st.tot');
    const p = fresh({ settings: { rules: RB, ...A, bkd: '15' } }); await p.ready(); const r = await three(p, 'GLD'); ok(r.same, '탈출 지연 15일: 세 경로가 같음', r); p.el('alt').value = ''; await p.ev('run()'); const t15 = tot(p), first = q => q.ev("_last[1][_last[2].trades.find(t=>/^비상 정지 → /.test(t.rule)).i]");
    const d15 = first(p); ok(/\(15일째 탈출\)/.test(p.el('ctx').innerHTML), '설정 요약에 표시', p.el('ctx').innerHTML);
    p.el('bkd').value = ''; await p.ev('run()'); const t0 = tot(p), d0 = first(p); p.el('bkd').value = '1'; await p.ev('run()'); ok(tot(p) === t0 && t15 !== t0, '비움 = 1일(기본 지연 1), 15일은 결과가 다름'); const gap = p.ev(`_last[1].indexOf('${d15}')-_last[1].indexOf('${d0}')`); ok(gap >= 14, '15일 지연은 14거래일 이상 늦게 탈출', [d0, d15, gap]);
    p.el('bkd').value = '0'; await p.ev('run()'); ok(/탈출 지연/.test(p.el('err').textContent), '0 이면 안내', p.el('err').textContent);
    const a = fresh({ android: true, settings: { rules: RB, ...A, bkd: '3' } }); await a.ready(); a.el('alOn').checked = true; a.sent.length = 0; a.ev('alPush(true)'); ok(JSON.parse(a.sent.at(-1)).bk.d === 3 && a.el('bkd').value === '3', '알림 설정에 탈출 지연');
  }

  console.log('4-10) 시세가 모자라면 시작일 칸을 첫 시세 + 지표 기간으로 맞춤');
  {
    const R = n => [{ on: true, n, up: '100', dn: '0' }], mk = (o = {}) => { const p = fresh({ settings: { rules: R(300), ...o.settings }, ...o.open }); p.M.first.QQQ = '2013-06-03'; return p; };
    const p = mk(); const s0 = p.el('s').value, fp0 = p.ev('baseFp()'), af0 = p.ev('altFp()'); await p.ready(); await p.ev('run()');
    const exp = p.M.rows('QQQ', '2013-06-03', '2026-12-22')[299][0], v = () => p.el('s').value, D0 = () => p.ev('_last[1][0]'), note = () => p.el('sNote').textContent;
    ok(s0 < exp && v() === exp && D0() === exp, '시작일 칸 = 실제 시작일 = 300번째 시세 날짜', [s0, v(), D0(), exp]);
    ok(note().includes('2013-06-03부터라 300일치') && note().includes('고른 날짜 ' + s0), '이유와 고른 날짜를 안내', note()); ok(!/백테스트 구간/.test(p.el('chkbadge').innerHTML), '같은 내용을 데이터 점검 경고로 또 알리지 않음', p.el('chkbadge').innerHTML);
    ok(p.ev('baseFp()') === fp0 && p.ev('altFp()') === af0, '칸이 자동으로 바뀌어도 다른 탭 결과를 "설정이 달라짐"으로 보지 않음');
    const t1 = p.ev('_last[0][0].st.tot'); await p.ev('run()'); ok(v() === exp && p.ev('_last[0][0].st.tot') === t1, '다시 실행해도 그대로');
    const q = mk({ settings: { s: exp } }); await q.ready(); await q.ev('run()'); ok(q.ev('_last[0][0].st.tot') === t1 && q.el('s').value === exp && q.el('sNote').textContent === '', '그 날짜를 직접 고른 결과와 같음');
    const sil = await p.ev('run({silent:true})'); ok(sil.from === exp && v() === exp, '조용한 실행(방어 ETF 찾기)도 같은 시작일');
    const re = mk({ open: { ls: p.ls, idb: p.idb } }); await re.ready(); ok(re.el('s').value === exp && re.ev('startVal()') === s0 && re.el('sNote').textContent === note(), '앱을 다시 켜도 고른 날짜를 기억', [re.el('s').value, re.ev('startVal()')]);
    p.ev("RULES[0].n='60'"); await p.ev('run()'); ok(v() === s0 && D0() >= s0 && D0() < exp && note() === '', '지표 기간을 줄이면 고른 날짜로 돌아감', [v(), D0(), note()]);
    p.ev("RULES[0].n='300'"); await p.ev('run()'); p.el('s').value = '2016-02-01'; await p.ev('run()'); ok(v() === '2016-02-01' && D0() === '2016-02-01' && note() === '', '늦은 날짜를 새로 고르면 그대로 씀', [v(), D0()]);
    p.el('s').value = '2013-07-01'; const run = p.ev('run()'); p.el('s').value = '2017-03-01'; await run; ok(v() === '2017-03-01', '계산하는 동안 고친 날짜는 덮어쓰지 않음', v());
    const u = mk({ settings: { rules: R(60), trd: 'LATE' } }); u.M.first.LATE = '2018-05-01'; await u.ready(); await u.ev('run()'); ok(u.el('s').value === '2018-05-01' && u.el('sNote').textContent.includes('LATE 실제 시세가 2018-05-01부터'), '매매 종목이 더 늦게 상장했으면 그 상장일', [u.el('s').value, u.el('sNote').textContent]);
  }

  console.log('4-12) 실행하지 않아도 시작일이 바뀜');
  {
    const p = fresh({ settings: { sig: '^NDX', trd: 'TQQQ', cmp: '', s: '2009-06-01', synon: true, rules: [{ on: true, n: 20, up: '100', dn: '0' }] } }); p.M.first.TQQQ = '2012-02-13'; const o = p.M.rows; p.M.rows = (s, a, b) => s === '^IRX' ? o(s, a, b).map(r => [r[0], 3, 3]) : o(s, a, b);
    await p.ready(); const nd = n => o('^NDX', '2009-01-01', '2026-12-22')[n - 1][0], v = () => p.el('s').value, T = () => p.ev('JSON.stringify([_last[1][0],runTok])'), t0 = T();
    const go = async js => { p.ev(js + ';save()'); await sleep(900); return v(); };
    ok(v() === '2009-06-01', '시세가 충분하면 고른 날짜 그대로', v());
    ok(await go("RULES[0].n='300'") === nd(300) && T() === t0, '이평 300으로 고치면 실행 없이 시작일이 바뀌고 결과는 그대로', [v(), nd(300), t0, T()]);
    ok(await go("RULES[0].n='600'") === nd(600), '600 으로 늘리면 더 늦어짐', [v(), nd(600)]);
    ok(await go("$('synon').checked=false") === '2012-02-13', '추정을 끄면 상장일', v());
    ok(await go("$('synon').checked=true;RULES[0].n='20'") === '2009-06-01', '줄이면 고른 날짜로 돌아감', v());
    ok(await go("RULES[0].n='9000'") === '2009-06-01' && /만들 수 없습니다/.test(p.el('sNote').textContent), '시세보다 긴 기간이면 이유를 안내', [v(), p.el('sNote').textContent]);
    await go("RULES[0].n='300'"); await p.ev('run()'); ok(p.ev('_last[1][0]') === v() && v() === nd(300), '실행 결과의 첫날 = 미리 바뀐 시작일', [v(), p.ev('_last[1][0]')]);
  }

  {
    const p = fresh({ settings: { sig: '^NDX', trd: 'TQQQ', cmp: '', s: '2010-06-01' } }), o = p.M.rows; p.M.first.TQQQ = '2010-02-11'; let fail = true, probes = 0; p.M.rows = (s, a, b) => { if (s !== '^NDX' || a >= '2009-01-01') return o(s, a, b); if (a < '1985-10-01' && b < '2001-01-01') { probes++; if (fail) return []; } return [['1985-10-01', 100, 100], ['2000-01-03', 100, 100], ...o(s, a, b)].filter(r => r[0] >= a && r[0] <= b); };
    await p.ready(); await p.ev('updAvail()'); let t = p.el('symavail').innerHTML; ok(/\^NDX<\/b> 2000년 이전~/.test(t) && /TQQQ<\/b> 2010-02-11~/.test(t), '첫 날짜를 확인하지 못하면 "2000년 이전"으로 표시', t);
    fail = false; await p.ev('updAvail()'); t = p.el('symavail').innerHTML; ok(/\^NDX<\/b> 1985-10-01~/.test(t), '실제 첫 날짜를 표시', t); const n0 = probes; await p.ev('updAvail()'); ok(probes === n0, '첫 날짜는 한 번만 확인');
  }

  console.log('4-11) 상장 전 추정 스위치에 따라 시작일 기준이 바뀜');
  for (const sig of ['^NDX', 'TQQQ']) {
    const p = fresh({ settings: { sig, trd: 'TQQQ', cmp: '', s: '2009-06-01', synon: true, rules: [{ on: true, n: 300, up: '100', dn: '0' }] } }); p.M.first.TQQQ = '2012-02-13'; const o = p.M.rows; p.M.rows = (s, a, b) => s === '^IRX' ? o(s, a, b).map(r => [r[0], 3, 3]) : o(s, a, b);
    await p.ready(); await p.ev('run()'); const nd = o('^NDX', '2009-01-01', '2026-12-22')[299][0], off = sig === 'TQQQ' ? o('TQQQ', '2012-02-13', '2026-12-22')[299][0] : '2012-02-13', v = () => [p.el('s').value, p.ev('_last[1][0]')];
    ok(v().every(x => x === nd), sig + ' 신호, 켬: 나스닥 시세 + 300일', [v(), nd]);
    const flip = async on => { p.el('synon').checked = on; for (const h of [].concat(p.el('synon')._h?.change || p.el('synon').L?.change || [])) h({}); await p.ev('run()'); };
    await flip(false); ok(v().every(x => x === off), sig + ' 신호, 끔: TQQQ 실제 상장일 기준', [v(), off, p.el('sNote').textContent]);
    await flip(true); ok(v().every(x => x === nd) && p.ev('startVal()') === '2009-06-01', sig + ' 신호, 다시 켬: 나스닥 기준으로 돌아감', v());
  }

  console.log('4-9) 레버리지 ETF 상장 전 추정치');
  {
    const mk = x => { const p = fresh({ settings: { rules: OPEN, ...x } }); p.M.first.TECL = '2017-03-01'; const o = p.M.rows; p.M.rows = (s, a, b) => s === '^IRX' ? o(s, a, b).map(r => [r[0], 3, 3]) : o(s, a, b); return p; };
    const p = mk({}); await p.ready(); await p.ev('run()'); const D = p.ev('_last[1]'), note = p.el('synNote');
    ok(D[0] === '2014-01-02' && /TECL 2014-01-02~2017-02-28은 실제 시세가 아니라 XLK 3배로 추정/.test(note.textContent) && note.style.display === '', '시작일이 상장 전으로 내려가고 추정 구간을 안내', [D[0], note.textContent]);
    ok(p.ev('_last[1][_last[2].syn]') === '2017-03-01', '차트 경계 = 첫 실제 시세일'); ok(p.ev("_last[2].trades.filter(t=>t.asset==='X'&&t.fill&&_last[1][t.i]<'2017-03-01').every(t=>t.fill==='c')"), '추정 구간은 종가 체결');
    const r = await three(p, 'GLD'); ok(r.same, '추정 구간 포함: run = sweep = prepScan', r); ok(/추정치/.test(p.ev('swMeta.range')), '스윕 기간에 추정치 표시');
    p.el('alt').value = ''; p.el('synon').checked = false; await p.ev('run()'); ok(p.ev('_last[1][0]') === '2017-03-01' && p.el('synNote').style.display === 'none', '끄면 예전처럼 상장일부터', p.ev('_last[1][0]'));
    p.el('synon').checked = true; p.el('s').value = '2018-01-02'; await p.ev('run()'); ok(p.el('synNote').style.display === 'none' && p.ev('_last[2].syn') === -1, '상장 뒤부터 시작하면 추정치를 쓰지 않음');
    const c = p.calls('^IRX'); await p.ev('run()'); ok(p.calls('^IRX') === c, '필요 없으면 금리를 받지 않음');
  }

  console.log('5) 미납 세금 표시');
  {
    const p = fresh(); await p.ready();
    const f = (taxY, paid, unpaid, end) => p.ev(`overdueTax(${JSON.stringify({ taxY, paid, unpaid })},['2024-01-02','${end}'])`);
    ok(near(f({ 2024: 198, 2025: 0 }, 10, 188, '2025-05-02'), 188), '납부일이 지난 미납분 188');
    ok(f({ 2024: 198, 2025: 0 }, 0, 198, '2025-04-30') === 0, '납부일 전이면 미납 경고 아님');
    const h = p.ev("pnlHtml({x:-90,y:[],int:0,tax:10,unreal:188,unpaidTax:188},'TQQQ',[],188)"), h0 = p.ev("pnlHtml({x:50,y:[],int:0,tax:5,unreal:12,unpaidTax:4},'TQQQ',[],0)"), v = s => [...s.matchAll(/<td>([^<]*)<\/td><td class="[^"]*">([^<]*)</g)].map(m => [m[1], +m[2]]);
    ok(v(h).some(x => /^미납 세금/.test(x[0]) && x[1] === -188) && v(h).at(-1)[1] === -288, '손익표: 미납 세금 줄과 합계 -288', v(h));
    ok(!/자산 부족/.test(h0) && /납부 예정 세금/.test(h0) && v(h0).at(-1)[1] === 33, '납부 예정 세금은 따로 표시하고 합계는 그대로', v(h0));
    // 화면 전체 흐름: 이익이 확정된 다음 해, 납부일(5/1) 전 보유 중에 매매 종목이 99.99% 폭락 (해마다 바꿔 가며 해당하는 해를 찾음)
    let q, sim = { e: 1 };
    for (let y = 2015; y < 2026 && sim.e >= 0; y++) for (const md of ['01-20', '02-20', '03-20', '04-15']) {
      q = fresh({ settings: { tax: '90', s: '2014-01-02', rules: R1 } }); const o = q.M.rows, cut = `${y}-${md}`;
      q.M.rows = (s, a, b) => o(s, a, b).map(r => s === 'TECL' && r[0] >= cut ? [r[0], r[1] * 1e-4, r[2] * 1e-4] : r);
      await q.ready(); sim = q.ev('({e:_last[0][0].e.at(-1),st:_last[0][0].st})'); if (sim.e < 0) break;
    }
    ok(sim.e < 0 && ['tot', 'mdd', 'sh', 'ca'].every(k => Number.isFinite(sim.st[k])), '폭락 시나리오: 청산가치 음수, 지표는 유한값', sim.e);
    ok(/⚠ 미납 세금 \d/.test(q.el('unpaidWarn').textContent) && q.el('unpaidWarn').style.display === '' && /미납 세금\(자산 부족 이월\)/.test(q.el('pnl').innerHTML), '요약과 손익표에 미납 세금 표시');
    q.texts.length = q.pts.length = 0; q.ev('draw(..._last)'); ok(q.texts.some(t => /선형 축/.test(t)) && q.pts.every(a => a.every(Number.isFinite)), '0 이하 값이 있으면 선형 축으로 그리고 안내');
    p.texts.length = 0; p.ev('draw(..._last)'); ok(!p.texts.some(t => /선형 축/.test(t)) && !/미납/.test(p.el('sum').innerHTML + p.el('unpaidWarn').textContent) && p.el('unpaidWarn').style.display === 'none', '정상 결과에는 경고·안내 없음');
  }

  console.log('6) 알림 설정 v:3');
  {
    const p = fresh({ android: true, settings: { alt: 'shy, GLD,SHY', rules: [{ on: true, n: 200, up: '100', dn: '' }, { on: true, n: 137, up: '66.7', dn: '33.5', fd: 'o', dd: '3' }, { on: true, n: 137, up: '50', dn: '0' }, { on: false, n: 10, up: '1', dn: '1' }, { on: true, ty: 'hv', th: '25', n: 20, up: '0', dn: '100' }] } }); await p.ready();
    p.el('alOn').checked = true; p.sent.length = 0; p.ev('alPush()'); const c = JSON.parse(p.sent[0]);
    ok(c.v === 3 && c.on === true && c.alt === 'SHY+GLD' && c.sig === 'QQQ' && c.trd === 'TECL' && c.delay === 1, '공통 항목', c);
    ok(c.rules.map(r => r.k + ':' + r.n).join() === '5:20,2:137,3:137,1:200', '우선순위 순서와 규칙 번호 k', c.rules);
    ok(c.rules[1].dn === 33.5 && c.rules[1].up === 66.7 && c.rules[1].fd === 'o' && c.rules[1].dd === 3 && c.rules[3].dn === -1, '소수 비율 유지, 빈 값은 -1');
    ok(c.rules[0].ty === 'hv' && near(c.rules[0].th, .25) && c.rules[1].ty === 'ma' && !('hv' in c), '지표 종류·HV 기준값', c);
    ok(c.rules.every(r => Object.keys(r).join() === 'k,ty,n,th,up,dn,du,dd,fu,fd'), '규칙 필드 이름');
    const no = (f, re, m) => { p.sent.length = 0; f(); p.ev('alPush()'); ok(p.sent.length === 0 && re.test(p.el('alSt').textContent), m, p.el('alSt').textContent); };
    no(() => { p.el('bkon').checked = true; p.el('bkt').value = ''; }, /비상 정지/, '비상 정지 값이 비면 저장하지 않음'); p.el('bkon').checked = false; p.el('bkt').value = '3.3';
    no(() => p.ev("RULES[0].n='20.5'"), /정수/, '이평 기간이 정수가 아니면 저장하지 않음');
    p.el('alOn').checked = false; p.sent.length = 0; p.ev('alPush()'); ok(p.sent.length === 1 && JSON.parse(p.sent[0]).on === false, '알림 끄기는 입력 오류가 있어도 전달됨');
  }

  console.log('6-2) 규칙을 모두 끄면 알림을 멈추고, 켜면 다시 알린다');
  {
    const p = fresh({ android: true }); await p.ready(); const st = () => p.el('alSt').textContent, last = () => JSON.parse(p.sent.at(-1) || '{}'), act = js => { p.sent.length = 0; p.ev(js + ';save()'); return p.sent.length; };
    const reopen = () => open({ M: p.M, ls: p.ls, idb: p.idb, now: '2026-12-23T22:30:00Z', android: true }), saved = () => JSON.parse(p.ls.get('mabt_alert')).on;
    p.el('alOn').checked = true; p.ev('save()'); const on0 = p.sent.at(-1);
    ok(act('RULES[0].on=false') === 1 && last().on === true && last().rules.length === 1, '규칙이 하나 남으면 계속 알림', last());
    ok(act('RULES[1].on=false') === 1 && last().on === false && last().paused === true && last().v === 3 && !last().rules.length, '모두 끄면 on:false 전달', p.sent);
    ok(/켜진 규칙이 없어 알림을 멈췄습니다/.test(st()) && p.el('alOn').checked && saved(), '이유를 표시하고 켜기 선택은 유지', st());
    ok(act('') === 0 && /멈췄습니다/.test(st()), '멈춘 상태에서 다시 저장해도 앱에 거듭 보내지 않음', p.sent);
    { const r = reopen(); await sleep(60); const c = JSON.parse(r.sent.at(-1) || '{}'); ok(r.sent.length === 1 && c.on === false && c.paused === true && r.el('alOn').checked && /멈췄습니다/.test(r.el('alSt').textContent), '앱을 다시 열어도 멈춤과 켜기 선택 유지', r.sent);
      r.sent.length = 0; r.ev('RULES[1].on=true;save()'); const d = JSON.parse(r.sent[0] || '{}'); ok(r.sent.length === 1 && d.on === true && !('paused' in d) && d.rules.map(x => x.k + ':' + x.n).join() === '2:120', '다시 연 뒤 규칙을 켜면 재개', r.sent); r.ev('RULES[1].on=false;save()'); }
    ok(act("$('sig').value='Q Q'") <= 1 && last().on !== true && /멈췄습니다/.test(st()), '규칙이 없으면 종목 코드가 잘못돼도 멈춤', st()); p.el('sig').value = 'QQQ';
    ok(act('RULES.forEach(r=>r.on=true)') === 1 && p.sent[0] === on0 && !/멈췄/.test(st()), '다시 켜면 처음과 같은 설정으로 재개', p.sent);
    for (const [js, back, re, m] of [["$('sig').value='Q Q'", "$('sig').value='QQQ'", /종목 코드/, '종목 코드'], ["RULES[0].n='1';RULES[1].on=false", "RULES[0].n=40;RULES[1].on=true", /정수/, '하나 남은 규칙의 기간']]) { ok(act(js) === 0 && /저장하지 않았습니다/.test(st()) && re.test(st()), `${m}이(가) 잘못되면 보내지 않고 이유만 표시`, [p.sent, st()]); act(back); }
    ok(act("RULES.forEach(r=>r.on=false);$('bkon').checked=true") === 1 && last().on === true && last().bk.init === 1 && !last().rules.length && !/멈췄/.test(st()), '비상 정지만 켜면 계속 알림', [p.sent, st()]);
    ok(act("$('bkt').value=''") === 0 && /저장하지 않았습니다: 비상 정지/.test(st()), '비상 정지만 켜고 값이 비면 저장하지 않음', st()); p.el('bkt').value = '3.3';
    ok(act("$('init').value='0'") === 1 && last().on === false && last().paused === true && /초기 주식 비율이 0%/.test(st()), '비상 정지만 켜고 초기 비율이 0%면 멈춤', [p.sent, st()]); p.el('init').value = '100';
    p.el('bkon').checked = false; act('');
    ok(act('RULES[0].on=true') === 1 && last().on === true, '규칙을 켜면 재개', p.sent); act('RULES[0].on=false'); p.ev('alLast=null');
    ok(act('RULES.length=0') === 1 && last().on === false, '규칙을 모두 삭제해도 멈춤', p.sent);
    { const r = reopen(); await sleep(60); ok(r.ev('RULES.length') === 0 && r.sent.length === 1 && JSON.parse(r.sent[0]).on === false, '모두 삭제한 뒤 다시 열어도 기본 규칙으로 알리지 않음', r.sent); }
  }

  console.log('7) 개발용 서버 캐시 유효 시간');
  {
    const py = `import sys,json;sys.path.insert(0,sys.argv[1])\nimport server_20261030 as s\nimport calendar\nT=calendar.timegm((2026,12,23,22,0,0));print(json.dumps([s._cache_ttl(([],"adj",T,"2026-12-22"),"2026-12-23",T+60),s._cache_ttl(([],"adj",T,"2026-12-18"),"2026-12-20",T+60),s._cache_ttl(([],"adj",T,"2026-12-18"),"2026-12-18",T+60)]))`;
    const r = spawnSync('python3', ['-B', '-c', py, DIR], { encoding: 'utf8', timeout: 20000 });
    if (r.error) console.log('  - python3 이 없어 건너뜀'); else ok(r.stdout.trim() === '[1200, 21600, null]', '당일 20분·지난 날 6시간·완전한 자료는 만료 없음', r.stdout + r.stderr);
  }
  console.log('8) 시가 누락(null): 서버 변환 → 엔진 체결');
  {
    const res = { timestamp: [0, 1, 2, 3, 4, 5, 6].map(i => Date.parse('2026-12-07T14:30:00Z') / 1000 + i * 86400), indicators: { quote: [{ open: [90, null, 90, 0, -5, 90, 80], close: [100, 100, null, 100, 100, 0, 100] }], adjclose: [{ adjclose: [50, 50, 50, 50, 50, 50, null] }] } };
    const idx = { timestamp: res.timestamp.slice(0, 3), indicators: { quote: [{ close: [20, null, 21] }] } };
    const py = `import sys,json;sys.path.insert(0,sys.argv[1])\nimport server_20261030 as s\nprint(json.dumps([s.to_rows(x) for x in json.loads(sys.argv[2])]))`;
    const r = spawnSync('python3', ['-B', '-c', py, DIR, JSON.stringify([res, idx])], { encoding: 'utf8', timeout: 20000 });
    if (r.error) console.log('  - python3 이 없어 건너뜀'); else {
      const [[a, ka], [b, kb]] = r.status === 0 ? JSON.parse(r.stdout) : [[[], ''], [[], '']];
      ok(ka === 'adj' && a.length === 6 && a[0][2] === 45 && a.every(x => x.length === 3 && x[1] === 50), '정상 봉은 수정 시가, 종가가 없는 봉은 제외', r.stderr || a);
      ok(a.length === 6 && a.slice(1).every(x => x[2] === null), '시가·종가가 없거나 0 이하면 3번째 값이 null', a);
      ok(kb === 'close' && b.length === 2 && b.every(x => x[2] === null), '시가 배열 전체가 없어도(지수) null', b);
      // 서버가 만든 행을 화면 함수로 읽어 엔진에 넣는다: X·Y 중 하나만 시가가 없어도 주문 전체가 종가
      const p = fresh(); await p.ready();
      const sim = (x, y, dn) => p.ev(`(()=>{const X=${JSON.stringify(x)},Y=${JSON.stringify(y)},d=X.map(r=>r[0]);return simulateTargets(d,X.map(r=>r[1]),Y.map(r=>r[1]),[{f:d.map((_,i)=>i===0),t:${dn ? 0 : 1},d:1,fill:'o',label:'e'}],{delay:1,init:${dn ? 1 : 0},cashRate:0,tax:0,fee:0,ox:openCol(X,d,'X'),oy:openAltArr({Y},['Y'],d)}).list.filter(t=>t.i===1).map(t=>t.asset+t.fill+t.price).sort().join()})()`);
      const D = a.slice(0, 3).map(x => x[0]), X = v => D.map((d, i) => [d, 100, i === 1 ? v : 90]), Y = v => D.map((d, i) => [d, 50, i === 1 ? v : 45]);
      for (const dn of [false, true]) { const w = dn ? '매도' : '매수';
        ok(sim(X(90), Y(45), dn) === 'Xo90,Yo45', w + ': 시가가 다 있으면 둘 다 시가', sim(X(90), Y(45), dn));
        ok(sim(X(a[1][2]), Y(45), dn) === 'Xc100,Yc50', w + ': 매매 종목 시가가 null 이면 둘 다 종가', sim(X(null), Y(45), dn));
        ok(sim(X(90), Y(a[1][2]), dn) === 'Xc100,Yc50', w + ': 방어 ETF 시가가 null 이면 둘 다 종가', sim(X(90), Y(null), dn)); }
    }
  }
  }
  if (PART !== '1') {
  console.log('9) 화면 동작: 결과 복원·겹친 실행·찾는 중 설정 변경');
  const cells = h => { const rows = h.split(/<tr[^>]*>/).slice(1).map(r => (r.match(/<t[hd][ >]/g) || []).length); return { rows, same: rows.length > 1 && rows.every(c => c === rows[0]) }; };
  const sweepDone = p => until(() => /^완료/.test(p.el('swinfo').textContent) || /오류/.test(p.el('swerr').textContent), '최적값 찾기 ' + p.el('swerr').textContent);
  {
    const RR = n => [40, 120, 200].slice(0, n).map((v, i) => ({ on: true, n: v, up: '100', dn: '0', na: String(v), nb: String(v + (i ? 0 : 20)), nc: '10' }));
    for (const [k, hv] of [[1, 0], [2, 0], [3, 0], [2, 1]]) {
      const p = fresh({ settings: { rules: RR(k), ...(hv ? { bkon: true, bky: 'atr', bkn: '30', bkt: '2.8' } : {}) } }); await p.ready(); await p.ev('sweep()'); await sweepDone(p);
      const q = open({ M: p.M, now: '2026-12-23T22:00:00Z', ls: p.ls, idb: p.idb }); await sleep(60);
      const a = cells(q.el('swt').innerHTML), b = cells(q.el('swsum').innerHTML);
      ok(q.el('swResCard').style.display === '' && a.same && a.rows.length === 4 && b.same, `저장된 결과 복원: 규칙 ${k}개${hv ? ' + HV' : ''} 머리글과 본문 열 수가 같음`, [a.rows, b.rows]);
      if (k === 2 && !hv) { q.el('sk').value = 'mdd'; q.ev('resort()'); const m = q.ev('_swrows.map(r=>r.mdd)'); ok(m.every((v, i) => !i || v <= m[i - 1]) && /저장된 상위 결과 안에서만/.test(q.el('swinfo').textContent), '저장된 결과의 정렬 변경', m); }
    }
    const bad2 = open({ M: market(), now: '2026-12-23T22:00:00Z', ls: new Map([['mabt_sweep_v1', JSON.stringify({ rows: [{ ca: 1, rules: [] }], meta: { ev: 3, rk: [1], agg: {} } })]]) });
    ok(bad2.el('swResCard').style.display === 'none' && bad2.ev('swMeta') === null, '복원할 수 없는 결과면 결과 카드를 숨김');
    const old = open({ M: market(), now: '2026-12-23T22:00:00Z', ls: new Map([['mabt_sweep_v1', JSON.stringify({ rows: [{ ca: 1, rules: [] }], meta: { ev: 2, rk: [1], agg: {} } })]]) }); ok(old.ev('swMeta') === null && !old.el('swt').innerHTML, '체결 순서를 고치기 전(ev:2)에 저장한 최적값 결과는 불러오지 않음');
  }
  {
    const p = fresh(); await p.ready(); p.M.slow = { SLOW: 150 };
    p.el('trd').value = 'SLOW'; const a = p.ev('run()'); await sleep(10); const busy = [p.el('run').textContent, p.el('run')['@aria-busy']]; p.el('trd').value = 'FAST'; const b = p.ev('run()'); const rb = await b, still = p.el('run').textContent; const ra = await a;
    ok(/^FAST /.test(p.ev('_last[0][1].name')) && rb === true && ra === null && still === '▶ 백테스트 실행', '느린 실행 뒤 빠른 실행: 마지막 입력의 결과만 남음', [p.ev('_last[0][1].name'), ra, rb]);
    ok(busy[0] === '계산 중…' && busy[1] === 'true' && p.el('run')['@aria-busy'] === 'false', '실행 중 표시', busy);
    p.M.slow = { BADSLOW: 80 }; p.M.first.BADSLOW = '2030-01-01'; p.el('trd').value = 'BADSLOW'; const c = p.ev('run()'); p.el('trd').value = 'FAST'; await p.ev('run()'); await c; ok(!p.el('err').textContent, '먼저 누른 실행의 오류는 표시하지 않음', p.el('err').textContent);
  }
  {
    const p = fresh({ settings: { rules: [{ on: true, n: 137, up: '100', dn: '0' }] } }); await p.ready(); const base = await p.ev("run({silent:true,alt:''})"), cand = await p.ev("run({silent:true,alt:'SHY'})");
    for (const at of [0, 30]) { // 시세를 받는 중(0)·후보를 받는 중(30)에 바꿈
      p.ev("RULES[0].n=137;_altData=null;_defFp=null"); p.idb.clear(); p.ev('liteCover.clear();pxMem.clear()'); [...p.ls.keys()].filter(k => /px_v4/.test(k)).forEach(k => p.ls.delete(k)); p.M.slow = { QQQ: 15, TECL: 15, SHY: 120 };
      p.el('altlist').value = 'SHY'; const s = p.ev('altScan()'); await sleep(at); p.ev('RULES[0].n=50'); p.el('fee').value = '1'; await s; p.el('fee').value = '0.1'; await sleep(30);
      const r = p.ev('_altData.rows.map(r=>[r.st.tot,r.pnl.x])');
      ok(near(r[0][0], base.st.tot) && near(r[1][0], cand.st.tot) && near(r[1][1], cand.pnl.x), `찾는 중 설정 변경(${at}ms): 기준 행과 후보 행 모두 시작 때 설정`, [r, base.st.tot, cand.st.tot]);
      p.ev('syncCtx()'); ok(p.el('defstale').style.display === '' && /설정이 바뀌어 차트를 만들 수 없습니다/.test(p.el('altChartMsg').textContent), '끝나면 설정 변경 경고와 차트 안내');
    }
    p.ev("RULES[0].n=137;Object.assign(RULES[0],{na:'137',nb:'137',nc:'1'})"); const want = base.st.tot; p.ev('pxMem.clear()'); [...p.ls.keys()].filter(k => /px_v4/.test(k)).forEach(k => p.ls.delete(k)); p.ev('liteCover.clear()'); p.M.slow = { QQQ: 40, TECL: 40 };
    const s = p.ev('sweep()'); p.el('fee').value = '5'; p.el('tax').value = '90'; await s; await sweepDone(p); p.ev('syncCtx()'); ok(near(p.ev('_swrows[0].tot'), want) && p.el('swstale').style.display === '', '최적값 찾기도 시작 때 비용을 쓰고 경고함', [p.ev('_swrows[0].tot'), want]);
  }

  console.log('10) 결과 적용·후보 비교·경고');
  {
    const p = fresh({ settings: { rules: [{ on: true, n: 40, up: '100', dn: '0', dd: '3', na: '40', nb: '60', nc: '20' }, { on: true, ty: 'hv', th: '69', n: 20, up: '20', dn: '100', na: '20', nb: '20', nc: '1' }] } }); await p.ready(); await p.ev('sweep()'); await sweepDone(p);
    const top = p.ev('_swrows[0]'), chk = async m => { p.ev('applyRow(_swrows[0])'); await p.ev('runP'); const R = p.ev('RULES'), s = p.ev('_last[0][0].st'); ok(top.rules.every((x, i) => R[i].on && R[i].ty === x.ty && +R[i].n === x.n && near(+R[i].up / 100, x.up) && near(+R[i].dn / 100, x.dn)) && R.slice(2).every(r => !r.on) && R[0].dd === '3' && near(s.tot, top.tot) && near(s.mdd, top.mdd), m, [R, s, top]); };
    p.ev("setType(RULES[1],'ma');RULES[0].dd='1'"); await chk('지표를 바꾼 뒤 적용: 지표·기준값·지연까지 결과와 같음');
    p.ev("RULES.splice(0,1);RULES[0].on=false"); await chk('규칙을 지운 뒤 적용: 지운 규칙을 다시 만듦');
    p.ev("RULES.push(newRule(77,'0','0'))"); await chk('결과에 없는 규칙은 끔');
  }
  {
    const p = fresh({ settings: { rules: R1, alt: 'GLD', altlist: 'SHY,TLT', altn: '60' } }); await p.ready(); ok(p.el('altlist').value === 'SHY,TLT' && p.el('altn').value === '60', '후보 목록과 개수를 저장·복원');
    p.ev('altBadge()'); p.el('altCashCmp').onclick(); await until(() => /비교 완료/.test(p.el('recmsg').textContent), '현금과 비교'); await sleep(20);
    ok(p.el('altlist').value === 'SHY,TLT' && p.ev('_altData.rows.map(r=>r.sym).join()') === '현금,GLD' && !p.idb.has('__altlast'), '현금과 비교: 후보 입력을 바꾸지 않고 저장하지 않음');
    await p.ev('recommend()'); await sleep(30); ok(p.ev('_altData.rows.map(r=>r.sym).join()') === '현금,SHY,TLT' && p.idb.has('__altlast'), '다음 찾기는 입력한 후보를 씀');
    const st = () => { p.ev('syncCtx()'); return p.el('defstale').style.display === ''; };
    p.el('sk').value = 'mdd'; p.el('mddlim').value = '50'; p.el('cmp').value = 'SPY'; p.el('altsort').value = 'mdd'; p.el('nohold').checked = true; ok(!st(), '정렬·MDD 제한·비교 종목 변경은 경고 없음');
    for (const [id, v] of [['e', '2026-12-01'], ['altlist', 'SHY'], ['fee', '1']]) { const o = p.el(id).value; p.el(id).value = v; ok(st(), `${id} 변경은 경고`); p.el(id).value = o; } p.ev('RULES[0].n=41'); ok(st(), '규칙 변경은 경고'); p.ev('RULES[0].n=40'); ok(!st(), '되돌리면 경고 없음');
    p.ev('save()'); const q = open({ M: p.M, now: '2026-12-23T22:30:00Z', ls: p.ls, idb: p.idb }); await until(() => /복원/.test(q.el('recmsg').textContent), '방어 ETF 복원'); ok(q.ev('_altData.rows.length') === 3, '같은 날 다시 열면 결과를 복원');
    { // 업데이트 전 형식(ev:3)이나 다른 날짜의 결과: 복원하지 않고 안내
      const o = p.idb.get('__altlast'), idb = new Map(p.idb); idb.set('__altlast', { ...o, fp: o.fp.replace('"ev":4', '"ev":3') });
      for (const [w, z] of [['옛 형식', { now: '2026-12-23T22:30:00Z', idb }], ['다음 날', { now: '2026-12-24T22:30:00Z', idb: p.idb }]]) { const r = open({ M: p.M, ls: p.ls, ...z }); await until(() => /불러오지 않았습니다/.test(r.el('recmsg').textContent), w + ' 안내'); ok(!r.ev('window._altData') && !r.el('err').textContent, `저장된 방어 ETF 결과(${w}): 오류 없이 안내`); }
    }
  }

  console.log('11) 알림 안내·오류 문구·저장된 시세 경고·날짜 넘김');
  {
    let perm = 'off', opened = 0, tested = 0; const p = fresh({ android: { notifState: () => perm, openNotif: () => { opened++; }, testAlert: () => { tested++; } } }); await p.ready();
    p.el('alOn').checked = true; p.ev('alPush()'); const n0 = p.sent.length; p.ev('save()'); p.ev('save()'); ok(p.sent.length === n0, '설정이 같으면 앱에 다시 보내지 않음', [n0, p.sent.length]);
    p.el('alTest').onclick(); p.ev('save()'); ok(tested === 1 && /테스트 알림을 요청/.test(p.el('alMsg').textContent) && /저장/.test(p.el('alSt').textContent), '테스트 문구가 상태 문구에 덮이지 않음');
    ok(p.el('alPerm').style.display === '', '권한이 꺼져 있으면 경고'); p.el('alPermBtn').onclick(); perm = 'on'; const n1 = p.sent.length; p.ev('onShow()'); ok(opened === 1 && p.el('alPerm').style.display === 'none' && p.sent.length === n1 + 1, '권한을 켜고 돌아오면 경고가 사라지고 상태를 새로 읽음');
    p.sent.length = 0; p.ev('RULES.forEach(r=>r.on=false);alPush()'); ok(p.sent.length === 1 && JSON.parse(p.sent[0]).on === false && /켜진 규칙이 없어 알림을 멈췄습니다/.test(p.el('alSt').textContent), '규칙이 없으면 알림을 멈추고 안내'); p.el('alTest').onclick(); ok(tested === 1 && /사용 중인 규칙이 없습니다/.test(p.el('alMsg').textContent), '규칙이 없으면 테스트도 안내');
    p.sent.length = 0; p.el('alOn').checked = false; p.ev('alPush()'); ok(p.sent.length === 1 && !JSON.parse(p.sent[0]).on, '끄기는 항상 저장됨');
    const old = fresh({ android: true }); await old.ready(); old.ev('alPush(true)'); old.el('alPermBtn').onclick(); ok(old.el('alPerm').style.display === 'none', '이전 앱(권한 함수 없음)에서도 오류 없음');
  }
  {
    const p = fresh(); await p.ready(); const err = async (id, v) => { const o = p.el(id).value; p.el(id).value = v; await p.ev('run()'); const a = p.el('err').textContent; await p.ev('sweep()'); const b = p.el('swerr').textContent; await p.ev('altScan()'); const c = p.el('recmsg').textContent; p.el(id).value = o; return [a, b, c]; };
    let r = await err('s', ''); ok(r.every(x => x === '시작일을 입력하세요'), '빈 시작일', r); r = await err('e', ''); ok(r.every(x => x === '종료일을 입력하세요'), '빈 종료일', r); r = await err('s', '2027-01-01'); ok(r.every(x => /시작일이 종료일보다/.test(x)), '날짜 순서', r);
    p.M.fail = true; for (const [m, w] of [['Failed to fetch', /^NEWX: 인터넷 연결을 확인하세요$/], ['NEWX: Yahoo 응답 404', /^NEWX: 종목을 찾을 수 없습니다/], ['NEWX: Yahoo 응답 429', /^NEWX: 요청이 많아/], ['NEWX: Read timed out', /^NEWX: 응답이 늦습니다/]]) { p.M.failMsg = m; r = await err('trd', 'NEWX'); ok(r.every(x => w.test(x)), '오류 문구: ' + m, r); }
    ok(p.el('swerr').className === 'errt' && p.el('recmsg').className === 'errt' && p.ev('_rawErr.length') > 0, '오류 색과 원문 보관');
    p.add(30 * MIN); await p.ev('run()'); ok(!p.el('err').textContent && /QQQ: 새 시세를 받지 못해 저장된 시세 사용\(마지막 날짜 2026-12-22\)/.test(p.el('chkbadge').innerHTML) && !/왜곡/.test(p.el('chk').innerHTML), '저장된 시세로 실행하면 결과 화면에 경고와 날짜', p.el('chkbadge').innerHTML);
  }
  {
    const p = fresh(); await p.ready(); const r = p.ev('(()=>{const a=Array.from({length:300000},(_,i)=>Math.sin(i)*5);a[7]=-9;a[9]=NaN;a[200000]=12;return[extent(a),extent([]),extent([NaN])]})()'); ok(JSON.stringify(r) === '[[-9,12],[0,1],[0,1]]', '값 30만 개의 최소·최대', r);
  }
  {
    const p = fresh({ now: '2026-12-21T22:00:00Z' }); p.M.avail = '2026-12-24'; await p.ready(); const n0 = p.ev('runTok');
    p.ev('onShow()'); await p.ev('runP'); ok(p.el('e').value === '2026-12-21' && p.ev('runTok') === n0, '같은 날 돌아오면 그대로');
    p.set('2026-12-22T22:00:00Z'); p.ev('onShow()'); await p.ev('runP'); p.ev('onShow()'); await p.ev('runP'); ok(p.el('e').value === '2026-12-22' && p.ev('runTok') === n0 + 1 && p.ev('_last[1].at(-1)') === '2026-12-22', '날이 바뀌면 종료일을 고치고 한 번만 자동 실행', [p.el('e').value, p.ev('runTok') - n0]);
    p.el('e').value = '2026-06-30'; p.set('2026-12-23T22:00:00Z'); p.ev('onShow()'); await p.ev('runP'); ok(p.el('e').value === '2026-06-30', '직접 넣은 종료일은 유지');
  }
  {
    const on = []; const p = fresh({ android: { keepAlive: v => on.push(v) } }); await p.ready(); p.el('altlist').value = 'SHY'; const a = p.ev('altScan()'); p.ev('keep(true)'); await a; ok(on.join() === 'true', '두 작업이 겹치면 하나가 끝나도 유지'); p.ev('keep(false);endSweep()'); ok(on.join() === 'true,false', '모두 끝나면 해제', on);
  }

  console.log('12) 되돌리기·탭·숫자 표기·거래표·중단');
  {
    const p = fresh({ settings: { rules: [{ on: true, n: 40, up: '100', dn: '0', na: '40', nb: '60', nc: '20' }, { on: true, n: 120, up: '100', dn: '', na: '120', nb: '120', nc: '1' }] } }); await p.ready(); await p.ev('sweep()'); await sweepDone(p);
    p.ev("setType(RULES[1],'roc');setType(RULES[1],'ma')"); const J = () => p.ev('JSON.stringify([RULES,$("alt").value])'), j0 = J(), t0 = p.ev('runTok');
    p.ev("var _u=null;applyRow(_swrows.find(r=>r.rules[0].n===60))"); const j1 = J(), shown = p.el('undoBar').style.display === ''; p.ev('doUndo()'); await p.ev('runP'); ok(j1 !== j0 && shown && J() === j0 && p.ev('runTok') === t0 + 2 && p.ev('_last[2].lines[0].name').includes('40일'), '결과 적용 → 되돌리기: 규칙이 처음과 같고 다시 실행', [j0, j1, J()]);
    p.ev("applyAlt('GLD')"); const g = p.el('alt').value; p.ev('doUndo()'); await p.ev('runP'); ok(g === 'GLD' && J() === j0, '방어 ETF 적용 → 되돌리기');
    const t1 = p.ev('runTok'); p.ev("(()=>{const u=snapCfg();RULES.splice(1,1);offerUndo('x',u);doUndo()})()"); ok(J() === j0 && p.ev('runTok') === t1, '규칙 삭제 → 되돌리기(기억값 포함, 실행한 적 없으면 다시 실행하지 않음)');
    p.ev("(()=>{const u=snapCfg();RULES.splice(1,1);offerUndo('x',u);RULES[0].n='99';save();doUndo()})()"); ok(p.ev('RULES.length') === 1 && p.ev('RULES[0].n') === '99', '그 사이 다른 값을 고치면 되돌리기를 닫음');
    p.ev('hmPick(_swrows[0])'); ok(p.ev('RULES[0].n') === '99' && /이 조합 적용/.test(p.el('swhov').innerHTML), '히트맵 칸을 누르면 값만 표시'); p.el('hmApply').onclick(); ok(p.ev('RULES[0].n') === p.ev('_swrows[0].rules[0].n'), '[이 조합 적용]을 눌러야 적용'); await p.ev('runP');
    const k = () => [...p.ls.keys()].filter(x => /px_v4/.test(x)).length, k0 = k(); p.el('pxclr').onclick(); p.el('pxno').onclick(); const k1 = k(); p.el('pxclr').onclick(); p.el('pxyes').onclick(); ok(k0 > 0 && k1 === k0 && k() === 0 && p.el('pxinfo').textContent === '저장된 시세를 지웠습니다', '시세 지우기: 한 번 묻고 지움', [k0, k1, k()]);
  }
  {
    const p = fresh({ settings: { rules: [{ on: true, n: 40, up: '100', dn: '0', na: '40', nb: '60', nc: '20' }] } }); await p.ready(); await p.ev('sweep()'); await sweepDone(p); const n0 = p.ev('_swrows.length');
    p.ev("Object.assign(RULES[0],{na:'30',nb:'200',nc:'1'})"); await p.ev('sweep()'); const hid = p.el('swResCard').style.display; p.el('swx').onclick(); await sleep(30);
    ok(hid === 'none' && p.el('swResCard').style.display === '' && p.ev('_swrows.length') === n0 && /이전 결과/.test(p.el('swerr').textContent), '최적값 찾기 중단: 이전 결과를 되살리고 표시', [hid, p.el('swerr').textContent]);
    { const h = fresh({ settings: { rules: [{ on: true, n: 40, up: '100', dn: '', na: '40', nb: '60', nc: '20' }], nohold: true } }); await h.ready(); await h.ev('sweep()'); await until(() => /조건을 만족하는 조합이 없어/.test(h.el('swerr').textContent) || /^완료/.test(h.el('swinfo').textContent), '제외만 남음'); ok(/조건을 만족하는/.test(h.el('swerr').textContent) && h.el('swResCard').style.display === '' && h.el('swfilt').style.display === '', '모든 조합이 제외되면 제외 조건을 바꿀 칸이 보임', [h.el('swerr').textContent, h.el('swResCard').style.display]); }
    const q = fresh({ settings: { rules: [{ on: true, n: 40, up: '100', dn: '0', na: '30', nb: '200', nc: '1' }] } }); await q.ready(); await q.ev('sweep()'); q.el('swx').onclick(); await sleep(30); ok(q.el('swResCard').style.display === 'none' && q.el('swerr').textContent === '중단했습니다', '이전 결과가 없으면 결과 카드를 숨김');
  }
  {
    const p = fresh(); await p.ready(); const f = s => p.ev(s);
    ok(f('fmtPct(123.456)') === '12,345.6%' && f('fmtSigned(-0.04)') === '0.0' && f('fmtPct(NaN)') === '-' && f('fmtSigned(1234.56)') === '+1,234.6' && f('fmtSigned(-2)') === '-2.0' && f('fmtNum(-0.001,2)') === '0.00' && f('axNum(12345)') === '1.2만' && f('axNum(999)') === '999', '숫자 표기');
    p.ev("goTab('sw')"); p.ev("goTab('sw')"); p.ev("goTab('def')"); ok(p.ev('history.list.map(x=>x.t).join()') === 'bt,sw,def', '탭 방문 기록(같은 탭은 쌓지 않음)', p.ev('history.list')); p.ev("onPop({state:{t:'sw'}})"); ok(p.ev('curTab') === 'sw' && p.ev('history.list.length') === 3, '뒤로 가기는 이전 탭을 엶');
    p.ls.set('mabt_auto_day', '2026-12-22'); p.ls.set('mabt_auto_day', p.ev('lastClosed()')); let q = open({ M: p.M, now: '2026-12-23T22:30:00Z', ls: p.ls, idb: p.idb }); await sleep(40); ok(q.ev('curTab') === 'sw' && !q.ev('window._last'), '다시 열면 마지막 탭, 같은 날이면 자동 실행하지 않음');
    q.ev("goTab('bt')"); const e0 = q.el('emptyBt').style.display; await q.ev('userRun()'); ok(e0 === '' && q.el('emptyBt').style.display === 'none', '결과가 없으면 안내 카드, 결과가 나오면 숨김');
    { const r = open({ M: p.M, now: '2026-12-23T22:30:00Z', ls: p.ls, idb: p.idb }); await sleep(40); r.M.slow = { QQQ: 30, TECL: 30, TQQQ: 30 }; r.ev('pxMem.clear()'); [...r.ls.keys()].filter(k => /px_v4/.test(k)).forEach(k => r.ls.delete(k)); r.el('altlist').value = 'SHY'; const c = r.ev('recommend()'); r.ev('run()'); await c; r.M.slow = null; ok(r.ev('!!window._altData') && !/실패/.test(r.el('recmsg').textContent), '방어 ETF 찾기의 첫 실행이 다른 실행에 밀려도 계속함', r.el('recmsg').textContent); }
    let to = ''; q.el('tabTop').scrollIntoView = () => { to = 'tabs'; }; q.el('err').scrollIntoView = () => { to = 'err'; }; await q.ev('userRun()'); const t1 = to; to = ''; await q.ev('run()'); const t2 = to; q.el('s').value = ''; const last = q.ev('_last'); await q.ev('userRun()'); ok(t1 === 'tabs' && t2 === '' && to === 'err' && q.ev('_last') === last && q.el('oldRes').style.display === '', '실행 뒤 결과로, 오류면 오류로 이동하고 이전 결과를 표시', [t1, t2, to]);
    ok(/~/.test(p.el('sumnote').textContent) && !/colspan/.test(p.el('sum').innerHTML), '요약 설명은 표 밖에 있음');
    const w = 400; p.ev(`draw(..._last);pickAt('cv',200,${w});draw(..._last)`); const inf = p.el('cvInfo').innerHTML, i = p.ev('PICK.cv'); ok(inf.includes(p.ev(`_last[1][${i}]`)) && inf.includes(p.ev(`fmtNum(_last[0][0].e[${i}])`)), '차트를 누르면 그 날짜의 값', inf); p.ev('run()'); await p.ev('runP'); ok(!/<b>20/.test(p.el('cvInfo').textContent) && p.ev('PICK.cv') === undefined, '다시 실행하면 지움');
  }
  {
    const p = fresh({ settings: { rules: [{ on: true, n: 5, up: '100', dn: '0', fu: 'o', fd: 'o' }] } }); await p.ready(); const T = p.ev('_last[2].trades.length'), rows = () => (p.el('trd2').innerHTML.match(/<tr/g) || []).length - 1; const a = rows(), top = p.el('trd2').innerHTML; p.el('trAll').onclick();
    ok(T > 100 && a === 100 && rows() === T && p.el('trMore').innerHTML === '' && top.split('</tr>')[1].includes(p.ev("(t=>kst(_last[1][t.i],t.fill==='o'?'o':'c',1))(_last[2].trades.at(-1))")), '거래표: 최근 거래부터 100건, [전부 보기]로 전부', [T, a, rows()]);
    p.ev("renderSigs({sigs:[{si:0,day:1,d:1,t:1,label:'이평1 5일↑ → 100% (시가)',fill:'o',st:'x',w0:0},{si:2,day:3,d:1,t:0,label:'이평1 5일↓ → 0% (종가)',fill:'c',st:'p'}],trades:[{si:0,i:1,asset:'X',fill:'c'}],now:null},['2026-12-21','2026-12-22','2026-12-23'],[0,1,1])"); const h = p.el('sigBox').innerHTML;
    ok(/오전 6:00 종가 <span class="by">매수/.test(h) && !/시가 <span/.test(h), '시가 주문이 종가로 체결되면 최근 신호도 종가와 종가 시각', h); ok((h.match(/휴장이면 다음 거래일/g) || []).length === 1, '예정 체결에만 휴장 안내');
  }
  }
  console.log('9) 하루 가격 범위(TR) 서버 변환');
  {
    const res = { timestamp: [0, 1, 2, 3, 4].map(i => Date.parse('2026-12-07T14:30:00Z') / 1000 + i * 86400), indicators: { quote: [{ close: [100, 100, null, 110, 100], high: [101, 103, 999, null, 104], low: [99, 99, 1, 0, 101] }] } };
    const r = spawnSync('python3', ['-B', '-c', 'import sys,json;sys.path.insert(0,sys.argv[1])\nimport server_20261030 as s\nprint(json.dumps(s.to_tr(json.loads(sys.argv[2]))))', DIR, JSON.stringify(res)], { encoding: 'utf8', timeout: 20000 });
    if (r.error) console.log('  - python3 이 없어 건너뜀'); else { const [o, k] = JSON.parse(r.stdout || '[[],""]'); ok(k === 'tr' && o.length === 3 && near(o[0][1], .04) && near(o[1][1], .1) && near(o[2][1], 10 / 110) && o[0][0] === '2026-12-08', '범위 비율, 종가 없는 날 제외, 고저가 없으면 종가로 계산', r.stdout + r.stderr); }
  }
  console.log(bad ? `\n실패 ${bad} / ${n}` : `\n모든 캐시·화면 로직 검사 통과 (${n}개)`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('테스트 오류', e.stack); process.exit(2); });

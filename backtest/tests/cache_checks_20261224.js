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
  const g2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : (...a) => { if (k === 'fillText') texts.push(String(a[0])); if (k === 'lineTo' || k === 'moveTo') pts.push(a); }, set: (t, k, v) => (t[k] = v, true) }), texts = [], pts = [];
  const mk = id => {
    const m = new RegExp(`<(input|select)([^>]*\\bid="${id}"[^>]*)>(?:\\s*<option value="([^"]*)")?`).exec(HTML), at = m ? m[2] : '';
    return { id, value: m ? (m[1] === 'select' ? m[3] : (/\bvalue="([^"]*)"/.exec(at) || [, ''])[1]) : '', checked: /\bchecked\b/.test(at), style: {}, dataset: {}, innerHTML: '', textContent: '', rows: [], clientWidth: 400, clientHeight: 300, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getContext: () => g2d, scrollIntoView() {}, closest: () => null, appendChild() {}, remove() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }), click() { this.onclick && this.onclick(); } };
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
      const sym = decodeURIComponent(m[1]); M.calls.push({ sym, s: m[2], e: m[3] }); if (M.fail) throw Error('네트워크 끊김');
      return { json: async () => JSON.parse(JSON.stringify(M.empty ? [] : M.rows(sym, m[2], m[3]))), headers: { get: () => 'adj' } };
    },
    Date: FDate, performance, console, setTimeout: (f, ms) => setTimeout(f, Math.min(ms || 0, 5)), clearTimeout, setInterval: () => 0, clearInterval() {}, navigator: { hardwareConcurrency: 3 }, devicePixelRatio: 1, getComputedStyle: () => ({ color: '#000', getPropertyValue: () => '#ccc' }),
    addEventListener() {}, Blob: class { constructor(p) { this.t = p.join(''); } }, URL: { createObjectURL: b => 'blob:' + (blobs.push(b.t) - 1), revokeObjectURL() {} }, Worker: FWorker, requestAnimationFrame: f => setTimeout(f, 0),
  };
  if (android) G.AndroidApp = { setAlert: j => { sent.push(j); return '저장'; }, testAlert() {}, appVersion: () => '1' };
  G.window = G.self = G.globalThis = G; vm.createContext(G);
  vm.runInContext(ENG, G); vm.runInContext(INLINE, G); vm.runInContext('drawHeat=(rows,meta)=>{window._swrows=rows;window._swmeta=meta}', G); // 히트맵은 그림만 그리므로 생략
  const P = { M, clock, els, ls, idb, sent, texts, pts, ev: s => vm.runInContext(s, G), el: id => G.document.getElementById(id), set: t => { clock.t = Date.parse(t); }, add: ms => { clock.t += ms; },
    calls: sym => M.calls.filter(c => c.sym === sym).length, px: s => JSON.parse(ls.get('mabt_px_v4|' + s) || 'null') };
  P.ready = async () => { await until(() => G._last || P.el('err').textContent, '첫 자동 실행'); await sleep(60); };
  return P;
}
const MIN = 6e4, HR = 36e5, R1 = [{ on: true, n: 40, up: '100', dn: '0' }, { on: true, n: 120, up: '100', dn: '' }];
const fresh = (o = {}) => open({ M: market(), now: '2026-12-23T22:00:00Z', settings: { rules: R1 }, ...o }); // 수 17:00 ET

(async () => {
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
    ok(/ALLN[^<]*시가 없음: 종가로 체결/.test(p.el('chk').innerHTML), '시가가 모두 null 이면 데이터 점검에 안내');
    p.el('alt').value = 'GLD,TLT'; await p.ev('run()'); const a = p.ev('_last[0][0].st.tot'); await p.ev('sweep()'); await until(() => /^완료/.test(p.el('swinfo').textContent), '바구니 스윕'); ok(!p.el('err').textContent && near(a, p.ev('_swrows[0].tot')), '방어 ETF 2개 바구니: run = sweep');
  }
  {
    const p = fresh(); await p.ready(); p.ev("var _c=compactRows([['2026-12-21',1,1],['2026-12-22',2,2]]);liteCover.set('LC',{rf:'2014-01-02',rt:'2026-12-22',cu:'2026-12-23',ct:Date.now(),d:_c.d,p:_c.p,o:null})");
    await p.ev("load('LC','2014-01-02','2026-12-23')"); ok(p.calls('LC') === 0, '메모리 캐시도 20분 간격 적용');
    await p.ev("load('LC','2014-01-02','2026-12-23',true)"); ok(p.calls('LC') === 1, '시가가 필요하면 시가 없는 메모리 캐시를 쓰지 않음');
    p.el('altlist').value = 'SHY'; await p.ev('altScan()'); const l = p.ev("liteCover.get('SHY')"); ok(l.rt === '2026-12-22' && l.cu === '2026-12-23' && l.o, '스캔의 메모리 캐시: rt=실제 마지막 봉', { rt: l.rt, cu: l.cu });
  }

  console.log('4-2) 지표 교체(이평선·ROC·HV)와 HV 비중조절: run = sweep = prepScan');
  {
    const HVON = { hvon: true, hvt: '150', hvn: '5', hvl: '3', hvs: '20' };
    const cases = { 'ROC': [{ rules: [{ on: true, ty: 'roc', n: 100, up: '100', dn: '0' }] }], 'HV 기준 돌파': [{ rules: [{ on: true, ty: 'hv', th: '69', n: 20, up: '0', dn: '100' }] }],
      'ROC + HV 비중조절': [{ rules: [{ on: true, ty: 'roc', n: 100, up: '100', dn: '0' }], ...HVON, hvs: '5' }, 1], '이평선 + ROC + HV 비중조절(시가·지연)': [{ rules: [{ on: true, n: 40, up: '100', dn: '0', fu: 'o', dd: '2' }, { on: true, ty: 'roc', n: 120, up: '70', dn: '' }], ...HVON, hvs: '10' }, 1] };
    for (const [nm, c] of Object.entries(cases)) {
      const p = fresh({ settings: c[0] }); await p.ready(); const r = await three(p, 'GLD'); ok(r.same, nm + ': 세 경로가 같음', r); p.el('alt').value = ''; await p.ev('run()');
      const T = p.ev('_last[2].trades.map(t=>t.rule)'), box = p.el('sigBox').innerHTML; ok(T.length > 3 && !p.el('err').textContent, nm + ': 체결 있음', T.length);
      ok(!!c[1] === /오늘 목표 비중 \d+%/.test(box) && !!c[1] === T.some(t => /^HV 비중조절 → \d+%/.test(t)), nm + ': 목표 비중·비중조절 체결 표시', box.slice(0, 200)); }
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
    ok(/⚠ 미납 세금 \d/.test(q.el('sum').innerHTML) && /미납 세금\(자산 부족 이월\)/.test(q.el('pnl').innerHTML), '요약표와 손익표에 미납 세금 표시');
    q.texts.length = q.pts.length = 0; q.ev('draw(..._last)'); ok(q.texts.some(t => /선형 축/.test(t)) && q.pts.every(a => a.every(Number.isFinite)), '0 이하 값이 있으면 선형 축으로 그리고 안내');
    p.texts.length = 0; p.ev('draw(..._last)'); ok(!p.texts.some(t => /선형 축/.test(t)) && !/미납/.test(p.el('sum').innerHTML), '정상 결과에는 경고·안내 없음');
  }

  console.log('6) 알림 설정 v:3');
  {
    const p = fresh({ android: true, settings: { alt: 'shy, GLD,SHY', rules: [{ on: true, n: 200, up: '100', dn: '' }, { on: true, n: 137, up: '66.7', dn: '33.5', fd: 'o', dd: '3' }, { on: true, n: 137, up: '50', dn: '0' }, { on: false, n: 10, up: '1', dn: '1' }, { on: true, ty: 'hv', th: '25', n: 20, up: '0', dn: '100' }], hvon: true, hvs: '15' } }); await p.ready();
    p.el('alOn').checked = true; p.sent.length = 0; p.ev('alPush()'); const c = JSON.parse(p.sent[0]);
    ok(c.v === 3 && c.on === true && c.alt === 'SHY+GLD' && c.sig === 'QQQ' && c.trd === 'TECL' && c.delay === 1, '공통 항목', c);
    ok(c.rules.map(r => r.k + ':' + r.n).join() === '5:20,2:137,3:137,1:200', '우선순위 순서와 규칙 번호 k', c.rules);
    ok(c.rules[1].dn === 33.5 && c.rules[1].up === 66.7 && c.rules[1].fd === 'o' && c.rules[1].dd === 3 && c.rules[3].dn === -1, '소수 비율 유지, 빈 값은 -1');
    ok(c.rules[0].ty === 'hv' && near(c.rules[0].th, .25) && c.rules[1].ty === 'ma' && c.hv.n === 20 && near(c.hv.vol, .5) && c.hv.lev === 3 && near(c.hv.step, .15) && c.hv.init === 1 && c.hv.s === '2014-01-02', '지표 종류·HV 기준값·비중조절 항목', c);
    ok(c.rules.every(r => Object.keys(r).join() === 'k,ty,n,th,up,dn,du,dd,fu,fd'), '규칙 필드 이름');
    const no = (f, re, m) => { p.sent.length = 0; f(); p.ev('alPush()'); ok(p.sent.length === 0 && re.test(p.el('alSt').textContent), m, p.el('alSt').textContent); };
    no(() => { p.el('hvt').value = ''; }, /HV 비중조절/, 'HV 비중조절 값이 비면 저장하지 않음'); p.el('hvt').value = '50';
    no(() => p.ev("RULES[0].n='20.5'"), /정수/, '이평 기간이 정수가 아니면 저장하지 않음');
    p.el('alOn').checked = false; p.sent.length = 0; p.ev('alPush()'); ok(p.sent.length === 1 && JSON.parse(p.sent[0]).on === false, '알림 끄기는 입력 오류가 있어도 전달됨');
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
  console.log(bad ? `\n실패 ${bad} / ${n}` : `\n모든 캐시·화면 로직 검사 통과 (${n}개)`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('테스트 오류', e.stack); process.exit(2); });

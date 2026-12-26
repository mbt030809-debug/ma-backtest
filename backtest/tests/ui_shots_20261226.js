// 화면 찍기(Playwright + 모의 서버): BASE=http://localhost:8190 OUT=shots node backtest/tests/ui_shots_20261226.js
// 깃허브 Actions 의 ui-check(수동 실행)에서 사용. 폰에서는 Playwright 를 쓸 수 없어 배포 전 모양을 여기서 확인한다
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const BASE = process.env.BASE || 'http://localhost:8190', OUT = process.env.OUT || 'shots';
const SET = { sig: '^NDX', trd: 'TQQQ', cmp: 'TQQQ', s: '2003-08-01', init: '100', cash: '0', delay: '1', tax: '22', fee: '0.08', alt: 'IEF', bkon: true, bky: 'atr', bkn: '160', bkt: '3.3', bkd: '1', hvon: false, pkon: false,
  rules: JSON.stringify([{ on: true, ty: 'ma', n: '180', up: '100', dn: '0', du: '2', dd: '1' }, { on: true, ty: 'ma', n: '455', up: '100', dn: '', du: '1', dd: '1' }]) };
// 시세(모의: 2000년부터)가 이평 600일보다 짧은 시작일
const LATE = { s: '2001-01-02', alt: '', rules: JSON.stringify([{ on: true, ty: 'ma', n: '600', up: '100', dn: '0', du: '1', dd: '1' }]) };
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); const br = await chromium.launch(); let bad = 0;
  for (const [name, width, colorScheme, all, more] of [['475-dark', 475, 'dark'], ['360-dark', 360, 'dark'], ['475-light', 475, 'light'], ['475-open', 475, 'dark', 1], ['475-late', 475, 'dark', 0, LATE]]) {
    const cx = await br.newContext({ viewport: { width, height: 751 }, deviceScaleFactor: 1.5, colorScheme, locale: 'ko-KR', timezoneId: 'Asia/Seoul' }), p = await cx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(s => { if (!localStorage.getItem('mabt_settings_v1')) localStorage.setItem('mabt_settings_v1', s); }, JSON.stringify({ ...SET, ...more }));
    // 모의 서버는 요청한 날부터 시세를 주므로, 실제처럼 첫 날짜를 정해 준다
    if (more) await p.route('**/api/prices*', async r => { const q = new URL(r.request().url()).searchParams, res = await r.fetch(), b = await res.json(), f = q.get('symbol') === 'TQQQ' ? '2010-02-11' : '2000-01-03'; await r.fulfill({ response: res, json: Array.isArray(b) ? b.filter(x => x[0] >= f) : b }); });
    await p.goto(BASE); await p.waitForFunction(() => window._last, null, { polling: 300, timeout: 40000 }); await p.waitForTimeout(700);
    await p.addStyleTag({ content: '.runbar{position:static!important}.tabs{position:static!important}' });
    if (all) { await p.evaluate(() => { for (const [i, v] of [['bna', '100'], ['bnb', '200'], ['bnc', '20'], ['bts', '3-3.6/0.3']]) document.getElementById(i).value = v; save(); document.querySelectorAll('#cfgBox details,#resSec details').forEach(d => d.open = true); document.querySelectorAll('#rulesBox [data-x]').forEach(b => b.click()); }); await p.waitForTimeout(400); }
    const m = await p.evaluate(() => { const v = e => e.offsetParent !== null, h = i => Math.round(document.getElementById(i).getBoundingClientRect().height); return { 가로넘침: document.documentElement.scrollWidth - innerWidth, 설정창: h('cfgBox'), 결과: h('resSec'), 시작일: document.getElementById('s').value, 안내: document.getElementById('sNote').textContent, 첫날: window._last[1][0], 규칙첫줄: [...document.querySelectorAll('#rulesBox .r1')].map(e => Math.round(e.getBoundingClientRect().height)), 잘린글자: [...document.querySelectorAll('#cfgBox .f>span,#cfgBox b,#cfgBox small,.nw>span,.kpi b,#state b,.tabs button')].filter(e => v(e) && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.slice(0, 24)) }; });
    console.log(name, JSON.stringify(m), errs.length ? 'JS 오류 ' + errs.slice(0, 3) : ''); if (errs.length || m.가로넘침 > 0) bad++;
    await p.locator('#cfgBox').screenshot({ path: path.join(OUT, name + '-settings.png') }); await p.locator('#resSec').screenshot({ path: path.join(OUT, name + '-result.png') });
    if (name === '475-dark') { await p.evaluate(() => document.getElementById('tabTop').scrollIntoView()); await p.screenshot({ path: path.join(OUT, name + '-screen.png') }); }
    if (name === '475-dark') { // 실제 화면 그대로(고정 줄 포함): 어느 위치에서든 실행 단추가 가려지지 않음
      const q = await cx.newPage(); await q.goto(BASE); await q.waitForTimeout(500); await q.click('#run'); /* 자동 실행은 하루 한 번이라 직접 누른다 */ await q.waitForFunction(() => window._last, null, { polling: 300, timeout: 40000 });
      
      const hid = await q.evaluate(async () => { const r = []; for (let y = 0; y <= document.documentElement.scrollHeight - innerHeight; y += 20) { scrollTo(0, y); await new Promise(requestAnimationFrame); const b = document.getElementById('run').getBoundingClientRect(); if (b.bottom <= 60 || b.top >= innerHeight) continue; const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); if (!e || e.id !== 'run') r.push(y); } scrollTo(0, 0); return r; });
      await q.screenshot({ path: path.join(OUT, name + '-top.png') }); console.log('실행 단추가 가려지는 위치', hid); if (hid.length) { bad++; console.log('✗ 실행 단추'); } await q.close();
    }
    if (name === '475-dark') { // 이평선 투표: 한 번에 설정하고 찬성률이 보이는지
      const q = await cx.newPage(); await q.goto(BASE); await q.waitForTimeout(500); await q.evaluate(() => { document.getElementById('cfgBox').open = true; window._last = null; }); await q.click('#voteSet'); await q.waitForFunction(() => window._last, null, { polling: 300, timeout: 40000 }); await q.waitForTimeout(400);
      const r = await q.evaluate(() => [document.getElementById('state').textContent, document.getElementById('err').textContent, document.documentElement.scrollWidth - innerWidth]); console.log('투표', r); if (!/찬성률/.test(r[0]) || r[1] || r[2] > 0) { bad++; console.log('✗ 투표 화면'); }
      await q.locator('#cfgBox').screenshot({ path: path.join(OUT, name + '-vote-settings.png') }); await q.evaluate(() => document.getElementById('tabTop').scrollIntoView()); await q.screenshot({ path: path.join(OUT, name + '-vote.png') });
      await q.click('#tabs button[data-t="sw"]'); await q.click('#sw'); await q.waitForFunction(() => /완료/.test(document.getElementById('swinfo').textContent), null, { polling: 300, timeout: 60000 }); await q.waitForTimeout(500); await q.locator('#tab-sw').screenshot({ path: path.join(OUT, name + '-vote-sweep.png') }); await q.evaluate(() => doUndo && localStorage.clear()); await q.close();
    }
    if (all) { await p.click('#tabs button[data-t="sw"]'); await p.click('#sw'); await p.waitForFunction(() => /완료/.test(document.getElementById('swinfo').textContent), null, { polling: 300, timeout: 60000 }); await p.waitForTimeout(600); await p.locator('#tab-sw').screenshot({ path: path.join(OUT, name + '-sweep.png') }); }
    if (more) { // 스위치를 누르기만 해도 시작일이 바뀌는지
      const v = () => p.evaluate(() => [document.getElementById('s').value, window._last[1][0], document.getElementById('sNote').textContent]), flip = async () => { await p.evaluate(() => { document.querySelector('#cfgBox .more').open = true; window._last = null; }); await p.click('#synon'); await p.waitForFunction(() => window._last, null, { polling: 200, timeout: 30000 }); await p.waitForTimeout(500); return v(); };
      const on = await v(), off = await flip(); await p.locator('#cfgBox').screenshot({ path: path.join(OUT, name + '-off.png') }); const on2 = await flip(); const tr = []; for (const n of ['100', '600']) { await p.fill('#rulesBox [data-f="n"]', n); await p.press('#rulesBox [data-f="n"]', 'Tab'); await p.waitForTimeout(1500); tr.push(await v()); }
      console.log('이평 100·600 입력(실행 안 함)', tr.map(x => x[0])); if (!(tr[0][0] === '2001-01-02' && tr[1][0] === on[0])) { bad++; console.log('✗ 실행 없이 바뀜'); }
      console.log('추정 켬', on, '\n추정 끔', off, '\n다시 켬', on2);
      if (!(on[0] === on[1] && on[0] > '2002' && on[0] < '2003' && off[0] === '2010-02-11' && off[1] === off[0] && on2[0] === on[0])) { bad++; console.log('✗ 시작일 기준'); }
    }
    await cx.close();
  }
  await br.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e.stack); process.exit(2); });

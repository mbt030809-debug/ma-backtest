// 화면 찍기(Playwright + 모의 서버): BASE=http://localhost:8190 OUT=shots node backtest/tests/ui_shots_20261226.js
// 깃허브 Actions 의 ui-check(수동 실행)에서 사용. 폰에서는 Playwright 를 쓸 수 없어 배포 전 모양을 여기서 확인한다
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const BASE = process.env.BASE || 'http://localhost:8190', OUT = process.env.OUT || 'shots';
const SET = { sig: '^NDX', trd: 'TQQQ', cmp: 'TQQQ', s: '2003-08-01', init: '100', cash: '0', delay: '1', tax: '22', fee: '0.08', alt: 'IEF', bkon: true, bky: 'atr', bkn: '160', bkt: '3.3', bkd: '1', hvon: false, pkon: false,
  rules: JSON.stringify([{ on: true, ty: 'ma', n: '180', up: '100', dn: '0', du: '2', dd: '1' }, { on: true, ty: 'ma', n: '455', up: '100', dn: '', du: '1', dd: '1' }]) };
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); const br = await chromium.launch(); let bad = 0;
  for (const [name, width, colorScheme, all] of [['475-dark', 475, 'dark'], ['360-dark', 360, 'dark'], ['475-light', 475, 'light'], ['475-open', 475, 'dark', 1]]) {
    const cx = await br.newContext({ viewport: { width, height: 751 }, deviceScaleFactor: 1.5, colorScheme, locale: 'ko-KR', timezoneId: 'Asia/Seoul' }), p = await cx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(s => { if (!localStorage.getItem('mabt_settings_v1')) localStorage.setItem('mabt_settings_v1', s); }, JSON.stringify(SET));
    await p.goto(BASE); await p.waitForFunction(() => window._last, null, { polling: 300, timeout: 40000 }); await p.waitForTimeout(700);
    await p.addStyleTag({ content: '.runbar{position:static!important}.tabs{position:static!important}' });
    if (all) { await p.evaluate(() => { for (const i of ['hvon', 'pkon']) { document.getElementById(i).checked = true; } save(); document.querySelectorAll('#cfgBox details,#resSec details').forEach(d => d.open = true); document.querySelectorAll('#rulesBox [data-x]').forEach(b => b.click()); }); await p.waitForTimeout(400); }
    const m = await p.evaluate(() => { const v = e => e.offsetParent !== null, h = i => Math.round(document.getElementById(i).getBoundingClientRect().height); return { 가로넘침: document.documentElement.scrollWidth - innerWidth, 설정창: h('cfgBox'), 결과: h('resSec'), 규칙첫줄: [...document.querySelectorAll('#rulesBox .r1')].map(e => Math.round(e.getBoundingClientRect().height)), 잘린글자: [...document.querySelectorAll('#cfgBox .f>span,#cfgBox b,#cfgBox small,.nw>span,.kpi b,#state b,.tabs button')].filter(e => v(e) && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.slice(0, 24)) }; });
    console.log(name, JSON.stringify(m), errs.length ? 'JS 오류 ' + errs.slice(0, 3) : ''); if (errs.length || m.가로넘침 > 0) bad++;
    await p.locator('#cfgBox').screenshot({ path: path.join(OUT, name + '-settings.png') }); await p.locator('#resSec').screenshot({ path: path.join(OUT, name + '-result.png') });
    if (name === '475-dark') { await p.evaluate(() => document.getElementById('tabTop').scrollIntoView()); await p.screenshot({ path: path.join(OUT, name + '-screen.png') }); }
    await cx.close();
  }
  await br.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e.stack); process.exit(2); });

// 화면 코드의 정적 검사 (node 만 사용): 겹치는 id, 두 테마의 색 대비, 최소 글자 크기, 차트 최소·최대 계산, 화면 용어
// 실행: node backtest/tests/ui_static_checks_20261225.js
const fs = require('fs'), path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index_20261030.html'), 'utf8');
let n = 0, bad = 0;
const ok = (c, m, x) => { n++; console.log((c ? '  ✓ ' : '  ✗ ') + m + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); if (!c) bad++; };
const CSS = /<style>([\s\S]*?)<\/style>/.exec(HTML)[1], JS = /<script>\n([\s\S]*)<\/script>/.exec(HTML)[1], BODY = HTML.slice(HTML.indexOf('<body>'), HTML.indexOf('<script'));

console.log('1) 겹치는 id');
{
  const seen = {}; for (const m of HTML.matchAll(/\bid=\\?"([^"\\$]+)\\?"/g)) seen[m[1]] = (seen[m[1]] || 0) + 1;
  const dup = Object.keys(seen).filter(k => seen[k] > 1); ok(Object.keys(seen).length > 80 && !dup.length, `id ${Object.keys(seen).length}개가 모두 다름`, dup);
  const used = new Set([...JS.matchAll(/\$\('([\w]+)'\)/g)].map(m => m[1])), miss = [...used].filter(i => !seen[i]); ok(!miss.length, '코드가 찾는 id 가 모두 있음', miss);
  ok((HTML.match(/<script>/g) || []).length === 1, '인라인 스크립트는 한 개');
}

console.log('2) 두 테마의 색 대비');
const tok = s => Object.fromEntries([...s.matchAll(/--([\w]+):(#[0-9a-f]{6})\b/gi)].map(m => [m[1], m[2]]));
{
  const di = CSS.indexOf('@media(prefers-color-scheme:dark)'), light = tok(CSS.slice(0, di)), dark = tok(CSS.slice(di, CSS.indexOf('}}', di)));
  const L = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const cr = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const text = [['fg', 'card'], ['fg', 'bg'], ['fg', 'acs'], ['mut', 'card'], ['mut', 'bg'], ['mut', 'acs'], ['link', 'card'], ['link', 'acs'], ['up', 'card'], ['up', 'acs'], ['down', 'card'], ['down', 'acs'], ['ok', 'card'], ['ok', 'acs'], ['err', 'card'], ['warnfg', 'warnbg'], ['warnfg', 'acs'], ['onac', 'ac']];
  const line = [['ctl', 'card'], ['ctl', 'bg'], ['ac', 'card'], ...[1, 2, 3, 4, 5, 6].map(i => ['l' + i, 'card']), ...[1, 2, 3, 4, 5, 6, 7, 8].map(i => ['k' + i, 'card']), ['p0', 'card'], ['p1', 'card']];
  ok(Object.keys(light).sort().join() === Object.keys(dark).sort().join(), '두 테마의 색 토큰 이름이 같음');
  for (const [nm, T] of [['밝은 테마', light], ['어두운 테마', dark]]) for (const [what, list, min] of [['글자 4.5 이상', text, 4.5], ['선·테두리 3.0 이상', line, 3]]) {
    const low = list.filter(([a, b]) => !T[a] || !T[b] || cr(T[a], T[b]) < min).map(([a, b]) => `${a}/${b} ${T[a] && T[b] ? cr(T[a], T[b]).toFixed(2) : '없음'}`); ok(!low.length, `${nm}: ${what} (${list.length}쌍)`, low);
  }
  const hue = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), M = Math.max(r, g, b), d = M - Math.min(r, g, b); return 60 * (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4); };
  for (const [nm, T] of [['밝은 테마', light], ['어두운 테마', dark]]) ok(Math.abs(hue(T.p0) - hue(T.p1)) < 12 && cr(T.p1, T.card) > 2 * cr(T.p0, T.card) && !T.p2, `${nm}: 하락 점수는 한 색이고 높을수록 뚜렷함`, [hue(T.p0), hue(T.p1), cr(T.p0, T.card), cr(T.p1, T.card)]);
  const heat = /PAL=|shape=|strokeStyle='#111'/, fixed = JS.split('\n').filter(l => /['":]#[0-9a-f]{3,6}\b/i.test(l) && !heat.test(l)); ok(!fixed.length, '스크립트에 고정 색이 없음(히트맵 제외)', fixed.map(l => l.slice(0, 80)));
}

console.log('3) 테마 선언·글자 크기');
ok(/:root\{[^}]*color-scheme:light dark/.test(CSS) && /<meta name="color-scheme" content="light dark">/.test(HTML), 'color-scheme 선언');
{
  const noCanvas = JS.replace(/g\.font='[^']*'/g, ''), small = [...(CSS + BODY + noCanvas).matchAll(/(?:font(?:-size)?:[^;"'}]*?|--f\w:)\b(\d+(?:\.\d+)?)px/g)].filter(m => +m[1] < 12).map(m => m[0]); ok(!small.length, '12px 보다 작은 글자가 없음(캔버스 제외)', small);
}

console.log('4) 차트 함수');
for (const [a, b] of [['function draw(', '\nconst rsx='], ['function lineChart(', '\nfunction alignSeries('], ['function drawHeat(', '\naddEventListener(']]) {
  const i = JS.indexOf(a), s = JS.slice(i, JS.indexOf(b, i)); ok(i > 0 && s.length > 500 && !/Math\.(min|max)\(\.\.\./.test(s) && /extent\(/.test(s), a.slice(9, -1) + ': 배열을 펼치지 않고 최소·최대 계산');
}

console.log('5) 화면 용어');
{
  // 주석을 뺀 코드와 본문에서 옛 용어를 찾는다
  const code = JS.split('\n').map(l => /^\s*\/\//.test(l) ? '' : l.replace(/\s\/\/ .*$/, '').replace(/\/\*.*?\*\//g, '')).join('\n');
  for (const w of ['스윕', '방어자산', '보유형 제외', '기준 지표', '시세 캐시', '매수 점수']) ok(!BODY.includes(w) && !code.includes(w), `'${w}' 가 화면 문구에 없음`, (BODY + code).split('\n').filter(l => l.includes(w)).map(l => l.slice(Math.max(0, l.indexOf(w) - 40), l.indexOf(w) + 30)));
}
console.log(bad ? `\n실패 ${bad} / ${n}` : `\n모든 화면 정적 검사 통과 (${n}개)`); process.exit(bad ? 1 : 0);

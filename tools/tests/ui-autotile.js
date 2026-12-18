#!/usr/bin/env node
// ================================================================
//  자동 타일(47타일) UI 테스트 — 웹 모드 + Playwright · Chromium, 실제 마우스
//    사용: NODE_PATH=$(npm root -g) node tools/tests/ui-autotile.js [스크린샷을 남길 폴더]
//    시나리오: 새 프로젝트 → "풀" 레이어 → ◩ 자동 타일 (47) → 새 템플릿 그림(색 지정)으로 추가 → 사각형 · 펜으로 칠함
//      → 칸마다 이웃에 맞는 그림(가운데 · 변 · 바깥 모서리 · 안쪽 모서리 · 외톨이) · 지우면 이웃 칸도 다시 고름 → 저장 → 다시 열기
// ================================================================
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), { spawn } = require('child_process');
const env = require('./editor-env');
let chromium;
try { ({ chromium } = require('playwright')); } catch (_) { console.log('playwright 를 찾지 못했습니다 — NODE_PATH=$(npm root -g) node tools/tests/ui-autotile.js'); process.exit(2); }
const ROOT = path.join(__dirname, '..', '..');
const SHOTS = process.argv[2] ? path.resolve(process.argv[2]) : null;
const FILL = [0x3c, 0xa0, 0x50], EDGE = [0xe0, 0xd0, 0x90];   // 템플릿 색 (안 · 테두리)
const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdm-at-')), dir = path.join(tmp, 'proj');
  fs.mkdirSync(dir, { recursive: true });
  const ctx = env.load(), S = ctx.PDM.store; await S.createNew(dir, 'ui-autotile');
  const W = 12, H = 8, node = S.keys('node')[0];
  S.edit(node, '맵', r => { r.mode = 'handmade'; r.size = { w: W, h: H }; r.layers = { terrain: new Array(W * H).fill(1) }; r.objects = []; });
  await S.save();
  const port = 18100 + Math.floor(Math.random() * 800);
  const srv = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', '/'], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  const results = []; let fail = 0;
  const step = async (name, fn) => { try { const r = await fn(); results.push(`✓ ${name}${r ? `\n    ${r}` : ''}`); } catch (e) { fail++; results.push(`✗ ${name}\n    ${String(e.message || e).split('\n').slice(0, 6).join('\n    ')}`); } };
  const data = () => page.evaluate(k => JSON.parse(JSON.stringify(PDM.store.get(k).layers)), node);
  const world = () => page.evaluate(() => JSON.parse(JSON.stringify(PDM.store.get('world'))));
  const jclick = sel => page.evaluate(s => { const e = document.querySelector(s); if (!e) throw new Error('없음: ' + s); e.click(); }, sel);
  const btn = (text, scope = '.palette') => page.evaluate(([t, s]) => { const b = [...document.querySelectorAll(s + ' button')].find(e => e.textContent.trim().startsWith(t)); if (!b) throw new Error('버튼 없음: ' + t); b.click(); }, [text, scope]);
  const modalBtn = text => page.evaluate(t => { const ms = document.querySelectorAll('.modal'); const m = ms[ms.length - 1]; const b = [...m.querySelectorAll('.modal-foot button')].find(e => e.textContent.trim() === t); if (!b) throw new Error('창 버튼 없음: ' + t); b.click(); }, text);
  const tool = label => page.evaluate(l => { const b = [...document.querySelectorAll('.map-tools .tool')].find(e => e.textContent.includes(l)); if (!b) throw new Error('도구 없음 ' + l); b.click(); }, label);
  let cv;
  const geo = async () => { cv = await page.evaluate(() => { const r = document.querySelector('.map-scroll canvas').getBoundingClientRect(); return [r.left, r.top, r.width]; }); };
  const at = (x, y) => { const s = cv[2] / (W + 6); return [cv[0] + (x + 3.5) * s, cv[1] + (y + 3.5) * s]; };
  const drag = async (a, b) => { await page.mouse.move(...at(...a)); await page.mouse.down(); await page.mouse.move(...at(...b), { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(200); };
  /** 맵 캔버스에서 칸 (x, y) 안의 점 (dx, dy = 0..1) 색 */
  const pixel = (x, y, dx = .5, dy = .5) => page.evaluate(([x, y, W, dx, dy]) => { const c = document.querySelector('.map-scroll canvas'), s = c.width / (W + 6), g = c.getContext('2d'); const d = g.getImageData(Math.floor((x + 3 + dx) * s), Math.floor((y + 3 + dy) * s), 1, 1).data; return [d[0], d[1], d[2]]; }, [x, y, W, dx, dy]);
  const near = (a, b, t = 20) => a.every((v, i) => Math.abs(v - b[i]) < t);
  const is = async (x, y, dx, dy, col, what) => { const p = await pixel(x, y, dx, dy); assert.ok(near(p, col), `${what}: 칸 (${x}, ${y}) 점 (${dx}, ${dy}) = ${p} (기대 ${col})`); };
  const shot = async name => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); await page.locator('.map-scroll').screenshot({ path: path.join(SHOTS, name) }); };
  let atId;
  try {
    await page.goto(`http://127.0.0.1:${port}${ROOT}/editor/renderer/index.html?project=${encodeURIComponent(dir)}`);
    await page.waitForFunction(() => window.PDM && PDM.store && PDM.store.isOpen && PDM.tabs.active, null, { timeout: 30000 });
    await page.evaluate(k => PDM.tabs.open(k), node); await page.waitForTimeout(800); await geo();
    await step('◩ 자동 타일 (47) → 새 템플릿 그림(색) · 이름 · 지형 → 레이어에 추가: 정의(autotile 47 · 묶음 칸) · 템플릿 PNG 128×96 저장 · 곧바로 고른 상태', async () => {
      await jclick('.lay-row[data-layer="grass"]');
      await btn('◩ 자동 타일 (47)'); await page.waitForSelector('.modal .lt-pick'); await page.waitForTimeout(150);
      const info0 = await page.evaluate(() => [...document.querySelectorAll('.modal .lt-import .hint')].pop().textContent);
      assert.ok(/8×6칸/.test(info0), info0);
      await page.evaluate(([f, e]) => { const set = (sel, v) => { const i = document.querySelector(sel); i.value = v; i.dispatchEvent(new Event('input')); }; set('.modal input[aria-label="템플릿 안쪽 색"]', f); set('.modal input[aria-label="템플릿 테두리 색"]', e); }, [hex(FILL), hex(EDGE)]);
      await page.fill('.modal input[aria-label="이름"]', '풀밭'); await page.fill('.modal input[aria-label="분류"]', '식생');
      await page.evaluate(() => { const c = document.querySelector('.modal input[type=checkbox]'); c.checked = false; });   // 그림 편집기는 열지 않음
      if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.locator('.modal').screenshot({ path: path.join(SHOTS, 'autotile-0-dialog.png') }); }
      await modalBtn('레이어에 추가'); await page.waitForTimeout(400);
      const w = await world(), t = w.userTiles.find(x => x.autotile === '47');
      assert.ok(t, '자동 타일 정의'); atId = t.id;
      assert.deepStrictEqual([t.name, t.x, t.y, t.size, t.category, t.terrain], ['풀밭', 0, 0, 16, '식생', -2]);
      assert.ok(/^assets\/tiles\/autotile_.+\.png$/.test(t.image), t.image);
      assert.ok(((w.tileLayers || []).find(l => l.id === 'grass') || {}).tiles.includes(t.id), '풀 레이어 목록');
      const dims = await page.evaluate(img => PDM.assets.load(img).then(i => [i.width, i.height]), t.image);
      assert.deepStrictEqual(dims, [128, 96]);
      const pal = await page.evaluate(id => { const c = document.querySelector(`.palette .lt-grid canvas[data-ut="${id}"]`); return c && c.classList.contains('on'); }, t.id);
      assert.ok(pal, '팔레트에서 골라져 있어야');
      return t.image;
    });
    await step('사각형으로 5×4 칠함 → 가운데 = 안쪽 색 · 변 = 테두리 띠 · 바깥 모서리 · 위 레이어 데이터는 타일 id 만', async () => {
      await tool('사각형'); await drag([1, 1], [5, 4]);
      const d = await data();
      assert.strictEqual(d.tiles.grass.filter(v => v === atId).length, 20);
      await is(3, 2, .5, .5, FILL, '가운데'); await is(3, 2, .05, .05, FILL, '가운데 모서리도 안쪽 (모두 이어짐)');
      await is(3, 1, .5, .05, EDGE, '위 변'); await is(3, 1, .5, .6, FILL, '위 변 칸 안쪽');
      await is(1, 2, .05, .5, EDGE, '왼쪽 변'); await is(5, 2, .95, .5, EDGE, '오른쪽 변'); await is(3, 4, .5, .95, EDGE, '아래 변');
      await is(1, 1, .05, .5, EDGE, '왼쪽 위 칸의 왼쪽'); await is(1, 1, .5, .05, EDGE, '왼쪽 위 칸의 위'); await is(1, 1, .7, .7, FILL, '왼쪽 위 칸의 안쪽');
      await shot('autotile-1-rect.png');
    });
    await step('지우개로 가운데 칸 하나 지움 → 이웃 8칸이 안쪽 모서리 · 변으로 다시 고름', async () => {
      await btn('레이어 지우개'); await tool('펜'); await btn('레이어 지우개');
      await drag([3, 2], [3, 2]);
      const d = await data(); assert.strictEqual(d.tiles.grass[2 * W + 3], '', '지운 칸');
      await is(3, 1, .5, .95, EDGE, '위 칸: 아래가 열림'); await is(2, 2, .95, .5, EDGE, '왼쪽 칸: 오른쪽이 열림');
      await is(2, 1, .95, .95, EDGE, '왼쪽 위 대각선 칸: 오른쪽 아래 안쪽 모서리'); await is(2, 1, .5, .5, FILL, '그 칸 가운데는 안쪽');
      await shot('autotile-2-hole.png');
    });
    await step('펜으로 떨어진 칸 · 가로 줄 → 외톨이 · 가로 이음 그림', async () => {
      await page.evaluate(id => document.querySelector(`.palette .lt-grid canvas[data-ut="${id}"]`).click(), atId); await tool('펜');
      await drag([8, 1], [8, 1]); await drag([7, 5], [10, 5]);
      await is(8, 1, .5, .05, EDGE, '외톨이 위'); await is(8, 1, .5, .95, EDGE, '외톨이 아래'); await is(8, 1, .05, .5, EDGE, '외톨이 왼쪽'); await is(8, 1, .5, .5, FILL, '외톨이 안');
      await is(8, 5, .05, .5, FILL, '가로 줄 가운데 칸: 왼쪽이 이어짐'); await is(8, 5, .5, .05, EDGE, '가로 줄: 위 변');
      await is(7, 5, .05, .5, EDGE, '줄 왼쪽 끝');
      await shot('autotile-3-pen.png');
    });
    await step('저장 → 다시 열기: 자동 타일 정의 · 칸 그대로', async () => {
      const saved = await data(), savedW = await world();
      await page.keyboard.press('Control+s'); await page.waitForTimeout(500);
      const files = await page.evaluate(() => JSON.parse(localStorage.getItem('pdmaker_web_overlay_v1') || '{}'));
      for (const [p, t] of Object.entries(files)) if (p.startsWith(dir) && typeof t === 'string' && !t.startsWith('data:')) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); }
      const c2 = env.load(); await c2.PDM.store.load(dir);
      const J = v => JSON.parse(JSON.stringify(v));
      assert.deepStrictEqual(J(c2.PDM.store.get('world')).userTiles, savedW.userTiles);
      assert.deepStrictEqual(J(c2.PDM.store.get(node).layers.tiles), saved.tiles);
      return `풀 ${saved.tiles.grass.filter(Boolean).length}칸`;
    });
    await step('페이지 오류 없음', async () => { assert.deepStrictEqual(errors, []); });
  } finally {
    await browser.close(); srv.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(results.join('\n'));
  console.log(`\n${results.length - fail} 통과 · ${fail} 실패`);
  process.exit(fail ? 1 : 0);
})();

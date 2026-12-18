#!/usr/bin/env node
// ================================================================
//  WFC 자동 생성 UI 테스트 (웹 모드 + Playwright · Chromium)
//    사용: NODE_PATH=$(npm root -g) node tools/tests/ui-wfc.js [--shots <폴더>]
//    맵 편집기 「자동 생성 › 🧩 WFC 로 맵 만들기…」 → 미리보기 · 구조 바꾸기 · 씨앗 → 적용 → 지형 · 계단 · 둘레 벽 → Ctrl+Z 로 되돌림
//    임시 폴더에 프로젝트를 만들고 python3 http.server 로 / 를 열어 씀 — 웹 모드는 저장을 브라우저 안에만 하므로 파일은 바뀌지 않음
// ================================================================
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), { spawn } = require('child_process');
const env = require('./editor-env');
let chromium;
try { ({ chromium } = require('playwright')); } catch (_) { console.log('playwright 를 찾지 못했습니다 — NODE_PATH=$(npm root -g) node tools/tests/ui-wfc.js'); process.exit(2); }
const ROOT = path.join(__dirname, '..', '..');
const shotsAt = process.argv.indexOf('--shots'), SHOTS = shotsAt > 0 ? process.argv[shotsAt + 1] : null;

async function makeProject(dir) {
  const ctx = env.load(), S = ctx.PDM.store;
  await S.createNew(dir, 'wfc-test');
  const W = 40, H = 28, T = new Array(W * H).fill(1);
  for (let x = 0; x < W; x++) { T[x] = 4; T[(H - 1) * W + x] = 4; } for (let y = 0; y < H; y++) { T[y * W] = 4; T[y * W + W - 1] = 4; }
  const node = S.keys('node')[0];
  S.edit(node, 'wfc', r => { r.mode = 'handmade'; r.size = { w: W, h: H }; r.layers = { terrain: T }; r.objects = []; });
  await S.save();
  return { node, W, H, T };
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdm-wfc-')), dir = path.join(tmp, 'proj'); fs.mkdirSync(dir);
  const P = await makeProject(dir);
  const port = 18000 + Math.floor(Math.random() * 1000);
  const srv = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', '/'], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const results = []; let fail = 0;
  const step = async (name, fn) => { try { const r = await fn(); results.push(`✓ ${name}${r ? `\n    ${r}` : ''}`); } catch (e) { fail++; results.push(`✗ ${name}\n    ${String(e.message || e).split('\n').join('\n    ')}`); } };
  const shot = async name => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
  try {
    await page.goto(`http://127.0.0.1:${port}${ROOT}/editor/renderer/index.html?project=${encodeURIComponent(dir)}`);
    await page.waitForFunction(() => window.PDM && PDM.store && PDM.store.isOpen, null, { timeout: 30000 });
    await page.waitForFunction(() => PDM.tabs.active, null, { timeout: 30000 });
    await page.waitForTimeout(500);
    await page.evaluate(k => PDM.tabs.open(k), P.node);
    await page.waitForFunction(k => PDM.tabs.active === k && document.querySelector('.map-scroll canvas'), P.node, { timeout: 15000 });
    await page.waitForTimeout(400);
    const terrain = () => page.evaluate(k => PDM.store.get(k).layers.terrain.slice(), P.node);
    const modalInfo = () => page.evaluate(() => { const m = document.querySelector('.modal'); return m ? m.querySelector('.modal-body .hint:nth-last-of-type(2)').textContent : null; });

    await step('팔레트에 "자동 생성" 묶음과 버튼', async () => {
      const b = page.locator('button', { hasText: 'WFC 로 맵 만들기' });
      assert.strictEqual(await b.count(), 1);
      await b.click();
      await page.waitForSelector('.modal canvas', { timeout: 5000 });
      const info = await modalInfo();
      assert.ok(/패턴 \d+개/.test(info), '미리보기 정보: ' + info);
      await shot('wfc-dialog-mixed');
      return info;
    });
    await step('구조 바꾸기 · 씨앗 다시 만들기 → 미리보기 다시 그림', async () => {
      const cv = () => page.evaluate(() => document.querySelector('.modal canvas').toDataURL());
      const a = await cv();
      await page.selectOption('.modal select', 'caves');
      const b = await cv();
      assert.notStrictEqual(a, b, '구조를 바꿔도 같은 그림');
      await page.locator('.modal button', { hasText: '다시 만들기' }).click();
      assert.notStrictEqual(await cv(), b, '씨앗을 바꿔도 같은 그림');
      await page.selectOption('.modal select', 'rooms');
      await shot('wfc-dialog-rooms');
      await page.selectOption('.modal select', 'mixed');
      await page.fill('.modal input[type=number]', '12345'); await page.press('.modal input[type=number]', 'Tab');
      return await modalInfo();
    });
    await step('적용: 지형이 바뀌고 둘레는 벽 · 입구 1 · 출구 1 · 지나갈 수 있는 곳이 모두 이어짐', async () => {
      await page.locator('.modal-foot button', { hasText: '적용' }).click();
      await page.waitForTimeout(400);
      const t = await terrain(), W = P.W, H = P.H;
      assert.notDeepStrictEqual(t, P.T, '지형이 그대로');
      for (let x = 0; x < W; x++) assert.ok(t[x] === 4 && t[(H - 1) * W + x] === 4, '위 · 아래 둘레');
      for (let y = 0; y < H; y++) assert.ok(t[y * W] === 4 && t[y * W + W - 1] === 4, '양옆 둘레');
      assert.strictEqual(t.filter(v => v === 7).length, 1, '입구'); assert.strictEqual(t.filter(v => v === 8).length, 1, '출구');
      const G = require(path.join(ROOT, 'editor', 'renderer', 'js', 'wfc.js'));
      const reg = G.regions(G.fromSpd(t), W, H, {});
      assert.strictEqual(reg.sizes.length, 1, '덩어리 ' + reg.sizes.length);
      // 편집기 결과 = Node 에서 같은 씨앗으로 만든 결과
      const same = G.toSpd(G.generate({ width: W, height: H, seed: 12345, structure: 'mixed', decor: true, density: 0.6, stairs: true }));
      assert.deepStrictEqual(t, same, '같은 씨앗인데 Node 결과와 다름');
      await page.waitForTimeout(200); await shot('wfc-applied');
      return `바닥 ${t.filter(v => v === 1).length} · 벽 ${t.filter(v => v === 4).length} · 물 ${t.filter(v => v === 29).length} · 풀 ${t.filter(v => v === 2 || v === 15).length}`;
    });
    await step('Ctrl+Z 한 번으로 원래 지형', async () => {
      assert.strictEqual(await page.evaluate(() => PDM.store.undoLabel()), 'WFC 자동 생성');
      await page.keyboard.press('Control+z');
      await page.waitForTimeout(300);
      assert.deepStrictEqual(await terrain(), P.T);
    });
    await step('이 맵을 예시로: 그린 맵의 무늬를 배워 만듦', async () => {
      await page.locator('button', { hasText: 'WFC 로 맵 만들기' }).click();
      await page.waitForSelector('.modal canvas');
      await page.selectOption('.modal select', 'sample');
      const info = await modalInfo();
      assert.ok(/패턴 \d+개/.test(info), info);
      await page.locator('.modal-head button').click();
      return info;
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

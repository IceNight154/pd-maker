#!/usr/bin/env node
// ================================================================
//  13차 — 노드 합성기 화면 테스트 (웹 모드 + Playwright · Chromium, 실제 마우스 · 키보드)
//    사용: NODE_PATH=$(npm root -g) node tools/tests/ui-compose.js [--shots <저장 폴더>]
//    확인: 예제 8개가 오류 없이 계산 · 끌어서 연결 · 종류가 다른 연결 거부 · 순환 거부 · Alt+누르기로 끊기 ·
//          숫자 노드 → 값 칸 연결 · 값 바꾸면 미리보기 바뀜 · 실행 취소 · 복사/붙여넣기 · 상자 고르기 + 정렬 · Delete ·
//          PNG/시트/시퀀스/변형 시트 저장 · 잘못된 경로 거부 · 남의 파일 덮어쓰기 확인 · 모르는 노드 보존(저장 → 다시 열기) ·
//          예전 판 그래프 열기 · 예전 판(12차) 노드 계산과 픽셀 비교 · 페이지 오류 없음
//    웹 모드의 파일 쓰기는 브라우저 저장소(덮어 쓴 층)에 남으므로 그곳을 읽어 확인함
// ================================================================
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), { spawn, execSync } = require('child_process');
let chromium;
try { ({ chromium } = require('playwright')); } catch (_) { console.log('playwright 를 찾지 못했습니다 — NODE_PATH=$(npm root -g) node tools/tests/ui-compose.js'); process.exit(2); }
const { makeProject } = require('./ui-shots');
const ROOT = path.join(__dirname, '..', '..');
const args = process.argv.slice(2), opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const SHOTS = opt('--shots') ? path.resolve(opt('--shots')) : null;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdm-cmp-')), dir = path.join(tmp, 'proj'); fs.mkdirSync(dir);
  await makeProject(dir);
  const port = 19600 + Math.floor(Math.random() * 90);
  const srv = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', '/'], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const results = []; let fail = 0;
  const check = async (name, fn) => { try { const r = await fn(); results.push(`✓ ${name}${r ? '\n    ' + r : ''}`); } catch (e) { fail++; results.push(`✗ ${name}\n    ${String(e && e.message || e).split('\n').slice(0, 6).join('\n    ')}`); } };
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const URL = `http://127.0.0.1:${port}${ROOT}/editor/renderer/index.html?project=${encodeURIComponent(dir)}`;
  const ready = page => page.waitForFunction(() => window.PDM && PDM.store && PDM.store.isOpen && PDM.tabs.active && PDM.store.has('compose') && PDM.compose, null, { timeout: 30000 });

  /** 시험용 그래프: 노이즈 → (반전) → 출력 · 흐림 · 시간 · 색 — 자리를 정해 두어 마우스로 누를 수 있게 */
  const testGraph = () => ({ id: 'aa_test', name: '시험', w: 32, h: 32, frames: 1, fps: 8, out: 'assets/compose/aa_test.png', fmt: 2,
    nodes: [{ id: 'nz', type: 'noise', x: 10, y: 10, p: { seed: 1 } }, { id: 'iv', type: 'invert', x: 200, y: 10, p: {} }, { id: 'bl', type: 'blur', x: 200, y: 170, p: {} },
      { id: 'tm', type: 'time', x: 10, y: 200, p: {} }, { id: 'o', type: 'out', x: 200, y: 330, p: {} }],
    links: [] });
  async function open(ctx, vw = 1920, vh = 1200) {
    const page = await ctx.newPage(); await page.setViewportSize({ width: vw, height: vh });
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto(URL); await ready(page);
    return { page, errors };
  }
  const setup = (page, graphs) => page.evaluate(gs => {
    PDM.store.edit('project', 'x', r => { r.extensions = Object.assign({}, r.extensions, { compose: true }); });
    PDM.store.edit('compose', 'x', r => { r.list = gs; });
    PDM.tabs.open('compose');
  }, graphs);
  const status = page => page.evaluate(() => (document.querySelector('.cmp-status') || {}).textContent || '');
  const waitDone = page => page.waitForFunction(() => { const s = document.querySelector('.cmp-status'); return s && !/계산 중/.test(s.textContent) && s.textContent; }, null, { timeout: 30000 });
  const graph = (page, id) => page.evaluate(i => JSON.parse(JSON.stringify(PDM.store.get('compose').list.find(g => g.id === i))), id);
  const lastToast = page => page.evaluate(() => (document.querySelector('#toast') || {}).textContent || '');
  const box = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); const b = await l.boundingBox(); assert.ok(b, '못 찾음: ' + sel); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const drag = async (page, a, b) => { await page.mouse.move(a[0], a[1]); await page.mouse.down(); await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 }); await page.mouse.move(b[0], b[1], { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(250); };
  const outPort = id => `.cmp-node[data-n="${id}"] [data-out]`, inPort = (id, k) => `.cmp-node[data-n="${id}"] [data-in="${k}"]`;
  const bigPixels = page => page.evaluate(() => { const c = document.querySelector('.cmp-prev canvas.cmp-big'); return c.toDataURL(); });
  const overlay = page => page.evaluate(() => JSON.parse(localStorage.getItem('pdmaker_web_overlay_v1') || '{}'));
  const abs = rel => path.join(dir, rel).replace(/\\/g, '/');

  try {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1200 } });
    const { page, errors } = await open(ctx);
    await setup(page, [testGraph()]); await page.waitForSelector('.cmp-node[data-n="nz"]'); await waitDone(page);

    await check('끌어서 연결: 노이즈 → 반전 → 출력 · 실행 순서 · 계산 성공', async () => {
      await drag(page, await box(page, outPort('nz')), await box(page, inPort('iv', 'a')));
      await drag(page, await box(page, outPort('iv')), await box(page, inPort('o', 'a')));
      await waitDone(page);
      const g = await graph(page, 'aa_test');
      assert.deepStrictEqual(g.links.map(l => `${l.from}>${l.to}:${l.port}`).sort(), ['iv>o:a', 'nz>iv:a']);
      const s = await status(page); assert.ok(/^성공/.test(s), s);
      const badges = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.cmp-node[data-n]')].map(e => [e.dataset.n, (e.querySelector('.cmp-badge') || {}).textContent])));
      assert.ok(parseInt(badges.nz.slice(1)) < parseInt(badges.iv.slice(1)) && parseInt(badges.iv.slice(1)) < parseInt(badges.o.slice(1)), JSON.stringify(badges));
      return s;
    });
    await check('종류가 다른 연결 거부: 시간(숫자) → 출력의 그림 칸 — 연결 안 됨 · 이유 알림', async () => {
      const before = (await graph(page, 'aa_test')).links.length;
      await drag(page, await box(page, outPort('tm')), await box(page, inPort('o', 'a')));
      const t = await lastToast(page); assert.ok(/종류가 맞지 않습니다|이을 칸이 없습니다/.test(t), t);
      assert.strictEqual((await graph(page, 'aa_test')).links.length, before); return t;
    });
    await check('순환 연결 거부: 반전 → 흐림 → 반전', async () => {
      await drag(page, await box(page, outPort('iv')), await box(page, inPort('bl', 'a')));
      assert.ok((await graph(page, 'aa_test')).links.some(l => l.from === 'iv' && l.to === 'bl'));
      await drag(page, await box(page, outPort('bl')), await box(page, inPort('iv', 'a')));
      const t = await lastToast(page); assert.ok(/순환/.test(t), t);
      const g = await graph(page, 'aa_test'); assert.ok(!g.links.some(l => l.from === 'bl' && l.to === 'iv') && g.links.some(l => l.from === 'nz' && l.to === 'iv')); return t;
    });
    await check('숫자 노드 → 노드 몸통: 칸 고르는 창 → 값 칸(p:…)에 연결 · 노드에 값 칸 표시', async () => {
      await drag(page, await box(page, outPort('tm')), await box(page, '.cmp-node[data-n="bl"] .cmp-head'));
      await page.waitForSelector('.cmp-menu'); const opts = await page.locator('.cmp-menu button').allTextContents();
      await page.locator('.cmp-menu button').first().click(); await page.waitForTimeout(300);
      const g = await graph(page, 'aa_test'), l = g.links.find(x => x.from === 'tm'); assert.ok(l && /^p:/.test(l.port), JSON.stringify(g.links));
      assert.ok(await page.locator(inPort('bl', l.port)).count(), '값 칸이 노드에 보이지 않음');
      return `고를 수 있던 칸: ${opts.join(', ')} → ${l.port}`;
    });
    await check('Alt+누르기로 연결 끊기 · 실행 취소(↶)로 되돌리기', async () => {
      const g0 = await graph(page, 'aa_test'), l = g0.links.find(x => x.from === 'tm');
      const [x, y] = await box(page, inPort('bl', l.port)); await page.keyboard.down('Alt'); await page.mouse.click(x, y); await page.keyboard.up('Alt'); await page.waitForTimeout(250);
      assert.ok(!(await graph(page, 'aa_test')).links.some(q => q.from === 'tm'), '끊기지 않음');
      await page.locator('.cmp-toolbar button[title^="실행 취소"]').click(); await page.waitForTimeout(300);
      assert.ok((await graph(page, 'aa_test')).links.some(q => q.from === 'tm'), '되돌려지지 않음');
    });
    await check('값 바꾸기 → 미리보기가 바뀜 (노이즈 씨앗) · 바뀐 노드와 그 아래만 다시 계산', async () => {
      await page.locator('.cmp-node[data-n="o"] .cmp-head').click(); await waitDone(page);
      const a = await bigPixels(page);
      await page.locator('.cmp-node[data-n="nz"] .cmp-head').click(); await page.waitForTimeout(200);
      const inp = page.locator('.cmp-side .field', { hasText: '씨앗' }).locator('input').first();
      await inp.fill('7'); await page.waitForTimeout(150); await waitDone(page);
      await page.locator('.cmp-node[data-n="o"] .cmp-head').click(); await page.waitForTimeout(200);
      const b = await bigPixels(page); assert.notStrictEqual(a, b, '미리보기가 그대로');
      assert.strictEqual((await graph(page, 'aa_test')).nodes.find(n => n.id === 'nz').p.seed, 7);
      const s = await status(page); const m = /계산 (\d+) · 캐시 (\d+)/.exec(s); assert.ok(m && +m[2] >= 1, s); return s;
    });
    await check('복사 · 붙여넣기 (도구 줄) — 새 id 로 1개 늘어남 · 복제(Ctrl+D)', async () => {
      const n0 = (await graph(page, 'aa_test')).nodes.length;
      await page.locator('.cmp-node[data-n="iv"] .cmp-head').click();
      await page.locator('.cmp-toolbar button', { hasText: '복사' }).click(); await page.locator('.cmp-toolbar button', { hasText: '붙여넣기' }).click(); await page.waitForTimeout(300);
      const g = await graph(page, 'aa_test'); assert.strictEqual(g.nodes.length, n0 + 1);
      assert.strictEqual(g.nodes.filter(n => n.type === 'invert').length, 2);
      await page.mouse.move(700, 600); await page.keyboard.press('Control+d'); await page.waitForTimeout(300);
      assert.strictEqual((await graph(page, 'aa_test')).nodes.length, n0 + 2);
    });
    await check('상자로 여러 개 고르기 → 왼쪽 맞춤 → Delete 로 지우기', async () => {
      const ids = (await graph(page, 'aa_test')).nodes.filter(n => n.type === 'invert' && n.id !== 'iv').map(n => n.id);
      // 붙여 넣은 노드는 기존 노드와 겹치므로 빈 곳(아래)으로 옮겨 둠
      await page.evaluate(ii => PDM.store.edit('compose', 'x', r => { ii.forEach((id, k) => { const n = r.list[0].nodes.find(q => q.id === id); n.x = 10 + k * 200; n.y = 480 + k * 20; }); }), ids); await page.waitForTimeout(300);
      const bs = []; for (const id of ids) bs.push(await page.locator(`.cmp-node[data-n="${id}"]`).boundingBox());
      const x0 = Math.min(...bs.map(b => b.x)) - 6, y0 = Math.min(...bs.map(b => b.y)) - 6, x1 = Math.max(...bs.map(b => b.x + b.width)) + 6, y1 = Math.max(...bs.map(b => b.y + b.height)) + 6;
      // 빈 곳에서 시작해야 하므로 오른쪽 아래에서 왼쪽 위로
      await drag(page, [x1, y1], [x0, y0]);
      const sel = await page.evaluate(() => [...document.querySelectorAll('.cmp-node.sel')].map(e => e.dataset.n));
      assert.deepStrictEqual(sel.sort(), ids.slice().sort(), JSON.stringify({ bs, x0, y0, x1, y1, g: (await graph(page, 'aa_test')).nodes.map(n => [n.id, n.x, n.y]) }));
      await page.locator('.cmp-side button', { hasText: '왼쪽 맞춤' }).click(); await page.waitForTimeout(250);
      const g = await graph(page, 'aa_test'), xs = ids.map(id => g.nodes.find(n => n.id === id).x); assert.ok(xs.every(x => x === xs[0]), JSON.stringify(xs));
      await page.mouse.move(700, 600); await page.keyboard.press('Delete'); await page.waitForTimeout(250);
      assert.ok(!(await graph(page, 'aa_test')).nodes.some(n => ids.includes(n.id)));
    });

    // ---- 저장 · 내보내기
    await check('PNG 로 저장 → assets/compose/aa_test.png · 저장 기록(written)', async () => {
      await page.locator('.cmp-side button', { hasText: 'PNG 로 저장' }).click(); await page.waitForTimeout(800);
      const ov = await overlay(page), d = ov[abs('assets/compose/aa_test.png')]; assert.ok(d && /^data:image\/png/.test(d), Object.keys(ov).join(', '));
      assert.strictEqual(PDMwritten(await page.evaluate(() => PDM.store.get('compose').written))['assets/compose/aa_test.png'], 'aa_test');
    });
    await check('잘못된 저장 경로 거부 (../ · assets 밖 · .png 아님) — 파일을 쓰지 않음', async () => {
      const bad = ['../x.png', 'sprites/x.png', 'assets/compose/x.jpg'], out = [];
      for (const b of bad) { await page.evaluate(v => PDM.store.edit('compose', 'x', r => { r.list[0].out = v; }), b); await page.waitForTimeout(200);
        await page.locator('.cmp-side button', { hasText: 'PNG 로 저장' }).click(); await page.waitForTimeout(400);
        const t = await lastToast(page); assert.ok(/저장 경로 문제/.test(t), b + ': ' + t); out.push(t);
        assert.ok(!Object.keys(await overlay(page)).some(k => k.endsWith(b.replace('../', '')) && !k.includes('aa_test')), b); }
      return out[0];
    });
    await check('남의 파일 덮어쓰기: 확인 창(쓰는 곳 표시) → 취소면 그대로 · 확인이면 덮어씀', async () => {
      const rel = 'assets/compose/shared.png';
      await page.evaluate(([a, r]) => { pdm.writeDataURL(a, 'data:image/png;base64,AAAA'); PDM.store.edit('compose', 'x', d => { d.list[0].out = r; }); const mk = PDM.store.keys().find(k => k.includes(':')); if (mk) PDM.store.edit(mk, 'x', m => { m._composeTest = r; }); }, [abs(rel), rel]);
      await page.waitForTimeout(250);
      await page.locator('.cmp-side button', { hasText: 'PNG 로 저장' }).click(); await page.waitForSelector('.modal-bg');
      const msg = await page.locator('.modal').innerText(); assert.ok(/이미 있습니다/.test(msg), msg);
      await page.locator('.modal-foot button', { hasText: '취소' }).click(); await page.waitForTimeout(400);
      assert.strictEqual((await overlay(page))[abs(rel)], 'data:image/png;base64,AAAA', '취소했는데 덮어씀');
      await page.locator('.cmp-side button', { hasText: 'PNG 로 저장' }).click(); await page.waitForSelector('.modal-bg');
      await page.locator('.modal-foot button').last().click(); await page.waitForTimeout(800);
      assert.ok(/^data:image\/png;base64,iVBOR/.test((await overlay(page))[abs(rel)]), '확인했는데 덮어쓰지 않음');
      const use = msg.split('\n').filter(l => /쓰는 곳/.test(l)).join(' '); assert.ok(/:/.test(use), '쓰는 곳이 표시되지 않음: ' + msg); return use;
    });

    // ---- 예제 8개
    const TPL = await page.evaluate(() => Object.keys(PDMComposeCore.TEMPLATES));
    await check('예제 그래프 8개: 버튼으로 만들기(첫 번째) · 모두 오류 없이 계산 · 빈 그림 아님', async () => {
      assert.ok(TPL.length >= 8, TPL.join(','));
      await page.evaluate(() => { PDM.ui.prompt = async (t, d) => d; });
      await page.locator('.cmp-lib summary', { hasText: '예제 그래프' }).click().catch(() => {});
      await page.locator('.cmp-lib .cmp-add', { hasText: '✨' }).first().click(); await page.waitForTimeout(600);
      await page.evaluate(ks => { let i = 0; const nid = () => 'tq' + (i++); PDM.store.edit('compose', 'x', r => { for (const k of ks.slice(1)) r.list.push(PDMComposeCore.template(k, { id: 'tpl_' + k, name: 'tpl_' + k }, nid)); }); }, TPL);
      const out = [];
      for (const k of TPL) {
        const nm = await page.evaluate(i => PDM.store.get('compose').list.find(g => g.id === i).name, 'tpl_' + k);
        await page.locator('.cmp-editor .hstack.wrap.mb-2 button').filter({ hasText: nm }).first().click();
        await page.waitForTimeout(150); await waitDone(page);
        const s = await status(page), nerr = await page.locator('.cmp-node.err, .cmp-node.blocked').count();
        const filled = await page.evaluate(() => { const c = document.querySelector('.cmp-prev canvas.cmp-big'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
        assert.ok(/^성공/.test(s) && !nerr && filled > 0, `${k}: ${s} · 오류 노드 ${nerr} · 칠한 칸 ${filled}`);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `compose-${k}.png`) });
        out.push(`${k}: ${s.split(' · ')[0]}`);
      }
      return out.join(' / ');
    });
    await check('여러 프레임 예제(불꽃): 시트 PNG · PNG 시퀀스 · 변형 시트 저장', async () => {
      await page.locator('.cmp-editor .hstack.wrap.mb-2 button', { hasText: 'tpl_flame' }).click(); await waitDone(page);
      const g = await graph(page, 'tpl_flame'), out = g.out || 'assets/compose/tpl_flame.png', base = out.replace(/\.png$/, ''), name = base.split('/').pop();
      await page.locator('.cmp-side button', { hasText: '시트 PNG 로 저장' }).click(); await page.waitForTimeout(1500);
      await page.locator('.cmp-side button', { hasText: 'PNG 시퀀스' }).click(); await page.waitForTimeout(1500);
      await page.locator('.cmp-side button', { hasText: '변형 시트' }).click(); await page.waitForSelector('.modal-bg'); await page.locator('.modal-foot button', { hasText: '내보내기' }).click(); await page.waitForTimeout(1500);
      const ov = await overlay(page), keys = Object.keys(ov);
      assert.ok(ov[abs(out)], '시트 없음 ' + out);
      const seq = keys.filter(k => k.startsWith(abs(`${base}_frames/${name}_`))); assert.strictEqual(seq.length, g.frames, '시퀀스 ' + seq.length + '/' + g.frames);
      assert.ok(ov[abs(base + '_variants.png')], '변형 시트 없음');
      const sz = await page.evaluate(async u => { const im = new Image(); im.src = u; await im.decode(); return [im.width, im.height]; }, ov[abs(out)]);
      assert.deepStrictEqual(sz, [g.w * g.frames, g.h]);
      return `시트 ${sz.join('×')} · 시퀀스 ${seq.length}장 · 변형 시트`;
    });

    // ---- 모르는 노드 · 예전 판 그래프 · 저장 → 다시 열기
    await check('모르는 노드 · 예전 판 그래프(포트 없는 연결): 저장 → 다시 열기 후에도 값 · 연결 그대로', async () => {
      await page.evaluate(() => { PDM.store.edit('compose', 'x', r => {
        r.list.unshift({ id: 'aa_old', name: '예전', w: 16, h: 16, nodes: [{ id: 'a', type: 'shape', x: 20, y: 20, p: { kind: 'ellipse', color: '#ff0000' } }, { id: 'u', type: 'futureNode', x: 240, y: 200, p: { magic: 42, s: 'keep' } }, { id: 'o', type: 'out', x: 240, y: 20 }],
          links: [{ from: 'a', to: 'o' }, { from: 'u', to: 'o', port: 'zz' }] }); }); });
      await page.evaluate(() => PDM.store.save()); await page.waitForTimeout(500);
      await page.reload(); await ready(page); await page.evaluate(() => PDM.tabs.open('compose')); await page.waitForSelector('.cmp-node[data-n="u"]');
      const g = await graph(page, 'aa_old'); const u = g.nodes.find(n => n.id === 'u');
      assert.deepStrictEqual(u.p, { magic: 42, s: 'keep' }); assert.strictEqual(u.type, 'futureNode');
      assert.ok(g.links.some(l => l.from === 'a' && l.to === 'o' && l.port === 'a'), '예전 연결 이전 안 됨 ' + JSON.stringify(g.links));
      assert.ok(g.links.some(l => l.from === 'u' && l.port === 'zz'), '모르는 연결이 사라짐');
      assert.ok(await page.locator('.cmp-node.unknown[data-n="u"]').count()); await waitDone(page);
      const s = await status(page), probs = await page.locator('.cmp-problems').innerText(); assert.ok(/모르는 노드 「futureNode」/.test(probs), probs);
      const filled = await page.evaluate(() => { const c = document.querySelector('.cmp-prev canvas.cmp-big'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
      assert.ok(filled > 0, '예전 그래프 결과가 빔'); return s;
    });
    await check('노드 찾기 · 즐겨찾기 · 확대/맞춤 · 빈 곳 두 번 눌러 넣기 · 조각 저장/넣기 · APNG', async () => {
      await page.evaluate(() => { PDM.ui.prompt = async (t, d) => d; });
      await page.locator('.cmp-search').fill('보로노이'); await page.waitForTimeout(400);
      const found = await page.locator('.cmp-lib .cmp-add').allTextContents(); assert.ok(found.some(t => /보로노이/.test(t)) && found.filter(t => !/^✨/.test(t)).length <= 3, found.join(','));
      await page.locator('.cmp-lib .cmp-star').first().click(); await page.waitForTimeout(200);
      assert.ok((await page.evaluate(() => JSON.parse(localStorage.getItem('pdm.compose.fav') || '[]'))).includes('voronoi'), '즐겨찾기 저장 안 됨');
      await page.locator('.cmp-search').fill(''); await page.waitForTimeout(400); assert.ok(/즐겨찾기/.test(await page.locator('.cmp-lib').innerText()));
      const z0 = await page.locator('.cmp-toolbar .mono').textContent(); await page.locator('.cmp-toolbar button', { hasText: /^\+$/ }).click();
      const z1 = await page.locator('.cmp-toolbar .mono').textContent(); assert.notStrictEqual(z0, z1);
      const n0 = (await graph(page, 'aa_old')).nodes.length;
      const sb = await page.locator('.cmp-scroll').boundingBox(); await page.mouse.dblclick(sb.x + sb.width - 40, sb.y + 300); await page.waitForSelector('.modal .cmp-qlist');
      await page.locator('.modal input[type=search]').fill('반전'); await page.locator('.modal .cmp-qlist button').first().click(); await page.waitForTimeout(300);
      await page.locator('.cmp-toolbar button', { hasText: '맞춤' }).click(); await page.waitForTimeout(100);
      const g1 = await graph(page, 'aa_old'); assert.strictEqual(g1.nodes.length, n0 + 1); const added = g1.nodes[g1.nodes.length - 1]; assert.strictEqual(added.type, 'invert');
      await page.locator(`.cmp-node[data-n="${added.id}"] .cmp-head`).click(); await page.locator('.cmp-toolbar button', { hasText: '조각으로' }).click(); await page.waitForTimeout(300);
      const sn = await page.evaluate(() => PDM.store.get('compose').snippets || []); assert.strictEqual(sn.length, 1);
      await page.locator('.cmp-lib .cmp-add', { hasText: '🧩' }).click(); await page.waitForTimeout(300);
      assert.strictEqual((await graph(page, 'aa_old')).nodes.filter(n => n.type === 'invert').length, 2, '조각을 넣지 못함');
      await page.locator('.cmp-editor .hstack.wrap.mb-2 button', { hasText: 'tpl_flame' }).click(); await waitDone(page);
      await page.locator('.cmp-side button', { hasText: 'APNG' }).click(); await page.waitForTimeout(1500);
      const ap = (await overlay(page))[abs('assets/compose/tpl_flame_anim.png')]; assert.ok(ap && /^data:image\/png;base64,/.test(ap), 'APNG 없음');
      const actl = Buffer.from(ap.split(',')[1], 'base64').includes(Buffer.from('acTL')); assert.ok(actl, 'acTL 조각이 없음 (움직이는 PNG 아님)');
      return `줌 ${z0} → ${z1} · 조각 1 · APNG ${Math.round(ap.length * 3 / 4 / 1024)}KB`;
    });
    await check('좁은 화면(1100px): 가로 넘침 없음 · 패널 접기', async () => {
      await page.setViewportSize({ width: 1100, height: 800 }); await page.waitForTimeout(300);
      const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); assert.ok(o <= 1, '넘침 ' + o);
      await page.locator('.cmp-toolbar button', { hasText: '◧' }).click(); assert.ok(await page.locator('.cmp-lib.closed').count());
      await page.locator('.cmp-toolbar button', { hasText: '◧' }).click();
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'compose-narrow.png') });
      await page.setViewportSize({ width: 1920, height: 1200 });
    });
    await check('페이지 오류 없음', async () => { assert.deepStrictEqual(errors, []); });
    await page.close(); await ctx.close();

    // ---- 예전 판(12차) 노드 계산과 픽셀 비교 — HEAD~ 의 compose.js 를 같은 화면에 끼워 계산
    await check('예전 판 노드와 같은 결과 (흐림 · 발광은 다른 흐림 방식이라 따로 보고)', async () => {
      let OLD = null; try { OLD = execSync('git log --format=%H -n 1 -- editor/renderer/js/editors/compose.js', { cwd: ROOT }).toString().trim(); } catch (_) { OLD = null; }
      // 13차 전 마지막 판: composecore.js 가 생기기 전 커밋
      let base = null; try { base = execSync('git log --format=%H --diff-filter=A -n 1 -- editor/renderer/js/composecore.js', { cwd: ROOT }).toString().trim(); } catch (_) { base = ''; }
      const rev = base ? base + '~1' : 'HEAD'; void OLD;
      let src; try { src = execSync(`git show ${rev}:editor/renderer/js/editors/compose.js`, { cwd: ROOT, maxBuffer: 1 << 24 }).toString(); } catch (e) { throw new Error('실행하지 못함 — 예전 판을 git 에서 읽지 못함: ' + e.message); }
      if (/PDMComposeCore/.test(src)) throw new Error('실행하지 못함 — 예전 판(' + rev + ')이 이미 새 판입니다');
      const G = []; let k = 0; const mkG = (name, nodes, links, o) => G.push(Object.assign({ id: 'g' + (k++), name, w: 32, h: 32, frames: 1, fps: 8, nodes, links }, o || {}));
      const S = [{ id: 's', type: 'shape', p: { kind: 'ellipse', color: '#e6b95c', w: 60, h: 50 } }, { id: 'nz', type: 'noise', p: { scale: 6, octaves: 2 } }];
      for (const t of ['color', 'gradient', 'noise', 'shape', 'bricks', 'particles']) mkG(t, [{ id: 'a', type: t, p: {} }, { id: 'o', type: 'out', p: {} }], [{ from: 'a', to: 'o', port: 'a' }]);
      for (const t of ['transform', 'tile', 'flip', 'pixelate', 'hsb', 'colormap', 'palette', 'replace', 'invert', 'threshold', 'outline', 'shadow', 'blur', 'glow', 'mirror', 'wave', 'grow', 'bevel', 'fade', 'mask', 'scatter', 'displace'])
        mkG(t, [...S, { id: 'a', type: t, p: {} }, { id: 'o', type: 'out', p: {} }], [{ from: 's', to: 'a', port: 'a' }, { from: 'nz', to: 'a', port: 'b' }, { from: 'a', to: 'o', port: 'a' }]);
      for (const m of ['source-over', 'multiply', 'screen', 'overlay', 'lighter', 'darken', 'lighten', 'difference'])
        mkG('blend:' + m, [...S, { id: 'a', type: 'blend', p: { mode: m, alpha: 70 } }, { id: 'o', type: 'out', p: {} }], [{ from: 'nz', to: 'a', port: 'a' }, { from: 's', to: 'a', port: 'b' }, { from: 'a', to: 'o', port: 'a' }]);
      mkG('예제:분수(8프레임)', [{ id: 'b', type: 'shape', p: { kind: 'rect', color: '#7a7a7a', w: 70, h: 22, x: 50, y: 86 } }, { id: 'bv', type: 'bevel', p: {} }, { id: 'ol', type: 'outline', p: { color: '#231b3b' } }, { id: 'pt', type: 'particles', p: { count: 40, x: 50, y: 70, angle: -90, spread: 50, speed: 34, gravity: 70, life: 0.85, c1: '#dcd5ef', c2: '#6ab2e6' } }, { id: 'm', type: 'blend', p: {} }, { id: 'o', type: 'out', p: {} }],
        [{ from: 'b', to: 'bv', port: 'a' }, { from: 'bv', to: 'ol', port: 'a' }, { from: 'ol', to: 'm', port: 'a' }, { from: 'pt', to: 'm', port: 'b' }, { from: 'm', to: 'o', port: 'a' }], { frames: 8 });
      mkG('예제:물(8프레임)', [{ id: 'n', type: 'noise', p: { scale: 5, octaves: 2, contrast: 150 } }, { id: 'c', type: 'colormap', p: { c1: '#2b4c7e', c2: '#3f7fc0', c3: '#9fd6ef', steps: 4 } }, { id: 'w', type: 'wave', p: { amp: 2, len: 16, phase: 't' } }, { id: 'o', type: 'out', p: {} }], [{ from: 'n', to: 'c', port: 'a' }, { from: 'c', to: 'w', port: 'a' }, { from: 'w', to: 'o', port: 'a' }], { w: 16, h: 16, frames: 8 });
      mkG('예제:돌벽', [{ id: 'a', type: 'bricks', p: { kind: 'bricks', bw: 16, bh: 8, c1: '#7a7a7a', c2: '#231b3b', vary: 18 } }, { id: 'b', type: 'noise', p: { scale: 6, octaves: 3 } }, { id: 'm', type: 'blend', p: { mode: 'multiply', alpha: 55 } }, { id: 'p', type: 'palette', p: { pal: 'levels', levels: 5, dither: true } }, { id: 'o', type: 'out', p: {} }], [{ from: 'a', to: 'm', port: 'a' }, { from: 'b', to: 'm', port: 'b' }, { from: 'm', to: 'p', port: 'a' }, { from: 'p', to: 'o', port: 'a' }], { w: 64, h: 64 });
      const run = async old => { const c2 = await browser.newContext(), p = await c2.newPage(), errs = []; p.on('pageerror', e => errs.push(String(e)));
        if (old) await p.route('**/js/editors/compose.js', r => r.fulfill({ body: src, contentType: 'application/javascript' }));
        await p.goto(URL); await p.waitForFunction(() => window.PDM && PDM.store && PDM.store.isOpen && PDM.compose, null, { timeout: 30000 });
        const out = await p.evaluate(async gs => { const res = {}; for (const g of gs) { const fr = []; for (let f = 0; f < g.frames; f++) { const c = await PDM.compose.evaluate(JSON.parse(JSON.stringify(g)), null, f); fr.push(Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data)); } res[g.name] = fr; } return res; }, G);
        await c2.close(); if (errs.length) throw new Error((old ? '예전' : '새') + ' 판 페이지 오류: ' + errs.join(' | ')); return out; };
      const A = await run(true), Bn = await run(false), rows = [], bad = [], known = { blur: 25, glow: 25, tile: 10, pixelate: 10 };
      for (const g of G) { const a = A[g.name], b = Bn[g.name]; let n = 0, diff = 0; for (let f = 0; f < a.length; f++) for (let i = 0; i < a[f].length; i += 4) { n++; let m = 0; for (let c = 0; c < 4; c++) m = Math.max(m, Math.abs(a[f][i + c] - b[f][i + c])); if (m > 8) diff++; }
        const pct = 100 * diff / n; rows.push(`${g.name} ${pct.toFixed(1)}%`); if (pct > (known[g.name] !== undefined ? known[g.name] : 1)) bad.push(`${g.name} ${pct.toFixed(1)}%`); }
      assert.deepStrictEqual(bad, [], '예전 판과 다른 칸(채널 차 > 8)이 많음');
      return `비교 ${G.length}개 (예전 판 ${rev.slice(0, 9)}) — ` + rows.filter(r => !/ 0\.0%$/.test(r)).join(' · ') + ` · 나머지 ${rows.filter(r => / 0\.0%$/.test(r)).length}개는 0.0%`;
    });
  } finally {
    console.log(results.join('\n'));
    console.log(`\n${results.length - fail} 통과 · ${fail} 실패`);
    await browser.close(); srv.kill();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 남겨 둠 */ }
    process.exit(fail ? 1 : 0);
  }
})();
function PDMwritten(w) { return w || {}; }

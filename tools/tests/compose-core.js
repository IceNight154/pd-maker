#!/usr/bin/env node
// ================================================================
//  13차 — 노드 합성기 계산부(editor/renderer/js/composecore.js) 시험 (Node 만 — 캔버스 · 브라우저 없이)
//    사용: node tools/tests/compose-core.js [이름 일부]
//    노드 정의 · 연결 종류 · 순환 · 빠진 입력 · 실패 격리 · 결정적 난수 · 캐시(바뀐 노드와 그 아래만) · 합성 수식 · 알파 · 마스크 ·
//    가장 가까운 칸 확대 · 타일 이음매 · 큰 · 이상한 크기 · 애니메이션 프레임 · 시트 배치 · 예제 8개 · 저장 경로 검사 · 예전 그래프 · 모르는 노드
// ================================================================
const path = require('path'), assert = require('assert');
const C = require(path.join(__dirname, '..', '..', 'editor', 'renderer', 'js', 'composecore.js'));
const filter = process.argv.slice(2).find(a => !a.startsWith('--')) || '';
const tests = []; const test = (name, fn) => tests.push({ name, fn });
const G = (nodes, links, o) => Object.assign({ id: 'g', w: 16, h: 16, frames: 1, fps: 8, nodes, links }, o || {});
const N = (id, type, p, x) => ({ id, type, x: x || 0, y: 0, p: p || {} });
const L = (from, to, port) => ({ from, to, port: port || 'a' });
const px = (im, x, y) => Array.from(im.d.slice((y * im.w + x) * 4, (y * im.w + x) * 4 + 4));
const solid = (w, h, c) => { const o = C.img(w, h); for (let i = 0; i < w * h; i++) o.d.set(c, i * 4); return o; };
const same = (a, b) => a.w === b.w && a.h === b.h && a.d.every((v, i) => v === b.d[i]);

test('노드 정의: 모든 노드에 실행 함수 · 이름 · 분류 · 출력 종류 · 입력 종류 · 값 기본값 — 기본값으로 실행하면 그 종류의 결과', async () => {
  const hostless = new Set(['image', 'paint', 'sheet', 'text', 'effect']);
  for (const [id, T] of Object.entries(C.TYPES)) {
    assert.strictEqual(typeof T.run, 'function', id); assert.ok(T.name && T.cat, id); assert.ok(['image', 'mask', 'number', 'color'].includes(T.out), id);
    for (const q of T.ins) assert.ok(['image', 'mask', 'number', 'color'].includes(q.type), id + ' 입력 ' + q.k);
    for (const q of T.params) assert.ok(q.length >= 4 && ['num', 'color', 'select', 'bool', 'image', 'text', 'paint', 'effect', 'colors'].includes(q[2]), id + ' 값 ' + q[0]);
    const g = G([N('a', id), N('o', 'out')], T.out === 'image' || T.out === 'mask' ? [L('a', 'o')] : []);
    const r = await C.evaluate(g, { all: true });
    assert.deepStrictEqual(r.errors, {}, id + ' 오류 ' + JSON.stringify(r.errors));
    const v = r.values.a;
    if (T.out === 'number') assert.strictEqual(typeof v, 'number', id); else if (T.out === 'color') assert.ok(/^#[0-9a-f]{6}$/.test(v), id); else assert.ok(C.isImg(v) && v.w === 16 && v.h === 16, id);
    if (!hostless.has(id)) assert.ok(T.host !== true || ['palette'].includes(id), id + ' 호스트 없이 계산되는 노드');
  }
  assert.ok(Object.keys(C.TYPES).length >= 60, '노드 수 ' + Object.keys(C.TYPES).length);
});

test('연결 종류: 그림 ↔ 마스크는 이어지고, 숫자 → 그림 · 색 → 숫자는 오류 (어느 노드인지)', async () => {
  assert.ok(C.compatible('image', 'mask') && C.compatible('mask', 'image') && C.compatible('number', 'number') && C.compatible('color', 'color'));
  assert.ok(!C.compatible('number', 'image') && !C.compatible('color', 'number') && !C.compatible('image', 'number'));
  const g = G([N('t', 'time'), N('i', 'invert'), N('c', 'hsvcolor'), N('s', 'sdf'), N('o', 'out')], [L('t', 'i'), L('c', 's', 'p:w'), L('i', 'o')]);
  const A = C.analyze(g);
  assert.ok(/종류가 맞지 않음: 숫자 → 그림/.test(A.linkErrors[0]), A.linkErrors[0]);
  assert.ok(/종류가 맞지 않음: 색 → 숫자/.test(A.linkErrors[1]), A.linkErrors[1]);
  assert.ok(A.errors.i && A.errors.s, '받는 노드에 오류 표시');
  const r = await C.evaluate(g); assert.ok(r.errors.i, '계산 결과에도 오류');
});

test('순환 연결 · 자기 자신 · 없는 노드 · 빠진 입력 · 출력 노드 없음 · 같은 칸에 두 연결', () => {
  const g = G([N('a', 'invert'), N('b', 'hsb'), N('c', 'color'), N('o', 'out'), N('x', 'blur')], [L('a', 'b'), L('b', 'a'), L('c', 'c'), L('zz', 'o'), L('c', 'o'), L('c', 'o')]);
  const A = C.analyze(g);
  assert.ok(A.cycle.has('a') && A.cycle.has('b') && !A.cycle.has('c'), [...A.cycle].join());
  assert.ok(A.errors.a.some(m => /순환/.test(m)));
  assert.strictEqual(A.linkErrors[2], '자기 자신에 이음'); assert.strictEqual(A.linkErrors[3], '이어진 노드가 없음'); assert.ok(/또 있음/.test(A.linkErrors[5]));
  assert.ok(A.warns.x.some(m => /비어 있음/.test(m)), '빠진 입력');
  assert.ok(C.analyze(G([N('a', 'color')], [])).warns._graph.some(m => /출력 노드가 없음/.test(m)));
});

test('실행 순서: 입력이 먼저 · 위에서 아래로', () => {
  const g = G([N('o', 'out'), N('b', 'blend'), N('n', 'noise'), N('c', 'color')], [L('n', 'b', 'a'), L('c', 'b', 'b'), L('b', 'o')]);
  const ord = C.analyze(g).order; assert.ok(ord.indexOf('n') < ord.indexOf('b') && ord.indexOf('c') < ord.indexOf('b') && ord.indexOf('b') < ord.indexOf('o'), ord.join());
});

test('실패 격리: 노드 하나가 던져도 나머지는 계산 · 아래 노드는 "건너뜀" · 어느 노드에서 실패했는지', async () => {
  C.TYPES.__boom = { id: '__boom', cat: '시험', name: '터지는 노드', v: 1, out: 'image', ins: [], params: [], run() { throw new Error('일부러'); } };
  try {
    const g = G([N('x', '__boom'), N('i', 'invert'), N('c', 'color'), N('o', 'out')], [L('x', 'i'), L('c', 'o')]);
    const r = await C.evaluate(g, { all: true });
    assert.strictEqual(r.status.x, 'error'); assert.ok(r.errors.x.some(m => /일부러/.test(m)));
    assert.strictEqual(r.status.i, 'blocked'); assert.ok(r.errors.i.some(m => /터지는 노드/.test(m)));
    assert.strictEqual(r.status.c, 'ok'); assert.strictEqual(r.status.o, 'ok'); assert.deepStrictEqual(px(r.out, 0, 0), [75, 63, 115, 255]);
  } finally { delete C.TYPES.__boom; }
});

test('결정적 난수: 같은 씨앗 · 같은 입력이면 같은 결과, 씨앗이 다르면 다름 · 난수 노드의 고정/프레임마다', async () => {
  for (const t of ['noise', 'voronoi', 'stars', 'scatter', 'emitter', 'bricks', 'pattern']) {
    const mkG = seed => G([N('s', 'sdf', { w: 30, h: 30 }), N('a', t, { seed }), N('o', 'out')], t === 'scatter' ? [L('s', 'a'), L('a', 'o')] : [L('a', 'o')], { frames: 4 });
    const a = (await C.evaluate(mkG(3), { frame: 1 })).out, b = (await C.evaluate(mkG(3), { frame: 1 })).out, c = (await C.evaluate(mkG(4), { frame: 1 })).out;
    assert.ok(same(a, b), t + ' 같은 씨앗'); assert.ok(!same(a, c), t + ' 다른 씨앗');
  }
  const r = async (perFrame, f) => (await C.evaluate(G([N('r', 'random', { perFrame, seed: 5 })], []), { target: 'r', frame: f })).values.r;
  const g4 = { frames: 4 };
  const ev = async (perFrame, f) => (await C.evaluate(Object.assign(G([N('r', 'random', { perFrame, seed: 5 })], []), g4), { target: 'r', frame: f })).values.r;
  assert.strictEqual(await ev(false, 0), await ev(false, 2), '고정 난수'); assert.notStrictEqual(await ev(true, 0), await ev(true, 2), '프레임마다'); assert.strictEqual(await ev(true, 2), await ev(true, 2), '같은 프레임은 같음');
  void r;
});

test('캐시: 값을 바꾼 노드와 그 아래만 다시 계산 · 위 노드는 캐시 · 시간과 상관없는 노드는 프레임이 바뀌어도 캐시', async () => {
  const cache = C.createCache();
  const g = G([N('n', 'noise', { seed: 1 }), N('c', 'color'), N('b', 'blend', { mode: 'multiply' }), N('i', 'invert'), N('o', 'out')], [L('n', 'b', 'a'), L('c', 'b', 'b'), L('b', 'i'), L('i', 'o')]);
  const r1 = await C.evaluate(g, { cache, all: true }); assert.deepStrictEqual(r1.stats.cached, []);
  g.nodes.find(n => n.id === 'c').p.color = '#ff0000';
  const r2 = await C.evaluate(g, { cache, all: true });
  assert.deepStrictEqual(r2.stats.cached, ['n'], '위(노이즈)만 캐시'); assert.deepStrictEqual(r2.stats.ran.sort(), ['b', 'c', 'i', 'o'].sort());
  // 애니메이션: 시간 노드 아래만 프레임마다
  const g2 = G([N('n', 'noise'), N('t', 'time', { mul: 4 }), N('w', 'wave'), N('o', 'out')], [L('n', 'w'), L('t', 'w', 'p:amp'), L('w', 'o')], { frames: 4 });
  const c2 = C.createCache(); await C.evaluate(g2, { cache: c2, frame: 0, all: true }); const r3 = await C.evaluate(g2, { cache: c2, frame: 1, all: true });
  assert.ok(r3.stats.cached.includes('n') && r3.stats.ran.includes('w') && r3.stats.ran.includes('t'), JSON.stringify(r3.stats));
  // 식(t) 을 쓴 값은 프레임마다
  const a = C.analyze(G([N('x', 'sdf', { rot: 't*360' })], [])); assert.ok(a.timeDep.has('x'));
  // 캐시 한도: 오래 안 쓴 것부터 버림
  const sm = C.createCache(16 * 16 * 4 * 2 + 300); sm.set('a', C.img(16, 16)); sm.set('b', C.img(16, 16)); sm.get('a'); sm.set('c', C.img(16, 16)); assert.ok(sm.get('b') === undefined && sm.get('a') && sm.get('c'));
});

test('합성 수식: 보통 · 더하기 · 곱하기 · 스크린 · 오버레이 · 차이 · 지우기 · 반투명 · 마스크', () => {
  const b = solid(1, 1, [200, 100, 50, 255]), s = solid(1, 1, [100, 200, 250, 255]);
  const v = (m, a, mask) => px(C.blendImg(b, s, m, a, mask), 0, 0);
  assert.deepStrictEqual(v('normal', 1), [100, 200, 250, 255]);
  assert.deepStrictEqual(v('multiply', 1), [78, 78, 49, 255]);   // 200*100/255 …
  assert.deepStrictEqual(v('screen', 1), [222, 222, 251, 255]);
  assert.deepStrictEqual(v('add', 1), [255, 255, 255, 255]); assert.deepStrictEqual(v('lighter', 1), [255, 255, 255, 255], '예전 이름 lighter = 더하기');
  assert.deepStrictEqual(v('difference', 1), [100, 100, 200, 255]);
  assert.deepStrictEqual(v('normal', .5), [150, 150, 150, 255]);
  assert.deepStrictEqual(v('erase', 1), [200, 100, 50, 0]);
  const half = solid(1, 1, [255, 255, 255, 128]); assert.deepStrictEqual(v('normal', 1, half), [150, 150, 150, 255], '마스크 반');
  // 투명한 아래 위에 반투명 → 곧은 색 그대로, 알파만
  assert.deepStrictEqual(px(C.blendImg(C.img(1, 1), solid(1, 1, [10, 20, 30, 128]), 'normal', 1), 0, 0), [10, 20, 30, 128]);
  // 오버레이: 아래 어두우면 곱
  assert.deepStrictEqual(px(C.blendImg(solid(1, 1, [64, 64, 64, 255]), solid(1, 1, [128, 128, 128, 255]), 'overlay', 1), 0, 0), [64, 64, 64, 255]);
});

test('알파 · 투명 영역 보존: 색 노드들이 투명한 칸을 건드리지 않음 · 외곽선은 투명 칸에만', async () => {
  const g = (t, p) => G([N('s', 'sdf', { w: 50, h: 50 }), N('a', t, p), N('o', 'out')], [L('s', 'a'), L('a', 'o')]);
  for (const [t, p] of [['hsb', { hue: 90 }], ['gradmap', {}], ['tint', {}], ['posterize', { levels: 3 }], ['palette', { pal: 'levels' }], ['colormap', {}]]) {
    const r = (await C.evaluate(g(t, p))).out; assert.strictEqual(px(r, 0, 0)[3], 0, t + ' 투명 유지'); assert.strictEqual(px(r, 8, 8)[3], 255, t + ' 불투명 유지');
  }
  const o = (await C.evaluate(g('outline', { color: '#ff0000' }))).out; assert.deepStrictEqual(px(o, 8, 8).slice(0, 3), [255, 255, 255], '안쪽 그대로');
  let red = 0; for (let i = 0; i < o.d.length; i += 4) if (o.d[i] === 255 && o.d[i + 1] === 0) red++; assert.ok(red > 8, '외곽선 칸');
});

test('가장 가까운 칸 확대: 늘려도 새 색이 생기지 않음 (픽셀 경계가 흐려지지 않음) · 정수 배', async () => {
  const src = G([N('c', 'pattern', { kind: 'grid', size: 4 }), N('k', 'crop', { x: 0, y: 0, w: 4, h: 4, fit: 'stretch' }), N('o', 'out')], [L('c', 'k'), L('k', 'o')], { w: 16, h: 16 });
  const base = (await C.evaluate(G([N('c', 'pattern', { kind: 'grid', size: 4 }), N('o', 'out')], [L('c', 'o')]))).out, big = (await C.evaluate(src)).out;
  const cols = im => new Set(Array.from({ length: im.w * im.h }, (_, i) => im.d.slice(i * 4, i * 4 + 4).join()));
  const bc = cols(base); for (const c of cols(big)) assert.ok(bc.has(c), '새 색 ' + c);
  // 4×4 → 16×16 = 4배: 각 4×4 덩어리가 한 색
  for (let by = 0; by < 4; by++) for (let bx = 0; bx < 4; bx++) { const c0 = px(big, bx * 4, by * 4).join(); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) assert.strictEqual(px(big, bx * 4 + x, by * 4 + y).join(), c0); }
  const rot = (await C.evaluate(G([N('c', 'pattern', { kind: 'grid', size: 4 }), N('t', 'transform', { rot: 30, scale: 150 }), N('o', 'out')], [L('c', 't'), L('t', 'o')]))).out;
  for (const c of cols(rot)) assert.ok(bc.has(c) || c.endsWith(',0'), '회전해도 새 색 없음 ' + c);
});

test('타일 경계: 타일 노이즈 · 보로노이 · 무늬 · 이음매 없애기는 이어짐, 타일이 아닌 노이즈는 끊김 (이음매 비율)', async () => {
  const ratio = async (nodes, links, w) => { let s = 0, n = 0; for (let seed = 1; seed <= 6; seed++) { const g = G(nodes(seed), links, { w: w || 32, h: w || 32 }); const q = C.seam((await C.evaluate(g)).out); s += (q.h + q.v) / 2; n += q.inner; } return s / n; };
  const one = (t, p) => [seed => [N('a', t, Object.assign({ seed }, p)), N('o', 'out')], [L('a', 'o')]];
  assert.ok(await ratio(...one('noise', { tile: true, contrast: 200 })) < 1.2);
  assert.ok(await ratio(...one('noise', { tile: false, contrast: 200 })) > 2.5, '대조군: 타일이 아닌 노이즈는 끊김');
  assert.ok(await ratio(...one('voronoi', { cells: 4, out: 'dist' })) < 1.5);
  assert.ok(await ratio(...one('pattern', { kind: 'hex', size: 8, vary: 0 })) < 1.5);
  const fixed = await ratio(seed => [N('a', 'noise', { seed, tile: false, contrast: 200 }), N('s', 'seamless', { band: 6, dither: false }), N('o', 'out')], [L('a', 's'), L('s', 'o')]);
  assert.ok(fixed < 1.2, '이음매 없애기 ' + fixed);
  // 정확히: 타일 노이즈를 반 칸 민 그림은 원래 그림을 그대로 옮긴 것 (offset 이 반대쪽으로 이어짐)
  const g = G([N('a', 'noise', { tile: true }), N('h', 'offset', { half: true }), N('o', 'out')], [L('a', 'h'), L('h', 'o')], { w: 32, h: 32 });
  const r = await C.evaluate(g, { all: true }), A = r.values.a, Hh = r.values.h; assert.deepStrictEqual(px(Hh, 16, 16), px(A, 0, 0));
});

test('크기: 빈 그림 · 1×1 · 이상한 크기(0 · 음수 · 문자) · 큰 그림(512) · 결과는 늘 그래프 크기', async () => {
  for (const [w, h] of [[1, 1], [0, 0], [-5, 3], ['x', 7], [512, 256]]) {
    const g = G([N('a', 'emitter'), N('b', 'pixelglow'), N('o', 'out')], [L('a', 'b'), L('b', 'o')], { w, h });
    const r = await C.evaluate(g); const ew = Math.max(1, w | 0 || 32), eh = Math.max(1, h | 0 || 32); assert.strictEqual(r.out.w, ew); assert.strictEqual(r.out.h, eh); assert.deepStrictEqual(r.errors, {});
  }
  const empty = await C.evaluate(G([N('o', 'out')], [])); assert.ok(empty.out.d.every(v => v === 0), '입력 없는 출력 = 투명');
  const big = await C.evaluate(G([N('a', 'noise'), N('o', 'out')], [L('a', 'o')], { w: 9999, h: 9999 })); assert.strictEqual(big.out.w, 4096, '4096 으로 제한');
});

test('애니메이션: 프레임 수 · 한 바퀴로 이어짐(마지막 → 첫) · 프레임마다 다름 · 시트 배치(칸 수 · 줄바꿈) · 투명도 유지', async () => {
  const g = C.template('flame'); const r = await C.evaluateFrames(g);
  assert.strictEqual(r.frames.length, 8); assert.ok(!same(r.frames[0], r.frames[1]));
  // 반복: 프레임 n 은 프레임 0 과 같음 (t 가 한 바퀴)
  const again = (await C.evaluate(g, { frame: 8 })).out; assert.ok(same(again, r.frames[0]), '한 바퀴 뒤 = 처음');
  const sh = C.sheet(r.frames, 3); assert.strictEqual(sh.w, g.w * 3); assert.strictEqual(sh.h, g.h * 3);
  for (let i = 0; i < 8; i++) assert.deepStrictEqual(px(sh, (i % 3) * g.w + 5, Math.floor(i / 3) * g.h + 7), px(r.frames[i], 5, 7));
  assert.strictEqual(px(sh, g.w * 2 + 3, g.h * 2 + 3)[3], 0, '빈 칸은 투명');
  const one = C.sheet(r.frames, 0); assert.strictEqual(one.w, g.w * 8); assert.strictEqual(one.h, g.h);
  // 시간 노드 · 흔들이 · 키프레임
  const v = async (node, f) => (await C.evaluate(G([node], [], { frames: 4 }), { target: node.id, frame: f })).values[node.id];
  assert.strictEqual(await v(N('t', 'time', { what: 'frame' }), 3), 3); assert.strictEqual(await v(N('t', 'time'), 2), .5);
  assert.ok(Math.abs(await v(N('l', 'lfo', { wave: 'tri' }), 2) - 1) < 1e-9); assert.strictEqual(await v(N('k', 'keys', { keys: '0:0, 0.5:10, 1:0', ease: 'linear' }), 1), 5);
});

test('예제 8개: 노드 · 연결이 모두 맞고(오류 · 알림 0) 결과가 비지 않음 · 움직이는 예제는 프레임마다 다름 · 타일 예제는 이어짐', async () => {
  assert.strictEqual(Object.keys(C.TEMPLATES).length, 8);
  for (const [k, t] of Object.entries(C.TEMPLATES)) {
    const g = C.template(k); const A = C.analyze(g);
    assert.deepStrictEqual(A.errors, {}, k); assert.deepStrictEqual(A.warns, {}, k); assert.deepStrictEqual(A.linkErrors, {}, k);
    assert.ok(g.nodes.length >= 4 && g.links.length >= 3, k + ' 노드 · 연결 수');
    const r = await C.evaluateFrames(g); let op = 0; for (let i = 3; i < r.frames[0].d.length; i += 4) if (r.frames[0].d[i]) op++;
    assert.ok(op > 20, k + ' 비지 않음 ' + op);
    if (t.anim) assert.ok(r.frames.length > 1 && r.frames.some(f => !same(f, r.frames[0])), k + ' 움직임');
    if (t.tile) { const s = C.seam(r.frames[0]); assert.ok((s.h + s.v) / 2 / s.inner < 1.5, k + ' 이음매 ' + JSON.stringify(s)); }
    if (t.variants) { const a = (await C.evaluate(g, { variant: 1 })).out, b = (await C.evaluate(g, { variant: 2 })).out; assert.ok(!same(a, b) && same(a, (await C.evaluate(g, { variant: 1 })).out), k + ' 변형'); }
  }
});

test('저장 경로 검사: assets/ 아래 .png 만 · game: · 바깥 · .. · 다른 확장자 거부 · 내보내기 검사', () => {
  assert.deepStrictEqual(C.checkOutPath('assets/compose/a.png'), []);
  for (const bad of ['game:sprites/items.png', '/etc/x.png', 'C:\\x.png', 'assets/../x.png', 'sprites/a.png', 'assets/a.jpg', '']) assert.ok(C.checkOutPath(bad).length, bad);
  const g = { w: 8, h: 8, frames: 2 }; assert.ok(C.checkExport(g, [C.img(8, 8)]).probs.some(m => /프레임 수/.test(m)));
  assert.ok(C.checkExport(g, [C.img(8, 8), C.img(8, 8)]).notes.some(m => /투명/.test(m)));
});

test('예전 그래프(12차 형식) · 모르는 노드: 그대로 계산 · 모르는 노드의 값은 보존 · 판 올리기는 바꿀 것만', async () => {
  const old = { id: 'w', name: 'w', w: 16, h: 16, frames: 1, fps: 8, out: '', nodes: [{ id: 'a', type: 'bricks', x: 20, y: 30, p: { kind: 'bricks', bw: 16, bh: 8 } }, { id: 'b', type: 'noise', x: 20, y: 230, p: { scale: 6 } }, { id: 'm', type: 'blend', x: 240, y: 110, p: { mode: 'multiply', alpha: 55 } }, { id: 'z', type: 'future_node', x: 0, y: 0, p: { secret: 42 } }, { id: 'o', type: 'out', x: 680, y: 110, p: {} }],
    links: [{ from: 'a', to: 'm', port: 'a' }, { from: 'b', to: 'm', port: 'b' }, { from: 'm', to: 'o', port: 'a' }, { from: 'z', to: 'o', port: 'zz' }] };
  const before = JSON.stringify(old);
  assert.strictEqual(C.migrateGraph(old), false, '바꿀 것이 없음'); assert.strictEqual(JSON.stringify(old), before, '데이터 그대로');
  const r = await C.evaluate(old); assert.ok(r.errors.z.some(m => /모르는 노드/.test(m))); assert.strictEqual(r.status.m, 'ok'); assert.ok(r.out.d.some(v => v));
  assert.strictEqual(old.nodes.find(n => n.id === 'z').p.secret, 42);
  const noPort = { nodes: [], links: [{ from: 'a', to: 'b' }] }; assert.strictEqual(C.migrateGraph(noPort), true); assert.strictEqual(noPort.links[0].port, 'a');
});

test('식: 정해진 이름만 (임의 코드는 실행하지 않음) · 잘못된 식은 기본값', () => {
  C.setCur(.25, 2, 8);
  assert.strictEqual(C.N('t*4', 0), 1); assert.strictEqual(C.N('frame+1', 0), 3); assert.ok(Math.abs(C.N('sin(t*2*pi)', 0) - 1) < 1e-9);
  for (const bad of ['process.exit()', 'this.constructor', 'require("fs")', 'alert(1)', 'x=1', '`a`', 'globalThis']) { assert.ok(!C.exprOk(bad), bad); assert.strictEqual(C.N(bad, 7), 7); }
});

(async () => {
  let pass = 0, fail = 0;
  for (const t of tests) { if (filter && !t.name.includes(filter)) continue;
    try { await t.fn(); pass++; console.log('✓ ' + t.name); } catch (e) { fail++; console.log('✗ ' + t.name + '\n    ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n    ')); } }
  console.log(`\n${pass} 통과 · ${fail} 실패`); process.exit(fail ? 1 : 0);
})();

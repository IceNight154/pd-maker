// ================================================================
//  노드 합성기 (확장 기능 "compose") — 노드를 이어서 배경 · 타일 · 오브젝트 · 아이템 · 이펙트 그림을 만드는 픽셀 아트 도구
//    계산은 composecore.js (PDMComposeCore — 캔버스 없이 그림 버퍼로 · Node 시험과 같은 코드). 이 파일은 화면 · 저장 · 다른 편집기 연동
//    데이터: compose.json { list: [그래프], snippets: [{ id, name, nodes, links }], written: { 경로: 그래프 id } }
//      그래프 { id, name, w, h, frames, fps, cols, out, fmt, nodes: [{ id, type, x, y, p }], links: [{ from, to, port }] } — 12차까지와 같은 구조
//    화면: 왼쪽 = 노드 목록(찾기 · 즐겨찾기 · 분류) · 예제 · 조각 / 가운데 = 그래프 / 오른쪽 = 미리보기 · 고른 노드 값 · 저장 · 내보내기
//    결과는 프로젝트 assets/ 아래 PNG (한 장 · 시트 · PNG 시퀀스 · APNG · 변형 시트) — 게임 원본 그림은 덮어쓰지 않음
//    PDM.compose = { TYPES, core, evaluate(graph, cache, frame) → Promise<canvas>, evaluateAll, toSheet, render, forEffect, forFilter, fromImage }
// ================================================================
(function () {
  const { h, store } = PDM;
  const C = window.PDMComposeCore;
  const K = 'compose';
  const data = () => store.get(K) || {};
  const list = () => data().list || [];
  const TYPES = C.TYPES;

  // ---------------------------------------------------------------- 캔버스 ↔ 그림 버퍼
  const mk = (w, hh) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, hh); return c; };
  const cx = c => { const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = false; return g; };
  const toCanvas = b => { const c = mk(b.w, b.h); const id = new ImageData(new Uint8ClampedArray(b.d), b.w, b.h); cx(c).putImageData(id, 0, 0); return c; };
  const fromCanvas = c => { const d = cx(c).getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, d: new Uint8ClampedArray(d.data) }; };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  // ---------------------------------------------------------------- 호스트 (파일 그림 · 글자 · 이펙트 · 팔레트)
  let epoch = 0;   // 그림 파일이 바뀌면 올라감 → 파일을 읽는 노드의 캐시 열쇠가 바뀜
  if (PDM.assets && !PDM.assets._composeWrapped) { const inv = PDM.assets.invalidate, clr = PDM.assets.clear; PDM.assets.invalidate = r => { epoch++; return inv(r); }; PDM.assets.clear = () => { epoch++; return clr(); }; PDM.assets._composeWrapped = true; }
  const host = {
    epoch: () => epoch,
    palette: () => PDM.PALETTE || null,
    async loadImage(path) { let im = null; try { im = await PDM.assets.load(path); } catch (_) { im = null; } if (!im || !im.width) return null; const c = mk(im.width, im.height); cx(c).drawImage(im, 0, 0); return fromCanvas(c); },
    text(c, p, N) { const o = mk(c.w, c.h), g = cx(o); g.font = `${p.bold === true || p.bold === 'true' ? 'bold ' : ''}${Math.max(4, N(p.size, 10))}px ${p.font || 'monospace'}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = p.color || '#fff';
      g.fillText(String(p.text ?? ''), c.w * N(p.x, 50) / 100, c.h * N(p.y, 50) / 100); return fromCanvas(o); },
    async effect(c, p, N) { if (!PDM.effects || !PDM.effects.bake) return null; const fx = ((store.get('effects') || {}).list || []).find(x => x.id === p.fx); if (!fx) return null;
      const fr = await PDM.effects.bake(fx, { w: c.w, h: c.h, frames: c.frames, fps: c.fps, x: N(p.x, 50), y: N(p.y, 60), scale: N(p.scale, 1), warm: N(p.warm, 0), loop: p.loop === true || p.loop === 'true', seed: N(p.seed, 1) | 0 });
      return fr[c.frame] ? fromCanvas(fr[c.frame]) : null; },
  };
  const caches = new Map();   // 그래프 id → 캐시 (바뀐 노드와 그 아래만 다시)
  const cacheOf = id => caches.get(id) || caches.set(id, C.createCache(64 * 1024 * 1024)).get(id);

  // ---------------------------------------------------------------- 예전 API (다른 편집기 · 플러그인용 — 결과는 캔버스)
  async function evaluate(gr, _cache, fr) { const r = await C.evaluate(gr, { frame: fr | 0, cache: cacheOf(gr.id || '_'), host }); return toCanvas(r.out); }
  async function evaluateAll(gr) { const r = await C.evaluateFrames(gr, { cache: cacheOf(gr.id || '_'), host }); return r.frames.map(toCanvas); }
  function toSheet(frames, cols) { return toCanvas(C.sheet(frames.map(fromCanvas), cols | 0)); }
  async function render(gr, id, fr) { const r = await C.evaluate(gr, { frame: fr | 0, target: id, host, cache: cacheOf(gr.id || '_') }); const v = r.values[id]; return C.isImg(v) ? toCanvas(v) : mk(gr.w | 0 || 32, gr.h | 0 || 32); }
  PDM.compose = { TYPES, core: C, host, evaluate, evaluateAll, toSheet, render };
  PDM.composeExprOk = C.exprOk;

  // ---------------------------------------------------------------- 새 그래프 · 예제
  let seq = 0; const nid = () => 'n' + Date.now().toString(36).slice(-4) + (seq++).toString(36);
  const PRESETS = { blank: '빈 그래프', wall: '배경: 돌벽', floor: '배경: 바닥 타일', sky: '배경: 그라데이션 하늘', object: '오브젝트: 그림 + 외곽선 + 그림자', fountain: '움직임: 분수 (파티클 · 8프레임)', water: '움직임: 일렁이는 물 타일 (8프레임)' };
  for (const [k, t] of Object.entries(C.TEMPLATES)) PRESETS['tpl:' + k] = '예제: ' + t.name;
  function make(id, preset) {
    if (preset && preset.startsWith('tpl:')) { const g = C.template(preset.slice(4), { id, name: (C.TEMPLATES[preset.slice(4)] || {}).name || id }, nid); return g; }
    const g = { id, name: id, w: 64, h: 64, frames: 1, fps: 8, out: '', fmt: C.FORMAT, nodes: [], links: [] };
    const add = (type, x, y, p) => { const n = { id: nid(), type, x, y, p: p || {} }; g.nodes.push(n); return n.id; }, link = (from, to, port) => g.links.push({ from, to, port: port || 'a' });
    if (preset === 'wall') { const a = add('bricks', 20, 30, { kind: 'bricks', bw: 16, bh: 8, c1: '#7a7a7a', c2: '#231b3b', vary: 18 }), b = add('noise', 20, 230, { scale: 6, octaves: 3 }), m = add('blend', 240, 110, { mode: 'multiply', alpha: 55 }), p = add('palette', 460, 110, { pal: 'levels', levels: 5, dither: true }), o = add('out', 680, 110); link(a, m, 'a'); link(b, m, 'b'); link(m, p); link(p, o); }
    else if (preset === 'floor') { const a = add('bricks', 20, 30, { kind: 'grid', bw: 16, bh: 16, c1: '#4b3f73', c2: '#231b3b', vary: 10 }), b = add('noise', 20, 230, { scale: 4, octaves: 2, contrast: 140 }), m = add('blend', 240, 110, { mode: 'overlay', alpha: 45 }), o = add('out', 460, 110); link(a, m, 'a'); link(b, m, 'b'); link(m, o); }
    else if (preset === 'sky') { g.w = 128; g.h = 72; const a = add('gradient', 20, 30, { c1: '#231b3b', c2: '#a58bff', steps: 7, dither: true }), b = add('noise', 20, 230, { scale: 24, octaves: 3, contrast: 160 }), t = add('threshold', 240, 230, { level: 150 }), m = add('blend', 460, 110, { mode: 'screen', alpha: 35 }), o = add('out', 680, 110); link(a, m, 'a'); link(b, t); link(t, m, 'b'); link(m, o); }
    else if (preset === 'object') { g.w = 32; g.h = 32; const a = add('shape', 20, 60, { kind: 'ellipse', color: '#e6b95c', w: 55, h: 55 }), ol = add('outline', 240, 60, { color: '#231b3b' }), s = add('shadow', 460, 60, { dx: 1, dy: 2, alpha: 45 }), o = add('out', 680, 60); link(a, ol); link(ol, s); link(s, o); }
    else if (preset === 'fountain') { g.w = 32; g.h = 32; g.frames = 8; g.fps = 8;
      const base = add('shape', 20, 30, { kind: 'rect', color: '#7a7a7a', w: 70, h: 22, x: 50, y: 86 }), bv = add('bevel', 240, 30, {}), ol = add('outline', 460, 30, { color: '#231b3b' });
      const pt = add('particles', 20, 250, { count: 40, x: 50, y: 70, angle: -90, spread: 50, speed: 34, gravity: 70, life: 0.85, c1: '#dcd5ef', c2: '#6ab2e6' }), m = add('blend', 680, 130, {}), o = add('out', 900, 130);
      link(base, bv); link(bv, ol); link(ol, m, 'a'); link(pt, m, 'b'); link(m, o); }
    else if (preset === 'water') { g.w = 16; g.h = 16; g.frames = 8; g.fps = 6;
      const n = add('noise', 20, 30, { scale: 5, octaves: 2, contrast: 150 }), cm = add('colormap', 240, 30, { c1: '#2b4c7e', c2: '#3f7fc0', c3: '#9fd6ef', steps: 4 }), w = add('wave', 460, 30, { amp: 2, len: 16, phase: 't' }), o = add('out', 680, 30); link(n, cm); link(cm, w); link(w, o); }
    else add('out', 460, 110);
    return g;
  }
  const ops = PDM.listOps({ K, label: '합성 그림', title: '노드 합성기', icon: '🧩', prefix: 'comp', make, presets: PRESETS, clean: c => { c.out = ''; } });
  const extOn = () => store.edit('project', '확장 기능 켜기: 노드 합성기', r => { r.extensions = Object.assign({}, r.extensions, { compose: true }); });
  const write = async (rel, canvasOrUrl) => { await pdm.writeDataURL(store.abs(rel), typeof canvasOrUrl === 'string' ? canvasOrUrl : canvasOrUrl.toDataURL('image/png')); PDM.assets.invalidate(rel); };

  /** 이펙트 이미터의 알갱이 그림을 노드 합성기로 (12차와 같음) */
  PDM.compose.forEffect = async function (fx, em) {
    const e = (fx.emitters || [])[em]; if (!e) return null;
    const sp = e.sprite || {}, png = sp.png && !/^(game|builtin):/.test(sp.png) ? sp.png : '';
    const have = png && list().find(x => (x.out || `assets/compose/${x.id}.png`) === png);
    if (have) { extOn(); ops.show(have.id); return png; }
    if (png) { const fw = +sp.fw > 0 ? +sp.fw : 0, fh = +sp.fh > 0 ? +sp.fh : 0; await PDM.compose.fromImage(png, png, fw || 16, fh || 16); return png; }
    const rel = `assets/fx/${fx.id}_${em + 1}.png`;
    let id = String(fx.id + '_' + (em + 1)).replace(/[^A-Za-z0-9_]/g, '_'), k = 2; const base = id; while (list().some(x => x.id === id)) id = base + '_' + k++;
    const g = make(id, 'blank'); g.name = `${fx.name || fx.id} 알갱이 ${em + 1}`; g.w = 16; g.h = 16; g.out = rel;
    const o = g.nodes.find(n => n.type === 'out'), a = { id: nid(), type: 'shape', x: 40, y: 80, p: { kind: 'ellipse', color: '#ffffff', w: 45, h: 45 } }, b = { id: nid(), type: 'glow', x: 260, y: 80, p: {} };
    g.nodes.unshift(a, b); g.links.push({ from: a.id, to: b.id, port: 'a' }, { from: b.id, to: o.id, port: 'a' }); o.x = 480; o.y = 80;
    try { const img = await evaluate(g, null, 0); await write(rel, img); if (PDM.effects && PDM.effects.invalidate) PDM.effects.invalidate(rel); }
    catch (er) { toast('알갱이 그림을 만들지 못했습니다: ' + (er.message || er), 'bad'); return null; }
    extOn();
    store.transaction('알갱이 그림 (노드 합성기)', () => {
      store.edit(K, '합성 그림 추가', r => { r.list = r.list || []; r.list.push(g); r.written = Object.assign({}, r.written, { [rel]: id }); });
      store.edit('effects', '알갱이 그림', r => { const f = r.list.find(x => x.id === fx.id), e2 = f && f.emitters[em]; if (e2) e2.sprite = Object.assign({ fps: 10 }, e2.sprite || {}, { png: rel, fw: 0, fh: 0, frames: '', anim: 'none' }); });
    });
    ops.show(id); return rel;
  };
  /** 화면 필터의 그림 층을 노드 합성기로 (12차와 같음) */
  PDM.compose.forFilter = async function (f, li) {
    const l = (f.layers || [])[li]; if (!l) return null;
    const png = l.png && !/^(game|builtin):/.test(l.png) ? l.png : '';
    const have = png && list().find(x => (x.out || `assets/compose/${x.id}.png`) === png);
    if (have) { extOn(); ops.show(have.id); return png; }
    const shared = png && /^assets\/filters\/[a-z]+\.png$/.test(png);
    const rel = !png || shared ? `assets/filters/${f.id}_${li + 1}.png` : png;
    let id = String(f.id + '_' + (li + 1)).replace(/[^A-Za-z0-9_]/g, '_'), k = 2; const base = id; while (list().some(x => x.id === id)) id = base + '_' + k++;
    const g = make(id, 'blank'); g.name = `${f.name || f.id} 필터 그림 ${li + 1}`; g.w = 64; g.h = 64; g.out = rel;
    const o = g.nodes.find(n => n.type === 'out'); o.x = 480; o.y = 80;
    if (png) { let im = null; try { im = await PDM.assets.load(png); } catch (_) { im = null; }
      const src = `assets/compose/src_${id}.png`; try { await pdm.copy(PDM.assets.resolvePath(png), store.abs(src)); PDM.assets.invalidate(src); } catch (e) { toast('그림을 복사하지 못했습니다: ' + (e.message || e), 'bad'); return null; }
      if (im) { g.w = im.width; g.h = im.height; }
      const a = { id: nid(), type: 'image', x: 40, y: 80, p: { file: src, fit: 'topleft' } }; g.nodes.unshift(a); g.links.push({ from: a.id, to: o.id, port: 'a' }); }
    else { const a = { id: nid(), type: 'noise', x: 40, y: 80, p: { scale: 8, octaves: 3 } }, b = { id: nid(), type: 'threshold', x: 260, y: 80, p: { level: 150 } }; g.nodes.unshift(a, b); g.links.push({ from: a.id, to: b.id, port: 'a' }, { from: b.id, to: o.id, port: 'a' }); }
    try { const img = await evaluate(g, null, 0); await write(rel, img); if (PDM.filters) PDM.filters.invalidate(rel); }
    catch (er) { toast('필터 그림을 만들지 못했습니다: ' + (er.message || er), 'bad'); return null; }
    extOn();
    store.transaction('필터 그림 (노드 합성기)', () => {
      store.edit(K, '합성 그림 추가', r => { r.list = r.list || []; r.list.push(g); r.written = Object.assign({}, r.written, { [rel]: id }); });
      store.edit('filters', '필터 그림', r => { const x = r.list.find(y => y.id === f.id), l2 = x && x.layers[li]; if (l2) Object.assign(l2, { png: rel, frames: 1, fw: 0 }); });
    });
    ops.show(id); return rel;
  };
  /** 다른 편집기의 그림을 노드 합성기로: 원본을 assets/compose/src_… 로 복사해 "그림 파일" 노드에 넣음 (12차와 같음) */
  PDM.compose.fromImage = async function (rel, saveRel, w, hh) {
    const base = String(saveRel || rel).replace(/\\/g, '/').split('/').pop().replace(/\.png$/i, '').replace(/[^A-Za-z0-9_]/g, '_') || 'image';
    let id = base, k = 2; while (list().some(x => x.id === id)) id = base + '_' + k++;
    const src = `assets/compose/src_${id}.png`;
    try { await pdm.copy(PDM.assets.resolvePath(rel), store.abs(src)); } catch (e) { toast('그림을 복사하지 못했습니다: ' + (e.message || e), 'bad'); return null; }
    PDM.assets.invalidate(src);
    let im = null; try { im = await PDM.assets.load(src); } catch (_) { im = null; }
    const g = make(id, 'blank'); g.name = base; g.w = (im && im.width) || w || 32; g.h = (im && im.height) || hh || 32; g.out = saveRel && !/^(game|builtin):/.test(saveRel) ? saveRel : `assets/compose/${id}.png`;
    const a = { id: nid(), type: 'image', x: 40, y: 110, p: { file: src, fit: 'topleft' } }; g.nodes.unshift(a); g.links.push({ from: a.id, to: g.nodes.find(n => n.type === 'out').id, port: 'a' });
    extOn();
    store.edit(K, '합성 그림 추가', r => { r.list = r.list || []; r.list.push(g); if (saveRel) r.written = Object.assign({}, r.written, { [g.out]: id }); });
    ops.show(id); return id;
  };

  // ---------------------------------------------------------------- 화면 상수 · 저장되는 화면 설정
  const NW = 156, NHEAD = 24, THUMB = 64, PORT_GAP = 18;
  const PCOL = { image: '#5fd6b4', mask: '#c8c8d8', number: '#f0a24a', color: '#e07ab8' };
  const LS = { get(k, d) { try { const v = localStorage.getItem('pdm.compose.' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem('pdm.compose.' + k, JSON.stringify(v)); } catch (_) { /* 저장 안 됨 */ } } };
  /** 노드에 그릴 입력 칸: 그림 · 마스크 칸 + 이어진 값 칸(p:…) */
  const shownPorts = (gr, n, T) => T.ins.concat(C.inPorts(T).filter(q => q.param && gr.links.some(l => l.to === n.id && l.port === q.k)));
  const nodeHeight = (gr, n, T) => NHEAD + (T.out === 'number' || T.out === 'color' ? 30 : THUMB + 14) + Math.max(0, shownPorts(gr, n, T).length - 3) * PORT_GAP;
  const portY = i => NHEAD + 12 + i * PORT_GAP;
  const fmtVal = v => typeof v === 'number' ? (Math.round(v * 1000) / 1000).toString() : String(v);
  let autosaveTimer = 0;

  PDM.registerEditor({
    id: K, icon: '🧩', title: () => '노드 합성기',
    match: k => k === K,
    tree: () => store.isOpen ? [ops.treeNode(57)] : [],
    render(key, ctx) {
      const st = ctx.state = ctx.state || { sel: [], tile: false, zoom: 4, frame: 0, play: false, gz: 1, q: '', bg: LS.get('bg', 'checker'), compare: false, auto: LS.get('auto', true), left: LS.get('left', true), right: LS.get('right', true), cat: '' };
      if (!Array.isArray(st.sel)) st.sel = st.sel ? [st.sel] : [];
      const all = list(); ops.take(st);
      if (!all.some(x => x.id === st.id)) st.id = (all[0] || {}).id;
      const idx = all.findIndex(x => x.id === st.id), gr = all[idx];
      const intro = h('p', { class: 'hint' }, '노드를 이어서 픽셀 아트 · 타일 · 이펙트 그림을 만듭니다. 출력 점(오른쪽)을 끌어 입력 점(왼쪽)에 놓으면 연결 — 종류(그림 · 마스크 · 숫자 · 색)가 맞아야 이어집니다. 숫자 · 색 노드를 노드 몸통에 놓으면 그 노드의 숫자 · 색 칸에 이어집니다. 빈 곳 끌기 = 여러 개 고르기 · 가운데 단추(또는 Space+끌기) = 화면 이동 · Ctrl+휠 = 확대 · F = 화면 맞춤 · Delete = 지우기 · Ctrl+C/V/D = 복사 · 붙여넣기 · 복제.');
      const head = h('div', { class: 'hstack wrap mb-2' }, all.map(x => h('button', { class: 'btn sm' + (x.id === st.id ? ' pri' : ''), onclick: () => { st.id = x.id; st.sel = []; ctx.refresh(); } }, x.name || x.id)));
      if (!gr) return h('div', { class: 'editor cmp-editor' }, h('h2', {}, '🧩 노드 합성기'), intro, ops.bar(null), templateBox(null));
      const edit = (label, fn, silent) => { const r = store.edit(K, label, d => fn(d.list[idx]), silent ? { silent: true } : undefined); if (r) scheduleAutosave(); return r; };
      const cur = () => (store.get(K).list || [])[idx];

      // ================= 그래프 영역
      const ext = () => { let mx = 1200, my = 700; for (const n of gr.nodes) { mx = Math.max(mx, (n.x || 0) + NW + 400); my = Math.max(my, (n.y || 0) + 300); } return [mx, my]; };
      const [AW, AH] = ext();
      const area = h('div', { class: 'cmp-area', style: { position: 'relative', width: AW + 'px', height: AH + 'px' } });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('width', AW); svg.setAttribute('height', AH); svg.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;overflow:visible';
      area.append(svg);
      const scroll = h('div', { class: 'cmp-scroll', tabindex: 0 }, area);
      const thumbs = {}, els = {}, badges = {}, vals = {};
      const pos = {}; gr.nodes.forEach(n => { pos[n.id] = { x: n.x || 0, y: n.y || 0 }; });
      const nodeOf = id => gr.nodes.find(x => x.id === id);
      const isSel = id => st.sel.includes(id);
      let analysis = C.analyze(gr), lastRes = null;
      const outPt = n => [pos[n.id].x + NW, pos[n.id].y + NHEAD + 12];
      const inPt = (n, port) => { const T = TYPES[n.type]; if (!T) return [pos[n.id].x, pos[n.id].y + NHEAD]; const sp = shownPorts(gr, n, T), i = sp.findIndex(q => q.k === port); return [pos[n.id].x, pos[n.id].y + portY(i < 0 ? 0 : i)]; };
      // 고른 노드가 기대는 노드들 (윗줄) — 연결을 굵게
      const upstream = () => { const s = new Set(); const walk = id => { for (const u of analysis.up[id] || []) if (!s.has(u.from)) { s.add(u.from); walk(u.from); } }; st.sel.forEach(walk); return s; };
      function drawLinks(temp, guides) {
        svg.innerHTML = ''; const ns = 'http://www.w3.org/2000/svg', ups = upstream();
        const path = (a, b, color, opts) => { const d = Math.max(30, Math.abs(b[0] - a[0]) * .5), p = document.createElementNS(ns, 'path');
          p.setAttribute('d', `M${a[0]},${a[1]} C${a[0] + d},${a[1]} ${b[0] - d},${b[1]} ${b[0]},${b[1]}`); p.setAttribute('fill', 'none'); p.setAttribute('stroke', color); p.setAttribute('stroke-width', opts.w || 2);
          if (opts.dash) p.setAttribute('stroke-dasharray', '5 4'); if (opts.op) p.setAttribute('opacity', opts.op);
          if (opts.i !== undefined) { p.style.pointerEvents = 'stroke'; p.style.cursor = 'pointer'; p.dataset.link = opts.i; p.addEventListener('click', () => edit('연결 끊기', g => { g.links.splice(opts.i, 1); })); const t = document.createElementNS(ns, 'title'); t.textContent = (opts.err ? '⚠ ' + opts.err + ' · ' : '') + '누르면 연결을 끊습니다'; p.append(t); }
          svg.append(p); };
        gr.links.forEach((l, i) => { const a = nodeOf(l.from), b = nodeOf(l.to); if (!a || !b) return; const TA = TYPES[a.type], err = analysis.linkErrors[i];
          const hot = st.sel.length && (isSel(l.to) || ups.has(l.to)) && (ups.has(l.from) || isSel(l.from));
          path(outPt(a), inPt(b, l.port), err ? '#ff6b6b' : PCOL[(TA || {}).out] || '#888', { i, dash: !!err, err, w: hot ? 3.5 : 2, op: st.sel.length && !hot ? .55 : 1 }); });
        if (temp) path(temp[0], temp[1], temp[2] || '#ffe27a', {});
        for (const gd of guides || []) { const ln = document.createElementNS(ns, 'line'); ln.setAttribute('x1', gd[0]); ln.setAttribute('y1', gd[1]); ln.setAttribute('x2', gd[2]); ln.setAttribute('y2', gd[3]); ln.setAttribute('stroke', '#ffe27a'); ln.setAttribute('stroke-dasharray', '3 3'); svg.append(ln); }
      }
      const order = {}; analysis.order.forEach((id, i) => { order[id] = i + 1; });
      gr.nodes.forEach(n => {
        const T = TYPES[n.type];
        if (!T) {   // 모르는 노드: 값은 그대로 지킴 (지우기만 할 수 있음)
          const el = h('div', { 'data-n': n.id, class: 'cmp-node unknown' + (isSel(n.id) ? ' sel' : ''), style: { left: pos[n.id].x + 'px', top: pos[n.id].y + 'px', width: NW + 'px' }, title: '이 판의 편집기에 없는 노드 — 값은 그대로 저장됩니다' },
            h('div', { class: 'cmp-head' }, '❓ ' + n.type), h('div', { class: 'cmp-body hint' }, '모르는 노드'));
          els[n.id] = el; area.append(el); return;
        }
        const val = T.out === 'number' || T.out === 'color';
        const cv = val ? null : h('canvas', { width: THUMB, height: THUMB, class: 'checker cmp-thumb' }); if (cv) thumbs[n.id] = cv;
        const vv = val ? h('div', { class: 'cmp-val mono' }, '…') : null; if (vv) vals[n.id] = vv;
        const badge = h('span', { class: 'cmp-badge', title: '실행 순서' }, '#' + (order[n.id] || '?')); badges[n.id] = badge;
        const sp = shownPorts(gr, n, T);
        const el = h('div', { 'data-n': n.id, class: 'cmp-node' + (isSel(n.id) ? ' sel' : '') + (n.type === 'out' ? ' out' : ''), style: { left: pos[n.id].x + 'px', top: pos[n.id].y + 'px', width: NW + 'px', minHeight: nodeHeight(gr, n, T) + 'px' }, title: T.desc || T.name },
          h('div', { class: 'cmp-head' }, badge, h('span', { class: 'cmp-name' }, T.name), h('span', { class: 'cmp-dot', 'data-dot': n.id })),
          h('div', { class: 'cmp-body' }, cv || vv),
          ...sp.map((q, i) => h('div', { 'data-in': q.k, class: 'cmp-port in', title: `입력 · ${C.PORT_TYPES[q.type]}${q.label ? ': ' + q.label : ''} — Alt+누르기 = 연결 끊기`, style: { top: (portY(i) - 6) + 'px', borderColor: PCOL[q.type], background: q.param ? PCOL[q.type] : 'var(--bg)' } },
            h('span', { class: 'cmp-plabel' }, q.param ? '⟵ ' + q.label.replace(/\s*\(.*\)$/, '') : q.label || ''))),
          n.type !== 'out' ? h('div', { 'data-out': '1', class: 'cmp-port out', title: `출력 · ${C.PORT_TYPES[T.out]} — 끌어서 입력에 놓기`, style: { top: (NHEAD + 6) + 'px', borderColor: PCOL[T.out], background: PCOL[T.out] } }) : null);
        els[n.id] = el; area.append(el);
      });
      drawLinks();
      // ---- 확대 · 이동 · 화면 맞춤
      const applyGz = () => { area.style.transform = `scale(${st.gz})`; area.style.transformOrigin = '0 0'; area.style.marginRight = (AW * (st.gz - 1)) + 'px'; area.style.marginBottom = (AH * (st.gz - 1)) + 'px'; if (zoomLbl) zoomLbl.textContent = Math.round(st.gz * 100) + '%'; };
      let zoomLbl = null;
      const setGz = (z, cxp, cyp) => { const old = st.gz; st.gz = clamp(Math.round(z * 20) / 20, .25, 2.5); const r = scroll.getBoundingClientRect(), px = cxp === undefined ? r.width / 2 : cxp, py = cyp === undefined ? r.height / 2 : cyp;
        const gx = (scroll.scrollLeft + px) / old, gy = (scroll.scrollTop + py) / old; applyGz(); scroll.scrollLeft = gx * st.gz - px; scroll.scrollTop = gy * st.gz - py; };
      const fit = () => { if (!gr.nodes.length) return; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const n of gr.nodes) { const T = TYPES[n.type]; x0 = Math.min(x0, pos[n.id].x); y0 = Math.min(y0, pos[n.id].y); x1 = Math.max(x1, pos[n.id].x + NW); y1 = Math.max(y1, pos[n.id].y + (T ? nodeHeight(gr, n, T) : 60)); }
        const r = scroll.getBoundingClientRect(); st.gz = clamp(Math.min((r.width - 40) / (x1 - x0 + 40), (r.height - 40) / (y1 - y0 + 40)), .25, 1.5); applyGz(); scroll.scrollLeft = (x0 - 20) * st.gz; scroll.scrollTop = (y0 - 20) * st.gz; };
      applyGz();
      scroll.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); const r = scroll.getBoundingClientRect(); setGz(st.gz * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
      // ---- 고르기 · 끌기 · 연결
      const at = e => { const r = area.getBoundingClientRect(); return [(e.clientX - r.left) / st.gz, (e.clientY - r.top) / st.gz]; };
      const selectOnly = ids => { st.sel = ids.slice(); for (const [id, el] of Object.entries(els)) el.classList.toggle('sel', isSel(id)); drawLinks(); drawSide(); };
      let drag = null, spaceDown = false;
      area.style.touchAction = 'none';
      area.addEventListener('dblclick', e => { if (e.target.closest('[data-n]')) return; const p = at(e); quickAdd(p[0], p[1]); });
      area.addEventListener('pointerdown', e => {
        const ne = e.target.closest('[data-n]');
        if (e.button === 1 || (e.button === 0 && spaceDown)) { e.preventDefault(); drag = { type: 'pan', sx: e.clientX, sy: e.clientY, l: scroll.scrollLeft, t: scroll.scrollTop }; return; }
        if (e.button !== 0) return;
        const p = at(e);
        if (!ne) { e.preventDefault(); drag = { type: 'box', a: p, b: p, add: e.shiftKey || e.ctrlKey || e.metaKey, base: st.sel.slice(), el: null }; return; }
        const id = ne.dataset.n, n = nodeOf(id); e.preventDefault();
        const pe = e.target.closest('[data-in]');
        if (pe && e.altKey) { edit('연결 끊기', g => { g.links = g.links.filter(l => !(l.to === id && l.port === pe.dataset.in)); }); return; }
        if (e.target.closest('[data-out]')) { drag = { type: 'link', from: id, a: outPt(n), color: PCOL[(TYPES[n.type] || {}).out] }; return; }
        if (e.shiftKey || e.ctrlKey || e.metaKey) { selectOnly(isSel(id) ? st.sel.filter(x => x !== id) : st.sel.concat(id)); return; }
        if (!isSel(id)) selectOnly([id]);
        drag = { type: 'move', id, ids: st.sel.slice(), start: p, orig: Object.fromEntries(st.sel.map(x => [x, Object.assign({}, pos[x])])), moved: false };
      });
      const onMove = e => { if (!drag) return; if (!area.isConnected) { drag = null; return; }
        if (drag.type === 'pan') { scroll.scrollLeft = drag.l - (e.clientX - drag.sx); scroll.scrollTop = drag.t - (e.clientY - drag.sy); return; }
        const p = at(e);
        if (drag.type === 'box') { drag.b = p; const x0 = Math.min(drag.a[0], p[0]), y0 = Math.min(drag.a[1], p[1]), x1 = Math.max(drag.a[0], p[0]), y1 = Math.max(drag.a[1], p[1]);
          if (!drag.el) { drag.el = h('div', { class: 'cmp-box' }); area.append(drag.el); } Object.assign(drag.el.style, { left: x0 + 'px', top: y0 + 'px', width: (x1 - x0) + 'px', height: (y1 - y0) + 'px' });
          const hit = gr.nodes.filter(n => pos[n.id].x < x1 && pos[n.id].x + NW > x0 && pos[n.id].y < y1 && pos[n.id].y + 60 > y0).map(n => n.id);
          st.sel = drag.add ? [...new Set(drag.base.concat(hit))] : hit; for (const [id, el] of Object.entries(els)) el.classList.toggle('sel', isSel(id)); return; }
        if (drag.type === 'move') { drag.moved = true; let dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
          // 정렬 보조선: 끌고 있는 노드의 왼쪽 · 가운데 · 위가 다른 노드와 6px 안이면 맞춤 (아니면 10px 격자)
          const o = drag.orig[drag.id], nx = o.x + dx, ny = o.y + dy, guides = []; let sx = null, sy = null;
          for (const n of gr.nodes) { if (drag.ids.includes(n.id)) continue; const q = pos[n.id];
            if (sx === null && Math.abs(q.x - nx) < 6) { sx = q.x - o.x; guides.push([q.x, Math.min(q.y, ny) - 10, q.x, Math.max(q.y, ny) + 80]); }
            if (sx === null && Math.abs(q.x + NW / 2 - (nx + NW / 2)) < 6) { sx = q.x - o.x; guides.push([q.x + NW / 2, Math.min(q.y, ny) - 10, q.x + NW / 2, Math.max(q.y, ny) + 80]); }
            if (sy === null && Math.abs(q.y - ny) < 6) { sy = q.y - o.y; guides.push([Math.min(q.x, nx) - 10, q.y, Math.max(q.x, nx) + NW + 10, q.y]); } }
          dx = sx !== null ? sx : Math.round((o.x + dx) / 10) * 10 - o.x; dy = sy !== null ? sy : Math.round((o.y + dy) / 10) * 10 - o.y;
          for (const id of drag.ids) { const q = drag.orig[id]; pos[id] = { x: Math.max(0, q.x + dx), y: Math.max(0, q.y + dy) }; els[id].style.left = pos[id].x + 'px'; els[id].style.top = pos[id].y + 'px'; }
          drawLinks(null, guides); return; }
        drawLinks([drag.a, p, drag.color]); };
      const onUp = e => { if (!drag) return; const d = drag; drag = null; if (!area.isConnected) return;
        if (d.type === 'pan') return;
        if (d.type === 'box') { if (d.el) d.el.remove(); selectOnly(st.sel); return; }
        if (d.type === 'move') { if (d.moved) edit(d.ids.length > 1 ? `노드 ${d.ids.length}개 이동` : '노드 이동', g => { for (const id of d.ids) { const n = g.nodes.find(x => x.id === id); if (n) { n.x = pos[id].x; n.y = pos[id].y; } } }, true); drawLinks(); return; }
        const t = document.elementFromPoint(e.clientX, e.clientY), ne = t && t.closest && t.closest('[data-n]');
        if (!ne || ne.dataset.n === d.from) { drawLinks(); return; }
        connect(d.from, ne.dataset.n, (t.closest('[data-in]') || {}).dataset ? t.closest('[data-in]').dataset.in : null, e); };
      /** 연결: 칸을 정하지 않았으면 비어 있고 종류가 맞는 칸 (숫자 · 색이면 고르는 창) — 종류가 다르면 이유를 알림 */
      async function connect(from, to, port, ev) {
        const A = nodeOf(from), Bn = nodeOf(to), TA = A && TYPES[A.type], TB = Bn && TYPES[Bn.type];
        if (!TA || !TB) { drawLinks(); return; }
        const ports = C.inPorts(TB).filter(q => C.compatible(TA.out, q.type));
        if (!ports.length) { toast(`「${TB.name}」 에는 ${C.PORT_TYPES[TA.out]}을(를) 이을 칸이 없습니다`, 'bad'); drawLinks(); return; }
        let k = port;
        if (k) { const q = C.portOf(TB, k); if (!q || !C.compatible(TA.out, q.type)) { toast(`종류가 맞지 않습니다: ${C.PORT_TYPES[TA.out]} → ${q ? C.PORT_TYPES[q.type] : '?'} — 연결하지 않았습니다`, 'bad'); drawLinks(); return; } }
        else if (TA.out === 'number' || TA.out === 'color') { k = await pickPort(ports, ev); if (!k) { drawLinks(); return; } }
        else { const used = q => gr.links.some(l => l.to === to && l.port === q.k); k = (ports.find(q => !used(q) && !q.param) || ports.find(q => !q.param) || ports[0]).k; }
        // 연결하면 순환이 생기는지 미리 확인
        const test = C.analyze({ nodes: gr.nodes, links: gr.links.filter(l => !(l.to === to && l.port === k)).concat({ from, to, port: k }) });
        if (test.cycle.has(to)) { toast('순환 연결이 생겨 잇지 않았습니다 (출력이 다시 자기 입력으로 돌아옴)', 'bad'); drawLinks(); return; }
        edit('노드 연결', g => { g.links = g.links.filter(l => !(l.to === to && l.port === k)); g.links.push({ from, to, port: k }); });
      }
      function pickPort(ports, ev) { return new Promise(res => { const menu = h('div', { class: 'cmp-menu', style: { left: ev.clientX + 'px', top: ev.clientY + 'px' } }, h('div', { class: 'hint' }, '어느 칸에 이을까요?'),
        ports.map(q => h('button', { class: 'btn xs', onclick: () => { close(); res(q.k); } }, q.label || q.k)), h('button', { class: 'btn xs', onclick: () => { close(); res(null); } }, '취소'));
        const close = () => { menu.remove(); removeEventListener('pointerdown', away, true); }; const away = e2 => { if (!menu.contains(e2.target)) { close(); res(null); } };
        document.body.append(menu); setTimeout(() => addEventListener('pointerdown', away, true), 0); }); }
      addEventListener('pointermove', onMove); addEventListener('pointerup', onUp);
      // ---- 키보드
      const delSel = () => { const ids = st.sel.filter(id => { const n = nodeOf(id); return n && n.type !== 'out'; }); if (!ids.length) return; st.sel = []; edit(ids.length > 1 ? `노드 ${ids.length}개 삭제` : '노드 삭제', g => { g.nodes = g.nodes.filter(x => !ids.includes(x.id)); g.links = g.links.filter(l => !ids.includes(l.from) && !ids.includes(l.to)); }); };
      const subgraph = ids => { const nodes = gr.nodes.filter(n => ids.includes(n.id) && n.type !== 'out').map(n => PDM.clone(n)); const s = new Set(nodes.map(n => n.id)); return { nodes, links: gr.links.filter(l => s.has(l.from) && s.has(l.to)).map(l => PDM.clone(l)) }; };
      /** 노드 묶음 넣기 (붙여넣기 · 조각 · 복제) — 새 id, 안쪽 연결 유지, (dx,dy) 만큼 옮김 */
      const insert = (pk, dx, dy, label) => { if (!pk || !pk.nodes || !pk.nodes.length) return; const map = {}; const nodes = pk.nodes.map(n => { const id = nid(); map[n.id] = id; return Object.assign(PDM.clone(n), { id, x: Math.max(0, (n.x || 0) + dx), y: Math.max(0, (n.y || 0) + dy) }); });
        const links = (pk.links || []).filter(l => map[l.from] && map[l.to]).map(l => ({ from: map[l.from], to: map[l.to], port: l.port }));
        st.sel = nodes.map(n => n.id); edit(label || '노드 붙여넣기', g => { g.nodes.push(...nodes); g.links.push(...links); }); };
      const dupSel = () => insert(subgraph(st.sel), 30, 30, '노드 복제');
      ctx.copy = () => { if (!st.sel.length) return false; const sg = subgraph(st.sel); if (!sg.nodes.length) return false; PDM.clip.set('compose-nodes', sg, `노드 ${sg.nodes.length}개`); return true; };
      ctx.cut = () => { if (ctx.copy() === false) return false; delSel(); return true; };
      ctx.paste = c => { if (!c || c.kind !== 'compose-nodes') return false; const r = scroll.getBoundingClientRect(), x0 = Math.min(...c.payload.nodes.map(n => n.x || 0)), y0 = Math.min(...c.payload.nodes.map(n => n.y || 0));
        insert(c.payload, scroll.scrollLeft / st.gz + 40 - x0, scroll.scrollTop / st.gz + 40 - y0); void r; return true; };
      const onKey = e => { if (!area.isConnected || document.querySelector('.modal-bg')) return; if (/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) return;
        if (e.key === ' ') { spaceDown = e.type === 'keydown'; if (spaceDown && scroll.matches(':hover')) e.preventDefault(); return; }
        if (e.type !== 'keydown') return;
        if (e.key === 'Delete' || e.key === 'Backspace') { if (!st.sel.length) return; e.preventDefault(); delSel(); }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); dupSel(); }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && scroll.matches(':hover')) { e.preventDefault(); selectOnly(gr.nodes.map(n => n.id)); }
        else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f' && scroll.matches(':hover')) { e.preventDefault(); fit(); }
        else if (st.sel.length && /^Arrow/.test(e.key)) { e.preventDefault(); const s = e.shiftKey ? 10 : 1, dx = e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, dy = e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0;
          edit('노드 이동', g => { for (const id of st.sel) { const n = g.nodes.find(x => x.id === id); if (n) { n.x = Math.max(0, (n.x || 0) + dx); n.y = Math.max(0, (n.y || 0) + dy); } } }); } };
      addEventListener('keydown', onKey); addEventListener('keyup', onKey);
      // ---- 정렬
      const align = how => { const ids = st.sel.filter(id => nodeOf(id)); if (ids.length < 2) return; const ns = ids.map(nodeOf);
        edit('노드 정렬', g => { const gn = ids.map(id => g.nodes.find(x => x.id === id)), xs = gn.map(n => n.x || 0), ys = gn.map(n => n.y || 0);
          if (how === 'left') gn.forEach(n => { n.x = Math.min(...xs); }); else if (how === 'top') gn.forEach(n => { n.y = Math.min(...ys); });
          else if (how === 'hcenter') { const m = Math.round(xs.reduce((a, b) => a + b, 0) / xs.length); gn.forEach(n => { n.x = m; }); }
          else if (how === 'vcenter') { const m = Math.round(ys.reduce((a, b) => a + b, 0) / ys.length); gn.forEach(n => { n.y = m; }); }
          else if (how === 'hdist') { const s = gn.slice().sort((a, b) => a.x - b.x), x0 = s[0].x, x1 = s[s.length - 1].x; s.forEach((n, i) => { n.x = Math.round(x0 + (x1 - x0) * i / (s.length - 1)); }); }
          else if (how === 'vdist') { const s = gn.slice().sort((a, b) => a.y - b.y), y0 = s[0].y, y1 = s[s.length - 1].y; s.forEach((n, i) => { n.y = Math.round(y0 + (y1 - y0) * i / (s.length - 1)); }); } });
        void ns; };
      /** 정리: 실행 순서의 깊이로 열을 나눠 놓음 */
      const tidy = () => { const depth = {}; for (const id of analysis.order) depth[id] = Math.max(0, ...(analysis.up[id] || []).map(u => (depth[u.from] || 0) + 1));
        edit('노드 정리', g => { const rows = {}; for (const n of g.nodes) { const d = depth[n.id] || 0; rows[d] = (rows[d] || 0); n.x = 20 + d * (NW + 70); n.y = 20 + rows[d] * 150; rows[d]++; } }); };

      // ================= 계산 · 미리보기
      const big = h('canvas', { class: 'cmp-big' }), info = h('div', { class: 'hint cmp-info' }), status = h('div', { class: 'cmp-status' }), prevC = h('canvas', { class: 'cmp-big' });
      let token = 0, lastOutBuf = null, prevOutBuf = null, playTimer = 0, busy = false, stopReq = false;
      const setStatus = (kind, txt) => { status.className = 'cmp-status ' + kind; status.textContent = txt; };
      const drawBig = (cv, buf) => { const z = Math.max(1, st.zoom | 0), rep = st.tile ? 3 : 1; cv.width = buf.w * z * rep; cv.height = buf.h * z * rep; const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
        const bg = st.bg; cv.className = 'cmp-big' + (bg === 'checker' ? ' checker' : ''); if (bg !== 'checker') { g.fillStyle = bg === 'black' ? '#000' : bg === 'white' ? '#fff' : bg === 'gray' ? '#808080' : '#000'; g.fillRect(0, 0, cv.width, cv.height); }
        const c = toCanvas(buf); for (let j = 0; j < rep; j++) for (let i = 0; i < rep; i++) g.drawImage(c, i * buf.w * z, j * buf.h * z, buf.w * z, buf.h * z); };
      async function recompute(force) {
        if (!st.auto && !force) { setStatus('idle', '자동 계산 꺼짐 — ▶ 계산 을 누르세요'); return; }
        const my = ++token, g2 = cur(); if (!g2) return; stopReq = false; busy = true;
        const nf = Math.max(1, g2.frames | 0 || 1); if (st.frame >= nf) st.frame = 0;
        setStatus('busy', '계산 중…');
        let res;
        try { res = await C.evaluate(g2, { frame: st.frame, cache: cacheOf(g2.id), host, all: true, cancelled: () => stopReq || my !== token }); }
        catch (e) { busy = false; setStatus('bad', '계산 실패: ' + (e.message || e)); return; }
        busy = false;
        if (my !== token || !area.isConnected) return;
        if (stopReq) { setStatus('idle', '멈춤'); return; }
        lastRes = res; analysis = res.analysis;
        if (lastOutBuf && (!prevOutBuf || !sameBuf(prevOutBuf, lastOutBuf))) prevOutBuf = lastOutBuf;
        lastOutBuf = res.out;
        // 노드 상태 · 썸네일 · 값
        for (const n of g2.nodes) { const el = els[n.id]; if (!el) continue; const s = res.status[n.id], er = res.errors[n.id], wn = res.warns[n.id];
          el.classList.toggle('err', s === 'error' || !!(er && er.length)); el.classList.toggle('blocked', s === 'blocked'); el.classList.toggle('warn', !!(wn && wn.length) && !(er && er.length));
          const dot = el.querySelector('[data-dot]'); if (dot) { dot.className = 'cmp-dot ' + (s || 'skip'); dot.title = s === 'cached' ? '캐시 (다시 계산하지 않음)' : s === 'ok' ? '계산함' : s === 'error' ? '실패' : s === 'blocked' ? '입력이 실패해서 건너뜀' : '쓰지 않음'; }
          el.title = [(TYPES[n.type] || {}).desc || '', ...(er || []).map(x => '⛔ ' + x), ...(wn || []).map(x => '⚠ ' + x)].filter(Boolean).join('\n');
          const v = res.values[n.id];
          if (thumbs[n.id]) { const g = thumbs[n.id].getContext('2d'); g.imageSmoothingEnabled = false; g.clearRect(0, 0, THUMB, THUMB); if (C.isImg(v)) { const k = Math.min(THUMB / v.w, THUMB / v.h), w = Math.max(1, Math.round(v.w * k)), hh = Math.max(1, Math.round(v.h * k)); g.drawImage(toCanvas(v), (THUMB - w) / 2, (THUMB - hh) / 2, w, hh); } }
          if (vals[n.id]) { vals[n.id].textContent = v === undefined || v === null ? '—' : fmtVal(v); if (typeof v === 'string' && /^#/.test(v)) vals[n.id].style.boxShadow = `inset 18px 0 0 ${v}`; } }
        const ord = {}; res.order.forEach((id, i) => { ord[id] = i + 1; }); for (const [id, b] of Object.entries(badges)) b.textContent = '#' + (ord[id] || '?');
        drawLinks();
        drawPreview();
        const nErr = Object.values(res.errors).reduce((a, x) => a + x.length, 0), nWarn = Object.values(res.warns).reduce((a, x) => a + x.length, 0) + Object.keys(res.linkErrors).length;
        setStatus(nErr ? 'bad' : nWarn ? 'warn' : 'good', `${nErr ? `실패 ${nErr}` : '성공'}${nWarn ? ` · 알림 ${nWarn}` : ''} · 계산 ${res.stats.ran.length} · 캐시 ${res.stats.cached.length} · ${res.stats.ms}ms`);
        drawProblems();
      }
      const sameBuf = (a, b) => a.w === b.w && a.h === b.h && a.d.length === b.d.length && a.d.every((v, i) => v === b.d[i]);
      function drawPreview() {
        if (!lastRes) return; const g2 = cur(); const nf = Math.max(1, g2.frames | 0 || 1), sel1 = st.sel.length === 1 ? st.sel[0] : null, sv = sel1 && lastRes.values[sel1];
        const show = C.isImg(sv) ? sv : lastRes.out;
        drawBig(big, show);
        prevC.style.display = st.compare && prevOutBuf && !C.isImg(sv) ? '' : 'none'; if (st.compare && prevOutBuf && !C.isImg(sv)) drawBig(prevC, prevOutBuf);
        const sn = sel1 && nodeOf(sel1);
        info.textContent = `${sn && TYPES[sn.type] ? '고른 노드: ' + TYPES[sn.type].name + (C.isImg(sv) ? '' : ' (그림이 아님 — 결과를 보여 줌)') : '결과 (출력 노드)'} · ${show.w}×${show.h} px · 프레임 ${st.frame + 1}/${nf} · ${g2.fps || 8} fps` + (st.tile ? ' · 3×3 으로 이어 붙여 봄' : '') + (st.compare && prevOutBuf ? ' · 왼쪽: 지금 / 오른쪽: 바로 전' : '');
      }
      const problems = h('div', { class: 'cmp-problems' });
      function drawProblems() {
        problems.innerHTML = ''; if (!lastRes) return; const rows = [];
        for (const [id, l] of Object.entries(lastRes.errors)) l.forEach(m => rows.push(['bad', id, m]));
        for (const [id, l] of Object.entries(lastRes.warns)) l.forEach(m => rows.push(['warn', id, m]));
        Object.entries(lastRes.linkErrors).forEach(([i, m]) => { const l = gr.links[i]; if (l && !rows.some(r => r[2] === m)) rows.push(['warn', l.to, '연결: ' + m]); });
        if (!rows.length) return;
        problems.append(h('b', {}, `문제 ${rows.length}`), ...rows.slice(0, 30).map(([k, id, m]) => { const n = nodeOf(id), T = n && TYPES[n.type];
          return h('div', { class: 'cmp-prob ' + k }, h('a', { href: '#', onclick: e => { e.preventDefault(); if (n) { selectOnly([id]); const el = els[id]; if (el) el.scrollIntoView({ block: 'center', inline: 'center' }); } } }, id === '_graph' ? '그래프' : (T ? T.name : n ? n.type : id)), ' — ' + m); }));
      }
      const scheduleRecompute = (() => { let t = 0; return () => { clearTimeout(t); t = setTimeout(() => recompute(), 60); }; })();
      function scheduleAutosave() { if (!LS.get('autosave', false)) return; clearTimeout(autosaveTimer); autosaveTimer = setTimeout(async () => { try { await store.save(); PDM.log && PDM.log('노드 합성기: 자동 저장 (프로젝트)', 'ok'); } catch (e) { toast('자동 저장 실패: ' + (e.message || e), 'bad'); } }, 4000); }

      // ================= 오른쪽: 미리보기 · 값 · 저장 · 내보내기
      const nFrames = () => Math.max(1, (cur() || gr).frames | 0 || 1);
      const setPlay = on => { st.play = on; if (playTimer) { clearInterval(playTimer); playTimer = 0; }
        if (on && nFrames() > 1) playTimer = setInterval(() => { if (!area.isConnected) { clearInterval(playTimer); return; } if (busy) return; st.frame = (st.frame + 1) % nFrames(); if (frameIn) frameIn.value = st.frame; recompute(true); }, 1000 / Math.max(1, gr.fps | 0 || 8)); };
      let frameIn = null;
      const side = h('div', { class: 'cmp-side' + (st.right ? '' : ' closed') });
      const setP = (k, v) => { const id = st.sel[0]; edit('노드 값', g => { const n = g.nodes.find(x => x.id === id); if (n) { n.p = n.p || {}; n.p[k] = v; } }, true); scheduleRecompute(); };
      function paramEl(sel, [k, label, kind, def, opts]) {
        const cur0 = sel.p && sel.p[k] !== undefined ? sel.p[k] : def; let inp;
        const lk = gr.links.find(l => l.to === sel.id && l.port === 'p:' + k);
        if (lk) { const src = nodeOf(lk.from), v = lastRes && lastRes.values[lk.from];
          return PDM.ui.field(label, h('div', { class: 'hstack gap-2' }, h('span', { class: 'badge info' }, '⟵ ' + (src && TYPES[src.type] ? TYPES[src.type].name : lk.from) + (v !== undefined && v !== null ? ' = ' + fmtVal(v) : '')),
            h('button', { class: 'btn xs', title: '연결을 끊고 직접 값을 씀', onclick: () => edit('연결 끊기', g => { g.links = g.links.filter(l => !(l.to === sel.id && l.port === 'p:' + k)); }) }, '끊기'))); }
        if (kind === 'num') { inp = h('input', { type: 'text', value: cur0, class: 'mono', title: '숫자 또는 식 — t(0~1 한 바퀴) · frame · frames · pi · sin() cos() abs() floor() min() max() rand(n). 예: t*360 · sin(t*2*pi)*3 · 마우스 휠 = ±1 (Shift ±10 · Alt ±0.1)' });
          inp.oninput = () => { const v = inp.value.trim(), num = /^-?\d*\.?\d+$/.test(v); const ok = v !== '' && (num || C.exprOk(v)); inp.style.outline = ok ? '' : '1px solid var(--bad)'; inp.title = ok ? inp.title : '쓸 수 없는 식 — 정해진 이름(t frame frames pi sin cos abs floor min max rand)과 숫자 · 기호만'; if (ok) setP(k, num ? parseFloat(v) : v); };
          inp.addEventListener('wheel', e => { const v = inp.value.trim(); if (e.ctrlKey || (v !== '' && !/^-?\d*\.?\d+$/.test(v))) return; e.preventDefault();
            const step = e.altKey ? 0.1 : e.shiftKey ? 10 : 1, dec = e.altKey || /\.\d/.test(v) ? Math.max(1, (v.split('.')[1] || '').length) : 0, n = (parseFloat(v) || 0) + (e.deltaY < 0 ? step : -step);
            inp.value = dec ? n.toFixed(Math.min(3, dec)) : String(Math.round(n)); inp.dispatchEvent(new Event('input', { bubbles: true })); }, { passive: false }); }
        else if (kind === 'color') { inp = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cur0) ? cur0 : '#000000', style: { width: '48px', padding: 0 } }); inp.oninput = () => setP(k, inp.value); }
        else if (kind === 'bool') { const c = h('input', { type: 'checkbox', checked: cur0 === true || cur0 === 'true' }); c.onchange = () => setP(k, c.checked); return h('label', { class: 'check' }, c, label); }
        else if (kind === 'select') { inp = h('select', {}, Object.entries(opts || {}).map(([v, t]) => h('option', { value: v, selected: v === cur0 }, t))); inp.onchange = () => setP(k, inp.value); }
        else if (kind === 'colors') { const t = h('input', { type: 'text', value: cur0 || '', class: 'mono' }), sw = h('div', { class: 'cmp-swatches' });
          const drawSw = () => { sw.innerHTML = ''; C.colorList(t.value, []).forEach(cc => sw.append(h('span', { style: { background: C.hex(cc) } }))); }; drawSw();
          t.oninput = () => { drawSw(); setP(k, t.value); }; inp = h('div', {}, t, sw); }
        else if (kind === 'effect') { const fl = (store.get('effects') || {}).list || [];
          const s2 = h('select', {}, h('option', { value: '' }, fl.length ? '(고르기)' : '(만든 이펙트가 없습니다)'), fl.map(x => h('option', { value: x.id, selected: x.id === cur0 }, x.name || x.id))); s2.onchange = () => { setP(k, s2.value); ctx.refresh(); };
          inp = h('div', { class: 'flex gap-2' }, s2, cur0 ? h('button', { class: 'btn sm', title: '이펙트 편집기에서 열기', onclick: e => { e.preventDefault(); if (PDM.effects && PDM.effects.ops) PDM.effects.ops.show(cur0); } }, '열기') : null); }
        else if (kind === 'image') { const t = h('input', { type: 'text', value: cur0 || '', placeholder: 'assets/… 또는 game:sprites/…' }); t.onchange = () => setP(k, t.value.trim());
          inp = h('div', { class: 'imgpick' }, t, h('button', { class: 'btn sm', onclick: async e => { e.preventDefault(); const r = await PDM.ui.pickImage('sprites'); if (r) { t.value = r; setP(k, r); } } }, '찾기…')); }
        else if (kind === 'paint') { inp = h('div', {}, h('code', { class: 'fs-xs' }, cur0 || '(아직 안 그림)'), h('div', { class: 'mt-2' }, h('button', { class: 'btn sm pri', onclick: async e => { e.preventDefault();
          const rel = cur0 || `assets/compose/${gr.id}_${sel.id}.png`; const out = await PDM.editPixelsModal('그리기 — ' + gr.name, rel, gr.w, gr.h); if (out) { PDM.assets.invalidate(out); setP(k, out); ctx.refresh(); } } }, '✎ 그리기…'))); }
        else { inp = h('input', { type: 'text', value: cur0 ?? '' }); inp.onchange = () => setP(k, inp.value); }
        return PDM.ui.field(label, inp);
      }
      const outPath = () => (cur() || gr).out || `assets/compose/${gr.id}.png`;
      /** 덮어쓰기 확인: 이 그래프가 만든 적 없는 파일이 이미 있으면 쓰는 곳과 함께 묻기 */
      async function confirmWrite(rel) {
        const probs = C.checkOutPath(rel); if (probs.length) { toast('저장 경로 문제: ' + probs.join(' · '), 'bad'); return false; }
        let exists = false; try { exists = await pdm.exists(store.abs(rel)); } catch (_) { exists = false; }
        const mine = (data().written || {})[rel] === gr.id;
        if (exists && !mine) {
          const users = store.keys().filter(k => k !== K && JSON.stringify(store.get(k) || '').includes(rel));
          const ok = await PDM.ui.confirm(`「${rel}」 파일이 이미 있습니다. 이 그래프가 만든 파일이 아닙니다 — 덮어쓸까요?` + (users.length ? `\n\n이 파일을 쓰는 곳: ${users.slice(0, 8).join(', ')}${users.length > 8 ? ' …' : ''}` : '') + '\n\n덮어쓰지 않으려면 "저장할 파일" 을 바꾸세요.');
          if (!ok) return false;
        }
        return true;
      }
      const markWritten = rel => store.edit(K, '저장 기록', r => { r.written = Object.assign({}, r.written, { [rel]: gr.id }); }, { silent: true });
      async function framesNow() { const g2 = cur(); const r = await C.evaluateFrames(g2, { cache: cacheOf(g2.id), host }); return r; }
      /** 저장: 프레임이 하나면 그림 한 장, 여럿이면 시트 */
      const savePng = async () => { const rel = outPath(); if (!(await confirmWrite(rel))) return null;
        try { const g2 = cur(); const r = await framesNow(); const chk = C.checkExport(g2, r.frames); if (chk.probs.length) { toast('내보낼 수 없음: ' + chk.probs.join(' · '), 'bad'); return null; }
          const img = r.frames.length > 1 ? C.sheet(r.frames, g2.cols | 0) : r.frames[0];
          await write(rel, toCanvas(img)); markWritten(rel); if (!gr.out) edit('저장 경로', g => { g.out = rel; }, true);
          syncEffects(rel, g2, r.frames.length); syncFilters(rel, g2, r.frames.length);
          const nErr = Object.keys(r.errors).length;
          PDM.log(`노드 합성기: 저장 ${rel} (${img.w}×${img.h}` + (r.frames.length > 1 ? ` · 시트 ${r.frames.length}프레임 · 한 칸 ${g2.w}×${g2.h}` : '') + `${chk.notes.length ? ' · ' + chk.notes.join(' · ') : ''})` + (nErr ? ` — 실패한 노드 ${nErr}개가 있어 그 부분은 비었음` : ''), nErr ? 'warn' : 'ok');
          toast('저장했습니다: ' + rel); return rel; }
        catch (er) { toast('저장 실패: ' + (er.message || er), 'bad'); return null; } };
      const saveSeq = async () => { const g2 = cur(), base = outPath().replace(/\.png$/i, ''), name = base.split('/').pop(); const r = await framesNow();
        const files = r.frames.map((f, i) => `${base}_frames/${name}_${String(i).padStart(3, '0')}.png`);
        for (const f of files) { const p = C.checkOutPath(f); if (p.length) { toast('저장 경로 문제: ' + p.join(' · '), 'bad'); return; } }
        let exists = 0; for (const f of files) { try { if (await pdm.exists(store.abs(f)) && (data().written || {})[f] !== gr.id) exists++; } catch (_) { /* 없음 */ } }
        if (exists && !(await PDM.ui.confirm(`같은 이름의 파일 ${exists}개가 이미 있습니다 (이 그래프가 만든 것이 아님). 덮어쓸까요?`))) return;
        try { await pdm.mkdir(store.abs(`${base}_frames`)); } catch (_) { /* 이미 있음 */ }
        for (let i = 0; i < r.frames.length; i++) await write(files[i], toCanvas(r.frames[i]));
        store.edit(K, '저장 기록', d => { d.written = Object.assign({}, d.written, Object.fromEntries(files.map(f => [f, gr.id]))); }, { silent: true });
        toast(`PNG 시퀀스 ${files.length}장: ${base}_frames/`); PDM.log(`노드 합성기: PNG 시퀀스 ${files.length}장 (${g2.w}×${g2.h}) → ${base}_frames/`, 'ok'); };
      const saveVariants = async () => { const g2 = cur(), nI = h('input', { type: 'number', value: 8, min: 2, max: 64, style: { width: '80px' } }), cI = h('input', { type: 'number', value: 0, min: 0, max: 64, style: { width: '80px' } });
        const ok = await PDM.ui.modal('변형 시트로 내보내기', h('div', { style: { minWidth: '340px' } }, PDM.ui.row(PDM.ui.field('변형 수', nI), PDM.ui.field('한 줄 칸 수 (0 = 한 줄)', cI)),
          h('p', { class: 'hint' }, '씨앗이 있는 노드(노이즈 · 무늬 · 흩뿌리기 · 파티클 · 난수 …)의 씨앗을 변형마다 바꿔 첫 프레임을 한 칸씩 늘어놓습니다 — 타일 변형 · 랜덤 배치용 오브젝트. 같은 그래프 · 같은 변형 수면 늘 같은 결과입니다.')), [['취소', false], ['내보내기', true, 'pri']]);
        if (!ok) return; const n = clamp(+nI.value | 0, 2, 64), rel = outPath().replace(/\.png$/i, '') + '_variants.png'; if (!(await confirmWrite(rel))) return;
        const frames = []; for (let v = 0; v < n; v++) frames.push((await C.evaluate(g2, { frame: 0, variant: v, cache: cacheOf(g2.id), host })).out);
        await write(rel, toCanvas(C.sheet(frames, +cI.value | 0))); markWritten(rel); toast(`변형 시트 ${n}칸: ${rel}`); PDM.log(`노드 합성기: 변형 시트 ${n}칸 (한 칸 ${g2.w}×${g2.h}) → ${rel}`, 'ok'); };
      const saveApng = async () => { if (!PDM.textfx || !PDM.textfx.encodeApng) { toast('APNG 만들기 기능을 찾지 못했습니다', 'bad'); return; }
        const rel = outPath().replace(/\.png$/i, '') + '_anim.png'; if (!(await confirmWrite(rel))) return;
        try { const g2 = cur(), r = await framesNow(), bytes = await PDM.textfx.encodeApng(r.frames.map(toCanvas), Math.max(1, g2.fps | 0 || 8), 0); let bin = ''; const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); for (let k = 0; k < u.length; k += 8192) bin += String.fromCharCode.apply(null, u.subarray(k, k + 8192));
          await write(rel, 'data:image/png;base64,' + btoa(bin)); markWritten(rel); toast('APNG 저장: ' + rel); PDM.log('노드 합성기: APNG ' + rel, 'ok'); }
        catch (er) { toast('APNG 저장 실패: ' + (er.message || er), 'bad'); } };
      // ---- 다른 편집기에 바로 넣기 (12차와 같음)
      const fxSprite = (old, rel, g, n) => Object.assign({ fps: 10 }, old || {}, { png: rel, fw: n > 1 ? g.w : 0, fh: n > 1 ? g.h : 0, frames: n > 1 ? `0-${n - 1}` : '', fps: Math.max(1, g.fps | 0 || 8), anim: n > 1 ? (old && old.anim && old.anim !== 'none' ? old.anim : 'life') : 'none' });
      const syncEffects = (rel, g, n) => { if (PDM.effects && PDM.effects.invalidate) PDM.effects.invalidate(rel);
        const d = store.get('effects'); if (!d || !(d.list || []).some(f => (f.emitters || []).some(e => (e.sprite || {}).png === rel))) return;
        store.edit('effects', '알갱이 그림 맞추기 (노드 합성기)', r => r.list.forEach(f => (f.emitters || []).forEach(e => { const o = e.sprite || {}; if (o.png === rel && (n > 1 || (+o.fw === g.w && +o.fh === g.h))) e.sprite = fxSprite(o, rel, g, n); })), { silent: true }); };
      const flLayer = (old, rel, g, n) => Object.assign({}, old, { png: rel, frames: n, fw: n > 1 ? g.w : 0, fps: Math.max(1, g.fps | 0 || 8) });
      const syncFilters = (rel, g, n) => { if (PDM.filters) PDM.filters.invalidate(rel);
        const d = store.get('filters'); if (!d || !(d.list || []).some(f => (f.layers || []).some(l => l.type === 'image' && l.png === rel))) return;
        store.edit('filters', '필터 그림 맞추기 (노드 합성기)', r => r.list.forEach(f => (f.layers || []).forEach((l, i) => { if (l.type === 'image' && l.png === rel && (n > 1 || (l.frames | 0) > 1)) f.layers[i] = flLayer(l, rel, g, n); })), { silent: true }); };
      const pickFrom = async (title, opts2, extra) => { if (!opts2.length) { toast(title + ': 고를 것이 없습니다 — 먼저 만들어 주세요', 'bad'); return null; }
        const sl = h('select', {}, opts2.map(([v, t]) => h('option', { value: v }, t))); const ok = await PDM.ui.modal(title, h('div', { style: { minWidth: '360px' } }, PDM.ui.field('어디에', sl), extra || null), [['취소', false], ['넣기', true, 'pri']]); return ok ? sl.value : null; };
      const toFilter = async () => { const fl = (store.get('filters') || {}).list || []; if (!fl.length) { toast('화면 필터가 없습니다 — 확장 기능 "화면 필터"에서 먼저 만들어 주세요', 'bad'); return; }
        const s1 = h('select', {}, fl.map(f => h('option', { value: f.id }, f.name || f.id))), s2 = h('select', {});
        const fill = () => { const f = fl.find(x => x.id === s1.value); s2.innerHTML = ''; s2.append(h('option', { value: -1 }, '새 그림 층으로 추가')); (f.layers || []).forEach((l, i) => { if (l.type === 'image') s2.append(h('option', { value: i }, `${i + 1}번 층의 그림 바꾸기`)); }); }; s1.onchange = fill; fill();
        const ok = await PDM.ui.modal('화면 필터의 그림 층으로 넣기', h('div', { style: { minWidth: '360px' } }, PDM.ui.field('필터', s1), PDM.ui.field('층', s2), h('p', { class: 'hint' }, '저장한 뒤 이 그림을 필터의 그림 층으로 씁니다 — 화면 가득 반복해서 깔리므로 "이어 붙여 보기"로 가장자리가 이어지는지 확인하세요.')), [['취소', false], ['넣기', true, 'pri']]);
        if (!ok) return; const rel = await savePng(); if (!rel) return; const fid = s1.value, li = +s2.value, g2 = cur(), n = nFrames();
        store.edit('filters', '필터 그림 (노드 합성기)', r => { const f = r.list.find(x => x.id === fid); if (!f) return; f.layers = f.layers || [];
          if (li >= 0 && f.layers[li]) f.layers[li] = flLayer(f.layers[li], rel, g2, n); else f.layers.push(flLayer({ type: 'image', on: true, alpha: 50, blend: 'normal', scale: 1, vx: 0, vy: 0, jitter: 0 }, rel, g2, n)); });
        toast('화면 필터에 넣었습니다'); };
      const toEffect = async () => { const fl = (store.get('effects') || {}).list || []; if (!fl.length) { toast('이펙트가 없습니다 — "이펙트 · 파티클"에서 먼저 만들어 주세요', 'bad'); return; }
        const s1 = h('select', {}, fl.map(f => h('option', { value: f.id }, f.name || f.id))), s2 = h('select', {});
        const fill = () => { const f = fl.find(x => x.id === s1.value); s2.innerHTML = ''; (f.emitters || []).forEach((e, i) => s2.append(h('option', { value: i }, `${i + 1}. ${e.name || '이미터'}`))); }; s1.onchange = fill; fill();
        const ok = await PDM.ui.modal('이펙트 알갱이 그림으로 넣기', h('div', { style: { minWidth: '360px' } }, PDM.ui.field('이펙트', s1), PDM.ui.field('이미터', s2), h('p', { class: 'hint' }, '저장한 뒤 그 이미터의 알갱이 그림을 이 파일로 바꿉니다.' + (nFrames() > 1 ? ` 시트의 ${nFrames()}칸(${gr.w}×${gr.h})이 프레임이 됩니다.` : ''))), [['취소', false], ['넣기', true, 'pri']]);
        if (!ok) return; const rel = await savePng(); if (!rel) return; const fid = s1.value, ei = +s2.value, g2 = cur(), n = nFrames();
        store.edit('effects', '알갱이 그림 (노드 합성기)', r => { const f = r.list.find(x => x.id === fid), e = f && f.emitters[ei]; if (e) e.sprite = fxSprite(e.sprite, rel, g2, n); });
        toast('이펙트 알갱이 그림을 바꿨습니다'); };
      const toProp = async () => { const id = await pickFrom('오브젝트 그림으로 넣기', store.all('prop').map(x => [x.id, `${x.name || x.id} (${x.id})`]), h('p', { class: 'hint' }, `저장한 뒤 그 오브젝트의 그림을 이 파일로 바꾸고, 한 칸 크기를 ${gr.w}×${gr.h} 로 맞춥니다.` + (nFrames() > 1 ? ` 시트의 ${nFrames()}칸이 프레임이 됩니다.` : ''))); if (!id) return;
        const rel = await savePng(); if (!rel) return; store.edit('prop:' + id, '오브젝트 그림 (노드 합성기)', r => { r.sprite = Object.assign({}, r.sprite, { sheet: rel, frame: [gr.w, gr.h] }); }); toast('오브젝트 그림을 바꿨습니다'); };
      const toItem = async () => { const id = await pickFrom('아이템 그림으로 넣기', store.all('item').map(x => [x.id, `${x.name || x.id} (${x.id})`]), h('p', { class: 'hint' }, '저장한 뒤 그 아이템의 그림을 이 PNG 로 바꿉니다 (아이템 그림은 16×16 을 권장 · 첫 프레임만 씀).')); if (!id) return;
        const g2 = cur(), rel = outPath().replace(/\.png$/i, '') + '_item.png'; if (!(await confirmWrite(rel))) return;
        try { await write(rel, await evaluate(g2, null, 0)); markWritten(rel); } catch (er) { toast('저장 실패: ' + (er.message || er), 'bad'); return; }
        store.edit('item:' + id, '아이템 그림 (노드 합성기)', r => { r.sprite = { png: rel }; }); toast('아이템 그림을 바꿨습니다'); };
      const toTiles = async () => { const themes = ((store.get('world') || {}).customThemes || []).filter(c => c.tiles); const xi = h('input', { type: 'number', value: 0, min: 0, max: 15, style: { width: '70px' } }), yi = h('input', { type: 'number', value: 0, min: 0, max: 15, style: { width: '70px' } });
        const id = await pickFrom('타일셋 칸에 넣기', themes.map(c => [c.id, c.name || c.id]), h('div', {}, PDM.ui.row(PDM.ui.field('칸 x (0~15)', xi), PDM.ui.field('칸 y (0~15)', yi)),
          h('p', { class: 'hint' }, `사용자 테마의 타일셋(16px 칸)에서 이 칸부터 그림을 넣습니다. 지금 그림은 ${gr.w}×${gr.h} 이라 ${Math.ceil(gr.w / 16)}×${Math.ceil(gr.h / 16)}칸을 덮습니다 (첫 프레임). 사용자 테마는 "맵 그림 (타일셋)"에서 만듭니다.`))); if (!id) return;
        const th = themes.find(c => c.id === id), g2 = cur();
        try { const im = await PDM.assets.load(th.tiles), first = await evaluate(g2, null, 0), t = mk(im.width, im.height), g = cx(t); g.drawImage(im, 0, 0);
          const tc = Math.max(1, Math.round(im.width / 16)), px = clamp(+xi.value | 0, 0, 15) * tc, py = clamp(+yi.value | 0, 0, 15) * tc; g.clearRect(px, py, first.width, first.height); g.drawImage(first, px, py);
          await write(th.tiles, t); toast(`「${th.name || th.id}」 타일셋에 넣었습니다`); PDM.log(`노드 합성기: 타일셋 ${th.tiles} 의 (${px / tc}, ${py / tc}) 칸에 넣음 (한 칸 ${tc}px)`, 'ok'); }
        catch (er) { toast('타일셋에 넣지 못했습니다: ' + (er.message || er), 'bad'); } };

      const F = PDM.ui.F;
      function drawSide() {
        side.innerHTML = '';
        const sels = st.sel.map(nodeOf).filter(Boolean), sel = sels.length === 1 ? sels[0] : null, ST = sel && TYPES[sel.type];
        const bgSel = h('select', { title: '미리보기 바탕', onchange: e => { st.bg = e.target.value; LS.set('bg', st.bg); drawPreview(); } }, [['checker', '체커'], ['black', '검정'], ['white', '흰색'], ['gray', '회색']].map(([v, t]) => h('option', { value: v, selected: st.bg === v }, t)));
        side.append(
          h('div', { class: 'cmp-card' },
            h('div', { class: 'cmp-prev' }, big, prevC), info, status,
            h('div', { class: 'hstack gap-3 wrap mt-2' },
              (() => { const z = h('input', { type: 'range', min: 1, max: 16, value: st.zoom, style: { width: '80px' }, title: '확대 (픽셀 그대로)' }); z.oninput = () => { st.zoom = +z.value; drawPreview(); }; return z; })(), bgSel,
              nFrames() > 1 ? h('button', { class: 'btn xs', title: '재생 · 멈춤', onclick: e => { setPlay(!st.play); e.target.textContent = st.play ? '❚❚' : '▶'; } }, st.play ? '❚❚' : '▶') : null,
              nFrames() > 1 ? (frameIn = (() => { const f = h('input', { type: 'range', min: 0, max: nFrames() - 1, value: st.frame, style: { width: '80px' }, title: '프레임' }); f.oninput = () => { st.frame = +f.value; recompute(true); }; return f; })()) : null,
              (() => { const c = h('input', { type: 'checkbox', checked: st.tile }); c.onchange = () => { st.tile = c.checked; drawPreview(); }; return h('label', { class: 'check', title: '타일이 끊기지 않고 이어지는지 확인' }, c, '3×3'); })(),
              (() => { const c = h('input', { type: 'checkbox', checked: st.compare }); c.onchange = () => { st.compare = c.checked; drawPreview(); }; return h('label', { class: 'check', title: '바로 전 결과와 나란히' }, c, '이전과 비교'); })(),
              h('button', { class: 'btn xs', title: '타일 이음매 검사 (맞닿는 가장자리 칸 차이 ÷ 안쪽 이웃 칸 차이 — 1 아래면 이어짐)', onclick: () => { if (!lastOutBuf) return; const s = C.seam(lastOutBuf), r = ((s.h + s.v) / 2) / Math.max(1e-6, s.inner); toast(`이음매 비율 ${r.toFixed(2)} — ${r <= 1.5 ? '이어 붙여도 거의 끊기지 않음' : '가장자리가 끊김 (이음매 없애기 노드 · 타일 옵션을 쓰세요)'}`, r <= 1.5 ? 'ok' : 'bad'); } }, '이음매 검사'))),
          problems,
          sels.length > 1 ? h('div', { class: 'cmp-card' }, h('b', {}, `노드 ${sels.length}개 고름`),
            h('div', { class: 'flex gap-2 wrap mt-2' }, [['left', '왼쪽 맞춤'], ['top', '위 맞춤'], ['hcenter', '가로 가운데'], ['vcenter', '세로 가운데'], ['hdist', '가로 고르게'], ['vdist', '세로 고르게']].map(([k, t]) => h('button', { class: 'btn xs', onclick: () => align(k) }, t))),
            h('div', { class: 'flex gap-2 wrap mt-2' }, h('button', { class: 'btn xs', onclick: dupSel }, '복제'), h('button', { class: 'btn xs', onclick: () => ctx.copy() }, '복사'), h('button', { class: 'btn xs', onclick: saveSnippet }, '조각으로 저장'), h('button', { class: 'btn xs danger', onclick: delSel }, '삭제')))
          : sel && ST ? h('div', { class: 'cmp-card' },
            h('div', { class: 'hstack mb-2' }, h('b', { class: 'grow' }, ST.name), h('span', { class: 'badge', title: '출력 종류' }, C.PORT_TYPES[ST.out]),
              sel.type !== 'out' ? h('button', { class: 'btn xs', onclick: dupSel }, '복제') : null,
              sel.type !== 'out' ? h('button', { class: 'btn xs danger', onclick: delSel }, '삭제') : null),
            ST.desc ? h('div', { class: 'hint mb-2' }, ST.desc) : null,
            ST.params.length ? ST.params.map(q => paramEl(sel, q)) : h('small', { class: 'hint' }, sel.type === 'out' ? '이 노드에 이어진 그림이 결과입니다.' : '정할 값이 없습니다.'))
          : sel ? h('div', { class: 'cmp-card' }, h('b', {}, '모르는 노드: ' + sel.type), h('p', { class: 'hint' }, '이 판의 편집기에는 없는 노드입니다. 값 · 연결은 그대로 저장됩니다 (지우기만 할 수 있음).'), h('pre', { class: 'mono fs-xs' }, JSON.stringify(sel.p || {}, null, 1)), h('button', { class: 'btn xs danger', onclick: delSel }, '삭제'))
          : h('div', { class: 'cmp-card hint' }, '노드를 누르면 값을 고칩니다. 빈 곳을 끌면 여러 개를 고르고, 선을 누르면 연결이 끊깁니다. 빈 곳을 두 번 누르면 노드를 찾아 넣습니다.'),
          h('div', { class: 'cmp-card' },
            h('b', {}, '그림 설정 · 저장 · 내보내기'),
            PDM.ui.row(F.text(K, ['list', idx, 'name'], { label: '이름', rerender: true }), F.num(K, ['list', idx, 'w'], { label: '가로 (px)', int: true, min: 1, max: 1024, rerender: true }), F.num(K, ['list', idx, 'h'], { label: '세로 (px)', int: true, min: 1, max: 1024, rerender: true })),
            PDM.ui.row(F.num(K, ['list', idx, 'frames'], { label: '프레임 수 (1 = 정지)', int: true, min: 1, max: 64, def: 1, rerender: true }), F.num(K, ['list', idx, 'fps'], { label: '초당 프레임', int: true, min: 1, max: 60, def: 8, rerender: true }), F.num(K, ['list', idx, 'cols'], { label: '시트 한 줄 칸 수 (0 = 한 줄)', int: true, min: 0, max: 64, def: 0 })),
            F.text(K, ['list', idx, 'out'], { label: '저장할 파일 (프로젝트 assets/ 아래 .png)', placeholder: `assets/compose/${gr.id}.png`, rerender: true }),
            (() => { const p = C.checkOutPath(outPath()); return p.length ? h('div', { class: 'c-bad fs-sm' }, '⛔ ' + p.join(' · ')) : h('div', { class: 'hint fs-sm' }, `→ ${outPath()}` + ((data().written || {})[outPath()] === gr.id ? ' (이 그래프가 만든 파일)' : '')); })(),
            h('div', { class: 'flex gap-2 wrap mt-3' },
              h('button', { class: 'btn pri', onclick: savePng }, nFrames() > 1 ? '시트 PNG 로 저장' : 'PNG 로 저장'),
              nFrames() > 1 ? h('button', { class: 'btn', title: '프레임마다 PNG 한 장 (<이름>_frames/)', onclick: saveSeq }, 'PNG 시퀀스') : null,
              nFrames() > 1 ? h('button', { class: 'btn', title: '움직이는 그림 한 장 (미리 보기 · 공유용)', onclick: saveApng }, 'APNG') : null,
              h('button', { class: 'btn', title: '씨앗을 바꾼 여러 장을 한 시트로 (타일 변형 · 랜덤 오브젝트)', onclick: saveVariants }, '변형 시트…'),
              h('button', { class: 'btn', title: '저장한 뒤 픽셀 편집기로 열어 손으로 다듬습니다', onclick: async () => { const r = await savePng(); if (!r) return; const o = await PDM.editPixelsModal('다듬기 — ' + gr.name, outPath(), gr.w, gr.h); if (o) PDM.assets.invalidate(o); } }, '저장하고 다듬기…')),
            h('div', { class: 'fl mt-3' }, '게임 리소스로 바로 넣기'),
            h('div', { class: 'flex gap-2 wrap mt-1' }, h('button', { class: 'btn sm', onclick: toProp }, '📦 오브젝트 그림'), h('button', { class: 'btn sm', onclick: toItem }, '🎁 아이템 그림'), h('button', { class: 'btn sm', onclick: toTiles }, '▦ 타일셋 칸'), h('button', { class: 'btn sm', onclick: toEffect }, '🎇 이펙트 알갱이'), h('button', { class: 'btn sm', onclick: toFilter }, '🌫 화면 필터 층')),
            h('small', { class: 'hint' }, '결과는 프로젝트 assets/ 아래에만 저장합니다 (게임 원본 그림은 덮어쓰지 않음). 이 그래프가 만든 적 없는 파일을 덮어쓸 때는 쓰는 곳과 함께 묻습니다.')));
      }
      // ================= 왼쪽: 노드 목록 · 예제 · 조각
      const favs = () => LS.get('fav', []);
      function quickAdd(x, y) {
        const inp = h('input', { type: 'search', placeholder: '노드 찾기 (이름 · 설명)', style: { width: '100%' } }), res = h('div', { class: 'cmp-qlist' });
        const fill = () => { res.innerHTML = ''; const q = inp.value.trim().toLowerCase(); Object.values(TYPES).filter(T => T.id !== 'out' && (!q || (T.name + ' ' + (T.desc || '') + ' ' + T.cat + ' ' + T.id).toLowerCase().includes(q))).slice(0, 40)
          .forEach(T => res.append(h('button', { class: 'btn xs', onclick: () => { PDM.ui.closeTop(); addNode(T.id, x, y); } }, `${T.cat} · ${T.name}`))); };
        inp.oninput = fill; fill(); PDM.ui.modal('노드 넣기', h('div', { style: { minWidth: '360px' } }, inp, res), [['닫기', null]]); setTimeout(() => inp.focus(), 30);
      }
      function addNode(type, x, y) { const id = nid(); st.sel = [id];
        const sx = x !== undefined ? x : (scroll.scrollLeft / st.gz + 60), sy = y !== undefined ? y : (scroll.scrollTop / st.gz + 60);
        edit('노드 추가', g => { g.nodes.push({ id, type, x: Math.round(sx / 10) * 10, y: Math.round(sy / 10) * 10, p: {} }); }); }
      async function saveSnippet() { const sg = subgraph(st.sel); if (!sg.nodes.length) { toast('조각으로 저장할 노드를 고르세요', 'bad'); return; }
        const name = await PDM.ui.prompt('조각 이름', `조각 ${((data().snippets) || []).length + 1}`); if (!name) return;
        const x0 = Math.min(...sg.nodes.map(n => n.x || 0)), y0 = Math.min(...sg.nodes.map(n => n.y || 0)); sg.nodes.forEach(n => { n.x -= x0; n.y -= y0; });
        store.edit(K, '조각 저장', r => { r.snippets = r.snippets || []; r.snippets.push(Object.assign({ id: 's' + Date.now().toString(36), name }, sg)); }); toast('조각을 저장했습니다 — 왼쪽 "조각"에서 다른 그래프에도 넣을 수 있습니다'); }
      const lib = h('div', { class: 'cmp-lib' + (st.left ? '' : ' closed') });
      function drawLib() {
        lib.innerHTML = '';
        const q = h('input', { type: 'search', class: 'cmp-search', placeholder: '노드 찾기…', value: st.q });
        let tm = 0; q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => { st.q = q.value; drawLib(); const s2 = lib.querySelector('.cmp-search'); if (s2) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); } }, 150); };
        const fv = favs(), term = st.q.trim().toLowerCase();
        const match = T => !term || (T.name + ' ' + (T.desc || '') + ' ' + T.cat + ' ' + T.id).toLowerCase().includes(term);
        const item = T => h('div', { class: 'cmp-libitem', title: (T.desc || T.name) + `\n입력: ${T.ins.map(x => C.PORT_TYPES[x.type]).join(', ') || '없음'} · 출력: ${C.PORT_TYPES[T.out]}` },
          h('button', { class: 'cmp-star' + (fv.includes(T.id) ? ' on' : ''), title: '즐겨찾기', onclick: () => { const f = favs(); LS.set('fav', f.includes(T.id) ? f.filter(x => x !== T.id) : f.concat(T.id)); drawLib(); } }, fv.includes(T.id) ? '★' : '☆'),
          h('button', { class: 'cmp-add', onclick: () => addNode(T.id) }, h('span', { class: 'cmp-pt', style: { background: PCOL[T.out] } }), T.name));
        const types = Object.values(TYPES).filter(T => T.id !== 'out');
        lib.append(q);
        if (fv.length && !term) lib.append(h('div', { class: 'fl mt-2' }, '★ 즐겨찾기'), ...types.filter(T => fv.includes(T.id)).map(item));
        const cats = {}; types.filter(match).forEach(T => (cats[T.cat] = cats[T.cat] || []).push(T));
        for (const [c, l] of Object.entries(cats)) { const open = term || st.cat === c || !st.cat; lib.append(h('details', { open }, h('summary', { onclick: () => { st.cat = st.cat === c ? '' : c; } }, `${c} (${l.length})`), ...l.map(item))); }
        if (!Object.keys(cats).length) lib.append(h('div', { class: 'hint' }, '찾는 노드가 없습니다'));
        lib.append(templateBox(gr));
        const sn = data().snippets || [];
        lib.append(h('details', { open: !!sn.length }, h('summary', {}, `조각 (${sn.length})`), sn.length ? sn.map(s => h('div', { class: 'cmp-libitem' }, h('button', { class: 'cmp-add', title: '이 그래프에 넣기', onclick: () => insert(s, scroll.scrollLeft / st.gz + 60, scroll.scrollTop / st.gz + 60, '조각 넣기') }, `🧩 ${s.name} (${s.nodes.length})`),
          h('button', { class: 'cmp-star', title: '조각 지우기', onclick: async () => { if (await PDM.ui.confirm(`조각 「${s.name}」 을(를) 지울까요?`)) store.edit(K, '조각 삭제', r => { r.snippets = (r.snippets || []).filter(x => x.id !== s.id); }); } }, '×')))
          : h('div', { class: 'hint' }, '노드를 여러 개 고르고 "조각으로 저장" 하면 다른 그래프에도 넣을 수 있습니다.')));
      }
      // ================= 위쪽 도구 줄
      const tb = (label, title, fn, cls) => h('button', { class: 'btn sm ' + (cls || ''), title, onclick: fn }, label);
      const autoC = h('input', { type: 'checkbox', checked: st.auto }); autoC.onchange = () => { st.auto = autoC.checked; LS.set('auto', st.auto); if (st.auto) recompute(); };
      const saveC = h('input', { type: 'checkbox', checked: LS.get('autosave', false) }); saveC.onchange = () => { LS.set('autosave', saveC.checked); if (saveC.checked) toast('자동 저장: 노드 합성기를 고치고 4초 뒤 프로젝트 전체를 저장합니다'); };
      zoomLbl = h('span', { class: 'mono fs-sm' }, Math.round(st.gz * 100) + '%');
      const toolbar = h('div', { class: 'cmp-toolbar' },
        tb('◧', '노드 목록 열기 · 닫기', () => { st.left = !st.left; LS.set('left', st.left); lib.classList.toggle('closed', !st.left); }),
        tb('▶ 계산', '지금 그래프를 계산 (자동 계산을 끈 때)', () => recompute(true), 'pri'), tb('■ 멈춤', '계산 · 재생 멈춤', () => { stopReq = true; setPlay(false); }),
        h('label', { class: 'check', title: '값을 바꾸면 바로 다시 계산' }, autoC, '자동 계산'),
        h('span', { class: 'cmp-sep' }),
        tb('↶', '실행 취소 (Ctrl+Z)', () => { const l = store.undo(); if (l) toast('실행 취소: ' + l); }), tb('↷', '다시 실행 (Ctrl+Y)', () => { const l = store.redo(); if (l) toast('다시 실행: ' + l); }),
        h('span', { class: 'cmp-sep' }),
        tb('−', '축소', () => setGz(st.gz / 1.2)), zoomLbl, tb('+', '확대', () => setGz(st.gz * 1.2)), tb('⤢ 맞춤', '모든 노드가 보이게 (F)', fit), tb('▤ 정리', '실행 순서대로 열을 맞춰 놓기', tidy),
        h('span', { class: 'cmp-sep' }),
        tb('＋ 노드', '노드 찾아 넣기 (빈 곳 두 번 누르기)', () => quickAdd()), tb('⧉ 복사', '고른 노드 복사 (Ctrl+C)', () => ctx.copy()), tb('📋 붙여넣기', '복사한 노드 붙여넣기 (Ctrl+V)', async () => { const c = await PDM.clip.get(); if (!c || ctx.paste(c) === false) toast('붙여 넣을 노드가 없습니다', 'bad'); }),
        tb('🧩 조각으로', '고른 노드를 조각으로 저장 (다른 그래프에서 다시 씀)', saveSnippet),
        h('span', { class: 'cmp-sep' }),
        h('label', { class: 'check', title: '노드 합성기를 고치고 4초 뒤 프로젝트를 저장' }, saveC, '자동 저장'),
        tb('◨', '미리보기 · 값 패널 열기 · 닫기', () => { st.right = !st.right; LS.set('right', st.right); side.classList.toggle('closed', !st.right); }));

      const onStore = (k2) => { if (k2 === 'project' || !area.isConnected) return; };
      ctx.onDispose(() => { removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('keydown', onKey); removeEventListener('keyup', onKey); if (playTimer) clearInterval(playTimer); stopReq = true; void onStore; });
      drawLib(); drawSide();
      setTimeout(() => { if (area.isConnected) { recompute(); if (st.play) setPlay(true); } }, 0);   // 화면에 붙은 뒤 계산
      const root = h('div', { class: 'editor cmp-editor' }, h('h2', {}, '🧩 노드 합성기'), intro, ops.bar(gr), head, toolbar, h('div', { class: 'cmp-main' }, lib, scroll, side));
      return root;
    }
  });

  /** 예제 상자 — 새 그래프로 만들기 (왼쪽 목록 아래 · 그래프가 없을 때) */
  function templateBox(gr) {
    return h('details', { open: !gr }, h('summary', {}, `예제 그래프 (${Object.keys(C.TEMPLATES).length})`),
      ...Object.entries(C.TEMPLATES).map(([k, t]) => h('div', { class: 'cmp-libitem', title: t.desc },
        h('button', { class: 'cmp-add', onclick: async () => { const id = ((await PDM.ui.prompt('새 그래프 id (영문 · 숫자)', 'tpl_' + k)) || '').trim().replace(/[^A-Za-z0-9_]/g, '_'); if (!id) return;
          if (list().some(x => x.id === id)) { toast('이미 있는 id 입니다: ' + id, 'bad'); return; }
          extOn(); const g = make(id, 'tpl:' + k); store.edit(K, '예제 그래프 추가', r => { r.list = r.list || []; r.list.push(g); }); ops.show(id); } }, '✨ ' + t.name))));
  }
})();

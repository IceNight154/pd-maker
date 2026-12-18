// ================================================================
//  자동 타일 (47타일 블롭 · 16타일) — 칠한 칸의 이웃(8방향)을 보고 타일셋 묶음에서 그림 칸을 고름
//    사용자 타일 정의 (world.userTiles[]) 에 더한 칸:
//      autotile  '47' (8방향 — 바깥 모서리 · 안쪽 모서리까지) | '16' (4방향 — 변만) | 없음 = 보통 한 칸 타일
//      x · y     묶음의 왼쪽 위 칸 (size 단위) — 47 = 8×6 칸 (47개 사용, 마지막 한 칸 비움) · 16 = 4×4 칸
//      autoGroup 같은 값을 가진 자동 타일끼리도 이어짐 (비우면 같은 타일 id 끼리만)
//      autoEdge  맵 밖을 이어진 것으로 볼지 (기본 true — 맵 가장자리에 테두리가 생기지 않음)
//    47 칸 순서 = GameMaker 의 "Auto Tile Templates" 47 순서 (첫 줄: 네 변이 모두 이어지고 안쪽 모서리만 다른 16칸 …)
//      → 그 템플릿에 맞춰 그린 타일셋을 그대로 씀. 런타임 MakerAutoTile.java 가 같은 표 · 같은 규칙.
//    모두 순수 함수 — 맵 편집기 · 회귀 테스트(tools/tests/run.js) 공용
// ================================================================
(function () {
  // 이웃 비트: 변 N E S W · 모서리 NE SE SW NW
  const N = 1, E = 2, S = 4, W = 8, NE = 16, SE = 32, SW = 64, NW = 128;
  const LAYOUT = { '47': { cols: 8, rows: 6, count: 47 }, '16': { cols: 4, rows: 4, count: 16 } };

  /** 8방향 이웃 비트(위 상수) → 47 순서의 번호 0..46. 모서리는 양쪽 변이 모두 이어졌을 때만 봄 */
  function index47(m) {
    const n = !!(m & N), e = !!(m & E), s = !!(m & S), w = !!(m & W);
    // "안쪽 모서리가 비었음" (양쪽 변은 이어졌는데 대각선이 없음)
    const tl = n && w && !(m & NW) ? 1 : 0, tr = n && e && !(m & NE) ? 1 : 0, br = s && e && !(m & SE) ? 1 : 0, bl = s && w && !(m & SW) ? 1 : 0;
    const open = (!n) + (!e) + (!s) + (!w);
    if (open === 0) return tl + tr * 2 + br * 4 + bl * 8;            // 0..15
    if (open === 1) {
      if (!w) return 16 + tr + br * 2;                               // 왼쪽 변이 열림
      if (!n) return 20 + br + bl * 2;                               // 위
      if (!e) return 24 + bl + tl * 2;                               // 오른쪽
      return 28 + tl + tr * 2;                                       // 아래
    }
    if (open === 2) {
      if (!w && !e) return 32;                                       // 세로로 이어짐
      if (!n && !s) return 33;                                       // 가로로 이어짐
      if (!n && !w) return 34 + br;
      if (!n && !e) return 36 + bl;
      if (!s && !e) return 38 + tl;
      return 40 + tr;                                                // 아래 · 왼쪽 열림
    }
    if (open === 3) return s ? 42 : e ? 43 : n ? 44 : 45;            // 이어진 변 하나
    return 46;                                                       // 외톨이
  }
  /** 4방향 이웃 비트 → 16 순서의 번호 (N 1 · E 2 · S 4 · W 8 을 더한 값 그대로) */
  const index16 = m => m & 15;
  /** 47 순서 번호 → 대표 이웃 비트 (템플릿 그리기 · 검사용) */
  const MASK_OF_47 = (() => {
    const out = new Array(47).fill(-1);
    for (let m = 0; m < 256; m++) { const i = index47(m); if (out[i] < 0) out[i] = m; }
    return out;
  })();

  const kindOf = t => t && (t.autotile === '47' || t.autotile === 47) ? '47' : t && (t.autotile === '16' || t.autotile === 16) ? '16' : '';
  const isAuto = t => !!kindOf(t);
  const layout = t => LAYOUT[kindOf(t)] || null;
  /** 같은 묶음으로 이어지는지 (a = 이 칸의 타일 정의, id = 이웃 칸에 칠한 타일 id, def = id → 정의) */
  function joins(a, id, def) {
    if (!id) return false;
    if (id === a.id) return true;
    const g = String(a.autoGroup || '').trim(); if (!g) return false;
    const b = def(id); return !!b && String(b.autoGroup || '').trim() === g;
  }
  /** 칸 i 의 이웃 비트 — arr = 그 레이어의 칸 → 타일 id, w · h = 맵 크기 */
  function maskAt(t, arr, w, h, i, def) {
    const x = i % w, y = (i / w) | 0, edge = t.autoEdge !== false;
    const at = (dx, dy) => { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) return edge; return joins(t, arr[yy * w + xx], def); };
    return (at(0, -1) ? N : 0) | (at(1, 0) ? E : 0) | (at(0, 1) ? S : 0) | (at(-1, 0) ? W : 0)
      | (at(1, -1) ? NE : 0) | (at(1, 1) ? SE : 0) | (at(-1, 1) ? SW : 0) | (at(-1, -1) ? NW : 0);
  }
  /** 이웃 비트 → 묶음 안의 번호 */
  const indexOf = (t, m) => kindOf(t) === '16' ? index16(m) : index47(m);
  /** 묶음 안의 번호 → 그림의 칸 { x, y } (size 단위) */
  function cellOf(t, idx) { const L = layout(t) || LAYOUT['47']; return { x: (t.x || 0) + idx % L.cols, y: (t.y || 0) + Math.floor(idx / L.cols) }; }
  /** 칸 i 에 그릴 그림 칸 { x, y, idx } */
  function frameAt(t, arr, w, h, i, def) { const idx = indexOf(t, maskAt(t, arr, w, h, i, def || (() => null))); return Object.assign(cellOf(t, idx), { idx }); }
  /** 팔레트 · 썸네일에 보여 줄 칸 (외톨이 모양) */
  const previewCell = t => cellOf(t, kindOf(t) === '16' ? 0 : 46);
  /** 그림이 묶음 전체를 담는지 — dims { width, height } → 문제 문장 (없으면 '') */
  function checkDims(t, dims) {
    const L = layout(t); if (!L || !dims) return '';
    const z = Math.max(1, t.size || 16), x = t.x || 0, y = t.y || 0;
    if ((x + L.cols) * z > dims.width || (y + L.rows) * z > dims.height)
      return `${kindOf(t)}타일 자동 타일 묶음(${L.cols}×${L.rows}칸, 왼쪽 위 (${x}, ${y}))이 그림(${dims.width}×${dims.height}, 칸 ${z}px) 밖으로 나갑니다`;
    return '';
  }

  /** 템플릿 그림 픽셀 (RGBA) — kind '47' | '16', z = 칸 크기, 색 { fill, edge, hole } (#rrggbb). 47 = 8×6 칸, 16 = 4×4 칸
   *  열린 변 = 테두리 띠 · 비어 있는 안쪽 모서리 = 작은 네모 — GameMaker 템플릿과 같은 모양 (직접 그릴 밑그림 · 임시 그림) */
  function templatePixels(kind, z, colors) {
    const L = LAYOUT[kind] || LAYOUT['47'], Wd = L.cols * z, Ht = L.rows * z, px = new Uint8ClampedArray(Wd * Ht * 4);
    const c = colors || {}, rgb = s => { const v = parseInt(String(s || '').replace('#', ''), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
    const fill = rgb(c.fill || '#8c8c8c'), edge = rgb(c.edge || '#c8c8c8'), b = Math.max(1, Math.round(z * (c.border || 0.1875)));   // 16px → 3px 띠
    const put = (x, y, col) => { const o = (y * Wd + x) * 4; px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; px[o + 3] = 255; };
    for (let idx = 0; idx < L.count; idx++) {
      const m = kind === '16' ? ((idx & 1 ? N : 0) | (idx & 2 ? E : 0) | (idx & 4 ? S : 0) | (idx & 8 ? W : 0) | NE | SE | SW | NW) : MASK_OF_47[idx];
      const ox = (idx % L.cols) * z, oy = Math.floor(idx / L.cols) * z;
      for (let y = 0; y < z; y++) for (let x = 0; x < z; x++) {
        const top = y < b, bot = y >= z - b, left = x < b, right = x >= z - b;
        let border = (top && !(m & N)) || (bot && !(m & S)) || (left && !(m & W)) || (right && !(m & E));
        if (!border && top && left && !(m & NW)) border = true;
        if (!border && top && right && !(m & NE)) border = true;
        if (!border && bot && right && !(m & SE)) border = true;
        if (!border && bot && left && !(m & SW)) border = true;
        put(ox + x, oy + y, border ? edge : fill);
      }
    }
    return { width: Wd, height: Ht, data: px };
  }

  const api = { N, E, S, W, NE, SE, SW, NW, LAYOUT, index47, index16, MASK_OF_47, kindOf, isAuto, layout, joins, maskAt, indexOf, cellOf, frameAt, previewCell, checkDims, templatePixels };
  if (typeof PDM !== 'undefined') PDM.autotile = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();

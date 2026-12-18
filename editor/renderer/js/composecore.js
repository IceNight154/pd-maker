// ================================================================
//  노드 합성기 핵심 (13차) — 화면(editors/compose.js)과 떨어진 순수 계산부. 브라우저(window.PDMComposeCore)와 Node(require) 둘 다
//    그림 = { w, h, d: Uint8ClampedArray(RGBA, 곧은 알파) } — 캔버스 없이 계산 (시험 · 자동 검증이 Node 에서 됨)
//    노드 정의 TYPES[id] = { cat, name, desc, v(판), ins: [{ k, type, label, req }], out: image|mask|number|color,
//                          params: [[키, 라벨, 종류(num|color|select|bool|image|text|paint|effect|colors), 기본값, 옵션]], time, host, run(c, ins, p, X) }
//      · 종류 num 칸에는 숫자 대신 식(t · frame · …)을 쓸 수 있고, 숫자 노드의 출력을 이어 줄 수도 있음 (입력 칸 "p:<키>")
//      · 종류 color 칸에는 색 노드의 출력을 이어 줄 수 있음
//    포트 종류: image(그림) · mask(마스크 — 그림과 서로 이어짐: 덮는 정도 = 알파 × 밝기) · number(숫자) · color(색 '#rrggbb')
//    그래프 { id, name, w, h, frames, fps, cols, out, nodes: [{ id, type, x, y, p }], links: [{ from, to, port }] }
//      (12차까지와 같은 형식 — 예전 compose.json 그대로 열림. port 'a' | 'b' | 'mask' | 'p:<키>')
//    analyze(그래프) → 실행 순서 · 순환 · 종류가 안 맞는 연결 · 빠진 입력 · 모르는 노드 · 시간에 따라 바뀌는 노드
//    evaluate(그래프, { frame, cache, variant, host }) → { out, values, status, errors, warns, order, stats } — 노드 하나가 실패해도 나머지는 계속
//    캐시(createCache): 노드 종류 · 판 · 값(식은 풀어 쓴 값) · 입력의 열쇠 · (시간에 따라 바뀌는 노드만) 프레임 · 변형 번호로 열쇠 — 바뀐 노드와 그 아래만 다시 계산
//    호스트(host): 파일 그림 읽기(loadImage) · 글자(text) · 이펙트 굽기(effect) · 기본 팔레트(palette) — 편집기가 넣어 줌 (Node 시험은 가짜)
//    사용자 값으로 임의 코드를 실행하지 않음: 식은 정해진 이름(t frame frames pi sin cos abs floor min max rand)과 기호만
// ================================================================
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PDMComposeCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  const FORMAT = 2;   // 그래프 형식 판 (1 = 12차까지: 판 표시 없음 — 같은 구조라 그대로 읽힘)

  // ---------------------------------------------------------------- 그림 · 색 도우미
  const img = (w, h) => ({ w: Math.max(1, w | 0), h: Math.max(1, h | 0), d: new Uint8ClampedArray(Math.max(1, w | 0) * Math.max(1, h | 0) * 4) });
  const isImg = v => !!(v && typeof v === 'object' && v.d && v.w > 0 && v.h > 0);
  const copy = a => ({ w: a.w, h: a.h, d: new Uint8ClampedArray(a.d) });
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const rgb = s => { let m = /^#?([0-9a-f]{6})$/i.exec(String(s || '').trim()); if (!m) { const k = /^#?([0-9a-f]{3})$/i.exec(String(s || '').trim()); if (k) m = [0, k[1].split('').map(c => c + c).join('')]; } const n = m ? parseInt(m[1], 16) : 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const hex = c => '#' + c.slice(0, 3).map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  /** 씨앗으로 정해지는 난수 0~1 (12차와 같은 식 — 예전 그래프의 결과가 그대로) */
  const hash = (x, y, s) => { let n = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; n = (n ^ (n >>> 13)) * 1274126177 | 0; return ((n ^ (n >>> 16)) >>> 0) / 4294967295; };
  const hsv2rgb = (hh, s, v) => { const f = n => { const k = (n + hh / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5) * 255, f(3) * 255, f(1) * 255]; };
  const rgb2hsv = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let hh = 0;
    if (d) hh = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [hh * 60, mx ? d / mx : 0, mx]; };
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const lum = (r, g, b) => r * .299 + g * .587 + b * .114;
  /** 마스크로 덮는 정도 0~1 = 알파 × 밝기 (흰 도형 + 투명 배경 → 알파, 불투명 흑백 노이즈 → 밝기) */
  const cover = (m, i) => (m.d[i + 3] / 255) * (lum(m.d[i], m.d[i + 1], m.d[i + 2]) / 255);
  /** 칸마다 계산 (12차 perPixel 과 같은 모양): fn(x, y, [r,g,b,a]) → [r,g,b,a] */
  function perPixel(src, w, h, fn) {
    const o = img(w, h), d = o.d, s = src && src.d, px = [0, 0, 0, 0];
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      if (s && src.w === w) { px[0] = s[i]; px[1] = s[i + 1]; px[2] = s[i + 2]; px[3] = s[i + 3]; } else if (s) { const j = (Math.min(y, src.h - 1) * src.w + Math.min(x, src.w - 1)) * 4; px[0] = s[j]; px[1] = s[j + 1]; px[2] = s[j + 2]; px[3] = s[j + 3]; } else px[0] = px[1] = px[2] = px[3] = 0;
      const r = fn(x, y, px); d[i] = r[0]; d[i + 1] = r[1]; d[i + 2] = r[2]; d[i + 3] = r[3];
    }
    return o;
  }
  const at = (a, x, y) => (y * a.w + x) * 4;
  /** 칸의 알파 (바깥은 0, wrap 이면 반대쪽 — 타일) */
  const alphaAt = (s, wrap) => (x, y) => { if (wrap) { x = ((x % s.w) + s.w) % s.w; y = ((y % s.h) + s.h) % s.h; } return x < 0 || y < 0 || x >= s.w || y >= s.h ? 0 : s.d[(y * s.w + x) * 4 + 3]; };
  /** 곧은 알파로 한 칸 덮어 그리기 (보통 겹치기) */
  function plot(o, x, y, c, a) {
    x |= 0; y |= 0; if (x < 0 || y < 0 || x >= o.w || y >= o.h || a <= 0) return;
    const i = at(o, x, y), d = o.d, sa = clamp(a, 0, 1), da = d[i + 3] / 255, oa = sa + da * (1 - sa); if (oa <= 0) return;
    for (let k = 0; k < 3; k++) d[i + k] = (c[k] * sa + d[i + k] * da * (1 - sa)) / oa;
    d[i + 3] = oa * 255;
  }
  /** 더하기(빛)로 한 칸 */
  function plotAdd(o, x, y, c, a) {
    x |= 0; y |= 0; if (x < 0 || y < 0 || x >= o.w || y >= o.h || a <= 0) return;
    const i = at(o, x, y), d = o.d, sa = clamp(a, 0, 1), da = d[i + 3] / 255, oa = clamp(sa + da, 0, 1);
    if (oa <= 0) return;   // 미리 곱한 값끼리 더한 뒤 곧은 값으로
    for (let k = 0; k < 3; k++) d[i + k] = clamp((c[k] * sa + d[i + k] * da) / oa, 0, 255);
    d[i + 3] = oa * 255;
  }
  /** 다른 그림을 (dx, dy) 에 보통 겹치기 (alpha 곱) */
  function drawOver(dst, src, dx, dy, alpha, mode) {
    dx = Math.round(dx || 0); dy = Math.round(dy || 0); const a = alpha === undefined ? 1 : alpha, put = mode === 'add' ? plotAdd : plot;
    for (let y = 0; y < src.h; y++) { const ty = y + dy; if (ty < 0 || ty >= dst.h) continue;
      for (let x = 0; x < src.w; x++) { const tx = x + dx; if (tx < 0 || tx >= dst.w) continue; const i = at(src, x, y); if (!src.d[i + 3]) continue; put(dst, tx, ty, [src.d[i], src.d[i + 1], src.d[i + 2]], src.d[i + 3] / 255 * a); } }
    return dst;
  }
  /** 가장 가까운 칸 고르기로 크기 바꿔 그리기 (픽셀 경계가 흐려지지 않음): src 의 (sx,sy,sw,sh) → dst 의 (dx,dy,dw,dh) */
  function drawNearest(dst, src, sx, sy, sw, sh, dx, dy, dw, dh, alpha) {
    if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return dst;
    const x0 = Math.round(dx), y0 = Math.round(dy), x1 = Math.round(dx + dw), y1 = Math.round(dy + dh), a = alpha === undefined ? 1 : alpha;
    for (let ty = Math.max(0, y0); ty < Math.min(dst.h, y1); ty++) {
      const vy = Math.floor(sy + (ty - y0 + .5) * sh / (y1 - y0)); if (vy < 0 || vy >= src.h) continue;
      for (let tx = Math.max(0, x0); tx < Math.min(dst.w, x1); tx++) {
        const vx = Math.floor(sx + (tx - x0 + .5) * sw / (x1 - x0)); if (vx < 0 || vx >= src.w) continue;
        const i = at(src, vx, vy); if (!src.d[i + 3]) continue; plot(dst, tx, ty, [src.d[i], src.d[i + 1], src.d[i + 2]], src.d[i + 3] / 255 * a);
      }
    }
    return dst;
  }
  /** 가운데 기준 변환(이동 · 회전 · 크기)으로 그리기 — 거꾸로 따라가 가장 가까운 칸 (번지지 않음) */
  function drawAffine(dst, src, cxp, cyp, rotDeg, sx, sy, alpha, wrapW, wrapH) {
    const r = -rotDeg * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r), a = alpha === undefined ? 1 : alpha;
    if (!sx || !sy) return dst;
    for (let y = 0; y < dst.h; y++) for (let x = 0; x < dst.w; x++) {
      let px = x + .5 - cxp, py = y + .5 - cyp;
      if (wrapW) { px = ((px + wrapW / 2) % wrapW + wrapW) % wrapW - wrapW / 2; py = ((py + wrapH / 2) % wrapH + wrapH) % wrapH - wrapH / 2; }
      const u = (px * cs - py * sn) / sx + src.w / 2, v = (px * sn + py * cs) / sy + src.h / 2, ix = Math.floor(u), iy = Math.floor(v);
      if (ix < 0 || iy < 0 || ix >= src.w || iy >= src.h) continue;
      const i = at(src, ix, iy); if (!src.d[i + 3]) continue; plot(dst, x, y, [src.d[i], src.d[i + 1], src.d[i + 2]], src.d[i + 3] / 255 * a);
    }
    return dst;
  }
  /** 가우스 흐림 (σ = r px — 캔버스 filter: blur(r px) 와 같은 뜻) · 미리 곱한 알파로 */
  function blur(src, r) {
    const w = src.w, h = src.h, o = img(w, h); if (!(r > 0)) { o.d.set(src.d); return o; }
    const rad = Math.ceil(r * 3), ker = []; let sum = 0; for (let k = -rad; k <= rad; k++) { const v = Math.exp(-k * k / (2 * r * r)); ker.push(v); sum += v; } for (let k = 0; k < ker.length; k++) ker[k] /= sum;
    const pm = new Float32Array(w * h * 4); for (let i = 0; i < w * h; i++) { const a = src.d[i * 4 + 3] / 255; pm[i * 4] = src.d[i * 4] * a; pm[i * 4 + 1] = src.d[i * 4 + 1] * a; pm[i * 4 + 2] = src.d[i * 4 + 2] * a; pm[i * 4 + 3] = a; }
    const tmp = new Float32Array(w * h * 4), pass = (inp, out, dx, dy) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let r0 = 0, g0 = 0, b0 = 0, a0 = 0;
      for (let k = -rad; k <= rad; k++) { const xx = x + k * dx, yy = y + k * dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const j = (yy * w + xx) * 4, kv = ker[k + rad]; r0 += inp[j] * kv; g0 += inp[j + 1] * kv; b0 += inp[j + 2] * kv; a0 += inp[j + 3] * kv; }
      const i = (y * w + x) * 4; out[i] = r0; out[i + 1] = g0; out[i + 2] = b0; out[i + 3] = a0; } };
    pass(pm, tmp, 1, 0); pass(tmp, pm, 0, 1);
    for (let i = 0; i < w * h; i++) { const a = pm[i * 4 + 3]; o.d[i * 4 + 3] = a * 255; if (a > 0) { o.d[i * 4] = pm[i * 4] / a; o.d[i * 4 + 1] = pm[i * 4 + 1] / a; o.d[i * 4 + 2] = pm[i * 4 + 2] / a; } }
    return o;
  }

  // ---------------------------------------------------------------- 섞는 방식 (W3C Compositing 의 수식 — 곧은 알파 입출력)
  const BLEND = {
    normal: (b, s) => s, multiply: (b, s) => b * s, screen: (b, s) => b + s - b * s,
    overlay: (b, s) => b <= .5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s), darken: Math.min, lighten: Math.max,
    difference: (b, s) => Math.abs(b - s), hardlight: (b, s) => s <= .5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s),
    softlight: (b, s) => s <= .5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * ((b <= .25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b),
  };
  const BLEND_NAMES = { normal: '보통', add: '더하기 (빛)', subtract: '빼기', multiply: '곱하기', screen: '스크린', overlay: '오버레이', darken: '어두운 쪽', lighten: '밝은 쪽', difference: '차이', hardlight: '하드 라이트', softlight: '소프트 라이트', erase: '지우기 (위 그림 모양만큼 투명)' };
  const LEGACY_MODE = { 'source-over': 'normal', lighter: 'add', multiply: 'multiply', screen: 'screen', overlay: 'overlay' };
  /** 아래(b) 위에 위(s)를 섞음: 위 그림 불투명도 alpha · 마스크(있으면 덮는 정도를 곱함) → 새 그림 */
  function blendImg(b, s, mode, alpha, mask) {
    mode = LEGACY_MODE[mode] || mode || 'normal';
    const w = b ? b.w : s.w, h = b ? b.h : s.h, o = img(w, h), A = alpha === undefined ? 1 : alpha;
    for (let i = 0; i < w * h * 4; i += 4) {
      const ab = b ? b.d[i + 3] / 255 : 0; let as = s ? s.d[i + 3] / 255 * A : 0;
      if (mask) as *= cover(mask, i);
      if (mode === 'erase') { o.d[i] = b ? b.d[i] : 0; o.d[i + 1] = b ? b.d[i + 1] : 0; o.d[i + 2] = b ? b.d[i + 2] : 0; o.d[i + 3] = ab * (1 - as) * 255; continue; }
      if (mode === 'add' || mode === 'subtract') {   // 미리 곱한 값끼리 더하기 · 빼기 (캔버스 'lighter' 와 같음)
        const sg = mode === 'add' ? 1 : -1, ao = mode === 'add' ? clamp(ab + as, 0, 1) : ab;
        for (let k = 0; k < 3; k++) { const pb = (b ? b.d[i + k] : 0) * ab, ps = (s ? s.d[i + k] : 0) * as; o.d[i + k] = ao > 0 ? clamp((pb + sg * ps) / ao, 0, 255) : 0; }
        o.d[i + 3] = ao * 255; continue;
      }
      const ao = as + ab * (1 - as); o.d[i + 3] = ao * 255; if (ao <= 0) continue;
      const fn = BLEND[mode] || BLEND.normal;
      for (let k = 0; k < 3; k++) { const cb = (b ? b.d[i + k] : 0) / 255, cs = (s ? s.d[i + k] : 0) / 255, mixd = (1 - ab) * cs + ab * fn(cb, cs);
        o.d[i + k] = clamp((as * mixd + ab * cb * (1 - as)) / ao * 255, 0, 255); }
    }
    return o;
  }

  // ---------------------------------------------------------------- 식 (애니메이션) — 정해진 이름과 기호만
  const CUR = { t: 0, frame: 0, frames: 1 }, exprs = {};
  const NAMES = ['t', 'frame', 'frames', 'pi', 'sin', 'cos', 'abs', 'floor', 'min', 'max', 'rand'];
  function expr(src) {
    if (exprs[src] !== undefined) return exprs[src];
    let f = null;
    if (src.length < 300 && /^[\w\s+\-*/%().,<>=?:!&|]+$/.test(src) && (src.match(/[A-Za-z_]\w*/g) || []).every(w => NAMES.includes(w))) {
      try { f = new Function(...NAMES, '"use strict"; return (' + src + ');'); f(0, 0, 1, Math.PI, Math.sin, Math.cos, Math.abs, Math.floor, Math.min, Math.max, () => 0); } catch (_) { f = null; }
    }
    return (exprs[src] = f);
  }
  const isNumStr = s => /^-?\d*\.?\d+$/.test(String(s).trim());
  const N = (v, d) => {
    if (typeof v === 'number') return isFinite(v) ? v : d;
    const str = String(v ?? '').trim(); if (str === '') return d;
    if (isNumStr(str)) return parseFloat(str);
    const f = expr(str); if (!f) return d;
    try { const r = +f(CUR.t, CUR.frame, CUR.frames, Math.PI, Math.sin, Math.cos, Math.abs, Math.floor, Math.min, Math.max, n => hash(n | 0, CUR.frame, 7)); return isFinite(r) ? r : d; } catch (_) { return d; }
  };
  const exprOk = v => typeof v === 'number' || isNumStr(v) || !!expr(String(v).trim());
  const usesTime = v => typeof v === 'string' && !isNumStr(v) && /\b(t|frame|rand)\b/.test(v);
  const B = v => v === true || v === 'true' || v === 1;

  // ---------------------------------------------------------------- 도형 · 무늬 도우미
  /** 부호 있는 거리 (안쪽 음수) — 단위: 칸. 모양 kind 의 중심 (cx, cy), 반지름 rx, ry */
  function sdf(kind, px, py, rx, ry, extra) {
    const rot = (extra.rot || 0) * Math.PI / 180, cs = Math.cos(rot), sn = Math.sin(rot);
    const x = px * cs + py * sn, y = -px * sn + py * cs;
    switch (kind) {
      case 'rect': { const qx = Math.abs(x) - rx, qy = Math.abs(y) - ry; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0); }
      case 'round': { const r = Math.min(extra.round || 0, rx, ry), qx = Math.abs(x) - rx + r, qy = Math.abs(y) - ry + r; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; }
      case 'diamond': return (Math.abs(x) / (rx || 1) + Math.abs(y) / (ry || 1) - 1) * Math.min(rx, ry) / Math.SQRT2;
      case 'ring': { const r = (rx + ry) / 2, th = Math.max(.5, extra.thick || 2); return Math.abs(Math.hypot(x, y) - r) - th / 2; }
      case 'polygon': case 'star': {
        const n = Math.max(3, extra.sides | 0 || 5), r = Math.min(rx, ry), an = Math.atan2(y, x) + Math.PI / 2, seg = Math.PI * 2 / n;
        const d = Math.hypot(x, y);
        if (kind === 'polygon') { const a = ((an % seg) + seg) % seg - seg / 2; return d * Math.cos(a) - r * Math.cos(seg / 2); }
        const inner = r * clamp(extra.inner === undefined ? .45 : extra.inner, .05, 1), a = ((an % seg) + seg) % seg, t = Math.abs(a - seg / 2) / (seg / 2);   // 별: 꼭짓점 r, 골 inner
        return d - (inner + (r - inner) * t);
      }
      default: { const k = Math.hypot(x / (rx || 1), y / (ry || 1)); return (k - 1) * Math.min(rx, ry); }   // 원 · 타원 (근사)
    }
  }
  /** 값 노이즈 (12차 노이즈와 같은 식) — 타일이면 가장자리에서 이어짐 */
  function valueNoise(w, h, sc, oc, seed, tile) {
    const out = new Float32Array(w * h);
    const val = (x, y, s, o) => { const gx = Math.floor(x / s), gy = Math.floor(y / s), fx = x / s - gx, fy = y / s - gy, wx = Math.max(1, Math.round(w / s)), wy = Math.max(1, Math.round(h / s));
      const m = (a, b) => tile ? ((a % b) + b) % b : a, hv = (a, b) => hash(m(a, wx), m(b, wy), seed + o * 97);
      const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      return (hv(gx, gy) * (1 - u) + hv(gx + 1, gy) * u) * (1 - v) + (hv(gx, gy + 1) * (1 - u) + hv(gx + 1, gy + 1) * u) * v; };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let t = 0, amp = 1, sum = 0, s = sc; for (let o = 0; o < oc; o++) { t += val(x, y, Math.max(1, s), o) * amp; sum += amp; amp *= .5; s /= 2; } out[y * w + x] = t / sum; }
    return out;
  }
  /** 매끄러운 1차원 값 노이즈 (파티클 흔들림) — 같은 씨앗이면 같은 값 */
  const noise1 = (x, s) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i, 3, s) * (1 - u) + hash(i + 1, 3, s) * u; };
  /** "#a, #b, #c" → 색 목록 (없으면 기본) */
  const colorList = (s, def) => { const l = String(s || '').split(/[\s,;]+/).filter(x => /^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(x)).map(rgb); return l.length ? l : def.map(rgb); };
  /** 색 목록을 0~1 로 따라감 (계단 수 steps>1 이면 계단) */
  function ramp(list, t, steps) {
    t = clamp(t, 0, 1); if (steps > 1) t = Math.round(t * (steps - 1)) / (steps - 1);
    if (list.length === 1) return list[0]; const u = t * (list.length - 1), i = Math.min(list.length - 2, Math.floor(u)); return mixc(list[i], list[i + 1], u - i);
  }
  /** 키프레임 "0:0, 0.5:1, 1:0" → [[t, v]] (t 순서) */
  const parseKeys = s => String(s || '').split(/[,;\n]+/).map(x => x.split(':').map(y => parseFloat(y))).filter(x => x.length === 2 && isFinite(x[0]) && isFinite(x[1])).sort((a, b) => a[0] - b[0]);
  const EASE = { linear: u => u, smooth: u => u * u * (3 - 2 * u), in: u => u * u, out: u => 1 - (1 - u) * (1 - u), step: () => 0 };
  function keyAt(keys, t, ease) {
    if (!keys.length) return 0; if (t <= keys[0][0]) return keys[0][1]; if (t >= keys[keys.length - 1][0]) return keys[keys.length - 1][1];
    for (let i = 0; i < keys.length - 1; i++) { const a = keys[i], b = keys[i + 1]; if (t >= a[0] && t <= b[0]) { const u = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 0; return a[1] + (b[1] - a[1]) * (EASE[ease] || EASE.linear)(u); } }
    return keys[keys.length - 1][1];
  }

  // ---------------------------------------------------------------- 노드 종류
  const I = (k, type, label, req) => ({ k, type: type || 'image', label: label || '', req: !!req });
  const SEL = (o) => o;
  const BLEND_OPTS = BLEND_NAMES;
  const TYPES = {
    // ================= 입력 · 생성 (12차부터 있던 것 — 결과가 같게 옮김)
    image: { cat: '입력', name: '그림 파일', desc: '프로젝트 그림 · 게임 그림(game:)을 읽어 반복 · 늘림 · 가운데에 놓음', host: true, ins: [], params: [['file', '그림 (프로젝트 · game:경로)', 'image', ''], ['fit', '맞추기', 'select', 'tile', { tile: '원래 크기로 반복 (타일)', stretch: '크기에 맞게 늘림', center: '가운데에 한 번', topleft: '왼쪽 위에 한 번' }],
      ['sx', '잘라 올 곳 x', 'num', 0], ['sy', '잘라 올 곳 y', 'num', 0], ['sw', '잘라 올 가로 (0 = 전체)', 'num', 0], ['sh', '잘라 올 세로 (0 = 전체)', 'num', 0]],
      async run(c, ins, p, X) { const o = img(c.w, c.h); const im = p.file ? await X.load(p.file) : null; if (!im) return o;
        const sx = N(p.sx, 0), sy = N(p.sy, 0), sw = N(p.sw, 0) > 0 ? N(p.sw, 0) : im.w - sx, sh = N(p.sh, 0) > 0 ? N(p.sh, 0) : im.h - sy; if (sw <= 0 || sh <= 0) return o;
        if (p.fit === 'stretch') drawNearest(o, im, sx, sy, sw, sh, 0, 0, c.w, c.h); else if (p.fit === 'center') drawNearest(o, im, sx, sy, sw, sh, Math.round((c.w - sw) / 2), Math.round((c.h - sh) / 2), sw, sh);
        else if (p.fit === 'topleft') drawNearest(o, im, sx, sy, sw, sh, 0, 0, sw, sh); else for (let y = 0; y < c.h; y += sh) for (let x = 0; x < c.w; x += sw) drawNearest(o, im, sx, sy, sw, sh, x, y, sw, sh);
        return o; } },
    paint: { cat: '입력', name: '직접 그리기', desc: '픽셀 편집기로 그린 그림', host: true, ins: [], params: [['file', '그린 그림 (아래 "그리기"로 만듦)', 'paint', '']],
      async run(c, ins, p, X) { const o = img(c.w, c.h), im = p.file ? await X.load(p.file) : null; if (im) drawNearest(o, im, 0, 0, im.w, im.h, 0, 0, im.w, im.h); return o; } },
    sheet: { cat: '입력', name: '시트의 한 칸 (프레임)', desc: '스프라이트 시트에서 칸 하나 (칸 번호에 frame 을 쓰면 애니메이션)', host: true, ins: [], params: [['file', '스프라이트 시트', 'image', ''], ['fw', '칸 가로 (px)', 'num', 16], ['fh', '칸 세로 (px)', 'num', 16], ['index', '칸 번호 (식 가능 — 예: frame)', 'num', 'frame'], ['fit', '맞추기', 'select', 'center', { center: '가운데', stretch: '크기에 맞게 늘림', topleft: '왼쪽 위' }]],
      async run(c, ins, p, X) { const o = img(c.w, c.h), im = p.file ? await X.load(p.file) : null; if (!im) return o;
        const fw = Math.max(1, N(p.fw, 16) | 0), fh = Math.max(1, N(p.fh, 16) | 0), cols = Math.max(1, Math.floor(im.w / fw)), total = cols * Math.max(1, Math.floor(im.h / fh));
        const i = ((Math.floor(N(p.index, 0)) % total) + total) % total, sx = (i % cols) * fw, sy = Math.floor(i / cols) * fh;
        if (p.fit === 'stretch') drawNearest(o, im, sx, sy, fw, fh, 0, 0, c.w, c.h); else if (p.fit === 'topleft') drawNearest(o, im, sx, sy, fw, fh, 0, 0, fw, fh); else drawNearest(o, im, sx, sy, fw, fh, Math.round((c.w - fw) / 2), Math.round((c.h - fh) / 2), fw, fh);
        return o; } },
    color: { cat: '입력', name: '단색', desc: '한 색으로 채움 (색 칸에 색 노드를 이을 수 있음)', ins: [], params: [['color', '색', 'color', '#4b3f73'], ['alpha', '불투명도 (0~100)', 'num', 100]],
      run(c, ins, p) { const k = rgb(p.color), a = Math.round(clamp(N(p.alpha, 100) / 100, 0, 1) * 255); return perPixel(null, c.w, c.h, () => [k[0], k[1], k[2], a]); } },
    gradient: { cat: '입력', name: '그라데이션', desc: '직선 · 원형 · 각도 그라데이션 (계단 · 디더링으로 픽셀 느낌)', ins: [], params: [['kind', '모양', 'select', 'linear', { linear: '직선', radial: '원형', angle: '각도 (빙 둘러)' }], ['c1', '색 1', 'color', '#231b3b'], ['c2', '색 2', 'color', '#a58bff'], ['angle', '각도 (직선 · 90 = 위→아래)', 'num', 90],
      ['steps', '단계 수 (0 = 부드럽게 · 픽셀 느낌은 4~8)', 'num', 6], ['dither', '경계에 디더링', 'bool', false]],
      run(c, ins, p) { const a = rgb(p.c1), b = rgb(p.c2), an = N(p.angle, 90) * Math.PI / 180, dx = Math.cos(an), dy = Math.sin(an), steps = Math.max(0, Math.round(N(p.steps, 0)));
        const ext = Math.abs(dx) * c.w + Math.abs(dy) * c.h || 1;
        return perPixel(null, c.w, c.h, (x, y) => {
          let t = p.kind === 'radial' ? Math.hypot((x + .5) / c.w - .5, (y + .5) / c.h - .5) * 2 : p.kind === 'angle' ? ((Math.atan2((y + .5) - c.h / 2, (x + .5) - c.w / 2) - an) / (Math.PI * 2) % 1 + 1) % 1 : (((x + .5) - c.w / 2) * dx + ((y + .5) - c.h / 2) * dy) / ext + .5;
          t = clamp(t, 0, 1);
          if (steps > 1) { let u = t * (steps - 1); if (B(p.dither)) u += (BAYER[(x & 3) + (y & 3) * 4] / 16 - .5) * .9; t = clamp(Math.round(u), 0, steps - 1) / (steps - 1); }
          const m = mixc(a, b, t); return [m[0], m[1], m[2], 255]; }); } },
    noise: { cat: '입력', name: '노이즈', desc: '값 노이즈 (흑백) — "이어 붙여도 끊기지 않게"면 타일 경계가 이어짐', ins: [], params: [['scale', '덩어리 크기 (px)', 'num', 8], ['octaves', '겹 수 (1~5)', 'num', 3], ['seed', '씨앗', 'num', 1], ['contrast', '대비 (%)', 'num', 100], ['tile', '이어 붙여도 끊기지 않게', 'bool', true]],
      run(c, ins, p) { const sc = Math.max(1, N(p.scale, 8)), oc = clamp(Math.round(N(p.octaves, 3)), 1, 5), seed = N(p.seed, 1) | 0, ct = N(p.contrast, 100) / 100, v = valueNoise(c.w, c.h, sc, oc, seed, B(p.tile));
        return perPixel(null, c.w, c.h, (x, y) => { const g = clamp((v[y * c.w + x] - .5) * ct + .5, 0, 1) * 255; return [g, g, g, 255]; }); } },
    shape: { cat: '입력', name: '도형', desc: '사각형 · 원 · 마름모 (단단한 가장자리)', ins: [], params: [['kind', '모양', 'select', 'ellipse', { rect: '사각형', ellipse: '원 · 타원', diamond: '마름모' }], ['color', '색', 'color', '#ffffff'], ['w', '가로 (%)', 'num', 60], ['h', '세로 (%)', 'num', 60], ['x', '가운데 x (%)', 'num', 50], ['y', '가운데 y (%)', 'num', 50]],
      run(c, ins, p) { const col = rgb(p.color), rw = c.w * N(p.w, 60) / 200, rh = c.h * N(p.h, 60) / 200, ox = c.w * N(p.x, 50) / 100, oy = c.h * N(p.y, 50) / 100;
        return perPixel(null, c.w, c.h, (x, y) => { const u = (x + .5 - ox) / (rw || 1), v = (y + .5 - oy) / (rh || 1);
          const inside = p.kind === 'rect' ? Math.abs(u) <= 1 && Math.abs(v) <= 1 : p.kind === 'diamond' ? Math.abs(u) + Math.abs(v) <= 1 : u * u + v * v <= 1;
          return inside ? [col[0], col[1], col[2], 255] : [0, 0, 0, 0]; }); } },
    bricks: { cat: '입력', name: '무늬 (벽돌 · 격자 · 줄)', desc: '벽돌 · 격자 · 체크 · 줄 · 널빤지 (칸마다 밝기 차이)', ins: [], params: [['kind', '무늬', 'select', 'bricks', { bricks: '벽돌', grid: '격자 (타일)', checker: '체크', stripes: '가로줄', planks: '널빤지 (세로줄)' }], ['bw', '칸 가로 (px)', 'num', 8], ['bh', '칸 세로 (px)', 'num', 4],
      ['c1', '칸 색', 'color', '#7a7a7a'], ['c2', '줄눈 · 둘째 색', 'color', '#231b3b'], ['vary', '칸마다 밝기 차이 (%)', 'num', 12], ['seed', '씨앗', 'num', 1]],
      run(c, ins, p) { const bw = Math.max(1, N(p.bw, 8) | 0), bh = Math.max(1, N(p.bh, 4) | 0), a = rgb(p.c1), b = rgb(p.c2), vr = N(p.vary, 12) / 100, seed = N(p.seed, 1) | 0;
        return perPixel(null, c.w, c.h, (x, y) => { const row = Math.floor(y / bh), off = p.kind === 'bricks' && row % 2 ? Math.floor(bw / 2) : 0, col = Math.floor((x + off) / bw), lx = (x + off) % bw, ly = y % bh;
          let edge = false, pick = a;
          if (p.kind === 'checker') pick = (col + row) % 2 ? b : a; else if (p.kind === 'stripes') edge = ly === 0; else if (p.kind === 'planks') edge = lx === 0; else edge = lx === 0 || ly === 0;
          if (edge) return [b[0], b[1], b[2], 255];
          const k = 1 + (hash(col, row, seed) - .5) * 2 * vr; return [clamp(pick[0] * k, 0, 255), clamp(pick[1] * k, 0, 255), clamp(pick[2] * k, 0, 255), 255]; }); } },
    text: { cat: '입력', name: '글자', desc: '글꼴로 글자를 그리고 가장자리를 또렷하게', host: true, ins: [], params: [['text', '글자', 'text', 'ABC'], ['size', '크기 (px)', 'num', 10], ['color', '색', 'color', '#ffffff'], ['x', 'x (%)', 'num', 50], ['y', 'y (%)', 'num', 50], ['bold', '굵게', 'bool', true], ['font', '글꼴', 'select', 'monospace', { monospace: '고정폭', 'sans-serif': '고딕', serif: '명조' }]],
      async run(c, ins, p, X) { const t = X.text ? await X.text(c, p, N) : null; return t ? perPixel(t, c.w, c.h, (x, y, q) => q[3] >= 110 ? [q[0], q[1], q[2], 255] : [0, 0, 0, 0]) : img(c.w, c.h); } },
    particles: { cat: '파티클', name: '파티클 (간단)', desc: '한 곳에서 뿜는 알갱이 — 한 바퀴(t 0→1)가 끊김 없이 이어짐. 더 자세한 것은 "파티클 이미터"', time: true, ins: [I('a', 'image', '알갱이 그림')], params: [['count', '개수', 'num', 24], ['x', '나오는 곳 x (%)', 'num', 50], ['y', '나오는 곳 y (%)', 'num', 60], ['spreadX', '나오는 곳 너비 (px)', 'num', 2],
      ['angle', '방향 (도 · -90 = 위)', 'num', -90], ['spread', '퍼짐 (도)', 'num', 40], ['speed', '빠르기 (px/바퀴)', 'num', 30], ['gravity', '중력 (px/바퀴²)', 'num', 60], ['life', '수명 (바퀴의 비율 0~1)', 'num', 0.8],
      ['size', '크기 (px)', 'num', 1], ['c1', '처음 색', 'color', '#dcd5ef'], ['c2', '끝 색', 'color', '#6ab2e6'], ['fade', '사라지며 투명해짐', 'bool', true], ['seed', '씨앗', 'num', 1]],
      run(c, ins, p) { const o = img(c.w, c.h), n = clamp(N(p.count, 24) | 0, 0, 2000), seed = N(p.seed, 1) | 0, a = rgb(p.c1), b = rgb(p.c2), life = clamp(N(p.life, .8), 0.01, 1);
        const ang0 = N(p.angle, -90) * Math.PI / 180, spr = N(p.spread, 40) * Math.PI / 180, sp = N(p.speed, 30), gr2 = N(p.gravity, 60), sz = Math.max(1, N(p.size, 1) | 0), ox = c.w * N(p.x, 50) / 100, oy = c.h * N(p.y, 60) / 100, sw = N(p.spreadX, 2);
        for (let i = 0; i < n; i++) {
          const born = hash(i, 1, seed), age = ((c.t - born) % 1 + 1) % 1, k = age / life; if (k > 1) continue;
          const an = ang0 + (hash(i, 2, seed) - .5) * spr, v = sp * (.6 + hash(i, 3, seed) * .8), tt = age;
          const x = Math.round(ox + (hash(i, 4, seed) - .5) * sw + Math.cos(an) * v * tt), y = Math.round(oy + Math.sin(an) * v * tt + .5 * gr2 * tt * tt), m = mixc(a, b, k), al = B(p.fade) ? clamp(1 - k, 0, 1) : 1;
          if (ins.a) drawOver(o, ins.a, x - (c.w >> 1), y - (c.h >> 1), al); else for (let yy = 0; yy < sz; yy++) for (let xx = 0; xx < sz; xx++) plot(o, x - (sz >> 1) + xx, y - (sz >> 1) + yy, m, al);
        }
        return o; } },
    effect: { cat: '파티클', name: '이펙트 (파티클 편집기)', desc: '"이펙트 · 파티클" 편집기에서 만든 이펙트를 프레임으로 구움', host: true, time: true, ins: [], params: [['fx', '이펙트 ("이펙트 · 파티클"에서 만든 것)', 'effect', ''], ['x', '중심 x (%)', 'num', 50], ['y', '중심 y (%)', 'num', 60], ['scale', '배율', 'num', 1],
      ['warm', '미리 돌려 두기 (초)', 'num', 0], ['loop', '계속 뿜기 (맵에 놓았을 때처럼)', 'bool', true], ['seed', '씨앗', 'num', 1]],
      async run(c, ins, p, X) { const r = X.effect ? await X.effect(c, p, N) : null; return r || img(c.w, c.h); } },
    // ================= 새 생성 노드 (13차)
    sdf: { cat: '도형', name: '도형 (거리 · 가장자리)', desc: '원 · 사각 · 둥근 사각 · 고리 · 다각형 · 별 — 가장자리 굵기 · 안쪽 그라데이션 · 바깥 번짐을 칸 단위로 (픽셀이 흐려지지 않음)', ins: [], params: [
      ['kind', '모양', 'select', 'circle', { circle: '원 · 타원', rect: '사각형', round: '둥근 사각형', ring: '고리', polygon: '다각형', star: '별', diamond: '마름모' }],
      ['w', '가로 (%)', 'num', 60], ['h', '세로 (%)', 'num', 60], ['x', '가운데 x (%)', 'num', 50], ['y', '가운데 y (%)', 'num', 50], ['rot', '회전 (도 · 식 가능)', 'num', 0],
      ['sides', '꼭짓점 수 (다각형 · 별)', 'num', 5], ['inner', '별 안쪽 (0~1)', 'num', 0.45], ['round', '모서리 반지름 (px)', 'num', 3], ['thick', '고리 굵기 (px)', 'num', 2],
      ['fill', '안 색', 'color', '#ffffff'], ['edge', '가장자리 색', 'color', '#231b3b'], ['ew', '가장자리 굵기 (px · 0 = 없음)', 'num', 0], ['falloff', '바깥 번짐 (px · 0 = 없음)', 'num', 0], ['inGrad', '가운데로 갈수록 밝게 (%)', 'num', 0]],
      run(c, ins, p) { const f = rgb(p.fill), e = rgb(p.edge), ew = Math.max(0, N(p.ew, 0)), fo = Math.max(0, N(p.falloff, 0)), ig = N(p.inGrad, 0) / 100;
        const rx = c.w * N(p.w, 60) / 200, ry = c.h * N(p.h, 60) / 200, ox = c.w * N(p.x, 50) / 100, oy = c.h * N(p.y, 50) / 100, ex = { rot: N(p.rot, 0), sides: N(p.sides, 5), inner: N(p.inner, .45), round: N(p.round, 3), thick: N(p.thick, 2) };
        return perPixel(null, c.w, c.h, (x, y) => { const d = sdf(p.kind || 'circle', x + .5 - ox, y + .5 - oy, rx, ry, ex);
          if (d <= 0) { if (ew > 0 && d > -ew) return [e[0], e[1], e[2], 255]; const k = ig ? clamp(1 + ig * (clamp(-d / Math.max(1, Math.min(rx, ry)), 0, 1) - .5), 0, 2) : 1; return [clamp(f[0] * k, 0, 255), clamp(f[1] * k, 0, 255), clamp(f[2] * k, 0, 255), 255]; }
          if (fo > 0 && d < fo) { const a = 1 - d / fo; const q = Math.round(a * 4) / 4; return q > 0 ? [f[0], f[1], f[2], q * 255] : [0, 0, 0, 0]; }   // 번짐도 4단계 (픽셀 느낌)
          return [0, 0, 0, 0]; }); } },
    line: { cat: '도형', name: '선', desc: '두 점을 잇는 픽셀 선 (브레젠험 · 굵기)', ins: [], params: [['x1', '시작 x (%)', 'num', 10], ['y1', '시작 y (%)', 'num', 90], ['x2', '끝 x (%)', 'num', 90], ['y2', '끝 y (%)', 'num', 10], ['width', '굵기 (px)', 'num', 1], ['color', '색', 'color', '#ffffff'], ['dash', '점선 간격 (px · 0 = 실선)', 'num', 0]],
      run(c, ins, p) { const o = img(c.w, c.h), col = rgb(p.color), wd = Math.max(1, Math.round(N(p.width, 1))), dash = Math.max(0, N(p.dash, 0) | 0);
        let x0 = Math.floor(c.w * N(p.x1, 10) / 100), y0 = Math.floor(c.h * N(p.y1, 90) / 100); const x1 = Math.floor(c.w * N(p.x2, 90) / 100), y1 = Math.floor(c.h * N(p.y2, 10) / 100);
        const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1; let err = dx + dy, k = 0;
        for (let guard = 0; guard < 10000; guard++) { if (!dash || Math.floor(k / dash) % 2 === 0) for (let j = 0; j < wd; j++) for (let i = 0; i < wd; i++) plot(o, x0 + i - (wd >> 1), y0 + j - (wd >> 1), col, 1); k++;
          if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
        return o; } },
    pattern: { cat: '무늬', name: '반복 무늬 (격자 · 육각 · 원형 · 점)', desc: '격자선 · 점 격자 · 육각형 칸 · 동심원 · 방사선 — 칸 크기를 그림 크기의 약수로 하면 타일 경계가 이어짐', ins: [], params: [
      ['kind', '무늬', 'select', 'hex', { grid: '격자선', dots: '점 격자', hex: '육각형 칸', rings: '동심원', rays: '방사선', diag: '빗금' }], ['size', '칸 크기 (px)', 'num', 8], ['width', '선 굵기 (px)', 'num', 1],
      ['c1', '바탕 색', 'color', '#2b2440'], ['c2', '선 · 점 색', 'color', '#6a45d6'], ['vary', '칸마다 밝기 차이 (%)', 'num', 10], ['seed', '씨앗', 'num', 1], ['count', '방사선 수', 'num', 12], ['phase', '움직임 (0~1 · 식 가능: t)', 'num', 0]],
      run(c, ins, p) { const s = Math.max(2, N(p.size, 8)), lw = Math.max(1, N(p.width, 1)), a = rgb(p.c1), b = rgb(p.c2), vr = N(p.vary, 10) / 100, seed = N(p.seed, 1) | 0, ph = N(p.phase, 0), rays = Math.max(1, N(p.count, 12) | 0);
        const cxp = c.w / 2, cyp = c.h / 2;
        return perPixel(null, c.w, c.h, (x, y) => { let line = false, cell = [0, 0];
          const fx = x + .5, fy = y + .5;
          if (p.kind === 'grid') { line = ((x % s) + s) % s < lw || ((y % s) + s) % s < lw; cell = [Math.floor(x / s), Math.floor(y / s)]; }
          else if (p.kind === 'dots') { const lx = ((x % s) + s) % s - s / 2 + .5, ly = ((y % s) + s) % s - s / 2 + .5; line = Math.hypot(lx, ly) <= lw; cell = [Math.floor(x / s), Math.floor(y / s)]; }
          else if (p.kind === 'diag') { line = (((x + y + Math.round(ph * s)) % s) + s) % s < lw; cell = [Math.floor((x - y) / s), 0]; }
          else if (p.kind === 'rings') { const d = Math.hypot(fx - cxp, fy - cyp) - ph * s; line = ((d % s) + s) % s < lw; cell = [Math.floor(d / s), 0]; }
          else if (p.kind === 'rays') { const an = (Math.atan2(fy - cyp, fx - cxp) / (Math.PI * 2) + 1 + ph) % 1, u = an * rays; line = (u % 1) < lw / Math.max(1, Math.hypot(fx - cxp, fy - cyp)) * rays / (Math.PI * 2) * 1.5; cell = [Math.floor(u), 0]; }
          else {   // 육각형 (뾰족한 위 · 가로 너비 s)
            const hx = s, hy = s * Math.sqrt(3) / 2, row = Math.floor(fy / hy), off = row % 2 ? hx / 2 : 0;
            let best = 1e9, second = 1e9, bc = [0, 0];
            for (let rr = row - 1; rr <= row + 1; rr++) { const o2 = ((rr % 2) + 2) % 2 ? hx / 2 : 0, col = Math.floor((fx - o2) / hx);
              for (let cc = col - 1; cc <= col + 1; cc++) { const ccx = cc * hx + o2 + hx / 2, ccy = rr * hy + hy / 2, d = Math.hypot(fx - ccx, fy - ccy); if (d < best) { second = best; best = d; bc = [cc, rr]; } else if (d < second) second = d; } }
            line = second - best < lw; cell = bc; void off;
          }
          if (line) return [b[0], b[1], b[2], 255];
          const k = 1 + (hash(cell[0], cell[1], seed) - .5) * 2 * vr; return [clamp(a[0] * k, 0, 255), clamp(a[1] * k, 0, 255), clamp(a[2] * k, 0, 255), 255]; }); } },
    voronoi: { cat: '무늬', name: '세포 (보로노이)', desc: '돌바닥 · 비늘 · 균열 — 칸 수를 정하면 타일 경계에서 이어짐 · 출력: 칸 색 / 가장자리 / 거리', ins: [], params: [['cells', '가로 칸 수', 'num', 5], ['seed', '씨앗', 'num', 1], ['out', '그리기', 'select', 'cells', { cells: '칸마다 밝기', edges: '가장자리만', dist: '가운데로부터 거리' }], ['edge', '가장자리 굵기 (px)', 'num', 1], ['jitter', '흩어짐 (0~1)', 'num', 0.9]],
      run(c, ins, p) { const n = Math.max(1, N(p.cells, 5) | 0), m = Math.max(1, Math.round(n * c.h / c.w)), sx = c.w / n, sy = c.h / m, seed = N(p.seed, 1) | 0, jit = clamp(N(p.jitter, .9), 0, 1), ew = Math.max(.5, N(p.edge, 1));
        const pt = (i, j) => { const ii = ((i % n) + n) % n, jj = ((j % m) + m) % m; return [(i + .5 + (hash(ii, jj, seed) - .5) * jit) * sx, (j + .5 + (hash(ii, jj, seed + 31) - .5) * jit) * sy, hash(ii, jj, seed + 77)]; };
        return perPixel(null, c.w, c.h, (x, y) => { const fx = x + .5, fy = y + .5, ci = Math.floor(fx / sx), cj = Math.floor(fy / sy); let d1 = 1e9, d2 = 1e9, v = 0;
          for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) { const q = pt(i, j), d = Math.hypot(fx - q[0], fy - q[1]); if (d < d1) { d2 = d1; d1 = d; v = q[2]; } else if (d < d2) d2 = d; }
          const g = p.out === 'edges' ? (d2 - d1 < ew ? 255 : 0) : p.out === 'dist' ? clamp(d1 / Math.max(sx, sy) * 1.4, 0, 1) * 255 : (d2 - d1 < ew ? 0 : 60 + v * 195);
          return [g, g, g, 255]; }); } },
    stars: { cat: '무늬', name: '별 · 점 흩뿌리기', desc: '씨앗으로 정해지는 별 · 반짝임 — 반짝임은 프레임마다 바뀌고(한 바퀴로 이어짐) 자리 · 크기는 고정', time: true, ins: [], params: [['count', '개수', 'num', 40], ['seed', '씨앗', 'num', 1], ['big', '큰 별 비율 (%)', 'num', 15], ['c1', '색 1', 'color', '#ffffff'], ['c2', '색 2', 'color', '#a58bff'], ['twinkle', '반짝임 (0~1)', 'num', 0.6], ['speed', '반짝임 횟수 (바퀴당)', 'num', 2], ['cross', '큰 별은 십자', 'bool', true]],
      run(c, ins, p) { const o = img(c.w, c.h), n = clamp(N(p.count, 40) | 0, 0, 5000), seed = N(p.seed, 1) | 0, bigR = N(p.big, 15) / 100, a = rgb(p.c1), b = rgb(p.c2), tw = clamp(N(p.twinkle, .6), 0, 1), sp = Math.max(0, Math.round(N(p.speed, 2)));
        for (let i = 0; i < n; i++) { const x = Math.floor(hash(i, 21, seed) * c.w), y = Math.floor(hash(i, 22, seed) * c.h), col = mixc(a, b, hash(i, 23, seed)), big = hash(i, 24, seed) < bigR;
          const ph = hash(i, 25, seed), al = clamp(1 - tw * (.5 + .5 * Math.sin((c.t * sp + ph) * Math.PI * 2)), 0, 1);
          plot(o, x, y, col, Math.max(al, .15));
          if (big && B(p.cross) && al > .5) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) plot(o, (x + dx + c.w) % c.w, (y + dy + c.h) % c.h, col, al * .6); }
        return o; } },
    spiral: { cat: '무늬', name: '나선 · 소용돌이', desc: '팔 수 · 감김 · 회전(식 t*360 으로 돌아감) — 포털 · 소용돌이 · 블랙홀', ins: [], params: [['arms', '팔 수', 'num', 3], ['twist', '감김 (바퀴 · 음수 = 반대로)', 'num', 1.5], ['rot', '회전 (도 · 식 가능: t*360)', 'num', 0], ['width', '팔 굵기 (0~1)', 'num', 0.45], ['x', '가운데 x (%)', 'num', 50], ['y', '가운데 y (%)', 'num', 50],
      ['c1', '팔 색', 'color', '#ffffff'], ['c2', '사이 색', 'color', '#000000'], ['fadeIn', '가운데로 갈수록 밝게', 'bool', true]],
      run(c, ins, p) { const arms = Math.max(1, N(p.arms, 3) | 0), tw = N(p.twist, 1.5), rot = N(p.rot, 0) / 360, wd = clamp(N(p.width, .45), .02, 1), ox = c.w * N(p.x, 50) / 100, oy = c.h * N(p.y, 50) / 100, a = rgb(p.c1), b = rgb(p.c2), R = Math.min(c.w, c.h) / 2;
        return perPixel(null, c.w, c.h, (x, y) => { const dx = x + .5 - ox, dy = y + .5 - oy, r = Math.hypot(dx, dy) / R, an = Math.atan2(dy, dx) / (Math.PI * 2);
          const u = ((an * arms + r * tw * arms - rot * arms) % 1 + 1) % 1, on = u < wd;
          let col = on ? a : b; if (B(p.fadeIn)) col = mixc(col, b, clamp(r, 0, 1) * (on ? .6 : 0));
          return [col[0], col[1], col[2], 255]; }); } },
    trail: { cat: '파티클', name: '궤적 · 잔상 (발사체 · 검격)', desc: '머리가 길을 따라 움직이고 뒤로 잔상이 옅어짐 — 길: 직선 · 호(검격) · 사인 · 나선. 진행은 식 t 로 한 바퀴', time: true, ins: [I('a', 'image', '머리 그림 (없으면 점)')], params: [
      ['path', '길', 'select', 'line', { line: '직선', arc: '호 (검격)', sine: '사인 (꾸불)', spiral: '나선' }], ['x1', '시작 x (%)', 'num', 10], ['y1', '시작 y (%)', 'num', 50], ['x2', '끝 x (%)', 'num', 90], ['y2', '끝 y (%)', 'num', 50],
      ['bend', '휨 (호 · 사인 · 나선 세기 %)', 'num', 30], ['prog', '진행 (0~1 · 식: t)', 'num', 't'], ['length', '잔상 길이 (진행의 비율)', 'num', 0.35], ['steps', '잔상 점 수', 'num', 24],
      ['w0', '머리 굵기 (px)', 'num', 3], ['w1', '꼬리 굵기 (px)', 'num', 1], ['c1', '머리 색', 'color', '#ffffff'], ['c2', '꼬리 색', 'color', '#6ab2e6'], ['a1', '꼬리 불투명도 (0~1)', 'num', 0], ['add', '빛처럼 더하기', 'bool', true]],
      run(c, ins, p) { const o = img(c.w, c.h), x1 = c.w * N(p.x1, 10) / 100, y1 = c.h * N(p.y1, 50) / 100, x2 = c.w * N(p.x2, 90) / 100, y2 = c.h * N(p.y2, 50) / 100, bend = N(p.bend, 30) / 100;
        const prog = clamp(N(p.prog, 0), 0, 1), len = clamp(N(p.length, .35), 0, 1), steps = clamp(N(p.steps, 24) | 0, 1, 400), w0 = Math.max(1, N(p.w0, 3)), w1 = Math.max(1, N(p.w1, 1)), ca = rgb(p.c1), cb = rgb(p.c2), a1 = clamp(N(p.a1, 0), 0, 1), put = B(p.add) ? plotAdd : plot;
        const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
        const P = u => { if (p.path === 'arc') { const k = Math.sin(u * Math.PI) * bend * L; return [x1 + dx * u + nx * k, y1 + dy * u + ny * k]; }
          if (p.path === 'sine') { const k = Math.sin(u * Math.PI * 4) * bend * L * .3; return [x1 + dx * u + nx * k, y1 + dy * u + ny * k]; }
          if (p.path === 'spiral') { const an = u * Math.PI * 4, r = (1 - u) * bend * L; return [x2 - dx * (1 - u) + Math.cos(an) * r * .5, y2 - dy * (1 - u) + Math.sin(an) * r * .5]; }
          return [x1 + dx * u, y1 + dy * u]; };
        for (let s = steps; s >= 0; s--) { const k = s / steps, u = prog - len * k; if (u < 0) continue; const q = P(u), wd = w0 + (w1 - w0) * k, col = mixc(ca, cb, k), al = 1 + (a1 - 1) * k, r = wd / 2;
          for (let yy = Math.floor(q[1] - r); yy <= Math.ceil(q[1] + r); yy++) for (let xx = Math.floor(q[0] - r); xx <= Math.ceil(q[0] + r); xx++) if (Math.hypot(xx + .5 - q[0], yy + .5 - q[1]) <= r) put(o, xx, yy, col, al * (s ? .55 : 1)); }
        if (ins.a) { const q = P(prog); drawOver(o, ins.a, Math.round(q[0] - ins.a.w / 2), Math.round(q[1] - ins.a.h / 2), 1); }
        return o; } },
    emitter: { cat: '파티클', name: '파티클 이미터', desc: '분포(점 · 선 · 원 · 고리 · 나선 · 사각) · 방향 · 속도 · 중력 · 끌림 · 수명 · 크기 · 색 · 투명도 변화 · 노이즈 흔들림 · 잔상 — 같은 씨앗이면 같은 결과, 반복하면 끊김 없이', time: true, ins: [I('a', 'image', '알갱이 그림 (없으면 칸)')], params: [
      ['count', '개수', 'num', 60], ['seed', '씨앗', 'num', 1], ['shape', '나오는 곳', 'select', 'point', { point: '한 점', line: '가로 선', circle: '원 안', ring: '원 둘레', spiral: '나선', rect: '사각 안' }],
      ['x', '가운데 x (%)', 'num', 50], ['y', '가운데 y (%)', 'num', 80], ['rw', '너비 · 반지름 (px)', 'num', 6], ['rh', '높이 (사각 · px)', 'num', 4],
      ['angle', '방향 (도 · -90 = 위)', 'num', -90], ['spread', '퍼짐 (도)', 'num', 30], ['radial', '가운데에서 바깥으로 (원 · 고리 · 나선)', 'bool', false],
      ['speed', '빠르기 (px/바퀴)', 'num', 40], ['speedVar', '빠르기 차이 (%)', 'num', 40], ['gx', '중력 x (px/바퀴²)', 'num', 0], ['gy', '중력 y (px/바퀴²)', 'num', -20], ['drag', '끌림 (0 = 없음)', 'num', 0],
      ['life', '수명 (바퀴의 비율)', 'num', 0.7], ['lifeVar', '수명 차이 (%)', 'num', 30], ['loop', '반복 (한 바퀴로 이어짐)', 'bool', true],
      ['size0', '처음 크기 (px)', 'num', 3], ['size1', '끝 크기 (px)', 'num', 1], ['colors', '수명에 따른 색 (#.., 쉼표)', 'colors', '#fff7c2, #ffb347, #e8452c, #5a2a2a'], ['csteps', '색 단계 (0 = 부드럽게)', 'num', 4],
      ['a0', '처음 불투명도 (0~1)', 'num', 1], ['a1', '끝 불투명도 (0~1)', 'num', 0], ['turb', '흔들림 (px)', 'num', 2], ['turbFreq', '흔들림 빠르기', 'num', 3],
      ['trail', '잔상 점 수 (0 = 없음)', 'num', 0], ['trailGap', '잔상 간격 (수명의 비율)', 'num', 0.04], ['add', '빛처럼 더하기', 'bool', false], ['round', '둥근 알갱이', 'bool', true]],
      run(c, ins, p) { const o = img(c.w, c.h), n = clamp(N(p.count, 60) | 0, 0, 4000), seed = N(p.seed, 1) | 0, ox = c.w * N(p.x, 50) / 100, oy = c.h * N(p.y, 80) / 100, rw = N(p.rw, 6), rh = N(p.rh, 4);
        const ang0 = N(p.angle, -90) * Math.PI / 180, spr = N(p.spread, 30) * Math.PI / 180, sp = N(p.speed, 40), spv = N(p.speedVar, 40) / 100, gx = N(p.gx, 0), gy = N(p.gy, -20), drag = Math.max(0, N(p.drag, 0));
        const life0 = clamp(N(p.life, .7), .01, 4), lv = clamp(N(p.lifeVar, 30) / 100, 0, .95), s0 = N(p.size0, 3), s1 = N(p.size1, 1), cols = colorList(p.colors, ['#ffffff']), cst = Math.max(0, N(p.csteps, 4) | 0);
        const a0 = clamp(N(p.a0, 1), 0, 1), a1 = clamp(N(p.a1, 0), 0, 1), turb = N(p.turb, 2), tf = Math.max(0, N(p.turbFreq, 3)), trail = clamp(N(p.trail, 0) | 0, 0, 30), tgap = Math.max(.001, N(p.trailGap, .04)), put = B(p.add) ? plotAdd : plot, loop = p.loop === undefined ? true : B(p.loop);
        const pos = (i, age, start, ang, v) => { const dd = drag > 0 ? (1 - Math.exp(-drag * age)) / drag : age;
          return [start[0] + Math.cos(ang) * v * dd + .5 * gx * age * age + (noise1(age * tf + i * 1.7, seed + 5) - .5) * 2 * turb, start[1] + Math.sin(ang) * v * dd + .5 * gy * age * age + (noise1(age * tf + i * 2.3, seed + 9) - .5) * 2 * turb]; };
        const draw = (q, size, col, al) => { if (al <= 0) return; if (ins.a) { const k = size / Math.max(1, Math.max(ins.a.w, ins.a.h)); drawNearest(o, ins.a, 0, 0, ins.a.w, ins.a.h, q[0] - ins.a.w * k / 2, q[1] - ins.a.h * k / 2, Math.max(1, ins.a.w * k), Math.max(1, ins.a.h * k), al); return; }
          const s = Math.max(1, Math.round(size)), r = s / 2; for (let yy = 0; yy < s; yy++) for (let xx = 0; xx < s; xx++) { if (B(p.round) && s > 2 && Math.hypot(xx + .5 - r, yy + .5 - r) > r) continue; put(o, Math.floor(q[0] - r + xx + .5), Math.floor(q[1] - r + yy + .5), col, al); } };
        for (let i = 0; i < n; i++) {
          const life = life0 * (1 - lv * hash(i, 41, seed)), born = hash(i, 42, seed);
          const age = loop ? (((c.t - born) % 1) + 1) % 1 : c.t - born * (1 - life0); if (age < 0 || age > life) continue;
          let start = [ox, oy], ang = ang0 + (hash(i, 43, seed) - .5) * spr; const r1 = hash(i, 44, seed), r2 = hash(i, 45, seed);
          if (p.shape === 'line') start = [ox + (r1 - .5) * 2 * rw, oy];
          else if (p.shape === 'rect') start = [ox + (r1 - .5) * 2 * rw, oy + (r2 - .5) * 2 * rh];
          else if (p.shape === 'circle' || p.shape === 'ring' || p.shape === 'spiral') { const th = p.shape === 'spiral' ? r1 * Math.PI * 6 : r1 * Math.PI * 2, rr = p.shape === 'ring' ? rw : p.shape === 'spiral' ? rw * r1 : rw * Math.sqrt(r2);
            start = [ox + Math.cos(th) * rr, oy + Math.sin(th) * rr]; if (B(p.radial)) ang = th + (hash(i, 43, seed) - .5) * spr; }
          const v = sp * (1 + (hash(i, 46, seed) - .5) * 2 * spv), k = age / life;
          for (let tr = trail; tr >= 0; tr--) { const ag = age - tr * tgap * life; if (ag < 0) continue; const kk = ag / life, q = pos(i, ag, start, ang, v);
            draw(q, s0 + (s1 - s0) * kk, ramp(cols, kk, cst), (a0 + (a1 - a0) * kk) * (tr ? (1 - tr / (trail + 1)) * .6 : 1)); }
          void k;
        }
        return o; } },
    // ================= 변형
    transform: { cat: '변형', name: '이동 · 회전 · 크기', desc: '가운데 기준 (가장 가까운 칸 — 픽셀이 흐려지지 않음)', ins: [I('a', 'image', '', true)], params: [['dx', '이동 x (px)', 'num', 0], ['dy', '이동 y (px)', 'num', 0], ['scale', '크기 (%)', 'num', 100], ['rot', '회전 (도)', 'num', 0], ['wrap', '넘친 부분을 반대쪽에 이어 그림', 'bool', false]],
      run(c, ins, p) { const o = img(c.w, c.h); if (!ins.a) return o; const s = N(p.scale, 100) / 100;
        return drawAffine(o, ins.a, c.w / 2 + N(p.dx, 0), c.h / 2 + N(p.dy, 0), N(p.rot, 0), s, s, 1, B(p.wrap) ? c.w : 0, B(p.wrap) ? c.h : 0); } },
    tile: { cat: '변형', name: '줄여서 반복', desc: '그림을 가로 · 세로로 몇 번 반복 (가장 가까운 칸)', ins: [I('a', 'image', '', true)], params: [['nx', '가로로 몇 번', 'num', 2], ['ny', '세로로 몇 번', 'num', 2]],
      run(c, ins, p) { const o = img(c.w, c.h); if (!ins.a) return o; const nx = Math.max(1, N(p.nx, 2) | 0), ny = Math.max(1, N(p.ny, 2) | 0);
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) drawNearest(o, ins.a, 0, 0, c.w, c.h, Math.round(i * c.w / nx), Math.round(j * c.h / ny), Math.ceil(c.w / nx), Math.ceil(c.h / ny)); return o; } },
    flip: { cat: '변형', name: '뒤집기', ins: [I('a', 'image', '', true)], params: [['h', '좌우', 'bool', true], ['v', '상하', 'bool', false]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const a = ins.a; return perPixel(null, c.w, c.h, (x, y) => { const sx = B(p.h) ? a.w - 1 - x : x, sy = B(p.v) ? a.h - 1 - y : y; if (sx < 0 || sy < 0 || sx >= a.w || sy >= a.h) return [0, 0, 0, 0]; const i = at(a, sx, sy); return [a.d[i], a.d[i + 1], a.d[i + 2], a.d[i + 3]]; }); } },
    pixelate: { cat: '변형', name: '픽셀화', desc: '덩어리마다 한 칸 색으로', ins: [I('a', 'image', '', true)], params: [['size', '덩어리 크기 (px)', 'num', 2]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = Math.max(1, N(p.size, 2) | 0), tw = Math.max(1, Math.ceil(c.w / s)), th = Math.max(1, Math.ceil(c.h / s)), a = ins.a;
        return perPixel(null, c.w, c.h, (x, y) => { const bx = Math.floor(x / s), by = Math.floor(y / s); if (bx >= tw || by >= th) return [0, 0, 0, 0]; const sx = Math.min(a.w - 1, Math.floor((bx + .5) * c.w / tw)), sy = Math.min(a.h - 1, Math.floor((by + .5) * c.h / th)), i = at(a, sx, sy); return [a.d[i], a.d[i + 1], a.d[i + 2], a.d[i + 3]]; }); } },
    scatter: { cat: '변형', name: '여러 개 뿌리기', desc: '씨앗으로 정해지는 자리 · 크기 · 90도 회전으로 흩뿌림 (타일용으로 가장자리에서 이어짐)', ins: [I('a', 'image', '', true)], params: [['count', '개수', 'num', 12], ['scale', '크기 (%)', 'num', 30], ['vary', '크기 차이 (%)', 'num', 30], ['rot', '무작위 회전', 'bool', false], ['seed', '씨앗', 'num', 1], ['wrap', '가장자리에서 이어짐 (타일용)', 'bool', true]],
      run(c, ins, p) { const o = img(c.w, c.h); if (!ins.a) return o; const n = clamp(N(p.count, 12) | 0, 0, 500), seed = N(p.seed, 1) | 0, sc = N(p.scale, 30) / 100, vr = N(p.vary, 30) / 100;
        for (let i = 0; i < n; i++) { const x = hash(i, 11, seed) * c.w, y = hash(i, 12, seed) * c.h, k = Math.max(.02, sc * (1 + (hash(i, 13, seed) - .5) * 2 * vr)), r = B(p.rot) ? Math.floor(hash(i, 14, seed) * 4) * 90 : 0;
          for (const dx of B(p.wrap) ? [-c.w, 0, c.w] : [0]) for (const dy of B(p.wrap) ? [-c.h, 0, c.h] : [0]) drawAffine(o, ins.a, Math.round(x + dx), Math.round(y + dy), r, k, k, 1); }
        return o; } },
    mirror: { cat: '변형', name: '대칭 (거울)', ins: [I('a', 'image', '', true)], params: [['axis', '방향', 'select', 'h', { h: '왼쪽을 오른쪽에 비춤', v: '위를 아래에 비춤', both: '네 귀퉁이 대칭' }]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = ins.a;
        return perPixel(null, c.w, c.h, (x, y) => { const sx = p.axis !== 'v' && x >= c.w / 2 ? c.w - 1 - x : x, sy = p.axis !== 'h' && y >= c.h / 2 ? c.h - 1 - y : y, i = at(s, sx, sy); return [s.d[i], s.d[i + 1], s.d[i + 2], s.d[i + 3]]; }); } },
    kaleido: { cat: '변형', name: '만화경 · 방사 대칭', desc: '가운데를 중심으로 N 갈래 대칭 (조각을 돌려 붙임 · 거울로 이음)', ins: [I('a', 'image', '', true)], params: [['n', '갈래 수', 'num', 6], ['rot', '회전 (도 · 식 가능)', 'num', 0], ['mirror', '조각마다 거울', 'bool', true]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = ins.a, n = Math.max(1, N(p.n, 6) | 0), seg = Math.PI * 2 / n, rot = N(p.rot, 0) * Math.PI / 180, cxp = c.w / 2, cyp = c.h / 2;
        return perPixel(null, c.w, c.h, (x, y) => { const dx = x + .5 - cxp, dy = y + .5 - cyp, r = Math.hypot(dx, dy); let an = Math.atan2(dy, dx) - rot; an = ((an % seg) + seg) % seg; if (B(p.mirror) && an > seg / 2) an = seg - an;
          const sx = Math.floor(cxp + Math.cos(an) * r), sy = Math.floor(cyp + Math.sin(an) * r); if (sx < 0 || sy < 0 || sx >= s.w || sy >= s.h) return [0, 0, 0, 0]; const i = at(s, sx, sy); return [s.d[i], s.d[i + 1], s.d[i + 2], s.d[i + 3]]; }); } },
    polar: { cat: '변형', name: '둥글게 늘어놓기', desc: '그림을 원 둘레에 N 개 (반지름 · 회전 · 크기 — 회전에 식 t*360 이면 돌아감)', ins: [I('a', 'image', '', true)], params: [['n', '개수', 'num', 6], ['r', '반지름 (px)', 'num', 10], ['rot', '회전 (도 · 식 가능)', 'num', 0], ['scale', '크기 (%)', 'num', 40], ['turn', '바깥을 보게 돌림', 'bool', true]],
      run(c, ins, p) { const o = img(c.w, c.h); if (!ins.a) return o; const n = clamp(N(p.n, 6) | 0, 1, 64), R = N(p.r, 10), rot = N(p.rot, 0), k = N(p.scale, 40) / 100;
        for (let i = 0; i < n; i++) { const an = rot + i * 360 / n, rad = an * Math.PI / 180; drawAffine(o, ins.a, c.w / 2 + Math.cos(rad) * R, c.h / 2 + Math.sin(rad) * R, B(p.turn) ? an + 90 : 0, k, k, 1); }
        return o; } },
    offset: { cat: '변형', name: '밀기 (반대쪽으로 이어짐)', desc: '그림을 밀고 넘친 부분은 반대쪽에서 나옴 — 타일 이음매를 가운데로 가져와 확인 · 고칠 때', ins: [I('a', 'image', '', true)], params: [['dx', 'x (px · 식 가능)', 'num', 0], ['dy', 'y (px · 식 가능)', 'num', 0], ['half', '반 칸 밀기 (이음매 확인)', 'bool', false]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = ins.a, dx = B(p.half) ? c.w >> 1 : Math.round(N(p.dx, 0)), dy = B(p.half) ? c.h >> 1 : Math.round(N(p.dy, 0));
        return perPixel(null, c.w, c.h, (x, y) => { const sx = (((x - dx) % s.w) + s.w) % s.w, sy = (((y - dy) % s.h) + s.h) % s.h, i = at(s, sx, sy); return [s.d[i], s.d[i + 1], s.d[i + 2], s.d[i + 3]]; }); } },
    crop: { cat: '변형', name: '자르기 · 크기 맞추기', desc: '사각형을 잘라 원래 크기 · 늘림(가장 가까운 칸) · 정수 배로 놓음', ins: [I('a', 'image', '', true)], params: [['x', '잘라 올 곳 x (px)', 'num', 0], ['y', '잘라 올 곳 y (px)', 'num', 0], ['w', '가로 (px · 0 = 끝까지)', 'num', 0], ['h', '세로 (px · 0 = 끝까지)', 'num', 0],
      ['fit', '놓기', 'select', 'topleft', { topleft: '왼쪽 위에 그대로', center: '가운데에 그대로', stretch: '그림 크기에 맞게 늘림', int: '정수 배로 키워 가운데' }]],
      run(c, ins, p) { const o = img(c.w, c.h); if (!ins.a) return o; const s = ins.a, sx = Math.max(0, N(p.x, 0) | 0), sy = Math.max(0, N(p.y, 0) | 0), sw = N(p.w, 0) > 0 ? N(p.w, 0) | 0 : s.w - sx, sh = N(p.h, 0) > 0 ? N(p.h, 0) | 0 : s.h - sy; if (sw <= 0 || sh <= 0) return o;
        if (p.fit === 'stretch') return drawNearest(o, s, sx, sy, sw, sh, 0, 0, c.w, c.h);
        if (p.fit === 'int') { const k = Math.max(1, Math.floor(Math.min(c.w / sw, c.h / sh))); return drawNearest(o, s, sx, sy, sw, sh, Math.floor((c.w - sw * k) / 2), Math.floor((c.h - sh * k) / 2), sw * k, sh * k); }
        if (p.fit === 'center') return drawNearest(o, s, sx, sy, sw, sh, Math.floor((c.w - sw) / 2), Math.floor((c.h - sh) / 2), sw, sh);
        return drawNearest(o, s, sx, sy, sw, sh, 0, 0, sw, sh); } },
    seamless: { cat: '변형', name: '이음매 없애기 (타일)', desc: '맞은편 가장자리를 섞어 이어 붙여도 끊기지 않게 — 섞는 폭 안쪽만 바뀜', ins: [I('a', 'image', '', true)], params: [['band', '섞는 폭 (px)', 'num', 4], ['dither', '디더링으로 섞기 (픽셀 느낌)', 'bool', true]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = ins.a, bw = clamp(N(p.band, 4) | 0, 1, Math.floor(Math.min(s.w, s.h) / 2));
        const o = copy(s);
        const mix = (i, j, t, x, y) => { if (B(p.dither)) { const pick = BAYER[(x & 3) + (y & 3) * 4] / 16 < t; for (let k = 0; k < 4; k++) o.d[i + k] = pick ? s.d[j + k] : s.d[i + k]; } else for (let k = 0; k < 4; k++) o.d[i + k] = s.d[i + k] * (1 - t) + s.d[j + k] * t; };
        // 왼쪽 띠는 오른쪽 끝과, 위쪽 띠는 아래 끝과 섞여 가장자리 칸이 같아짐 (맞은편 칸 기준 · t 는 가장자리에서 0.5)
        for (let y = 0; y < s.h; y++) for (let k = 0; k < bw; k++) { const t = .5 * (1 - k / bw); mix(at(o, k, y), at(s, s.w - 1 - k, y), t, k, y); mix(at(o, s.w - 1 - k, y), at(s, k, y), t, s.w - 1 - k, y); }
        const o2 = copy(o);
        for (let x = 0; x < s.w; x++) for (let k = 0; k < bw; k++) { const t = .5 * (1 - k / bw); const i = at(o, x, k), j = at(o2, x, s.h - 1 - k), i2 = at(o, x, s.h - 1 - k), j2 = at(o2, x, k);
          if (B(p.dither)) { const pk = BAYER[(x & 3) + (k & 3) * 4] / 16 < t; for (let q = 0; q < 4; q++) { o.d[i + q] = pk ? o2.d[j + q] : o2.d[i + q]; o.d[i2 + q] = pk ? o2.d[j2 + q] : o2.d[i2 + q]; } }
          else for (let q = 0; q < 4; q++) { o.d[i + q] = o2.d[i + q] * (1 - t) + o2.d[j + q] * t; o.d[i2 + q] = o2.d[i2 + q] * (1 - t) + o2.d[j2 + q] * t; } }
        return o; } },
    // ================= 색
    hsb: { cat: '색', name: '색조 · 채도 · 밝기', ins: [I('a', 'image', '', true)], params: [['hue', '색조 (도)', 'num', 0], ['sat', '채도 (%)', 'num', 100], ['bri', '밝기 (%)', 'num', 100], ['con', '대비 (%)', 'num', 100]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const hu = N(p.hue, 0), sa = N(p.sat, 100) / 100, br = N(p.bri, 100) / 100, co = N(p.con, 100) / 100;
        return perPixel(ins.a, c.w, c.h, (x, y, q) => { if (!q[3]) return q; const v = rgb2hsv(q[0], q[1], q[2]), r = hsv2rgb((v[0] + hu + 360) % 360, clamp(v[1] * sa, 0, 1), clamp(v[2] * br, 0, 1));
          return [clamp((r[0] - 128) * co + 128, 0, 255), clamp((r[1] - 128) * co + 128, 0, 255), clamp((r[2] - 128) * co + 128, 0, 255), q[3]]; }); } },
    colormap: { cat: '색', name: '밝기에 색 입히기', desc: '어두운 · 중간 · 밝은 세 색 (계단 · 디더링)', ins: [I('a', 'image', '', true)], params: [['c1', '어두운 곳', 'color', '#231b3b'], ['c2', '중간', 'color', '#6a45d6'], ['c3', '밝은 곳', 'color', '#dcd5ef'], ['steps', '단계 수 (0 = 부드럽게)', 'num', 5], ['dither', '디더링', 'bool', false]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const a = rgb(p.c1), b = rgb(p.c2), d = rgb(p.c3), steps = Math.max(0, Math.round(N(p.steps, 0)));
        return perPixel(ins.a, c.w, c.h, (x, y, q) => { let t = lum(q[0], q[1], q[2]) / 255;
          if (steps > 1) { let u = t * (steps - 1); if (B(p.dither)) u += (BAYER[(x & 3) + (y & 3) * 4] / 16 - .5) * .9; t = clamp(Math.round(u), 0, steps - 1) / (steps - 1); }
          const m = t < .5 ? mixc(a, b, t * 2) : mixc(b, d, (t - .5) * 2); return [m[0], m[1], m[2], q[3]]; }); } },
    gradmap: { cat: '색', name: '팔레트 매핑 (색 목록)', desc: '밝기를 색 목록(어두운 → 밝은)에 맞춤 — 팔레트 색만 남음 · 디더링', ins: [I('a', 'image', '', true)], params: [['colors', '색 목록 (어두운 → 밝은, 쉼표)', 'colors', '#140c1c, #442434, #854c30, #d27d2c, #dad45e, #deeed6'], ['dither', '디더링', 'bool', false], ['shift', '밝기 밀기 (-1~1 · 식 가능)', 'num', 0]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const l = colorList(p.colors, ['#000000', '#ffffff']), n = l.length, sh = N(p.shift, 0);
        return perPixel(ins.a, c.w, c.h, (x, y, q) => { if (!q[3]) return q; let u = clamp(lum(q[0], q[1], q[2]) / 255 + sh, 0, 1) * (n - 1); if (B(p.dither)) u += (BAYER[(x & 3) + (y & 3) * 4] / 16 - .5) * .9; const k = l[clamp(Math.round(u), 0, n - 1)]; return [k[0], k[1], k[2], q[3]]; }); } },
    palette: { cat: '색', name: '팔레트로 줄이기', desc: '가장 가까운 팔레트 색으로 (편집기 팔레트 · 직접 쓴 목록 · 색마다 단계)', host: true, ins: [I('a', 'image', '', true)], params: [['pal', '팔레트', 'select', 'editor', { editor: '편집기 기본 팔레트', list: '직접 쓴 색 목록', levels: '색마다 단계 수로' }], ['levels', '단계 수 (단계 수로 줄일 때)', 'num', 4], ['colors', '색 목록 (직접 쓸 때)', 'colors', '#000000, #ffffff'], ['dither', '디더링', 'bool', true]],
      run(c, ins, p, X) { if (!ins.a) return img(c.w, c.h); const pal = (p.pal === 'list' ? colorList(p.colors, ['#000000', '#ffffff']) : ((X.palette && X.palette()) || ['#000000', '#ffffff']).map(rgb)), lv = Math.max(2, N(p.levels, 4) | 0);
        return perPixel(ins.a, c.w, c.h, (x, y, q) => { if (!q[3]) return q; const dz = B(p.dither) ? (BAYER[(x & 3) + (y & 3) * 4] / 16 - .5) * (p.pal === 'levels' ? 255 / (lv - 1) : 40) : 0;
          const r = q[0] + dz, g2 = q[1] + dz, b = q[2] + dz;
          if (p.pal === 'levels') { const f = v => clamp(Math.round(clamp(v, 0, 255) / 255 * (lv - 1)), 0, lv - 1) / (lv - 1) * 255; return [f(r), f(g2), f(b), q[3]]; }
          let best = pal[0], bd = Infinity; for (const k of pal) { const d = (k[0] - r) ** 2 + (k[1] - g2) ** 2 + (k[2] - b) ** 2; if (d < bd) { bd = d; best = k; } }
          return [best[0], best[1], best[2], q[3]]; }); } },
    replace: { cat: '색', name: '색 바꾸기', ins: [I('a', 'image', '', true)], params: [['from', '이 색을', 'color', '#ffffff'], ['to', '이 색으로', 'color', '#a58bff'], ['tol', '비슷한 정도 (0~255)', 'num', 24]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const f = rgb(p.from), t = rgb(p.to), tol = N(p.tol, 24);
        return perPixel(ins.a, c.w, c.h, (x, y, q) => q[3] && Math.abs(q[0] - f[0]) <= tol && Math.abs(q[1] - f[1]) <= tol && Math.abs(q[2] - f[2]) <= tol ? [t[0], t[1], t[2], q[3]] : q); } },
    tint: { cat: '색', name: '색 입히기 (곱 · 바꾸기)', desc: '그림에 색을 곱하거나 모양만 남기고 한 색으로 (색 칸에 색 노드를 이으면 시간에 따라 바뀜)', ins: [I('a', 'image', '', true)], params: [['color', '색', 'color', '#ff8040'], ['mode', '방식', 'select', 'multiply', { multiply: '곱하기 (명암 유지)', solid: '한 색으로 (모양만)', mix: '섞기' }], ['amount', '섞는 정도 (%)', 'num', 100]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const k = rgb(p.color), am = clamp(N(p.amount, 100) / 100, 0, 1);
        return perPixel(ins.a, c.w, c.h, (x, y, q) => { if (!q[3]) return q; const t = p.mode === 'solid' ? k : p.mode === 'mix' ? k : [q[0] * k[0] / 255, q[1] * k[1] / 255, q[2] * k[2] / 255]; const m = mixc(q, t, p.mode === 'solid' ? 1 : am); return [m[0], m[1], m[2], q[3]]; }); } },
    posterize: { cat: '색', name: '색 단계 줄이기 · 밝기 대비', desc: '밝기 · 대비 · 감마 뒤 채널마다 단계 수로', ins: [I('a', 'image', '', true)], params: [['bri', '밝기 (-100~100)', 'num', 0], ['con', '대비 (%)', 'num', 100], ['gamma', '감마', 'num', 1], ['levels', '단계 수 (0 = 그대로)', 'num', 0]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const br = N(p.bri, 0) * 2.55, co = N(p.con, 100) / 100, gm = Math.max(.05, N(p.gamma, 1)), lv = Math.max(0, N(p.levels, 0) | 0);
        const f = v => { let u = clamp((v - 128) * co + 128 + br, 0, 255) / 255; u = Math.pow(u, 1 / gm); if (lv > 1) u = Math.round(u * (lv - 1)) / (lv - 1); return u * 255; };
        return perPixel(ins.a, c.w, c.h, (x, y, q) => q[3] ? [f(q[0]), f(q[1]), f(q[2]), q[3]] : q); } },
    invert: { cat: '색', name: '반전', ins: [I('a', 'image', '', true)], params: [], run(c, ins) { return ins.a ? perPixel(ins.a, c.w, c.h, (x, y, q) => [255 - q[0], 255 - q[1], 255 - q[2], q[3]]) : img(c.w, c.h); } },
    threshold: { cat: '마스크', name: '밝기로 자르기 (투명)', ins: [I('a', 'image', '', true)], params: [['level', '기준 밝기 (0~255)', 'num', 128], ['keep', '남길 쪽', 'select', 'bright', { bright: '밝은 곳', dark: '어두운 곳' }]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const lv = N(p.level, 128);
        return perPixel(ins.a, c.w, c.h, (x, y, q) => { const l = lum(q[0], q[1], q[2]); return (p.keep === 'dark' ? l < lv : l >= lv) ? q : [0, 0, 0, 0]; }); } },
    fade: { cat: '색', name: '투명도 (전체 · 한쪽으로 옅어짐)', ins: [I('a', 'image', '', true)], params: [['alpha', '불투명도 (0~100 · 식 가능)', 'num', 100], ['dir', '옅어지는 방향', 'select', 'none', { none: '없음 (전체 같게)', down: '아래로 갈수록', up: '위로 갈수록', out: '가장자리로 갈수록' }]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const al = clamp(N(p.alpha, 100) / 100, 0, 1);
        return perPixel(ins.a, c.w, c.h, (x, y, q) => { let k = al; if (p.dir === 'down') k *= 1 - y / Math.max(1, c.h - 1); else if (p.dir === 'up') k *= y / Math.max(1, c.h - 1); else if (p.dir === 'out') k *= clamp(1 - Math.hypot((x + .5) / c.w - .5, (y + .5) / c.h - .5) * 2, 0, 1);
          return [q[0], q[1], q[2], Math.round(q[3] * k)]; }); } },
    // ================= 외곽 · 그림자 · 빛
    outline: { cat: '외곽 · 빛', name: '외곽선', ins: [I('a', 'image', '', true)], params: [['color', '색', 'color', '#000000'], ['corner', '대각선 칸도', 'bool', false], ['inside', '안쪽에 그림', 'bool', false], ['wrap', '타일: 반대쪽 가장자리와 이어서 봄', 'bool', false]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = ins.a, col = rgb(p.color);
        const al = alphaAt(s, B(p.wrap));
        const nb = B(p.corner) ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
        return perPixel(s, c.w, c.h, (x, y, q) => { const solid = q[3] > 0, near = nb.some(([dx, dy]) => (al(x + dx, y + dy) > 0) !== solid);
          return (B(p.inside) ? solid && near : !solid && near) ? [col[0], col[1], col[2], 255] : q; }); } },
    shadow: { cat: '외곽 · 빛', name: '그림자', ins: [I('a', 'image', '', true)], params: [['dx', 'x 만큼', 'num', 1], ['dy', 'y 만큼', 'num', 1], ['color', '색', 'color', '#000000'], ['alpha', '불투명도 (0~100)', 'num', 60], ['wrap', '타일: 반대쪽 가장자리와 이어서 봄', 'bool', false]],
      run(c, ins, p) { const o = img(c.w, c.h); if (!ins.a) return o; const col = rgb(p.color), al = clamp(N(p.alpha, 60) / 100, 0, 1);
        const sh = perPixel(ins.a, c.w, c.h, (x, y, q) => [col[0], col[1], col[2], q[3] ? Math.round(255 * al) : 0]), dx = Math.round(N(p.dx, 1)), dy = Math.round(N(p.dy, 1));
        if (B(p.wrap)) { for (const ox of [-c.w, 0, c.w]) for (const oy of [-c.h, 0, c.h]) drawOver(o, sh, dx + ox, dy + oy); } else drawOver(o, sh, dx, dy);
        return drawOver(o, ins.a, 0, 0); } },
    bevel: { cat: '외곽 · 빛', name: '입체감 (밝은 쪽 · 어두운 쪽)', ins: [I('a', 'image', '', true)], params: [['light', '밝게 (%)', 'num', 35], ['dark', '어둡게 (%)', 'num', 35], ['from', '빛 방향', 'select', 'tl', { tl: '왼쪽 위', tr: '오른쪽 위', t: '위' }], ['wrap', '타일: 반대쪽 가장자리와 이어서 봄', 'bool', false]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = ins.a, al = alphaAt(s, B(p.wrap));
        const lx = p.from === 'tr' ? 1 : p.from === 't' ? 0 : -1, li = N(p.light, 35) / 100, dk = N(p.dark, 35) / 100;
        return perPixel(s, c.w, c.h, (x, y, q) => { if (!q[3]) return q; const lit = !al(x + lx, y - 1) || (lx && !al(x + lx, y)), shade = !al(x - lx, y + 1) || (lx && !al(x - lx, y));
          const k = lit ? 1 + li : shade ? 1 - dk : 1; return [clamp(q[0] * k, 0, 255), clamp(q[1] * k, 0, 255), clamp(q[2] * k, 0, 255), q[3]]; }); } },
    blur: { cat: '외곽 · 빛', name: '흐림', desc: '가우스 흐림 (픽셀이 번짐 — 빛 · 연기 바탕용)', ins: [I('a', 'image', '', true)], params: [['r', '세기 (px)', 'num', 1]], run(c, ins, p) { return ins.a ? blur(ins.a, Math.max(0, N(p.r, 1))) : img(c.w, c.h); } },
    glow: { cat: '외곽 · 빛', name: '빛 번짐 (흐림)', desc: '흐린 사본을 더해 빛이 번짐 (부드러움)', ins: [I('a', 'image', '', true)], params: [['r', '번지는 크기 (px)', 'num', 2], ['power', '세기 (%)', 'num', 80]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); return blendImg(ins.a, blur(ins.a, Math.max(0, N(p.r, 2))), 'add', clamp(N(p.power, 80) / 100, 0, 1)); } },
    pixelglow: { cat: '외곽 · 빛', name: '픽셀 발광 (계단)', desc: '불투명한 칸 둘레에 고리 모양으로 빛 — 칸 수만큼 단계로 옅어짐 (흐리지 않아 픽셀 아트에 맞음)', ins: [I('a', 'image', '', true)], params: [['color', '빛 색 (비우면 그림 색)', 'color', '#ffe27a'], ['useSrc', '그림 색으로 빛남', 'bool', false], ['r', '빛 칸 수', 'num', 3], ['a0', '안쪽 불투명도 (0~1)', 'num', 0.7], ['a1', '바깥 불투명도 (0~1)', 'num', 0.15], ['add', '빛처럼 더하기', 'bool', true], ['corner', '대각선으로도 퍼짐 (둥글게)', 'bool', true], ['wrap', '타일: 반대쪽 가장자리와 이어서 봄', 'bool', false]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = ins.a, R = clamp(N(p.r, 3) | 0, 1, 32), w = s.w, h = s.h, dist = new Int16Array(w * h).fill(-1), col = rgb(p.color), a0 = clamp(N(p.a0, .7), 0, 1), a1 = clamp(N(p.a1, .15), 0, 1);
        const src = new Int32Array(w * h).fill(-1); let q = [];
        for (let i = 0; i < w * h; i++) if (s.d[i * 4 + 3] > 0) { dist[i] = 0; src[i] = i; q.push(i); }
        const nb = B(p.corner) ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
        for (let d = 1; d <= R && q.length; d++) { const nq = []; for (const i of q) { const x = i % w, y = (i / w) | 0; for (const [dx, dy] of nb) { let xx = x + dx, yy = y + dy; if (B(p.wrap)) { xx = (xx + w) % w; yy = (yy + h) % h; } if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const j = yy * w + xx; if (dist[j] >= 0) continue; dist[j] = d; src[j] = src[i]; nq.push(j); } } q = nq; }
        const glow = img(w, h);
        for (let i = 0; i < w * h; i++) if (dist[i] > 0) { const k = R > 1 ? (dist[i] - 1) / (R - 1) : 0, al = a0 + (a1 - a0) * k, si = src[i] * 4, cc = B(p.useSrc) ? [s.d[si], s.d[si + 1], s.d[si + 2]] : col; glow.d[i * 4] = cc[0]; glow.d[i * 4 + 1] = cc[1]; glow.d[i * 4 + 2] = cc[2]; glow.d[i * 4 + 3] = al * 255; }
        return blendImg(glow, s, 'normal', 1); } },
    // ================= 합성 · 마스크
    blend: { cat: '합성', name: '겹치기', desc: '아래 위에 위 그림 (불투명도 · 마스크 · 섞는 방식 — 수식으로 계산)', ins: [I('a', 'image', '아래'), I('b', 'image', '위'), I('mask', 'mask', '마스크')], params: [['mode', '방식', 'select', 'source-over', Object.assign({ 'source-over': '보통', lighter: '더하기 (빛)', multiply: '곱하기 (어둡게)', screen: '스크린 (밝게)', overlay: '오버레이' }, { subtract: '빼기', darken: '어두운 쪽', lighten: '밝은 쪽', difference: '차이', hardlight: '하드 라이트', softlight: '소프트 라이트', erase: '지우기' })], ['alpha', '위 그림 불투명도 (0~100)', 'num', 100], ['dx', '위 그림 x 이동 (px)', 'num', 0], ['dy', '위 그림 y 이동 (px)', 'num', 0]],
      run(c, ins, p) { const a = ins.a || img(c.w, c.h); if (!ins.b) return copy(a); let b = ins.b; const dx = Math.round(N(p.dx, 0)), dy = Math.round(N(p.dy, 0)); if (dx || dy) b = drawOver(img(c.w, c.h), b, dx, dy, 1);
        return blendImg(a, b, p.mode, clamp(N(p.alpha, 100) / 100, 0, 1), ins.mask || null); } },
    layers: { cat: '합성', name: '레이어 (4장 차례로)', desc: '1 → 4 순서로 겹침 (층마다 불투명도 · 섞는 방식) — 비운 칸은 건너뜀', ins: [I('l1', 'image', '1 (맨 아래)'), I('l2', 'image', '2'), I('l3', 'image', '3'), I('l4', 'image', '4 (맨 위)')], params: [
      ['m2', '2 방식', 'select', 'normal', BLEND_OPTS], ['o2', '2 불투명도 (%)', 'num', 100], ['m3', '3 방식', 'select', 'normal', BLEND_OPTS], ['o3', '3 불투명도 (%)', 'num', 100], ['m4', '4 방식', 'select', 'normal', BLEND_OPTS], ['o4', '4 불투명도 (%)', 'num', 100], ['o1', '1 불투명도 (%)', 'num', 100]],
      run(c, ins, p) { let o = img(c.w, c.h); if (ins.l1) o = blendImg(o, ins.l1, 'normal', clamp(N(p.o1, 100) / 100, 0, 1));
        for (const k of [2, 3, 4]) if (ins['l' + k]) o = blendImg(o, ins['l' + k], p['m' + k], clamp(N(p['o' + k], 100) / 100, 0, 1)); return o; } },
    mask: { cat: '마스크', name: '마스크 (오려 내기)', ins: [I('a', 'image', '그림', true), I('b', 'mask', '마스크')], params: [['by', '기준', 'select', 'alpha', { alpha: '마스크의 불투명한 곳만 남김', luma: '마스크가 밝을수록 남김' }], ['inv', '반대로', 'bool', false]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); if (!ins.b) return copy(ins.a); const m = ins.b;
        return perPixel(ins.a, c.w, c.h, (x, y, q) => { const i = (y * c.w + x) * 4; let k = p.by === 'luma' ? lum(m.d[i], m.d[i + 1], m.d[i + 2]) / 255 * (m.d[i + 3] / 255) : m.d[i + 3] / 255; if (B(p.inv)) k = 1 - k; return [q[0], q[1], q[2], Math.round(q[3] * k)]; }); } },
    maskop: { cat: '마스크', name: '마스크 계산', desc: '두 마스크를 합치기 · 겹친 곳 · 빼기 · 어긋난 곳 · 반전 (흰 = 덮음)', out: 'mask', ins: [I('a', 'mask', '마스크 1', true), I('b', 'mask', '마스크 2')], params: [['op', '계산', 'select', 'union', { union: '합치기 (또는)', intersect: '겹친 곳 (그리고)', subtract: '1 에서 2 빼기', xor: '어긋난 곳', invert: '1 반전' }], ['cut', '반쯤 덮인 곳 자르기 (0~1 · 0 = 그대로)', 'num', 0]],
      run(c, ins, p) { const A = ins.a, Bm = ins.b, cut = clamp(N(p.cut, 0), 0, 1);
        return perPixel(null, c.w, c.h, (x, y) => { const i = (y * c.w + x) * 4, a = A ? cover(A, i) : 0, b = Bm ? cover(Bm, i) : 0;
          let v = p.op === 'intersect' ? a * b : p.op === 'subtract' ? a * (1 - b) : p.op === 'xor' ? Math.abs(a - b) : p.op === 'invert' ? 1 - a : Math.max(a, b);
          if (cut > 0) v = v >= cut ? 1 : 0; return [255, 255, 255, Math.round(v * 255)]; }); } },
    grow: { cat: '마스크', name: '넓히기 · 깎기', ins: [I('a', 'image', '', true)], params: [['n', '칸 수 (음수 = 깎기)', 'num', 1]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); let cur = ins.a; const n = clamp(Math.round(N(p.n, 1)), -8, 8);
        for (let k = 0; k < Math.abs(n); k++) { const src = cur.d, w = cur.w, h = cur.h, ix = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? -1 : (y * w + x) * 4;
          cur = perPixel(cur, c.w, c.h, (x, y, q) => { const nb = [ix(x + 1, y), ix(x - 1, y), ix(x, y + 1), ix(x, y - 1)];
            if (n > 0) { if (q[3]) return q; const i = nb.find(j => j >= 0 && src[j + 3]); return i === undefined ? q : [src[i], src[i + 1], src[i + 2], src[i + 3]]; }
            return q[3] && nb.some(j => j < 0 || !src[j + 3]) ? [0, 0, 0, 0] : q; }); }
        return cur; } },
    // ================= 움직임 효과
    wave: { cat: '효과', name: '물결 (일렁임)', ins: [I('a', 'image', '', true)], params: [['amp', '세기 (px)', 'num', 2], ['len', '물결 길이 (px)', 'num', 12], ['phase', '위상 (0~1 · 식 가능: t)', 'num', 't'], ['dir', '방향', 'select', 'x', { x: '가로로 밀림', y: '세로로 밀림' }], ['wrap', '가장자리에서 이어짐', 'bool', true]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); const s = ins.a, amp = N(p.amp, 2), len = Math.max(1, N(p.len, 12)), ph = N(p.phase, 0) * Math.PI * 2;
        return perPixel(null, c.w, c.h, (x, y) => { let sx = x, sy = y; if (p.dir === 'y') sy = y + Math.round(Math.sin(x / len * Math.PI * 2 + ph) * amp); else sx = x + Math.round(Math.sin(y / len * Math.PI * 2 + ph) * amp);
          if (B(p.wrap)) { sx = ((sx % c.w) + c.w) % c.w; sy = ((sy % c.h) + c.h) % c.h; } else if (sx < 0 || sy < 0 || sx >= c.w || sy >= c.h) return [0, 0, 0, 0];
          const i = at(s, sx, sy); return [s.d[i], s.d[i + 1], s.d[i + 2], s.d[i + 3]]; }); } },
    displace: { cat: '효과', name: '밀어내기 (다른 그림의 밝기로)', ins: [I('a', 'image', '그림', true), I('b', 'image', '밝기')], params: [['dx', 'x 세기 (px)', 'num', 3], ['dy', 'y 세기 (px)', 'num', 3], ['wrap', '가장자리에서 이어짐', 'bool', true]],
      run(c, ins, p) { if (!ins.a) return img(c.w, c.h); if (!ins.b) return copy(ins.a); const s = ins.a, m = ins.b, kx = N(p.dx, 3), ky = N(p.dy, 3);
        return perPixel(null, c.w, c.h, (x, y) => { const j = (y * c.w + x) * 4, l = lum(m.d[j], m.d[j + 1], m.d[j + 2]) / 255 - .5; let sx = x + Math.round(l * 2 * kx), sy = y + Math.round(l * 2 * ky);
          if (B(p.wrap)) { sx = ((sx % c.w) + c.w) % c.w; sy = ((sy % c.h) + c.h) % c.h; } else if (sx < 0 || sy < 0 || sx >= c.w || sy >= c.h) return [0, 0, 0, 0];
          const i = at(s, sx, sy); return [s.d[i], s.d[i + 1], s.d[i + 2], s.d[i + 3]]; }); } },
    echo: { cat: '효과', name: '잔상 (앞 프레임 겹치기)', desc: '입력을 앞 프레임들에서 다시 계산해 옅게 겹침 — 움직이는 것 뒤에 꼬리', time: true, frameInput: 'a', ins: [I('a', 'image', '', true)], params: [['count', '잔상 수', 'num', 3], ['step', '몇 프레임씩 뒤로', 'num', 1], ['decay', '잔상마다 남는 불투명도 (0~1)', 'num', 0.5], ['tint', '잔상 색 (비우면 그대로)', 'color', ''], ['add', '빛처럼 더하기', 'bool', false]],
      async run(c, ins, p, X) { if (!ins.a) return img(c.w, c.h); const n = clamp(N(p.count, 3) | 0, 0, 16), st = Math.max(1, N(p.step, 1) | 0), dc = clamp(N(p.decay, .5), 0, 1), tc = /^#[0-9a-f]{6}$/i.test(p.tint || '') ? rgb(p.tint) : null;
        let o = img(c.w, c.h);
        for (let k = n; k >= 1; k--) { let f = await X.at('a', -k * st); if (!f) continue; if (tc) f = perPixel(f, c.w, c.h, (x, y, q) => q[3] ? [tc[0], tc[1], tc[2], q[3]] : q); o = blendImg(o, f, B(p.add) ? 'add' : 'normal', Math.pow(dc, k)); }
        return blendImg(o, ins.a, 'normal', 1); } },
    // ================= 값 (숫자 · 색) — 다른 노드의 숫자 · 색 칸에 이어 씀
    time: { cat: '값 · 시간', name: '시간', desc: '지금 프레임의 t(0~1 한 바퀴) · 프레임 번호 · 초 · 사인 — 숫자 칸에 이으면 움직임', out: 'number', time: true, ins: [], params: [['what', '내보낼 것', 'select', 't', { t: 't (0~1 한 바퀴)', frame: '프레임 번호', sec: '초 (frame ÷ fps)', sin: 'sin(t · 2π) (-1~1)', cos: 'cos(t · 2π) (-1~1)', pingpong: '갔다 오기 (0→1→0)' }], ['mul', '곱하기', 'num', 1], ['add', '더하기', 'num', 0]],
      run(c, ins, p) { const t = c.t, v = p.what === 'frame' ? c.frame : p.what === 'sec' ? c.frame / Math.max(1, c.fps) : p.what === 'sin' ? Math.sin(t * Math.PI * 2) : p.what === 'cos' ? Math.cos(t * Math.PI * 2) : p.what === 'pingpong' ? 1 - Math.abs(t * 2 - 1) : t;
        return v * N(p.mul, 1) + N(p.add, 0); } },
    lfo: { cat: '값 · 시간', name: '흔들이 (주기 함수)', desc: '사인 · 삼각 · 톱니 · 네모 · 노이즈 — 횟수를 정수로 하면 반복 애니메이션이 이어짐', out: 'number', time: true, ins: [], params: [['wave', '모양', 'select', 'sine', { sine: '사인', tri: '삼각', saw: '톱니', square: '네모', noise: '노이즈 (매끄럽게)' }], ['freq', '바퀴당 횟수', 'num', 1], ['min', '가장 작은 값', 'num', 0], ['max', '가장 큰 값', 'num', 1], ['phase', '시작 위상 (0~1)', 'num', 0], ['seed', '씨앗 (노이즈)', 'num', 1]],
      run(c, ins, p) { const f = N(p.freq, 1), u = c.t * f + N(p.phase, 0), fr = ((u % 1) + 1) % 1; let v;
        if (p.wave === 'tri') v = 1 - Math.abs(fr * 2 - 1); else if (p.wave === 'saw') v = fr; else if (p.wave === 'square') v = fr < .5 ? 1 : 0;
        else if (p.wave === 'noise') { const n = Math.max(1, Math.round(f * 4)), x = c.t * n, i = Math.floor(x), ff = x - i, uu = ff * ff * (3 - 2 * ff), s = N(p.seed, 1) | 0; v = hash(((i % n) + n) % n, 9, s) * (1 - uu) + hash((((i + 1) % n) + n) % n, 9, s) * uu; }
        else v = .5 + .5 * Math.sin(u * Math.PI * 2);
        return N(p.min, 0) + (N(p.max, 1) - N(p.min, 0)) * v; } },
    keys: { cat: '값 · 시간', name: '키프레임', desc: '"시간:값" 목록 (시간은 0~1 한 바퀴) 사이를 이어 줌 — 예 0:0, 0.5:10, 1:0', out: 'number', time: true, ins: [], params: [['keys', '키 (시간:값, 쉼표)', 'text', '0:0, 0.5:1, 1:0'], ['ease', '잇는 방식', 'select', 'smooth', { linear: '곧게', smooth: '부드럽게', in: '천천히 시작', out: '천천히 끝', step: '계단 (바로 바뀜)' }]],
      run(c, ins, p) { return keyAt(parseKeys(p.keys), c.t, p.ease); } },
    random: { cat: '값 · 시간', name: '난수', desc: '씨앗으로 정해지는 수 — "프레임마다 다르게"를 끄면 고정된 값, 켜면 프레임마다 (같은 프레임은 늘 같음)', out: 'number', ins: [], params: [['min', '가장 작은 값', 'num', 0], ['max', '가장 큰 값', 'num', 1], ['seed', '씨앗', 'num', 1], ['perFrame', '프레임마다 다르게', 'bool', false], ['int', '정수로', 'bool', false]],
      timeIf: p => B(p.perFrame),
      run(c, ins, p) { const r = hash(N(p.seed, 1) | 0, B(p.perFrame) ? c.frame + 1 : 0, 4242 + (c.variant | 0)), v = N(p.min, 0) + (N(p.max, 1) - N(p.min, 0)) * r; return B(p.int) ? Math.floor(v) : v; } },
    math: { cat: '값 · 시간', name: '숫자 계산', desc: 'a 와 b 로 계산 (a · b 칸에 다른 숫자 노드를 이을 수 있음)', out: 'number', ins: [], params: [['a', 'a', 'num', 0], ['op', '계산', 'select', 'add', { add: 'a + b', sub: 'a − b', mul: 'a × b', div: 'a ÷ b', min: '작은 쪽', max: '큰 쪽', mod: 'a 나머지 b', pow: 'a 의 b 제곱', mix: 'a → b 를 t 만큼' }], ['b', 'b', 'num', 0]],
      run(c, ins, p) { const a = N(p.a, 0), b = N(p.b, 0); switch (p.op) { case 'sub': return a - b; case 'mul': return a * b; case 'div': return b ? a / b : 0; case 'min': return Math.min(a, b); case 'max': return Math.max(a, b); case 'mod': return b ? ((a % b) + b) % b : 0; case 'pow': return Math.pow(a, b); case 'mix': return a + (b - a) * c.t; default: return a + b; } } },
    hsvcolor: { cat: '값 · 시간', name: '색 만들기 (색조 · 채도 · 밝기)', desc: '숫자로 색을 만듦 — 색조에 시간을 이으면 색이 바뀜', out: 'color', ins: [], params: [['h', '색조 (도 · 식 가능: t*360)', 'num', 0], ['s', '채도 (0~1)', 'num', 0.8], ['v', '밝기 (0~1)', 'num', 1]],
      run(c, ins, p) { return hex(hsv2rgb(((N(p.h, 0) % 360) + 360) % 360, clamp(N(p.s, .8), 0, 1), clamp(N(p.v, 1), 0, 1))); } },
    colorramp: { cat: '값 · 시간', name: '색 고르기 (색 목록에서)', desc: '0~1 값으로 색 목록을 따라감 (값 칸에 시간 · 흔들이를 이으면 색이 바뀜)', out: 'color', ins: [], params: [['colors', '색 목록 (쉼표)', 'colors', '#ff4040, #ffd040, #40c0ff'], ['u', '값 (0~1 · 식 가능)', 'num', 't'], ['steps', '계단 (0 = 부드럽게)', 'num', 0]],
      run(c, ins, p) { return hex(ramp(colorList(p.colors, ['#000000', '#ffffff']), N(p.u, 0), Math.max(0, N(p.steps, 0) | 0))); } },
    // ================= 출력
    out: { cat: '출력', name: '출력', desc: '이 노드에 이어진 그림이 결과 (저장 · 내보내기)', ins: [I('a', 'image', '결과', true)], params: [], run(c, ins) { return ins.a ? copy(ins.a) : img(c.w, c.h); } },
  };
  // 판 · 출력 종류 · 기본 입력 표시 정리
  for (const [id, T] of Object.entries(TYPES)) { T.id = id; T.v = T.v || 1; T.out = T.out || 'image'; T.ins = (T.ins || []).map(x => typeof x === 'string' ? I(x, 'image', (T.labels || {})[x] || '') : x); }
  /** 더 이상 쓰지 않는 노드 이름 → 지금 이름 (예전 프로젝트 열기) — 지금은 없음. 바꿀 때 여기에 적고 migrateGraph 가 바꿈 */
  const RENAMED = {};

  // ---------------------------------------------------------------- 포트 · 종류 검사
  const PORT_TYPES = { image: '그림', mask: '마스크', number: '숫자', color: '색' };
  /** 출력 종류 → 입력 종류로 이어도 되는지 (그림 ↔ 마스크는 서로 이어짐: 마스크 = 알파 × 밝기) */
  const compatible = (o, i) => o === i || ((o === 'image' || o === 'mask') && (i === 'image' || i === 'mask'));
  /** 노드의 입력 칸 (그림 입력 + 숫자 · 색 값 칸 'p:<키>') */
  function inPorts(T) {
    if (!T) return [];
    return T.ins.concat(T.params.filter(q => q[2] === 'num' || q[2] === 'color').map(q => ({ k: 'p:' + q[0], type: q[2] === 'num' ? 'number' : 'color', label: q[1], param: q[0] })));
  }
  const portOf = (T, k) => inPorts(T).find(x => x.k === k) || null;

  // ---------------------------------------------------------------- 그래프 살피기
  /** 그래프 → { order(위에서 아래로 실행할 순서), outId, nodes(id → node), errors, warns, linkErrors(i → 이유), cycle(Set), timeDep(Set), up(id → [입력 노드]) } */
  function analyze(g, reg) {
    const R = reg || TYPES, nodes = new Map(), errors = {}, warns = {}, linkErrors = {}, cycle = new Set(), up = {};
    const err = (o, id, m) => { (o[id] = o[id] || []).push(m); };
    for (const n of g.nodes || []) { if (nodes.has(n.id)) { err(errors, n.id, '같은 id 의 노드가 또 있음'); continue; } nodes.set(n.id, n); up[n.id] = []; if (!R[n.type]) err(errors, n.id, `모르는 노드 「${n.type}」 — 원래 값은 그대로 지킴 (이 판의 편집기에는 없음)`); }
    const used = new Set();
    (g.links || []).forEach((l, i) => {
      const a = nodes.get(l.from), b = nodes.get(l.to);
      if (!a || !b) { linkErrors[i] = '이어진 노드가 없음'; return; }
      if (l.from === l.to) { linkErrors[i] = '자기 자신에 이음'; return; }
      const TA = R[a.type], TB = R[b.type]; if (!TA || !TB) { linkErrors[i] = '모르는 노드'; return; }
      const port = portOf(TB, l.port || 'a'); if (!port) { linkErrors[i] = `「${TB.name}」 에 입력 칸 ${l.port} 이(가) 없음`; err(warns, b.id, linkErrors[i]); return; }
      if (!compatible(TA.out, port.type)) { linkErrors[i] = `종류가 맞지 않음: ${PORT_TYPES[TA.out]} → ${PORT_TYPES[port.type]} (${port.label || port.k})`; err(errors, b.id, linkErrors[i]); return; }
      const key = b.id + '|' + port.k; if (used.has(key)) { linkErrors[i] = '같은 입력 칸에 연결이 또 있음 (먼저 것을 씀)'; err(warns, b.id, linkErrors[i]); return; }
      used.add(key); up[b.id].push({ from: a.id, port: port.k, i });
    });
    // 순환: 깊이 우선 — 돌아오는 연결에 걸린 노드
    const state = {}, order = [];
    const visit = (id, path) => { if (state[id] === 2) return; if (state[id] === 1) { const k = path.indexOf(id); path.slice(k).forEach(x => cycle.add(x)); return; }
      state[id] = 1; path.push(id); for (const u of up[id] || []) visit(u.from, path); path.pop(); state[id] = 2; order.push(id); };
    for (const id of nodes.keys()) visit(id, []);
    for (const id of cycle) err(errors, id, '순환 연결 — 이 노드의 출력이 다시 자기 입력으로 돌아옴');
    // 빠진 입력 (필요한 입력에 아무것도 이어지지 않음)
    for (const [id, n] of nodes) { const T = R[n.type]; if (!T) continue; for (const q of T.ins) if (q.req && !(up[id] || []).some(u => u.port === q.k)) err(warns, id, `입력 「${q.label || q.k}」 이(가) 비어 있음`); }
    // 시간에 따라 바뀌는 노드 (프레임마다 다시 계산)
    const timeDep = new Set();
    for (const id of order) { const n = nodes.get(id), T = R[n.type]; if (!T) continue;
      const p = n.p || {};
      if (T.time || (T.timeIf && T.timeIf(Object.assign(defaults(T), p))) || Object.values(p).some(usesTime) || (up[id] || []).some(u => timeDep.has(u.from)) || (T.time === undefined && T.params.some(q => q[2] === 'num' && p[q[0]] === undefined && usesTime(q[3])))) timeDep.add(id); }
    const outs = [...nodes.values()].filter(n => n.type === 'out');
    if (!outs.length) err(warns, '_graph', '출력 노드가 없음');
    if (outs.length > 1) outs.slice(1).forEach(n => err(warns, n.id, '출력 노드가 둘 이상 — 첫 번째 것을 씀'));
    return { order, outId: outs.length ? outs[0].id : null, nodes, errors, warns, linkErrors, cycle, timeDep, up };
  }
  const defaults = T => Object.assign({}, ...T.params.map(([k, , , d]) => ({ [k]: d })));

  // ---------------------------------------------------------------- 캐시 (바뀐 노드와 그 아래만 다시 계산)
  /** 크기 한도(바이트)가 있는 캐시 — 오래 안 쓴 것부터 버림 */
  function createCache(limitBytes) {
    const m = new Map(); let bytes = 0; const limit = limitBytes || 96 * 1024 * 1024;
    const size = v => isImg(v) ? v.d.length + 64 : 64;
    return {
      get(k) { if (!m.has(k)) return undefined; const v = m.get(k); m.delete(k); m.set(k, v); return v; },
      set(k, v) { if (m.has(k)) { bytes -= size(m.get(k)); m.delete(k); } m.set(k, v); bytes += size(v); while (bytes > limit && m.size > 1) { const [fk, fv] = m.entries().next().value; m.delete(fk); bytes -= size(fv); } },
      clear() { m.clear(); bytes = 0; }, get size() { return m.size; }, get bytes() { return bytes; }
    };
  }
  const fnv = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
  const stable = v => v === undefined ? 'u' : JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, kk) => (o[kk] = x[kk], o), {}) : x);

  // ---------------------------------------------------------------- 계산
  /** 그래프 계산 → { out, values, status(id → ok|cached|error|blocked|skip), errors(id → [이유]), warns, order, stats: { ran, cached, ms } }
   *  opt: frame · cache(createCache) · variant(변형 번호: 씨앗에 더함) · host(파일 그림 · 글자 · 이펙트 · 팔레트) · target(이 노드까지만) · yieldMs · cancelled() */
  async function evaluate(g, opt) {
    opt = opt || {};
    const t0 = Date.now(), A = analyze(g), host = opt.host || {}, cache = opt.cache || null;
    const frames = Math.max(1, g.frames | 0 || 1), w = clamp(g.w | 0 || 32, 1, 4096), h = clamp(g.h | 0 || 32, 1, 4096), fps = Math.max(1, g.fps | 0 || 8), variant = opt.variant | 0;
    const errors = {}; for (const [k, v] of Object.entries(A.errors)) errors[k] = v.slice();
    const status = {}, values = {}, keys = {}, ran = [], cachedIds = [];
    let lastYield = Date.now();
    const loadCache = new Map();
    const X0 = { load: async path => { if (loadCache.has(path)) return loadCache.get(path); let im = null; try { im = host.loadImage ? await host.loadImage(path) : null; } catch (_) { im = null; } im = isImg(im) ? im : null; loadCache.set(path, im); return im; },
      text: host.text, effect: host.effect, palette: host.palette };
    const memo = new Map();
    async function run(id, fr) {
      const fkey = id + '@' + fr; if (memo.has(fkey)) return memo.get(fkey);
      const pr = runNode(id, fr); memo.set(fkey, pr); return pr;
    }
    async function runNode(id, fr) {
      const isMain = fr === frameMain;
      const n = A.nodes.get(id), T = n && TYPES[n.type];
      const fail = (st, msg) => { if (isMain) { status[id] = st; if (msg) (errors[id] = errors[id] || []).push(msg); } return { v: null, key: 'x' + id + st }; };
      if (!T) return fail('error');
      if (A.cycle.has(id)) return fail('error');
      if (opt.cancelled && opt.cancelled()) { if (isMain) status[id] = 'skip'; return { v: null, key: 'skip', skip: true }; }
      const ffr = ((fr % frames) + frames) % frames;
      const c = { w, h, frames, frame: ffr, t: ffr / frames, fps, variant };
      // 입력
      const ins = {}, inKeys = [], linked = {};
      for (const u of A.up[id] || []) {
        const r = await run(u.from, fr);
        if (r.skip) return { v: null, key: 'skip', skip: true };   // 멈춤 — 실패로 치지 않음
        if (r.v === null || r.v === undefined) return fail('blocked', `입력 노드 「${(TYPES[A.nodes.get(u.from).type] || {}).name || u.from}」 이(가) 실패해서 계산하지 않음`);
        inKeys.push(u.port + '=' + r.key);
        if (u.port.startsWith('p:')) linked[u.port.slice(2)] = r.v; else ins[u.port] = r.v;
      }
      const p = Object.assign(defaults(T), n.p || {}, linked);
      if (variant && p.seed !== undefined) p.seed = (N(p.seed, 1) | 0) + variant * 1013;   // 변형 번호: 씨앗이 있는 노드만 다르게
      // 식은 지금 프레임에서 풀어 쓴 값으로 열쇠를 만듦 (t 를 써도 같은 값이면 다시 계산하지 않음)
      CUR.t = c.t; CUR.frame = c.frame; CUR.frames = c.frames;
      const pk = {}; for (const q of T.params) pk[q[0]] = q[2] === 'num' ? N(p[q[0]], q[3]) : p[q[0]];
      const timeDep = A.timeDep.has(id);
      const key = fnv(`${n.type}@${T.v}|${w}x${h}|${timeDep ? 'f' + ffr + '/' + frames + '/' + fps : ''}|${variant}|${stable(pk)}|${inKeys.join(',')}|${T.host ? (host.epoch ? host.epoch() : 0) : ''}`);
      if (cache) { const hit = cache.get(key); if (hit !== undefined) { if (isMain) { status[id] = 'cached'; cachedIds.push(id); } return { v: hit, key }; } }
      if (opt.yieldMs !== 0 && Date.now() - lastYield > (opt.yieldMs || 30)) { await new Promise(r => setTimeout(r, 0)); lastYield = Date.now(); }
      let v;
      try {
        const X = Object.assign({}, X0, { at: async (port, df) => { const u = (A.up[id] || []).find(x => x.port === port); if (!u) return null; const r = await run(u.from, fr + df); return r.v; } });
        CUR.t = c.t; CUR.frame = c.frame; CUR.frames = c.frames;
        v = await T.run(c, ins, p, X);
        if (T.out === 'number') { if (typeof v !== 'number' || !isFinite(v)) throw new Error('숫자가 아닌 결과'); }
        else if (T.out === 'color') { if (!/^#[0-9a-f]{6}$/i.test(String(v))) throw new Error('색이 아닌 결과'); }
        else if (!isImg(v)) throw new Error('그림이 아닌 결과');
        else if (v.w !== w || v.h !== h) { const o = img(w, h); drawOver(o, v, 0, 0, 1); v = o; }
      } catch (e) { return fail('error', `계산 오류: ${e && e.message || e}`); }
      if (cache) cache.set(key, v);
      if (isMain) { status[id] = 'ok'; ran.push(id); }
      return { v, key };
    }
    const frameMain = opt.frame | 0;
    const want = opt.target ? [opt.target] : opt.all ? A.order : (A.outId ? [A.outId] : []);
    for (const id of opt.all ? A.order : want) { const r = await run(id, frameMain); values[id] = r.v; keys[id] = r.key; }
    if (!opt.all) for (const [k, r] of memo) { const [id, f] = k.split('@'); if (+f === frameMain && values[id] === undefined) { const x = await r; values[id] = x.v; keys[id] = x.key; } }
    const out = A.outId && isImg(values[A.outId]) ? values[A.outId] : img(w, h);
    return { out, values, keys, status, errors, warns: A.warns, linkErrors: A.linkErrors, order: A.order, analysis: A, stats: { ran, cached: cachedIds, ms: Date.now() - t0 } };
  }
  /** 모든 프레임 → [그림] (cache 를 주면 프레임 사이에 시간과 상관없는 노드를 다시 계산하지 않음) */
  async function evaluateFrames(g, opt) { opt = opt || {}; const n = Math.max(1, g.frames | 0 || 1), out = [], cache = opt.cache || createCache(); let errs = null;
    for (let f = 0; f < n; f++) { const r = await evaluate(g, Object.assign({}, opt, { frame: f, cache })); out.push(r.out); if (!errs && Object.keys(r.errors).length) errs = r.errors; }
    return { frames: out, errors: errs || {} }; }

  // ---------------------------------------------------------------- 시트 · 검사 · 내보내기
  /** 프레임들 → 시트 (cols 칸마다 줄바꿈 · 0 = 한 줄) */
  function sheet(frames, cols) { const n = frames.length, c = cols > 0 ? Math.min(cols, n) : n, w = frames[0].w, h = frames[0].h, o = img(w * c, h * Math.ceil(n / c));
    frames.forEach((f, i) => { const ox = (i % c) * w, oy = Math.floor(i / c) * h; for (let y = 0; y < h; y++) o.d.set(f.d.subarray(y * w * 4, (y + 1) * w * 4), ((oy + y) * o.w + ox) * 4); }); return o; }
  /** 타일 이음매 검사: 이어 붙였을 때 맞닿는 가장자리 칸의 차이 (0 = 완전히 이어짐) → { h(좌우), v(상하), inner(그림 안쪽 이웃 칸 차이의 평균 — 비교 기준) } */
  function seam(a) {
    const diff = (i, j) => Math.abs(a.d[i] - a.d[j]) + Math.abs(a.d[i + 1] - a.d[j + 1]) + Math.abs(a.d[i + 2] - a.d[j + 2]) + Math.abs(a.d[i + 3] - a.d[j + 3]);
    let hs = 0, vs = 0, inner = 0, ni = 0;
    for (let y = 0; y < a.h; y++) hs += diff(at(a, a.w - 1, y), at(a, 0, y));
    for (let x = 0; x < a.w; x++) vs += diff(at(a, x, a.h - 1), at(a, x, 0));
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w - 1; x++) { inner += diff(at(a, x, y), at(a, x + 1, y)); ni++; }
    return { h: hs / a.h, v: vs / a.w, inner: ni ? inner / ni : 0 };
  }
  /** 저장 경로 검사 — 프로젝트 안 assets/ 아래의 .png 만 (게임 원본 · 내장 그림 · 바깥 경로는 거부) → 문제 목록 */
  function checkOutPath(rel) {
    const p = String(rel || '').replace(/\\/g, '/').trim(), out = [];
    if (!p) out.push('저장할 파일이 비었음');
    if (/^(game|builtin):/i.test(p)) out.push('게임 원본 · 내장 그림에는 저장하지 않음 — 프로젝트의 assets/ 아래로');
    if (/^([a-z]:|\/)/i.test(p) || p.split('/').includes('..')) out.push('프로젝트 폴더 바깥 경로');
    if (p && !/^assets\//.test(p)) out.push('assets/ 아래가 아님');
    if (p && !/\.png$/i.test(p)) out.push('.png 파일이 아님');
    if (/[<>:"|?*]/.test(p.replace(/^[a-z]:/i, ''))) out.push('파일 이름에 쓸 수 없는 글자');
    return out;
  }
  /** 내보내기 전 검사: 크기 · 프레임 · 알파 → 문제 · 알림 */
  function checkExport(g, frames) {
    const probs = [], notes = [];
    if (!(g.w >= 1 && g.h >= 1)) probs.push('그림 크기가 잘못됨'); if (g.w > 4096 || g.h > 4096) probs.push('그림이 너무 큼 (4096 px 넘음)');
    if (frames && frames.length !== Math.max(1, g.frames | 0 || 1)) probs.push('프레임 수가 맞지 않음');
    if (frames && frames.length) { const f = frames[0]; let opaque = 0, clear = 0; for (let i = 3; i < f.d.length; i += 4) { if (f.d[i] === 255) opaque++; else if (f.d[i] === 0) clear++; }
      if (!opaque && !clear) notes.push('반투명한 칸만 있음'); if (clear === f.w * f.h) notes.push('첫 프레임이 완전히 투명함'); else if (clear) notes.push(`투명한 칸 ${clear}개 (알파 유지)`); }
    return { probs, notes };
  }

  // ---------------------------------------------------------------- 예전 그래프 고치기 (판 올리기)
  /** 그래프를 지금 판으로 — 바뀐 것이 있으면 true. 모르는 노드 · 값은 그대로 둠 */
  function migrateGraph(g) {
    let ch = false;
    for (const n of g.nodes || []) { if (RENAMED[n.type]) { n.type = RENAMED[n.type]; ch = true; } if (n.p && typeof n.p !== 'object') { n.p = {}; ch = true; } }
    for (const l of g.links || []) if (!l.port) { l.port = 'a'; ch = true; }
    return ch;
  }

  // ---------------------------------------------------------------- 예제 그래프 (쇼케이스의 기법을 직접 구현 — 노드 · 연결 · 값이 모두 실제로 계산됨)
  const TEMPLATES = {
    dungeonTile: { name: '던전 바닥 타일 (반복 · 노이즈 · 마스크 · 팔레트)', desc: '돌 칸(보로노이) + 노이즈 얼룩을 마스크로 겹치고 팔레트에 맞춤 — 이어 붙여도 끊기지 않음', tile: true },
    starfield: { name: '별빛 우주 배경 (분포 · 발광 · 그라데이션 · 반짝임)', desc: '그라데이션 하늘 + 성운(노이즈 색) + 반짝이는 별 + 픽셀 발광', anim: true },
    flame: { name: '불꽃 · 연기 (파티클 · 수명 · 색 · 투명도)', desc: '파티클 이미터 → 위로 · 수명에 따라 작아지고 투명 · 팔레트 → 발광 → 합성', anim: true },
    portal: { name: '마법 포털 (원형 마스크 · 나선 · 회전 · 발광)', desc: '나선이 시간에 따라 돌고 색이 바뀜 → 원형 마스크 → 고리 → 외곽 발광', anim: true },
    projectile: { name: '발사체 · 검격 (궤적 · 잔상 · 프레임)', desc: '호 궤적 검격 + 잔상 겹치기 → 발광', anim: true },
    variants: { name: '랜덤 오브젝트 변형 (씨앗 · 색 · 크기 · 회전)', desc: '돌 · 수정 모양을 씨앗으로 흩뿌림 — "변형 시트로 내보내기"로 여러 장', variants: true },
    envTile: { name: '타일형 환경 오브젝트 (반복 · 레이어 · 투명 배경)', desc: '풀 · 덩굴 무늬를 레이어로 겹친 투명 배경 타일 — 이어 붙여도 끊기지 않음', tile: true },
    spriteSheet: { name: '애니메이션 스프라이트 시트 (시간 · 프레임 · 시트)', desc: '통통 튀는 슬라임: 키프레임으로 크기 · 위치 → 외곽선 · 그림자 → 8프레임 시트', anim: true },
  };
  /** 예제 그래프 만들기 — nid() 로 노드 id */
  function template(kind, base, nid) {
    nid = nid || (() => 'n' + Math.random().toString(36).slice(2, 8));
    const g = Object.assign({ w: 32, h: 32, frames: 1, fps: 8, cols: 0, out: '', nodes: [], links: [] }, base || {}); g.fmt = FORMAT;
    const add = (type, x, y, p) => { const n = { id: nid(), type, x, y, p: p || {} }; g.nodes.push(n); return n.id; };
    const link = (from, to, port) => g.links.push({ from, to, port: port || 'a' });
    if (kind === 'dungeonTile') { g.w = 32; g.h = 32;
      const vo = add('voronoi', 20, 20, { cells: 4, seed: 7, out: 'cells', edge: 1, jitter: .8 }), cm = add('gradmap', 240, 20, { colors: '#1c1826, #3b3550, #5d5873, #8a87a0', dither: false });
      const nz = add('noise', 20, 240, { scale: 8, octaves: 3, seed: 3, contrast: 160, tile: true }), th = add('threshold', 240, 240, { level: 150, keep: 'bright' });
      const moss = add('color', 20, 440, { color: '#3e5a32', alpha: 100 }), bl = add('blend', 460, 120, { mode: 'multiply', alpha: 70 }), bv = add('bevel', 680, 120, { light: 20, dark: 30, wrap: true }), o = add('out', 900, 120);
      link(vo, cm); link(nz, th); link(cm, bl, 'a'); link(moss, bl, 'b'); link(th, bl, 'mask'); link(bl, bv); link(bv, o); }
    else if (kind === 'starfield') { g.w = 64; g.h = 48; g.frames = 8; g.fps = 6;
      const gr = add('gradient', 20, 20, { kind: 'linear', c1: '#0b0a1a', c2: '#2a1d4f', angle: 90, steps: 6, dither: true });
      const nz = add('noise', 20, 230, { scale: 16, octaves: 3, seed: 11, contrast: 150, tile: true }), neb = add('gradmap', 240, 230, { colors: '#000000, #3a1f5c, #8a3f8f, #e07ab8', dither: true });
      const st = add('stars', 20, 440, { count: 50, seed: 4, big: 12, twinkle: .7, speed: 1 }), pg = add('pixelglow', 240, 440, { color: '#a58bff', r: 1, a0: .45, a1: .45, add: true, corner: false });
      const l1 = add('blend', 460, 120, { mode: 'screen', alpha: 55 }), l2 = add('blend', 680, 200, { mode: 'source-over', alpha: 100 }), o = add('out', 900, 200);
      link(nz, neb); link(gr, l1, 'a'); link(neb, l1, 'b'); link(st, pg); link(l1, l2, 'a'); link(pg, l2, 'b'); link(l2, o); }
    else if (kind === 'flame') { g.w = 32; g.h = 32; g.frames = 8; g.fps = 10;
      const em = add('emitter', 20, 20, { count: 70, seed: 3, shape: 'line', x: 50, y: 88, rw: 5, angle: -90, spread: 24, speed: 46, speedVar: 30, gy: -24, drag: 0, life: .6, lifeVar: 35, size0: 4, size1: 1, colors: '#ffffff, #ffe07a, #ff9a3c, #d1402a, #4a2a2a', csteps: 5, a0: 1, a1: .2, turb: 2.5, turbFreq: 4, add: false });
      const sm = add('emitter', 20, 300, { count: 16, seed: 9, shape: 'line', x: 50, y: 40, rw: 4, angle: -90, spread: 30, speed: 24, gy: -6, life: .8, size0: 2, size1: 5, colors: '#5a5060, #2a2630', csteps: 2, a0: .5, a1: 0, turb: 3, turbFreq: 2 });
      const pg = add('pixelglow', 240, 20, { color: '#ff8a3c', r: 2, a0: .35, a1: .1, add: true }), ly = add('blend', 460, 120, { mode: 'source-over' }), o = add('out', 680, 120);
      link(em, pg); link(sm, ly, 'a'); link(pg, ly, 'b'); link(ly, o); }
    else if (kind === 'portal') { g.w = 48; g.h = 48; g.frames = 12; g.fps = 12;
      const t = add('time', 20, 20, { what: 't', mul: 360, add: 0 });
      const sp = add('spiral', 240, 20, { arms: 3, twist: 1.6, width: .42, c1: '#ffffff', c2: '#120a24', fadeIn: true });
      const hue = add('hsvcolor', 20, 220, { h: 't*360+250', s: .7, v: 1 }), ti = add('tint', 460, 20, { mode: 'multiply', amount: 100 });
      const ms = add('sdf', 240, 300, { kind: 'circle', w: 70, h: 80, fill: '#ffffff' }), mk = add('mask', 680, 60, { by: 'alpha' });
      const ring = add('sdf', 460, 300, { kind: 'ring', w: 74, h: 84, thick: 2, fill: '#dcd5ef' }), ly = add('blend', 900, 120, { mode: 'source-over' }), gl = add('pixelglow', 1120, 120, { color: '#a58bff', r: 3, a0: .6, a1: .1, add: true }), o = add('out', 1340, 120);
      link(t, sp, 'p:rot'); link(sp, ti); link(hue, ti, 'p:color'); link(ti, mk, 'a'); link(ms, mk, 'b'); link(mk, ly, 'a'); link(ring, ly, 'b'); link(ly, gl); link(gl, o); }
    else if (kind === 'projectile') { g.w = 48; g.h = 32; g.frames = 8; g.fps = 12;
      const tr = add('trail', 20, 20, { path: 'arc', x1: 12, y1: 85, x2: 88, y2: 20, bend: 35, prog: 't', length: .45, steps: 28, w0: 4, w1: 1, c1: '#ffffff', c2: '#6ab2e6', a1: 0, add: true });
      const ec = add('echo', 240, 20, { count: 2, step: 1, decay: .45, tint: '#3f7fc0' }), gl = add('pixelglow', 460, 20, { color: '#9fd6ef', r: 2, a0: .5, a1: .12, add: true }), o = add('out', 680, 20);
      link(tr, ec); link(ec, gl); link(gl, o); }
    else if (kind === 'variants') { g.w = 32; g.h = 32;
      const rock = add('sdf', 20, 20, { kind: 'polygon', sides: 6, w: 70, h: 55, rot: 10, fill: '#8a87a0', edge: '#3b3550', ew: 1 }), bv = add('bevel', 240, 20, { light: 30, dark: 35 });
      const hue = add('random', 20, 240, { min: -30, max: 30, seed: 2 }), hs = add('hsb', 460, 20, { hue: 0, sat: 100, bri: 100 }), sc = add('scatter', 680, 20, { count: 5, scale: 38, vary: 40, rot: true, seed: 5, wrap: false }), ol = add('outline', 900, 20, { color: '#1c1826' }), o = add('out', 1120, 20);
      link(rock, bv); link(bv, hs); link(hue, hs, 'p:hue'); link(hs, sc); link(sc, ol); link(ol, o); }
    else if (kind === 'envTile') { g.w = 32; g.h = 32;
      const vine = add('pattern', 20, 20, { kind: 'diag', size: 8, width: 1, c1: '#000000', c2: '#4f7a3a', vary: 0 }), vt = add('threshold', 240, 20, { level: 60, keep: 'bright' });
      const leaf = add('sdf', 20, 240, { kind: 'diamond', w: 30, h: 50, fill: '#6fa84a', edge: '#2f4a24', ew: 1 }), sc = add('scatter', 240, 240, { count: 6, scale: 35, vary: 25, rot: true, seed: 3, wrap: true });
      const ly = add('layers', 460, 120, { m2: 'normal', o2: 100 }), sh = add('shadow', 680, 120, { dx: 1, dy: 1, color: '#000000', alpha: 40, wrap: true }), o = add('out', 900, 120);
      link(vine, vt); link(leaf, sc); link(vt, ly, 'l1'); link(sc, ly, 'l2'); link(ly, sh); link(sh, o); }
    else if (kind === 'spriteSheet') { g.w = 24; g.h = 24; g.frames = 8; g.fps = 8; g.cols = 4;
      const sy = add('keys', 20, 20, { keys: '0:55, 0.25:40, 0.5:30, 0.75:40, 1:55', ease: 'smooth' }), sw = add('keys', 20, 200, { keys: '0:70, 0.25:56, 0.5:50, 0.75:56, 1:70', ease: 'smooth' }), sh2 = add('keys', 20, 380, { keys: '0:40, 0.25:52, 0.5:60, 0.75:52, 1:40', ease: 'smooth' });
      const body = add('sdf', 240, 20, { kind: 'circle', w: 70, h: 40, x: 50, y: 65, fill: '#5fd06a', edge: '#2a6a34', ew: 1, inGrad: 30 }), eye = add('sdf', 240, 240, { kind: 'rect', w: 8, h: 12, x: 42, y: 60, fill: '#1c1826' }), eye2 = add('transform', 460, 240, { dx: 4 });
      const l = add('layers', 460, 20, {}), ol = add('outline', 680, 20, { color: '#1c1826' }), sd = add('shadow', 900, 20, { dx: 0, dy: 1, alpha: 35 }), o = add('out', 1120, 20);
      link(sw, body, 'p:w'); link(sh2, body, 'p:h'); link(sy, body, 'p:y'); link(sy, eye, 'p:y'); link(eye, eye2); link(body, l, 'l1'); link(eye, l, 'l2'); link(eye2, l, 'l3'); link(l, ol); link(ol, sd); link(sd, o); }
    else add('out', 460, 110);
    return g;
  }

  return { FORMAT, TYPES, PORT_TYPES, BLEND_NAMES, TEMPLATES, RENAMED, img, isImg, copy, perPixel, blendImg, blur, drawOver, drawNearest, drawAffine, rgb, hex, hash, N, exprOk, usesTime, setCur: (t, f, n) => { CUR.t = t; CUR.frame = f; CUR.frames = n; },
    compatible, inPorts, portOf, analyze, defaults, createCache, evaluate, evaluateFrames, sheet, seam, checkOutPath, checkExport, migrateGraph, template, colorList, keyAt, parseKeys };
});

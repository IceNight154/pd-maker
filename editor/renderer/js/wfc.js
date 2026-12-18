// ================================================================
//  WFC 맵 자동 생성 — Wave Function Collapse(겹침 모델) + 방 배치 + 연결 보정 + 장식 + 계단
//
//    WFC 알고리즘은 https://github.com/mxgmn/WaveFunctionCollapse 의 Model.cs · OverlappingModel.cs · Helper.cs 를
//    JS 로 옮긴 것입니다.  Copyright (C) 2016 Maxim Gumin, The MIT License (MIT)
//    라이선스 전문: docs/licenses/WaveFunctionCollapse-LICENSE.txt
//    원본과 다른 점: 씨앗 난수(mulberry32) · 형식 배열 · 칸 고정(fixed) 제약 · 모순을 어느 칸에서든 바로 알아챔.
//    예시(샘플) 맵은 원본 저장소의 그림을 쓰지 않고 여기서 새로 그렸습니다.
//
//  DOM 이 없는 순수 데이터 연산 — 편집기(PDM.wfc) · Node 테스트(require) · 나중에 독립 엔진에서 같은 코드.
//
//  결과는 "지형 종류" 칸 배열입니다 (엔진 고유 값, SPD 번호가 아님):
//    wall · floor · water · grass · tallgrass · chasm · door · entrance · exit  (+ 'spd:<번호>' = 예시 맵에서 온 그 밖의 지형)
//    47타일 자동 타일은 AUTOTILE 에 있는 종류를 "같은 종류끼리 이어지는 묶음"으로 그리면 됩니다 (8방향 이웃 비교).
//    지금 편집기 · 게임은 toSpd() 로 SPD 지형 번호(Terrain.java)로 바꿔 씁니다.
//
//  generate(opts) 순서
//    ① 구조: caves(동굴 예시) · rooms(방과 통로 예시) · mixed(방 배치를 고정한 채 동굴 예시로 사이를 채움) · sample(사용자 예시 맵)
//       — 맵 둘레는 늘 벽으로 고정. 모순이면 씨앗을 바꿔 다시 (tries 번), 그래도 안 되면 셀룰러 오토마타 동굴로 대신함(info.fallback)
//    ② 연결 보정: 지나갈 수 있는 칸을 4방향으로 묶어 가장 큰 덩어리에 다른 덩어리를 최단 굴로 잇고, minRegion 보다 작으면 벽으로 메움
//    ③ 장식: 장식 예시(풀 · 높은 풀 · 물)로 WFC 를 한 번 더 돌려 바닥 칸에만 덮음 — density 로 무리 단위로 솎음
//    ④ 계단: 입구 = 무작위 바닥, 출구 = 입구에서 가장 먼 바닥 (BFS)
//    같은 opts(씨앗 포함) → 늘 같은 결과.
// ================================================================
(function (factory) {
  const api = factory();
  if (typeof PDM !== 'undefined') PDM.wfc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(function () {
  'use strict';

  // ------------------------------------------------------------ 난수
  /** 씨앗 → [0, 1) 난수 함수 (mulberry32 — 어디서든 같은 순서) */
  function rng(seed) {
    let a = (seed | 0) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** Helper.Random — 무게 배열에서 r(0~1) 자리 */
  function pickWeighted(weights, r) {
    let sum = 0; for (let i = 0; i < weights.length; i++) sum += weights[i];
    const threshold = r * sum; let partial = 0;
    for (let i = 0; i < weights.length; i++) { partial += weights[i]; if (partial >= threshold) return i; }
    return 0;
  }

  // ------------------------------------------------------------ WFC 겹침 모델 (Model.cs + OverlappingModel.cs)
  const DX = [-1, 0, 1, 0], DY = [0, 1, 0, -1], OPP = [2, 3, 0, 1];

  /**
   * sample = { w, h, data: [w*h] } — 값은 아무 정수 · 문자열 (지형 번호 · 종류 이름)
   * o = { width, height, N = 3, periodicInput = false, periodic = false, symmetry = 8, ground = false, heuristic = 'entropy'|'mrv'|'scanline' }
   */
  class OverlappingModel {
    constructor(sample, o) {
      const N = o.N || 3, SX = sample.w, SY = sample.h;
      if (!(SX > 0 && SY > 0) || !sample.data || sample.data.length !== SX * SY) throw new Error('예시 맵의 크기와 칸 수가 맞지 않습니다');
      if (!(o.width >= N && o.height >= N)) throw new Error(`만들 맵이 너무 작습니다 (N = ${N} 이상)`);
      this.MX = o.width | 0; this.MY = o.height | 0; this.N = N;
      this.periodic = !!o.periodic; this.ground = !!o.ground;
      this.heuristic = o.heuristic || 'entropy';
      const periodicInput = !!o.periodicInput, symmetry = o.symmetry == null ? 8 : o.symmetry;

      const colors = [], colorIndex = new Map(), s = new Array(SX * SY);
      for (let i = 0; i < s.length; i++) {
        const v = sample.data[i];
        if (!colorIndex.has(v)) { colorIndex.set(v, colors.length); colors.push(v); }
        s[i] = colorIndex.get(v);
      }
      this.colors = colors; this.colorIndex = colorIndex;

      const pattern = f => { const r = new Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) r[x + y * N] = f(x, y); return r; };
      const rotate = p => pattern((x, y) => p[N - 1 - y + x * N]);
      const reflect = p => pattern((x, y) => p[N - 1 - x + y * N]);

      const patterns = [], weights = [], index = new Map();
      const xmax = periodicInput ? SX : SX - N + 1, ymax = periodicInput ? SY : SY - N + 1;
      if (xmax <= 0 || ymax <= 0) throw new Error(`예시 맵이 ${N}×${N} 보다 작습니다`);
      for (let y = 0; y < ymax; y++) for (let x = 0; x < xmax; x++) {
        const ps = new Array(8);
        ps[0] = pattern((dx, dy) => s[(x + dx) % SX + ((y + dy) % SY) * SX]);
        ps[1] = reflect(ps[0]); ps[2] = rotate(ps[0]); ps[3] = reflect(ps[2]);
        ps[4] = rotate(ps[2]); ps[5] = reflect(ps[4]); ps[6] = rotate(ps[4]); ps[7] = reflect(ps[6]);
        for (let k = 0; k < symmetry; k++) {
          const p = ps[k], h = p.join(',');
          if (index.has(h)) weights[index.get(h)] += 1;
          else { index.set(h, weights.length); weights.push(1); patterns.push(p); }
        }
      }
      this.patterns = patterns; this.T = weights.length; this.weights = Float64Array.from(weights);

      const agrees = (p1, p2, dx, dy) => {
        const xmin = dx < 0 ? 0 : dx, xm = dx < 0 ? dx + N : N, ymin = dy < 0 ? 0 : dy, ym = dy < 0 ? dy + N : N;
        for (let y = ymin; y < ym; y++) for (let x = xmin; x < xm; x++) if (p1[x + N * y] !== p2[x - dx + N * (y - dy)]) return false;
        return true;
      };
      const T = this.T;
      this.propagator = [];
      for (let d = 0; d < 4; d++) {
        const pd = new Array(T);
        for (let t = 0; t < T; t++) {
          const list = [];
          for (let t2 = 0; t2 < T; t2++) if (agrees(patterns[t], patterns[t2], DX[d], DY[d])) list.push(t2);
          pd[t] = Int32Array.from(list);
        }
        this.propagator.push(pd);
      }
    }

    init() {
      const L = this.MX * this.MY, T = this.T, w = this.weights;
      this.wave = new Uint8Array(L * T);
      this.compatible = new Int32Array(L * T * 4);
      this.distribution = new Float64Array(T);
      this.observed = new Int32Array(L);
      this.weightLogWeights = new Float64Array(T);
      this.sumOfWeights = 0; this.sumOfWeightLogWeights = 0;
      for (let t = 0; t < T; t++) {
        this.weightLogWeights[t] = w[t] * Math.log(w[t]);
        this.sumOfWeights += w[t]; this.sumOfWeightLogWeights += this.weightLogWeights[t];
      }
      this.startingEntropy = Math.log(this.sumOfWeights) - this.sumOfWeightLogWeights / this.sumOfWeights;
      this.sumsOfOnes = new Int32Array(L);
      this.sumsOfWeights = new Float64Array(L);
      this.sumsOfWeightLogWeights = new Float64Array(L);
      this.entropies = new Float64Array(L);
      this.stack = new Int32Array(L * T * 2); this.stacksize = 0;
    }

    /** 칸 i 가 패턴의 왼쪽 위가 될 수 있는 자리인지 (주기 없는 출력에서 오른쪽 · 아래 N-1 줄은 아님) */
    isOrigin(i) { return this.periodic || ((i % this.MX) + this.N <= this.MX && ((i / this.MX) | 0) + this.N <= this.MY); }

    /** 성공하면 true. fixed = [MX*MY] (null · undefined · -1 = 자유, 그 밖 = 그 칸이 꼭 그 값) */
    run(seed, limit, fixed) {
      if (!this.wave) this.init();
      this.contradiction = false;
      this.clear(fixed);
      if (this.contradiction) return false;
      const random = rng(seed);
      if (limit == null) limit = -1;
      for (let l = 0; l < limit || limit < 0; l++) {
        const node = this.nextUnobservedNode(random);
        if (node >= 0) {
          this.observe(node, random);
          if (!this.propagate()) return false;
        } else {
          const T = this.T;
          for (let i = 0; i < this.observed.length; i++) for (let t = 0; t < T; t++) if (this.wave[i * T + t]) { this.observed[i] = t; break; }
          return true;
        }
      }
      return true;
    }

    nextUnobservedNode(random) {
      const L = this.MX * this.MY;
      if (this.heuristic === 'scanline') {
        for (let i = this.observedSoFar; i < L; i++) {
          if (!this.isOrigin(i)) continue;
          if (this.sumsOfOnes[i] > 1) { this.observedSoFar = i + 1; return i; }
        }
        return -1;
      }
      let min = 1E+4, argmin = -1;
      for (let i = 0; i < L; i++) {
        if (!this.isOrigin(i)) continue;
        const remaining = this.sumsOfOnes[i];
        const entropy = this.heuristic === 'entropy' ? this.entropies[i] : remaining;
        if (remaining > 1 && entropy <= min) {
          const noise = 1E-6 * random();
          if (entropy + noise < min) { min = entropy + noise; argmin = i; }
        }
      }
      return argmin;
    }

    observe(node, random) {
      const T = this.T, base = node * T, dist = this.distribution;
      for (let t = 0; t < T; t++) dist[t] = this.wave[base + t] ? this.weights[t] : 0;
      const r = pickWeighted(dist, random());
      for (let t = 0; t < T; t++) if ((this.wave[base + t] === 1) !== (t === r)) this.ban(node, t);
    }

    propagate() {
      const MX = this.MX, MY = this.MY, N = this.N, T = this.T, comp = this.compatible, stack = this.stack;
      while (this.stacksize > 0) {
        this.stacksize--;
        const i1 = stack[this.stacksize * 2], t1 = stack[this.stacksize * 2 + 1];
        const x1 = i1 % MX, y1 = (i1 / MX) | 0;
        for (let d = 0; d < 4; d++) {
          let x2 = x1 + DX[d], y2 = y1 + DY[d];
          if (!this.periodic && (x2 < 0 || y2 < 0 || x2 + N > MX || y2 + N > MY)) continue;
          if (x2 < 0) x2 += MX; else if (x2 >= MX) x2 -= MX;
          if (y2 < 0) y2 += MY; else if (y2 >= MY) y2 -= MY;
          const i2 = x2 + y2 * MX, p = this.propagator[d][t1];
          for (let l = 0; l < p.length; l++) {
            const t2 = p[l], ci = (i2 * T + t2) * 4 + d;
            comp[ci]--;
            if (comp[ci] === 0) this.ban(i2, t2);
          }
        }
        if (this.contradiction) { this.stacksize = 0; return false; }
      }
      return !this.contradiction;
    }

    ban(i, t) {
      const T = this.T;
      this.wave[i * T + t] = 0;
      const ci = (i * T + t) * 4;
      this.compatible[ci] = this.compatible[ci + 1] = this.compatible[ci + 2] = this.compatible[ci + 3] = 0;
      this.stack[this.stacksize * 2] = i; this.stack[this.stacksize * 2 + 1] = t; this.stacksize++;
      this.sumsOfOnes[i] -= 1;
      this.sumsOfWeights[i] -= this.weights[t];
      this.sumsOfWeightLogWeights[i] -= this.weightLogWeights[t];
      const sum = this.sumsOfWeights[i];
      this.entropies[i] = Math.log(sum) - this.sumsOfWeightLogWeights[i] / sum;
      if (this.sumsOfOnes[i] <= 0) this.contradiction = true;
    }

    clear(fixed) {
      const MX = this.MX, MY = this.MY, N = this.N, T = this.T, L = MX * MY, P = this.propagator;
      for (let i = 0; i < L; i++) {
        for (let t = 0; t < T; t++) {
          this.wave[i * T + t] = 1;
          for (let d = 0; d < 4; d++) this.compatible[(i * T + t) * 4 + d] = P[OPP[d]][t].length;
        }
        this.sumsOfOnes[i] = T;
        this.sumsOfWeights[i] = this.sumOfWeights;
        this.sumsOfWeightLogWeights[i] = this.sumOfWeightLogWeights;
        this.entropies[i] = this.startingEntropy;
        this.observed[i] = -1;
      }
      this.observedSoFar = 0;
      this.stacksize = 0;

      for (let y = 0; y < MY; y++) for (let x = 0; x < MX; x++) {
        if (!this.periodic && (x + N > MX || y + N > MY)) continue;
        const i = x + y * MX;
        for (let t = 0; t < T; t++) {
          const noRight = (this.periodic || x < MX - N) && P[2][t].length === 0;
          const noTop = (this.periodic || y > 0) && P[3][t].length === 0;
          const noLeft = (this.periodic || x > 0) && P[0][t].length === 0;
          const noBottom = (this.periodic || y < MY - N) && P[1][t].length === 0;
          if (noRight || noTop || noLeft || noBottom) this.ban(i, t);
        }
      }

      if (this.ground) {
        for (let x = 0; x < MX; x++) {
          const bottom = x + (MY - 1) * MX;
          for (let t = 0; t < T - 1; t++) if (this.wave[bottom * T + t]) this.ban(bottom, t);
          for (let y = 0; y < MY - 1; y++) { const i = x + y * MX; if (this.wave[i * T + T - 1]) this.ban(i, T - 1); }
        }
      }

      // 칸 고정 (원본에 없는 기능): 패턴이 덮는 N×N 칸 중 고정된 칸과 다른 값을 가진 패턴을 처음부터 뺌
      if (fixed) {
        const want = new Int32Array(L).fill(-1);
        let any = false;
        for (let i = 0; i < L; i++) {
          const f = fixed[i];
          if (f == null || f === -1) continue;
          const ci = this.colorIndex.get(f);
          if (ci === undefined) throw new Error(`고정한 값 ${f} 이(가) 예시 맵에 없습니다`);
          want[i] = ci; any = true;
        }
        if (any) for (let i = 0; i < L; i++) {
          if (!this.isOrigin(i)) continue;
          const x = i % MX, y = (i / MX) | 0;
          for (let t = 0; t < T; t++) {
            if (!this.wave[i * T + t]) continue;
            const p = this.patterns[t];
            let bad = false;
            for (let dy = 0; dy < N && !bad; dy++) for (let dx = 0; dx < N; dx++) {
              const c = want[((x + dx) % MX) + ((y + dy) % MY) * MX];
              if (c >= 0 && p[dx + dy * N] !== c) { bad = true; break; }
            }
            if (bad) this.ban(i, t);
          }
        }
      }

      if (this.stacksize > 0) this.propagate();
    }

    /** 결과 칸 값 배열 [MX*MY] (원래 예시의 값). 아직 다 정하지 못했으면 null */
    result() {
      const MX = this.MX, MY = this.MY, N = this.N;
      if (!this.observed || this.observed[0] < 0) return null;
      const out = new Array(MX * MY);
      for (let y = 0; y < MY; y++) {
        const dy = y < MY - N + 1 ? 0 : N - 1;
        for (let x = 0; x < MX; x++) {
          const dx = x < MX - N + 1 ? 0 : N - 1;
          const o = this.observed[x - dx + (y - dy) * MX];
          if (o < 0) return null;
          out[x + y * MX] = this.colors[this.patterns[o][dx + dy * N]];
        }
      }
      return out;
    }
  }

  /** 한 번에: 모델을 만들고 씨앗을 바꿔 가며 tries 번까지. → { ok, data, seed, tries, patterns } */
  function overlapping(o) {
    const model = o.model || new OverlappingModel(o.sample, o);
    const tries = Math.max(1, o.tries || 10), seed0 = o.seed | 0;
    for (let k = 0; k < tries; k++) {
      const seed = (seed0 + k * 7919) | 0;
      if (model.run(seed, o.limit == null ? -1 : o.limit, o.fixed)) {
        const data = model.result();
        if (data) return { ok: true, data, seed, tries: k + 1, patterns: model.T, model };
      }
    }
    return { ok: false, data: null, seed: seed0, tries, patterns: model.T, model };
  }

  // ------------------------------------------------------------ 지형 종류
  const KINDS = ['wall', 'floor', 'water', 'grass', 'tallgrass', 'chasm', 'door', 'entrance', 'exit'];
  /** 47타일 자동 타일로 그릴 종류 — 같은 종류끼리(8방향) 이어지는 묶음 */
  const AUTOTILE = ['wall', 'water', 'chasm', 'grass', 'tallgrass'];
  const PASSABLE = new Set(['floor', 'water', 'grass', 'tallgrass', 'door', 'entrance', 'exit']);
  /** 예시 맵 글자 → 종류 */
  const CHARS = { '#': 'wall', '.': 'floor', '~': 'water', '"': 'grass', ';': 'tallgrass', ':': 'chasm', '+': 'door', '<': 'entrance', '>': 'exit' };
  /** 종류 → SPD 지형 번호 (Terrain.java · schema.js PDM.TERRAIN) */
  const SPD = { wall: 4, floor: 1, water: 29, grass: 2, tallgrass: 15, chasm: 0, door: 5, entrance: 7, exit: 8 };
  const FROM_SPD = { 4: 'wall', 12: 'wall', 1: 'floor', 20: 'floor', 14: 'floor', 29: 'water', 2: 'grass', 30: 'grass', 15: 'tallgrass', 0: 'chasm', 5: 'door', 6: 'door', 7: 'entrance', 8: 'exit' };

  // ------------------------------------------------------------ 예시 맵 (여기서 새로 그림)
  const SAMPLES = {
    caves: {
      name: '동굴', kind: 'structure',
      rows: [
        '########################',
        '#####......######...####',
        '###..........##.......##',
        '##....##......#........#',
        '#....####..............#',
        '#.....##.......###.....#',
        '##............#####...##',
        '###....#......####...###',
        '####..###.............##',
        '###....##....##........#',
        '##...........###.......#',
        '#.......##....#....##..#',
        '#......####.......####.#',
        '##......##..........#..#',
        '####............########',
        '########################'
      ]
    },
    rooms: {
      name: '방과 통로', kind: 'structure',
      rows: [
        '########################',
        '#.....####......########',
        '#.....####......########',
        '#...............####...#',
        '#.....####......####...#',
        '#.....####......####...#',
        '###.######......####...#',
        '###.#########.######...#',
        '###.#########.#######.##',
        '###...........#######.##',
        '#######.#####.#######.##',
        '#.......####...........#',
        '#.......####...#########',
        '#.......####...#########',
        '#..............###.....#',
        '#.......#######........#',
        '#.......#######.###....#',
        '#####.#########.###....#',
        '#####...........###....#',
        '########################'
      ]
    },
    decor: {
      name: '풀 · 물 장식', kind: 'decor',
      rows: [
        '........""".......~~~...',
        '.......""";""....~~~~~..',
        '......"";;;;"".....~~~..',
        '.......""";"".......~...',
        '........."""............',
        '...~~.............""....',
        '..~~~~...........";"....',
        '..~~~~~.........";;;"...',
        '...~~~~.........."""....',
        '....~~................""',
        '...........""........";;',
        '..........";;"........""',
        '...........""...~~......',
        '................~~~.....'
      ]
    }
  };
  /** 글자 줄 → { w, h, data: 종류 이름 } */
  function parseRows(rows) {
    const w = rows[0].length;
    rows.forEach((r, i) => { if (r.length !== w) throw new Error(`예시 맵 ${i}번째 줄 길이 ${r.length} ≠ ${w}`); });
    const data = [];
    for (const r of rows) for (const ch of r) { const k = CHARS[ch]; if (!k) throw new Error('예시 맵의 모르는 글자: ' + ch); data.push(k); }
    return { w, h: rows.length, data };
  }
  const sampleOf = id => { const s = SAMPLES[id]; if (!s) throw new Error('없는 예시: ' + id); return s.parsed || (s.parsed = parseRows(s.rows)); };

  /** 모델은 예시 · N · 크기마다 한 번만 만듦 (미리보기에서 씨앗만 바꿀 때 빠르게) */
  const modelCache = new Map();
  function cachedModel(key, sample, o) {
    const k = `${key}|${o.N}|${o.width}x${o.height}|${o.symmetry}|${o.periodicInput ? 1 : 0}`;
    let m = modelCache.get(k);
    if (!m) { m = new OverlappingModel(sample, o); modelCache.set(k, m); if (modelCache.size > 12) modelCache.delete(modelCache.keys().next().value); }
    return m;
  }

  // ------------------------------------------------------------ 보조
  const isPass = (k, opts) => PASSABLE.has(k) || (typeof k === 'string' && k.startsWith('spd:') && !!(opts.passable && opts.passable(+k.slice(4))));

  /** 경계 고리를 벽으로 */
  function borderFixed(W, H) {
    const f = new Array(W * H).fill(-1);
    for (let x = 0; x < W; x++) { f[x] = 'wall'; f[(H - 1) * W + x] = 'wall'; }
    for (let y = 0; y < H; y++) { f[y * W] = 'wall'; f[y * W + W - 1] = 'wall'; }
    return f;
  }

  /** 겹치지 않는 사각형 방들 (원작 층 생성처럼 방을 먼저 놓음) → [{ x, y, w, h }] */
  function placeRooms(W, H, rand, want) {
    const rooms = [];
    const count = want || Math.max(2, Math.min(12, Math.round(W * H / 160)));
    for (let a = 0; a < count * 40 && rooms.length < count; a++) {
      const w = 3 + Math.floor(rand() * Math.min(6, W - 6)), h = 3 + Math.floor(rand() * Math.min(5, H - 6));
      if (w < 3 || h < 3) break;
      const x = 2 + Math.floor(rand() * Math.max(1, W - w - 3)), y = 2 + Math.floor(rand() * Math.max(1, H - h - 3));
      if (x + w > W - 2 || y + h > H - 2) continue;
      if (rooms.some(r => x < r.x + r.w + 2 && r.x < x + w + 2 && y < r.y + r.h + 2 && r.y < y + h + 2)) continue;
      rooms.push({ x, y, w, h });
    }
    return rooms;
  }

  /** WFC 가 끝내 실패할 때 대신 쓰는 동굴 (셀룰러 오토마타 4-5 규칙) */
  function cellularCaves(W, H, rand) {
    let g = new Array(W * H);
    for (let i = 0; i < W * H; i++) g[i] = rand() < 0.45 ? 'wall' : 'floor';
    for (let it = 0; it < 4; it++) {
      const n = g.slice();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let walls = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H || g[yy * W + xx] === 'wall') walls++; }
        n[y * W + x] = walls >= 5 ? 'wall' : 'floor';
      }
      g = n;
    }
    return g;
  }

  /** 4방향 덩어리 번호 → { label: Int32Array(-1 = 막힘), sizes: [] } */
  function regions(cells, W, H, opts) {
    const label = new Int32Array(W * H).fill(-1), sizes = [], q = new Int32Array(W * H);
    for (let s = 0; s < W * H; s++) {
      if (label[s] >= 0 || !isPass(cells[s], opts)) continue;
      const id = sizes.length; let head = 0, tail = 0; q[tail++] = s; label[s] = id;
      while (head < tail) {
        const i = q[head++], x = i % W, y = (i / W) | 0;
        for (let d = 0; d < 4; d++) {
          const xx = x + DX[d], yy = y + DY[d]; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const j = yy * W + xx; if (label[j] < 0 && isPass(cells[j], opts)) { label[j] = id; q[tail++] = j; }
        }
      }
      sizes.push(tail);
    }
    return { label, sizes };
  }

  /** ② 연결 보정 — 가장 큰 덩어리에 나머지를 최단 굴로 잇거나(minRegion 이상) 벽으로 메움 */
  function connect(cells, W, H, opts, info) {
    const minRegion = opts.minRegion == null ? 6 : opts.minRegion;
    let { label, sizes } = regions(cells, W, H, opts);
    if (!sizes.length) {   // 지나갈 곳이 하나도 없으면 가운데에 방 하나
      const w = Math.max(1, Math.min(6, W - 2)), h = Math.max(1, Math.min(5, H - 2)), x0 = ((W - w) / 2) | 0, y0 = ((H - h) / 2) | 0;
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) cells[y * W + x] = 'floor';
      info.carvedRoom = true;
      ({ label, sizes } = regions(cells, W, H, opts));
    }
    const main = sizes.indexOf(Math.max(...sizes));
    const inMain = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (label[i] === main) inMain[i] = 1;
    const order = sizes.map((s, id) => id).filter(id => id !== main).sort((a, b) => sizes[b] - sizes[a] || a - b);
    const prev = new Int32Array(W * H), q = new Int32Array(W * H);
    for (const id of order) {
      const members = []; for (let i = 0; i < W * H; i++) if (label[i] === id) members.push(i);
      if (sizes[id] < minRegion) { members.forEach(i => { cells[i] = 'wall'; }); info.filled = (info.filled || 0) + 1; continue; }
      // 덩어리 전체에서 시작하는 BFS — 맵 둘레(벽 고리)는 뚫지 않음
      prev.fill(-2); let head = 0, tail = 0, hit = -1;
      for (const i of members) { prev[i] = -1; q[tail++] = i; }
      while (head < tail && hit < 0) {
        const i = q[head++], x = i % W, y = (i / W) | 0;
        for (let d = 0; d < 4; d++) {
          const xx = x + DX[d], yy = y + DY[d]; if (xx < 1 || yy < 1 || xx >= W - 1 || yy >= H - 1) continue;
          const j = yy * W + xx; if (prev[j] !== -2) continue;
          prev[j] = i; if (inMain[j]) { hit = j; break; } q[tail++] = j;
        }
      }
      if (hit < 0) { members.forEach(i => { cells[i] = 'wall'; }); info.filled = (info.filled || 0) + 1; continue; }
      for (let i = prev[hit]; i >= 0 && label[i] !== id; i = prev[i]) if (!isPass(cells[i], opts)) cells[i] = 'floor';
      for (let i = hit; i >= 0; i = prev[i]) inMain[i] = 1;
      members.forEach(i => { inMain[i] = 1; });
      info.joined = (info.joined || 0) + 1;
    }
  }

  /** ③ 장식 — 바닥 칸에만, 같은 장식이 이어진 무리 단위로 density 확률로 남김 */
  function decorate(cells, W, H, opts, rand, info) {
    const density = opts.density == null ? 0.6 : Math.max(0, Math.min(1, opts.density));
    if (density <= 0) return;
    const S = sampleOf('decor');
    const N = 3, o = { N, width: W, height: H, symmetry: 8, periodicInput: false };
    const r = overlapping({ model: cachedModel('decor', S, o), seed: (opts.seed | 0) ^ 0x5bd1e995, tries: 4 });
    if (!r.ok) { info.decorFailed = true; return; }
    const d = r.data, seen = new Uint8Array(W * H), q = [];
    for (let s = 0; s < W * H; s++) {
      if (seen[s] || d[s] === 'floor') continue;
      const kind = d[s]; q.length = 0; q.push(s); seen[s] = 1;
      for (let h = 0; h < q.length; h++) {
        const i = q[h], x = i % W, y = (i / W) | 0;
        for (let k = 0; k < 4; k++) { const xx = x + DX[k], yy = y + DY[k]; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const j = yy * W + xx; if (!seen[j] && d[j] === kind) { seen[j] = 1; q.push(j); } }
      }
      if (rand() >= density) continue;
      for (const i of q) if (cells[i] === 'floor') cells[i] = kind;
      info.decor = (info.decor || 0) + 1;
    }
  }

  /** ④ 계단 — 입구 = 무작위 바닥(둘레 8칸이 막히지 않은 곳 우선), 출구 = 입구에서 가장 먼 바닥 */
  function stairs(cells, W, H, opts, rand, info) {
    const floors = [], open = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x; if (cells[i] !== 'floor') continue; floors.push(i);
      let ok = true; for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1; dx++) if (!isPass(cells[i + dy * W + dx], opts)) { ok = false; break; }
      if (ok) open.push(i);
    }
    const pool = open.length ? open : floors;
    if (pool.length < 2) { info.noStairs = true; return; }
    const ent = pool[Math.floor(rand() * pool.length)];
    const dist = new Int32Array(W * H).fill(-1), q = [ent]; dist[ent] = 0;
    for (let h = 0; h < q.length; h++) {
      const i = q[h], x = i % W, y = (i / W) | 0;
      for (let d = 0; d < 4; d++) { const xx = x + DX[d], yy = y + DY[d]; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const j = yy * W + xx; if (dist[j] < 0 && isPass(cells[j], opts)) { dist[j] = dist[i] + 1; q.push(j); } }
    }
    let best = -1, far = -1;
    for (const i of pool) if (i !== ent && dist[i] > far) { far = dist[i]; best = i; }
    if (best < 0) for (const i of floors) if (i !== ent && dist[i] > far) { far = dist[i]; best = i; }
    if (best < 0) { info.noStairs = true; return; }
    cells[ent] = 'entrance'; cells[best] = 'exit';
    info.entrance = ent; info.exit = best; info.stairDistance = far;
  }

  // ------------------------------------------------------------ 한 번에
  /**
   * opts = {
   *   width, height, seed,
   *   structure: 'caves' | 'rooms' | 'mixed' | 'sample',
   *   sample: { w, h, data } — structure 'sample' 일 때 예시 (값 = 종류 이름 또는 'spd:<번호>'; fromSpd 로 만들 수 있음)
   *   N = 3, tries = 8, decor = true, density = 0.6, stairs = true, minRegion = 6,
   *   passable(spd번호) — 'spd:<번호>' 칸이 지나갈 수 있는지 (sample 에서만)
   * }
   * → { width, height, cells: [종류], info: { structure, wfcTries, patterns, fallback, joined, filled, decor, entrance, exit, stairDistance } }
   */
  function generate(opts) {
    const W = opts.width | 0, H = opts.height | 0, N = opts.N || 3;
    if (W < 5 || H < 5) throw new Error('맵이 너무 작습니다 (5×5 이상)');
    const seed = opts.seed | 0, rand = rng(seed ^ 0x9e3779b9), structure = opts.structure || 'mixed';
    const info = { structure, seed };
    let cells = null;
    const fixed = borderFixed(W, H);
    const tries = opts.tries || 8;

    if (structure === 'caves' || structure === 'rooms' || structure === 'mixed') {
      const S = sampleOf(structure === 'rooms' ? 'rooms' : 'caves');
      const o = { N, width: W, height: H, symmetry: 8, periodicInput: false };
      const model = cachedModel(structure === 'rooms' ? 'rooms' : 'caves', S, o);
      let rooms = [];
      if (structure === 'mixed') {
        rooms = placeRooms(W, H, rand, opts.rooms);
        for (const r of rooms) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) fixed[y * W + x] = 'floor';
        info.rooms = rooms.length;
      }
      let r = overlapping({ model, seed, tries, fixed });
      if (!r.ok && structure === 'mixed') {   // 방을 고정한 채로는 풀리지 않음 → 고정 없이 동굴을 만들고 방을 파냄
        r = overlapping({ model, seed, tries, fixed: borderFixed(W, H) });
        if (r.ok) { for (const rm of rooms) for (let y = rm.y; y < rm.y + rm.h; y++) for (let x = rm.x; x < rm.x + rm.w; x++) r.data[y * W + x] = 'floor'; info.roomsCarved = true; }
      }
      info.patterns = r.patterns; info.wfcTries = r.tries;
      if (r.ok) cells = r.data.slice();
    } else if (structure === 'sample') {
      const S = opts.sample;
      if (!S) throw new Error('예시 맵이 없습니다');
      const o = { N, width: W, height: H, symmetry: opts.symmetry == null ? 8 : opts.symmetry, periodicInput: false };
      const model = new OverlappingModel(S, o);
      let r = overlapping({ model, seed, tries, fixed: model.colorIndex.has('wall') ? fixed : null });
      if (!r.ok && model.colorIndex.has('wall')) { r = overlapping({ model, seed, tries }); info.borderAfter = r.ok; }   // 둘레 벽 고정으로 풀리지 않는 작은 예시 → 고정 없이 만든 뒤 둘레만 벽으로
      info.patterns = r.patterns; info.wfcTries = r.tries;
      if (r.ok) cells = r.data.slice();
    } else throw new Error('모르는 구조: ' + structure);

    if (!cells) { cells = cellularCaves(W, H, rand); info.fallback = true; }
    for (let x = 0; x < W; x++) { cells[x] = 'wall'; cells[(H - 1) * W + x] = 'wall'; }
    for (let y = 0; y < H; y++) { cells[y * W] = 'wall'; cells[y * W + W - 1] = 'wall'; }
    // 예시에서 온 계단은 지우고(바닥으로) 새로 놓음
    for (let i = 0; i < cells.length; i++) if (cells[i] === 'entrance' || cells[i] === 'exit') cells[i] = 'floor';

    connect(cells, W, H, opts, info);
    if (opts.decor !== false) decorate(cells, W, H, opts, rand, info);
    if (opts.stairs !== false) stairs(cells, W, H, opts, rand, info);
    return { width: W, height: H, cells, info };
  }

  // ------------------------------------------------------------ 변환
  /** 종류 배열 → SPD 지형 번호 배열 */
  function toSpd(res) {
    const cells = res.cells || res;
    return cells.map(k => typeof k === 'string' && k.startsWith('spd:') ? +k.slice(4) : (SPD[k] != null ? SPD[k] : SPD.wall));
  }
  /** SPD 지형 번호 배열 → 종류 배열 (아는 번호는 종류로, 나머지는 'spd:<번호>', -1(빈 칸) = wall) */
  function fromSpd(arr) {
    return arr.map(v => v == null || v < 0 ? 'wall' : (FROM_SPD[v] || 'spd:' + v));
  }
  /** 47타일 자동 타일용: 칸 (x, y) 의 8방향 이웃이 같은 종류인지 → 비트 (N=1, E=2, S=4, W=8, NE=16, SE=32, SW=64, NW=128; 맵 밖 = 같음)
   *  비트 순서는 자동 타일 쪽 PDM.autotile.maskAt 과 같음 */
  function neighborMask(cells, W, H, x, y) {
    const k = cells[y * W + x];
    const same = (xx, yy) => xx < 0 || yy < 0 || xx >= W || yy >= H || cells[yy * W + xx] === k;
    let m = 0;
    const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];
    dirs.forEach(([dx, dy], b) => { if (same(x + dx, y + dy)) m |= 1 << b; });
    return m;
  }

  return {
    rng, OverlappingModel, overlapping, generate,
    KINDS, AUTOTILE, PASSABLE, CHARS, SPD, SAMPLES, parseRows, sampleOf,
    toSpd, fromSpd, neighborMask, regions,
    STRUCTURES: { mixed: '방 + 동굴 (방을 먼저 놓고 WFC 로 사이를 채움)', caves: '동굴', rooms: '방과 통로', sample: '이 맵을 예시로 (지금 그린 맵의 무늬를 배움)' },
    LICENSE: 'WaveFunctionCollapse — Copyright (C) 2016 Maxim Gumin, The MIT License (MIT)'
  };
});

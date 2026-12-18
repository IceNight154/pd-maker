// 경로 안전 시험 (아키텍처 3a) — node tools/tests/path-safety.js
//  · 게임 내보내기 대상 검사: 프로젝트 · 상위 폴더 · 지키는 폴더를 지우지 않음, 다른 파일이 있는 폴더는 지우지 않고 비켜 둠
//  · 이름 정리('..' · 예약 이름), 한글 · 공백 경로, 심볼릭 링크
//  · 포터블 exe 의 앱 폴더 = 원래 exe 위치
//  · 배포 목록: 메인 프로세스가 부르는 editor/*.js 가 package.json build.files · make-release.bat 에 모두 있음
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..', '..');
const ps = require(path.join(ROOT, 'editor', 'path-safety.js'));

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('✓ ' + name); }
  catch (e) { fail++; console.log('✗ ' + name + '\n    ' + (e && e.message || e)); }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdm 경로 시험 '));   // 한글 · 공백이 든 경로
const mk = (...p) => { const d = path.join(tmp, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (f, t = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return f; };

test('이름 정리: 경로 구분자 · 금지 문자 · ".." · "." · 끝 점/공백 · Windows 예약 이름', () => {
  assert.strictEqual(ps.safeName('..'), 'game');
  assert.strictEqual(ps.safeName('.'), 'game');
  assert.strictEqual(ps.safeName('../x'), '.._x');
  assert.strictEqual(ps.safeName('a/b\\c:d'), 'a_b_c_d');
  assert.strictEqual(ps.safeName('내 게임. '), '내 게임');
  assert.strictEqual(ps.safeName('CON'), '_CON');
  assert.strictEqual(ps.safeName('nul.txt'), '_nul.txt');
  assert.strictEqual(ps.safeName(''), 'game');
  assert.strictEqual(ps.safeName(null, 'p'), 'p');
});

test('내보내기: 프로젝트가 있는 폴더 + 프로젝트 이름 → 프로젝트 폴더 자체이므로 거부 (예전에는 통째로 지워짐)', () => {
  const parent = mk('작업 폴더'), project = mk('작업 폴더', '내 게임'); put(path.join(project, 'project.json'), '{}');
  assert.throws(() => ps.checkExportTarget({ outDir: parent, name: '내 게임', project }), /프로젝트 폴더이거나/);
  assert.ok(fs.existsSync(path.join(project, 'project.json')));
});

test('내보내기: 이름 ".." 은 상위 폴더가 아니라 "game" 폴더로', () => {
  const out = mk('out-dotdot'), project = mk('p-dotdot');
  const t = ps.checkExportTarget({ outDir: out, name: '..', project });
  assert.strictEqual(t.dest, path.join(out, 'game'));
  assert.strictEqual(t.state, 'new');
});

test('내보내기: 프로젝트를 담은 상위 폴더 · 프로젝트 안 · 지키는 폴더(게임 저장소 · 홈) 거부', () => {
  const a = mk('a'), project = mk('a', 'b', 'proj');
  assert.throws(() => ps.checkExportTarget({ outDir: a, name: 'b', project }), /담고 있습니다/);
  assert.throws(() => ps.checkExportTarget({ outDir: project, name: 'export', project }), /프로젝트 폴더 안/);
  const repo = mk('games', 'spd');
  assert.throws(() => ps.checkExportTarget({ outDir: path.dirname(repo), name: 'spd', project, protect: [repo] }), /내보낼 수 없습니다/);
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'pdm-other-'));   // 프로젝트와 무관한 곳에서 홈(지키는 폴더)을 담는 대상
  const home = path.join(elsewhere, 'home', 'me'); fs.mkdirSync(home, { recursive: true });
  assert.throws(() => ps.checkExportTarget({ outDir: elsewhere, name: 'home', project, protect: [home] }), /내보낼 수 없습니다/);
  assert.ok(fs.existsSync(home)); fs.rmSync(elsewhere, { recursive: true, force: true });
  assert.ok(fs.existsSync(repo) && fs.existsSync(project));
});

test('내보내기: 없는 폴더 · 상대 경로 · 파일 · 같은 이름의 파일은 분명한 오류', () => {
  const project = mk('p2');
  assert.throws(() => ps.checkExportTarget({ outDir: path.join(tmp, '없음'), name: 'g', project }), /없습니다/);
  assert.throws(() => ps.checkExportTarget({ outDir: 'relative/dir', name: 'g', project }), /전체 경로/);
  const f = put(path.join(tmp, 'file-out'));
  assert.throws(() => ps.checkExportTarget({ outDir: f, name: 'g', project }), /폴더가 아닙니다/);
  const out = mk('out-file'); put(path.join(out, 'g'));
  assert.throws(() => ps.checkExportTarget({ outDir: out, name: 'g', project }), /같은 이름의 파일/);
});

test('내보내기: 상태 new · empty · ours(표시 있음) · foreign(다른 파일)', () => {
  const out = mk('out-states'), project = mk('p3');
  assert.strictEqual(ps.checkExportTarget({ outDir: out, name: 'n', project }).state, 'new');
  mk('out-states', 'e');
  assert.strictEqual(ps.checkExportTarget({ outDir: out, name: 'e', project }).state, 'empty');
  const o = mk('out-states', 'o'); ps.markExport(o, { kind: 'jar' }); put(path.join(o, 'game.jar'));
  assert.strictEqual(ps.checkExportTarget({ outDir: out, name: 'o', project }).state, 'ours');
  const f = mk('out-states', 'f'); put(path.join(f, '내 사진.png'));
  assert.strictEqual(ps.checkExportTarget({ outDir: out, name: 'f', project }).state, 'foreign');
});

test('내보내기 준비: ours 는 비움 · foreign 은 지우지 않고 ".old-<시각>" 으로 비켜 둠', () => {
  const out = mk('out-prep');
  const o = mk('out-prep', 'o'); ps.markExport(o); put(path.join(o, 'old.jar'));
  const r1 = ps.prepareExportTarget(o, 'ours');
  assert.deepStrictEqual(fs.readdirSync(o), []); assert.strictEqual(r1.moved, null);
  const f = mk('out-prep', 'f'); put(path.join(f, '소중한 파일.txt'), '보존');
  const now = new Date('2026-12-18T15:30:00Z');
  const r2 = ps.prepareExportTarget(f, 'foreign', now);
  assert.deepStrictEqual(fs.readdirSync(f), []);
  assert.ok(r2.moved && r2.moved.startsWith(f + '.old-20261218-153000'), r2.moved);
  assert.strictEqual(fs.readFileSync(path.join(r2.moved, '소중한 파일.txt'), 'utf8'), '보존');
  put(path.join(f, 'again.txt'));
  const r3 = ps.prepareExportTarget(f, 'foreign', now);
  assert.notStrictEqual(r3.moved, r2.moved);   // 같은 시각이어도 덮지 않음
  assert.ok(fs.existsSync(path.join(r3.moved, 'again.txt')) && fs.existsSync(path.join(r2.moved, '소중한 파일.txt')));
  assert.ok(fs.readdirSync(out).length === 4);
});

test('심볼릭 링크: 링크로 프로젝트를 가리켜도 같은 곳으로 봄 · 링크 폴더는 내보내기 대상으로 거부', () => {
  const project = mk('real', 'proj'), out = mk('links');
  let linked = true;
  try { fs.symlinkSync(project, path.join(out, 'proj-link'), 'dir'); } catch (_) { linked = false; }
  if (!linked) { console.log('    (이 환경에서는 심볼릭 링크를 만들 수 없어 건너뜀)'); return; }
  assert.ok(ps.same(path.join(out, 'proj-link'), project));
  assert.throws(() => ps.checkExportTarget({ outDir: out, name: 'proj-link', project }), /프로젝트 폴더이거나|링크/);
  assert.ok(fs.existsSync(project));
});

test('같은 곳 · 안쪽 판정: 끝의 구분자 · 없는 하위 경로 · 비슷한 이름(a 와 ab)', () => {
  const a = mk('cmp', 'a'); mk('cmp', 'ab');
  assert.ok(ps.same(a, a + path.sep));
  assert.ok(ps.isInside(path.join(a, '없는', '폴더'), a));
  assert.ok(!ps.isInside(path.join(tmp, 'cmp', 'ab'), a));
  assert.ok(!ps.isInside(a, path.join(a, 'x')));
});

test('앱 폴더: 개발 = editor 의 위 · exe = 실행 파일 폴더 · 포터블 exe = PORTABLE_EXECUTABLE_DIR (풀린 임시 폴더가 아님)', () => {
  const ed = path.join(tmp, 'pd-maker', 'editor');
  assert.strictEqual(ps.appOwnDir({ packaged: false, editorDir: ed }), path.join(tmp, 'pd-maker'));
  const exe = path.join(tmp, 'Program', 'PDMaker.exe');
  assert.strictEqual(ps.appOwnDir({ packaged: true, execPath: exe, env: {} }), path.dirname(exe));
  const unpacked = path.join(os.tmpdir(), '2abc', 'PDMaker.exe');
  const real = path.join(tmp, '바탕 화면');
  assert.strictEqual(ps.appOwnDir({ packaged: true, execPath: unpacked, env: { PORTABLE_EXECUTABLE_DIR: real } }), real);
  assert.ok(ps.inTemp(path.join(os.tmpdir(), '2abc', 'game')));
});

test('배포 목록: 메인 프로세스가 부르는 editor/*.js 가 package.json build.files · make-release.bat 에 모두 들어 있음', () => {
  const ED = path.join(ROOT, 'editor');
  const files = JSON.parse(fs.readFileSync(path.join(ED, 'package.json'), 'utf8')).build.files;
  const parts = fs.readFileSync(path.join(ROOT, 'make-release.bat'), 'utf8');
  const need = new Set(), todo = ['main.js'];
  while (todo.length) {
    const f = todo.pop(); if (need.has(f)) continue; need.add(f);
    const src = fs.readFileSync(path.join(ED, f), 'utf8');
    for (const m of src.matchAll(/require\('\.\/([^'\/]+?)(?:\.js)?'\)|path\.join\(__dirname,\s*'([^'\/]+\.js)'\)/g)) {
      const n = m[1] ? m[1] + '.js' : m[2];
      if (fs.existsSync(path.join(ED, n))) todo.push(n);
    }
  }
  for (const f of need) {
    assert.ok(files.includes(f), `package.json build.files 에 ${f} 가 없음 → build-exe.bat 로 만든 exe 에서 빠짐`);
    assert.ok(parts.includes('%E%/' + f + ' '), `make-release.bat PARTS 에 ${f} 가 없음 → 배포 zip 에서 빠짐`);
  }
  assert.ok(need.has('path-safety.js') && need.has('updater.js') && need.has('repo-analyzer.js'), '따라간 목록: ' + [...need].join(' '));
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);

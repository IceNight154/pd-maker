// ================================================================
//  path-safety — 지우기 · 덮어쓰기 · 옮기기 전에 대상 경로를 검사합니다 (아키텍처 3a)
//    · safeName(s)                    파일 · 폴더 이름 하나로 쓸 수 있게 ('..' · 예약 이름 · 끝 점/공백 처리)
//    · real(p) · same(a, b) · isInside(child, parent)   실제 경로(심볼릭 링크 풀기) 기준 비교
//    · checkExportTarget(o)           게임 내보내기 대상 폴더 검사 → { dest, state }
//    · prepareExportTarget(dest, state)  검사 결과대로 비우거나 옆으로 비켜 둠 (사용자 폴더는 지우지 않음)
//    · appOwnDir(o)                   앱 폴더(개발: 저장소 루트 · exe: 실행 파일 옆 · 포터블: 원래 exe 위치)
//  Electron 없이 node 로도 동작 (시험: tools/tests/path-safety.js)
//  나중에 app/main/paths.js · fs-gateway.js 로 합칩니다 (docs/architecture/ARCHITECTURE-REVIEW.md §7)
// ================================================================
const fs = require('fs');
const path = require('path');
const os = require('os');

const EXPORT_MARK = '.pdmaker-export.json';   // 이 앱이 만든 내보내기 폴더 표시 — 있으면 다음 내보내기 때 비워도 됨
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;   // Windows 예약 이름

/** 사용자가 적은 이름 → 폴더 · 파일 이름 하나. 경로 구분자 · 금지 문자 · 제어 문자를 '_' 로, 끝 점 · 공백 제거, '.' · '..' 금지 */
function safeName(s, fallback = 'game') {
  let n = String(s == null ? '' : s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '');
  if (!n || /^\.+$/.test(n)) n = fallback;
  if (RESERVED.test(n)) n = '_' + n;
  return n;
}

/** 실제 경로: 있는 가장 가까운 상위 폴더까지 심볼릭 링크 · 정션을 풀고, 없는 나머지 부분은 그대로 붙임 */
function real(p) {
  let cur = path.resolve(String(p));
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest.reverse()); }
    catch (_) {
      const up = path.dirname(cur);
      if (up === cur) return path.resolve(String(p));
      rest.push(path.basename(cur)); cur = up;
    }
  }
}
const IS_WIN = process.platform === 'win32';
const key = p => { const r = real(p).replace(/[\\/]+$/, '') || path.sep; return IS_WIN ? r.toLowerCase() : r; };
/** 같은 곳인지 (Windows 는 대소문자 무시) */
function same(a, b) { return key(a) === key(b); }
/** child 가 parent 안에 있는지 (같으면 true) */
function isInside(child, parent) {
  const c = key(child), p = key(parent);
  if (c === p) return true;
  const rel = path.relative(p, c);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
const isRoot = p => { const r = path.resolve(p); return path.dirname(r) === r; };

/**
 * 게임 내보내기 대상 검사. 지우거나 덮어쓰기 전에 부름.
 *  o = { outDir, name, project, protect: [지키는 폴더…] }
 *  → { dest, name, state: 'new' | 'empty' | 'ours' | 'foreign' }
 *  금지(오류): outDir 가 없음 · 상대 경로, 대상이 드라이브 루트, 대상이 프로젝트 · 지키는 폴더와 같거나 그 위, 대상이 프로젝트 안, 대상이 파일
 */
function checkExportTarget(o) {
  const outDir = String(o.outDir || '').trim();
  if (!outDir) throw new Error('내보낼 폴더를 고르세요');
  if (!path.isAbsolute(outDir)) throw new Error('내보낼 폴더는 전체 경로로 적어 주세요: ' + outDir);
  let st; try { st = fs.statSync(outDir); } catch (_) { throw new Error('내보낼 폴더가 없습니다: ' + outDir); }
  if (!st.isDirectory()) throw new Error('내보낼 곳이 폴더가 아닙니다: ' + outDir);
  const name = safeName(o.name);
  const dest = path.join(path.resolve(outDir), name);
  if (isRoot(dest)) throw new Error('드라이브 맨 위 폴더에는 내보낼 수 없습니다: ' + dest);
  if (o.project) {
    if (isInside(o.project, dest)) throw new Error(`내보낼 폴더가 프로젝트 폴더이거나 프로젝트를 담고 있습니다 — 다른 곳이나 다른 이름을 고르세요:\n${dest}`);
    if (isInside(dest, o.project)) throw new Error(`프로젝트 폴더 안에는 내보낼 수 없습니다 — 프로젝트 밖의 폴더를 고르세요:\n${dest}`);
  }
  for (const p of (o.protect || []).filter(Boolean)) {
    if (isInside(p, dest)) throw new Error(`이 폴더에는 내보낼 수 없습니다 (${p} 를 담고 있음):\n${dest}`);
  }
  let state = 'new';
  if (fs.existsSync(dest)) {
    const ls = fs.lstatSync(dest);
    if (ls.isSymbolicLink()) throw new Error('내보낼 폴더가 바로 가기(링크)입니다 — 다른 이름을 고르세요: ' + dest);
    if (!ls.isDirectory()) throw new Error('같은 이름의 파일이 있습니다: ' + dest);
    const items = fs.readdirSync(dest);
    state = !items.length ? 'empty' : items.includes(EXPORT_MARK) ? 'ours' : 'foreign';
  }
  return { dest, name, state };
}

/**
 * 검사 결과대로 대상 폴더를 준비하고 빈 폴더를 돌려줌.
 *  ours    : 전에 이 앱이 내보낸 폴더 → 비움
 *  foreign : 다른 파일이 있는 폴더 → 지우지 않고 '<이름>.old-<시각>' 으로 옆에 비켜 둠 (moved 에 그 경로)
 */
function prepareExportTarget(dest, state, now = new Date()) {
  let moved = null;
  if (state === 'ours') fs.rmSync(dest, { recursive: true, force: true });
  else if (state === 'foreign') {
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
    moved = `${dest}.old-${stamp}`;
    for (let i = 2; fs.existsSync(moved); i++) moved = `${dest}.old-${stamp}-${i}`;
    fs.renameSync(dest, moved);
  }
  fs.mkdirSync(dest, { recursive: true });
  return { dest, moved };
}
/** 내보내기가 끝난 폴더에 표시를 남김 (다음 내보내기 때 이 폴더는 비워도 된다는 뜻) */
function markExport(dest, info) {
  fs.writeFileSync(path.join(dest, EXPORT_MARK), JSON.stringify(Object.assign({ app: 'pdmaker', exportedAt: new Date().toISOString() }, info || {}), null, 2));
}

/**
 * 앱 폴더 — 게임 저장소(game/) 등을 찾는 기준.
 *  개발: 저장소 루트(editor/ 의 위). exe: 실행 파일이 있는 폴더.
 *  electron-builder 포터블 exe 는 실행마다 임시 폴더에 풀려서 execPath 가 임시 폴더를 가리킴 → 원래 exe 위치(PORTABLE_EXECUTABLE_DIR)를 씀
 *  o = { packaged, execPath, env, editorDir }
 */
function appOwnDir(o) {
  if (!o.packaged) return path.resolve(o.editorDir, '..');
  const env = o.env || {};
  if (env.PORTABLE_EXECUTABLE_DIR) return path.resolve(env.PORTABLE_EXECUTABLE_DIR);
  return path.dirname(path.resolve(o.execPath));
}
/** 임시 폴더 안인지 (포터블 exe 의 풀린 폴더 · %TEMP% 등 — 사용자 파일을 옮겨 넣으면 안 되는 곳) */
function inTemp(p, env = process.env) {
  const t = [os.tmpdir(), env.TEMP, env.TMP].filter(Boolean);
  return t.some(d => isInside(p, d));
}

module.exports = { safeName, real, same, isInside, checkExportTarget, prepareExportTarget, markExport, appOwnDir, inTemp, EXPORT_MARK };

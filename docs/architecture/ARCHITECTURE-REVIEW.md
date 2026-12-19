# PDMaker · Labyrinth Maker 아키텍처 조사와 목표 설계 (1·2차)

- 기준 커밋: `IceNight154/pd-maker` main `285e5e8`, `IceNight154/labyrinth-maker` main `2439b87` (2026-12-18 확인)
- 이번 단계에서 한 일: 두 저장소 코드 읽기, 회귀 시험 1회 실행(`node tools/tests/run.js`), PR 상태 조회, 외부 라이선스 원문 확인
- **개정 (2026-12-18, 사용자 결정 "Labyrinth Maker 완전 독립 게임 엔진")**: Labyrinth Maker 는 PDMaker 의 프로젝트 형식 · 런타임 · 설정 폴더를 공유하지 않는 독립 제품입니다. Labyrinth 의 엔진 · 형식 · 런타임 · Importer 설계는 `docs/architecture/LABYRINTH-ENGINE.md`(labyrinth-maker 저장소)가 우선하며, 이 문서에서 바뀐 절에는 **[개정]** 을 붙였습니다.
- 이번 단계에서 하지 않은 일: 코드 변경, 파일 이동 · 삭제, Windows 실행, exe 빌드, 게임 실행. **아래에 "확인함"이라고 쓰지 않은 동작은 코드를 읽고 추론한 것입니다.**

---

## 0. 요약

1. **두 저장소는 지금 사실상 같은 코드입니다.** Labyrinth Maker main 은 pd-maker main(`285e5e8`) 위에 커밋 1개(README · 계획 문서 · 업데이트 주소 2줄)만 더한 상태입니다. 그래서 앱 이름 · 설정 폴더 · 내부 접두어(`pdmaker`) · 게임 저장소 위치가 둘이 완전히 같고, 두 앱을 한 PC 에 두면 설정 · 캐시 · 최근 프로젝트 목록 · 테스트 플레이 스크립트를 같이 씁니다.
2. **경로 결정이 한곳에 모여 있지 않습니다.** `editor/main.js` 안에서 `__dirname, '..'` 를 기준으로 한 조합이 10곳, `repo-analyzer.js` · `runtime-installer.js` 에 같은 기본값이 7곳 더 있고, 렌더러는 `pdm.join(` 을 21개 파일에서 91번 부릅니다. 개발 모드 · 포터블 exe · 압축 배포판이 서로 다른 기준점을 씁니다.
3. **사용자 파일이 지워질 수 있는 경로가 2곳 있습니다(P0).** 게임 내보내기가 확인 없이 대상 폴더를 통째로 지우고, 포터블 exe 에서 "게임 저장소를 PDMaker 폴더 안으로 옮기기"는 실행 때마다 지워지는 임시 압축 해제 폴더를 가리킵니다.
4. **렌더러가 임의 경로를 지울 수 있습니다.** `fs:remove` · `fs:writeText` 등 IPC 가 경로 검증 없이 열려 있고 `sandbox: false` 입니다.
5. **PR 은 모두 열려 있습니다.** 노드 합성기 13차 · 47타일 · WFC(pd-maker #11~13)와 Labyrinth #1~2 는 어느 저장소의 main 에도 들어가 있지 않습니다. 이 기능들을 어느 저장소의 "원본"으로 둘지가 첫 결정입니다(§6.2).
6. 회귀 시험 기준선: **55 통과 · 5 실패**. 실패 5개는 모두 `game/shattered-pixel-dungeon-master` 의 SPD 소스가 저장소에 없어서 생깁니다(예: `PixelScene.java` ENOENT). 컨테이너에서 실행해 확인함.

---

## 1. PR · 브랜치 상태 (GitHub API 로 확인함)

| 저장소 | PR | 상태 | 브랜치 | 기준 | 바꾸는 파일 |
|---|---|---|---|---|---|
| pd-maker | #11 노드 합성기 13차 | **열림 · 미병합** (mergeable) | `claude/project-thread-06lv6j` | `285e5e8` | `composecore.js`(새 811줄) · `editors/compose.js` · `store.js` · 시험 2개 |
| pd-maker | #12 47타일 자동 타일 | **열림 · 미병합** | `claude/project-thread-txskvx` | `285e5e8` | `autotile.js`(새) · `map.js` · `layertiles.js` · `gameart.js` · `MakerAutoTile.java`(새) · `MakerUserTiles.java` |
| pd-maker | #13 WFC 맵 생성 | **열림 · 미병합** | `claude/project-thread-y9axsa` | `285e5e8` | `wfc.js`(새 652줄) · `map.js` · MIT 고지 |
| labyrinth-maker | #1 exe 빌드 누락 파일 | **열림 · 미병합** | `claude/project-thread-gtq41v` | `2439b87` | `editor/package.json` · `make-release.bat` · 시험 |
| labyrinth-maker | #2 조합 타일 확장 끄기 | **열림 · 미병합** | `claude/project-thread-gacpii` | `2439b87` | `schema.js` · `map.js` · `layertiles.js` · `validate.js` · `MakerTileLayers.java` 등 |
| pd-maker | #1~#10 | 병합됨 (2026-10-09 ~ 10-23) | | | main 에 반영 |

- pd-maker #12 · #13 과 Labyrinth #2 는 모두 `editors/map.js` 를 고칩니다. 구조 이동(파일 나누기 · 옮기기)을 이 PR 들보다 먼저 하면 세 PR 모두 다시 맞춰야 합니다 → **구조 이동은 이 PR 들이 정리된 뒤에** 하는 것을 전제로 계획했습니다(§11).
- pd-maker #1(빌드 목록)은 pd-maker 쪽에는 같은 수정이 없습니다. pd-maker 의 exe 도 같은 문제를 가지고 있습니다(§3 P1-1).

---

## 2. 현재 구조

### 2.1 기술 스택

| 부분 | 기술 | 크기 |
|---|---|---|
| 에디터 | Electron 31 · 빌드 도구 없는 순수 JS(`<script>` 89개를 `index.html` 이 차례로 읽음) · 전역 `window.PDM` | 렌더러 약 2.9MB. 큰 파일: `editors/map.js` 208KB · `spd-level-previews.js` 162KB · `app.js` 111KB |
| 메인 프로세스 | `editor/main.js`(49KB, IPC 41개) + `runtime-installer.js` · `runtime-adapt.js` · `repo-analyzer.js` · `repo-features.js` · `updater.js` · `zip.js` · `playtest-init.js` | 약 290KB |
| 게임 런타임 | Java 78개 파일 · 21,008줄, 패키지 `com.shatteredpixel.shatteredpixeldungeon.pdmaker` | SPD 저장소 안에 복사 · 원본 41개 파일에 연결 줄 삽입 |
| 게임 빌드 | 사용자 PC 의 SPD 저장소 `gradlew` (Java 17+, 없으면 Temurin 21 내려받음) | |
| 배포 | `build-exe.bat`(electron-builder 포터블 exe) · `make-release.bat`(zip, `game/` 포함) · 앱 내 업데이트(`updater.js`, git pull 또는 GitHub zip 덮어쓰기) | |
| 시험 | `tools/tests/run.js`(60개) · `repo-*.js` · `ui-*.js`(Playwright, 16개) · `tools/playtest/*.sh`(Linux · xvfb · 실제 게임) | |

### 2.2 디렉터리 (두 저장소 공통)

```
pd-maker/  (= labyrinth-maker/)
├─ editor/                 Electron 앱 (코드 + package.json + node_modules + dist/)
│  ├─ main.js preload.js … 메인 프로세스
│  ├─ renderer/            화면 (js/ 52개 · js/editors/ 37개 · css · index.html)
│  └─ builtin-plugins/
├─ runtime/src/…/pdmaker/  게임 쪽 Java (SPD 패키지 이름 안)
├─ game/                   게임 저장소(SPD) 자리 — git 에는 tiles_town.png 1개만
├─ tools/                  샘플 · 데이터 추출 · 시험 · 자동 플레이
├─ references/             참고 Java (mod2-buffs)
├─ docs/                   문서 13개 + images
├─ DESIGN.md (193KB)  README.md
└─ start-editor.bat  build-exe.bat  make-release.bat
```

### 2.3 경로 · 데이터 위치 (지금)

| 무엇 | 개발 모드 | 포터블 exe | 근거 |
|---|---|---|---|
| 앱 코드 | `editor/` | `%TEMP%\…\resources\app.asar` (실행마다 풀림) | `main.js:45,52` |
| 런타임 Java 원본 | `runtime/src` | `resources/runtime/src` | `main.js:601` |
| 설계서 | `DESIGN.md` | `resources/DESIGN.md` | `package.json` extraResources |
| 샘플 프로젝트 | `sample-project/`(git 에 없음, `tools/sample` 로 생성) | `resources/sample-project` — **빌드 목록에 없음** | `main.js:158` |
| 게임 저장소 | `game/shattered-pixel-dungeon-master` | exe 옆 `game/` 또는 `resources/game/` | `main.js:124-134` |
| 설정 | `%APPDATA%\PDMaker\pdmaker-settings.json` | 같음 | `main.js:17` |
| JDK · WiX | `%APPDATA%\PDMaker\jdk` · `wix3` | 같음 | `main.js:212,475` |
| 저장소 분석 캐시 | `%APPDATA%\PDMaker\repo-analysis` | 같음 | `main.js:629` |
| 테스트 플레이 gradle 스크립트 | `%APPDATA%\PDMaker\pdmaker-playtest.gradle` (고정 이름 1개) | 같음 | `main.js:246` |
| APK init 스크립트 | `%TEMP%\pdmaker-apk-init.gradle` (고정 이름) | 같음 | `main.js:566` |
| 최근 프로젝트 · 화면 배치 | 렌더러 localStorage (`pdmaker_recent_v1`) | 같음 | `app.js:7` |
| 프로젝트 백업 | `<프로젝트>/.pdmaker-backup/<시각>/` (20개 보관) | 같음 | `store.js:35` |
| 게임 저장소 백업 | `<저장소>/…/*.pdmaker-backup` · `*.pdmaker-feature-backup` | 같음 | `runtime-installer.js` |
| 업데이트 기록 | `<앱 폴더>/.pdmaker-update.json` | (포터블은 업데이트 불가) | `updater.js:22` |
| 내보낸 게임 | 사용자가 고른 `outDir/<이름>/` | 같음 | `main.js:419` |

---

## 3. 문제 목록 (근거 위치 포함)

등급: **P0** = 사용자 데이터 손실 가능 · **P1** = 기능이 깨지거나 환경마다 다르게 동작 · **P2** = 구조 · 유지보수 문제.

### P0 — 데이터 손실

| # | 문제 | 근거 | 영향 |
|---|---|---|---|
| P0-1 | **게임 내보내기가 대상 폴더를 확인 없이 통째로 지움.** `dest = path.join(outDir, safeName(name))` 후 빌드가 끝나면 `fs.rmSync(dest, {recursive, force})`. `safeName` 은 `\ / : * ? " < > \|` 만 바꾸므로 이름이 `..` 이면 `outDir` 의 **부모 폴더**가 지워집니다. 기본 이름은 프로젝트 이름이므로, 프로젝트가 있는 폴더를 내보낼 곳으로 고르면 **프로젝트 폴더 자체**가 지워집니다. | `main.js:400` · `main.js:419` · `main.js:427` · `app.js:892` | 프로젝트 · 다른 파일 전체 삭제. (코드 읽기로 확인, 실행해 보지는 않음) |
| P0-2 | **포터블 exe 에서 게임 저장소 "옮기기"가 임시 폴더로 감.** `repo:bundle` 의 대상이 `__dirname/../game` 인데, electron-builder `portable` 은 실행할 때마다 앱을 임시 폴더에 풀고 끝나면 지웁니다. `fs.renameSync` 로 **옮기므로** 원래 저장소가 사라진 뒤 임시 폴더와 함께 지워질 수 있습니다. 같은 이유로 `process.execPath` 옆 `game/` 도 실제 exe 옆이 아닙니다(실제 위치는 `PORTABLE_EXECUTABLE_DIR` 환경 변수). | `main.js:134` · `main.js:138-151` · `main.js:128` · `package.json` `"win": {"target":"portable"}` | 게임 저장소(사용자가 고친 파생작 포함) 손실. Windows 에서 실행해 보지는 않음 |

### P1 — 경로 · 실행 환경

| # | 문제 | 근거 |
|---|---|---|
| P1-1 | exe 빌드 목록 누락: `build.files` 에 `updater.js` · `runtime-adapt.js` · `repo-analyzer.js` · `repo-features.js` 가 없음 → `main.js:167` 에서 `require('./updater')` 가 시작할 때 실패할 가능성이 높음. `make-release.bat` 목록도 같음. Labyrinth #1 이 고치는 중이고 **pd-maker 에는 수정이 없음**. 파일 목록이 두 곳(package.json · bat)에 손으로 적혀 있는 것이 근본 원인 | `editor/package.json` build.files · `make-release.bat:27` |
| P1-2 | 포터블 exe 에 샘플 프로젝트가 들어가지 않음 (`resources/sample-project` 를 찾지만 extraResources 에 없음, `sample-project/` 는 git 에도 없음) | `main.js:158` · `package.json` |
| P1-3 | 같은 경로 기본값이 여러 파일에 흩어짐: `path.join(__dirname,'..','runtime','src')` 가 `repo-analyzer.js:219,739,758` · `runtime-installer.js:459,466,546,601` 에 각각 있고, `main.js` 는 `runtimeSrc()` 를 따로 가짐. 하나라도 빠뜨리면 exe 에서 다른 폴더를 봄 | 위 줄 |
| P1-4 | 프로젝트 파일에 PC 마다 다른 값이 저장됨: `project.json` 의 `gameRepo`(프로젝트 기준 상대 경로)를 열 때마다 에디터가 **자동으로 고쳐서 저장 대상에 넣음**("게임 저장소 경로 자동 수정"). 프로젝트를 다른 PC · 다른 깊이로 옮기면 공유 파일이 바뀌고, 틀린 경로는 조용히 다른 저장소로 바뀜 | `store.js:235` · `app.js:585-625` · `editors/project.js:35-69` |
| P1-5 | 두 앱이 같은 사용자 데이터 폴더를 씀: 둘 다 `productName: "PDMaker"` · `appId: com.witchlingpixel.pdmaker` → `%APPDATA%\PDMaker` 공유. 설정 · 분석 캐시 · 최근 프로젝트(localStorage) · `pdmaker-playtest.gradle` 를 같이 씀. 두 앱을 동시에 테스트 플레이하면 같은 gradle 스크립트 파일을 덮어씀 | 두 저장소 `editor/package.json` · `main.js:17,246` |
| P1-6 | Labyrinth Maker 업데이트가 동작하지 않을 가능성이 높음: 저장소가 비공개인데 `updater.js` 는 인증 없이 `api.github.com` · `codeload.github.com` 을 부름 → 404("GitHub 저장소를 찾지 못했습니다") | labyrinth `updater.js:18-21` |
| P1-7 | 게임 저장소가 "읽기 전용 원본"이면서 동시에 "빌드 작업 폴더": 설치기가 SPD 원본 파일에 연결 줄을 넣고, 프로젝트별 가져온 기능 · 생성 코드 · `build.gradle` 게임 이름을 저장소에 직접 씀. 여러 프로젝트가 저장소 1개를 번갈아 덮어씀(서명으로 다시 설치). 문서(`FOLDERS.md`)의 "읽기 전용으로 다룸"과 실제가 다름 | `main.js:288-298` · `runtime-installer.js` |
| P1-8 | 업데이트(zip 방식)는 덮어쓰기만 하고 지워진 파일을 지우지 않음 → 오래된 파일이 계속 남음. 사용자가 앱 폴더 안에 둔 파일과 앱 파일이 구분되지 않음 | `updater.js:126-156` |
| P1-9 | 개발 모드에서 게임 저장소 · 샘플 · 배포 zip 이 모두 저장소 폴더 안에 생김(`game/`, `sample-project/`, `../pd-maker-release.zip`) → 앱 폴더 = 사용자 작업 폴더 | `FOLDERS.md` · `make-release.bat` |
| P1-10 | 실행 · 배포 스크립트가 Windows `.bat` 뿐. JDK 자동 설치 · 설치 파일(WiX)도 Windows 전용 분기가 `main.js` 본문에 섞여 있음 | `main.js:186-218,475` |
| P1-11 | 시험이 저장소 밖 상태에 의존: `run.js` 5개 실패는 `game/` 에 SPD 소스가 없어서. 자동 플레이는 `JARS=/tmp/jars` 기본값 | `tools/tests/run.js` · `tools/playtest/README.md` |

### P1 — 경로 보안

| # | 문제 | 근거 |
|---|---|---|
| S-1 | `fs:readText` · `fs:writeText` · `fs:remove` · `fs:copy` · `fs:writeDataURL` · `fs:walk` IPC 가 **아무 절대 경로나** 받음. 프로젝트 · 저장소 · 앱 폴더 밖도 지울 수 있음 | `main.js:70-102` |
| S-2 | `sandbox: false` + 위 IPC → 렌더러에 HTML 주입이 한 번이라도 생기면(프로젝트 · 외부 저장소의 글자를 그대로 넣는 곳) 파일 시스템 전체 접근 | `main.js:48` |
| S-3 | `features:set` 의 지우기는 `f.dir`(프로젝트 안 `features/<id>`)을 그대로 `rmSync`. `listPacks` 가 심볼릭 링크를 따라가면 프로젝트 밖이 지워질 수 있음(링크 정책 없음) | `main.js:660` |
| S-4 | 심볼릭 링크 · 바로가기 정책이 없음: `fs:walk` 는 링크를 따라 들어가고(순환 시 무한 재귀), 삭제 전 `realpath` 확인이 없음 | `main.js:84-89` |

`updater.js` 의 zip 풀기는 대상 경로가 루트 밖인지 검사하고(`:146`), 프로젝트 가져오기 · 복사는 "빈 폴더" · "안쪽 폴더 금지"를 검사합니다. 이 두 곳의 방식이 중앙 경로 모듈의 기준이 됩니다.

### P2 — 구조 · 중복 · 결합

| # | 문제 | 근거 |
|---|---|---|
| D-1 | `tools/` 아래 같은 이름의 오래된 스크립트 5개가 하위 폴더 판과 **내용이 다른 채** 남아 있음. 루트 판은 `"gameRepo": "../../git-hub/shattered-pixel-dungeon-mod-2"` 처럼 **특정 PC 폴더 배치**를 전제 | `tools/make_sample.py` vs `tools/sample/make_sample.py` (· `make_heart.js` · `make_sounds.js` · `extract_spd_items.py` · `gen_terms_java.js`), `tools/itemsheet.py` |
| D-2 | `game/shattered-pixel-dungeon-master/…/tiles_town.png` 1개가 git 에 들어 있음(SPD 그림, GPL). `game/` 을 git 이 반쯤 추적하는 상태 | `git ls-files game` |
| D-3 | 저장소 전체 복사로 분리 → 두 저장소에 같은 파일 297개. 고친 내용이 한쪽에만 들어감(예: P1-1 수정은 Labyrinth 에만, 합성기 · 47타일 · WFC 는 pd-maker PR 에만) | 두 저장소 diff |
| D-4 | 규칙이 JS(에디터 미리보기)와 Java(런타임) 두 벌: `titlemodel.js`↔`MakerTitleModel` · `aimodel.js`↔`MakerAIModel` · `atkmotion.js`↔`MakerAtkMotion` · `heart-core.js`↔`HeartSystem` · `cond.js`↔`Cond` · `camera.js`↔`MakerCamera`. 시험이 같은 결과를 맞춰 보고 있어 지금은 안전하지만, 새 엔진이 생기면 세 벌이 됨 | `run.js` 비교 시험들 |
| D-5 | SPD 데이터 표가 렌더러 공용 폴더에 섞여 있음(`spd-*.js` 5개 약 430KB, `gamescan` · `javasrc` · `codegen` 등) → 엔진 공통 편집기와 SPD 전용 기능의 경계가 없음. 상세 분류는 `docs/SPD-DECOUPLING-PLAN.md` §3 | |
| D-6 | 전역 `window.PDM` 하나에 모든 모듈이 붙고, 로드 순서는 `index.html` 의 `<script>` 순서가 정함. 모듈의 입력 · 출력 · 의존이 코드에 드러나지 않음 | `index.html` 89개 script |
| D-7 | `main.js` 하나가 테마 · 파일 IPC · 대화상자 · 업데이트 · JDK 찾기/내려받기 · 테스트 플레이 · 내보내기 · WiX · Android SDK · 런타임 설치 · 저장소 분석 · 기능 가져오기를 모두 가짐 | `main.js` |
| D-8 | 게임 그림 경로 규칙 `assets/game/<게임 경로>`(SPD 그림 덮어쓰기)가 엔진 공통 자산 폴더 안에 있음 → 게임 리소스와 편집기 리소스, 사용자 그림과 원작 대체 그림이 한 폴더 체계에 섞임 | `FOLDERS.md` §3 |
| D-9 | 프로젝트 형식 전체의 판 번호가 없음. 파일별 `version` 과 열 때마다 하는 암묵적 변환(`store.js:87-169`)만 있음 → 어떤 판의 앱이 만든 프로젝트인지 알 수 없음 | `store.js` |
| D-10 | 문서가 실제와 어긋남: `FOLDERS.md` "런타임 53개 파일"(실제 78개), `INTEGRATION.md` "36개 파일 · 84줄"(실제 41개 · 91줄), 설계서 193KB 단일 파일 | |

요청서의 10개 탐색 항목과의 대응: 1(중복 저장) → D-1 · D-3 · 2(공유 디렉터리) → P1-5 · P1-7 · P1-9 · 3(루트 이동) → P1-3 · P1-4 · 4(특정 PC 경로) → D-1 (코드에 `C:\Users\…` 절대 경로는 **없음** — 시험의 의도된 잘못된 예 1개뿐) · 5(개발/exe 차이) → P0-2 · P1-1 · P1-2 · 6(PDMaker 경로를 Labyrinth 가 그대로 씀) → P1-5 · P1-6 · 7(게임 소스와 에디터 리소스 혼재) → D-2 · D-5 · D-8 · 8(설치 · 업데이트 시 손상) → P0-2 · P1-8 · 9(쓰지 않는 파일) → D-1 · D-2 · 10(결합) → D-4 · D-6 · D-7.

---

## 4. 목표 구조 설계 원칙

1. **앱(읽기 전용) · 사용자 데이터 · 작업 공간 · 프로젝트**의 네 기준점을 나눈다. 모든 경로는 이 넷 중 하나를 기준으로만 만든다.
2. 지금 스택(빌드 도구 없는 Electron + Java/Gradle)을 유지한다. 번들러 도입 · TypeScript 전환은 이번 범위에서 하지 않는다(실제 이득 대비 위험이 큼). 대신 **메인 프로세스는 CommonJS 모듈로 나누고, 렌더러는 기능 폴더 + 모듈별 공개 객체**로 경계를 만든다.
3. 파일 이동은 **기능 단위 PR** 로, 각 PR 끝에 `run.js` · `ui-*.js` 가 기준선(55 통과)보다 나빠지지 않아야 한다.
4. 열려 있는 PR 이 고치는 파일(`map.js` · `compose.js` · `layertiles.js` · `schema.js`)은 그 PR 들이 정리될 때까지 옮기지 않는다.
5. 공통 모듈은 **실제로 두 앱이 쓰는 것만** 만든다. 새 저장소 · npm 패키지는 만들지 않는다(§6.2).

---

## 5. 목표 디렉터리 구조

### 5.1 Labyrinth Maker (독립 게임 제작 도구)

```
labyrinth-maker/
├─ app/                              Electron 앱 (지금 editor/)
│  ├─ main/                          메인 프로세스 — UI 없음
│  │  ├─ index.js                    창 · 메뉴 · IPC 등록만 (지금 main.js 의 뼈대)
│  │  ├─ paths.js                    ★ 중앙 경로 모듈 (§7)
│  │  ├─ fs-gateway.js               ★ 경로 검증을 거친 파일 IPC (§7.4)
│  │  ├─ settings.js                 사용자 설정 (userData/settings.json)
│  │  ├─ project/                    프로젝트 열기 · 만들기 · 복제 · 이동 · 검증 · 백업 · 마이그레이션
│  │  ├─ resources/                  리소스 색인 · 참조 검사 · 정리 후보
│  │  ├─ play/  export/              자체 런타임 실행 · 배포물 조립 (미리 빌드한 런타임 + 프로젝트 팩)
│  │  ├─ importers/                  (선택) 외부 게임 리소스를 Labyrinth 형식으로 복사 변환 — pixel-dungeon/ 등
│  │  ├─ platform/                   OS 차이: java.js(JDK 찾기 · 내려받기) · installer-win.js(WiX) · android.js
│  │  ├─ update/updater.js
│  │  └─ util/zip.js
│  ├─ preload.js
│  ├─ renderer/
│  │  ├─ index.html
│  │  ├─ shell/                      app.js · ui.js · layout · keys · theme · icons · commands · tips
│  │  ├─ core/                       store · schema(엔진 공통 부분) · validate · util · cond · provenance
│  │  ├─ features/                   기능 단위 (편집기 화면 + 그 기능의 순수 로직)
│  │  │  ├─ map-editor/              map.js 를 나눔: 화면 · 도구 · 레이어 · 미리보기
│  │  │  ├─ autotiling/              autotile.js (47타일, PR #12)
│  │  │  ├─ procedural/              wfc.js (PR #13) · 방 배치 생성
│  │  │  ├─ node-composer/           composecore.js (순수) + compose.js (화면) (PR #11)
│  │  │  ├─ sprite-editor/  animation/  world/  event/  dialogue/  story/  …
│  │  │  ├─ resource-browser/
│  │  │  └─ project-manager/
│  │  ├─ importers/                  Importer 화면 (선택 — 없어도 모든 기능 동작)
│  │  └─ css/
│  ├─ builtin-plugins/
│  ├─ defaults/                      앱 리소스: 기본 테마 · 아이콘 · 새 프로젝트 템플릿 · 기본 그림 묶음
│  └─ package.json                   (build.files 는 app/** 전체 + 제외 목록 — 손으로 파일 나열하지 않음)
├─ engine/                           Labyrinth 자체 런타임 — 에디터와 독립, Pixel Dungeon 소스 의존 0 [개정]
│  ├─ core/ rules/ tilemap/ render/ input/ physics/ audio/ assets/ save/ platform/   (LABYRINTH-ENGINE.md §1 · §4)
│  └─ (언어 · 바탕 라이브러리는 LABYRINTH-ENGINE.md §2 검토 후 결정: libGDX 또는 자체 JS/WebGL)
├─ schemas/                          프로젝트 형식 정의 — 에디터 검증과 런타임 로더가 같이 씀
├─ templates/                        새 프로젝트 템플릿 (빈 · 샘플)
├─ tools/
│  ├─ build/                         배포 · 빌드 스크립트 (OS 별 .bat/.sh 는 얇은 래퍼, 본체는 node 스크립트 1개)
│  ├─ data/  sample/  playtest/
├─ tests/                            unit/ (node) · ui/ (Playwright) · engine/ (JUnit) · fixtures/
├─ docs/                             architecture/ · guides/ · formats/ · licenses/ · history/(차수 보고서)
├─ LICENSE  NOTICE  README.md
└─ (git 에서 제외) node_modules/ · dist/ · engine/**/build/
```

- `game/` · `sample-project/` · 배포 zip 은 **저장소 안에 두지 않습니다**. 작업 공간(§7)으로 갑니다.
- `references/`(SPD 참고 Java)는 Labyrinth 에 필요 없습니다. 지우지 않고 `docs/history/` 로 옮기는 것을 제안합니다(승인 후). [개정]

### 5.2 PDMaker (SPD 모딩 전문 도구)

```
pd-maker/
├─ app/
│  ├─ main/
│  │  ├─ index.js  paths.js  fs-gateway.js  settings.js        (Labyrinth 와 같은 설계, §6.2 의 공통 사본)
│  │  ├─ project/                    SPD 모드 프로젝트
│  │  ├─ game-adapter/               runtime-installer · runtime-adapt (저장소 판 · 파생작 적응)
│  │  ├─ repo/                       repo-analyzer · repo-features · 저장소 동기화
│  │  ├─ runtime-manager/            런타임 설치 · 갱신 · 제거 · 상태, 빌드 작업 폴더 관리 (§8)
│  │  ├─ playtest/  export/          gradle 실행 · 내보내기
│  │  ├─ platform/  update/  util/
│  ├─ renderer/
│  │  ├─ shell/  core/
│  │  ├─ features/                   map-editor · node-composer · sprite · world · event · …
│  │  ├─ spd/                        데이터 표 · 저장소 분석 · 탐색 · 기능 가져오기 화면 (여기서는 핵심 기능)
│  ├─ defaults/
│  └─ package.json
├─ runtime/                          SPD 안에 설치되는 Java (지금 그대로 — SPD 패키지 이름 유지)
├─ tools/  tests/  docs/
└─ README.md  LICENSE(GPL-3.0 — 런타임이 SPD 파생물이므로, §9)
```

PDMaker 는 `engine/` 를 갖지 않습니다. 독립 엔진 작업은 Labyrinth Maker 에서만 합니다.

---

## 6. 두 프로젝트의 역할과 공통 코드

### 6.1 역할

| | PDMaker | Labyrinth Maker |
|---|---|---|
| 정체 | SPD · 파생작 모딩 도구 | 독립 던전 게임 제작 도구 + 엔진 |
| 게임 실행 | 사용자 SPD 저장소에 런타임 설치 → gradle | 자체 런타임이 프로젝트 폴더/팩을 읽음. 지금 남아 있는 SPD 기반 실행은 새 런타임이 대신할 수 있을 때까지만 유지 (제거는 확인 후) [개정] |
| 핵심 기능 | 저장소 분석 · 탐색 · 파생작 적응 · 기능 가져오기 · 동기화 · SPD 판 호환 | 프로젝트 · 맵 · 47타일 · WFC · 노드 합성기 · 스프라이트/애니메이션 · 씬 · 플레이어 · 내보내기 |
| SPD 의존 | 필수 | 없음 (선택적 Importer 만 SPD 리소스를 읽음) [개정] |
| 앱 id · 데이터 폴더 | `com.witchlingpixel.pdmaker` · `%APPDATA%\PDMaker` | **새 값** `…labyrinthmaker` · `%APPDATA%\LabyrinthMaker` (P1-5) |
| 프로젝트 표지 | `project.json` (`format: "pdmaker"`) | `labyrinth.json` (`format: "labyrinth-project"`) — 자체 형식. **PDMaker 프로젝트를 읽지 않음** [개정] |
| 런타임 | SPD 안에 설치되는 런타임 | 자체 런타임만 (Pixel Dungeon 소스 · Java 클래스 필수 아님) [개정] |
| 외부 게임 연계 | 핵심 기능 | 선택적 Importer 로만 (복사 변환) [개정] |

### 6.2 공통 코드 [개정]

두 제품은 프로젝트 메타데이터 · 저장 형식 · 게임 런타임 · 엔진 내부 · 사용자 설정 폴더 · 실행/빌드 환경을 **공유하지 않습니다**. 어느 쪽 내부에도 의존하지 않는 범용 기능(경로 안전 · zip · 픽셀 연산 · 47타일 계산 · WFC · 합성 엔진)만 나중에 독립 라이브러리 후보가 되며, 도입 방식(저장소 · 판 관리 · 빌드 · 라이선스)은 따로 검토합니다. 그 전까지는 공유하지 않고 각 저장소의 사본을 따로 관리합니다. 자세한 범위는 `LABYRINTH-ENGINE.md` §8.

(철회: 처음 안의 "원본 = Labyrinth `app/shared/`, PDMaker 는 해시 검사 사본" 방식)

- pd-maker PR #11~13(합성기 · 47타일 · WFC)을 어디에 병합할지는 여전히 결정이 필요합니다. Labyrinth 에서는 이 기능들을 새 형식(§3 of LABYRINTH-ENGINE)에 맞춰 연결합니다.

---

## 7. 경로 체계

### 7.1 기준점 (경로 루트)

| 이름 | 뜻 | 개발 모드 | 설치판 | 포터블 exe | 쓰기 |
|---|---|---|---|---|---|
| `appRoot` | 앱 코드 | 저장소 `app/` | `resources/app.asar` | 임시 해제 폴더 | 읽기 전용 |
| `appResources` | 앱 리소스(defaults · templates · 플레이어 jar · 런타임 원본) | 저장소 루트 | `process.resourcesPath` | 같음 | 읽기 전용 |
| `exeDir` | 실행 파일 위치 | 저장소 루트 | `dirname(execPath)` | `PORTABLE_EXECUTABLE_DIR` | 읽기만 (포터블 데이터 표시 파일 확인용) |
| `userDataRoot` | 앱 데이터 | `%APPDATA%\<앱>-dev` | `%APPDATA%\<앱>` | `exeDir\<앱>-data`(표시 파일이 있을 때) 또는 `%APPDATA%\<앱>` | 앱 전용 |
| `settingsFile` | 사용자 설정 | `userDataRoot/settings.json` | | | |
| `cacheRoot` | 지워도 되는 것(분석 캐시 · 미리보기) | `userDataRoot/cache/` | | | |
| `logsRoot` | 로그 | `userDataRoot/logs/` | | | |
| `toolsRoot` | 내려받은 JDK · WiX · 플레이어 | `userDataRoot/tools/` | | | |
| `tempRoot` | 실행 단위 임시 | `os.tmpdir()/<앱>-<pid>/` (끝날 때 지움) | | | |
| `workspaceRoot` | 사용자 작업 공간(기본 프로젝트 · 게임 저장소 · 내보내기 위치) | 사용자 설정, 기본 `문서\<앱>` | | | 사용자 것 |
| `gamesRoot` (PDMaker) | 게임 저장소들 | `workspaceRoot/games/` + 등록된 바깥 저장소 | | | 읽기 전용으로 다룸 |
| `buildRoot` (PDMaker) | 프로젝트별 빌드 작업 사본 | `userDataRoot/builds/<저장소 id>/<프로젝트 id>/` | | | 앱 전용 (§8) |
| `projectRoot` | 열린 프로젝트 | `project.json` 이 있는 폴더 | | | 사용자 것 |
| `projectAssets` · `projectGenerated` · `projectCache` · `projectBackups` · `projectExports` | 프로젝트 안 하위 루트 | §10 | | | |

규칙:
- 코드에서 `__dirname` · `process.resourcesPath` · `app.getPath` · `os.homedir` · `os.tmpdir` 를 부르는 곳은 `paths.js` **한 곳뿐**입니다. 시험(`tests/lint/paths.js`)이 다른 곳의 사용을 잡아냅니다.
- 프로젝트 파일 안의 경로는 **항상 projectRoot 기준 상대 경로 · `/` 구분**입니다. 절대 경로 · `..` 로 프로젝트 밖을 가리키는 값은 저장하지 않습니다(지금 `validate.js` 가 경고하는 규칙을 저장 단계 규칙으로 올림).
- PC 마다 다른 값(게임 저장소 위치 등)은 `project.json` 이 아니라 `userDataRoot/projects/<프로젝트 id>.json` 에 둡니다. 프로젝트에는 "어떤 저장소가 필요한지"(이름 · 판 · 원격 주소)만 적습니다. → 프로젝트를 다른 PC · 다른 폴더로 옮겨도 프로젝트 파일이 바뀌지 않음(P1-4).
- 경로를 못 찾으면 **조용히 다른 폴더를 쓰지 않고** 화면에 "찾지 못함 · 후보 · 다시 지정"을 보여 줍니다. 지금의 자동 후보 찾기(`app.js:585`)는 후보 제시로만 씁니다.

### 7.2 `paths.js` 공개 API (초안)

```js
const P = require('./paths').init({ app, env: process.env, platform: process.platform });
P.app()            // appRoot          P.resources(...rel)  // appResources 아래
P.userData(...rel) P.settingsFile()   P.cache(...rel)  P.logs(...rel)  P.tools(...rel)  P.temp(...rel)
P.workspace()      // 설정값 · 없으면 기본값. 쓸 수 없으면 오류(다른 곳으로 넘어가지 않음)
P.project(root).assets(...rel) / .generated() / .cache() / .backups() / .exports() / .resolve(rel)
P.mode             // 'dev' | 'installed' | 'portable'
P.describe()       // 진단 화면 · 로그용: 모든 루트와 쓰기 가능 여부
```

### 7.3 환경 · 이동 대응

| 상황 | 처리 |
|---|---|
| 프로젝트 폴더 이동 · 외부 드라이브 | 프로젝트 안 경로가 모두 상대 → 그대로 열림. PC 별 값은 프로젝트 id 로 찾고, 없으면 다시 지정 화면 |
| 한글 · 공백 경로 | `spawn` 은 인자 배열로만, `cmd.exe /c` 를 쓰는 곳(gradlew.bat)은 `cwd` 로 넘기고 경로를 인자로 넣지 않음. 시험 고정 자료를 `테스트 폴더 (공백)/프로젝트` 에서 실행 |
| 개발 · 설치 · 포터블 | `P.mode` 하나로 갈림. 기능 코드는 모드를 모름 |
| 대소문자 | Windows 에서 같은 경로 비교는 `P.same(a, b)`(정규화 + 대소문자 무시) 하나로 |
| 홈 폴더 변경 | 저장된 절대 경로는 `userData` 의 PC 별 파일에만 있고, 못 찾으면 다시 지정 |

### 7.4 경로 보안 (`fs-gateway.js`)

- 렌더러는 **(루트 이름, 상대 경로)** 로만 파일을 요청합니다: `fs.read('project', 'maps/world.json')`. 메인 프로세스가 `resolveInside(root, rel)` 로 합치고, `..` · 절대 경로 · 드라이브 문자 · UNC · NUL 문자를 거부합니다.
- 쓰기 · 지우기 · 옮기기 전에 `fs.realpath` 로 실제 위치를 다시 확인해 루트 안인지 봅니다. 심볼릭 링크 · 정션은 **읽기는 따라가되 루트 밖이면 거부, 지우기는 링크 자체만**(대상은 건드리지 않음). `walk` 는 링크 디렉터리에 들어가지 않습니다(순환 방지).
- 사용자가 대화상자로 고른 경로는 그 작업 1회에 한해 허용 목록에 넣습니다(내보내기 위치 등).
- 내보내기 · 복사 · 가져오기의 대상 폴더는 **비어 있거나, 이 앱이 만든 표시 파일(`.labyrinth-export.json`)이 있을 때만** 덮어씁니다. 아니면 확인 대화상자(P0-1).
- 지우기는 기본적으로 앱의 `_trash/<시각>/` 로 옮기기(되돌릴 수 있음). 정리 기능은 후보 목록만 보여 줍니다.
- 렌더러 창은 `sandbox: true` 로 바꾸고, preload 는 위 게이트웨이만 노출합니다.

---

## 8. 엔진 · 런타임 독립성

- **[개정]** Labyrinth Maker 의 런타임 · 배포 구조는 `LABYRINTH-ENGINE.md` §4 · §5 · §7 이 대신합니다. 아래 Labyrinth 문단은 처음 안으로, 참고만 합니다.
- **Labyrinth Maker (처음 안)**: `engine/` Gradle 멀티 모듈. 플레이어는 배포할 때 미리 빌드해 `appResources/player/` 에 넣고, 테스트 플레이 = `java -jar player.jar --project <projectRoot>`(JDK 는 `toolsRoot` 의 것 또는 jpackage 로 묶은 런타임). 사용자 PC 에서 gradle · SPD 저장소가 필요 없게 하는 것이 목표입니다. 단계는 `docs/SPD-DECOUPLING-PLAN.md` §5 를 그대로 따르고, 이 문서는 그 위에 경로 · 모듈 경계를 정합니다.
- 플레이어가 맡을 필수 기능(요청서 7장): 메타데이터 읽기 · 리소스 분석 · 맵 로딩 · 타일맵/스프라이트 렌더 · 애니메이션 · 오브젝트 · 입력 · 저장/복원 · 로그. 로그는 `projectRoot/.labyrinth/logs/` 가 아니라 `userDataRoot/logs/player/` 로(프로젝트를 더럽히지 않게).
- **PDMaker**: 지금 방식(사용자 SPD 저장소에 설치)을 유지하되, 원본 저장소를 직접 고치지 않도록 **빌드 작업 사본**(`buildRoot`)을 만듭니다. 원본 저장소는 정말로 읽기 전용이 되고, 프로젝트마다 사본이 따로라 서로 덮어쓰지 않습니다(P1-7). 사본은 git worktree(저장소가 git 일 때) 또는 하드링크 복사로 만들어 용량을 줄입니다. 기존처럼 원본에 설치하는 방식은 설정에서 고를 수 있게 남깁니다(호환).

---

## 9. 엔진 라이선스 비교 (법률 조언이 아니라 확인이 필요한 사항 정리)

**[개정]** Labyrinth 엔진 검토는 `LABYRINTH-ENGINE.md` §2(후보 A noosa · B libGDX · C 자체 JS/WebGL)로 옮겼습니다. 아래는 처음 비교로, PDMaker 라이선스 판단에만 그대로 씁니다.

원문 확인(2026-12-18): SPD 저장소 `LICENSE.txt` = **GPL-3.0** · libGDX `LICENSE` = **Apache-2.0** · WaveFunctionCollapse = **MIT**(© 2016 Maxim Gumin, PR #13 이 고지 포함).

| | A. 기존 엔진 유지 (SPD 의 watabou noosa + libGDX) | B. libGDX 직접 위에 재구축 |
|---|---|---|
| 라이선스 | noosa(`SPD-classes`)는 SPD 저장소 일부로 GPL-3.0. 이를 포함한 플레이어와 **그 플레이어로 내보낸 게임**은 GPL 조건(소스 공개 · 같은 조건 배포)을 따라야 할 가능성이 큼 | libGDX 는 Apache-2.0: 고지(LICENSE · NOTICE)만 지키면 엔진 · 게임을 원하는 조건으로 배포 가능 |
| SPD 그림 · 소리 | 기본 묶음으로 쓰면 SPD 저장소 조건을 따라야 함 | 쓰지 않음. 자체 · CC0 등 확인된 리소스로 기본 묶음 |
| 재사용 | 표현 계층(B 묶음 약 7.5천 줄) 대부분 재사용 | 표현 계층을 다시 작성. 규칙(A 묶음 약 3.9천 줄)은 어느 쪽이든 재사용 |
| 개발 비용 | 낮음 (3~5단계 빠름) | 높음 (표현 계층 재작성 + UI 기본 부품) |
| 위험 | 나중에 바꾸려면 표현 계층을 다시 써야 함. 이미 배포한 게임은 GPL 로 남음 | 초기 속도가 느림 |
| 에디터 자체 | 에디터 JS 는 SPD 코드를 링크하지 않음. 다만 SPD 데이터 표(추출값) · SPD 백엔드가 SPD 소스 일부를 복사(기능 가져오기)함 → 에디터 배포 조건도 함께 정해야 함 | |

권장: **엔진 core 는 처음부터 SPD · noosa 의존 0** 으로 만듭니다(어느 쪽을 고르든 필요). 표현 계층은 **결정 전까지 인터페이스(`engine/render` API)만 고정**하고 구현은 미룹니다. 만든 게임을 GPL 이 아닌 조건으로 배포하고 싶다면 B, GPL 로 공개해도 된다면 A 가 더 빠릅니다. PDMaker 는 SPD 파생물이므로 GPL-3.0 을 명시하는 것이 맞아 보입니다(지금 두 저장소 모두 LICENSE 파일이 없음). → **결정 필요 #2**

---

## 10. 프로젝트 · 리소스 관리

### 10.1 프로젝트 폴더 (처음 초안 — **[개정]** Labyrinth 형식은 `LABYRINTH-ENGINE.md` §3 이 대신함)

```
MyGame/
├─ project.json            { "format": "labyrinth", "formatVersion": 2, "id": "<uuid>", "name", "engine": {...}, "createdWith": "<앱 판>" }
├─ assets/                 사용자가 넣은 것 — sprites/ tiles/ animations/ audio/ portraits/ illustrations/ ui/ fonts/
├─ maps/  scenes/  data/   편집기가 만든 정의 (world.json · nodes/ · rooms/ · characters/ · items/ · events/ …)
├─ scripts/                사용자 코드
├─ generated/              프로그램이 만든 것 (WFC 결과 · 합성 결과 · 생성 코드) — 다시 만들 수 있음
├─ .labyrinth/             앱 전용 — backups/ · cache/ · migration/ (내보내기 · 게임에는 넣지 않음)
└─ (exports 는 기본적으로 workspaceRoot/exports/<프로젝트>/ — 프로젝트 안에 넣지 않음)
```

- 사용자 파일과 생성 파일의 구분은 폴더(`assets/` vs `generated/`)로 하고, 리소스 색인에 `origin: user | generated | imported` 를 둡니다.
- PDMaker 형식(v1)은 지금 폴더 구조를 유지하고 `project.json` 에 `format: "pdmaker", formatVersion: 1` 만 더합니다(없으면 v1 로 간주 — 읽기 호환).

### 10.2 프로젝트 관리 기능 (main/project/)

만들기 · 열기 · 최근 목록(설정 파일로 옮김 — localStorage 에서 1회 가져오기) · 복제(지금 `project:copyTo`) · 이동(복사 → 검증 → 원본은 사용자 확인 후 휴지통) · 이름 바꾸기 · 검증(참조 · 누락 · 형식) · 백업/복원(지금 `.pdmaker-backup` 방식 재사용) · 판 정보 · 프로젝트별 설정.

### 10.3 리소스 관리 (main/resources/ + renderer/features/resource-browser/)

색인(종류 · 크기 · 해시 · 출처) · 미리보기 · 검색/필터 · 참조 추적(어느 JSON 이 어느 파일을 쓰는지) · 미사용 · 중복(해시) 후보 · 경로 바꾸기 시 참조 갱신(지금 "자동 정리"의 경로 고치기 로직을 일반화) · 의존 표시. **자동 정리는 후보만 보여 주고, 실제 지우기는 확인 후 `_trash` 로 옮김.**

---

## 11. 실행 계획 (요청서 3~7차와 대응)

| 차수 | 범위 | 파일 이동 | 완료 기준 |
|---|---|---|---|
| **3a (안전 수정, 바로 가능)** | P0-1 내보내기 대상 검증 · P0-2 포터블 저장소 옮기기 차단 · P1-1 빌드 목록을 `app/**` 기반으로 · P1-5 Labyrinth 데이터 폴더 분리(`%APPDATA%\LabyrinthMaker`, PDMaker 폴더는 읽지 않음 [개정]) · P1-6 비공개 저장소 업데이트 처리 · D-1 오래된 tools 스크립트 정리(삭제 대신 `docs/history` 로 이동 제안) | 없음 | 두 저장소 시험 기준선 유지 + 새 시험(내보내기 경로 · 이름 `..` · 한글/공백 폴더) |
| 3b | `paths.js` · `fs-gateway.js` 도입, `main.js` · 설치기 · 분석기의 경로 조합을 모두 교체, 렌더러 파일 IPC 를 루트 기준으로, sandbox 켜기 | 없음 | 경로 lint 시험 0건 · 기존 시험 유지 |
| 3c | 프로젝트 `format` · `formatVersion` · `id`, PC 별 값 분리, 최근 목록 이동, 리소스 색인 | 없음 | v1 프로젝트를 열고 저장해도 공유 파일 변화 없음(시험) |
| 4 | **열린 PR 정리 후** `editor/` → `app/` 재배치, `main.js` 분할, 렌더러 기능 폴더 (Labyrinth: SPD 전용 화면은 Importer 쪽으로만) [개정] | 있음 (git mv, 이력 보존) | 기능 회귀 시험 전부 · 화면 시험 |
| 5 | **[개정]** Labyrinth: `LABYRINTH-ENGINE.md` §10 의 L1~L6. PDMaker: 빌드 작업 사본 | 있음 | Labyrinth 런타임이 SPD 없이 실행 · PDMaker 기존 시험 유지 |
| 6 | 배포 스크립트 node 1개로(OS 래퍼), 설치판(NSIS) 추가 검토, v1→v2 변환기(읽기 전용으로 열고 새 폴더에 변환 · 보고서) | | Windows 실행 확인은 사용자 PC 에서만 가능 — 확인 전에는 "미확인"으로 보고 |
| 7 | 전체 회귀 · 문서(아키텍처 · 경로 규칙 · 형식 · 리소스 · 의존 · 런타임 · 빌드 · 마이그레이션 · 라이선스 · 개발 환경) | | |

각 차수는 두 저장소에 별도 PR 로 올리고, PR 마다 바꾼 것 · 시험 결과 · 실행하지 못한 항목을 적습니다.

### 11.1 검증할 수 없는 것 (지금 환경 기준)

- Windows 실행 · exe 빌드 · 포터블 동작 · 한글 사용자 이름 경로: 이 작업 환경은 Linux 컨테이너입니다. 사용자 PC(연결된 기기)에서 시험 스크립트를 돌려야 확인할 수 있습니다.
- SPD 소스가 필요한 시험 5개 · 자동 플레이: 저장소에 SPD 가 없어 실패합니다. 시험이 SPD 를 정해진 판으로 내려받아 `tempRoot` 에 두도록 바꾸는 것을 3b 에 포함하면 컨테이너에서도 돌릴 수 있습니다.

---

## 12. 결정이 필요한 것

1. **설계 승인**: 이 문서의 목표 구조 · 경로 체계로 3a 부터 시작해도 되는지.
2. **공통 코드 원본 위치**(§6.2)와 **pd-maker PR #11~13 의 병합 위치**.
3. **[개정] Labyrinth 엔진: libGDX(B) vs 자체 JS/WebGL(C)** — `LABYRINTH-ENGINE.md` §2. noosa(A)는 Pixel Dungeon 소스 의존이라 제외 권장.
4. **PDMaker 저장소 라이선스 명시(GPL-3.0)** 여부, Labyrinth Maker 라이선스.

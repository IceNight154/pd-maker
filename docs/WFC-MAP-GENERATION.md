# WFC 맵 자동 생성

맵 편집기에서 **Wave Function Collapse(WFC)** 로 지형을 자동으로 만듭니다. 팔레트 **자동 생성 › 🧩 WFC 로 맵 만들기…** 를 누르면 미리보기 창이 열리고, 구조 · 장식 · 계단 · 씨앗을 고른 뒤 「적용」하면 지금 맵의 지형이 바뀝니다 (Ctrl+Z 한 번으로 되돌림).

![48×32, 씨앗 2026 — 왼쪽부터 mixed · caves · rooms](images/wfc-structures.png)

## 1. 출처 · 라이선스

| 무엇 | 출처 | 라이선스 | 이 저장소에서 |
|---|---|---|---|
| WFC 알고리즘 (겹침 모델) | [mxgmn/WaveFunctionCollapse](https://github.com/mxgmn/WaveFunctionCollapse) `Model.cs` · `OverlappingModel.cs` · `Helper.cs` (커밋 `de7d22e`, 2026-03-21) | MIT, © 2016 Maxim Gumin | `editor/renderer/js/wfc.js` 로 옮김. 전문 `docs/licenses/WaveFunctionCollapse-LICENSE.txt`, 파일 머리 · 생성 창에 표기 |
| 예시(샘플) 맵 | 이 저장소에서 새로 그린 글자 맵 (`SAMPLES`) | 이 저장소와 같음 | 원본 저장소의 샘플 그림은 쓰지 않음 (원본 라이선스도 "샘플 그림 · 타일은 소프트웨어에 포함되지 않음"이라고 밝힘) |

원본과 달라진 점: 씨앗 난수(mulberry32, 어디서든 같은 결과) · 형식 배열(`Uint8Array` · `Int32Array`) · **칸 고정 제약**(`fixed` — 원본에 없음) · 모순을 어느 칸에서든 바로 알아챔(원본은 0번 칸만 확인). 패턴 추출 · 회전/뒤집기 대칭 · 전파 · 엔트로피 선택 · 결과 해석은 원본 그대로입니다. SimpleTiledModel 은 옮기지 않았습니다(타일셋 XML 이 필요한 방식이라 지금 맵 형식과 맞지 않음).

## 2. 생성 순서 (`PDM.wfc.generate`)

1. **구조**
   - `mixed` (기본) — 방 사각형을 먼저 놓고(원작 층 생성처럼) 그 칸을 바닥으로 고정한 채, 동굴 예시로 사이를 WFC 로 채움. 고정한 채로 풀리지 않으면 고정 없이 만든 뒤 방을 파냄.
   - `caves` · `rooms` — 동굴 / 방과 통로 예시만으로.
   - `sample` — **지금 맵에 그린 지형을 예시로** 배워 같은 무늬로 만듦 (석상 · 책장 같은 지형도 그대로).
   - 둘레는 늘 벽(고정). 모순이면 씨앗을 바꿔 다시(기본 8번), 그래도 안 되면 셀룰러 오토마타 동굴로 대신하고 창에 ⚠ 로 알림.
2. **연결 보정** — 지나갈 수 있는 칸을 4방향 덩어리로 나눠, 가장 큰 덩어리에 나머지를 최단 굴로 이음. 6칸 미만 덩어리는 벽으로 메움. 결과적으로 지나갈 수 있는 곳은 모두 하나로 이어짐(테스트로 확인).
3. **장식** — 풀 · 높은 풀 · 물 예시로 WFC 를 한 번 더 돌려 **바닥 칸에만** 덮음. 같은 장식 무리 단위로 "양"(density) 확률만큼 남김.
4. **계단** (노드만) — 입구 = 무작위 바닥(둘레 8칸이 트인 곳 우선), 출구 = 입구에서 걸어서 가장 먼 바닥.

같은 설정 · 같은 씨앗이면 편집기와 Node 에서 똑같은 맵이 나옵니다.

## 3. 47타일 자동 타일과의 연결

결과는 SPD 번호가 아니라 엔진 고유 **지형 종류** 배열입니다.

| 종류 | 지나감 | 47타일 자동 타일 (`AUTOTILE`) | 지금 SPD 번호 (`toSpd`) |
|---|---|---|---|
| `wall` | ✕ | ○ | 4 |
| `floor` | ○ | — (바탕) | 1 |
| `water` | ○ | ○ | 29 |
| `grass` | ○ | ○ | 2 |
| `tallgrass` | ○ | ○ | 15 |
| `chasm` | ✕ | ○ | 0 |
| `door` · `entrance` · `exit` | ○ | — | 5 · 7 · 8 |

`neighborMask(cells, W, H, x, y)` 는 8방향 이웃이 같은 종류인지 비트로 줍니다 (N 1 · E 2 · S 4 · W 8 · NE 16 · SE 32 · SW 64 · NW 128, 맵 밖은 같은 것으로 — 자동 타일 쪽 `PDM.autotile.maskAt` 과 같은 순서). 47타일 방식은 이 값에서 "변이 막힌 쪽의 모서리 비트"를 지워 47가지로 줄이면 됩니다. 자동 타일 렌더러가 다른 규칙을 쓰면 이 함수만 맞추면 됩니다.

**자동 타일 브랜치와 합칠 때 할 일** (그 브랜치 `claude/project-thread-txskvx` 의 `docs/AUTOTILE-47.md` 기준): 자동 타일은 지형 번호가 아니라 타일 레이어(`layers.tiles[레이어]` 의 `world.userTiles` id, `autotile: '47'`)를 보고 그릴 때 프레임을 고릅니다. 그래서 WFC 「적용」에서 지형과 함께 `AUTOTILE` 종류 칸마다 "종류 → 자동 타일 id · 레이어" 대응(예: `wall` → 벽 레이어의 벽 자동 타일, `water` → 기본 레이어의 물 자동 타일)대로 타일 id 를 써 넣으면 됩니다. 두 작업이 main 에 들어온 뒤 붙일 예정입니다.

지금 편집기 · 게임은 `toSpd()` 로 바꾼 지형 번호를 직접 그린 맵에 저장하므로 **게임 런타임은 바뀌지 않았습니다.** 게임 안에서 층마다 새로 만드는 방식(런타임 생성)은 독립 엔진 쪽에서 이 모듈을 그대로 쓰거나 Java 로 옮겨 붙이는 것이 다음 단계입니다.

## 4. 임시 리소스 후보 ([bobeff/open-source-games](https://github.com/bobeff/open-source-games) 목록에서)

WFC 생성 자체에는 그림 리소스가 필요 없어서 **아무것도 내려받거나 넣지 않았습니다.** 자동 타일 · 독립 엔진 작업에서 임시 그림이 필요할 때를 위해 목록의 로그라이크 중 라이선스를 확인한 것만 적어 둡니다 (2026-12-18 확인).

| 게임 | 그림 라이선스 | 쓸 수 있는지 |
|---|---|---|
| Dungeon Crawl Stone Soup — 타일 묶음 [crawl/tiles](https://github.com/crawl/tiles) | 대부분 **CC0** (본 저장소 `LICENSE`: "The majority of Crawl's tiles and artwork are released under the CC0 license"). 단, `TILES_UNDER_UNKNOWN_LICENSE.md` 에 적힌 타일은 제외 | ○ 임시 리소스 1순위. 32×32 칸, 47타일 형식은 아님 |
| Shattered Pixel Dungeon | 코드 · 그림 GPLv3 | △ 지금도 기준 게임으로 씀. 독립 엔진에 넣으면 GPL 을 따라야 함 |
| Cataclysm: DDA · NetHack · Brogue CE · Meritous · OpenNefia | 타일셋마다 · 게임마다 다름 (확인하지 않음) | 쓰기 전에 파일마다 따로 확인 필요 |

## 5. 확인

- `node tools/tests/run.js WFC` — 결과의 모든 3×3 창이 예시 패턴에 있음 · 같은 씨앗 = 같은 결과 · 칸 고정 · 구조 4가지 × 씨앗 × 크기에서 둘레 벽 · 하나로 이어짐 · 입구 1 · 출구 1 · 번호 변환 · 이웃 비트.
- `NODE_PATH=$(npm root -g) node tools/tests/ui-wfc.js` — 창 열기 · 구조/씨앗 바꾸면 미리보기 바뀜 · 적용 결과 = Node 결과 · 실행 취소 · "이 맵을 예시로".
- 속도(헤드리스, 이 컨테이너): 40×28 약 0.1~0.2초, 64×48 약 0.4초, 80×80 약 1초.

# 예전 tools 스크립트 (보관용 · 실행하지 않음)

2026-12-18 아키텍처 3a 정리에서 `tools/` 맨 위에 있던 스크립트 5개를 여기로 옮겼습니다. 지금 쓰는 판은 하위 폴더에 있고, 내용이 서로 달라져 있었습니다.

| 예전 위치 | 지금 쓰는 판 | 차이 |
|---|---|---|
| `tools/make_sample.py` | `tools/sample/make_sample.py` | 예전 판은 `"gameRepo": "../../git-hub/shattered-pixel-dungeon-mod-2"` 처럼 특정 PC 의 폴더 배치를 전제로 함 |
| `tools/make_heart.js` · `tools/make_sounds.js` | `tools/sample/` 같은 이름 | 출력 경로 기준이 다름 |
| `tools/extract_spd_items.py` · `tools/gen_terms_java.js` | `tools/data/` 같은 이름 | 기준 저장소가 `shattered-pixel-dungeon-mod-2` (지금은 `game/shattered-pixel-dungeon-master`) |

지우지 않고 옮긴 이유: 이력 확인용. 필요 없다고 확인되면 지워도 됩니다.

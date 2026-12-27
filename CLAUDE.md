# 생활비 관리 (공개 저장소)

> 공개 저장소에 올라가는 파일 — 개인·금융 정보는 이 문서에 쓰지 않는다.

개인용 가계부·포트폴리오 앱 + 카드/입출금 알림 자동기록 + 안드로이드 위젯.
- 주소: https://lifekoo112233-cmyk.github.io/living-expense/ (GitHub Pages)
- **공개 저장소** — 금액·가맹점·계좌 같은 개인 데이터는 절대 저장소·로그에 넣지 않는다(데이터는 Firestore/Gist에만)

## 파일
| 경로 | 내용 |
|---|---|
| `index.html` | 앱 전체(약 200KB, firebasejs 10.12.0, Firebase 프로젝트 `living-expense…`) |
| `server/core.js`, `server/sync.js` | GitHub Actions가 5분마다 실행: MacroDroid가 보낸 알림(`users/{uid}/inbox`)을 카드/입출금 기록으로 정리 + 위젯 요약 갱신. **로그에 건수만 출력** |
| `android-widget/` | 위젯 앱(Java, `kr.living.lewidget`) — 카드/입출금 탭 맨 위 요약 박스를 홈 화면에, 세로 1칸 |
| `android-widget/lew.keystore` | 위젯 서명키(비밀번호는 `FIREBASE_SA`에서 파생, 저장소엔 없음) |
| `widget/version.json` | 위젯 최신 버전 |

### 탭 (goPage 번호)
카드/입출금(4) → 리포트(3) → 포트폴리오(5) → 고정항목(1) → 이달고정(2) → 세부내역(0). 앱을 열면 **마지막에 본 페이지**(`last_page`)

### 데이터
- Firestore `users/{uid}/…`: `cardtx`(카드 결제), `banklog`(입출금), `inbox`(받은 알림), `settings` 등
- 입출금 ✂ 나누기(은행 머리글의 ✂ 버튼으로 켜고 내역 선택, 나눈 금액은 원래 금액 밑에 표시): `banklog` 기록에 `splits:[{amount,grp,cat}]`를 붙임(원래 기록·은행 합계·위젯은 그대로). 리포트·항목별 통계는 `bankParts()`로 나눈 금액대로 계산
- 카드 할부('N개월'): 결제한 달이 1회차, N개월 동안 달마다 나눈 금액만 합계에(원금 전체는 안 넣음, 나머지 원은 마지막 회차). 기록은 하나, 계산할 때 `cardSlices()`로 펼침 — 카드 목록·요약·리포트·항목별 통계·위젯(`server/core.js` 같은 규칙). 별도 분류·지도·미분류 칸은 원금 그대로
- 🏷 별도 분류(여행 등 따로 모아 보기): 이름 목록은 `settings/cardcats.tags`, 기록에 `tags:[이름]`(카드·입출금 공통). 원래 분류·리포트·통계·위젯과 무관, 카드/입출금 탭 맨 아래 '별도 분류 합계'(카드+출금−입금, 미분류 제외)
- 포트폴리오: localStorage(`stocks_v…`) + **GitHub Gist 백업**(`portfolio.json`). Firestore로 옮기지 않기로 결정
- 배당·보유종목: 증권사 API 스크립트(사용자 PC에서 매일 실행, 이 저장소에 없음)가 Gist `dividends.json`/`holdings.json`에 기록 → 앱이 읽음
- localStorage: `gist_id`, `gist_token`, `div_gist_id`, `fx_rate`, `last_page`, `catbar_fold`, `pm_tl` 등
- 결제 지도(카드/입출금 탭 🗺): Leaflet+OpenStreetMap(unpkg에서 열 때 불러옴). 구글 타임라인 내보내기 파일은 **폰 IndexedDB(`le_timeline`)에만** 저장, 서버에 올리지 않음

## 정해진 방식 (바꾸지 말 것)
- 알림 기록: 결제 앱 푸시·은행 입출금 알림 → MacroDroid → Firestore inbox(파서는 `server/core.js`). 위치는 알림 끝 `[위치:위도,경도]`
- 카드 결제 중복 판단(`findSameTx`, 앱·서버 같은 규칙): 기록에 `srcs:{알림종류:알림id}`. 같은 카드·금액 5분 이내라도 **다른 앱** 알림일 때만 같은 결제, 같은 앱이면 새 결제(30초 안에 가맹점까지 같으면 알림 중복)
- **자동분류 하지 않음** — 지난번 분류를 추천만 하고 버튼 한 번으로 확정. '분류 해제' 버튼. 자기 계좌 간 이체는 '내계좌이체'
- '미분류'(필드 `excl:true`) = 모든 합계에서 제외(카드/입출금 요약·위젯·리포트·항목별 통계·이달고정). 분류항목 바의 '미분류' 버튼으로 지정/해제, 항목으로 분류하면 자동 해제. 지정/해제 시 `settings/autolog.widgetDirty`를 바꿔 위젯 즉시 재계산. 리포트 맨 아래 '📎 합계 제외(미분류)' 칸에 월별 실제 금액만 참고로 표시(총지출에 안 더함)
- 카드 결제 위치: 가족이 쓸 수 있어 자동 제외하지 않고, 결제별로 직접 지우거나 메모
- 2026-12부터 리포트는 카드/입출금 탭에서 **직접 분류한 기록만** 반영: 대분류 카드/고정지출/생활비(+수입), 소분류는 기존 항목명과 맞춤. 카드 결제는 분류 없이 전부 '카드'로 자동 포함. 세부 규칙은 코드와 사용자 확인 기준
- 수량 0으로 저장해도 종목 삭제 안 함(평가액만 0). 포트폴리오 시세 1분마다 갱신
- Firebase Blaze(유료) 쓰지 않음 → 서버 작업은 GitHub Actions로

## 작업 방법
- 사용자는 **현재 앱에 만족** — 큰 기능 추가보다 불편한 점만 하나씩. 구조를 크게 바꾸기 전에 반드시 확인
- 수정 후 헤드리스 브라우저로 확인(Firebase는 가짜로). 실제 데이터 확인은 사용자에게 안내
- 비밀값: `FIREBASE_SA`(Actions secrets). 코드·로그에 개인 데이터 출력 금지
- 한국어로 쉽게 설명

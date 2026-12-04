# 사소한 원한의 서

친구에게 사소한 원한(과 감사)을 적어 링크로 보내고, 풀리면 캠프파이어에서 같이 태우는 웹 놀이.
회원가입 없이 기기 키 + 복구 코드로 장부를 이어 쓴다.

- 백엔드: Cloudflare Worker(Hono) + D1(원한·감사·사용자) + Durable Objects(캠프파이어 방 `CampfireRoom`, 로비 `Lobby`, 방문자 수 `VisitorCounter`)
- 클라이언트: Vite + Phaser(`client/`, 빌드 결과 `client/dist`를 Worker 정적 자산으로 서빙). 링크 페이지 `/g/:id`, `/t/:id`는 Worker가 SSR(게임 엔진 없음)

## 로컬 개발

```sh
npm install
cp .dev.vars.example .dev.vars              # TICKET_SECRET, ADMIN_TOKEN (로컬용 값)
npx wrangler d1 migrations apply DB --local
npm run build:client                        # client/dist 생성 (wrangler가 서빙)
npm run dev                                 # wrangler dev → http://localhost:8787
```

클라이언트를 고치면서 보려면 다른 터미널에서 `npm run dev:client`(Vite, `/api`·`/g`·`/t`·`/ws`는 8787로 프록시).

## 테스트·점검

먼저 `cp .dev.vars.example .dev.vars` (e2e·budgets·load가 띄우는 `wrangler dev`가 `TICKET_SECRET`을 읽는다).

| 명령 | 내용 |
| --- | --- |
| `npx vitest run` | Worker(D1·DO 포함) + 클라이언트 단위 테스트 |
| `npm run typecheck` | Worker·클라이언트·스크립트 타입 검사 |
| `npm run e2e` | Playwright 스모크(`e2e/smoke.spec.ts`). 클라이언트를 빌드하고 별도 상태(`.wrangler/e2e`)의 `wrangler dev :8788`을 띄운다. A 온보딩 → 원한 작성 → 링크, B 링크에서 수락, A 풀기 → `g-` 방에서 공개 태우기, B가 토스트 확인 |
| `npm run budgets` | 진입 청크 ≤ 50KB(gzip), `client/dist` 전체(Phaser·스프라이트 포함) ≤ 2MB, 링크 페이지 응답 ≤ 100KB. 하나라도 넘으면 exit 1 |
| `npm run load -- --url ws://localhost:8787 --rooms 25 --per-room 40 --duration 60` | 가짜 클라이언트가 `mv` 5회/초. `st` 간격 p95 ≤ 250ms, 연결 실패율 < 1%면 PASS |

부하 테스트 사용자: 기본은 `POST /api/users`로 만들며 사용자마다 다른 `CF-Connecting-IP`를 보낸다(로컬 `wrangler dev`에서만 통함).
실제 Cloudflare에서는 IP당 하루 10명 제한에 걸리므로 미리 D1에 넣는다:

> **STAGING ONLY — 프로덕션 DB에는 절대 넣지 말 것.** 시드는 가짜 사용자를 만든다. 반드시 `--env staging --remote`로만 실행한다.
> 출력 파일은 `loadtest/`(gitignore됨)에 둔다. `keys.json`에는 평문 기기 키가 들어 있으니 커밋·공유하지 않는다.

```sh
npm run load -- --per-room 40 --seed-sql loadtest/seed.sql --keys loadtest/keys.json
npx wrangler d1 execute DB --env staging --remote --file loadtest/seed.sql
npm run load -- --url wss://<staging 도메인> --rooms 25 --per-room 40 --duration 60 --keys loadtest/keys.json
```

### 결과 기록

| 날짜 | 환경 | 설정 | `st` p50 / p95 / p99 | 실패율 | full | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-03 | **LOCAL** wrangler dev(workerd, 4 vCPU) | 2×40 = 80, 15초 | 109 / 127 / 136ms | 0% | 0 | PASS |
| 2026-12-03 | **LOCAL** | 5×40 = 200, 60초 | 117 / 136 / 158ms | 0% | 0 | PASS |
| 2026-12-03 | **LOCAL** | 10×40 = 400, 30초 | 172 / 241 / 307ms | 0% | 0 | PASS(경계) |
| 2026-12-03 | **LOCAL** | 25×40 = 1000, 60초 | 2847 / 7366 / 7462ms | 0% | 0 | FAIL — 로컬 포화 |
| 2026-12-03 | **LOCAL** | 1×42 (정원 초과 확인) | — | 2/42 | 2 | 정원 40 동작 확인 |

LOCAL 수치는 Cloudflare 엣지를 대표하지 않는다. 로컬 workerd는 모든 DO를 한 프로세스의 한 스레드에서 돌리므로
방이 늘수록 같이 느려진다(25방에서 workerd 한 코어 포화). 엣지에서는 방마다 DO가 따로 돈다.
방 하나(40명)는 로컬에서도 p95 ≈ 130ms로 여유가 있다. **`ROOM_CAPACITY`(40)는 로컬 결과로 바꾸지 않았다.**
조정은 스테이징에서 25×40 결과를 보고 한다(p95 > 250ms 또는 실패율 ≥ 1%면 `src/shared/limits.ts`의 `ROOM_CAPACITY`를 낮춘다).

## 배포 체크리스트

> 자동 배포: `main`에 푸시하면 GitHub Actions(`.github/workflows/deploy.yml`)가 테스트 → 빌드 → 원격 마이그레이션 → 배포를 한다. 저장소 Actions Secrets에 `CLOUDFLARE_API_TOKEN`(Workers 편집 + D1 편집 권한)이 있어야 한다. 프로덕션 D1(`sasohan`, APAC)은 이미 만들어 `wrangler.jsonc`에 넣어 두었다.

1. D1 만들기: `npx wrangler d1 create sasohan` (스테이징은 `sasohan-staging`) → 나온 `database_id`를 `wrangler.jsonc`에 넣는다(지금은 `00000000-…` 자리표시자; 스테이징은 `env.staging` 블록).
2. 원격 마이그레이션: `npx wrangler d1 migrations apply DB --remote` (스테이징: `--env staging --remote`).
3. 비밀 값: `npx wrangler secret put TICKET_SECRET`, `npx wrangler secret put ADMIN_TOKEN` (스테이징은 각각 `--env staging`). 길고 무작위인 값으로.
4. 배포: `npm run deploy` (클라이언트 빌드 → 원격 마이그레이션 → `wrangler deploy`). 스테이징: `npm run build:client && npx wrangler deploy --env staging`.
5. **커스텀 도메인**을 붙인다. 방문자 수의 엣지 캐시(Cache API)는 `*.workers.dev`에서 동작하지 않는다(매 요청이 DO로 간다).
6. 스테이징에서 `npm run load` (위 결과 표에 기록, 합격 기준 미달이면 `ROOM_CAPACITY` 조정).
7. 성능 수동 확인: 부하 스크립트로 방 하나를 39명으로 채우고(`--rooms 1 --per-room 39 --base 9000 --duration 300`),
   저사양 안드로이드 크롬과 카카오톡 인앱 브라우저에서 `/play?room=p-9000&fps=1`을 연다. 왼쪽 위 FPS 오버레이가 40명 상태에서 **30fps 이상**인지 본다.
8. 운영: 신고 관리 페이지 `/admin/reports` (`ADMIN_TOKEN` 필요). 태운 원한 30일 뒤 영구 삭제는 cron(`0 18 * * *` UTC = 매일 03:00 KST).

# 사소한 원한의 서 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사소한 원한을 친구에게 링크로 보내고, 풀리면 실시간 픽셀 캠프파이어에서 태우며, 감사는 공유 자물쇠 벽에 잠그는 웹 사이트를 만든다.

**Architecture:** Cloudflare Worker 하나가 REST API(Hono), 서버 렌더링 링크 페이지, 정적 클라이언트 에셋을 서빙한다. 데이터는 D1에 둔다. 실시간 캠프파이어는 방 하나당 Durable Object 하나(WebSocket Hibernation)로 돌리고, Lobby DO가 방을 배정한다. 누적 방문자는 샤딩된 Counter DO로 센다. 클라이언트는 Vite + Phaser 3 픽셀 2D 게임이고, 한국어 텍스트 입력은 DOM 오버레이로 받는다.

**Tech Stack:** TypeScript 5, Wrangler 4, Hono 4, D1, Durable Objects, Vitest + `@cloudflare/vitest-pool-workers`, Vite 6, Phaser 3.80+, `ws`(부하 테스트), Playwright(스모크).

**Spec:** `docs/superpowers/specs/2026-12-03-sasohan-wonhan-design.md`

**프로젝트 루트:** `sasohan/` (아래 모든 경로는 이 루트 기준). 첫 태스크에서 spec과 이 plan을 `sasohan/docs/superpowers/`로 옮겨 함께 커밋한다.

## Global Constraints

- UI 문구는 모두 한국어. '워해머', '담마즈 크론', 드워프 공식 아트 등 외부 IP 이름·그림 사용 금지. 모든 스프라이트는 오리지널.
- 회원가입/로그인 없음. 신원은 기기 키 + 복구 코드.
- 원한 상태 흐름: `written → delivered → promised → resolved → burned` (+ `declined`). **풀림(resolve)은 작성자만**, **풀린 원한만 태울 수 있다**.
- 감사 상태 흐름: `sent → locked`. 감사는 태우지 않는다.
- 공개 여부: 원한은 태울 때 작성자가 선택, 감사는 작성할 때 선택. **기본값은 비공개**. 공개 문구는 표시 직전에 금칙어 필터를 한 번 더 거친다.
- 캠프파이어: 방당 정원 **40**(상수 `ROOM_CAPACITY`, 부하 테스트로 조정 가능). 위치 브로드캐스트 **100ms** 배치(10Hz). **자유 채팅 없음**, 이모트만 허용: `fire 🔥`, `angry 😤`, `pray 🙏`, `laugh 😂`, `cry 😭`.
- 모든 화면 상단에 누적 방문자 수: `지금까지 {N}명이 원한을 적으러 왔다` (N은 천 단위 콤마). 고유 사용자(신규 user 생성) 기준이고, 엣지 캐시는 5초.
- 캐릭터: `bird`(한복 입은 새), `mouse`(한복 입은 쥐). 한복 색 5종: 다홍 `#D94A3D`, 쪽빛 `#2F4F8F`, 송화 `#E8C547`, 연두 `#8DBF5A`, 분홍 `#E79BB0`.
- 글자 수(그래핌 단위, `Intl.Segmenter`): 원한 내용 ≤ 60, 풀리는 조건 ≤ 30, 감사 내용 ≤ 60, 별명 ≤ 12, 받는 사람 별명 ≤ 12.
- 한도: 사용자당 하루 작성(원한+감사) 20건. 같은 받는 사람 별명에게 미해결 원한 5건. IP당 하루 신규 사용자 10명. 신고 3건이면 자동 숨김.
- 태운 원한은 즉시 화면에서 사라지고, `burned_at`부터 30일 뒤 영구 삭제한다.
- 성능 목표: 링크 페이지 응답 본문 ≤ 100KB(게임 엔진 미포함). 클라이언트 초기 번들 + 스프라이트 ≤ 2MB. 방 40명에서 저사양 폰 30fps 이상.
- 실시간(DO)과 원한/감사 API(Worker+D1)는 서로 호출하지 않고 독립적으로 동작한다. 단, API → Room DO의 태우기 알림(`announceBurn`)은 예외로 하고, 실패해도 API 응답은 성공으로 처리한다(fire-and-forget).

## Review Focus

1. **카카오톡 인앱 브라우저에서 localStorage가 막히거나 비어 있는 경우**: 신원 생성이 실패하지 않아야 한다. 메모리에 키를 두고 진행하며, 복구 코드를 반드시 보여 준다. → Task 13 `identity.test.ts`
2. **작성자가 자기 링크를 열거나 수락하는 경우**: `delivered`로 바뀌거나 받는 사람으로 묶이면 안 된다. → Task 4·5
3. **수락 뒤 링크가 제3자에게 전달된 경우**: 제3자는 열람만 하고, 수락·거절·차단 버튼이 없으며 API는 403을 낸다. → Task 5·9
4. **두 탭에서 동시에 태우기**: 하나만 `burned`로 바뀌고, 다른 하나는 409를 받는다. 태우기 알림도 한 번만 간다. → Task 11
5. **네트워크가 끊기거나 DO가 hibernation에서 깨어날 때**: 끊긴 소켓의 아바타는 즉시 `leave`로 사라진다. 클라이언트는 새 티켓으로 재접속하고(백오프 0.5s→8s), 유령 아바타가 남지 않는다. → Task 11·16

---

### Task 1: 프로젝트 스캐폴드, D1 스키마, 공유 타입

**Files:**
- Create: `package.json`, `wrangler.jsonc`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`
- Create: `migrations/0001_init.sql`
- Create: `src/worker/index.ts`, `src/worker/env.ts`
- Create: `src/shared/types.ts`, `src/shared/limits.ts`
- Test: `test/health.test.ts`, `test/schema.test.ts`

**Interfaces:**
- Produces: `Env { DB: D1Database; ROOM: DurableObjectNamespace; LOBBY: DurableObjectNamespace; COUNTER: DurableObjectNamespace; ASSETS: Fetcher; TICKET_SECRET: string; ADMIN_TOKEN: string }`
- Produces (`src/shared/types.ts`): `Species = 'bird'|'mouse'`, `HanbokColor = 'dahong'|'jjok'|'songhwa'|'yeondu'|'bunhong'`, `GrudgeState = 'written'|'delivered'|'promised'|'declined'|'resolved'|'burned'`, `ThanksState = 'sent'|'locked'`, `Emote = 'fire'|'angry'|'pray'|'laugh'|'cry'`, `Grudge`, `Thanks`, `PublicUser { id; nickname; species; color }`
- Produces (`src/shared/limits.ts`): spec의 수치를 그대로 쓴 상수 `MAX_GRUDGE_LEN=60, MAX_COND_LEN=30, MAX_THANKS_LEN=60, MAX_NICK_LEN=12, DAILY_WRITE_LIMIT=20, OPEN_PER_RECIPIENT=5, DAILY_NEW_USERS_PER_IP=10, REPORT_HIDE_THRESHOLD=3, ROOM_CAPACITY=40, TICK_MS=100, PURGE_DAYS=30, COUNTER_SHARDS=8, COUNTER_CACHE_S=5`
- Produces: Hono 앱 `app`을 `src/worker/index.ts`에서 default export(`fetch`, `scheduled`)하고, DO 클래스 `CampfireRoom`, `Lobby`, `VisitorCounter`도 이 파일에서 export한다(이 태스크에서는 빈 스텁).

- [ ] **Step 1: 테스트 작성** — `GET /api/health`가 `200 {"ok":true}`를 반환한다. 마이그레이션 적용 후 `sqlite_master`에 `users, device_keys, grudges, thanks, blocks, reports, ip_daily` 테이블이 모두 있다.
- [ ] **Step 2: 실행해서 실패 확인** — `npx vitest run test/health.test.ts test/schema.test.ts` → FAIL
- [ ] **Step 3: 구현** — 스키마는 아래와 같다(인덱스 포함).
```sql
CREATE TABLE users(id TEXT PRIMARY KEY, nickname TEXT NOT NULL, species TEXT NOT NULL, color TEXT NOT NULL, recovery_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
CREATE TABLE device_keys(key_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id));
CREATE TABLE grudges(id TEXT PRIMARY KEY, author_id TEXT NOT NULL, recipient_nick TEXT NOT NULL, recipient_id TEXT, content TEXT NOT NULL, condition TEXT NOT NULL, state TEXT NOT NULL, burn_public INTEGER, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, burned_at INTEGER);
CREATE INDEX grudges_author ON grudges(author_id, state);
CREATE INDEX grudges_recipient ON grudges(recipient_id, state);
CREATE INDEX grudges_burned ON grudges(burned_at);
CREATE TABLE thanks(id TEXT PRIMARY KEY, author_id TEXT NOT NULL, recipient_nick TEXT NOT NULL, recipient_id TEXT, content TEXT NOT NULL, is_public INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, locked_at INTEGER);
CREATE INDEX thanks_wall ON thanks(state, locked_at);
CREATE TABLE blocks(blocker_id TEXT NOT NULL, blocked_id TEXT NOT NULL, PRIMARY KEY(blocker_id, blocked_id));
CREATE TABLE reports(target_type TEXT NOT NULL, target_id TEXT NOT NULL, reporter_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(target_type, target_id, reporter_id));
CREATE TABLE ip_daily(ip TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(ip, day));
```
  `wrangler.jsonc`에는 D1 바인딩 `DB`, DO 바인딩 3개(SQLite-backed migration `v1`), assets 디렉터리 `client/dist`(`not_found_handling: "single-page-application"`), cron `0 18 * * *`(KST 03:00)을 넣는다. `vitest.config.ts`는 `readD1Migrations`로 테스트마다 마이그레이션을 적용한다.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `git init` 후 `git commit -m "chore: scaffold worker, D1 schema, shared types"`

---

### Task 2: 신원(기기 키·복구 코드·인증 미들웨어)

**Files:**
- Create: `src/worker/identity/keys.ts`, `src/worker/identity/routes.ts`, `src/worker/identity/middleware.ts`
- Test: `test/identity.test.ts`

**Interfaces:**
- Produces: `hashKey(raw: string): Promise<string>` (SHA-256 hex), `newDeviceKey(): string` (32바이트 base64url), `newRecoveryCode(): string` (형식 `XXXX-XXXX-XXXX`, Crockford base32, `I L O U` 제외), `newId(len=16): string` (base62)
- Produces: 미들웨어 `requireUser` — 헤더 `Authorization: Device <key>`로 `c.get('user'): PublicUser`를 설정하고, 없거나 틀리면 401. `optionalUser`는 같은 동작에 실패를 허용한다.
- Produces (routes):
  - `POST /api/users {nickname, species, color}` → `201 {user: PublicUser, deviceKey, recoveryCode}` (복구 코드는 이 응답에서만 평문으로 나온다)
  - `POST /api/recover {code}` → `200 {user, deviceKey}` (새 device_keys 행 추가), 틀리면 404
  - `GET /api/me` → `{user}`
- Consumes: Task 3의 `validateNickname`. 이 태스크에서는 길이만 검사하는 임시 버전을 쓰고 Task 3에서 교체한다.

- [ ] **Step 1: 테스트 작성**
```ts
it('creates user and authenticates with device key', ...) // 201, then GET /api/me with key → same user.id
it('rejects species other than bird|mouse', ...)          // 400
it('rejects unknown hanbok color', ...)                    // 400
it('recovery code yields a second working device key', ...) // keys differ, both → same user.id
it('recovery code format', () => expect(newRecoveryCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/))
it('limits 10 new users per IP per day', ...)              // 11th with same CF-Connecting-IP → 429
it('stores only hashes', ...)                              // device_keys.key_hash !== raw key; users.recovery_hash !== code
```
- [ ] **Step 2: 실패 확인** — `npx vitest run test/identity.test.ts` → FAIL
- [ ] **Step 3: 구현** — 복구 코드는 하이픈을 빼고 대문자로 정규화한 뒤 해시한다. IP 한도는 `ip_daily`에 `INSERT ... ON CONFLICT DO UPDATE SET count=count+1 RETURNING count`로 센다(day = KST 날짜). 사용자를 만든 뒤 Task 8의 `bumpVisitors(env)`를 호출할 자리에 `// Task 8` 훅을 남겨 두고 Task 8에서 연결한다.
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: device-key identity with recovery code`

---

### Task 3: 텍스트 규칙(그래핌 길이·금칙어)

**Files:**
- Create: `src/worker/moderation/text.ts`, `src/worker/moderation/banned-words.ts`
- Test: `test/text.test.ts`

**Interfaces:**
- Produces: `graphemeLength(s: string): number`, `normalizeForFilter(s: string): string` (NFKC, 소문자, 공백·구두점·숫자 사이 끼움 제거), `containsBanned(s: string): boolean`, `validateText(s: string, max: number): {ok:true, value:string}|{ok:false, reason:'empty'|'too_long'|'banned'}` (앞뒤 공백 trim, 줄바꿈은 공백 하나로), `validateNickname(s)`(= `validateText(s, MAX_NICK_LEN)`)
- `banned-words.ts`: 욕설·혐오·성적 표현과 전화번호·주소 패턴의 초기 목록. 운영자가 파일을 수정해서 배포하는 방식이다.

- [ ] **Step 1: 테스트 작성**
```ts
expect(graphemeLength('머리끈👩‍👩‍👧')).toBe(4)
expect(validateText('a'.repeat(61), 60)).toEqual({ok:false, reason:'too_long'})
expect(validateText('   ', 60)).toEqual({ok:false, reason:'empty'})
expect(validateText('줄\n바꿈', 60)).toEqual({ok:true, value:'줄 바꿈'})
expect(containsBanned('시 1 발')).toBe(true)        // 띄어쓰기·숫자 끼움 우회
expect(containsBanned('010-1234-5678')).toBe(true)  // 개인정보 패턴
expect(containsBanned('머리끈 빌려줬는데 안 갚음')).toBe(false)
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현** — `Intl.Segmenter('ko', {granularity:'grapheme'})`를 쓴다. Task 2의 임시 닉네임 검사를 `validateNickname`으로 교체한다.
- [ ] **Step 4: 통과 확인** — `npx vitest run` 전체 → PASS
- [ ] **Step 5: 커밋** — `feat: grapheme limits and banned-word filter`

---

### Task 4: 원한 상태 기계(순수 함수)

**Files:**
- Create: `src/worker/grudges/state.ts`
- Test: `test/grudge-state.test.ts`

**Interfaces:**
- Produces: `type Role = 'author'|'recipient'|'stranger'` (stranger = 작성자가 아니고, recipient_id가 다른 사람으로 묶여 있음. recipient_id가 null이면 작성자가 아닌 모두가 '잠재 수신자' → `'recipient'`로 취급)
- Produces: `roleOf(g: Pick<Grudge,'author_id'|'recipient_id'>, userId: string|null): Role|'anon'`
- Produces: `type GrudgeAction = 'open'|'accept'|'decline'|'resolve'|'burn'|'delete'`
- Produces: `transition(g: Grudge, action: GrudgeAction, role: Role): {ok:true, next: GrudgeState, bindRecipient: boolean}|{ok:false, status: 403|409}`

| action | 허용 역할 | from | to |
|---|---|---|---|
| open | recipient | written | delivered (그 외 상태는 그대로, ok) |
| accept | recipient | written, delivered | promised, bindRecipient |
| decline | recipient | written, delivered | declined, bindRecipient |
| resolve | author | promised | resolved |
| burn | author | resolved | burned |
| delete | author | burned를 뺀 모든 상태 | (행 삭제) |

역할이 맞지 않으면 403, 상태가 맞지 않으면 409.

- [ ] **Step 1: 테스트 작성** — 표의 각 행을 허용 케이스로 하나씩, 그리고 다음 금지 케이스를 테스트한다:
```ts
expect(transition(g('written'), 'accept', 'author')).toEqual({ok:false, status:403})   // Review Focus 2
expect(transition(g('written'), 'open', 'author').ok).toBe(false)
expect(transition(g('promised'), 'accept', 'stranger')).toEqual({ok:false, status:403}) // Review Focus 3
expect(transition(g('promised'), 'burn', 'author')).toEqual({ok:false, status:409})     // 풀려야 태움
expect(transition(g('declined'), 'resolve', 'author')).toEqual({ok:false, status:409})
expect(transition(g('promised'), 'resolve', 'recipient')).toEqual({ok:false, status:403}) // 풀림은 작성자만
expect(transition(g('burned'), 'delete', 'author')).toEqual({ok:false, status:409})
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현** — 표를 데이터로 정의하고, 그 표를 조회해서 판정한다.
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: grudge state machine`

---

### Task 5: 원한 API(작성·조회·수락·거절·풀림·삭제·장부)

**Files:**
- Create: `src/worker/grudges/repo.ts`, `src/worker/grudges/routes.ts`, `src/worker/moderation/limits.ts`
- Test: `test/grudges-api.test.ts`

**Interfaces:**
- Consumes: `requireUser/optionalUser`(Task 2), `validateText`(Task 3), `transition/roleOf`(Task 4)
- Produces: `dailyWriteCount(db, userId): Promise<number>` (KST 오늘 생성된 grudges+thanks 합), `isBlocked(db, blockerId, blockedId): Promise<boolean>` (Task 7에서 blocks 테이블과 연결되며, 그 전에는 테이블 조회만 한다)
- Produces: `applyTransition(db, id, action, userId): Promise<Grudge>`. 조건부 `UPDATE grudges SET state=?, ... WHERE id=? AND state=?`를 실행하고, 영향받은 행이 0이면 409를 던진다(경쟁 조건 방지).
- Produces (routes, JSON):
  - `POST /api/grudges {recipientNick, content, condition}` → `201 {grudge, link: "/g/{id}"}`. 검증 실패는 `400 {reason}`, 하루 한도는 `429 {reason:'daily_limit'}`, 같은 별명에게 미해결 원한 5건 초과는 `429 {reason:'per_recipient_limit'}`
  - `GET /api/grudges/:id` (optionalUser) → `{grudge: GrudgeView, role}`. recipient 역할이 열면 `open` 전이를 적용한다. hidden이거나, 보는 사람이 작성자를 차단했으면 `404`
  - `POST /api/grudges/:id/accept | /decline | /resolve` → `{grudge}`
  - `DELETE /api/grudges/:id` → 204
  - `GET /api/ledger` → `{written: GrudgeView[], owed: GrudgeView[], thanksSent: ThanksView[], thanksReceived: ThanksView[]}` (`burned`는 제외)
- `GrudgeView` = `Grudge`에서 `author_id, recipient_id`를 빼고 `authorNick, authorSpecies, authorColor`를 더한 것

- [ ] **Step 1: 테스트 작성**
```ts
it('full happy path: create → open(delivered) → accept(promised) → resolve(resolved)')
it('author opening own link stays written')                         // Review Focus 2
it('first accepter is bound; third user gets role stranger and 403 on accept') // Review Focus 3
it('accepted grudge shows in recipient ledger.owed')
it('decline sets declined and author ledger shows it')
it('21st write in a day → 429 daily_limit')
it('6th unresolved grudge to same recipientNick → 429 per_recipient_limit')
it('content with banned word → 400 banned')
it('concurrent resolve twice → one 200, one 409')
it('delete by non-author → 403')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현** — grudge id는 `newId(16)`이고 링크 토큰을 겸한다.
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: grudge API and ledger`

---

### Task 6: 감사 API와 감사의 벽

**Files:**
- Create: `src/worker/thanks/repo.ts`, `src/worker/thanks/routes.ts`
- Test: `test/thanks-api.test.ts`

**Interfaces:**
- Consumes: Task 2·3, `dailyWriteCount`(Task 5)
- Produces:
  - `POST /api/thanks {recipientNick, content, isPublic}` → `201 {thanks, link:"/t/{id}"}` (`isPublic` 기본값 false)
  - `GET /api/thanks/:id` → `{thanks: ThanksView, role}`
  - `POST /api/thanks/:id/lock` (받는 사람. 작성자가 아닌 첫 사용자가 묶인다) → `{thanks}` (`state:'locked', locked_at`). 작성자가 호출하면 403, 이미 잠겼으면 409
  - `GET /api/wall?before=<locked_at>&limit=200` → `{locks: WallLock[], next: number|null}`, `Cache-Control: public, max-age=30`
  - `WallLock = {id, color: HanbokColor /* 작성자 한복 색 */, text: string|null, authorNick: string|null, lockedAt}`. 비공개이거나 표시 시점에 `containsBanned`이면 `text`와 `authorNick`은 null이다. `hidden`은 목록에서 빠진다.

- [ ] **Step 1: 테스트 작성**
```ts
it('lock by recipient puts it on wall; private → text null')
it('public lock shows text and authorNick')
it('public lock whose text now matches banned list → text null')  // 표시 직전 재필터
it('author cannot lock own thanks → 403')
it('wall pagination: 250 locks → first page 200, next = 200th lockedAt')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: thanks API and shared wall`

---

### Task 7: 차단·신고·자동 숨김·관리자

**Files:**
- Create: `src/worker/moderation/routes.ts`, `src/worker/admin/routes.ts`
- Test: `test/moderation.test.ts`

**Interfaces:**
- Produces:
  - `POST /api/blocks {grudgeId}` → 그 원한의 작성자를 차단한다(받는 사람 역할만 가능). 차단한 사람에게는 그 작성자의 원한·감사 링크가 404가 된다.
  - `POST /api/reports {type:'grudge'|'thanks', id}` → 신고는 (대상, 신고자)당 1회. 누적 `REPORT_HIDE_THRESHOLD`(3)에 도달하면 `hidden=1`
  - `GET /admin/reports` (헤더 `Authorization: Bearer ${ADMIN_TOKEN}`) → 신고된 항목 목록. `POST /admin/:type/:id/hide|unhide`, `DELETE /admin/:type/:id`. 토큰이 틀리면 401
- 관리 화면은 같은 경로의 HTML 한 장(인라인 JS)으로 만든다.

- [ ] **Step 1: 테스트 작성**
```ts
it('3 distinct reporters hide grudge; link → 404')
it('same reporter twice counts once')
it('blocked author link → 404 for blocker, 200 for others')
it('admin endpoints require token')
it('admin unhide restores')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: block, report, auto-hide, admin`

---

### Task 8: 누적 방문자 카운터

**Files:**
- Create: `src/worker/counter/visitor-counter.ts`, `src/worker/counter/routes.ts`
- Modify: `src/worker/identity/routes.ts` (Task 2의 `// Task 8` 훅)
- Test: `test/counter.test.ts`

**Interfaces:**
- Produces: DO `VisitorCounter`(SQLite storage에 `count` 저장). RPC `increment(): Promise<void>`, `get(): Promise<number>`
- Produces: `bumpVisitors(env): Promise<void>` — `COUNTER_SHARDS`(8)개 중 무작위 샤드 `idFromName('shard-'+n)`에 increment
- Produces: `getVisitorTotal(env, ctx): Promise<number>` — 8개 샤드 합계를 Cache API(키 `https://cache/visitors`)에 `COUNTER_CACHE_S`(5초) 캐시
- Produces: `GET /api/visitors` → `{total}`, `Cache-Control: public, max-age=5`
- Produces: `formatVisitors(n: number): string` → `지금까지 ${n.toLocaleString('ko-KR')}명이 원한을 적으러 왔다` (`src/shared/copy.ts`, 클라이언트와 공용)

- [ ] **Step 1: 테스트 작성**
```ts
it('3 user creations → total 3')
it('formatVisitors(128402) === "지금까지 128,402명이 원한을 적으러 왔다"')
it('recover does not increment')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현** — 사용자 생성 시 `ctx.waitUntil(bumpVisitors(env))`로 호출해서 응답을 지연시키지 않는다.
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: sharded visitor counter`

---

### Task 9: 링크 페이지 SSR(`/g/:id`, `/t/:id`)

**Files:**
- Create: `src/worker/pages/layout.ts`, `src/worker/pages/grudge-page.ts`, `src/worker/pages/thanks-page.ts`, `src/worker/pages/inline-client.ts`
- Test: `test/pages.test.ts`

**Interfaces:**
- Consumes: Task 5·6·7·8의 repo 함수(HTTP를 거치지 않고 직접 호출), `formatVisitors`
- Produces: `layout({title, ogTitle, ogDescription, body, visitors}): string` — 인라인 CSS, 상단 고정 바에 `formatVisitors(visitors)`를 표시하고, 웹폰트는 쓰지 않는다(시스템 폰트).
- OG 문구(고정):
  - 원한: `og:title` = `{작성자 별명}님이 당신에게 사소한 원한을 적었습니다`, `og:description` = `풀리는 조건: {condition}`
  - 감사: `og:title` = `{작성자 별명}님이 당신에게 사소한 감사를 보냈습니다`, `og:description` = `자물쇠를 잠가 주세요`
  - 숨김·차단·없음: `og:title` = `사소한 원한의 서`, 본문은 `이 장부는 찾을 수 없어요`, 상태 404
- 페이지는 역할(Task 4 `roleOf`)과 상태에 따라 버튼을 보여 준다:
  - recipient + written/delivered → `커피 사 줄게(수락)` 버튼(조건 문구가 그대로 들어감), `억울함`, `차단`, `신고`
  - author + promised → `받았음 (풀어 주기)`. author + resolved → `같이 태우러 가기` (→ `/play?room=g-{id}`). author의 모든 미완료 상태 → `친구에게 다시 알리기`(Web Share API, 안 되면 링크 복사)
  - recipient + resolved → `같이 태우러 가기`
  - stranger → 버튼 없이 상태만 표시(Review Focus 3)
- `inline-client.ts`: 2KB 이하 인라인 스크립트다. localStorage의 `sasohan.key`를 읽고, 없으면 별명·캐릭터(새/쥐)·한복 색을 받는 작은 폼을 띄운 뒤 `POST /api/users`를 호출한다. 이어서 복구 코드를 보여 주고 버튼 액션 API를 호출한 다음 페이지를 새로 고친다. localStorage 접근은 try/catch로 감싸고, 실패하면 메모리에 저장한다.

- [ ] **Step 1: 테스트 작성**
```ts
it('GET /g/:id returns HTML with exact og:title and condition description')
it('response body < 100*1024 bytes and contains no "phaser"')
it('top bar shows formatVisitors(total)')
it('stranger view has no accept/decline/block buttons')       // Review Focus 3
it('author+resolved view links to /play?room=g-{id}')
it('hidden grudge → 404 with generic og:title')
it('user text is HTML-escaped (content "<script>" rendered as text)')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현** — 템플릿 리터럴과 `escapeHtml`을 쓰고, 프레임워크는 쓰지 않는다.
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: lightweight SSR link pages with Kakao OG`

---

### Task 10: 캠프파이어 로비와 입장 티켓

**Files:**
- Create: `src/worker/campfire/lobby.ts`, `src/worker/campfire/ticket.ts`, `src/worker/campfire/routes.ts`
- Test: `test/lobby.test.ts`

**Interfaces:**
- Produces: `signTicket(secret, payload: TicketPayload): Promise<string>`, `verifyTicket(secret, token): Promise<TicketPayload|null>` (HMAC-SHA256, 만료 60초). `TicketPayload = {uid, nick, species, color, room, exp}`
- Produces: DO `Lobby`(단일 인스턴스 `idFromName('lobby')`). RPC:
  - `assign(): Promise<string>` → 공용 방 `p-{n}` 중 `count < ROOM_CAPACITY`인 가장 낮은 n. 모두 찼으면 n+1
  - `report(room: string, count: number): Promise<void>` → 방이 인원 변화를 알린다(`p-` 방만 기록)
- Produces: `POST /api/campfire/join {room?: string}` (requireUser) → `{room, ticket, wsUrl: "/ws/campfire/{room}?t={ticket}"}`
  - `room` 생략 → `Lobby.assign()`
  - `room = "g-{grudgeId}"` → 요청자가 그 원한의 작성자이거나 묶인 받는 사람이고 상태가 `resolved`일 때만 허용, 아니면 403(같이 태우기 전용 방이라 로비 목록에 없음)
  - 그 외 형식 → 400

- [ ] **Step 1: 테스트 작성**
```ts
it('assign returns p-0, then p-1 after p-0 reports 40')
it('assign returns p-0 again after p-0 reports 39')
it('g-room join allowed for author and bound recipient of resolved grudge only')
it('ticket expires after 60s and tampered ticket fails')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: campfire lobby and join tickets`

---

### Task 11: 캠프파이어 방 DO(WebSocket)와 태우기

**Files:**
- Create: `src/worker/campfire/room.ts`, `src/shared/protocol.ts`
- Modify: `src/worker/grudges/routes.ts` (태우기 라우트 추가)
- Test: `test/room.test.ts`, `test/burn.test.ts`

**Interfaces:**
- Produces (`src/shared/protocol.ts`, JSON):
  - C→S: `{t:'mv', x:number, y:number}`, `{t:'emo', e:Emote}`
  - S→C: `{t:'init', you:string, peers:Peer[], fire:number}`, `{t:'join', p:Peer}`, `{t:'leave', id}`, `{t:'st', ps:[id,x,y][]}`, `{t:'emo', id, e}`, `{t:'burned', fire:number, text:string|null, cond:string|null, nick:string|null}`, `{t:'full'}`
  - `Peer = {id, nick, species, color, x, y}`. 맵 크기는 `MAP_W=640, MAP_H=360`이고 좌표는 그 범위로 clamp한다.
- Produces: DO `CampfireRoom`
  - `fetch` WebSocket 업그레이드 → `verifyTicket`이 실패하거나 `ticket.room`이 방 이름과 다르면 401, 인원 ≥ `ROOM_CAPACITY`면 `{t:'full'}`를 보내고 닫는다. 같은 uid가 다시 접속하면 이전 소켓을 닫는다.
  - Hibernation API(`ctx.acceptWebSocket`, `serializeAttachment`에 Peer 저장)
  - `mv`를 받으면 위치만 갱신하고 dirty로 표시한다. dirty면 `setAlarm(now+TICK_MS)`, 알람에서 바뀐 위치만 `st`로 한 번에 브로드캐스트한다.
  - 소켓당 `mv` > 20/s, `emo` > 2/s는 버린다. 알 수 없는 메시지와 잘못된 `e`도 버린다(채팅 경로 없음).
  - `webSocketClose/Error` → `leave` 브로드캐스트. `p-` 방이면 `Lobby.report`(인원이 바뀔 때마다, 500ms 쓰로틀)
  - RPC `announceBurn(b: {text, cond, nick}|null): Promise<void>` → `fire` 레벨 +1(최대 10, 60초마다 1씩 감소), `burned` 브로드캐스트
- Produces: `POST /api/grudges/:id/burn {public:boolean, room:string}` → `applyTransition(..., 'burn')`로 `burn_public, burned_at`을 저장한 뒤 `ctx.waitUntil(ROOM.get(idFromName(room)).announceBurn(public ? {text: content, cond: condition, nick: authorNick} : null))`. 공개라도 `containsBanned`이면 null로 보낸다.

- [ ] **Step 1: 테스트 작성**
```ts
it('two clients: B receives join(A), then st containing A position after mv') // ≤ 2 ticks
it('41st client receives full and is closed')
it('close of A → B receives leave(A)')                           // Review Focus 5
it('reconnect with same uid closes old socket, peers see one A')  // Review Focus 5
it('unknown message type {t:"chat"} is ignored, nothing broadcast')
it('mv out of bounds is clamped to 640x360')
it('burn: resolved grudge → 200, room receives burned with text when public')
it('burn private → burned with text null')
it('double burn concurrently → one 200, one 409, room receives exactly one burned') // Review Focus 4
it('burn of promised grudge → 409')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: realtime campfire room and burning`

---

### Task 12: 태운 원한 30일 뒤 삭제(cron)

**Files:**
- Create: `src/worker/cron/purge.ts`
- Modify: `src/worker/index.ts` (`scheduled`)
- Test: `test/purge.test.ts`

**Interfaces:**
- Produces: `purgeBurned(db, now: number): Promise<number>` → `burned_at < now - PURGE_DAYS*86400_000`인 grudges와 그에 딸린 reports를 삭제하고, 삭제한 수를 반환한다. `ip_daily`에서 2일 지난 행도 함께 삭제한다.

- [ ] **Step 1: 테스트 작성** — 29일 전 태운 원한은 남고, 31일 전 태운 원한은 삭제되며 반환값은 1이다.
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: purge burned grudges after 30 days`

---

### Task 13: 클라이언트 골격·신원 저장·온보딩

**Files:**
- Create: `client/package.json`(또는 루트 workspace), `client/vite.config.ts`, `client/index.html`, `client/src/main.ts`
- Create: `client/src/identity.ts`, `client/src/api.ts`, `client/src/ui/top-bar.ts`, `client/src/ui/onboarding.ts`, `client/src/ui/router.ts`
- Test: `client/test/identity.test.ts`, `client/test/api.test.ts`

**Interfaces:**
- Consumes: Task 2 API, Task 8 `formatVisitors`(`src/shared/copy.ts`를 경로 별칭 `@shared`로 import)
- Produces: `createIdentityStore(storage: Storage|null): {get(): string|null; set(k: string): void; persisted: boolean}` — storage 접근이 throw하거나 null이면 메모리에 저장하고 `persisted=false`
- Produces: `api` 객체. `api.createUser(...)`, `api.recover(code)`, `api.me()`, `api.ledger()`, `api.createGrudge(...)`, `api.resolve(id)`, `api.burn(id, public, room)`, `api.createThanks(...)`, `api.wall(before?)`, `api.joinCampfire(room?)`, `api.visitors()`. 모든 요청에 `Authorization: Device <key>`를 붙이고, 에러는 `ApiError{status, reason}`로 던진다.
- Produces: 라우트 `/play`(캠프파이어), `/ledger`(서고), `/wall`(감사의 난간), `/start`(온보딩). 상단 바는 모든 라우트에서 `formatVisitors`로 30초마다 갱신하고, 상단 네비게이션은 `서고 · 캠프파이어 · 감사의 난간`이다.
- 온보딩: 별명 입력 → 새/쥐 선택(Task 14 스프라이트 미리보기) → 한복 색 5종 선택 → 생성 → **복구 코드 화면**(`이 코드를 적어 두면 다른 폰에서도 장부를 이어 쓸 수 있어요`, 복사 버튼). `persisted=false`면 `이 브라우저는 장부를 기억하지 못할 수 있어요. 복구 코드를 꼭 저장하세요`를 강조해서 보여 준다. `복구 코드로 이어하기` 링크도 둔다.

- [ ] **Step 1: 테스트 작성**
```ts
it('storage that throws on getItem → memory fallback, persisted=false')   // Review Focus 1
it('null storage → memory fallback')
it('api attaches Device header and maps 429 body to ApiError{status:429, reason:"daily_limit"}')
```
- [ ] **Step 2: 실패 확인** — `npx vitest run --project client` → FAIL
- [ ] **Step 3: 구현** — UI는 DOM과 작은 CSS로 만든다(프레임워크 없음). Phaser는 `/play`와 `/wall` 진입 때만 동적 import해서 초기 번들에서 뺀다.
- [ ] **Step 4: 통과 확인** → PASS. `npx vite build` 결과에서 진입 청크(Phaser 제외) ≤ 50KB gzip인지 확인한다.
- [ ] **Step 5: 커밋** — `feat: client shell, identity store, onboarding`

---

### Task 14: 픽셀 스프라이트(한복 새·한복 쥐)와 팔레트 교체

**Files:**
- Create: `scripts/gen-sprites.ts`, `client/public/sprites/*.png`(생성물 커밋)
- Create: `client/src/game/palette.ts`
- Test: `client/test/palette.test.ts`, `test/sprites.test.ts`

**Interfaces:**
- Produces (`gen-sprites.ts`, `npm run sprites`): 픽셀 배열 정의를 PNG로 내보낸다(`pngjs`).
  - `bird.png`, `mouse.png`: 프레임 32×32, 시트 128×64. 행 0은 idle 2프레임, 행 1은 걷기 4프레임(오른쪽 방향, 왼쪽은 flipX). 한복 영역은 키 색 `#FF00FF`(본색)와 `#B000B0`(그림자)로 칠한다.
  - `campfire.png`(48×48, 4프레임 불꽃), `lock.png`(12×12, 한복 영역 키 색 동일), `bg-campfire.png`(640×360), `bg-wall.png`(640×360, 난간), `emotes.png`(16×16 × 5, 순서 `fire, angry, pray, laugh, cry`)
- Produces: `recolor(img: ImageData, color: HanbokColor): ImageData` — 키 색 두 개를 해당 한복 색과 그 색의 72% 밝기 그림자로 바꾼다. `HANBOK_HEX` 맵은 Global Constraints의 hex 값을 쓴다.
- 디자인 방향(오리지널): 동글동글한 SD 비율. 새는 부리와 날개 끝이 저고리 소매 밖으로 나오고, 쥐는 둥근 귀와 꼬리가 보이게 한다. 두 캐릭터 모두 저고리에 고름을 단다.

- [ ] **Step 1: 테스트 작성**
```ts
it('recolor maps #FF00FF → #D94A3D for dahong and leaves other pixels unchanged')
it('generated bird.png and mouse.png are 128x64 (4 cols x 2 rows of 32px)')
it('total size of client/public/sprites < 300KB')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현** — 시트 레이아웃은 4열×2행(128×64)이다. 행 0에는 idle 2프레임을 두고 나머지 두 칸은 비운다.
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: original hanbok bird/mouse pixel sprites`

---

### Task 15: 원한의 서고(작성·장부·공유·풀림)

**Files:**
- Create: `client/src/ui/ledger.ts`, `client/src/ui/write-grudge.ts`, `client/src/ui/write-thanks.ts`, `client/src/ui/share.ts`
- Test: `client/test/ledger.test.ts` (jsdom)

**Interfaces:**
- Consumes: `api`(Task 13), 링크 경로(Task 5·6)
- Produces: `/ledger` 화면. 탭은 `내가 적은 원한 · 갚을 원한 · 보낸 감사 · 받은 감사`
  - 원한 작성 폼: `누구에게?`(별명), `무슨 일?`(최대 60자, 남은 글자 수 표시), `뭘 받으면 풀릴까?`(최대 30자, placeholder `커피 한 잔이면 맘이 풀릴 듯`). 저장 후 공유 시트를 연다(`navigator.share`, 안 되면 링크 복사 + `카톡에 붙여 넣어 보내세요`).
  - 감사 작성 폼: `누구에게?`, `뭐가 고마웠어?`(최대 60자), `벽에 내용도 공개할래?` 토글(기본 꺼짐)
  - 상태 라벨: written `보냄`, delivered `친구가 봤어요`, promised `갚겠대요!`, declined `억울하대요`, resolved `풀림 — 태우러 가요`
  - promised 카드에는 `받았음 (풀어 주기)`, resolved 카드에는 `캠프파이어에서 태우기`가 있다. 태우기 버튼은 공개 여부 선택 모달(`내용도 보여 줄래?` 기본 아니요)을 띄운 뒤 `/play?burn={id}&public=0|1`로 이동한다.
  - 429/400 reason은 각각 `오늘은 원한을 그만 적어요 (하루 20개)`, `같은 친구에게 풀리지 않은 원한이 5개예요`, `너무 길어요`, `그 말은 쓸 수 없어요`로 보여 준다.

- [ ] **Step 1: 테스트 작성**
```ts
it('counts graphemes and disables submit over 60')
it('renders state labels for each GrudgeState')
it('burn modal defaults to private and navigates to /play?burn=ID&public=0')
it('maps reason daily_limit to Korean message')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: ledger UI for grudges and thanks`

---

### Task 16: 캠프파이어 씬(실시간·보간·이모트·태우기 연출)

**Files:**
- Create: `client/src/net/campfire-client.ts`, `client/src/game/interp.ts`, `client/src/game/campfire-scene.ts`
- Test: `client/test/campfire-client.test.ts`, `client/test/interp.test.ts`

**Interfaces:**
- Consumes: `protocol.ts`(Task 11), `api.joinCampfire`, `api.burn`(Task 13), `recolor`(Task 14)
- Produces: `class CampfireClient` — `connect(room?: string)`, 이벤트 `on('init'|'join'|'leave'|'st'|'emo'|'burned'|'status', cb)`, `move(x,y)`(내부 100ms 쓰로틀), `emote(e)`. 끊기면 `api.joinCampfire(sameRoom)`으로 새 티켓을 받아 재접속한다(백오프 0.5→1→2→4→8s, 상한 8s). 재접속하면 peers 맵을 `init`으로 통째로 교체한다. `full`을 받으면 room 없이 다시 join한다(공용 방에 한함).
- Produces: `interpolate(samples: {t,x,y}[], renderT: number): {x,y}` — 렌더 시각 = 현재 − 150ms. 두 샘플 사이는 선형 보간하고, 샘플이 부족하면 마지막 값을 쓴다.
- 씬: 배경 `bg-campfire`, 중앙 불꽃(`fire` 레벨 0~10에 따라 스케일 1.0~2.0), 방향키·WASD·탭 이동(탭은 목표점까지 걷기). 하단에 이모트 버튼 5개, 아바타 위에 별명을 표시한다. 상단 바 아래에 `이 불 앞에 {n}명` 표시.
- `/play?burn={id}&public=0|1`로 들어오면 접속(`room`은 `g-{id}` 진입이면 그 방, 아니면 공용) 후 `api.burn(id, public, room)`을 호출한다. 응답이 오면 내 아바타 위치에서 불꽃으로 종이가 날아가는 연출을 보여 준다. 서버의 `burned` 이벤트는 모든 사람에게 토스트로 표시된다: 공개면 `🔥 {nick}님이 '{text}' 원한을 태웠습니다 ({cond}로 해결)`, 비공개면 `🔥 누군가 사소한 원한 하나를 태웠습니다`
- 성능: 같은 방 40명 기준으로 텍스처는 캐릭터×색(10개)만 만들고 공유한다. 별명 텍스트는 비트맵 폰트 대신 `Text`를 캐시해서 재사용한다.

- [ ] **Step 1: 테스트 작성**
```ts
it('interpolate halfway between samples at t=150ms behind')
it('move() called 50 times in 1s sends ≤ 10 mv messages')
it('on socket close, reconnects with fresh ticket and backoff 500ms then 1000ms') // Review Focus 5 (fake timers, mock WS)
it('init after reconnect replaces peers (no ghost from before)')               // Review Focus 5
it('full → rejoin without room')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: campfire scene with interpolation, emotes, burn effect`

---

### Task 17: 감사의 난간 씬

**Files:**
- Create: `client/src/game/wall-scene.ts`, `client/src/game/wall-layout.ts`
- Test: `client/test/wall-layout.test.ts`

**Interfaces:**
- Consumes: `api.wall`(Task 6), `recolor`(Task 14)
- Produces: `layoutLocks(n: number, wallW: number): {x,y}[]` — 난간 위 12×12 자물쇠를 결정적인 의사난수(id 해시 기반 지터 ±3px)로 빽빽하게 배치한다. 같은 id는 항상 같은 자리에 놓인다.
- 씬: 좌우로 스크롤하는 난간. 아래로 스크롤하면 `before` 커서로 다음 페이지를 불러온다. 자물쇠를 탭하면 공개 문구와 별명을 말풍선으로 보여 주고, 비공개면 `잠긴 감사`라고 표시한다. 내가 보냈거나 받은 자물쇠는 반짝임 효과로 강조한다(`api.ledger` 결과의 id와 대조).

- [ ] **Step 1: 테스트 작성**
```ts
it('layoutLocks is deterministic for same ids')
it('no two locks overlap more than 50%')
```
- [ ] **Step 2: 실패 확인** → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `feat: shared gratitude wall scene`

---

### Task 18: 부하 테스트·성능 확인·배포

**Files:**
- Create: `scripts/load-campfire.ts`, `scripts/check-budgets.ts`, `e2e/smoke.spec.ts`, `README.md`
- Modify: `package.json` (스크립트 `deploy`, `load`, `budgets`, `e2e`)

**Interfaces:**
- Produces: `npm run load -- --url <ws base> --rooms 25 --per-room 40 --duration 60` — 1,000개의 가짜 클라이언트가 초당 5회 `mv`를 보낸다. 측정하는 것은 `st` 수신 간격 p95, 연결 실패율, `full` 수신 수다.
- 합격 기준: `st` 간격 p95 ≤ 250ms, 연결 실패율 < 1%. 초과하면 `ROOM_CAPACITY`를 낮추는 방향으로 조정하고 결과를 README에 기록한다.
- Produces: `npm run budgets` — `client/dist`의 진입 청크 ≤ 50KB gzip, 전체 + 스프라이트 ≤ 2MB, 링크 페이지 샘플 응답 ≤ 100KB. 하나라도 넘으면 exit 1.
- Produces: `e2e/smoke.spec.ts`(Playwright, `wrangler dev` 대상). 사용자 A가 온보딩 → 원한 작성 → 링크 획득. B 컨텍스트가 링크를 열고 수락. A가 풀기 → 태우기(공개). B가 캠프파이어 공용 방에서 토스트 문구를 확인한다(같은 방이 되도록 둘 다 `g-` 방으로 진입).
- 성능 수동 확인(README 체크리스트): 저사양 안드로이드 크롬과 카카오톡 인앱 브라우저에서 방 40명(부하 스크립트로 채움) 상태로 30fps 이상인지 Phaser FPS 오버레이로 확인한다.

- [ ] **Step 1:** e2e 스모크 작성 → `npm run e2e` 실패 확인
- [ ] **Step 2:** 남은 연결 부위를 고쳐서 스모크 통과
- [ ] **Step 3:** `npm run budgets` → PASS
- [ ] **Step 4:** 스테이징(`wrangler deploy --env staging`)에 `npm run load` 실행 → 합격 기준 충족, 결과를 README에 기록
- [ ] **Step 5:** 커밋 — `chore: load test, budgets, smoke e2e, deploy config`

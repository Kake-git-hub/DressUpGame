# ホーム画面のアイコンのバッジ（新着の知らせ）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** おてがみ・ハート・コラボ・服や写真ができた のどれかが「まだ見ていない」間、ホーム画面のアイコンに 1 を付け、印が無いときに来たら、通知を 1 件だけ出す。

**Architecture:** サーバー（`tools/cloud`）が「まだ見ていない」を数える `noticesOf` と、印が無いときだけ送る `pushIfQuiet` を持ち、送る本体は `CoreDeps.push`（本物は `functions/src/push.ts` の FCM）。アプリは Service Worker を `injectManifest` の `src/sw.ts` に作り直して知らせを受け、`src/notify/push.ts` がバッジ・宛先を扱う。どちらも memo-note（usefulapp）の `src/notify/`・`src/sw.ts`・`functions/src/push.ts` を下敷きにする。

**Tech Stack:** React 19 + TypeScript strict、vite-plugin-pwa（injectManifest）+ Workbox 7.4、Firebase JS SDK 13（`firebase/messaging`）、firebase-admin（`firebase-admin/messaging`）、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-19-badge-push-design.md`（必ず一緒に読む）。下敷き: `/home/user/memo-note/src/notify/push.ts`・`swHandlers.ts`・`push.test.ts`・`swHandlers.test.ts`・`src/sw.ts`・`functions/src/push.ts`・`tests/functions/push.test.ts`。

## Global Constraints

- 通知の題名（固定）: `あたらしい おしらせが あるよ`。本文なし・`silent: true`・`tag: 'n'`。だれから・何が、は載せない。
- バッジは数の 1（`setAppBadge(1)`）。点（引数なし）は使わない。
- 送る中身: `{ data: { badge: '1' } }`、`webpush.headers: { Urgency: 'high', TTL: '86400' }`。
- 消す宛先の答え: `messaging/registration-token-not-registered`・`messaging/invalid-argument`。
- 送るのは「送った」印（`UserDoc.pushed`）が無く、まだ見ていない が 1 つ以上あるときだけ。送ったら印を立て、`notices` が全部 false を返したら外す。
- さがしもの（`job.hunt`）の仕事は、数えない・送らない。
- 古い記録: `PlazaDoc.heartsSeen` が無ければ `hearts` と同じ（見た）とみなす。`CollabDoc.joinedSeen` が無い joined は「まだ見ていない」とする（コラボは 7 日で終わるので、載せたあとの印は、すぐに片づく）。
- Firestore の決まり（アプリからは何も読み書きさせない）は変えない。宛先も op を通す。
- `tools/cloud` に Firebase の部品を import しない。
- 版: `APP_VERSION = '0.97.0'`、`SERVER_API = 34`（`NOTICE_API = 34`）。
- 画面の言葉は、ひらがな中心のいまの調子に合わせる（スイッチ「🔔 おしらせを うけとる」、許可された「おしらせを うけとるよ」、断られた「たんまつの せっていで、つうちを オンに してね」、iPhone の Safari「ホームがめんに おいてから、ひらいてね」、ほか「この たんまつでは つかえないよ」）。
- base は `/DressUpGame/`。通知を押して開く先も `/DressUpGame/`。

## Review Focus

1. **更新の動き**: Service Worker を作り直したあと、前の版（自動の generateSW）が入っている端末で開くと、幕 → 入れ替え → 読み込み直し、が今までどおり起きる。素材のキャッシュ名 `content-manifest`・`content-files` は同じ名前のまま（端末の分を捨てない）。→ Task 5 のビルド確かめと E2E。
2. **VAPID 鍵が空**: 鍵が届くまで `vapidKey` は空。オンを押すと、許可の確認を出したあと「この たんまつでは つかえないよ」になり、宛先は書かれない（投げない）。→ Task 6 のテスト。
3. **古いサーバー**: 新しいアプリが `SERVER_API < 34` のサーバーにつないだとき、`notices` は「全部 false・rooms 空」、`pushOn` は `unsupported` 扱いで、画面は落ちない。→ Task 6 のテスト。
4. **ログアウト・利用者の入れ替わり**: ログアウトの前に、その端末の宛先を消す。消せなくてもログアウトは進む。→ Task 7 のテスト。
5. **知らない ひろば**: 別の端末で入った フレンドひろば の あいことば が `notices.rooms` で届き、端末の一覧（`dressup_plaza_rooms`、最大 10）に足される。消えた ひろば は返らない。→ Task 2・Task 7 のテスト。

---

## File Structure

| ファイル | 役目 |
|---|---|
| `tools/cloud/store.ts`（変更） | `PushTargetDoc`、`UserDoc.pushed`、`PlazaDoc.heartsSeen`、`CollabDoc.joinedSeen`、店の口 4 つ |
| `tools/cloud/memoryStore.ts`・`functions/src/firestoreStore.ts`（変更） | 店の口の実装 |
| `tools/cloud/notices.ts`（新規） | `noticesOf`・`pushIfQuiet`・`noticesCall`・`markHeartsSeen`・宛先の op |
| `tools/cloud/studioCore.ts`（変更） | `CoreDeps.push`、送る所（仕事が終わった・コラボ参加）、`joinedSeen` |
| `tools/cloud/plazaChat.ts`・`tools/cloud/plaza.ts`（変更） | 送る所（おてがみ・ハート）、`heartsSeen` |
| `tools/cloud/api.ts`（変更） | op `pushOn`・`pushOff`・`pushState`・`notices` |
| `src/cloud/wire.ts`（変更） | `SERVER_API = 34`・`NOTICE_API`・`WireNotices` |
| `functions/src/push.ts`（新規）・`functions/src/index.ts`（変更） | FCM で送る本体、`coreDeps` に `push` |
| `src/sw.ts`（新規）・`src/notify/swHandlers.ts`（新規）・`tsconfig.sw.json`（新規）・`vite.config.ts`・`tsconfig.json`（変更） | Service Worker |
| `src/notify/push.ts`（新規） | バッジ・宛先（アプリ側） |
| `src/cloud/backend.ts`・`remoteBackend.ts`・`fakeBackend.ts`・`firebaseTransport.ts`・`firebaseConfig.ts`（変更） | `notices`・`pushOn`・`pushOff`・`pushState`・`pushToken` |
| `src/notify/useNotices.ts`（新規）・`src/App.tsx`・`src/home/HomeScreen.tsx`・`src/appStudio/Account.tsx`（変更） | 画面 |

---

### Task 1: 店に、宛先と「見た」の印を足す

**Files:**
- Modify: `tools/cloud/store.ts`, `tools/cloud/memoryStore.ts`, `functions/src/firestoreStore.ts`
- Test: `tools/cloud/memoryStore.test.ts`, `functions/test/adapters.emu.ts`

**Interfaces:**
- Produces:
  - `interface PushTargetDoc { deviceId: string; token: string; createdAt: number }`（Firestore: `pushTargets/{uid}/devices/{deviceId}`）
  - `UserDoc.pushed?: true`、`PlazaDoc.heartsSeen?: number`、`CollabDoc.joinedSeen?: true`
  - `CloudStore.putPushTarget(uid: string, target: PushTargetDoc): Promise<void>`（同じ deviceId は上書き）
  - `CloudStore.deletePushTarget(uid: string, deviceId: string): Promise<void>`（無くても失敗しない）
  - `CloudStore.listPushTargets(uid: string): Promise<PushTargetDoc[]>`
  - `CloudStore.setUserPushed(uid: string, pushed: boolean): Promise<void>`（false は項目を消す。利用者が無ければ何もしない）
  - `CloudStore.seeHearts(uid: string, room?: string): Promise<void>`（そのドールの `heartsSeen = hearts ?? 0`。ドールが無ければ何もしない）
  - 既存の `updateCollab` で `joinedSeen` を書く（口は足さない）

- [ ] **Step 1: 失敗するテストを書く**（`memoryStore.test.ts` に `describe('push targets')`）
  - `putPushTarget('u1', {deviceId:'d1', token:'t1', createdAt:1})` を 2 回（2 回めは token `t2`）→ `listPushTargets('u1')` が `[{deviceId:'d1', token:'t2', createdAt:…}]`。
  - `deletePushTarget('u1','d1')` → 空。無い deviceId でも投げない。
  - `setUserPushed('u1', true)` → `getUser('u1')?.pushed === true`、`false` → `pushed` が `undefined`。
  - `putPlaza({…hearts: 3})`・`seeHearts(uid)` → `getPlaza(uid)?.heartsSeen === 3`。room 付きも同じ。
- [ ] **Step 2: 走らせて失敗を見る** — `npx vitest run tools/cloud/memoryStore.test.ts` → 口が無くて FAIL。
- [ ] **Step 3: 型と `MemoryStore` を実装**（コレクションは uid → deviceId の Map）。
- [ ] **Step 4: `FirestoreStore` を実装**（`seeHearts` は `plazaAll(room)` のドールの文書をトランザクションで読んで写す。`setUserPushed(false)` は `FieldValue.delete()`）。`functions/test/adapters.emu.ts` に Step 1 と同じ確かめを足す。
- [ ] **Step 5: 通す** — `npx vitest run tools/cloud/memoryStore.test.ts` → PASS、`npx tsc -b` → エラーなし。エミュレーターが使えれば `npm run firebase:test` も。
- [ ] **Step 6: コミット**（`git commit -m "店: 知らせの宛先と、見た の印"`）

### Task 2: 「まだ見ていない」を数える・宛先の op

**Files:**
- Create: `tools/cloud/notices.ts`, `tools/cloud/notices.test.ts`
- Modify: `tools/cloud/api.ts`, `src/cloud/wire.ts`

**Interfaces:**
- Consumes: Task 1 の店の口。
- Produces:
  - `src/cloud/wire.ts`: `SERVER_API = 34`、`NOTICE_API = 34`（版の説明の行に「34 = 新着の知らせ（op: pushOn・pushOff・pushState・notices）。v0.97.0」）、`interface WireNotices { mail: boolean; hearts: boolean; collab: boolean; arrivals: boolean; rooms: string[] }`
  - `noticesOf(deps: CoreDeps, uid: string): Promise<WireNotices>`
    - mail: `listMailboxesOf(uid, 50)` の `unread` の値の合計 > 0
    - hearts: `getPlaza(uid)` と、`user.plazaRooms` の各 `getPlaza(uid, room)` のどれかで `(hearts ?? 0) > (heartsSeen ?? hearts ?? 0)`
    - collab: `user.collab` の CollabDoc が `status === 'joined' && !joinedSeen`
    - arrivals: `listJobs(uid)` に `done && !seen && !hunt` がある
    - rooms: おてがみの箱の `room` と `user.plazaRooms` を合わせ、`getRoom` で今もある分だけ（重ならない・10 個まで）
  - `noticesCall(deps, uid): Promise<WireNotices>` = `noticesOf` して、全部 false なら `setUserPushed(uid, false)`
  - `pushOn(deps, uid, input: { deviceId: string; token: string }): Promise<void>`、`pushOff(deps, uid, deviceId: string): Promise<void>`、`pushState(deps, uid, deviceId: string): Promise<{ on: boolean }>`
  - api.ts の op: `pushOn`（`deviceId` は `str(d.deviceId, 64)`、`token` は `str(d.token, 4096)`）→ `{ ok: true }`、`pushOff` → `{ ok: true }`、`pushState` → `{ on }`、`notices` → `WireNotices`

- [ ] **Step 1: 失敗するテストを書く**（`notices.test.ts`。いまの `plazaChat.test.ts` の deps の作り方をまねる）
  - `noticesOf` が何も無い利用者で `{mail:false, hearts:false, collab:false, arrivals:false, rooms:[]}`。
  - 相手から `mailSend` したあと `mail: true`・`rooms` にその あいことば。`mailRead` で `mail: false`。
  - `hearts: 5, heartsSeen: 5` → false、`hearts: 6, heartsSeen: 5` → true、`hearts: 6`（heartsSeen 無し）→ false。
  - `done: true, seen: false` の仕事 → `arrivals: true`。`hunt` 付きなら false。`ackJob` のあと false。
  - `user.collab` が joined・`joinedSeen` 無し → `collab: true`。
  - `deleteRoom` した ひろば は `rooms` に出ない。
  - `noticesCall` が全部 false のとき `pushed` を外す、1 つでも true なら外さない。
  - `handleCall(deps, uid, {op:'pushOn', deviceId:'d', token:'t'})` → `listPushTargets` に 1 件。`pushState` → `{on:true}`、`pushOff` → `{on:false}`。
- [ ] **Step 2: 走らせて失敗を見る** — `npx vitest run tools/cloud/notices.test.ts` → FAIL。
- [ ] **Step 3: `notices.ts` と op を実装。**
- [ ] **Step 4: 通す** — `npx vitest run tools/cloud` → PASS（版の数を見るテストがあれば 34 に合わせる）。
- [ ] **Step 5: コミット**（`git commit -m "サーバー: まだ見ていない を数える・知らせの宛先の op（API 34）"`）

### Task 3: 印が無いときだけ送る・送る所・見た の印

**Files:**
- Modify: `tools/cloud/notices.ts`, `tools/cloud/studioCore.ts`, `tools/cloud/plazaChat.ts`, `tools/cloud/plaza.ts`
- Test: `tools/cloud/notices.test.ts`

**Interfaces:**
- Consumes: Task 2 の `noticesOf`。
- Produces:
  - `CoreDeps.push?: (uid: string, tokens: PushTargetDoc[]) => Promise<string[]>`（送る本体。返り値 = もう届かない deviceId。本物は Task 4）
  - `pushIfQuiet(deps: CoreDeps, uid: string): Promise<void>`: `deps.push` 無し → 何もしない。宛先 0 → 何もしない。`user.pushed` → 何もしない。`noticesOf` が全部 false（rooms は見ない）→ 何もしない。送る → 返った deviceId を `deletePushTarget` → `setUserPushed(uid, true)`。中の失敗は全部飲み込み、`console.warn('push-failed', …)`。
  - `markHeartsSeen(deps, uid, room?: string): Promise<void>` = `store.seeHearts`（失敗は飲み込む）

- [ ] **Step 1: 失敗するテストを書く**（`deps.push` は呼ばれた uid を記録する代役）
  - 宛先のある B に A が `mailSend` → B に 1 回。続けてもう 1 通 → 増えない（`pushed`）。B が `notices` を呼び、全部読んでいたら `pushed` が外れ、次の 1 通でまた 1 回。
  - B が A を うけとらない（ミュート）→ 送らない。
  - 宛先の無い利用者 → `deps.push` を呼ばない。
  - `giveHeart` → 持ち主に 1 回。
  - `plazaView(deps, owner, room)` のあと、そのドールの `heartsSeen === hearts`。`plazaPulse` でも同じ。
  - `collabJoin` → A に 1 回。`collabMine(deps, A)` が joined を返したあと `joinedSeen === true`。
  - 仕事が `done` になった（`runJob` を最後まで回す・`sweep` の打ち切り・コラボの写し）→ 持ち主に 1 回。`hunt` の仕事は送らない。
  - `deps.push` が `['d1']` を返す → `d1` の宛先が消える。`deps.push` が投げる → もとの op は成功する。
- [ ] **Step 2: 走らせて失敗を見る** — `npx vitest run tools/cloud/notices.test.ts` → FAIL。
- [ ] **Step 3: 実装**
  - `mailSend`: 相手の箱に未読を足したあと（ミュートで届けない道では呼ばない）`await pushIfQuiet(deps, 相手の uid)`。
  - `giveHeart`: `heartPlaza(…, true)` が true のとき `await pushIfQuiet(deps, target.uid)`。
  - `plazaView`・`plazaPulse`: 呼んだ人が、その ひろば にドールを出していれば `markHeartsSeen(deps, uid, room)`。
  - `collabJoin`: `joined` を書いたあと `await pushIfQuiet(deps, collab.uid)`。`collabMine`: joined を返すとき `updateCollab` で `joinedSeen: true`。`ackJob`: その仕事に `group.collab` があれば、その CollabDoc に `joinedSeen: true`。
  - 仕事の終わり: `runJob` の入口で `done` を覚え、出口で読み直して `false → true`（`hunt` 無し）なら `pushIfQuiet`。`sweep` の打ち切り（`j.done = true` の所）と、コラボの写し（`updateJob(to.uid, to.mirrorId, …)` の所）も、書けたら同じく。
- [ ] **Step 4: 通す** — `npx vitest run tools/cloud` → PASS。
- [ ] **Step 5: コミット**（`git commit -m "サーバー: 印が無いときだけ知らせを送る・見た の印"`）

### Task 4: FCM で送る本体（functions）

**Files:**
- Create: `functions/src/push.ts`, `functions/src/push.test.ts`
- Modify: `functions/src/index.ts`

**Interfaces:**
- Consumes: Task 3 の `CoreDeps.push` の形。
- Produces: `type PushSender = (message: TokenMessage) => Promise<unknown>`、`createFcmPush(send?: PushSender): NonNullable<CoreDeps['push']>`（既定の send は、エミュレーターの中では送らず `'emulator'` を返し、ほかは `getMessaging().send`）。memo-note の `functions/src/push.ts` の `sendDisguisedPush` の送る部分と同じ。

- [ ] **Step 1: 失敗するテストを書く**（`functions/src/push.test.ts`。memo-note の `tests/functions/push.test.ts` をまねる）
  - 2 つの宛先 → send が 2 回、各 message が `{ token, data: { badge: '1' }, webpush: { headers: { Urgency: 'high', TTL: '86400' } } }`。
  - 1 つが `{ code: 'messaging/registration-token-not-registered' }` で失敗 → 返り値がその deviceId。`errorInfo.code` の形でも同じ。
  - ほかの失敗 → 返り値に入らず、投げない。
- [ ] **Step 2: 走らせて失敗を見る** — `npx vitest run functions/src/push.test.ts` → FAIL。
- [ ] **Step 3: 実装し、`coreDeps` に `push: createFcmPush()` を足す。**
- [ ] **Step 4: 通す** — `npx vitest run functions/src/push.test.ts` → PASS、`npm run functions:build` → 成功。
- [ ] **Step 5: コミット**（`git commit -m "functions: FCM で知らせを送る"`）

### Task 5: Service Worker を自前（injectManifest）にする

**Files:**
- Create: `src/sw.ts`, `src/notify/swHandlers.ts`, `src/tests/swHandlers.test.ts`, `tsconfig.sw.json`
- Modify: `vite.config.ts`, `tsconfig.json`（references に `tsconfig.sw.json`）, `tsconfig.app.json`（`src/sw.ts` を除く）, `package.json`（`workbox-core`・`workbox-precaching`・`workbox-routing`・`workbox-strategies`・`workbox-expiration`・`workbox-cacheable-response` を `^7.4.0` で dependencies に）

**Interfaces:**
- Produces（`src/notify/swHandlers.ts`。memo-note の同名ファイルから `reportFromWorker`・`fetch`・`BADGE_STYLE` を抜いたもの）:
  - `type WorkerScope = { registration: { showNotification(title: string, options?: NotificationOptions): Promise<void>; getNotifications?(): Promise<readonly { close(): void }[]> }; navigator: { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }; clients: { matchAll(o?: { type?: 'window'; includeUncontrolled?: boolean }): Promise<readonly object[]>; openWindow(url: string): Promise<unknown> } }`
  - `NOTICE_TITLE = 'あたらしい おしらせが あるよ'`、`badgeFromPush(data): boolean`、`handlePush(scope, data): Promise<void>`、`handleNotificationClick(scope, notification): Promise<void>`（開く先 `/DressUpGame/`）

- [ ] **Step 1: 失敗するテストを書く**（memo-note の `src/notify/swHandlers.test.ts` を持ち込み、題名・開く先・`setAppBadge(1)` に合わせる）
  - `badge: '1'` → `showNotification('あたらしい おしらせが あるよ', { silent: true, tag: 'n' })`・`setAppBadge(1)`。
  - `badge: '0'`・空・読めない → 通知を出さず `clearAppBadge`、出たままの通知を閉じる。
  - 押す → 開いている画面に `focus`、無ければ `openWindow('/DressUpGame/')`。
- [ ] **Step 2: 走らせて失敗を見る** — `npx vitest run src/tests/swHandlers.test.ts` → FAIL。
- [ ] **Step 3: `swHandlers.ts` と `src/sw.ts` を実装**。`sw.ts` は spec 6 節の表どおり: `skipWaiting`・`clientsClaim`・`precacheAndRoute(self.__WB_MANIFEST)`・`cleanupOutdatedCaches`・`NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/\/studio\.html/] })`・素材の一覧（`/\/(DressUpGame-content|e2e-content)\/manifest\.json$/`、`NetworkFirst({ cacheName: 'content-manifest', networkTimeoutSeconds: 4 })`）・素材の画像（`/\/(DressUpGame-content|e2e-content)\/files\//`、`CacheFirst({ cacheName: 'content-files', plugins: [CacheableResponsePlugin({ statuses: [0, 200] }), ExpirationPlugin({ maxEntries: 3000 })] })`）・`push`・`notificationclick`。`vite.config.ts` は `strategies: 'injectManifest'`・`srcDir: 'src'`・`filename: 'sw.ts'`、`registerType`・`includeAssets`・`manifest` は残し、`workbox` を `injectManifest: { globPatterns, globIgnores }`（いまの値そのまま）にする。
- [ ] **Step 4: 通す** — `npx vitest run src/tests/swHandlers.test.ts src/tests/pwaUpdate.test.ts` → PASS。
- [ ] **Step 5: ビルドを確かめる** — `npm run build` → 成功。`grep -c "content-manifest" dist/sw.js` と `grep -c "content-files" dist/sw.js` が 1 以上、`grep -o "studio[^\"]*\.js" dist/sw.js` が何も出さない（スタジオを先読みしない）、`grep -c "firebaseTransport" dist/sw.js` が 0、`grep -c "index.html" dist/sw.js` が 1 以上。
- [ ] **Step 6: E2E** — `npx playwright test --trace off` → いままでと同じ数が通る（落ちたら、Service Worker のせいかを先に調べる）。
- [ ] **Step 7: コミット**（`git commit -m "Service Worker を自前に（知らせを受ける）"`）

### Task 6: アプリの知らせの部品・つなぎ役の口

**Files:**
- Create: `src/notify/push.ts`, `src/tests/push.test.ts`
- Modify: `src/cloud/backend.ts`, `src/cloud/remoteBackend.ts`, `src/cloud/fakeBackend.ts`, `src/cloud/firebaseTransport.ts`, `src/cloud/firebaseConfig.ts`
- Test: `src/tests/remoteBackend.test.ts`, `src/tests/fakeBackend.test.ts`

**Interfaces:**
- Consumes: Task 2 の op と `WireNotices`・`NOTICE_API`。
- Produces:
  - `firebaseConfig.ts`: `export const vapidKey = ''`（作者から届いたら入れる。コメントに「Firebase コンソール → Cloud Messaging → ウェブプッシュ証明書の公開鍵」）
  - `StudioTransport.pushToken?(registration: ServiceWorkerRegistration, vapidKey: string): Promise<string | null>`（本物: `firebase/messaging` を動的 import、`isSupported()` が false なら null、`getToken(getMessaging(app), { vapidKey, serviceWorkerRegistration })`）
  - `StudioBackend.notices(): Promise<WireNotices>`（`NOTICE_API` 未満・失敗 → 全部 false・rooms 空）
  - `StudioBackend.pushOn(deviceId: string, registration: ServiceWorkerRegistration): Promise<'enabled' | 'unsupported'>`（vapidKey 空・`NOTICE_API` 未満・token が null → `'unsupported'`。token が取れたら op `pushOn`）
  - `StudioBackend.pushOff(deviceId: string): Promise<void>`、`StudioBackend.pushState(deviceId: string): Promise<boolean>`
  - `fakeBackend`: 上の 4 つを、手元の Map で（`pushOn` は `'enabled'`、`notices` はテストから差し替えられる `setNotices(n: WireNotices)`）
  - `src/notify/push.ts`（memo-note の同名ファイルを下敷きに）:
    - `type EnableResult = 'enabled' | 'denied' | 'unsupported'`
    - `deviceId(storage?: Pick<Storage,'getItem'|'setItem'>): string`（キー `dressup_push_device`、無ければ乱数 20 字を作って覚える）
    - `devicePlatform(): 'iphone-app' | 'iphone-browser' | 'other'`
    - `syncBadge(hasNew: boolean): void`（true → `setAppBadge(1)`、false → `clearAppBadge` と出たままの通知を閉じる。失敗は飲み込む）
    - `enablePush(backend: StudioBackend): Promise<EnableResult>`（何よりも先に `Notification.requestPermission()`。登録済みの Service Worker が無い・Push が無い → `'unsupported'`）
    - `disablePush(backend: StudioBackend): Promise<void>`（`syncBadge(false)`・`pushOff`・購読の解除。投げない）
    - `isPushEnabled(backend: StudioBackend): Promise<boolean>`
    - `refreshPush(backend: StudioBackend): Promise<void>`（オンで許可が外れていたら `pushOff`、そうでなければ `pushOn` で宛先を書き直す。投げない）

- [ ] **Step 1: 失敗するテストを書く**
  - `push.test.ts`（memo-note の `src/notify/push.test.ts` を持ち込み、Firestore を直接触っていた所を backend の代役に替える）: `syncBadge(true)` → `setAppBadge(1)`、`syncBadge(false)` → `clearAppBadge` と通知の `close`。`enablePush` で許可が `denied` → `'denied'`・`pushOn` を呼ばない。Service Worker が無い → `'unsupported'`。許可が出て backend が `'unsupported'` → `'unsupported'`。`deviceId` が 2 回で同じ。`refreshPush` で `Notification.permission` が `denied` → `pushOff`。
  - `remoteBackend.test.ts`: サーバーの api 33 → `notices()` が全部 false・`pushOn` が `'unsupported'`（op を呼ばない）。api 34 → op `notices` の答えをそのまま（rooms は文字列だけ）。vapidKey 空 → `'unsupported'`。
- [ ] **Step 2: 走らせて失敗を見る** — `npx vitest run src/tests/push.test.ts src/tests/remoteBackend.test.ts` → FAIL。
- [ ] **Step 3: 実装**（`firebase/messaging` は `pushToken` の中でだけ動的 import。はじめの読み込みに入れない）。
- [ ] **Step 4: 通す** — `npx vitest run src/tests` → PASS、`npx tsc -b` → エラーなし。
- [ ] **Step 5: コミット**（`git commit -m "アプリ: 知らせの部品と、つなぎ役の口"`）

### Task 7: 画面（スイッチ・バッジ合わせ・ひろばの ●・知らない ひろば）

**Files:**
- Create: `src/notify/useNotices.ts`, `src/tests/notices.test.tsx`
- Modify: `src/appStudio/Account.tsx`, `src/App.tsx`, `src/home/HomeScreen.tsx`, `src/plaza/rooms.ts`
- Test: `src/tests/accountSection.test.tsx`, `src/tests/home.test.ts`, `e2e/`（既存の home の E2E に 1 つ）

**Interfaces:**
- Consumes: Task 6 の `push.ts` と backend の口。
- Produces:
  - `useNotices(session: CloudSession | null, nudge: number): WireNotices | null`: session があって `status === 'ready'` のとき、つないだとき・`nudge` が変わったとき・`visibilitychange` で見えたとき・`session.subscribe` の知らせ（仕事・ack が変わった）のたびに `backend.notices()` を聞き、`syncBadge(mail||hearts||collab||arrivals)` する。重なった呼び出しは 1 つにまとめる。
  - `mergeRooms(storage, codes: string[]): string[]`（`rooms.ts`。端末の一覧に無い分を後ろに足す。最大 `ROOMS_MAX`。返り値は足したあとの一覧）
  - `HomeScreen` の `plazaDot?: boolean`（`home-plaza-dot`、aria-label「あたらしい おしらせが あるよ」）
  - `Account`: 「🔔 おしらせを うけとる」の切り替え（`account-push`）と結果の文（`account-push-message`）

- [ ] **Step 1: 失敗するテストを書く**
  - `notices.test.tsx`（fakeBackend）: `setNotices({mail:true,…})` で `setAppBadge(1)`、全部 false で `clearAppBadge`。`nudge` を変えると聞き直す。`rooms: ['ABCD']` → `mergeRooms` で端末の一覧に入る。
  - `home.test.ts`: `plazaDot` で `home-plaza-dot` が出る。
  - `accountSection.test.tsx`: スイッチを押す → `Notification.requestPermission` が最初に呼ばれる。許可・`'enabled'` → 「おしらせを うけとるよ」。`denied` → 「たんまつの せっていで、つうちを オンに してね」。`'unsupported'` と iPhone の Safari → 「ホームがめんに おいてから、ひらいてね」、ほか → 「この たんまつでは つかえないよ」。オンでログアウト → `pushOff` が `account.logout` より先。`pushOff` が失敗してもログアウトは進む。
- [ ] **Step 2: 走らせて失敗を見る** — `npx vitest run src/tests/notices.test.tsx src/tests/home.test.ts src/tests/accountSection.test.tsx` → FAIL。
- [ ] **Step 3: 実装**
  - `App.tsx`: `const notices = useNotices(session, noticeNudge)`。`noticeNudge` は ひろば・アルバムを閉じたとき、届いた演出を閉じたときに 1 足す。`plazaDot = notices?.mail || notices?.hearts`、`albumDot = dots.album || notices?.collab`。`notices?.rooms` が変わったら `setPlazaRooms(mergeRooms(localStorage, rooms))`。
  - 起動: `localStorage` の `dressup_push_on === '1'`（オンにしたら書き、オフで消す）の端末は、`boot.usedBefore()` が false でも `session.connect()` し、つながったら 1 回 `refreshPush`。
  - `Account.tsx`: 開いたとき `isPushEnabled` でスイッチの状態。押したら `enablePush` を待たずにその場で呼ぶ（iPhone）。ログアウトの `account.logout()` の前に、オンなら `await disablePush(backend)`（失敗は飲み込む）。
- [ ] **Step 4: 通す** — `npx vitest run src/tests` → PASS。`npm run lint` → エラーなし。
- [ ] **Step 5: E2E** — `e2e/` のホームの spec に「おしらせ（fake）が あると、ひろばに ● が出る」を足し、`npx playwright test --trace off` → PASS。
- [ ] **Step 6: コミット**（`git commit -m "画面: おしらせの切り替え・バッジ・ひろばの ●"`）

### Task 8: 版と記録

**Files:**
- Modify: `src/version.ts`, `README.md`, `docs/superpowers/HANDOFF.md`

- [ ] **Step 1:** `APP_VERSION = '0.97.0'`。README の「現在のバージョン」と更新履歴に v0.97.0（アカウントの窓で「おしらせを うけとる」、iPhone はホーム画面に置いたときだけ、印は 1）。HANDOFF の先頭に 0-BS（作者の頼み・決定 4 つ・したこと・**作者にしてもらうこと: VAPID 公開鍵を `src/cloud/firebaseConfig.ts` の `vapidKey` に入れる、サーバーの載せ直し、Cloud Messaging API が有効か**・確かめていないこと: 本物の FCM・iPhone の実機のバッジ）。
- [ ] **Step 2:** `npm run test:run`・`npm run lint`・`npm run build` → 全部通る。版の数を見るテストがあれば合わせる。
- [ ] **Step 3: コミットして push**（`git commit -m "v0.97.0: ホーム画面のアイコンのバッジ（新着の知らせ）"`、`git push -u origin claude/optimistic-edison-o6kgje`）

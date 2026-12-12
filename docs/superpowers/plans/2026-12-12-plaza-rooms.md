# フレンドひろば と、ひろばの背景 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline) to implement this plan task-by-task. TDD for every step.

**Goal:** あいことばで入るフレンドひろば、ひろばごとの背景（専用の生成・手持ちから選ぶ）、みんなのひろばの背景を作者が選べること。

**Spec:** `docs/superpowers/specs/2026-12-12-plaza-rooms-design.md`

**Architecture:** みんなのひろば（`plaza/{uid}`）の関数に `room?` を足して、フレンドひろばは `rooms/{id}` と、その下の `dolls/{uid}` に置く（索引の要らない問い合わせだけ）。背景は、いまの背景の仕事に `plaza` の印を足して作り、ひろばごとに写しを持つ。端末は、ドールの一覧と別に背景を取りに行く。

## Global Constraints

- `SERVER_API = 29`、`ROOM_API = 29`。版を数で留めているテスト（api / collab / group / huntJob / photoLook / pose）を 29 に。
- 断るときは、返事の `status`（例外にしない）。ほかの人へ uid・利用者コードを返さない（作者の呼び出しだけ、利用者コード）。
- Firestore は、1 つの項目だけの問い合わせにする（索引を足さない）。
- 画面の上端の部品は `--top-inset` を足す。子ども向けの文は、ひらがな。
- 版 `0.90.0`、README、HANDOFF 0-AZ。main へのマージは、作者に確かめてから。
- AI の絵は、試し描き 6 枚まで。枚数を報告する。

## Tasks

### Task 1: 型と記録（wire / store / memoryStore / firestoreStore）
- `src/cloud/wire.ts`: `SERVER_API = 29`, `ROOM_API = 29`, `ROOM_CODE_LENGTH = 8`, `PLAZA_HORIZON = 0.46`, `PLAZA_BG_HORIZON = 0.5`, `GAME_BG_HORIZON = 0.75`, `PlazaPostStatus += 'gone'`, `WireStage { at: number; horizon: number }`, `WirePlazaView { status?: 'gone' | 'limit'; dolls; owner?: true; stage?: WireStage }`, `WirePlazaStage { picture?: string }`, `RoomOpenStatus = 'ok'|'guest'|'refused'|'limit'`, `WireRoomOpen { status; code? }`, `WireRoomMine { code?: string; background: boolean }`, `WireRoomBackground { status: 'ok'|'gone'|'refused' }`.
- `tools/cloud/store.ts`: `RoomDoc { id; uid; createdAt; lastAt; bg?: WireStage }`, `UserDoc.room?`, `UserDoc.plazaRooms?: string[]`, `JobDoc.plaza?: true`; methods: plaza methods take `room?: string` (`putPlaza(doc, room?)`, `getPlaza(uid, room?)`, `deletePlaza(uid, room?)`, `pickPlaza(from, max, room?)`, `listPlaza(max, before?, room?)`), `createRoom(doc): Promise<boolean>`（同じ id があれば false）, `getRoom(id)`, `updateRoom(id, change)`, `deleteRoom(id)`（下のドールの記録も）, `listRooms(max, before?)`（新しい順）, `listRoomsIdleBefore(before, max)`（lastAt）, `setUserRoom(uid, id|null)`, `setUserPlazaRooms(uid, ids)`, `getPlazaStage(): Promise<WireStage|null>`, `setPlazaStage(stage|null)`.
- テスト: `tools/cloud/memoryStore.test.ts` に足す、`functions/test/plaza.emu.ts` に足す。

### Task 2: 裏側の ひろば（`tools/cloud/plaza.ts`、`api.ts`、`studioCore.ts` の sweep）
- `roomOpen / roomMine / roomClose / roomBackground`、`plazaPost/Leave/View` の `room`、`plazaStage`、`roomSweep`、`plazaRemove` が ひろば と 入っている分も消す。当てずっぽうの上限 `ROOM_MISS_PER_DAY = 30`、作る上限 `ROOM_OPEN_PER_DAY = 5`、`PLAZA_ROOMS_MAX = 20`。
- 背景の写し: `setRoomBackground(deps, roomId, data, horizon)`（sharp で 1024 以内の WebP に）。
- テスト: `tools/cloud/plaza.test.ts`（部屋ごとに分かれる・1 人 1 体・gone・limit・30 日・とじる・消す）、`tools/cloud/api.test.ts`。

### Task 3: ひろば用の背景の仕事
- `tools/studio/generate.ts`: `planBackgrounds(input.plaza?)`・`generateBackground(ctx.plaza?)` の文を、地面が下半分・地面に何も置かない、に。
- `tools/cloud/api.ts` `target()`: `{ kind: 'background', plaza: true }`。`studioCore.ts`: `Target` に `plaza?`、作った ひろば が無ければ断る、`job.plaza`、できたら `setRoomBackground(…, PLAZA_BG_HORIZON)`。
- テスト: `tools/cloud/background.test.ts`、`tools/studio/generate` の頼みの文のテスト。

### Task 4: 作者の呼び出し（`adminApi.ts`）
- `rooms`・`roomLook`・`roomRemove`・`plazaStageSet`。テスト: `tools/cloud/adminApi.test.ts`。

### Task 5: 端末のつなぎ役（`backend.ts` / `remoteBackend.ts` / `fakeBackend.ts`）
- `canRoom()`, `roomOpen()`, `roomMine()`, `roomClose()`, `roomBackground(itemId|null)`, `plazaPost({…, room?})`, `plazaLeave(room?)`, `plazaView(room?) → PlazaView { status: 'ok'|'gone'|'limit'; dolls; owner; stage? }`, `plazaStage(room?, at) → string|null`（同じ `at` は覚えておく）。`StudioTarget` の背景に `plaza?: true`。
- 偽物: あいことば `FAKEROOM`（ある）・`FAKEGONE1`（無い）、作ると `FAKEMINE1`。
- テスト: `src/tests/remoteBackend.test.ts`、`src/tests/fakeBackend.test.ts`。

### Task 6: ひろばの画面（`src/plaza`）
- `walk.ts`: `placeWalker(…, horizon)`。`stage.ts`: `screenHorizon(imageW, imageH, w, h, f)`。`PlazaScreen`: props `room?`, 背景は `backend.plazaStage`、背景の読み込みは大きさの上限 2048（`fitsPlaza` を使わない）、作った子のボタン（`plaza-share`・`plaza-bg`・`plaza-room-close`）、`gone` の知らせ。
- テスト: `plazaWalk.test.ts`、`plazaStage.test.ts`、`plaza.test.tsx`。

### Task 7: いりぐち・リンク・出す先（`src/plaza/PlazaLobby.tsx`、`plazaLink.ts`、`rooms.ts`、`App.tsx`）
- `?plaza=` の読み書き、覚えた ひろば（`dressup_plaza_rooms`、10 個）、いりぐちの札、出す先の選択。
- テスト: `plazaLink.test.ts`、`plazaRooms.test.ts`、`plazaLobby.test.tsx`、`e2e/plaza.spec.ts`。

### Task 8: 「はいけい」の札（`src/plaza/PlazaBackground.tsx`）
- なし・手持ち・あたらしく つくる（テーマ → `startJob`）。テスト: `plazaBackground.test.tsx`、E2E。

### Task 9: PC スタジオ
- `tools/studio/api.ts`: `GET /api/cloud/rooms`、`GET /api/cloud/rooms/look`、`POST /api/cloud/rooms/remove`、`POST /api/cloud/plaza/stage { id|null, plaza }`、`/api/background-jobs` の `plaza`。`src/studio`: PlazaPanel に足す、背景づくりに「ひろば用」。テスト: `tools/studio/api.test.ts`、`studioCloudPlaza.test.tsx`。

### Task 10: 試し描き・版・文書・全体の確かめ
- 本物の AI で、ひろば用の背景を試し描き（6 枚まで）して、地平線がまんなかに来るか見る。文を直す。
- `0.90.0`、README、HANDOFF。`npm run test:run`、`npx tsc -b`、`npm run lint`、E2E 全体、エミュレータ。

## Review Focus

- あいことばを知らない人が、ひろばの中身・背景を読めないこと。作った人でない人が、とじる・背景を変える、をできないこと。
- 消した利用者の、ひろばと、入っている分のドールが残らないこと。
- 仕事ができたあとで ひろば が消えていたとき（背景の行き先が無い）に、落ちないこと。
- 古い裏側（28）で、新しい画面が、こわれずに「いまは つかえないよ」になること。

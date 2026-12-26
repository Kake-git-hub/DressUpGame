# ひろばのコメントの知らせ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** フレンドひろば のコメントを、新着の知らせ（通知・アイコンの 1・●）の 5 つめに足す。

**Architecture:** 送ったときに、ひろばにいる子の mailbox へ `chatNew` を付け、見ていない子へ いまの `pushIfQuiet` で送る。`notices` が `chats`（ひろば の あいことば）を返し、アプリは ホームと入り口に ● を出す。

**Tech Stack:** TypeScript、React 19、Firebase Functions / Firestore / FCM、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-26-chat-notice-design.md`

## Global Constraints

- 通知の題名は「あたらしい おしらせが あるよ」のまま。名前・中身は出さない。
- 送るのは、見るまで 1 回だけ（`UserDoc.pushed`）。`pushIfQuiet` の決まりは変えない。
- 見ている = `lookAt` が 20 秒以内（`LOOK_MS = 20_000`）。書き直すのは 10 秒より古いとき（`LOOK_EVERY_MS = 10_000`）。送る相手は 100 人まで（`TELL_MAX = 100`）。
- `SERVER_API` は 35 のまま。版は v0.101.0（`src/version.ts`・`README.md`）。
- Firestore に `undefined` を書かない（印を外すときは、キーごと消す）。

## Review Focus

1. うけとらない相手のコメント → 鳴らず、印も付かない（Task 2）
2. 見ている子 → 鳴らない。閉じて 20 秒たったあとの次のコメント → 鳴る（印が前から付いていても）（Task 2）
3. 知らせの途中で置き場が失敗 → コメントは `ok` のまま（Task 2）
4. 聞いた返事に入っていないコメントの印 → 消さない（Task 2）
5. `chats` を返さない古いサーバー・形のちがう返事 → 空として動く（Task 3）

---

### Task 1: 置き場に「ひろばにいる子の一覧」

**Files:** Modify `tools/cloud/store.ts`・`tools/cloud/memoryStore.ts`・`functions/src/firestoreStore.ts`。Test `tools/cloud/chatStore.test.ts`・`functions/test/chat.emu.ts`

**Interfaces — Produces:** `CloudStore.listMailboxesIn(room: string, max: number): Promise<MailboxDoc[]>`（`in: true` の分だけ）、`MailboxDoc.chatNew?: number`、`MailboxDoc.lookAt?: number`

- [ ] テスト（両方の置き場）: `a`（in）・`b`（in: false）・`c`（in）・よその ひろば の `d` → `listMailboxesIn(R, 10)` は `a`・`c` だけ、`listMailboxesIn(R, 1)` は 1 件
- [ ] 落ちるのを見る: `npx vitest run tools/cloud/chatStore.test.ts`
- [ ] 実装（Firestore は `where('in', '==', true).limit(max)`。索引は既定で足りる）→ 通す → コミット

### Task 2: サーバー（印・送る・見た・notices）

**Files:** Modify `tools/cloud/plazaChat.ts`・`tools/cloud/plaza.ts`・`tools/cloud/notices.ts`・`src/cloud/wire.ts`。Test `tools/cloud/notices.test.ts`

**Interfaces — Consumes:** Task 1。**Produces:** `WireNotices.chats: string[]`、`LOOK_MS`・`LOOK_EVERY_MS`・`TELL_MAX`、`lookRoom(deps, box: MailboxDoc, upTo: number): Promise<void>`（`plazaChat.ts`。見ている印を書き、`upTo` までの `chatNew` を外す。変わらなければ書かない）

- [ ] テスト（`notices.test.ts` の `describe('コメント（チャット）')`）:
  - 送ると、ほかの 2 人の `chats` が `[room]`、本人は `[]`。宛先のある子に 1 回だけ送る（2 件めでは送らない）
  - うけとらない・ドールを下げた・出された子 → 送らない、`chats` は `[]`
  - `plazaView` → `chats` が `[]`、`noticesCall` で `pushed` が外れ、20 秒後の次のコメントでまた送る
  - 見ている子（`plazaPulse` に `chatSince`）→ 送らない。聞くと `chats` が `[]`。閉じて `LOOK_MS` + 1 のあとの次のコメントで送る
  - 返事に入っていないコメント（`chatNew` > ひろばの `chatAt`）の印は、聞いても残る
  - 見ているだけなら、`changeMailbox` は `LOOK_EVERY_MS` に 1 回まで
  - `listMailboxesIn` が投げても、`chatSend` は `ok`
  - 11 個めの ひろば に来たコメントも、`rooms` に入る
- [ ] 落ちるのを見る → 実装 → `npx vitest run tools/cloud` で通す → コミット

### Task 3: アプリ（聞く・バッジ・●）

**Files:** Modify `src/cloud/remoteBackend.ts`・`createBackend.ts`・`fakeBackend.ts`・`src/notify/useNotices.ts`・`src/App.tsx`・`src/plaza/index.tsx`・`PlazaLobby.tsx`・`plaza.css`。Test `src/tests/remoteBackend.test.ts`・`notices.test.tsx`・`plazaLobby.test.tsx`・`fakeBackend.test.ts`・`e2e/home.spec.ts`

**Interfaces — Consumes:** `WireNotices.chats`。**Produces:** `PlazaRootProps.newRooms?: string[]`、`PlazaLobbyProps.newRooms?: string[]`、test id `plaza-lobby-dot`

- [ ] テスト:
  - `remoteBackend`: `chats` は文字列だけ残す。無ければ `[]`
  - `useNotices`: `chats: ['ABCD2345']` だけでも `setAppBadge(1)`
  - `PlazaLobby`: `newRooms` の ひろば（覚えている分・じぶんの ひろば・一覧に無い分）に ●、ほかには出ない
  - `fakeBackend`: ひろば を開くと、その `chats` が外れる
  - E2E: `notices.chats` → ホームの ● → 入り口の ● → 開いて 🏠 → ● が消える
- [ ] 落ちるのを見る → 実装 → 通す → コミット

### Task 4: 版と記録、全体の確かめ

**Files:** Modify `src/version.ts`・`README.md`・`docs/superpowers/HANDOFF.md`

- [ ] v0.101.0、更新履歴、HANDOFF の 0-CB
- [ ] `npx tsc -b`・`npx eslint .`・`npx vitest run`・`npm run firebase:test`・`npm run build` ＋ E2E
- [ ] 別の目のレビュー → 直し → コミット・push（main には入れない）

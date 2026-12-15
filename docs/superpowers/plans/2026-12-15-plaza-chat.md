# ひろばの チャット・ドールへのハート・おてがみ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** フレンドひろば に、自由入力のチャット・おてがみ（DM）・ドールへのハートと、その見守り（上限・言葉の点検・うけとらない・つうほう・追い出し・作者の画面）を足す。

**Architecture:** いまの決まりどおり、端末は Firestore を読まない。`studio` の op を足し、聞くのは いまの `plazaPulse` に乗せる。サーバーの中身は `tools/cloud/plazaChat.ts`（新）と `tools/cloud/plazaWords.ts`（新）。端末は `StudioBackend` に呼び出しを足し、`src/plaza/` に札・チャット欄・おてがみ の部品を足す。

**Tech Stack:** TypeScript / React 19 / Canvas 2D / Firebase Functions + Firestore（`CloudStore` 越し）/ Vitest / Playwright。

**Spec:** `docs/superpowers/specs/2026-12-15-plaza-chat-design.md`

## Global Constraints

- `SERVER_API = 33`、`CHAT_API = 33`。古いサーバーでは、チャット欄・札の「ハート」「おてがみ」を出さず、ドールを押すと大きい絵。
- チャット・おてがみ は フレンドひろば だけ。ドールの札と、ドールへのハートは みんなのひろば でも（札に「おてがみ」と ⋯ は出さない）。
- 読める・送れるのは、その ひろば にドールを出している（＝ Google ログイン済み）利用者だけ。`plazaBlocked`・出された利用者は不可。
- 上限: チャット 60 字・2 秒に 1 件・1 日 300 件。おてがみ 100 字・2 秒に 1 通・1 日 100 通・返事まで 3 通。ハートを贈る 0.7 秒に 1 回・1 日 1000 回。同じ言葉は 3 回続けて送れない。通報 1 日 20 件。うけとらない 100 人。出す 50 人。
- 消える: チャット 3 日・おてがみ 30 日・通報 90 日。ひろば を閉じると全部。
- 子ども向けの文は ひらがな＋「〜よ」。説明の文は足さない（きまりの札 1 枚だけ）。
- 画像生成 0 枚。版は v0.96.0（`src/version.ts`・README・HANDOFF・`docs/firebase-setup.md` の載せ直しの節）。
- 設計書との ちがい（作りやすさのため）: もらった数は、`counts` ではなく `hearts[].n` で返す。

## Review Focus

1. 古いドール（`key`・mailbox の無い記録）に、ハート・おてがみ が届く（Task 3 のテスト「古い記録」）。
2. 絵文字・全角・前後の空白・改行だけの言葉（Task 1 のテスト: 空は断る・改行は空白に・字数は見た目の字で数える）。
3. 出された子・うけとらない にされた子が、聞く呼び出しで言葉を受け取らない（Task 3）。
4. 相手がドールを下げたあとの おてがみ（読める・送ると `away`）（Task 3）。
5. 画面: ドールを押した札が、画面の端で はみ出さない／札を開いたままドールが消えた（読み直し）とき閉じる（Task 6）。

---

### Task 1: 言葉の点検

**Files:** Create `tools/cloud/plazaWords.ts`, `tools/cloud/plazaWords.test.ts`

**Interfaces — Produces:**
- `tidyText(raw: string, max: number): string | null` — 改行・制御文字を空白に、前後を切り、続く空白を 1 つに。空・`max` 字（`[...text].length`）超えは `null`。
- `badText(text: string): boolean` — NG ワード（`fold` でそろえて比べる）か、連絡先（`https?://`・`www.`・`@` + 英数 3 字以上・メール・区切り（空白 - ー . ）を除いて 6 けた以上続く数字（全角も））。
- `fold(text: string): string` — NFKC・小文字・カタカナ→ひらがな・空白と記号を除く・同じ字の 3 つ以上の続きを 1 つに。

- [ ] テスト: `tidyText(' a\nb ', 60) === 'a b'`、`tidyText('   ', 60) === null`、61 字は null、絵文字 60 個は通る。`badText('しね')`・`badText('シ　ネ')`・`badText('ばーーか')`・`badText('http://x.jp')`・`badText('@abc_12')`・`badText('090-1234-5678')`・`badText('０９０１２３４５６７８')`・`badText('a@b.jp')` は true。`badText('こんにちは！ 12さい')`・`badText('かわいいね')` は false。
- [ ] 実装 → テスト通過 → コミット。

### Task 2: 記録（store）

**Files:** Modify `tools/cloud/store.ts`, `tools/cloud/memoryStore.ts`, `functions/src/firestoreStore.ts`, `firestore.indexes.json`; Test `tools/cloud/chatStore.test.ts`（memoryStore）

**Interfaces — Produces（`CloudStore` に足す。room は あいことば）:**
```ts
export interface ChatDoc { id: string; uid: string; text: string; at: number }
export interface MailDoc { id: string; pair: string; from: string; to: string; text: string; at: number }
export interface MailboxDoc {
  uid: string; pid: string; in: boolean; at: number; // at = さいごに動いた時刻（掃除）
  muted?: string[]; unread?: Record<string, number>;
  last?: Record<string, { text: string; at: number; mine: boolean }>;
  ahead?: Record<string, number>; // 返事の前に送った数。-1 = もう数えない
  sayAt?: number; same?: { text: string; n: number }; // 連投・同じ言葉
}
export interface ReportDoc { id: string; at: number; by: string; about: string; room: string; kind: 'chat' | 'mail'; lines: { from: string; text: string; at: number }[] }
// PlazaDoc += hearts?: number; pid?: string   RoomDoc += chatOff?: true; out?: string[]; chatAt?: number   UserDoc += plazaMuted?: string[]
addChat(room: string, doc: Omit<ChatDoc, 'id'>): Promise<string>;
listChat(room: string, since: number, max: number): Promise<ChatDoc[]>; // at > since の新しい max 件を、古い順で
getChat(room: string, id: string): Promise<ChatDoc | null>;
deleteChat(room: string, id: string): Promise<void>;
deleteChatBy(room: string, uid: string): Promise<void>;
listChatBefore(before: number, max: number): Promise<{ room: string; doc: ChatDoc }[]>; // 全部の ひろば から
listChatOf(uid: string, max: number): Promise<{ room: string; doc: ChatDoc }[]>;
addMail(room: string, doc: Omit<MailDoc, 'id'>): Promise<string>;
listMail(room: string, pair: string, max: number): Promise<MailDoc[]>; // 新しい max 件を、古い順で
deleteMailPair(room: string, pair: string): Promise<void>;
listMailBefore(before: number, max: number): Promise<{ room: string; doc: MailDoc }[]>;
deleteMail(room: string, id: string): Promise<void>;
getMailbox(room: string, uid: string): Promise<MailboxDoc | null>;
changeMailbox(room: string, uid: string, change: (box: MailboxDoc | null) => MailboxDoc | null): Promise<MailboxDoc | null>; // ひと続き。null を返したら、書かない
findMailboxByPid(room: string, pid: string): Promise<MailboxDoc | null>;
listMailboxesOf(uid: string, max: number): Promise<{ room: string; box: MailboxDoc }[]>;
listMailboxesIdleBefore(before: number, max: number): Promise<{ room: string; box: MailboxDoc }[]>;
deleteMailbox(room: string, uid: string): Promise<void>;
heartPlaza(uid, at, gap, room?, count?: boolean): Promise<boolean>; // count = hearts を 1 ふやす
changeUserMuted(uid: string, change: (now: string[]) => string[]): Promise<string[]>;
addReport(doc: Omit<ReportDoc, 'id'>): Promise<string>;
listReports(max: number, before?: number): Promise<ReportDoc[]>; // 新しい順
deleteReport(id: string): Promise<void>;
listReportsBefore(before: number, max: number): Promise<ReportDoc[]>;
// deleteRoom は chat・mail・mailbox も消す
```
Firestore: `rooms/{id}/chat`・`mail`・`mailbox/{uid}`、`reports`。`firestore.indexes.json` に collection group の `chat.at`・`chat.uid`・`mail.at`・`mailbox.uid`・`mailbox.at` と、`mail` の `pair + at`。

- [ ] memoryStore のテスト（足す・聞く順・ひと続きの changeMailbox・deleteRoom で全部消える・heartPlaza の count）→ 実装（memory と firestore の両方）→ 通過 → コミット。

### Task 3: サーバーの中身

**Files:** Create `tools/cloud/plazaChat.ts`, `tools/cloud/plazaChat.test.ts`; Modify `tools/cloud/plaza.ts`, `src/cloud/wire.ts`

**Interfaces — Produces:**
```ts
// wire.ts
export const CHAT_API = 33; export const CHAT_MAX = 60; export const MAIL_MAX = 100; export const CHAT_LOG_MAX = 50;
export type TalkStatus = 'ok' | 'guest' | 'nodoll' | 'off' | 'limit' | 'word' | 'refused' | 'gone' | 'wait' | 'away' | 'fast';
export interface WireChatLine { id: string; pid: string; text: string; at: number; mine?: true }
export interface WireMailThread { pid: string; last: { text: string; at: number; mine: boolean }; unread: number; here: boolean }
export interface WireMailLine { text: string; at: number; mine: boolean }
// WirePlazaPulse += hearts[].n?: number; chat?: WireChatLine[]; mail?: number; chatOff?: true
// WirePlazaDoll += pid?: string; hearts?: number     WirePlazaView += chatOff?: true; out?: true; talk?: true
// plazaChat.ts
pidOf(room: RoomDoc, uid: string): string
memberOf(deps, room: RoomDoc, uid): Promise<MailboxDoc | null> // 読める人なら mailbox（無ければ、ドールがあるとき作る）。out・in:false は null
chatSend(deps, uid, caller, input: { room: string; text: string }): Promise<{ status: TalkStatus }>
chatLog(deps, uid, typed: string): Promise<{ lines: WireChatLine[] }>
chatRemove(deps, uid, input: { room: string; id: string }): Promise<void> // 作った人だけ
mailSend(deps, uid, caller, input: { room: string; to: string; text: string }): Promise<{ status: TalkStatus }>
mailList(deps, uid, typed: string): Promise<{ threads: WireMailThread[] }>
mailRead(deps, uid, input: { room: string; with: string }): Promise<{ lines: WireMailLine[]; here: boolean }>
plazaMute(deps, uid, input: { room: string; pid: string }): Promise<void>
plazaReport(deps, uid, input: { room: string; chat?: string; mail?: string }): Promise<{ status: 'ok' | 'limit' | 'refused' }>
roomChat(deps, uid, on: boolean): Promise<void>
roomOut(deps, uid, pid: string): Promise<void>
talkPulse(deps, uid, room: RoomDoc, chatSince: number): Promise<Pick<WirePlazaPulse, 'chat' | 'mail' | 'chatOff'>>
giveHeart(deps, uid, key: string, room?: string): Promise<void>
chatSweep(deps): Promise<number>
forgetTalker(deps, uid): Promise<void> // 作者が消す: その人のチャット（全部の ひろば）と、おてがみ のやりとり
```
`plaza.ts`: `plazaPulse` の入力に `heartTo`・`chatSince`（`chatSince` があるときだけ ひろば と mailbox を読む）。`plazaView` に `pid`・`hearts`・`chatOff`・`out`・`talk`。`plazaPost` は 出された利用者を `refused`、`key`・`pid` をいつも書き、mailbox を `in: true` に。`plazaLeave` は mailbox を `in: false` に。`plazaRemove` は `forgetTalker`。

- [ ] テスト（`plaza.test.ts` と同じ道具立て）: 設計書 9 章のサーバーの項目を 1 つずつ ＋ Review Focus 1・3・4 ＋ 「古い端末の `plazaPulse`（`chatSince` 無し）は、ひろば を読まない」。
- [ ] 実装 → 通過 → コミット。

### Task 4: 呼び出しの口と、作者の口

**Files:** Modify `tools/cloud/api.ts`（op: `chatSend`・`chatLog`・`chatRemove`・`mailSend`・`mailList`・`mailRead`・`plazaMute`・`plazaReport`・`roomChat`・`roomOut`、`plazaPulse` の足し。`SERVER_API` 33）、`tools/cloud/adminApi.ts`（`reports { before? }` → `{ reports: [{ id, at, room, kind, byCode, aboutCode, lines: [{ fromCode, text, at }] }], more }`、`reportDone { id }`、`roomLook` に `chat: [{ userCode, text, at }]`）、`tools/cloud/studioCore.ts`（`sweep` に `chatSweep`）; Test `tools/cloud/api.test.ts`・`adminApi.test.ts` に足す。

- [ ] テスト → 実装 → 通過（版を期待しているテストを 33 に）→ コミット。

### Task 5: 端末の裏側

**Files:** Modify `src/cloud/backend.ts`, `src/cloud/remoteBackend.ts`, `src/cloud/fakeBackend.ts`; Test `src/tests/remoteBackend.test.ts`・`fakeBackend.test.ts` に足す

**Interfaces — Produces（`StudioBackend`）:**
```ts
canChat(): Promise<boolean>;
plazaPulse(input: { room?: string; heart?: boolean; heartTo?: string; since?: number; chatSince?: number }): Promise<PlazaPulse>;
// PlazaPulse = { now; hearts: { key; at; n?: number }[]; chat: PlazaChatLine[]; mail: number; chatOff: boolean }
// PlazaDoll += pid?: string; hearts?: number    PlazaView += chatOff: boolean; out: boolean; talk: boolean
chatSend(room: string, text: string): Promise<TalkStatus>;
chatLog(room: string): Promise<PlazaChatLine[]>;
chatRemove(room: string, id: string): Promise<void>;
mailSend(room: string, to: string, text: string): Promise<TalkStatus>;
mailList(room: string): Promise<PlazaMailThread[]>;
mailRead(room: string, withPid: string): Promise<{ lines: PlazaMailLine[]; here: boolean }>;
plazaMute(room: string, pid: string): Promise<void>;
plazaReport(room: string, what: { chat: string } | { mail: string }): Promise<'ok' | 'limit' | 'refused'>;
roomChat(on: boolean): Promise<void>;
roomOut(pid: string): Promise<void>;
```
`fakeBackend`: FAKEROOM の にせの 1 体め（pid `fake-0`）が、チャットに「こんにちは！」と返し、おてがみ にも 1 通返す。`ばか` を含む言葉は `word`。`oldServer` では `canChat` が false。

- [ ] テスト → 実装 → 通過 → コミット。

### Task 6: 画面

**Files:** Create `src/plaza/bubbles.ts`（吹き出しの寿命。`BUBBLE_MS = 6000`、`addBubble(map, pid, text, now)`・`liveBubbles(map, now)`）、`src/plaza/DollCard.tsx`、`src/plaza/ChatBar.tsx`（欄・一覧・きまりの札 `dressup_plaza_rules`）、`src/plaza/MailBox.tsx`（相手の一覧と、やりとり）、`src/plaza/talkText.ts`（`TalkStatus` → 子ども向けの文）; Modify `src/plaza/PlazaScreen.tsx`, `src/plaza/plaza.css`; Test `src/tests/plazaChat.test.tsx`, `src/tests/plazaBubbles.test.ts`, `e2e/plazaChat.spec.ts`

testid: `plaza-card`・`plaza-card-hearts`・`plaza-card-heart`・`plaza-card-mail`・`plaza-card-zoom`・`plaza-card-more`・`plaza-card-mute`・`plaza-card-report`・`plaza-card-out`、`plaza-chat-input`・`plaza-chat-send`・`plaza-chat-log-open`・`plaza-chat-log`・`plaza-chat-line`・`plaza-chat-hint`・`plaza-rules`・`plaza-rules-ok`、`plaza-mail-open`・`plaza-mail-count`・`plaza-mail-list`・`plaza-mail-thread`・`plaza-mail-input`・`plaza-mail-send`、`plaza-chat-toggle`。

- [ ] テスト（fakeBackend で: ドールを押す → 札 → ハートで数が増える／おおきく みる／古いサーバーは すぐ大きい絵／チャットを送る → 一覧に出る・にせの子の返事が出る／`word` の文／きまりの札は 1 回だけ／おてがみ を送る → 返事 → ✉ の数／うけとらない で その子の言葉が消える／作った子の入り切り・だす／Review Focus 5）→ 実装 → 通過 → コミット。

### Task 7: PC スタジオ

**Files:** Modify `src/studio/api.ts`, `src/studio/PlazaPanel.tsx`、スタジオのサーバー側の中継（`roomLook` と同じ場所）; Test `src/tests/studioCloudPlaza.test.tsx` に足す

- [ ] 「つうほう」の一覧（読む・「済み」・その利用者を「消す」= いまの `cloudPlazaRemove`）と、「のぞく」のチャットの記録 → テスト → 通過 → コミット。

### Task 8: 版・記録・全部の確かめ

- [ ] `src/version.ts` v0.96.0、README、HANDOFF（0 章に新しい節）、`docs/firebase-setup.md`（載せ直しの節）。
- [ ] `npm run test:run`・`npm run lint`・`npm run build`・`npx playwright test e2e/plaza*.spec.ts --trace off`。エミュレーターのテスト（`npm run firebase:test`）は、動く環境なら。
- [ ] 別の目のレビュー（ブランチ全体）→ 直す → コミット。

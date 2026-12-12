# コラボのコード（v0.90.0）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** コラボを、リンクではなく数字 4 けたのコードで受け渡しし、参加の画面で相手の写真を大きく・お題を見せる。

**Architecture:** コラボの長い印（`collabs/{印}`）と参加の流れは変えない。`collabCodes/{4 けた}` の引き当て表を足し、`collabView` が 4 けたを長い印に直して返す。アプリは、その長い印で今までどおり `collabJoin` する。

**Tech Stack:** TypeScript・React 19・Vitest・Playwright・Firebase Functions（`tools/cloud` が中身、`functions/src` が Firestore の店）。

**Spec:** `docs/superpowers/specs/2026-12-12-collab-code-design.md`

## Global Constraints

- コードは数字 4 けた（`/^\d{4}$/`。`0000`〜`9999`）。まちがえた回数の上限は **作らない**。
- 期限 7 日（`COLLAB_DAYS`）・1 人 1 本・1 回だけ・チケットは さそった人だけ、は変えない。
- 古いリンク（`?collab=<長い印>`）は、開ける。
- サーバーの版: `SERVER_API = 29`、`COLLAB_CODE_API = 29`（`src/cloud/wire.ts`）。
- 子ども向けの文は、ひらがな＋「〜よ／〜ね」。
- テストを先に書いて、失敗を見てから作る。コミットの文は日本語。
- 版数は `src/version.ts` と `README.md` の両方（0.90.0）。

## Review Focus

1. くじで引いたコードが、ほかの開いているコラボのコードと重なる → 引き直す（Task 1・2 のテスト）。
2. 使い終わった・取り消した・期限切れのコードを、ほかの人が引ける。古い持ち主のコラボには、つながらない（Task 2）。
3. この版より前に作った、開いているリンク（`short` が無い）→ `collabMine` で付く（Task 2）。
4. 自分のコードを自分で入れる → 「じぶんの コードだよ」（Task 2・4）。
5. 全角の数字・空白まじりの入力 → 半角の 4 けたに直して通す（Task 4）。

---

### Task 1: 店に、コードの引き当て表

**Files:** Modify `tools/cloud/store.ts`・`tools/cloud/memoryStore.ts`・`functions/src/firestoreStore.ts`。Test `tools/cloud/memoryStore.test.ts`。

**Interfaces — Produces（`CloudStore`）:**
- `takeCollabCode(code: string, collabId: string, now: number, until: number): Promise<boolean>` — 無い、または `until <= now` の行なら `{ collabId, until }` を書いて true。ほかは false（取り引き）。
- `findCollabCode(code: string, now: number): Promise<string | null>` — 期限内の行の `collabId`。
- `freeCollabCode(code: string, collabId: string): Promise<void>` — 行の `collabId` が同じときだけ消す。
- `CollabDoc.short?: string`。Firestore は `collabCodes/{code}`。

- [ ] テスト: 取る → 同じコードは false → find で collabId → 期限後は find が null で、ほかの人が取れる → free は持ち主だけ。失敗を見る。
- [ ] 3 つのファイルに実装。テストが通る。コミット。

### Task 2: サーバーの中身（`studioCore.ts`・`api.ts`・`wire.ts`）

**Files:** Modify `src/cloud/wire.ts`・`tools/cloud/studioCore.ts`・`tools/cloud/api.ts`。Test `tools/cloud/collab.test.ts`（版の数を見ているほかのテストも直す）。

**Interfaces — Produces:**
- `wire.ts`: `SERVER_API = 29`・`COLLAB_CODE_API = 29`。`WireCollabOpen.status` に `'busy'`、`short?: string`。`WireCollabMine` の open に `short?: string`。
  `WireCollabView` に `code?: string`（長い印）・`style?: WireCollabStyle`。`export interface WireCollabStyle { pose: GroupPoseId; poseText?: string; look?: PhotoLookId }`（pose は、決めていなければ `'friends'`。look は「そのまま」なら無い）。
- `CoreDeps.random`（もうある）で 4 けたを引く: `String(Math.floor(random() * 10000)).padStart(4, '0')`。`COLLAB_CODE_TRIES = 20`。
- `collabView(deps, uid, code, large = false)`。`api.ts` は `d.large === true` を渡す。large のとき、`photos[].thumb` に、もとの絵（`item.paths[item.item.image.file]`）を入れる。

- [ ] テスト（失敗を見る）:
  - `collabOpen` の返事に 4 けたの `short`。`collabMine` も同じ `short`。
  - B が `collabView(short)` → `status: 'ok'`・`code` = 長い印・`style` = `{ pose: 'peace' }`（A が peace で作ったとき）／じゆうに は `poseText`／画風は `look`／何も決めなければ `{ pose: 'friends' }`。
  - `large` で、返る絵の幅が サムネイルより大きい（sharp で読む）。
  - 知らない 4 けた → `unknown`。A が自分の `short` → `self`。
  - 取り消し・参加・作り直し（前のリンク）のあと、その `short` は `unknown`。期限（7 日）のあとも。
  - くじが、取られているコードを出したら引き直す（`deps.random` を並べて決める）。20 回ぜんぶ重なれば `busy`（リンクは作らない・回数は…数えたままでよい）。
  - `short` の無い open のリンク（店に直に置く）→ `collabMine` が `short` を付けて返す。
- [ ] 実装。`collabOpen`・`collabCancel`・`collabJoin`（押さえた直後）で `freeCollabCode`。通るのを見る。コミット。

### Task 3: アプリの裏側の口（`backend.ts`・`remoteBackend.ts`・`fakeBackend.ts`）

**Files:** Modify 上の 3 つ。Test `src/tests/remoteBackend.test.ts`・`src/tests/fakeBackend.test.ts`。

**Interfaces — Produces（`backend.ts`）:**
- `CollabOpened = { status: 'ok'; code: string; short?: string } | { status: 'pick' | 'no-tickets' | 'limit' | 'busy' }`
- `CollabMine` の open に `short?: string`。
- `CollabView { status; code?: string; photos?: Blob[]; style?: WireCollabStyle }`
- `remoteBackend.collabView` は `{ op: 'collabView', code, large: true }` を送る。
- 偽物: 自分のリンクは `code: 'FAKEMINE'`・`short: '1234'`。入れるコード `1111` = FAKECOLLAB、`2222` = FAKEUSED、`3333` = FAKEGONE、`4444` = FAKENOTICKET、`1234` = FAKEMINE、ほかの 4 けた = unknown。view の ok は `code`（FAKE の言葉）と `style: { pose: 'peace', look: 'crayon' }`。

- [ ] テスト → 失敗 → 実装 → 通る → コミット。

### Task 4: 画面

**Files:** Modify `src/collab/collabText.ts`・`src/collab/CollabInvite.tsx`・`src/collab/CollabJoin.tsx`・`src/album/Album.tsx`・`src/album/CollabOrder.tsx`・`src/share/share.css`（・`src/album/album.css`）。Test `src/tests/collab.test.tsx`。

**Interfaces:**
- `CollabInvite` の props に `short?: string`（Album の `invite` が `{ code, short, itemIds }`。`CollabOrder.onOpened(code, short, itemIds)`）。
  画面: `collab-code`（4 けたを大きく）・`collab-send`（共有の文: `いっしょに コラボしゃしんを とろう！ コラボコードは「1234」だよ。きせかえの アルバムの「コラボ」→「コードを いれる」に いれてね`。url は付けない）・`collab-copy`（「コードを コピー」→ コードだけ）・`collab-revoke`。QR は消す。`short` が無ければ `collab-code-none`「コードは まだ つかえないよ（サーバーが ふるい はんだよ）」。
- `CollabJoin` の `code: string | null`。null なら、はじめに入れる段（`collab-code-input`・`collab-code-go`「すすむ」。全角数字は半角に、数字のほかは落とす。4 けたで押せる）。手で入れたコードが `unknown` なら、入れる段に戻して `collab-code-wrong`「コードが ちがうよ」。参加は `view.code ?? code` で頼む。
  相手の写真は `collab-photos big`（1 枚 = 幅いっぱい・最大 320px、2 枚 = 半分ずつ）。お題 `collab-join-style`:「おだい: {GROUP_POSE_NAMES[pose]}」（custom は `poseText`）、look があれば「えの ふんいき: {PHOTO_LOOK_NAMES[look]}」。
- `Album`: `album-collab` は `canCollab` なら出す（写真の数は見ない）。押すと札 `album-collab-menu`: `album-collab-invite`「さそう」（選べる写真が無ければ押せない。押すと今までの `openCollab`）・`album-collab-enter`「コードを いれる」（`<CollabJoin code={null} …>`）・とじる。
- 文: `unknown: 'コードが ちがうよ'`、`self: 'じぶんの コードだよ。ともだちに おくってね'`、ORDER に `busy: 'いまは こんでいるよ。あとで ためしてね'`。帯のボタンは「🤝 コードを つくる」。

- [ ] `collab.test.tsx` を新しい流れに直し、足す（札・入れる段・全角・ちがうコード・大きい写真とお題・コードの共有文・コピー）。失敗を見る。
- [ ] 実装 → 通る → コミット。

### Task 5: E2E・版・文書

**Files:** `e2e/collab.spec.ts`、`src/version.ts`、`README.md`、`docs/superpowers/HANDOFF.md`（0-AY を足す）、`docs/firebase-setup.md`（載せ直しの節）、設計書に「結果」。

- [ ] E2E を直す（さそう → コードが出る／コードを入れる → 参加／ちがうコード／縦 360×640 に収まる）。`npm run build` → `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test e2e/collab.spec.ts --trace off`。
- [ ] 全部: `npx vitest run`・`npx tsc -b`・`npx eslint .`・E2E 全部。
- [ ] 画面の写真を撮って、作者に見せる。版・文書。コミット・push。

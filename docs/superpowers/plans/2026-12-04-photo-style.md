# 写真の画風をえらぶ（v0.64.0） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ポーズ写真と集合写真で、画風（8 つ）をえらべる。えらんだ画風で、ドールも服も背景も描き直される。

**Architecture:** 画風の id と名前は `src/cloud/wire.ts`（アプリとサーバーで共有）。英語の説明と、頼みの文・検品の文に足す行は、新しい `tools/cloud/photoLook.ts`。`posePrompt`・`groupPrompt`・`inspectPose`・`inspectGroup` は、画風（`look`）を受け取り、`same`（または無し）のときは **いまの文と 1 字も変わらない**。頼みは `target.look` で送り、仕事（`JobDoc`）の `pose.look`・`group.look` に残す。

**Tech Stack:** TypeScript、React、vitest、Playwright（いまのまま）。

**Spec:** `docs/superpowers/specs/2026-12-04-photo-style-design.md`（試しの文は `docs/superpowers/specs/2026-12-04-style-spike/style.mts`）

## Global Constraints

- 名前は `look`（`style`・`styleId` は、ほかの意味で使われている）。型は `PhotoLookId`。
- 画風の id と名前（この順）: `same` そのまま／`watercolor` すいさい／`crayon` クレヨン／`clay` ねんど／`papercut` きりえ／`retro` マンガ／`pixel` ドットえ／`felt` フェルト。はじめは `same`。
- `same`・無し・古いアプリ: 頼みの文も検品の文も、いまと同じ（テストで文字列を比べる）。仕事には `look` を付けない。
- 知らない id は `same` にする（断らない）。
- 目は、どの画風でも点にしない（`EYES` の行。画風の説明に「点の目」「ビーズの目」を書かない）。
- おまかせ（くじ）の画風は、作らない。チケットの枚数は変えない。
- `SERVER_API` は 16。`PHOTO_LOOK_API = 16`。これより古いサーバーには、画風のタイルを出さない・`look` を送らない。
- `__hunt` の品目・`hunt` の仕事には、さわらない。
- 本物の画像生成は、作者の了承なしに走らせない（テストは、にせの AI）。

## Review Focus

1. 古いアプリ（`look` 無し）＋ 新しいサーバー → いまと同じ写真（Task 2・3 の「文字列が同じ」のテスト）。
2. 新しいアプリ ＋ 古いサーバー（`api` 15）→ タイルが出ない・`look` を送らない（Task 5 のテスト）。
3. `look` に `toString`・`__proto__`・数・長い文 → `same`（Task 1・4 のテスト）。
4. 画風をえらんだ集合写真で、検品が落として作り直すとき、2 回目の頼みの文にも画風の行が入る（Task 3 のテスト）。
5. じゆうに（custom）のポーズ ＋ 画風 → 両方の行が入る（Task 2・3 のテスト）。

---

### Task 1: 画風の表（wire と photoLook）

**Files:**
- Modify: `src/cloud/wire.ts`（`GROUP_THEME_NAMES` のあと）
- Create: `tools/cloud/photoLook.ts`
- Test: `tools/cloud/photoLook.test.ts`

**Interfaces:**
- Produces（wire）: `PHOTO_LOOK_API = 16`、`PHOTO_LOOKS = ['same','watercolor','crayon','clay','papercut','retro','pixel','felt'] as const`、`type PhotoLookId`、`isPhotoLookId(value: unknown): value is PhotoLookId`（`includes` で決める）、`PHOTO_LOOK_NAMES: Record<PhotoLookId, string>`、`DEFAULT_PHOTO_LOOK: PhotoLookId = 'same'`、`SERVER_API = 16`。
- Produces（photoLook）:
  - `cleanLook(value: unknown): PhotoLookId` … `isPhotoLookId` でなければ `'same'`。
  - `restyled(look?: PhotoLookId): look is Exclude<PhotoLookId, 'same'>`
  - `LOOK_PROMPTS: Record<Exclude<PhotoLookId, 'same'>, string>` … 試しの `STYLES` の文（3 回目の版 = 点の目の言葉を外したもの）。
  - `lookLines(look: Exclude<PhotoLookId, 'same'>, many: boolean): string[]` … 順に: 画風の行（試しの `same(style)`。`many` なら every character's / attached pictures）、同じ子の行（試しの `keep`）、顔の行（`FACE_V2` の 1・2 行め）、`EYES`、字の行（`FACE_V2` の 3 行め。`many` でなければ前半の「服の字は残す」だけ）。
  - `LOOK_INSPECT_LINES: string[]` … 検品に足す落とし方 2 行: 顔がもとの絵の画風（つやのあるデジタルのアニメ）のまま／目が点・ビーズ・ボタン・ただの丸。

- [ ] **Step 1: テスト**（`photoLook.test.ts`）: `cleanLook` は `'clay'→'clay'`、`'toString'`・`'__proto__'`・`3`・`undefined`・`'x'.repeat(500)` → `'same'`。`LOOK_PROMPTS` のキーは `PHOTO_LOOKS` から `same` を除いたものと同じ。どの説明にも `/dot|bead/i` が無い。`lookLines('felt', true).join('\n')` は `LOOK_PROMPTS.felt` と `never a plain dot` を含む。`PHOTO_LOOK_NAMES.retro === 'マンガ'`。
- [ ] **Step 2:** `npx vitest run tools/cloud/photoLook.test.ts` → 落ちる。
- [ ] **Step 3:** 実装。`SERVER_API` を 16 にして、版の数を見ているテスト（`grep -rn "15" --include=*.test.ts* -l` で `SERVER_API`・`api:` を見ている所）を 16 に。
- [ ] **Step 4:** `npx vitest run` → 通る。
- [ ] **Step 5:** コミット。

### Task 2: ポーズ写真の頼みの文と検品

**Files:**
- Modify: `tools/cloud/pose.ts`（`freePosePrompt`・`posePrompt`・`inspectPose`・`generatePose`）
- Test: `tools/cloud/pose.test.ts`

**Interfaces:**
- Consumes: Task 1 の `lookLines`・`restyled`・`LOOK_INSPECT_LINES`。
- Produces: `posePrompt(pose: string, feedback?: string | null, free = false, look?: PhotoLookId): string`、`inspectPose(text, original, made, look?: PhotoLookId)`、`generatePose(ctx, input: { picture; pose; free?; look?: PhotoLookId })`。

えらんだとき（`restyled(look)`）の文の変え方:
- 「It must still clearly be the same character: … in the same art style and line quality. Parts that would be seen …」の行を、`lookLines(look, false)` + 「Parts that would be seen from another angle should be drawn consistently with the design.」に替える。
- Background の行のあとに 1 行: `The background is drawn in the new style too.`
- 「No text, no letters, …」の行は そのまま（字の行が、服の字を守る）。
- 検品: 「clearly not the same character: a different face design, eye colour, hairstyle or hair colour」を「clearly not the same character: a different hairstyle, hair colour or eye colour (the face design and the art style are MEANT to differ from image 1; do not reject for that)」に替え、`LOOK_INSPECT_LINES` を足し、「contains text…」の行に `(lettering that is part of the outfit in image 1 is acceptable)` を足す。

- [ ] **Step 1: テスト**: (a) `posePrompt(p, null, false)`・`(p, 'fb', true)` は、`look` 無し・`'same'` で、いまの文と同じ文字列（変える前に、いまの出力をテストの中に固定の文字列として写すのではなく、`look` 無しと `'same'` が等しいこと + `same art style and line quality` を含むことを見る）。(b) `posePrompt(p, null, false, 'clay')`・`(p, null, true, 'clay')` は `LOOK_PROMPTS.clay`・`never a plain dot` を含み、`same art style and line quality`・`the same face design` を含まない。(c) `generatePose` に にせの AI を渡し、1 回目の検品を不合格にすると、2 回目の頼みの文にも `LOOK_PROMPTS.clay` が入る。検品の文（にせの `text.json` が受けた `prompt`）は、`look: 'clay'` で `MEANT to differ` を含み、無しでは `a different face design` を含む。
- [ ] **Step 2:** 走らせて落ちるのを見る。 **Step 3:** 実装。 **Step 4:** `npx vitest run tools/cloud/pose.test.ts` → 通る。 **Step 5:** コミット。

### Task 3: 集合写真の頼みの文と検品

**Files:**
- Modify: `tools/cloud/group.ts`（`GroupStyle`・`groupPrompt`・`inspectGroup`・`generateGroup`）
- Test: `tools/cloud/group.test.ts`

**Interfaces:**
- Produces: `GroupStyle` に `look?: PhotoLookId`。`inspectGroup(text, originals, made, look?: PhotoLookId)`。`generateGroup` は `input.style?.look` を検品へ渡す。

えらんだときの変え方:
- 「Each character must clearly stay the same …: the same face design, eye color, hairstyle …」の行から `the same face design, eye color,` を `the same eye color,` に（まざりの決まりは残す）。そのあとに `lookLines(look, true)`。
- 「Draw everyone in one consistent art style and line quality (the anime style of the attached pictures), …」を「Draw everyone in the one new art style, …」に（あとの「at a consistent scale…」は同じ）。
- Background の行のあとに `The background is drawn in the new style too.`
- 検品: `LOOK_INSPECT_LINES` を足し、「Do NOT judge …」の行に `The art style and the face design are MEANT to differ from the originals: do not reject for that.` を足す。

- [ ] **Step 1: テスト**: Task 2 と同じ形で: `look` 無し = `'same'` = いまの文（`the anime style of the attached pictures` を含む）。`look: 'felt'`（`free` あり・なし、`pose`・`scene` あり）は `LOOK_PROMPTS.felt` を含み、`anime style of the attached` を含まず、`Do NOT mix up` は残る。作り直しの 2 回目にも画風の行。検品の文。
- [ ] **Step 2–5:** 落ちる → 実装 → `npx vitest run tools/cloud/group.test.ts` → コミット。

### Task 4: 受け口と仕事

**Files:**
- Modify: `tools/cloud/store.ts:121-123`（`pose`・`group` に `look?: Exclude<PhotoLookId, 'same'>`）、`tools/cloud/studioCore.ts`（`Target`、`startPoseJob`、`groupStyle`、`groupStyleLines`、`runJob` のポーズの枝 = 880 行あたり）、`tools/cloud/api.ts:75-84`（`target`）、`tools/cloud/analytics.ts`（仕事の種類を数えている所に `look` があれば足す。無ければ さわらない）
- Test: `tools/cloud/studioCore.test.ts`、`tools/cloud/api.test.ts`

**Interfaces:**
- 受け口: `target.look`（ポーズ・集合写真とも）。`api.ts` は `str(x, 40)` で受け（文字列でなければ いままでどおり断る）、`studioCore` が `cleanLook` で `same` に丸める。
- 仕事: `restyled(look)` のときだけ `job.pose.look`／`job.group.look` を付ける。
- `groupStyle(target, random, recent)` の返す型に `look` を足す（`Pick<…, 'pose' | 'theme' | 'look'>`）。`groupStyleLines` は `look` を `GroupStyle.look` へ。
- `runJob`: `generatePose(…, { picture, pose, free?, look: first.pose.look })`。

- [ ] **Step 1: テスト**（にせの AI・メモリの store。いまのポーズ・集合写真のテストの形にならう）: `look: 'clay'` のポーズの頼み → 仕事に `pose.look === 'clay'`、絵の AI が受けた頼みの文に `LOOK_PROMPTS.clay`。`look: 'same'`・無し・`'toString'` → 仕事に `look` が無く、頼みの文は `same art style and line quality` を含む。集合写真も同じ（`group.look`）。`api.test.ts`: `look: 5` は断る、`look: 'felt'` は通る。チケットは、どれも 1 枚。
- [ ] **Step 2–5:** 落ちる → 実装 → `npx vitest run tools/cloud` → コミット。

### Task 5: アプリの画面

**Files:**
- Create: `src/pose/looks.ts`（`LOOK_TILES: { id: PhotoLookId; label: string; emoji: string }[]`。絵文字: same ✨／watercolor 🎨／crayon 🖍️／clay 🧸／papercut ✂️／retro 📖／pixel 👾／felt 🧵）
- Modify: `src/cloud/backend.ts:22`（`StudioTarget` のポーズ・集合写真に `look?: PhotoLookId`）、`src/cloud/fakeBackend.ts`（`look` を受けて `FakeJob` に残す。文字列でなければ断る。知らない id は `same`。にせの `api` を 16 に）、`src/pose/PoseScreen.tsx`、`src/album/GroupOrder.tsx`、その CSS
- Test: `src/tests/pose.test.tsx`、集合写真のテスト（`grep -rl "album-group-pose" src/tests e2e`）、E2E 1 本ずつ

**画面:**
- 2 つの画面とも、ポーズのタイルの下に、小さい見出し「えの ふんいき」と、`LOOK_TILES` のタイル（ポーズのタイルと同じ class。`data-testid="pose-look"`／`"album-group-look"`、`data-look={id}`、`aria-pressed`）。はじめは `same`。
- サーバーの `api < PHOTO_LOOK_API`（または まだ聞いていない）なら、見出しとタイルを出さない・`look` を送らない。`GroupOrder` の `canStyle` と同じ聞き方（`PoseScreen` は `canPose` の聞き方）。
- 送り方: `same` のときは `look` を付けない。ほかは `target: { kind: 'pose', poseId, look }`／`{ kind: 'group', itemIds, ...style, look }`。
- 「そのまま のこす」（`AS_IS`）をえらんでいる間は、画風のタイルを出さない。

- [ ] **Step 1: テスト**: タイルが 8 つ出る・はじめは `same` が押されている／`felt` をえらんで作ると、`startJob` が `target.look === 'felt'` を受ける／`same` のままなら `look` が無い／にせのサーバーの `api` を 15 にすると、タイルが出ず `look` も無い。E2E: ポーズの画面と集合写真の画面で、タイルをえらんで頼める（幅のせまい画面で、タイルが はみ出さない）。
- [ ] **Step 2–4:** 落ちる → 実装 → `npx vitest run` と `npx playwright test --trace off`（ポーズ・集合写真の spec）。
- [ ] **Step 5:** コミット。

### Task 6: 版・文書・全部の確かめ

**Files:** 版の数（`grep -rn "0\.63\.3" --include=*.ts --include=*.tsx --include=*.json --include=*.md . | grep -v node_modules` で出る所）→ `0.64.0`、`README.md`（使い方と更新履歴）、`docs/superpowers/HANDOFF.md`（0 章の先頭に 0-P）、`docs/firebase-setup.md`（載せ直しの節を 1 つ足す。2-27 の形にならう）、`docs/superpowers/specs/2026-12-04-photo-style-design.md`（名前を `look` にしたこと）

- [ ] **Step 1:** 文書と版。
- [ ] **Step 2:** `npx vitest run`・`npm run lint`・`npx tsc -b`（または `npm run build`）・`npx playwright test --trace off` → 全部通る（数を書き留める）。
- [ ] **Step 3:** 2 つの画面の画面写真を `docs/superpowers/specs/2026-12-04-v0.64.0/` に。
- [ ] **Step 4:** コミットして push。本物の確かめ（ポーズ 2・集合写真 2 ほど、検品つき）は、作者の了承をもらってから。

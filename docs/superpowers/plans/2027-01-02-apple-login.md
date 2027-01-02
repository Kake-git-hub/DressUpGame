# Apple でも ログイン 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [x]`) syntax.

**Goal:** Google と同じ画面を移る道で Apple のログインと「つなぐ」を足す。Apple の設定が済むまで（`APPLE_CLIENT_ID` が空の間）は隠す。

**Architecture:** 行く前の覚え・戻り・結果に `provider` を足し（無ければ google）、段取り（account.ts）は 1 つのまま使い回す。名前のある人は `kind: 'user'` + `providers`。サーバーはぶんせきの種類と文だけ変える。

**Spec:** `docs/superpowers/specs/2027-01-02-apple-login-design.md`

## Global Constraints

- Apple の URL: `https://appleid.apple.com/auth/authorize`、`response_type=code id_token`（空白は `%20`）、`response_mode=fragment`、`scope`・`prompt`・`login_hint` なし。
- 証明・code・state・nonce・sub・メールは、きろく・console に出さない。`code` は保存しない。
- ボタンは「Appleで続ける」「Googleで続ける」。Apple のボタンは Google より小さくしない。ロゴは Apple が配る絵。
- 版は v0.109.0（`src/version.ts`・`README.md`）。

## Review Focus

1. 版が上がる途中で戻って来た人の、provider の無い覚え → Google として入れる（Task 1）
2. Apple の画面で「キャンセル」（`user_cancelled_authorize`）→「ログインを やめました」（Task 2）
3. 合わせる途中の覚えが残ったまま「つなぐ」→ ほかの人のアカウントに入り直さない（Task 2）
4. Apple と Google を取りちがえて、空のアカウントに入った → 戻り方が知らせに出る（Task 2）
5. 名前もメールも無い Apple だけの人 → 空の欄や「Google」の文が出ない（Task 4）

## Task 1: 行きの URL と、戻りの読み取り（`src/cloud/googleRedirect.ts`）

**Produces:** `type Provider = 'google' | 'apple'`、`type LoginIntent = 'link' | 'signin' | 'add'`、`PendingLogin.provider?: Provider`、`ReturnCheck.provider?: Provider`（覚えが合ったときだけ。無ければ google）、`buildAppleAuthUrl({ clientId, redirectUri, state, nonce }): string`

- [x] テスト（`src/tests/googleRedirect.test.ts`）: Apple の URL の項目が上の決まりのとおりで `+` を含まない／`#state=s&code=c&id_token=t` を取り込むと、覚えに `code` が無い／provider なしの覚えは provider なしで通る／`apple` は `ok`・`error` の両方に付く／知らない provider の覚えは、無いものとして扱う → 失敗を見る → 作る → 通す

## Task 2: 段取り（`src/cloud/account.ts`）

**Produces:**
- `AccountInfo = { kind: 'guest' } | { kind: 'user'; providers: Provider[]; email: string; name: string }`
- `LoginOutcome` に `'added' | 'add-taken'`。`LoginResult.provider?: Provider`（apple のときだけ付ける）
- `AuthPort.withToken(intent: 'link' | 'signin', idToken, rawNonce, provider: Provider)`、`AuthPort.clientId(provider: Provider)`
- `StudioAccount.canRedirect(provider?: Provider)`、`startRedirect(intent, { step?, hint?, provider? })`
- `loginMessages(provider: Provider): Record<LoginOutcome, string>`、`LOGIN_MESSAGES = loginMessages('google')`、`WRONG_DOOR_HINT = 'まえの ふくが ない ときは、ログアウトして、まえと おなじ ほうで ログインしてね'`
- 文: added =「{名前} でも ログインできるように なりました」、add-taken =「この {名前} は、ほかの アカウントで つかっているよ。つなげませんでした」

- [x] テスト（`src/tests/account.test.ts`）: apple の行き（goTo の URL・覚えの provider・きろく `start redirect apple`）／`user_cancelled_authorize` → cancelled／戻りの provider が withToken に渡る／add は withToken('link') で `added`、もう使われているなら `add-taken`（offerHandoff・signInWithStashed・startRedirect を呼ばない）、`provider-already-linked` は `added`／offered の覚えが残っていても add は add のまま／apple の taken で証明が無い → silent を飛ばして `signin`・chooser・provider apple／switched で服も仕事も 0 かつ apple が使えるとき、知らせに `WRONG_DOOR_HINT`。apple が使えない・服があるなら付かない → 失敗を見る → 作る → 通す

## Task 3: 口の本物と偽物

**Files:** `src/cloud/firebaseConfig.ts`（`APPLE_CLIENT_ID = ''`）、`firebaseTransport.ts`、`fakeAuth.ts`、`fakeBackend.ts`

**Produces:** `FakeWorld { link(provider); signin(provider); signOut(); providers(): Provider[] }`。偽物の設定 `apple?: boolean`（既定 false = ボタンなし）・`appleTaken?: boolean`。`dressup_fake_account` は `{ google, apple }`、置き場は `dressup_fake_google`・`dressup_fake_apple`（両方つないだ世界は google の置き場 + `dressup_fake_both`）

- [x] テスト（`firebaseAuthPort`・`fakeAuth`・`fakeBackend`）: withToken の apple は `OAuthProvider('apple.com')`／`current()` は providerData の順に関わらず `['google','apple']` の順、Google の名前を優先／`clientId('apple')` は空なら null（Firebase に聞かない）／両方つないで出ると、どちらでも同じ世界に戻る → 作る → 通す

## Task 4: 画面

**Files:** `src/appStudio/Account.tsx`・`appStudio.css`・`src/App.tsx`、文: `PlazaLobby`・`talk`・`GroupOrder`・`CollabOrder`・`PoseScreen`・`Shop`・`Tickets`

- testid: `account-login-apple`・`account-login-redirect`（Google）・`account-add-apple`・`account-add-google`
- ほかの画面のボタンは「ログイン」、文は「ログインすると …」

- [x] テスト（`accountSection.test.tsx`）: apple が使えないと Google だけ／使えると Apple が先／Google の人に `account-add-apple`、Apple の人に `account-add-google`、両方の人には無し／Apple だけで名前・メール・なまえ が無いと「ログイン中」、メールの行なし、ログアウトの文に「Google」が出ない → 作る → 通す
- [x] `e2e/account.spec.ts`: 入る・出る・入り直す／2 台めで合わさる／つなぐ → 出て Apple で入ると同じ服／設定なしなら出ない

## Task 5: サーバーと、規約・手順

**Files:** `functions/src/index.ts`、`src/cloud/wire.ts`、`tools/cloud/{analytics,adminApi,api,payment}.ts`、`src/studio/{api.ts,CloudPanel.tsx}`、`src/appStudio/StatsView.tsx`、`public/legal/*.html`、`docs/firebase-setup.md` 2-41

- `WireStatsAccount.kind` に `'apple'`（両方なら google）。`totals.apple?: number`（古いサーバーは返さない）

- [x] テスト: `totals.apple` の数／StatsView に「Apple 1」、無ければ出ない → 作る → 通す

## Task 6: 確かめて、まとめる

- [x] `npx tsc -b`・`npx eslint .`・単体テスト全部・E2E 全部・写真。HANDOFF に 0-CL 章、README・版。別の目の点検 → 直す → 公開してよいかを作者に聞く

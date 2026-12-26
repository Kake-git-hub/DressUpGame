# チケットのサブスク Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** チケットを買う画面に、枚数ちがいのセット（1 枚あたりの値段つき）と「毎月 25 枚・月 500 円」のサブスクを出し、申し込む・届く・やめるを通す。

**Architecture:** 1 回めの支払いは今のパックの道（`purchases/{session}`）を通し、2 か月め以降は `purchases/{invoice}` を作って同じ `fulfillPurchase` で足す。サブスクの状態は `subscriptions/{id}` に写しを持ち、いつも Stripe に聞き直して書く（`syncSub`）。

**Tech Stack:** TypeScript、React、Firebase Functions、stripe 23.2.0、vitest、Playwright

**Spec:** `docs/superpowers/specs/2026-12-26-subscription-design.md`

## Global Constraints

- 設定 `plan` は `25:500` の形（枚数:税込の月額）。先頭の 1 つだけ使う。空なら出さない。
- カードだけ（`allowed_payment_method_types: ['card']`）、`managed_payments: { enabled: false }`。
- 買ったチケットの期限は 6 か月（`addMonthsJst(…, 6)`）。
- 画面の「きろく」に、支払いの番号・金額・メールを入れない。
- サーバーの版は 35、アプリの版は 0.100.0。古いサーバーは `plan` を返さないので、サブスクは出ない。

## Review Focus

1. 同じ請求書の知らせが 2 回・同時に来る → チケットは 1 回だけ（Task 1・2）。
2. 支払いページを 2 つ開いて両方払おうとする → 前のページは閉じられ、払い済みなら断る（Task 2）。
3. 売るのを止めたあと・`plan` を空にしたあとも、申し込んでいる人がやめられる（Task 2・4）。
4. 知らせの順が入れ替わる（更新が申し込み完了より先） → 最後は Stripe の状態と同じ（Task 2）。
5. この Stripe アカウントの、別の商品の定期払いの知らせ → 無視する（Task 3）。

### Task 1: 保存（store・memoryStore・firestoreStore）

**Files:** Modify `tools/cloud/store.ts`, `tools/cloud/memoryStore.ts`, `functions/src/firestoreStore.ts`; Test `functions/test/adapters.emu.ts`, `tools/cloud/payment.test.ts`

**Interfaces — Produces:**
- `PurchaseDoc.sub?: true`
- `SubscriptionDoc { id; uid; tickets; price; state: 'active' | 'ending' | 'late' | 'ended'; nextAt: number; updatedAt: number }`
- `createPurchase(p: PurchaseDoc): Promise<boolean>`（もうあれば何もせず false）
- `listOpenSubs(uid): Promise<PurchaseDoc[]>`（`open` で `sub` のもの）
- `putSubscription(s: SubscriptionDoc): Promise<void>` / `listSubscriptions(uid): Promise<SubscriptionDoc[]>`（全部の状態）

- [ ] テスト（emulator）: `createPurchase` を同時に 5 回 → true は 1 回、あとから呼んでも paid が open に戻らない。`listOpenSubs` は自分の open の sub だけ。`putSubscription` は上書き。
- [ ] 3 つの置き場に実装。`npx tsc -b` が通る。コミット。

### Task 2: 決まり（payment.ts・fakeGateway・api.ts・wire.ts・設定）

**Files:** Modify `tools/cloud/payment.ts`, `tools/cloud/fakeGateway.ts`, `tools/cloud/api.ts`, `src/cloud/wire.ts`, `functions/src/index.ts`; Create `tools/cloud/subscription.test.ts`

**Interfaces — Produces:**
- `PayDeps.plan?: Pack | null`、`CheckoutInput.monthly?: true`、`PayMeta.sub?: true`
- `PayEvent` に `{ kind: 'renewed'; invoice; uid; tickets; price; paidAt; subscription }` と `{ kind: 'subscription'; subscription }`、`completed` に `subscription?: string`
- `PaymentGateway`: `getSession` の返事に `subscription: string | null`、`closeSession(id): Promise<'closed' | 'paid'>`、`getSubscription(id): Promise<SubInfo | null>`（自分たちのものでなければ null）、`stopSubscription(id, now: boolean): Promise<void>`
- `SubInfo { id; uid; tickets; price; state; nextAt }`
- `subscribe(deps, uid, caller, { plan, adultAt, agreedAt })`（`checkout` と同じ返事）、`cancelSub(deps, uid): Promise<WireSub | null>`、`syncSub(deps, id): Promise<SubscriptionDoc | null>`
- `WireSub { tickets; price; state: 'active' | 'ending' | 'late'; nextAt }`、`WireShop.plan?`・`WireShop.sub?`、`PayRefusal` に `'subscribed'`
- op: `subscribe`・`subCancel`

- [ ] テスト（`subscription.test.ts`）: 申し込み → 完了の知らせで 25 枚・`shop().sub` が active／聞き直しが先でも 1 回だけ／`renewed` で次の 25 枚（期限は払った日から 6 か月・知らせに出る）・2 回来ても 1 回／申し込み中は `pay:subscribed`／前の支払いページを閉じる・払い済みなら足して断る／やめる → `ending`・late はその場で `ended`・終わったら申し込める／売るのを止めても `sub` とやめるが使える／`plan` が無ければ `pay:pack`／匿名は `pay:login`／順の入れ替わり／利用者のいない `renewed` は `no-user`／半額の返金で 13 枚減る。
- [ ] 失敗を見る → 実装 → 通る。コミット。

### Task 3: Stripe の口（stripeGateway.ts）

**Files:** Modify `functions/src/stripeGateway.ts`; Test `functions/src/stripeGateway.test.ts`

- [ ] テスト: `monthly` のとき `mode: 'subscription'`・`recurring: { interval: 'month' }`・`subscription_data.metadata`（uid・tickets・price）／`invoice.paid` で `billing_reason: 'subscription_cycle'` → `renewed`、`subscription_create`・metadata なし → `other`／`customer.subscription.updated`・`deleted` → `subscription`／返金: 支払いページが引けなければ、請求書から（1 回めは支払いページの番号、続きは請求書の番号）／`getSubscription` の状態の読み替え（active・ending・late・ended）／`closeSession`・`stopSubscription`。
- [ ] 失敗を見る → 実装 → 通る。コミット。

### Task 4: アプリの裏側と画面

**Files:** Modify `src/cloud/backend.ts`, `src/cloud/remoteBackend.ts`, `src/cloud/fakeBackend.ts`, `src/appStudio/Shop.tsx`, `src/appStudio/Tickets.tsx`, `src/appStudio/usePay.ts`, `src/appStudio/shop.css`; Create `src/appStudio/SubSection.tsx`; Test `src/tests/shop.test.tsx`, `src/tests/remoteBackend.test.ts`, `src/tests/fakeBackend.test.ts`, `e2e/pay.spec.ts`

**Interfaces — Produces:** `StudioBackend.subscribe(plan, adultAt, agreedAt)`・`cancelSub(): Promise<WireSub | null>`、`Shop` の `plan?: Pack`（申し込み中は渡さない）、`usePay().refresh()`

- [ ] テスト: 1 枚あたりの値段（5:180 → 36 円、30:800 → 27 円）／`shop-plan` を選ぶと確認に「月 500 円」「自動で つづきます」「サブスクをやめる」／同意まで押せない → `subscribe` が呼ばれる／戻ると「25 枚 ふえました」と `sub-section`／やめる → 確かめ → 「◯日で おわります」・`shop-plan` は出ない／売っていなくても `sub-section` は出る／late の文。
- [ ] 失敗を見る → 実装 → 通る。E2E 1 本。画面を写真で確かめる。コミット。

### Task 5: ページ・文書・版

**Files:** Modify `public/legal/tokushoho.html`, `public/legal/terms.html`, `docs/firebase-setup.md`（2-40）, `README.md`, `docs/superpowers/HANDOFF.md`, `src/version.ts`

- [ ] サブスクの条項・作者の手順（`packs`・`plan`・知らせ 3 つ・鍵の権限・試し方）・版。全部のテスト・lint・build。コミット、プッシュ。

# アカウントを消す（v0.110.0）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans。チェックボックスで進みを付ける。

**Goal:** アプリの中から、本人がアカウント（ゲストの利用者も）を、その場で全部消せる。

**Architecture:** サーバーに `tools/cloud/leave.ts`。`leaving/{uid}` の印を書いてから消し、印のある人の呼び出しは入口で断る。毎時の見回りが、残りと、遅れて書かれた物を消す。アプリは、アカウントの窓から数を見せ、Apple の人だけ 1 回 Apple の画面へ行って、許可の取り消しに使う番号をもらう。

**Spec:** `docs/superpowers/specs/2027-01-02-review-needs-design.md`（4・7・8 章）

## Global Constraints

- 友だちへ渡った物は消さない。`users/{uid}/items/` を場所ごと消さない（1 点ずつ `deleteItem`）。
- 残してよいのは: 購入・サブスクの記録、通報（90 日）、`once/` の印（1 年）、`leaving/` の印（2 日）、友だちの服の絵の場所・友だちの仕事に入っている番号。
- サブスクが止められない・Apple でやめた・通信が切れたときは、何も消えていない。
- きろくに、メール・証明・番号（code・sub）を出さない。画面の文は大人向け。
- `SERVER_API = 39`。古いサーバーでは、ボタンを出さない。

## Review Focus

1. 交換でもらった服が、渡した人が消えたあとも開ける（Task 1 の友だちのテスト）。
2. 途中で落ちて、やり直す（Task 1: どの書き込みで落ちても、次で消え切る）。
3. 作成中の仕事が、消したあとに服を書く（Task 1: 見回りの 2 回めで消える）。
4. 消して入り直しても、はじめのチケットは 1 回だけ（Task 1）。
5. 別の Apple の人で戻ってきた（Task 3: 消さない）。

## Task 1: サーバー（消す・断る・見回り）
**Files:** Create `tools/cloud/leave.ts`, `tools/cloud/leave.test.ts`; Modify `store.ts`・`memoryStore.ts`・`api.ts`・`studioCore.ts`（sweep・CoreDeps）・`payment.ts`・`src/cloud/wire.ts`
**Produces:**
- `LeavingDoc { uid; at; stage: 'open' | 'done' | 'again'; next }`（作りながら変えた: 合わせた匿名の人は、1 人ずつ印を書く。見回りは `next` の早い順）
- CloudStore: `putLeaving(doc)`・`getLeaving(uid)`・`listLeaving(now, max)`・`deleteLeaving(uid)`・`putOnce(mark, { at, blocked? })`・`getOnce(mark)`・`deleteOnceBefore(at)`・`listOpenPurchases(uid)`・`eraseUser(uid)`（その人の記録を全部。何度でも同じ）
- CoreDeps: `deleteLogin?(uid): Promise<void>`。Caller: `ids?: string[]`（`google.com:{sub}` の形）
- op `leaveLook` → `WireLeaveLook { items; photos; tickets; bought; room?: string; sub?: true; admin?: true }`、op `leave` → `WireLeave { status: 'done' | 'working' | 'admin' | 'sub' | 'paid' }`
- [x] 失敗するテスト → 実装 → 通す

## Task 2: 本物の置き場（Firestore・Auth）
**Files:** Modify `functions/src/firestoreStore.ts`・`functions/src/index.ts`、Create `functions/test/leave.emu.ts`
- [x] エミュレーターで、Task 1 と同じ「番号が 1 つも残らない」を、全部の文書を読んで確かめる

## Task 3: アプリ（窓・Apple の行き来・ほかの端末）
**Files:** Create `src/appStudio/LeaveAccount.tsx`; Modify `googleRedirect.ts`（`LoginIntent` に `'leave'`・戻りの `code`）・`account.ts`（`confirmLeave`・`revokeApple`・`forgetEverything`）・`firebaseTransport.ts`・`fakeAuth.ts`・`fakeBackend.ts`・`remoteBackend.ts`・`backend.ts`・`Account.tsx`・`App.tsx`、E2E `e2e/leaveAccount.spec.ts`

## Task 4: 規約（日・英）・消し方のページ・README・HANDOFF・版・全体の確認・別の目の点検

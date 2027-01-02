# 絵の通報 Implementation Plan（v0.111.0）

**Goal:** ひろばのドールと、自分が作った絵を、絵の写しつきで作者に知らせられるようにする（審査で求められる「AI が作った絵・ほかの人の絵の通報」）。
**Spec:** `docs/superpowers/specs/2027-01-02-review-needs-design.md` の 6 章（見本 ④）。了承済み。作者が「作り始めてよい」（2027-01-02）。

## 決まり

- 1 日の上限は、いまの通報と合わせて 20 回（`REPORT_PER_DAY`）。写しは `reports/{id}/{名前}`、通報と一緒に 90 日で消える。「済み」でも消える。
- 置き場のパスに、利用者の番号を入れない（消した人の番号を残さない）。
- 作者への知らせは、管理者の端末へ、1 時間に 1 回。だれの・何がは載せない。
- `SERVER_API` = 40。古いサーバーでは、新しいボタンを出さない（言葉の通報は、いままでどおり）。
- 自分の絵は、送る前に「え と、かいた ことばが とどくよ」と 1 回たずねる（押しまちがいで送らない）。ドールは、⋯ の中なので、そのまま送る。

## Review Focus（ふつうの使い方のテストから落ちやすい所）

- ドールを出していない人・ゲストが通報する → 受ける。
- 通報する前に、相手が出し直した（key が変わった）→ pid で見つける。
- 絵の写しに失敗した → 通報そのものは届く。
- 写しを消す前に落ちた → 通報の記録が残り、次の見回りで消える。
- もとの仕事の記録が無い服（もらった・交換した）→ テーマの文は無しで届く。

## Task 1: サーバー

Files: `tools/cloud/report.ts`（新規）・`plazaChat.ts`・`ownerAlert.ts`・`store.ts`・`api.ts`・`adminApi.ts`・`src/cloud/wire.ts`／Test: `tools/cloud/report.test.ts`・`leave.test.ts`
- `ReportDoc.kind` に `'doll' | 'item'`、`nick?`・`pics?: ReportPic[]`・`theme?: string[]`・`name?`
- `fileReport(deps, doc, pics)`・`dropReport(deps, id)`・`reportPicture(deps, id, name)`・`itemReport(deps, uid, itemId)`。`plazaReport` に `doll: key`・`pid`
- op `itemReport`（利用者）・`reportPic`（PC のスタジオ）。`alertOwner(deps, 'report')`

## Task 2: アプリ

Files: `src/components/ReportPicture.tsx`（新規）・`ClosetItem.tsx`・`Album.tsx`・`DollCard.tsx`・`PlazaScreen.tsx`・`backend.ts`・`remoteBackend.ts`・`fakeBackend.ts`・`swHandlers.ts`／Test: `src/tests/reportPicture.test.tsx`・`e2e/report.spec.ts`

## Task 3: PC のスタジオ・規約・版・点検

Files: `PlazaPanel.tsx`・`src/studio/api.ts`・`tools/studio/api.ts`・`public/legal/*`・README・HANDOFF

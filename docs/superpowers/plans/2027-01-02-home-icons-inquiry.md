# ホームの絵のボタン・といあわせ・コメントの残し方 Implementation Plan（v0.112.0）

**Spec:** `docs/superpowers/specs/2027-01-02-home-icons-inquiry-design.md`

- [x] Task 1 サーバー: `tools/cloud/inquiry.ts`（`inquirySend`・`inquirySweep`）、`InquiryDoc`（inquiries/{id}）、`alertSoon`・`alertLate`（`ownerAlert.ts`。通報と共用）、op `inquiry`（利用者）・`inquiries`・`inquiryDone`（作者）、`eraseUser` 両方、`leaveScenario`。`SERVER_API` = 41
- [x] Task 2 コメント: `MailboxDoc.said`・`RoomDoc.chatN`、`chatLog`・`plazaReport`・`chatRemove`・`roomOut`、`chatSweep` から日数を外す、`pruneChat`
- [x] Task 3 アプリ: `HomeScreen.tsx`・`home.css`・絵 4 枚、`src/home/InquiryAsk.tsx`、`App.tsx`、`swHandlers.ts`
- [x] Task 4 PC のスタジオ（`InquiryPanel.tsx`）・規約・版・HANDOFF・写真

Review Focus: 一度も「つくる」を使っていないゲストの問い合わせ（利用者コードが無い）／古いサーバー／にぎやかな ひろば での静かな子の吹き出し／作った子が消したコメントが、吹き出しに戻らない／小さい画面（320×568）・横向きで、いちばん下の吹き出しが押せる

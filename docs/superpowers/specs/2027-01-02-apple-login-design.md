# 段階 A: Apple でも ログイン（設計書）

2027-01-02。計画: `plans/2027-01-02-store-apps-roadmap.md`。もとになる設計: `2026-11-23-login-design.md`（Google）。

**状態: 2027-01-02 に作者が了承（バンドル ID は `app.kisekae.dressup`）。登録を個人・法人のどちらでするかは、まだ決まっていない。**

## 1. なぜ・何を

- iOS のアプリで Google ログインを出すなら、Apple など同じ役目のログインも要る（審査の決まり 4.8）。Web に先に入れて、実機で確かめておく。
- できるようにすること: (1) Apple で入る・ログアウトする。(2) いまの端末のチケットと服が、そのまま Apple のアカウントのものになる。(3) 2 台めで入ると、合わさる。(4) Google で入っている人が、同じアカウントに Apple も つなげる（逆も）。
- しないこと: もう別々にできてしまった Google のアカウントと Apple のアカウントを、1 つにまとめること／アプリ版のログイン（段階 D）／アカウントを消すこと（段階 B）。
- 起きてはいけないこと: チケットや服が無くなる／Google のログインが、いまより悪くなる／設定が済む前に、押しても動かないボタンが出る。

## 2. 作り方の案

| 案 | 中身 | 良い所・弱い所 |
|---|---|---|
| **1. 画面を移る（すすめる）** | いまの Google と同じ道。Apple の画面へ移って、戻りの URL の # に付いた証明を Firebase に渡す | Google の道で、iPad のホーム画面アプリ・スマホで動いた実績がある。部品・戻りの確かめ・合わせる仕組みを使い回せる。Apple からは名前もメールも受け取らない（受け取るには別のサーバーの受け口が要る） |
| 2. 小さい窓（Firebase の `linkWithPopup`） | 別の窓で Apple の画面 | 作りは小さいが、ホーム画面アプリ・ほかのアプリの中のブラウザで、窓が止められやすい |
| 3. サーバーに受け口を作る（`form_post`） | Apple からの返事を、サーバーの関数が受ける | 名前・メールも取れるが、いまの遊びには要らない。サーバーの口と秘密の鍵が増える |

## 3. 画面

見本（左 = いま、中 = ログイン前、右 = Google で入っているとき。今の画面を仮に書きかえて撮ったもの）: `2027-01-02-apple-login/mock.png`

- **ログインしていないとき**: 「Appleで続ける」（黒）・「Googleで続ける」（白）。同じ大きさ。Apple の決まりは、言い方が 3 つ（Sign in / Sign up / Continue with Apple）だけ・ほかのログインのボタンより小さくしない・ロゴは自分で描かない。そのため、この 2 つだけは漢字にし、ロゴは Apple が配る絵を使う（見本のロゴは仮）。
- **Google で入っているとき**: 「ログイン中の Google アカウント …」の下に「Apple でも 入れるようにする［Appleで続ける］」（見本は「Appleをつなぐ」だったが、Apple のボタンの言い方の決まりに合わせた）。途中でログアウトしていたら、つながない。Apple だけで入っているときは、逆。両方なら、何も出さない。
- **Apple で入っているときの名前**: Apple からは受け取らないので、「なまえ（ひろば・コラボに でるよ）」があればそれを、無ければ「ログイン中」を出す。
- ほかの画面の「Google で ログイン」（ひろば・ポーズ・コラボ・グループ・チケットなど）は「ログイン」に変える（押すとアカウントの窓が開くのは同じ）。サーバーの文・規約・プライバシーも「Google か Apple」に直す。
- **まちがいを防ぐ札**: 空の端末で、はじめて使う Apple（または Google）で入ると、チケット 0 の新しいアカウントができる。「まえの ふくが ない ときは、ログアウトして、まえと おなじ ほうで ログインしてね」を、入ったあとの知らせに足す。

## 4. 仕組み

- `PendingLogin`（行く前の覚え）に `provider: 'google' | 'apple'` を足す。無ければ google（更新をまたいで戻って来た人のため）。
- `buildAuthUrl` を 2 つに分ける。Apple は `https://appleid.apple.com/auth/authorize`、`response_type=code id_token`・`response_mode=fragment`・**`scope` なし**。`prompt`・`login_hint` は付けない。`state`・`nonce`（SHA-256 の 16 進）は Google と同じ。**戻りに付く `code` は使わず、残さない**（読むのは `id_token` だけ。URL の # は、いままでどおり最初に消す）。
- `AuthPort.withToken` に provider を渡し、`OAuthProvider('apple.com').credential({ idToken, rawNonce })` で結び付ける・入る。
- **もう使われている Apple**（2 台め）: いまと同じく、合い言葉をもらう → 断りと一緒に返る証明で入る → 合わせる。入れなければ、もう 1 回 Apple の画面へ（Google の「画面なし」の行き来は、Apple では使えないので飛ばす）。
- **つなぐ**（`intent: 'add'`）: 名前のあるアカウントに、もう 1 つ結び付ける。もう使われていたら、**入り直しも、合わせもしない**。「この Apple は、ほかの アカウントで つかっているよ」と出すだけ。
- `AccountInfo` は `{ kind: 'user', providers, email, name }` に。「Google か」で分けている所（`isGoogle`・`signedInToGoogle`・名前の札・集計）を「入っているか」に直す。
- サーバー: 匿名かどうかは提供元を問わずに見ているので、**合わせる・ようこそのチケットは、そのまま動く**。変えるのは、ぶんせきの種類に `apple` を足すことと、文だけ。
- **隠しておく印**: `firebaseConfig.ts` の `APPLE_CLIENT_ID`。空の間は、Apple のボタンも「つなぐ」も出さない。だから、作者の設定の前に公開しても困らない。
- にせの裏側（`?studio=fake`）にも Apple を足し、画面テストは本物と同じ段取りを通す。きろくには provider の語だけ（証明・番号は出さない）。

## 5. 作者がすること（Apple Developer の登録のあと。20 分くらい）

1. App ID を作る。**バンドル ID は、アプリを出したあと変えられない**: `app.kisekae.dressup`（決まり）。「Sign in with Apple」をオン。
2. Services ID を作る: 案 `app.kisekae.dressup.web`。1 の App ID に結び付け、ドメイン `kake-git-hub.github.io`、戻り先 `https://kake-git-hub.github.io/DressUpGame/` を入れる。
3. 鍵（.p8）を作る。**1 回しか落とせない。チャットや GitHub に貼らない。**
4. Firebase の「ログイン方法」で Apple を有効にし、Services ID・チーム ID・鍵を入れる。
5. Services ID の文字だけを知らせてもらう（公開してよい値）→ こちらで `APPLE_CLIENT_ID` に入れて公開する。

くわしい手順は、作るときに `docs/firebase-setup.md` に足す。独自のドメインに替えるとき（段階 D）は、2 の戻り先を足すだけで、アカウントは変わらない。

## 6. 確かめ方

- 単体テスト: Apple の URL・戻りの読み取り（`code` が残らない）・provider なしの古い覚え・つなぐ の成功／もう使われている／取り消し・画面なしを飛ばす。
- 画面テスト: 入る・出る・2 台めで合わさる・つなぐ・印が空なら何も出ない。Google の今あるテストは、全部そのまま通る。
- 実機（設定のあと）: iPhone の Safari・iPhone のホーム画面アプリ・Android の Chrome で、入る → 出る → 入り直す。2 台で合わさる。**本物の Apple とつながるかは、設定が済むまで確かめられない。**

## 7. あとの段階に渡すこと

- 段階 B: Apple で入った人がアカウントを消すときは、Apple の側のつながりも外す（そのとき、もう 1 回 Apple に入ってもらって `code` を受け取り、サーバーが外す）。
- 段階 D: アプリ版は、同じチームの App ID を使うので、Web と同じ人になる見込み。

## 8. 調べたことと、確かめられていないこと（2027-01-02）

Apple の公式の説明で確かめた:

- `response_type` は `code` か `code id_token`（`id_token` だけは使えない）。`scope` を頼まなければ、`response_mode=fragment` を使える（[説明](https://developer.apple.com/documentation/signinwithapple/incorporating-sign-in-with-apple-into-other-platforms)）。
- 戻り先に `localhost` と IP アドレスは使えない。**作りかけを Mac や実機で試すときは、にせの裏側だけ**。本物の Apple は、公開したあとの版で確かめる。
- ドメインの登録に、印のファイルは要らない。Services ID は、もとになる App ID に結び付ける（[説明](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web/)）。

確かめられていない（実機の試しで見る）:

- `github.io` の下の場所を、Apple がドメインとして受け付けるか。断られたら、独自のドメインを先に用意する。
- Apple の証明に `nonce` がそのまま入っているか、Firebase が Apple の証明でも Google と同じように「もう使われている」の入り直しを通すか（Firebase の説明のページは、この作業場所から開けなかった）。入り直せないときの道（もう 1 回 Apple の画面へ）は、作っておく。
- Web とアプリで、同じ人の番号になるか（段階 D で見る）。

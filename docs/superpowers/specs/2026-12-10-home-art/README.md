# ホームのボタンの絵（2026-12-10、v0.78.0）

ホームの大きなボタン 4 つ（あそぶ・つくる・クローゼット・アルバム）を、字ではなく絵にした。作者の頼み: 「ホーム画面のボタンをテキストではなく絵を AI で生成してそれを使って」。

- 作る道具: `tools/art/homeArt.ts`（指示文は、その中の `PROMPTS`。キャラクター名・作品名・ブランド名を書かない、文字を入れない、の決まりつき）
- 絵柄の見本: 演出の絵と同じ `../2026-11-23-shop-art/style-reference.png`
- 画像生成: **4 枚**（1K・4:3。どれも 1 回で採用）
  1. `work/play-raw-mxh8z6ji.png` — あそぶ（見本の子が、ドレスと帽子を持っている）
  2. `work/create-raw-mxh8z4fa.png` — つくる（ミシンと、できていく服・はさみ・糸・まほうのつえ）
  3. `work/closet-raw-mxh8z7p5.png` — クローゼット（とびらの開いた たんす）
  4. `work/album-raw-mxh8z5dz.png` — アルバム（開いたアルバムとカメラ）
- 使っている絵: `src/assets/home/play.webp`・`create.webp`・`closet.webp`・`album.webp`（幅 640px。4 枚で約 121 KB）
- アプリでの読み込み: ホーム画面と一緒（オフライン用の先読みにも入る）
- 置き方: ボタンいっぱいに敷く（`object-fit: cover`）。ボタンの形は端末で変わる（ほぼ正方形〜横長）ので、主役をまんなかに置いた絵にしてある。はしは切れる
- 一覧: `sheet.jpg`

## 作り直すとき

```bash
NODE_USE_ENV_PROXY=1 GEMINI_API_KEY=dummy npx tsx tools/art/homeArt.ts <play|create|closet|album> <出力フォルダ> docs/superpowers/specs/2026-11-23-shop-art/style-reference.png
# 大きさ・圧縮だけをやり直す（画像生成なし）
npx tsx tools/art/homeArt.ts cut <raw> <出力の WebP>
```

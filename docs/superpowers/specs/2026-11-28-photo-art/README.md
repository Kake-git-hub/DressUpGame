# 演出の絵: 写真屋さんとスタジオ（2026-11-28）

ポーズ（v0.51.0）の、頼む・チケットを切る・写真が届く、の演出に使う絵。作者の言葉:「写真を取るのも、作ると同じような演出、流れとして。写真撮影のキャラクターを API で作成していいです」。洋服屋の店員（`../2026-11-23-shop-art/`）と同じ作り方。

- 作る道具: `tools/art/shopArt.ts` の `photo-order`・`photo-ticket`・`photo-deliver`・`photo-studio`（指示文は `PROMPTS`。キャラクター名・作品名を書かない、文字を入れない、の決まりつき）
- 絵柄の見本: `../2026-11-23-shop-art/style-reference.png`（店員のときと同じ）
- 画像生成: **4 枚**（どれも 1 回でできた。候補は作っていない）
  1. `work/photo-order-raw-mx0nrk79.png` — カメラをかまえる写真屋さん（ベレー帽・ベスト・首からカメラ）
  2. `work/photo-ticket-raw-mx0ns4zi.png` — チケットを切る（見本 + 1 を渡して、同じ人に）
  3. `work/photo-deliver-raw-mx0nsi5r.png` — 額に入った写真を届ける（同上。額の中は、ぼんやりした光だけ）
  4. `work/photo-studio-raw-mx0nsql7.png` — スタジオの中（人なし。まんなかは、文字を載せるために空けてある）
- 使う絵: `src/assets/photo/order.webp`・`ticket.webp`・`deliver.webp`・`studio.webp`（長い辺 768px。人は、緑の背景を抜いたもの）
- 一覧: `sheet.jpg`（左から 届ける・頼む・スタジオ・チケット）

作り直すとき（1 回の実行で 1 枚）:

```bash
NODE_USE_ENV_PROXY=1 GEMINI_API_KEY=dummy npx tsx tools/art/shopArt.ts photo-order <出力フォルダ> docs/superpowers/specs/2026-11-23-shop-art/style-reference.png
NODE_USE_ENV_PROXY=1 GEMINI_API_KEY=dummy npx tsx tools/art/shopArt.ts photo-ticket <出力フォルダ> <見本> <photo-order の raw>
```

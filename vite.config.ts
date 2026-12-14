import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const ASSET_TAG = 'r2'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'app-icon-192.png', 'app-icon-512.png'],
      manifest: {
        name: 'Kids Dress-Up Game',
        short_name: 'DressUp',
        description: 'A fun dress-up game for kids',
        theme_color: '#ff69b4',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'any',
        scope: '/DressUpGame/',
        start_url: '/DressUpGame/',
        icons: [
          {
            src: 'app-icon-192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'app-icon-512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'app-icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,jpeg,gif,webp,woff,woff2}'],
        // 元のアイコン（大きすぎる）と、スタジオ（遊ぶ側には要らない）を除外。
        // Firebase の部品（「つくる」を本物で開いたときだけ使う。どのみち通信が要る）も、先読みしない。
        // 演出の絵（洋服屋さん・写真屋さんの店員とお店。注文したとき・届いたときだけ使う）も、先読みしない
        globIgnores: ['**/app-icon.png', '**/studio*', '**/firebaseTransport*', '**/assets/{shop,order,ticket,deliver,studio}-*.webp'],
        // スタジオのページを開いたとき、ゲームの画面を返さない
        navigateFallbackDenylist: [/\/studio\.html/],
        runtimeCaching: [
          {
            // 素材の一覧: オンラインなら最新、つながらなければ前回のもの
            urlPattern: /\/(DressUpGame-content|e2e-content)\/manifest\.json$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'content-manifest',
              networkTimeoutSeconds: 4,
            }
          },
          {
            // 素材の画像: ファイル名に内容のハッシュが入っているので、一度取れば変わらない
            urlPattern: /\/(DressUpGame-content|e2e-content)\/files\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'content-files',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 3000 }
            }
          }
        ]
      }
    })
  ],
  base: '/DressUpGame/',
  build: {
    // スタジオは別ページ。開いたときだけ読み込まれる
    rollupOptions: {
      input: { main: 'index.html', studio: 'studio.html' },
      // ファイルの名前の印（ASSET_TAG）。v0.95.1 の公開で、0 バイトのファイルが配られ、それを覚えた端末が真っ白のままになった。
      // 名前が同じだと、端末は取り直さないので、印を変えて、全部の名前を変える（また起きたら、印を上げる）
      output: {
        entryFileNames: `assets/[name]-[hash]-${ASSET_TAG}.js`,
        chunkFileNames: `assets/[name]-[hash]-${ASSET_TAG}.js`,
        assetFileNames: `assets/[name]-[hash]-${ASSET_TAG}[extname]`,
      },
    },
  },
})

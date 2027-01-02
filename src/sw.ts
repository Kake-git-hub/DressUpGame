/// <reference lib="webworker" />
// Service Worker。画面の部品の先読み（オフラインでも遊べる）と、素材のキャッシュと、新着の知らせ（固定の題名・無音・数の 1）。
// 前は vite-plugin-pwa の自動の作り（generateSW）だった。その設定（vite.config.ts の workbox）を、同じ動きのまま、ここへ移した
// （docs/superpowers/specs/2026-12-19-badge-push-design.md の 6 節の表）。
// 新しい版はすぐ入れ替える（registerType: 'autoUpdate' と同じ動き。src/pwaUpdate.ts の幕・読み込み直しは、これを前提にしている）
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import { noticeInEnglish } from './i18n/noticeLang';
import { handleNotificationClick, handlePush, type WorkerScope } from './notify/swHandlers';

declare const self: ServiceWorkerGlobalScope;

self.skipWaiting();
clientsClaim();
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// ページを開いたときは、先読みした index.html を返す（オフラインでも開ける）。
// スタジオのページを開いたときは、ゲームの画面を返さない
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/\/studio\.html/] }));

// 素材の一覧: オンラインなら最新、つながらなければ前回のもの。
// キャッシュの名前は、前の版と同じ（端末にある分を、そのまま使う）
registerRoute(
  /\/(DressUpGame-content|e2e-content)\/manifest\.json$/,
  new NetworkFirst({ cacheName: 'content-manifest', networkTimeoutSeconds: 4 }),
);

// 素材の画像: ファイル名に内容のハッシュが入っているので、一度取れば変わらない
registerRoute(
  /\/(DressUpGame-content|e2e-content)\/files\//,
  new CacheFirst({
    cacheName: 'content-files',
    plugins: [new CacheableResponsePlugin({ statuses: [0, 200] }), new ExpirationPlugin({ maxEntries: 3000 })],
  }),
);

const scope: WorkerScope = {
  registration: self.registration,
  navigator: self.navigator as WorkerScope['navigator'],
  clients: self.clients,
};

// 知らせ（data.badge）を受けたとき: 新着があれば通知を 1 件出して 1 を付ける。無ければ消す
self.addEventListener('push', (event) => {
  event.waitUntil(noticeInEnglish().then((english) => handlePush(scope, event.data, english)));
});

// 通知を押したとき: 開いている画面を前に出す。無ければ開く
self.addEventListener('notificationclick', (event) => {
  event.waitUntil(handleNotificationClick(scope, event.notification));
});

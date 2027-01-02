import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { registerSW } from 'virtual:pwa-register'
import { setupAutoUpdate } from './pwaUpdate'
import { diag } from './services/diag'
import { captureReturn } from './cloud/googleRedirect'
import { APP_VERSION } from './version'
import { curtainText, startLang } from './i18n/boot'
import { lang } from './i18n/lang'
import { rememberNoticeLang } from './i18n/noticeLang'
// ホーム画面への追加の案内: ブラウザの知らせを、いちばん最初から聞いておく（home/installHint.ts）
import './home/installBoot'

// 本体が始まった印（index.html の見張りが見る。v0.95.2）
;(window as unknown as { __dressupBooted?: boolean }).__dressupBooted = true

// Google のログイン（方法 2）から戻った直後なら、URL の # を、いちばん最初に取り込んで消す。
// 自動の更新（下の setupAutoUpdate）で読み込み直されても、戻りが無くならないように、先に session へ移しておく
const loginReturned = captureReturn({
  location: window.location,
  history: window.history,
  local: (() => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })(),
  session: (() => {
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  })(),
});

// 端末の上で起きたことの覚え書き（警告・エラー）。版数を 5 回押して「log」で見る
diag.install(console, window)
diag.note('start', `v${APP_VERSION}`)
if (loginReturned) diag.note('login', 'back', 'captured')

// アプリを開いたとき・画面に戻ったときに更新を確認し、あれば自動で更新する
// 開いたときは、確認が済むまで、短い幕を出す（index.html の #boot-curtain）
const curtain = document.getElementById('boot-curtain')
setupAutoUpdate(registerSW, curtain ? {
  show: (updating) => {
    curtain.textContent = curtainText(updating)
    curtain.hidden = false
  },
  hide: () => {
    curtain.hidden = true
  },
} : undefined)

const draw = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
// 日本語は、いままでどおり すぐ描く。英語は、辞書を読んでから描く（読めなければ日本語）
const words = startLang()
if (words) void words.then(draw).then(() => rememberNoticeLang(lang()))
else {
  draw()
  void rememberNoticeLang('ja')
}

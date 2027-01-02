// 新着の知らせの登録とバッジ（アプリ側）。宛先の読み書きは、つなぎ役（StudioBackend）の op を通す。
// 通知の部品（firebase/messaging）は、つなぎ役の pushToken の中でだけ読み込む（ここでは読み込まない）。
// memo-note（usefulapp）の src/notify/push.ts を下敷きにしたもの
import type { StudioBackend } from '../cloud/backend'

export type EnableResult = 'enabled' | 'denied' | 'unsupported'

type BadgeNavigator = Navigator & {
  setAppBadge?: (n?: number) => Promise<void>
  clearAppBadge?: () => Promise<void>
  standalone?: boolean
}

const DEVICE_KEY = 'dressup_push_device'
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

function nav(): BadgeNavigator | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator as BadgeNavigator)
}

/** iPhone で、ホーム画面に置いたアプリとして開いているか（設定の案内を変えるため） */
export function devicePlatform(): 'iphone-app' | 'iphone-browser' | 'other' {
  const n = nav()
  if (!n || !/iPhone|iPad|iPod/.test(n.userAgent ?? '')) return 'other'
  const standalone = n.standalone === true
    || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches)
  return standalone ? 'iphone-app' : 'iphone-browser'
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20))
  return Array.from(bytes, (b) => ID_CHARS[b % ID_CHARS.length]).join('')
}

/** この端末の印。無ければ乱数 20 字を作って覚える（保存できない端末でも、投げない） */
export function deviceId(storage?: Pick<Storage, 'getItem' | 'setItem'>): string {
  let store = storage
  try {
    store ??= localStorage
  } catch {
    store = undefined
  }
  try {
    const saved = store?.getItem(DEVICE_KEY)
    if (saved) return saved
  } catch {
    // 読めなければ、作り直す
  }
  const id = randomId()
  try {
    store?.setItem(DEVICE_KEY, id)
  } catch {
    // 覚えられなくても、この場の動きは続ける
  }
  return id
}

/** このアプリが出したままの通知をすべて閉じる。使えない端末・失敗は気にしない */
async function closeShownNotifications(): Promise<void> {
  try {
    const registration = await nav()?.serviceWorker?.getRegistration()
    const shown = await registration?.getNotifications()
    for (const notification of shown ?? []) notification.close()
  } catch {
    // 片づけられなくても、ほかの動きは止めない
  }
}

/** 新着があればバッジ（数の 1）を付け、なければ消す（消すときは、出したままの通知も閉じる）。使えない端末・失敗は気にしない */
export function syncBadge(hasNew: boolean): void {
  const n = nav()
  try {
    if (!hasNew) {
      n?.clearAppBadge?.()?.catch(() => {})
      // 出したままの通知も片づける。残っていると、読んだあとも印が付いたままになる
      void closeShownNotifications()
      return
    }
    n?.setAppBadge?.(1)?.catch(() => {})
  } catch {
    // バッジが付かなくても困らない
  }
}

/** 通知を受ける仕組みがある端末か */
function canPush(): boolean {
  return 'serviceWorker' in (nav() ?? {}) && typeof PushManager !== 'undefined' && typeof Notification !== 'undefined'
}

/** 受け取りたいのに、この端末では届かないわけ。ask = 許可を まだ聞いていない、null = 届く用意ができている */
export function pushTrouble(): 'unsupported' | 'denied' | 'ask' | null {
  if (!canPush()) return 'unsupported'
  return Notification.permission === 'denied' ? 'denied' : Notification.permission === 'granted' ? null : 'ask'
}

/** 登録済みの Service Worker。無ければ null */
async function readyRegistration(): Promise<ServiceWorkerRegistration | null> {
  const sw = nav()!.serviceWorker
  if (!(await sw.getRegistration())) return null
  return sw.ready
}

/** この端末で新着の知らせを受ける。設定画面のタップから直接呼ぶこと。サーバーの失敗は投げる */
export async function enablePush(backend: StudioBackend): Promise<EnableResult> {
  if (!canPush()) return 'unsupported'
  // 許可の確認はタップの直後に出す（iPhone はタップから間をおくと出せない）ので、何よりも先に呼ぶ
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return 'denied'
  const registration = await readyRegistration()
  if (!registration) return 'unsupported'
  return backend.pushOn(deviceId(), registration)
}

/** この端末で知らせを受けているか（サーバーに、この端末の宛先があるか） */
export async function isPushEnabled(backend: StudioBackend): Promise<boolean> {
  return backend.pushState(deviceId())
}

/** この端末の受信の登録をやめる（サーバーの宛先には触らない）。投げない */
export async function unsubscribePush(): Promise<void> {
  await unsubscribe().catch(() => undefined)
}
async function unsubscribe(): Promise<void> {
  const registration = await nav()?.serviceWorker?.getRegistration()
  const subscription = await registration?.pushManager?.getSubscription()
  await subscription?.unsubscribe()
}

/**
 * この端末で知らせを受けるのをやめる: バッジを消し、サーバーの宛先を消し、受信の登録をやめる（宛先はこれで使えなくなる）。
 * ログアウトより前に呼ぶ（宛先を消すにはログインが要る）。何が失敗しても投げない。
 */
export async function disablePush(backend: StudioBackend): Promise<void> {
  syncBadge(false)
  await Promise.allSettled([
    (async () => backend.pushOff(deviceId()))(),
    (async () => unsubscribe())(),
  ])
}

/**
 * 入ったときに 1 回呼ぶ。オンなら宛先を取り直して書き直す（宛先はときどき入れ替わる）。
 * 端末の設定で許可が外されていたら宛先を消す。オフなら何もしない（通知の部品も読み込まない）。投げない。
 */
export async function refreshPush(backend: StudioBackend): Promise<void> {
  try {
    if (!canPush()) return
    const id = deviceId()
    if (!(await backend.pushState(id))) return
    if (Notification.permission !== 'granted') {
      await backend.pushOff(id)
      return
    }
    const registration = await readyRegistration()
    if (registration) await backend.pushOn(id, registration)
  } catch {
    // 取り直せなくても、アプリの動きは止めない
  }
}

/** この端末で知らせをオンにした印（'1'）。オンにしたら書き、オフ・ログアウトで消す。起動のときに、つないで宛先を取り直すため */
export const PUSH_ON_KEY = 'dressup_push_on'

/** この端末で知らせをオンにしてあるか（印を読む。読めなければ false） */
export function pushOnHere(): boolean {
  try {
    return localStorage.getItem(PUSH_ON_KEY) === '1'
  } catch {
    return false
  }
}

/** オンにした印を書く・消す。保存できなくても投げない */
export function markPushOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(PUSH_ON_KEY, '1')
    else localStorage.removeItem(PUSH_ON_KEY)
  } catch {
    // 覚えられなくても、この場の動きは続ける
  }
}

/** この端末で、自分で知らせをオフにした印（'1'）。無ければ、オンが基本（v0.104.0） */
const PUSH_OFF_KEY = 'dressup_push_off'

export function pushOffHere(): boolean {
  try {
    return localStorage.getItem(PUSH_OFF_KEY) === '1'
  } catch {
    return false
  }
}

export function markPushOff(off: boolean): void {
  try {
    if (off) localStorage.setItem(PUSH_OFF_KEY, '1')
    else localStorage.removeItem(PUSH_OFF_KEY)
  } catch {
    // 覚えられなくても、この場の動きは続ける
  }
}

/**
 * 知らせは、オンが基本（v0.104.0）。つながったら 1 回呼ぶ。自分でオフにした端末では、何もしない。投げない。
 * 許可がもうあれば、だまって宛先を書く（宛先がサーバーから消えていても、入れ直す）。
 * まだ聞いていなければ 'ask'（許可の確認は、押したその場でしか出せないので、ホームの札で押してもらう）。断られていたら、宛先を消すだけ。
 */
export async function defaultPush(backend: StudioBackend): Promise<'ask' | 'done'> {
  try {
    if (pushOffHere() || !canPush()) return 'done'
    if (Notification.permission === 'denied') {
      await refreshPush(backend)
      return 'done'
    }
    const registration = await readyRegistration()
    if (!registration) return 'done'
    if (Notification.permission !== 'granted') return 'ask'
    if ((await backend.pushOn(deviceId(), registration)) === 'enabled') markPushOn(true)
  } catch {
    // 入れられなくても、アプリの動きは止めない（次に開いたとき、また ためす）
  }
  return 'done'
}

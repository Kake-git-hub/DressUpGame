import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StudioBackend } from '../cloud/backend'
import { defaultPush, deviceId, devicePlatform, disablePush, enablePush, isPushEnabled, markPushOff, pushOnHere, refreshPush, syncBadge } from '../notify/push'

/** 通知が使える端末のふり。permission は許可の答え */
function supportedDevice(permission: NotificationPermission = 'granted', registered = true) {
  const unsubscribe = vi.fn(async () => true)
  const registration = {
    pushManager: { getSubscription: vi.fn(async () => ({ unsubscribe })) },
    getNotifications: vi.fn(async () => [] as { close(): void }[]),
  }
  const nav = {
    userAgent: 'Mozilla/5.0 (Linux; Android 15)',
    setAppBadge: vi.fn(async () => {}),
    clearAppBadge: vi.fn(async () => {}),
    serviceWorker: {
      getRegistration: vi.fn(async () => (registered ? registration : undefined)),
      ready: Promise.resolve(registration),
    },
  }
  const requestPermission = vi.fn(async () => permission)
  vi.stubGlobal('navigator', nav)
  vi.stubGlobal('PushManager', function PushManager() {})
  vi.stubGlobal('Notification', { permission, requestPermission })
  return { nav, registration, unsubscribe, requestPermission }
}

function fakeBackend(over: Partial<StudioBackend> = {}) {
  const b = {
    pushOn: vi.fn(async () => 'enabled' as const),
    pushOff: vi.fn(async () => {}),
    pushState: vi.fn(async () => true),
    ...over,
  }
  return b as typeof b & StudioBackend
}

beforeEach(() => {
  localStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

describe('syncBadge', () => {
  it('あれば setAppBadge(1)（点にはしない）', () => {
    const { nav } = supportedDevice()
    syncBadge(true)
    expect(nav.setAppBadge).toHaveBeenCalledWith(1)
    expect(nav.clearAppBadge).not.toHaveBeenCalled()
  })
  it('なければ clearAppBadge を呼び、出たままの通知も閉じる', async () => {
    const { nav, registration } = supportedDevice()
    const shown = [{ close: vi.fn() }, { close: vi.fn() }]
    registration.getNotifications.mockResolvedValue(shown)
    syncBadge(false)
    await new Promise((r) => setTimeout(r, 0))
    expect(nav.clearAppBadge).toHaveBeenCalledTimes(1)
    expect(nav.setAppBadge).not.toHaveBeenCalled()
    for (const n of shown) expect(n.close).toHaveBeenCalledTimes(1)
  })
  it('あるときは通知を閉じない', async () => {
    const { registration } = supportedDevice()
    syncBadge(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(registration.getNotifications).not.toHaveBeenCalled()
  })
  it('機能が無い端末・失敗する端末でも投げない', async () => {
    vi.stubGlobal('navigator', { userAgent: 'x' })
    expect(() => syncBadge(true)).not.toThrow()
    expect(() => syncBadge(false)).not.toThrow()
    const { nav } = supportedDevice()
    nav.setAppBadge.mockRejectedValue(new Error('x'))
    nav.clearAppBadge.mockRejectedValue(new Error('x'))
    expect(() => syncBadge(true)).not.toThrow()
    expect(() => syncBadge(false)).not.toThrow()
    await new Promise((r) => setTimeout(r, 0))
  })
})

describe('devicePlatform', () => {
  it('iPhone の Safari / ホーム画面 / ほか', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' })
    expect(devicePlatform()).toBe('iphone-browser')
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone)', standalone: true })
    expect(devicePlatform()).toBe('iphone-app')
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 15)' })
    expect(devicePlatform()).toBe('other')
  })
})

describe('deviceId', () => {
  it('2 回で同じ。20 字で、dressup_push_device に覚える', () => {
    const a = deviceId()
    expect(a).toHaveLength(20)
    expect(deviceId()).toBe(a)
    expect(localStorage.getItem('dressup_push_device')).toBe(a)
  })
  it('覚えてある値はそのまま使う', () => {
    localStorage.setItem('dressup_push_device', 'kept-device')
    expect(deviceId()).toBe('kept-device')
  })
  it('保存できない端末でも投げない', () => {
    const storage = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } }
    expect(deviceId(storage)).toHaveLength(20)
  })
})

describe('enablePush', () => {
  it('許可を先に聞き、通ったら registration を渡して pushOn する', async () => {
    const { requestPermission, registration } = supportedDevice()
    const backend = fakeBackend()
    expect(await enablePush(backend)).toBe('enabled')
    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(backend.pushOn).toHaveBeenCalledWith(deviceId(), registration)
  })
  it('許可が出なければ denied で、pushOn を呼ばない', async () => {
    supportedDevice('denied')
    const backend = fakeBackend()
    expect(await enablePush(backend)).toBe('denied')
    expect(backend.pushOn).not.toHaveBeenCalled()
  })
  it('登録済みの Service Worker が無ければ unsupported', async () => {
    supportedDevice('granted', false)
    const backend = fakeBackend()
    expect(await enablePush(backend)).toBe('unsupported')
    expect(backend.pushOn).not.toHaveBeenCalled()
  })
  it('Push の無い端末は、許可も聞かず unsupported', async () => {
    const { requestPermission } = supportedDevice()
    vi.stubGlobal('PushManager', undefined)
    expect(await enablePush(fakeBackend())).toBe('unsupported')
    expect(requestPermission).not.toHaveBeenCalled()
  })
  it('許可が出て backend が unsupported なら unsupported', async () => {
    supportedDevice()
    const backend = fakeBackend({ pushOn: vi.fn(async () => 'unsupported' as const) })
    expect(await enablePush(backend)).toBe('unsupported')
  })
  it('pushOn が投げたら、そのまま投げる', async () => {
    supportedDevice()
    const backend = fakeBackend({ pushOn: vi.fn(async () => { throw new Error('boom') }) })
    await expect(enablePush(backend)).rejects.toThrow('boom')
  })
})

describe('disablePush / isPushEnabled', () => {
  it('バッジを消し、pushOff し、購読を解く', async () => {
    const { nav, unsubscribe } = supportedDevice()
    const backend = fakeBackend()
    await disablePush(backend)
    expect(nav.clearAppBadge).toHaveBeenCalled()
    expect(backend.pushOff).toHaveBeenCalledWith(deviceId())
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
  it('どれが失敗しても投げず、ほかは進む', async () => {
    const { unsubscribe } = supportedDevice()
    const backend = fakeBackend({ pushOff: vi.fn(async () => { throw new Error('x') }) })
    await expect(disablePush(backend)).resolves.toBeUndefined()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
  it('isPushEnabled は pushState を、この端末の id で聞く', async () => {
    const backend = fakeBackend()
    expect(await isPushEnabled(backend)).toBe(true)
    expect(backend.pushState).toHaveBeenCalledWith(deviceId())
  })
})

describe('refreshPush', () => {
  it('許可が外れていたら pushOff（pushOn はしない）', async () => {
    supportedDevice('denied')
    const backend = fakeBackend()
    await refreshPush(backend)
    expect(backend.pushOff).toHaveBeenCalledWith(deviceId())
    expect(backend.pushOn).not.toHaveBeenCalled()
  })
  it('オンで許可されていれば、宛先を pushOn で書き直す', async () => {
    const { registration } = supportedDevice()
    const backend = fakeBackend()
    await refreshPush(backend)
    expect(backend.pushOn).toHaveBeenCalledWith(deviceId(), registration)
    expect(backend.pushOff).not.toHaveBeenCalled()
  })
  it('オフの端末では何もしない', async () => {
    supportedDevice()
    const backend = fakeBackend({ pushState: vi.fn(async () => false) })
    await refreshPush(backend)
    expect(backend.pushOn).not.toHaveBeenCalled()
    expect(backend.pushOff).not.toHaveBeenCalled()
  })
  it('失敗しても投げない', async () => {
    supportedDevice()
    const backend = fakeBackend({ pushState: vi.fn(async () => { throw new Error('x') }) })
    await expect(refreshPush(backend)).resolves.toBeUndefined()
  })
})

describe('defaultPush（知らせは、オンが基本。v0.104.0）', () => {
  afterEach(() => localStorage.clear())
  it('許可がもうあれば、サーバーに宛先が無くても、だまって入れる', async () => {
    const { registration } = supportedDevice('granted')
    const backend = fakeBackend({ pushState: vi.fn(async () => false) })
    expect(await defaultPush(backend)).toBe('done')
    expect(backend.pushOn).toHaveBeenCalledWith(deviceId(), registration)
    expect(pushOnHere()).toBe(true)
  })
  it('まだ聞いていなければ ask（ここでは、許可の確認を出さない・宛先も書かない）', async () => {
    supportedDevice('default')
    const backend = fakeBackend()
    expect(await defaultPush(backend)).toBe('ask')
    expect(backend.pushOn).not.toHaveBeenCalled()
  })
  it('自分でオフにした端末・断られた端末では、オンにしない', async () => {
    supportedDevice('granted')
    markPushOff(true)
    const backend = fakeBackend()
    expect(await defaultPush(backend)).toBe('done')
    markPushOff(false)
    supportedDevice('denied')
    expect(await defaultPush(backend)).toBe('done')
    expect(backend.pushOn).not.toHaveBeenCalled()
  })
  it('受けられない端末・サーバーの失敗でも、投げない', async () => {
    expect(await defaultPush(fakeBackend())).toBe('done')
    supportedDevice('granted')
    expect(await defaultPush(fakeBackend({ pushOn: vi.fn(async () => { throw new Error('x') }) }))).toBe('done')
  })
})

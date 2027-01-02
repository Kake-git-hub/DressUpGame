/**
 * Service Worker（src/sw.ts）の中身のテスト: 知らせを受けたとき・通知を押したとき
 * （memo-note の src/notify/swHandlers.test.ts を下敷きに、題名・開く先・setAppBadge(1) を合わせたもの）
 */
import { describe, expect, it, vi } from 'vitest';
import { badgeFromPush, handleNotificationClick, handlePush, ALERT_TITLE, INQUIRY_TITLE, NOTICE_TITLE, REPORT_TITLE, type WorkerScope } from '../notify/swHandlers';

function scope(withBadge = true) {
  const s = {
    registration: { showNotification: vi.fn<(t: string, o?: NotificationOptions) => Promise<void>>(async () => {}) },
    navigator: withBadge
      ? { setAppBadge: vi.fn<(n?: number) => Promise<void>>(async () => {}), clearAppBadge: vi.fn(async () => {}) }
      : {},
    clients: {
      matchAll: vi.fn(async (): Promise<object[]> => []),
      openWindow: vi.fn<(url: string) => Promise<null>>(async () => null),
    },
  };
  return s satisfies WorkerScope;
}
const push = (value: unknown) => ({ json: () => value });

describe('NOTICE_TITLE', () => {
  it('題名は固定（だれから・何が、は載せない）', () => {
    expect(NOTICE_TITLE).toBe('あたらしい おしらせが あるよ');
  });
});

describe('badgeFromPush', () => {
  it('data.badge が 1 なら true', () => {
    expect(badgeFromPush(push({ data: { badge: '1' } }))).toBe(true);
  });
  it('数が大きくても true・0・無い・壊れている・数でない・負の値は false', () => {
    expect(badgeFromPush(push({ data: { badge: '5' } }))).toBe(true);
    expect(badgeFromPush(push({ data: { badge: '0' } }))).toBe(false);
    expect(badgeFromPush(null)).toBe(false);
    expect(badgeFromPush(undefined)).toBe(false);
    expect(badgeFromPush(push({}))).toBe(false);
    expect(badgeFromPush(push(null))).toBe(false);
    expect(badgeFromPush(push({ data: { badge: 'x' } }))).toBe(false);
    expect(badgeFromPush(push({ data: { badge: '-2' } }))).toBe(false);
    expect(badgeFromPush(push({ data: { badge: '1.5' } }))).toBe(false);
    expect(badgeFromPush({ json: () => { throw new Error('not json'); } })).toBe(false);
  });
});

describe('handlePush', () => {
  it('英語を選んだ端末には、英語の題', async () => {
    const s = scope();
    await handlePush(s, push({ data: { badge: '1' } }), true);
    expect(s.registration.showNotification).toHaveBeenCalledWith('You have news in Kisekae Dress-Up', { silent: true, tag: 'n' });
  });
  it('新着ありなら、固定の題名・本文なし・無音・tag n の通知を 1 件出し、数の 1 を付ける', async () => {
    const s = scope();
    await handlePush(s, push({ data: { badge: '1' } }));
    expect(s.registration.showNotification).toHaveBeenCalledTimes(1);
    expect(s.registration.showNotification).toHaveBeenCalledWith('あたらしい おしらせが あるよ', { silent: true, tag: 'n' });
    expect(s.navigator.setAppBadge).toHaveBeenCalledTimes(1);
    // 点（引数なし）ではなく、数の 1
    expect(s.navigator.setAppBadge?.mock.calls[0]).toEqual([1]);
    expect(s.navigator.clearAppBadge).not.toHaveBeenCalled();
  });
  it('作者への連絡（alert）は、わけの分かる題名と本文で出す。知らない印は、ふつうの知らせ', async () => {
    const s = scope();
    await handlePush(s, push({ data: { badge: '1', alert: 'cap' } }));
    expect(s.registration.showNotification).toHaveBeenCalledWith(ALERT_TITLE, { body: expect.stringContaining('ai.studio/spend'), tag: 'alert' });
    const report = scope();
    await handlePush(report, push({ data: { badge: '1', alert: 'report' } }));
    expect(report.registration.showNotification).toHaveBeenCalledWith(REPORT_TITLE, { body: expect.stringContaining('つうほう'), tag: 'report' });
    const asked = scope();
    await handlePush(asked, push({ data: { badge: '1', alert: 'inquiry' } }));
    expect(asked.registration.showNotification).toHaveBeenCalledWith(INQUIRY_TITLE, { body: expect.stringContaining('といあわせ'), tag: 'inquiry' });
    const other = scope();
    await handlePush(other, push({ data: { badge: '1', alert: 'toString' } }));
    expect(other.registration.showNotification).toHaveBeenCalledWith(NOTICE_TITLE, { silent: true, tag: 'n' });
  });
  it('なしのときは、出したままの通知も閉じる。ありのときは閉じない', async () => {
    const shown = [{ close: vi.fn() }, { close: vi.fn() }];
    const withShown = () => {
      const s = scope();
      return { ...s, registration: { ...s.registration, getNotifications: vi.fn(async () => shown) } };
    };
    await handlePush(withShown(), push({ data: { badge: '1' } }));
    expect(shown[0].close).not.toHaveBeenCalled();
    await handlePush(withShown(), push({ data: { badge: '0' } }));
    expect(shown[0].close).toHaveBeenCalledTimes(1);
    expect(shown[1].close).toHaveBeenCalledTimes(1);
  });
  it('なし・空・読めないときは、何も出さず、バッジを消す', async () => {
    for (const data of [push({ data: { badge: '0' } }), null, push({}), { json: () => { throw new Error('bad'); } }]) {
      const s = scope();
      await handlePush(s, data);
      expect(s.registration.showNotification).not.toHaveBeenCalled();
      expect(s.navigator.setAppBadge).not.toHaveBeenCalled();
      expect(s.navigator.clearAppBadge).toHaveBeenCalledTimes(1);
    }
  });
  it('通知の一覧を取れなくても、バッジは消す', async () => {
    const s = scope();
    const broken = { ...s, registration: { ...s.registration, getNotifications: vi.fn(async () => { throw new Error('no'); }) } };
    await expect(handlePush(broken, push({ data: { badge: '0' } }))).resolves.toBeUndefined();
    expect(s.navigator.clearAppBadge).toHaveBeenCalledTimes(1);
  });
  it('バッジの機能が無くても、通知は出す', async () => {
    const s = scope(false);
    await handlePush(s, push({ data: { badge: '1' } }));
    expect(s.registration.showNotification).toHaveBeenCalledTimes(1);
  });
  it('バッジ・通知が失敗しても、もう片方はやり、投げない', async () => {
    const s = scope();
    s.navigator.setAppBadge?.mockRejectedValueOnce(new Error('bad'));
    await expect(handlePush(s, push({ data: { badge: '1' } }))).resolves.toBeUndefined();
    expect(s.registration.showNotification).toHaveBeenCalledTimes(1);

    const t = scope();
    t.registration.showNotification.mockRejectedValueOnce(new Error('nope'));
    await expect(handlePush(t, push({ data: { badge: '1' } }))).resolves.toBeUndefined();
    expect(t.navigator.setAppBadge).toHaveBeenCalledWith(1);
  });
});

describe('handleNotificationClick', () => {
  it('通知を閉じ、開いている画面があればそれを前に出す', async () => {
    const s = scope();
    const focus = vi.fn(async () => {});
    s.clients.matchAll.mockResolvedValueOnce([{ focus }]);
    const close = vi.fn();
    await handleNotificationClick(s, { close });
    expect(close).toHaveBeenCalledTimes(1);
    expect(s.clients.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(s.clients.openWindow).not.toHaveBeenCalled();
  });
  it('開いている画面が無ければ /DressUpGame/ を開く', async () => {
    const s = scope();
    const close = vi.fn();
    await handleNotificationClick(s, { close });
    expect(close).toHaveBeenCalledTimes(1);
    expect(s.clients.openWindow).toHaveBeenCalledWith('/DressUpGame/');
  });
  it('focus を持たないもの（画面でない）しか無ければ、開く', async () => {
    const s = scope();
    s.clients.matchAll.mockResolvedValueOnce([{}]);
    await handleNotificationClick(s, { close: vi.fn() });
    expect(s.clients.openWindow).toHaveBeenCalledWith('/DressUpGame/');
  });
});

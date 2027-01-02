/**
 * スタジオの裏側を用意する。fake = 端末の中だけで動く偽物、real = 本物（Firebase のサーバーの関数）
 */
import type { StudioMode } from '../appStudio/unlock';
import { BackendError } from './backend';
import type { StudioBackend } from './backend';
import { createFakeBackend } from './fakeBackend';
import type { FakeBackend, FakeOptions } from './fakeBackend';
import type { WireNotices } from './wire';
import { createRemoteBackend } from './remoteBackend';
import type { StudioTransport } from './remoteBackend';

// はじめの「まだ見ていない」（形がちがえば、無いのと同じ）
function noticesOption(saved: unknown): WireNotices | undefined {
  if (typeof saved !== 'object' || saved === null) return undefined;
  const n = saved as Record<string, unknown>;
  const codes = (list: unknown) => (Array.isArray(list) ? list.filter((code): code is string => typeof code === 'string') : []);
  return { mail: n.mail === true, hearts: n.hearts === true, collab: n.collab === true, arrivals: n.arrivals === true, rooms: codes(n.rooms), chats: codes(n.chats) };
}

// 偽物の速さなど（テストと確認用。端末の保存から読む）
function fakeOptions(): FakeOptions {
  try {
    const saved = JSON.parse(localStorage.getItem('dressup_fake_options') ?? '{}') as FakeOptions;
    return typeof saved === 'object' && saved !== null ? { appleOther: saved.appleOther, noLeave: saved.noLeave, leaveResult: saved.leaveResult, gone: saved.gone, delayMs: saved.delayMs, failCategories: saved.failCategories, tickets: saved.tickets, admin: saved.admin, offline: saved.offline, planMs: saved.planMs, oldServer: saved.oldServer, noPhotoLook: saved.noPhotoLook === true, loginFail: typeof saved.loginFail === 'string' ? saved.loginFail : undefined, googleTaken: saved.googleTaken === true, apple: saved.apple === true, appleTaken: saved.appleTaken === true, noAdopt: saved.noAdopt === true, adoptFail: typeof saved.adoptFail === 'number' ? saved.adoptFail : undefined, stashed: saved.stashed === false ? false : undefined, silentFail: saved.silentFail === true, noTrade: saved.noTrade === true, noFit: saved.noFit === true, noCategory: saved.noCategory === true, noMoveDoll: saved.noMoveDoll === true, noShare: saved.noShare === true, noCollab: saved.noCollab === true, collabJoinMs: typeof saved.collabJoinMs === 'number' ? saved.collabJoinMs : undefined, noRemake: saved.noRemake === true, noOutfits: saved.noOutfits === true, noBackground: saved.noBackground === true, noPose: saved.noPose === true, noGroup: saved.noGroup === true, noGroupStyle: saved.noGroupStyle === true, noAsIs: saved.noAsIs === true, partner: typeof saved.partner === 'object' && saved.partner !== null ? saved.partner : undefined, shop: typeof saved.shop === 'object' && saved.shop !== null ? saved.shop : undefined, sub: saved.sub === 'active' || saved.sub === 'ending' || saved.sub === 'late' ? saved.sub : undefined, payResult: saved.payResult === 'cancel' || saved.payResult === 'slow' || saved.payResult === 'paid' ? saved.payResult : undefined, paySlowMs: typeof saved.paySlowMs === 'number' ? saved.paySlowMs : undefined, welcome: typeof saved.welcome === 'number' ? saved.welcome : undefined, anonymous: saved.anonymous === true, fakeLots: Array.isArray(saved.fakeLots) ? saved.fakeLots : undefined, notices: noticesOption(saved.notices), askNick: saved.askNick === true } : {};
  } catch {
    return {};
  }
}

// Firebase の部品は、初めて呼ぶときに読み込む（偽物で開いたときには、読み込まない）
function lazyFirebase(): StudioTransport {
  let loaded: Promise<StudioTransport> | null = null;
  const load = (): Promise<StudioTransport> => {
    loaded ??= import('./firebaseTransport')
      .then((module) => module.createFirebaseTransport())
      .catch((error: unknown) => {
        loaded = null;
        console.error('スタジオの部品を読み込めませんでした:', error);
        throw new BackendError('offline', 'スタジオの部品を読み込めませんでした');
      });
    return loaded;
  };
  return {
    call: async (data) => (await load()).call(data),
    auth: async () => (await load()).auth(),
    // 読み込んだ運び役に口が無ければ null（firebase/messaging は、運び役の中でだけ読み込む）
    pushToken: async (registration, vapidKey) => (await load()).pushToken?.(registration, vapidKey) ?? null,
  };
}

// 裏側は、ページに 1 つだけ（画面を閉じて開き直しても、同じものを使う。進み具合の聞き取りが二重にならない）
let fake: FakeBackend | null = null;
let real: StudioBackend | null = null;

// にせの裏側（にせの支払いページが使う口 fakePay を持つ）。ページに 1 つだけ、createBackend('fake') と同じもの
export function fakeBackend(): FakeBackend {
  return (fake ??= createFakeBackend(fakeOptions()));
}

export function createBackend(mode: StudioMode): StudioBackend {
  if (mode === 'fake') return fakeBackend();
  return (real ??= createRemoteBackend(lazyFirebase()));
}

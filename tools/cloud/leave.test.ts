// @vitest-environment node
// アカウントを消す（v0.110.0）: 消し残しが無い・友だちの物は残る・途中で落ちても消え切る・消したあとは何も書けない
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LEAVING_MS, leaveSweep, LEDGER_MS, markOf, ONCE_MS } from './leave.ts';
import { guest, leaveWorld, named, pal } from './leaveScenario.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { roomOpen } from './plaza.ts';
import { checkout, handlePayEvent } from './payment.ts';
import { CloudError } from './store.ts';
import { sweep } from './studioCore.ts';

const HOUR = 3_600_000;
let WEBP: string;
beforeAll(async () => {
  const data = await sharp({ create: { width: 120, height: 300, channels: 4, background: { r: 200, g: 10, b: 90, alpha: 0.5 } } }).webp().toBuffer();
  WEBP = `data:image/webp;base64,${data.toString('base64')}`;
});

let store: MemoryStore;
let files: MemoryFiles;
let world: ReturnType<typeof leaveWorld>;
const { ME, OLD, PAL } = leaveWorld(new MemoryStore(), new MemoryFiles(), '');
const start = () => {
  store = new MemoryStore();
  files = new MemoryFiles();
  world = leaveWorld(store, files, WEBP);
};
beforeEach(start);
const call: ReturnType<typeof leaveWorld>['call'] = (...args) => world.call(...args);
const codeOf = async (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof CloudError ? e.code : String(e)));

// 置き場の全部から、番号 uid の出てくる所（表の名前/鍵）を集める
function traces(uid: string): string[] {
  const found: string[] = [];
  for (const [name, value] of Object.entries(store)) {
    if (value instanceof Map) for (const [key, row] of value) if (JSON.stringify([key, row instanceof Map ? [...row] : row]).includes(uid)) found.push(`${name}/${key}`);
    if (value instanceof Set || Array.isArray(value)) for (const row of value) if (JSON.stringify(row).includes(uid)) found.push(name);
  }
  for (const path of files.files.keys()) if (path.includes(uid)) found.push(path);
  return found.sort();
}

describe('消す', () => {
  it('数を見せる: 服・写真・チケット・ひろば・サブスク（自分の物だけ）', async () => {
    const { mine } = await world.useEverything();
    expect(await call('leaveLook')).toEqual({ items: 3, photos: 1, tickets: 28, bought: 25, room: mine, sub: true });
    expect(await call('leaveLook', 'new-guest', guest)).toEqual({ items: 0, photos: 0, tickets: 0, bought: 0 });
  });

  it('消し残しが無い（購入・通報・印のほかに、番号がどこにも無い）。ログインも消える', async () => {
    await world.useEverything();
    expect(traces(ME).length).toBeGreaterThan(20); // 見つけるしくみが、ちゃんと見つける
    expect(await call('leave')).toEqual({ status: 'done' });
    const left = traces(ME);
    expect(left.filter((t) => !/^(purchases|subscriptions|reports|leaving)\//.test(t))).toEqual([
      'items/uid-of-pal/my:swap', // 友だちの服の絵は、もとの場所（わたしの番号の場所）のまま
      `users/${ME}/items/my_swap/a.webp`,
    ]);
    expect(traces(OLD).filter((t) => !t.startsWith('leaving/'))).toEqual([]);
    expect(world.logins.sort()).toEqual([OLD, ME].sort());
    expect((await world.gateway.getSubscription([...store.subscriptions.keys()][0]))?.state).toBe('ended');
    expect([...store.subscriptions.values()][0].state).toBe('ended');
  });

  it('友だちの物は残る: 交換した服の絵・友だちの ひろば・友だちのドール。友だちは、そのまま使える', async () => {
    const { room, mine } = await world.useEverything();
    await call('leave');
    const swapped = (await store.getItem(PAL, 'my:swap'))!;
    for (const path of Object.values(swapped.paths)) expect(await files.get(path)).not.toBeNull();
    expect(await store.getRoom(room)).not.toBeNull();
    expect(await store.getPlaza(PAL, room)).not.toBeNull();
    expect(await store.getRoom(mine)).toBeNull();
    expect((await store.getShare('s2'))!.takers).toHaveLength(2); // もらった人数は、減らない
    expect((await call('signIn', PAL, pal)).user).toBeTruthy();
    expect(await call('mailList', PAL, pal, { room })).toMatchObject({ threads: [] });
  });

  it('2 回めも通る。消したあとの呼び出しは、全部 gone。利用者は作り直されない', async () => {
    await world.useEverything();
    await call('leave');
    expect(await codeOf(call('leave'))).toBe('ok');
    for (const op of ['signIn', 'items', 'jobs', 'shop', 'offer', 'leaveLook']) expect(await codeOf(call(op)), op).toBe('gone');
    expect(store.users.has(ME)).toBe(false);
  });

  it('管理者は消せない', async () => {
    await call('signIn');
    world.deps.adminCodes.push((await store.getUser(ME))!.userCode);
    expect(await call('leaveLook')).toMatchObject({ admin: true });
    expect(await call('leave')).toEqual({ status: 'admin' });
    expect(store.users.has(ME)).toBe(true);
  });

  it('ゲストも消せる', async () => {
    await call('signIn', 'g', guest);
    await world.putItem('g', 'my:g');
    expect(await call('leave', 'g', guest)).toEqual({ status: 'done' });
    expect(traces('g').filter((t) => t.startsWith('items/g') || t.startsWith('users/g'))).toEqual([]);
  });
});

describe('とちゅうの交換', () => {
  it('相手が もう押していても、消したあとに服は動かない（相手の服は、相手のまま）', async () => {
    await call('signIn');
    await call('signIn', PAL, pal);
    await world.putItem(ME, 'my:a');
    await world.putItem(PAL, 'my:b');
    await store.putTrade({ id: 't9', status: 'joined', a: { uid: ME, itemId: 'my:a', accepted: true }, b: { uid: PAL, itemId: 'my:b' }, code: 'c', codeAt: world.clock.now, createdAt: world.clock.now, joinedAt: world.clock.now });
    await store.setUserTrade(ME, 't9');
    await store.setUserTrade(PAL, 't9');
    expect(await call('leave')).toEqual({ status: 'done' });
    expect(await codeOf(call('tradeAccept', PAL, pal, { id: 't9' }))).toBe('refused');
    expect((await store.listItems(PAL)).map((i) => i.id)).toEqual(['my:b']);
  });
});

describe('お金', () => {
  it('サブスクを止められなければ、何も消さない', async () => {
    await world.useEverything();
    const before = JSON.stringify(traces(ME));
    world.gateway.stopSubscription = async () => {
      throw new Error('stripe down');
    };
    expect(await call('leave')).toEqual({ status: 'sub' });
    expect(JSON.stringify(traces(ME))).toBe(before);
    expect(store.leaving.size).toBe(0);
  });
  it('続いているサブスクがあるのに、支払いの口が無い: 消さない', async () => {
    await world.useEverything();
    world.pay.gateway = null;
    expect(await call('leave')).toEqual({ status: 'sub' });
  });
  it('開いたままの支払いページは閉じる。もう払われていたら、足してから聞き直させる', async () => {
    await call('signIn');
    const a = await checkout(world.deps, ME, named, { pack: '10-300', adultAt: 1, agreedAt: 1 });
    const b = await checkout(world.deps, ME, named, { pack: '10-300', adultAt: 1, agreedAt: 1 });
    world.gateway.pay(b.session, world.clock.now);
    expect(await call('leave')).toEqual({ status: 'paid' });
    expect(await call('leaveLook')).toMatchObject({ bought: 10 });
    expect(await call('leave')).toEqual({ status: 'done' });
    expect(world.gateway.sessions.get(a.session)?.expired).toBe(true);
  });
});

describe('途中で落ちる・あとから書かれる', () => {
  it('どの書き込みで落ちても、見回りが続きをして、消え切る', async () => {
    for (let n = 1; n <= 12; n++) {
      start();
      await world.useEverything();
      // n 回めの「消す」で落とす
      let left = n * 2;
      const real = { eraseUser: store.eraseUser.bind(store), deleteItem: store.deleteItem.bind(store), deletePlaza: store.deletePlaza.bind(store), deleteChat: store.deleteChat.bind(store), removeAll: files.removeAll.bind(files) };
      const trip = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
        if (--left === 0) throw new Error('down');
        return run(...args);
      };
      store.eraseUser = trip(real.eraseUser);
      store.deleteItem = trip(real.deleteItem);
      store.deletePlaza = trip(real.deletePlaza);
      store.deleteChat = trip(real.deleteChat);
      files.removeAll = trip(real.removeAll);
      expect(await call('leave')).toEqual({ status: left <= 0 ? 'working' : 'done' });
      await leaveSweep(world.deps);
      expect(traces(ME).filter((t) => !/^(purchases|subscriptions|reports|leaving|items\/uid-of-pal)\//.test(t)), `n=${n}`).toEqual([`users/${ME}/items/my_swap/a.webp`]);
      expect(world.logins).toContain(ME);
    }
  });
  it('作成中だった仕事が、消したあとに服を書いても、次の見回りで消える。印は 30 日で消える', async () => {
    await world.useEverything();
    await call('leave');
    await world.putItem(ME, 'my:late');
    await sweep(world.deps); // すぐは、まだ書かれるかもしれないので、終わりにしない
    world.clock.now += HOUR + 1;
    await sweep(world.deps);
    expect(await store.getItem(ME, 'my:late')).toBeNull();
    expect(files.files.has(`users/${ME}/items/my_late/a.webp`)).toBe(false);
    expect(await codeOf(call('signIn'))).toBe('gone');
    // 別の端末: ログインが無くなっていたので、新しい匿名の人で聞く → 片付けてもらう。利用者は作らない
    expect(await call('signIn', 'new-anon', guest, { was: ME })).toEqual({ gone: true });
    expect(store.users.has('new-anon')).toBe(false);
    world.clock.now += LEAVING_MS;
    await sweep(world.deps);
    expect(store.leaving.size).toBe(0);
    expect((await call('signIn', 'new-anon', guest, { was: ME })).user).toBeTruthy();
  });
});

// 点検で見つかった、消したあとに戻る・残る・こわれる場面
describe('すきま', () => {
  const gone = (t: string) => !/^(purchases|subscriptions|reports|leaving)\//.test(t);

  it('コラボに さそった友だちが、あとで結果を見ても、消した人の置き場に写真が戻らない（印が消えたあとも）', async () => {
    await call('signIn');
    await call('signIn', PAL, pal);
    await world.putItem(PAL, 'my:cj-0-1', '__pose');
    const now = world.clock.now;
    await store.createJob(PAL, {
      id: 'cj', dollId: 'doll', theme: '', styleId: '', done: true, tickets: 1, createdAt: now, heartbeat: now, v: 2,
      candidates: [{ index: 0, name: 'x', categoryId: '__pose', description: '', colors: [], status: 'kept', itemId: 'my:cj-0-1', notes: [] }],
      group: { itemIds: [], collab: { id: 'c', uid: ME, itemIds: ['my:p'], mirrorId: 'mir' } },
    } as never);
    await call('leave');
    await call('jobs', PAL, pal);
    const mine = () => [...store.items.keys(), ...store.jobs.keys()].filter((k) => k.startsWith(`${ME}/`)).concat([...files.files.keys()].filter((k) => k.includes(ME)));
    expect(mine()).toEqual([]);
    world.clock.now += LEAVING_MS + HOUR;
    await sweep(world.deps);
    await sweep(world.deps);
    expect(store.leaving.size).toBe(0);
    await call('jobs', PAL, pal);
    expect(mine()).toEqual([]);
  });

  it('支払いページを作っている間に消した: ページを閉じて、払えなくする', async () => {
    await call('signIn');
    const real = world.gateway.createCheckout.bind(world.gateway);
    world.gateway.createCheckout = async (input) => {
      const made = await real(input);
      await call('leave');
      return made;
    };
    expect(await codeOf(call('subscribe', ME, named, { plan: world.pay.plan!.id, adultAt: 1, agreedAt: 1 }))).toBe('gone');
    expect((await world.gateway.getSession([...world.gateway.sessions.keys()][0])).expired).toBe(true);
  });

  it('それでも消したあとに払われたら、サブスクをいますぐ止めて、作者に知らせる（no-user）', async () => {
    await call('signIn');
    const made = (await call('subscribe', ME, named, { plan: world.pay.plan!.id, adultAt: 1, agreedAt: 1 })) as { session: string };
    const real = world.gateway.closeSession.bind(world.gateway);
    world.gateway.closeSession = async () => 'closed';
    expect(await call('leave')).toEqual({ status: 'done' });
    world.gateway.closeSession = real;
    world.gateway.pay(made.session, world.clock.now);
    const { subscription } = await world.gateway.getSession(made.session);
    expect(await handlePayEvent(world.deps, { kind: 'completed', session: made.session, paid: true, paidAt: world.clock.now, subscription: subscription! })).toBe('no-user');
    expect((await world.gateway.getSubscription(subscription!))?.state).toBe('ended');
    expect(traces(ME).filter(gone)).toEqual([]);
  });

  it('見せた数より、買ったチケットが増えていたら、消さずに見せ直す', async () => {
    await world.useEverything();
    expect(await call('leave', ME, named, { bought: 15 })).toEqual({ status: 'paid' });
    expect(store.users.has(ME)).toBe(true);
    expect(await call('leave', ME, named, { bought: 25 })).toEqual({ status: 'done' });
  });

  it('交換で渡した服と、同じ番号の服を持っていても、渡した服の絵は消えない', async () => {
    await call('signIn');
    await call('signIn', PAL, pal);
    await world.putItem(ME, 'my:same');
    await store.moveItem(ME, PAL, 'my:same');
    await world.putItem(PAL, 'my:other');
    const theirs = (await store.getItem(PAL, 'my:other'))!;
    await store.putItem(ME, { ...theirs, id: 'my:same', paths: { a: `users/${PAL}/items/my_same/a.webp` } });
    await call('leave');
    for (const path of Object.values((await store.getItem(PAL, 'my:same'))!.paths)) expect(await files.get(path)).not.toBeNull();
  });

  it('ひろばの記録を消したところで落ちても、絵は残らない', async () => {
    await call('signIn');
    const room = ((await roomOpen(world.deps, ME, named)) as { code: string }).code;
    await files.put(`rooms/${room}/background`, Buffer.from('x'), 'image/webp');
    const real = files.removeAll.bind(files);
    let hit = false;
    files.removeAll = async (prefix) => {
      if (prefix === `rooms/${room}/` && !hit) {
        hit = true;
        throw new Error('down');
      }
      return real(prefix);
    };
    expect(await call('leave')).toEqual({ status: 'working' });
    await leaveSweep(world.deps);
    expect([...files.files.keys()].filter((k) => k.startsWith('rooms/'))).toEqual([]);
  });

  it('見回りが、古い回数の記録（2 日より前）と、7 年より前の購入の記録を消す', async () => {
    await world.useEverything();
    await store.countUse('mail', PAL, '2020-01-01', 9);
    await sweep(world.deps);
    expect([...store.usage.keys()].filter((k) => k.includes('2020-01-01'))).toEqual([]);
    expect(store.purchases.size).toBeGreaterThan(0);
    world.clock.now += LEDGER_MS + 2 * HOUR;
    await leaveSweep(world.deps);
    expect(store.purchases.size).toBe(0);
  });
});

describe('はじめのチケット・止められた印', () => {
  it('消して、同じ Google で入り直しても、はじめのチケットは付かない。1 年たてば、印は消える', async () => {
    expect((await call('signIn')).welcome).toBe(3);
    await call('leave');
    const again = await call('signIn', 'uid-2');
    expect(again.welcome).toBeUndefined();
    expect((again.user as { tickets: number }).tickets).toBe(0);
    expect((await call('signIn', 'uid-2')).welcome).toBeUndefined();
    expect([...store.once.keys()]).toEqual([markOf('google.com:g-123')]);
    expect([...store.once.keys()][0]).not.toContain('g-123');
    world.clock.now += ONCE_MS + 1;
    await sweep(world.deps);
    expect(store.once.size).toBe(0);
  });
  it('ほかの人・印の無い人には、いままでどおり配る', async () => {
    await call('signIn');
    await call('leave');
    expect((await call('signIn', PAL, pal)).welcome).toBe(3);
  });
  it('ひろばに出せない印は、入り直しても付いたまま', async () => {
    await call('signIn');
    await store.setPlazaBlocked(ME, true);
    await call('leave');
    await call('signIn', 'uid-2');
    expect((await store.getUser('uid-2'))?.plazaBlocked).toBe(true);
  });
});

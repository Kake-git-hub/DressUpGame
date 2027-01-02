// @vitest-environment node
// ひろばの言葉（v0.96.0）: フレンドひろば の チャット・おてがみ・ドールへのハートと、その見守り
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleAdmin } from './adminApi.ts';
import { handleCall } from './api.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { CHAT_LOG_MAX } from '../../src/cloud/wire.ts';
import { plazaLeave, plazaPost, plazaPulse, plazaRemove, plazaView, roomClose, roomLook, roomOpen } from './plaza.ts';
import { CHAT_GAP_MS, CHAT_PER_DAY, GIVE_PER_DAY, MAIL_AHEAD, MAIL_DAYS, OUT_MAX, REPORT_DAYS, chatLog, chatRemove, chatSend, chatSweep, mailList, mailRead, mailSend, pidOf, plazaMute, plazaReport, roomChat, roomOut } from './plazaChat.ts';
import { REPORT_PER_DAY } from './report.ts';
import type { CoreDeps } from './studioCore.ts';

let WEBP: string;
beforeAll(async () => {
  const data = await sharp({ create: { width: 120, height: 300, channels: 4, background: { r: 200, g: 10, b: 90, alpha: 0.5 } } }).webp().toBuffer();
  WEBP = `data:image/webp;base64,${data.toString('base64')}`;
});
const named = { anonymous: false };
const guest = { anonymous: true };
const DAY = 86_400_000;

let store: MemoryStore;
let deps: CoreDeps;
let clock: number;
let room: string;

beforeEach(async () => {
  store = new MemoryStore();
  clock = 1_700_000_000_000;
  let ids = 0;
  let lot = 0;
  deps = {
    store,
    files: new MemoryFiles(),
    ai: {} as CoreDeps['ai'],
    content: {} as CoreDeps['content'],
    adminCodes: [],
    limits: { perDay: 200, maxAttempts: 1 },
    now: () => clock,
    newId: () => `id${++ids}`,
    newWord: () => `word${++ids}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
    enqueue: async () => undefined,
    random: () => (lot = (lot + 0.137) % 1),
  };
  // owner が ひろば を作り、owner・a・b がドールを出す
  room = (await roomOpen(deps, 'owner', named)).code!;
  for (const uid of ['owner', 'a', 'b']) expect((await plazaPost(deps, uid, named, { dollId: 'doll', picture: WEBP, room })).status).toBe('ok');
});
const later = (ms = CHAT_GAP_MS) => (clock += ms);
const say = async (uid: string, text: string) => {
  later();
  return (await chatSend(deps, uid, named, { room, text })).status;
};
const write = async (from: string, to: string, text: string) => {
  later();
  return (await mailSend(deps, from, named, { room, to: await pid(to), text })).status;
};
const pid = async (uid: string) => pidOf((await store.getRoom(room))!, uid);
const texts = async (uid: string) => (await chatLog(deps, uid, room)).lines.map((l) => l.text);
const pulse = (uid: string, chatSince: number) => plazaPulse(deps, uid, { room, chatSince });

describe('pid', () => {
  it('出し直しても変わらない。ひろば ごとに ちがう。plazaView のドールに付く', async () => {
    const before = await pid('a');
    later(5000);
    await plazaPost(deps, 'a', named, { dollId: 'doll2', picture: WEBP, room });
    expect(await pid('a')).toBe(before);
    expect(before).not.toBe(await pid('b'));
    const view = await plazaView(deps, 'a', room);
    expect(view.dolls.find((d) => d.mine)?.pid).toBe(before);
    expect(view.dolls.map((d) => d.pid).sort()).toEqual([await pid('a'), await pid('b'), await pid('owner')].sort());
    expect(view.talk).toBe(true);
    expect(view.now).toBe(clock);
  });
});

describe('チャット: 送る', () => {
  it('ドールを出している子の言葉が、一覧に出る（言った人の pid・自分の印）', async () => {
    expect(await say('a', ' こんにちは\n！ ')).toBe('ok');
    const lines = (await chatLog(deps, 'b', room)).lines;
    expect(lines).toEqual([{ id: expect.any(String), pid: await pid('a'), text: 'こんにちは ！', at: clock }]);
    expect((await chatLog(deps, 'a', room)).lines[0].mine).toBe(true);
  });
  it('匿名は guest、ドールの無い子は nodoll、無い ひろば は gone', async () => {
    expect((await chatSend(deps, 'a', guest, { room, text: 'あ' })).status).toBe('guest');
    expect((await chatSend(deps, 'nodoll', named, { room, text: 'あ' })).status).toBe('nodoll');
    expect((await chatSend(deps, 'a', named, { room: 'ZZZZZZZZ', text: 'あ' })).status).toBe('gone');
    await plazaLeave(deps, 'a', room);
    expect(await say('a', 'あ')).toBe('nodoll');
    expect(await texts('b')).toEqual([]);
  });
  it('空・長すぎは refused', async () => {
    expect(await say('a', '   ')).toBe('refused');
    expect(await say('a', 'あ'.repeat(61))).toBe('refused');
    expect(await say('a', 'あ'.repeat(60))).toBe('ok');
    expect((await texts('b')).length).toBe(1);
  });
  it('v0.102.0: 言葉の中身では、断らない（チャット・おてがみ。前に断っていた言葉・数字・URL も、そのまま届く）', async () => {
    const said = ['ばか', '090-1234-5678', 'https://example.com', 'LINE教えて'];
    for (const text of said) expect(await say('a', text), text).toBe('ok');
    expect(await texts('b')).toEqual(said);
    expect(await write('a', 'b', '電話番号は？')).toBe('ok');
    expect((await mailRead(deps, 'b', { room, with: await pid('a') })).lines.map((l) => l.text)).toEqual(['電話番号は？']);
  });
  it('2 秒より短い間は fast。同じ言葉は、3 回続けては送れない', async () => {
    expect(await say('a', 'いち')).toBe('ok');
    clock += CHAT_GAP_MS - 1;
    expect((await chatSend(deps, 'a', named, { room, text: 'に' })).status).toBe('fast');
    expect(await say('a', 'おなじ')).toBe('ok');
    expect(await say('a', 'おなじ')).toBe('ok');
    expect(await say('a', 'おなじ')).toBe('same');
    expect(await say('a', 'ちがう')).toBe('ok');
    expect(await say('a', 'おなじ')).toBe('ok');
  });
  it('1 日の上限をこえると limit', async () => {
    for (let i = 0; i < CHAT_PER_DAY; i++) expect(await say('a', `こ${i}`)).toBe('ok');
    expect(await say('a', 'もう1つ')).toBe('limit');
  }, 20_000);
  it('止められた利用者（作者が消した）は、送れない', async () => {
    await plazaRemove(deps, 'a');
    expect(await say('a', 'あ')).not.toBe('ok');
  });
});

describe('チャット: 聞く', () => {
  it('chatSince より新しい言葉と、おてがみ の数が返る。自分の言葉には mine', async () => {
    const t0 = clock;
    await say('a', 'いち');
    await say('b', 'に');
    const got = await pulse('a', t0);
    expect(got.chat?.map((l) => [l.text, l.mine])).toEqual([['いち', true], ['に', undefined]]);
    expect(got.mail).toBe(0);
    expect((await pulse('a', clock)).chat).toEqual([]);
  });
  it('ドールを出していない子・匿名の子には、言葉を返さない', async () => {
    await say('a', 'ひみつ');
    const got = await pulse('stranger', 0);
    expect(got.chat).toBeUndefined();
    expect(got.mail).toBeUndefined();
    await expect(chatLog(deps, 'stranger', room)).resolves.toEqual({ lines: [] });
  });
  it('chatSince を付けない（古い端末）と、ひろば も mailbox も読まない', async () => {
    await say('a', 'いち');
    const reads: string[] = [];
    const getRoom = store.getRoom.bind(store);
    const getMailbox = store.getMailbox.bind(store);
    store.getRoom = async (id) => (reads.push('room'), getRoom(id));
    store.getMailbox = async (r, u) => (reads.push('box'), getMailbox(r, u));
    const got = await plazaPulse(deps, 'a', { room });
    expect(got.chat).toBeUndefined();
    expect(reads).toEqual([]);
  });
  it('新しい言葉が無ければ、chat の記録を読まない', async () => {
    await say('a', 'いち');
    let listed = 0;
    const listChat = store.listChat.bind(store);
    store.listChat = async (...args) => (listed++, listChat(...args));
    await pulse('b', clock);
    expect(listed).toBe(0);
    await pulse('b', clock - 1);
    expect(listed).toBe(1);
  });
  it('返ってきた chatAt を次の chatSince にすると、新しい言葉が出るまで、chat の記録を読まない（レビュー 1）', async () => {
    await say('a', 'いち');
    let listed = 0;
    const listChat = store.listChat.bind(store);
    store.listChat = async (...args) => (listed++, listChat(...args));
    const first = await pulse('b', clock - 60_000);
    expect(first.chat?.map((l) => l.text)).toEqual(['いち']);
    expect(typeof first.chatAt).toBe('number');
    expect(listed).toBe(1);
    later(700);
    expect((await pulse('b', first.chatAt!)).chat).toEqual([]);
    expect(listed).toBe(1);
    await say('a', 'に');
    const next = await pulse('b', first.chatAt!);
    expect(next.chat?.map((l) => l.text)).toContain('に');
    expect(next.chatAt!).toBeGreaterThan(first.chatAt!);
  });
  it('うけとらない相手の言葉だけが新しいときも、chatAt は進む（聞くたびに読み直さない。レビュー 2）', async () => {
    await plazaMute(deps, 'b', { room, pid: await pid('a') });
    await say('a', 'いち');
    let listed = 0;
    const listChat = store.listChat.bind(store);
    store.listChat = async (...args) => (listed++, listChat(...args));
    const first = await pulse('b', clock - 60_000);
    expect(first.chat).toEqual([]);
    await pulse('b', first.chatAt!);
    expect(listed).toBe(1);
  });
  it('書きこみが遅れて届いた言葉（時刻が、聞いた印より前）も、次の言葉と一緒に届く。印は、戻らない', async () => {
    await say('a', 'いち');
    const first = await pulse('b', clock - 60_000);
    // a の言葉が、前の時刻のまま、あとから書きこまれた
    await store.addChat({ room: (await store.getRoom(room))!.id, uid: 'a', text: 'おくれた', at: first.chatAt! - 500 });
    await say('owner', 'つぎ');
    const next = await pulse('b', first.chatAt!);
    expect(next.chat?.map((l) => l.text)).toEqual(expect.arrayContaining(['おくれた', 'つぎ']));
    const at = (await store.getRoom(room))!.chatAt!;
    clock -= 10_000; // 時計が戻っても
    await store.changeMailbox((await store.getRoom(room))!.id, 'b', (box) => (box ? { ...box, sayAt: 0 } : null));
    expect((await chatSend(deps, 'b', named, { room, text: 'もどった' })).status).toBe('ok');
    expect((await store.getRoom(room))!.chatAt!).toBeGreaterThan(at);
  });
});

describe('ドールを下げた子・出された子の おてがみ', () => {
  it('mailbox が残っていれば、plazaView に box の印が付く（✉ を開ける。レビュー 4）。入ったことの無い子には、付かない', async () => {
    await write('a', 'b', 'やあ');
    expect((await plazaView(deps, 'b', room)).box).toBeUndefined(); // ドールがある間は talk
    await plazaLeave(deps, 'b', room);
    const view = await plazaView(deps, 'b', room);
    expect(view.talk).toBeUndefined();
    expect(view.box).toBe(true);
    expect((await mailList(deps, 'b', room)).threads).toHaveLength(1);
    expect((await plazaView(deps, 'stranger', room)).box).toBeUndefined();
    await roomOut(deps, 'owner', await pid('a'));
    expect((await plazaView(deps, 'a', room)).box).toBe(true);
  });
});

describe('ドールへのハート', () => {
  const key = async (viewer: string, target: string) => {
    const view = await plazaView(deps, viewer, room);
    const want = await pid(target);
    return view.dolls.find((d) => d.pid === want)!.key!;
  };
  it('贈ると、そのドールからハートが出て、もらった数が増える', async () => {
    const k = await key('a', 'b');
    later();
    const got = await plazaPulse(deps, 'a', { room, heartTo: k, since: clock - 1 });
    expect(got.hearts).toEqual([{ key: k, at: clock, n: 1 }]);
    later();
    await plazaPulse(deps, 'owner', { room, heartTo: k });
    expect((await plazaView(deps, 'b', room)).dolls.find((d) => d.mine)?.hearts).toBe(2);
  });
  it('自分のドールには贈れない。ドールを出していない子は贈れない', async () => {
    const mine = await key('a', 'a');
    later();
    await plazaPulse(deps, 'a', { room, heartTo: mine });
    await plazaPulse(deps, 'stranger', { room, heartTo: mine });
    expect((await store.getPlaza('a', room))?.hearts).toBeUndefined();
  });
  it('古い記録（key が書かれていないドール）にも、届く', async () => {
    const k = await key('a', 'b');
    const doc = (await store.getPlaza('b', room))!;
    delete doc.key;
    delete doc.pid;
    await store.putPlaza(doc, room);
    later();
    await plazaPulse(deps, 'a', { room, heartTo: k });
    expect((await store.getPlaza('b', room))?.hearts).toBe(1);
  });
  it('1 日の上限をこえると、増えない', async () => {
    const k = await key('a', 'b');
    for (let i = 0; i < GIVE_PER_DAY + 3; i++) {
      later(800);
      await plazaPulse(deps, 'a', { room, heartTo: k });
    }
    expect((await store.getPlaza('b', room))?.hearts).toBe(GIVE_PER_DAY);
  }, 30_000);
});

describe('おてがみ', () => {
  it('送ると、相手の数が増え、読むと 0 に戻る。2 人だけが読める', async () => {
    expect(await write('a', 'b', 'あそぼう')).toBe('ok');
    expect((await pulse('b', clock)).mail).toBe(1);
    expect((await mailList(deps, 'b', room)).threads).toEqual([{ pid: await pid('a'), last: { text: 'あそぼう', at: clock, mine: false }, unread: 1, here: true }]);
    expect((await mailRead(deps, 'b', { room, with: await pid('a') })).lines).toEqual([{ text: 'あそぼう', at: clock, mine: false }]);
    expect((await pulse('b', clock)).mail).toBe(0);
    expect((await mailRead(deps, 'a', { room, with: await pid('b') })).lines).toEqual([{ text: 'あそぼう', at: clock, mine: true }]);
    expect((await mailRead(deps, 'owner', { room, with: await pid('b') })).lines).toEqual([]);
    expect((await mailList(deps, 'owner', room)).threads).toEqual([]);
  });
  it('返事が来るまでは 3 通まで。返事が来たら、ずっと数えない', async () => {
    for (let i = 0; i < MAIL_AHEAD; i++) expect(await write('a', 'b', `て${i}`)).toBe('ok');
    expect(await write('a', 'b', 'もう1つ')).toBe('wait');
    expect(await write('b', 'a', 'へんじ')).toBe('ok');
    for (let i = 0; i < MAIL_AHEAD + 2; i++) expect(await write('a', 'b', `また${i}`)).toBe('ok');
    for (let i = 0; i < MAIL_AHEAD + 2; i++) expect(await write('b', 'a', `はい${i}`)).toBe('ok');
  });
  it('自分あて・知らない pid・長すぎ', async () => {
    expect(await write('a', 'a', 'じぶん')).toBe('refused');
    later();
    expect((await mailSend(deps, 'a', named, { room, to: 'nobody', text: 'あ' })).status).toBe('away');
    expect(await write('a', 'b', 'あ'.repeat(101))).toBe('refused');
    expect(await write('a', 'b', 'あ'.repeat(100))).toBe('ok');
  });
  it('相手がドールを下げたあと: いままでの分は読める。送ると away', async () => {
    await write('a', 'b', 'いち');
    await write('b', 'a', 'に');
    await plazaLeave(deps, 'b', room);
    expect(await write('a', 'b', 'さん')).toBe('away');
    expect((await mailRead(deps, 'a', { room, with: await pid('b') })).lines.map((l) => l.text)).toEqual(['いち', 'に']);
    expect((await mailRead(deps, 'a', { room, with: await pid('b') })).here).toBe(false);
    expect((await mailList(deps, 'a', room)).threads[0].here).toBe(false);
    // 下げた子も、読める
    expect((await mailRead(deps, 'b', { room, with: await pid('a') })).lines.length).toBe(2);
    expect(await write('b', 'a', 'よん')).toBe('nodoll');
  });
  it('古い記録（mailbox の無いドール）にも、届く', async () => {
    await store.deleteMailbox(room, 'b');
    const doc = (await store.getPlaza('b', room))!;
    delete doc.pid;
    await store.putPlaza(doc, room);
    expect(await write('a', 'b', 'とどく？')).toBe('ok');
    expect((await mailList(deps, 'b', room)).threads.length).toBe(1);
  });
});

describe('うけとらない', () => {
  it('ほかの ひろば の mailbox を探せなくても、いまの ひろば では効く（レビュー 6）', async () => {
    store.listMailboxesOf = async () => {
      throw new Error('索引が まだ無い');
    };
    await plazaMute(deps, 'b', { room, pid: await pid('a') }).catch(() => undefined);
    await say('a', 'いち');
    expect(await texts('b')).toEqual([]);
  });
  it('その子のチャットが、自分には出ない。その子の おてがみ は届かない（送った側には、送れたように見える）', async () => {
    await plazaMute(deps, 'b', { room, pid: await pid('a') });
    const t0 = clock;
    expect(await say('a', 'みえる？')).toBe('ok');
    expect(await texts('b')).toEqual([]);
    expect((await pulse('b', t0)).chat).toEqual([]);
    expect(await texts('owner')).toEqual(['みえる？']);
    expect(await write('a', 'b', 'とどく？')).toBe('ok');
    expect((await pulse('b', clock)).mail).toBe(0);
    expect((await mailList(deps, 'b', room)).threads).toEqual([]);
    expect((await mailRead(deps, 'b', { room, with: await pid('a') })).lines).toEqual([]);
    expect((await mailRead(deps, 'a', { room, with: await pid('b') })).lines.map((l) => l.text)).toEqual(['とどく？']);
    // 届かなかった分も、3 通に数える
    expect(await write('a', 'b', '2')).toBe('ok');
    expect(await write('a', 'b', '3')).toBe('ok');
    expect(await write('a', 'b', '4')).toBe('wait');
    expect((await store.getUser('b'))?.plazaMuted).toEqual(['a']);
  });
});

describe('つうほう', () => {
  it('チャットの 1 件の写しが残る', async () => {
    await say('a', 'いやなこと');
    const id = (await chatLog(deps, 'b', room)).lines[0].id;
    expect(await plazaReport(deps, 'b', named, { room, chat: id })).toEqual({ status: 'ok' });
    expect(await store.listReports(10)).toEqual([{ id: expect.any(String), at: clock, by: 'b', about: 'a', room, kind: 'chat', pics: ['doll'], lines: [{ from: 'a', text: 'いやなこと', at: clock }] }]);
  });
  it('おてがみ は、2 人の さいごの 20 通の写しが残る', async () => {
    await write('a', 'b', 'いち');
    await write('b', 'a', 'に');
    for (let i = 0; i < 25; i++) await write('a', 'b', `て${i}`);
    expect((await plazaReport(deps, 'b', named, { room, mail: await pid('a') })).status).toBe('ok');
    const report = (await store.listReports(10))[0];
    expect(report).toMatchObject({ by: 'b', about: 'a', kind: 'mail' });
    expect(report.lines.length).toBe(20);
    expect(report.lines.at(-1)).toMatchObject({ from: 'a', text: 'て24' });
  });
  it('無い言葉は refused。1 日の上限で limit。ドールを出したことの無い子は refused', async () => {
    expect((await plazaReport(deps, 'b', named, { room, chat: 'nothing' })).status).toBe('refused');
    expect((await plazaReport(deps, 'stranger', named, { room, mail: await pid('a') })).status).toBe('refused');
    await say('a', 'あ');
    const id = (await chatLog(deps, 'b', room)).lines[0].id;
    for (let i = 0; i < REPORT_PER_DAY; i++) expect((await plazaReport(deps, 'b', named, { room, chat: id })).status).toBe('ok');
    expect((await plazaReport(deps, 'b', named, { room, chat: id })).status).toBe('limit');
  });
});

describe('作った子', () => {
  it('おはなし を切ると、だれも送れない。聞くと chatOff。入れると戻る', async () => {
    await roomChat(deps, 'owner', false);
    expect(await say('a', 'あ')).toBe('off');
    expect(await write('a', 'b', 'あ')).toBe('off');
    expect((await pulse('a', 0)).chatOff).toBe(true);
    expect((await plazaView(deps, 'a', room)).chatOff).toBe(true);
    await roomChat(deps, 'owner', true);
    expect(await say('a', 'あ')).toBe('ok');
    expect((await pulse('a', 0)).chatOff).toBeUndefined();
  });
  it('作った子でなければ、切れない・消せない・出せない', async () => {
    await say('b', 'のこる');
    const id = (await chatLog(deps, 'a', room)).lines[0].id;
    await roomChat(deps, 'a', false);
    await chatRemove(deps, 'a', { room, id });
    await roomOut(deps, 'a', await pid('b'));
    expect(await texts('a')).toEqual(['のこる']);
    expect((await store.getRoom(room))?.chatOff).toBeUndefined();
    expect(await store.getPlaza('b', room)).not.toBeNull();
  });
  it('1 件を消せる', async () => {
    await say('a', 'けして');
    const id = (await chatLog(deps, 'owner', room)).lines[0].id;
    await chatRemove(deps, 'owner', { room, id });
    expect(await texts('b')).toEqual([]);
  });
  it('ひろばから出す: ドールとチャットが消え、出し直せず、読めず、送れない。おてがみ は読めるだけ', async () => {
    await say('a', 'あらし');
    await write('a', 'b', 'いち');
    await roomOut(deps, 'owner', await pid('a'));
    expect(await store.getPlaza('a', room)).toBeNull();
    expect(await texts('b')).toEqual([]);
    expect((await plazaPost(deps, 'a', named, { dollId: 'doll', picture: WEBP, room })).status).toBe('refused');
    expect(await say('a', 'また')).not.toBe('ok');
    await say('b', 'ひみつ');
    expect((await pulse('a', 0)).chat).toBeUndefined();
    expect(await texts('a')).toEqual([]);
    const view = await plazaView(deps, 'a', room);
    expect(view.out).toBe(true);
    expect(view.talk).toBeUndefined();
    expect((await mailRead(deps, 'a', { room, with: await pid('b') })).lines.length).toBe(1);
    expect(await write('b', 'a', 'へんじ')).toBe('away');
  });
  it('自分は出せない。出した人は 50 人まで覚える（古い人から外れる）', async () => {
    await roomOut(deps, 'owner', await pid('owner'));
    expect(await store.getPlaza('owner', room)).not.toBeNull();
    for (let i = 0; i < OUT_MAX + 1; i++) {
      await plazaPost(deps, `x${i}`, named, { dollId: 'doll', picture: WEBP, room });
      await roomOut(deps, 'owner', await pid(`x${i}`));
    }
    const out = (await store.getRoom(room))!.out!;
    expect(out.length).toBe(OUT_MAX);
    expect(out).not.toContain('x0');
    expect(out).toContain(`x${OUT_MAX}`);
  }, 20_000);
});

describe('コメントの残し方（v0.112.0）', () => {
  // b が、続けて n 件書く
  const chatter = async (n: number) => {
    for (let i = 0; i < n; i++) expect(await say('b', `b${i}`)).toBe('ok');
  };
  it('何日たっても読める。あふれたら古い物から消え、静かな子の さいごの言葉は、次を書くまで残る', async () => {
    await say('a', 'まえの');
    await say('a', 'しずかな ひとこと');
    clock += 20 * DAY;
    expect(await texts('owner')).toEqual(['まえの', 'しずかな ひとこと']);
    await chatter(CHAT_LOG_MAX + 30);
    expect(store.chats.size).toBeLessThanOrEqual(CHAT_LOG_MAX + 20);
    const seen = await texts('owner');
    expect(seen[0]).toBe('しずかな ひとこと');
    expect(seen).toHaveLength(CHAT_LOG_MAX + 1);
    // あふれた言葉も、通報できる
    const id = (await chatLog(deps, 'owner', room)).lines[0].id;
    expect(await plazaReport(deps, 'owner', named, { room, chat: id })).toEqual({ status: 'ok' });
    expect((await store.listReports(1))[0]).toMatchObject({ about: 'a', lines: [{ text: 'しずかな ひとこと' }] });
    // 作った子が消すと、吹き出しにも戻らない
    await chatRemove(deps, 'owner', { room, id });
    expect(await texts('owner')).toHaveLength(CHAT_LOG_MAX);
    await say('a', 'つぎ');
    expect((await texts('owner')).at(-1)).toBe('つぎ');
  }, 20_000);
  it('作った子が、ほかの言葉を消しても・にぎやかな子を出しても、静かな子の さいごの言葉は残る。作者の「のぞく」にも出る', async () => {
    await say('a', 'しずか');
    await chatter(CHAT_LOG_MAX + 30);
    const lines = (await chatLog(deps, 'owner', room)).lines;
    await chatRemove(deps, 'owner', { room, id: lines.at(-1)!.id });
    expect((await texts('owner'))[0]).toBe('しずか');
    expect((await roomLook(deps, room))!.chat.some((line) => line.text === 'しずか')).toBe(true);
    await roomOut(deps, 'owner', await pid('b'));
    expect(await texts('owner')).toEqual(['しずか']);
  }, 20_000);
  it('あふれたあとで ドールを下げたら、また出しても、前の吹き出しは戻らない', async () => {
    await say('a', 'しずか');
    await chatter(CHAT_LOG_MAX + 30);
    await plazaLeave(deps, 'a', room);
    await plazaPost(deps, 'a', named, { dollId: 'doll', picture: WEBP, room });
    expect(await texts('owner')).not.toContain('しずか');
  }, 20_000);
  it('書いている間に ひろばが消えたら、言葉だけを残さない', async () => {
    const real = store.addChat.bind(store);
    store.addChat = async (doc) => {
      await roomClose(deps, 'owner');
      return real(doc);
    };
    expect(await say('a', 'あ')).toBe('gone');
    expect(store.chats.size).toBe(0);
  });
  it('ひろばから出した子の さいごの言葉は、残さない', async () => {
    await say('a', 'いやなこと');
    await chatter(CHAT_LOG_MAX + 30);
    await roomOut(deps, 'owner', await pid('a'));
    expect(await texts('owner')).not.toContain('いやなこと');
    expect((await store.getMailbox(room, 'a'))?.said).toBeUndefined();
  }, 20_000);
});

describe('消える', () => {
  it('ひろば を閉じると、言葉は全部消える', async () => {
    await say('a', 'あ');
    await write('a', 'b', 'い');
    await roomClose(deps, 'owner');
    expect(store.chats.size + store.mails.size + store.mailboxes.size).toBe(0);
  });
  it('掃除: チャットは日数では消えない（v0.112.0）、おてがみ は 30 日、通報は 90 日', async () => {
    await say('a', 'ふるい');
    await write('a', 'b', 'ふるい');
    await plazaReport(deps, 'b', named, { room, mail: await pid('a') });
    clock += 10 * DAY;
    await say('a', 'あたらしい');
    await chatSweep(deps);
    expect(await texts('b')).toEqual(['ふるい', 'あたらしい']);
    expect(store.mails.size).toBe(1);
    clock += MAIL_DAYS * DAY;
    await chatSweep(deps);
    expect(store.mails.size).toBe(0);
    expect(store.reports.size).toBe(1);
    clock += REPORT_DAYS * DAY;
    await chatSweep(deps);
    expect(store.reports.size).toBe(0);
  });
  it('作者が消す: その人のチャット（出ていった ひろば の分も）と、おてがみ のやりとり（相手の一覧も）が消える。通報は残る', async () => {
    await say('a', 'あ');
    await say('b', 'のこる');
    await write('a', 'b', 'い');
    await write('b', 'a', 'う');
    await write('b', 'owner', 'べつの はなし');
    await plazaReport(deps, 'b', named, { room, mail: await pid('a') });
    await plazaLeave(deps, 'a', room);
    await plazaRemove(deps, 'a');
    expect(await texts('b')).toEqual(['のこる']);
    expect((await mailList(deps, 'b', room)).threads.map((t) => t.last.text)).toEqual(['べつの はなし']);
    expect((await pulse('b', clock)).mail).toBe(0);
    expect([...store.mails.values()].map((m) => m.text)).toEqual(['べつの はなし']);
    expect(await store.getMailbox(room, 'a')).toBeNull();
    expect(store.reports.size).toBe(1);
  });
});

describe('受け口（handleCall）', () => {
  const call = <T,>(uid: string, data: Record<string, unknown>) => handleCall(deps, uid, data, named) as Promise<T>;
  it('送る・聞く・一覧・おてがみ・うけとらない・つうほう・作った子の操作が、op で呼べる', async () => {
    later();
    expect(await call('a', { op: 'chatSend', room, text: 'こんにちは' })).toEqual({ status: 'ok' });
    const log = await call<{ lines: { id: string; text: string }[] }>('b', { op: 'chatLog', room });
    expect(log.lines.map((l) => l.text)).toEqual(['こんにちは']);
    expect((await call<{ chat: unknown[] }>('b', { op: 'plazaPulse', room, chatSince: 0 })).chat.length).toBe(1);
    later();
    expect(await call('a', { op: 'mailSend', room, to: await pid('b'), text: 'てがみ' })).toEqual({ status: 'ok' });
    expect((await call<{ threads: unknown[] }>('b', { op: 'mailList', room })).threads.length).toBe(1);
    expect((await call<{ lines: unknown[] }>('b', { op: 'mailRead', room, with: await pid('a') })).lines.length).toBe(1);
    expect(await call('b', { op: 'plazaReport', room, chat: log.lines[0].id })).toEqual({ status: 'ok' });
    expect(await call('b', { op: 'plazaMute', room, pid: await pid('a') })).toEqual({ ok: true });
    expect((await call<{ lines: unknown[] }>('b', { op: 'chatLog', room })).lines).toEqual([]);
    expect(await call('owner', { op: 'chatRemove', room, id: log.lines[0].id })).toEqual({ ok: true });
    expect(await call('owner', { op: 'roomChat', on: false })).toEqual({ ok: true });
    expect((await store.getRoom(room))?.chatOff).toBe(true);
    expect(await call('owner', { op: 'roomOut', pid: await pid('a') })).toEqual({ ok: true });
    expect(await store.getPlaza('a', room)).toBeNull();
  });
  it('長すぎる言葉（2000 字まで受けて）は refused。ハートを贈る heartTo も通る', async () => {
    later();
    expect(await call('a', { op: 'chatSend', room, text: 'あ'.repeat(500) })).toEqual({ status: 'refused' });
    const key = (await plazaView(deps, 'a', room)).dolls.find((d) => !d.mine)!.key!;
    await call('a', { op: 'plazaPulse', room, heartTo: key });
    expect([...(await store.listPlaza(10, undefined, room))].reduce((sum, d) => sum + (d.hearts ?? 0), 0)).toBe(1);
  });
});

describe('作者の呼び出し（handleAdmin）', () => {
  const admin = <T,>(data: Record<string, unknown>) => handleAdmin(deps, data) as Promise<T>;
  const codeOf = async (uid: string) => (await store.getUser(uid))!.userCode;
  it('reports: 通報の写しを、利用者コードで返す。reportDone で消える', async () => {
    await say('a', 'いやなこと');
    const id = (await chatLog(deps, 'b', room)).lines[0].id;
    await plazaReport(deps, 'b', named, { room, chat: id });
    const got = await admin<{ reports: { id: string }[]; more: boolean }>({ op: 'reports' });
    expect(got).toEqual({ reports: [{ id: expect.any(String), at: clock, room, kind: 'chat', byCode: await codeOf('b'), aboutCode: await codeOf('a'), lines: [{ fromCode: await codeOf('a'), text: 'いやなこと', at: clock }], pics: ['doll'] }], more: false });
    expect(await admin({ op: 'reportDone', id: got.reports[0].id })).toEqual({ ok: true });
    expect((await admin<{ reports: unknown[] }>({ op: 'reports' })).reports).toEqual([]);
  });
  it('roomLook: チャットの記録が、利用者コードつきで返る', async () => {
    await say('a', 'いち');
    const look = await admin<{ chat: unknown[] }>({ op: 'roomLook', code: room });
    expect(look.chat).toEqual([{ userCode: await codeOf('a'), text: 'いち', at: clock }]);
  });
});

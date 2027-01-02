/**
 * ひろばの言葉（v0.96.0）の記録を、置き場の本物（Firestore）で、エミュレーターで確かめる。
 * 中身は、tools/cloud/chatStore.test.ts（確認用の記録）と同じ。エミュレーターは、索引が無くても通すので、索引の有無は確かめられない
 */
import { deleteApp, initializeApp } from 'firebase-admin/app';
import type { App } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MailboxDoc } from '../../tools/cloud/store.ts';
import { FirestoreStore } from '../src/firestoreStore.ts';
import { PROJECT } from './ports.mjs';

let app: App;
let store: FirestoreStore;
const run = Date.now().toString(36);
const R = `CHATR${run}`;
const S = `CHATS${run}`;
const u = (name: string) => `chat-${run}-${name}`;
const ours = <T extends { room: string }>(docs: T[]) => docs.filter((d) => d.room === R || d.room === S);
const box = (room: string, name: string, more: Partial<MailboxDoc> = {}): MailboxDoc => ({ room, uid: u(name), pid: `p-${run}-${name}`, in: true, at: 1, ...more });

beforeAll(() => {
  app = initializeApp({ projectId: PROJECT }, `chat-${run}`);
  store = new FirestoreStore(getFirestore(app));
});
afterAll(() => deleteApp(app));

describe('ひろばの言葉の記録（Firestore）', () => {
  it('チャット: since より新しい分を古い順に（新しい max 件）・1 件を消す・その人の分を消す・全部の ひろば から探す', async () => {
    const ids: string[] = [];
    for (let at = 1; at <= 5; at++) ids.push(await store.addChat({ room: R, uid: u('a'), text: `t${at}`, at }));
    await store.addChat({ room: S, uid: u('b'), text: 'よそ', at: 9 });
    expect((await store.listChat(R, 2, 10)).map((c) => c.text)).toEqual(['t3', 't4', 't5']);
    expect((await store.listChat(R, 0, 2)).map((c) => c.text)).toEqual(['t4', 't5']);
    expect((await store.getChat(R, ids[0]))?.text).toBe('t1');
    expect((await store.listChatOf(u('b'), 10)).map((c) => `${c.room === S}:${c.text}`)).toEqual(['true:よそ']);
    await store.deleteChat(R, ids[0]);
    expect(await store.getChat(R, ids[0])).toBeNull();
    await store.pruneChat(R, 2, 10);
    expect((await store.listChat(R, 0, 10)).map((c) => c.text)).toEqual(['t4', 't5']);
    await store.deleteChatBy(R, u('a'));
    expect(await store.listChat(R, 0, 10)).toEqual([]);
    expect((await store.listChat(S, 0, 10)).length).toBe(1);
  });

  it('おてがみ: 2 人の分だけを古い順に（新しい max 件）・まとめて消す・古い分を探す', async () => {
    const ab = `${u('a')}|${u('b')}`;
    const ac = `${u('a')}|${u('c')}`;
    for (let at = 1; at <= 3; at++) await store.addMail({ room: R, pair: ab, from: u('a'), to: u('b'), text: `m${at}`, at });
    await store.addMail({ room: R, pair: ac, from: u('c'), to: u('a'), text: 'べつ', at: 4 });
    expect((await store.listMail(R, ab, 2)).map((m) => m.text)).toEqual(['m2', 'm3']);
    await store.deleteMailPair(R, ab);
    expect(await store.listMail(R, ab, 10)).toEqual([]);
    expect((await store.listMail(R, ac, 10)).length).toBe(1);
    expect(ours(await store.listMailBefore(10, 1000)).map((m) => m.text)).toEqual(['べつ']);
  });

  it('mailbox: ひと続きで変える（null なら書かない。同時の 2 つは、順に）・pid で探す・全部の ひろば から探す・消す', async () => {
    expect(await store.changeMailbox(R, u('a'), (now) => (now ? null : box(R, 'a', { at: 5 })))).toEqual(box(R, 'a', { at: 5 }));
    expect(await store.changeMailbox(R, u('a'), () => null)).toEqual(box(R, 'a', { at: 5 }));
    // 同時に 2 つ足しても、どちらも数に入る
    await Promise.all([1, 2].map(() => store.changeMailbox(R, u('a'), (now) => ({ ...now!, unread: { x: (now!.unread?.x ?? 0) + 1 } }))));
    expect((await store.getMailbox(R, u('a')))?.unread).toEqual({ x: 2 });
    await store.changeMailbox(S, u('a'), () => box(S, 'a', { at: 50 }));
    expect((await store.findMailboxByPid(R, `p-${run}-a`))?.uid).toBe(u('a'));
    expect(await store.findMailboxByPid(R, 'nobody')).toBeNull();
    expect((await store.listMailboxesOf(u('a'), 10)).map((b) => b.room).sort()).toEqual([R, S].sort());
    expect(ours(await store.listMailboxesIdleBefore(10, 1000)).map((b) => b.room)).toEqual([R]);
    await store.deleteMailbox(R, u('a'));
    expect(await store.getMailbox(R, u('a'))).toBeNull();
  });

  it('mailbox: ひろばにいる子（in）だけを、max 件まで返す', async () => {
    const room = `CHATI${run}`;
    await store.changeMailbox(room, u('a'), () => box(room, 'a'));
    await store.changeMailbox(room, u('b'), () => box(room, 'b', { in: false }));
    await store.changeMailbox(room, u('c'), () => box(room, 'c'));
    expect((await store.listMailboxesIn(room, 10)).map((b) => b.uid).sort()).toEqual([u('a'), u('c')]);
    expect(await store.listMailboxesIn(room, 1)).toHaveLength(1);
  });

  it('ひろば を消すと、チャット・おてがみ・mailbox も消える', async () => {
    const room = `CHATX${run}`;
    await store.createRoom({ id: room, uid: u('a'), createdAt: 1, lastAt: 1 });
    await store.addChat({ room, uid: u('a'), text: 'a', at: 1 });
    await store.addMail({ room, pair: 'a|b', from: 'a', to: 'b', text: 'm', at: 1 });
    await store.changeMailbox(room, u('a'), () => box(room, 'a'));
    await store.deleteRoom(room);
    expect(await store.listChat(room, 0, 10)).toEqual([]);
    expect(await store.listMail(room, 'a|b', 10)).toEqual([]);
    expect(await store.getMailbox(room, u('a'))).toBeNull();
  });

  it('ハートを数える・うけとらない・通報', async () => {
    await store.putPlaza({ uid: u('h'), dollId: 'd', type: 'webp', createdAt: 1, rand: 0 });
    expect(await store.heartPlaza(u('h'), 1000, 700, undefined, true)).toBe(true);
    expect(await store.heartPlaza(u('h'), 1100, 700, undefined, true)).toBe(false);
    expect(await store.heartPlaza(u('h'), 2000, 700, undefined, true)).toBe(true);
    expect((await store.getPlaza(u('h')))?.hearts).toBe(2);
    await store.deletePlaza(u('h'));

    await store.createUser(u('m'), () => `M${run}`.toUpperCase().slice(0, 8), 1);
    expect(await store.changeUserMuted(u('m'), (now) => [...now, 'u2'])).toEqual(['u2']);
    expect((await store.getUser(u('m')))?.plazaMuted).toEqual(['u2']);
    expect(await store.changeUserMuted(u('nobody'), (now) => [...now, 'x'])).toEqual([]);

    const at = Date.now();
    const q = await store.addInquiry({ at, by: u('q'), text: 'こまった' });
    await store.addInquiry({ at: at - 5, by: u('r'), text: 'ふるい' });
    const asked = async () => (await store.listInquiries(1000)).filter((x) => [u('q'), u('r')].includes(x.by)).map((x) => x.text);
    expect(await asked()).toEqual(['こまった', 'ふるい']);
    await store.deleteInquiriesBefore(at - 1);
    expect(await asked()).toEqual(['こまった']);
    await store.deleteInquiry(q);
    expect(await asked()).toEqual([]);
    const a = await store.addReport({ at, by: u('a'), about: u('b'), room: R, kind: 'chat', lines: [{ from: u('b'), text: 'x', at }] });
    await store.addReport({ at: at + 1, by: u('a'), about: u('c'), room: R, kind: 'mail', lines: [] });
    const mine = (await store.listReports(1000)).filter((r) => r.room === R);
    expect(mine.map((r) => r.about)).toEqual([u('c'), u('b')]);
    expect((await store.listReports(1000, at + 1)).filter((r) => r.room === R).map((r) => r.about)).toEqual([u('b')]);
    expect((await store.listReportsBefore(at + 1, 1000)).filter((r) => r.room === R).map((r) => r.about)).toEqual([u('b')]);
    await store.deleteReport(a);
    expect((await store.listReports(1000)).filter((r) => r.room === R).length).toBe(1);
  });
});

// @vitest-environment node
// ひろばの言葉の記録（v0.96.0）: チャット・おてがみ・mailbox・通報（確認用の記録で確かめる）
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryStore } from './memoryStore.ts';
import type { MailboxDoc } from './store.ts';

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
});
const box = (uid: string, more: Partial<MailboxDoc> = {}): MailboxDoc => ({ room: 'R', uid, pid: `p-${uid}`, in: true, at: 1, ...more });

describe('チャット', () => {
  it('足した言葉を、since より新しい分だけ、古い順に返す（新しい max 件）', async () => {
    for (let at = 1; at <= 5; at++) await store.addChat({ room: 'R', uid: 'u1', text: `t${at}`, at });
    await store.addChat({ room: 'S', uid: 'u1', text: 'よそ', at: 9 });
    expect((await store.listChat('R', 2, 10)).map((c) => c.text)).toEqual(['t3', 't4', 't5']);
    expect((await store.listChat('R', 0, 2)).map((c) => c.text)).toEqual(['t4', 't5']);
  });
  it('1 件を消す・その人の分を消す', async () => {
    const id = await store.addChat({ room: 'R', uid: 'u1', text: 'a', at: 1 });
    await store.addChat({ room: 'R', uid: 'u2', text: 'b', at: 2 });
    await store.addChat({ room: 'R', uid: 'u2', text: 'c', at: 3 });
    expect((await store.getChat('R', id))?.text).toBe('a');
    await store.deleteChat('R', id);
    expect(await store.getChat('R', id)).toBeNull();
    await store.deleteChatBy('R', 'u2');
    expect(await store.listChat('R', 0, 10)).toEqual([]);
  });
  it('あふれた分（新しい keep 件より古い物）だけを、その ひろば から消す', async () => {
    await store.addChat({ room: 'R', uid: 'u1', text: 'a', at: 1 });
    await store.addChat({ room: 'S', uid: 'u2', text: 'b', at: 2 });
    await store.addChat({ room: 'S', uid: 'u1', text: 'c', at: 30 });
    expect((await store.listChatOf('u1', 10)).map((c) => `${c.room}:${c.text}`).sort()).toEqual(['R:a', 'S:c']);
    await store.pruneChat('S', 1, 10);
    expect([...store.chats.values()].map((c) => c.text).sort()).toEqual(['a', 'c']);
  });
});

describe('おてがみ', () => {
  it('2 人の分だけを、古い順に返す（新しい max 件）。まとめて消せる', async () => {
    for (let at = 1; at <= 3; at++) await store.addMail({ room: 'R', pair: 'a|b', from: 'a', to: 'b', text: `m${at}`, at });
    await store.addMail({ room: 'R', pair: 'a|c', from: 'c', to: 'a', text: 'べつ', at: 4 });
    expect((await store.listMail('R', 'a|b', 2)).map((m) => m.text)).toEqual(['m2', 'm3']);
    await store.deleteMailPair('R', 'a|b');
    expect(await store.listMail('R', 'a|b', 10)).toEqual([]);
    expect((await store.listMail('R', 'a|c', 10)).length).toBe(1);
    expect((await store.listMailBefore(10, 10)).map((m) => m.text)).toEqual(['べつ']);
  });
});

describe('mailbox', () => {
  it('ひと続きで変える。null を返したら、書かない', async () => {
    expect(await store.changeMailbox('R', 'u1', (now) => (now ? null : box('u1')))).toEqual(box('u1'));
    expect(await store.changeMailbox('R', 'u1', () => null)).toEqual(box('u1'));
    await store.changeMailbox('R', 'u1', (now) => ({ ...now!, unread: { u2: 1 } }));
    expect((await store.getMailbox('R', 'u1'))?.unread).toEqual({ u2: 1 });
  });
  it('pid で探す・その人の分を全部の ひろば から探す・動きの無い分を探す・消す', async () => {
    await store.changeMailbox('R', 'u1', () => box('u1', { at: 5 }));
    await store.changeMailbox('S', 'u1', () => ({ ...box('u1', { at: 50 }), room: 'S' }));
    expect((await store.findMailboxByPid('R', 'p-u1'))?.uid).toBe('u1');
    expect(await store.findMailboxByPid('R', 'nobody')).toBeNull();
    expect((await store.listMailboxesOf('u1', 10)).map((b) => b.room).sort()).toEqual(['R', 'S']);
    expect((await store.listMailboxesIdleBefore(10, 10)).map((b) => b.room)).toEqual(['R']);
    await store.deleteMailbox('R', 'u1');
    expect(await store.getMailbox('R', 'u1')).toBeNull();
  });
  it('ひろばにいる子（in）だけを、max 件まで返す', async () => {
    await store.changeMailbox('R', 'u1', () => box('u1'));
    await store.changeMailbox('R', 'u2', () => box('u2', { in: false }));
    await store.changeMailbox('R', 'u3', () => box('u3'));
    await store.changeMailbox('S', 'u4', () => ({ ...box('u4'), room: 'S' }));
    expect((await store.listMailboxesIn('R', 10)).map((b) => b.uid).sort()).toEqual(['u1', 'u3']);
    expect(await store.listMailboxesIn('R', 1)).toHaveLength(1);
  });
});

describe('ひろば を消す', () => {
  it('チャット・おてがみ・mailbox も消える', async () => {
    await store.createRoom({ id: 'R', uid: 'u1', createdAt: 1, lastAt: 1 });
    await store.addChat({ room: 'R', uid: 'u1', text: 'a', at: 1 });
    await store.addMail({ room: 'R', pair: 'a|b', from: 'a', to: 'b', text: 'm', at: 1 });
    await store.changeMailbox('R', 'u1', () => box('u1'));
    await store.deleteRoom('R');
    expect(await store.listChat('R', 0, 10)).toEqual([]);
    expect(await store.listMail('R', 'a|b', 10)).toEqual([]);
    expect(await store.getMailbox('R', 'u1')).toBeNull();
  });
});

describe('ハートを数える', () => {
  it('count を付けると、もらった数が 1 ふえる', async () => {
    await store.putPlaza({ uid: 'u1', dollId: 'd', type: 'webp', createdAt: 1, rand: 0 });
    expect(await store.heartPlaza('u1', 1000, 700, undefined, true)).toBe(true);
    expect(await store.heartPlaza('u1', 1100, 700, undefined, true)).toBe(false);
    expect(await store.heartPlaza('u1', 2000, 700, undefined, true)).toBe(true);
    expect(await store.heartPlaza('u1', 3000, 700)).toBe(true);
    expect((await store.getPlaza('u1'))?.hearts).toBe(2);
  });
});

describe('うけとらない・通報', () => {
  it('利用者の うけとらない を、ひと続きで変える', async () => {
    await store.createUser('u1', () => 'AAAA', 1);
    expect(await store.changeUserMuted('u1', (now) => [...now, 'u2'])).toEqual(['u2']);
    expect((await store.getUser('u1'))?.plazaMuted).toEqual(['u2']);
    expect(await store.changeUserMuted('nobody', (now) => [...now, 'x'])).toEqual([]);
  });
  it('通報を、新しい順に返す・消す・古い分を探す', async () => {
    const a = await store.addReport({ at: 1, by: 'u1', about: 'u2', room: 'R', kind: 'chat', lines: [{ from: 'u2', text: 'x', at: 1 }] });
    await store.addReport({ at: 2, by: 'u1', about: 'u3', room: 'R', kind: 'mail', lines: [] });
    expect((await store.listReports(10)).map((r) => r.about)).toEqual(['u3', 'u2']);
    expect((await store.listReports(10, 2)).map((r) => r.about)).toEqual(['u2']);
    expect((await store.listReportsBefore(2, 10)).map((r) => r.about)).toEqual(['u2']);
    await store.deleteReport(a);
    expect((await store.listReports(10)).length).toBe(1);
  });
});

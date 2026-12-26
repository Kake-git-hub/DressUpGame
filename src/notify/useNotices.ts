/**
 * まだ見ていない もの（おてがみ・ひろばのコメント・ハート・コラボ・服や写真ができた）を聞き、ホーム画面のアイコンのバッジを合わせる（v0.97.0）。
 *
 * 聞くのは、つながっている（status === 'ready'）間だけ: つないだとき・nudge が変わったとき（見た の操作のあと）・
 * 画面に戻ったとき・つなぎ役が仕事の変化（届いた・ack）を知らせたとき。
 * 聞いている間に来た呼び出しは、並べて聞かず、終わってから 1 回だけ聞き直す。
 *
 * ゲームの最初の読み込みに入るので、軽く保つ（Firebase の部品も、つなぎ役も読み込まない）。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CloudSession, SessionState } from '../cloud/session';
import type { WireNotices } from '../cloud/wire';
import { syncBadge } from './push';

const noSubscribe = () => () => undefined;
const notReady = () => false;

// 仕事の変化を見分ける印（届いた・ack で変わる。チケットなど、ほかの変化では変わらない）
const jobsMark = (state: SessionState): string => `${state.jobs.map((job) => `${job.id}:${job.done ? 1 : 0}`).join(',')}|${state.arrivals.map((job) => job.id).join(',')}`;

export function useNotices(session: CloudSession | null, nudge: number): WireNotices | null {
  const [notices, setNotices] = useState<WireNotices | null>(null);
  const ready = useSyncExternalStore(session ? session.subscribe : noSubscribe, session ? () => session.getState().status === 'ready' : notReady);
  const ask = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!session || !ready) return;
    let alive = true;
    let running = false;
    let again = false;
    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          let next: WireNotices;
          try {
            next = await session.backend.notices();
          } catch {
            continue; // 投げない約束だが、念のため（バッジは、そのまま）
          }
          if (!alive) return;
          setNotices(next);
          syncBadge(next.mail || next.hearts || next.collab || next.arrivals || next.chats.length > 0);
        } while (again && alive);
      } finally {
        running = false;
      }
    };
    const trigger = () => void run();
    ask.current = trigger;
    let mark = jobsMark(session.getState());
    const unsubscribe = session.subscribe(() => {
      const now = jobsMark(session.getState());
      if (now === mark) return;
      mark = now;
      trigger();
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') trigger();
    };
    document.addEventListener('visibilitychange', onVisible);
    trigger();
    return () => {
      alive = false;
      if (ask.current === trigger) ask.current = null;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [session, ready]);

  // 見た の操作のあと（nudge が変わった）。はじめの描画では聞かない（つないだときに聞く）
  const lastNudge = useRef(nudge);
  useEffect(() => {
    if (lastNudge.current === nudge) return;
    lastNudge.current = nudge;
    ask.current?.();
  }, [nudge]);

  return notices;
}

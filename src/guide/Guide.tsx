/**
 * 操作ガイド: 文字は出さず、指と矢印の動きで、その場面の代表的な操作を 1 つだけ見せる。
 * 「おす」= 指がその場所をとんとんする。「ひっぱる」= 矢印にそって、指が動く。
 * 画面には触れる（幕をかけない）。ユーザーがその操作をしたら終わり、その場面は二度と出さない（guideStore）。
 * 部品の位置は、その場で測る（画面の向き・大きさが変わっても合う）。部品が見えないあいだは、何も出さない。
 */
import { useEffect, useRef, useState } from 'react';
import type { GuideName } from './guideStore';
import { markGuideSeen } from './guideStore';
import './guide.css';

// 指さす所: 部品（CSS セレクタ。いくつか書けば、最初に見つかったもの）と、その中の位置（0〜1。書かなければ、まん中）
export interface GuidePoint {
  target: string | string[];
  at?: [number, number];
}
// ends: その部品に触ったら、ガイドを終える（書かなければ、呼ぶ側が done で終える）
export type GuideHint = { kind: 'tap'; at: GuidePoint; ends?: boolean } | { kind: 'drag'; from: GuidePoint; to: GuidePoint; ends?: boolean };

interface Spot {
  element: Element;
  x: number;
  y: number;
}
// 部品を探す: 画面に出ていて大きさのあるもの。covered = ほかの窓などに隠れていたら、無いものとする
function spot(point: GuidePoint, covered: boolean): Spot | null {
  for (const selector of Array.isArray(point.target) ? point.target : [point.target]) {
    const element = document.querySelector(selector);
    if (!element) continue;
    const r = element.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const x = r.left + r.width * (point.at?.[0] ?? 0.5);
    const y = r.top + r.height * (point.at?.[1] ?? 0.5);
    if (covered) {
      const top = document.elementFromPoint(x, y);
      if (!top || !(element.contains(top) || top.contains(element))) continue;
    }
    return { element, x, y };
  }
  return null;
}

interface Shown {
  index: number; // 何番めの hint か
  kind: 'tap' | 'drag';
  x: number;
  y: number;
  dx: number; // ひっぱる先まで（tap は 0）
  dy: number;
}
// いま出せる最初の hint
function resolve(hints: GuideHint[]): { shown: Shown; element: Element } | null {
  for (const [index, hint] of hints.entries()) {
    const from = spot(hint.kind === 'tap' ? hint.at : hint.from, true);
    if (!from) continue;
    if (hint.kind === 'tap') return { shown: { index, kind: 'tap', x: from.x, y: from.y, dx: 0, dy: 0 }, element: from.element };
    const to = spot(hint.to, false);
    if (!to) continue;
    return { shown: { index, kind: 'drag', x: from.x, y: from.y, dx: to.x - from.x, dy: to.y - from.y }, element: from.element };
  }
  return null;
}
const same = (a: Shown | null, b: Shown | null) =>
  a === b || (!!a && !!b && a.index === b.index && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.dx - b.dx) < 1 && Math.abs(a.dy - b.dy) < 1);

const WAIT_MS = 600; // 出す前に待つ（画面が出そろうのを待つ）

export function Guide({ name, hints, done = false, onDone }: { name: GuideName; hints: GuideHint[]; done?: boolean; onDone: () => void }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [pressing, setPressing] = useState(false); // 指が触れているあいだは、じゃまをしない
  // いちばん新しい hints・onDone（測る・聞く側は、付け直さずにこれを見る）
  const live = useRef({ hints, onDone });
  useEffect(() => {
    live.current = { hints, onDone };
  });

  // 呼ぶ側が「もうできた」と言ったら、終わり
  useEffect(() => {
    if (!done) return;
    markGuideSeen(name);
    live.current.onDone();
  }, [done, name]);

  // 少し待ってから、部品の位置をこまめに測る
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      const found = resolve(live.current.hints);
      setShown((prev) => (same(prev, found?.shown ?? null) ? prev : (found?.shown ?? null)));
      frame = requestAnimationFrame(measure);
    };
    const timer = window.setTimeout(measure, WAIT_MS);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, []);

  // 触ったら隠す。ends の部品に触ったら、終わり
  useEffect(() => {
    const down = (e: PointerEvent) => {
      setPressing(true);
      const now = live.current.hints;
      const found = resolve(now);
      // 部品の四角の中かどうかで見る（枠そのものは、指を受けないことがある）
      const r = found?.element.getBoundingClientRect();
      if (found && r && now[found.shown.index].ends && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        markGuideSeen(name);
        live.current.onDone();
      }
    };
    const up = () => setPressing(false);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, [name]);

  if (!shown || pressing || done) return null;
  const { kind, x, y, dx, dy } = shown;
  const length = Math.hypot(dx, dy);
  // 矢印: 少し弓なりに。先は、行き先の手前で止める
  const bend = Math.min(60, length * 0.18);
  const nx = length ? -dy / length : 0;
  const ny = length ? dx / length : 0;
  const side = ny <= 0 ? 1 : -1; // 上にふくらむ向き
  const cx = dx / 2 + nx * bend * side;
  const cy = dy / 2 + ny * bend * side;

  return (
    <div className="guide-layer" data-testid="guide" data-guide={name} data-kind={kind} aria-hidden="true">
      {kind === 'drag' && (
        <svg className="guide-arrow" style={{ left: `${x}px`, top: `${y}px` }} width="1" height="1" overflow="visible">
          <defs>
            <marker id="guide-arrow-head" viewBox="0 0 12 12" refX="7" refY="6" markerWidth="4.2" markerHeight="4.2" orient="auto">
              <path d="M1 1 L11 6 L1 11 Z" fill="#ff4fa3" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
            </marker>
          </defs>
          <path className="guide-arrow-back" d={`M0 0 Q${cx} ${cy} ${dx} ${dy}`} />
          <path className="guide-arrow-line" d={`M0 0 Q${cx} ${cy} ${dx} ${dy}`} markerEnd="url(#guide-arrow-head)" />
        </svg>
      )}
      <div className="guide-ring" style={{ left: `${x}px`, top: `${y}px` }} />
      <div
        key={`${kind}:${Math.round(dx)}:${Math.round(dy)}`}
        className={`guide-finger guide-finger-${kind}`}
        style={{ left: `${x}px`, top: `${y}px`, '--guide-dx': `${dx}px`, '--guide-dy': `${dy}px`, '--guide-time': `${Math.max(1.6, Math.min(2.6, length / 260))}s` } as React.CSSProperties}
        data-testid="guide-finger"
      >
        <svg viewBox="0 0 64 80" width="64" height="80">
          <path
            d="M24 6c0-3.3 2.7-6 6-6s6 2.700 6 6v26l3.200-.6c2.800-.5 5.600 1 6.500 3.600l.3.900 2.600-.3c3.200-.4 6.100 1.800 6.700 4.900l.2 1.100c3.400.2 6.100 3 6.100 6.500V58c0 12.200-9.800 22-22 22h-6.600c-6.200 0-12-3-15.600-8L3.300 57.200c-1.900-2.700-1.300-6.500 1.400-8.400 2.600-1.900 6.200-1.400 8.200 1.100L24 62V6z"
            fill="#fff"
            stroke="#c2338a"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}

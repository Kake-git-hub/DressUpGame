/**
 * クローゼットの一覧の、ドラッグでならびかえ（v0.77.0）
 *
 * マウスは、少し動かすと始まる。タッチは、長押しで持ち上がる（それまでは、ふつうのスクロール・タップ）。
 * 持ち上げた服の写し（ゴースト）が指に付いてきて、同じ組（data-reorder-group）の服の上で、前（左半分）・後ろ（右半分）が決まる。
 * 並びの計算と保存は、呼ぶ側（onDrop）。服のタイルには、data-reorder-id と data-reorder-group を付ける
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

export interface ReorderDrop {
  fromId: string;
  toId: string;
  after: boolean; // toId の後ろへ（false = 前へ）
  group: string;
}
export interface ReorderTarget {
  id: string;
  after: boolean;
}

export const MOUSE_START_PX = 6; // マウス: これだけ動かしたら、ドラッグ
export const TOUCH_HOLD_MS = 350; // タッチ: これだけ押しつづけたら、持ち上がる
const TOUCH_SLOP_PX = 10; // 長押しの間に、これより動いたら、スクロール（ドラッグにしない）
const EDGE_PX = 70; // 画面の上下の端に近づいたら、一覧を送る
const EDGE_STEP = 14;

interface Drag {
  pointerId: number;
  touch: boolean;
  el: HTMLElement;
  id: string;
  group: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  timer: number;
  ghost: HTMLElement | null;
  offsetX: number;
  offsetY: number;
  target: ReorderTarget | null;
  stop: () => void;
}

export function useReorder(enabled: boolean, onDrop: (drop: ReorderDrop) => void) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [target, setTarget] = useState<ReorderTarget | null>(null);
  const drag = useRef<Drag | null>(null);
  const clickBlocked = useRef(false);
  const dropRef = useRef(onDrop);
  useEffect(() => {
    dropRef.current = onDrop;
  });

  const finish = useCallback((commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    window.clearTimeout(d.timer);
    d.stop();
    if (d.ghost) {
      d.ghost.remove();
      // ドラッグのあとに来るクリックで、服を開かない
      clickBlocked.current = true;
      window.setTimeout(() => {
        clickBlocked.current = false;
      }, 80);
      if (commit && d.target) dropRef.current({ fromId: d.id, toId: d.target.id, after: d.target.after, group: d.group });
    }
    setDraggingId(null);
    setTarget(null);
  }, []);

  // 画面を離れるとき、途中のドラッグを片付ける
  useEffect(() => () => finish(false), [finish]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      clickBlocked.current = false; // 新しく押した: 前のドラッグの「開かない」は、もう終わり
      if (!enabled || drag.current || (event.pointerType === 'mouse' && event.button !== 0)) return;
      const el = event.currentTarget;
      const id = el.dataset.reorderId;
      const group = el.dataset.reorderGroup;
      if (!id || group === undefined) return;
      const touch = event.pointerType !== 'mouse';

      const place = (d: Drag) => {
        if (d.ghost) d.ghost.style.transform = `translate(${d.x - d.offsetX}px, ${d.y - d.offsetY}px) scale(1.08)`;
      };
      const start = (d: Drag) => {
        const rect = d.el.getBoundingClientRect();
        const ghost = d.el.cloneNode(true) as HTMLElement;
        // 色を変えた服は canvas（写しには、絵が付いてこない）ので、絵を写す
        const from = d.el.querySelectorAll('canvas');
        ghost.querySelectorAll('canvas').forEach((canvas, i) => {
          try {
            canvas.getContext('2d')?.drawImage(from[i], 0, 0);
          } catch {
            // 写せなくても、動かせる
          }
        });
        ghost.classList.add('closet-drag-ghost');
        ghost.removeAttribute('data-testid');
        ghost.removeAttribute('data-reorder-id');
        Object.assign(ghost.style, { position: 'fixed', left: '0', top: '0', width: `${rect.width}px`, height: `${rect.height}px`, margin: '0', pointerEvents: 'none', zIndex: '2000' });
        document.body.appendChild(ghost);
        d.ghost = ghost;
        d.offsetX = d.startX - rect.left;
        d.offsetY = d.startY - rect.top;
        place(d);
        if (d.touch) {
          try {
            navigator.vibrate?.(12);
          } catch {
            // ふるえなくても、動く
          }
        }
        setDraggingId(d.id);
      };
      const aim = (d: Drag) => {
        let next: ReorderTarget | null = null;
        const under = document.elementFromPoint(d.x, d.y);
        const tile = under instanceof Element ? under.closest<HTMLElement>('[data-reorder-id]') : null;
        if (tile && tile.dataset.reorderGroup === d.group && tile.dataset.reorderId && tile.dataset.reorderId !== d.id) {
          const rect = tile.getBoundingClientRect();
          next = { id: tile.dataset.reorderId, after: d.x > rect.left + rect.width / 2 };
        }
        if (next?.id !== d.target?.id || next?.after !== d.target?.after) {
          d.target = next;
          setTarget(next);
        }
        // 端に近づいたら、一覧を送る
        const scroller = d.el.closest<HTMLElement>('[data-reorder-scroll]');
        if (scroller) {
          if (d.y < EDGE_PX) scroller.scrollTop -= EDGE_STEP;
          else if (d.y > window.innerHeight - EDGE_PX) scroller.scrollTop += EDGE_STEP;
        }
      };

      const move = (e: PointerEvent) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.pointerId) return;
        d.x = e.clientX;
        d.y = e.clientY;
        const far = Math.hypot(d.x - d.startX, d.y - d.startY);
        if (!d.ghost) {
          if (d.touch) {
            if (far > TOUCH_SLOP_PX) finish(false); // スクロール
            return;
          }
          if (far < MOUSE_START_PX) return;
          start(d);
        }
        place(d);
        aim(d);
      };
      const up = (e: PointerEvent) => {
        if (drag.current && e.pointerId === drag.current.pointerId) finish(true);
      };
      const cancel = (e: PointerEvent) => {
        if (drag.current && e.pointerId === drag.current.pointerId) finish(false);
      };
      // 持ち上げたあとは、画面を送らせない・長押しのメニューを出させない
      const touchMove = (e: TouchEvent) => {
        if (drag.current?.ghost && e.cancelable) e.preventDefault();
      };
      const menu = (e: Event) => {
        if (drag.current?.touch) e.preventDefault();
      };
      const stop = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', cancel);
        document.removeEventListener('touchmove', touchMove);
        document.removeEventListener('contextmenu', menu);
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', cancel);
      document.addEventListener('touchmove', touchMove, { passive: false });
      document.addEventListener('contextmenu', menu);

      const d: Drag = { pointerId: event.pointerId, touch, el, id, group, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, timer: 0, ghost: null, offsetX: 0, offsetY: 0, target: null, stop };
      if (touch) {
        d.timer = window.setTimeout(() => {
          if (drag.current === d && !d.ghost) start(d);
        }, TOUCH_HOLD_MS);
      }
      drag.current = d;
    },
    [enabled, finish],
  );

  // ドラッグのすぐあとのクリックか（そうなら、服を開かない）
  const wasDrag = useCallback(() => clickBlocked.current, []);

  return { onPointerDown, draggingId, target, wasDrag };
}

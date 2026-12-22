/**
 * 画面の下の白い帯を なくす（v0.99.1）。
 * iPhone でホーム画面から開くと、アプリは画面のいちばん上（時計の うしろ）から始まるのに、端末が教える高さは、時計の分だけ低いことがある。
 * すると、画面いっぱいのはずの部品（position: fixed; inset: 0）が、その分だけ上で終わる。
 * 足りない分を測り、html.short-view と --full-height で、body を本当の画面の高さにする（App.css）
 */
export interface ScreenSize {
  standalone: boolean; // ホーム画面から開いた iPhone・iPad
  screenW: number; // 端末の画面（iOS では、横に持っても 縦のときの値）
  screenH: number;
  innerW: number;
  innerH: number;
  insetTop: number; // 時計の分の高さ
}

// 足りない高さ（px）。時計の分と ちょうど同じだけ低いときだけ、直す（iPad の小さい窓などには、さわらない）
export function shortBy({ standalone, screenW, screenH, innerW, innerH, insetTop }: ScreenSize): number {
  if (!standalone || insetTop <= 0) return 0;
  const long = Math.max(screenW, screenH);
  const side = Math.min(screenW, screenH);
  const [w, h] = innerW > innerH ? [long, side] : [side, long];
  const short = h - innerH;
  return Math.abs(innerW - w) <= 1 && short > 0 && Math.abs(short - insetTop) <= 2 ? short : 0;
}

function safeTop(): number {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-top,0px)';
  document.body.appendChild(probe);
  const top = parseFloat(getComputedStyle(probe).height) || 0;
  probe.remove();
  return top;
}

let last = { width: 0, short: 0 };
/** 測って、画面に効かせる。答えは、足りない高さ（ふつうの画面では 0） */
export function applyFullHeight(): number {
  const root = document.documentElement;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (!standalone) return 0;
  const { innerWidth: innerW, innerHeight: innerH } = window;
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '');
  // キーボードで高さが変わっている間は、前に測った分のまま
  if (typing && last.width === innerW) return last.short;
  const short = shortBy({ standalone, screenW: window.screen.width, screenH: window.screen.height, innerW, innerH, insetTop: safeTop() });
  last = { width: innerW, short };
  root.classList.toggle('short-view', short > 0);
  if (short > 0) root.style.setProperty('--full-height', `${innerH + short}px`);
  else root.style.removeProperty('--full-height');
  return short;
}

/**
 * PWAの自動更新
 * アプリを開いたとき・画面に戻ったときに新しいバージョンを確認する。
 * 新しいバージョンが見つかると Service Worker が入れ替わり、ページが自動で読み込み直される
 * （vite-plugin-pwa の registerType: 'autoUpdate' の動作）。
 *
 * 開いたとき（v0.77.3）: 確認が済むまで、短い「よみこみちゅう」の幕を出す（古い画面で遊びはじめて、途中で読み込み直されないように）。
 * 幕は、前の版が入っている端末でだけ出す。確認は長くても CHECK_MS、入れ替えは長くても SWAP_MS で、あきらめて幕を上げる
 */
export interface RegisterSWOptions {
  immediate?: boolean;
  onRegisteredSW?: (swScriptUrl: string, registration: ServiceWorkerRegistration | undefined) => void;
}
export type RegisterSW = (options: RegisterSWOptions) => unknown;

// 開いたときの幕（main.tsx が、画面の上に重ねる）
export interface BootCurtain {
  show: (updating: boolean) => void; // updating = 新しい版が見つかって、入れ替えている
  hide: () => void;
}
export const CHECK_MS = 3000;
export const SWAP_MS = 8000;

// 戻り値は後始末（イベントの解除）
export function setupAutoUpdate(registerSW: RegisterSW, curtain?: BootCurtain): () => void {
  let registration: ServiceWorkerRegistration | undefined;

  const check = () => {
    // オフラインなどで失敗しても、次に開いたときにまた確認するので無視してよい
    registration?.update().catch(() => {});
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') check();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  // 幕: 前の版が動いていて（= 入れ替わるかもしれない）、つながっているときだけ
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lifted = !curtain || !navigator.serviceWorker?.controller || navigator.onLine === false;
  const lift = () => {
    if (lifted) return;
    lifted = true;
    clearTimeout(timer);
    curtain?.hide();
  };
  const liftAfter = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(lift, ms);
  };
  if (!lifted) {
    curtain?.show(false);
    liftAfter(CHECK_MS);
  }

  registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      registration = reg;
      if (lifted || !reg) {
        check();
        lift();
        return;
      }
      reg.update().then(
        () => {
          if (lifted) return;
          // 新しい版が見つかった: 入れ替わると、ページが読み込み直される。それまで、幕を下ろしたまま
          if (reg.installing || reg.waiting) {
            curtain?.show(true);
            liftAfter(SWAP_MS);
          } else lift();
        },
        () => lift(),
      );
    },
  });

  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

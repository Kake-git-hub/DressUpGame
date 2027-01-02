/**
 * 「アカウント」の欄（Google・Apple のアカウントでログイン・つなぐ・ログアウト）。ホームのアカウントの窓（accountRoot.tsx）にだけ置く（v0.75.0）。
 *
 * ゲストのときは、「Appleで続ける」「Googleで続ける」のボタンだけ（画面を移る方法。Apple は、設定（APPLE_CLIENT_ID）が済むまで出さない）。説明の文は置かない・たたまない（v0.48.0）。
 * ログイン中は、アカウントの名前とメールアドレス（どのアカウントか分かるように。v0.88.3）と「ログアウト」と、まだつないでいない方の「つなぐ」。準備（口・client_id・端末が空か）は、欄が出たときに済ませておく。
 * ログインの結果の仕上げ（もう使われているときの合わせる・入ったあとの読み込み直し）は、account.ts の settleLogin に任せる。
 * 文は、設計書 7.1・7.2・7.4・8.8 のとおり（大人向け）。メールアドレスは、きろく・console には出さない（画面にだけ出す）。
 *
 * 「🔔 通知を受け取る」（v0.97.0。v0.110.0 から、はじめからチェックが付いている。外すのは、自分でオフにした端末だけ。付いているのに届かないときは、わけを下に出す）: ゲストにも、ログイン中にも出す（ログインの欄とは分ける）。押したその場で、許可の確認を出す（iPhone は、押してから間をおくと出せない）。
 * ログアウトするときは、オンなら、先にこの端末の宛先を消す（消せなくても、ログアウトは進む）。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { browserSettleDeps, deviceEmpty, forgetAccount, intentFor, loginMessages, PROVIDER_NAME, settleLogin } from '../cloud/account';
import type { AccountInfo, LoginResult } from '../cloud/account';
import type { StudioUser } from '../cloud/backend';
import type { LoginIntent, Provider } from '../cloud/googleRedirect';
import { NickAsk } from '../home/NickAsk';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import { defaultPush, deviceId, devicePlatform, disablePush, enablePush, isPushEnabled, markPushOff, markPushOn, pushOffHere, pushOnHere, pushTrouble } from '../notify/push';
import type { EnableResult } from '../notify/push';
import type { WirePushTest } from '../cloud/wire';
import { inLang, t } from '../i18n/t';
import appleLogo from './appleLogo.png'; // Apple が配っている絵（appleid.cdn-apple.com の button/logo。黒）。描き変えない

interface Props {
  session: CloudSession;
  library: Library;
  reload?: () => void;
}

const TEXT = inLang({
  preparing: '準備しています…',
  unavailable: 'いまは、ログインの準備ができません（インターネットを確かめてください）',
  busy: 'ログインしています…',
  logout: 'ログアウト',
  logoutConfirm: (names: string) => t('ログアウトすると、この端末では、チケットと作った服が見えなくなります。アカウントには残っていて、同じ {names} でログインすると戻ります。', { names }),
  logoutYes: 'ログアウトする',
  logoutNo: 'やめる',
  logoutFailed: 'ログアウトできませんでした。少し待ってから、もう一度ためしてください',
  logoutOffline: 'ログアウトできませんでした。インターネットを確かめて、もう一度ためしてください',
  push: '🔔 通知を受け取る',
  pushAllow: '通知を許可する',
  pushTest: 'ためしに おくる',
});

// オンにした結果の文（unsupported は、iPhone の Safari と、ほかで分ける）
const PUSH_TEXT = inLang({
  enabled: '通知が とどくよ',
  ask: 'あと 1 かい、「通知を許可する」を おしてね', // 端末の許可を、まだ聞いていない
  denied: 'たんまつの せっていで、通知を オンに してね',
  iphone: 'ホームがめんに おいてから、ひらいてね',
  unsupported: 'この たんまつでは つかえないよ',
  failed: 'サーバーに つながらないよ。すこし まってから、ためしてね', // サーバーに書けなかった（ホームの「つながらない」と同じ文）
});
// ためしに送った結果の文（v0.103.2）。送れなかったわけ（error）は、作者に伝えられるように、そのまま添える
const testText = (result: WirePushTest): string =>
  result.status === 'sent' ? t('おくったよ。通知が でるか みてね（すこし かかるよ）') : result.status === 'none' ? t('この たんまつの とうろくが きれているよ。いちど オフに して、また オンに してね') : t('おくれなかったよ（{n}）', { n: result.error ?? 'unknown' });
const pushText = (result: EnableResult): string => (result === 'unsupported' ? (devicePlatform() === 'iphone-browser' ? PUSH_TEXT.iphone : PUSH_TEXT.unsupported) : PUSH_TEXT[result]);

const safeStorage = (pick: () => Storage): Storage | null => {
  try {
    return pick();
  } catch {
    return null;
  }
};

// ボタンの文。Apple の決まりで、言い方は決まった 3 つ（Continue with Apple など）だけなので、「つなぐ」でも同じ文にする
const label = (provider: Provider) => (
  <>
    {provider === 'apple' && <img src={appleLogo} alt="" />}
    {t('{n}で続ける', { n: PROVIDER_NAME[provider] })}
  </>
);

export function Account({ session, library, reload = () => window.location.reload() }: Props) {
  const { account } = session.backend;
  const [info, setInfo] = useState<AccountInfo | null>(null); // null = まだ準備中
  const [apple, setApple] = useState(false); // Apple のログインが使える（設定が済んでいる）
  const [unavailable, setUnavailable] = useState(false);
  const [checked, setChecked] = useState<{ stamp: string; empty: boolean } | null>(null); // 「空か」を聞いた結果と、聞いたときの状態
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [naming, setNaming] = useState(false); // なまえを変える札
  const [confirming, setConfirming] = useState(false);
  const [pushWanted, setPushWanted] = useState(() => !pushOffHere()); // チェック: 受け取りたいか（はじめからオン。自分でオフにしたときだけオフ）
  const [pushOn, setPushOn] = useState(false); // ほんとうに受けているか（サーバーに、この端末の宛先があるか）
  const [pushAsk, setPushAsk] = useState(false); // 端末の許可を、まだ聞いていない（押してもらう）
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    // 準備: 口（Firebase の読み込み・いまの利用者）・方法 2 の client_id。押す前に済ませる
    void (async () => {
      try {
        const [now, , appleReady] = await Promise.all([account.prepare(), account.canRedirect().catch(() => false), account.canRedirect('apple').catch(() => false)]);
        if (!mounted.current) return;
        setApple(appleReady);
        setInfo(now);
      } catch {
        if (mounted.current) setUnavailable(true);
      }
    })();
    return () => {
      mounted.current = false;
    };
  }, [account]);

  // 開いたとき: この端末で知らせを受けているか。受けたいのに届かない端末なら、わけを出す（聞けなければ、何も出さない）
  useEffect(() => {
    let alive = true;
    const trouble = pushTrouble();
    const look = async () => {
      let on = await isPushEnabled(session.backend);
      // 端末の許可はあるのに、宛先が無い（アカウントを消したあと、など）: ここで入れ直す
      if (!on && trouble === null && !pushOffHere()) {
        await defaultPush(session.backend);
        on = await isPushEnabled(session.backend);
      }
      return on;
    };
    void look()
      .catch(() => null)
      .then((on) => {
        if (!alive) return;
        const arrives = on === true && trouble === null;
        setPushOn(arrives);
        if (arrives || pushOffHere()) return;
        setPushAsk(trouble === 'ask');
        if (trouble) setPushMessage(trouble === 'ask' ? PUSH_TEXT.ask : pushText(trouble));
        else if (on === false) setPushMessage(PUSH_TEXT.failed);
      });
    return () => {
      alive = false;
    };
  }, [session]);

  // ためしに送る: 許可・宛先・サーバーのどこで止まっているかを、その場で分かるようにする
  const testPush = () => {
    if (pushBusy) return;
    if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') return setPushMessage(PUSH_TEXT.denied);
    setPushBusy(true);
    setPushMessage(null);
    void session.backend
      .pushTest(deviceId())
      .then(testText, () => PUSH_TEXT.failed)
      .then((text) => {
        if (!mounted.current) return;
        setPushMessage(text);
        setPushBusy(false);
      });
  };

  // 押したその場で enablePush を呼ぶ（許可の確認は、タップの直後でないと出せない端末がある）。待つのは、そのあと
  const togglePush = () => {
    if (pushBusy) return;
    if (pushWanted) {
      setPushBusy(true);
      setPushMessage(null);
      setPushAsk(false);
      setPushWanted(false);
      markPushOff(true); // 自分でオフにした: 次に開いても、勝手にオンにしない（v0.104.0）
      void disablePush(session.backend).then(() => {
        markPushOn(false);
        if (!mounted.current) return;
        setPushOn(false);
        setPushBusy(false);
      });
      return;
    }
    takePush();
  };
  // オンにする（チェックを付けた・「通知を許可する」を押した）。できなくても、チェックは付いたまま（わけを下に出す。次に開いたとき、また ためす）
  const takePush = () => {
    const started = enablePush(session.backend);
    markPushOff(false);
    setPushWanted(true);
    setPushBusy(true);
    setPushMessage(null);
    setPushAsk(false);
    void started.then(
      (result) => {
        if (result === 'enabled') markPushOn(true);
        if (!mounted.current) return;
        setPushOn(result === 'enabled');
        // 確認を、答えずに閉じた: もう一度 押せるように（「断った」とは別）
        const again = result === 'denied' && pushTrouble() === 'ask';
        setPushAsk(again);
        setPushMessage(again ? PUSH_TEXT.ask : pushText(result));
        setPushBusy(false);
      },
      () => {
        // サーバーに書けなかった: つながらないときの文
        if (!mounted.current) return;
        setPushOn(false);
        setPushMessage(PUSH_TEXT.failed);
        setPushBusy(false);
      },
    );
  };

  // 端末が空か。欄を出している間に変わることがある（チケットが届いた・注文した）ので、つなぎ役が知らせるたびに、聞き直す。
  // 聞き直している間は、ボタンを押せない（古い「空」のまま「入る」と、届いたチケットや服を置き去りにする）
  const live = useSyncExternalStore(session.subscribe, session.getState);
  const stamp = `${live.user?.userCode}|${live.user?.tickets}|${live.user?.admin}|${live.jobs.length}`;
  const signedIn = info?.kind === 'user';
  useEffect(() => {
    let alive = true;
    const check = () =>
      void deviceEmpty(session.backend).then((isEmpty) => {
        if (alive) setChecked({ stamp, empty: isEmpty });
      });
    check();
    // 作者がよそから配ったチケットは、つなぎ役が知らない。入っていない間は、20 秒おきと、画面に戻ったときにも聞き直す。
    // この聞き直しの間は、前の答えのまま、ボタンを押せる（押せなくなるのは、状態の印が変わったときだけ）
    if (signedIn) {
      return () => {
        alive = false;
      };
    }
    const timer = setInterval(check, 20_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', check);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', check);
    };
  }, [session, stamp, signedIn]);
  const empty = checked?.stamp === stamp ? checked.empty : null; // 状態が変わったあと、聞き直しが済むまでは null

  const ready = info !== null && empty !== null;

  // 結果を、欄に反映する。仕上げ（settleLogin）が null を返したら（読み込み直す・画面が移る）、待ちのまま
  const handle = async (result: LoginResult, before: StudioUser | null) => {
    let settled: LoginResult | null;
    try {
      settled = await settleLogin(browserSettleDeps(session.backend, library, reload), result, 'redirect', before);
    } catch {
      settled = { outcome: 'failed' }; // 中身（メールアドレスなど）が入りうるので、エラーは書き出さない
    }
    if (!settled || !mounted.current) return;
    if (settled.outcome === 'linked' || settled.outcome === 'added') {
      try {
        setInfo(await account.prepare());
      } catch {
        // いまの状態が聞けなくても、文は出す
      }
    }
    if (!mounted.current) return;
    setBusy(false);
    setMessage(loginMessages(settled.provider ?? 'google')[settled.outcome]);
  };

  // 結び付けるか、入るか。合わせる途中（10 分以内の offered の覚え）なら、空でなくても入る
  const intentNow = (): LoginIntent => intentFor(empty === true, safeStorage(() => window.localStorage), Date.now());

  // intent: ゲストは intentNow()、ログイン中は 'add'（いまのアカウントに、もう 1 つつなぐ）
  const goTo = (provider: Provider, intent: LoginIntent) => {
    const before = session.getState().user ?? null;
    setBusy(true);
    setMessage(null);
    // 画面が移れば、これは返らない。返ってきたら、移れなかった
    const started = provider === 'apple' ? account.startRedirect(intent, { provider }) : account.startRedirect(intent);
    void started.then(
      (result) => handle(result, before),
      () => handle({ outcome: intent === 'add' ? 'add-failed' : 'failed', provider }, before),
    );
  };

  const logout = async () => {
    setBusy(true);
    setMessage(null);
    // ログアウト前の利用者コード（ログアウトで、つなぎ役のいまの利用者が、空の利用者に替わることがある）。
    // つなぎ役が知らなければ（つながっていない）、聞く。分からないままログアウトすると、この端末に服が残るので、ログアウトしない
    let userCode = session.getState().user?.userCode;
    if (!userCode) {
      try {
        userCode = (await session.backend.signIn()).userCode;
      } catch {
        userCode = undefined;
      }
    }
    if (!userCode) {
      if (mounted.current) {
        setBusy(false);
        setConfirming(false);
        setMessage(TEXT.logoutOffline);
      }
      return;
    }
    // オンなら、先にこの端末の宛先を消す（宛先を消すには、ログインが要る）。消せなくても、ログアウトは進む
    if (pushOn || pushOnHere()) {
      await disablePush(session.backend).catch(() => undefined);
      markPushOn(false);
    }
    try {
      await account.logout();
    } catch {
      // 何も消さない。Firebase のエラーの中身は、出さない
      if (mounted.current) {
        setBusy(false);
        setConfirming(false);
        setMessage(TEXT.logoutFailed);
      }
      return;
    }
    // うまくいったときだけ、端末の控えから、このアカウントの服を外す。外せなくても、読み込み直す
    try {
      await forgetAccount(library, userCode, safeStorage(() => window.localStorage));
    } catch {
      // 控えが読めなくても、ログアウトはもう済んでいる
    } finally {
      reload();
    }
  };

  const note = unavailable ? TEXT.unavailable : message;
  const names = info?.kind === 'user' ? info.providers.map((p) => PROVIDER_NAME[p]) : [];
  const shownName = info?.kind === 'user' ? info.name.trim() || live.user?.nick : undefined; // Apple からは名前を受け取らないので、なまえ（nick）で代わる
  const addable = info?.kind === 'user' ? (['apple', 'google'] as const).filter((p) => !info.providers.includes(p) && (p === 'google' || apple)) : [];

  return (
    <>
      <div className="studio-account" data-testid="account-section">
        {info?.kind === 'user' ? (
          <>
            <div className="studio-row studio-account-row">
              <span className="studio-account-who">
                <span className="studio-account-label">{t('ログイン中の {names} アカウント', { names: names.join('・') })}</span>
                <span className="studio-account-email" data-testid="account-email">
                  {shownName ? t('{shownName} でログイン中', { shownName }) : t('ログイン中')}
                </span>
                {info.email.trim() && (
                  <span className="studio-account-address" data-testid="account-address">
                    {info.email.trim()}
                  </span>
                )}
              </span>
              {!confirming && (
                <button type="button" onClick={() => setConfirming(true)} disabled={busy} data-testid="account-logout">
                  {TEXT.logout}
                </button>
              )}
            </div>
            {live.user?.nick && (
              <div className="studio-row studio-account-row">
                <span className="studio-account-who">
                  <span className="studio-account-label">{t('なまえ（ひろば・コラボに でるよ）')}</span>
                  <span className="studio-account-email" data-testid="account-nick">
                    {live.user.nick}
                  </span>
                </span>
                <button type="button" onClick={() => setNaming(true)} disabled={busy} data-testid="account-nick-change">
                  {t('かえる')}
                </button>
              </div>
            )}
            {!confirming &&
              addable.map((provider) => (
                <div key={provider} className="studio-row studio-account-row">
                  <span className="studio-account-label">{t('{n} でも 入れるようにする', { n: PROVIDER_NAME[provider] })}</span>
                  <button type="button" className={`studio-account-${provider}`} onClick={() => goTo(provider, 'add')} disabled={busy} data-testid={`account-add-${provider}`}>
                    {label(provider)}
                  </button>
                </div>
              ))}
            {naming && <NickAsk backend={session.backend} now={live.user?.nick} onDone={() => setNaming(false)} onClose={() => setNaming(false)} />}
            {confirming && (
              <div className="studio-account-confirm" data-testid="account-logout-confirm">
                <p>{TEXT.logoutConfirm(names.join(t(' か ')))}</p>
                <div className="studio-row">
                  <button type="button" onClick={() => void logout()} disabled={busy} data-testid="account-logout-yes">
                    {TEXT.logoutYes}
                  </button>
                  <button type="button" onClick={() => setConfirming(false)} disabled={busy} data-testid="account-logout-no">
                    {TEXT.logoutNo}
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="studio-account-buttons">
              {apple && (
                <button type="button" className="studio-account-apple" onClick={() => goTo('apple', intentNow())} disabled={!ready || busy} data-testid="account-login-apple">
                  {label('apple')}
                </button>
              )}
              <button type="button" className="studio-account-google" onClick={() => goTo('google', intentNow())} disabled={!ready || busy} data-testid="account-login-redirect">
                {label('google')}
              </button>
            </div>
            {!ready && !unavailable && <p className="studio-hint">{TEXT.preparing}</p>}
          </>
        )}
        {busy && info?.kind !== 'user' && (
          <p className="studio-hint" data-testid="account-busy">
            {TEXT.busy}
          </p>
        )}
        {note && (
          <p className="studio-account-message" role="status" data-testid="account-message">
            {note}
          </p>
        )}
      </div>
      {/* 新着の知らせ（ログインの欄とは分ける。ゲストにも出す） */}
      <div className="studio-account studio-account-push" data-testid="account-push-section">
        <label className="studio-row">
          <input type="checkbox" checked={pushWanted} onChange={togglePush} disabled={pushBusy} data-testid="account-push" />
          <span data-testid="account-push-label">{TEXT.push}</span>
        </label>
        {pushOn && (
          <button type="button" onClick={testPush} disabled={pushBusy} data-testid="account-push-test">
            {TEXT.pushTest}
          </button>
        )}
        {pushMessage && (
          <p className="studio-hint" role="status" data-testid="account-push-message">
            {pushMessage}
          </p>
        )}
        {pushAsk && (
          <button type="button" onClick={takePush} disabled={pushBusy} data-testid="account-push-allow">
            {TEXT.pushAllow}
          </button>
        )}
      </div>
    </>
  );
}

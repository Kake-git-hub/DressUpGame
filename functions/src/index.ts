/**
 * アプリの中のスタジオの、サーバーの関数（Cloud Functions 第 2 世代、東京）
 *
 *   studio       アプリからの呼び出し（利用者・始める・進み具合・見た印・自分の服）。中身は tools/cloud/api.ts
 *   studioWork   生成を進める（時間がかかる。1 点で 30 秒〜1 分）。サーバーの列（Cloud Tasks）が呼ぶ。アプリからは呼べない。
 *                中身は tools/cloud/studioCore.ts の workJob。失敗したら、列が間をあけて呼び直す
 *   stripeHook   Stripe からの支払いの知らせ（HTTP）。署名を確かめて、チケットを足す・取り戻す。中身は tools/cloud/payment.ts の handlePayEvent
 *   studioAdmin  PC のスタジオからの呼び出し（HTTP）。管理者の合い鍵（system/config の studioKey）を確かめて、利用者と、その人が作った服、ぶんせきの数（stats）を返す。書くのは、服 1 点を移す（move）・渡す（give）だけ。中身は tools/cloud/adminApi.ts
 *   studioSweep  見回り（1 時間に 1 回）。止まった仕事を列に入れ直し、24 時間たっても終わらない仕事は払い戻す
 *
 * アプリは、匿名のログインをしてから、studio だけを呼ぶ。Firestore と Storage は、アプリからは読めない。
 * 「作る」を受けた studio が、仕事を列に入れる。アプリを閉じても、列が studioWork を呼んで、最後まで進む。
 * Gemini のキーは、サーバーの「秘密の値」（GEMINI_API_KEY）にだけ置く。アプリには渡さない。
 *
 * 作者が変えられる設定は、Firestore の system/config（管理画面で作る。無ければ既定）:
 *   adminCodes   管理者の利用者コード（カンマ区切りの文字列）。管理者は、チケットが無くても作れる
 *   imagesPerDay サーバー全体で、1 日に作る画像の上限（数。既定 100。0 にすると、だれも作れない = 急いで止めたいとき）
 *   imagesPerUserPerDay 利用者 1 人が、1 日に作る画像の上限（数。既定 30。管理者にはかからない）
 *   salesOpen    true（か "true"）で、「つくる」を開ける人のだれにでも「チケットを買う」を出す（既定は管理者だけ）
 *   packs        買えるパック。`10:300,30:800`（枚数:税込の円）の形の文字列。空なら買えない
 *   plan         サブスク。`25:500`（毎月の枚数:税込の月額）の形の文字列。空なら、サブスクは出ない
 *   welcomeTickets Google で初めてログインした人に配る枚数（既定 0）
 *   payReturnUrl 支払いのあとに戻る先（`https://` で始まるときだけ使う）
 *   studioKey    PC のスタジオの合い鍵（10 文字以上の、でたらめな文字列）。無ければ、PC のスタジオからは読めない。PC の .env.local の STUDIO_ADMIN_KEY に同じ値を書く
 * 秘密の値 STRIPE_SECRET_KEY・STRIPE_WEBHOOK_SECRET（firebase functions:secrets:set）。どちらかが空なら、買えない（pay:closed）。
 * 1 日の区切りは、世界標準時の 0 時（日本の朝 9 時）。
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { getStorage } from 'firebase-admin/storage';
import * as logger from 'firebase-functions/logger';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { ADMIN_KEY_MIN, handleAdmin } from '../../tools/cloud/adminApi.ts';
import { callerOfToken, handleCall } from '../../tools/cloud/api.ts';
import type { Caller } from '../../tools/cloud/api.ts';
import { createFakeGateway } from '../../tools/cloud/fakeGateway.ts';
import type { FakeGateway } from '../../tools/cloud/fakeGateway.ts';
import { BadSignatureError, handlePayEvent, parsePacks } from '../../tools/cloud/payment.ts';
import type { PayDeps, PaymentGateway } from '../../tools/cloud/payment.ts';
import { createPublicContent } from '../../tools/cloud/publicContent.ts';
import { CloudError } from '../../tools/cloud/store.ts';
import type { CloudFiles, CloudStore } from '../../tools/cloud/store.ts';
import { sweep, workJob } from '../../tools/cloud/studioCore.ts';
import type { CoreDeps, PublicContent } from '../../tools/cloud/studioCore.ts';
import { firebaseConfig } from '../../src/cloud/firebaseConfig.ts';
import type { WireStatsAccount } from '../../src/cloud/wire.ts';
import { createGemini, createGeminiText, GEMINI_IMAGE_MODEL, GEMINI_TEXT_MODEL } from '../../tools/studio/ai.ts';
import { FirestoreStore } from './firestoreStore.ts';
import { createFcmPush } from './push.ts';
import { createStripeGateway, stripeKeysUsable } from './stripeGateway.ts';
import { StorageFiles } from './storageFiles.ts';

const REGION = 'asia-northeast1';
// 公開されている素材（src/content/loadContent.ts の DEFAULT_CONTENT_URL と同じ場所）
const CONTENT_URL = 'https://kake-git-hub.github.io/DressUpGame-content/';
const IMAGES_PER_DAY = 100;
const IMAGES_PER_USER_PER_DAY = 30;
const MAX_ATTEMPTS = 2; // 1 品目あたりの生成回数（作り直しを含む）
// 同時に進める仕事の数。利用者が増えて待ち時間が長くなったら、ここを大きくして載せ直す
// （本当の上限は、Gemini の 1 分あたりの枚数の制限と、1 日の上限 imagesPerDay）
const WORKERS = 3;
// 列の関数の持ち時間（30 分が上限）と、その中で新しい品目に取りかかる時間（25 分。残りは、列に入れ直して続ける）
const WORK_TIMEOUT_SECONDS = 1800;
const WORK_BUDGET_MS = 1_500_000;
// 列の名前（東京の関数は、場所まで含めた名前で指定する。関数の名前だけだと、us-central1 を探してしまう）
const WORK_QUEUE = `locations/${REGION}/functions/studioWork`;
const CONFIG_TTL_MS = 60_000;
const CHECKOUTS_PER_USER_PER_DAY = 10;
const DEFAULT_PAY_RETURN_URL = 'https://kake-git-hub.github.io/DressUpGame/';

const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_WEBHOOK_SECRET = defineSecret('STRIPE_WEBHOOK_SECRET');

// 手元のエミュレーターでのテストのときだけ、素材と Gemini の行き先を差し替えられる（本番では、この環境変数を見ない）
const emulated = process.env.FUNCTIONS_EMULATOR === 'true';
const contentUrl = (emulated && process.env.STUDIO_TEST_CONTENT_URL) || CONTENT_URL;
const geminiUrl = emulated ? process.env.STUDIO_TEST_GEMINI_URL : undefined;
// エミュレーターのテストのときだけ、Stripe の代わりににせの口を使う（署名の鍵は whsec_test。tools/cloud/fakeGateway.ts）
const fakePay = emulated && process.env.STUDIO_TEST_FAKE_PAY === '1';
let fakeGateway: FakeGateway | null = null;
const GEMINI_ORIGIN = 'https://generativelanguage.googleapis.com/';
const aiFetch: typeof fetch = geminiUrl ? (input, init) => fetch(String(input).replace(GEMINI_ORIGIN, geminiUrl), init) : fetch;

interface Config {
  adminCodes: string[];
  perDay: number;
  perUserDay: number;
  salesOpen: boolean;
  packs: string;
  plan: string;
  welcomeTickets: number;
  payReturnUrl: string;
  studioKey: string;
}
interface Services {
  store: CloudStore;
  files: CloudFiles;
  content: PublicContent;
  config(): Promise<Config>;
}
let services: Services | null = null;
function getServices(): Services {
  if (services) return services;
  // 既定のアプリが無いときだけ作る。firebase-functions は、ログインの確かめのために、自分用の名前付きのアプリ
  // （__FIREBASE_FUNCTIONS_SDK__）を先に作ることがあるので、「アプリが 1 つも無い」では判定できない
  if (!getApps().some((app) => app.name === '[DEFAULT]')) initializeApp();
  const db = getFirestore();
  db.settings({ ignoreUndefinedProperties: true });
  let cached: { at: number; value: Config } | null = null;
  const count = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback);
  services = {
    store: new FirestoreStore(db),
    // 置き場の名前は、はっきり指定する（手元のエミュレーターでは、既定のもの）
    files: new StorageFiles(emulated ? getStorage().bucket() : getStorage().bucket(firebaseConfig.storageBucket)),
    content: createPublicContent(contentUrl),
    async config() {
      if (cached && Date.now() - cached.at < CONFIG_TTL_MS) return cached.value;
      const data = ((await db.collection('system').doc('config').get()).data() ?? {}) as {
        adminCodes?: unknown;
        imagesPerDay?: unknown;
        imagesPerUserPerDay?: unknown;
        salesOpen?: unknown;
        packs?: unknown;
        plan?: unknown;
        welcomeTickets?: unknown;
        payReturnUrl?: unknown;
        studioKey?: unknown;
      };
      // 文字列（カンマ・空白区切り）でも、配列でも受け付ける
      const listed = Array.isArray(data.adminCodes) ? data.adminCodes.filter((code): code is string => typeof code === 'string').join(',') : typeof data.adminCodes === 'string' ? data.adminCodes : '';
      const adminCodes = listed.split(/[\s,、]+/).map((code) => code.trim().toUpperCase()).filter(Boolean);
      const value: Config = {
        adminCodes,
        perDay: count(data.imagesPerDay, IMAGES_PER_DAY),
        perUserDay: count(data.imagesPerUserPerDay, IMAGES_PER_USER_PER_DAY),
        salesOpen: data.salesOpen === true || data.salesOpen === 'true',
        packs: typeof data.packs === 'string' ? data.packs : '',
        plan: typeof data.plan === 'string' ? data.plan : '',
        welcomeTickets: count(data.welcomeTickets, 0),
        payReturnUrl: typeof data.payReturnUrl === 'string' && data.payReturnUrl.startsWith('https://') ? data.payReturnUrl : DEFAULT_PAY_RETURN_URL,
        studioKey: typeof data.studioKey === 'string' ? data.studioKey.trim() : '',
      };
      cached = { at: Date.now(), value };
      return value;
    },
  };
  return services;
}

// 列が呼ぶ先（関数 studioWork の URL）。2 世代の関数は、URL を調べて、列に渡す（Firebase の手引きのやり方）。
// 調べられなければ、渡さない（部品が、既定の URL を使う）。本物のプロジェクトでは、まだ動かしていない（docs/firebase-setup.md の 2-9）
let workUri: Promise<string | undefined> | null = null;
function workFunctionUri(): Promise<string | undefined> {
  workUri ??= (async () => {
    try {
      const project = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || firebaseConfig.projectId;
      const token = await applicationDefault().getAccessToken();
      const response = await fetch(`https://cloudfunctions.googleapis.com/v2/projects/${project}/locations/${REGION}/functions/studioWork`, {
        headers: { Authorization: `Bearer ${token.access_token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const uri = ((await response.json()) as { serviceConfig?: { uri?: unknown } }).serviceConfig?.uri;
      if (typeof uri !== 'string' || !uri.startsWith('https://')) throw new Error('返事に URL がありません');
      return uri;
    } catch (error) {
      logger.warn('関数 studioWork の URL を調べられませんでした（既定の URL で、列に入れます）', { error: String(error) });
      workUri = null; // 次に列に入れるとき、もう一度ためす
      return undefined;
    }
  })();
  return workUri;
}

// 列の関数の中身
async function work(uid: string, jobId: string): Promise<void> {
  await workJob(await coreDeps({ ai: true, pay: false }, WORK_BUDGET_MS), uid, jobId);
}

// 仕事を、列に入れる（列が studioWork を呼ぶ）
async function enqueue(uid: string, jobId: string, delaySeconds = 0): Promise<void> {
  getServices(); // 既定のアプリを用意する
  if (emulated) {
    // 手元のエミュレーターでのテストでは、列（Cloud Tasks）を通さずに、少しあとで同じ中身を直接呼ぶ。
    // （クラウドの作業環境では、エミュレーターの道具が、手元の通信も中継に通してしまい、列のエミュレーターに関数を登録できない。
    //   列そのもの（権限・やり直しの間隔・持ち時間）は、本物のプロジェクトで確かめる）
    setTimeout(() => void work(uid, jobId).catch((error: unknown) => logger.error('（エミュレーター）仕事を進められませんでした', { jobId, error: String(error) })), Math.max(0, delaySeconds) * 1000 + 50);
    return;
  }
  try {
    const uri = await workFunctionUri();
    await getFunctions()
      .taskQueue(WORK_QUEUE)
      .enqueue({ uid, jobId }, { scheduleDelaySeconds: Math.max(0, Math.round(delaySeconds)), dispatchDeadlineSeconds: WORK_TIMEOUT_SECONDS, ...(uri ? { uri } : {}) });
  } catch (error) {
    // 権限が足りない・API が有効でない、などは、ここに出る（npm run firebase:logs で見える）
    logger.error('仕事を列に入れられませんでした', { jobId, error: String(error) });
    throw error;
  }
}

// 支払いの口。エミュレーターのテストならにせもの、秘密の値が本物の形でなければ無し（買えない。仮の値「pending」も無しの扱い）
// 秘密の値を読むので、その秘密を持つ関数（studio・stripeHook）からだけ呼ぶ
let stripeGateway: { key: string; secret: string; gateway: PaymentGateway } | null = null;
function payGateway(): PaymentGateway | null {
  if (fakePay) return (fakeGateway ??= createFakeGateway());
  const secretKey = STRIPE_SECRET_KEY.value();
  const webhookSecret = STRIPE_WEBHOOK_SECRET.value();
  if (!stripeKeysUsable(secretKey, webhookSecret)) return null;
  if (stripeGateway?.key !== secretKey || stripeGateway.secret !== webhookSecret) stripeGateway = { key: secretKey, secret: webhookSecret, gateway: createStripeGateway(secretKey, webhookSecret) };
  return stripeGateway.gateway;
}

// ぶんせき: uid ごとの、ログインの方法とメールアドレス（Firebase Authentication。100 人ずつ聞く）。
// 見つからない uid（消した利用者など）は、返さない（画面では「調べられなかった」）
async function lookupAccounts(uids: string[]): Promise<Map<string, WireStatsAccount>> {
  getServices(); // 既定のアプリを用意する
  const found = new Map<string, WireStatsAccount>();
  for (let i = 0; i < uids.length; i += 100) {
    const { users } = await getAuth().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
    for (const u of users) {
      const google = u.providerData.find((p) => p.providerId === 'google.com');
      const apple = u.providerData.find((p) => p.providerId === 'apple.com'); // 両方つないだ人は、google として数える
      const email = google?.email ?? apple?.email ?? u.email;
      const name = google?.displayName ?? u.displayName;
      const kind: WireStatsAccount['kind'] = google ? 'google' : apple ? 'apple' : u.providerData.length === 0 ? 'anonymous' : 'other';
      found.set(u.uid, { kind, ...(email ? { email } : {}), ...(name ? { name } : {}) });
    }
  }
  return found;
}

// アカウントを消す: ログイン（名前・メール・つないだ Google / Apple）を消す。もう無ければ、何もしない
async function deleteLogin(uid: string): Promise<void> {
  getServices(); // 既定のアプリを用意する
  try {
    await getAuth().deleteUser(uid);
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'auth/user-not-found') throw error;
  }
}

// needs: 関数が持っている秘密の値の分だけ読む（持っていない秘密を読むと、毎回「値が無い」という警告が出る）
//   ai = Gemini の鍵（studio・studioWork・studioSweep）、pay = Stripe の鍵（studio・stripeHook）
async function coreDeps(needs: { ai: boolean; pay: boolean }, runBudgetMs?: number): Promise<CoreDeps> {
  const { store, files, content, config } = getServices();
  const { adminCodes, perDay, perUserDay, salesOpen, packs, plan, welcomeTickets, payReturnUrl } = await config();
  const pay: PayDeps | undefined = !needs.pay ? undefined : { gateway: payGateway(), salesOpen, packs: parsePacks(packs), plan: parsePacks(plan)[0] ?? null, welcomeTickets, returnUrl: payReturnUrl, checkoutsPerDay: CHECKOUTS_PER_USER_PER_DAY };
  const key = needs.ai ? GEMINI_API_KEY.value() : '';
  return {
    store,
    files,
    content,
    ai: key ? { text: createGeminiText(key, GEMINI_TEXT_MODEL, aiFetch), image: createGemini(key, GEMINI_IMAGE_MODEL, aiFetch, '1K') } : { text: null, image: null },
    adminCodes,
    limits: { perDay, perUserDay, maxAttempts: MAX_ATTEMPTS },
    now: () => Date.now(),
    newId: () => randomUUID().replace(/-/g, '').slice(0, 20),
    newWord: () => randomBytes(32).toString('hex'),
    enqueue,
    accounts: lookupAccounts,
    deleteLogin,
    push: createFcmPush(),
    ...(pay ? { pay } : {}),
    ...(runBudgetMs !== undefined ? { runBudgetMs } : {}),
  };
}

// 利用者に伝える失敗（CloudError）は、理由の印（code）を付けて返す。それ以外は、記録して、くわしい中身は返さない。
// quiet: 失敗の中身を記録しない（引き継ぎの合い言葉は、文書の名前 handoffs/{合い言葉} に使うので、Firestore の失敗の文に入ることがある）
async function answer<T>(name: string, run: () => Promise<T>, quiet = false): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    if (error instanceof CloudError) throw new HttpsError('failed-precondition', error.message, { code: error.code });
    if (quiet) logger.error(`${name} で失敗しました`, { code: String((error as { code?: unknown } | null)?.code ?? (error as Error | null)?.name ?? 'unknown') });
    else logger.error(`${name} で失敗しました`, error);
    throw new HttpsError('internal', 'サーバーで問題が起きました。少し待ってから、もう一度ためしてください', { code: 'unknown' });
  }
}
function uidOf(request: { auth?: { uid: string } | null }): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'ログインできていません。アプリを開き直してください');
  return uid;
}

// 呼んだ人が、匿名のログインか（Firebase の証明の sign_in_provider と identities。決め方は callerOfToken）。
// 分からなければ、匿名として扱う（引き継ぎで、もらう側にならない）
const callerOf = (request: { auth?: { token?: unknown } | null }): Caller => callerOfToken(request.auth?.token);
const opOf = (data: unknown) => (typeof data === 'object' && data !== null ? (data as { op?: unknown }).op : undefined);

export const studio = onCall({ region: REGION, secrets: [GEMINI_API_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET], memory: '1GiB', timeoutSeconds: 180, concurrency: 8, maxInstances: 5 }, (request) =>
  answer('studio', async () => handleCall(await coreDeps({ ai: true, pay: true }), uidOf(request), request.data, callerOf(request)), ['offer', 'adopt'].includes(String(opOf(request.data)))),
);

export const studioWork = onTaskDispatched(
  {
    region: REGION,
    secrets: [GEMINI_API_KEY],
    memory: '2GiB',
    timeoutSeconds: WORK_TIMEOUT_SECONDS,
    concurrency: 1,
    maxInstances: WORKERS,
    // 失敗したら、30 秒〜5 分の間をあけて、5 回まで呼び直す（それでも進まなければ、聞かれたとき・見回りが入れ直す）
    retryConfig: { maxAttempts: 5, minBackoffSeconds: 30, maxBackoffSeconds: 300 },
    rateLimits: { maxConcurrentDispatches: WORKERS },
  },
  async (request) => {
    const { uid, jobId } = (request.data ?? {}) as { uid?: unknown; jobId?: unknown };
    if (typeof uid !== 'string' || !uid || typeof jobId !== 'string' || !jobId || jobId.length > 100) {
      logger.error('列から、形の違う呼び出しが来ました', { data: request.data });
      return; // 呼び直しても同じなので、やり直させない
    }
    try {
      await work(uid, jobId);
    } catch (error) {
      // 無くなった仕事は、やり直させない。ほかは投げて、列にやり直させる
      if (error instanceof CloudError && error.code === 'refused') return;
      logger.error('studioWork で失敗しました', { jobId, error: String(error) });
      throw error;
    }
  },
);

export const studioSweep = onSchedule({ schedule: 'every 60 minutes', region: REGION, secrets: [GEMINI_API_KEY], timeoutSeconds: 300, memory: '512MiB' }, async () => {
  const seen = await sweep(await coreDeps({ ai: true, pay: false }));
  if (seen > 0) logger.info(`見回り: 終わっていない仕事 ${seen} 件を手当てしました`);
});

// PC のスタジオからの呼び出し。合い鍵（Authorization: Bearer …）が system/config の studioKey と同じときだけ答える。
// 鍵が設定されていない・短い・違うときは 401（どれなのかは、答えない）。書くのは、服 1 点を移す・渡す操作だけ（チケットは動かさない）
const sameKey = (given: string, wanted: string) => timingSafeEqual(createHash('sha256').update(given).digest(), createHash('sha256').update(wanted).digest());
export const studioAdmin = onRequest({ region: REGION, memory: '512MiB', timeoutSeconds: 120, maxInstances: 2 }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  try {
    const { studioKey } = await getServices().config();
    const given = /^Bearer (.+)$/.exec(String(req.header('authorization') ?? ''))?.[1] ?? '';
    if (studioKey.length < ADMIN_KEY_MIN || !sameKey(given, studioKey)) {
      res.status(401).json({ error: '合い鍵が違います（サーバーの system/config の studioKey と、PC の STUDIO_ADMIN_KEY を確かめてください）' });
      return;
    }
    res.status(200).json(await handleAdmin(await coreDeps({ ai: false, pay: false }), req.body));
  } catch (error) {
    if (error instanceof CloudError) {
      res.status(400).json({ error: error.message });
      return;
    }
    logger.error('studioAdmin で失敗しました', error);
    res.status(500).json({ error: 'サーバーで問題が起きました' });
  }
});

// Stripe からの支払いの知らせ。署名が違えば 400、処理に失敗したら 500（Stripe が間をあけて送り直す）、それ以外は 200
export const stripeHook = onRequest({ region: REGION, secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET], memory: '512MiB', timeoutSeconds: 60 }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('POST only');
    return;
  }
  const gateway = payGateway();
  if (!gateway) {
    logger.warn('stripeHook: Stripe の秘密の値が本物ではありません（仮の値のままです）。何もしません');
    res.status(503).send('not configured');
    return;
  }
  let event;
  try {
    event = await gateway.parseEvent(req.rawBody, String(req.header('stripe-signature') ?? ''));
  } catch (error) {
    if (error instanceof BadSignatureError) {
      logger.warn('stripeHook: 署名が合いませんでした', { error: String(error) });
      res.status(400).send('bad signature');
    } else {
      // Stripe への問い合わせの失敗など。送り直させる
      logger.error('stripeHook: 知らせの中身を読めませんでした', { error: String(error) });
      res.status(500).send('failed');
    }
    return;
  }
  const session = 'session' in event ? event.session : 'invoice' in event ? event.invoice : undefined;
  try {
    const outcome = await handlePayEvent(await coreDeps({ ai: false, pay: true }), event);
    // 支払いの番号は、サーバーの記録にだけ残る（公開されない）。「【要手当て】」で探せる
    if (outcome === 'orphan') logger.error('【要手当て】支払い済みなのに、チケットを足せませんでした（purchases が無く、作り直せません）。Stripe で返金するか、手で配ってください', { kind: event.kind, session });
    else if (outcome === 'no-user') logger.error('【要手当て】支払い済みなのに、利用者がいないため、足せませんでした。Stripe で返金してください（サブスクなら、止めてください）', { kind: event.kind, session });
    else logger.info('stripeHook: 知らせを処理しました', { kind: event.kind, session });
    res.status(200).send('ok');
  } catch (error) {
    logger.error('stripeHook: 知らせを処理できませんでした', { kind: event.kind, session, error: String(error) });
    res.status(500).send('failed');
  }
});

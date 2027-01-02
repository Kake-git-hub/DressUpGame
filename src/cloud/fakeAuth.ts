/**
 * ログインの口（AuthPort）の偽物（`?studio=fake`。開発・テスト・E2E 用）
 *
 * 段取り（account.ts）は本物と同じものを通る。ここは、Firebase の代わりに、利用者の入れ替え（world。fakeBackend.ts が持つ）を動かすだけ。
 */
import type { AccountInfo, AuthPort } from './account';
import { APPLE_AUTH_URL } from './googleRedirect';
import type { Provider } from './googleRedirect';

export const FAKE_EMAIL = 'tameshi@example.com';
export const FAKE_NAME = 'ためし はなこ';

// 利用者の入れ替え（fakeBackend.ts が実装する）。link は「もう使われている」ときに、{ code: 'auth/credential-already-in-use' } を投げる
export interface FakeWorld {
  link(provider: Provider): void;
  signin(provider: Provider): void;
  signOut(): void;
  revoked?(code: string): void; // Apple の許可を取り消した（E2E が確かめるため、覚えるだけ）
  providers(): Provider[]; // google・apple の順。空 = ログインしていない
}

export function createFakeAuthPort(world: FakeWorld, options: { loginFail?: string; googleTaken?: boolean; appleTaken?: boolean; apple?: boolean; stashed?: boolean }): AuthPort {
  let refused: Provider = 'google'; // 最後に「もう使われている」と断られた所（その証明で入る）
  // 呼ばれた、その場で動かす（本物の popup と同じく、何も待たない）
  const run = (intent: 'link' | 'signin', provider: Provider): Promise<void> => {
    if (intent === 'link') refused = provider;
    try {
      if (options.loginFail) throw { code: options.loginFail };
      if (intent === 'link' && (provider === 'apple' ? options.appleTaken : options.googleTaken)) throw { code: 'auth/credential-already-in-use' };
      if (intent === 'link') world.link(provider);
      else world.signin(provider);
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error);
    }
  };
  return {
    // Apple だけの人は、名前もメールも空（本物と同じ）
    current: (): AccountInfo => {
      const providers = world.providers();
      if (providers.length === 0) return { kind: 'guest' };
      const google = providers.includes('google');
      return { kind: 'user', providers, email: google ? FAKE_EMAIL : '', name: google ? FAKE_NAME : '' };
    },
    popup: (intent) => run(intent, 'google'),
    withToken: (intent, _idToken, _rawNonce, provider) => run(intent, provider),
    // 断りと一緒に返る証明で入る、のまね。stashed が false なら、証明が返らなかったことにする
    signInWithStashed: async () => {
      if (options.stashed === false) return false;
      world.signin(refused);
      return true;
    },
    signOut: async () => world.signOut(),
    appleSub: () => (world.providers().includes('apple') ? 'fake-sub-apple' : null),
    revokeApple: async (code) => world.revoked?.(code),
    clientId: async (provider) => (provider === 'google' ? 'fake-client' : options.apple ? 'fake-apple' : null),
  };
}

const b64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// にせの「Google・Apple の画面」: 移る URL から state と nonce を読み、戻りの # を付けて、読み込み直す（いまの search は変えない）
export function fakeGoTo(url: string, win: Pick<Window, 'location'>, options: { loginFail?: string; silentFail?: boolean; appleOther?: boolean }): void {
  const params = new URL(url).searchParams;
  const apple = url.startsWith(APPLE_AUTH_URL);
  const state = params.get('state') ?? '';
  const nonce = params.get('nonce') ?? '';
  // 画面なし（prompt=none）は、silentFail なら、Google が「画面が要る」と断ったまね
  if (params.get('prompt') === 'none' && options.silentFail) win.location.hash = `#error=interaction_required&state=${state}`;
  else win.location.hash = options.loginFail === 'access_denied' ? `#error=${apple ? 'user_cancelled_authorize' : 'access_denied'}&state=${state}` : `#state=${state}${apple ? '&code=fake-code' : ''}&id_token=x.${b64url(JSON.stringify({ nonce, email: FAKE_EMAIL, sub: apple ? (options.appleOther ? 'fake-sub-other' : 'fake-sub-apple') : 'fake-sub' }))}.x`;
  win.location.reload();
}

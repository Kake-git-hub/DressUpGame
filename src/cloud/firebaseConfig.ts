/**
 * Firebase のプロジェクトの設定値（作者のプロジェクト `dressup-game-89f6e`）
 *
 * これは公開してよい値（アプリの中に書くもので、Gemini のキーとは別物）。
 * ほかの人のデータを読めないようにするのは、Firestore と Storage の決まり（firestore.rules・storage.rules）と、サーバーの関数。
 */
export const firebaseConfig = {
  apiKey: 'AIzaSyADG-s1EIeQdpWte0PQ9D9VvQNI4XqltlY',
  authDomain: 'dressup-game-89f6e.firebaseapp.com',
  projectId: 'dressup-game-89f6e',
  storageBucket: 'dressup-game-89f6e.firebasestorage.app',
  messagingSenderId: '389373249780',
  appId: '1:389373249780:web:30eff72e457ff1ca2e36a1',
};

// サーバーの関数を置く場所（東京）
export const FUNCTIONS_REGION = 'asia-northeast1';

// 画面を移る方法の Google の client_id（Firebase が作ったウェブ用のもの）。公開してよい値。空なら、アプリが Firebase に聞いて調べる
export const GOOGLE_CLIENT_ID = '389373249780-na1putbqacl36ste99du074tm5hojb8d.apps.googleusercontent.com';

// 画面を移る方法の Apple の client_id（Apple Developer で作る Services ID）。公開してよい値（鍵ではない）。
// 空の間は、Apple のボタンも「つなぐ」も出ない。Apple と Firebase の設定が済んだら入れる（docs/firebase-setup.md 2-41）
export const APPLE_CLIENT_ID: string = '';

// 知らせ（プッシュ通知）の公開鍵。Firebase コンソール → Cloud Messaging → ウェブプッシュ証明書の公開鍵。公開してよい値（空にすると、オンにしても「つかえないよ」になる）
export const vapidKey = 'BI6F56g-1RoRnQ0_PxVnvzct2ZMb54znOO5_-FkdDUeM2qZWOij7MixFKRc1sNwrcAKD3dwdktWcr-SBtYZTC7A';

/**
 * アプリ状態の永続化サービス
 * ブラウザを離れても状態を維持
 */

const STORAGE_KEYS = {
  DOLL_TRANSFORM: 'dressup_doll_transform',
  CURRENT_DOLL_ID: 'dressup_current_doll_id',
  CURRENT_BACKGROUND_ID: 'dressup_current_background_id',
  // バージョン管理（古いデータを無効化するため）
  STATE_VERSION: 'dressup_state_version',
} as const;

// 現在の状態バージョン（形式変更時にインクリメント）
const CURRENT_STATE_VERSION = 2;

// バージョンチェック（古いデータをクリア）
function checkAndMigrateVersion(): void {
  try {
    const savedVersion = localStorage.getItem(STORAGE_KEYS.STATE_VERSION);
    const version = savedVersion ? parseInt(savedVersion, 10) : 0;
    
    if (version < CURRENT_STATE_VERSION) {
      // 古いドール位置データをクリア（新しいデフォルト値を使用させる）
      localStorage.removeItem(STORAGE_KEYS.DOLL_TRANSFORM);
      localStorage.setItem(STORAGE_KEYS.STATE_VERSION, String(CURRENT_STATE_VERSION));
      console.log(`State migrated from version ${version} to ${CURRENT_STATE_VERSION}`);
    }
  } catch (error) {
    console.error('バージョンチェックエラー:', error);
  }
}

// 初期化時にバージョンチェック
checkAndMigrateVersion();

// ドールの位置・大きさは、もう変えられない（v0.88.1）。前に動かしていた端末の覚えを消して、はじめの位置に戻す
export function clearDollTransform(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.DOLL_TRANSFORM);
  } catch {
    // 消せなくても、遊べる（読まないので、はじめの位置で出る）
  }
}

// 現在のドールIDを保存
export function saveCurrentDollId(dollId: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.CURRENT_DOLL_ID, dollId);
  } catch (error) {
    console.error('ドールID保存エラー:', error);
  }
}

// 現在のドールIDを読み込み
export function loadCurrentDollId(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.CURRENT_DOLL_ID);
  } catch (error) {
    console.error('ドールID読み込みエラー:', error);
    return null;
  }
}

// 現在の背景IDを保存
export function saveCurrentBackgroundId(bgId: string | null): void {
  try {
    if (bgId === null) {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_BACKGROUND_ID);
    } else {
      localStorage.setItem(STORAGE_KEYS.CURRENT_BACKGROUND_ID, bgId);
    }
  } catch (error) {
    console.error('背景ID保存エラー:', error);
  }
}

// 現在の背景IDを読み込み
export function loadCurrentBackgroundId(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.CURRENT_BACKGROUND_ID);
  } catch (error) {
    console.error('背景ID読み込みエラー:', error);
    return null;
  }
}

// 全状態をクリア
export function clearAllState(): void {
  try {
    Object.values(STORAGE_KEYS).forEach(key => {
      localStorage.removeItem(key);
    });
  } catch (error) {
    console.error('状態クリアエラー:', error);
  }
}

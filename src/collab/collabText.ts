// コラボの画面の文（部品のファイルからは、部品だけを出すため、ここに分ける）
import { inLang, t } from '../i18n/core';

export const COLLAB_ORDER_TEXT = inLang({
  note: 'あいてが しゃしんを えらんだら、🎫 1 まい つかうよ',
  pick: 'しゃしんを えらびなおしてね',
  'no-tickets': 'チケットが たりないよ',
  limit: 'きょうは もう つくれないよ。あした また ためしてね',
  busy: 'いまは こんでいるよ。あとで ためしてね',
  old: 'コラボは まだ つかえないよ（サーバーが ふるい はんだよ）',
  offline: 'いまは サーバーに つながっていないよ',
  other: 'うまく いかなかったよ。もういちど ためしてね',
});

export const COLLAB_JOIN_TEXT = inLang({
  unknown: 'コードが ちがうよ',
  self: 'じぶんの コードだよ。ともだちに おくってね',
  used: 'この コラボは もう つかわれたよ',
  gone: 'この コラボは もう できないよ',
  'no-tickets': 'あいての チケットが たりないよ。あいてに つたえてね',
  'full-mine': 'アルバムが いっぱいだよ',
  'full-theirs': 'あいての アルバムが いっぱいだよ',
  pick: 'しゃしんを えらびなおしてね',
  limit: 'きょうは もう できないよ。あした また ためしてね',
  empty: 'しゃしんが まだ ないよ。さきに しゃしんを とってね',
  old: 'コラボは まだ つかえないよ（サーバーが ふるい はんだよ）',
  offline: 'いまは サーバーに つながっていないよ',
  other: 'うまく いかなかったよ。もういちど ためしてね',
});

// さそう人が送る・コピーする文（v0.94.0 から、コードだけ。ひろばの あいことば（「ひろば:ABCD-2345」）と見分けられるように、前置きを付ける）
export const COLLAB_PREFIX = 'コラボ';
export const collabInviteText = (short: string): string => `${t(COLLAB_PREFIX)}:${short}`;
